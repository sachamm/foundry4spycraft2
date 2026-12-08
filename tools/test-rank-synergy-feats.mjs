import test from "node:test";
import assert from "node:assert/strict";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import { rankSynergyFeatPlan, validateRankSynergyFeatProof } from "../module/rules/rank-synergy-feats.mjs";
import { resolveSkillCheck } from "../module/rules/skills.mjs";
import { resolveKnowledgeCheck } from "../module/rules/knowledge.mjs";
import { rollEvidence, rollEvidenceMatches } from "../module/rules/outcomes.mjs";
const mapping = [
    { feat: "Faceless", targets: ["blend"], skill: "sneak" },
    { feat: "Traceless", targets: ["falsify"], skill: "blend" },
    { feat: "Silver Tongue", targets: ["bluff", "impress"], skill: "manipulate" }
  ],
  state = (names = []) => ({
    activeFeatNames: names,
    abilities: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(k => [k, { value: 12, mod: 1 }])),
    skillTotals: Object.fromEntries(
      Object.entries(cfg.skills).map(([key, s]) => [
        key,
        {
          name: s.name,
          ranks: 10,
          cap: 50,
          threat: 20,
          totals: s.abilities.map(ability => ({ ability, total: 5 })),
          bonusEntries: []
        }
      ])
    ),
    focusTotals: {},
    knowledge: 3,
    conditionContext: {}
  }),
  opts = { gearStatus: "available", synergySkill: "none" };
test("all three source scopes match every named use exactly, with no leakage to other skills or any Knowledge check", () => {
  for (const row of mapping) {
    const s = state([row.feat]),
      base = state();
    for (const [key, skill] of Object.entries(cfg.skills))
      for (const c of skill.checks) {
        const r = resolveSkillCheck(s, key, c, opts),
          b = resolveSkillCheck(base, key, c, opts);
        assert.equal(r.total - b.total, row.targets.includes(key) ? 2 : 0, row.feat + "/" + key + "/" + c.id);
        assert.equal(!!r.rankSynergyFeats, row.targets.includes(key));
        assert.equal(r.cap, b.cap);
        assert.equal(r.error, b.error);
        assert.equal(r.threat, b.threat);
      }
    for (const skill of Object.keys(cfg.skills))
      assert.equal(resolveKnowledgeCheck(s, { skill }).total, resolveKnowledgeCheck(base, { skill }).total);
  }
});
test("supporting rank synergy uses five-rank steps, minimum zero, maximum five and normal best-positive synergy stacking", () => {
  for (const row of mapping)
    for (const ranks of [0, 3, 4, 5, 9, 10, 24, 25, 40])
      for (const existing of [-2, 0, 1, 4, 6]) {
        const key = row.targets[0],
          s = state([row.feat]);
        s.skillTotals[row.skill].ranks = ranks;
        s.skillTotals[key].bonusEntries = [
          { type: "synergy", value: existing },
          { type: "", value: -1 }
        ];
        const c = cfg.skills[key].checks[0],
          r = resolveSkillCheck(s, key, c, opts),
          b = resolveSkillCheck({ ...s, activeFeatNames: [] }, key, c, opts),
          value = Math.min(5, Math.floor(ranks / 5));
        assert.equal(r.total - b.total, Math.max(value, existing, 0) - Math.max(existing, 0));
        assert.equal(r.rankSynergyFeats.sources[0].synergy, value);
        s.activeFeatNames.push(row.feat);
        assert.equal(resolveSkillCheck(s, key, c, opts).total, r.total);
      }
});
test("the feat also permits its supporting skill as the selected synergy, without adding its automatic bonus a second time", () => {
  for (const row of mapping)
    for (const key of row.targets)
      for (const c of cfg.skills[key].checks) {
        const s = state([row.feat]),
          a = resolveSkillCheck(s, key, c, opts),
          b = resolveSkillCheck(s, key, c, { ...opts, synergySkill: row.skill });
        assert.equal(b.blocked, false, b.blockedReason);
        assert.equal(b.total, a.total);
        assert.equal(b.synergy, b.mode.includes("Passive") ? 0 : 2);
      }
});
test("Silver Tongue changes only no-shared-language Impress/Persuasion cap reduction from20to5 and does not waive Mute", () => {
  const s = state(["Silver Tongue"]),
    base = state();
  for (const [key, skill] of Object.entries(cfg.skills))
    for (const c of skill.checks)
      for (const noSharedLanguage of [false, true, "true"]) {
        const r = resolveSkillCheck(s, key, c, { ...opts, noSharedLanguage }),
          b = resolveSkillCheck(base, key, c, { ...opts, noSharedLanguage }),
          eligible = key === "impress" && c.id === "persuasion" && noSharedLanguage === true;
        assert.equal(r.cap - b.cap, eligible ? 15 : 0, key + "/" + c.id);
        if (eligible) {
          assert.equal(r.skillTags.capAdjustment, -5);
          assert.equal(r.skillTags.silverTongueLanguage, true);
        }
      }
  s.conditionContext.mute = true;
  assert.equal(
    resolveSkillCheck(
      s,
      "impress",
      cfg.skills.impress.checks.find(c => c.id === "persuasion"),
      { ...opts, noSharedLanguage: true }
    ).blocked,
    true
  );
});
test("the language exception can preserve a legal low cap without granting a cap increase when a shared language exists", () => {
  const s = state(["Silver Tongue"]),
    c = cfg.skills.impress.checks.find(c => c.id === "persuasion");
  s.skillTotals.impress.cap = 15;
  const a = resolveSkillCheck(s, "impress", c, { ...opts, noSharedLanguage: true }),
    b = resolveSkillCheck({ ...s, activeFeatNames: [] }, "impress", c, { ...opts, noSharedLanguage: true });
  assert.equal(a.cap, 10);
  assert.equal(a.blocked, false, a.blockedReason);
  assert.equal(b.cap, 0);
  assert.equal(b.blocked, true);
  assert.equal(resolveSkillCheck(s, "impress", c, opts).cap, 15);
});
test("malformed supporting ranks stop only matching source checks, without reading unrelated malformed skill rows", () => {
  for (const row of mapping)
    for (const ranks of [undefined, -1, 1.5, NaN, Infinity, "10"]) {
      const s = state([row.feat]);
      s.skillTotals[row.skill].ranks = ranks;
      const key = row.targets[0],
        p = rankSynergyFeatPlan(s, key, cfg.skills[key].checks[0]);
      assert.ok(p.blockedReason);
      assert.equal(rankSynergyFeatPlan(s, "drive", cfg.skills.drive.checks[0]).blockedReason, "");
    }
});
test("replacement validation and immutable evidence freeze exact feat/rank/language facts while keeping legacy checks without the marker compatible", () => {
  for (const row of mapping) {
    const s = state([row.feat]),
      key = row.targets[0],
      check = cfg.skills[key].checks[0],
      p = rankSynergyFeatPlan(s, key, check, { noSharedLanguage: true }).evidence,
      c = { checkKind: "skill", skillKey: key, checkId: check.id, rankSynergyFeats: p },
      e = rollEvidence(c);
    validateRankSynergyFeatProof(s, p, c);
    for (const patch of [{ checkKind: "knowledge" }, { skillKey: "drive" }, { checkId: "other" }])
      assert.throws(() => validateRankSynergyFeatProof(s, p, { ...c, ...patch }), /changed/);
    assert.equal(rollEvidenceMatches(rollEvidence({ ...c, rankSynergyFeats: null }), c), false);
    for (const field of ["sources", "noSharedLanguage", "checkId", "skillKey", "version"]) {
      const n = structuredClone(c);
      n.rankSynergyFeats[field] = "changed";
      assert.equal(rollEvidenceMatches(e, n), false);
    }
    s.skillTotals[row.skill].ranks++;
    assert.throws(() => validateRankSynergyFeatProof(s, p, c), /changed/);
    s.skillTotals[row.skill].ranks--;
    s.activeFeatNames = [];
    assert.throws(() => validateRankSynergyFeatProof(s, p, c), /changed/);
    validateRankSynergyFeatProof(s, null, c);
  }
});
globalThis.Actor = class {
  constructor() {
    this.system = state();
    this.items = [];
    this.type = "agent";
    this.uuid = "Actor.rankSynergy";
    this.isOwner = true;
  }
};
globalThis.CONFIG = { SPYCRAFT: cfg };
globalThis.game = { user: { isGM: true }, settings: { get: () => false }, i18n: { localize: String } };
globalThis.foundry = { utils: { escapeHTML: String } };
globalThis.ui = { notifications: { warn: () => null } };
const { SpycraftActor } = await import("../module/documents/actor.mjs");
await import("../module/apps/actor-prompts/index.mjs");
test("actor dispatch retains each automatic source and rejects feat/rank changes before posting", async () => {
  for (const row of mapping) {
    const a = new SpycraftActor();
    a.system = state([row.feat]);
    a.rollCheck = async (f, data, options) => ({ data, options });
    const key = row.targets[0],
      r = await a.rollSkill(key, null, { ...opts, check: cfg.skills[key].checks[0].id });
    assert.equal(r.options.rankSynergyFeats.sources[0].feat, row.feat);
    r.options.validateSkillContext();
    a.system.skillTotals[row.skill].ranks++;
    assert.throws(() => r.options.validateSkillContext(), /changed/);
    a.system = state();
    assert.throws(() => r.options.validateSkillContext(), /changed/);
  }
});
test("Silver Tongue Persuasion records its language context, supporting ranks and reduced cap without a new dialog or fixed-result permission", async () => {
  const a = new SpycraftActor();
  a.system = state(["Silver Tongue"]);
  a.rollCheck = async (f, data, options) => ({ data, options });
  const request = { ...opts, check: "persuasion", noSharedLanguage: true },
    r = await a.rollSkill("impress", "cha", request);
  assert.equal(r.options.cap, 45);
  assert.equal(r.data.total, 7);
  assert.equal(r.options.rankSynergyFeats.noSharedLanguage, true);
  assert.equal(r.options.rankSynergyFeats.sources[0].ranks, 10);
  request.noSharedLanguage = false;
  assert.throws(() => r.options.validateSkillContext(), /changed/);
});

const ghostInput = (kind = "sensor", patch = {}) => ({
    ...opts,
    ghostHideTargetKind: kind,
    ghostHideTargetName: "Named sensor / opponent",
    ghostHideConfirmed: true,
    ...patch
  }),
  hide = cfg.skills.sneak.checks.find(c => c.id === "hide");
test("Ghost Basics scopes its two automatic synergies to exact Hide targets, never other skills or Knowledge, and uses the strongest synergy for both types", () => {
  const s = state(["Ghost Basics"]);
  s.skillTotals.acrobatics.ranks = 10;
  s.skillTotals.senseMotive.ranks = 15;
  for (const kind of ["sensor", "living", "both"])
    for (const [key, skill] of Object.entries(cfg.skills))
      for (const c of skill.checks) {
        const b = resolveSkillCheck(state(), key, c, opts),
          r = resolveSkillCheck(s, key, c, ghostInput(kind)),
          eligible = key === "sneak" && c.id === "hide";
        assert.equal(r.total - b.total, eligible ? (kind === "sensor" ? 2 : 3) : 0, key + "/" + c.id);
        assert.equal(r.cap, b.cap);
        assert.equal(r.error, b.error);
        assert.equal(r.threat, b.threat);
        assert.equal(r.timeMultiplier, b.timeMultiplier);
        assert.equal(!!r.rankSynergyFeats, eligible);
        if (!eligible) assert.match(r.blockedReason, /only.*Sneak\/Hide/);
      }
  for (const skill of Object.keys(cfg.skills))
    assert.equal(
      resolveKnowledgeCheck(s, { skill, ...ghostInput("both") }).total,
      resolveKnowledgeCheck(s, { skill }).total
    );
  assert.equal(resolveSkillCheck(s, "sneak", hide, opts).rankSynergyFeats, null);
});
test("Ghost target synergies retain normal rank thresholds/cap, strongest-positive stacking and manual selection without duplication", () => {
  for (const ranks of [0, 4, 5, 9, 10, 24, 25, 40])
    for (const existing of [-2, 0, 1, 4, 6]) {
      const s = state(["Ghost Basics"]);
      s.skillTotals.acrobatics.ranks = ranks;
      s.skillTotals.senseMotive.ranks = ranks;
      s.skillTotals.sneak.bonusEntries = [{ type: "synergy", value: existing }];
      const b = resolveSkillCheck({ ...s, activeFeatNames: [] }, "sneak", hide, opts),
        r = resolveSkillCheck(s, "sneak", hide, ghostInput("both")),
        value = Math.min(5, Math.floor(ranks / 5));
      assert.equal(r.total - b.total, Math.max(0, value, existing) - Math.max(0, existing));
      for (const synergySkill of ["acrobatics", "senseMotive"]) {
        const manual = resolveSkillCheck(s, "sneak", hide, ghostInput("both", { synergySkill }));
        assert.equal(manual.blocked, false, manual.blockedReason);
        assert.equal(manual.total, r.total);
      }
    }
});
test("Ghost Basics target declarations are strict, named and source-qualified while irrelevant supporting ranks stay unread", () => {
  const s = state(["Ghost Basics"]);
  for (const patch of [
    { ghostHideTargetKind: "unknown" },
    { ghostHideTargetName: "" },
    { ghostHideTargetName: "x".repeat(201) },
    { ghostHideConfirmed: false },
    { ghostHideConfirmed: "true" }
  ])
    assert.ok(resolveSkillCheck(s, "sneak", hide, ghostInput("sensor", patch)).blocked);
  assert.ok(resolveSkillCheck(state(), "sneak", hide, ghostInput("sensor")).blocked);
  for (const ranks of [undefined, -1, 1.5, NaN, Infinity, "10"]) {
    s.skillTotals.acrobatics.ranks = ranks;
    assert.ok(resolveSkillCheck(s, "sneak", hide, ghostInput("sensor")).blocked);
    assert.equal(resolveSkillCheck(s, "sneak", hide, ghostInput("living")).blocked, false);
  }
  s.skillTotals.acrobatics.ranks = 10;
  assert.equal(
    resolveSkillCheck(s, "sneak", hide, ghostInput("sensor", { ghostHideTargetName: "  Named sensor  " }))
      .rankSynergyFeats.ghostHide.targetName,
    "Named sensor"
  );
});
test("Ghost Hide dispatch freezes target/ranks in existing immutable proof and rejects live source or supporting-rank drift", async () => {
  const a = new SpycraftActor();
  a.system = state(["Ghost Basics"]);
  a.rollCheck = async (_f, _d, o) => o;
  const request = { check: hide.id, ...ghostInput("both") },
    r = await a.rollSkill("sneak", null, request),
    proof = r.rankSynergyFeats;
  assert.equal(proof.sources.length, 2);
  assert.equal(proof.ghostHide.targetKind, "both");
  r.validateSkillContext();
  validateRankSynergyFeatProof(a.system, proof, { checkKind: "skill", skillKey: "sneak", checkId: hide.id });
  for (const field of ["targetKind", "targetName", "confirmed"]) {
    const c = { checkKind: "skill", rankSynergyFeats: proof },
      changed = structuredClone(c);
    changed.rankSynergyFeats.ghostHide[field] = "changed";
    assert.equal(rollEvidenceMatches(rollEvidence(c), changed), false);
  }
  a.system.skillTotals.acrobatics.ranks++;
  assert.throws(() => r.validateSkillContext(), /changed/);
  a.system.skillTotals.acrobatics.ranks--;
  a.system.activeFeatNames = [];
  assert.throws(() => r.validateSkillContext(), /changed/);
  assert.throws(
    () => validateRankSynergyFeatProof(a.system, proof, { checkKind: "skill", skillKey: "sneak", checkId: hide.id }),
    /changed/
  );
  const silver = rankSynergyFeatPlan(state(["Silver Tongue"]), "bluff", cfg.skills.bluff.checks[0]).evidence;
  assert.equal(Object.hasOwn(silver, "ghostHide"), false);
});
