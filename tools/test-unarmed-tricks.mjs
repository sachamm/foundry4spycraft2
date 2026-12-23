import test from "node:test";
import assert from "node:assert/strict";
import {
  UNARMED_TRICKS,
  unarmedTrickPlan,
  unarmedTrickNote,
  unarmedTrickDamageNote,
  halvesSneakDamage,
  inReadyStance
} from "../module/rules/unarmed-tricks.mjs";
import { unarmedTrickClash } from "../module/rules/boxing.mjs";
import { COMBAT_STANCES } from "../module/rules/combat-stance.mjs";
import { rollPipeline } from "../module/rules/roll-pipeline.mjs";
import { hitCard } from "./fixtures/hit-card.mjs";

const fists = { proficiency: "unarmed", damage: "1d4", qualities: "" };
const owner = feats => ({ activeFeatNames: feats, conditionContext: {} });

test("each trick needs its feat, an unarmed attack and the right action", () => {
  const vp = owner(["Vital Points Moves"]);
  assert.deepEqual(
    [
      unarmedTrickPlan(vp, fists, { trick: "nerveJam" }).attackBonus,
      unarmedTrickPlan(vp, fists, { trick: "nerveJam" }).threatIncrease
    ],
    [-4, 1]
  );
  assert.equal(unarmedTrickPlan(vp, fists, { trick: "spike" }).threatIncrease, 1);
  assert.ok(unarmedTrickPlan(vp, fists, { trick: "oneFinger" }).blocked, "needs a flat-footed target");
  assert.equal(unarmedTrickPlan(vp, fists, { trick: "oneFinger", flatFootedTarget: true }).threatIncrease, 4);
  assert.ok(unarmedTrickPlan(owner([]), fists, { trick: "spike" }).blocked);
  assert.ok(unarmedTrickPlan(vp, { proficiency: "edged" }, { trick: "spike" }).blocked);
  assert.ok(
    unarmedTrickPlan(vp, fists, { trick: "spike", kick: true, attackAction: "other" }).blocked,
    "not on a Kick"
  );
  const rolling = owner(["Rolling Moves"]);
  assert.equal(unarmedTrickPlan(rolling, fists, { trick: "sway", kick: true, attackAction: "other" }).blocked, false);
  assert.equal(unarmedTrickPlan(rolling, fists, { trick: "circle" }).blocked, false);
  assert.equal(unarmedTrickPlan(owner(["Wrestling Moves"]), fists, { trick: "clothesline" }).qualities, "TKD");
});

test("notes state each effect; save tricks give the DC from the damage", () => {
  assert.match(
    unarmedTrickNote({ key: "rabbitPunch" }),
    /attack -4; threat range \+1; on a threat or critical hit the target is nauseated for 1 round \(p\.185\)/
  );
  assert.match(unarmedTrickNote({ key: "haymaker" }), /Fortitude save \(DC 10 \+ damage\) or is nauseated/);
  assert.match(unarmedTrickNote({ key: "leap" }), /don’t block you/);
  assert.equal(
    unarmedTrickDamageNote("lowBlow", 6),
    "Low Blow: the target makes a Fortitude save, DC 16, or is sickened for 1d4 rounds (p.185)."
  );
  assert.match(unarmedTrickDamageNote("eyeGouge", 9), /Reflex save, DC 19, or is blinded/);
  assert.equal(unarmedTrickDamageNote("spike", 9), "");
  assert.equal(Object.keys(UNARMED_TRICKS).length, 19);
  assert.equal(
    unarmedTrickDamageNote("oneTwo", 7),
    "One-Two: if the attack beat Defense by 4 or more, the damage is doubled to 14 (p.185)."
  );
  assert.match(unarmedTrickNote({ key: "vitalize" }), /1 wound point and 1d6 vitality/);
  assert.equal(unarmedTrickPlan(owner(["Brawling Supremacy"]), fists, { trick: "oneTwo" }).blocked, false);
});

test("one unarmed trick per action, Ready Stance, and Dirty Fighting Basics halves sneak damage suffered", () => {
  assert.match(unarmedTrickClash({ unarmedTrick: "spike", doubleJab: true }), /Only one/);
  assert.equal(unarmedTrickClash({ unarmedTrick: "spike" }), "");
  assert.deepEqual(COMBAT_STANCES.ready, { name: "Ready Stance", feat: "Dirty Fighting Basics", page: 185 });
  assert.ok(
    inReadyStance({
      activeFeatNames: ["Dirty Fighting Basics"],
      combatStance: { version: 1, id: "r", key: "ready" },
      conditionContext: {}
    })
  );
  assert.ok(halvesSneakDamage(owner(["Dirty Fighting Basics"])));
  assert.equal(halvesSneakDamage(owner([])), false);
  assert.equal(halvesSneakDamage(null), false);
  const html = rollPipeline.dialog({
    dialog: "attack",
    actor: { system: owner(["Vital Points Moves", "Rolling Moves"]) },
    item: { system: fists },
    options: {}
  });
  assert.match(html, /name="unarmedTrick"/);
  assert.match(html, /Nerve Jam \(Vital Points Moves\)/);
  assert.doesNotMatch(html, /Eye Gouge/);
});

test("a recorded trick hit has one damage step: it rolls the trick's damage, answers the hit and says what follows", async () => {
  const roll = hitCard({ unarmedTrick: { key: "roll", name: "Roll" } });
  assert.deepEqual(roll.damageButtons(), [["Roll Roll damage", "primary", "rollDamage"]]);
  assert.deepEqual(roll.ruleOptions(), { unarmedTrick: "roll", kick: false, includeSneakAttack: false });
  const rolled = await roll.rollStep();
  assert.equal(rolled.flags.spycraft2.formula, "max(1, 1d4 + (3))", "Roll adds 1 damage");
  assert.deepEqual(rolled.flags.spycraft2.sourceAttack, roll.link);
  assert.equal(roll.attack.flags.spycraft2.unarmedTrickDamage, rolled.uuid);
  assert.deepEqual(roll.damageButtons(), []);

  // A trick thrown as a Kick: one roll with both rules, and the trick's line about the damage.
  const oneTwo = hitCard({ kick: { countCost: 0 }, unarmedTrick: { key: "oneTwo", name: "One-Two" } });
  assert.deepEqual(oneTwo.damageButtons(), [["Roll One-Two damage", "primary", "rollDamage"]]);
  assert.deepEqual(oneTwo.ruleOptions(), { unarmedTrick: "oneTwo", kick: true, includeSneakAttack: false });
  const kicked = (await oneTwo.rollStep()).flags.spycraft2;
  assert.equal(kicked.kick, true);
  assert.equal(kicked.formula, "max(1, 1d4 + (4))");
  assert.deepEqual(kicked.sourceAttack, oneTwo.link);
  assert.match(oneTwo.notes[0], /^One-Two: .* doubled to 10 /);
});

test("a trick that changes no damage leaves the plain damage step; unresolved hits keep the trick's own button", () => {
  const spike = hitCard({ unarmedTrick: { key: "spike", name: "Spike" } });
  assert.deepEqual(spike.damageButtons(), [["Roll damage", "primary", "rollDamage"]]);
  assert.equal(spike.ruleOptions(), null);
  const unresolved = hitCard({ unarmedTrick: { key: "roll", name: "Roll" } }, { recorded: false });
  assert.deepEqual(unresolved.damageButtons(), [["Roll Roll damage", "", ""]]);
});
