import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installFoundry } from "./lib/fake-foundry.mjs";
import { tokenBox } from "../module/rules/map.mjs";
import {
  PARTIAL_BARRIER_HUGGING_SETTING,
  TACTICAL_REGION_TYPE,
  bumpTacticalEnvironmentRevision,
  clearTacticalEnvironmentCache,
  combineSceneryCover,
  effectiveTerrainStepCost,
  evaluatePathObscurants,
  evaluatePointEnvironment,
  evaluateRegionCover,
  evaluateTacticalSensoryDefense,
  getCachedPointEnvironment,
  getTacticalEnvironmentRevision,
  installTacticalEnvironmentHooks,
  registerTacticalRegionBehavior,
  resolveLightingEnvironment,
  stripConcealedRegionData,
  stripConcealedTags,
  tacticalEnvironmentCacheSize,
  tacticalZoneDataModel
} from "../module/data/region-tactical.mjs";

const GRID = { size: 100, distance: 5 };
const boxAt = (col, row, { squares = 1, elevation = 0 } = {}) =>
  tokenBox({ x: col * 100, y: row * 100, width: squares, height: squares, elevation }, GRID);

function makeRegion({
  id = "r1",
  name = "Zone",
  shapes = [],
  elevation = { bottom: null, top: null },
  levels = null,
  hidden = false,
  visible = true,
  flags = {},
  behaviors = [],
  testPoint = null
} = {}) {
  const region = {
    id,
    name,
    shapes,
    elevation,
    levels,
    hidden,
    visible,
    flags,
    behaviors: behaviors.map((b, idx) => ({
      id: b.id ?? `${id}-b${idx}`,
      type: b.type ?? TACTICAL_REGION_TYPE,
      disabled: b.disabled === true,
      flags: b.flags ?? {},
      system: {
        cover: "",
        coverMode: "both",
        partialBarrierHugging: "",
        obscurant: "",
        obscurantDensity: "",
        ambientLight: "",
        priority: 0,
        terrainMultiplier: 1,
        underwater: "",
        waterSurfaceElevation: null,
        tags: [],
        concealed: false,
        ...(b.system ?? b)
      }
    }))
  };
  if (typeof testPoint === "function") region.testPoint = testPoint;
  return region;
}

test("registerTacticalRegionBehavior registers the v14 RegionBehavior DataModel, schema, world setting and hooks", t => {
  const world = installFoundry({ user: { isGM: true } });
  t.after(world.restore);
  class FakeField {
    constructor(opts) {
      this.options = opts;
    }
  }
  class FakeArrayField {
    constructor(element, opts) {
      this.element = element;
      this.options = opts;
    }
  }
  class BaseRegionBehaviorType {}
  globalThis.foundry.data = {
    regionBehaviors: { RegionBehaviorType: BaseRegionBehaviorType },
    fields: {
      ArrayField: FakeArrayField,
      BooleanField: FakeField,
      NumberField: FakeField,
      StringField: FakeField
    }
  };
  globalThis.CONFIG = {
    RegionBehavior: { dataModels: {}, typeIcons: {}, typeLabels: {} }
  };

  registerTacticalRegionBehavior();

  const Model = globalThis.CONFIG.RegionBehavior.dataModels[TACTICAL_REGION_TYPE];
  assert.ok(Model);
  assert.equal(Object.getPrototypeOf(Model), BaseRegionBehaviorType);
  const schema = Model.defineSchema();
  for (const field of [
    "cover",
    "coverMode",
    "partialBarrierHugging",
    "obscurant",
    "obscurantDensity",
    "ambientLight",
    "priority",
    "terrainMultiplier",
    "underwater",
    "waterSurfaceElevation",
    "tags",
    "concealed"
  ]) {
    assert.ok(schema[field], `schema defines ${field}`);
  }
  assert.equal(schema.coverMode.options.initial, "both");
  assert.equal(globalThis.CONFIG.RegionBehavior.typeIcons[TACTICAL_REGION_TYPE], "fa-solid fa-layer-group");
  assert.equal(world.registered[PARTIAL_BARRIER_HUGGING_SETTING]?.default, true);
  assert.ok(world.hooks.updateRegion?.length > 0);
  assert.ok(world.hooks.updateLevel?.length > 0);
  assert.ok(tacticalZoneDataModel(BaseRegionBehaviorType, globalThis.foundry.data.fields));

  // Verify system.json documentTypes.RegionBehavior and lang/en.json TYPES.RegionBehavior match TACTICAL_REGION_TYPE.
  const manifest = JSON.parse(readFileSync(new URL("../system.json", import.meta.url), "utf8"));
  const en = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
  assert.ok(
    Object.hasOwn(manifest.documentTypes?.RegionBehavior ?? {}, TACTICAL_REGION_TYPE),
    `system.json documentTypes.RegionBehavior must declare "${TACTICAL_REGION_TYPE}"`
  );
  assert.ok(
    typeof en.TYPES?.RegionBehavior?.[TACTICAL_REGION_TYPE] === "string",
    `lang/en.json TYPES.RegionBehavior must localize "${TACTICAL_REGION_TYPE}"`
  );
});

test("cover modes distinguish occupant vs barrier vs both and honor v14 elevation and levels", () => {
  const attacker = boxAt(0, 0);
  const insideTarget = boxAt(2, 0);
  const behindTarget = boxAt(4, 0);
  const rect = [{ type: "rectangle", x: 200, y: 0, width: 100, height: 100 }];

  const occupantOnly = makeRegion({
    id: "occ",
    shapes: rect,
    behaviors: [{ cover: "half", coverMode: "occupant" }]
  });
  const barrierOnly = makeRegion({
    id: "bar",
    shapes: rect,
    behaviors: [{ cover: "half", coverMode: "barrier" }]
  });
  const bothMode = makeRegion({
    id: "both",
    shapes: rect,
    behaviors: [{ cover: "half", coverMode: "both" }]
  });

  // Target inside zone: occupant applies; target behind zone: occupant does NOT apply.
  assert.equal(
    evaluateRegionCover({ regions: [occupantOnly], attackerBox: attacker, targetBox: insideTarget, grid: GRID }).grade,
    2
  );
  assert.equal(
    evaluateRegionCover({ regions: [occupantOnly], attackerBox: attacker, targetBox: behindTarget, grid: GRID }).grade,
    0
  );

  // Target behind zone: barrier applies; both applies to inside and behind.
  assert.equal(
    evaluateRegionCover({ regions: [barrierOnly], attackerBox: attacker, targetBox: behindTarget, grid: GRID }).grade,
    2
  );
  assert.equal(
    evaluateRegionCover({ regions: [bothMode], attackerBox: attacker, targetBox: insideTarget, grid: GRID }).grade,
    2
  );
  assert.equal(
    evaluateRegionCover({ regions: [bothMode], attackerBox: attacker, targetBox: behindTarget, grid: GRID }).grade,
    2
  );

  // v14 elevation & Multi-Level filtering + region.testPoint().
  const upperZone = makeRegion({
    id: "upper",
    elevation: { bottom: 10, top: 20 },
    levels: new Set(["floor-2"]),
    testPoint: pt => pt.x >= 200 && pt.x <= 300 && pt.y >= 0 && pt.y <= 100,
    behaviors: [{ cover: "threeQuarters", coverMode: "occupant" }]
  });
  assert.equal(
    evaluateRegionCover({
      regions: [upperZone],
      attackerBox: attacker,
      targetBox: insideTarget,
      grid: GRID,
      targetElevation: 0,
      targetLevelId: "floor-1"
    }).grade,
    0
  );
  assert.equal(
    evaluateRegionCover({
      regions: [upperZone],
      attackerBox: attacker,
      targetBox: insideTarget,
      grid: GRID,
      targetElevation: 15,
      targetLevelId: "floor-2"
    }).grade,
    3
  );
});

test("Decision D ruling 8 (S5-OB4, p.345): partial barrier hugging vs total cover vs mutual hugging vs GC override", () => {
  // Barrier spans x = [100..200], y = [0..100] (square 1,0).
  const barrierShape = [{ type: "rectangle", x: 100, y: 0, width: 100, height: 100 }];
  const huggingAttacker = boxAt(0, 0); // x = [0..100] -> touches barrier at x = 100
  const distantTarget = boxAt(3, 0); // x = [300..400] -> 100px gap from barrier
  const huggingTarget = boxAt(2, 0); // x = [200..300] -> touches far side of barrier at x = 200

  const partialBarrier = makeRegion({
    id: "low-wall",
    name: "Low concrete wall",
    shapes: barrierShape,
    behaviors: [{ cover: "half", coverMode: "barrier" }]
  });
  const totalBarrier = makeRegion({
    id: "solid-wall",
    name: "Full wall",
    shapes: barrierShape,
    behaviors: [{ cover: "total", coverMode: "barrier" }]
  });

  // 1. Attacker hugging partial barrier firing at non-hugging target -> barrier ignored by default.
  const partialIgnored = evaluateRegionCover({
    regions: [partialBarrier],
    attackerBox: huggingAttacker,
    targetBox: distantTarget,
    grid: GRID,
    allowPartialBarrierHugging: true
  });
  assert.equal(partialIgnored.grade, 0);
  assert.equal(partialIgnored.ignoredBarriers.length, 1);
  assert.equal(partialIgnored.ignoredBarriers[0].reason, "partial-barrier-hugging");

  // 2. GC override disabling Decision D ruling 8 -> partial barrier still covers target.
  const gcDenied = evaluateRegionCover({
    regions: [partialBarrier],
    attackerBox: huggingAttacker,
    targetBox: distantTarget,
    grid: GRID,
    allowPartialBarrierHugging: false
  });
  assert.equal(gcDenied.grade, 2);

  // 3. Total cover barrier -> ruling 8 NEVER applies even when attacker hugs it.
  const totalStays = evaluateRegionCover({
    regions: [totalBarrier],
    attackerBox: huggingAttacker,
    targetBox: distantTarget,
    grid: GRID,
    allowPartialBarrierHugging: true
  });
  assert.equal(totalStays.grade, 4);
  assert.equal(totalStays.id, "total");
  assert.equal(totalStays.ignoredBarriers.length, 0);

  // 4. Both attacker AND target hugging opposite sides of same partial barrier -> cover stays intact.
  const mutualHugging = evaluateRegionCover({
    regions: [partialBarrier],
    attackerBox: huggingAttacker,
    targetBox: huggingTarget,
    grid: GRID,
    allowPartialBarrierHugging: true
  });
  assert.equal(mutualHugging.grade, 2);
  assert.equal(mutualHugging.id, "half");
  assert.equal(mutualHugging.ignoredBarriers.length, 0);
});

test("combineSceneryCover takes max(wall, region) without adding and preserves unknown unless region grants total cover", () => {
  const halfWall = { status: "known", grade: 2, id: "half", reason: "" };
  const quarterRegion = { grade: 1, id: "quarter", sources: [], ignoredBarriers: [] };
  const threeQuartersRegion = { grade: 3, id: "threeQuarters", sources: [], ignoredBarriers: [] };
  const totalRegion = { grade: 4, id: "total", sources: [], ignoredBarriers: [] };
  const unknownWall = { status: "unknown", grade: null, id: "unknown", reason: "collision-error" };

  // Scenery never adds: max(2, 1) = 2; max(2, 3) = 3.
  assert.equal(combineSceneryCover(halfWall, quarterRegion).grade, 2);
  assert.equal(combineSceneryCover(halfWall, threeQuartersRegion).grade, 3);
  // Unknown wall stays unknown with partial region, but resolves to total when region already grants grade 4.
  assert.equal(combineSceneryCover(unknownWall, threeQuartersRegion).status, "unknown");
  assert.equal(combineSceneryCover(unknownWall, totalRegion).status, "known");
  assert.equal(combineSceneryCover(unknownWall, totalRegion).grade, 4);
});

test("obscurant stacking takes max within same kind and adds across distinct kinds (fog/smoke, rain/snow, storm, underwater)", () => {
  const fullBox = [{ type: "rectangle", x: 0, y: 0, width: 500, height: 200 }];
  const lightFog = makeRegion({
    id: "f1",
    shapes: fullBox,
    behaviors: [{ obscurant: "fog", obscurantDensity: "light" }]
  });
  const denseSmoke = makeRegion({
    id: "s1",
    shapes: fullBox,
    behaviors: [{ obscurant: "smoke", obscurantDensity: "dense" }]
  });
  const lightRain = makeRegion({
    id: "r1",
    shapes: fullBox,
    behaviors: [{ obscurant: "rain", obscurantDensity: "light" }]
  });
  const moderateSnow = makeRegion({
    id: "sn1",
    shapes: fullBox,
    behaviors: [{ obscurant: "snow", obscurantDensity: "moderate" }]
  });
  const storm = makeRegion({ id: "st1", shapes: fullBox, behaviors: [{ obscurant: "storm" }] });
  const water = makeRegion({
    id: "w1",
    shapes: fullBox,
    behaviors: [{ underwater: "murky", waterSurfaceElevation: 0 }]
  });

  // Same-kind fog + smoke takes dense (+4), same-kind rain + snow takes moderate (+2), storm adds (+4),
  // and submerged at elevation -5 adds murky (+2) -> total +12 (not +14!).
  const submerged = evaluatePathObscurants({
    regions: [lightFog, denseSmoke, lightRain, moderateSnow, storm, water],
    attackerPointPx: { x: 50, y: 50 },
    targetPointPx: { x: 450, y: 50 },
    attackerElevation: -5,
    targetElevation: -5
  });
  assert.equal(submerged.obscurant, "smoke");
  assert.equal(submerged.obscurantDensity, "dense");
  assert.equal(submerged.precipitation, "moderateSnow");
  assert.equal(submerged.storm, "storm");
  assert.equal(submerged.underwater, "murky");
  const sensorySubmerged = evaluateTacticalSensoryDefense(
    { abilities: { wis: { value: 20 } } },
    { obscurants: submerged }
  );
  assert.equal(sensorySubmerged.targetDefenseBonus, 12);

  // Above waterSurfaceElevation (elevation +10): underwater does NOT apply (+4 + 2 + 4 = +10).
  const aboveWater = evaluatePathObscurants({
    regions: [lightFog, denseSmoke, lightRain, moderateSnow, storm, water],
    attackerPointPx: { x: 50, y: 50 },
    targetPointPx: { x: 450, y: 50 },
    attackerElevation: 10,
    targetElevation: 10
  });
  assert.equal(aboveWater.underwater, "");
  const sensoryAbove = evaluateTacticalSensoryDefense(
    { abilities: { wis: { value: 20 } } },
    { obscurants: aboveWater }
  );
  assert.equal(sensoryAbove.targetDefenseBonus, 10);

  // Equal-density fog + smoke preserves both candidates for Firefighter Training regardless of region order:
  // with Wis 3 (30 ft. visual), dense smoke (-20 ft. w/ Firefighter) doesn't blind, while dense fog (-40 ft.) DOES blind (+8).
  const denseFog = makeRegion({
    id: "df",
    shapes: fullBox,
    behaviors: [{ obscurant: "fog", obscurantDensity: "dense" }]
  });
  const firefighterSystem = { abilities: { wis: { value: 3 } }, activeFeatNames: ["Firefighter Training"] };
  const smokeFirst = evaluatePathObscurants({
    regions: [denseSmoke, denseFog],
    attackerPointPx: { x: 50, y: 50 },
    targetPointPx: { x: 450, y: 50 }
  });
  const fogFirst = evaluatePathObscurants({
    regions: [denseFog, denseSmoke],
    attackerPointPx: { x: 50, y: 50 },
    targetPointPx: { x: 450, y: 50 }
  });
  assert.equal(smokeFirst.fogSmokes.length, 2);
  assert.equal(fogFirst.fogSmokes.length, 2);
  const planSmokeFirst = evaluateTacticalSensoryDefense(firefighterSystem, { obscurants: smokeFirst });
  const planFogFirst = evaluateTacticalSensoryDefense(firefighterSystem, { obscurants: fogFirst });
  assert.equal(planSmokeFirst.blinded, true);
  assert.equal(planSmokeFirst.targetDefenseBonus, 8);
  assert.equal(planFogFirst.blinded, true);
  assert.equal(planFogFirst.targetDefenseBonus, 8);
});

test("lighting precedence: override > higher-priority Region > equal-priority conflict > scene light > GC confirmation", () => {
  // 1. Approved roll override beats everything.
  const override = resolveLightingEnvironment({
    approvedOverride: "bright",
    lightRegions: [{ ambientLight: "none", priority: 10 }]
  });
  assert.equal(override.status, "override");
  assert.equal(override.ambientLight, "bright");

  // 2. Higher-priority Region wins over lower-priority Region.
  const higherWins = resolveLightingEnvironment({
    lightRegions: [
      { regionId: "a", ambientLight: "dim", priority: 1 },
      { regionId: "b", ambientLight: "faint", priority: 5 }
    ]
  });
  assert.equal(higherWins.status, "known");
  assert.equal(higherWins.ambientLight, "faint");
  assert.equal(higherWins.priority, 5);

  // 3. Equal-priority conflicting Regions stay unresolved ("conflict").
  const conflict = resolveLightingEnvironment({
    lightRegions: [
      { regionId: "a", ambientLight: "dim", priority: 3 },
      { regionId: "b", ambientLight: "bright", priority: 3 }
    ]
  });
  assert.equal(conflict.status, "conflict");
  assert.equal(conflict.ambientLight, "");
  assert.deepEqual(conflict.conflictValues.sort(), ["bright", "dim"]);

  // 4. Configured scene-light sample used when no explicit Region applies.
  const sampled = resolveLightingEnvironment({
    pointPx: { x: 50, y: 50 },
    lightSampler: {
      testInsideDarkness: () => false,
      testInsideLight: () => false,
      getDarknessLevel: () => 0.7
    }
  });
  assert.equal(sampled.status, "known");
  assert.equal(sampled.ambientLight, "faint");

  // 5. Fallback to GC confirmation when nothing is configured.
  const fallback = resolveLightingEnvironment({ pointPx: { x: 50, y: 50 } });
  assert.equal(fallback.status, "unknown");
  assert.equal(fallback.source, "gc-confirmation");
});

test("concealed regions and GM-hidden tags are stripped for non-GC clients while preserved for GC", () => {
  const area = [{ type: "rectangle", x: 0, y: 0, width: 200, height: 200 }];
  const publicZone = makeRegion({
    id: "pub",
    name: "Alley",
    shapes: area,
    behaviors: [
      {
        cover: "quarter",
        terrainMultiplier: 2,
        tags: ["terrain:urban", "homeTurf", "gm:ambush-trigger"]
      }
    ]
  });
  const concealedZone = makeRegion({
    id: "sec",
    name: "Hidden Pit",
    shapes: area,
    behaviors: [
      {
        cover: "total",
        ambientLight: "none",
        obscurant: "fog",
        obscurantDensity: "dense",
        terrainMultiplier: 4,
        tags: ["hazard:pit", "concealed"],
        concealed: true
      }
    ]
  });

  // Non-GC client sees neither the concealed zone nor the "gm:ambush-trigger" tag.
  const playerEnv = evaluatePointEnvironment({
    regions: [publicZone, concealedZone],
    pointPx: { x: 50, y: 50 },
    viewerIsGM: false
  });
  assert.equal(playerEnv.terrainMultiplier, 2);
  assert.equal(playerEnv.obscurants.obscurant, "");
  assert.equal(playerEnv.lighting.status, "unknown");
  assert.deepEqual(playerEnv.tags, ["terrain:urban", "homeTurf"]);
  assert.equal(playerEnv.hasConcealedSources, false);

  // GC sees concealed zone and all tags, with hasConcealedSources flagged for sealing.
  const gmEnv = evaluatePointEnvironment({
    regions: [publicZone, concealedZone],
    pointPx: { x: 50, y: 50 },
    viewerIsGM: true
  });
  assert.equal(gmEnv.terrainMultiplier, 4);
  assert.equal(gmEnv.obscurants.obscurant, "fog");
  assert.equal(gmEnv.lighting.ambientLight, "none");
  assert.equal(gmEnv.hasConcealedSources, true);
  assert.ok(gmEnv.tags.includes("concealed"));
  assert.ok(gmEnv.tags.includes("gm:ambush-trigger"));

  // Stripping helper returns the exact non-GC public view (no concealed tags, lighting, obscurants, or terrain leak).
  const cleaned = stripConcealedRegionData(gmEnv);
  assert.deepEqual(cleaned, playerEnv);
  assert.equal(cleaned.hasConcealedSources, false);
  assert.equal(cleaned.terrainMultiplier, 2);
  assert.equal(cleaned.obscurants.obscurant, "");
  assert.equal(cleaned.lighting.status, "unknown");
  assert.deepEqual(cleaned.tags, ["terrain:urban", "homeTurf"]);
  assert.deepEqual(
    stripConcealedTags(["homeTurf", "CONCEALED", "hidden:trap", "terrain:forest"], { viewerIsGM: false }),
    ["homeTurf", "terrain:forest"]
  );
});

test("terrain multiplier takes max across overlapping regions, applies once, and preserves discounted native costs", () => {
  const area = [{ type: "rectangle", x: 0, y: 0, width: 200, height: 200 }];
  const r2 = makeRegion({ id: "t2", shapes: area, behaviors: [{ terrainMultiplier: 2 }] });
  const r3 = makeRegion({ id: "t3", shapes: area, behaviors: [{ terrainMultiplier: 3 }] });
  const env = evaluatePointEnvironment({ regions: [r2, r3], pointPx: { x: 50, y: 50 }, viewerIsGM: true });
  assert.equal(env.terrainMultiplier, 3);

  // Native Foundry cost already 2x (20 for 10 ft.): applying region 2x yields 20, NEVER 40.
  assert.equal(effectiveTerrainStepCost({ distance: 10, nativeCost: 20, regionMultiplier: 2 }), 20);
  // Native Foundry cost 1x (10 for 10 ft.): applying region 3x yields 30 once.
  assert.equal(effectiveTerrainStepCost({ distance: 10, nativeCost: 10, regionMultiplier: 3 }), 30);
  // Discounted or zero-cost native movement is preserved when regionMultiplier === 1.
  assert.equal(effectiveTerrainStepCost({ distance: 10, nativeCost: 5, regionMultiplier: 1 }), 5);
  assert.equal(effectiveTerrainStepCost({ distance: 10, nativeCost: 0, regionMultiplier: 1 }), 0);
});

test("multi-level cache keys by (sceneId, cellKey, elevation, levelId, envRevision) and invalidates on document hooks", t => {
  const world = installFoundry({ user: { isGM: true } });
  t.after(() => {
    clearTacticalEnvironmentCache();
    world.restore();
  });
  clearTacticalEnvironmentCache();
  installTacticalEnvironmentHooks();

  let testCalls = 0;
  const region = makeRegion({
    id: "cached-r",
    elevation: { bottom: 0, top: 20 },
    levels: new Set(["L1", "L2"]),
    testPoint: pt => {
      testCalls += 1;
      return pt.x >= 0 && pt.x <= 200 && pt.y >= 0 && pt.y <= 200;
    },
    behaviors: [{ ambientLight: "dim", terrainMultiplier: 2 }]
  });
  const scene = { id: "scene-cache-1", regions: [region] };

  // First lookup computes and caches.
  const first = getCachedPointEnvironment({
    scene,
    pointPx: { x: 50, y: 50 },
    gridSize: 100,
    elevation: 0,
    levelId: "L1",
    viewerIsGM: true
  });
  assert.equal(first.lighting.ambientLight, "dim");
  assert.equal(testCalls, 1);

  // Second identical lookup at same point hits cache (no extra testPoint call) and returns a mutation-safe clone.
  const second = getCachedPointEnvironment({
    scene,
    pointPx: { x: 50, y: 50 },
    gridSize: 100,
    elevation: 0,
    levelId: "L1",
    viewerIsGM: true
  });
  assert.deepEqual(second, first);
  assert.equal(testCalls, 1);
  second.tags.push("mutated-by-caller");
  const third = getCachedPointEnvironment({
    scene,
    pointPx: { x: 50, y: 50 },
    gridSize: 100,
    elevation: 0,
    levelId: "L1",
    viewerIsGM: true
  });
  assert.deepEqual(third.tags, []);

  // Different elevation or different levelId misses cache and computes independently.
  getCachedPointEnvironment({
    scene,
    pointPx: { x: 50, y: 50 },
    gridSize: 100,
    elevation: 10,
    levelId: "L1",
    viewerIsGM: true
  });
  assert.equal(testCalls, 2);
  getCachedPointEnvironment({
    scene,
    pointPx: { x: 50, y: 50 },
    gridSize: 100,
    elevation: 0,
    levelId: "L2",
    viewerIsGM: true
  });
  assert.equal(testCalls, 3);
  assert.ok(tacticalEnvironmentCacheSize() >= 3);

  // Firing updateRegion / updateWall / updateAmbientLight / updateLevel / updateScene bumps envRevision & invalidates.
  const revBefore = getTacticalEnvironmentRevision("scene-cache-1");
  region.behaviors[0].system.ambientLight = "bright";
  globalThis.Hooks.callAll("updateRegion", {
    documentName: "Region",
    parent: { documentName: "Scene", id: "scene-cache-1" }
  });
  assert.equal(getTacticalEnvironmentRevision("scene-cache-1"), revBefore + 1);

  const afterRegionUpdate = getCachedPointEnvironment({
    scene,
    pointPx: { x: 50, y: 50 },
    gridSize: 100,
    elevation: 0,
    levelId: "L1",
    viewerIsGM: true
  });
  assert.equal(afterRegionUpdate.lighting.ambientLight, "bright");
  assert.equal(testCalls, 4);

  // Wall, AmbientLight, Level, and Scene hooks also bump revision.
  for (const [hook, doc] of [
    ["createWall", { documentName: "Wall", parent: { documentName: "Scene", id: "scene-cache-1" } }],
    ["updateAmbientLight", { documentName: "AmbientLight", parent: { documentName: "Scene", id: "scene-cache-1" } }],
    ["deleteLevel", { documentName: "Level", parent: { documentName: "Scene", id: "scene-cache-1" } }],
    ["updateScene", { documentName: "Scene", id: "scene-cache-1" }]
  ]) {
    const prev = getTacticalEnvironmentRevision("scene-cache-1");
    globalThis.Hooks.callAll(hook, doc);
    assert.equal(getTacticalEnvironmentRevision("scene-cache-1"), prev + 1, `${hook} bumps envRevision`);
  }

  // Manual bump for another scene does not touch scene-cache-1.
  const revOwn = getTacticalEnvironmentRevision("scene-cache-1");
  bumpTacticalEnvironmentRevision("other-scene");
  assert.equal(getTacticalEnvironmentRevision("scene-cache-1"), revOwn);

  // Dynamic token light updates bump envRevision; non-light token updates do not thrash cache.
  globalThis.Hooks.callAll(
    "updateToken",
    { documentName: "Token", parent: { documentName: "Scene", id: "scene-cache-1" }, light: { bright: 0, dim: 0 } },
    { x: 100 }
  );
  assert.equal(getTacticalEnvironmentRevision("scene-cache-1"), revOwn);
  globalThis.Hooks.callAll(
    "updateToken",
    { documentName: "Token", parent: { documentName: "Scene", id: "scene-cache-1" }, light: { bright: 20, dim: 40 } },
    { x: 100 }
  );
  assert.equal(getTacticalEnvironmentRevision("scene-cache-1"), revOwn + 1);
});

test("sloped sight lines clip to elevation bounds, holes and rotated barriers work, underwater is symmetric, sub-cell cache is order-independent, and hugging is per-component", () => {
  // 1. Sloped sight line (0 -> 20 ft.) crossing an elevated region (15..20 ft.) near attacker where shot is at < 5 ft.
  const highPlatform = makeRegion({
    id: "high-ledge",
    elevation: { bottom: 15, top: 20 },
    shapes: [{ type: "rectangle", x: 100, y: 0, width: 100, height: 100 }],
    behaviors: [{ cover: "total", coverMode: "barrier" }]
  });
  // Ascending 0 -> 20 from col 0 to col 6: at x=100..200 (t ≈ 0.08..0.25), elevation is 1.6..5 ft (< 15 ft) -> NO hit!
  assert.equal(
    evaluateRegionCover({
      regions: [highPlatform],
      attackerBox: boxAt(0, 0, { elevation: 0 }),
      targetBox: boxAt(6, 0, { elevation: 20 }),
      grid: GRID
    }).grade,
    0
  );
  // Descending 20 -> 0 from col 0 to col 6: at x=100..200 (t ≈ 0.08..0.25), elevation is 15..18.4 ft (in 15..20) -> HIT!
  assert.equal(
    evaluateRegionCover({
      regions: [highPlatform],
      attackerBox: boxAt(0, 0, { elevation: 20 }),
      targetBox: boxAt(6, 0, { elevation: 0 }),
      grid: GRID
    }).grade,
    4
  );

  // 2. Region hole: ray passing wholly through a full-thickness cutout hole gets 0 cover even with a non-hugging
  // attacker and total cover — both via `shapes` and via Foundry v14 `polygonTree` (`isHole: true`).
  const windowWall = makeRegion({
    id: "cutout",
    shapes: [
      { type: "rectangle", x: 200, y: 0, width: 200, height: 300 },
      { type: "rectangle", x: 200, y: 100, width: 200, height: 100, hole: true }
    ],
    behaviors: [{ cover: "total", coverMode: "barrier" }]
  });
  assert.equal(
    evaluateRegionCover({
      regions: [windowWall],
      attackerBox: boxAt(0, 1),
      targetBox: boxAt(6, 1),
      grid: GRID
    }).grade,
    0,
    "ray passing through full-thickness opening in total-cover barrier gets 0 cover"
  );

  // Real Foundry v14 RegionDocument exposes plain PIXI.Polygons in `region.polygons` alongside `region.polygonTree`
  // where `node.isHole` marks holes: verify `polygonTree` holes are respected even when `polygons` has no hole flag.
  const treeHoleRegion = makeRegion({
    id: "tree-cutout",
    behaviors: [{ cover: "total", coverMode: "barrier" }]
  });
  treeHoleRegion.polygons = [
    { points: [200, 0, 400, 0, 400, 300, 200, 300] },
    { points: [200, 100, 400, 100, 400, 200, 200, 200] }
  ];
  treeHoleRegion.polygonTree = {
    children: [
      {
        isHole: false,
        points: [200, 0, 400, 0, 400, 300, 200, 300],
        children: [{ isHole: true, points: [200, 100, 400, 100, 400, 200, 200, 200], children: [] }]
      }
    ]
  };
  assert.equal(
    evaluateRegionCover({
      regions: [treeHoleRegion],
      attackerBox: boxAt(0, 1),
      targetBox: boxAt(6, 1),
      grid: GRID
    }).grade,
    0,
    "polygonTree hole cutout blocks neither barrier cover nor obscurants"
  );

  // Solid island nested inside a polygonTree hole remains occupied solid geometry (total cover applies).
  const islandHoleRegion = makeRegion({
    id: "tree-island",
    behaviors: [{ cover: "total", coverMode: "barrier" }]
  });
  islandHoleRegion.polygonTree = {
    children: [
      {
        isHole: false,
        points: [200, 0, 500, 0, 500, 400, 200, 400],
        children: [
          {
            isHole: true,
            points: [200, 100, 500, 100, 500, 300, 200, 300],
            children: [
              {
                isHole: false,
                points: [300, 120, 400, 120, 400, 280, 300, 280],
                children: []
              }
            ]
          }
        ]
      }
    ]
  };
  assert.equal(
    evaluateRegionCover({
      regions: [islandHoleRegion],
      attackerBox: boxAt(0, 1),
      targetBox: boxAt(6, 1),
      grid: GRID
    }).grade,
    4,
    "solid island nested inside a polygonTree hole still grants total cover"
  );

  // 3. Rotated rectangular barrier (90° around center (250, 150)): a thin 200x20 wall rotated 90° becomes 20x200 vertical.
  const rotatedBarrier = makeRegion({
    id: "rot",
    shapes: [{ type: "rectangle", x: 150, y: 140, width: 200, height: 20, rotation: 90 }],
    behaviors: [{ cover: "half", coverMode: "barrier" }]
  });
  // Shot along y = 150 crosses vertical rotated bar at x = 240..260 -> cover applies.
  assert.equal(
    evaluateRegionCover({
      regions: [rotatedBarrier],
      attackerBox: boxAt(0, 1),
      targetBox: boxAt(4, 1),
      grid: GRID
    }).grade,
    2
  );
  // Shot along y = 350 misses the vertical bar (which only spans y = 50..250) -> 0 cover.
  assert.equal(
    evaluateRegionCover({
      regions: [rotatedBarrier],
      attackerBox: boxAt(0, 3),
      targetBox: boxAt(4, 3),
      grid: GRID
    }).grade,
    0
  );

  // 4. Underwater visibility is symmetric when reversing endpoints (-5 submerged vs +5 above water surface 0).
  const pool = makeRegion({
    id: "pool",
    shapes: [{ type: "rectangle", x: 0, y: 0, width: 500, height: 200 }],
    behaviors: [{ underwater: "murky", waterSurfaceElevation: 0 }]
  });
  const subToAir = evaluatePathObscurants({
    regions: [pool],
    attackerPointPx: { x: 50, y: 50 },
    targetPointPx: { x: 350, y: 50 },
    attackerElevation: -5,
    targetElevation: 5
  });
  const airToSub = evaluatePathObscurants({
    regions: [pool],
    attackerPointPx: { x: 350, y: 50 },
    targetPointPx: { x: 50, y: 50 },
    attackerElevation: 5,
    targetElevation: -5
  });
  assert.equal(subToAir.underwater, "murky");
  assert.equal(airToSub.underwater, "murky");

  // 5. Sub-cell boundary caching is order-independent.
  clearTacticalEnvironmentCache();
  const halfCellRegion = makeRegion({
    id: "half-cell",
    shapes: [{ type: "rectangle", x: 50, y: 0, width: 50, height: 100 }],
    behaviors: [{ ambientLight: "dim", terrainMultiplier: 2 }]
  });
  const sceneSub = { id: "scene-subcell", regions: [halfCellRegion] };
  const leftFirst = getCachedPointEnvironment({
    scene: sceneSub,
    pointPx: { x: 20, y: 50 },
    gridSize: 100,
    viewerIsGM: true
  });
  const rightSecond = getCachedPointEnvironment({
    scene: sceneSub,
    pointPx: { x: 80, y: 50 },
    gridSize: 100,
    viewerIsGM: true
  });
  assert.equal(leftFirst.terrainMultiplier, 1);
  assert.equal(rightSecond.terrainMultiplier, 2);

  clearTacticalEnvironmentCache();
  const rightFirst = getCachedPointEnvironment({
    scene: sceneSub,
    pointPx: { x: 80, y: 50 },
    gridSize: 100,
    viewerIsGM: true
  });
  const leftSecond = getCachedPointEnvironment({
    scene: sceneSub,
    pointPx: { x: 20, y: 50 },
    gridSize: 100,
    viewerIsGM: true
  });
  assert.equal(rightFirst.terrainMultiplier, 2);
  assert.equal(leftSecond.terrainMultiplier, 1);

  // 6. Per-component Decision D ruling 8: hugging barrier A does NOT suppress distant barrier B in the same region.
  const twoWalls = makeRegion({
    id: "two-walls",
    shapes: [
      { type: "rectangle", x: 100, y: 0, width: 100, height: 100 },
      { type: "rectangle", x: 300, y: 0, width: 100, height: 100 }
    ],
    behaviors: [{ cover: "half", coverMode: "barrier" }]
  });
  const resTwo = evaluateRegionCover({
    regions: [twoWalls],
    attackerBox: boxAt(0, 0), // hugs first wall [100..200], does NOT hug second wall [300..400]
    targetBox: boxAt(5, 0),
    grid: GRID,
    allowPartialBarrierHugging: true
  });
  assert.equal(resTwo.grade, 2, "distant second barrier still grants half cover");
  assert.equal(resTwo.ignoredBarriers.length, 1, "only the hugged first barrier is ignored");

  // 6b. Elliptical partial-cover barrier contained entirely inside attacker footprint is detected as hugged.
  const smallEllipse = makeRegion({
    id: "small-ellipse",
    shapes: [{ type: "ellipse", x: 80, y: 50, radiusX: 10, radiusY: 10 }],
    behaviors: [{ cover: "half", coverMode: "barrier" }]
  });
  const resEllipse = evaluateRegionCover({
    regions: [smallEllipse],
    attackerBox: boxAt(0, 0), // [0..100, 0..100] contains the entire ellipse at (80,50) r=10
    targetBox: boxAt(3, 0),
    grid: GRID,
    allowPartialBarrierHugging: true
  });
  assert.equal(resEllipse.grade, 0, "contained elliptical partial-cover barrier is ignored under ruling 8");
  assert.equal(resEllipse.ignoredBarriers.length, 1);

  // 7. Detached/cloned concealed cover, obscurant, and environment payloads strip all derived concealed values.
  const concealedCoverRegion = makeRegion({
    id: "hid-cover",
    shapes: [{ type: "rectangle", x: 100, y: 0, width: 100, height: 100 }],
    behaviors: [
      {
        cover: "total",
        coverMode: "barrier",
        obscurant: "smoke",
        obscurantDensity: "dense",
        concealed: true,
        tags: ["hazard:pit"]
      }
    ]
  });
  const gmCover = evaluateRegionCover({
    regions: [concealedCoverRegion],
    attackerBox: boxAt(0, 0),
    targetBox: boxAt(3, 0),
    grid: GRID,
    viewerIsGM: true
  });
  assert.equal(gmCover.grade, 4);
  assert.equal(stripConcealedRegionData(gmCover).grade, 0);
  assert.equal(stripConcealedRegionData(structuredClone(gmCover)).grade, 0);
  assert.equal(stripConcealedRegionData(structuredClone(gmCover)).id, "none");

  const gmObsc = evaluatePathObscurants({
    regions: [concealedCoverRegion],
    attackerPointPx: { x: 50, y: 50 },
    targetPointPx: { x: 350, y: 50 },
    viewerIsGM: true
  });
  assert.equal(gmObsc.obscurant, "smoke");
  assert.equal(stripConcealedRegionData(structuredClone(gmObsc)).obscurant, "");
  assert.equal(stripConcealedRegionData(structuredClone(gmObsc)).obscurantDensity, "");

  const gmPointCloned = structuredClone(
    evaluatePointEnvironment({ regions: [concealedCoverRegion], pointPx: { x: 150, y: 50 }, viewerIsGM: true })
  );
  const strippedCloned = stripConcealedRegionData(gmPointCloned);
  assert.deepEqual(strippedCloned.tags, [], "cloned GM environment drops concealed-region tags");

  // 8. Barriers on unrelated level L2 never grant cover when one endpoint is on L1 and the other has null level.
  const level2Barrier = makeRegion({
    id: "l2-wall",
    levels: new Set(["L2"]),
    shapes: [{ type: "rectangle", x: 100, y: 0, width: 100, height: 100 }],
    behaviors: [{ cover: "half", coverMode: "barrier" }]
  });
  assert.equal(
    evaluateRegionCover({
      regions: [level2Barrier],
      attackerBox: boxAt(0, 0),
      targetBox: boxAt(3, 0),
      grid: GRID,
      attackerLevelId: "L1",
      targetLevelId: null
    }).grade,
    0
  );
  assert.equal(
    evaluateRegionCover({
      regions: [level2Barrier],
      attackerBox: boxAt(0, 0),
      targetBox: boxAt(3, 0),
      grid: GRID,
      attackerLevelId: null,
      targetLevelId: "L1"
    }).grade,
    0
  );

  // 9. Subpixel cache keys distinguish 49.9 vs 50.1 across a boundary at x = 50 in both lookup orders.
  clearTacticalEnvironmentCache();
  const subLeft = getCachedPointEnvironment({
    scene: sceneSub,
    pointPx: { x: 49.9, y: 50 },
    gridSize: 100,
    viewerIsGM: true
  });
  const subRight = getCachedPointEnvironment({
    scene: sceneSub,
    pointPx: { x: 50.1, y: 50 },
    gridSize: 100,
    viewerIsGM: true
  });
  assert.equal(subLeft.terrainMultiplier, 1);
  assert.equal(subRight.terrainMultiplier, 2);

  // 10. Serialized combined cover (`combineSceneryCover`) and standalone lighting payloads strip concealed data.
  const combinedConcealed = combineSceneryCover({ status: "known", grade: 1, id: "quarter", reason: "" }, gmCover);
  assert.equal(combinedConcealed.grade, 4);
  assert.equal(combinedConcealed.hasConcealedSources, true);
  const strippedCombined = stripConcealedRegionData(structuredClone(combinedConcealed));
  assert.equal(strippedCombined.grade, 1);
  assert.equal(strippedCombined.id, "quarter");
  assert.equal(strippedCombined.regionGrade, 0);
  assert.deepEqual(strippedCombined.regionSources, []);
  assert.equal(strippedCombined.hasConcealedSources, false);

  const concealedLighting = resolveLightingEnvironment({
    lightRegions: [{ regionId: "sec", ambientLight: "none", priority: 5, concealed: true }]
  });
  const strippedLighting = stripConcealedRegionData(structuredClone(concealedLighting));
  assert.equal(strippedLighting.status, "unknown");
  assert.equal(strippedLighting.ambientLight, "");
  assert.equal(strippedLighting.hasConcealedSources, false);

  const concealedConflict = resolveLightingEnvironment({
    lightRegions: [
      { regionId: "pub", ambientLight: "dim", priority: 5, concealed: false },
      { regionId: "sec", ambientLight: "none", priority: 5, concealed: true }
    ]
  });
  assert.equal(concealedConflict.status, "conflict");
  const strippedConflict = stripConcealedRegionData(structuredClone(concealedConflict));
  assert.equal(strippedConflict.status, "known");
  assert.equal(strippedConflict.ambientLight, "dim");
  assert.deepEqual(strippedConflict.conflictValues, []);
});
