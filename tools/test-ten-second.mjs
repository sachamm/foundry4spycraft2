// These fixtures supply required gear unless a case explicitly overrides gearStatus; absence/kit boundaries are tested in test-skill-gear.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { tenSecondSolutionEligible } from "../module/rules/class-checks.mjs";
import { limitedUseAbilities } from "../module/rules/limited-uses.mjs";
import { resolveSkillCheck } from "../module/rules/skills.mjs";
import { checkCandidates } from "../module/rules/outcomes.mjs";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";
const state = () => ({
  classLevels: { scientist: 14 },
  actionDice: { value: 2 },
  resourceUses: {},
  skillTotals: {
    analysis: { name: "Analysis", ranks: 4, cap: 30, threat: 19, totals: [{ ability: "int", total: 8 }] }
  },
  skillFeatRules: []
});
const opts = {
  checkKind: "skill",
  skillKey: "analysis",
  ability: "int",
  checkMethod: "roll",
  standaloneCheckConfirmed: true,
  tenSecondSolution: true,
  threat: 19,
  error: 1,
  cap: 10
};
test("10-Second Solution requires native Scientist 14, a standalone rolled INT skill or Knowledge check and no second roll-choice source", () => {
  for (const ability of ["str", "dex", "con", "int", "wis", "cha"])
    assert.equal(tenSecondSolutionEligible(state(), { ...opts, ability }), ability === "int");
  for (const patch of [
    { checkKind: "attack" },
    { checkKind: "save" },
    { checkMethod: "take10" },
    { checkMethod: "take20" },
    { chooseTwice: true },
    { standaloneCheckConfirmed: false },
    { inComplexTask: true },
    { inDramaticConflict: true }
  ])
    assert.equal(tenSecondSolutionEligible(state(), { ...opts, ...patch }), false);
  assert.equal(tenSecondSolutionEligible({ ...state(), classLevels: { scientist: 13 } }, opts), false);
  assert.equal(tenSecondSolutionEligible(state(), { ...opts, checkKind: "knowledge" }), true);
  assert.equal(limitedUseAbilities(state(), [], cfg).find(s => s.id === "tenSecondSolution").limit, 1);
});
test("its half-time effect rounds down, has a full-action minimum and competes with every other reduction under p.102", () => {
  const s = state(),
    check = {
      id: "test",
      name: "Test",
      attributes: ["int"],
      error: 1,
      tags: "",
      mode: "Active",
      time: "1 Minute",
      page: 43
    },
    input = { tenSecondSolution: true, standaloneCheckConfirmed: true };
  const r = resolveSkillCheck(s, "analysis", check, { gearStatus: "available", ...input });
  assert.equal(r.timeMultiplier, 0.5);
  assert.equal(r.minimumTimeSeconds, 6);
  assert.equal(r.timeRounding, "down");
  assert.equal(r.timeReduction, "solution");
  s.skillFeatRules = [{ name: "Mark of a Professional", skill: "analysis" }];
  const combined = resolveSkillCheck(s, "analysis", check, { gearStatus: "available", ...input, unopposed: true });
  assert.equal(combined.timeMultiplier, 0.5);
  assert.equal(combined.timeReduction, "solution");
  assert.equal(
    resolveSkillCheck(s, "analysis", check, { gearStatus: "available", tenSecondSolution: true }).blocked,
    true
  );
  assert.equal(
    resolveSkillCheck(s, "analysis", check, { gearStatus: "available", timingReduction: "solution" }).blocked,
    true
  );
});
let session = "s",
  posts = [],
  failPost = false;
globalThis.Actor = class {
  constructor() {
    this.type = "agent";
    this.isOwner = true;
    this.uuid = "Actor.scientist";
    this.system = state();
    this.system.limitedUses = [
      ...limitedUseAbilities(this.system, [], cfg),
      {
        id: "perfect",
        name: "Perfect",
        workflow: "reroll",
        mastery: "Perfect Skill Mastery",
        period: "session",
        limit: 3,
        cost: 0
      }
    ];
    this.items = new Map();
  }
  async update(data) {
    for (const [path, value] of Object.entries(data)) {
      const keys = path.replace(/^system\./, "").split(".");
      let o = this.system;
      for (const k of keys.slice(0, -1)) o = o[k] ??= {};
      const k = keys.at(-1);
      if (k.startsWith("-=")) delete o[k.slice(2)];
      else o[k] = structuredClone(value);
    }
  }
};
globalThis.game = {
  user: { isGM: true },
  settings: { get: (_s, key) => (key === "linguistics" ? false : { session }) },
  i18n: { localize: s => s, format: s => s }
};
globalThis.CONFIG = { SPYCRAFT: cfg };
globalThis.ui = { notifications: { warn: () => null } };
globalThis.foundry = { utils: { escapeHTML } };
globalThis.ChatMessage = { getSpeaker: () => ({}) };
globalThis.Roll = class {
  constructor(formula, data) {
    const n = formula.startsWith("20") ? 20 : 7;
    this.total = n + data.total;
    this.dice = formula.startsWith("20") ? [] : [{ total: n }];
  }
  async evaluate() {
    return this;
  }
  async toMessage(data) {
    if (failPost) throw Error("post failed");
    const m = {
      ...data,
      id: "solution",
      uuid: "ChatMessage.solution",
      async update(patch) {
        for (const [k, v] of Object.entries(patch)) {
          if (k === "flags.spycraft2") this.flags.spycraft2 = structuredClone(v);
          else if (k.startsWith("flags.spycraft2.")) this.flags.spycraft2[k.slice(16)] = v;
          else this[k] = v;
        }
        return this;
      }
    };
    posts.push(m);
    return m;
  }
};
const { SpycraftActor } = await import("../module/documents/actor.mjs");
await import("../module/apps/actor-prompts/index.mjs");
function reset() {
  session = "s";
  posts = [];
  failPost = false;
  game.user.isGM = true;
}
test("declared result records a natural-20 threat, lifts the cap and charges its one session use plus only separately declared costs", async () => {
  reset();
  const a = new SpycraftActor(),
    m = await a.rollCheck("1d20 + @total", { total: 8 }, { ...opts, additionalCost: 1 }),
    c = m.flags.spycraft2;
  assert.equal(c.naturalDie, 20);
  assert.equal(c.rawTotal, 28);
  assert.equal(c.effectiveTotal, 28);
  assert.equal(c.capped, false);
  assert.equal(c.tenSecondSolution, true);
  assert.equal(c.oneInAMillion, false);
  assert.equal(c.noForcedReroll, true);
  assert.equal(c.forcedThreat, true);
  assert.equal(checkCandidates(c).threat, true);
  assert.equal(a.system.resourceUses.tenSecondSolution.used, 1);
  assert.equal(a.system.actionDice.value, 1);
  assert.match(m.flavor, /standalone Intelligence skill or Knowledge check/);
  assert.equal(await a.rollCheck("1d20 + @total", { total: 8 }, opts), null);
  session = "next";
  assert.ok(await a.rollCheck("1d20 + @total", { total: 8 }, opts));
});
test("failed posts refund both use and payment; invalid/secret declarations do not roll or charge", async () => {
  reset();
  const a = new SpycraftActor();
  for (const patch of [
    { ability: "wis" },
    { inComplexTask: true },
    { standaloneCheckConfirmed: false },
    { oneInAMillion: true }
  ])
    await assert.rejects(a.rollCheck("1d20 + @total", { total: 0 }, { ...opts, ...patch }));
  assert.equal(posts.length, 0);
  assert.equal(a.system.resourceUses.tenSecondSolution, undefined);
  failPost = true;
  await assert.rejects(a.rollCheck("1d20 + @total", { total: 0 }, { ...opts, additionalCost: 1 }), /post failed/);
  assert.equal(a.system.actionDice.value, 2);
  assert.equal(a.system.resourceUses.tenSecondSolution, undefined);
  failPost = false;
  game.user.isGM = false;
  await assert.rejects(a.rollCheck("1d20 + @total", { total: 0 }, { ...opts, rollMode: "blindroll" }), /GC resolves/);
  assert.equal(posts.length, 0);
  game.user.isGM = true;
});
test("competing declarations execute once; forced rerolls fail and a permitted voluntary reroll clears protection while keeping the use spent", async () => {
  reset();
  const a = new SpycraftActor();
  await Promise.all([
    a.rollCheck("1d20 + @total", { total: 8 }, opts),
    a.rollCheck("1d20 + @total", { total: 8 }, opts)
  ]);
  assert.equal(posts.length, 1);
  const m = posts[0];
  m.flags.spycraft2.successConfirmed = false;
  await assert.rejects(a.rerollCheck(m, { resource: "perfect", failed: true, forced: true }), /cannot reroll/);
  const next = await a.rerollCheck(m, { resource: "perfect", failed: true });
  assert.equal(next.flags.spycraft2.naturalDie, 7);
  assert.equal(next.flags.spycraft2.tenSecondSolution, false);
  assert.equal(next.flags.spycraft2.noForcedReroll, false);
  assert.equal(next.flags.spycraft2.threat, 19);
  assert.equal(a.system.resourceUses.tenSecondSolution.used, 1);
});
test("skill entry supplies timing and standalone declarations to the same queued natural-20 use", async () => {
  reset();
  const a = new SpycraftActor(),
    check = cfg.skills.analysis.checks.find(c => c.attributes.includes("int"));
  const m = await a.rollSkill("analysis", "int", {
    gearStatus: "available",
    check: check.id,
    tenSecondSolution: true,
    standaloneCheckConfirmed: true
  });
  assert.equal(m.flags.spycraft2.naturalDie, 20);
  assert.equal(a.system.resourceUses.tenSecondSolution.used, 1);
  assert.equal(a.system.actionDice.value, 2);
  assert.match(m.flavor, /10-Second Solution: the single applied/);
  assert.equal(
    await a.rollSkill("analysis", "int", {
      gearStatus: "available",
      check: check.id,
      tenSecondSolution: true,
      standaloneCheckConfirmed: false
    }),
    false
  );
});

test("Knowledge uses the same once-per-session Solution as INT skills, is GC-only while passive, and keeps its full-action minimum", async () => {
  reset();
  const { resolveKnowledgeCheck } = await import("../module/rules/knowledge.mjs");
  const a = new SpycraftActor(),
    k = { skill: "analysis", tenSecondSolution: true, standaloneCheckConfirmed: true };
  const plan = resolveKnowledgeCheck(a.system, k);
  assert.equal(plan.blocked, false);
  assert.equal(plan.timeMultiplier, 0.5);
  assert.equal(plan.minimumTimeSeconds, 6);
  assert.equal(plan.timeRounding, "down");
  assert.equal(resolveKnowledgeCheck(a.system, { ...k, inComplexTask: true }).blocked, true);
  game.user.isGM = false;
  await assert.rejects(a.rollKnowledge(k), /GC resolves/);
  assert.equal(a.system.resourceUses.tenSecondSolution, undefined);
  game.user.isGM = true;
  failPost = true;
  await assert.rejects(a.rollKnowledge(k), /post failed/);
  assert.equal(a.system.resourceUses.tenSecondSolution, undefined);
  failPost = false;
  const m = await a.rollKnowledge(k);
  assert.equal(m.flags.spycraft2.naturalDie, 20);
  assert.equal(m.flags.spycraft2.checkKind, "knowledge");
  assert.equal(m.flags.spycraft2.actionDiceAllowed, false);
  assert.match(m.flavor, /minimum 1 full action/);
  assert.equal(a.system.resourceUses.tenSecondSolution.used, 1);
  assert.equal(await a.rollCheck("1d20 + @total", { total: 8 }, opts), null);
});
test("Solution minimum survives explicitly choosing no reduction on a free check, including when another reduction is selected", () => {
  const { timeMultiplier, minimumTimeSeconds } = resolveSkillCheck(
    state(),
    "analysis",
    { id: "free", name: "Free", attributes: ["int"], error: 1, tags: "", mode: "Active", time: "Free action" },
    { gearStatus: "available", tenSecondSolution: true, standaloneCheckConfirmed: true, timingReduction: "none" }
  );
  assert.equal(timeMultiplier, 1);
  assert.equal(minimumTimeSeconds, 6);
});
