import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dartingDeclarationPlan, dartingFinalAttackPlan, followUpWeaponEligible } from "../module/rules/darting.mjs";
import { dartingStyleState } from "../module/rules/darting-state.mjs";

const shippedFeats = JSON.parse(readFileSync(new URL("../src/data/feats.json", import.meta.url), "utf8"));
const shippedFeat = pattern => {
  const match = shippedFeats.find(f => pattern.test(f.name))?.name;
  assert.ok(match, `expected shipped feat matching ${pattern}`);
  return match;
};
const FOLLOW_UP_SHOT = shippedFeat(/^follow-up shot$/i);
const HAIL_OF_FIRE = shippedFeat(/^hail of fire$/i);
const TWO_HIT_COMBO = shippedFeat(/^two-hit combo$/i);
const WARRIORS_GRACE = shippedFeat(/^warrior's grace$/i);
const DARTING_WEAPON = shippedFeat(/^darting weapon$/i);

const combat = { id: "c1", started: true, combatantId: "me", round: 3, turn: 0, ownTurnIndex: 0 };
const sys = feats => ({ activeFeatNames: feats, conditionContext: {}, wounds: { value: 4 } });
const declare = (feats, extraAttacks, kind = "followUp") =>
  dartingDeclarationPlan(sys(feats), combat, { extraAttacks, kind, confirmed: true });

test("Follow-up Shot declares one final attack at −2; Hail of Fire two at −4", () => {
  const one = declare([FOLLOW_UP_SHOT], 1);
  assert.deepEqual([one.extraAttacks, one.penalty, one.kind], [1, 2, "followUp"]);
  assert.deepEqual([declare([FOLLOW_UP_SHOT, HAIL_OF_FIRE], 2).penalty], [4]);
  assert.throws(() => declare([FOLLOW_UP_SHOT], 2), /Hail of Fire/);
  assert.throws(() => declare([DARTING_WEAPON], 1), /Follow-up Shot has not been earned/);
  assert.equal(declare([DARTING_WEAPON], 1, "darting").kind, undefined, "Darting records keep their old shape");
});

test("the declared state carries its kind and the full-round penalty", () => {
  const record = { ...declare([FOLLOW_UP_SHOT], 1), id: "d1" };
  const state = dartingStyleState({ dartingStyle: record, dartingCombatContext: combat });
  assert.deepEqual([state.active, state.kind, state.penalty], [true, "followUp", 2]);
  assert.equal(
    dartingStyleState({ dartingStyle: { ...record, kind: "other" }, dartingCombatContext: combat }).needsReview,
    true
  );
});

test("Follow-up Shot's final attacks need a firearm or heavy weapon", () => {
  assert.ok(followUpWeaponEligible({ proficiency: "rifle" }));
  assert.ok(followUpWeaponEligible({ proficiency: "tactical" }));
  assert.equal(followUpWeaponEligible({ proficiency: "edged" }), false);
  const record = { ...declare([FOLLOW_UP_SHOT], 1), id: "d1" };
  const system = { ...sys([FOLLOW_UP_SHOT]), dartingStyle: record, abilities: { str: { mod: 0 } }, size: "Medium" };
  const weapon = (id, proficiency) => ({
    id,
    type: "weapon",
    system: { proficiency, equipped: true, carried: true, quantity: 1, sizeHands: "S/1h" }
  });
  const items = [weapon("gun", "handgun"), weapon("knife", "edged")];
  assert.equal(dartingFinalAttackPlan(system, combat, items, { weaponId: "gun" }).weaponId, "gun");
  assert.throws(() => dartingFinalAttackPlan(system, combat, items, { weaponId: "knife" }), /firearm or heavy weapon/);
});

test("Two-hit Combo and Warrior's Grace use the same tradeoff with unarmed attacks", () => {
  const two = declare([TWO_HIT_COMBO, WARRIORS_GRACE], 2, "twoHit");
  assert.deepEqual([two.kind, two.extraAttacks, two.penalty], ["twoHit", 2, 4]);
  assert.throws(() => declare([TWO_HIT_COMBO], 2, "twoHit"), /Warrior's Grace/);
  const record = { ...declare([TWO_HIT_COMBO], 1, "twoHit"), id: "d2" };
  const system = { ...sys([TWO_HIT_COMBO]), dartingStyle: record, abilities: { str: { mod: 0 } }, size: "Medium" };
  const items = [
    {
      id: "fists",
      type: "weapon",
      system: { proficiency: "unarmed", equipped: true, carried: true, quantity: 1, sizeHands: "-/1h" }
    },
    {
      id: "gun",
      type: "weapon",
      system: { proficiency: "handgun", equipped: true, carried: true, quantity: 1, sizeHands: "S/1h" }
    }
  ];
  assert.throws(() => dartingFinalAttackPlan(system, combat, items, { weaponId: "gun" }), /unarmed attack/);
});
