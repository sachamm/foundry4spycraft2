import test from "node:test";
import assert from "node:assert/strict";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import { resolveSkillCheck } from "../module/rules/skills.mjs";
import { resolveKnowledgeCheck } from "../module/rules/knowledge.mjs";
import { validateHideCircumstanceProof } from "../module/rules/hide-circumstances.mjs";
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
const hide = cfg.skills.sneak.checks.find(c => c.id === "hide"),
  ordinary = { gearStatus: "available", synergySkill: "none" },
  input = (patch = {}) => ({
    ...ordinary,
    hideCircumstances: true,
    hideAreaPeople: 0,
    hideApparentPlace: true,
    hideLocationKnown: false,
    hideDistractionOpportunity: false,
    hideCircumstancesConfirmed: true,
    ...patch
  });
test("confirmed crowd chooses the correct skill row regardless of the manual attribute, before a real Schemer substitution", () => {
  const s = state();
  s.skillTotals.sneak.totals = [
    { ability: "dex", total: 10 },
    { ability: "cha", total: 14 }
  ];
  s.abilities.cha.mod = 3;
  s.abilities.int.mod = 5;
  for (const count of [0, 9, 10, 100])
    for (const ability of ["dex", "cha"]) {
      const r = resolveSkillCheck(s, "sneak", hide, input({ hideAreaPeople: count, ability }));
      assert.equal(r.ability, count < 10 ? "dex" : "cha");
      assert.equal(r.total, count < 10 ? 10 : 14);
      assert.equal(r.hideCircumstances.baseAbility, r.ability);
    }
  s.classLevels = { schemer: 4 };
  for (const count of [9, 10]) {
    const r = resolveSkillCheck(s, "sneak", hide, input({ hideAreaPeople: count, allAccordingToPlan: true }));
    assert.equal(r.ability, "int");
    assert.equal(r.attributeSubstitution.originalAbility, count < 10 ? "dex" : "cha");
    assert.equal(r.total, count < 10 ? 14 : 16);
    validateHideCircumstanceProof(s, r.hideCircumstances, {
      checkKind: "skill",
      skillKey: "sneak",
      checkId: "hide",
      ability: r.ability,
      attributeSubstitution: r.attributeSubstitution
    });
  }
});
test("only the declared Hide scope receives crowd/permission proof and no cap, error, timing, threat or numerical bonus is invented", () => {
  for (const [key, skill] of Object.entries(cfg.skills))
    for (const check of skill.checks) {
      const s = state(["Ghost Supremacy"]),
        b = resolveSkillCheck(s, key, check, ordinary),
        r = resolveSkillCheck(s, key, check, input()),
        eligible = key === "sneak" && check.id === "hide";
      assert.equal(!!r.hideCircumstances, eligible, key + "/" + check.id);
      assert.equal(!!r.blocked, !eligible || b.blocked);
      for (const k of ["total", "cap", "error", "threat", "timeMultiplier"])
        assert.equal(r[k], b[k], key + "/" + check.id + "/" + k);
    }
  for (const skill of Object.keys(cfg.skills))
    assert.equal(
      resolveKnowledgeCheck(state(), { skill, ...input() }).total,
      resolveKnowledgeCheck(state(), { skill }).total
    );
});
test("failed hiding-place and known-location gates block; disabled retained circumstances preserve ordinary selected attributes", () => {
  const s = state(["Ghost Mastery"]);
  assert.match(resolveSkillCheck(s, "sneak", hide, input({ hideApparentPlace: false })).blockedReason, /Supremacy/);
  s.activeFeatNames = ["Ghost Supremacy"];
  assert.equal(resolveSkillCheck(s, "sneak", hide, input({ hideApparentPlace: false })).blocked, false);
  assert.match(resolveSkillCheck(s, "sneak", hide, input({ hideLocationKnown: true })).blockedReason, /distraction/);
  assert.equal(
    resolveSkillCheck(s, "sneak", hide, input({ hideLocationKnown: true, hideDistractionOpportunity: true })).blocked,
    false
  );
  const r = resolveSkillCheck(
    s,
    "sneak",
    hide,
    input({ hideCircumstances: false, hideAreaPeople: "bad", hideApparentPlace: false, ability: "cha" })
  );
  assert.equal(r.hideCircumstances, null);
  assert.equal(r.ability, "cha");
  assert.equal(r.blocked, false);
});
test("immutable roll evidence rejects added, removed or changed crowd/permission facts and keeps ordinary receipts compatible", () => {
  const p = resolveSkillCheck(
      state(["Ghost Supremacy"]),
      "sneak",
      hide,
      input({ hideApparentPlace: false })
    ).hideCircumstances,
    c = { checkKind: "skill", skillKey: "sneak", checkId: "hide", hideCircumstances: p },
    e = rollEvidence(c);
  assert.equal(rollEvidenceMatches(e, c), true);
  assert.equal(rollEvidenceMatches(rollEvidence({ ...c, hideCircumstances: null }), c), false);
  assert.equal(rollEvidenceMatches(e, { ...c, hideCircumstances: null }), false);
  for (const k of Object.keys(p)) {
    const n = structuredClone(c);
    n.hideCircumstances[k] = "changed";
    assert.equal(rollEvidenceMatches(e, n), false, k);
  }
});
globalThis.Actor = class {
  constructor() {
    this.type = "agent";
    this.isOwner = true;
    this.uuid = "Actor.hide";
    this.items = [];
    this.flags = {};
    this.system = state(["Ghost Supremacy"]);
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
test("Actor parses population, overrides the manual row with confirmed crowd and records authoritative proof", async () => {
  const a = new SpycraftActor();
  hook = async () => {};
  posts = [];
  for (const count of ["9", "10"]) {
    const m = await a.rollSkill("sneak", count === "9" ? "cha" : "dex", {
      check: "hide",
      ...input({ hideAreaPeople: count, hideApparentPlace: false, baseAbility: "wis" })
    });
    assert.equal(m.flags.spycraft2.ability, count === "9" ? "dex" : "cha");
    assert.equal(m.flags.spycraft2.hideCircumstances.areaPeople, Number(count));
    assert.deepEqual(m.flags.spycraft2.hideCircumstances.sources, ["Ghost Supremacy"]);
  }
  for (const patch of [
    { hideAreaPeople: "" },
    { hideAreaPeople: "1.5" },
    { hideCircumstancesConfirmed: false },
    { hideLocationKnown: true }
  ]) {
    const n = posts.length;
    await a.rollSkill("sneak", null, { check: "hide", ...input(patch) });
    assert.equal(posts.length, n);
  }
});
test("real RNG source, population and observer-opportunity changes reject without posting", async () => {
  for (const change of ["source", "population", "opportunity"]) {
    const a = new SpycraftActor(),
      request = {
        check: "hide",
        ...input({
          hideApparentPlace: false,
          hideAreaPeople: 9,
          hideLocationKnown: true,
          hideDistractionOpportunity: true
        })
      };
    posts = [];
    hook = async () => {
      if (change === "source") a.system.activeFeatNames = [];
      if (change === "population") request.hideAreaPeople = 10;
      if (change === "opportunity") request.hideDistractionOpportunity = false;
    };
    await assert.rejects(a.rollSkill("sneak", null, request), /changed/);
    assert.equal(posts.length, 0);
  }
  hook = async () => {};
});
test("replacement validates the current permission and base/substituted attribute before RNG", async () => {
  const a = new SpycraftActor(),
    r = resolveSkillCheck(a.system, "sneak", hide, input({ hideApparentPlace: false })),
    scope = {
      checkKind: "skill",
      skillKey: "sneak",
      checkId: "hide",
      checkMethod: "roll",
      ability: "dex",
      hideCircumstances: r.hideCircumstances
    };
  rolls = 0;
  await assert.rejects(a.rollCheck("1d20", {}, { ...scope, ability: "cha" }), /attribute/);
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
  a.system.activeFeatNames = [];
  await assert.rejects(a.rollCheck("1d20", {}, scope), /changed/);
  assert.equal(rolls, 0);
});
