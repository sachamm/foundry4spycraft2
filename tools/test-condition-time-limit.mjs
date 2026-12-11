import test from "node:test";
import assert from "node:assert/strict";

globalThis.game = { i18n: { localize: key => key.replace("SPYCRAFT.Condition.", "") } };
globalThis.CONFIG = {
  statusEffects: [
    { id: "stunned", name: "SPYCRAFT.Condition.Stunned" },
    { id: "prone", name: "SPYCRAFT.Condition.Prone" }
  ]
};
const { timeLimitAsked, roundsDuration } = await import("../module/apps/condition-time-limit.mjs");
const { conditionTags } = await import("../module/apps/gc/console-turn.mjs");

const gc = { id: "gc", isGM: true };
const actor = { documentName: "Actor", uuid: "Actor.a" };
const fight = { started: true, combatants: [{ actor }] };
const effect = (statuses, extra = {}) => ({
  parent: actor,
  statuses: new Set(statuses),
  flags: {},
  changes: [],
  ...extra
});
const ask = (e, context = {}) => timeLimitAsked(e, { userId: "gc", user: gc, combat: fight, ...context });

test("a condition the GC sets from the token in a running fight asks for its rounds (XG1-08)", () => {
  assert.equal(ask(effect(["stunned"])), "stunned");
  // Not for one that holds until something changes it, nor the defeated mark.
  assert.equal(ask(effect(["prone"])), "");
  assert.equal(ask(effect(["dead"])), "");
  // Not outside a running fight, for a character not in it, for another user's change or a player's.
  assert.equal(ask(effect(["stunned"]), { combat: { started: false, combatants: [{ actor }] } }), "");
  assert.equal(ask(effect(["stunned"]), { combat: { started: true, combatants: [] } }), "");
  assert.equal(ask(effect(["stunned"]), { userId: "other" }), "");
  assert.equal(ask(effect(["stunned"]), { user: { id: "gc", isGM: false } }), "");
  // Not for an effect the system made (its flags, a duration, changes) or one with several statuses.
  assert.equal(ask(effect(["stunned"], { flags: { spycraft2: { conditionOperation: "x" } } })), "");
  assert.equal(ask(effect(["stunned"], { duration: { value: 2 } })), "");
  assert.equal(ask(effect(["stunned"], { changes: [{ key: "a" }] })), "");
  assert.equal(ask(effect(["stunned", "dazed"])), "");
  // A copy restored by Undo after "Until removed" carries that answer and is not asked about again.
  assert.equal(ask(effect(["stunned"], { flags: { spycraft2: { untimed: true } } })), "");
});

test("the rounds chosen become a tracker duration the clock lifts; anything else keeps it until removed", () => {
  assert.deepEqual(roundsDuration(3), {
    duration: { value: 3, units: "rounds", expiry: "turnStart" },
    "flags.spycraft2.timed": true
  });
  for (const value of [0, -1, "keep", null, undefined, NaN]) assert.equal(roundsDuration(value), null);
});

test("the Console's condition tags name each condition, its rounds left and how to remove it", () => {
  const tags = conditionTags({
    statuses: new Set(["stunned", "prone", "dead"]),
    effects: [{ statuses: new Set(["stunned"]), duration: { value: 2, label: "2 rounds" } }]
  });
  assert.deepEqual(tags, [
    { id: "stunned", name: "Stunned", left: "2 rounds", remove: "Remove Stunned" },
    { id: "prone", name: "Prone", left: "", remove: "Remove Prone" }
  ]);
});
