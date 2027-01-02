/**
 * Zero-lockout & privacy tests:
 * - All 180 (30 skills x 6 attributes) combinations compute valid totals and reconcilable breakdowns
 * - Synthetic General / improvised check vs Modified Named Check separation (p.87)
 * - 3-tier findings (`integrity` vs `discretion` vs `exception`) and logged `Roll anyway` exceptions
 * - Variable base error states (`unresolved`, genuine `0`, explicit table `1`, `pending`)
 * - Strict WebSocket wire-level privacy sanitization for open NPC rolls and secret stubs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { buildPacks } from "./lib/pack-docs.mjs";
import { computeAgent } from "../module/rules/engine.mjs";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import { ALL_ABILITIES, improvisedSkillCheck, skillTotalForAbility } from "../module/rules/skill-defaults.mjs";
import { resolveSkillCheck } from "../module/rules/skills.mjs";
import { skillBreakdown, skillCheckBreakdown } from "../module/rules/bonus-breakdown.mjs";
import {
  buildSkillRollAudit,
  sanitizePublicRollAudit,
  getNpcPrivateRollEvidence,
  clearNpcPrivateRollCache
} from "../module/rules/skill-audit.mjs";

const pack = buildPacks().packs["sample-agents"];
const sampleSystem = (index = 0) => {
  const doc = pack.docs[index];
  const items = doc.embedded.items.map(item => ({ ...structuredClone(item), id: item._id }));
  return computeAgent(structuredClone(doc.system), items, cfg);
};

test("all 180 (30 skills x 6 attributes) combinations compute valid totals and reconciled breakdowns without mutating skillTotals", () => {
  const sys = sampleSystem();
  let tested = 0;
  for (const [key, skillDef] of Object.entries(cfg.skills)) {
    const beforeTotals = sys.skillTotals[key].totals.map(t => t.ability);
    const check = skillDef.checks[0];
    for (const attr of ALL_ABILITIES) {
      tested++;
      const row = skillTotalForAbility(sys, key, attr);
      assert.ok(row && Number.isFinite(row.total), `${key} (${attr}) must compute finite total`);
      const parts = skillBreakdown(sys, key, attr);
      assert.equal(
        parts.reduce((sum, p) => sum + p.value, 0),
        row.total,
        `${key} (${attr}) breakdown must sum to total`
      );
      assert.ok(
        parts.some(p => p.label === attr.toUpperCase()),
        `${key} (${attr}) breakdown must explicitly label ${attr.toUpperCase()}`
      );
      const plan = resolveSkillCheck(sys, key, check, {
        ability: attr,
        abilityOverride: true,
        gearStatus: "available",
        synergySkill: "none",
        trackingSurface: "verySoft"
      });
      assert.ok(plan && Number.isFinite(plan.total), `${key}/${check.id} (${attr}) plan must be valid`);
      assert.equal(plan.ability, attr);
      const isStandard = check.attributes.includes(attr);
      assert.equal(Boolean(plan.customAbility), !isStandard);
      const checkParts = skillCheckBreakdown(sys, key, plan, 2);
      if (plan.total !== 0) assert.ok(checkParts.length > 0);
    }
    assert.deepEqual(
      sys.skillTotals[key].totals.map(t => t.ability),
      beforeTotals,
      `${key}.totals must stay unmutated`
    );
  }
  assert.equal(tested, 180);
});

test("General / improvised check (p.87) stays cleanly distinct from modified named checks", () => {
  const sys = sampleSystem();
  const improvised = improvisedSkillCheck(sys.skillTotals.athletics);
  const impPlan = resolveSkillCheck(sys, "athletics", improvised, {
    ability: "cha",
    improvisedNote: "Bend iron bar to impress crowd"
  });
  assert.equal(impPlan.blocked, false);
  assert.equal(impPlan.ability, "cha");
  assert.equal(impPlan.improvised, true);
  assert.equal(impPlan.improvisedNote, "Bend iron bar to impress crowd");
  assert.equal(impPlan.skillGear, null, "Improvised check inherits no scripted gear tags");
  assert.equal(impPlan.error, 1 + (sys.skillTotals.athletics.ranks === 0 ? 2 : 0));

  // Modified named check (Athletics / Climb with CHA) keeps Climb's Gear tag while swapping attribute to CHA.
  const climb = cfg.skills.athletics.checks.find(c => c.id === "climb");
  const modPlan = resolveSkillCheck(sys, "athletics", climb, {
    ability: "cha",
    abilityOverride: true,
    gearStatus: "missing"
  });
  assert.equal(modPlan.blocked, false);
  assert.equal(modPlan.ability, "cha");
  assert.equal(modPlan.customAbility?.used, "cha");
  assert.deepEqual(modPlan.customAbility?.standard, ["con"]);
  assert.equal(modPlan.skillGear?.required, true, "Modified named check retains its scripted Gear tag");
});

test("3-tier findings keep integrity stops enforced while allowing logged Roll anyway exceptions", () => {
  const sys = sampleSystem();
  const firstAid = cfg.skills.medicine.checks.find(c => c.id === "first-aid");
  // Missing Gear Only blocks by default (RAW p.101).
  const blocked = resolveSkillCheck(sys, "medicine", firstAid, { gearStatus: "missing" });
  assert.equal(blocked.blocked, true);
  assert.ok(blocked.findings.exception.length > 0);
  assert.equal(blocked.findings.integrity.length, 0);

  // With overrideRuleBlocks: true ("Roll anyway"), the roll proceeds and logs the exact normal consequence.
  const overridden = resolveSkillCheck(sys, "medicine", firstAid, {
    gearStatus: "missing",
    overrideRuleBlocks: true
  });
  assert.equal(overridden.blocked, false);
  assert.ok(overridden.ruleOverrides.some(r => /Gear Only/i.test(r)));
  assert.match(overridden.notes, /Table exception \(rolled anyway\)/);

  // Integrity stop (unknown method) stays blocked even if overrideRuleBlocks is true!
  const invalidMethod = resolveSkillCheck(sys, "medicine", firstAid, {
    gearStatus: "available",
    method: "bogus",
    overrideRuleBlocks: true
  });
  assert.equal(invalidMethod.blocked, true);
  assert.ok(invalidMethod.findings.integrity.length > 0);
});

test("variable base error checks distinguish unresolved, genuine 0, explicit 1, and error pending", () => {
  const sys = sampleSystem();
  const decipher = cfg.skills.analysis.checks.find(c => c.id === "decipher");
  const zeroErr = resolveSkillCheck(sys, "analysis", decipher, { gearStatus: "available", baseErrorOverride: 0 });
  assert.equal(zeroErr.errorPending, false);
  assert.match(zeroErr.baseErrorSource, /0/);

  const tableOne = resolveSkillCheck(sys, "analysis", decipher, { gearStatus: "available", baseErrorOverride: 1 });
  assert.equal(tableOne.errorPending, false);
  assert.match(tableOne.baseErrorSource, /1/);
  assert.ok(tableOne.error >= 1);

  const pending = resolveSkillCheck(sys, "analysis", decipher, {
    gearStatus: "available",
    baseErrorOverride: "pending"
  });
  assert.equal(pending.errorPending, true);
  assert.equal(pending.error, 0);
  assert.match(pending.baseErrorSource, /pending/i);
});

test("sanitizePublicRollAudit strips private bonuses, gear grades, situational modifiers, and assumptions from public NPC flags", () => {
  const sys = sampleSystem();
  const climb = cfg.skills.athletics.checks.find(c => c.id === "climb");
  const plan = resolveSkillCheck(sys, "athletics", climb, {
    ability: "cha",
    abilityOverride: true,
    gearStatus: "available",
    overrideRuleBlocks: true
  });
  const full = buildSkillRollAudit({
    source: "play",
    skillKey: "athletics",
    skillName: "Athletics",
    check: climb,
    plan,
    input: { ability: "cha", modifier: 3, focus: "Alpine" },
    quick: true,
    quickAssumptions: ["Used Climbing Kit III"]
  });
  // Public Agent card preserves full audit.
  const agentPublic = sanitizePublicRollAudit(full, { actorType: "agent" });
  assert.equal(agentPublic.situationalModifier, 3);
  assert.equal(agentPublic.quickAssumptions.length, 1);

  // Public NPC card strips internal gear, modifiers, focus, and quick assumptions on the wire.
  const npcPublic = sanitizePublicRollAudit(full, { actorType: "npc" });
  assert.equal(npcPublic.ability, "cha");
  assert.equal(npcPublic.customAbility, true);
  assert.equal(npcPublic.situationalModifier, undefined);
  assert.equal(npcPublic.gear, undefined);
  assert.equal(npcPublic.quickAssumptions, undefined);
  assert.equal(npcPublic.focus, undefined);
  assert.equal(npcPublic.baseErrorSource, undefined);

  // Secret player stub keeps player choices and omits hidden internals.
  const secretStub = sanitizePublicRollAudit(full, { actorType: "agent", secretStub: true });
  assert.equal(secretStub.checkId, "climb");
  assert.equal(secretStub.ability, "cha");
  assert.equal(secretStub.situationalModifier, undefined);
  assert.equal(secretStub.gear, undefined);
});

test("P1 #4: Roll anyway cannot bypass data-integrity blocks or pending GC reviews (Baffled review, invalid kit grade 9)", () => {
  const sys = sampleSystem();
  const climb = cfg.skills.athletics.checks.find(c => c.id === "climb");
  const badSys = structuredClone(sys);
  badSys.baffledApplicationReview = { needsReview: true };
  const baffledPlan = resolveSkillCheck(badSys, "athletics", climb, {
    gearStatus: "available",
    overrideRuleBlocks: true
  });
  assert.equal(baffledPlan.blocked, true, "pending Baffled review must remain blocked even with overrideRuleBlocks");
  assert.ok(baffledPlan.findings.integrity.length >= 1, "Baffled review must be classified as integrity");
  assert.equal(baffledPlan.ruleOverrides.length, 0);

  const invalidGradeKit = {
    id: "bad-kit",
    name: "Climbing Kit IX",
    type: "gear",
    system: { kitSkill: "athletics", kitType: "Climbing Kit", kitGrade: 9, quantity: 1 }
  };
  const badKitPlan = resolveSkillCheck(sys, "athletics", climb, {
    gearStatus: "available",
    gearItem: invalidGradeKit,
    overrideRuleBlocks: true
  });
  assert.equal(badKitPlan.blocked, true, "invalid kit grade 9 must remain blocked even with overrideRuleBlocks");
  assert.ok(badKitPlan.findings.integrity.length >= 1, "invalid kit grade must be classified as integrity");
  assert.equal(badKitPlan.ruleOverrides.length, 0);

  // Re-check P1 #4: invalid per-requirement gearStatus is classified as integrity and cannot be overridden.
  const badPerReqPlan = resolveSkillCheck(sys, "athletics", climb, {
    gearStatus: "available",
    gearStatuses: { "climbing kit": "bogus" },
    overrideRuleBlocks: true
  });
  assert.equal(badPerReqPlan.blocked, true);
  assert.ok(badPerReqPlan.findings.integrity.length >= 1);

  // Re-check P1 #5: unresolved Bribe base error or Chemistry mode with overrideRuleBlocks records an explicit exception.
  const bribe = cfg.skills.bureaucracy.checks.find(c => c.id === "bribe");
  const bribeOverride = resolveSkillCheck(sys, "bureaucracy", bribe, { overrideRuleBlocks: true });
  assert.ok(
    bribeOverride.ruleOverrides.some(r => /Base error range unresolved/i.test(r)),
    "unresolved Bribe override must log an explicit exception"
  );
  const chem = cfg.skills.science.checks.find(c => c.id === "chemistry");
  const chemOverride = resolveSkillCheck(sys, "science", chem, {
    gearStatus: "available",
    overrideRuleBlocks: true
  });
  assert.ok(
    chemOverride.ruleOverrides.some(r => /Active or Secret/i.test(r)),
    "unresolved Chemistry mode override must log an explicit exception"
  );
});

test("P1 #2: public NPC skill ChatMessage payload strips breakdown, cap, modifiers, and rollData while preserving GC-local evidence", async () => {
  const { installFoundry } = await import("./lib/fake-foundry.mjs");
  const prevConfig = globalThis.CONFIG;
  const prevActor = globalThis.Actor;
  const world = installFoundry({ user: { id: "gc", isGM: true } });
  globalThis.CONFIG = { ...globalThis.CONFIG, SPYCRAFT: cfg };
  globalThis.game.settings.register("spycraft2", "usagePeriods", {
    default: { scene: "s1", session: "s1", mission: "m1" }
  });
  globalThis.game.settings.register("spycraft2", "campaignRules", { default: {} });
  globalThis.game.settings.register("spycraft2", "npcRollMode", { default: "publicroll" });
  globalThis.game.settings.register("spycraft2", "rollWithoutDialog", { default: false });
  globalThis.game.settings.register("core", "rollMode", { default: "publicroll" });
  const { registerGCClientSecrets } = await import("../module/apps/gc/client-secrets.mjs");
  registerGCClientSecrets();
  globalThis.Actor = class {
    constructor(data = {}) {
      Object.assign(this, data);
    }
  };
  try {
    const { SpycraftActor } = await import("../module/documents/actor.mjs");
    await import("../module/apps/actor-workflows.mjs");
    const { rollNpcSkill } = await import("../module/apps/gc/npc-play.mjs");
    const posted = [];
    globalThis.Roll = class {
      constructor(formula, data) {
        this.formula = formula;
        this.data = data;
        this.total = 10 + (data?.total ?? 0);
        this.dice = [{ faces: 20, results: [{ active: true, result: 10 }] }];
        this.terms = this.dice;
      }
      async evaluate() {
        return this;
      }
      async toMessage(messageData, _opts) {
        const msg = { id: `npc-msg-${posted.length + 1}`, ...structuredClone(messageData) };
        posted.push(msg);
        return msg;
      }
    };
    const guard = new SpycraftActor({
      name: "Guard",
      type: "npc",
      system: {
        abilities: {
          str: { mod: 2 },
          dex: { mod: 1 },
          con: { mod: 1 },
          int: { mod: 1 },
          wis: { mod: 1 },
          cha: { mod: 1 }
        },
        npcProfile: { enabled: true, type: "standard", threatLevel: 5, skills: { athletics: "IV" } },
        npcDerived: {
          competence: 3,
          skillCap: 40,
          skills: {
            athletics: { key: "athletics", name: "Athletics", bonus: 9, normalBonus: 9, cap: 40, ability: "str" }
          }
        }
      }
    });
    guard.items = [];
    guard.statuses = new Set();
    guard.isOwner = true;

    const msg = await rollNpcSkill(guard, {
      key: "athletics/climb",
      ability: "con",
      modifier: 6,
      error: 1,
      secret: false
    });
    assert.equal(posted.length, 1);
    const wire = msg.flags.spycraft2;
    assert.equal(wire.breakdown, undefined, "public NPC message must not serialize breakdown");
    assert.equal(wire.cap, undefined, "public NPC message must not serialize cap");
    assert.equal(wire.planModifiers, undefined, "public NPC message must not serialize planModifiers");
    assert.equal(
      wire.npcSkillContext?.abilityModifier,
      undefined,
      "public NPC must not leak npcSkillContext.abilityModifier"
    );
    assert.equal(wire.sensoryConditions, undefined, "public NPC must not leak sensoryConditions");
    assert.deepEqual(wire.rollData, {}, "public NPC message must not serialize rollData.total");
    assert.equal(wire.rollAudit?.situationalModifier, undefined, "public NPC rollAudit must not serialize modifier");
    assert.equal(
      guard.flags?.spycraft2?.npcPrivateRolls,
      undefined,
      "private NPC evidence must NEVER be written to replicated actor flags"
    );

    // Reload persistence: clearing in-memory cache still recovers private evidence from GC client-scoped setting.
    clearNpcPrivateRollCache();
    const gcLocal = getNpcPrivateRollEvidence(wire.npcPrivateKey);
    assert.ok(gcLocal, "GC client-scoped secret store must retain NPC calculation figures across cache clear");
    assert.ok(Number.isFinite(gcLocal.rollData?.total));
    assert.ok(Array.isArray(gcLocal.breakdown) && gcLocal.breakdown.length > 0);

    // Re-check P1 #2: adjudicateCheck uses private NPC cap so capped rolls never uncap on adjudication.
    const { adjudicateCheck } = await import("../module/rules/outcomes.mjs");
    const cappedWire = {
      ...wire,
      rawTotal: 17,
      effectiveTotal: 15,
      capped: true,
      npcPrivateKey: "npc-cap-test"
    };
    const { recordNpcPrivateRollEvidence } = await import("../module/rules/skill-audit.mjs");
    recordNpcPrivateRollEvidence("npc-cap-test", { cap: 15, resultCeiling: null });
    const adj = adjudicateCheck(cappedWire, true);
    assert.equal(adj.effectiveTotal, 15, "adjudication must preserve private NPC cap 15");
    assert.equal(adj.capped, true);

    // Safe cache-loss handling: missing private cap record on a capped card refuses rather than silently uncapping.
    assert.throws(
      () => adjudicateCheck({ ...cappedWire, npcPrivateKey: "missing-cache-key" }, true),
      /Private NPC cap record/i
    );

    // Codex PR #935 P2: gcBoostCard validates private cap BEFORE deducting GC dice.
    const { gcBoostCard } = await import("../module/apps/gc/npc-card-dice.mjs");
    let warned = "";
    globalThis.ui = { notifications: { warn: m => (warned = m) } };
    const refusedBoost = await gcBoostCard(
      {
        id: "uncached-capped-msg",
        flags: {
          spycraft2: {
            ...cappedWire,
            npcPrivateKey: "missing-cache-key",
            npcPrivateSealed: null,
            actionDiceAllowed: true,
            resolved: false,
            checkMethod: "roll"
          }
        }
      },
      guard
    );
    assert.equal(refusedBoost, null, "gcBoostCard must refuse before charging GC dice when private cap is missing");
    assert.match(warned, /Private NPC cap record/i);
  } finally {
    globalThis.CONFIG = prevConfig;
    globalThis.Actor = prevActor;
    world.restore?.();
  }
});
