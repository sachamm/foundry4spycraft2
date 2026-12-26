import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { weaponDamageExpression as parse } from "../module/rules/weapon-damage-expression.mjs";
import { weaponDamage } from "../module/rules/gear.mjs";
import { rollEvidence, rollEvidenceMatches } from "../module/rules/outcomes.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";
const { makeFatigueActor } = await import("./fixtures/fatigue-actor.mjs");
const rows = JSON.parse(readFileSync(new URL("../src/data/equipment.json", import.meta.url))).weapons;
test("all458catalog entries preserve existing numeric damage, add three fixed formats and retain explicit separate/special/ammunition cases", () => {
  assert.equal(rows.length, 458);
  let parsed = 0,
    rollable = 0,
    legacy = 0,
    unresolved = 0;
  const review = [];
  for (const w of rows) {
    const text = w.damage.replace(/[–−]/g, "-"),
      old = text.match(/^\s*\+?\s*(\d*d\d+(?:\s*[+-]\s*\d+)?)/i),
      p = parse(w.damage);
    if (old) {
      legacy++;
      assert.equal(p.expression, old[1].replace(/\s/g, ""), w.name);
      assert.equal(p.minimum, /min\.?\s*0/i.test(text) ? 0 : 1);
    }
    if (p) {
      parsed++;
      if (p.componentReview) review.push(w.name);
      else rollable++;
    } else unresolved++;
  }
  assert.equal(parsed, 433);
  assert.equal(rollable, legacy + 3);
  assert.equal(rollable, 432);
  assert.equal(unresolved, 25);
  assert.deepEqual(review, ["Bullwhip"]);
  for (const name of ["Garrote", "Punch gloves", "Rock, light"])
    assert.ok(parse(rows.find(w => w.name === name).damage));
});
test("numeric grammar preserves constants, dice, signed additions, Unicode minus and minima while excluding AP/caliber/type/footnote metadata", () => {
  for (const [raw, expression, min] of [
    ["+0", "0", 1],
    ["+2 subdual", "2", 1],
    ["1 subdual", "1", 1],
    ["1 + 1d6", "1+1d6", 1],
    ["1d6 + 1d4 - 2", "1d6+1d4-2", 1],
    ["+1d4–1 (min. 0)", "1d4-1", 0],
    ["2d4 (AP 2)", "2d4", 1],
    ["2d6 7.62×51mm NATO", "2d6", 1],
    ["4d4+2 7.62x51mm NATO", "4d4+2", 1],
    ["2d6* (AP 30)", "2d6", 1],
    ["3d8*", "3d8", 1],
    ["d6", "d6", 1],
    ["-1 + 1d6", "-1+1d6", 1]
  ]) {
    assert.deepEqual(parse(raw), { expression, minimum: min, componentReview: false }, raw);
    assert.match(expression, /^[\dDd+-]+$/);
  }
});
test("special/undefined damage and malformed arithmetic never silently truncate an operator or admit executable math", () => {
  for (const raw of [
    "",
    "—",
    "special**",
    "as arrow**",
    "as bolt**",
    "per contagion",
    "1d6 + @str",
    "1d6++2",
    "1d6+2d",
    "1d-6",
    "0d6",
    "1d0",
    "1d6/2",
    "1d6*2",
    "1d6×2",
    "1d6 x2",
    "1d6**2",
    "1.5",
    "1e3",
    "9007199254740992",
    "9007199254740992d6",
    null,
    {},
    1
  ])
    assert.equal(parse(raw), null, JSON.stringify(raw));
  const p = parse("1d6 subdual; process.exit()");
  assert.equal(p.expression, "1d6");
});
test("real WeaponData getter shares the parser for flat damage and Unicode modifiers, leaving separate components and ammo-dependent entries unflattened", async () => {
  const savedData = foundry.data,
    savedAbstract = foundry.abstract;
  const Field = class {};
  foundry.data = {
    fields: Object.fromEntries(
      ["ArrayField", "BooleanField", "HTMLField", "NumberField", "ObjectField", "SchemaField", "StringField"].map(k => [
        k,
        Field
      ])
    )
  };
  foundry.abstract = { TypeDataModel: class {} };
  try {
    const { WeaponData } = await import("../module/data/item.mjs"),
      get = Object.getOwnPropertyDescriptor(WeaponData.prototype, "damageFormula").get;
    for (const [damage, expected] of [
      ["+0", "0"],
      ["+2 subdual", "2"],
      ["1 subdual", "1"],
      ["+1d4–1 (min. 0)", "1d4-1"],
      ["1 + 1d6", "1+1d6"],
      ["1 + 1d6 subdual", ""],
      ["as arrow**", ""],
      ["—", ""]
    ])
      assert.equal(get.call({ damage }), expected, damage);
  } finally {
    foundry.data = savedData;
    foundry.abstract = savedAbstract;
  }
});
const system = () => ({
    size: "Medium",
    classLevels: {},
    activeFeatNames: [],
    conditionContext: {},
    abilities: { str: { value: 14, mod: 2 }, dex: { value: 14, mod: 2 } },
    unarmed: { die: 4, extraDice: 0, damageBonus: 2, strengthComponent: 2, usesStrength: true },
    proficiencyTotals: {
      blunt: { proficient: true },
      hurled: { proficient: true },
      exoticBlunt: { proficient: true },
      exoticHurled: { proficient: true }
    }
  }),
  weapon = name => {
    const w = rows.find(w => w.name === name);
    return {
      ...structuredClone(w),
      proficiency: w.proficiency === "Hurled" ? "hurled" : w.proficiency === "Exotic (Blunt)" ? "exoticBlunt" : "blunt"
    };
  };
test("backend adds flat knuckle modifiers to base unarmed dice and rolls a fixed rock, preserving Strength and minimum-zero brass knuckles", () => {
  for (const [name, formula, expression, min] of [
    ["Garrote", "max(1, 1d4 + 0 + (2))", "0", 1],
    ["Punch gloves", "max(1, 1d4 + 2 + (2))", "2", 1],
    ["Rock, light", "max(1, 1 + (2))", "1", 1],
    ["Brass knuckles", "max(0, 1d4 + 1d4-1 + (2))", "1d4-1", 0]
  ]) {
    const p = weaponDamage(system(), weapon(name));
    assert.equal(p.formula, formula, name);
    assert.equal(p.expression, expression);
    assert.equal(p.min, min);
    assert.equal(p.bonus, 2);
  }
  const sick = system();
  sick.conditionContext.sickened = true;
  assert.equal(weaponDamage(sick, weapon("Garrote")).bonus, 0);
});
test("constant plus a separately labelled dice type requires component resolution, independently of the weapon name or TRO", () => {
  const w = weapon("Bullwhip");
  assert.equal(parse(w.damage).componentReview, true);
  const p = weaponDamage(system(), { ...w, name: "Renamed source" });
  assert.equal(p.blocked, true);
  assert.match(p.blockedReason, /separately listed damage components/);
  assert.equal(p.formula, undefined);
  assert.equal(weaponDamage(system(), { ...w, damage: "1 + 1d6" }).formula, "max(1, 1+1d6 + (2))");
});
foundry.utils.escapeHTML = escapeHTML;
globalThis.ChatMessage = { getSpeaker: () => ({}) };
let hook = async () => {},
  posts = [],
  formulas = [];
globalThis.Roll = class {
  constructor(f) {
    this.total = 3;
    this.dice = [{ total: 3 }];
    formulas.push(f);
  }
  async evaluate() {
    await hook();
    return this;
  }
  async toMessage(d) {
    posts.push(d);
    return d;
  }
};
function actor(name = "Punch gloves") {
  const a = makeFatigueActor();
  a.system = system();
  a.flags = {};
  a.items = [{ id: "weapon", uuid: "Actor.fatigue.Item.weapon", name, type: "weapon", system: weapon(name) }];
  a.items.get = id => a.items.find(i => i.id === id);
  a.getRollData = () => ({});
  Object.defineProperty(a, "participatingCombat", { value: null });
  return a;
}
test("damage controller records fixed/knuckle formula and current damage text in immutable modern evidence", async () => {
  const a = actor();
  posts = [];
  formulas = [];
  hook = async () => {};
  const m = await a.rollDamage(a.items[0]);
  assert.equal(formulas[0], "max(1, 1d4 + 2 + (2))");
  assert.equal(m.flags.spycraft2.finesseDamage.formula, formulas[0]);
  assert.equal(m.flags.spycraft2.finesseDamage.damageText, "+2 subdual");
  const e = rollEvidence(m.flags.spycraft2),
    n = structuredClone(m.flags.spycraft2);
  n.finesseDamage.formula = "99";
  assert.equal(rollEvidenceMatches(e, n), false);
});
test("RNG changes to base damage, damage type text, unarmed die or removed damage reject posting even when Strength/grip stay the same", async () => {
  for (const change of ["damage", "type", "die", "absent"]) {
    const a = actor();
    posts = [];
    hook = async () => {
      if (change === "damage") a.items[0].system.damage = "+3 subdual";
      if (change === "type") a.items[0].system.damage = "+2";
      if (change === "die") a.system.unarmed.die = 6;
      if (change === "absent") a.items[0].system.damage = "—";
    };
    await assert.rejects(a.rollDamage(a.items[0]), /changed/);
    assert.equal(posts.length, 0, change);
  }
  hook = async () => {};
});
test("linked projectile damage uses the ammunition expression and rejects an ammo-damage change during RNG", async () => {
  const a = actor();
  a.items[0].name = "Longbow";
  a.items[0].system = {
    proficiency: "exoticHurled",
    damage: "as arrow**",
    loadedAmmoId: "ammo",
    sizeHands: "M/2h",
    qualities: ""
  };
  a.items.push({
    id: "ammo",
    name: "Standard arrow",
    type: "weapon",
    system: { ammunitionOnly: true, ammunitionKind: "arrow", damage: "1d6", errorThreat: "+0/—", quantity: 1 }
  });
  hook = async () => {};
  formulas = [];
  await a.rollDamage(a.items[0]);
  assert.equal(formulas[0], "max(1, 1d6 + (2))");
  posts = [];
  hook = async () => (a.items.get("ammo").system.damage = "1d8");
  await assert.rejects(a.rollDamage(a.items[0]), /changed/);
  assert.equal(posts.length, 0);
  hook = async () => {};
});
test("historical damage receipts without the new formula/text fields remain valid as their own evidence and cannot acquire changed modern fields", () => {
  const old = { checkKind: "damage", finesseDamage: { used: false, bonus: 2, grip: { hands: 1 } } },
    modern = {
      ...old,
      finesseDamage: { ...old.finesseDamage, formula: "max(1, 1d4 + 2 + (2))", damageText: "+2 subdual" }
    };
  assert.equal(rollEvidenceMatches(rollEvidence(old), old), true);
  assert.equal(rollEvidenceMatches(rollEvidence(old), modern), false);
  assert.equal(rollEvidenceMatches(rollEvidence(modern), old), false);
});
