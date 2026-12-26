/**
 * The Play rail and roll leftovers of docs/design/player-experience.md §6: the rail's action-dice cues ("Jump to last
 * open roll", what a die rolled by itself costs), one dialog per roll, and the Knowledge dialog's own fields.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { escapeHTML } from "./lib/fake-foundry.mjs";

const notices = [];
globalThis.ui = { notifications: { info: text => notices.push(text), warn() {}, error() {} } };
globalThis.game = {
  user: { id: "pat", isGM: false },
  users: [],
  i18n: { localize: String, lang: "en" },
  settings: { get: () => null },
  messages: []
};
globalThis.Hooks = { on() {}, once() {}, callAll() {} };

/** A stand-in for Foundry's dialog: it draws when asked and stays open until the test answers it. */
const opened = [];
globalThis.foundry = {
  utils: { escapeHTML, randomID: () => "rid" },
  applications: {
    instances: new Map(),
    api: {
      DialogV2: {
        input: options =>
          new Promise(resolve => {
            const dialog = {
              options,
              raised: 0,
              focused: 0,
              element: {
                isConnected: true,
                ownerDocument: { activeElement: null },
                contains: () => false,
                querySelector: selector => (selector.includes("ok") ? { focus: () => dialog.focused++ } : null)
              },
              bringToFront() {
                this.raised++;
              },
              answer(value) {
                this.element.isConnected = false;
                resolve(value);
              }
            };
            opened.push(dialog);
          })
      }
    }
  }
};

await import("../module/apps/chat-controls.mjs");
const { lastOpenRoll, railDiceCues, jumpToRoll } = await import("../module/sheets/rail-dice.mjs");
const { systemDialog, rollDialogKey, raiseOpenDialog } = await import("../module/apps/dialog-theme.mjs");

const agent = (over = {}) => ({
  type: "agent",
  uuid: "Actor.noor",
  isOwner: true,
  usagePeriods: { session: "s2", scene: "sc7" },
  system: { actionDice: { value: 3, die: 4 }, coreClassIds: [] },
  limitedUseStatus: [],
  ...over
});
const roll = (id, over = {}, message = {}) => ({
  id,
  isAuthor: true,
  visible: true,
  rolls: [{}],
  ...message,
  flags: {
    spycraft2: {
      actorUuid: "Actor.noor",
      checkKind: "skill",
      skillKey: "sneak",
      rawTotal: 14,
      rollSession: "s2",
      storySceneId: "sc7",
      ...over
    }
  }
});

test("the rail's link points at the newest roll that still offers an action die, in this session and story scene", () => {
  const actor = agent(),
    user = { id: "pat", isGM: false };
  const messages = [
    roll("old"),
    roll("other", { actorUuid: "Actor.luc" }),
    roll("settled", { resolved: true }),
    roll("newest"),
    roll("earlierScene", { storySceneId: "sc6" }),
    roll("earlierSession", { rollSession: "s1" }),
    roll("noDice", { actionDiceAllowed: false }),
    roll("replaced", { superseded: true }),
    roll("hidden", {}, { visible: false }),
    { id: "talk", flags: {} }
  ];
  assert.equal(lastOpenRoll(actor, { messages, user })?.id, "newest");
  // With that one settled, the link falls back to the open roll before it; with none left there is no link.
  messages[3].flags.spycraft2.resolved = true;
  assert.equal(lastOpenRoll(actor, { messages, user })?.id, "old");
  messages[0].flags.spycraft2.resolved = true;
  assert.equal(lastOpenRoll(actor, { messages, user }), null);
  // A card another user wrote offers this player no spend, so the rail does not send them to it.
  assert.equal(lastOpenRoll(actor, { messages: [roll("theirs", {}, { isAuthor: false })], user }), null);
  // Not for a sheet the user only observes, an NPC, or nobody.
  assert.equal(lastOpenRoll(agent({ isOwner: false }), { messages: [roll("a")], user }), null);
  assert.equal(lastOpenRoll(agent({ type: "npc" }), { messages: [roll("a")], user }), null);
  assert.equal(lastOpenRoll(null, { messages: [roll("a")], user }), null);
});

test("the rail says what a die rolled by itself costs now, with the Shaken surcharge counted in", () => {
  const user = { id: "pat", isGM: false };
  const plain = railDiceCues(agent(), { messages: [], user });
  assert.equal(plain.separateCost, "1 die");
  assert.match(plain.separateTip, /^Costs 1 action die\./);
  assert.equal(plain.openRoll, null);
  const shaken = grade =>
    agent({ system: { actionDice: { value: 3, die: 4 }, coreClassIds: [], conditionContext: { shakenGrade: grade } } });
  assert.equal(railDiceCues(shaken(1), { messages: [], user }).separateCost, "1 die");
  const two = railDiceCues(shaken(2), { messages: [roll("open")], user });
  assert.equal(two.separateCost, "2 dice");
  assert.equal(two.separateTip, "Costs 2 action dice: 1 rolled by itself, outside any roll, and 1 more while Shaken.");
  assert.equal(railDiceCues(shaken(3), { messages: [], user }).separateCost, "3 dice");
  // A grade that forbids spending, or one that needs review, leaves the plain figure: the roll itself refuses.
  assert.equal(railDiceCues(shaken(4), { messages: [], user }).separateCost, "1 die");
  assert.equal(railDiceCues(shaken("?"), { messages: [], user }).separateCost, "1 die");
  const cues = railDiceCues(agent(), { messages: [roll("open")], user });
  assert.deepEqual(cues.openRoll, { messageId: "open" });
});

test("jumping to a roll opens Chat, scrolls to the card and gives its first button the keyboard", () => {
  const calls = [];
  const button = { focus: options => calls.push(["focus", options]) };
  const card = {
    scrollIntoView: options => calls.push(["scroll", options]),
    querySelector: () => button
  };
  const ui = {
    sidebar: {
      expanded: false,
      toggleExpanded: open => calls.push(["expand", open]),
      changeTab: (tab, group) => calls.push(["tab", tab, group])
    },
    chat: { element: { querySelector: selector => (selector.includes("m1") ? card : null) } }
  };
  assert.equal(jumpToRoll("m1", { ui }), true);
  assert.deepEqual(calls, [
    ["expand", true],
    ["tab", "chat", "primary"],
    ["scroll", { block: "center" }],
    ["focus", { preventScroll: true }]
  ]);
  // A card that is no longer in the log: Chat still opens, and the caller hears that nothing was found.
  calls.length = 0;
  ui.sidebar.expanded = true;
  assert.equal(jumpToRoll("gone", { ui }), false);
  assert.deepEqual(calls, [["tab", "chat", "primary"]]);
  assert.equal(jumpToRoll("", { ui }), false);
  // A popped-out log is used as it is: the sidebar is left alone.
  calls.length = 0;
  const popped = {
    sidebar: ui.sidebar,
    chat: { popout: { rendered: true, element: { querySelector: () => card } }, element: { querySelector: () => null } }
  };
  assert.equal(jumpToRoll("m1", { ui: popped }), true);
  assert.deepEqual(
    calls.map(call => call[0]),
    ["scroll", "focus"]
  );
});

test("asking for a roll whose dialog is open brings that dialog forward instead of opening a second", async () => {
  const actor = { uuid: "Actor.noor" },
    key = rollDialogKey("skill", actor, "sneak", {});
  opened.length = 0;
  const first = systemDialog.input({ single: key, window: { title: "Sneak" }, rejectClose: false });
  // Pressed again before the dialog has drawn: still one dialog.
  assert.equal(await systemDialog.input({ single: key, window: { title: "Sneak" }, rejectClose: false }), null);
  assert.equal(opened.length, 1);
  const dialog = opened[0];
  dialog.options.render({ target: dialog.element }, dialog);
  // Pressed again once it is up: it comes to the front and takes the keyboard, and the second ask answers null.
  assert.equal(await systemDialog.input({ single: key, window: { title: "Sneak" }, rejectClose: false }), null);
  assert.equal(opened.length, 1);
  assert.equal(dialog.raised, 1);
  assert.equal(dialog.focused, 1);
  assert.equal(raiseOpenDialog(key), true);
  assert.equal(dialog.raised, 2);
  // Another skill, another character or other options are another dialog.
  const other = systemDialog.input({ single: rollDialogKey("skill", actor, "bluff", {}), rejectClose: false });
  assert.equal(opened.length, 2);
  assert.notEqual(
    rollDialogKey("skill", actor, "sneak", {}),
    rollDialogKey("skill", { uuid: "Actor.luc" }, "sneak", {})
  );
  assert.notEqual(
    rollDialogKey("skill", actor, "sneak", {}),
    rollDialogKey("skill", actor, "sneak", { tripCounter: 1 })
  );
  assert.equal(
    rollDialogKey("skill", actor, "sneak", { checkRequestId: "r1", refusal: () => null }),
    rollDialogKey("skill", actor, "sneak", { checkRequestId: "r1", refusal: () => "x" })
  );
  // Options that cannot be compared never count as the same ask.
  const loop = {};
  loop.self = loop;
  assert.equal(rollDialogKey("skill", actor, "sneak", loop), "");
  // Answered or closed, the key is free: the next press opens a fresh dialog.
  dialog.answer({ check: "sneak" });
  assert.deepEqual(await first, { check: "sneak" });
  assert.equal(raiseOpenDialog(key), false);
  const again = systemDialog.input({ single: key, rejectClose: false });
  assert.equal(opened.length, 3);
  opened[1].answer("cancel");
  opened[2].answer(null);
  assert.equal(await other, null);
  assert.equal(await again, null);
  // A dialog with no key is never held back.
  const free = [systemDialog.input({ rejectClose: false }), systemDialog.input({ rejectClose: false })];
  assert.equal(opened.length, 5);
  opened[3].answer(null);
  opened[4].answer(null);
  await Promise.all(free);
});
