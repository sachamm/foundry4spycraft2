import test from "node:test";
import assert from "node:assert/strict";

/* The questions the mission write path puts to a GC (module/apps/gc/missions/ops-dialogs.mjs), with a stand-in dialog. */
globalThis.game ??= { i18n: { has: () => false, localize: key => key, format: key => key } };
// `ops.mjs` builds its engine as it loads, and asks for one id then.
globalThis.foundry ??= { utils: { randomID: () => "rid", deepClone: structuredClone } };
const { missionOpDialogs } = await import("../module/apps/gc/missions/ops-dialogs.mjs");

/** A table: `answers` are given to the dialogs in turn; `stopped` is what `failure()` says; `results` what reconcile answers. */
function desk({ answers = [], stopped = null, results = [], lead = true, filer = null, ran = [] } = {}) {
  const state = { stopped, lead, shown: [], reconciled: [], said: [], ran };
  const dialogs = missionOpDialogs({
    dialog: async (kind, options) => {
      state.shown.push({
        kind,
        content: options.content,
        buttons: (options.buttons ?? []).map(b => b.action),
        preset: (options.buttons ?? []).find(b => b.default)?.action
      });
      await state.whileOpen?.();
      return answers.shift() ?? null;
    },
    run: async (name, args, opts) => {
      state.ran.push({ name, args, opts });
      return state.runResult ?? { ok: true, status: "done" };
    },
    reconcile: async options => {
      state.reconciled.push(options);
      const result = results.shift() ?? { status: "done" };
      if (result.status === "done") state.stopped = null;
      if (result.next) state.stopped = result.next;
      return result;
    },
    failure: () => state.stopped,
    isLead: () => state.lead,
    missionName: id => ({ paper: "Paper Moon", cold: "Cold Lantern", amp: "Fish & Chips's <b>" })[id] ?? "The mission",
    leadName: () => "Ana",
    say: (level, text) => state.said.push([level, text]),
    filer: () => filer,
    stillStray: id => !state.settled?.has(id)
  });
  return { state, dialogs };
}
const failure = (extra = {}) => ({
  op: "start",
  label: "Start",
  journalId: "paper",
  run: "r1",
  step: "agents",
  number: 6,
  of: 8,
  message: "Gannet: cannot write <his> injury care",
  canSkipPart: true,
  known: true,
  ...extra
});

test("a stopped step is shown with its number and message, and Try again runs the repair with no skip", async () => {
  const { state, dialogs } = desk({ answers: ["again"], stopped: failure() });
  const result = await dialogs.failedStep();
  assert.equal(result.status, "done");
  assert.match(
    state.shown[0].content,
    /Paper Moon: Start stopped at step 6 of 8 \(Gannet: cannot write &lt;his&gt; injury care\)\./
  );
  assert.deepEqual(state.shown[0].buttons, ["again", "step", "rest", "cancel"]);
  assert.deepEqual(state.reconciled, [{}]);
  assert.deepEqual(state.said, [["info", "Paper Moon: the change is finished."]]);
});

test("Skip this part names the failure it answers, and is offered only when the step has a part to set aside", async () => {
  const { state, dialogs } = desk({ answers: ["step"], stopped: failure() });
  await dialogs.failedStep();
  assert.deepEqual(state.reconciled, [{ skip: "step", failure: { run: "r1", step: "agents" } }]);
  const plain = desk({ answers: [null], stopped: failure({ canSkipPart: false }) });
  await plain.dialogs.failedStep();
  assert.deepEqual(plain.state.shown[0].buttons, ["again", "rest", "cancel"]);
  assert.deepEqual(plain.state.reconciled, [], "closing the dialog changes nothing");
  assert.match(plain.state.said[0][1], /still unfinished/);
});

test("Skip the rest is asked once more by name; saying no goes back to the choice", async () => {
  const { state, dialogs } = desk({ answers: ["rest", false, "rest", true], stopped: failure() });
  await dialogs.failedStep();
  assert.deepEqual(
    state.shown.map(shown => shown.kind),
    ["wait", "confirm", "wait", "confirm"]
  );
  assert.deepEqual(state.reconciled, [{ skip: "rest", failure: { run: "r1", step: "agents" } }]);
});

test("a step that fails again, or a failure that changed meanwhile, is shown again as it now stands", async () => {
  const next = failure({ run: "r2", step: "notes", number: 7, message: "no chat" });
  const { state, dialogs } = desk({
    answers: ["step", "again"],
    stopped: failure(),
    results: [{ status: "changed", run: "r2", step: "notes", next }, { status: "done" }]
  });
  await dialogs.failedStep();
  assert.match(state.shown[1].content, /step 7 of 8 \(no chat\)/);
  assert.deepEqual(state.reconciled, [{ skip: "step", failure: { run: "r1", step: "agents" } }, {}]);
});

test("only one failing-step dialog is open at a time, and a console that is not the lead is told whose choice it is", async () => {
  const { state, dialogs } = desk({ stopped: failure() });
  const first = dialogs.failedStep();
  assert.equal(await dialogs.failedStep(), null);
  await first;
  assert.equal(state.shown.length, 1);
  const other = desk({ stopped: failure(), lead: false });
  await other.dialogs.failedStep();
  assert.deepEqual(other.state.shown, []);
  assert.deepEqual(other.state.said, [
    ["warn", "Paper Moon: a step could not be finished. The choice is made on Ana's console."]
  ]);
});

test("an operation begun by a build with other steps offers only Try again", async () => {
  const { state, dialogs } = desk({ answers: ["again"], stopped: failure({ known: false, step: null, number: 0 }) });
  await dialogs.failedStep();
  assert.deepEqual(state.shown[0].buttons, ["again", "cancel"]);
  assert.match(state.shown[0].content, /does not know the step another console began/);
});

test("a silent lead: Apply here runs the operation on this console; Cancel hands back the refusal", async () => {
  const silent = { ok: false, status: "noAnswer", message: "The lead GC did not answer.", uncertain: false };
  const { state, dialogs } = desk({ answers: ["apply"] });
  const applied = await dialogs.silentLead("addObjective", { journalId: "cold", title: "x" }, { digest: "d" }, silent);
  assert.equal(applied.ok, true);
  assert.match(state.shown[0].content, /The lead GC \(Ana\) did not answer\./);
  assert.match(state.shown[0].content, /The change to Cold Lantern was not made\./);
  assert.doesNotMatch(state.shown[0].content, /twice/);
  assert.deepEqual(state.ran, [
    { name: "addObjective", args: { journalId: "cold", title: "x" }, opts: { digest: "d", applyHere: true } }
  ]);
  const left = desk({ answers: ["cancel"] });
  const result = await left.dialogs.silentLead("addObjective", {}, {}, { ...silent, uncertain: true });
  assert.deepEqual([result.status, result.cancelled], ["noAnswer", true]);
  assert.match(left.state.shown[0].content, /could make it twice/);
  // When the change may already be on its way, Cancel is the button Enter presses.
  assert.deepEqual([state.shown[0].preset, left.state.shown[0].preset], ["apply", "cancel"]);
  assert.deepEqual(left.state.ran, []);
});

test("Apply here while a step is unfinished says so", async () => {
  const { state, dialogs } = desk({ answers: ["apply"] });
  state.runResult = {
    ok: false,
    status: "pending",
    message: "A mission step is still being finished. Repair it first."
  };
  const result = await dialogs.silentLead("addObjective", {}, {}, { status: "noAnswer" });
  assert.equal(result.status, "pending");
  assert.deepEqual(state.said, [["warn", "A mission step is still being finished. Repair it first."]]);
});

test("a stray mission is asked about once a session; Make it Planned runs the operation, File it needs a filer", async () => {
  const { state, dialogs } = desk({ answers: ["planned", "cancel"] });
  await dialogs.stray(["cold", "paper"]);
  await dialogs.stray(["cold"]);
  assert.equal(state.shown.length, 2);
  assert.match(state.shown[0].content, /Cold Lantern says it is in play but is not\./);
  assert.deepEqual(state.shown[0].buttons, ["planned", "cancel"]);
  assert.deepEqual(state.ran, [{ name: "makePlanned", args: { journalId: "cold" }, opts: {} }]);
  const filed = [];
  const filing = desk({ answers: ["file"], filer: id => filed.push(id) });
  await filing.dialogs.stray(["cold"]);
  assert.deepEqual(filing.state.shown[0].buttons, ["file", "planned", "cancel"]);
  assert.deepEqual([filed, filing.state.ran], [["cold"], []]);
});

test("a Make it Planned that cannot be saved is said, and the strays after it are still asked about", async () => {
  const { state, dialogs } = desk({ answers: ["planned", "planned", "planned"] });
  let fail = true;
  state.ran.push = entry => {
    if (fail && !(fail = false)) throw new Error("write stopped");
    return Array.prototype.push.call(state.ran, entry);
  };
  await dialogs.stray(["cold", "paper"]);
  assert.deepEqual(state.said, [["warn", "Cold Lantern: the change could not be saved (write stopped)."]]);
  assert.deepEqual(
    state.ran.map(ran => ran.args.journalId),
    ["paper"]
  );
  // The one that failed is asked about again at the next reconciliation.
  await dialogs.stray(["cold", "paper"]);
  assert.deepEqual(
    state.ran.map(ran => ran.args.journalId),
    ["paper", "cold"]
  );
});

test("names are escaped in a dialog's content and left plain in a notice", async () => {
  const { state, dialogs } = desk({ answers: [null], stopped: failure({ journalId: "amp" }) });
  await dialogs.failedStep();
  assert.match(state.shown[0].content, /^<p>Fish &amp; Chips&#x27;s &lt;b&gt;: Start stopped/);
  assert.match(state.said[0][1], /^Fish & Chips's <b>: the change is still unfinished/);
});

test("a console that stops being the lead while a stray dialog is open asks about no more of them", async () => {
  const { state, dialogs } = desk({ answers: ["cancel"] });
  state.whileOpen = () => void (state.lead = false);
  await dialogs.stray(["cold", "paper"]);
  assert.equal(state.shown.length, 1);
  // Lead again later: the one that was not asked about is asked about then.
  state.lead = true;
  state.whileOpen = null;
  await dialogs.stray(["cold", "paper"]);
  assert.match(state.shown[1].content, /Paper Moon says/);
  assert.equal(state.shown.length, 2);
});

test("a Make it Planned that was not made for a passing reason is asked about again; one put right meanwhile is not asked about", async () => {
  const { state, dialogs } = desk({ answers: ["planned", "planned"] });
  state.runResult = { ok: false, status: "pending", message: "A mission step is still being finished." };
  await dialogs.stray(["cold"]);
  assert.deepEqual(state.said, [["warn", "A mission step is still being finished."]]);
  state.runResult = { ok: false, status: "refused", message: "Cold Lantern is not marked as in play any more." };
  await dialogs.stray(["cold"]);
  assert.equal(state.shown.length, 2);
  // Refused is final: not asked about a third time.
  await dialogs.stray(["cold"]);
  assert.equal(state.shown.length, 2);
  // Another stray was put right while nobody was looking: no dialog for it.
  state.settled = new Set(["paper"]);
  await dialogs.stray(["paper"]);
  assert.equal(state.shown.length, 2);
});

test("a second change that stopped while the first was being finished is asked about before the dialog ends", async () => {
  const next = failure({ run: "r2", journalId: "cold", step: "notes", number: 2, message: "no chat" });
  const { state, dialogs } = desk({
    answers: ["again", "again"],
    stopped: failure(),
    results: [{ status: "done", next }, { status: "done" }]
  });
  await dialogs.failedStep();
  assert.equal(state.shown.length, 2);
  assert.match(state.shown[1].content, /Cold Lantern: Start stopped at step 2/);
  assert.deepEqual(state.said, [["info", "Cold Lantern: the change is finished."]]);
});
