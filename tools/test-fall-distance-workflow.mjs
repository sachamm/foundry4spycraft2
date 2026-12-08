import test from "node:test";
import assert from "node:assert/strict";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import { resolveSkillCheck } from "../module/rules/skills.mjs";
import { resolveKnowledgeCheck } from "../module/rules/knowledge.mjs";
import { rollEvidence, rollEvidenceMatches } from "../module/rules/outcomes.mjs";
const state = (feats = []) => ({
  activeFeatNames: feats,
  speed: 30,
  conditionContext: {},
  postureMovement: { standardMove: true },
  abilities: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(k => [k, { value: 12, mod: 1 }])),
  skillTotals: Object.fromEntries(
    Object.entries(cfg.skills).map(([key, s]) => [
      key,
      {
        name: s.name,
        ranks: 4,
        cap: 50,
        threat: 20,
        totals: s.abilities.map(ability => ({ ability, total: 10 })),
        bonusEntries: []
      }
    ])
  ),
  focusTotals: {},
  knowledge: 3
});
const falling = cfg.skills.acrobatics.checks.find(c => c.id === "falling"),
  ordinary = { gearStatus: "available", synergySkill: "none" },
  input = (patch = {}) => ({
    ...ordinary,
    fallDeclared: true,
    fallDistanceFeet: 30,
    fallSoftSurface: false,
    fallConfirmed: true,
    ...patch
  });
test("fall distance is confined to Falling, leaves all check arithmetic unchanged and never changes Knowledge", () => {
  for (const [key, skill] of Object.entries(cfg.skills))
    for (const check of skill.checks) {
      const s = state(["Equilibrium Basics"]),
        b = resolveSkillCheck(s, key, check, ordinary),
        r = resolveSkillCheck(s, key, check, input()),
        eligible = key === "acrobatics" && check.id === "falling";
      assert.equal(!!r.fallDistance, eligible, key + "/" + check.id);
      for (const k of ["total", "cap", "error", "threat", "timeMultiplier", "ability"])
        assert.equal(r[k], b[k], key + "/" + check.id + "/" + k);
      if (eligible) {
        assert.equal(r.fallDistance.damageDistanceFeet, 10);
        assert.equal(r.fallDistance.actualDistanceFeet, 30);
      } else assert.ok(r.blockedReason);
    }
  for (const skill of Object.keys(cfg.skills))
    assert.equal(
      resolveKnowledgeCheck(state(), { skill, ...input() }).total,
      resolveKnowledgeCheck(state(), { skill }).total
    );
});
test("normal, Basics and soft landing calculate only damage distance, while disabled stale form data stays ordinary", () => {
  for (const names of [[], ["Equilibrium Basics"], ["Equilibrium Mastery"]])
    for (const fallSoftSurface of [false, true]) {
      const r = resolveSkillCheck(state(names), "acrobatics", falling, input({ fallSoftSurface })),
        expected = Math.max(0, 30 - (names.includes("Equilibrium Basics") ? 20 : 0) - (fallSoftSurface ? 10 : 0));
      assert.equal(r.fallDistance.damageDistanceFeet, expected);
      assert.equal(r.total, 10);
    }
  const r = resolveSkillCheck(
    state(["Equilibrium Basics"]),
    "acrobatics",
    falling,
    input({ fallDeclared: false, fallDistanceFeet: "old", fallConfirmed: "true" })
  );
  assert.equal(r.fallDistance, null);
  assert.equal(r.blocked, false);
});
test("immutable evidence binds optional reductions/context and rejects additions, removals or edits without invalidating ordinary legacy rolls", () => {
  const proof = resolveSkillCheck(state(["Equilibrium Basics"]), "acrobatics", falling, input()).fallDistance,
    c = { checkKind: "skill", skillKey: "acrobatics", checkId: "falling", fallDistance: proof },
    e = rollEvidence(c);
  assert.equal(rollEvidenceMatches(e, c), true);
  assert.equal(rollEvidenceMatches(rollEvidence({ ...c, fallDistance: null }), c), false);
  assert.equal(rollEvidenceMatches(e, { ...c, fallDistance: null }), false);
  for (const k of Object.keys(proof)) {
    const n = structuredClone(c);
    n.fallDistance[k] = "changed";
    assert.equal(rollEvidenceMatches(e, n), false, k);
  }
});
globalThis.Actor = class {
  constructor() {
    this.type = "agent";
    this.isOwner = true;
    this.uuid = "Actor.falling";
    this.items = [];
    this.flags = {};
    this.system = state(["Equilibrium Basics"]);
  }
};
globalThis.CONFIG = { SPYCRAFT: cfg };
globalThis.game = {
  user: { id: "GC", isGM: true },
  settings: { get: () => false },
  time: { worldTime: 126 },
  combats: [],
  actors: [],
  i18n: { localize: String }
};
globalThis.foundry = { utils: { escapeHTML: String } };
globalThis.ui = { notifications: { warn: () => null } };
globalThis.ChatMessage = { getSpeaker: () => ({}) };
let hook = async () => {},
  posts = [],
  rolls = 0;
globalThis.Roll = class {
  constructor(_f, data) {
    this.total = 12 + (data.total ?? 0);
    this.dice = [{ total: 12 }];
  }
  async evaluate() {
    rolls++;
    await hook();
    return this;
  }
  async toMessage(d) {
    posts.push(d);
    return d;
  }
};
const { SpycraftActor } = await import("../module/documents/actor.mjs");
await import("../module/apps/actor-prompts/index.mjs");
test("Actor parses the fall and records authoritative source reductions rather than caller-supplied damage distances", async () => {
  const a = new SpycraftActor();
  hook = async () => {};
  posts = [];
  const m = await a.rollSkill("acrobatics", null, {
      check: "falling",
      ...input({ fallDistanceFeet: "50", fallSoftSurface: true, damageDistanceFeet: 0, reductionFeet: 500 })
    }),
    c = m.flags.spycraft2;
  assert.equal(c.fallDistance.damageDistanceFeet, 20);
  assert.equal(c.fallDistance.actualDistanceFeet, 50);
  assert.equal(c.fallDistance.reductionFeet, 30);
  assert.equal(c.rollData.total, 10);
  for (const patch of [
    { fallDistanceFeet: "" },
    { fallDistanceFeet: "-1" },
    { fallConfirmed: false },
    { fallSoftSurface: "true" }
  ]) {
    const n = posts.length;
    await a.rollSkill("acrobatics", null, { check: "falling", ...input(patch) });
    assert.equal(posts.length, n);
  }
});
test("RNG source addition/loss or fall/surface drift refuses a stale receipt without posting", async () => {
  for (const change of ["loss", "addition", "distance", "surface"]) {
    const a = new SpycraftActor(),
      request = { check: "falling", ...input() };
    if (change === "addition") a.system.activeFeatNames = [];
    posts = [];
    hook = async () => {
      if (change === "loss") a.system.activeFeatNames = [];
      if (change === "addition") a.system.activeFeatNames = ["Equilibrium Basics"];
      if (change === "distance") request.fallDistanceFeet = 50;
      if (change === "surface") request.fallSoftSurface = true;
    };
    await assert.rejects(a.rollSkill("acrobatics", null, request), /changed/);
    assert.equal(posts.length, 0, change);
  }
  hook = async () => {};
});
test("replacement requires the same current source and exact Falling scope before RNG", async () => {
  const a = new SpycraftActor(),
    proof = resolveSkillCheck(a.system, "acrobatics", falling, input()).fallDistance,
    scope = { checkKind: "skill", skillKey: "acrobatics", checkId: "falling", fallDistance: proof };
  rolls = 0;
  for (const patch of [{ checkId: "balance" }, { skillKey: "athletics" }, { checkKind: "knowledge" }])
    await assert.rejects(a.rollCheck("1d20", {}, { ...scope, ...patch }), /Falling/);
  a.system.activeFeatNames = [];
  await assert.rejects(a.rollCheck("1d20", {}, scope), /changed/);
  assert.equal(rolls, 0);
});
