import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import { computeAgent } from "../module/rules/engine.mjs";
import { resolveSkillCheck } from "../module/rules/skills.mjs";
import { resolveKnowledgeCheck } from "../module/rules/knowledge.mjs";
import { rollEvidence, rollEvidenceMatches } from "../module/rules/outcomes.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";
const classes = JSON.parse(readFileSync(new URL("../src/data/classes.json", import.meta.url))),
  feats = JSON.parse(readFileSync(new URL("../src/data/feats.json", import.meta.url)));
function state(owned = true) {
  const c = classes.find(c => c.key === "soldier"),
    d = feats.find(f => f.name === "Polyglot"),
    bases = { str: 12, dex: 13, con: 14, int: 15, wis: 12, cha: 11 },
    s = {
      abilities: Object.fromEntries(Object.entries(bases).map(([k, base]) => [k, { base, misc: 0 }])),
      progression: [
        {
          classId: "soldier",
          vitality: 12,
          skills: { athletics: 4, intimidate: 4, notice: 4, resolve: 4, cultures: 8 }
        },
        { classId: "soldier", vitality: 6, skills: { athletics: 1, intimidate: 1, notice: 1, resolve: 1, cultures: 2 } }
      ],
      skills: {},
      focuses: { cultures: [] },
      misc: {}
    };
  return computeAgent(
    s,
    [
      {
        id: "soldier",
        type: "class",
        name: "Soldier",
        system: { ...structuredClone(c), identifier: "soldier", vitalityDie: 12 }
      },
      ...(owned
        ? [
            {
              id: "polyglot",
              type: "feat",
              name: "Polyglot",
              system: { ...structuredClone(d), tree: "style", acquiredAtLevel: 1 }
            }
          ]
        : [])
    ],
    cfg
  );
}
const input = { synergySkill: "none", gearStatus: "available" };
test("Polyglot already grants exactly two additional Cultures focus choices, alongside ordinary rank-based choices", () => {
  const s = state(),
    b = state(false);
  assert.equal(s.featStatus.polyglot.ok, true);
  assert.equal(s.skillTotals.cultures.ranks, 5);
  assert.equal(s.focusPicks.cultures.baseAvailable, b.focusPicks.cultures.baseAvailable + 2);
  assert.equal(s.focusPicks.cultures.baseAvailable, 4);
  assert.deepEqual(s.skillPurchaseIssues, []);
});
test("all Impress and Networking uses automatically gain Cultures synergy, with no leakage to other named uses or Knowledge", () => {
  const s = state(),
    base = state(false);
  for (const [key, skill] of Object.entries(cfg.skills))
    for (const c of skill.checks) {
      const a = resolveSkillCheck(base, key, c, input),
        b = resolveSkillCheck(s, key, c, input),
        eligible = ["impress", "networking"].includes(key);
      assert.equal(b.total - a.total, eligible ? 1 : 0, key + "/" + c.id);
      assert.equal(b.error, a.error);
      assert.equal(b.cap, a.cap);
      if (eligible) assert.equal(b.polyglot.culturesRanks, 5);
      else assert.equal(b.polyglot, null);
    }
  for (const skill of Object.keys(cfg.skills)) {
    const a = resolveKnowledgeCheck(base, { skill }),
      b = resolveKnowledgeCheck(s, { skill });
    assert.equal(b.total, a.total, skill);
    assert.equal(b.threat, a.threat, skill);
  }
});
test("explicit Cultures synergy also works without an appropriate region focus, but never waives the Language cap penalty", () => {
  const s = state(),
    c = cfg.skills.impress.checks.find(c => c.id === "influence"),
    p = resolveSkillCheck(s, "impress", c, {
      ...input,
      synergySkill: "cultures",
      synergyFocus: "Northern Europe",
      synergyConditionMet: false
    });
  assert.equal(p.blocked, false, p.blockedReason);
  assert.equal(p.synergy, 1);
  assert.equal(p.total, resolveSkillCheck(s, "impress", c, input).total);
  assert.equal(s.focusTotals.cultures.includes("Northern Europe"), false);
  const noLanguage = resolveSkillCheck(s, "impress", c, { ...input, noSharedLanguage: true });
  assert.equal(noLanguage.skillTags.capAdjustment, -20);
  assert.equal(noLanguage.blocked, true);
});
test("rank synergy uses normal five-rank steps, caps at five and competes with other positive synergy instead of adding twice", () => {
  const s = state(),
    c = cfg.skills.impress.checks.find(c => c.id === "influence");
  for (const ranks of [4, 5, 9, 10, 24, 25, 40]) {
    s.skillTotals.cultures.ranks = ranks;
    const p = resolveSkillCheck(s, "impress", c, input);
    assert.equal(p.polyglot.synergy, Math.min(5, Math.floor(ranks / 5)));
  }
  s.skillTotals.cultures.ranks = 5;
  s.skillTotals.senseMotive.ranks = 25;
  const p = resolveSkillCheck(s, "impress", c, { ...input, synergySkill: "senseMotive" }),
    ordinary = resolveSkillCheck(state(false), "impress", c, input);
  assert.equal(p.total, ordinary.total + 5);
});
test("Polyglot rank/focus-exception evidence cannot be rewritten after the check", () => {
  const s = state(),
    c = { checkKind: "skill", polyglot: resolveSkillCheck(s, "impress", cfg.skills.impress.checks[0], input).polyglot },
    e = rollEvidence(c);
  assert.ok(c.polyglot);
  assert.equal(rollEvidenceMatches(e, c), true);
  for (const key of ["source", "culturesRanks", "synergy", "focusException"]) {
    const n = structuredClone(c);
    n.polyglot[key] = "changed";
    assert.equal(rollEvidenceMatches(e, n), false);
  }
  assert.equal(rollEvidenceMatches(e, { checkKind: "skill" }), false);
});
globalThis.Actor = class {
  constructor() {
    this.system = state();
    this.items = [];
    this.type = "agent";
    this.uuid = "Actor.polyglot";
    this.isOwner = true;
  }
};
globalThis.CONFIG = { SPYCRAFT: cfg };
globalThis.game = { user: { isGM: true }, settings: { get: () => false }, i18n: { localize: String } };
globalThis.foundry = { utils: { escapeHTML } };
globalThis.ui = { notifications: { warn: () => null } };
const { SpycraftActor } = await import("../module/documents/actor.mjs");
await import("../module/apps/actor-prompts/index.mjs");
test("Actor dispatch captures automatic synergy and checks the feat/rank source again before posting", async () => {
  const a = new SpycraftActor();
  a.rollCheck = async (_formula, _data, options) => options;
  const p = await a.rollSkill("impress", "cha", { check: "influence", ...input });
  assert.equal(p.polyglot.synergy, 1);
  assert.equal(typeof p.validateSkillContext, "function");
  p.validateSkillContext();
  a.system.skillTotals.cultures.ranks = 10;
  assert.throws(() => p.validateSkillContext(), /changed/);
  a.system = state(false);
  assert.throws(() => p.validateSkillContext(), /changed/);
});
