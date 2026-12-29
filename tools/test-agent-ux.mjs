/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import test from "node:test";
import assert from "node:assert/strict";
import {
  groupBuildTasks,
  buildSetupGuide,
  combatToolVisibility,
  activeConditionLabels
} from "../module/sheets/agent-ux.mjs";
import { COMBAT_STANCES } from "../module/rules/combat-stance.mjs";
import { systemDialog } from "../module/apps/dialog-theme.mjs";

test("an ongoing Intense Stance keeps its status group after qualification is lost, then disappears on expiry", () => {
  for (const state of [
    { holding: true, bonus: 0 },
    { holding: false, bonus: 2 },
    { holding: false, bonus: 0, suspended: true }
  ]) {
    const tools = combatToolVisibility({ activeFeatNames: [], intenseStanceState: state });
    assert.equal(tools.styles, true);
    assert.equal(tools.intense, false);
  }
  assert.equal(
    combatToolVisibility({ intenseStance: { version: 1 }, intenseStanceState: { holding: false, bonus: 0 } }).styles,
    false
  );
});

test("the dialog skin preserves caller options, callbacks, cancellation and rejected operations", async () => {
  const previous = globalThis.foundry,
    render = () => {},
    options = {
      classes: ["custom"],
      content: '<input name="amount" value="2">',
      render,
      window: { title: "Review" },
      rejectClose: false
    };
  const captured = [];
  globalThis.foundry = {
    applications: {
      api: {
        DialogV2: {
          input: async opts => {
            captured.push(opts);
            return null;
          },
          confirm: async opts => {
            captured.push(opts);
            return false;
          }
        }
      }
    }
  };
  try {
    assert.equal(await systemDialog.input(options), null);
    assert.equal(await systemDialog.confirm(options), false);
    for (const result of captured) {
      assert.equal(result.content, options.content);
      assert.equal(result.render, render);
      assert.equal(result.window, options.window);
      assert.equal(result.rejectClose, false);
      assert.deepEqual(result.classes, ["custom", "spycraft2", "sc2-dialog"]);
    }
    assert.deepEqual(options.classes, ["custom"]);
    foundry.applications.api.DialogV2.input = async () => {
      throw new Error("Rejected operation");
    };
    await assert.rejects(systemDialog.input(options), /Rejected operation/);
  } finally {
    globalThis.foundry = previous;
  }
});

test("repeated build choices are counted without merging different destinations or changing engine data", () => {
  const task = {
    tab: "classes",
    text: "Pointman: choose a skill for Versatility at class level 1.",
    plural: count => `Pointman: choose ${count} more skills for Versatility at class level 1.`
  };
  const input = [task, { ...task }, { ...task }, { tab: "skills", text: task.text }];
  const grouped = groupBuildTasks(input);
  assert.equal(grouped.length, 2);
  assert.equal(grouped[0].text, "Pointman: choose 3 more skills for Versatility at class level 1.");
  assert.equal(grouped[1].count, 1);
  assert.equal(input[0].text, task.text);
});

test("conditions remain visible when detailed condition actions are collapsed", () => {
  assert.deepEqual(
    activeConditionLabels({
      conditionContext: { blinded: true, held: false },
      conditionPenalties: { sickened: 2 },
      mentalLeapState: { fatigued: true },
      shakenState: { label: "Shaken II" }
    }),
    ["Blinded", "Sickened", "Fatigued", "Shaken II"]
  );
  assert.deepEqual(activeConditionLabels(), []);
});

test("setup guide chooses the earliest rules reminder and retains distinct level and browse destinations", () => {
  const tasks = [
    { order: 30, tab: "skills", skillLevel: 4, text: "Spend skill points." },
    { order: 1, tab: "main", browse: { type: "origin", originType: "talent" }, text: "Choose a talent." },
    { order: 30, tab: "skills", skillLevel: 2, text: "Spend skill points." },
    { order: 21, tab: "classes", text: "Choose Versatility." },
    { order: 21, tab: "classes", text: "Choose Versatility." }
  ];
  const before = structuredClone(tasks),
    guide = buildSetupGuide(tasks);
  assert.equal(guide.next.text, "Choose a talent.");
  assert.equal(guide.next.browse.originType, "talent");
  assert.equal(guide.count, 5);
  assert.deepEqual(
    guide.steps.map(step => [step.tab, step.count]),
    [
      ["main", 1],
      ["classes", 2],
      ["skills", 2]
    ]
  );
  assert.deepEqual(
    guide.steps[2].tasks.map(task => task.skillLevel),
    [4, 2]
  );
  assert.deepEqual(tasks, before);
  assert.deepEqual(buildSetupGuide(), { next: null, count: 0, setupCount: 0, gearReviewCount: 0, steps: [] });
});

test("combat shortcuts follow earned feats while saved declarations remain accessible after a feat is lost", () => {
  const blank = combatToolVisibility({}, COMBAT_STANCES);
  assert.ok(Object.values(blank).every(value => value === false));
  const earned = combatToolVisibility(
    { activeFeatNames: ["Polearm Basics", "Combat Expertise", "Superior Cover", "Flashing Weapon"] },
    COMBAT_STANCES
  );
  assert.equal(earned.stance, true);
  assert.equal(earned.movement, true);
  assert.equal(earned.striking, true);
  assert.equal(earned.expertise, true);
  assert.equal(earned.cover, true);
  assert.equal(earned.darting, false); // Flashing Weapon alone cannot grant Darting Weapon's action.
  const saved = combatToolVisibility(
    {
      combatStance: { key: "striking" },
      stanceRoundMovement: {},
      dartingStyle: {},
      twoWeaponStyle: {},
      combatExpertise: {},
      superiorCover: {}
    },
    COMBAT_STANCES
  );
  for (const key of ["stance", "movement", "darting", "twoWeapon", "expertise", "cover"])
    assert.equal(saved[key], true);
});

test("feat-specific outcome tools appear only with their feat, unless the GC asks for every tool", () => {
  const intruder = combatToolVisibility({ activeFeatNames: ["Combat Instincts"] }, COMBAT_STANCES);
  for (const key of ["fend", "threadNeedle", "stanceDamage", "drivingStance", "powerStance"])
    assert.equal(intruder[key], false, key);
  const armed = combatToolVisibility(
    { activeFeatNames: ["Polearm Basics", "Staff Basics", "Axe Basics", "Hammer Basics", "Great Sword Basics"] },
    COMBAT_STANCES
  );
  for (const key of ["fend", "threadNeedle", "stanceDamage", "drivingStance", "powerStance"])
    assert.equal(armed[key], true, key);
  assert.equal(combatToolVisibility({ combatStance: { key: "power" } }, COMBAT_STANCES).powerStance, true);
  const all = combatToolVisibility({}, COMBAT_STANCES, { showAll: true });
  assert.ok(Object.values(all).every(value => value === true));
  const none = combatToolVisibility({}, COMBAT_STANCES);
  assert.equal(none.counterTrip, false, "a counter-Trip shows only once a critical defense has earned one");
  assert.equal(none.tripFinalAttack, false);
  assert.equal(combatToolVisibility({}, COMBAT_STANCES, { earned: { counterTrip: true } }).counterTrip, true);
});

test("the rail's stamps, flat-footed Defense and Defense boost state follow the character", async () => {
  const { conditionStamps, flatFootedDefense, defenseBoostState, activeEffectLines } =
    await import("../module/sheets/agent-ux.mjs");
  const stamps = conditionStamps({
    conditionContext: { flatFooted: true, dazed: true },
    shakenState: { label: "Shaken II" }
  });
  assert.deepEqual(
    stamps.map(stamp => stamp.label),
    ["Flat-footed", "Dazed", "Shaken II"]
  );
  assert.match(stamps[0].tip, /Defense/);
  assert.match(stamps[1].tip, /duration and effects/);
  assert.match(stamps[2].tip, /action dice/);
  // Positive Dexterity and dodge bonuses are lost; a penalty stays; Uncanny Dodge keeps what it protects.
  const defense = { total: 18, dexterity: 3, dodgeBonuses: 2, dodgeLost: 0 };
  assert.equal(flatFootedDefense({ defense }), 13);
  assert.equal(flatFootedDefense({ defense: { ...defense, dexterity: -1 } }), 16);
  assert.equal(flatFootedDefense({ defense, uncannyDodge: { grade: 1 } }), 16);
  assert.equal(flatFootedDefense({ defense, uncannyDodge: { grade: 5 } }), 18);
  assert.equal(flatFootedDefense({ defense: { total: 13, dexterity: 0, dodgeBonuses: 2, dodgeLost: 2 } }), 13);
  const dice = { actionDice: { value: 2 } };
  assert.equal(defenseBoostState(dice, null, false).available, false);
  assert.match(defenseBoostState(dice, null, false).reason, /start of a combat round/);
  assert.equal(defenseBoostState(dice, { started: true }, true).available, true);
  assert.equal(defenseBoostState(dice, { started: true, turn: 0 }, true).roundStart, true);
  assert.equal(defenseBoostState(dice, { started: true, round: 2, turn: 3 }, true).available, false);
  assert.match(defenseBoostState(dice, { started: true, round: 2, turn: 3 }, true).reason, /round 2 is under way/);
  assert.equal(defenseBoostState({ actionDice: { value: 0 } }, { started: true }, true).available, true);
  assert.match(defenseBoostState({ actionDieDefense: { bonus: 2, lastRound: 4 } }).active, /\+2 through round 4/);
  assert.deepEqual(activeEffectLines({}), []);
  assert.deepEqual(activeEffectLines({ totalDefenseState: { active: true, bonus: 4, dueRound: 3 } }), [
    "Total Defense: dodge +4, until your Count in round 3"
  ]);
});

test("NPC lost-Defense notes report only actual loss and attach to condition stamps", async () => {
  const { npcDefenseLossText, npcConditionStamps } = await import("../module/sheets/agent-ux.mjs");
  assert.equal(npcDefenseLossText({ defenseConditions: { vulnerable: false, dexterityLost: 2 } }), "");
  assert.equal(npcDefenseLossText({ defenseConditions: { vulnerable: true, dexterityLost: 0, dodgeLost: 0 } }), "");
  assert.equal(
    npcDefenseLossText({ defenseConditions: { vulnerable: true, dexterityLost: 2, dodgeLost: 0 } }),
    "Lost +2 Dexterity to Defense."
  );
  assert.equal(
    npcDefenseLossText({ defenseConditions: { vulnerable: true, dexterityLost: 0, dodgeLost: 3 } }),
    "Lost +3 dodge to Defense."
  );
  assert.equal(
    npcDefenseLossText({
      defense: { dodgeLost: 1 },
      defenseConditions: { vulnerable: true, dexterityLost: 2, dodgeLost: 1 }
    }),
    "Lost +2 Dexterity and +1 dodge to Defense."
  );

  const flatStamps = npcConditionStamps(
    {
      conditionContext: { flatFooted: true },
      defense: { dexterity: 0, dodgeLost: 0 },
      defenseConditions: { vulnerable: true, dexterityLost: 2, dodgeLost: 0 }
    },
    ["Flat-footed"]
  );
  assert.equal(flatStamps.length, 1);
  assert.equal(flatStamps[0].label, "Flat-footed");
  assert.match(flatStamps[0].tip, /^Lost \+2 Dexterity to Defense\./);
  assert.equal(flatStamps[0].ariaLabel, "Flat-footed: Lost +2 Dexterity to Defense.");

  const fallbackStamps = npcConditionStamps({
    defense: { dexterity: 0, dodgeLost: 2 },
    defenseConditions: { vulnerable: true, dexterityLost: 0, dodgeLost: 2 }
  });
  assert.equal(fallbackStamps.length, 1);
  assert.equal(fallbackStamps[0].label, "Vulnerable");
  assert.match(fallbackStamps[0].tip, /^Lost \+2 dodge to Defense\./);

  const zeroLossStamps = npcConditionStamps(
    {
      conditionContext: { flatFooted: true },
      defense: { dexterity: 0, dodgeLost: 0 },
      defenseConditions: { vulnerable: true, dexterityLost: 0, dodgeLost: 0 }
    },
    ["Flat-footed"]
  );
  assert.equal(zeroLossStamps.length, 1);
  assert.doesNotMatch(zeroLossStamps[0].tip, /Lost \+/);
});

test("a weapon row states its ranges as die faces and its range increment", async () => {
  const { weaponFacts } = await import("../module/sheets/play-rows.mjs");
  assert.equal(weaponFacts({ threat: 19, error: 1, range: 25 }), "threat 19–20 · error 1 · range 25 ft.");
  assert.equal(weaponFacts({ threat: 20, error: 3 }), "threat 20 · error 1–3");
});

test("tracker rows name flat-footed for all and the wound state only where health may be seen", async () => {
  const { trackerRowStates } = await import("../module/apps/gc/combat.mjs");
  const actor = {
    type: "agent",
    statuses: new Set(["flat-footed"]),
    system: { wounds: { value: -3 }, deathThreshold: -10 }
  };
  assert.deepEqual(trackerRowStates(actor), ["flat-footed"]);
  assert.deepEqual(trackerRowStates(actor, { health: true }), ["flat-footed", "dying"]);
  const mook = { type: "npc", statuses: new Set(), system: { npcType: "standard", wounds: { value: 0 } } };
  assert.deepEqual(trackerRowStates(mook, { health: true }), []);
});

test("Improved Fortune teammates is offered only when there is a teammate to pick", () => {
  assert.equal(combatToolVisibility({}, COMBAT_STANCES).fortuneTeammates, false);
  assert.equal(combatToolVisibility({}, COMBAT_STANCES, { earned: { fortuneTeammates: true } }).fortuneTeammates, true);
});

test("an overspent creation step says by how much in words", async () => {
  const { buildCreationTrack } = await import("../module/sheets/agent-ux.mjs");
  const { steps } = buildCreationTrack([
    { order: 9, error: true, over: 2, tab: "main", text: "Attribute points overspent by 2: lower an attribute." }
  ]);
  const step = steps.find(s => s.error);
  assert.equal(step.overLabel, "over by 2");
  assert.ok(steps.filter(s => !s.error).every(s => s.overLabel === ""));
});

test("a creation step says over budget only for overspending, and names other problems as fixes", async () => {
  const { buildCreationTrack } = await import("../module/sheets/agent-ux.mjs");
  const { steps, ready } = buildCreationTrack([
    { order: 53, error: true, tab: "training", text: "Contact 1: enter a name with 1–200 characters." }
  ]);
  const step = steps.find(s => s.error);
  assert.equal(step.key, "interests");
  assert.equal(step.overLabel, "");
  assert.equal(step.fixLabel, "1 to fix");
  assert.equal(step.tip, "Contact 1: enter a name with 1–200 characters.");
  assert.equal(ready, false);
  // Derived values are automatic and complete once the earlier class step is available.
  assert.ok(steps.filter(s => s.key !== "interests" && !s.automatic).every(s => s.done));
  assert.equal(steps.find(s => s.automatic).done, true);
  assert.equal(buildCreationTrack([]).ready, true);
});

test("buildSetupGuide splits build choices from gear-source and held-weapon reviews", () => {
  const guide = buildSetupGuide([
    { order: 21, tab: "classes", text: "Choose a class specialty." },
    { order: 60, tab: "gear", text: "1 wealth point to allocate." },
    {
      order: 61,
      tab: "gear",
      category: "gear-review",
      field: "item:g1:system.possessionSource",
      text: "Walther PPK: choose its Possession, mission pick or purchase source before play."
    },
    { order: 10, tab: "gear", category: "gear-review", text: "Two-handed weapon held alongside another weapon." }
  ]);
  assert.equal(guide.count, 4);
  assert.equal(guide.setupCount, 2);
  assert.equal(guide.gearReviewCount, 2);
  const gearOnly = buildSetupGuide([
    { order: 61, tab: "gear", field: "item:g1:system.possessionSource", text: "Unsourced pistol." }
  ]);
  assert.equal(gearOnly.setupCount, 0);
  assert.equal(gearOnly.gearReviewCount, 1);
  assert.equal(gearOnly.count, 1);
});
