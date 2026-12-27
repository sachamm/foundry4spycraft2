import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { actor, opts } from "./fixtures/side-stance.mjs";
import {
  conversionChoice,
  conversionKinds,
  convertedDamageProfile,
  damageConversionPlan,
  normalDamageType
} from "../module/rules/damage-conversion.mjs";
import { damageProfile } from "../module/rules/damage-application.mjs";
import { quickApplyInput } from "../module/apps/damage-application.mjs";
import { rollPipeline } from "../module/rules/roll-pipeline.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";

// The three compendium weapons the two readers used to disagree about (src/data/equipment.json).
const SHIELD = { proficiency: "blunt", damage: "1d4 sub", qualities: "INA (–2)" },
  STUN_MELEE = { proficiency: "blunt", damage: "5d4 electrical", qualities: "FIN" },
  STUN_RANGED = { proficiency: "blunt", damage: "3d8 electrical", qualities: "—" },
  KNIFE = { proficiency: "edged", damage: "1d6", qualities: "" };
const sys = { activeFeatNames: [] };

test("a weapon's normal damage kind is the one its damage card reads, for every weapon in the gear data", async () => {
  const gear = JSON.parse(await readFile(new URL("../src/data/equipment.json", import.meta.url), "utf8"));
  const weapons = [];
  (function walk(node) {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === "object") {
      if (typeof node.damage === "string" && typeof node.proficiency === "string") weapons.push(node);
      Object.values(node).forEach(walk);
    }
  })(gear);
  assert.ok(weapons.length > 100, "the gear data lists its weapons");
  for (const w of weapons)
    assert.equal(normalDamageType(w), damageProfile(w.damage, w.qualities).kind, `${w.name}: ${w.damage}`);
  for (const name of ["Shield", "Stun gun, melee", "Stun gun, ranged"])
    assert.equal(normalDamageType(weapons.find(w => w.name === name)), "subdual", name);
});

test("a weapon that already deals subdual damage is offered lethal instead, never a penalty for no change", () => {
  assert.deepEqual(conversionKinds(damageProfile(SHIELD.damage, SHIELD.qualities)), { from: "subdual", to: "lethal" });
  const plan = damageConversionPlan(sys, SHIELD, { id: "w" }, { convert: true });
  assert.equal(plan.blocked, false);
  assert.deepEqual([plan.from, plan.to, plan.attackPenalty], ["subdual", "lethal", -4]);
  const html = rollPipeline.dialog({
    dialog: "attack",
    actor: actor(),
    item: { system: SHIELD },
    options: {},
    preview: { range: 10 },
    esc: escapeHTML
  });
  assert.match(html, /name="damageConversion"[^<]*\/> Deal lethal damage instead of subdual/);
  assert.doesNotMatch(html, /Deal subdual damage instead of lethal/);
});

test("damage whose type settles its kind offers no conversion and refuses a declared one", () => {
  const html = system =>
    rollPipeline.dialog({
      dialog: "attack",
      actor: actor(),
      item: { system },
      options: {},
      preview: { range: 10 },
      esc: escapeHTML
    });
  for (const weapon of [
    STUN_MELEE,
    STUN_RANGED,
    { proficiency: "edged", damage: "1d6 fire" },
    { proficiency: "hurled", damage: "2d6 acid" },
    { proficiency: "exoticBlunt", damage: "1d8 stress" }
  ]) {
    assert.equal(conversionKinds(damageProfile(weapon.damage, weapon.qualities)), null, weapon.damage);
    assert.doesNotMatch(html(weapon), /name="damageConversion"/, weapon.damage);
    const plan = damageConversionPlan(sys, weapon, { id: "w" }, { convert: true });
    assert.equal(plan.blocked, true, weapon.damage);
    assert.match(plan.reason, /cannot be converted/);
  }
  assert.match(html(KNIFE), /Deal subdual damage instead of lethal/);
});

test("a declared conversion changes only the kind it was declared from, once, and never a fixed type", () => {
  const toSubdual = { blocked: false, version: 1, from: "lethal", to: "subdual", attackPenalty: -4, waivedBy: null },
    lethal = damageProfile("1d6 AP (2)"),
    converted = convertedDamageProfile(lethal, toSubdual);
  assert.deepEqual(converted, { ...lethal, kind: "subdual", convertedFrom: "lethal" });
  assert.deepEqual(convertedDamageProfile(converted, toSubdual), converted, "applying it twice changes nothing");
  assert.equal(convertedDamageProfile(lethal, null), lethal);
  assert.equal(convertedDamageProfile(lethal, { ...toSubdual, blocked: true }), lethal);
  assert.equal(convertedDamageProfile(lethal, { ...toSubdual, from: "subdual", to: "lethal" }), lethal);
  assert.equal(convertedDamageProfile(lethal, { ...toSubdual, to: "stress" }), lethal);
  for (const text of ["2d6 acid", "1d6 fire", "3d8 electrical", "1d8 stress"])
    assert.equal(convertedDamageProfile(damageProfile(text), toSubdual).convertedFrom, undefined, text);
  assert.equal(conversionChoice(toSubdual), "lethalToSubdual");
  assert.equal(conversionChoice({ ...toSubdual, from: "subdual", to: "lethal" }), "subdualToLethal");
  assert.equal(conversionChoice(null), "none");
  assert.equal(conversionChoice({ ...toSubdual, blocked: true }), "none");
});

/** A fencer whose sword hit Actor.target, with or without a declared conversion, and the attack's own card. */
async function hit({ convert = true, system = {}, feats = [] } = {}) {
  // The fixture's dice stand in for Foundry's: the hit ledger keeps what was rolled.
  Roll.prototype.toJSON ??= function () {
    return { total: this.total };
  };
  const a = actor(),
    w = a.items[0];
  Object.assign(w.system, system);
  a.system.combatStance = null;
  a.system.activeFeatNames.push(...feats);
  const keep = a.update;
  a.update = async patch => {
    for (const [path, value] of Object.entries(patch)) {
      if (!path.startsWith("flags.")) {
        await keep({ [path]: value });
        continue;
      }
      const parts = path.split(".");
      let at = a;
      for (const part of parts.slice(0, -1)) at = at[part] ??= {};
      at[parts.at(-1)] = structuredClone(value);
    }
    return a;
  };
  const attack = await a.rollAttack(w, { ...opts(), ...(convert ? { damageConversion: true } : {}) }),
    check = attack.flags.spycraft2;
  Object.assign(check, {
    resolved: true,
    successConfirmed: true,
    attackResolution: { hit: true, hits: 1, targetUuid: "Actor.target", total: check.effectiveTotal, defense: 10 }
  });
  return { a, w, attack, sourceAttack: { uuid: attack.uuid, targetUuid: "Actor.target", ranged: false } };
}

test("a converted attack's damage card and its one-press apply carry the converted kind", async () => {
  const { a, w, attack, sourceAttack } = await hit();
  assert.equal(attack.flags.spycraft2.attackContext.damageConversion.to, "subdual");
  const card = await a.rollDamage(w, { sourceAttack }),
    check = card.flags.spycraft2;
  assert.equal(check.damageProfile.kind, "subdual");
  assert.equal(check.damageProfile.convertedFrom, "lethal");
  assert.match(check.baseFlavor, /subdual damage instead of lethal/);
  assert.equal(quickApplyInput(card, "Actor.target").kind, "subdual");
  // The card keeps the kind by itself: the attack card may be deleted before the damage is applied.
  game.messages.splice(game.messages.indexOf(attack), 1);
  assert.equal(fromUuidSync(attack.uuid), null);
  assert.equal(quickApplyInput(card, "Actor.target").kind, "subdual");
});

test("an attack that declared no conversion deals the weapon's own kind", async () => {
  const { a, w, sourceAttack } = await hit({ convert: false });
  const card = await a.rollDamage(w, { sourceAttack });
  assert.equal(card.flags.spycraft2.damageProfile.kind, "lethal");
  assert.equal(card.flags.spycraft2.damageProfile.convertedFrom, undefined);
  assert.doesNotMatch(card.flags.spycraft2.baseFlavor, /instead of/);
  assert.equal(quickApplyInput(card, "Actor.target").kind, "lethal");
});

test("a subdual weapon converted to lethal applies lethal damage", async () => {
  const { a, w, attack, sourceAttack } = await hit({ system: { damage: "1d4 sub" } });
  assert.deepEqual(
    [
      attack.flags.spycraft2.attackContext.damageConversion.from,
      attack.flags.spycraft2.attackContext.damageConversion.to
    ],
    ["subdual", "lethal"]
  );
  const card = await a.rollDamage(w, { sourceAttack });
  assert.equal(card.flags.spycraft2.damageProfile.kind, "lethal");
  assert.match(card.flags.spycraft2.baseFlavor, /lethal damage instead of subdual/);
  assert.equal(quickApplyInput(card, "Actor.target").kind, "lethal");
});

test("a damage card rolled before the kind was kept on it still reads the conversion from its attack", async () => {
  const { a, w, sourceAttack } = await hit();
  const card = await a.rollDamage(w, { sourceAttack });
  card.flags.spycraft2.damageProfile = damageProfile("1d6");
  assert.equal(quickApplyInput(card, "Actor.target").kind, "subdual");
});

test("the damage dialog starts from the conversion the attack declared", async () => {
  const { a, w, attack } = await hit();
  const html = attackFacts =>
    rollPipeline.dialog({
      dialog: "damage",
      actor: a,
      item: w,
      attackBonusHits: [],
      sideHits: [],
      targetChoices: { actors: [], selected: "" },
      attackFacts
    });
  const declared = html(attack.flags.spycraft2.attackContext);
  assert.match(declared, /name="damageMode"/);
  assert.match(declared, /<option value="lethalToSubdual" selected>/);
  assert.doesNotMatch(declared, /<option value="(lethal|subdual|subdualToLethal)" selected>/);
  const plain = html({ ...attack.flags.spycraft2.attackContext, damageConversion: null });
  assert.match(plain, /<option value="lethal" selected>/);
  assert.doesNotMatch(plain, /<option value="(subdual|lethalToSubdual|subdualToLethal)" selected>/);
  const reverse = html({
    ...attack.flags.spycraft2.attackContext,
    damageConversion: { blocked: false, version: 1, from: "subdual", to: "lethal", attackPenalty: -4, waivedBy: null }
  });
  assert.match(reverse, /<option value="subdualToLethal" selected>/);
  assert.doesNotMatch(reverse, /<option value="(lethal|subdual|lethalToSubdual)" selected>/);
});

test("sneak attack dice follow the conversion declared at the attack when the damage roll names none", async () => {
  const sneak = {
    includeSneakAttack: true,
    successfulStandardAttack: true,
    targetCharacter: true,
    targetVulnerable: true,
    targetVitalsConfirmed: true
  };
  const plain = await hit({ feats: ["Ambush Basics"] });
  await assert.rejects(
    plain.a.rollDamage(plain.w, { sourceAttack: plain.sourceAttack, ...sneak }),
    /Converted damage cannot include sneak attack damage/
  );
  // Bludgeon keeps the dice on lethal damage made subdual, and they are subdual too.
  const bludgeon = await hit({ feats: ["Ambush Basics", "Bludgeon"] });
  const card = await bludgeon.a.rollDamage(bludgeon.w, { sourceAttack: bludgeon.sourceAttack, ...sneak });
  assert.equal(card.flags.spycraft2.sneakAttack.damageConversion, "lethalToSubdual");
  assert.equal(card.flags.spycraft2.sneakAttack.damageType, "subdual");
  assert.equal(card.flags.spycraft2.damageProfile.kind, "subdual");
  // The dialog or a caller cannot undo the declared conversion to keep the dice.
  for (const undo of [
    { damageConversion: "none" },
    { damageType: "lethal" },
    { damageConversion: "none", damageType: "lethal" }
  ]) {
    const again = await hit({ feats: ["Ambush Basics"] });
    await assert.rejects(
      again.a.rollDamage(again.w, { sourceAttack: again.sourceAttack, ...sneak, ...undo }),
      /Converted damage cannot include sneak attack damage/,
      JSON.stringify(undo)
    );
  }
  const relabelled = await hit({ feats: ["Ambush Basics", "Bludgeon"] });
  const kept = await relabelled.a.rollDamage(relabelled.w, {
    sourceAttack: relabelled.sourceAttack,
    ...sneak,
    damageConversion: "none",
    damageType: "lethal"
  });
  assert.equal(kept.flags.spycraft2.sneakAttack.damageType, "subdual");
  assert.equal(kept.flags.spycraft2.damageProfile.kind, "subdual");
  // With no conversion declared the dice are rolled as before.
  const none = await hit({ convert: false, feats: ["Ambush Basics"] });
  const lethal = await none.a.rollDamage(none.w, { sourceAttack: none.sourceAttack, ...sneak });
  assert.equal(lethal.flags.spycraft2.sneakAttack.damageConversion, "none");
});
