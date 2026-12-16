/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** Play's story-scene rules (docs/design/gc-console.md 4.3, 6.6, 6.7): At stake, state choices, the closing list,
 * the Next story scene plan and its operations, run through the write path's engine. */
import test from "node:test";
import assert from "node:assert/strict";
import { digestOf, registerMissionOp } from "../module/apps/gc/missions/ops-core.mjs";
import { completeMissionRecord, missionRecordProblems } from "../module/apps/gc/missions/record.mjs";
import {
  facedChanges,
  ranDramaticChanges,
  rowId,
  rowStateChanges,
  shownKey
} from "../module/apps/gc/missions/plans/closing.mjs";
import {
  nextStorySceneChanged,
  nextStorySceneChanges,
  nextStorySceneLines,
  undoNextStorySceneChanges
} from "../module/apps/gc/missions/plans/next-story-scene.mjs";
import { makeServer, settle } from "./lib/missions-ops-world.mjs";
import { begun, mission } from "./lib/missions-story-fixture.mjs";

const playing = { storySceneId: "a2", dramatic: false };
const apply = (record, patch) => completeMissionRecord({ ...record, ...patch });
const set = (record, kind, key, state, sceneState = playing) =>
  apply(record, rowStateChanges(record, { kind, key, state }, sceneState));

/** The operations on the write path's engine, with stand-in effects that record what they were asked. */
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
    await tools.world.setSetting("sceneState", { ...args.sceneState, scene: "p2" });
  });
  effects.set("storySceneRevert", async (args, tools) => {
    ran.push(["revert", args.period]);
    await tools.world.setSetting("sceneState", args.sceneState);
  });
  effects.set("storySceneMap", async args => void ran.push(["map", args.sceneId]));
  effects.set("storySceneClock", async args => void ran.push(["clock", args.to]));
  effects.set("storySceneUndoNote", async args => void ran.push(["note", args]));
  return { server, ran, engine: server.client("ana", { registries: { ops, effects } }).ops };
}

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
    rows: {}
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
