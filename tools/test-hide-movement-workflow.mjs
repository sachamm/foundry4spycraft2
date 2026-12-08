import test from "node:test";
import assert from "node:assert/strict";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import { resolveSkillCheck } from "../module/rules/skills.mjs";
import { resolveKnowledgeCheck } from "../module/rules/knowledge.mjs";
import { hideMovementPlan, validateHideMovementProof } from "../module/rules/hide-movement.mjs";
import { rankSynergyFeatPlan } from "../module/rules/rank-synergy-feats.mjs";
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
  }),
  hide = cfg.skills.sneak.checks.find(c => c.id === "hide"),
  ordinary = { gearStatus: "available", synergySkill: "none" },
  input = (distance = 30, patch = {}) => ({
    ...ordinary,
    hideMovement: true,
    hideDistanceFeet: distance,
    hideRouteConfirmed: true,
    hideActionConfirmed: true,
    ...patch
  });
test("movement applies an exact check penalty and pre-reduction error increase only on the named Hide check without changing caps, threat or timing", () => {
  for (const [key, skill] of Object.entries(cfg.skills))
    for (const c of skill.checks) {
      const s = state(),
        b = resolveSkillCheck(s, key, c, ordinary),
        r = resolveSkillCheck(s, key, c, input(30)),
        eligible = key === "sneak" && c.id === "hide";
      assert.equal(r.total - b.total, eligible ? -4 : 0, key + "/" + c.id);
      assert.equal(r.error - b.error, eligible ? 1 : 0);
      assert.equal(r.cap, b.cap);
      assert.equal(r.threat, b.threat);
      assert.equal(r.timeMultiplier, b.timeMultiplier);
      assert.equal(!!r.hideMovement, eligible);
      if (!eligible) assert.match(r.blockedReason, /only.*Sneak\/Hide/);
    }
  for (const skill of Object.keys(cfg.skills))
    assert.equal(
      resolveKnowledgeCheck(state(), { skill, ...input(30) }).total,
      resolveKnowledgeCheck(state(), { skill }).total
    );
});
test("ground movement penalties remain check adjustments under Baffled/Incompetent while Ghost tiers alter only their exact check penalties and allowance", () => {
  for (const conditions of [{}, { baffled: true }, { incompetent: true }, { sickened: true }]) {
    const s = state();
    s.conditionContext = conditions;
    const b = resolveSkillCheck(s, "sneak", hide, ordinary),
      r = resolveSkillCheck(s, "sneak", hide, input(30));
    assert.equal(r.total - b.total, -4);
    assert.equal(r.normalSkillBonus, b.normalSkillBonus);
    assert.equal(r.checkAdjustment - b.checkAdjustment, -4);
  }
  for (const [feats, distance, penalty, error] of [
    [["Ghost Basics"], 30, 0, 2],
    [["Ghost Basics"], 60, -8, 4],
    [["Ghost Basics", "Ghost Mastery"], 60, -4, 4],
    [["Ghost Basics", "Ghost Mastery", "Ghost Supremacy"], 60, 0, 4]
  ]) {
    const s = state(feats),
      r = resolveSkillCheck(s, "sneak", hide, input(distance)),
      b = resolveSkillCheck(s, "sneak", hide, ordinary);
    assert.equal(r.blocked, false, r.blockedReason);
    assert.equal(r.total - b.total, penalty);
    assert.equal(r.error, error);
    assert.equal(r.hideMovement.maximumFeet, 60);
    for (const ability of cfg.skills.sneak.abilities) {
      const keyed = resolveSkillCheck(s, "sneak", hide, input(distance, { ability })),
        normal = resolveSkillCheck(s, "sneak", hide, { ...ordinary, ability });
      assert.equal(keyed.ability, ability);
      assert.equal(keyed.total - normal.total, penalty);
      assert.equal(keyed.error, error);
    }
  }
});
test("movement error increases precede normal reduction/floors, and unrelated manual check modifiers stay separate", () => {
  const s = state(["Ghost Basics"]);
  s.skillTotals.sneak.errorReduction = 1;
  const b = resolveSkillCheck(s, "sneak", hide, ordinary),
    r = resolveSkillCheck(s, "sneak", hide, input(30, { modifier: -2 }));
  assert.equal(b.error, 0);
  assert.equal(r.error, 1);
  assert.equal(r.total - b.total, -2);
  s.skillTotals.sneak.errorReductionZero = 1;
  assert.equal(resolveSkillCheck(s, "sneak", hide, input(30)).error, 0);
});
test("turning movement or Ghost target synergy off ignores retained form values without reading unused Speed or supporting ranks", () => {
  const s = state(["Ghost Basics"]);
  Object.defineProperty(s, "speed", {
    get() {
      throw Error("Unused Speed read");
    }
  });
  const p = hideMovementPlan(s, "sneak", hide, input(60, { hideMovement: false }));
  assert.equal(p.evidence, null);
  assert.equal(p.blockedReason, "");
  const baseline = resolveSkillCheck(s, "sneak", hide, ordinary),
    r = resolveSkillCheck(s, "sneak", hide, input(60, { hideMovement: false }));
  assert.equal(r.total, baseline.total);
  assert.equal(r.hideMovement, null);
  Object.defineProperty(s.skillTotals, "acrobatics", {
    get() {
      throw Error("Unused supporting rank read");
    }
  });
  assert.equal(
    rankSynergyFeatPlan(s, "sneak", hide, {
      ghostHideTargetKind: "",
      ghostHideTargetName: "Old target",
      ghostHideConfirmed: true
    }).evidence,
    null
  );
});
test("movement evidence refuses late addition/removal/change while an unchanged ordinary legacy receipt remains valid", () => {
  const s = state(["Ghost Basics"]),
    proof = resolveSkillCheck(s, "sneak", hide, input(60)).hideMovement,
    c = { checkKind: "skill", skillKey: "sneak", checkId: "hide", checkMethod: "roll", hideMovement: proof },
    e = rollEvidence(c);
  assert.equal(rollEvidenceMatches(e, c), true);
  assert.equal(rollEvidenceMatches(rollEvidence({ ...c, hideMovement: null }), c), false);
  for (const field of [
    "sources",
    "speed",
    "distanceFeet",
    "maximumFeet",
    "penalty",
    "errorIncrease",
    "routeConfirmed",
    "actionConfirmed",
    "mode"
  ]) {
    const n = structuredClone(c);
    n.hideMovement[field] = "changed";
    assert.equal(rollEvidenceMatches(e, n), false);
  }
  assert.equal(rollEvidenceMatches(rollEvidence({ checkKind: "skill" }), { checkKind: "skill" }), true);
});
globalThis.Actor = class {
  constructor() {
    this.type = "agent";
    this.isOwner = true;
    this.uuid = "Actor.hide";
    this.items = [];
    this.flags = {};
    this.system = state(["Ghost Basics"]);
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
test("Actor entry parses numeric form distances, records the authoritative allowance and never accepts a fabricated Speed/maximum payload", async () => {
  const a = new SpycraftActor();
  hook = async () => {};
  posts = [];
  const m = await a.rollSkill("sneak", null, { check: "hide", ...input("60"), speed: 999, hideMaximumFeet: 999 });
  assert.equal(m.flags.spycraft2.hideMovement.speed, 30);
  assert.equal(m.flags.spycraft2.hideMovement.maximumFeet, 60);
  assert.equal(m.flags.spycraft2.hideMovement.distanceFeet, 60);
  assert.equal(m.flags.spycraft2.rollData.total, 2);
  assert.equal(m.flags.spycraft2.error, 4);
  const n = posts.length;
  await a.rollSkill("sneak", null, { check: "hide", ...input("61"), speed: 999, hideMaximumFeet: 999 });
  assert.equal(posts.length, n);
  const plain = await a.rollSkill("sneak", null, { check: "hide", ...input("60", { hideMovement: false }) });
  assert.equal(plain.flags.spycraft2.hideMovement, null);
  assert.equal(plain.flags.spycraft2.rollData.total, 10);
});
test("real RNG source, Speed and declaration drift reject before posting a stale Hide receipt", async () => {
  for (const change of ["source", "speed", "declaration"]) {
    const a = new SpycraftActor(),
      request = { check: "hide", ...input(60) };
    posts = [];
    hook = async () => {
      if (change === "source") a.system.activeFeatNames = [];
      if (change === "speed") a.system.speed = 15;
      if (change === "declaration") request.hideDistanceFeet = 30;
    };
    await assert.rejects(a.rollSkill("sneak", null, request), /changed|exceeds/);
    assert.equal(posts.length, 0, change);
  }
  hook = async () => {};
});
test("replacement validation checks the same current source/Speed before rolling again and rejects malformed enabled movement scopes", async () => {
  const a = new SpycraftActor(),
    proof = resolveSkillCheck(a.system, "sneak", hide, input(60)).hideMovement,
    context = { checkKind: "skill", skillKey: "sneak", checkId: "hide", checkMethod: "roll" };
  validateHideMovementProof(a.system, proof, context);
  rolls = 0;
  hook = async () => {};
  a.system.activeFeatNames = [];
  await assert.rejects(a.rollCheck("1d20", {}, { ...context, hideMovement: proof }), /exceeds|changed/);
  assert.equal(rolls, 0);
  for (const patch of [
    { hideDistanceFeet: "" },
    { hideMovementMode: "swim" },
    { hideRouteConfirmed: "true" },
    { hideActionConfirmed: false }
  ]) {
    const n = posts.length;
    await a.rollSkill("sneak", null, { check: "hide", ...input(5, patch) });
    assert.equal(posts.length, n);
  }
});
