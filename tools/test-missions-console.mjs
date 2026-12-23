/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** The new GC Console's frame: view registry, view choice, status strip, the one filled button, Find and the template
 * (docs/design/gc-console.md, 5.2, 6.11 and 8). */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createEnvironment } from "./lib/hbs-harness.mjs";
import {
  SHELL_VIEWS,
  consoleAction,
  consoleFact,
  consolePanels,
  consoleView,
  registerConsoleFact,
  registerConsoleActions,
  registerConsolePanel,
  registerConsoleView,
  resetConsoleRegistry
} from "../module/apps/gc/missions/console/registry.mjs";
import {
  findResults,
  findStatus,
  inPlay,
  missionFindEntries,
  numberedStoryScenes,
  prepMissionOf,
  primaryAction,
  sessionAge,
  sessionDay,
  settingState,
  shellView,
  statusStrip,
  storySceneShort,
  viewTitles
} from "../module/apps/gc/missions/console/shell-view.mjs";
import { deferWrite, flushWrites, writesWaiting } from "../module/apps/gc/missions/console/writes.mjs";
import { letterJump, reorderTarget } from "../module/apps/gc/missions/console/keys.mjs";
import { pressConsoleAction, registerConsoleKeybindings } from "../module/apps/gc/missions/console/console-keys.mjs";

const TEMPLATE = "systems/spycraft2/templates/apps/gc/missions/shell.hbs";
const HOUR = 3600000;

/** An invented mission: an Intel Phase, four planned story scenes (one played) and one extra. */
const coldLantern = (change = {}) => ({
  name: "Cold Lantern",
  state: "active",
  storyScenes: {
    i: { sort: 0, kind: "intel", title: "", played: { order: 1 } },
    a: { sort: 1, kind: "standard", title: "Rooftop meet", played: { order: 2 } },
    b: { sort: 2, kind: "dramatic", title: "Docks at night", played: null },
    c: { sort: 3, kind: "standard", title: "Cellar", played: null },
    d: { sort: 4, kind: "standard", title: "", played: null },
    x: { sort: 5, kind: "standard", title: "Back alley", extra: true, played: { order: 3 } }
  },
  ...change
});

test("the console has four views, in the plan's order", () => {
  assert.deepEqual(SHELL_VIEWS, ["campaign", "prep", "play", "wrapup"]);
  assert.deepEqual(Object.keys(viewTitles()), SHELL_VIEWS);
});

test("a view registers its template, context and actions; an unknown view or a taken action is refused", () => {
  resetConsoleRegistry();
  const play = registerConsoleView("play", {
    template: "systems/spycraft2/templates/apps/gc/missions/play.hbs",
    prepare: shell => ({ view: shell.view }),
    actions: { nextStoryScene: () => "next" }
  });
  assert.equal(consoleView("play"), play);
  assert.equal(consoleView("prep"), null);
  assert.equal(consoleAction("nextStoryScene")(), "next");
  assert.equal(consoleAction("missing"), null);
  assert.throws(() => registerConsoleView("combat", { template: "x.hbs" }), /no view "combat"/);
  assert.throws(() => registerConsoleView("prep", {}), /template path/);
  assert.throws(() => registerConsoleView("prep", { template: "x.hbs", prepare: 3 }), /prepare must be a function/);
  assert.throws(
    () => registerConsoleView("prep", { template: "x.hbs", actions: { nextStoryScene() {} } }),
    /already registered by view:play/
  );
  // The same view registered again (a hot reload) replaces its own actions without tripping over them.
  registerConsoleView("play", { template: "y.hbs", actions: { nextStoryScene: () => "again" } });
  assert.equal(consoleAction("nextStoryScene")(), "again");
  assert.deepEqual(consoleView("play").prepare(), {});
  resetConsoleRegistry();
});

test("a panel is drawn while its test holds, and a fact falls back when nobody registered it or it throws", () => {
  resetConsoleRegistry();
  registerConsolePanel("fight", { template: "fight.hbs", when: shell => !!shell.fight, actions: { nextTurn() {} } });
  const [panel] = consolePanels();
  assert.equal(panel.when({ fight: null }), false);
  assert.equal(panel.when({ fight: { started: true } }), true);
  assert.equal(typeof consoleAction("nextTurn"), "function");
  // Actions with no view of their own (dialogs) register under an owner, and share the one set of names.
  registerConsoleActions("start", { startMission: () => "start" });
  assert.equal(consoleAction("startMission")(), "start");
  assert.throws(() => registerConsoleActions("other", { startMission() {} }), /already registered by actions:start/);
  registerConsoleActions("start", { beginSession: () => "begin" });
  // A hook given as undefined keeps its default.
  const loose = registerConsolePanel("loose", { template: "x.hbs", prepare: undefined, when: undefined });
  assert.deepEqual(loose.prepare(), {});
  assert.equal(loose.when(), true);
  // The frame's own action names are not a view's to take: its handler would never be reached.
  assert.throws(() => registerConsoleActions("start", { shellFind() {} }), /the frame's own/);
  assert.equal(consoleAction("beginSession")(), "begin");
  // A story scene entry that holds nothing is not a planned story scene.
  assert.deepEqual(
    numberedStoryScenes({ storyScenes: { a: { sort: 1 }, gone: null } }).map(scene => scene.id),
    ["a"]
  );
  assert.equal(consoleAction("startMission"), null);
  assert.equal(consoleAction("beginSession")(), "begin");
  assert.equal(consoleFact("guide", "none"), "none");
  registerConsoleFact("guide", () => ({ shown: true, nextStep: 3 }));
  assert.deepEqual(consoleFact("guide"), { shown: true, nextStep: 3 });
  // What follows the fallback reaches the reader; a reader that takes nothing still answers.
  assert.deepEqual(consoleFact("guide", null, { missionId: "pm" }), { shown: true, nextStep: 3 });
  registerConsoleFact("guide", shell => ({ shown: true, nextStep: shell?.missionId === "pm" ? 6 : 2 }));
  assert.equal(consoleFact("guide", null, { missionId: "pm" }).nextStep, 6);
  assert.equal(consoleFact("guide").nextStep, 2);
  registerConsoleFact("guide", () => {
    throw new TypeError("not ready");
  });
  assert.equal(consoleFact("guide", "none"), "none");
  assert.throws(() => registerConsoleFact("guide", 4), TypeError);
  resetConsoleRegistry();
});

test("the setting's state reads records of any age; only Active and Ended are in play", () => {
  assert.equal(settingState(null), "none");
  assert.equal(settingState({}), "none");
  assert.equal(settingState({ state: "planned" }), "none");
  assert.equal(settingState({ active: true }), "active");
  assert.equal(settingState({ ended: true }), "ended");
  assert.equal(settingState({ state: "filed" }), "filed");
  assert.deepEqual(
    [{ state: "active" }, { state: "ended" }, { state: "filed" }, {}].map(record => inPlay(record)),
    [true, true, false, false]
  );
});

test("the console opens in Campaign, Play or Wrap-up by state, and keeps the GC's choice only for that state", () => {
  assert.equal(shellView("none"), "campaign");
  assert.equal(shellView("active"), "play");
  assert.equal(shellView("combat"), "play");
  assert.equal(shellView("ended"), "wrapup");
  const chosen = { view: "prep", state: "active", key: "m1" };
  assert.equal(shellView("active", chosen, "m1"), "prep");
  // After End, after File, in another mission, or with one of the old console's view names: the state's own view.
  assert.equal(shellView("ended", chosen, "m1"), "wrapup");
  assert.equal(shellView("none", chosen, "m1"), "campaign");
  assert.equal(shellView("active", chosen, "m2"), "play");
  assert.equal(shellView("active", { view: "wrap", state: "active", key: "m1" }, "m1"), "play");
});

test("planned story scenes are numbered by plan position; the Intel Phase and extra ones have no number", () => {
  const record = coldLantern();
  assert.deepEqual(
    numberedStoryScenes(record).map(scene => [scene.id, scene.number]),
    [
      ["a", 1],
      ["b", 2],
      ["c", 3],
      ["d", 4]
    ]
  );
  assert.deepEqual(storySceneShort(record, "b"), { title: "Docks at night", suffix: " (2)" });
  assert.deepEqual(storySceneShort(record, "i"), { title: "Intel Phase", suffix: "" });
  assert.deepEqual(storySceneShort(record, "x"), { title: "Extra: Back alley", suffix: "" });
  assert.deepEqual(storySceneShort(record, "d"), { title: "Untitled", suffix: " (4)" });
  assert.equal(storySceneShort(record, "gone"), null);
});

test("session days turn at 6 a.m. in the offset stored with the last Begin session", () => {
  const sixUtc = Date.UTC(1962, 9, 10, 6);
  assert.equal(sessionDay(sixUtc) - sessionDay(sixUtc - 1), 1);
  // 02:00 UTC is 21:00 the evening before at UTC-5: the same session day as that evening.
  const evening = Date.UTC(1962, 9, 10, 0),
    lateNight = Date.UTC(1962, 9, 10, 9),
    nextMorning = Date.UTC(1962, 9, 10, 12);
  assert.deepEqual(sessionAge({ startedAt: evening, startedOffset: -300 }, lateNight), { newDay: false, daysAgo: 0 });
  assert.deepEqual(sessionAge({ startedAt: evening, startedOffset: -300 }, nextMorning), { newDay: true, daysAgo: 1 });
  assert.deepEqual(sessionAge({ startedAt: evening }, evening + 6 * 24 * HOUR), { newDay: true, daysAgo: 6 });
  assert.deepEqual(sessionAge({}, evening), { newDay: true, daysAgo: null });
  // A clock set back never reads as a session in the future.
  assert.equal(sessionAge({ startedAt: evening }, evening - 48 * HOUR).daysAgo, 0);
});

test("the strip names the mission, its state, the story scene and the played count; the tooltip has the full line", () => {
  const strip = statusStrip({ record: coldLantern(), storySceneId: "b", dramatic: true, gcDice: 7, requests: 1 });
  assert.equal(strip.inPlay, true);
  assert.equal(strip.mission, "Cold Lantern");
  assert.equal(strip.chip, "ACTIVE");
  assert.deepEqual(strip.storyScene, { title: "Docks at night", suffix: " (2)" });
  assert.equal(strip.dramatic, true);
  assert.equal(strip.played, "1 of 4 played");
  assert.equal(strip.tooltip, "Cold Lantern ACTIVE · Docks at night (2) · DRAMATIC · 1 of 4 played");
  assert.deepEqual(
    strip.facts.map(fact => `${fact.label} ${fact.value}`),
    ["Requests 1"]
  );
  assert.equal(strip.facts.at(-1).warn, true);
});

test("the strip's second line: the round in a fight, no Requests at 0, the last session on a new session day", () => {
  const facts = input => statusStrip(input).facts.map(fact => `${fact.label} ${fact.value}`);
  assert.deepEqual(facts({ record: coldLantern(), gcDice: 5, round: 3 }), ["Round 3"]);
  // Open rolls: like Requests, hidden at 0; the fact opens the Open rolls summary.
  assert.deepEqual(facts({ record: coldLantern(), gcDice: 5, requests: 2, openRolls: 3 }), [
    "Requests 2",
    "Open rolls 3"
  ]);
  assert.deepEqual(facts({ record: coldLantern(), gcDice: 5, openRolls: 0 }), []);
  assert.equal(statusStrip({ openRolls: 1 }).facts.at(-1).action, "shellOpenRolls");
  assert.deepEqual(facts({ record: coldLantern(), session: { newDay: true, daysAgo: 6 } }), [
    "Last session 6 days ago"
  ]);
  assert.deepEqual(facts({ record: coldLantern(), session: { newDay: true, daysAgo: 1 } }), ["Last session 1 day ago"]);
  // No session ever, or an Ended mission: no Last session fact; GC dice lives in the top-pane stepper.
  assert.deepEqual(facts({ record: coldLantern(), session: { newDay: true, daysAgo: null } }), []);
  assert.deepEqual(
    facts({ record: coldLantern({ state: "ended" }), gcDice: 2, session: { newDay: true, daysAgo: 3 } }),
    []
  );
});

test("with nothing in play the strip names the next Planned mission, or says there are none", () => {
  assert.equal(statusStrip({}).empty, "No missions yet");
  assert.equal(
    statusStrip({ missions: 3, nextPlanned: { name: "Paper Moon" } }).empty,
    "No mission in play · next: Paper Moon"
  );
  assert.equal(statusStrip({ missions: 2 }).empty, "No mission in play");
  // A Filed mission still held by the setting is not in play.
  const filed = statusStrip({ record: coldLantern({ state: "filed" }), missions: 1 });
  assert.equal(filed.inPlay, false);
  assert.equal(filed.empty, "No mission in play");
});

test("one filled button per view: every row of the plan's table (8)", () => {
  const p = input => {
    const found = primaryAction({ missions: 2, anyStarted: true, firstPlannedId: "pm", ...input });
    return found ? (found.missionId ? `${found.action}:${found.missionId}` : found.action) : null;
  };
  // A fight comes first in any view.
  for (const view of SHELL_VIEWS) {
    assert.equal(p({ view, fight: { started: true, npcUnrolled: 2 } }), "nextTurn");
    assert.equal(p({ view, fight: { started: false, npcUnrolled: 2 } }), "groupInitiative");
    assert.equal(p({ view, fight: { started: false, npcUnrolled: 0 } }), "nextTurn");
  }
  // Campaign and Prep under the guide, steps 2 to 5, with nothing in play: none.
  for (const view of ["campaign", "prep"])
    for (const nextStep of [2, 3, 4, 5])
      assert.equal(p({ view, guide: { shown: true, nextStep }, prepMission: { id: "pm", state: "planned" } }), null);
  assert.equal(p({ view: "campaign", guide: { shown: true, nextStep: 6 } }), "startMission:pm");
  assert.equal(p({ view: "campaign", guide: { shown: false, nextStep: 3 } }), "startMission:pm");
  assert.equal(
    p({ view: "campaign", missions: 0, firstPlannedId: null, guide: { shown: true, nextStep: 1 } }),
    "newMission"
  );
  // Campaign.
  assert.equal(p({ view: "campaign", missions: 0, firstPlannedId: null }), "newMission");
  assert.equal(p({ view: "campaign", setting: "active" }), null);
  assert.equal(p({ view: "campaign", setting: "ended" }), null);
  assert.equal(p({ view: "campaign" }), "startMission:pm");
  assert.equal(p({ view: "campaign", setting: "filed" }), "startMission:pm");
  assert.equal(p({ view: "campaign", firstPlannedId: null }), null);
  // Prep.
  const first = { id: "pm", state: "planned" },
    other = { id: "sl", state: "planned" };
  assert.equal(p({ view: "prep", prepMission: first, setting: "active" }), null);
  assert.equal(p({ view: "prep", prepMission: first }), "startMission:pm");
  assert.equal(p({ view: "prep", prepMission: other }), null);
  assert.equal(p({ view: "prep", prepMission: { id: "cl", state: "active" }, setting: "active" }), null);
  assert.equal(p({ view: "prep", prepMission: { id: "old", state: "filed" } }), null);
  assert.equal(p({ view: "prep", prepMission: null }), null);
  // Play.
  assert.equal(p({ view: "play", anyStarted: false, newSessionDay: true }), null);
  assert.equal(p({ view: "play", setting: "ended", newSessionDay: true }), "goToWrapup");
  assert.equal(p({ view: "play", setting: "active", newSessionDay: true }), "beginSession");
  assert.equal(p({ view: "play", newSessionDay: true }), "beginSession");
  assert.equal(p({ view: "play", setting: "active" }), "nextStoryScene");
  assert.equal(p({ view: "play" }), null);
  // Wrap-up.
  assert.equal(p({ view: "wrapup" }), null);
  assert.equal(p({ view: "wrapup", setting: "active" }), "endMission");
  for (const setting of ["ended", "filed"]) {
    assert.equal(p({ view: "wrapup", setting, standingUnpaid: true }), "postXPReport");
    assert.equal(p({ view: "wrapup", setting, reportPosted: true, standingUnpaid: true }), "awardStanding");
  }
  assert.equal(p({ view: "wrapup", setting: "ended", reportPosted: true }), "fileMission");
  assert.equal(p({ view: "wrapup", setting: "filed", reportPosted: true }), null);
});

test("Find lists missions by name or code and other views' tools by their words; nothing typed lists nothing", () => {
  const entries = [
    ...missionFindEntries([
      { id: "pm", name: "Paper Moon", state: "planned", code: "PM" },
      { id: "cl", name: "Cold Lantern", state: "active", code: "CL" }
    ]),
    { label: "Seasons", words: "season campaign qualities", view: "campaign" }
  ];
  assert.deepEqual(findResults("", entries), []);
  assert.deepEqual(findResults("   ", entries), []);
  assert.deepEqual(
    findResults("paper", entries).map(entry => [entry.label, entry.view, entry.missionId]),
    [["Paper Moon (PLANNED)", "prep", "pm"]]
  );
  assert.equal(findResults("cl", entries)[0].missionId, "cl");
  assert.equal(findResults("QUALITIES season", entries)[0].label, "Seasons");
  assert.equal(findResults("mission", entries).length, 2);
  assert.equal(findResults("mission", entries, 1).length, 1);
  assert.equal(findStatus("", 0, 0), "");
  assert.equal(findStatus("x", 1, 0), "1 match");
  assert.equal(findStatus("x", 1, 2), "3 matches");
  assert.match(findStatus("x", 0, 0), /^Nothing in the console matches/);
});

test("a waiting write is replaced by a newer one, saved once, and awaited by a flush", async () => {
  const saved = [];
  deferWrite("row", async () => saved.push("old"), 10000);
  deferWrite("row", async () => saved.push("new"), 10000);
  deferWrite("other", async () => saved.push("other"), 10000);
  assert.equal(writesWaiting(), 2);
  await flushWrites("row");
  assert.deepEqual(saved, ["new"]);
  await flushWrites();
  assert.deepEqual(saved, ["new", "other"]);
  assert.equal(writesWaiting(), 0);
  await flushWrites();
  assert.deepEqual(saved, ["new", "other"]);
  // A write that fails is reported to the caller, and nothing is left waiting.
  deferWrite("bad", async () => {
    throw new RangeError("The lead GC did not answer.");
  });
  await assert.rejects(flushWrites(), /did not answer/);
  assert.equal(writesWaiting(), 0);
  // The saves below wait on a gate the test opens, and the test waits for what it checks to have happened. Nothing
  // is timed against the clock: a fixed sleep lost the race whenever a busy machine ran the 1 ms pause late.
  const gate = () => {
    let open;
    const wait = new Promise(resolve => (open = resolve));
    return { wait, open };
  };
  const turn = () => new Promise(resolve => setImmediate(resolve));
  // A save the pause already started is still awaited by a flush, so nothing acts on stale data.
  let done = false,
    flushed = false;
  const slow = { started: gate(), hold: gate() };
  deferWrite(
    "slow",
    async () => {
      slow.started.open();
      await slow.hold.wait;
      done = true;
    },
    1
  );
  await slow.started.wait;
  assert.equal(done, false);
  assert.equal(writesWaiting(), 1);
  let flush = flushWrites().then(() => (flushed = true));
  await turn();
  assert.equal(flushed, false);
  slow.hold.open();
  await flush;
  assert.equal(done, true);
  assert.equal(writesWaiting(), 0);
  // A save the pause started that fails tells its own failure, unless a flush joined it and tells it instead.
  const told = [];
  const failing = () => {
    const started = gate(),
      hold = gate();
    return {
      started,
      hold,
      write: async () => {
        started.open();
        await hold.wait;
        throw new RangeError("Not saved.");
      }
    };
  };
  const heard = gate();
  let bad = failing();
  deferWrite("alone", bad.write, 1, error => {
    told.push(error.message);
    heard.open();
  });
  await bad.started.wait;
  bad.hold.open();
  await heard.wait;
  assert.deepEqual(told, ["Not saved."]);
  assert.equal(writesWaiting(), 0);
  bad = failing();
  deferWrite("joined", bad.write, 1, error => told.push(error.message));
  await bad.started.wait;
  flush = flushWrites();
  bad.hold.open();
  await assert.rejects(flush, /Not saved/);
  await turn();
  assert.deepEqual(told, ["Not saved."]);
  // Two saves of one key never overlap: the newer one starts when the older has settled, so it is the one kept.
  const order = [];
  const older = { started: gate(), hold: gate() };
  deferWrite(
    "same",
    async () => {
      order.push("old:start");
      older.started.open();
      await older.hold.wait;
      order.push("old:end");
    },
    1
  );
  await older.started.wait;
  deferWrite(
    "same",
    async () => {
      order.push("new:start");
      await turn();
      order.push("new:end");
    },
    10000
  );
  flush = flushWrites();
  await turn();
  assert.deepEqual(order, ["old:start"]);
  older.hold.open();
  await flush;
  assert.deepEqual(order, ["old:start", "old:end", "new:start", "new:end"]);
  // The checks from here on set two timers in one turn and rely only on the shorter one firing first.
  const save = (name, ms) => async () => {
    order.push(`${name}:start`);
    await new Promise(resolve => setTimeout(resolve, ms));
    order.push(`${name}:end`);
  };
  // A choice made while a flush waits on a slow save is saved by that same flush.
  order.length = 0;
  deferWrite("late", save("first", 30), 10000);
  const flushing = flushWrites();
  await new Promise(resolve => setTimeout(resolve, 5));
  deferWrite("late", save("second", 1), 10000);
  await flushing;
  assert.deepEqual(order, ["first:start", "first:end", "second:start", "second:end"]);
  // Two rows waiting are saved one after the other: both write the same mission.
  order.length = 0;
  deferWrite("rowA", save("a", 20), 10000);
  deferWrite("rowB", save("b", 1), 10000);
  await flushWrites();
  assert.deepEqual(order, ["a:start", "a:end", "b:start", "b:end"]);
  // A write of another key that starts and fails while the flush still waits on a slow one stops that flush, and
  // is told once: by the flush, not by its own failure callback.
  const lateTold = [];
  deferWrite("slowKey", save("slowOne", 40), 10000);
  const both = flushWrites();
  deferWrite(
    "quickKey",
    async () => {
      throw new RangeError("Quick one not saved");
    },
    5,
    error => lateTold.push(error.message)
  );
  await assert.rejects(both, /Quick one not saved/);
  assert.deepEqual(lateTold, []);
  assert.equal(writesWaiting(), 0);
  assert.equal(writesWaiting(), 0);
  // Left alone, a write saves itself after its pause.
  deferWrite("soon", async () => saved.push("soon"), 5);
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(saved.at(-1), "soon");
});

const tabs = view => SHELL_VIEWS.map(id => ({ id, label: viewTitles()[id], selected: id === view }));
const render = context =>
  createEnvironment().render(TEMPLATE, {
    uid: "gc",
    view: "play",
    tabs: tabs("play"),
    viewTitle: "Play",
    viewEmpty: "Nothing here yet.",
    search: { open: false, query: "" },
    t: { findButton: "Find", dramatic: "DRAMATIC" },
    ...context
  });

test("the frame is a status strip, a tablist with one chosen tab and one Tab stop, Find and the view's panel", () => {
  const strip = statusStrip({ record: coldLantern(), storySceneId: "b", dramatic: true, gcDice: 7 });
  const html = render({ strip, viewHtml: '<p class="mine">view</p>' });
  assert.equal((html.match(/role="tab"/g) ?? []).length, 4);
  assert.equal((html.match(/aria-selected="true"/g) ?? []).length, 1);
  assert.equal((html.match(/role="tab"[^>]*tabindex="0"/g) ?? []).length, 1);
  assert.match(html, /id="gc-tab-play"[^>]*aria-selected="true"/);
  assert.match(html, /role="tabpanel" aria-labelledby="gc-tab-play"/);
  assert.match(html, /<p class="mine">view<\/p>/);
  assert.doesNotMatch(html, /gc-view-empty/);
  // The mission opens Prep and the story scene opens Play.
  assert.match(html, /gc-strip-mission"\s+data-action="shellView" data-view="prep"/);
  assert.match(html, /gc-strip-scene"\s+data-action="shellView" data-view="play"/);
  assert.match(html, /data-state="active">ACTIVE</);
  assert.match(html, /data-state="dramatic">DRAMATIC</);
  assert.match(html, /class="gc-find" id="gc-find" hidden/);
  // In the window Find sits in the tab row; the strip has no tools.
  assert.doesNotMatch(html, /gc-strip-tools/);
  assert.equal((html.match(/gc-find-toggle/g) ?? []).length, 1);
});

test("with no view registered the panel says so; with nothing in play the strip has no links", () => {
  const html = render({ strip: statusStrip({ missions: 0 }), view: "campaign", tabs: tabs("campaign") });
  assert.match(html, /gc-view-empty">Nothing here yet\./);
  assert.match(html, /gc-strip-empty">No missions yet</);
  assert.doesNotMatch(html, /gc-strip-link/);
});

test("in the sidebar tab Find moves to the strip's second line, beside the link to the window", () => {
  const html = render({ strip: statusStrip({ missions: 0 }), narrow: true });
  assert.match(html, /gc-shell gc-narrow/);
  assert.match(html, /gc-strip-tools[\s\S]*gc-find-toggle[\s\S]*data-action="consoleWindow"[\s\S]*role="tablist"/);
  assert.equal((html.match(/gc-find-toggle/g) ?? []).length, 1);
});

test("the frame's text comes from the source, so no language file changes while the plan is built", () => {
  assert.doesNotMatch(
    readFileSync(new URL("../templates/apps/gc/missions/shell.hbs", import.meta.url), "utf8"),
    /localize/
  );
});

test("the top pane renders the GC dice stepper, merged clock button, glossary help and 4 moved table actions", () => {
  const html = render({
    topWidgets: {
      dice: {
        current: true,
        value: 0,
        canSub: false,
        canAdd: true,
        canSpend: false,
        noSessionHint: "Begin a session before changing GC action dice",
        noDiceHint: "No GC action dice left"
      },
      agents: [{ id: "a1", name: "Latch" }],
      clock: { date: "Mon 1 Oct 1962", time: "14:30" },
      clockSteps: [{ label: "R>", seconds: 6, tip: "Advance 1 round (6 seconds; Alt+R)", keys: "Alt+R" }]
    },
    t: {
      findButton: "Find",
      dramatic: "DRAMATIC",
      topWidgetsLabel: "Table controls",
      gcDiceLabel: "GC dice",
      gcDiceGlossary: "GC action dice: The GC's own pool of action dice for NPCs.",
      subDieHint: "Remove 1 GC action die",
      addDieHint: "Add 1 GC action die",
      manageDiceHint: "Manage or set up GC action dice",
      spendDice: "Spend",
      spendDiceHint: "Spend GC action dice (Alt+D)",
      awardLabel: "Award die",
      awardHint: "Choose an agent",
      clockGroupLabel: "Game clock and timers",
      editDateHint: "Set the game date and time",
      timers: "Timers",
      timersHint: "Open timers",
      quickActionsLabel: "Quick table actions",
      ask: "Ask for a check",
      askHint: "Ask players",
      directed: "Directed check",
      directedHint: "Start a directed check",
      addNpc: "Add NPC to map",
      addNpcHint: "Place NPC",
      recordInfraction: "Record exposure infraction",
      recordInfractionHint: "Record exposure"
    }
  });
  assert.match(html, /role="region" aria-label="Table controls"/);
  assert.match(html, /class="gc-help" tabindex="0" role="note"/);
  assert.match(
    html,
    /data-action="shellDiceStep" data-delta="-1"[\s\S]*?aria-disabled="true"[\s\S]*?No GC action dice left/
  );
  assert.match(html, /data-action="shellAwardDie"[\s\S]*?aria-expanded="false"[\s\S]*?>Award die ▾</);
  assert.equal((html.match(/data-action="shellClockDate"/g) ?? []).length, 1);
  assert.match(html, /data-action="shellClockStep" data-seconds="6"[\s\S]*?aria-keyshortcuts="Alt\+R"/);
  assert.match(html, /class="gc-top-row gc-top-actions" role="group" aria-label="Quick table actions"/);
  for (const action of ["requestCheck", "directedCheck", "addNpcToScene", "recordInfraction"])
    assert.match(html, new RegExp(`data-action="${action}"`));
  assert.match(html, /data-action="addNpcToScene" data-focus-key="top-add-npc"/);
});

test("a reorder stops at the ends, and a letter jumps to the next row by name, wrapping round", () => {
  assert.equal(reorderTarget(0, -1, 5), null);
  assert.equal(reorderTarget(4, 1, 5), null);
  assert.equal(reorderTarget(2, -1, 5), 1);
  assert.equal(reorderTarget(2, 1, 5), 3);
  const names = ["Rooftop meet", "Docks at night", "Cellar", " depot"];
  assert.equal(letterJump(names, 0, "d"), 1);
  assert.equal(letterJump(names, 1, "D"), 3);
  assert.equal(letterJump(names, 3, "d"), 1);
  assert.equal(letterJump(names, 0, "r"), 0);
  assert.equal(letterJump(names, 0, "z"), -1);
});

test("the console's shortcuts: Alt+Shift+N and four unbound view keys, GC only", () => {
  const before = { game: globalThis.game, ui: globalThis.ui };
  const made = [];
  globalThis.game = {
    user: { isGM: true },
    keybindings: { register: (scope, id, config) => made.push({ scope, id, ...config }) }
  };
  try {
    assert.deepEqual(registerConsoleKeybindings(), [
      "nextStoryScene",
      "consoleCampaign",
      "consolePrep",
      "consolePlay",
      "consoleWrapup",
      "gcRequestCheck",
      "gcAdvanceRound",
      "gcCloseOpenRolls"
    ]);
    assert.ok(made.every(binding => binding.scope === "spycraft2" && binding.restricted === true));
    assert.deepEqual(made[0].editable, [{ key: "KeyN", modifiers: ["Alt", "Shift"] }]);
    assert.ok(made.slice(1, 5).every(binding => binding.editable.length === 0));
    assert.ok(made.every(binding => /^SPYCRAFT\.Text\./.test(binding.name) && /^SPYCRAFT\.Text\./.test(binding.hint)));
    // The key presses the registered action through the console in use, and does nothing for a player.
    resetConsoleRegistry();
    const ran = [];
    globalThis.ui = { gc: { runAction: handler => ran.push(handler()) } };
    assert.equal(made[0].onDown(), false, "no action registered yet");
    registerConsoleView("play", { template: "play.hbs", actions: { nextStoryScene: () => "next" } });
    assert.equal(made[0].onDown(), true);
    assert.deepEqual(ran, ["next"]);
    globalThis.game.user.isGM = false;
    assert.equal(pressConsoleAction("nextStoryScene"), false);
    assert.equal(ran.length, 1);
  } finally {
    resetConsoleRegistry();
    globalThis.game = before.game;
    globalThis.ui = before.ui;
  }
});

test("Prep shows the mission opened, else the one in play, else the first Planned", () => {
  const missions = [
    { id: "a", state: "filed" },
    { id: "b", state: "active" },
    { id: "c", state: "planned" },
    { id: "d", state: "planned" }
  ];
  assert.equal(prepMissionOf(missions, "d", "b").id, "d");
  assert.equal(prepMissionOf(missions, "gone", "b").id, "b");
  assert.equal(prepMissionOf(missions, null, null).id, "c");
  assert.equal(prepMissionOf([{ id: "a", state: "filed" }]), null);
  assert.equal(prepMissionOf([]), null);
});

test("a registration that fails leaves the owner's earlier actions in place", () => {
  resetConsoleRegistry();
  registerConsoleActions("one", { alpha: () => "a" });
  registerConsoleActions("two", { beta: () => "b" });
  assert.throws(() => registerConsoleActions("one", { gamma: () => "c", beta: () => "x" }), RangeError);
  assert.equal(consoleAction("alpha")(), "a");
  assert.equal(consoleAction("gamma"), null);
  registerConsoleActions("one", { alpha: () => "a2" });
  assert.equal(consoleAction("alpha")(), "a2");
  resetConsoleRegistry();
});

test("a step that is not undone: a plain or held Enter never confirms, Ctrl+Enter and ⌘+Enter press the confirming button", async () => {
  const { wireConsoleDialog, confirmKeyLabel } = await import("../module/apps/gc/missions/console/dialog.mjs");
  assert.equal(confirmKeyLabel("MacIntel"), "⌘+Enter");
  assert.equal(confirmKeyLabel("Win32"), "Ctrl+Enter");
  // The least of a dialog the rule touches: a footer with a default Cancel before the confirming button.
  const pressed = [],
    listeners = {},
    line = { textContent: "" },
    button = name => ({ click: () => pressed.push(name) }),
    found = {
      '.form-footer button[data-action="ok"]': button("ok"),
      ".form-footer button.default": button("cancel"),
      ".gc-dialog-status": line
    },
    element = {
      dataset: {},
      classList: { add() {} },
      ownerDocument: { defaultView: { requestAnimationFrame: fill => fill() } },
      addEventListener: (type, listener) => void (listeners[type] = listener),
      querySelector: selector => found[selector] ?? null
    };
  wireConsoleDialog(element, { hint: "Press Ctrl+Enter to start." });
  const press = (change = {}) => {
    const event = {
      key: "Enter",
      target: { closest: () => null, tagName: "INPUT" },
      stopped: false,
      preventDefault() {
        this.stopped = true;
      },
      stopPropagation() {},
      ...change
    };
    listeners.keydown(event);
    return event.stopped;
  };
  assert.equal(press(), true);
  assert.equal(line.textContent, "Press Ctrl+Enter to start.");
  assert.deepEqual(pressed, []);
  // An Enter held since before the dialog opened is swallowed and says nothing.
  line.textContent = "";
  assert.equal(press({ repeat: true }), true);
  assert.equal(line.textContent, "");
  // A button, and a textarea's new line, keep their own Enter.
  assert.equal(press({ target: { closest: () => ({}), tagName: "BUTTON" } }), false);
  assert.equal(press({ target: { closest: () => null, tagName: "TEXTAREA" } }), false);
  assert.deepEqual(pressed, []);
  press({ ctrlKey: true });
  press({ metaKey: true });
  assert.deepEqual(pressed, ["ok", "ok"]);
  // A submit that names no button (Enter in a field, by the browser) is held back; a pressed button's is not.
  const submit = submitter => {
    const event = { submitter, held: false, preventDefault: () => (event.held = true), stopImmediatePropagation() {} };
    listeners.submit(event);
    return event.held;
  };
  assert.equal(submit(null), true);
  assert.equal(submit({}), false);
});

test("renderGCConsole redraws ui.gc even when game.spycraft2.gc.console is null, and handles popout-only without double render", async () => {
  const before = { game: globalThis.game, ui: globalThis.ui, foundry: globalThis.foundry };
  globalThis.foundry ??= {
    applications: { api: { HandlebarsApplicationMixin: B => B }, sidebar: { AbstractSidebarTab: class {} } }
  };
  try {
    const { renderGCConsole } = await import("../module/apps/gc/console.mjs");
    const calls = [];
    const popout = { rendered: true, render: force => calls.push(["popout", force]) };
    const primary = { rendered: true, popout, render: force => calls.push(["primary", force]) };
    globalThis.game = { spycraft2: { gc: { console: null } } };
    globalThis.ui = { gc: primary };
    renderGCConsole();
    assert.deepEqual(calls, [["primary", false]]);

    calls.length = 0;
    primary.rendered = false;
    renderGCConsole();
    assert.deepEqual(calls, [["popout", false]]);

    calls.length = 0;
    const saved = { render: force => calls.push(["saved", force]) };
    globalThis.game = { spycraft2: { gc: { console: saved } } };
    renderGCConsole();
    assert.deepEqual(calls, [
      ["popout", false],
      ["saved", false]
    ]);
  } finally {
    globalThis.game = before.game;
    globalThis.ui = before.ui;
    globalThis.foundry = before.foundry;
  }
});
