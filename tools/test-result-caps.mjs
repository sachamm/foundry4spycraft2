// These fixtures supply required gear unless a case explicitly overrides gearStatus; absence/kit boundaries are tested in test-skill-gear.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { computeAgent } from "../module/rules/engine.mjs";
import { resolveSkillCheck } from "../module/rules/skills.mjs";
import { resolveSkillResult } from "../module/rules/checks.mjs";
import { actionDieBoostPlan, actionDieBoostResult } from "../module/rules/action-dice.mjs";
import { resolveKnowledgeCheck } from "../module/rules/knowledge.mjs";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";
const classes = JSON.parse(await readFile(new URL("../src/data/classes.json", import.meta.url), "utf8")),
  feats = JSON.parse(await readFile(new URL("../src/data/feats.json", import.meta.url), "utf8")),
  origins = JSON.parse(await readFile(new URL("../src/data/origins.json", import.meta.url), "utf8"));
function agent(ranks = 23, { talented = true, city = false } = {}) {
  const d = classes.find(c => c.key === "scientist"),
    t = feats.find(f => f.name === "Talented"),
    o = origins.specialties.find(o => o.name === "City Dweller"),
    items = [
      { id: "scientist", name: "Scientist", type: "class", system: { ...d, identifier: "scientist", vitalityDie: 8 } },
      ...(talented
        ? [
            {
              id: "talented",
              name: "Talented",
              type: "feat",
              system: { ...t, tree: "advancedSkill", acquiredAtLevel: 1, choice: "Examiner" }
            }
          ]
        : []),
      ...(city
        ? [
            {
              id: "city",
              name: "City Dweller",
              type: "origin",
              system: { ...o, originChoices: { classSkill0: "analysis" } }
            }
          ]
        : [])
    ],
    system = {
      abilities: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(k => [k, { base: 16 }])),
      progression: Array.from({ length: 20 }, (_, i) => ({
        classId: "scientist",
        vitality: 4,
        skills: { analysis: i === 0 ? Math.min(4, ranks) : i <= Math.max(0, ranks - 4) ? 1 : 0 }
      })),
      actionDice: { value: 0 }
    };
  return { items, system: computeAgent(system, items, cfg) };
}
test("Talented applies its five-point result-cap modifier at every rank band, including thirteen-plus ranks above sixty", () => {
  for (let ranks = 0; ranks <= 23; ranks++) {
    const base = ranks === 0 ? 15 : ranks <= 3 ? 20 : ranks <= 6 ? 30 : ranks <= 9 ? 40 : ranks <= 12 ? 50 : 60,
      s = agent(ranks).system;
    assert.equal(s.skillTotals.analysis.ranks, ranks);
    assert.equal(s.skillTotals.analysis.cap, base + 5, "rank " + ranks);
    assert.equal(s.featStatus.talented.ok, true);
  }
});
test("Origin increases stop at sixty before unrestricted Talented increases, including its linked skill", () => {
  const s = agent(23, { city: true }).system;
  assert.equal(s.skillTotals.analysis.cap, 65);
  assert.equal(s.skillTotals.medicine.cap, 65);
  assert.equal(s.skillTotals.notice.cap, 15);
  assert.equal(resolveKnowledgeCheck(s, { skill: "analysis" }).cap, null);
});
test("the named-check resolver retains modified caps above sixty and applies selected-focus cap changes only to that focus", () => {
  const s = agent().system,
    r = resolveSkillCheck(
      s,
      "analysis",
      cfg.skills.analysis.checks.find(c => c.id === "appraise"),
      { gearStatus: "available", synergySkill: "none" }
    );
  assert.equal(r.cap, 65);
  s.skillTotals.science = {
    name: "Science",
    focus: true,
    ranks: 13,
    cap: 65,
    threat: 20,
    totals: [{ ability: "int", total: 16 }]
  };
  s.focusTotals.science = ["Engineering", "Genetics"];
  s.conditionalSkillBonuses = [{ skill: "science", focus: "Engineering", kind: "cap", value: 5 }];
  const check = cfg.skills.science.checks.find(c => c.id === "engineering");
  assert.equal(
    resolveSkillCheck(s, "science", check, { gearStatus: "available", focus: "Engineering", synergySkill: "none" }).cap,
    70
  );
  assert.equal(
    resolveSkillCheck(s, "science", check, { gearStatus: "available", focus: "Genetics", synergySkill: "none" }).cap,
    65
  );
});
test("a modified cap remains a real result limit: raw overflow is discarded, action dice add to that cap, and existing threat/Triumph exceptions remain", () => {
  assert.equal(resolveSkillResult(70, 12, { cap: 65 }).total, 65);
  assert.equal(resolveSkillResult(70, 12, { cap: 65, actionDieBonus: 4 }).total, 69);
  assert.equal(resolveSkillResult(70, 20, { cap: 65 }).total, 70);
  assert.equal(resolveSkillResult(75, 12, { cap: 65 }).total, 75);
  assert.equal(resolveSkillResult(75, 12, { cap: 65, succeeded: false }).total, 65);
  const check = {
      checkKind: "skill",
      rawTotal: 70,
      effectiveTotal: 65,
      naturalDie: 12,
      cap: 65,
      boostSpent: 0,
      boostTotal: 0
    },
    s = { actionDice: { value: 1, die: 4, explodeAt: 4, bonus: 0 }, abilities: { int: { mod: 0 } } },
    plan = actionDieBoostPlan(s, check, { count: 1 }),
    r = actionDieBoostResult(check, plan, [4]);
  assert.equal(r.effectiveTotal, 69);
  assert.equal(r.boostCap, 65);
});
globalThis.Actor = class {
  constructor() {
    const a = agent();
    this.system = a.system;
    this.items = a.items;
    this.type = "agent";
    this.uuid = "Actor.caps";
    this.isOwner = true;
  }
};
globalThis.CONFIG = { SPYCRAFT: cfg };
globalThis.game = { user: { isGM: true }, settings: { get: () => false }, i18n: { localize: s => s } };
globalThis.foundry = { utils: { escapeHTML } };
globalThis.ui = { notifications: { warn: () => null } };
globalThis.ChatMessage = { getSpeaker: () => ({}) };
globalThis.Roll = class {
  constructor(formula, data) {
    this.total = Number(formula.split(" ")[0]) + data.total;
    this.dice = [];
  }
  async evaluate() {
    return this;
  }
  async toMessage(data) {
    return data;
  }
};
const { SpycraftActor } = await import("../module/documents/actor.mjs");
await import("../module/apps/actor-prompts/index.mjs");
test("fixed-check chat records the modified cap and correctly caps a non-Triumph result at sixty-five", async () => {
  const a = new SpycraftActor(),
    m = await a.rollSkill("analysis", "int", {
      gearStatus: "available",
      check: "appraise",
      method: "take10",
      safeToTake: true,
      synergySkill: "none",
      modifier: 60 - a.system.skillTotals.analysis.totals.find(t => t.ability === "int").total
    }),
    c = m.flags.spycraft2;
  assert.equal(c.rawTotal, 70);
  assert.equal(c.cap, 65);
  assert.equal(c.effectiveTotal, 65);
  assert.equal(c.naturalDie, null);
  assert.equal(c.actionDiceAllowed, false);
  assert.equal(a.system.actionDice.value, 0);
});

test("Origin cap increases apply below sixty and never erase an unrestricted feat benefit", () => {
  for (let ranks = 0; ranks <= 23; ranks++) {
    const b = agent(ranks, { talented: false }).system.skillTotals.analysis.cap,
      o = agent(ranks, { talented: false, city: true }).system.skillTotals.analysis.cap,
      t = agent(ranks, { city: true }).system.skillTotals.analysis.cap;
    assert.equal(o, Math.min(60, b + 5));
    assert.equal(t, o + 5);
  }
});
test("Well-Rounded boosts stop their added cap benefit at sixty while preserving a cap already above sixty", () => {
  for (const cap of [15, 55, 60, 65, 70]) {
    const check = {
        checkKind: "skill",
        rawTotal: 74,
        effectiveTotal: cap,
        naturalDie: 12,
        cap,
        successConfirmed: false,
        boostSpent: 0,
        boostTotal: 0
      },
      system = { activeFeatNames: ["Well-Rounded"], actionDice: { value: 2, die: 4, bonus: 0 } };
    const plan = actionDieBoostPlan(system, check, { count: 2 }),
      r = actionDieBoostResult(check, plan, [2, 2]);
    assert.equal(r.boostCap, Math.max(cap, Math.min(60, cap + 10)));
    assert.equal(r.effectiveTotal, r.boostCap + 4);
  }
});
