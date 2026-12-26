/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** The story scene editor, Add objective and Add antagonist (docs/design/gc-console.md, 4.3 and 6.4). */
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
import { storySceneXP } from "../module/apps/gc/missions/readiness.mjs";
import {
  countsHere,
  editorLabels,
  editorModel,
  keptLevels,
  shownLine,
  sceneStyles,
  storySceneName
} from "../module/apps/gc/missions/console/prep/editor-view.mjs";
import {
  NAME_MAX,
  ROW_OPS,
  parseNamedXpLine,
  parseObjectiveLine,
  quickRowArgs
} from "../module/apps/gc/missions/console/prep/rows.mjs";
import { showPage } from "../module/apps/gc/missions/console/prep/show.mjs";

globalThis.foundry ??= {
  utils: {
    randomID: () => Math.random().toString(36).slice(2, 18),
    escapeHTML: text => String(text).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`)
  }
};
const { antagonistArgs, antagonistForm, antagonistKindsLine, gradeXP, objectiveForm } =
  await import("../module/apps/gc/missions/console/prep/add-rows.mjs");

const TEMPLATE = "systems/spycraft2/templates/apps/gc/missions/prep/editor.hbs";

const scene = (sort, kind, title, change = {}) => ({ ...defaultStoryScene(kind), sort, title, ...change });
/** An invented mission: an Intel Phase and four planned story scenes. */
const paperMoon = (change = {}) => ({
  ...defaultMissionRecord(),
  name: "Paper Moon",
  objectives: [
    { id: "o1", name: "Photograph the ledger", grade: 3, critical: true },
    { id: "o2", name: "Leave unseen", grade: 2, secondary: true }
  ],
  antagonists: [
    { id: "n1", name: "Dr. Kray", type: "special", full: true, uuid: "Actor.kray" },
    { id: "n2", name: "Gate guard", type: "standard", xp: 40 }
  ],
  security: [{ id: "alarm", key: "s1", name: "Alarm grid", xp: 50 }],
  scriptedEvents: [
    { key: "e1", name: "Phone line cut", dice: 2 },
    { key: "e2", name: "Blackout", dice: 1 }
  ],
  storyScenes: {
    i: scene(0, "intel", "", { handouts: ["JournalEntry.h1", "JournalEntry.gone"], notesPageId: "p0" }),
    a: scene(1, "standard", "Embassy reception", {
      maps: ["m1", "m9"],
      objectives: ["o1", "o2"],
      antagonists: [
        { key: "n1", place: 1, mayTurnUp: true },
        { key: "n2", place: 4 },
        { key: "lost", place: 1 }
      ],
      complications: ["s1"],
      events: ["e1"],
      leadsTo: ["c"]
    }),
    b: scene(2, "dramatic", "The cipher room", { objectives: ["o1"], style: "Flashback", ownYear: 1944 }),
    c: scene(3, "standard", "Train to Linz", { objectives: ["o2"] }),
    x: scene(9, "standard", "A chase", { extra: true })
  },
  ...change
});
const render = context => createEnvironment().render(TEMPLATE, context, { root: context });
const world = (change = {}) => ({
  maps: { m1: "Embassy basement" },
  docs: { "JournalEntry.h1": "Cable from Control" },
  pages: { p0: "Briefing" },
  nowId: null,
  xp: storySceneXP(paperMoon()).scenes,
  ...change
});
const current = (record = paperMoon(), extra = {}) => ({
  journalId: "pm",
  inPlay: false,
  record,
  sceneState: {},
  ...extra
});
const after = (name, args, now = current()) => ({ ...now.record, ...ROW_OPS[name].apply(now, args).record });

test("the row operations register with the write path and leave a record that passes validation", () => {
  for (const [name, definition] of Object.entries(ROW_OPS)) {
    assert.deepEqual(definition.writes, ["mission", "journal"], name);
    assert.doesNotThrow(() => registerMissionOp(`test.${name}`, definition), name);
  }
  const added = after(
    "addAntagonist",
    { id: "n3", name: "Courier", sceneId: "c", place: 2 },
    current(after("addObjective", { id: "o3", name: "Plant the bug", grade: 4, sceneId: "b" }))
  );
  assert.doesNotThrow(() => checkedMissionRecord(completeMissionRecord(added)));
});

test("an objective typed as one line: an optional grade first, then the name, and ! for a critical one", () => {
  assert.deepEqual(parseObjectiveLine("3 Steal the plans !"), { name: "Steal the plans", grade: 3, critical: true });
  assert.deepEqual(parseObjectiveLine("Leave no trace"), { name: "Leave no trace", grade: 1, critical: false });
  assert.deepEqual(parseObjectiveLine("- 2: Tail the courier!"), {
    name: "Tail the courier",
    grade: 2,
    critical: true
  });
  // A number that is part of the name is not a grade.
  assert.deepEqual(parseObjectiveLine("7 safes to crack"), { name: "7 safes to crack", grade: 1, critical: false });
  assert.equal(parseObjectiveLine("  "), null);
  assert.equal(parseObjectiveLine("3 !"), null);
  assert.equal(parseObjectiveLine(`1 ${"x".repeat(300)}`).name.length, NAME_MAX);
});

test("an antagonist or complication typed as one line: the name, then its XP as the last word", () => {
  assert.deepEqual(parseNamedXpLine("Dock guard 120"), { name: "Dock guard", xp: 120 });
  assert.deepEqual(parseNamedXpLine("Alarm grid 50 XP"), { name: "Alarm grid", xp: 50 });
  // Grouped as the console writes XP.
  assert.deepEqual(parseNamedXpLine("Guard 1,000 XP"), { name: "Guard", xp: 1000 });
  assert.deepEqual(parseNamedXpLine("Vault -1,250"), { name: "Vault", xp: -1250 });
  assert.deepEqual(parseNamedXpLine("Room 1,00"), { name: "Room 1,00", xp: null });
  // Six digits at most, grouped or not; a group with a leading zero stays part of the name.
  assert.deepEqual(parseNamedXpLine("Guard 1,000,000"), { name: "Guard 1,000,000", xp: null });
  assert.deepEqual(parseNamedXpLine("Guard 01,000"), { name: "Guard 01,000", xp: null });
  assert.deepEqual(parseNamedXpLine("Rain −25"), { name: "Rain", xp: -25 });
  assert.deepEqual(parseNamedXpLine("Rain all night"), { name: "Rain all night", xp: null });
  // A lone number is a name, not an XP.
  assert.deepEqual(parseNamedXpLine("120"), { name: "120", xp: null });
  assert.equal(parseNamedXpLine("   "), null);
});

test("the quick-add lines make an objective, an antagonist with no NPC actor, and an other complication", () => {
  const objective = quickRowArgs("objectives", "3 Steal the plans !", "o9");
  assert.deepEqual(objective, {
    op: "addObjective",
    args: { id: "o9", name: "Steal the plans", grade: 3, critical: true },
    name: "Steal the plans"
  });
  const guard = quickRowArgs("antagonists", "Dock guard 120", "n9");
  assert.deepEqual(guard.args, { id: "n9", name: "Dock guard", xp: 120, type: "standard" });
  const added = after(guard.op, guard.args);
  assert.deepEqual(
    (({ uuid, typeKey, xp, type, full }) => ({ uuid, typeKey, xp, type, full }))(added.antagonists.at(-1)),
    { uuid: null, typeKey: null, xp: 120, type: "standard", full: false }
  );
  const alarm = quickRowArgs("complications", "Alarm grid", "c9");
  assert.equal(alarm.noXp, true);
  assert.deepEqual(after(alarm.op, alarm.args).otherComplications.at(-1), { key: "c9", name: "Alarm grid", xp: 0 });
  assert.equal(quickRowArgs("objectives", "", "x"), null);
  assert.throws(() => quickRowArgs("maps", "x", "x"), RangeError);
});

test("an antagonist typed with no NPC actor is linked to one later by Edit", () => {
  const typed = after("addAntagonist", { id: "n9", name: "Dock guard", xp: 120 });
  const linked = after(
    "updateAntagonist",
    { id: "n9", changes: { uuid: "Actor.g", typeKey: "Actor.g", actorName: "Guard" } },
    current(typed)
  ).antagonists.find(row => row.id === "n9");
  assert.deepEqual([linked.uuid, linked.typeKey, linked.actorName, linked.xp], ["Actor.g", "Actor.g", "Guard", 120]);
});

test("a grade above the rules' 5 is the GC's: it is kept, never cut back", () => {
  assert.equal(after("addObjective", { id: "o9", name: "Big job", grade: 7 }).objectives.at(-1).grade, 7);
  assert.equal(
    after("updateObjective", { id: "o1", changes: { grade: 9 } }).objectives.find(row => row.id === "o1").grade,
    9
  );
  assert.equal(after("addObjective", { id: "o9", name: "Odd", grade: 0 }).objectives.at(-1).grade, 1);
  assert.match(objectiveForm({ values: { name: "Big job", grade: 7 } }), /name="grade" min="1" step="1" value="7"/);
});

test("a new objective joins the mission and is listed in the story scene it was added from", () => {
  const made = ROW_OPS.addObjective.apply(current(), {
    id: "o3",
    name: "  Plant   the bug ",
    grade: 4,
    critical: true,
    sceneId: "b"
  });
  assert.deepEqual(made.result, { id: "o3", name: "Plant the bug" });
  assert.deepEqual(made.record.objectives.at(-1), {
    id: "o3",
    name: "Plant the bug",
    grade: 4,
    critical: true,
    secondary: false,
    complete: false,
    scenes: 1
  });
  assert.deepEqual(made.record.storyScenes.b.objectives, ["o1", "o3"]);
  assert.deepEqual(made.record.storyScenes.a.objectives, ["o1", "o2"]);
  // With no story scene named, only the mission's list changes.
  const loose = ROW_OPS.addObjective.apply(current(), { id: "o4", name: "Get out", grade: 2 });
  assert.equal(loose.record.objectives.at(-1).grade, 2);
  assert.equal("storyScenes" in loose.record, false);
  assert.throws(() => ROW_OPS.addObjective.apply(current(), { id: "o5", name: " " }), /Name the objective/);
  assert.throws(() => ROW_OPS.addObjective.apply(current(), { id: "o1", name: "Again" }), /already in the mission/);
  assert.throws(() => ROW_OPS.addObjective.apply(current(), { id: "a.b", name: "Dotted" }), TypeError);
  assert.throws(() => ROW_OPS.addObjective.apply(current(), { id: "o6", name: "Nowhere", sceneId: "zz" }));
});

test("a new antagonist is listed with how many to place; an NPC already among the antagonists is listed, not added twice", () => {
  const made = ROW_OPS.addAntagonist.apply(current(), {
    id: "n3",
    name: "Courier",
    uuid: "Actor.courier",
    actorName: "Courier",
    xp: 55.9,
    type: "special",
    sceneId: "c",
    place: 2
  });
  assert.deepEqual(made.result, { id: "n3", name: "Courier", reused: false });
  assert.deepEqual(made.record.antagonists.at(-1), {
    id: "n3",
    uuid: "Actor.courier",
    typeKey: "Actor.courier",
    name: "Courier",
    actorName: "Courier",
    xp: 55,
    type: "special",
    full: false,
    scenes: 1,
    encountered: false
  });
  assert.deepEqual(made.record.storyScenes.c.antagonists, [{ key: "n3", place: 2, mayTurnUp: false }]);

  const again = ROW_OPS.addAntagonist.apply(current(), {
    id: "n9",
    name: "Someone else",
    uuid: "Actor.kray",
    sceneId: "c",
    place: 3
  });
  assert.deepEqual(again.result, { id: "n1", name: "Dr. Kray", reused: true });
  assert.equal("antagonists" in again.record, false);
  assert.deepEqual(again.record.storyScenes.c.antagonists, [{ key: "n1", place: 3, mayTurnUp: false }]);

  // A world copy of a compendium NPC already in the mission is found as that row: its XP counts once.
  const pack = paperMoon();
  pack.antagonists.push({ id: "n7", name: "Guard", uuid: "Compendium.p.a.Actor.g", typeKey: "Compendium.p.a.Actor.g" });
  const copy = ROW_OPS.addAntagonist.apply(current(pack), {
    id: "n8",
    name: "Guard",
    uuid: "Actor.copy",
    typeKey: "Compendium.p.a.Actor.g",
    sceneId: "c"
  });
  assert.deepEqual(copy.result, { id: "n7", name: "Guard", reused: true });
  // The other way round: the world copy first, the compendium NPC second.
  const copyFirst = paperMoon();
  copyFirst.antagonists.push({ id: "n7", name: "Guard", uuid: "Actor.copy", typeKey: "Compendium.p.a.Actor.g" });
  const fromPackLater = ROW_OPS.addAntagonist.apply(current(copyFirst), {
    id: "n8",
    name: "Guard",
    uuid: "Compendium.p.a.Actor.g",
    typeKey: "Compendium.p.a.Actor.g"
  });
  assert.deepEqual(fromPackLater.result, { id: "n7", name: "Guard", reused: true });
  // A world copy's row found again through its type takes the actor picked now; its id stays.
  const rebound = ROW_OPS.addAntagonist.apply(current(copyFirst), {
    id: "n9",
    name: "Guard",
    uuid: "Actor.copy2",
    typeKey: "Compendium.p.a.Actor.g"
  });
  assert.deepEqual(rebound.result, { id: "n7", name: "Guard", reused: true });
  assert.equal(rebound.record.antagonists.find(row => row.id === "n7").uuid, "Actor.copy2");
  // An old row with no id or key is found but not rebound.
  const legacy = paperMoon();
  legacy.antagonists.push({ name: "Guard", uuid: "Actor.copy", typeKey: "Compendium.p.a.Actor.g" });
  const kept = ROW_OPS.addAntagonist.apply(current(legacy), {
    id: "n9",
    name: "Guard",
    uuid: "Actor.copy2",
    typeKey: "Compendium.p.a.Actor.g"
  });
  assert.equal(kept.result.reused, true);
  assert.equal("antagonists" in kept.record, false);

  const named = ROW_OPS.addAntagonist.apply(current(), { id: "n4", name: "The buyer", xp: -5 });
  assert.equal(named.record.antagonists.at(-1).uuid, null);
  assert.equal(named.record.antagonists.at(-1).xp, 0);
  assert.equal("storyScenes" in named.record, false);
  assert.throws(() => ROW_OPS.addAntagonist.apply(current(), { id: "n5", name: "" }), /Choose an NPC, or name/);
  assert.throws(() => ROW_OPS.addAntagonist.apply(current(), { id: "n2", name: "Twin" }), /already in the mission/);
});

test("in the story scene being played, a row added there starts there", () => {
  const record = paperMoon({ state: "active" });
  record.storyScenes.a.played = { rows: {} };
  const live = current(record, { inPlay: true, sceneState: { storySceneId: "a" } });
  const made = ROW_OPS.addObjective.apply(live, { id: "o3", name: "Plant the bug", sceneId: "a" });
  assert.equal(made.record.storyScenes.a.played.rows.o3, "open");
});

test("a story scene's name: its number among the planned ones, the Intel Phase, an extra one", () => {
  const record = paperMoon();
  assert.equal(storySceneName(record, "i"), "Intel Phase");
  assert.equal(storySceneName(record, "b"), "Story scene 2: The cipher room");
  assert.equal(storySceneName(record, "x"), "Extra story scene: A chase");
  assert.equal(storySceneName(record, "zz"), "");
  record.storyScenes.c.title = "";
  assert.equal(storySceneName(record, "c"), "Story scene 3: Untitled");
});

test("the editor's model: maps, ticks with where else, antagonists to place, events, leads and the XP line", () => {
  const model = editorModel(paperMoon(), "a", world());
  assert.equal(model.name, "Story scene 1: Embassy reception");
  assert.equal(model.intel, false);
  assert.equal(model.live, false);
  assert.deepEqual(
    model.kinds.map(kind => [kind.value, kind.selected]),
    [
      ["standard", true],
      ["dramatic", false]
    ]
  );
  assert.equal(model.styles.length, sceneStyles().length + 1);
  assert.equal(model.styles[0].selected, true);
  assert.equal(model.ownYear, null);
  assert.deepEqual(model.maps, [
    { id: "m1", name: "Embassy basement", missing: false, main: true },
    { id: "m9", name: "map deleted", missing: true, main: false }
  ]);
  assert.deepEqual(
    model.objectives.map(row => [row.key, row.listed, row.detail, row.elsewhere]),
    [
      ["o1", true, "grade 3, critical", "(in 2)"],
      ["o2", true, "grade 2, secondary", "(in 3)"]
    ]
  );
  const [kray, guard, lost] = model.antagonists;
  assert.deepEqual(
    [kray.name, kray.kind, kray.place, kray.perScene, kray.mayTurnUp, kray.canPlace, kray.placeHint],
    ["Dr. Kray", "full special", 1, true, true, true, ""]
  );
  assert.deepEqual(
    [guard.kind, guard.place, guard.perScene, guard.canPlace, guard.placeHint],
    ["standard", 4, false, false, "Link an NPC first: Edit in Prep's Antagonists"]
  );
  assert.deepEqual([lost.name, lost.missing], ["NPC deleted", true]);
  assert.deepEqual(model.complications, [{ key: "s1", name: "Alarm grid", kind: "security", listed: true }]);
  assert.deepEqual(model.events, [{ key: "e1", name: "Phone line cut (2 GC dice)" }]);
  assert.deepEqual(model.moreEvents, [{ key: "e2", name: "Blackout (1 GC die)" }]);
  assert.deepEqual(model.leadsTo, [{ id: "c", name: "Train to Linz (3)" }]);
  assert.deepEqual(model.leadChoices, [{ id: "b", name: "The cipher room (2)" }]);
  assert.match(model.xpLine, /^This story scene: about \d+ base XP \(aim \d+, most \d+\)\.$/);
  assert.equal(model.asked, null);
  assert.equal(editorModel(paperMoon(), "zz", world()), null);
});

test("with no map linked, Place on map says to link one first", () => {
  const model = editorModel(paperMoon(), "a", world({ maps: {} }));
  assert.equal(
    model.maps.some(map => map.main),
    false
  );
  assert.deepEqual([model.antagonists[0].canPlace, model.antagonists[0].placeHint], [false, "Link a map first"]);
});

test("the mission's antagonists not in this story scene can be listed again, a named one included", () => {
  const record = paperMoon();
  record.antagonists.push({ id: "n5", name: "The buyer", uuid: null });
  const model = editorModel(record, "a", world());
  assert.ok(model.moreAntagonists.some(entry => entry.key === "n5" && entry.name === "The buyer"));
  assert.ok(!model.moreAntagonists.some(entry => model.antagonists.some(listed => listed.key === entry.key)));
  const html = render({ ...model, uid: "ed", titleMax: 80, t: editorLabels(model) });
  assert.match(html, /<select name="addAntagonistRow"/);
});

test("Place on map… says when none are to be placed, and that it places 20 at a time", () => {
  const none = paperMoon();
  none.storyScenes.a.antagonists[0].place = 0;
  const off = editorModel(none, "a", world()).antagonists[0];
  assert.deepEqual([off.canPlace, off.placeHint], [false, "None to place: set how many first"]);
  const many = paperMoon();
  many.storyScenes.a.antagonists[0].place = 30;
  const on = editorModel(many, "a", world()).antagonists[0];
  assert.deepEqual(
    [on.canPlace, on.placeHint],
    [true, "Places up to 20 at a time: type how many more in the next one"]
  );
});

test("an antagonist whose NPC actor was deleted cannot be placed, and says why", () => {
  const model = editorModel(paperMoon(), "a", world({ goneActors: ["Actor.kray"] }));
  assert.deepEqual(
    [model.antagonists[0].canPlace, model.antagonists[0].placeHint],
    [false, "Its NPC actor was deleted"]
  );
});

test("a flashback story scene has its own year; a dramatic one is marked", () => {
  const model = editorModel(paperMoon(), "b", world());
  assert.deepEqual(model.ownYear, { value: 1944 });
  assert.equal(model.styles.find(style => style.selected).value, "flashback");
  assert.equal(model.kinds.find(kind => kind.selected).value, "dramatic");
});

test("the Intel Phase drops Kind and the XP line and adds the Briefing and handouts", () => {
  const model = editorModel(paperMoon(), "i", world());
  assert.equal(model.name, "Intel Phase");
  assert.equal(model.intel, true);
  assert.deepEqual(model.kinds, []);
  assert.equal(model.xpLine, "");
  assert.deepEqual(model.handouts, [
    { uuid: "JournalEntry.h1", name: "Cable from Control", missing: false, canShow: false, shown: "" },
    { uuid: "JournalEntry.gone", name: "handout deleted", missing: true, canShow: false, shown: "" }
  ]);
  assert.deepEqual(model.notes, { pageId: "p0", exists: true, canShow: true, shown: "" });
  // A story scene's own notes are the GC's: nothing there is shown to players.
  assert.deepEqual(editorModel(paperMoon(), "a", world({ shown: { p0: "shown to players" } })).notes, {
    pageId: "",
    exists: false,
    canShow: false,
    shown: ""
  });
  const shown = editorModel(
    paperMoon(),
    "i",
    world({ shown: { p0: "shown to players", "JournalEntry.h1": "shown to Mara" } })
  );
  assert.equal(shown.notes.shown, "shown to players");
  assert.equal(shown.handouts[0].shown, "shown to Mara");
  const html = render({ ...shown, uid: "ed", titleMax: 80, t: editorLabels(shown) });
  assert.match(html, /data-action="editorShow" data-page="p0"/);
  assert.match(html, /\(shown to players\)/);
  assert.match(html, /Cable from Control <span class="gc-note">\(shown to Mara\)<\/span>/);
  // A whole journal is not shown in one go (it may hold the GC's own pages), and a handout that is gone has nothing
  // to show; both can still be removed. A page is shown.
  assert.equal([...html.matchAll(/data-action="editorShow" data-key="/g)].length, 0);
  const page = "JournalEntry.h1.JournalEntryPage.q1",
    paged = paperMoon();
  paged.storyScenes.i.handouts = [page];
  const pageModel = editorModel(paged, "i", world({ docs: { [page]: "Cable, page one" } }));
  assert.equal(pageModel.handouts[0].canShow, true);
  const packed = "Compendium.sc2.notes.JournalEntry.h1.JournalEntryPage.q1";
  paged.storyScenes.i.handouts = [packed];
  assert.equal(editorModel(paged, "i", world({ docs: { [packed]: "Cable" } })).handouts[0].canShow, false);
  assert.equal([...html.matchAll(/data-action="editorUnlist" data-list="handouts"/g)].length, 2);
});

test("the story scene being played says so, and a row unticked there that still counts is asked about", () => {
  const record = paperMoon();
  record.storyScenes.a.played = { rows: { o1: "done" } };
  const model = editorModel(record, "a", world({ nowId: "a" }), { list: "objectives", key: "o1" });
  assert.equal(model.live, true);
  assert.deepEqual(model.asked, { list: "objectives", key: "o1", name: "Photograph the ledger" });
  assert.equal(countsHere(record, "a", "objectives", "o1"), true);
  assert.equal(countsHere(record, "a", "maps", "m1"), false);
  assert.equal(countsHere(record, "b", "objectives", "o1"), false);
  // The question is only asked in the story scene being played.
  assert.equal(editorModel(record, "a", world(), { list: "objectives", key: "o1" }).asked, null);
});

const count = (html, pattern) => [...html.matchAll(pattern)].length;
const drawn = (id, change = {}, worldChange = {}, record = paperMoon()) => {
  const model = editorModel(record, id, world(worldChange));
  return render({ ...model, uid: "ed", titleMax: 80, t: editorLabels(model), ...change });
};

test("the editor draws a live form: every field named, every button typed, no Save or Cancel", () => {
  const html = drawn("a");
  assert.match(
    html,
    /<input type="text" id="ed-title" name="title" value="Embassy reception" data-was="Embassy reception"\s+maxlength="80"/
  );
  assert.equal(count(html, /type="radio" name="kind"/g), 2);
  assert.equal(count(html, /<option value="[^"]*"\s*(selected)?>/g) >= 7, true);
  assert.equal(count(html, /data-list="objectives"/g), 2);
  assert.equal(count(html, /data-list="objectives"[^>]*checked/g), 2);
  assert.match(html, /name="objectiveLine" data-was=""/);
  assert.equal(count(html, /data-action="editorPlace"/g), 2);
  assert.equal(count(html, /data-action="editorPlace"[^>]*disabled/g), 1);
  assert.equal(count(html, /name="turnup-/g), 1);
  assert.match(html, /name="place-n2"\s+data-list="antagonists" data-key="n2" value="4"/);
  assert.equal(count(html, /data-action="editorUnlist" data-list="maps"/g), 2);
  assert.equal(count(html, /data-action="editorViewMap"/g), 1);
  assert.match(html, /<select name="addEvent"/);
  assert.match(html, /<select name="addLead"/);
  assert.match(html, /data-action="editorClose"/);
  assert.doesNotMatch(html, /gc-editor-live|gc-editor-ask|gc-editor-removed|handouts/);
  assert.match(html, /class="gc-note gc-editor-remote" role="status" hidden/);
  for (const [button, attrs, inner] of html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)) {
    assert.match(attrs, /type="button"/, button);
    assert.ok(inner.trim() || /aria-label="[^"]+"/.test(attrs), button);
  }
  // Every field can be found again after a redraw: by name, and by key where a name repeats.
  for (const [field, attrs] of html.matchAll(/<(?:input|select)([^>]*)>/g)) assert.match(attrs, /name="[^"]+"/, field);
  // No two controls answer to one selector.
  const keys = [...html.matchAll(/<button([^>]*)>/g)].map(([, attrs]) =>
    ["data-action", "data-list", "data-key", "data-answer"]
      .map(name => new RegExp(`${name}="([^"]*)"`).exec(attrs)?.[1] ?? "")
      .join("|")
  );
  assert.deepEqual(
    keys.filter((key, index) => keys.indexOf(key) !== index),
    []
  );
});

test("the editor's other states: the Intel Phase, being played, a question, a removal to undo, a story scene gone", () => {
  const intel = drawn("i");
  assert.doesNotMatch(intel, /name="kind"|name="objectiveLine"|name="addLead"|gc-editor-xp/);
  assert.equal(count(intel, /data-action="editorUnlist" data-list="handouts"/g), 2);
  const record = paperMoon();
  record.storyScenes.a.played = { rows: { o1: "done" } };
  const live = drawn(
    "a",
    { asked: { text: "Still counts?" }, removed: { text: "Removed Blackout." } },
    { nowId: "a" },
    record
  );
  assert.match(live, /class="gc-note gc-editor-live">Being played: changes here also change At stake\./);
  assert.equal(count(live, /data-action="editorAsk" data-answer="(stop|keep)"/g), 2);
  assert.match(live, /role="alert"><span>Still counts\?<\/span>/);
  assert.match(live, /Removed Blackout\.<\/span>\s*<button type="button" data-action="editorUndo"/);
  const flashback = drawn("b");
  assert.match(flashback, /name="ownYear" value="1944"\s+data-was="1944"/);
  const gone = render({ gone: true, t: editorLabels() });
  assert.match(gone, /This story scene is no longer in the plan\./);
  assert.equal(count(gone, /<button/g), 1);
});

/** How many elements sit at the top of the markup: Foundry's Handlebars parts allow one. */
const roots = html => {
  const VOID = new Set(["input", "img", "br", "hr", "meta", "link"]);
  let depth = 0,
    total = 0;
  for (const [, close, tag, selfClosing] of html.matchAll(/<(\/?)([a-z][a-z0-9-]*)[^>]*?(\/?)>/gi)) {
    if (close) depth -= 1;
    else {
      if (depth === 0) total += 1;
      if (!VOID.has(tag.toLowerCase()) && !selfClosing) depth += 1;
    }
  }
  return total;
};

test("each state of the editor renders one root element, as Foundry's Handlebars parts require", () => {
  const record = paperMoon();
  record.storyScenes.a.played = { rows: {} };
  for (const html of [
    drawn("a"),
    drawn("i"),
    drawn("a", { asked: { text: "Still counts?" }, removed: { text: "Removed Blackout." } }, { nowId: "a" }, record),
    render({ gone: true, t: editorLabels() })
  ])
    assert.equal(roots(html), 1, html.slice(0, 120));
});

test("Add objective: a name, a typed grade with its XP per grade from Table 7.6, critical, secondary and Add another", () => {
  assert.deepEqual(gradeXP(), { 1: 25, 2: 50, 3: 75, 4: 100, 5: 125 });
  const form = objectiveForm({ another: true });
  assert.match(form, new RegExp(`name="name" maxlength="${NAME_MAX}" value="" data-sc2-first`));
  assert.match(form, /name="grade" min="1" step="1" value="1"/);
  assert.match(form, /Each grade pays 25 XP\. The rules go from 1 to 5; a higher grade is kept\./);
  assert.match(form, /name="another" checked/);
  assert.doesNotMatch(objectiveForm(), /name="another" checked/);
});

test("Add antagonist: the NPC list by source, the kinds line, and what the row is told", () => {
  const form = antagonistForm(
    [
      { uuid: "Actor.kray", name: "Dr. <Kray>", source: "World", kind: "special, 120 XP" },
      { uuid: "Compendium.npcs.Actor.g", name: "Guard", source: "NPCs" }
    ],
    { uuid: "Actor.kray" }
  );
  assert.equal(count(form, /<optgroup /g), 2);
  assert.match(form, /<option value="Actor.kray" selected>Dr. &#60;Kray&#62; \(special, 120 XP\)<\/option>/);
  assert.match(form, /<option value="">No NPC actor: name it below<\/option>/);
  assert.ok(form.includes(antagonistKindsLine()));
  assert.match(form, /name="place" min="0" max="99" value="1"/);
  assert.match(form, /<button type="button" data-create-npc>/);

  const actor = { uuid: "Actor.kray", name: "Dr. Kray", system: { npcType: "villain", npcBuild: { xp: 120 } } };
  assert.deepEqual(antagonistArgs({ name: " ", type: "", xp: "5", full: true, place: "3" }, actor), {
    name: "Dr. Kray",
    uuid: "Actor.kray",
    typeKey: "Actor.kray",
    actorName: "Dr. Kray",
    xp: 120,
    type: "special",
    full: true,
    place: 3
  });
  // A token's own actor counts as its base actor's type, under the token's name.
  const token = {
    uuid: "Scene.s.Token.t.Actor.g",
    name: "Guard",
    isToken: true,
    token: { name: "Guard 2", baseActor: { uuid: "Actor.g" } },
    system: {}
  };
  const placed = antagonistArgs({ name: "", type: "standard", xp: "40", place: 0 }, token);
  assert.deepEqual(
    [placed.typeKey, placed.actorName, placed.xp, placed.type, placed.place],
    ["Actor.g", "Guard 2", 40, "standard", 0]
  );
  // A compendium NPC, imported to place it, keeps its compendium uuid as the row's identity.
  const imported = { ...actor, uuid: "Actor.copy" };
  const fromPack = antagonistArgs({}, imported, "Compendium.sc2.npcs.Actor.kray");
  assert.deepEqual(
    [fromPack.uuid, fromPack.typeKey],
    ["Compendium.sc2.npcs.Actor.kray", "Compendium.sc2.npcs.Actor.kray"]
  );
  // A world copy imported from a compendium carries that compendium NPC as its type.
  const worldCopy = { ...actor, uuid: "Actor.copy", _stats: { compendiumSource: "Compendium.sc2.npcs.Actor.kray" } };
  assert.equal(antagonistArgs({}, worldCopy, "Actor.copy").typeKey, "Compendium.sc2.npcs.Actor.kray");
  // An unlinked token of that world copy counts as the same type (XP once), and keeps its own uuid to be placed.
  const copyToken = {
    uuid: "Scene.s.Token.t.Actor.copy",
    name: "Kray",
    isToken: true,
    token: { name: "Kray", baseActor: worldCopy },
    system: {}
  };
  const tokenArgs = antagonistArgs({}, copyToken);
  assert.deepEqual(
    [tokenArgs.uuid, tokenArgs.typeKey],
    ["Scene.s.Token.t.Actor.copy", antagonistArgs({}, worldCopy, "Actor.copy").typeKey]
  );
  // An NPC whose build is unfinished has no reward: the XP typed is kept.
  const unfinished = { ...actor, system: { npcType: "standard", npcBuild: { xp: null } } };
  assert.equal(antagonistArgs({ xp: "60" }, unfinished).xp, 60);
  assert.deepEqual(antagonistArgs({ name: "The buyer", xp: "x" }), {
    name: "The buyer",
    uuid: null,
    typeKey: null,
    actorName: null,
    xp: 0,
    type: "standard",
    full: false,
    place: 1
  });
});

test("who a page is shown to: every player, some by name, a player's own None, a page inheriting its journal", () => {
  const players = [
    { id: "u1", name: "Mara" },
    { id: "u2", name: "Lev" },
    { id: "gm", name: "GC", isGM: true }
  ];
  assert.equal(shownLine({ ownership: { default: 2 } }, players), "shown to players");
  assert.equal(shownLine({ ownership: { default: 2, u2: 0 } }, players), "shown to Mara");
  assert.equal(shownLine({ ownership: { default: 0, u1: 3 } }, players), "shown to Mara");
  assert.equal(
    shownLine({ ownership: { default: -1 }, parent: { ownership: { default: 2 } } }, players),
    "shown to players"
  );
  assert.equal(shownLine({ ownership: { default: 0 } }, players), "");
  // No player accounts yet: shown when the page reads by default.
  assert.equal(shownLine({ ownership: { default: 2 } }, [players[2]]), "shown to players");
  assert.equal(shownLine({ ownership: { default: 0 } }, [players[2]]), "");
  // A journal: only the players who read every page of it.
  assert.equal(
    shownLine([{ ownership: { default: 2 } }, { ownership: { default: 0, u1: 2 } }], players),
    "shown to Mara"
  );
  assert.equal(shownLine([{ ownership: { default: 0, u1: 2 } }, { ownership: { default: 0, u2: 2 } }], players), "");
  // Foundry's own permission test is used where the page has one.
  const page = { ownership: {}, testUserPermission: user => user.id === "u2" };
  assert.equal(shownLine(page, players), "shown to Lev");
});

test("a page shown out of its journal keeps each player's own level from the journal, a None included", () => {
  const players = [
    { id: "u1", name: "Mara" },
    { id: "u2", name: "Lev" },
    { id: "u3", name: "Ines" }
  ];
  // The journal hides from everyone, makes Mara its owner and sets Lev to None; Ines has her own level on the page.
  const page = {
    ownership: { default: -1, u3: 1 },
    parent: { ownership: { default: 0, u1: 3, u2: 0, u3: 3, gm: 2 } }
  };
  const kept = keptLevels(page, 2);
  assert.deepEqual(kept, { "ownership.u1": 3, "ownership.u2": 0 });
  // As Show to players writes it: Lev stays hidden, Mara stays owner, Ines keeps the page's own level.
  const shown = { ownership: { ...page.ownership, default: 2, u1: 3, u2: 0 } };
  assert.equal(shownLine(shown, players), "shown to Mara");
  assert.deepEqual(keptLevels({ ownership: {}, parent: { ownership: { default: 0, u1: -1, u2: "x" } } }, 2), {});
});

test("Edit objective keeps a grade the GC set above the rules' 5", () => {
  const html = objectiveForm({ values: { name: "Crack seven safes", grade: 7 } });
  assert.match(html, /name="grade" min="1" step="1" value="7"/);
  assert.equal(
    ROW_OPS.updateObjective.apply(
      { record: { objectives: [{ id: "o1", name: "x", grade: 2 }] } },
      { id: "o1", changes: { grade: 7 } }
    ).record.objectives[0].grade,
    7
  );
});

test("Show to players: a mission page by the mission rule, a world page alone, the audience said as it is", async () => {
  const levels = { INHERIT: -1, NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3 };
  const players = [
    { id: "u1", name: "Mara" },
    { id: "u2", name: "Lev" }
  ];
  const calls = [];
  const deps = {
    levels,
    users: players,
    isMissionJournal: journal => journal.mission === true,
    showToPlayers: async page => {
      calls.push(["mission", page.id]);
      page.ownership = { default: 2 };
      return true;
    },
    open: async page => calls.push(["open", page.id])
  };
  const pageOf = (id, ownership, parent) => ({
    id,
    name: id,
    documentName: "JournalEntryPage",
    ownership,
    parent,
    update: async changes => {
      calls.push(["update", id, changes]);
      for (const [path, value] of Object.entries(changes)) ownership[path.slice("ownership.".length)] = value;
    }
  });

  // A mission journal's page goes through the mission sharing rule, nothing else.
  assert.equal(await showPage(pageOf("brief", { default: 0 }, { mission: true }), deps), "shown to players");
  assert.deepEqual(calls.splice(0), [["mission", "brief"]]);

  // A world page inheriting a hidden journal: its own default becomes Observer, the journal's owner and None kept.
  const journal = { ownership: { default: 0, u1: 3, u2: 0 } };
  const sibling = pageOf("other", { default: -1 }, journal);
  const handout = pageOf("map", { default: -1 }, journal);
  assert.equal(await showPage(handout, deps), "shown to Mara");
  assert.deepEqual(calls.splice(0), [
    ["update", "map", { "ownership.default": 2, "ownership.u1": 3, "ownership.u2": 0 }],
    ["open", "map"]
  ]);
  // Its sibling and the journal are untouched.
  assert.deepEqual([sibling.ownership, journal.ownership], [{ default: -1 }, { default: 0, u1: 3, u2: 0 }]);

  // Already read by default: opened only, nothing written.
  assert.equal(await showPage(pageOf("open", { default: 2 }, journal), deps), "shown to players");
  assert.deepEqual(calls.splice(0), [["open", "open"]]);

  // Every player set to None on the page itself: opened, then refused, since nobody can read it.
  await assert.rejects(showPage(pageOf("hid", { default: 0, u1: 0, u2: 0 }, journal), deps), /no player can read it/);
  // A compendium page, or a whole journal, is refused before anything is written.
  await assert.rejects(
    showPage({ ...pageOf("c", { default: 0 }, journal), pack: "world.x" }, deps),
    /could not be shown/
  );
  await assert.rejects(showPage({ documentName: "JournalEntry", name: "J" }, deps), /not the whole journal/);
  assert.deepEqual(calls.splice(0), [
    ["update", "hid", { "ownership.default": 2 }],
    ["open", "hid"]
  ]);
});
