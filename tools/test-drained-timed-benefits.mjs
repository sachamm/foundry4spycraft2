import test from "node:test";
import assert from "node:assert/strict";
import { mentalLeapRecord, mentalLeapState, endMentalLeapPlan } from "../module/rules/mental-leap.mjs";
import { drainedTimedBenefitRows, drainedTimedBenefitsPlan } from "../module/rules/drained-timed-benefits.mjs";
import { drainedEffectFields, reviewedDrainedBenefits, drainedBenefitProof } from "../module/apps/drained-effects.mjs";
import { preparedBerserkerRageState, berserkerEndPlan } from "../module/rules/berserker.mjs";
import { intenseStanceState, intenseStancePlan, intenseDamage } from "../module/rules/intense-stance.mjs";
import { combatExpertiseState, combatExpertisePlan } from "../module/rules/combat-expertise.mjs";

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

function combatFixture() {
  const combat = { id: "fight", started: true, round: 5, turn: 0, ownTurnIndex: 0, combatantId: "own" };
  return {
    system: {
      bonusPoolCombats: { fight: combat },
      intenseCombatContext: combat,
      berserkerRage: {
        version: 1,
        id: "rage",
        combatId: "fight",
        startRound: 4,
        rounds: 6,
        bonus: 3,
        tier: "Berserker Basics"
      },
      intenseStance: { version: 1, combatId: "fight", combatantId: "own", startRound: 4 }
    },
    flags: { spycraft2: {} }
  };
}

test("Combat Expertise loses only its Defense bonus and cannot redeclare away the original penalty", () => {
  const actor = {
    system: {
      combatExpertise: { combatId: "fight", combatantId: "own", startRound: 4, dueRound: 5, penalty: 3 },
      expertiseCombatContext: { id: "fight", started: true, round: 4, turn: 0, ownTurnIndex: 0, combatantId: "own" },
      activeFeatNames: ["Combat Expertise"],
      defense: { base: 6 }
    }
  };
  const original = structuredClone(actor.system.combatExpertise);
  assert.equal(drainedTimedBenefitRows(actor)[0].kind, "combatExpertise");
  actor.system.drainedBenefitPolicy = drainedTimedBenefitsPlan(actor, { levels: 1 }, { drainedBenefit0: "1" });
  assert.equal(combatExpertiseState(actor.system).active, true);
  assert.equal(combatExpertiseState(actor.system).penalty, 3);
  assert.equal(combatExpertiseState(actor.system).dodgeBonus, 0);
  assert.throws(
    () => combatExpertisePlan(actor.system, actor.system.expertiseCombatContext, { penalty: 1, confirmed: true }),
    /already active/
  );
  actor.system.drainedBenefitPolicy.levels = 0;
  assert.equal(combatExpertiseState(actor.system).dodgeBonus, 3);
  actor.system.expertiseCombatContext.round = 5;
  assert.equal(combatExpertiseState(actor.system).dodgeBonus, 0);
  assert.equal(combatExpertiseState(actor.system).penalty, 0);
  assert.deepEqual(drainedTimedBenefitRows(actor), []);
  assert.deepEqual(actor.system.combatExpertise, original);
});

test("rage and stance choices suppress positive bonuses without ending their original clocks", () => {
  const actor = combatFixture(),
    original = structuredClone(actor.system);
  const rows = drainedTimedBenefitRows(actor);
  assert.deepEqual(
    rows.map(r => r.kind),
    ["berserkerRage", "intenseStance"]
  );
  actor.system.drainedBenefitPolicy = drainedTimedBenefitsPlan(
    actor,
    { levels: 1 },
    { drainedBenefit0: "1", drainedBenefit1: "1" }
  );
  const rage = preparedBerserkerRageState(actor.system);
  assert.equal(rage.active, true);
  assert.equal(rage.remaining, 5);
  assert.equal(rage.bonusSuspended, true);
  assert.equal(intenseStanceState(actor.system).bonus, 0);
  assert.equal(intenseDamage(actor.system, { range: 0, proficiency: "edged" }), 0);
  assert.deepEqual(actor.system.berserkerRage, original.berserkerRage);
  assert.deepEqual(actor.system.intenseStance, original.intenseStance);
  actor.system.drainedBenefitPolicy.levels = 0;
  assert.equal(preparedBerserkerRageState(actor.system).bonusSuspended, undefined);
  assert.equal(intenseDamage(actor.system, { range: 0 }), 2);
});

test("suspended Intense Stance still holds attacks and cannot start another paid-off window", () => {
  const actor = combatFixture();
  actor.system.drainedBenefitPolicy = {
    levels: 1,
    timedBenefitSuspensions: [{ kind: "intenseStance", id: "fight:own:4", untilLosses: 1 }]
  };
  actor.system.intenseCombatContext.round = 4;
  assert.equal(intenseStanceState(actor.system).holding, true);
  actor.system.intenseCombatContext.round = 5;
  actor.system.activeFeatNames = ["Whip Basics"];
  actor.system.combatStance = { version: 1, id: "stance", key: "intense" };
  assert.throws(
    () => intenseStancePlan(actor.system, actor.system.intenseCombatContext, { confirmed: true }),
    /already building/
  );
  actor.system.intenseCombatContext.round = 6;
  assert.equal(intenseStanceState(actor.system).suspended, undefined);
  assert.equal(
    drainedTimedBenefitRows(actor).some(row => row.kind === "intenseStance"),
    false
  );
});

test("losing Berserker qualification cannot grant free calming or remove the aftermath", () => {
  const actor = combatFixture(),
    combat = actor.system.bonusPoolCombats.fight;
  assert.throws(() => berserkerEndPlan(actor.system, combat), /half action/);
  const ended = berserkerEndPlan(actor.system, combat, { actionConfirmed: true });
  assert.deepEqual(ended, { after: "exhausted", minutes: 1, rounds: 1, early: true });
  combat.round = 10;
  assert.deepEqual(berserkerEndPlan(actor.system, combat), { after: "exhausted", minutes: 6, rounds: 6, early: false });
});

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
