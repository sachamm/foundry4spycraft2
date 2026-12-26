import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { computeAgent } from "../module/rules/engine.mjs";
import { incomingDefensePlan } from "../module/rules/defense.mjs";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";
const catalog = JSON.parse(readFileSync(new URL("../src/data/equipment.json", import.meta.url))).weapons,
  feats = JSON.parse(readFileSync(new URL("../src/data/feats.json", import.meta.url))),
  cls = JSON.parse(readFileSync(new URL("../src/data/classes.json", import.meta.url))).find(c => c.key === "soldier");
function calculate({
  count = 2,
  trained = true,
  equipped = true,
  conditions = {},
  great = false,
  gear = 0,
  quality = null,
  identity = "weapon",
  extra = false
} = {}) {
  const row = catalog.find(w => w.name === (great ? "Great sword" : "Tonfa")),
    prof = great ? "exoticEdged" : "blunt",
    items = [
      {
        id: "soldier",
        name: cls.name,
        type: "class",
        system: { ...structuredClone(cls), identifier: "soldier", vitalityDie: cls.vitality }
      },
      ...Array.from({ length: count }, (_, i) => ({
        id: identity + i,
        name: row.name,
        type: "weapon",
        system: {
          ...structuredClone(row),
          proficiency: prof,
          equipped,
          carried: true,
          quantity: 1,
          meleeFamily: great ? "twoHandedSword" : "",
          qualities: quality ?? row.qualities
        }
      })),
      ...(great
        ? [
            {
              id: "feat",
              name: "Great Sword Basics",
              type: "feat",
              system: {
                ...structuredClone(feats.find(f => f.name === "Great Sword Basics")),
                tree: "meleeCombat",
                acquiredAtLevel: 1
              }
            }
          ]
        : []),
      {
        id: "gear",
        name: "Other gear Defense",
        type: "origin",
        system: {
          bonuses: [
            { target: "defense", value: String(gear), bonusType: "gear" },
            { target: "defense", value: "2", bonusType: "dodge" }
          ]
        }
      }
    ];
  if (extra)
    items.push({
      id: "extra",
      name: "Held club",
      type: "weapon",
      system: { proficiency: "blunt", equipped: true, carried: true, quantity: 1, sizeHands: "T/1h", qualities: "" }
    });
  return computeAgent(
    {
      abilities: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(k => [k, { base: 12 }])),
      progression: [{ classId: "soldier", vitality: 6, skills: {} }],
      skills: {},
      focuses: {},
      proficiencies: { [prof]: { proficient: trained } },
      misc: {},
      conditionContext: conditions,
      actionDice: { value: 0 },
      vitality: { value: 4 },
      wounds: { value: 4 }
    },
    items,
    cfg
  );
}
test("engine derives both catalog Guard weapons and incoming melee adds four while Main and ranged Defense stay unchanged", () => {
  const s = calculate(),
    b = calculate({ count: 0 });
  assert.equal(s.guardWeapons.weapons.length, 2);
  assert.equal(s.defense.total, b.defense.total);
  assert.equal(incomingDefensePlan(s).total - incomingDefensePlan(b).total, 4);
  assert.equal(incomingDefensePlan(s, { ranged: true }).total, incomingDefensePlan(b, { ranged: true }).total);
  assert.equal(incomingDefensePlan(s).guard.bonus, 4);
  assert.equal(incomingDefensePlan(calculate({ count: 1 })).guard.bonus, 2);
  for (const patch of [{ count: 0 }, { trained: false }, { equipped: false }])
    assert.equal(incomingDefensePlan(calculate(patch)).guard.bonus, 0);
});
test("Guard stays separate from positive/negative gear and remains when vulnerability removes dodge and Dexterity, without changing resources or skill/save math", () => {
  for (const gear of [-2, 0, 1, 3, 5])
    for (const conditions of [{}, { flatFooted: true }, { vulnerable: true }, { blinded: true }, { held: true }]) {
      const s = calculate({ gear, conditions }),
        b = calculate({ count: 0, gear, conditions });
      assert.equal(incomingDefensePlan(s).total - incomingDefensePlan(b).total, 4);
      assert.equal(s.defense.total, b.defense.total);
      assert.deepEqual(s.saves, b.saves);
      assert.deepEqual(s.skillTotals, b.skillTotals);
      assert.equal(s.actionDice.value, 0);
      assert.equal(s.vitality.value, 4);
      assert.equal(s.wounds.value, 4);
    }
});
test("catalog great sword combines Guard plus one with Great Sword Basics gear plus two, preserving the ordinary Main total", () => {
  const s = calculate({ count: 1, great: true }),
    r = incomingDefensePlan(s),
    noGuard = calculate({ count: 1, great: true, quality: "INA (-1), MAS, RGD, TKD" });
  assert.equal(s.featStatus.feat.ok, true);
  assert.equal(r.guard.bonus, 1);
  assert.equal(r.greatSword.increment, 2);
  assert.equal(r.total, s.defense.total + 3);
  assert.equal(r.total, incomingDefensePlan(noGuard).total + 1);
  assert.equal(incomingDefensePlan(s, { ranged: true }).total, s.defense.total);
});
test("malformed qualities and excessive equipped grips create a review warning and block melee previews, while unrelated ranged previews stay available", () => {
  for (const patch of [{ quality: "GAR (+1), GAR (+2)" }, { extra: true }]) {
    const s = calculate(patch);
    assert.ok(s.guardWeapons.blockedReason);
    assert.ok(s.warnings.some(w => w.includes("Guard")));
    assert.throws(() => incomingDefensePlan(s), /Review/);
    assert.equal(incomingDefensePlan(s, { ranged: true }).guard.bonus, 0);
  }
});
let input = {},
  change = () => {},
  result = "",
  warnings = [];
globalThis.game = { user: { isGM: true }, actors: [] };
globalThis.ui = {
  notifications: {
    warn: m => {
      warnings.push(m);
      return "warned";
    }
  }
};
globalThis.foundry = {
  utils: { escapeHTML },
  applications: {
    api: {
      DialogV2: {
        input: async o => {
          if (o.window.title === "Incoming attack — Defense") return input;
          result = o.content;
          change();
          return {};
        }
      }
    }
  }
};
const { checkIncomingDefense } = await import("../module/apps/incoming-defense.mjs");
test("incoming Defense controller displays both Guard sources and validates current readiness, proficiency, quality and identity while its result is open", async () => {
  const actor = () => ({ type: "agent", isOwner: true, uuid: "Actor.guard", name: "Defender", system: calculate() });
  input = {};
  change = () => {};
  const a = actor(),
    p = await checkIncomingDefense(a);
  assert.equal(p.guard.bonus, 4);
  assert.match(result, /Guard \(GAR\): \+4/);
  assert.match(result, /Tonfa \(\+2\), Tonfa \(\+2\)/);
  for (const patch of [{ equipped: false }, { trained: false }, { quality: "GAR (+1)" }, { identity: "replacement" }]) {
    const a = actor();
    change = () => (a.system = calculate(patch));
    assert.equal(await checkIncomingDefense(a), false);
    assert.match(warnings.at(-1), /Guard.*changed/);
  }
  change = () => {};
  input = { ranged: true };
  assert.equal((await checkIncomingDefense(actor())).guard.bonus, 0);
});
test("zero-source previews reject a newly gained trained/readied Guard source, and source changes do not create messages or pay resources", async () => {
  input = {};
  for (const patch of [{ trained: false }, { equipped: false }, { count: 0 }]) {
    const a = { type: "agent", isOwner: true, uuid: "Actor.gain", name: "Defender", system: calculate(patch) };
    change = () => (a.system = calculate());
    assert.equal(await checkIncomingDefense(a), false);
    assert.match(warnings.at(-1), /Guard.*changed/);
    assert.equal(a.system.actionDice.value, 0);
    assert.equal(a.system.vitality.value, 4);
  }
  change = () => {};
});
