/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** Play's story-scene views and plan (docs/design/gc-console.md 4.3, 6.6, 6.7, plan v18 19.2): At stake, the closing
 * list, the Next story scene plan, What happened, fights and the map offer, and most of the operations built on them;
 * test-missions-next-story-scene.mjs keeps the rest. */
import test from "node:test";
import assert from "node:assert/strict";
import { missionCounts } from "../module/apps/gc/missions/counts.mjs";
import { digestOf, registerMissionOp } from "../module/apps/gc/missions/ops-core.mjs";
import { completeMissionRecord, missionRecordProblems } from "../module/apps/gc/missions/record.mjs";
import {
  atStake,
  closeStoryScene,
  closingRows,
  actorRowKeys,
  facedChanges,
  ranDramaticChanges,
  rowId,
  rowStateChanges,
  shownKey,
  storySceneLong,
  storySceneNoteChanges
} from "../module/apps/gc/missions/plans/closing.mjs";
import {
  nextStorySceneChanged,
  nextStorySceneChanges,
  nextStorySceneLines,
  clockMove,
  missionUndoTrusted,
  clockStepPlan,
  findUndoNote,
  refundReceipt,
  mapOffer,
  nextStoryScenePlan,
  nextExtraTitle,
  offeredMapLines,
  droppedDramaticChanges,
  undoNextStorySceneChanges
} from "../module/apps/gc/missions/plans/next-story-scene.mjs";
import { makeServer, settle } from "./lib/missions-ops-world.mjs";
import { begun, mission } from "./lib/missions-story-fixture.mjs";

const playing = { scene: "initial", storySceneId: "a2", dramatic: false };
const apply = (record, patch) => completeMissionRecord({ ...record, ...patch });
const set = (record, kind, key, state, sceneState = playing) =>
  apply(record, rowStateChanges(record, { kind, key, state }, sceneState));

/** The write path's engine with Next story scene's operations, effects stubbed and recorded. */
function world(record = mission()) {
  const server = makeServer({
    mission: { ...record, missionId: "j1", rev: 3, pending: null },
    journals: { j1: { name: "Cold Lantern", record } }
  });
  server.settings.sceneState = { ...playing };
  const ops = new Map(),
    effects = new Map(),
    ran = [];
  const digest = current => digestOf(nextStorySceneLines(current.record, current.sceneState));
  registerMissionOp(
    "nextStoryScene",
    { writes: ["mission", "sceneState"], digest, changed: nextStorySceneChanged, apply: nextStorySceneChanges },
    { into: ops }
  );
  registerMissionOp(
    "undoNextStoryScene",
    { writes: ["mission", "sceneState"], apply: undoNextStorySceneChanges },
    { into: ops }
  );
  registerMissionOp(
    "setRowState",
    {
      writes: ["mission"],
      apply: (current, args) => ({ record: rowStateChanges(current.record, args, current.sceneState) })
    },
    { into: ops }
  );
  effects.set("storyScenePeriod", async (args, tools) => {
    ran.push(["period", args.before]);
    await tools.world.setSetting("usagePeriods", { scene: "p2" });
    await tools.world.setSetting("sceneState", { ...args.sceneState, scene: "p2" });
  });
  effects.set("storySceneRevert", async (args, tools) => {
    ran.push(["revert", args.period]);
    await tools.world.setSetting("usagePeriods", { scene: args.sceneState?.scene ?? "initial" });
    await tools.world.setSetting("sceneState", args.sceneState);
  });
  effects.set("storySceneMap", async args => void ran.push(["map", args.sceneId]));
  effects.set("storySceneClock", async args => void ran.push(["clock", args.to]));
  effects.set("storySceneUndoNote", async args => void ran.push(["note", args]));
  return { server, ran, engine: server.client("ana", { registries: { ops, effects } }).ops };
}

test("At stake lists a story scene's rows in their start states", () => {
  const { here, all } = atStake(mission(), "a2");
  assert.deepEqual(
    here.map(row => [row.name, row.state]),
    [
      ["Board the ship", "open"],
      ["Find the manifest", "open"],
      ["Alarm grid", "counted"],
      ["Dr. Kray", "notfaced"],
      ["Dock guard", "notfaced"],
      ["The Notary", "notfaced"]
    ]
  );
  assert.equal(all.length, 6);
  assert.deepEqual(
    here[0].choices.map(choice => [choice.label, choice.selected]),
    [
      ["Open", true],
      ["Done", false],
      ["Not here", false]
    ]
  );
  assert.equal(here[3].choices[1].label, "Faced here");
  assert.equal(here[4].choices[1].label, "Faced");
  assert.equal(storySceneLong(mission(), "a2"), "Story scene 2: Docks at night");
  assert.equal(storySceneLong(mission(), "a0"), "Intel Phase");
});

test("a state choice keeps the engine's marks in step", () => {
  let record = set(mission(), "objective", "o1", "done");
  assert.equal(record.storyScenes.a2.played.rows.o1, "done");
  assert.deepEqual(
    [record.objectives[0].complete, record.objectives[0].doneIn],
    [true, "a2"],
    "Done sets complete and where"
  );
  record = set(record, "antagonist", "kray", "faced");
  assert.equal(record.antagonists[0].encountered, true);
  record = set(record, "complication", "sec1", "overcome");
  assert.equal(record.security[0].overcomeIn, "a2");
  assert.deepEqual(missionRecordProblems(record), []);
  // Leaving the closing state clears the mark, since no other story scene gives it.
  record = set(record, "objective", "o1", "open");
  assert.deepEqual([record.objectives[0].complete, record.objectives[0].doneIn], [false, null]);
  record = set(record, "antagonist", "kray", "notfaced");
  assert.equal(record.antagonists[0].encountered, false);
  record = set(record, "complication", "sec1", "bypassed");
  assert.equal(record.security[0].overcomeIn, null);
  assert.equal(missionCounts(record).complications.sec1.half, 1);
});

test("a mark the GC set by other means stays when an unrelated state changes", () => {
  const record = mission();
  record.objectives[0].complete = true;
  const after = set(record, "objective", "o1", "nothere");
  assert.equal(after.objectives[0].complete, true);
});

test("a row closed earlier is muted with Count here; a type faced earlier has no choice", () => {
  let record = set(mission(), "objective", "o2", "done");
  record = set(record, "antagonist", "guard", "faced");
  record = set(record, "complication", "sec1", "overcome");
  // On to the Cellar (3), which lists o2 and the guard; then the Rooftop (4), which lists the alarm.
  record.storyScenes.a3.played = begun(4);
  const cellar = atStake(record, "a3");
  const o2 = cellar.here.find(row => row.key === "o2"),
    guard = cellar.here.find(row => row.key === "guard"),
    alarm = cellar.all.find(row => row.key === "sec1");
  assert.deepEqual([o2.choices, o2.muted, o2.countHere], [null, "done in 2", true]);
  assert.deepEqual([guard.choices, guard.muted, guard.countHere], [null, "faced in 2 (pays once)", false]);
  assert.deepEqual([alarm.choices, alarm.muted, alarm.countHere], [null, "overcome in 2", true]);
  const kray = cellar.all.find(row => row.key === "kray");
  assert.deepEqual([kray.muted, kray.countHere], ["not listed here", true]);
  // An open objective or a complication the story scene does not list reads the same, never "done in".
  for (const row of cellar.all.filter(row => !row.listed && !row.state && row.kind !== "antagonist"))
    assert.ok(row.muted === "not listed here" || /^(done|overcome) in \S/.test(row.muted), row.muted);
  // Count here gives the row a state in this story scene without listing it.
  const counted = set(record, "antagonist", "kray", "faced", { storySceneId: "a3" });
  assert.deepEqual(counted.storyScenes.a3.antagonists, [{ key: "guard" }]);
  assert.equal(atStake(counted, "a3").here.find(row => row.key === "kray").state, "faced");
  // Set back, it leaves the panel's list and keeps its choice in All at stake.
  const back = set(counted, "antagonist", "kray", "notfaced", { storySceneId: "a3" });
  assert.equal(
    atStake(back, "a3").here.find(row => row.key === "kray"),
    undefined
  );
  assert.ok(atStake(back, "a3").all.find(row => row.key === "kray").choices);
  // Only the story scene that faced the type can clear it.
  const cleared = set(record, "antagonist", "guard", "notfaced");
  assert.equal(cleared.antagonists[1].encountered, false);
});

test("the closing list ticks what counts, done rows first", () => {
  let record = set(mission(), "objective", "o1", "done");
  record = set(record, "complication", "sec1", "bypassed");
  record = set(record, "antagonist", "kray", "faced");
  record = set(record, "antagonist", "guard", "faced");
  const closing = closingRows(record, "a2", {
    fought: {
      [rowId("antagonist", "kray")]: "fought in rounds 1-3",
      [rowId("antagonist", "guard")]: "fought in round 1"
    }
  });
  assert.equal(closing.label, "Story scene 2: Docks at night");
  assert.equal(closing.countLabel, "Count it toward the mission (2 of 4 played after)");
  assert.deepEqual(
    closing.rows.map(row => [row.ticked, `${row.name} (${row.note})`]),
    [
      [true, "Board the ship (done)"],
      [true, "Alarm grid (bypassed: half)"],
      [true, "Find the manifest (open, not done yet)"],
      [true, "Dr. Kray (faced here: fought in rounds 1-3)"],
      [true, "Dock guard (faced: fought in round 1; pays once)"],
      [false, "The Notary (listed, not faced)"]
    ]
  );
  assert.equal(closing.rows[0].other, "not here");
  assert.equal(closing.rows[3].other, "not faced");
  assert.equal(closing.rows[2].paysWhenDone, true);
  assert.equal(closingRows(record, "a0").countLabel, null, "the Intel Phase never counts");
  assert.equal(closingRows(record, "a4"), null);
});

test("ending a story scene keeps the GC's own words for what happened, and Undo takes them back", async () => {
  const record = mission();
  assert.equal(closingRows(record, "a2").happened, "");
  const told = apply(record, closeStoryScene(record, "a2", { note: "  They talked their way past the guard. " }).patch);
  assert.equal(told.storyScenes.a2.played.note, "They talked their way past the guard.");
  assert.equal(closingRows(told, "a2").happened, "They talked their way past the guard.");
  // No note sent leaves it; an empty one clears it.
  assert.equal(
    apply(told, closeStoryScene(told, "a2", {}).patch).storyScenes.a2.played.note,
    told.storyScenes.a2.played.note
  );
  assert.equal(apply(told, closeStoryScene(told, "a2", { note: "" }).patch).storyScenes.a2.played.note, undefined);

  const { server, ran, engine } = world();
  const digest = digestOf(nextStorySceneLines(server.settings.mission, playing));
  await engine.missionOp("nextStoryScene", { fromId: "a2", next: { id: "a3" }, note: "Bribed the porter" }, { digest });
  await settle();
  assert.equal(server.settings.mission.storyScenes.a2.played.note, "Bribed the porter");
  const note = ran.at(-1)[1];
  const now = { record: server.settings.mission, sceneState: server.settings.sceneState };
  const undone = undoNextStorySceneChanges(now, { undo: note.undo });
  assert.equal(apply(now.record, undone.record).storyScenes.a2.played.note, undefined);
  // A note edited since counts as a correction: Undo refuses rather than lose it.
  const edited = structuredClone(now);
  edited.record.storyScenes.a2.played.note = "Bribed the porter, then the cook";
  assert.throws(() => undoNextStorySceneChanges(edited, { undo: note.undo }), /was changed since/);
});

test("the Next story scene plan gives every line of the dialog", () => {
  const record = mission();
  const plan = nextStoryScenePlan(record, {
    sceneState: playing,
    carrying: ["Dock guard 2", "Dock guard 3"],
    mapNames: { m3: "Cellar" },
    baseXP: variant => (variant.storyScenes.a3.dramaticBypassed ? 1375 : 1325),
    number: value => value.toLocaleString("en-US")
  });
  assert.equal(plan.ending.id, "a2");
  assert.deepEqual(
    plan.choices.map(choice => choice.label),
    ["Cellar (3), planned next, dramatic", "Rooftop escape (4)"]
  );
  assert.deepEqual(plan.choices[0].map, { id: "m3", name: "Cellar" });
  assert.equal(plan.choices[0].dramatic.label, "Run it dramatic, as planned (p.435)");
  assert.equal(plan.choices[0].dramatic.unticked, "At End: bypassed 1,375; did not come up 1,325 (p.435)");
  assert.equal(plan.choices[1].dramatic.label, "Make it dramatic (4 GC dice, no XP, p.398)");
  // With no pool given the paid choice is offered; a pool short of the cost switches it off with the reason.
  assert.equal(plan.choices[1].dramatic.unavailable, null);
  const short = nextStoryScenePlan(record, { sceneState: { storySceneId: "a2" }, gcDice: 3, dramaticCost: 4 });
  assert.equal(short.choices[1].dramatic.unavailable, "The GC has 3 of the 4 action dice this costs.");
  assert.equal(short.extra.dramatic.unavailable, "The GC has 3 of the 4 action dice this costs.");
  assert.equal(short.choices[0].dramatic.unavailable, undefined);
  assert.equal(
    nextStoryScenePlan(record, { sceneState: { storySceneId: "a2" }, gcDice: 4 }).extra.dramatic.unavailable,
    null
  );
  assert.equal(
    plan.choices[1].skips,
    "Cellar (3) has not been played. It stays in the plan and earns nothing unless played."
  );
  assert.equal(plan.choices[0].skips, null);
  assert.equal(plan.extra.label, "An extra story scene");
  assert.deepEqual(plan.changes, [
    "Abilities usable once per story scene come back.",
    "Standard NPCs' damage clears: Dock guard 2, Dock guard 3.",
    "The dramatic state ends, if one was running."
  ]);
  assert.equal(plan.noneLeft, null);
  assert.deepEqual(plan.reminders, []);
});

test("the plan refuses when ended or in a fight, and reminds about gear and Caliber", () => {
  const ended = mission({ state: "ended", active: false, ended: true });
  assert.match(nextStoryScenePlan(ended, { sceneState: playing }).refuse, /Cold Lantern has ended/);
  assert.match(nextStoryScenePlan(mission(), { sceneState: playing, fight: true }).refuse, /fight/);
  assert.match(nextStoryScenePlan(null).refuse, /No mission/);
  const intel = mission();
  for (const id of ["a1", "a2"]) intel.storyScenes[id].played = null;
  intel.storyScenes.a0.played = begun(1);
  const plan = nextStoryScenePlan(intel, { sceneState: { storySceneId: "a0" }, caliber: "II", caliberRose: "III" });
  assert.equal(plan.ending.countLabel, null);
  assert.deepEqual(plan.reminders, [
    "Mission gear: agents spend their picks on their sheets (Caliber II, p.423)",
    "Caliber rose to III: the team may swap mission gear (p.398)"
  ]);
  const flashback = mission();
  flashback.storyScenes.a4.style = "Flashback";
  assert.equal(nextStoryScenePlan(flashback, { sceneState: playing }).choices[1].clock, false);
  const done = mission();
  for (const id of ["a3", "a4"]) done.storyScenes[id].played = begun(9);
  const last = nextStoryScenePlan(done, { sceneState: playing });
  assert.deepEqual(last.choices, []);
  assert.match(last.noneLeft, /All planned story scenes are played/);
});

test("a mission with no plan offers only an extra story scene", () => {
  const record = mission({ storyScenes: {} });
  const plan = nextStoryScenePlan(record, { sceneState: {} });
  assert.equal(plan.ending, null);
  assert.deepEqual(plan.choices, []);
  const changes = nextStorySceneChanges(
    { record, sceneState: {} },
    { fromId: null, next: { extra: { id: "x1", title: "" } } }
  );
  assert.equal(changes.record.scenesPlayed, 2);
  assert.equal(changes.record.storyScenes.x1.extra, true);
  assert.equal(changes.record.storyScenes.x1.title, "Extra story scene 1");
  assert.equal(nextStoryScenePlan(record, { sceneState: {} }).extra.untitled, "Extra story scene 1");
  // An extra kept in the plan by an Undo keeps its name, and the next untitled one does not reuse it.
  const kept = structuredClone(record);
  kept.storyScenes.k1 = { title: "Extra story scene 1", kind: "standard", order: 9 };
  assert.equal(nextExtraTitle(kept), "Extra story scene 2");
});

test("the digest lines move with a row's state and the plan, not with ticks", () => {
  const record = mission();
  const lines = nextStorySceneLines(record, playing);
  assert.notEqual(digestOf(lines), digestOf(nextStorySceneLines(set(record, "objective", "o2", "done"), playing)));
  const renamed = mission();
  renamed.storyScenes.a4.title = "Rooftop";
  assert.notEqual(digestOf(lines), digestOf(nextStorySceneLines(renamed, playing)));
  assert.equal(digestOf(lines), digestOf(nextStorySceneLines(mission({ notes: "x" }), playing)));
  // What the dialog shows or acts on: a row's name, and a story scene's style (a flashback takes no clock step).
  const styled = mission();
  styled.storyScenes.a4.style = "Flashback";
  assert.notEqual(digestOf(lines), digestOf(nextStorySceneLines(styled, playing)));
  const named = mission();
  named.objectives[0].name = "Board the freighter";
  assert.notEqual(digestOf(lines), digestOf(nextStorySceneLines(named, playing)));
  // The ending story scene's What happened line: the dialog sends its field back.
  const noted = mission();
  noted.storyScenes.a2.played = { ...noted.storyScenes.a2.played, note: "Kray got away" };
  assert.notEqual(digestOf(lines), digestOf(nextStorySceneLines(noted, playing)));
});

test("a fight marks its NPCs faced in the story scene being played", () => {
  const record = mission();
  const patch = facedChanges(record, { keys: ["kray", "guard"] }, playing);
  const after = apply(record, patch);
  assert.deepEqual(after.storyScenes.a2.played.rows, { kray: "faced", guard: "faced" });
  assert.deepEqual(
    after.antagonists.map(entry => entry.encountered),
    [true, true, false]
  );
  assert.equal(facedChanges(after, { keys: ["kray", "guard"] }, playing), null, "a second round changes nothing");
  // The Cellar lists the guard too: a type faced earlier pays once and is left alone; Kray is faced again there.
  after.storyScenes.a3.played = begun(4);
  const cellar = apply(after, facedChanges(after, { keys: ["kray", "guard"] }, { storySceneId: "a3" }));
  assert.deepEqual(cellar.storyScenes.a3.played.rows, { kray: "faced" });
  assert.deepEqual(cellar.storyScenes.a3.antagonists, [{ key: "guard" }], "a fight lists nobody by itself");
  // The end-of-fight offer lists the NPC in the story scene, then marks it.
  const listed = apply(after, facedChanges(after, { keys: ["notary"], list: true }, { storySceneId: "a3" }));
  assert.deepEqual(listed.storyScenes.a3.antagonists, [
    { key: "guard" },
    { key: "notary", place: null, mayTurnUp: false }
  ]);
  assert.equal(listed.storyScenes.a3.played.rows.notary, "faced");
  assert.equal(listed.antagonists[2].encountered, true);
  assert.deepEqual(missionRecordProblems(listed), []);
});

test("with no story scene in play a fight marks the row met, as today; an ended mission is left alone", () => {
  const record = mission({ storyScenes: {} });
  const after = apply(record, facedChanges(record, { keys: ["guard"] }, {}));
  assert.equal(after.antagonists[1].encountered, true);
  assert.equal(facedChanges(after, { keys: ["guard"] }, {}), null);
  assert.equal(
    facedChanges(mission({ state: "ended", active: false, ended: true }), { keys: ["guard"] }, playing),
    null
  );
  assert.equal(facedChanges(mission(), { keys: ["nobody"] }, playing), null);
});

test("a map made active is offered when another story scene lists it", () => {
  const record = mission();
  assert.deepEqual(mapOffer(record, playing, "m3"), { storySceneId: "a3", mapId: "m3", label: "Cellar (3)" });
  assert.equal(mapOffer(record, playing, "m2"), null, "the map of the story scene being played");
  assert.equal(mapOffer(record, playing, "elsewhere"), null);
  // A map listed twice offers the next unplayed one; once all are played there is nothing to offer.
  record.storyScenes.a4.maps = ["m3"];
  record.storyScenes.a3.played = begun(4, { closed: true });
  assert.equal(mapOffer(record, playing, "m3").storySceneId, "a4");
  record.storyScenes.a4.played = begun(5, { closed: true });
  assert.equal(mapOffer(record, playing, "m3"), null);
  assert.equal(mapOffer(mission({ state: "ended", active: false, ended: true }), playing, "m3"), null);
});

test("the panel's What happened line is saved on a played story scene; an Undo refuses rather than lose it", async () => {
  const record = mission();
  const saved = apply(record, storySceneNoteChanges(record, { sceneId: "a2", note: " Lost the tail at the market " }));
  assert.equal(saved.storyScenes.a2.played.note, "Lost the tail at the market");
  assert.equal(
    apply(saved, storySceneNoteChanges(saved, { sceneId: "a2", note: "" })).storyScenes.a2.played.note,
    undefined
  );
  assert.throws(() => storySceneNoteChanges(record, { sceneId: "a4", note: "x" }), /has not been played/);
  // A note typed for one play of the story scene is refused once the scene was taken back and played again.
  const play = record.storyScenes.a2.played.play ?? "";
  const run = `${record.recordId ?? ""}:${record.startedAt ?? ""}`;
  assert.ok(storySceneNoteChanges(record, { sceneId: "a2", note: "x", run, play }));
  assert.throws(() => storySceneNoteChanges(record, { sceneId: "a2", note: "x", run, play: "other" }), /played again/);
  assert.throws(() => storySceneNoteChanges(record, { sceneId: "a2", note: "x", run: "r:0", play }), /played again/);
  assert.ok(storySceneNoteChanges(saved, { sceneId: "a2", note: "y", was: "Lost the tail at the market" }));
  assert.throws(() => storySceneNoteChanges(saved, { sceneId: "a2", note: "y", was: "" }), /changed What happened/);

  const { server, ran, engine } = world();
  const digest = digestOf(nextStorySceneLines(server.settings.mission, playing));
  await engine.missionOp("nextStoryScene", { fromId: "a2", next: { id: "a3" } }, { digest });
  await settle();
  const note = ran.at(-1)[1];
  const now = { record: server.settings.mission, sceneState: server.settings.sceneState };
  const told = structuredClone(now);
  told.record.storyScenes.a3.played.note = "Found the ledger";
  assert.throws(() => undoNextStorySceneChanges(told, { undo: note.undo }), /What happened note/);
});

test("untitled extra story scenes are numbered in the order they are made", () => {
  const record = mission();
  assert.equal(nextExtraTitle(record), "Extra story scene 1");
  record.storyScenes.x1 = { ...record.storyScenes.a3, extra: true, title: "Rooftop chase" };
  assert.equal(nextExtraTitle(record), "Extra story scene 2");
});
test("an extra story scene is made, played and removed again by its Undo", async () => {
  const { server, ran, engine } = world();
  const digest = digestOf(nextStorySceneLines(server.settings.mission, playing));
  const before = server.settings.mission;
  const done = await engine.missionOp(
    "nextStoryScene",
    { fromId: "a2", counted: false, next: { extra: { id: "x9", title: "Back alley" } }, dramatic: true },
    { digest }
  );
  await settle();
  assert.equal(done.result.label, "Extra: Back alley");
  assert.equal(done.result.ranDramatic, false, "a paid dramatic scene is not a scripted one");
  const after = server.settings.mission;
  assert.equal(after.scenesPlayed, 1, "an uncounted transition does not count");
  assert.equal(after.storyScenes.a2.played.counted, false);
  assert.equal(after.storyScenes.x9.extra, true);
  // A fight in the extra story scene faced the guard; taking the story scene back takes that mark with it.
  await engine.missionOp("setRowState", { kind: "antagonist", key: "guard", state: "faced" });
  assert.equal(server.settings.mission.antagonists[1].encountered, true);
  const note = ran.find(entry => entry[0] === "note")[1];
  await engine.missionOp("undoNextStoryScene", { undo: note.undo, sceneState: note.sceneState });
  await settle();
  const back = server.settings.mission;
  assert.equal(back.storyScenes.x9, undefined);
  assert.deepEqual(back.storyScenes, before.storyScenes);
  assert.equal(back.antagonists[1].encountered, false);
  // Once a later story scene has begun the note refuses.
  const late = await engine.missionOp("undoNextStoryScene", { undo: note.undo, sceneState: note.sceneState });
  assert.equal(late.status, "refused");
  assert.match(late.message, /no longer be taken back/);
});

test("a played-scene correction with journalId writes the filed mission, not the one in play", async () => {
  const { server, engine } = world();
  server.journals.set("j0", {
    id: "j0",
    folderId: null,
    name: "Old Lantern",
    record: mission({ state: "filed", active: false, ended: true })
  });
  const inPlay = JSON.stringify(server.settings.mission);
  const done = await engine.missionOp("setRowState", {
    journalId: "j0",
    kind: "objective",
    key: "o1",
    state: "done",
    sceneId: "a2"
  });
  await settle();
  assert.notEqual(done.status, "refused", done.message);
  assert.equal(server.journals.get("j0").record.storyScenes.a2.played.rows.o1, "done");
  assert.equal(JSON.stringify(server.settings.mission), inPlay, "the mission in play is untouched");
});

test("Next story scene refuses when a shown line changed, and when the next one was played", async () => {
  const { server, engine } = world();
  const digest = digestOf(nextStorySceneLines(server.settings.mission, playing));
  await engine.missionOp("setRowState", { kind: "objective", key: "o2", state: "done" });
  const stale = await engine.missionOp("nextStoryScene", { fromId: "a2", next: { id: "a3" } }, { digest });
  assert.equal(stale.status, "changed");
  assert.match(stale.message, /changed while this was open/);
  const fresh = digestOf(nextStorySceneLines(server.settings.mission, playing));
  const played = await engine.missionOp("nextStoryScene", { fromId: "a2", next: { id: "a1" } }, { digest: fresh });
  assert.equal(played.status, "refused");
  assert.match(played.message, /already been played/);
  const moved = await engine.missionOp("nextStoryScene", { fromId: "a1", next: { id: "a3" } }, { digest: fresh });
  assert.equal(moved.status, "refused");
  assert.match(moved.message, /now Docks at night \(2\)/);
});

test("Undo refuses after an End and Resume, and after the ended story scene was corrected", async () => {
  const { server, ran, engine } = world();
  const digest = digestOf(nextStorySceneLines(server.settings.mission, playing));
  await engine.missionOp("nextStoryScene", { fromId: "a2", next: { id: "a3" } }, { digest });
  await settle();
  const note = ran.at(-1)[1];
  const now = { record: server.settings.mission, sceneState: server.settings.sceneState };
  assert.ok(undoNextStorySceneChanges(now, { undo: note.undo }));
  const resumed = structuredClone(now);
  resumed.record.storyScenes.a3.played.closed = true;
  assert.throws(() => undoNextStorySceneChanges(resumed, { undo: note.undo }), /ended since/);
  const corrected = structuredClone(now);
  corrected.record.storyScenes.a2.played.rows = { o1: "done" };
  assert.throws(() => undoNextStorySceneChanges(corrected, { undo: note.undo }), /was changed since/);
});
test("a press on a row drawn for an earlier story scene is refused; the count tick starts from the stored count", () => {
  const record = mission();
  assert.throws(
    () => rowStateChanges(record, { kind: "objective", key: "o1", state: "done", shownIn: "a1" }, playing),
    /Another story scene has begun/
  );
  assert.ok(rowStateChanges(record, { kind: "objective", key: "o1", state: "done", shownIn: "a2" }, playing));
  assert.equal(closingRows(record, "a2").counted, true);
  record.storyScenes.a2.played = begun(3, { counted: false, closed: true });
  assert.equal(closingRows(record, "a2").counted, false);
  assert.equal(closingRows(record, "a0").counted, false);
});
test("ending a story scene counts it once, also after a Resume", () => {
  const record = set(mission(), "objective", "o1", "done");
  const first = closeStoryScene(record, "a2", { rows: { [rowId("objective", "o1")]: false } });
  const after = apply(record, first.patch);
  assert.equal(after.scenesPlayed, 2);
  assert.equal(after.storyScenes.a2.played.closed, true);
  assert.equal(after.storyScenes.a2.played.rows.o1, "nothere");
  assert.equal(after.objectives[0].complete, false, "an unticked Done is not done here");
  assert.deepEqual(first.undo.marks, [
    {
      list: "objectives",
      key: "o1",
      before: { complete: true, doneIn: "a2" },
      absent: [],
      after: { complete: false, doneIn: null }
    }
  ]);
  // A tick that changes no mark keeps none: its Undo has nothing of the row's to put back.
  assert.deepEqual(closeStoryScene(record, "a2", { rows: { [rowId("objective", "o2")]: false } }).undo.marks, []);
  // End, Resume, End again: the same story scene is not counted twice.
  const again = closeStoryScene(after, "a2", {});
  assert.equal(apply(after, again.patch).scenesPlayed, 2);
  // Ended uncounted the second time: it comes off the count, and its states stay.
  const uncounted = closeStoryScene(after, "a2", { counted: false, rows: { [rowId("objective", "o2")]: false } });
  const off = apply(after, uncounted.patch);
  assert.equal(off.scenesPlayed, 1);
  assert.equal(off.storyScenes.a2.played.counted, false);
  assert.equal(off.storyScenes.a2.played.rows.o2, undefined);
  // The Intel Phase never raises the count.
  const intel = mission();
  intel.storyScenes.a0.played = begun(1);
  assert.equal(closeStoryScene(intel, "a0", {}).patch.scenesPlayed, undefined);
});
test("Undo keeps a mark corrected since, and an extra story scene planned further since", async () => {
  const { server, ran, engine } = world();
  await engine.missionOp("setRowState", { kind: "objective", key: "o1", state: "done" });
  const digest = digestOf(nextStorySceneLines(server.settings.mission, playing));
  await engine.missionOp(
    "nextStoryScene",
    { fromId: "a2", next: { extra: { id: "x1", title: "Chase" } }, rows: { [rowId("objective", "o1")]: false } },
    { digest }
  );
  await settle();
  const note = ran.at(-1)[1];
  const now = { record: server.settings.mission, sceneState: server.settings.sceneState };
  assert.equal(now.record.objectives[0].complete, false);
  // Untouched since: the mark comes back and the extra story scene goes.
  const plain = apply(now.record, undoNextStorySceneChanges(now, { undo: note.undo }).record);
  assert.equal(plain.objectives[0].complete, true);
  assert.equal(plain.objectives[0].doneIn, "a2");
  assert.equal(plain.storyScenes.x1, undefined);
  // The objective was marked done in an earlier story scene since: that correction stays.
  const corrected = structuredClone(now);
  corrected.record.objectives[0] = { ...corrected.record.objectives[0], complete: true, doneIn: "a1" };
  const kept = apply(corrected.record, undoNextStorySceneChanges(corrected, { undo: note.undo }).record);
  assert.equal(kept.objectives[0].doneIn, "a1");
  // The extra story scene was given a map since: it stays in the plan, unplayed.
  const planned = structuredClone(now);
  planned.record.storyScenes.x1.maps = ["m9"];
  const still = apply(planned.record, undoNextStorySceneChanges(planned, { undo: note.undo }).record);
  assert.deepEqual(still.storyScenes.x1.maps, ["m9"]);
  assert.equal(still.storyScenes.x1.played, null);
  // ...as a planned story scene the GC can choose again.
  assert.equal(still.storyScenes.x1.extra, false);
  assert.ok(nextStoryScenePlan(still, { sceneState: playing }).choices.some(choice => choice.id === "x1"));
});
test("Undo keeps a mark corrected by hand after the new story scene gave it", async () => {
  const { server, ran, engine } = world();
  const digest = digestOf(nextStorySceneLines(server.settings.mission, playing));
  await engine.missionOp("nextStoryScene", { fromId: "a2", next: { id: "a3" } }, { digest });
  await settle();
  const note = ran.at(-1)[1];
  const sceneState = server.settings.sceneState;
  // Done in the new story scene, then the GC sets where it was done by hand.
  let record = apply(
    server.settings.mission,
    rowStateChanges(server.settings.mission, { kind: "objective", key: "o2", state: "done" }, sceneState)
  );
  assert.equal(record.objectives.find(entry => entry.key === "o2" || entry.id === "o2").doneIn, "a3");
  const corrected = structuredClone(record);
  const o2 = corrected.objectives.find(entry => entry.key === "o2" || entry.id === "o2");
  o2.doneIn = "a2";
  const undone = apply(
    corrected,
    undoNextStorySceneChanges({ record: corrected, sceneState }, { undo: note.undo }).record
  );
  const after = undone.objectives.find(entry => entry.key === "o2" || entry.id === "o2");
  assert.deepEqual([after.complete, after.doneIn], [true, "a2"]);
  // Not corrected: the mark goes with the story scene that gave it.
  const plain = apply(record, undoNextStorySceneChanges({ record, sceneState }, { undo: note.undo }).record);
  assert.equal(plain.objectives.find(entry => entry.key === "o2" || entry.id === "o2").complete, false);
});
test("an Undo puts the map and clock back only from where its step left them", async () => {
  const { server, ran, engine } = world();
  const digest = digestOf(nextStorySceneLines(server.settings.mission, playing));
  await engine.missionOp(
    "nextStoryScene",
    { fromId: "a2", next: { id: "a3" }, activateMap: "m3", clockTo: 7200 },
    { digest }
  );
  await settle();
  const note = ran.at(-1)[1];
  assert.deepEqual([note.mapAfter, note.clockAfter], ["m3", 7200]);
  const undone = undoNextStorySceneChanges(
    { record: server.settings.mission, sceneState: server.settings.sceneState },
    { undo: note.undo, mapId: "m2", mapAfter: note.mapAfter, clockTo: 3600, clockAfter: note.clockAfter }
  );
  assert.deepEqual(undone.pending.then.slice(1), [
    { effect: "storySceneMap", args: { sceneId: "m2", onlyFrom: "m3" } },
    { effect: "storySceneClock", args: { to: 3600, back: true, onlyFrom: 7200 } }
  ]);
  // The clock step moves only toward its target, and a step back only from where the step left the clock: the
  // note is given the time to go back to only when the step moved it (clockMove 0: nothing to take back).
  assert.deepEqual(
    [clockMove(3600, { to: 7200 }), clockMove(7200, { to: 7200 }), clockMove(9000, { to: 7200 })],
    [3600, 0, 0]
  );
  assert.equal(clockMove(7200, { to: 3600, back: true, onlyFrom: 7200 }), -3600);
  assert.equal(clockMove(9000, { to: 3600, back: true, onlyFrom: 7200 }), 0);
});
test("state choices refuse outside a played story scene of an Active mission", () => {
  const ended = mission({ state: "ended", active: false, ended: true });
  assert.throws(() => rowStateChanges(ended, { kind: "objective", key: "o1", state: "done" }, playing), /has ended/);
  // Named played story scene: the GC fixes it after the fact, Ended or Filed (plan 19.1).
  const fixed = rowStateChanges(ended, { kind: "objective", key: "o1", state: "done", sceneId: "a2" }, playing);
  assert.equal(fixed.storyScenes.a2.played.rows.o1, "done");
  const filed = mission({ state: "filed", active: false, ended: true });
  assert.equal(
    rowStateChanges(filed, { kind: "objective", key: "o1", state: "done", sceneId: "a2" }, {}).storyScenes.a2.played
      .rows.o1,
    "done"
  );
  assert.throws(
    () =>
      rowStateChanges(
        mission({ state: "planned", active: false }),
        { kind: "objective", key: "o1", state: "done", sceneId: "a2" },
        {}
      ),
    /No mission is in play/
  );
  assert.throws(
    () => rowStateChanges(mission(), { kind: "objective", key: "o1", state: "done", sceneId: "a4" }, playing),
    /has not been played/
  );
  assert.throws(
    () => rowStateChanges(mission(), { kind: "objective", key: "gone", state: "done" }, playing),
    /no longer/
  );
  assert.throws(
    () => rowStateChanges(mission(), { kind: "objective", key: "o1", state: "faced" }, playing),
    RangeError
  );
});
test("a type faced in a story scene closed uncounted can still be faced, and paid, in a later one", () => {
  let record = set(mission(), "antagonist", "guard", "faced");
  record = apply(record, closeStoryScene(record, "a2", { counted: false }).patch);
  record.storyScenes.a3.played = begun(4);
  const later = { storySceneId: "a3", dramatic: false };
  const row = atStake(record, "a3").here.find(entry => entry.key === "guard");
  assert.ok(row.choices, "the choice is offered: the uncounted story scene gave no credit");
  const patch = facedChanges(record, { keys: ["guard"] }, later);
  assert.equal(patch.storyScenes.a3.played.rows.guard, "faced");
  // Counted, the earlier story scene keeps the once-per-mission credit.
  let counted = set(mission(), "antagonist", "guard", "faced");
  counted = apply(counted, closeStoryScene(counted, "a2", {}).patch);
  counted.storyScenes.a3.played = begun(4);
  assert.equal(facedChanges(counted, { keys: ["guard"] }, later), null);
});
test("closing a story scene uncounted takes back the reward of an NPC faced only there; counting it again gives it back", () => {
  const record = set(mission(), "antagonist", "guard", "faced");
  assert.equal(record.antagonists[1].encountered, true);
  const closed = closeStoryScene(record, "a2", { counted: false });
  const off = apply(record, closed.patch);
  assert.equal(off.antagonists[1].encountered, false);
  assert.deepEqual(closed.undo.marks, [
    { list: "antagonists", key: "guard", before: { encountered: true }, absent: [], after: { encountered: false } }
  ]);
  // End, Resume, End counted: the reward is back.
  assert.equal(apply(off, closeStoryScene(off, "a2", {}).patch).antagonists[1].encountered, true);
  // Faced in another counted story scene too: the reward stays.
  const twice = set(mission(), "antagonist", "kray", "faced");
  twice.storyScenes.a1.played.rows = { kray: "faced" };
  assert.equal(apply(twice, closeStoryScene(twice, "a2", { counted: false }).patch).antagonists[0].encountered, true);
});
test("the end-of-fight offer marks NPCs in the story scene the fight was in, whatever is being played by then", () => {
  const record = mission();
  record.storyScenes.a2.played = begun(3, { closed: true });
  record.storyScenes.a3.played = begun(4);
  const later = { storySceneId: "a3", dramatic: false };
  const patch = facedChanges(record, { keys: ["kray"], sceneId: "a2" }, later);
  assert.equal(patch.storyScenes.a2.played.rows.kray, "faced");
  assert.equal(patch.storyScenes.a3.played.rows.kray, undefined);
  // No story scene was being played when the fight ended: the row is only marked met, as today.
  const met = facedChanges(record, { keys: ["kray"], sceneId: null }, later);
  assert.equal(met.storyScenes, undefined);
  assert.equal(met.antagonists[0].encountered, true);
});
test("a step that runs again reuses its Undo note and does not refund twice", () => {
  const notes = [
    { id: "m0", authorIsGM: false, note: { op: "undoNextStoryScene", done: false, args: { stamp: "a3:4" } } },
    { id: "m1", authorIsGM: true, note: { op: "undoNextStoryScene", done: true, args: { stamp: "a3:4" } } },
    { id: "m2", authorIsGM: true, note: { op: "undoNextStoryScene", done: false, args: { stamp: "a3:4" } } },
    { id: "m3", note: null }
  ];
  // A note already taken back is still that step's note (each confirm has its own stamp): no second one is posted.
  assert.equal(findUndoNote(notes, "undoNextStoryScene", "a3:4"), "m1");
  assert.equal(findUndoNote(notes, "undoNextStoryScene", "a4:5"), null);
  assert.equal(findUndoNote(notes, "undoNextStoryScene", null), null);
  // The refund's pool receipt is named for the step, so a repair finds it whatever changed the pool since.
  assert.deepEqual(refundReceipt({ stamp: "a3:4", amount: 2, session: 7, reason: "Undo" }), {
    sourceUuid: "missionUndo:a3:4",
    count: 2,
    session: "7",
    credit: true,
    note: "Undo"
  });
});
test("the clock step claims only its own move, also when a repair runs it again", () => {
  // First run: said from where it moves, moved, confirmed.
  assert.deepEqual(clockStepPlan({}, 100, { to: 3700 }), {
    before: { clockFrom: 100 },
    by: 3600,
    after: { clockFrom: 100, clockMoved: true }
  });
  // Nothing to move (another GC got there first): no claim.
  assert.deepEqual(clockStepPlan({}, 3700, { to: 3700 }).after, { clockFrom: null, clockMoved: true });
  // Stopped after saying the origin, before moving; another GC then moved the clock to the target: no claim.
  assert.deepEqual(clockStepPlan({ clockFrom: 100 }, 3700, { to: 3700 }), {
    before: null,
    by: 0,
    after: { clockFrom: null, clockMoved: true }
  });
  // Stopped before moving and nobody else moved: it moves now, from where the clock stands.
  assert.deepEqual(clockStepPlan({ clockFrom: 100 }, 100, { to: 3700 }), {
    before: null,
    by: 3600,
    after: { clockFrom: 100, clockMoved: true }
  });
  // Another GC moved part of the way: only the rest is this step's.
  assert.deepEqual(clockStepPlan({ clockFrom: 100 }, 2000, { to: 3700 }).before, { clockFrom: 2000 });
  // Done already: nothing.
  assert.deepEqual(clockStepPlan({ clockFrom: 100, clockMoved: true }, 3700, { to: 3700 }), {
    before: null,
    by: 0,
    after: null
  });
});
test("a dramatic scene bought in the dialog is a step of the operation, and its Undo refunds what was paid", () => {
  const current = { record: mission(), sceneState: playing, gcDice: 5, dramaticCost: 4 };
  const args = { fromId: "a2", next: { id: "a4" }, dramatic: true, paidDramatic: true };
  const steps = nextStorySceneChanges(current, args).pending.then;
  assert.deepEqual(
    steps.map(step => step.effect),
    ["storyScenePeriod", "storySceneDramatic", "storySceneUndoNote"]
  );
  // The payment is named for the step, as its Undo note is: one receipt however often the step runs.
  assert.deepEqual(steps[1].args, { cost: 4, stamp: steps[2].args.stamp, session: null });
  assert.throws(() => nextStorySceneChanges({ ...current, gcDice: 3 }, args), /no longer has the action dice/);
  // A planned dramatic story scene costs nothing, whatever the dialog sent.
  const planned = nextStorySceneChanges(current, { ...args, next: { id: "a3" } }).pending.then;
  assert.ok(!planned.some(step => step.effect === "storySceneDramatic"));
  // The note's refund is a step of the Undo.
  const after = apply(current.record, nextStorySceneChanges(current, args).record);
  const undone = undoNextStorySceneChanges(
    { record: after, sceneState: { storySceneId: "a4" } },
    {
      undo: { toId: "a4", fromId: "a2", fromPlayed: current.record.storyScenes.a2.played },
      dramaticPaid: 4,
      dramaticSession: "s1"
    }
  );
  assert.deepEqual(undone.pending.then[1], {
    effect: "storySceneRefund",
    // The session that paid goes with it: a later session's pool is not topped up.
    args: { amount: 4, label: "Rooftop escape (4)", stamp: "a4", session: "s1" }
  });
});
test("a mark set by other means keeps no story scene as its source, however many close the row", () => {
  let record = mission();
  record.objectives[0] = { ...record.objectives[0], complete: true, doneIn: null };
  record.storyScenes.a3.played = begun(4);
  record.storyScenes.a3.objectives = [...(record.storyScenes.a3.objectives ?? []), { key: "o1" }];
  record = set(record, "objective", "o1", "done");
  record = set(record, "objective", "o1", "done", { storySceneId: "a3" });
  assert.deepEqual([record.objectives[0].complete, record.objectives[0].doneIn ?? null], [true, null]);
  record = set(record, "objective", "o1", "nothere", { storySceneId: "a3" });
  assert.deepEqual([record.objectives[0].complete, record.objectives[0].doneIn ?? null], [true, null]);
});
test("an Undo note is run only for a GC's note naming an allowed operation", () => {
  const allowed = new Set(["undoNextStoryScene"]);
  const note = { op: "undoNextStoryScene", args: { undo: {} } };
  assert.equal(missionUndoTrusted({ note, authorIsGM: true }, allowed), true);
  assert.equal(missionUndoTrusted({ note, authorIsGM: false }, allowed), false);
  assert.equal(missionUndoTrusted({ note: { ...note, op: "endMission" }, authorIsGM: true }, allowed), false);
  assert.equal(missionUndoTrusted({ note: { ...note, args: "x" }, authorIsGM: true }, allowed), false);
  assert.equal(missionUndoTrusted({ note: { ...note, args: [] }, authorIsGM: true }, allowed), false);
  assert.equal(missionUndoTrusted({ note: null, authorIsGM: true }, allowed), false);
});
test("a fight begun under the open dialog refuses where the operation is applied; a flashback moves no clock", () => {
  const record = mission();
  const current = { record, sceneState: playing };
  assert.throws(
    () => nextStorySceneChanges({ ...current, fight: true }, { fromId: "a2", next: { id: "a3" } }),
    /fight/i
  );
  record.storyScenes.a4.style = "Flashback";
  const steps = nextStorySceneChanges(current, { fromId: "a2", next: { id: "a4" }, clockTo: 7200 });
  assert.deepEqual(
    steps.pending.then.map(step => step.effect),
    ["storyScenePeriod", "storySceneUndoNote"]
  );
  assert.equal(steps.pending.then.at(-1).args.clockAfter, null);
});
test("an NPC met before any story scene keeps that mark when its Faced is taken back or undone", async () => {
  const met = mission();
  met.antagonists[2] = { ...met.antagonists[2], encountered: true };
  const faced = set(met, "antagonist", "notary", "faced");
  assert.deepEqual(faced.storyScenes.a2.played.had, { notary: true });
  const back = set(faced, "antagonist", "notary", "notfaced");
  assert.equal(back.antagonists[2].encountered, true);
  assert.equal(back.storyScenes.a2.played.had, undefined);
  // An objective done by other means keeps its own mark fields through Done and back: no "done in" this scene.
  const done = mission();
  done.objectives[0] = { ...done.objectives[0], complete: true, doneIn: null };
  const key = done.objectives[0].key ?? done.objectives[0].id;
  const here = set(done, "objective", key, "done");
  assert.deepEqual(here.objectives[0], done.objectives[0]);
  assert.deepEqual(set(here, "objective", key, "open").objectives[0], done.objectives[0]);
  // The fight hand-off for an NPC added after the fight: met only through the scene's Faced, so it goes with it.
  const added = mission();
  added.antagonists[2] = { ...added.antagonists[2], encountered: false };
  const listed = apply(added, facedChanges(added, { keys: ["notary"], list: true, sceneId: "a2" }, playing));
  assert.equal(listed.antagonists[2].encountered, true);
  assert.equal(listed.storyScenes.a2.played.had, undefined);
  assert.equal(set(listed, "antagonist", "notary", "notfaced").antagonists[2].encountered, false);
  // The story scene is no longer played: the hand-off marks the NPC met itself.
  assert.equal(
    apply(added, facedChanges(added, { keys: ["notary"], list: true, sceneId: "zz" }, playing)).antagonists[2]
      .encountered,
    true
  );
  // The same through Next story scene and its Undo; and no Undo during a fight.
  const { server, ran, engine } = world(met);
  const digest = digestOf(nextStorySceneLines(server.settings.mission, playing));
  await engine.missionOp("nextStoryScene", { fromId: "a2", next: { id: "a4" } }, { digest });
  await settle();
  await engine.missionOp("setRowState", { kind: "antagonist", key: "notary", state: "faced" });
  const now = { record: server.settings.mission, sceneState: server.settings.sceneState };
  const note = ran.find(entry => entry[0] === "note")[1];
  const undone = apply(now.record, undoNextStorySceneChanges(now, { undo: note.undo }).record);
  assert.equal(undone.antagonists[2].encountered, true);
  assert.throws(() => undoNextStorySceneChanges({ ...now, fight: true }, { undo: note.undo }), /A fight is on/);
});

test("the digest moves when the story scene being played was ended and resumed with another count", () => {
  const record = mission();
  const closed = mission();
  closed.storyScenes.a2.played = begun(3, { counted: false, closed: true });
  assert.notEqual(digestOf(nextStorySceneLines(record, playing)), digestOf(nextStorySceneLines(closed, playing)));
});

test("promoting an NPC under the open dialog changes what the GC confirmed", () => {
  const record = mission();
  const before = digestOf(nextStorySceneLines(record, playing));
  const promoted = structuredClone(record);
  promoted.antagonists[1] = { ...promoted.antagonists[1], full: true };
  assert.notEqual(digestOf(nextStorySceneLines(promoted, playing)), before);
  // So does renaming the story scene ending, or a new Caliber for the dramatic reward line.
  const renamed = structuredClone(record);
  renamed.storyScenes.a2.title = "Docks at dawn";
  assert.notEqual(digestOf(nextStorySceneLines(renamed, playing)), before);
  assert.notEqual(digestOf(nextStorySceneLines({ ...record, caliber: 5 }, playing)), before);
});
test("Next story scene: one operation ends a story scene, begins the next and leaves an Undo note", async () => {
  const { server, ran, engine } = world();
  await engine.missionOp("setRowState", { kind: "objective", key: "o1", state: "done" });
  await engine.missionOp("setRowState", { kind: "antagonist", key: "kray", state: "faced" });
  const before = server.settings.mission;
  const digest = digestOf(nextStorySceneLines(before, playing));
  const args = {
    fromId: "a2",
    next: { id: "a3" },
    rows: { [rowId("antagonist", "kray")]: false },
    activateMap: "m3",
    clockTo: 7200,
    session: "s1",
    at: 3600,
    scenePeriod: "p1"
  };
  const done = await engine.missionOp("nextStoryScene", args, { digest });
  await settle();
  assert.equal(done.status, "done", done.message);
  assert.deepEqual(done.result, { toId: "a3", label: "Cellar (3)", ranDramatic: true });
  const after = server.settings.mission;
  assert.equal(after.pending, null);
  assert.equal(after.scenesPlayed, 2);
  assert.deepEqual(after.storyScenes.a2.played.rows, { o1: "done", kray: "notfaced" });
  assert.equal(after.antagonists[0].encountered, false);
  assert.deepEqual(after.storyScenes.a3.played, {
    session: "s1",
    at: 3600,
    order: 4,
    counted: true,
    ranDramatic: true,
    rows: {},
    play: "a3:4:3600:s1:"
  });
  assert.deepEqual(server.settings.sceneState, { storySceneId: "a3", dramatic: true, source: "scripted", scene: "p2" });
  assert.deepEqual(
    ran.map(entry => entry[0]),
    ["period", "map", "clock", "note"]
  );
  assert.equal(server.journals.get("j1").record.mirrorOf, after.rev, "mirrored at once");
  assert.deepEqual(missionRecordProblems(completeMissionRecord(server.journals.get("j1").record)), []);

  // The Undo note's data puts every field back.
  const note = ran.at(-1)[1];
  // The map to put back is what the map step itself recorded (`pending.notes.mapFrom`), not a guess from the dialog.
  assert.deepEqual([note.mapAfter, note.period], ["m3", "p1"]);
  const undone = await engine.missionOp("undoNextStoryScene", {
    undo: note.undo,
    period: { before: "p1", after: "p2" },
    sceneState: note.sceneState,
    mapId: "m2", // as the real note carries it: the map the map step found active (pending.notes.mapFrom)
    clockTo: 3600
  });
  await settle();
  assert.equal(undone.status, "done", undone.message);
  const back = server.settings.mission;
  for (const key of ["storyScenes", "objectives", "antagonists", "security", "scenesPlayed"])
    assert.deepEqual(back[key], before[key], key);
  assert.deepEqual(server.settings.sceneState, playing);
  assert.deepEqual(ran.slice(-3), [
    ["revert", { before: "p1", after: "p2" }],
    ["map", "m2"],
    ["clock", 3600]
  ]);
});

test("an Undo is refused once the ended story scene's dramatic mark or kept marks were corrected", async () => {
  for (const correct of [played => ({ ...played, ranDramatic: true }), played => ({ ...played, had: { o1: true } })]) {
    const { server, ran, engine } = world();
    const args = { fromId: "a2", next: { id: "a3" }, rows: {}, session: "s1", at: 3600, scenePeriod: "p1" };
    const digest = digestOf(nextStorySceneLines(server.settings.mission, playing));
    assert.equal((await engine.missionOp("nextStoryScene", args, { digest })).status, "done");
    await settle();
    const note = ran.at(-1)[1];
    const record = structuredClone(server.settings.mission);
    record.storyScenes.a2.played = correct(record.storyScenes.a2.played);
    assert.throws(
      () => undoNextStorySceneChanges({ record, sceneState: server.settings.sceneState }, { undo: note.undo }),
      /was changed since/
    );
  }
});
test("a Faced write queued for one run of the mission is refused in another", () => {
  const record = { ...mission(), recordId: "r1", startedAt: 100 };
  const rerun = { ...record, startedAt: 200 };
  const args = { keys: ["kray"], sceneId: "a2", run: "r1:100" };
  assert.ok(facedChanges(record, args, playing));
  assert.throws(() => facedChanges(rerun, args, playing), /mission in play changed/);
  const unface = { kind: "antagonist", key: "kray", state: "notfaced", sceneId: "a2", run: "r1:100" };
  assert.throws(() => rowStateChanges(rerun, unface, playing), /mission in play changed/);
});
test("renaming or deleting the map a story scene offers changes the digest lines", () => {
  const record = mission();
  record.storyScenes.a3.maps = ["m1", "m3"];
  const names = { m1: "Docks", m3: "Cellar" };
  const lines = offeredMapLines(record, id => names[id] ?? null);
  assert.ok(lines.includes("map=a3:m1:Docks"));
  assert.notDeepEqual(
    offeredMapLines(record, id => ({ ...names, m1: "Pier" })[id] ?? null),
    lines
  );
  assert.ok(offeredMapLines(record, id => ({ m3: "Cellar" })[id] ?? null).includes("map=a3:m3:Cellar"));
});
test("a scripted dramatic story scene that a newer, plain scene period took over loses its reward flag", () => {
  const record = mission();
  record.storyScenes.a3.played = { ...begun(4), ranDramatic: true };
  const patch = droppedDramaticChanges(record, "a3", false);
  assert.equal(patch.storyScenes.a3.played.ranDramatic, false);
  assert.equal(droppedDramaticChanges(record, "a3", true), null, "that period is dramatic: it ran dramatic");
  assert.equal(droppedDramaticChanges(apply(record, patch), "a3", false), null, "cleared once");
});
test("a row or a dialog drawn for another run of the same mission is refused", () => {
  const record = { ...mission(), recordId: "r1", startedAt: 100 };
  const rerun = { ...record, startedAt: 200 };
  const shown = shownKey(record, "a2");
  assert.ok(rowStateChanges(record, { kind: "objective", key: "o1", state: "done", shownIn: shown }, playing));
  assert.throws(
    () => rowStateChanges(rerun, { kind: "objective", key: "o1", state: "done", shownIn: shown }, playing),
    /mission in play changed/
  );
  assert.notEqual(digestOf(nextStorySceneLines(rerun, playing)), digestOf(nextStorySceneLines(record, playing)));
  // An Undo note from the first run is refused in the second.
  assert.throws(
    () => undoNextStorySceneChanges({ record: rerun, sceneState: playing }, { undo: { toId: "a2", run: "r1:100" } }),
    /another run/
  );
});
test("an NPC with its own row credits only that row, not a type made from the same compendium entry", () => {
  const antagonists = [
    { key: "boss", uuid: "Actor.boss", typeKey: "Actor.boss" },
    { key: "guard", typeKey: "Compendium.npcs.guard" }
  ];
  const boss = { own: ["Actor.boss"], source: "Compendium.npcs.guard" };
  assert.deepEqual(actorRowKeys(antagonists, [boss]), ["boss"]);
  // An unlinked token's own actor (its synthetic uuid) finds the row recorded for that token.
  const token = { key: "t1", uuid: "Scene.s.Token.t.Actor.boss", typeKey: "Scene.s.Token.t.Actor.boss" };
  const own = { own: ["Scene.s.Token.t.Actor.boss", "Actor.boss"], source: null };
  assert.deepEqual(actorRowKeys([...antagonists, token], [own]), ["t1"]);
  assert.deepEqual(actorRowKeys(antagonists, [{ own: ["Actor.g2"], source: "Compendium.npcs.guard" }]), ["guard"]);
  assert.deepEqual(actorRowKeys(antagonists, [boss, { own: ["Actor.g2"], source: "Compendium.npcs.guard" }]), [
    "boss",
    "guard"
  ]);
});
test("a planned dramatic story scene made scripted dramatic after it began counts as run", () => {
  const record = mission();
  record.storyScenes.a3.played = { ...begun(4), ranDramatic: false };
  const patch = ranDramaticChanges(record, { sceneId: "a3" });
  assert.equal(patch.storyScenes.a3.played.ranDramatic, true);
  // Already so, not a dramatic story scene, or not played: nothing to change.
  assert.equal(ranDramaticChanges(apply(record, patch), { sceneId: "a3" }), null);
  assert.equal(ranDramaticChanges(record, { sceneId: "a2" }), null);
  assert.equal(ranDramaticChanges(mission(), { sceneId: "a3" }), null);
});
test("a played story scene's count or dramatic run changing under the dialog asks again", () => {
  const record = mission();
  record.storyScenes.a1.played = { ...begun(1) };
  const before = digestOf(nextStorySceneLines(record, playing));
  const uncounted = structuredClone(record);
  uncounted.storyScenes.a1.played.counted = false;
  assert.notEqual(digestOf(nextStorySceneLines(uncounted, playing)), before);
  const ran = structuredClone(record);
  ran.storyScenes.a1.played.ranDramatic = true;
  assert.notEqual(digestOf(nextStorySceneLines(ran, playing)), before);
  const bypassed = structuredClone(record);
  bypassed.storyScenes.a1.dramaticBypassed = true;
  assert.notEqual(digestOf(nextStorySceneLines(bypassed, playing)), before);
  // A scripted dramatic mark asked for in another run is refused.
  record.storyScenes.a3 = { ...record.storyScenes.a3, kind: "dramatic", played: { ...begun(4), ranDramatic: false } };
  const args = { sceneId: "a3", run: "other:1" };
  assert.throws(() => ranDramaticChanges({ ...record, recordId: "r1", startedAt: 5 }, args), /mission in play changed/);
});
