import test from "node:test";
import assert from "node:assert/strict";
import { kickPlan, kickCountCost, kickDamageBonus, unarmedWeapon, shiftingStanceNote } from "../module/rules/kick.mjs";
import { circlingDefensePlan } from "../module/rules/knife-basics.mjs";
import { COMBAT_STANCES } from "../module/rules/combat-stance.mjs";
import { weaponDamage } from "../module/rules/gear.mjs";
import { rollPipeline } from "../module/rules/roll-pipeline.mjs";
import { hitCard } from "./fixtures/hit-card.mjs";

const fists = { proficiency: "unarmed", damage: "1d4", qualities: "" };

test("a Kick is an unarmed attack that costs 2 Initiative Count, or none with Kicking Basics", () => {
  assert.ok(unarmedWeapon(fists));
  assert.ok(unarmedWeapon({ proficiency: "blunt", qualities: "NKL" }), "knuckles count");
  assert.equal(unarmedWeapon({ proficiency: "edged" }), false);
  assert.equal(kickPlan({}, fists), null);
  assert.equal(kickPlan({ activeFeatNames: [] }, fists, { kick: true }).countCost, 2);
  assert.equal(kickPlan({ activeFeatNames: ["Kicking Basics"] }, fists, { kick: true }).countCost, 0);
  assert.equal(kickCountCost({ activeFeatNames: ["Kicking Basics"] }), 0);
  assert.ok(kickPlan({}, { proficiency: "edged" }, { kick: true }).blocked);
  const read = rollPipeline.read({ dialog: "attack", actor: {}, item: { system: fists }, entered: { kick: true } }, {});
  assert.equal(read.kick, true);
  assert.equal(read.attackAction, "other", "a Kick is not a Standard Attack");
});

test("Kick damage adds a positive Strength modifier once more", () => {
  const strong = { abilities: { str: { mod: 3 } } },
    weak = { abilities: { str: { mod: -1 } } };
  assert.equal(kickDamageBonus(strong), 3);
  assert.equal(kickDamageBonus(weak), 0);
  const plain = weaponDamage(strong, fists),
    kicked = weaponDamage(strong, { ...fists, kick: true });
  assert.equal(kicked.bonus - plain.bonus, 3);
  assert.equal(
    weaponDamage(strong, { proficiency: "edged", damage: "1d6", kick: true }).bonus,
    weaponDamage(strong, { proficiency: "edged", damage: "1d6" }).bonus
  );
});

test("Shifting Stance halves the target's dodge bonus, rounded up, against a confirmed unarmed attack", () => {
  assert.deepEqual(COMBAT_STANCES.shifting, { name: "Shifting Stance", feat: "Kicking Basics", page: 186 });
  const attacker = {
    activeFeatNames: ["Kicking Basics"],
    combatStance: { version: 1, id: "s", key: "shifting" },
    conditionContext: {}
  };
  const halved = circlingDefensePlan({ attackerSystem: attacker, unarmedConfirmed: true, dodgeBonus: 5 });
  assert.equal(halved.retainedDodgeBonus, 3);
  assert.equal(halved.dodgeReduction, 2);
  assert.equal(halved.shifting, true);
  assert.equal(circlingDefensePlan({ attackerSystem: attacker, dodgeBonus: 5 }).dodgeReduction, 0, "unconfirmed");
  assert.throws(() =>
    circlingDefensePlan({ attackerSystem: attacker, ranged: true, unarmedConfirmed: true, dodgeBonus: 5 })
  );
  assert.match(shiftingStanceNote(attacker, fists, false), /free far side/);
  assert.equal(shiftingStanceNote(attacker, { proficiency: "edged" }, false), "");
  const circling = {
    activeFeatNames: ["Knife Basics"],
    combatStance: { version: 1, id: "c", key: "circling" },
    conditionContext: {}
  };
  assert.equal(
    circlingDefensePlan({ attackerSystem: circling, unoccupiedAdjacentConfirmed: true, dodgeBonus: 5 })
      .retainedDodgeBonus,
    3,
    "Circling is unchanged"
  );
});

test("Kicking Moves tricks: Back Flip on a Kick or unarmed Standard Attack; Guillotine and Power Kick need a Kick", async () => {
  const { kickTrickPlan, kickTrickNote, kickDamageWeapon, KICK_TRICKS } = await import("../module/rules/kick.mjs");
  const owner = { activeFeatNames: ["Kicking Moves"] };
  assert.deepEqual(Object.keys(KICK_TRICKS), ["backFlip", "guillotine", "powerKick"]);
  assert.equal(kickTrickPlan(owner, fists, { trick: "backFlip", attackAction: "standard" }).blocked, false);
  assert.equal(kickTrickPlan(owner, fists, { trick: "backFlip", kick: true, attackAction: "other" }).blocked, false);
  assert.ok(
    kickTrickPlan(owner, fists, { trick: "backFlip", attackAction: "other" }).blocked,
    "not a Kick or Standard Attack"
  );
  assert.ok(kickTrickPlan(owner, fists, { trick: "guillotine", attackAction: "standard" }).blocked);
  const g = kickTrickPlan(owner, fists, { trick: "guillotine", kick: true });
  assert.deepEqual([g.attackBonus, g.threatIncrease], [-4, 1]);
  assert.match(kickTrickNote(g), /DC 10 \+ damage/);
  assert.ok(kickTrickPlan({ activeFeatNames: [] }, fists, { trick: "powerKick", kick: true }).blocked);
  assert.ok(kickTrickPlan(owner, { proficiency: "edged" }, { trick: "powerKick", kick: true }).blocked);
  assert.equal(kickDamageWeapon({ qualities: "" }, "powerKick").qualities, "AP (2), TKD");
  assert.equal(kickDamageWeapon({ qualities: "NKL" }, "powerKick").qualities, "NKL, AP (2), TKD");
  assert.equal(kickDamageWeapon({ qualities: "NKL" }, "backFlip").qualities, "NKL");
  const strong = { abilities: { str: { mod: 2 } } };
  assert.match(
    weaponDamage(strong, { ...fists, kick: true, qualities: "AP (2), TKD" }).effectiveQualities ?? "AP (2), TKD",
    /TKD/
  );
});

test("a recorded Kick hit has one damage step: it rolls Kick damage and answers the hit", async () => {
  const card = hitCard({ kick: { countCost: 2 }, kickTrick: { key: "powerKick", name: "Power Kick" } });
  assert.deepEqual(card.damageButtons(), [["Roll Kick damage", "primary", "rollDamage"]]);
  assert.ok(
    card.controls().some(c => /Initiative Count/.test(c.label)),
    "the Kick's Count cost stays on the card"
  );
  assert.deepEqual(card.ruleOptions(), { kick: true, kickTrick: "powerKick", includeSneakAttack: false });
  const plain = (await card.a.rollDamage(card.weapon, { includeSneakAttack: false })).flags.spycraft2,
    damage = (await card.rollStep()).flags.spycraft2;
  assert.equal(plain.formula, "max(1, 1d4 + (2))");
  assert.equal(damage.formula, "max(1, 1d4 + (4))", "the Strength modifier counts twice");
  assert.equal(damage.kick, true);
  assert.equal(damage.kickTrick, "powerKick");
  assert.equal(damage.weaponQualities, "AP (2), TKD");
  assert.deepEqual(damage.sourceAttack, card.link);
  assert.deepEqual(card.damageButtons(), [], "the hit has its damage: nothing is left to roll");
});

test("a damage roll from the sheet that answers a Kick hit is Kick damage too", async () => {
  const card = hitCard({ kick: { countCost: 0 } });
  const damage = (await card.a.rollDamage(card.weapon, { quick: true, sourceAttack: card.link })).flags.spycraft2;
  assert.equal(damage.kick, true);
  assert.equal(damage.formula, "max(1, 1d4 + (4))");
  assert.deepEqual(damage.sourceAttack, card.link);
  assert.deepEqual(card.damageButtons(), []);
});

test("a Kick hit confirmed without a resolution keeps the Kick's own damage button", async () => {
  const card = hitCard({ kick: { countCost: 0 } }, { recorded: false });
  assert.deepEqual(card.damageButtons(), [["Roll Kick damage", "", ""]]);
  const before = card.messages.length;
  await card
    .controls()
    .find(c => c.label === "Roll Kick damage")
    .run();
  const damage = card.messages[before].flags.spycraft2;
  assert.equal(damage.kick, true);
  assert.equal(damage.sourceAttack, null);
});

test("an attack with no rule of its own keeps the plain damage step", async () => {
  const card = hitCard();
  assert.deepEqual(card.damageButtons(), [["Roll damage", "primary", "rollDamage"]]);
  assert.equal(card.ruleOptions(), null);
  const damage = (await card.rollStep()).flags.spycraft2;
  assert.equal(damage.formula, "max(1, 1d4 + (2))");
  assert.equal(damage.kick, false);
  assert.deepEqual(damage.sourceAttack, card.link);
});
