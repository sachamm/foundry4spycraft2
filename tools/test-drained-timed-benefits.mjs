import test from "node:test";
import assert from "node:assert/strict";
import { mentalLeapRecord, mentalLeapState, endMentalLeapPlan } from "../module/rules/mental-leap.mjs";
import { drainedTimedBenefitRows, drainedTimedBenefitsPlan } from "../module/rules/drained-timed-benefits.mjs";
import { drainedEffectFields, reviewedDrainedBenefits, drainedBenefitProof } from "../module/apps/drained-effects.mjs";

function fixture() {
  const system = {
    classLevels: { schemer: 9 },
    worldTime: 0,
    actionDice: { max: 5, value: 1 },
    usagePeriods: { session: "original" },
    mentalLeaps: []
  };
  system.mentalLeaps = [
    mentalLeapRecord(system, { id: "first", ability: "int" }),
    mentalLeapRecord(system, { id: "second", ability: "wis" })
  ];
  return { type: "agent", system, flags: { spycraft2: {} } };
}

test("each active timed benefit needs an explicit decision tied to its own original history", () => {
  const actor = fixture(),
    before = structuredClone(actor.system),
    rows = drainedTimedBenefitRows(actor);
  assert.deepEqual(
    rows.map(r => r.key),
    ["mentalLeap:first", "mentalLeap:second"]
  );
  assert.throws(() => reviewedDrainedBenefits(actor, { levels: 2 }, { drainedBenefit0: "1" }), /Choose whether/);
  for (const value of ["", true, -1, 3, "1.5"])
    assert.throws(
      () => drainedTimedBenefitsPlan(actor, { levels: 2 }, { drainedBenefit0: value, drainedBenefit1: "0" }),
      /Choose whether/
    );
  const record = reviewedDrainedBenefits(
    actor,
    { levels: 2 },
    { timedBenefitChoices: { "mentalLeap:first": 1, "mentalLeap:second": 0 } }
  );
  assert.deepEqual(record.timedBenefitSuspensions, [{ kind: "mentalLeap", id: "first", untilLosses: 1 }]);
  assert.deepEqual(actor.system, before);
});

test("suspension removes only the chosen bonus; recovery uses the original time and never refunds a use", () => {
  const actor = fixture(),
    original = structuredClone(actor.system.mentalLeaps);
  actor.system.drainedBenefitPolicy = drainedTimedBenefitsPlan(
    actor,
    { levels: 2 },
    { drainedBenefit0: "1", drainedBenefit1: "2" }
  );
  actor.system.worldTime = 18;
  let state = mentalLeapState(actor.system);
  assert.equal(state.bonuses.int, 0);
  assert.equal(state.bonuses.wis, 0);
  assert.equal(state.rows[0].remainingSeconds, 42);
  assert.equal(state.rows[0].suspended, true);
  actor.system.drainedBenefitPolicy.levels = 1;
  state = mentalLeapState(actor.system);
  assert.equal(state.bonuses.int, 0);
  assert.equal(state.bonuses.wis, 5);
  actor.system.drainedBenefitPolicy = null;
  assert.equal(mentalLeapState(actor.system).bonuses.int, 5);
  assert.deepEqual(actor.system.mentalLeaps, original);
  assert.equal(actor.system.actionDice.value, 1);
});

test("original exhaustion and unconsciousness consequences remain while bonuses are suspended", () => {
  const actor = fixture();
  actor.system.drainedBenefitPolicy = {
    levels: 2,
    timedBenefitSuspensions: [
      { kind: "mentalLeap", id: "first", untilLosses: 1 },
      { kind: "mentalLeap", id: "second", untilLosses: 1 }
    ]
  };
  actor.system.worldTime = 60;
  const state = mentalLeapState(actor.system);
  assert.equal(state.exhausted, true);
  assert.equal(state.unconscious, true);
  assert.equal(state.bonuses.str, -6);
  assert.equal(state.bonuses.dex, -6);
  actor.system.drainedBenefitPolicy.levels = 0;
  assert.equal(mentalLeapState(actor.system).bonuses.int, 0);
  assert.deepEqual(drainedTimedBenefitRows(actor), []);
});

test("ending a suspended boost early keeps its original short exhaustion period", () => {
  const actor = fixture();
  actor.system.mentalLeaps.splice(1);
  actor.system.drainedBenefitPolicy = {
    levels: 1,
    timedBenefitSuspensions: [{ kind: "mentalLeap", id: "first", untilLosses: 1 }]
  };
  actor.system.worldTime = 18;
  const ended = endMentalLeapPlan(actor.system, actor.system.mentalLeaps[0], { freeActionConfirmed: true });
  actor.system.mentalLeaps = [ended];
  assert.equal(mentalLeapState(actor.system).exhausted, true);
  actor.system.worldTime = 54;
  assert.equal(mentalLeapState(actor.system).exhausted, false);
});

test("forms retain suspended choices and their proof detects changes to the original use", () => {
  const actor = fixture();
  actor.flags.spycraft2.drained = {
    levels: 1,
    timedBenefitSuspensions: [{ kind: "mentalLeap", id: "first", untilLosses: 1 }]
  };
  const fields = drainedEffectFields(actor, 1).filter(f => "select" in f);
  assert.equal(fields[0].selected, 1);
  assert.equal(fields[1].selected, "");
  const before = drainedBenefitProof(actor);
  actor.system.mentalLeaps[0].bonus = 6;
  assert.notDeepEqual(drainedBenefitProof(actor), before);
});
