/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** The Play view between fights (docs/design/gc-console.md 6.6): its model and its templates. */
import test from "node:test";
import assert from "node:assert/strict";
import { createEnvironment } from "./lib/hbs-harness.mjs";
import {
  FLEXIBLE_ROWS,
  allAtStake,
  openRollsFold,
  playOpenSections,
  playPanel
} from "../module/apps/gc/missions/console/play/play-view.mjs";
import { rowStateChanges } from "../module/apps/gc/missions/plans/closing.mjs";
import { nextStoryScenePlan } from "../module/apps/gc/missions/plans/next-story-scene.mjs";
import { completeMissionRecord } from "../module/apps/gc/missions/record.mjs";
import { begun, mission } from "./lib/missions-story-fixture.mjs";

const TEMPLATES = "systems/spycraft2/templates/apps/gc/missions/play";
const playing = { storySceneId: "a2" };
const world = (change = {}) => ({
  sceneState: playing,
  primary: { action: "nextStoryScene" },
  map: { id: "m2", name: "Harbor warehouse", viewing: true, active: false },
  onMap: { agents: 3, groups: [{ name: "Dock guard", count: 4, hidden: 2 }] },
  notPlaced: ["The Notary"],
  ...change
});
/** Every label the templates print, standing for itself. */
const T = Object.fromEntries(
  [
    "activate",
    "activateHint",
    "add",
    "addHappened",
    "addHappenedKind",
    "addNpc",
    "ask",
    "askHint",
    "beginSession",
    "button",
    "changes",
    "choose",
    "chooseHint",
    "chooseNext",
    "happened",
    "happenedHint",
    "clock",
    "clockBy",
    "combatReference",
    "conflicts",
    "countHint",
    "countedHelp",
    "countedIn",
    "directed",
    "dramaticOff",
    "dramaticOn",
    "endMission",
    "ending",
    "eventsRef",
    "glossary",
    "goToCampaign",
    "goToWrapup",
    "hazards",
    "href",
    "label",
    "line",
    "next",
    "notes",
    "npcKnowledge",
    "onMap",
    "panel",
    "place",
    "possessions",
    "resume",
    "securityDevice",
    "spend",
    "startConflict",
    "t",
    "title",
    "tooltip",
    "viewMap"
  ].map(key => [key, key])
);
const env = createEnvironment();
const draw = (panel, extra = {}) => {
  const stakeHtml = panel.stake
    ? env.render(`${TEMPLATES}/stake-rows.hbs`, {
        rows: panel.stake.rows,
        readOnly: !!panel.readOnly,
        shownIn: panel.sceneId ?? "",
        countHere: "Count here"
      })
    : "";
  const context = {
    ...panel,
    lastLine: panel.last ?? null,
    nextPrimary: panel.primary === "nextStoryScene",
    stakeHtml,
    t: T,
    combatHtml: "",
    clock: { steps: [] },
    conflicts: [],
    open: {},
    ...extra
  };
  return env.render(`${TEMPLATES}/play.hbs`, context, { root: context });
};

test("the panel of an Active mission: title, map, tokens, At stake within the row budget", () => {
  const panel = playPanel(mission(), world());
  assert.equal(panel.mode, "active");
  assert.equal(panel.title, "Story scene 2: Docks at night");
  assert.equal(panel.storyMap.text, "Map: Harbor warehouse (viewing)");
  assert.equal(panel.onMap, "3 agents; Dock guard ×4 (2 hidden)");
  assert.equal(panel.notPlaced, "Not placed: The Notary");
  assert.equal(panel.next.label, "Next story scene: Cellar (3)");
  assert.equal(panel.stake.all, "All at stake (6)");
  // Six rows, two flexible rows left after What happened, the quick-add and Not placed: one shown and "+5 more".
  assert.deepEqual(panel.happened, { sceneId: "a2", value: "", run: ":", play: "" });
  assert.equal(panel.addHappened.sceneId, "a2");
  assert.deepEqual(
    panel.addHappened.kinds.map(kind => [kind.value, kind.chosen]),
    [
      ["objective", true],
      ["antagonist", false],
      ["complication", false]
    ]
  );
  assert.equal(panel.stake.rows.length, FLEXIBLE_ROWS - 4);
  assert.equal(panel.stake.more, "+5 more");
  const alarm = allAtStake(mission(), "a2").find(row => row.key === "sec1");
  assert.equal(alarm.label, "Alarm grid, security: Counted. Choose Overcome, Bypassed or Not here");
  const open = panel.stake.rows[0].choices[0];
  assert.match(open.tooltip, /adds to its XP if it is done by End/);
  const html = draw(panel);
  assert.match(html, /role="radiogroup" aria-label="Board the ship, objective: Open. Choose Done or Not here"/);
  assert.match(html, /data-choice="setRowState"/);
  assert.equal(html.match(/class="gc-primary"/g)?.length, 1, "one filled button");
  assert.match(html, /class="gc-primary" data-action="nextStoryScene"/);
  // One click acts; Choose… beside it opens the dialog.
  assert.match(html, /data-action="chooseNextStoryScene"/);
  assert.match(html, /name="storySceneNote" data-sc2-enter-own data-scene-id="a2"/);
  // "+ Add what happened here": the kind, the line (its own Enter) and Add.
  assert.match(html, /<option value="objective" selected>/);
  assert.match(html, /name="addHappened" data-sc2-enter-own data-scene-id="a2"/);
  assert.match(html, /data-action="addHappenedHere"/);
  // The kind remembered on this client is the one chosen, with its example.
  const npc = playPanel(mission(), world({ happenedKind: "antagonist" })).addHappened;
  assert.equal(npc.kinds.find(kind => kind.chosen).value, "antagonist");
  assert.equal(npc.placeholder, "For example: Kray 300");
  // Ended: no quick-add.
  assert.equal(playPanel(mission({ state: "ended", active: false, ended: true }), world()).addHappened, undefined);
});

test("fewer rows than the budget are all shown; events and the last story scene take a row each", () => {
  const record = mission();
  record.scriptedEvents = [{ key: "e1", name: "Phone line cut" }];
  record.storyScenes.a4.events = ["e1"];
  for (const id of ["a2", "a3"]) record.storyScenes[id].played = begun(id === "a2" ? 3 : 4, { closed: true });
  record.storyScenes.a4.played = begun(5);
  const panel = playPanel(record, world({ sceneState: { storySceneId: "a4" }, notPlaced: [] }));
  assert.equal(panel.events, "Events held here: Phone line cut");
  assert.match(panel.last, /^Last planned story scene/);
  assert.equal(panel.next.label, "Next story scene: Extra story scene 1");
  assert.deepEqual(
    panel.stake.rows.map(row => row.name),
    ["Alarm grid"]
  );
  assert.equal(panel.stake.more, null);
  const html = draw(panel);
  assert.match(html, /data-action="endMissionFromPlay"/);
  assert.match(html, /data-action="spendDice" data-focus-key="event-spend"/);
});

test("a row closed earlier is muted with Count here; nothing listed says so", () => {
  let record = mission();
  record = completeMissionRecord({
    ...record,
    ...rowStateChanges(record, { kind: "objective", key: "o2", state: "done" }, playing)
  });
  record.storyScenes.a3.played = begun(4);
  const panel = playPanel(record, world({ sceneState: { storySceneId: "a3" }, notPlaced: [] }));
  const o2 = panel.stake.rows.find(row => row.key === "o2");
  assert.equal(o2.text, "Find the manifest · done in 2");
  const html = draw(panel);
  assert.match(
    html,
    /data-action="countHere" data-kind="objective" data-key="o2" data-shown-in="a3"\s+aria-label="Count Find the manifest here"/
  );
  const bare = mission();
  bare.storyScenes.a2 = { ...bare.storyScenes.a2, objectives: [], complications: [], antagonists: [] };
  const empty = playPanel(bare, world({ notPlaced: [] }));
  assert.equal(empty.stake.empty, "Nothing listed here yet.");
  assert.match(draw(empty), /data-action="allAtStake">choose/);
});

test("Ended: read-only, Go to Wrap-up filled, Resume beside it", () => {
  const ended = mission({ state: "ended", active: false, ended: true });
  const panel = playPanel(ended, world({ primary: { action: "goToWrapup" } }));
  assert.equal(panel.mode, "ended");
  assert.equal(panel.ended.line, "Cold Lantern has ended.");
  const html = draw(panel);
  assert.match(html, /class="gc-primary" data-action="goToWrapup"/);
  assert.match(html, /data-action="resumeMission"/);
  assert.match(html, /data-action="beginSession"/);
  assert.doesNotMatch(html, /class="gc-primary" data-action="beginSession"/);
  assert.doesNotMatch(html, /data-action="nextStoryScene"/);
  assert.doesNotMatch(html, /data-action="countHere"/);
  assert.match(html, /role="radio" aria-checked="true"\s+data-value="open" data-tooltip="[^"]+" disabled/);
  // Even if beginSessionMain were true on an ended mission, Begin session still renders as secondary.
  const endedNewDay = draw(panel, { beginSessionMain: true });
  assert.equal(endedNewDay.match(/data-action="beginSession"/g)?.length, 1);
  assert.doesNotMatch(endedNewDay, /class="gc-primary" data-action="beginSession"/);
});

test("nothing in play, and Begin session's place", () => {
  const none = playPanel(null, { primary: null });
  assert.equal(none.mode, "none");
  let html = draw(none);
  assert.match(html, /No mission in play\. Sessions, checks and fights still work\./);
  assert.match(html, /data-action="shellView" data-view="campaign"/);
  assert.equal(html.match(/data-action="beginSession"/g)?.length, 1, "secondary Begin session stays available");
  assert.doesNotMatch(html, /class="gc-primary" data-action="beginSession"/);
  assert.doesNotMatch(html, /data-section="dice"/);
  assert.match(html, /gc-play-frame-conflicts[\s\S]*data-action="dramaticOn"[\s\S]*data-action="startConflict"/);
  const dramatic = draw(none, { dramatic: true });
  assert.match(dramatic, /gc-play-frame-conflicts[\s\S]*data-action="dramaticOff"[\s\S]*data-action="startConflict"/);
  assert.doesNotMatch(dramatic, /data-action="dramaticOn"/);
  // A new session day: Begin session is the filled button in the main row.
  html = draw(playPanel(null, { primary: { action: "beginSession" } }));
  assert.equal(html.match(/data-action="beginSession"/g)?.length, 1);
  assert.match(html, /class="gc-primary" data-action="beginSession"/);
  const active = draw(playPanel(mission(), world({ primary: { action: "beginSession" } })));
  assert.equal(active.match(/class="gc-primary"/g)?.length, 1);
  assert.match(active, /class="gc-primary" data-action="beginSession"[\s\S]*data-action="nextStoryScene"/);
});

test("the Intel Phase shows the briefing, handouts and the gear line", () => {
  const record = mission();
  for (const id of ["a1", "a2"]) record.storyScenes[id].played = null;
  record.storyScenes.a0.played = begun(1, { counted: false });
  record.caliber = 2;
  const panel = playPanel(
    record,
    world({
      sceneState: { storySceneId: "a0" },
      handouts: [
        { id: "p1", name: "Briefing", empty: true },
        { id: "p2", name: "Harbor photo" },
        { id: "p3", name: "Manifest" },
        { id: "p4", name: "Map" }
      ]
    })
  );
  assert.equal(panel.title, "Intel Phase");
  assert.equal(panel.intel.handouts[0].text, "Briefing (empty)");
  assert.equal(panel.intel.more, "+1 more");
  assert.equal(panel.intel.gear, "Mission gear now: picks on agents' sheets, Caliber II.");
  assert.equal(panel.stake, null);
  assert.match(draw(panel), /data-action="openHandout" data-id="p1"/);
});

test("the Next story scene dialog's template draws every line of the plan", () => {
  const record = mission();
  const plan = nextStoryScenePlan(record, { sceneState: playing, mapNames: { m3: "Cellar" } });
  const context = {
    ...plan,
    choices: plan.choices.map((choice, index) => ({ ...choice, chosen: index === 0 })),
    clockSteps: [{ seconds: 3600, label: "1 hour", chosen: true }],
    t: T
  };
  const html = env.render(`${TEMPLATES}/next-story-scene.hbs`, context, { root: context });
  assert.match(html, /<legend>ending Story scene 2: Docks at night<\/legend>/);
  assert.match(html, /name="counted" checked/);
  assert.equal(html.match(/name="row"/g).length, 6);
  assert.match(html, /name="row" value="antagonist:notary" data-was="false"/);
  assert.match(html, /name="next" value="a3" checked> Cellar \(3\), planned next, dramatic/);
  assert.match(html, /<li>Abilities usable once per story scene come back\.<\/li>/);
});

test("during a fight the story scene panel gives way; a map offer takes the Map row", () => {
  const panel = playPanel(mission(), world());
  const fight = draw(panel, { inFight: true });
  assert.doesNotMatch(fight, /gc-play-panel|data-action="nextStoryScene"|data-action="beginSession"/);
  assert.doesNotMatch(fight, /gc-play-checks|data-action="requestCheck"/);
  const endedFight = draw(playPanel(mission({ state: "ended", active: false, ended: true }), world()), {
    inFight: true
  });
  assert.doesNotMatch(endedFight, /gc-play-panel|data-action="beginSession"/);
  const noneFight = draw(playPanel(null, { primary: null }), { inFight: true });
  assert.doesNotMatch(noneFight, /gc-play-panel|data-action="beginSession"/);
  const offer = draw(panel, { mapOffer: { storySceneId: "a3", text: "This map is Cellar (3)" } });
  assert.match(offer, /role="status"><span class="gc-play-text" data-tooltip="This map is Cellar \(3\)">/);
  assert.match(offer, /data-action="goToMapStoryScene" data-id="a3"/);
  assert.match(offer, /data-action="dismissMapOffer"/);
  assert.doesNotMatch(offer, /data-action="activateStoryMap"/);
});

test("Open rolls opened for one batch starts closed again once every roll is narrated", () => {
  // The GC opened it (the strip's count, or Narrate done): it stays open while rolls are open.
  assert.deepEqual(openRollsFold(3, true), { open: true, reset: false });
  // The last roll narrated: the summary goes and the stored choice goes back to closed...
  assert.deepEqual(openRollsFold(0, true), { open: false, reset: true });
  // ...so the next roll shows the closed summary.
  assert.deepEqual(openRollsFold(1, false), { open: false, reset: false });
  assert.deepEqual(openRollsFold(0, false), { open: false, reset: false });
});

test("Combat template exposes doubleInitiative only during dramatic scenes (before and during a fight)", () => {
  const combatTemplate = "systems/spycraft2/templates/apps/gc-console-combat.hbs";
  const base = (started, dramatic) => ({
    hiddenSections: {},
    sections: { combat: { open: true, state: "" } },
    scene: { dramatic },
    tips: { doubleInitiative: "Double opponents' Initiative" },
    shortcuts: {},
    dice: { current: true, value: 4 },
    combat: {
      started,
      round: started ? 1 : 0,
      scene: "Docks",
      acting: { id: "c1", name: "Guard", halfActions: "2", health: "OK", weapons: [], conditionTags: [], outcomes: [] },
      combatants: [],
      mobs: [],
      readied: []
    }
  });
  const startedDramatic = env.render(combatTemplate, base(true, true), { root: base(true, true) });
  assert.equal(startedDramatic.match(/data-action="doubleInitiative"/g)?.length, 1);
  const preStartDramatic = env.render(combatTemplate, base(false, true), { root: base(false, true) });
  assert.equal(preStartDramatic.match(/data-action="doubleInitiative"/g)?.length, 1);
  const startedStandard = env.render(combatTemplate, base(true, false), { root: base(true, false) });
  assert.doesNotMatch(startedStandard, /data-action="doubleInitiative"/);
  const preStartStandard = env.render(combatTemplate, base(false, false), { root: base(false, false) });
  assert.doesNotMatch(preStartStandard, /data-action="doubleInitiative"/);
});

test("#908 playOpenSections auto-opens conflicts when running outside a fight and respects explicit GC toggle", () => {
  // Idle, no stored preference -> closed.
  const idle = playOpenSections({ inFight: false, conflictsRunning: false }, {});
  assert.equal(idle.conflicts, false);
  assert.equal(idle.states.conflicts, "idle");
  assert.equal(idle.resetConflicts, false);

  // Running outside a fight, no stored preference -> auto-opens.
  const running = playOpenSections({ inFight: false, conflictsRunning: true }, {});
  assert.equal(running.conflicts, true);
  assert.equal(running.states.conflicts, "running");
  assert.equal(running.resetConflicts, false);

  // Running outside a fight, legacy or idle stored closed -> still auto-opens.
  assert.equal(
    playOpenSections({ inFight: false, conflictsRunning: true }, { "play:conflicts": { open: false } }).conflicts,
    true
  );
  assert.equal(
    playOpenSections({ inFight: false, conflictsRunning: true }, { "play:conflicts": { open: false, state: "idle" } })
      .conflicts,
    true
  );

  // Running outside a fight, GC explicitly closed while running -> stays closed.
  const closedWhileRunning = playOpenSections(
    { inFight: false, conflictsRunning: true },
    { "play:conflicts": { open: false, state: "running" } }
  );
  assert.equal(closedWhileRunning.conflicts, false);
  assert.equal(closedWhileRunning.states.conflicts, "running");
  assert.equal(closedWhileRunning.resetConflicts, false);

  // Back to idle after GC closed while running -> closed and signals reset so the next conflict auto-opens.
  const backToIdle = playOpenSections(
    { inFight: false, conflictsRunning: false },
    { "play:conflicts": { open: false, state: "running" } }
  );
  assert.equal(backToIdle.conflicts, false);
  assert.equal(backToIdle.states.conflicts, "idle");
  assert.equal(backToIdle.resetConflicts, true);

  // During a fight -> stays closed by default and does NOT reset a stored "closed while running" preference.
  const inFight = playOpenSections(
    { inFight: true, conflictsRunning: true },
    { "play:conflicts": { open: false, state: "running" } }
  );
  assert.equal(inFight.conflicts, false);
  assert.equal(inFight.states.conflicts, "fight");
  assert.equal(inFight.resetConflicts, false, "fight starting while conflict runs must not wipe running preference");
});

test("#908 active Dramatic Conflicts render above .gc-play-panel when promoted, leaving idle and fight layouts unchanged", () => {
  const panel = playPanel(mission(), world());
  const activeConflict = {
    id: "c-chase",
    canAdvance: true,
    line: "Rooftop chase · Round 1",
    nextLabel: "Next step",
    advanceLabel: "Next step: Rooftop chase",
    manageLabel: "Manage Rooftop chase"
  };

  // Promoted (!inFight && running > 0): conflicts frame renders once, above .gc-play-panel, open with advanceConflict.
  const promotedOpen = playOpenSections({ inFight: false, conflictsRunning: true }, {});
  const promoted = draw(panel, {
    conflicts: [activeConflict],
    conflictsNote: "1",
    conflictsPromoted: true,
    open: promotedOpen
  });
  assert.equal(promoted.match(/gc-play-frame-conflicts/g)?.length, 1, "conflicts frame rendered exactly once");
  assert.ok(
    promoted.indexOf("gc-play-frame-conflicts") < promoted.indexOf("gc-play-panel"),
    "active conflicts frame renders above .gc-play-panel"
  );
  assert.ok(
    promoted.indexOf('data-action="advanceConflict"') < promoted.indexOf("gc-play-panel"),
    "advanceConflict button renders above .gc-play-panel"
  );
  assert.match(promoted, /<details class="gc-section" data-section="conflicts" data-section-state="running" open>/);

  // Idle (running === 0): conflicts frame stays below .gc-play-panel and closed.
  const idleOpen = playOpenSections({ inFight: false, conflictsRunning: false }, {});
  const idleHtml = draw(panel, {
    conflicts: [],
    conflictsNote: "none",
    conflictsPromoted: false,
    open: idleOpen
  });
  assert.equal(idleHtml.match(/gc-play-frame-conflicts/g)?.length, 1);
  assert.ok(
    idleHtml.indexOf("gc-play-panel") < idleHtml.indexOf("gc-play-frame-conflicts"),
    "idle conflicts frame remains below .gc-play-panel"
  );
  assert.match(idleHtml, /<details class="gc-section" data-section="conflicts" data-section-state="idle">/);

  // In fight (inFight === true): conflicts frame is not promoted and stays closed by default.
  const fightOpen = playOpenSections({ inFight: true, conflictsRunning: true }, {});
  const fightHtml = draw(panel, {
    inFight: true,
    conflicts: [activeConflict],
    conflictsNote: "1",
    conflictsPromoted: false,
    open: fightOpen
  });
  assert.equal(fightHtml.match(/gc-play-frame-conflicts/g)?.length, 1);
  assert.doesNotMatch(fightHtml, /gc-play-panel/);
  assert.match(fightHtml, /<details class="gc-section" data-section="conflicts" data-section-state="fight">/);
});
