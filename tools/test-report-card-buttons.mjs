/** The Settle buttons on a mission XP report card: who is offered one (issue #607). */
import test from "node:test";
import assert from "node:assert/strict";

const hooks = new Map();
globalThis.Hooks = {
  on: (name, fn) => void hooks.set(name, [...(hooks.get(name) ?? []), fn]),
  once() {},
  callAll() {}
};
const actors = new Map();
globalThis.game = {
  user: { isGM: false, id: "pat" },
  // A GC is connected, so a button that is offered can be pressed.
  users: Object.assign([], { activeGM: { id: "gc", isGM: true } }),
  actors,
  journal: new Map(),
  messages: new Map(),
  settings: { get: () => ({}) }
};
const { renderReportCard } = await import("../module/apps/gc/missions/console/wrapup/report-card-hooks.mjs");

const button = actorId => {
  const listeners = [];
  const attributes = new Map();
  return {
    dataset: { sc2Settle: actorId },
    textContent: `Settle ${actorId}`,
    hidden: false,
    disabled: false,
    listeners,
    addEventListener: (_type, fn) => void listeners.push(fn),
    getAttribute: name => attributes.get(name) ?? null,
    setAttribute: (name, value) => void attributes.set(name, value),
    removeAttribute: name => void attributes.delete(name),
    closest: () => ({ dataset: { messageId: "card" } })
  };
};
const report = { journalId: "j1", periodKey: "p1" };
const message = { flags: { spycraft2: { missionReport: report } } };
// The GC-written entry a player's client reads: this mission run still waits to be settled.
const pending = { flags: { spycraft2: { pendingMissionReports: { "j1|p1": { status: "pending" } } } } };
const agent = (id, isOwner) => ({ id, type: "agent", name: id, isOwner, ...structuredClone(pending) });

test("a player is offered a Settle button only for an agent they own", async () => {
  const { reportKey } = await import("../module/apps/gc/missions/plans/pending-reports.mjs");
  const key = reportKey(report.journalId, report.periodKey);
  for (const [id, isOwner] of [
    ["mine", true],
    ["theirs", false]
  ]) {
    const actor = agent(id, isOwner);
    actor.flags.spycraft2.pendingMissionReports = { [key]: { status: "pending", journalId: "j1", periodKey: "p1" } };
    actors.set(id, actor);
  }
  const mine = button("mine"),
    theirs = button("theirs"),
    gone = button("deleted");
  const html = { querySelectorAll: () => [mine, theirs, gone] };
  renderReportCard(message, html);
  assert.equal(mine.hidden, false);
  assert.equal(mine.disabled, false);
  // Out of sight is not enough: a button that is withheld cannot be pressed by any other route either.
  for (const withheld of [theirs, gone]) {
    assert.equal(withheld.hidden, true);
    assert.equal(withheld.disabled, true);
  }
  // A press that reaches a withheld button asks nothing and leaves it withheld.
  await theirs.listeners[0]();
  assert.equal(theirs.hidden, true);
  assert.equal(theirs.disabled, true);
  assert.equal(theirs.getAttribute("aria-busy"), null);

  // The chat card is not redrawn when ownership changes: the standing refresh brings each button up to date.
  globalThis.document = { querySelectorAll: () => [mine, theirs, gone] };
  game.messages.set("card", message);
  actors.get("theirs").isOwner = true;
  actors.get("mine").isOwner = false;
  try {
    for (const refresh of hooks.get("updateActor") ?? []) refresh();
    assert.equal(theirs.hidden, false, "an agent the user came to own is offered");
    assert.equal(theirs.disabled, false, "and can be pressed");
    assert.equal(mine.hidden, true, "an agent the user no longer owns is withheld");
    assert.equal(mine.disabled, true);
    assert.equal(gone.hidden, true);
  } finally {
    delete globalThis.document;
  }
});

test("a GC is offered every agent's button", () => {
  game.user = { isGM: true, id: "gc" };
  actors.set("npc-owned", agent("npc-owned", false));
  const any = button("npc-owned");
  renderReportCard(message, { querySelectorAll: () => [any] });
  assert.equal(any.hidden, false);
});
