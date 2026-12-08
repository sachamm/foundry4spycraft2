import test from "node:test";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

globalThis.Event = class {
  constructor(type) {
    this.type = type;
  }
};
const {
  settleAgreements,
  agreedStatements,
  agreementApplies,
  agreementRecordContent,
  watchAgreements,
  postAgreementRecord,
  recordAgreementsOnClose
} = await import("../module/apps/table-agreements.mjs");
const { refuse } = await import("../module/error-notices.mjs");

/** A fake agreement box inside a label, optionally inside a hidden part of the form or a closed fold. */
/** A closed fold whose one other control was, or was not, changed from how the dialog opened. */
const fold = used => ({
  querySelectorAll: () => [{ type: "checkbox", checked: used, defaultChecked: false, hasAttribute: () => false }]
});
const agreement = (text, { checked = false, hiddenPart = false, closedFold = null } = {}) => {
  const classes = new Set();
  const label = { textContent: ` ${text} `, classList: { add: c => classes.add(c) } };
  return {
    classes,
    checked,
    disabled: false,
    dispatched: 0,
    dispatchEvent() {
      this.dispatched++;
    },
    closest: selector =>
      selector === "label"
        ? label
        : selector.includes("[hidden]")
          ? hiddenPart
            ? {}
            : null
          : selector.includes("details")
            ? closedFold || null
            : null
  };
};
const formOf = boxes => ({ querySelectorAll: () => boxes });

test("agreement boxes are ticked and their lines hidden, so the rule code still reads them as agreed", () => {
  const boxes = [
    agreement("The GC confirms this fall"),
    agreement("This stance action is legal now", { checked: true })
  ];
  assert.equal(settleAgreements(formOf(boxes)), 2);
  assert.deepEqual(
    boxes.map(b => b.checked),
    [true, true]
  );
  assert.ok(boxes.every(b => b.classes.has("sc2-agreed")));
  // Only the box that changed tells the form, as a person's tick would.
  assert.deepEqual(
    boxes.map(b => b.dispatched),
    [1, 0]
  );
  assert.equal(settleAgreements(formOf([])), 0);
});

test("the record lists what was agreed for the choices made, once each", () => {
  const boxes = [
    agreement("The GC confirms   the route"),
    agreement("The GC confirms the route"),
    agreement("Only for another option", { hiddenPart: true }),
    agreement("Inside a fold left untouched", { closedFold: fold(false) }),
    agreement("Inside a fold used and then closed", { closedFold: fold(true) })
  ];
  assert.deepEqual(agreedStatements(formOf(boxes)), [
    "The GC confirms the route",
    "Inside a fold used and then closed"
  ]);
});

test("the chat note is one line: what was done, by whom, for which character, escaped; no agreement wording", () => {
  const html = agreementRecordContent({
    title: "Fend <move>",
    userName: "Sacha",
    actorName: "Rook & Co",
    statements: ["The GC confirms this legal 5 ft route"]
  });
  assert.match(html, /^<div class="spycraft2 chat-note sc2-agreement-record">/);
  assert.match(html, /Fend &lt;move&gt;/);
  assert.match(html, /<strong>Fend &lt;move&gt;<\/strong>: taken by Sacha for Rook &amp; Co<\/p>/);
  assert.doesNotMatch(html, /GC’s agreement|The GC confirms|<li>/);
  assert.doesNotMatch(agreementRecordContent({ title: "T", userName: "GC", statements: ["x"] }), / for /);
});

/** A fake dialog whose main button can be pressed, and the Foundry globals the record needs. */
function setUp() {
  const listeners = {};
  const hooks = new Map();
  const posted = [];
  const noted = [];
  const element = {
    dataset: {},
    isConnected: true,
    addEventListener: (type, fn) => (listeners[type] = fn),
    querySelector: selector => (selector === ".window-title" ? { textContent: "Fend movement" } : null),
    querySelectorAll: () => [agreement("The GC confirms this legal 5 ft route")]
  };
  const dialog = { element, _sc2Opener: null };
  const pageListeners = {};
  globalThis.document = {
    querySelectorAll: () => [],
    addEventListener: (type, fn) => (pageListeners[type] = fn)
  };
  globalThis.game = { user: { id: "u1", name: "Sacha", isGM: false, character: { name: "Rook", uuid: "Actor.r" } } };
  globalThis.Hooks = {
    on: (name, fn) => {
      const id = hooks.size + 1;
      hooks.set(id, Object.assign(fn, { hookName: name }));
      return id;
    },
    off: (name, id) => hooks.delete(id)
  };
  globalThis.ChatMessage = {
    getSpeaker: ({ actor } = {}) => ({ alias: actor?.name }),
    getWhisperRecipients: () => [{ id: "gc" }],
    create: async data => posted.push(data)
  };
  const button = action => ({
    dataset: { action },
    closest: selector => (selector.startsWith("button") ? button(action) : {})
  });
  const press = action => listeners.click({ target: button(action) });
  const fire = (name, ...args) => [...hooks.values()].filter(fn => fn.hookName === name).forEach(fn => fn(...args));
  // The action's own card: an agreement kept on it is counted in `noted`.
  const chatFromUser = (extra = {}) =>
    fire("createChatMessage", {
      author: { id: "u1" },
      flags: { spycraft2: {} },
      setFlag: async (scope, key, value) => noted.push({ key, ...value.at(-1), count: value.length }),
      ...extra
    });
  // A click on the page outside any dialog, such as on a character sheet.
  const clickPage = () => pageListeners.pointerdown({ target: { closest: () => null } });
  return { dialog, posted, noted, press, chatFromUser, hooks, fire, clickPage };
}
const tick = () => new Promise(resolve => setTimeout(resolve, 5));

test("an agreement that belongs to one option applies only when that option is chosen", () => {
  const values = { kind: "common", politicalOption: "", charmer: "on" };
  const valueOf = name => values[name] ?? "";
  assert.equal(agreementApplies(undefined, valueOf), true);
  assert.equal(agreementApplies("", valueOf), true);
  assert.equal(agreementApplies("kind=common", valueOf), true);
  assert.equal(agreementApplies("kind=request", valueOf), false);
  assert.equal(agreementApplies("politicalOption!=", valueOf), false);
  assert.equal(agreementApplies("charmer=on;kind=request|common", valueOf), true);
  assert.equal(agreementApplies("charmer=on;kind=request", valueOf), false);
});

test("an action that posts its own card keeps the agreement on that card and posts no second line", async () => {
  const { dialog, posted, noted, press, chatFromUser } = setUp();
  watchAgreements(dialog);
  press("ok");
  recordAgreementsOnClose(dialog);
  chatFromUser({ speaker: { alias: "Mara" }, blind: true, whisper: ["gc"] });
  await tick();
  assert.equal(posted.length, 0);
  assert.equal(noted.length, 1);
  assert.equal(noted[0].key, "agreedAtTable");
  assert.deepEqual(noted[0].statements, ["The GC confirms this legal 5 ft route"]);
  assert.equal(noted[0].userId, "u1");
});

test("a request waiting on the GC holds the record, and a Decline calls it off", async () => {
  let { dialog, noted, press, chatFromUser, fire } = setUp();
  watchAgreements(dialog);
  press("ok");
  recordAgreementsOnClose(dialog);
  fire("spycraft2.relaySent", "settleFeint");
  chatFromUser();
  await tick();
  assert.equal(noted.length, 0, "still waiting on the GC");
  fire("spycraft2.relayAnswered", "settleFeint", false, "Declined");
  await tick();
  assert.equal(noted.length, 0);

  ({ dialog, noted, press, chatFromUser, fire } = setUp());
  watchAgreements(dialog);
  press("ok");
  recordAgreementsOnClose(dialog);
  fire("spycraft2.relaySent", "settleFeint");
  chatFromUser();
  fire("spycraft2.relayAnswered", "settleFeint", true, "");
  await tick();
  assert.equal(noted.length, 1);
});

test("a line typed into the chat is not taken for the action's card", async () => {
  const { dialog, noted, press, chatFromUser } = setUp();
  watchAgreements(dialog);
  press("ok");
  recordAgreementsOnClose(dialog);
  chatFromUser({ flags: {} });
  await tick();
  assert.equal(noted.length, 0);
  chatFromUser();
  await tick();
  assert.equal(noted.length, 1);
});

test("a later dialog of the same action that is cancelled calls the record off", async () => {
  const { dialog, posted, noted, press, chatFromUser } = setUp();
  watchAgreements(dialog);
  press("ok");
  recordAgreementsOnClose(dialog);
  await tick();
  // The action asks one more question, and the player closes it.
  const listeners = {};
  const followUp = {
    element: {
      dataset: {},
      addEventListener: (type, fn) => (listeners[type] = fn),
      querySelector: () => null,
      querySelectorAll: () => []
    }
  };
  watchAgreements(followUp);
  assert.equal(recordAgreementsOnClose(followUp), false);
  chatFromUser();
  await tick();
  assert.equal(posted.length + noted.length, 0);
});

test("a dialog the player opens afterwards is not part of the action", async () => {
  const { dialog, noted, press, chatFromUser, clickPage } = setUp();
  watchAgreements(dialog);
  press("ok");
  recordAgreementsOnClose(dialog);
  await tick();
  // The player clicks something else on their sheet, which opens a dialog they then cancel.
  clickPage();
  await tick();
  const unrelated = {
    element: {
      dataset: {},
      addEventListener: () => {},
      querySelector: () => null,
      querySelectorAll: () => []
    }
  };
  watchAgreements(unrelated);
  recordAgreementsOnClose(unrelated);
  chatFromUser();
  await tick();
  assert.equal(noted.length, 1);
});

test("closing the dialog with its main button settles the record after the action's own message", async () => {
  const { dialog, posted, noted, press, chatFromUser, hooks } = setUp();
  watchAgreements(dialog);
  press("ok");
  assert.equal(recordAgreementsOnClose(dialog), true);
  assert.equal(noted.length, 0);
  chatFromUser();
  await tick();
  assert.equal(noted.length, 1);
  assert.equal(posted.length, 0);
  assert.equal(hooks.size, 0);
});

test("an action with no card of its own posts the line; a GC's own tool or a secret check whispers it", async () => {
  const { posted } = setUp();
  const actor = { name: "Rook", uuid: "Actor.r" };
  await postAgreementRecord({ title: "Fend movement", statements: ["Agreed"], actor });
  assert.match(posted[0].content, /taken by Sacha for Rook/);
  assert.deepEqual(posted[0].flags.spycraft2.tableAgreement.statements, ["Agreed"]);
  assert.equal(posted[0].whisper, undefined);
  await postAgreementRecord({ title: "Fend movement", statements: ["Agreed"], actor, private: true });
  assert.deepEqual(posted[1].whisper, ["gc", "u1"]);
  assert.equal(await postAgreementRecord({ title: "Fend movement", statements: [] }), null);
});

test("a refused action or a cancelled dialog records nothing", async () => {
  let { dialog, posted, noted, press, chatFromUser } = setUp();
  watchAgreements(dialog);
  press("ok");
  recordAgreementsOnClose(dialog);
  globalThis.ui = { notifications: { warn() {} } };
  refuse("Roll the check first.");
  chatFromUser();
  await tick();
  assert.equal(posted.length + noted.length, 0, "a refusal means the action did not go ahead");

  // Refused before the dialog has even finished closing.
  ({ dialog, posted, noted, press, chatFromUser } = setUp());
  watchAgreements(dialog);
  press("ok");
  refuse("Choose a target first.");
  assert.equal(recordAgreementsOnClose(dialog), false);
  chatFromUser();
  await tick();
  assert.equal(posted.length + noted.length, 0);

  ({ dialog, press } = setUp());
  watchAgreements(dialog);
  press("ok");
  press("cancel");
  assert.equal(recordAgreementsOnClose(dialog), false);
});

/* -------------------------------------------- */
/*  Every GC-agreement box is marked             */
/* -------------------------------------------- */

/** Boxes worded like an agreement whose value changes the result, so they stay visible controls. */
const KEPT = new Set([
  "circlingUnoccupiedAdjacent", // halves the attacker's dodge bonus only when ticked
  "legacyStandardTargetConfirmed", // the Cleave Supremacy discount
  "requiresEyesight", // blinded penalty applies only when ticked
  "requiresHearing", // deafened penalty applies only when ticked
  "grappleParticipantConfirmed", // switches the held/pinned check on
  "grappleAdvantageConfirmed", // Horde Mastery bonus
  "failed", // which reroll abilities apply
  "pressuredConfirmed", // a choice between two kinds of Analysis task
  "unpressuredConfirmed",
  "opponentCriticalFailureConfirmed", // grants a second benefit
  "reviewLegacyNoNewCause", // adopts an older sleep record rather than starting a new one
  "gcApprovedSynergy", // adds a synergy bonus
  "notCreated" // a choice between naming the companion and saying there is none
]);
const sources = dir =>
  readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sources(path) : path.endsWith(".mjs") ? [path] : [];
  });
const AGREEMENT = /^(The GC (confirms|has agreed|approved)|GC confirms|This (stance action|final attack) is legal now)/;

test("every tick box that only says the GC agreed is marked as an agreement", () => {
  const unmarked = [];
  for (const file of sources(fileURLToPath(new URL("../module", import.meta.url)))) {
    const source = readFileSync(file, "utf8");
    for (const m of source.matchAll(/(<input\b[^>]*type="checkbox"[^>]*>)\s*\$\{loc`([^`]*)`/g)) {
      const name = /name="([^"]+)"/.exec(m[1])?.[1];
      if (AGREEMENT.test(m[2]) && !m[1].includes("data-sc2-agreed") && !KEPT.has(name))
        unmarked.push(`${file}: ${name}`);
    }
    for (const m of source.matchAll(/\{\s*check: "([^"]+)",/g)) {
      // The whole field object: braces balance, including the ${…} inside its label.
      let depth = 0,
        end = m.index;
      do depth += { "{": 1, "}": -1 }[source[end]] ?? 0;
      while (depth > 0 && ++end < source.length);
      const field = source.slice(m.index, end + 1),
        label = /label: loc`([^`]*)`/.exec(field)?.[1] ?? "";
      if (AGREEMENT.test(label) && !/\bagreed: (true|")/.test(field) && !KEPT.has(m[1]))
        unmarked.push(`${file}: ${m[1]}`);
    }
  }
  assert.deepEqual(unmarked, []);
});

test("an unrelated card update cannot suppress the line for an action with no card", async t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() + 10000 });
  const { dialog, posted, press, fire } = setUp();
  watchAgreements(dialog);
  press("ok");
  recordAgreementsOnClose(dialog);
  fire(
    "updateChatMessage",
    { id: "unrelated", flags: { spycraft2: {} } },
    { flags: { spycraft2: { resolved: true } } },
    {},
    "u1"
  );
  t.mock.timers.tick(2501);
  await Promise.resolve();
  assert.equal(posted.length, 1);
  assert.match(posted[0].content, /taken by Sacha/);
});
