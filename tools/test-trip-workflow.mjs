import test from "node:test";
import assert from "node:assert/strict";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import { resolveSkillCheck } from "../module/rules/skills.mjs";
import { resolveKnowledgeCheck } from "../module/rules/knowledge.mjs";
import { tripDefenseSkillChecks } from "../module/rules/trip.mjs";
import { rollEvidence, rollEvidenceMatches } from "../module/rules/outcomes.mjs";
const state = (feats = []) => ({
  activeFeatNames: feats,
  activeFeatSelections: feats.map(name => ({ name, tree: "covert" })),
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
const trip = tripDefenseSkillChecks("acrobatics", [])[0],
  ordinary = { gearStatus: "available", synergySkill: "none" },
  input = (patch = {}) => ({
    ...ordinary,
    tripOpponentName: "Opponent",
    tripAdjacent: true,
    tripSizeDifference: 0,
    tripIncomingConfirmed: true,
    ...patch
  }),
  names = ["Equilibrium Mastery", "Equilibrium Basics", "Faceless"];
test("the ordinary named uses and Knowledge never receive a Trip response bonus or marker from retained controls", () => {
  for (const [key, skill] of Object.entries(cfg.skills))
    for (const check of skill.checks) {
      const s = state(names),
        b = resolveSkillCheck(s, key, check, ordinary),
        r = resolveSkillCheck(s, key, check, input());
      assert.equal(r.tripDefense, null, key + "/" + check.id);
      for (const k of ["total", "error", "cap", "threat", "timeMultiplier"]) assert.equal(r[k], b[k]);
    }
  for (const skill of Object.keys(cfg.skills))
    assert.equal(
      resolveKnowledgeCheck(state(names), { skill, ...input() }).total,
      resolveKnowledgeCheck(state(names), { skill }).total
    );
});
test("Mastery typed dodge stacks with existing dodge, while the Size bonus remains a separate check adjustment under Baffled/Incompetent", () => {
  const s = state(names);
  for (const [conditionContext, expected, normal] of [
    [{}, 17, 13],
    [{ baffled: true }, 11, 13],
    [{ incompetent: true }, 4, 13],
    [{ vulnerable: true }, 14, 10]
  ]) {
    s.conditionContext = conditionContext;
    const r = resolveSkillCheck(s, "acrobatics", trip, input({ tripSizeDifference: 1 }));
    assert.equal(r.total, expected);
    assert.equal(r.skillBonusCondition.normal, normal);
    assert.equal(r.checkAdjustment, 4);
    assert.equal(r.tripDefense.dodgeBonus, conditionContext.vulnerable ? 0 : 3);
    assert.equal(r.error, 2);
  }
  s.conditionContext = {};
  s.skillTotals.acrobatics.bonusEntries = [{ source: "Other dodge", type: "dodge", value: 2 }];
  s.skillTotals.acrobatics.totals.forEach(r => (r.total = 12));
  assert.equal(resolveSkillCheck(s, "acrobatics", trip, input()).total, 15);
});
test("only Dexterity is selected before All According to Plan, with no invented Vision/Hearing penalties or error reduction", () => {
  const s = state(names);
  s.conditionContext = { blinded: true, deafened: true };
  s.armor = { check: -2, visionCheck: -3 };
  const r = resolveSkillCheck(s, "acrobatics", trip, input({ ability: "str" }));
  assert.equal(r.ability, "dex");
  assert.equal(r.total, 8);
  assert.equal(r.cap, 50);
  assert.equal(r.error, 2);
  s.conditionContext = {};
  s.classLevels = { schemer: 4 };
  s.abilities.int.mod = 5;
  const m = resolveSkillCheck(s, "acrobatics", trip, input({ allAccordingToPlan: true }));
  assert.equal(m.ability, "int");
  assert.equal(m.attributeSubstitution.originalAbility, "dex");
  assert.equal(m.total, 15);
  for (const patch of [
    { method: "take10", safeToTake: true },
    { method: "take20", safeToTake: true },
    { tripIncomingConfirmed: false },
    { tripAdjacent: false },
    { tripSizeDifference: 2 }
  ])
    assert.ok(resolveSkillCheck(s, "acrobatics", trip, input(patch)).blocked);
});
test("Trip evidence rejects additions, removals or changed source/participant facts and keeps ordinary legacy checks valid", () => {
  const proof = resolveSkillCheck(state(names), "acrobatics", trip, input()).tripDefense,
    c = { checkKind: "skill", skillKey: "acrobatics", checkId: "resist-trip", tripDefense: proof },
    e = rollEvidence(c);
  assert.equal(rollEvidenceMatches(e, c), true);
  assert.equal(rollEvidenceMatches(rollEvidence({ ...c, tripDefense: null }), c), false);
  assert.equal(rollEvidenceMatches(e, { ...c, tripDefense: null }), false);
  for (const k of Object.keys(proof)) {
    const n = structuredClone(c);
    n.tripDefense[k] = "changed";
    assert.equal(rollEvidenceMatches(e, n), false, k);
  }
});
globalThis.Actor = class {
  constructor() {
    this.type = "agent";
    this.isOwner = true;
    this.uuid = "Actor.trip";
    this.items = [];
    this.flags = {};
    this.system = state(names);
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
test("Actor exposes the distinct response, parses Size and records authoritative dodge/count rather than caller values", async () => {
  const a = new SpycraftActor();
  hook = async () => {};
  posts = [];
  const m = await a.rollSkill("acrobatics", "str", {
      check: "resist-trip",
      ...input({ tripSizeDifference: "1", dodgeBonus: 999, normalDodge: 999 })
    }),
    c = m.flags.spycraft2;
  assert.equal(c.ability, "dex");
  assert.equal(c.tripDefense.dodgeBonus, 3);
  assert.equal(c.tripDefense.sizeBonus, 4);
  assert.equal(c.tripDefense.sizeDifference, 1);
  assert.equal(c.rollData.total, 17);
  assert.equal(c.error, 2);
  for (const patch of [
    { tripSizeDifference: "" },
    { tripSizeDifference: "1.5" },
    { tripIncomingConfirmed: false },
    { tripAdjacent: "true" }
  ]) {
    const n = posts.length;
    await a.rollSkill("acrobatics", null, { check: "resist-trip", ...input(patch) });
    assert.equal(posts.length, n);
  }
});
test("RNG source, Covert count, vulnerability and named declaration drift reject without posting", async () => {
  for (const change of ["source", "count", "vulnerable", "name", "size"]) {
    const a = new SpycraftActor(),
      request = { check: "resist-trip", ...input() };
    if (change === "size") a.system.size = "Medium";
    posts = [];
    hook = async () => {
      if (change === "source") a.system.activeFeatNames = [];
      if (change === "count") a.system.activeFeatSelections.push({ name: "New Covert", tree: "covert" });
      if (change === "vulnerable") a.system.conditionContext.vulnerable = true;
      if (change === "name") request.tripOpponentName = "Changed";
      if (change === "size") a.system.size = "Small";
    };
    await assert.rejects(a.rollSkill("acrobatics", null, request), /changed/);
    assert.equal(posts.length, 0, change);
  }
  hook = async () => {};
});
test("replacement validates current count, vulnerability and base/substituted attribute before RNG", async () => {
  const a = new SpycraftActor(),
    proof = resolveSkillCheck(a.system, "acrobatics", trip, input()).tripDefense,
    scope = { checkKind: "skill", skillKey: "acrobatics", checkId: "resist-trip", ability: "dex", tripDefense: proof };
  rolls = 0;
  await assert.rejects(a.rollCheck("1d20", {}, { ...scope, ability: "str" }), /attribute/);
  await assert.rejects(
    a.rollCheck(
      "1d20",
      {},
      {
        ...scope,
        ability: "int",
        attributeSubstitution: { source: "All According to Plan", originalAbility: "dex", ability: "int" }
      }
    ),
    /attribute/
  );
  a.system.conditionContext.vulnerable = true;
  await assert.rejects(a.rollCheck("1d20", {}, scope), /changed/);
  a.system.conditionContext = {};
  a.system.activeFeatSelections.push({ name: "New Covert", tree: "covert" });
  await assert.rejects(a.rollCheck("1d20", {}, scope), /changed/);
  assert.equal(rolls, 0);
});
