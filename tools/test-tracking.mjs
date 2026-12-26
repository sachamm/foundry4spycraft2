// These fixtures supply required gear unless a case explicitly overrides gearStatus; absence/kit boundaries are tested in test-skill-gear.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { trackingSkillPlan, TRACKING_SURFACES } from "../module/rules/tracking.mjs";
import { resolveSkillCheck } from "../module/rules/skills.mjs";
import { resolveKnowledgeCheck } from "../module/rules/knowledge.mjs";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";
const check = cfg.skills.survival.checks.find(c => c.id === "tracking"),
  state = () => ({
    activeFeatNames: [],
    classOptionSelections: [],
    skillTotals: {
      survival: { name: "Survival", ranks: 9, cap: 40, threat: 20, totals: [{ ability: "wis", total: 12 }] },
      analysis: { ranks: 15, totals: [{ ability: "int", total: 18 }] },
      notice: { name: "Notice", ranks: 4, cap: 30, threat: 20, totals: [{ ability: "wis", total: 7 }] }
    }
  });
test("all four Tracking terrain rows apply their exact DC reference and error increase; missing or invalid surfaces cannot roll", () => {
  const expected = { verySoft: [15, 0], soft: [20, 1], firm: [30, 2], hard: [40, 3] };
  for (const [trackingSurface, [dc, error]] of Object.entries(expected)) {
    const p = trackingSkillPlan(state(), "survival", check, { trackingSurface }),
      r = resolveSkillCheck(state(), "survival", check, { gearStatus: "available", trackingSurface });
    assert.equal(p.dcComponents.terrain, dc);
    assert.equal(p.errorIncrease, error);
    assert.equal(r.error, 1 + error);
    assert.equal(r.blocked, false);
  }
  assert.equal(Object.keys(TRACKING_SURFACES).length, 4);
  assert.match(resolveSkillCheck(state(), "survival", check, { gearStatus: "available" }).blockedReason, /surface/);
  for (const trackingSurface of ["stone", "__proto__", "constructor"])
    assert.throws(() => trackingSkillPlan(state(), "survival", check, { trackingSurface }));
});
test("all full-day/weather-hour boundaries and caps, group adjustment and invalid values follow Table 2.48 without changing the roll bonus", () => {
  for (const [hours, steps] of [
    [0, 0],
    [23.9, 0],
    [24, 1],
    [48, 2],
    [71.9, 2],
    [72, 3],
    [1000, 3]
  ]) {
    const p = trackingSkillPlan(state(), "survival", check, { trackingSurface: "hard", trackingAgeHours: hours });
    assert.equal(p.ageSteps, steps);
    assert.equal(p.errorIncrease, 3 + steps);
    assert.equal(p.dcComponents.age, steps * 5);
  }
  for (const [hours, steps] of [
    [0, 0],
    [0.99, 0],
    [1, 1],
    [4.9, 4],
    [5, 5],
    [1000, 5]
  ])
    assert.equal(
      trackingSkillPlan(state(), "survival", check, { trackingSurface: "hard", trackingWeatherHours: hours })
        .weatherSteps,
      steps
    );
  const p = trackingSkillPlan(state(), "survival", check, { trackingSurface: "verySoft", trackingLargeGroup: true });
  assert.equal(p.tableIncrease, 0);
  assert.equal(p.dcComponents.group, -5);
  assert.equal(p.dcComponents.groupMinimum, 15);
  for (const key of ["trackingAgeHours", "trackingWeatherHours"])
    for (const value of [-1, NaN, Infinity, "bad", false, {}])
      assert.throws(() => trackingSkillPlan(state(), "survival", check, { trackingSurface: "soft", [key]: value }));
  const r = resolveSkillCheck(state(), "survival", check, {
    gearStatus: "available",
    trackingSurface: "hard",
    trackingAgeHours: 72,
    trackingWeatherHours: 5,
    trackingLargeGroup: true,
    synergySkill: "none"
  });
  assert.equal(r.error, 11);
  assert.equal(r.total, 12);
});
test("Trail Signs from either earned source removes only the full-Speed penalty, not terrain, age or faster-than-full tracking", () => {
  for (const source of ["", "scout", "sleuth", "soldier"]) {
    const s = state();
    if (source) s.classOptionSelections = [{ classId: source, name: "Trail Signs" }];
    for (const trackingPace of ["half", "full", "faster"]) {
      const p = trackingSkillPlan(s, "survival", check, { trackingSurface: "hard", trackingPace }),
        valid = ["scout", "sleuth"].includes(source);
      assert.equal(p.errorIncrease, 3 + (trackingPace === "half" || (trackingPace === "full" && valid) ? 0 : 2));
    }
  }
  assert.throws(() =>
    trackingSkillPlan(state(), "survival", check, { trackingSurface: "soft", trackingPace: "teleport" })
  );
});
test("Basics grants normal-time take 10 only to Tracking and permits Analysis synergy without a second stacked synergy", () => {
  const s = { ...state(), activeFeatNames: ["Tracking Basics"] },
    taking = resolveSkillCheck(s, "survival", check, {
      gearStatus: "available",
      trackingSurface: "verySoft",
      method: "take10",
      safeToTake: true
    });
  assert.equal(taking.blocked, false);
  assert.equal(taking.timeMultiplier, 1);
  assert.equal(taking.fixedDie, 10);
  assert.equal(
    resolveSkillCheck(state(), "survival", check, {
      gearStatus: "available",
      trackingSurface: "verySoft",
      method: "take10",
      safeToTake: true
    }).blocked,
    true
  );
  assert.equal(
    resolveSkillCheck(s, "survival", check, {
      gearStatus: "available",
      trackingSurface: "hard",
      method: "take10",
      safeToTake: true
    }).blocked,
    true
  );
  const synergy = resolveSkillCheck(s, "survival", check, {
    gearStatus: "available",
    trackingSurface: "soft",
    synergySkill: "analysis"
  });
  assert.equal(synergy.total, 15);
  assert.equal(synergy.synergy, 3);
  assert.equal(
    resolveSkillCheck(state(), "survival", check, {
      gearStatus: "available",
      trackingSurface: "soft",
      synergySkill: "analysis"
    }).blocked,
    true
  );
});
test("Mastery permits take 20 despite the final error range, while preserving safety/caps and other uses’ taking restrictions", () => {
  const s = { ...state(), activeFeatNames: ["Tracking Basics", "Tracking Mastery"] },
    r = resolveSkillCheck(s, "survival", check, {
      gearStatus: "available",
      trackingSurface: "hard",
      trackingAgeHours: 72,
      trackingWeatherHours: 5,
      method: "take20",
      safeToTake: true
    });
  assert.equal(r.blocked, false);
  assert.equal(r.fixedDie, 20);
  assert.equal(r.error, 0);
  assert.equal(r.timeMultiplier, 20);
  assert.equal(r.actionDiceAllowed, false);
  assert.equal(r.tracking.errorIncrease, 11);
  assert.equal(
    resolveSkillCheck(s, "survival", check, { gearStatus: "available", trackingSurface: "hard", method: "take20" })
      .blocked,
    true
  );
  s.skillTotals.survival.cap = 0;
  assert.equal(
    resolveSkillCheck(s, "survival", check, {
      gearStatus: "available",
      trackingSurface: "hard",
      method: "take20",
      safeToTake: true
    }).blocked,
    true
  );
  const other = cfg.skills.survival.checks.find(c => c.id !== "tracking");
  assert.equal(trackingSkillPlan(s, "survival", other).take20Allowed, false);
});
test("the +5 insight bonus needs both a physical trail and a surprise check, stacks by named type, and does not leak into Knowledge", () => {
  const s = { ...state(), activeFeatNames: ["Tracking Mastery"] },
    awareness = cfg.skills.notice.checks.find(c => c.id === "awareness");
  for (const followingPhysicalTrail of [true, false])
    for (const surprise of [true, false])
      assert.equal(
        resolveSkillCheck(s, "notice", awareness, { gearStatus: "available", followingPhysicalTrail, surprise }).total,
        7 + (followingPhysicalTrail && surprise ? 5 : 0)
      );
  s.skillTotals.notice.bonusEntries = [{ type: "insight", value: 7 }];
  s.skillTotals.notice.totals[0].total = 14;
  assert.equal(
    resolveSkillCheck(s, "notice", awareness, { gearStatus: "available", followingPhysicalTrail: true, surprise: true })
      .total,
    14
  );
  s.knowledge = 5;
  assert.equal(resolveKnowledgeCheck(s, { skill: "notice", followingPhysicalTrail: true, surprise: true }).total, 5);
});
globalThis.Actor = class {
  constructor() {
    this.system = { ...state(), activeFeatNames: ["Tracking Basics", "Tracking Mastery"], actionDice: { value: 0 } };
    this.items = [];
    this.uuid = "Actor.tracking";
    this.type = "agent";
    this.isOwner = true;
  }
};
globalThis.CONFIG = { SPYCRAFT: cfg };
globalThis.game = { user: { isGM: true }, settings: { get: () => false }, i18n: { localize: s => s } };
globalThis.foundry = { utils: { escapeHTML } };
globalThis.ui = { notifications: { warn: () => null } };
const { SpycraftActor } = await import("../module/documents/actor.mjs");
await import("../module/apps/actor-prompts/index.mjs");
test("the document path rejects an unspecified surface, records table components and posts a fixed Mastery result without resource spending", async () => {
  const a = new SpycraftActor();
  let calls = 0;
  a.rollCheck = async (formula, data, options) => {
    calls++;
    return { formula, data, options };
  };
  assert.equal(await a.rollSkill("survival", "wis", { gearStatus: "available", check: "tracking" }), false);
  assert.equal(calls, 0);
  const m = await a.rollSkill("survival", "wis", {
    gearStatus: "available",
    check: "tracking",
    trackingSurface: "hard",
    trackingAgeHours: 48,
    trackingWeatherHours: 2,
    trackingLargeGroup: true,
    method: "take20",
    safeToTake: true
  });
  assert.equal(m.formula, "20 + @total");
  assert.equal(m.options.tracking.errorIncrease, 6);
  assert.equal(m.options.tracking.dcComponents.terrain, 40);
  assert.equal(m.options.tracking.dcComponents.age, 10);
  assert.equal(m.options.tracking.dcComponents.weather, 10);
  assert.equal(m.options.error, 0);
  assert.equal(m.options.actionDiceAllowed, false);
  assert.equal(a.system.actionDice.value, 0);
  assert.equal(calls, 1);
});

test("Tracking Mastery’s conditional insight benefit includes earned Woodcraft and Unfair Advantage before normal named-bonus stacking", () => {
  const awareness = cfg.skills.notice.checks.find(c => c.id === "awareness");
  for (const woodcraft of [false, true])
    for (const unfair of [false, true]) {
      const s = {
          ...state(),
          activeFeatNames: ["Tracking Mastery", ...(unfair ? ["Unfair Advantage"] : [])],
          classOptionSelections: woodcraft ? [{ classId: "scout", name: "Woodcraft" }] : []
        },
        r = resolveSkillCheck(s, "notice", awareness, {
          gearStatus: "available",
          followingPhysicalTrail: true,
          surprise: true
        });
      assert.equal(r.total, 12 + (woodcraft ? 1 : 0) + (unfair ? 1 : 0));
    }
  const wrong = {
    ...state(),
    activeFeatNames: ["Tracking Mastery"],
    classOptionSelections: [{ classId: "sleuth", name: "Woodcraft" }]
  };
  assert.equal(
    resolveSkillCheck(wrong, "notice", awareness, {
      gearStatus: "available",
      followingPhysicalTrail: true,
      surprise: true
    }).total,
    12
  );
});
