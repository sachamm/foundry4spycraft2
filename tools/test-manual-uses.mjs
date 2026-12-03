import test from "node:test";
import assert from "node:assert/strict";
import {
  manualUseSpecs,
  scopedUseSpec,
  resolveUseSpec,
  expandedUseSpecs,
  manualUsePeriods,
  guardCounterConfiguration,
  validateCounterDefinition,
  MANUAL_ORIGIN_USES,
  MANUAL_CLASS_USES,
  MANUAL_OPTION_USES
} from "../module/rules/manual-uses.mjs";
import { limitedUseAbilities, resourceStatus, resourceUsePlan } from "../module/rules/limited-uses.mjs";
import { SPYCRAFT } from "../module/config.mjs";

test("every reviewed origin benefit has a source-specific allowance and follows ownership", () => {
  for (const [name, limit] of MANUAL_ORIGIN_USES) {
    const item = { type: "origin", name, system: {} };
    const system = { actionDice: { max: 4 } };
    const spec = manualUseSpecs(system, [item])[0];
    assert.equal(spec.limit, limit === "startingDice" ? 4 : limit, name);
    assert.equal(spec.period, "session");
    assert.equal(spec.workflow, "manual");
    assert.equal(manualUseSpecs(system, []).length, 0);
  }
  const specs = manualUseSpecs(
    {},
    ["Cunning", "Resolute"].map(name => ({ type: "origin", name, system: {} }))
  );
  assert.equal(new Set(specs.map(row => row.id)).size, 2);
});

test("every additional class and option source is gated by earned levels or the chosen option", () => {
  for (const [classId, name, at] of MANUAL_CLASS_USES) {
    const system = { classLevels: { [classId]: at }, actionDice: { max: 4 }, abilities: { cha: { mod: 2 } } };
    assert.ok(
      manualUseSpecs(system).some(row => row.name === name),
      `${classId}: ${name}`
    );
    assert.ok(!manualUseSpecs({ ...system, activeClassLevels: { [classId]: at - 1 } }).some(row => row.name === name));
  }
  for (const [classId, name] of MANUAL_OPTION_USES) {
    const system = {
      classLevels: { [classId]: 20 },
      actionDice: { max: 4 },
      classOptionSelections: [{ classId, name }]
    };
    assert.ok(manualUseSpecs(system).some(row => row.name === name));
    assert.ok(!manualUseSpecs({ ...system, classOptionSelections: [] }).some(row => row.name === name));
  }
  const system = {
    classLevels: { explorer: 14, pointman: 7, tactician: 8 },
    actionDice: { max: 4 },
    activeFeatNames: ["Surge of Speed"]
  };
  const specs = limitedUseAbilities(system, [], SPYCRAFT);
  assert.equal(specs.find(row => row.name === "Lifeline").limit, 14);
  assert.equal(specs.find(row => row.name === "Lead").limit, 3);
  assert.equal(specs.find(row => row.name === "Orders").limit, 1);
  assert.equal(specs.find(row => row.id === "surgeOfSpeed").limit, 12);
  assert.ok(specs.every(row => row.manualReviewable));
});

test("per-target and task records survive reload, enforce each allowance and never expose unsafe dotted paths", () => {
  const base = {
    id: "vitalize",
    name: "Vitalize",
    limit: 1,
    cost: 0,
    period: "scene",
    manualScope: "Teammate actor UUID"
  };
  const a = scopedUseSpec(base, "Actor.first"),
    b = scopedUseSpec(base, "Actor.second");
  assert.ok(!a.id.includes("."));
  assert.equal(resourceUsePlan(base, {}, { scene: "a" }).blocked, true);
  const use = resourceUsePlan(a, {}, { scene: "a" });
  const uses = JSON.parse(JSON.stringify({ [a.id]: use.record }));
  assert.equal(resourceUsePlan(a, uses, { scene: "a" }).blocked, true);
  assert.equal(resourceUsePlan(b, uses, { scene: "a" }).blocked, false);
  assert.equal(resourceUsePlan(a, uses, { scene: "b" }).blocked, false);
  assert.deepEqual(resolveUseSpec([base], a.id), a);
  assert.equal(resolveUseSpec([base], `${base.id}__scope_%broken`), null);
  assert.equal(expandedUseSpecs([base], uses).length, 2);
  const task = { ...a, period: "never" };
  assert.equal(
    resourceUsePlan(task, { [a.id]: { epoch: "lifetime", used: 1 } }, { never: "lifetime", mission: "new" }).blocked,
    true
  );
});

test("daily counters use campaign dates and retain earlier days when the clock is rewound", () => {
  const spec = { id: "daily", name: "Daily", period: "day", limit: 1, cost: 0 };
  assert.equal(resourceUsePlan(spec, {}, {}).blocked, true);
  const first = resourceUsePlan(spec, {}, { day: "2026:11:3" });
  const second = resourceUsePlan(spec, { daily: first.record }, { day: "2026:11:4" });
  const uses = JSON.parse(JSON.stringify({ daily: second.record }));
  assert.equal(resourceStatus(spec, uses, { day: "2026:11:3" }).remaining, 0);
  assert.equal(resourceStatus(spec, uses, { day: "2026:11:4" }).remaining, 0);
  assert.equal(resourceStatus(spec, uses, { day: "2026:11:5" }).remaining, 1);
  const game = {
    settings: { get: () => ({ epoch: 100 }) },
    time: {
      worldTime: 200,
      calendar: {
        timeToComponents: time => {
          assert.equal(time, 300);
          return { year: 2026, month: 11, dayOfMonth: 3 };
        }
      }
    }
  };
  assert.equal(manualUsePeriods({}, game).day, "2026:11:3");
  assert.equal(manualUsePeriods({}, {}).day, undefined);
});

test("custom and non-replenishing sources use independent periods and source removal preserves saved history", () => {
  const definition = {
    id: "source",
    name: "Benefit",
    source: "GC ruling",
    itemId: "item",
    period: "custom",
    limit: 2,
    cost: 0
  };
  const system = { manualUseDefinitions: [definition], manualUsePeriods: { source: "first" } };
  assert.equal(manualUseSpecs(system, []).length, 0);
  const spec = manualUseSpecs(system, [{ id: "item" }])[0];
  assert.equal(spec.period, "custom:source");
  const periods = manualUsePeriods(system, {});
  const use = resourceUsePlan(spec, {}, periods);
  assert.equal(
    resourceStatus(spec, { [spec.id]: use.record }, { ...periods, session: "new", scene: "new" }).remaining,
    1
  );
  assert.equal(resourceStatus(spec, { [spec.id]: use.record }, { ...periods, "custom:source": "next" }).remaining, 2);
  const never = { ...spec, period: "never" };
  assert.equal(
    resourceStatus(never, { [spec.id]: { epoch: "lifetime", used: 2 } }, { never: "lifetime", day: "tomorrow" })
      .remaining,
    0
  );
});

test("NPC qualities share persistent counters, repeated Class Ability grants share one source and malformed history blocks spending", () => {
  const system = {
    npcProfile: {
      qualities: [
        { id: "feral" },
        { id: "captivating" },
        { id: "class-ability", details: "Cold Read", units: 2 },
        { id: "class-ability", details: "cold read", units: 1 }
      ]
    }
  };
  const specs = manualUseSpecs(system);
  assert.equal(specs.find(row => row.id === "npcFeral").limit, 1);
  assert.equal(specs.find(row => row.id.startsWith("npcClassAbility_")).limit, 3);
  assert.ok(specs.find(row => row.id === "npcCaptivating").manualScope);
  const spec = specs[0];
  assert.equal(resourceUsePlan(spec, { [spec.id]: { used: "1" } }, {}).blocked, true);
});

test("counter definitions and custom resets remain GC-only even when owner approvals are delegated", () => {
  for (const patch of [
    { system: { manualUseDefinitions: [] } },
    { "system.manualUsePeriods.x": "new" },
    { "system.-=manualUseDefinitions": null }
  ]) {
    assert.throws(() => guardCounterConfiguration(patch, { isGM: false }), /Only the GC/);
    assert.doesNotThrow(() => guardCounterConfiguration(patch, { isGM: true }));
  }
  assert.doesNotThrow(() =>
    guardCounterConfiguration({ "system.resourceUses.counter": { epoch: "a", used: 1 } }, { isGM: false })
  );
  assert.throws(
    () => validateCounterDefinition({ name: "Benefit", source: "p.1", period: "unknown", limit: 1 }),
    /valid period/
  );
  assert.throws(
    () => validateCounterDefinition({ name: "Benefit", source: "p.1", period: "day", limit: 1, itemId: "other" }, []),
    /owned/
  );
});
