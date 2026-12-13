import test from "node:test";
import assert from "node:assert/strict";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import { limitedUseAbilities, resourceStatus, resourceUsePlan } from "../module/rules/limited-uses.mjs";
import { MANUAL_ORIGIN_MISSION_USES } from "../module/rules/manual-uses.mjs";
import { featFreeActionPlan } from "../module/rules/feat-free-actions.mjs";
import { useCounterContext } from "../module/sheets/ability-counter-rows.mjs";
import { createEnvironment } from "./lib/hbs-harness.mjs";

test("newly tracked class limited-use abilities scale by level and use their printed periods", () => {
  const specs = (classLevels, coreClassIds = []) => limitedUseAbilities({ classLevels, coreClassIds }, [], cfg);

  // Faceman: Backup (1/2/3/4 per session at levels 5/9/13/17)
  assert.equal(
    specs({ faceman: 4 }).some(s => s.id === "classUse_faceman_Backup"),
    false
  );
  for (const [level, expected] of [
    [5, 1],
    [9, 2],
    [13, 3],
    [17, 4]
  ]) {
    const backup = specs({ faceman: level }).find(s => s.id === "classUse_faceman_Backup");
    assert.deepEqual([backup.period, backup.limit, backup.workflow], ["session", expected, "manual"]);
  }

  // Guide: Backup (1/2 per session at levels 5/9)
  assert.equal(
    specs({ guide: 4 }).some(s => s.id === "classUse_guide_Backup"),
    false
  );
  for (const [level, expected] of [
    [5, 1],
    [9, 2]
  ]) {
    const backup = specs({ guide: level }).find(s => s.id === "classUse_guide_Backup");
    assert.deepEqual([backup.period, backup.limit, backup.workflow], ["session", expected, "manual"]);
  }

  // Grunt: Hot-Blooded (core, 1/combat, 0 AD) and Fire Team (L4, 1/combat)
  const grunt = specs({ grunt: 4 }, ["grunt"]);
  const hotBlooded = grunt.find(s => s.id === "manualCore_grunt");
  assert.deepEqual(
    [hotBlooded.name, hotBlooded.period, hotBlooded.limit, hotBlooded.cost, hotBlooded.combatScoped],
    ["Hot-Blooded", "combat", 1, 0, true]
  );
  const fireTeam = grunt.find(s => s.id === "classUse_grunt_FireTeam");
  assert.deepEqual([fireTeam.period, fireTeam.limit, fireTeam.combatScoped], ["combat", 1, true]);

  // Politico: War Chest (L3, 1/mission)
  assert.equal(
    specs({ politico: 2 }).some(s => s.id === "classUse_politico_WarChest"),
    false
  );
  const warChest = specs({ politico: 3 }).find(s => s.id === "classUse_politico_WarChest");
  assert.deepEqual([warChest.period, warChest.limit, warChest.workflow], ["mission", 1, "manual"]);

  // Tactician: Blood of Heroes (L4, 1/combat)
  assert.equal(
    specs({ tactician: 3 }).some(s => s.id === "classUse_tactician_BloodofHeroes"),
    false
  );
  const blood = specs({ tactician: 4 }).find(s => s.id === "classUse_tactician_BloodofHeroes");
  assert.deepEqual([blood.period, blood.limit, blood.combatScoped], ["combat", 1, true]);
});

test("newly tracked origin benefits cover Contract Pro, Suit, and mission-period origin picks", () => {
  // Contract Pro: 1/session Resources Request without action-die cost
  const contractItems = [{ type: "origin", name: "Contract Pro", system: { originType: "specialty" } }];
  const contract = limitedUseAbilities({}, contractItems, cfg).find(s => s.id === "requestContractPro");
  assert.deepEqual(
    [contract.period, contract.limit, contract.category, contract.workflow],
    ["session", 1, "R", "requestBenefit"]
  );

  // Suit: 1/session free minimum Bribe
  const suitItems = [{ type: "origin", name: "Suit", system: { originType: "specialty" } }];
  const suit = limitedUseAbilities({}, suitItems, cfg).find(s => s.id === "originUse_Suit");
  assert.deepEqual([suit.period, suit.limit, suit.workflow], ["session", 1, "manual"]);

  // Mission-period origin picks: Celebrity, Clergyman, Playboy, Tribesman
  for (const [name, limit] of MANUAL_ORIGIN_MISSION_USES) {
    const items = [{ type: "origin", name, system: { originType: "specialty" } }];
    const specs = limitedUseAbilities({}, items, cfg);
    const missionSpec = specs.find(s => s.id === `originMissionUse_${encodeURIComponent(name)}`);
    assert.ok(missionSpec, `${name} should have a mission counter`);
    assert.deepEqual([missionSpec.period, missionSpec.limit, missionSpec.workflow], ["mission", limit, "manual"]);
  }

  // Playboy retains both its 1/session attitude benefit and its 1/mission free civilians pick
  const playboySpecs = limitedUseAbilities(
    {},
    [{ type: "origin", name: "Playboy", system: { originType: "specialty" } }],
    cfg
  );
  assert.equal(playboySpecs.find(s => s.id === "originUse_Playboy")?.period, "session");
  assert.equal(playboySpecs.find(s => s.id === "originMissionUse_Playboy")?.period, "mission");
});

test("Executioner exposes a once-per-round Coup de Grace half-action counter and validates cleanly", () => {
  const system = { activeFeatNames: ["Executioner"], conditionContext: {} };
  const spec = limitedUseAbilities(system, [], cfg).find(s => s.id === "executioner");
  assert.ok(spec);
  assert.deepEqual([spec.period, spec.limit, spec.workflow, spec.roundAction], ["round", 1, "featFreeAction", true]);

  const combat = { id: "c1", started: true, round: 1, turn: 0, ownTurnIndex: 0, combatantId: "cb1" };
  const plan = featFreeActionPlan(system, combat, {
    source: "executioner",
    action: "Coup de Grace against a helpless character",
    description: "Finish downed guard"
  });
  assert.equal(plan.actionCost, "half");
  assert.equal(plan.resourceId, "executioner");
});

test("newly tracked uses spend, block when exhausted, and reset only on their matching usagePeriods boundary", () => {
  const system = {
    classLevels: { faceman: 5, politico: 3, grunt: 4 },
    coreClassIds: ["grunt"],
    activeFeatNames: ["Baby It"]
  };
  const items = [{ type: "origin", name: "Celebrity", system: { originType: "specialty" } }];
  const specs = limitedUseAbilities(system, items, cfg);

  const cases = [
    { id: "babyIt", period: "scene" },
    { id: "classUse_faceman_Backup", period: "session" },
    { id: "classUse_politico_WarChest", period: "mission" },
    { id: "originMissionUse_Celebrity", period: "mission" },
    { id: "manualCore_grunt", period: "combat" }
  ];

  const basePeriods = { scene: "sc1", session: "se1", mission: "m1", combat: "c1" };
  const uses = {};
  for (const { id } of cases) {
    const spec = specs.find(s => s.id === id);
    const plan = resourceUsePlan(spec, uses, basePeriods, 0);
    assert.equal(plan.blocked, false, id);
    uses[id] = plan.record;
    assert.equal(resourceStatus(spec, uses, basePeriods).remaining, 0, id);
    assert.equal(resourceUsePlan(spec, uses, basePeriods, 0).blocked, true, id);
  }

  // Advancing scene resets only scene uses
  const nextScene = { ...basePeriods, scene: "sc2" };
  assert.equal(
    resourceStatus(
      specs.find(s => s.id === "babyIt"),
      uses,
      nextScene
    ).remaining,
    1
  );
  assert.equal(
    resourceStatus(
      specs.find(s => s.id === "classUse_faceman_Backup"),
      uses,
      nextScene
    ).remaining,
    0
  );
  assert.equal(
    resourceStatus(
      specs.find(s => s.id === "classUse_politico_WarChest"),
      uses,
      nextScene
    ).remaining,
    0
  );

  // Advancing session resets session uses but keeps mission uses spent
  const nextSession = { ...basePeriods, session: "se2" };
  assert.equal(
    resourceStatus(
      specs.find(s => s.id === "classUse_faceman_Backup"),
      uses,
      nextSession
    ).remaining,
    1
  );
  assert.equal(
    resourceStatus(
      specs.find(s => s.id === "classUse_politico_WarChest"),
      uses,
      nextSession
    ).remaining,
    0
  );
  assert.equal(
    resourceStatus(
      specs.find(s => s.id === "originMissionUse_Celebrity"),
      uses,
      nextSession
    ).remaining,
    0
  );

  // Advancing mission resets mission uses
  const nextMission = { ...basePeriods, mission: "m2" };
  assert.equal(
    resourceStatus(
      specs.find(s => s.id === "classUse_politico_WarChest"),
      uses,
      nextMission
    ).remaining,
    1
  );
  assert.equal(
    resourceStatus(
      specs.find(s => s.id === "originMissionUse_Celebrity"),
      uses,
      nextMission
    ).remaining,
    1
  );

  // Advancing combat resets combat uses
  const nextCombat = { ...basePeriods, combat: "c2" };
  assert.equal(
    resourceStatus(
      specs.find(s => s.id === "manualCore_grunt"),
      uses,
      nextCombat
    ).remaining,
    1
  );
});

test("useCounterContext and gear/counter templates render spent state and restore after reset", () => {
  assert.equal(
    useCounterContext({ period: "never", remaining: 0, limit: 1 }).spentTooltip,
    "No uses left; does not replenish."
  );
  assert.equal(
    useCounterContext({ period: "custom:abc", remaining: 0, limit: 1 }).spentTooltip,
    "No uses left until the GC starts a new custom period."
  );
  assert.equal(
    useCounterContext({ period: "mission", remaining: 0, limit: 1 }).spentTooltip,
    "No uses left this mission."
  );
  // Ordinary periods keep using the translated SPYCRAFT.Uses.Spent entry.
  const savedGame = globalThis.game;
  globalThis.game = {
    ...savedGame,
    i18n: {
      ...savedGame?.i18n,
      has: key => key === "SPYCRAFT.Uses.Spent",
      format: (key, data) => `[${key}] ${data.period}`,
      localize: key => key
    }
  };
  try {
    assert.equal(
      useCounterContext({ period: "scene", remaining: 0, limit: 1 }).spentTooltip,
      "[SPYCRAFT.Uses.Spent] scene"
    );
  } finally {
    globalThis.game = savedGame;
  }
  assert.equal(useCounterContext({ remaining: 0, limit: 1 }).spentTooltip, "No uses left.");

  const env = createEnvironment();
  const gearPath = "systems/spycraft2/templates/actor/agent-gear.hbs";

  const spentWellFunded = useCounterContext({
    id: "wellFunded",
    name: "Well-Funded (cash at home)",
    period: "mission",
    limit: 1,
    remaining: 0
  });
  const spentToolShed = useCounterContext({
    id: "toolShed",
    name: "Tool Shed",
    period: "mission",
    limit: 1,
    remaining: 0
  });
  const spentSafeHouseMission = useCounterContext({
    id: "safeHouseMission",
    name: "Safe House declarations",
    period: "mission",
    limit: 1,
    remaining: 0
  });
  const spentSafeHouseScene = useCounterContext({
    id: "safeHouseScene",
    name: "Safe House scene-opening declaration",
    period: "scene",
    limit: 1,
    remaining: 1
  });
  const personalStash = useCounterContext({
    id: "personalStash",
    name: "Personal Stash",
    period: "session",
    limit: 1,
    remaining: 0
  });

  const spentHtml = env.render(gearPath, {
    tab: { cssClass: "" },
    system: {
      encumbrance: { weight: 0, load: "Light", condition: "" },
      dr: { melee: 0, other: 0 },
      wealth: {
        lifestyle: { rank: 1, home: "", vehicle: "", appearance: "", appearanceMod: 0 },
        possessions: {
          rank: 0,
          picks: "",
          budget: { spent: 0, total: 0, unfunded: 0, unclassified: 0, available: {}, remaining: {} }
        },
        spendingCash: { rank: 0, amount: 0 },
        remaining: 0
      },
      wealthAllocation: { lifestyle: 0, possessions: 0, spendingCash: 0 },
      commonItems: { used: 0, count: 0, perMission: 0 },
      reserveUsed: 0,
      reserveCapacity: 0,
      gearRestriction: { show: false }
    },
    safeHouseSource: { limit: 1 },
    safeHouseMissionUse: spentSafeHouseMission,
    safeHouseSceneUse: spentSafeHouseScene,
    safeHouseSpent: true,
    safeHouseSpentTooltip: spentSafeHouseMission.spentTooltip,
    wellFundedActive: true,
    wellFundedUse: spentWellFunded,
    toolShedSource: { limit: 1 },
    toolShedUse: spentToolShed,
    personalStashUse: personalStash
  });

  assert.match(spentHtml, /data-resource="wellFunded"[\s\S]*class="sc2-uses spent"[\s\S]*0\/1/);
  assert.match(spentHtml, /data-action="useWellFunded" disabled data-tooltip="No uses left this mission\."/);
  assert.match(spentHtml, /data-action="useToolShed" disabled data-tooltip="No uses left this mission\."/);
  assert.match(spentHtml, /data-action="useSafeHouse" disabled data-tooltip="No uses left this mission\."/);
  assert.match(spentHtml, /data-resource="personalStash"[\s\S]*class="sc2-uses spent"[\s\S]*0\/1/);

  // After mission reset, uses return and buttons are re-enabled
  const restoredWellFunded = { ...spentWellFunded, remaining: 1 };
  const restoredHtml = env.render(gearPath, {
    tab: { cssClass: "" },
    system: {
      encumbrance: { weight: 0, load: "Light", condition: "" },
      dr: { melee: 0, other: 0 },
      wealth: {
        lifestyle: { rank: 1, home: "", vehicle: "", appearance: "", appearanceMod: 0 },
        possessions: {
          rank: 0,
          picks: "",
          budget: { spent: 0, total: 0, unfunded: 0, unclassified: 0, available: {}, remaining: {} }
        },
        spendingCash: { rank: 0, amount: 0 },
        remaining: 0
      },
      wealthAllocation: { lifestyle: 0, possessions: 0, spendingCash: 0 },
      commonItems: { used: 0, count: 0, perMission: 0 },
      reserveUsed: 0,
      reserveCapacity: 0,
      gearRestriction: { show: false }
    },
    wellFundedActive: true,
    wellFundedUse: restoredWellFunded
  });
  assert.match(restoredHtml, /data-resource="wellFunded"[\s\S]*class="sc2-uses"[\s\S]*1\/1/);
  assert.doesNotMatch(restoredHtml, /data-action="useWellFunded" disabled/);
});
