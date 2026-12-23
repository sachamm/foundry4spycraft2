import test from "node:test";
import assert from "node:assert/strict";
import { doubleJabFormula, doubleJabPlan, inClosedStance } from "../module/rules/boxing.mjs";
import { COMBAT_STANCES } from "../module/rules/combat-stance.mjs";
import { weaponDamage } from "../module/rules/gear.mjs";
import { rollPipeline } from "../module/rules/roll-pipeline.mjs";
import { hitCard } from "./fixtures/hit-card.mjs";

const fists = { proficiency: "unarmed", damage: "1d4", qualities: "" };
const boxer = stance => ({
  activeFeatNames: ["Boxing Basics"],
  combatStance: stance ? { version: 1, id: "s", key: stance } : null,
  conditionContext: {},
  abilities: { str: { mod: 1 } }
});

test("Double Jab takes 2 from each damage die, never below 1", () => {
  assert.equal(doubleJabFormula("1d4"), "(1d4min3 - 2)");
  assert.equal(doubleJabFormula("2d6"), "(2d6min3 - 4)");
  assert.equal(doubleJabFormula("d8"), "(1d8min3 - 2)");
  // Every face of a d4: max(1, face − 2) equals max(3, face) − 2.
  for (const face of [1, 2, 3, 4]) assert.equal(Math.max(3, face) - 2, Math.max(1, face - 2));
  const plain = weaponDamage(boxer(), fists).formula,
    jab = weaponDamage(boxer(), { ...fists, doubleJab: true }).formula;
  assert.match(jab, /1d4min3 - 2/);
  assert.doesNotMatch(plain, /min3/);
  assert.doesNotMatch(weaponDamage(boxer(), { proficiency: "edged", damage: "1d6", doubleJab: true }).formula, /min3/);
});

test("Double Jab is an unarmed Standard Attack at −2 for a Boxing Basics owner", () => {
  assert.equal(doubleJabPlan(boxer(), fists, {}), null);
  assert.equal(doubleJabPlan(boxer(), fists, { doubleJab: true }).attackBonus, -2);
  assert.ok(doubleJabPlan({ activeFeatNames: [] }, fists, { doubleJab: true }).blocked);
  assert.ok(doubleJabPlan(boxer(), { proficiency: "edged" }, { doubleJab: true }).blocked);
  assert.ok(doubleJabPlan(boxer(), fists, { doubleJab: true, attackAction: "other" }).blocked, "not with a Kick");
  const html = rollPipeline.dialog({
    dialog: "attack",
    actor: { system: boxer() },
    item: { system: fists },
    options: {}
  });
  assert.match(html, /name="doubleJab"/);
});

test("Closed Stance adds +2 unarmed damage only against an opponent sharing the square", () => {
  assert.deepEqual(COMBAT_STANCES.closed, { name: "Closed Stance", feat: "Boxing Basics", page: 184 });
  assert.ok(inClosedStance(boxer("closed")));
  assert.equal(inClosedStance(boxer("shifting")), false);
  const base = weaponDamage(boxer("closed"), fists).bonus;
  assert.equal(weaponDamage(boxer("closed"), { ...fists, closedStanceTarget: true }).bonus - base, 2);
  assert.equal(
    weaponDamage(boxer(), { ...fists, closedStanceTarget: true }).bonus,
    weaponDamage(boxer(), fists).bonus,
    "out of the stance"
  );
  const html = rollPipeline.dialog({
    dialog: "damage",
    actor: { system: boxer("closed"), limitedUseStatus: [] },
    item: { system: fists },
    attackBonusHits: [],
    automaticAttackBonus: null,
    sideHits: [],
    targetChoices: { actors: [], selected: "" },
    trickSneakHit: null
  });
  assert.match(html, /name="closedStanceTarget"/);
});

test("Boxing Moves: Knock Out and Wallop ride an unarmed Standard Attack; one unarmed trick per action", async () => {
  const { boxingTrickPlan, boxingTrickDamageNote } = await import("../module/rules/boxing.mjs");
  const owner = { activeFeatNames: ["Boxing Moves", "Boxing Basics", "Kicking Moves"] };
  assert.equal(boxingTrickPlan(owner, fists, { trick: "wallop" }).name, "Wallop");
  assert.ok(boxingTrickPlan({ activeFeatNames: [] }, fists, { trick: "wallop" }).blocked);
  assert.ok(boxingTrickPlan(owner, fists, { trick: "knockOut", attackAction: "other" }).blocked);
  assert.match(boxingTrickDamageNote("wallop", 7), /DC 17/);
  assert.match(
    boxingTrickDamageNote("knockOut", 13, { system: { abilities: { con: { value: 12 } } } }),
    /exceeds .* 12; .*unconscious/
  );
  assert.match(
    boxingTrickDamageNote("knockOut", 12, { system: { abilities: { con: { value: 12 } } } }),
    /does not exceed/
  );
  assert.match(boxingTrickDamageNote("knockOut", 9), /if 9 damage exceeds/);
  const { unarmedTrickClash } = await import("../module/rules/boxing.mjs");
  assert.match(unarmedTrickClash({ doubleJab: true, boxingTrick: "wallop" }), /Only one/);
  assert.match(unarmedTrickClash({ kickTrick: "backFlip", boxingTrick: "wallop" }), /Only one/);
  assert.equal(unarmedTrickClash({ boxingTrick: "wallop" }), "");
});

test("a recorded Double Jab hit has one damage step: it rolls the reduced dice and answers the hit", async () => {
  const card = hitCard({ doubleJab: { version: 1 } });
  assert.deepEqual(card.damageButtons(), [["Roll Double Jab damage", "primary", "rollDamage"]]);
  assert.deepEqual(card.ruleOptions(), { doubleJab: true });
  const damage = (await card.rollStep()).flags.spycraft2;
  assert.equal(damage.doubleJab, true);
  assert.equal(damage.formula, "max(1, (1d4min3 - 2) + (2))");
  assert.deepEqual(damage.sourceAttack, card.link);
  assert.deepEqual(card.damageButtons(), []);
});

test("a Knock Out thrown as a Double Jab rolls once from the card's damage step, with both rules", async () => {
  const card = hitCard({ doubleJab: { version: 1 }, boxingTrick: { key: "knockOut", name: "Knock Out" } });
  assert.deepEqual(card.damageButtons(), [["Roll Knock Out damage", "primary", "rollDamage"]]);
  assert.deepEqual(card.ruleOptions(), { doubleJab: true });
  const rolled = await card.rollStep();
  assert.equal(rolled.flags.spycraft2.doubleJab, true);
  assert.deepEqual(rolled.flags.spycraft2.sourceAttack, card.link);
  assert.equal(card.attack.flags.spycraft2.boxingDamage, rolled.uuid);
  assert.equal(card.notes.length, 1);
  assert.match(card.notes[0], /^Knock Out: if 5 damage/);
  assert.deepEqual(card.damageButtons(), []);
});

test("a boxing hit confirmed without a resolution keeps each move's own damage button", () => {
  const card = hitCard(
    { doubleJab: { version: 1 }, boxingTrick: { key: "wallop", name: "Wallop" } },
    { recorded: false }
  );
  assert.deepEqual(card.damageButtons(), [
    ["Roll Double Jab damage", "", ""],
    ["Roll Wallop damage", "", ""]
  ]);
});

test("a recorded boxing hit's damage step still asks for the other damage choices, such as Closed Stance", async () => {
  const card = hitCard({ boxingTrick: { key: "wallop", name: "Wallop" } });
  card.a.system.activeFeatNames = ["Boxing Basics"];
  card.a.system.combatStance = { version: 1, id: "s", key: "closed" };
  const asked = [],
    dialogs = foundry.applications.api.DialogV2,
    input = dialogs.input;
  dialogs.input = async options => {
    asked.push(options.content);
    return { closedStanceTarget: true, includeSneakAttack: false };
  };
  try {
    const damage = (await card.rollStep()).flags.spycraft2;
    assert.equal(asked.length, 1, "the damage dialog opens");
    assert.match(asked[0], /name="closedStanceTarget"/);
    assert.equal(damage.closedStanceTarget, true);
    assert.equal(damage.formula, "max(1, 1d4 + (4))", "Closed Stance's +2 is added");
    assert.deepEqual(damage.sourceAttack, card.link);
    assert.match(card.notes[0], /^Wallop: /);
  } finally {
    dialogs.input = input;
  }
});

test("a Pummel with a boxing trick keeps the trick's own damage button: the card has no shared damage step", () => {
  const card = hitCard({ pummel: true, boxingTrick: { key: "wallop", name: "Wallop" } });
  assert.deepEqual(card.damageButtons(), [
    ["Roll Pummel damage", "", ""],
    ["Roll Wallop damage", "", ""]
  ]);
});
