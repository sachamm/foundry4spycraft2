/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** The first mission guide's rules and template (docs/design/gc-console.md, 5.3 and the guide's row of 8). */
import test from "node:test";
import assert from "node:assert/strict";
import { createEnvironment } from "./lib/hbs-harness.mjs";
import {
  GUIDE_STEPS,
  guideDone,
  guideFact,
  guideMission,
  guideStartsClosed,
  guideState,
  guideUnderWay
} from "../module/apps/gc/missions/console/guide/guide-view.mjs";
import { primaryAction } from "../module/apps/gc/missions/console/shell-view.mjs";

const TEMPLATE = "systems/spycraft2/templates/apps/gc/missions/guide/guide.hbs";

const scene = (sort, change = {}) => ({
  sort,
  kind: "standard",
  title: "",
  maps: [],
  objectives: [],
  antagonists: [],
  played: null,
  extra: false,
  ...change
});
const intel = (change = {}) => scene(0, { kind: "intel", ...change });
/** An invented mission entry as the guide reads it. */
const mission = (id, name, state, storyScenes = { i: intel() }, change = {}) => ({
  id,
  name,
  state,
  record: { state, storyScenes },
  ...change
});
const paperMoon = (storyScenes, state = "planned") => mission("pm", "Paper Moon", state, storyScenes);
const step = (state, number) => state.steps[number - 1];

test("the guide's mission: open in Prep unless Filed, else in play, else the first Planned", () => {
  const filed = mission("old", "Gannet", "filed"),
    active = mission("cl", "Cold Lantern", "active"),
    first = mission("pm", "Paper Moon", "planned"),
    second = mission("sl", "Salt Line", "planned");
  assert.equal(guideMission([], null), null);
  assert.equal(guideMission([filed], null), null);
  assert.equal(guideMission([filed, first, second], null).id, "pm");
  assert.equal(guideMission([filed, first, second], "sl").id, "sl");
  assert.equal(guideMission([filed, first, second], "old").id, "pm", "a Filed mission open in Prep is passed over");
  assert.equal(guideMission([filed, first, active], null).id, "cl", "the mission in play comes before a Planned one");
  assert.equal(guideMission([filed, first, active], "pm").id, "pm");
  assert.equal(guideMission([filed, first, active], "old").id, "cl");
  assert.equal(guideMission([first], "gone").id, "pm", "a mission that no longer exists is not the guide's");
  // A record from before `state` existed reads by its flags.
  assert.equal(guideMission([first, { id: "x", name: "X", record: { active: true } }], null).id, "x");
});

test("a first mission is under way once a story scene after the Intel Phase has been played", () => {
  assert.equal(guideUnderWay([]), false);
  assert.equal(guideUnderWay([paperMoon({ i: intel({ played: { order: 1 } }), a: scene(1) }, "active")]), false);
  assert.equal(guideUnderWay([paperMoon({ i: intel(), a: scene(1, { played: { order: 2 } }) }, "active")]), true);
  // An extra story scene counts: the migrated mission in play carries one, already played.
  assert.equal(guideUnderWay([paperMoon({ x: scene(1, { extra: true, played: { counted: true } }) }, "active")]), true);
  assert.equal(guideUnderWay([mission("old", "Gannet", "filed", {})]), false, "an old record without story scenes");
});

test("each step is ticked from what the world holds", () => {
  assert.deepEqual(guideDone(), { 1: false, 2: false, 3: false, 4: false, 5: false, 6: false });
  const bare = paperMoon({ i: intel() });
  assert.deepEqual(guideDone({ missions: [bare], mission: bare }), {
    1: true,
    2: false,
    3: false,
    4: false,
    5: false,
    6: false
  });
  const one = paperMoon({
    i: intel({ maps: ["Scene.m"], objectives: ["o"] }),
    a: scene(1),
    x: scene(2, { extra: true })
  });
  const ticks = guideDone({ missions: [one], mission: one });
  assert.equal(ticks[2], false, "the Intel Phase and an extra story scene are not counted");
  assert.equal(ticks[3], false, "a map on the Intel Phase is not a numbered story scene's");
  assert.equal(ticks[4], true, "an objective listed by any story scene counts");
  assert.equal(guideDone({ missions: [one], mission: one, mapSkipped: true })[3], true);
  const full = paperMoon(
    { i: intel(), a: scene(1), b: scene(2, { maps: ["Scene.m"], antagonists: [{ key: "n1" }] }) },
    "active"
  );
  assert.deepEqual(guideDone({ missions: [full], mission: full }), {
    1: true,
    2: true,
    3: true,
    4: false,
    5: true,
    6: true
  });
  // Step 6 is about any mission; the others about the guide's mission.
  const other = mission("sl", "Salt Line", "planned");
  assert.equal(guideDone({ missions: [full, other], mission: other })[6], true);
  assert.equal(guideDone({ missions: [full, other], mission: other })[2], false);
});

test("an empty world: step 1 is next, the guide is open in Campaign only", () => {
  const campaign = guideState({ view: "campaign" });
  assert.equal(campaign.total, GUIDE_STEPS);
  assert.equal(campaign.steps.length, 6);
  assert.equal(campaign.shown && campaign.visible && campaign.open, true);
  assert.equal(campaign.done, 0);
  assert.equal(campaign.nextStep, 1);
  assert.equal(campaign.summary, "First mission guide: 0 of 6 done");
  assert.deepEqual(step(campaign, 1).button, {
    label: "New mission…",
    action: "newMission",
    missionId: "",
    key: "",
    at: "",
    cut: false
  });
  assert.equal(step(campaign, 1).status, "next");
  for (const number of [2, 3, 4, 5, 6])
    assert.equal(step(campaign, number).button, null, `step ${number} has no target yet`);
  assert.equal(campaign.holdsReadiness, false);
  assert.equal(guideState({ view: "prep" }).open, false);
  assert.equal(guideState({ view: "play" }).visible, false);
  assert.equal(guideState({ view: "wrapup" }).visible, false);
  assert.equal(guideState({ view: "campaign", fold: true }).open, false);
  assert.equal(guideState({ view: "prep", fold: false }).open, true);
});

test("a new mission: step 2 is next and holds the filled button and Readiness", () => {
  const state = guideState({ missions: [paperMoon({ i: intel() })], view: "prep" });
  assert.equal(state.nextStep, 2);
  assert.equal(state.done, 1);
  assert.equal(state.open, false, "with a mission the guide starts folded");
  assert.equal(step(state, 1).status, "done");
  assert.equal(step(state, 1).button, null);
  assert.equal(step(state, 2).button.action, "addStoryScenes");
  assert.equal(step(state, 2).button.missionId, "pm");
  assert.equal(step(state, 2).hint, "Make dramatic is in a row's menu.");
  assert.equal(state.next.short, "2. Add two story scenes");
  assert.equal(step(state, 3).button, null, "no numbered story scene to link a map to yet");
  assert.equal(step(state, 3).skip, true);
  assert.equal(state.holdsReadiness, true);
  assert.equal(state.mission.name, "Paper Moon");
  const fact = guideFact(state);
  assert.deepEqual(fact, { shown: true, nextStep: 2, holdsReadiness: true, canShow: false, quickstart: true });
  const held = { missions: 1, firstPlannedId: "pm", prepMission: { id: "pm", state: "planned" } };
  assert.equal(primaryAction({ view: "prep", guide: fact, ...held }), null);
  assert.equal(primaryAction({ view: "campaign", guide: fact, ...held }), null);
});

test("steps 3 to 5 name the story scene their button opens", () => {
  const two = { i: intel(), a: scene(1), b: scene(2, { kind: "dramatic" }) };
  let state = guideState({ missions: [paperMoon(two)], view: "prep" });
  assert.equal(state.nextStep, 3);
  assert.deepEqual(step(state, 3).button, {
    label: "Pick a map…",
    action: "openStoryScene",
    missionId: "pm",
    key: "a",
    at: "maps",
    cut: false
  });
  assert.deepEqual(step(state, 4).button, {
    label: "Add an objective",
    action: "openStoryScene",
    missionId: "pm",
    key: "a",
    at: "objective",
    cut: false
  });
  assert.equal(step(state, 5).button.key, "a");
  assert.equal(step(state, 5).button.at, "antagonist");
  assert.equal(step(state, 5).hint, "Place it once a map is linked.");
  assert.equal(state.next.short, "3. Link a map");
  assert.equal(state.next.skip, true);

  // Skip ticks step 3; a map on story scene 2 sends the antagonist there.
  state = guideState({ missions: [paperMoon(two)], view: "prep", user: { mapSkipped: true } });
  assert.equal(state.nextStep, 4);
  assert.equal(step(state, 3).skip, false);
  const mapped = { ...two, b: scene(2, { maps: ["Scene.m"] }) };
  state = guideState({ missions: [paperMoon(mapped)], view: "prep" });
  assert.equal(step(state, 3).done, true);
  assert.equal(step(state, 5).button.key, "b");
  assert.equal(step(state, 5).hint, "");
});

test("step 6 offers Start for the guide's mission, frees the filled button and opens Readiness", () => {
  const ready = {
    i: intel(),
    a: scene(1, { maps: ["Scene.m"], objectives: ["o1"], antagonists: [{ key: "n1" }] }),
    b: scene(2)
  };
  const state = guideState({ missions: [paperMoon(ready)], view: "prep", readiness: 2 });
  assert.equal(state.nextStep, 6);
  assert.equal(state.done, 5);
  assert.equal(step(state, 6).button.label, "Start Paper Moon…");
  assert.equal(step(state, 6).button.action, "startMission");
  assert.equal(
    step(state, 6).hint,
    "Press Start when your players sit down: it fixes the Threat Level and rolls for the team. Readiness: 2 notes; check them before the session."
  );
  assert.match(guideState({ missions: [paperMoon(ready)], view: "prep", readiness: 1 }).next.hint, /1 note; check it/);
  assert.doesNotMatch(guideState({ missions: [paperMoon(ready)], view: "prep" }).next.hint, /Readiness/);
  assert.doesNotMatch(guideState({ missions: [paperMoon(ready)], view: "prep", readiness: 0 }).next.hint, /Readiness/);
  assert.equal(state.holdsReadiness, false);
  // Start is on offer before step 6 is next too, with the same note.
  const early = guideState({
    missions: [paperMoon({ i: intel(), a: scene(1), b: scene(2) })],
    view: "prep",
    readiness: 2
  });
  assert.equal(early.nextStep, 3);
  assert.match(step(early, 6).hint, /Readiness: 2 notes/);
  const fact = guideFact(state),
    world = { missions: 1, firstPlannedId: "pm", prepMission: { id: "pm", state: "planned" } };
  assert.deepEqual(primaryAction({ view: "prep", guide: fact, ...world }), { action: "startMission", missionId: "pm" });
  assert.equal(step(state, 6).button.cut, true, "only a Start button's name may be cut");
  assert.equal(
    step(guideState({ missions: [paperMoon({ i: intel(), a: scene(1), b: scene(2) })] }), 3).button.cut,
    false
  );
});

test("a Start pressed early keeps the guide in Prep with step 6 done and the rest on offer", () => {
  const early = paperMoon({ i: intel({ played: { order: 1 } }), a: scene(1), b: scene(2) }, "active");
  const prep = guideState({ missions: [early], view: "prep" });
  assert.equal(prep.visible, true);
  assert.equal(step(prep, 6).done, true);
  assert.equal(step(prep, 6).button, null);
  assert.equal(prep.nextStep, 3);
  assert.equal(step(prep, 4).button.action, "openStoryScene");
  assert.equal(prep.holdsReadiness, false, "with a mission in play nothing is held back");
  assert.equal(guideState({ missions: [early], view: "campaign" }).visible, false);
  assert.equal(guideFact(prep).shown, true);
  // Play's filled button does not wait on the guide.
  assert.deepEqual(primaryAction({ view: "play", guide: guideFact(prep), setting: "active", anyStarted: true }), {
    action: "nextStoryScene"
  });
});

test("the guide goes for good once a story scene after the Intel Phase is played", () => {
  const under = paperMoon({ i: intel({ played: { order: 1 } }), a: scene(1, { played: { order: 2 } }) }, "active");
  const state = guideState({ missions: [under], view: "prep", user: { closed: false } });
  assert.equal(state.available, false);
  assert.equal(state.shown, false);
  assert.equal(state.visible, false);
  assert.deepEqual(guideFact(state), {
    shown: false,
    nextStep: 2,
    holdsReadiness: false,
    canShow: false,
    quickstart: true
  });
});

test("a deleted mission still proves a first mission was played, and is never a step's target", () => {
  const played = paperMoon({ i: intel(), a: scene(1, { played: { order: 2 } }) }, "filed");
  const next = mission("sl", "Salt Line", "planned");
  const state = guideState({ missions: [{ ...played, deleted: true }, next], view: "prep", user: { closed: false } });
  assert.equal(state.available, false);
  assert.equal(state.visible, false);
  assert.equal(state.holdsReadiness, false);
  assert.equal(state.quickstart, false, "a deleted Filed mission was still filed");
  const oldWorld = guideState({ missions: [{ ...next, migrated: true, deleted: true }], view: "campaign" });
  assert.equal(oldWorld.closed, true, "a deleted migrated mission still marks a world moved from the old console");
  // A deleted mission that was never played is simply not there.
  const unplayed = guideState({
    missions: [{ ...paperMoon({ i: intel(), a: scene(1), b: scene(2) }), deleted: true }],
    view: "campaign"
  });
  assert.equal(unplayed.mission, null);
  assert.equal(unplayed.nextStep, 1);
  assert.equal(unplayed.open, true);
});

test("all six done before the first story scene: no next step", () => {
  const all = paperMoon(
    { i: intel(), a: scene(1, { maps: ["Scene.m"], objectives: ["o1"], antagonists: [{ key: "n1" }] }), b: scene(2) },
    "active"
  );
  const state = guideState({ missions: [all], view: "prep" });
  assert.equal(state.done, 6);
  assert.equal(state.nextStep, null);
  assert.equal(state.next, null);
  assert.equal(state.visible, true);
  assert.equal(state.holdsReadiness, false);
});

test("Close is the user's; a world moved from the old console starts closed", () => {
  const planned = paperMoon({ i: intel() });
  const closed = guideState({ missions: [planned], view: "prep", user: { closed: true } });
  assert.equal(closed.shown, false);
  assert.equal(closed.visible, false);
  assert.equal(closed.holdsReadiness, false, "Close frees Readiness");
  assert.deepEqual(guideFact(closed), {
    shown: false,
    nextStep: 2,
    holdsReadiness: false,
    canShow: true,
    quickstart: true
  });
  const world = { missions: 1, firstPlannedId: "pm", prepMission: { id: "pm", state: "planned" } };
  assert.deepEqual(primaryAction({ view: "prep", guide: guideFact(closed), ...world }), {
    action: "startMission",
    missionId: "pm"
  });

  const legacy = mission("old", "Gannet", "filed", {});
  legacy.record.legacy = true;
  assert.equal(guideStartsClosed([planned]), false);
  assert.equal(guideStartsClosed([planned, legacy]), true);
  assert.equal(guideStartsClosed([{ ...planned, migrated: true }]), true);
  const migrated = guideState({ missions: [planned, legacy], view: "campaign" });
  assert.equal(migrated.closed, true);
  assert.equal(migrated.visible, false);
  assert.equal(migrated.quickstart, false, "a mission has been filed");
  assert.equal(guideFact(migrated).canShow, true);
  // Brought back in a world of Filed missions only, the guide starts at step 1 and holds nothing back.
  const onlyFiled = guideState({ missions: [legacy], view: "campaign", user: { closed: false } });
  assert.equal(onlyFiled.mission, null);
  assert.equal(onlyFiled.nextStep, 1);
  assert.equal(onlyFiled.next.button.action, "newMission");
  assert.equal(onlyFiled.holdsReadiness, false);
  // "Show the first mission guide" is the user's word against the default.
  assert.equal(guideState({ missions: [planned, legacy], view: "campaign", user: { closed: false } }).visible, true);
});

test("the template draws every step, the next step's line and one Close beside the summary", () => {
  const hbs = createEnvironment();
  const text = {
    close: "Close",
    closeHint: "Take the guide away.",
    nextUp: "Next:",
    skip: "Skip",
    skipHint: "A map is optional.",
    allDone: "All six steps are done.",
    quickstart: "The GC quickstart explains each step.",
    openQuickstart: "Open quickstart",
    quickstartUrl: "https://example.test/quickstart"
  };
  const two = { i: intel(), a: scene(1), b: scene(2) };
  const draw = input => hbs.render(TEMPLATE, { ...guideState(input), view: input.view, text });
  const html = draw({ missions: [paperMoon(two)], view: "prep" });
  assert.equal((html.match(/class="gc-guide-step"/g) ?? []).length, 6);
  assert.equal((html.match(/data-action="closeGuide"/g) ?? []).length, 1);
  assert.doesNotMatch(html.match(/<summary>[\s\S]*?<\/summary>/)[0], /<button|<a /, "a summary holds text only");
  assert.match(html, /First mission guide: 2 of 6 done/);
  assert.match(html, /class="gc-guide-next" data-step="3"/);
  assert.match(html, /Next:<\/span> 3\. Link a map/);
  assert.doesNotMatch(html, /gc-guide-hint/, "step 3 has no note");
  assert.match(
    html,
    /data-focus-key="guide-next" data-mission-id="pm"\s+data-key="a" data-at="maps"><span>Pick a map…/
  );
  assert.equal((html.match(/data-action="skipGuideMap"/g) ?? []).length, 2);
  assert.doesNotMatch(html, /<details[^>]* open/);
  assert.doesNotMatch(html, /gc-primary/, "the guide never adds a filled button");
  assert.match(draw({ view: "campaign" }), /<details[^>]* open/);
  const all = paperMoon(
    { i: intel(), a: scene(1, { maps: ["Scene.m"], objectives: ["o1"], antagonists: [{ key: "n1" }] }), b: scene(2) },
    "active"
  );
  assert.match(draw({ missions: [all], view: "prep" }), /All six steps are done\./);
});
