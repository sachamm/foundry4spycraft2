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
  atStake,
  closeStoryScene,
  closingRows,
  facedChanges,
  rowId,
  rowStateChanges
} from "../module/apps/gc/missions/plans/closing.mjs";
import {
  nextStorySceneChanged,
  nextStorySceneChanges,
  findUndoNote,
  missionUndoTrusted,
  clockMove,
  clockStepPlan,
  refundReceipt,
  nextStorySceneLines,
  undoNextStorySceneChanges
} from "../module/apps/gc/missions/plans/next-story-scene.mjs";
import { makeServer, settle } from "./lib/missions-ops-world.mjs";
import { begun, mission } from "./lib/missions-story-fixture.mjs";

const playing = { storySceneId: "a2", dramatic: false };
const apply = (record, patch) => completeMissionRecord({ ...record, ...patch });
const set = (record, kind, key, state, sceneState = playing) =>
  apply(record, rowStateChanges(record, { kind, key, state }, sceneState));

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
    mapBefore: "m2",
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
  assert.deepEqual([note.mapId, note.period], ["m2", "p1"]);
  const undone = await engine.missionOp("undoNextStoryScene", {
    undo: note.undo,
    period: { before: "p1", after: "p2" },
    sceneState: note.sceneState,
    mapId: note.mapId,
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

test("an Undo puts the map and clock back only from where its step left them", async () => {
  const { server, ran, engine } = world();
  const digest = digestOf(nextStorySceneLines(server.settings.mission, playing));
  await engine.missionOp(
    "nextStoryScene",
    { fromId: "a2", next: { id: "a3" }, activateMap: "m3", mapBefore: "m2", clockTo: 7200 },
    { digest }
  );
  await settle();
  const note = ran.at(-1)[1];
  assert.deepEqual([note.mapAfter, note.clockAfter], ["m3", 7200]);
  const undone = undoNextStorySceneChanges(
    { record: server.settings.mission, sceneState: server.settings.sceneState },
    { undo: note.undo, mapId: note.mapId, mapAfter: note.mapAfter, clockTo: 3600, clockAfter: note.clockAfter }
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

test("the digest moves when the story scene being played was ended and resumed with another count", () => {
  const record = mission();
  const closed = mission();
  closed.storyScenes.a2.played = begun(3, { counted: false, closed: true });
  assert.notEqual(digestOf(nextStorySceneLines(record, playing)), digestOf(nextStorySceneLines(closed, playing)));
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
  assert.throws(() => undoNextStorySceneChanges(resumed, { undo: note.undo }), /ended and resumed since/);
  const corrected = structuredClone(now);
  corrected.record.storyScenes.a2.played.rows = { o1: "done" };
  assert.throws(() => undoNextStorySceneChanges(corrected, { undo: note.undo }), /was changed since/);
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
  assert.deepEqual(steps[1].args, { cost: 4, stamp: steps[2].args.stamp });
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
});

test("a step that runs again reuses its Undo note and does not refund twice", () => {
  const notes = [
    { id: "m0", authorIsGM: false, note: { op: "undoNextStoryScene", done: false, args: { stamp: "a3:4" } } },
    { id: "m1", authorIsGM: true, note: { op: "undoNextStoryScene", done: true, args: { stamp: "a3:4" } } },
    { id: "m2", authorIsGM: true, note: { op: "undoNextStoryScene", done: false, args: { stamp: "a3:4" } } },
    { id: "m3", note: null }
  ];
  assert.equal(findUndoNote(notes, "undoNextStoryScene", "a3:4"), "m2");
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
