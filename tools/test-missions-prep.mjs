/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** The Prep view and the story-scene plan's operations (docs/design/gc-console.md, 4.3, 6.3 and 6.4). */
import test from "node:test";
import assert from "node:assert/strict";
import { createEnvironment } from "./lib/hbs-harness.mjs";
import { registerMissionOp } from "../module/apps/gc/missions/ops-core.mjs";
import {
  checkedMissionRecord,
  completeMissionRecord,
  defaultMissionRecord,
  defaultStoryScene
} from "../module/apps/gc/missions/record.mjs";
import { missionReadiness, storySceneXP } from "../module/apps/gc/missions/readiness.mjs";
import { PLAN_OPS, TITLE_MAX, plannedIds } from "../module/apps/gc/missions/console/prep/plan.mjs";
import {
  fixButton,
  missionPicker,
  prepBanner,
  prepDate,
  prepFacts,
  prepMissionId,
  prepModel,
  readinessBlock,
  seasonLine,
  startButton,
  storySceneRows,
  storyScenesSummary
} from "../module/apps/gc/missions/console/prep/prep-view.mjs";

const TEMPLATE = "systems/spycraft2/templates/apps/gc/missions/prep/prep.hbs";

const scene = (sort, kind, title, change = {}) => ({ ...defaultStoryScene(kind), sort, title, ...change });
/** An invented mission: an Intel Phase and four planned story scenes, with two objectives, an NPC and an alarm. */
const paperMoon = (change = {}) => ({
  ...defaultMissionRecord(),
  name: "Paper Moon",
  code: "PM",
  caliber: 2,
  team: ["a1", "a2"],
  date: { year: 1962, month: 10, day: null, hour: null },
  objectives: [
    { id: "o1", name: "Photograph the ledger", grade: 3, critical: true },
    { id: "o2", name: "Leave unseen", grade: 2 }
  ],
  antagonists: [
    { id: "n1", name: "Dr. Kray", type: "special", full: true },
    { id: "n2", name: "Gate guard", type: "standard", xp: 40 }
  ],
  security: [{ id: "alarm", key: "s1", name: "Alarm grid", xp: 50 }],
  scriptedEvents: [{ key: "e1", name: "Phone line cut" }],
  storyScenes: {
    i: scene(0, "intel", "Control's office", { maps: ["m0"], handouts: ["h1", "h2"] }),
    a: scene(1, "standard", "Embassy reception", {
      maps: ["m1"],
      objectives: ["o1", "o2"],
      antagonists: [{ key: "n1", place: 1, mayTurnUp: false }]
    }),
    b: scene(2, "dramatic", "The cipher room", { maps: ["m2"], objectives: ["o1"] }),
    c: scene(3, "standard", "Train to Linz", { objectives: ["o2"], leadsTo: ["d"] }),
    d: scene(4, "standard", "Border crossing", { maps: ["m3"], antagonists: [{ key: "n2", place: 4 }] })
  },
  ...change
});
const current = (record = paperMoon(), extra = {}) => ({
  journalId: "pm",
  inPlay: false,
  record,
  sceneState: {},
  ...extra
});
const apply = (name, args, now = current()) => PLAN_OPS[name].apply(now, args);
/** The record after an operation, as the write path would leave it. */
const after = (name, args, now = current()) => ({ ...now.record, ...apply(name, args, now).record });
const titles = record => plannedIds(record).map(id => record.storyScenes[id].title);
const refused = pattern => error => error.name === "Refusal" && pattern.test(error.message);

test("every plan operation registers with the write path and leaves a record that passes validation", () => {
  const into = new Map();
  for (const [name, definition] of Object.entries(PLAN_OPS)) registerMissionOp(name, definition, { into });
  assert.deepEqual([...into.keys()].sort(), [
    "addStoryScene",
    "claimNotesPage",
    "clearDate",
    "listInStoryScene",
    "moveStoryScene",
    "removeStoryScene",
    "restoreStoryScene",
    "setBaseXpOverride",
    "setOwnYear",
    "updateStoryScene"
  ]);
  const samples = [
    ["addStoryScene", { id: "e", title: "Safe house" }],
    ["updateStoryScene", { id: "a", changes: { title: "Gala", kind: "dramatic", style: "montage", ownYear: 1955 } }],
    ["claimNotesPage", { id: "a", pageId: "p1" }],
    ["moveStoryScene", { id: "d", to: 0 }],
    ["removeStoryScene", { id: "c" }],
    ["listInStoryScene", { id: "d", list: "complications", key: "s1" }],
    ["setOwnYear", { year: 1955 }],
    ["clearDate", {}],
    ["setBaseXpOverride", { value: 1200 }]
  ];
  for (const [name, args] of samples) {
    const record = after(name, args);
    assert.deepEqual(checkedMissionRecord(completeMissionRecord(record)).problems, [], name);
  }
  for (const name of Object.keys(PLAN_OPS))
    assert.throws(() => apply(name, { id: "a" }, { record: null }), refused(/journal is gone/), name);
});

test("a new story scene goes to the end of the plan; an Intel Phase goes first and there is only one", () => {
  const added = after("addStoryScene", { id: "e", title: "  Safe   house  " });
  assert.deepEqual(titles(added), [
    "Embassy reception",
    "The cipher room",
    "Train to Linz",
    "Border crossing",
    "Safe house"
  ]);
  assert.equal(added.storyScenes.e.sort, 5);
  assert.equal(added.storyScenes.e.kind, "standard");
  assert.equal(added.storyScenes.e.played, null);
  assert.equal(apply("addStoryScene", { id: "e" }).result.id, "e");
  assert.equal(after("addStoryScene", { id: "e", title: "x".repeat(200) }).storyScenes.e.title.length, TITLE_MAX);
  assert.throws(() => apply("addStoryScene", { id: "a", title: "Again" }), refused(/already in the plan/));
  // A second Intel Phase is the GC's to add: Readiness notes it, nothing refuses it (v18 19.1).
  const second = after("addStoryScene", { id: "x", kind: "intel" });
  assert.deepEqual([second.storyScenes.x.kind, second.storyScenes.x.sort], ["intel", 0]);
  // Readiness says so, and an Intel Phase removed then put back beside another is not refused either.
  assert.ok(missionReadiness(second).notes.some(note => /2 Intel Phases: a mission has one/.test(note.text)));
  const gone = apply("removeStoryScene", { id: "x" }, current(second));
  const twice = {
    ...second,
    ...gone.record,
    storyScenes: { ...gone.record.storyScenes, y: { ...second.storyScenes.x } }
  };
  assert.equal(after("restoreStoryScene", gone.result, current(twice)).storyScenes.x.kind, "intel");
  assert.throws(() => apply("addStoryScene", { id: "Actor.x" }), TypeError);
  assert.throws(() => apply("addStoryScene", { id: "x", kind: "epilogue" }), RangeError);

  const { i, ...rest } = paperMoon().storyScenes;
  const withIntel = after("addStoryScene", { id: "k", kind: "intel" }, current(paperMoon({ storyScenes: rest })));
  assert.equal(withIntel.storyScenes.k.sort, 0);
  assert.deepEqual(
    Object.values(withIntel.storyScenes)
      .map(entry => entry.sort)
      .sort(),
    [0, 1, 2, 3, 4]
  );
  assert.equal(i.kind, "intel");
});

test("an extra story scene made in play stays after the planned ones", () => {
  const record = paperMoon();
  record.storyScenes.x = scene(5, "standard", "Back alley", { extra: true, played: { order: 2, rows: {} } });
  const added = after("addStoryScene", { id: "e", title: "Safe house" }, current(record));
  assert.equal(added.storyScenes.e.sort, 5);
  assert.equal(added.storyScenes.x.sort, 6);
  assert.throws(() => apply("moveStoryScene", { id: "x", to: 0 }, current(record)), refused(/extra story scene/));
});

test("a story scene's title, kind, style, own year and notes page are set one field at a time", () => {
  const record = after("updateStoryScene", { id: "a", changes: { kind: "dramatic" } });
  assert.equal(record.storyScenes.a.kind, "dramatic");
  assert.equal(record.storyScenes.a.title, "Embassy reception");
  assert.deepEqual(record.storyScenes.a.objectives, ["o1", "o2"]);
  assert.equal(after("updateStoryScene", { id: "b", changes: { kind: "standard" } }).storyScenes.b.kind, "standard");
  assert.equal(after("updateStoryScene", { id: "a", changes: { ownYear: "1955" } }).storyScenes.a.ownYear, 1955);
  assert.equal(after("updateStoryScene", { id: "a", changes: { ownYear: "" } }).storyScenes.a.ownYear, null);
  assert.equal(after("updateStoryScene", { id: "a", changes: { ownYear: "   " } }).storyScenes.a.ownYear, null);
  assert.equal(after("updateStoryScene", { id: "a", changes: { style: "" } }).storyScenes.a.style, null);
  assert.equal(after("updateStoryScene", { id: "i", changes: { notesPageId: "p1" } }).storyScenes.i.notesPageId, "p1");
  assert.throws(() => apply("updateStoryScene", { id: "i", changes: { kind: "dramatic" } }), refused(/Intel Phase/));
  assert.throws(() => apply("updateStoryScene", { id: "a", changes: { kind: "intel" } }), RangeError);
  assert.throws(() => apply("updateStoryScene", { id: "a", changes: { played: {} } }), RangeError);
  assert.throws(() => apply("updateStoryScene", { id: "a", changes: { ownYear: 19.5 } }), refused(/whole number/));
  assert.throws(() => apply("updateStoryScene", { id: "zz", changes: {} }), refused(/no longer in the plan/));
});

test("moving a story scene renumbers the planned ones and leaves the Intel Phase first", () => {
  const up = apply("moveStoryScene", { id: "d", to: 0 });
  const record = { ...paperMoon(), ...up.record };
  assert.deepEqual(titles(record), ["Border crossing", "Embassy reception", "The cipher room", "Train to Linz"]);
  assert.deepEqual(up.result, { to: 0, of: 4 });
  assert.equal(record.storyScenes.i.sort, 0);
  assert.deepEqual(
    plannedIds(record).map(id => record.storyScenes[id].sort),
    [1, 2, 3, 4]
  );
  assert.deepEqual(titles(after("moveStoryScene", { id: "a", to: 99 })).at(-1), "Embassy reception");
  assert.deepEqual(titles(after("moveStoryScene", { id: "b", to: -3 }))[0], "The cipher room");
  assert.throws(() => apply("moveStoryScene", { id: "i", to: 2 }), refused(/stays first/));
});

test("a removed story scene comes back where it was, with the links that led to it", () => {
  const removal = apply("removeStoryScene", { id: "d" });
  const record = { ...paperMoon(), ...removal.record };
  assert.deepEqual(titles(record), ["Embassy reception", "The cipher room", "Train to Linz"]);
  assert.deepEqual(record.storyScenes.c.leadsTo, []);
  assert.deepEqual(removal.result.leadsFrom, [{ id: "c", at: 0 }]);
  assert.equal(removal.result.scene.title, "Border crossing");

  const middle = apply("removeStoryScene", { id: "b" });
  const without = { ...paperMoon(), ...middle.record };
  assert.deepEqual(
    plannedIds(without).map(id => without.storyScenes[id].sort),
    [1, 2, 3]
  );
  const back = after("restoreStoryScene", middle.result, current(without));
  assert.deepEqual(titles(back), titles(paperMoon()));
  assert.equal(back.storyScenes.b.kind, "dramatic");

  const restored = after("restoreStoryScene", removal.result, current(record));
  assert.deepEqual(titles(restored), titles(paperMoon()));
  assert.deepEqual(restored.storyScenes.c.leadsTo, ["d"]);
  assert.throws(() => apply("restoreStoryScene", removal.result), refused(/already back/));

  // A link goes back to its own place among the others.
  const linked = paperMoon();
  linked.storyScenes.a.leadsTo = ["b", "c"];
  const cut = apply("removeStoryScene", { id: "b" }, current(linked));
  assert.deepEqual(cut.record.storyScenes.a.leadsTo, ["c"]);
  const mended = after("restoreStoryScene", cut.result, current({ ...linked, ...cut.record }));
  assert.deepEqual(mended.storyScenes.a.leadsTo, ["b", "c"]);

  // A row deleted between the removal and the Undo does not come back as a dangling listing.
  const embassy = apply("removeStoryScene", { id: "a" });
  const thinned = {
    ...paperMoon(),
    ...embassy.record,
    objectives: paperMoon().objectives.filter(row => row.id !== "o2"),
    antagonists: []
  };
  const reAdded = after("restoreStoryScene", embassy.result, current(thinned));
  assert.deepEqual(reAdded.storyScenes.a.objectives, ["o1"]);
  assert.deepEqual(reAdded.storyScenes.a.antagonists, []);
  assert.deepEqual(reAdded.storyScenes.a.maps, ["m1"]);

  // The Intel Phase may be removed (4.3) and put back.
  const noIntel = apply("removeStoryScene", { id: "i" });
  assert.equal(noIntel.record.storyScenes.i, undefined);
  assert.equal(
    after("restoreStoryScene", noIntel.result, current({ ...paperMoon(), ...noIntel.record })).storyScenes.i.sort,
    0
  );
});

test("Undo of an antagonist taken off the story scene being played puts its faced state back too", () => {
  const record = paperMoon({ state: "active" });
  record.storyScenes.a.played = { order: 1, counted: true, rows: { n1: "faced" } };
  const live = current(record, { inPlay: true, sceneState: { storySceneId: "a" } });
  const off = after("listInStoryScene", { id: "a", list: "antagonists", key: "n1", listed: false }, live);
  assert.equal(off.storyScenes.a.played.rows.n1, "notfaced");
  const again = current(off, { inPlay: true, sceneState: { storySceneId: "a" } });
  const back = after("listInStoryScene", { id: "a", list: "antagonists", key: "n1", place: 1, state: "faced" }, again);
  assert.equal(back.storyScenes.a.played.rows.n1, "faced");
  assert.deepEqual(
    back.storyScenes.a.antagonists.map(listing => listing.key),
    ["n1"]
  );
  // Nothing recorded before: the Undo leaves nothing recorded.
  const blank = after("listInStoryScene", { id: "a", list: "antagonists", key: "n1", state: null }, again);
  assert.equal("n1" in blank.storyScenes.a.played.rows, false);
});

test("two GCs creating a story scene's notes page: the first one recorded is the one both use", () => {
  const record = paperMoon();
  const first = after("claimNotesPage", { id: "a", pageId: "p1" }, current(record));
  assert.equal(first.storyScenes.a.notesPageId, "p1");
  const second = PLAN_OPS.claimNotesPage.apply(current(first), { id: "a", pageId: "p2" });
  assert.deepEqual(second.result, { pageId: "p1" });
  // A recorded page the caller found deleted is replaced.
  const again = PLAN_OPS.claimNotesPage.apply(current(first), { id: "a", pageId: "p3", gone: "p1" });
  assert.equal(again.result.pageId, "p3");
});

test("Undo puts a played state back only if nobody changed the row since the removal", () => {
  const record = paperMoon({ state: "active" });
  record.storyScenes.a.played = { order: 1, counted: true, rows: { n1: "faced" } };
  const live = extra => current(extra, { inPlay: true, sceneState: { storySceneId: "a" } });
  const off = after("listInStoryScene", { id: "a", list: "antagonists", key: "n1", listed: false }, live(record));
  const undo = { id: "a", list: "antagonists", key: "n1", place: 1, state: "faced", after: "notfaced", undo: true };
  // The removal itself answers with what the row had recorded before and after it.
  assert.deepEqual(
    apply("listInStoryScene", { id: "a", list: "antagonists", key: "n1", listed: false }, live(record)).result,
    { place: 1, mayTurnUp: false, state: "faced", after: "notfaced" }
  );
  // A removal of a row no longer listed answers nothing: there is nothing to put back.
  assert.equal(
    apply("listInStoryScene", { id: "a", list: "antagonists", key: "n1", listed: false }, live(off)).result,
    undefined
  );
  // Untouched since: the result comes back.
  assert.equal(after("listInStoryScene", undo, live(off)).storyScenes.a.played.rows.n1, "faced");
  // Another client pressed a result since: Undo lists the row again and keeps that newer result.
  const pressed = structuredClone(off);
  pressed.storyScenes.a.played.rows.n1 = "overcome";
  assert.equal(after("listInStoryScene", undo, live(pressed)).storyScenes.a.played.rows.n1, "overcome");
  // Another client listed it again since: Undo changes nothing it recorded.
  const relisted = after("listInStoryScene", { id: "a", list: "antagonists", key: "n1", place: 2 }, live(off));
  const twice = after("listInStoryScene", undo, live(relisted));
  assert.equal(twice.storyScenes.a.played.rows.n1, relisted.storyScenes.a.played.rows.n1);
  // ...and keeps that listing's count and "may turn up" as the other client left them.
  assert.deepEqual(twice.storyScenes.a.antagonists, relisted.storyScenes.a.antagonists);
  assert.equal(twice.storyScenes.a.antagonists[0].place, 2);
});

test("Undo in a story scene not yet played keeps a listing another GC made meanwhile", () => {
  const record = paperMoon();
  const off = after("listInStoryScene", { id: "a", list: "antagonists", key: "n1", listed: false }, current(record));
  const relisted = after(
    "listInStoryScene",
    { id: "a", list: "antagonists", key: "n1", place: 3, mayTurnUp: true },
    current(off)
  );
  const undone = after(
    "listInStoryScene",
    { id: "a", list: "antagonists", key: "n1", place: 1, mayTurnUp: false, undo: true },
    current(relisted)
  );
  assert.deepEqual(undone.storyScenes.a.antagonists, relisted.storyScenes.a.antagonists);
});

test("a map put back by Undo goes back to its own place, so the main map stays the main map", () => {
  const record = paperMoon();
  record.storyScenes.a.maps = ["m1", "m4"];
  const without = after("listInStoryScene", { id: "a", list: "maps", key: "m1", listed: false }, current(record));
  assert.deepEqual(without.storyScenes.a.maps, ["m4"]);
  const back = after("listInStoryScene", { id: "a", list: "maps", key: "m1", at: 0 }, current(without));
  assert.deepEqual(back.storyScenes.a.maps, ["m1", "m4"]);
  // With no place given, or one past the end, it goes last.
  assert.deepEqual(
    after("listInStoryScene", { id: "a", list: "maps", key: "m9", at: 99 }, current(record)).storyScenes.a.maps,
    ["m1", "m4", "m9"]
  );
});

test("a story scene that has been played is not removed: what it recorded counts toward XP", () => {
  const record = paperMoon({ state: "active" });
  record.storyScenes.a.played = { order: 1, counted: true, rows: { o1: "done" } };
  assert.throws(() => apply("removeStoryScene", { id: "a" }, current(record)), refused(/has been played/));
});

test("a story scene lists objectives, complications, events, maps, handouts and where it leads", () => {
  assert.deepEqual(after("listInStoryScene", { id: "d", list: "objectives", key: "o1" }).storyScenes.d.objectives, [
    "o1"
  ]);
  // Listing twice changes nothing; unlisting takes it out.
  assert.deepEqual(after("listInStoryScene", { id: "a", list: "objectives", key: "o1" }).storyScenes.a.objectives, [
    "o1",
    "o2"
  ]);
  assert.deepEqual(
    after("listInStoryScene", { id: "a", list: "objectives", key: "o1", listed: false }).storyScenes.a.objectives,
    ["o2"]
  );
  // A security row is listed by its key, not its catalog id (contract decision 1).
  assert.deepEqual(
    after("listInStoryScene", { id: "b", list: "complications", key: "s1" }).storyScenes.b.complications,
    ["s1"]
  );
  assert.throws(
    () => apply("listInStoryScene", { id: "b", list: "complications", key: "alarm" }),
    refused(/no longer in/)
  );
  assert.deepEqual(after("listInStoryScene", { id: "b", list: "events", key: "e1" }).storyScenes.b.events, ["e1"]);
  assert.deepEqual(after("listInStoryScene", { id: "c", list: "maps", key: "m9" }).storyScenes.c.maps, ["m9"]);
  assert.deepEqual(after("listInStoryScene", { id: "a", list: "maps", key: "m7" }).storyScenes.a.maps, ["m1", "m7"]);
  assert.deepEqual(
    after("listInStoryScene", { id: "i", list: "handouts", key: "h1", listed: false }).storyScenes.i.handouts,
    ["h2"]
  );
  assert.deepEqual(after("listInStoryScene", { id: "a", list: "leadsTo", key: "c" }).storyScenes.a.leadsTo, ["c"]);
  for (const key of ["a", "i", "zz"])
    assert.throws(() => apply("listInStoryScene", { id: "a", list: "leadsTo", key }), refused(/leads to another/));
  assert.throws(() => apply("listInStoryScene", { id: "a", list: "team", key: "a1" }), RangeError);
  assert.throws(() => apply("listInStoryScene", { id: "a", list: "maps" }), TypeError);
});

test("an NPC's listing keeps how many to place; 'may turn up' is for full and promoted NPCs only", () => {
  const listed = after("listInStoryScene", { id: "b", list: "antagonists", key: "n1", place: 2, mayTurnUp: true });
  assert.deepEqual(listed.storyScenes.b.antagonists, [{ key: "n1", place: 2, mayTurnUp: true }]);
  const guard = after("listInStoryScene", { id: "b", list: "antagonists", key: "n2", mayTurnUp: true });
  assert.deepEqual(guard.storyScenes.b.antagonists, [{ key: "n2", place: 1, mayTurnUp: false }]);
  // Listed again: the same row, with what was given changed and the rest kept.
  const again = after("listInStoryScene", { id: "d", list: "antagonists", key: "n2", place: 6 });
  assert.deepEqual(again.storyScenes.d.antagonists, [{ key: "n2", place: 6, mayTurnUp: false }]);
  const ticked = after("listInStoryScene", { id: "a", list: "antagonists", key: "n1", mayTurnUp: true });
  assert.deepEqual(ticked.storyScenes.a.antagonists, [{ key: "n1", place: 1, mayTurnUp: true }]);
  assert.deepEqual(
    after("listInStoryScene", { id: "a", list: "antagonists", key: "n1", listed: false }).storyScenes.a.antagonists,
    []
  );
  assert.throws(
    () => apply("listInStoryScene", { id: "a", list: "antagonists", key: "n9" }),
    refused(/no longer among/)
  );
});

test("in the story scene being played, listing also starts the row and unlisting asks what to count (4.3)", () => {
  const record = paperMoon({ state: "active" });
  record.storyScenes.a.played = { order: 1, counted: true, rows: {} };
  record.storyScenes.b.played = { order: 2, counted: true, ranDramatic: true, rows: {} };
  const live = current(record, { inPlay: true, sceneState: { storySceneId: "b" } });
  // Listing an objective sets it Open here, a complication Counted, in the same operation; an NPC starts Not faced.
  assert.equal(
    after("listInStoryScene", { id: "b", list: "objectives", key: "o2" }, live).storyScenes.b.played.rows.o2,
    "open"
  );
  assert.equal(
    after("listInStoryScene", { id: "b", list: "complications", key: "s1" }, live).storyScenes.b.played.rows.s1,
    "counted"
  );
  assert.deepEqual(
    after("listInStoryScene", { id: "b", list: "antagonists", key: "n1" }, live).storyScenes.b.played.rows,
    {}
  );
  assert.equal(
    after("listInStoryScene", { id: "b", list: "objectives", key: "o2" }, live).storyScenes.b.played.ranDramatic,
    true
  );
  // Unlisting a counted row: Keep counting writes its state down, Stop counting clears it.
  const kept = after(
    "listInStoryScene",
    { id: "b", list: "objectives", key: "o1", listed: false, keepCounting: true },
    live
  );
  assert.deepEqual(kept.storyScenes.b.objectives, []);
  assert.equal(kept.storyScenes.b.played.rows.o1, "open");
  // The same request arriving again, late, leaves the state written down alone.
  const again = after(
    "listInStoryScene",
    { id: "b", list: "objectives", key: "o1", listed: false },
    current(kept, { inPlay: true, sceneState: { storySceneId: "b" } })
  );
  assert.equal(again.storyScenes.b.played.rows.o1, "open");
  record.storyScenes.b.played.rows.o1 = "done";
  const stopped = after("listInStoryScene", { id: "b", list: "objectives", key: "o1", listed: false }, live);
  // Stop counting writes "not here" down, so a row no story scene lists does not fall back to its typed count.
  assert.equal(stopped.storyScenes.b.played.rows.o1, "nothere");
  const relisted = after(
    "listInStoryScene",
    { id: "b", list: "objectives", key: "o1" },
    current(stopped, { inPlay: true, sceneState: { storySceneId: "b" } })
  );
  assert.equal(relisted.storyScenes.b.played.rows.o1, "open");
  // A story scene played earlier keeps what it earned: a row put on counts nothing there, a row taken off keeps
  // the result it had by being listed.
  const earlier = after("listInStoryScene", { id: "a", list: "complications", key: "s1" }, live);
  assert.deepEqual(earlier.storyScenes.a.played.rows, { s1: "nothere" });
  const listedThen = structuredClone(record);
  listedThen.storyScenes.a.complications = ["s1"];
  const offNow = after(
    "listInStoryScene",
    { id: "a", list: "complications", key: "s1", listed: false },
    current(listedThen, { inPlay: true, sceneState: { storySceneId: "b" } })
  );
  assert.deepEqual(offNow.storyScenes.a.complications, []);
  assert.equal(offNow.storyScenes.a.played.rows.s1, "counted");
  const elsewhere = current(record, { inPlay: false, sceneState: { storySceneId: "b" } });
  assert.deepEqual(
    after("listInStoryScene", { id: "b", list: "objectives", key: "o2" }, elsewhere).storyScenes.b.played.rows,
    {
      o1: "done",
      o2: "nothere"
    }
  );
});

test("Readiness's answers to 'A flashback?' set the mission's own year or clear its date", () => {
  assert.deepEqual(apply("setOwnYear", { year: 1955 }).record, { ownYear: 1955 });
  assert.deepEqual(apply("setOwnYear", { year: null }).record, { ownYear: null });
  assert.deepEqual(apply("clearDate", {}).record, { date: null });
});

/* ---------------------------------------- The view ---------------------------------------- */

const missions = [
  { id: "cl", name: "Cold Lantern", state: "active", order: 0, code: "CL" },
  { id: "pm", name: "Paper Moon", state: "planned", order: 1, code: "PM" },
  { id: "sl", name: "Salt Line", state: "planned", order: 2, code: "SL" },
  { id: "sl2", name: "Salt Line", state: "planned", order: 3, code: "SL2" },
  { id: "go", name: "Glass Orchard", state: "filed", order: 4, code: "GO" }
];

test("Prep shows the mission last opened, else the one in play, else the first Planned one", () => {
  assert.equal(prepMissionId({ opened: "sl", inPlayId: "cl", missions }), "sl");
  assert.equal(prepMissionId({ opened: "gone", inPlayId: "cl", missions }), "cl");
  assert.equal(prepMissionId({ opened: null, inPlayId: null, missions }), "pm");
  assert.equal(prepMissionId({ missions: [missions[4]] }), null);
  assert.equal(prepMissionId(), null);
});

test("at most one banner line, by the mission's state", () => {
  const planned = { id: "pm", name: "Paper Moon", state: "planned" },
    inPlay = { id: "cl", name: "Cold Lantern" },
    filed = { id: "go", name: "Glass Orchard", state: "filed" };
  assert.equal(prepBanner({ mission: planned }), null);
  const other = prepBanner({ mission: planned, inPlay });
  assert.equal(other.text, "Cold Lantern is in play.");
  assert.deepEqual(other.buttons, [
    { action: "shellView", view: "prep", missionId: "cl", label: "Back to Cold Lantern" }
  ]);
  assert.match(
    prepBanner({ mission: { ...inPlay, state: "active" }, inPlay }).text,
    /^Being played: changes here also change At stake\.$/
  );
  const ended = prepBanner({ mission: { ...inPlay, state: "ended" }, inPlay });
  assert.equal(ended.text, "Ended: wrap-up in progress.");
  assert.deepEqual(
    ended.buttons.map(button => button.label),
    ["Go to Wrap-up"]
  );
  // Filed and still in the setting: the wording of contract decision 7, never "record".
  const still = prepBanner({ mission: filed, inSetting: true, canUndoFile: true });
  assert.equal(still.text, "Filed. Changes in Prep do not change XP or standing already paid.");
  assert.deepEqual(
    still.buttons.map(button => button.action),
    ["undoFile", "shellView"]
  );
  assert.deepEqual(
    prepBanner({ mission: filed, inSetting: true }).buttons.map(button => button.action),
    ["shellView"]
  );
  const settle = {
    text: "Gannet did not settle before Paper Moon started.",
    buttons: [{ action: "settleLate", label: "Settle Gannet late…" }]
  };
  assert.equal(prepBanner({ mission: filed, settle }).text, settle.text);
  assert.equal(
    prepBanner({ mission: filed, copy: { id: "sl2", name: "Salt Line", code: "SL2" } }).text,
    "Planned again as Salt Line (SL2)."
  );
  assert.equal(prepBanner({ mission: filed }), null);
  const deleted = prepBanner({ mission: filed, deleted: true, inSetting: true });
  assert.equal(deleted.text, "Glass Orchard's journal is in Deleted missions.");
  assert.deepEqual(deleted.buttons, [{ action: "restoreMission", key: "go", label: "Move it back" }]);
});

test("the mission picker groups In play, Planned and Filed, and tells two missions of one name apart by code", () => {
  const picker = missionPicker(missions, "sl2");
  assert.deepEqual(
    picker.map(group => group.label),
    ["In play", "Planned", "Filed"]
  );
  assert.deepEqual(
    picker[1].choices.map(choice => choice.name),
    ["Paper Moon", "Salt Line (SL)", "Salt Line (SL2)"]
  );
  assert.deepEqual(
    picker
      .flatMap(group => group.choices)
      .filter(choice => choice.selected)
      .map(choice => choice.id),
    ["sl2"]
  );
  assert.deepEqual(
    missionPicker([missions[1]], "pm").map(group => group.label),
    ["Planned"]
  ); // A mission moved to Deleted missions while shown stays the selected choice, under its own group.
  const gone = missionPicker([missions[1]], "go", { name: "Glass Orchard" });
  assert.deepEqual(
    gone.map(group => group.label),
    ["Planned", "Deleted"]
  );
  assert.deepEqual(gone[1].choices, [{ id: "go", name: "Glass Orchard", selected: true }]);
  assert.equal(gone[0].choices.filter(choice => choice.selected).length, 0);
});

test("the Start button names the mission and is filled only for the first Planned one with nothing in play", () => {
  const paper = { id: "pm", name: "Paper Moon", state: "planned" },
    salt = { id: "sl", name: "Salt Line", state: "planned" };
  const first = startButton({ mission: paper, firstPlanned: paper, filled: true });
  assert.equal(first.label, "Start Paper Moon…");
  assert.deepEqual([first.before, first.name, first.after], ["Start", "Paper Moon", "…"]);
  assert.equal(first.filled, true);
  const later = startButton({ mission: salt, firstPlanned: paper, filled: true });
  assert.equal(later.filled, false);
  assert.equal(later.tooltip, "Paper Moon is next in planned order");
  const waiting = startButton({
    mission: paper,
    firstPlanned: paper,
    inPlay: { id: "cl", name: "Cold Lantern" },
    filled: true
  });
  assert.equal(waiting.filled, false);
  assert.equal(waiting.tooltip, "Cold Lantern is still in play: wrap it up first");
  assert.equal(startButton({ mission: paper, firstPlanned: paper }).filled, false);
  assert.equal(startButton({ mission: { id: "cl", name: "Cold Lantern", state: "active" } }), null);
});

test("the four facts: Caliber as a Roman numeral, Threat Level, base XP and the average per story scene", () => {
  const record = paperMoon(),
    xp = storySceneXP(record, {});
  const facts = prepFacts({ record, missionId: "pm", xp, threatLevel: 3 });
  assert.deepEqual(
    facts.map(fact => fact.label),
    ["Caliber", "Threat Level", "Base XP", "Per story scene"]
  );
  const shown = facts => facts.map(fact => fact.valueButton?.shown ?? fact.value);
  assert.deepEqual(shown(facts), [
    "II",
    "3",
    xp.total.toLocaleString("en-US"),
    Math.round(xp.total / 4).toLocaleString("en-US")
  ]);
  assert.deepEqual(
    facts.map(fact => fact.action),
    ["editDetails", "editDetails", undefined, "prepXPBreakdown"]
  );
  assert.deepEqual(
    facts.slice(0, 2).map(fact => fact.field),
    ["caliber", "threat"]
  );
  assert.equal(facts[3].tooltip, "average; aim about 500, p.440. Opens the XP breakdown");
  // Base XP is a value button (v18 19.1): the rules' figure in its tooltip.
  assert.deepEqual((({ name, set, tooltip }) => ({ name, set, tooltip }))(facts[2].valueButton), {
    name: "baseXpOverride",
    set: false,
    tooltip: `By the rules: ${xp.total.toLocaleString("en-US")}`
  });
  const bare = prepFacts({ record: { ...defaultMissionRecord(), caliber: 0 }, missionId: "x" });
  assert.deepEqual(shown(bare), ["—", "—", "0", "—"]);
  const four = { total: 1375, scenes: [1, 2, 3, 4] };
  assert.equal(prepFacts({ record, missionId: "pm", xp: four })[2].valueButton.shown, "1,375");
  // The GC's own figure stands, says so, and the average follows it.
  const own = prepFacts({ record: { ...record, baseXpOverride: 1200 }, missionId: "pm", xp: four });
  assert.deepEqual(
    [own[2].label, own[2].valueButton.shown, own[2].valueButton.set, own[2].valueButton.tooltip, own[3].value],
    ["GC's base XP", "1,200", true, "By the rules: 1,375", "300"]
  );
  assert.deepEqual(after("setBaseXpOverride", { value: null }).baseXpOverride, null);
  assert.throws(() => apply("setBaseXpOverride", { value: -5 }), TypeError);
  // Only a number or typed digits: blank gives the rules' figure back, and 0 is a figure of its own.
  for (const value of [true, false, {}, [], "1.5", "abc", "0x10", "1e3", "+100", "-0", "-5", 1.5])
    assert.throws(() => apply("setBaseXpOverride", { value }), TypeError, String(value));
  assert.deepEqual(
    ["   ", "", undefined, " 800 ", 0, "0", -0].map(value => after("setBaseXpOverride", { value }).baseXpOverride),
    [null, null, null, 800, 0, 0, 0]
  );
  assert.ok(Object.is(after("setBaseXpOverride", { value: -0 }).baseXpOverride, 0));
  // An ended mission's settlement figures follow the GC's figure, so Wrap-up settles at it and shows the change.
  const ended = { ...paperMoon(), settlementFigures: { baseXP: 1, threatLevel: null, seen: { a1: true } } };
  const settled = after("setBaseXpOverride", { value: 900 }, current(ended));
  assert.deepEqual(
    [settled.baseXpOverride, settled.settlementFigures.baseXP, settled.settlementFigures.seen],
    [900, 900, {}]
  );
  // Cleared on an ended mission, the settlement figures go back to the rules' figure.
  const cleared = after("setBaseXpOverride", { value: null }, current({ ...ended, baseXpOverride: 900 }));
  assert.equal(cleared.baseXpOverride, null);
  assert.notEqual(cleared.settlementFigures.baseXP, 900);
  assert.deepEqual(cleared.settlementFigures.seen, {});
});

test("every Readiness note that names a place to fix it gets a button that goes there", () => {
  const bare = { ...defaultMissionRecord(), name: "", caliber: 0, seasonId: "gone" };
  const full = paperMoon({ seasonId: "gone" });
  full.storyScenes.d.maps = ["missing"];
  const world = { mapIds: ["m0", "m1", "m2"], actorUuids: [], briefingEmpty: true };
  full.antagonists[0].uuid = "Actor.gone";
  let seen = 0;
  for (const record of [bare, full])
    for (const note of missionReadiness(record, null, world).notes) {
      if (!note.fix) continue;
      seen += 1;
      const button = fixButton(note, { missionId: "pm", hasIntel: record === full });
      assert.ok(button?.action, `${note.id} has no fix button`);
      assert.equal(button.name, `Fix: ${note.text}`);
      assert.equal(button.key, "pm");
    }
  assert.ok(seen >= 10, `only ${seen} notes with a fix were checked`);
  const at = (fix, options) => fixButton({ text: "x", fix }, { missionId: "pm", ...options });
  assert.deepEqual(at({ at: "details", id: "team" }), {
    label: "Fix",
    name: "Fix: x",
    key: "pm",
    action: "editDetails",
    field: "team"
  });
  assert.equal(at({ at: "season", label: "Pick season" }).label, "Pick season");
  assert.equal(at({ at: "season" }).field, "season");
  assert.equal(at({ at: "storyScenes", id: "intel" }, { hasIntel: false }).action, "addIntelPhase");
  assert.equal(at({ at: "storyScenes", id: "intel" }, { hasIntel: true }).action, "focusStoryScenes");
  assert.equal(at({ at: "storyScenes" }).action, "focusStoryScenes");
  assert.deepEqual(
    [at({ at: "storyScene", id: "d" }).action, at({ at: "storyScene", id: "d" }).sceneId],
    ["openStoryScene", "d"]
  );
  assert.equal(at({ at: "briefing", id: "i", label: "Write it" }).spot, "briefing");
  assert.deepEqual([at({ at: "objectives" }).action, at({ at: "antagonists", id: "n1" }).row], ["prepSection", "n1"]);
  assert.equal(fixButton({ text: "x" }), null);
  assert.equal(at({ at: "somewhere" }), null);
});

test("Readiness is open while it has notes, and closed with the guide's line while the guide holds it", () => {
  const notes = [
    {
      id: "a",
      text: "Border crossing lists no objective: aim for 1 to 3 (p.423).",
      fix: { at: "storyScene", id: "d" }
    },
    {
      id: "b",
      text: "Dated Oct 1955, clock Mar 1964. A flashback?",
      fixes: [
        { op: "setOwnYear", year: 1955, label: "Give it its own year: 1955" },
        { op: "clearDate", label: "Clear the date" }
      ]
    },
    { id: "c", text: "Burned or targeted: Gannet.", info: true }
  ];
  const block = readinessBlock({ notes }, { missionId: "pm" });
  assert.equal(block.summary, "Readiness: 3 notes");
  assert.equal(block.open, true);
  assert.equal(block.notes[0].fix.name, `Fix: ${notes[0].text}`);
  assert.deepEqual(
    block.notes[1].answers.map(answer => [answer.op, answer.label, answer.key]),
    [
      ["setOwnYear", "Give it its own year: 1955", "pm"],
      ["clearDate", "Clear the date", "pm"]
    ]
  );
  assert.equal(block.notes[2].info, true);
  assert.equal(block.notes[2].fix, null);
  assert.equal(readinessBlock({ notes: notes.slice(0, 1) }, { missionId: "pm" }).summary, "Readiness: 1 note");
  const none = readinessBlock({ notes: [] }, { missionId: "pm" });
  assert.deepEqual([none.summary, none.open], ["Readiness: nothing to note", false]);
  // The GC's own choice holds for the session; the guide's hold wins over it (5.3).
  assert.equal(readinessBlock({ notes }, { missionId: "pm", open: false }).open, false);
  const held = readinessBlock({ notes: notes.slice(0, 2) }, { missionId: "pm", held: true, open: true });
  assert.deepEqual([held.summary, held.open], ["Readiness: 2 more notes after the guide", false]);
  // A narrated mission (no numbered story scene): closed, and it says the notes are optional (v18 19.2).
  const narrated = readinessBlock({ notes }, { missionId: "pm", narrated: true });
  assert.deepEqual([narrated.summary, narrated.open], ["Readiness: 3 notes (optional)", false]);
  assert.equal(readinessBlock({ notes }, { missionId: "pm", narrated: true, open: true }).open, true);
});

test("the story-scene list: Intel Phase, numbered story scenes with tags and facts, and each row's menu", () => {
  const record = paperMoon({ state: "active" });
  record.storyScenes.a.played = { order: 1, rows: {} };
  record.storyScenes.b.played = { order: 2, rows: {} };
  record.storyScenes.x = scene(9, "standard", "Back alley", { extra: true, played: { order: 3, rows: {} } });
  const rows = storySceneRows(record, { nowId: "b", briefingEmpty: true });
  assert.deepEqual(
    rows.map(row => row.mark),
    ["Intel", "1", "2", "3", "4", "Extra"]
  );
  assert.deepEqual(
    rows.map(row => row.facts.map(fact => fact.text).join(", ")),
    [
      "1 map, 2 handouts, briefing empty",
      "1 map, 2 objectives, 1 NPC",
      "1 map, 1 objective",
      "no map, 1 objective",
      "1 map, no objective, 1 NPC",
      "no map, no objective"
    ]
  );
  assert.deepEqual(
    rows.map(row => row.tags.map(tag => tag.id).join(" ")),
    ["", "played", "dramatic now", "", "", "played"]
  );
  assert.equal(rows[2].full, "2. The cipher room · dramatic · now · 1 map · 1 objective");
  assert.equal(rows[0].name, "Control's office");
  assert.equal(rows[5].name, "Extra: Back alley");
  assert.deepEqual(
    rows.map(row => row.movable),
    [false, true, true, true, true, false]
  );
  assert.deepEqual(
    rows.map(row => row.canMoveTop),
    [false, false, true, true, true, false]
  );
  assert.deepEqual(
    rows.map(row => row.canMakeDramatic),
    [false, true, false, true, true, true]
  );
  assert.deepEqual(
    rows.map(row => row.canMakeStandard),
    [false, false, true, false, false, false]
  );
  assert.deepEqual(
    rows.map(row => row.canRemove),
    [true, false, false, true, true, false]
  );
  assert.equal(storySceneRows({ storyScenes: { i: scene(0, "intel", "") } })[0].title, "Intel Phase");
  assert.equal(storySceneRows({ storyScenes: { a: scene(1, "standard", "") } })[0].name, "1. Untitled");
  assert.equal(storyScenesSummary(record), "Story scenes (4) and Intel Phase");
  assert.equal(storyScenesSummary({ storyScenes: {} }), "Story scenes (0)");
});

test("the header's date adds the year prices follow when it is not the date's own", () => {
  const record = paperMoon();
  assert.equal(prepDate(record, null), "Oct 1962");
  const season = { name: "Vienna", qualities: ["historical"], historicalYear: 1960 };
  assert.equal(prepDate(record, season), "Oct 1962 · prices 1960");
  assert.equal(prepDate({ ...record, date: null }, null), "");
  assert.equal(prepDate({ ...record, date: null }, season), "prices 1960");
});

/* ---------------------------------------- The template ---------------------------------------- */

const model = (change = {}) => {
  const record = paperMoon(change.record),
    shell = { missions, primary: { action: "startMission", missionId: "pm" }, fight: null, ...change.shell };
  return {
    ...prepModel({
      missionId: "pm",
      record,
      name: "Paper Moon",
      shell,
      readiness: missionReadiness(record, null, {}),
      xp: storySceneXP(record, {}),
      world: { threatLevel: 3, ...change.world },
      guide: change.guide ?? null,
      open: change.open ?? {}
    }),
    t: new Proxy({}, { get: (target, key) => (typeof key === "string" ? `[${key}]` : undefined) }),
    menu: { action: "missionMenu", from: "prep" },
    startAction: "startMission",
    removed: change.removed ?? null
  };
};
const render = context => createEnvironment().render(TEMPLATE, context, { root: context });
const count = (html, pattern) => [...html.matchAll(pattern)].length;

test("Prep draws its header, four facts, Readiness and one row per story scene, with one filled button", () => {
  const html = render(model());
  assert.equal(count(html, /class="[^"]*gc-primary/g), 1);
  assert.match(
    html,
    /class="gc-prep-start gc-primary" data-action="startMission"\s+data-mission-id="pm" aria-label="Start Paper Moon…"/
  );
  assert.match(html, /<span\s+class="gc-prep-start-name">Paper Moon<\/span>/);
  assert.match(html, /data-action="missionMenu" data-key="pm" data-from="prep"/);
  assert.match(html, /<option value="pm" selected>Paper Moon<\/option>/);
  assert.equal(count(html, /<optgroup /g), 3);
  assert.equal(count(html, /data-fact="/g), 4);
  assert.equal(count(html, /role="row"/g), 5);
  assert.equal(count(html, /draggable="true"/g), 4);
  assert.match(html, /<span class="gc-note gc-prep-date">Oct 1962<\/span>/);
  assert.match(html, /<div class="gc-wide" data-guide-slot hidden><\/div>/);
  assert.match(html, /name="prepNewStoryScene" maxlength="80" data-guide-target="quickAdd"/);
  assert.match(html, /data-grid="storyScenes" data-reorder="reorderStoryScene"/);
  assert.doesNotMatch(html, /gc-prep-banner|gc-prep-row-menu|gc-prep-unlisted|gc-prep-removed/);
  // A summary holds text only (style guide 6.9); the section's action sits beside it.
  for (const [, summary] of html.matchAll(/<summary>([\s\S]*?)<\/summary>/g))
    assert.doesNotMatch(summary, /<button|<input|<select/);
  assert.match(html, /<\/details>\s*<div class="controls gc-prep-frame-actions" role="group"/);
  // No button is drawn twice under one focus selector: the shell finds a control again by its action and data.
  const keys = [...html.matchAll(/<button([^>]*)>/g)].map(([, attrs]) =>
    [...attrs.matchAll(/data-(?!tooltip)([\w-]+)="([^"]*)"/g)]
      .map(([, key, value]) => `${key}=${value}`)
      .sort()
      .join(" ")
  );
  assert.deepEqual(
    keys.filter((key, index) => keys.indexOf(key) !== index),
    []
  );
});

test("Prep's other states: a banner, a held Readiness, an open row menu, a removal to undo, unlisted maps, no mission", () => {
  const other = render(model({ world: { inPlay: { id: "cl", name: "Cold Lantern" } }, shell: { primary: null } }));
  assert.match(other, /data-banner="otherInPlay"><span class="gc-prep-banner-text">Cold Lantern is in play\.<\/span>/);
  assert.match(other, /data-action="shellView" data-view="prep"\s+data-mission-id="cl">Back to Cold Lantern<\/button>/);
  assert.equal(count(other, /class="[^"]*gc-primary/g), 0);

  const held = render(model({ guide: { shown: true, nextStep: 3, holdsReadiness: true } }));
  assert.match(
    held,
    /<details class="gc-section gc-prep-readiness" data-section="readiness">\s*<summary><span class="gc-section-title">Readiness: \d+ more notes? after the guide/
  );

  const context = model({
    removed: { text: "Removed Train to Linz." },
    world: { unlistedMaps: [{ id: "m9", name: "Old mill" }] }
  });
  context.scenes.rows[2].menuOpen = true;
  const html = render(context);
  assert.equal(count(html, /gc-prep-row-menu/g), 1);
  assert.match(html, /data-action="sceneKind" data-key="b" data-kind="standard"/);
  assert.match(html, /data-action="sceneRemove" data-key="b"/);
  assert.match(
    html,
    /data-action="storySceneMenu" data-key="b"\s+aria-label="More for 2\. The cipher room" aria-expanded="true"/
  );
  assert.match(
    html,
    /role="status"><span>Removed Train to Linz\.<\/span>\s*<button type="button" class="sc2-action" data-action="undoSceneRemove"/
  );
  assert.match(
    html,
    /Old mill <button type="button" class="sc2-action" data-action="linkUnlistedMap" data-key="m9"\s+data-name="Old mill" aria-label="Link Old mill"/
  );

  const fix = render(model({ record: { storyScenes: { a: scene(1, "standard", "Only one") } } }));
  assert.match(fix, /data-action="addIntelPhase"\s+data-focus-key="fix-[^"]+" data-key="pm"/);
  assert.match(
    fix,
    /data-action="openStoryScene"\s+data-focus-key="fix-[^"]+" data-key="a" data-mission-id="pm"\s+aria-label="Fix: /
  );

  const none = render({
    none: true,
    t: { none: "No mission chosen.", toCampaign: "Go to Campaign", newMission: "New mission…" },
    newMissionAction: "newMission"
  });
  assert.match(none, /No mission chosen\./);
  assert.match(
    none,
    /data-action="shellView" data-view="campaign">Go to Campaign<\/button>\s*<button type="button" data-action="newMission">New mission…/
  );
  assert.doesNotMatch(none, /gc-prep-header/);
});

test("the mission in play says when its XP is read with another season's qualities, and offers the switch", () => {
  const record = paperMoon({ seasonId: "vienna" }),
    season = { id: "vienna", name: "Vienna 1962-63" },
    inForce = { id: "s1", name: "Season 1" };
  const line = seasonLine({ record, season, state: "active", inSetting: true, inForce, canSwitch: true });
  assert.equal(line.text, "XP uses the qualities in force (Season 1), not those of Vienna 1962-63.");
  assert.deepEqual(line.button, { action: "switchSeason", key: "vienna", label: "Switch…" });
  // Until the season views are registered there is no button to press.
  assert.equal(seasonLine({ record, season, state: "active", inSetting: true, inForce }).button, null);
  // A Planned mission uses its own season's qualities; the same season needs no line.
  assert.equal(seasonLine({ record, season, state: "planned", inSetting: false, inForce, canSwitch: true }), null);
  assert.equal(
    seasonLine({ record, season, state: "active", inSetting: true, inForce: season, canSwitch: true }),
    null
  );
  assert.equal(seasonLine({ record, season, state: "active", inSetting: true, inForce: null }), null);
  assert.equal(seasonLine({ record, season, state: "filed", inSetting: true, inForce }), null);
  const html = render({ ...model(), seasonLine: line });
  assert.match(html, /class="gc-note gc-prep-season gc-wide"><span>XP uses the qualities in force/);
  assert.match(html, /data-action="switchSeason" data-key="vienna">Switch…<\/button>/);
  assert.doesNotMatch(render(model()), /gc-prep-season/);
});
