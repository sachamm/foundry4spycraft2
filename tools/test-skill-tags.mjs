import test from "node:test";
import assert from "node:assert/strict";
import { skillTagPlan } from "../module/rules/skill-tags.mjs";
import { resolveSkillCheck } from "../module/rules/skills.mjs";
import { resolveKnowledgeCheck } from "../module/rules/knowledge.mjs";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";
// Printed Hands-On uses whose extracted tags retain a wrapped hyphen.
const wrappedHandsOn = new Set(["electronics/repair", "electronics/sabotage", "mechanics/repair"]);
const state = () => ({
  activeFeatNames: [],
  knowledge: 8,
  skillTotals: Object.fromEntries(
    Object.values(cfg.skills).map(skill => [
      skill.key,
      {
        name: skill.name,
        ranks: 13,
        cap: 60,
        threat: 20,
        totals: skill.abilities.map(ability => ({ ability, total: 16 }))
      }
    ])
  )
});
test("every named use applies Hands-On and Language only when its own tag and declared circumstance require them", () => {
  const s = state();
  for (const [key, skill] of Object.entries(cfg.skills))
    for (const check of skill.checks) {
      const base = resolveSkillCheck(s, key, check, {
          gearStatus: "available",
          synergySkill: "none",
          trackingSurface: "verySoft"
        }),
        r = resolveSkillCheck(s, key, check, {
          gearStatus: "available",
          synergySkill: "none",
          trackingSurface: "verySoft",
          oneHanded: true,
          noSharedLanguage: true
        });
      assert.equal(
        r.total - base.total,
        check.tags.includes("Hands-On") || wrappedHandsOn.has(key + "/" + check.id) ? -4 : 0,
        key + "/" + check.id
      );
      assert.equal(r.cap, base.cap - (check.tags.includes("Language") ? 20 : 0));
      const nonBoolean = skillTagPlan(s, key, check, { oneHanded: "true", noSharedLanguage: "true" });
      assert.equal(nonBoolean.handPenalty, 0);
      assert.equal(nonBoolean.capAdjustment, 0);
    }
});
test("Two-Weapon Basics reduces only the one-hand Hands-On penalty, without affecting normal checks or Language caps", () => {
  const s = state();
  s.activeFeatNames = ["Two-Weapon Basics"];
  for (const [key, skill] of Object.entries(cfg.skills))
    for (const check of skill.checks) {
      const p = skillTagPlan(s, key, check, { oneHanded: true, noSharedLanguage: true });
      assert.equal(p.handPenalty, check.tags.includes("Hands-On") || wrappedHandsOn.has(key + "/" + check.id) ? -2 : 0);
      assert.equal(p.capAdjustment, check.tags.includes("Language") ? -20 : 0);
      assert.equal(skillTagPlan(s, key, check).handPenalty, 0);
    }
  assert.equal(
    resolveKnowledgeCheck(s, { skill: "analysis", oneHanded: true, noSharedLanguage: true }).total,
    resolveKnowledgeCheck(s, { skill: "analysis" }).total
  );
});
test("transmitting Innuendo adds Hands-On while receiving it and unrelated message declarations do not", () => {
  const s = state(),
    check = cfg.skills.senseMotive.checks.find(c => c.id === "innuendo");
  assert.equal(skillTagPlan(s, "senseMotive", check, { oneHanded: true }).handPenalty, 0);
  const send = skillTagPlan(s, "senseMotive", check, { conveyingMessage: true, oneHanded: true });
  assert.equal(send.handPenalty, -4);
  assert.equal(send.addedHandsOn, true);
  assert.ok(skillTagPlan(s, "senseMotive", check, { conveyingMessage: true, bound: true }).blockedReason);
  assert.equal(skillTagPlan(s, "senseMotive", check, { bound: true }).blockedReason, "");
  assert.equal(
    skillTagPlan(s, "notice", { id: "innuendo", tags: "" }, { conveyingMessage: true, oneHanded: true }).handPenalty,
    0
  );
});
test("Bound prevents every Grasp/Hands-On skill use, including Innuendo transmission, even with Two-Weapon Basics", () => {
  const s = state();
  s.activeFeatNames = ["Two-Weapon Basics"];
  for (const [key, skill] of Object.entries(cfg.skills))
    for (const check of skill.checks)
      assert.equal(
        !!skillTagPlan(s, key, check, { bound: true }).blockedReason,
        check.tags.includes("Grasp") || check.tags.includes("Hands-On") || wrappedHandsOn.has(key + "/" + check.id),
        key + "/" + check.id
      );
});
test("Language cap penalty combines with Home Turf, remains below the five-point eligibility boundary, and respects an explicitly lifted cap", () => {
  const s = state(),
    check = cfg.skills.investigation.checks.find(c => c.id === "canvass-area");
  s.activeFeatNames = ["Home Turf"];
  assert.equal(
    resolveSkillCheck(s, "investigation", check, { homeTurf: true, noSharedLanguage: true, synergySkill: "none" }).cap,
    45
  );
  s.skillTotals.investigation.cap = 24;
  assert.equal(
    resolveSkillCheck(s, "investigation", check, { noSharedLanguage: true, synergySkill: "none" }).blocked,
    true
  );
  s.skillTotals.investigation.cap = 25;
  assert.equal(
    resolveSkillCheck(s, "investigation", check, { noSharedLanguage: true, synergySkill: "none" }).blocked,
    false
  );
  assert.equal(
    resolveSkillCheck(s, "investigation", check, { noSharedLanguage: true, hailMaryUncap: true, synergySkill: "none" })
      .cap,
    null
  );
});
globalThis.Actor = class {
  constructor() {
    this.system = state();
    this.system.actionDice = { value: 0 };
    this.statuses = new Set();
    this.items = [];
    this.type = "agent";
    this.uuid = "Actor.tags";
    this.isOwner = true;
  }
};
globalThis.CONFIG = { SPYCRAFT: cfg };
globalThis.game = { user: { isGM: true }, settings: { get: () => false }, i18n: { localize: s => s } };
globalThis.foundry = { utils: { escapeHTML } };
globalThis.ui = { notifications: { warn: () => null } };
const { SpycraftActor } = await import("../module/documents/actor.mjs");
await import("../module/apps/actor-prompts/index.mjs");
test("entry records tag circumstances and rechecks recorded Bound status without letting a false declaration clear it", async () => {
  const a = new SpycraftActor();
  let rolls = 0;
  a.rollCheck = async (formula, data, options) => {
    rolls++;
    return { data, options };
  };
  const input = { check: "appraise", gearStatus: "available", oneHanded: true, synergySkill: "none" },
    r = await a.rollSkill("analysis", "int", input);
  assert.equal(r.data.total, 12);
  assert.equal(r.options.skillTags.handPenalty, -4);
  a.system.activeFeatNames = ["Two-Weapon Basics"];
  assert.equal((await a.rollSkill("analysis", "int", input)).data.total, 14);
  a.statuses.add("bound");
  const before = rolls;
  assert.equal(await a.rollSkill("analysis", "int", { ...input, bound: false }), false);
  assert.equal(rolls, before);
  a.statuses.clear();
  const language = await a.rollSkill("investigation", "cha", {
    check: "canvass-area",
    noSharedLanguage: true,
    synergySkill: "none"
  });
  assert.equal(language.options.cap, 40);
  assert.equal(language.options.skillTags.noSharedLanguage, true);
  assert.equal(a.system.actionDice.value, 0);
});

test("Mute blocks every configured Language-tagged skill use and leaves other named uses available", () => {
  const system = { conditionContext: { mute: true }, activeFeatNames: [] };
  let language = 0,
    other = 0;
  for (const [key, skill] of Object.entries(cfg.skills))
    for (const check of skill.checks ?? []) {
      const plan = skillTagPlan(system, key, check);
      if (check.tags.includes("Language")) {
        assert.match(plan.blockedReason, /Mute/, key + "/" + check.id);
        language++;
      } else {
        assert.equal(plan.blockedReason, "", key + "/" + check.id);
        other++;
      }
    }
  assert.ok(language > 0);
  assert.ok(other > 0);
  assert.equal(skillTagPlan({ conditionContext: {} }, "bluff", { id: "test", tags: "Language" }).blockedReason, "");
  const combined = skillTagPlan({ conditionContext: { mute: true, bound: true } }, "test", {
    id: "test",
    tags: "Language, Hands-On"
  });
  assert.match(combined.blockedReason, /Mute/);
  assert.match(combined.blockedReason, /Bound/);
});

test("Mute remains a tag restriction after taking options, attribute substitution and paid Hail Mary declarations", async () => {
  const s = state();
  s.conditionContext = { mute: true };
  s.classLevels = { schemer: 4 };
  s.abilities = Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(k => [k, { value: 14, mod: 2 }]));
  for (const [key, skill] of Object.entries(cfg.skills))
    for (const check of skill.checks)
      if (check.tags.includes("Language"))
        for (const method of ["roll", "take10", "take20"])
          for (const allAccordingToPlan of [false, true]) {
            const p = resolveSkillCheck(s, key, check, {
              gearStatus: "available",
              synergySkill: "none",
              method,
              safeToTake: true,
              allAccordingToPlan,
              hailMaryActive: true,
              hailMaryUncap: true,
              modifier: 999
            });
            assert.match(p.blockedReason, /Mute/, key + "/" + check.id);
          }
  const a = new SpycraftActor();
  a.system.conditionContext = { mute: true };
  let rolls = 0;
  a.rollCheck = async () => {
    rolls++;
  };
  const before = a.system.actionDice.value;
  await a.rollSkill("investigation", "cha", {
    check: "canvass-area",
    gearStatus: "available",
    synergySkill: "none",
    hailMaryActive: true,
    hailMaryUncap: true,
    modifier: 999
  });
  assert.equal(rolls, 0);
  assert.equal(a.system.actionDice.value, before);
});
