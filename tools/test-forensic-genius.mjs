import test from "node:test";
import assert from "node:assert/strict";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import { resolveSkillCheck } from "../module/rules/skills.mjs";
import { forensicGeniusPlan } from "../module/rules/forensic-genius.mjs";
import { limitedUseAbilities } from "../module/rules/limited-uses.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";
let scene = "s",
  posts = [],
  failPost = false,
  hook = null,
  serial = 0;
const source = "Forensic Genius",
  opts = { gearStatus: "available" },
  task = { ...opts, complexAnalysisTask: true, analysisBaseChallenges: 6 };
const state = () => ({
  activeFeatNames: [source],
  activeFeatSelections: [],
  resourceUses: {},
  usagePeriods: { scene, session: "t", mission: "m" },
  actionDice: { value: 0, max: 3, die: 4 },
  abilities: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(k => [k, { value: 14, mod: 2 }])),
  skillTotals: Object.fromEntries(
    Object.values(cfg.skills).map(s => [
      s.key,
      {
        name: s.name,
        ranks: s.key === "analysis" ? 14 : 0,
        cap: 30,
        threat: 20,
        bonusEntries: [],
        totals: s.abilities.map(ability => ({ ability, total: 7 }))
      }
    ])
  )
});
function apply(a, p) {
  for (const [path, value] of Object.entries(p)) {
    const keys = path.split(".");
    let o = a;
    for (const k of keys.slice(0, -1)) o = o[k] ??= {};
    const last = keys.at(-1);
    if (last.startsWith("-=")) delete o[last.slice(2)];
    else o[last] = structuredClone(value);
  }
}
globalThis.Actor = class {
  constructor() {
    this.uuid = "Actor.wheel" + ++serial;
    this.type = "agent";
    this.isOwner = true;
    this.flags = {};
    this.items = new Map();
    this.items.filter = fn => [...this.items.values()].filter(fn);
    this.system = state();
    this.system.limitedUses = limitedUseAbilities(this.system, [], cfg);
  }
  async update(p) {
    apply(this, p);
  }
};
globalThis.CONFIG = { SPYCRAFT: cfg };
globalThis.game = {
  user: { isGM: true },
  settings: { get: () => ({ scene, session: "t", mission: "m" }) },
  i18n: { localize: String, format: String }
};
globalThis.foundry = {
  utils: { randomID: () => String(++serial), escapeHTML },
  applications: { api: { DialogV2: { input: async () => null } } }
};
globalThis.ui = { notifications: { warn: () => ({ native: true }) } };
globalThis.ChatMessage = { getSpeaker: () => ({}) };
globalThis.Roll = class {
  constructor(formula, data) {
    const fixed = /^10\b/.test(formula) || /^20\b/.test(formula),
      die = fixed ? parseInt(formula) : 7;
    this.total = die + (data.total ?? 0);
    this.dice = fixed ? [] : [{ total: die }];
  }
  async evaluate() {
    await hook?.();
    return this;
  }
  async toMessage(data) {
    if (failPost) throw Error("post failed");
    const m = {
      ...data,
      id: "r" + ++serial,
      uuid: "ChatMessage.r" + serial,
      async update(p) {
        apply(this, p);
        return this;
      }
    };
    posts.push(m);
    return m;
  }
};
const { SpycraftActor } = await import("../module/documents/actor.mjs");
await import("../module/apps/actor-prompts/index.mjs");
function actor(count = 2) {
  scene = "s";
  posts = [];
  failPost = false;
  hook = null;
  const a = new SpycraftActor();
  a.system = state();
  a.system.limitedUses = limitedUseAbilities(a.system, [], cfg);
  return a;
}

test("every Search use gains the correctly capped Analysis synergy while unrelated uses and ordinary Analysis gain no effect", () => {
  for (const c of cfg.skills.search.checks)
    for (let ranks = 0; ranks <= 60; ranks++) {
      const s = state();
      s.skillTotals.analysis.ranks = ranks;
      const p = resolveSkillCheck(s, "search", c, opts);
      assert.equal(p.synergy, Math.min(5, Math.floor(ranks / 5)));
      assert.equal(p.forensicGenius.analysisRanks, ranks);
    }
  for (const skill of Object.values(cfg.skills))
    for (const c of skill.checks)
      if (skill.key !== "search") assert.equal(forensicGeniusPlan(state(), skill.key, c).evidence, null);
});
test("all Analysis task uses reduce challenge counts2–100and larger special tasks by two with a minimum of one and require valid explicit counts", () => {
  for (const c of cfg.skills.analysis.checks) {
    for (let n = 2; n <= 100; n++)
      for (const count of [n, String(n)]) {
        const p = resolveSkillCheck(state(), "analysis", c, { ...task, analysisBaseChallenges: count });
        assert.equal(p.blocked, false, c.id + ":" + p.blockedReason);
        assert.deepEqual(p.forensicGenius.challenges, { base: n, required: Math.max(1, n - 2), reduction: 2 });
      }
    for (const count of [null, "", false, true, 0, 1, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, {}, "3oops"])
      assert.equal(resolveSkillCheck(state(), "analysis", c, { ...task, analysisBaseChallenges: count }).blocked, true);
  }
});
test("named synergy stacking, passive checks, None, source loss and fixed-result restrictions retain ordinary behavior", () => {
  const c = cfg.skills.search.checks[0],
    s = state();
  s.skillTotals.resolve.ranks = 25;
  const stronger = resolveSkillCheck(
    s,
    "search",
    { ...c, synergies: [{ skill: "resolve", focusSkill: false, condition: "" }] },
    opts
  );
  assert.equal(stronger.synergy, 5);
  assert.equal(stronger.synergySkill, "resolve");
  assert.equal(
    resolveSkillCheck(s, "search", { ...c, synergies: [{ skill: "analysis", focusSkill: false, condition: "" }] }, opts)
      .synergy,
    2
  );
  assert.equal(resolveSkillCheck(s, "search", c, { ...opts, synergySkill: "none" }).synergy, 0);
  assert.equal(resolveSkillCheck(s, "search", { ...c, mode: "Passive" }, opts).synergy, 0);
  const fixed = resolveSkillCheck(s, "search", c, { ...opts, method: "take10", safeToTake: true });
  assert.equal(fixed.synergy, 2);
  assert.equal(fixed.actionDiceAllowed, false);
  s.activeFeatNames = [];
  assert.equal(resolveSkillCheck(s, "search", c, opts).forensicGenius, null);
  assert.equal(resolveSkillCheck(s, "search", c, opts).synergy, 0);
  assert.equal(forensicGeniusPlan(s, "analysis", cfg.skills.analysis.checks[0], task).evidence, null);
});
test("declaring a Complex Analysis Task prevents a standalone-only Ten-Second Solution", () => {
  const s = state();
  s.classLevels = { scientist: 14 };
  const c = cfg.skills.analysis.checks[0],
    ordinary = resolveSkillCheck(s, "analysis", c, {
      ...opts,
      tenSecondSolution: true,
      standaloneCheckConfirmed: true
    });
  assert.equal(ordinary.blocked, false, ordinary.blockedReason);
  const p = resolveSkillCheck(s, "analysis", c, { ...task, tenSecondSolution: true, standaloneCheckConfirmed: true });
  assert.equal(p.blocked, true);
  assert.match(p.blockedReason, /10-Second|standalone|complex/i);
});
test("document rolls freeze Search synergy and each task count without spending dice or counters", async () => {
  const a = actor();
  for (const c of cfg.skills.search.checks) {
    const m = await a.rollSkill("search", null, { check: c.id, ...opts });
    assert.equal(m.flags.spycraft2.forensicGenius.selectedSynergy.value, 2);
  }
  for (const c of cfg.skills.analysis.checks) {
    const m = await a.rollSkill("analysis", null, { check: c.id, ...task });
    assert.equal(m.flags.spycraft2.forensicGenius.challenges.required, 4);
  }
  assert.equal(a.system.actionDice.value, 0);
  assert.deepEqual(a.system.resourceUses, {});
});
test("source/rank/task-count drift during evaluation prevents a stale receipt; invalid task declarations and failed posting spend nothing", async () => {
  for (const kind of ["source", "rank", "count"]) {
    const a = actor(),
      input = { check: cfg.skills.analysis.checks[0].id, ...task };
    hook = () => {
      if (kind === "source") a.system.activeFeatNames = [];
      if (kind === "rank") a.system.skillTotals.analysis.ranks++;
      if (kind === "count") input.analysisBaseChallenges = 7;
    };
    await assert.rejects(a.rollSkill("analysis", null, input), /changed/);
    assert.equal(posts.length, 0);
  }
  const a = actor();
  await a.rollSkill("analysis", null, { check: cfg.skills.analysis.checks[0].id, ...task, analysisBaseChallenges: 0 });
  assert.equal(posts.length, 0);
  failPost = true;
  await assert.rejects(a.rollSkill("search", null, { check: cfg.skills.search.checks[0].id, ...opts }), /post failed/);
  assert.equal(a.system.actionDice.value, 0);
  assert.deepEqual(a.system.resourceUses, {});
});
test("frozen task or synergy evidence cannot be altered during outcome adjudication", async () => {
  const a = actor(),
    m = await a.rollSkill("analysis", null, { check: cfg.skills.analysis.checks[0].id, ...task }),
    { rollEvidence, rollEvidenceMatches } = await import("../module/rules/outcomes.mjs"),
    f = m.flags.spycraft2,
    e = rollEvidence(f);
  assert.equal(rollEvidenceMatches(e, f), true);
  const changed = structuredClone(f);
  changed.forensicGenius.challenges.required++;
  assert.equal(rollEvidenceMatches(e, changed), false);
});
