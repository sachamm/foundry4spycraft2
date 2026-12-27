import test from "node:test";
import assert from "node:assert/strict";
import { ruleName } from "../module/rules/rule-name.mjs";
import { buildPacks } from "./lib/pack-docs.mjs";

test("an item is known to the rules by its stored English name, then Babele's original, then its own", () => {
  assert.equal(ruleName({ name: "Guts" }), "Guts");
  assert.equal(ruleName({ name: "Cran", flags: { babele: { originalName: "Guts" } } }), "Guts");
  assert.equal(
    ruleName({ name: "Cran", flags: { spycraft2: { ruleName: "Guts" }, babele: { originalName: "Other" } } }),
    "Guts"
  );
  assert.equal(ruleName({ name: "Cran", flags: { spycraft2: { ruleName: "" } } }), "Cran");
  assert.equal(ruleName(null), "");
});

test("every compendium item carries its rule name, so a rename or translation cannot reach it", () => {
  const { packs } = buildPacks();
  assert.ok(packs.feats.docs.length > 300);
  let items = 0;
  for (const [name, pack] of Object.entries(packs))
    for (const doc of pack.docs)
      if (["feat", "weapon", "gear", "armor", "vehicle", "origin", "class"].includes(doc.type)) {
        items += 1;
        assert.equal(doc.flags?.spycraft2?.ruleName, doc.name, `${name}: ${doc.name}`);
      }
  assert.ok(items > 2000);
});

test("a renamed feat still counts for the rules", async () => {
  const { SPYCRAFT: cfg } = await import("../module/config.mjs");
  globalThis.CONFIG ??= { SPYCRAFT: cfg };
  const { computeAgent } = await import("../module/rules/engine.mjs");
  const feat = (id, name, flags = {}) => ({
    id,
    _id: id,
    name,
    type: "feat",
    flags,
    system: { tree: "basicCombat", featKind: "permanent", granted: true, bonuses: [], prerequisites: null }
  });
  const run = items => {
    const sys = {
      abilities: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(k => [k, { value: 12 }])),
      progression: [],
      conditionContext: {}
    };
    try {
      computeAgent(sys, items, cfg);
    } catch {
      // The bare character is enough for the feat pass; later passes may need more than this fixture has.
    }
    return sys.activeFeatNames ?? [];
  };
  const plain = run([feat("a", "Guts")]),
    renamed = run([feat("a", "Cran", { spycraft2: { ruleName: "Guts" } })]),
    translated = run([feat("a", "Cran", { babele: { originalName: "Guts" } })]);
  assert.ok(plain.includes("Guts"), "the fixture reaches the feat pass");
  assert.deepEqual(renamed, plain);
  assert.deepEqual(translated, plain);
});

/* -------------------------------------------------------------------------- */
/*  #625: a renamed item behaves as it did under its own name                  */
/* -------------------------------------------------------------------------- */

const packDocs = (() => {
  let built;
  return () => (built ??= buildPacks().packs);
})();
const byName = (pack, name) => {
  const doc = packDocs()[pack].docs.find(d => d.name === name);
  assert.ok(doc, `${pack}: ${name}`);
  return structuredClone(doc);
};

test("every pack feat, renamed on the sheet, derives exactly what it derives under its own name", async () => {
  const { SPYCRAFT: cfg } = await import("../module/config.mjs");
  globalThis.CONFIG ??= { SPYCRAFT: cfg };
  const { computeAgent } = await import("../module/rules/engine.mjs");
  const { SKILLS } = await import("../module/rules/tables.mjs");
  const { ruleItem } = await import("../module/rules/rule-name.mjs");
  const soldier = byName("classes", "Soldier");
  const blank = () => ({
    abilities: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(k => [k, { base: 12, misc: 0 }])),
    pointBuyBudget: 36,
    abilityIncreases: { l4: "", l8: "", l12: "", l16: "", l20: "" },
    progression: [{ classId: soldier.system.identifier, vitality: 0, skills: {} }],
    skills: Object.fromEntries(SKILLS.map(s => [s.key, { ability: "", misc: 0, classSkill: false }])),
    proficiencies: Object.fromEntries(
      Object.keys(cfg.proficiencies).map(k => [k, { proficient: k === "handgun", forte: false }])
    ),
    focuses: { cultures: [], drive: [], profession: [], science: [], fortes: [] },
    interests: "",
    contacts: [{ name: "Vera" }],
    subplots: [],
    wealthAllocation: { lifestyle: 0, possessions: 0, spendingCash: 0 },
    misc: {},
    vitality: { value: 0 },
    wounds: { value: 0 },
    actionDice: { value: 0 },
    conditionContext: {}
  });
  const text = value =>
    JSON.stringify(value, (_key, v) =>
      v instanceof Set ? [...v] : v instanceof Map ? [...v] : typeof v === "function" ? undefined : v
    );
  // The item as the agent's data preparation hands it to the rules (module/data/actor.mjs).
  const derive = (feat, choice, shown) => {
    const sys = blank();
    const doc = { ...feat, id: "f0", name: shown, system: { ...structuredClone(feat.system), granted: true, choice } };
    computeAgent(sys, [ruleItem({ ...soldier, id: "c0" }), ruleItem(doc)], cfg);
    return text(sys);
  };
  // Choices that reach the feats' branches: a Basic Skill feat, a skill, a proficiency, an attribute, an armor
  // type, a gear category and a contact.
  const choices = ["", "Athlete", "athletics", "handgun", "dex", "partial", "weapons", "Vera"];
  const differ = [];
  for (const feat of packDocs().feats.docs)
    for (const choice of choices) {
      const alias = `${feat.name} (renamed)`;
      const plain = derive(feat, choice, feat.name),
        renamed = derive(feat, choice, alias).replaceAll(alias, feat.name);
      if (plain !== renamed) differ.push(`${feat.name} [${choice}]`);
    }
  assert.deepEqual(differ, []);
});

test("a renamed grenade keeps its Grenade Basics range, error and Bounce benefits and its extra request", async () => {
  const { weaponRangeEffects } = await import("../module/rules/firearms.mjs");
  const { bouncePlan } = await import("../module/rules/bounce.mjs");
  const { requestFeatBonus } = await import("../module/rules/gear-acquisition.mjs");
  const { ruleName } = await import("../module/rules/rule-name.mjs");
  const grenade = byName("weapons", "Concussive grenade");
  const renamed = { ...grenade, name: "M67 frag" };
  const system = {
    activeFeatNames: ["Grenade Basics"],
    abilities: { dex: { mod: 3 } },
    proficiencyTotals: { hurled: { proficient: true } }
  };
  // The weapon as an attack hands it to the rules (module/documents/actor/rolls.mjs).
  const weapon = item => ({ ...item.system, name: item.name, ruleName: ruleName(item) });
  const range = item => weaponRangeEffects(system, weapon(item));
  assert.equal(range(grenade).increment, 20);
  assert.deepEqual(range(renamed), range(grenade));
  const bounce = item => bouncePlan(system, weapon(item), { bounceSurfaces: 2 });
  assert.equal(bounce(grenade).attack, -2);
  assert.equal(bounce(renamed).attack, -2);
  assert.deepEqual(requestFeatBonus(system, renamed, 1), requestFeatBonus(system, grenade, 1));
});

test("renamed weapons keep the rules their names gave them: no Strength to damage and hang time", async () => {
  const { bullseyeDamageSourceFacts } = await import("../module/rules/bullseye.mjs");
  const { hangTimeApplies } = await import("../module/rules/indirect-fire.mjs");
  const { ruleName } = await import("../module/rules/rule-name.mjs");
  const weapon = item => ({ ...item.system, name: item.name, ruleName: ruleName(item) });
  const bomb = byName("weapons", "Pipe bomb");
  assert.equal(bullseyeDamageSourceFacts(weapon({ ...bomb, name: "Can of nails" })).hurledNoStrength, true);
  assert.equal(hangTimeApplies(weapon({ ...bomb, name: "Can of nails" })), true);
  // A weapon made by hand, with no rule name, is still judged by its own name.
  assert.equal(hangTimeApplies({ name: "Homemade bomb", proficiency: "hurled" }), true);
  assert.equal(hangTimeApplies({ name: "Rock", proficiency: "hurled" }), false);
});

test("a renamed vehicle upgrade keeps its statistics effect", async () => {
  const { upgradedStats } = await import("../module/rules/vehicle-play-rules.mjs");
  const { ruleName } = await import("../module/rules/rule-name.mjs");
  const roof = byName("vehicle-upgrades", "Convertible roof, kit");
  const base = { acceleration: 3, turning: 2, topMph: 120, cruiseMph: 60, damageSave: 10, qualities: "", upgrades: 2 };
  // The upgrade as the vehicle's data preparation lists it (module/data/actor.mjs).
  const row = item => ({ id: "u", name: item.name, ruleName: ruleName(item), cost: 1 });
  const plain = upgradedStats(base, [row(roof)]),
    renamed = upgradedStats(base, [row({ ...roof, name: "Soft top" })]);
  assert.equal(plain.damageSave, 8);
  assert.deepEqual({ ...renamed, applied: [] }, { ...plain, applied: [] });
});

test("the owned-already checks see a renamed copy, and a copy of the same entry", async () => {
  const { sameEntry } = await import("../module/rules/rule-name.mjs");
  const guts = byName("feats", "Guts");
  const entry = { ...guts, uuid: "Compendium.spycraft2.feats.Item.x" };
  assert.ok(sameEntry({ ...guts, name: "Cran" }, entry));
  assert.ok(
    sameEntry(
      { type: "origin", name: "Mine", _stats: { compendiumSource: "U" } },
      { type: "origin", name: "Theirs", uuid: "U" }
    )
  );
  assert.ok(!sameEntry({ type: "feat", name: "Grit" }, entry));
  assert.ok(!sameEntry({ ...guts, type: "weapon" }, entry));
});

test("version 11 gives items a world already holds their rule name, from their compendium entry or a known name", async () => {
  const { MIGRATIONS, SCHEMA_VERSION, ruleNameUpdate } = await import("../module/migrations/index.mjs");
  const { RULE_NAMES } = await import("../module/data/rule-name-index.mjs");
  assert.ok(SCHEMA_VERSION >= 11);
  assert.ok(MIGRATIONS.some(m => m.version === 11 && m.item === ruleNameUpdate));
  const grenade = packDocs().weapons.docs.find(d => d.name === "Concussive grenade");
  const source = `Compendium.spycraft2.weapons.Item.${grenade._id}`;
  // Renamed before the fix: the entry it came from gives its rule name back.
  assert.deepEqual(ruleNameUpdate({ type: "weapon", name: "M67 frag", _stats: { compendiumSource: source } }), {
    "flags.spycraft2.ruleName": "Concussive grenade"
  });
  assert.deepEqual(ruleNameUpdate({ type: "weapon", name: "M67 frag", flags: { core: { sourceId: source } } }), {
    "flags.spycraft2.ruleName": "Concussive grenade"
  });
  // No source (granted feats, sample agents): a name its type knows, or Babele's original.
  assert.deepEqual(ruleNameUpdate({ type: "feat", name: "Guts" }), { "flags.spycraft2.ruleName": "Guts" });
  assert.deepEqual(ruleNameUpdate({ type: "feat", name: "Cran", flags: { babele: { originalName: "Guts" } } }), {
    "flags.spycraft2.ruleName": "Guts"
  });
  assert.deepEqual(ruleNameUpdate({ type: "gear", name: "Convertible roof, kit" }), {
    "flags.spycraft2.ruleName": "Convertible roof, kit"
  });
  // Left alone: a name of its own, one that is a rule name only of another type, one already stamped, other types.
  assert.equal(ruleNameUpdate({ type: "weapon", name: "My rock" }), null);
  assert.equal(ruleNameUpdate({ type: "weapon", name: "Guts" }), null);
  assert.equal(ruleNameUpdate({ type: "feat", name: "Cran", flags: { spycraft2: { ruleName: "Guts" } } }), null);
  assert.equal(ruleNameUpdate({ type: "agent", name: "Guts" }), null);
  assert.equal(ruleNameUpdate({ type: "feat", name: "toString" }), null);
  // The index covers every entry of the packs the rules read by name.
  assert.equal(RULE_NAMES.byId[`spycraft2.weapons.${grenade._id}`], "Concussive grenade");
});

test("an older arrow copy renamed to bolts, with no kind of its own, still loads as bolts after it is stamped", async () => {
  const { projectileContext } = await import("../module/rules/gear.mjs");
  const { bullseyeDamageSourceFacts } = await import("../module/rules/bullseye.mjs");
  const { ruleName, sameEntry } = await import("../module/rules/rule-name.mjs");
  const arrow = byName("weapons", "Explosive arrow");
  // Made before ammunition kinds were recorded, renamed by hand, then given its rule name by version 11.
  const bolts = { ...arrow, name: "Explosive crossbow bolts", system: { ...arrow.system, ammunitionKind: "" } };
  const ammunition = { ...bolts.system, name: bolts.name, ruleName: ruleName(bolts), quantity: 5 };
  const plan = projectileContext({ damage: "as bolt" }, ammunition);
  assert.equal(plan.reason, "");
  assert.equal(plan.explosive, true);
  assert.equal(bullseyeDamageSourceFacts({ damage: "as bolt" }, ammunition).ammunition.kind, "bolt");
  // Two nameless items of a type are not the same entry.
  assert.ok(!sameEntry({ type: "feat", name: "" }, { type: "feat", name: "" }));
});

test("ruleItem keeps item flags (including sampleAmmunition) and lets more override fields", async () => {
  const { ruleItem } = await import("../module/rules/rule-name.mjs");
  const sampleFlag = { spycraft2: { ruleName: "FMJ", sampleAmmunition: { includedStockpiles: 1, weaponId: "w1" } } };
  const ammo = { id: "a1", name: "9mm FMJ", type: "gear", system: { quantity: 1 }, flags: sampleFlag };
  const plain = ruleItem(ammo, { uuid: "Actor.x.Item.a1" });
  assert.equal(plain.id, "a1");
  assert.equal(plain.ruleName, "FMJ");
  assert.equal(plain.uuid, "Actor.x.Item.a1");
  assert.deepEqual(plain.flags, sampleFlag);
  const bare = ruleItem({ id: "b1", name: "Knife", type: "weapon", system: {} });
  assert.equal("flags" in bare, false);
});
