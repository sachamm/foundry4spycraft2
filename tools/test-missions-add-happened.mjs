/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** "+ Add what happened here" (plan v18 19.3): one typed line, one row, listed and counted in the story scene. */
import test from "node:test";
import assert from "node:assert/strict";
import { registerMissionOp } from "../module/apps/gc/missions/ops-core.mjs";
import { completeMissionRecord, missionRecordProblems } from "../module/apps/gc/missions/record.mjs";
import { addHappenedChanges } from "../module/apps/gc/missions/plans/add-happened.mjs";
import { missionRun } from "../module/apps/gc/missions/plans/closing.mjs";
import { missionCounts } from "../module/apps/gc/missions/counts.mjs";
import { makeServer, settle } from "./lib/missions-ops-world.mjs";
import { mission } from "./lib/missions-story-fixture.mjs";

const playing = { scene: "initial", storySceneId: "a2", dramatic: false };
const shown = record => ({ sceneId: "a2", run: missionRun(record), play: record.storyScenes.a2.played.play ?? "" });
const add = (record, args, sceneState = playing) => {
  const { record: patch, result } = addHappenedChanges({ record, sceneState }, { ...shown(record), ...args });
  return { after: completeMissionRecord({ ...record, ...patch }), result };
};

test("an objective typed with its grade is added, listed here and Done", () => {
  const { after, result } = add(mission(), { kind: "objective", text: "3 Saved the defector", id: "h1" });
  assert.deepEqual(result, { kind: "objective", key: "h1", name: "Saved the defector", noXp: false });
  const row = after.objectives.find(entry => entry.id === "h1");
  assert.equal(row.grade, 3);
  assert.ok(after.storyScenes.a2.objectives.includes("h1"));
  assert.equal(after.storyScenes.a2.played.rows.h1, "done");
  assert.equal(row.complete, true);
  assert.deepEqual(missionRecordProblems(after), []);
});

test("an NPC typed with its XP is Faced here; a complication is listed and Overcome", () => {
  const npc = add(mission(), { kind: "antagonist", text: "Kray's driver 300", id: "h2" });
  const driver = npc.after.antagonists.find(entry => entry.id === "h2");
  assert.equal(driver.xp, 300);
  assert.ok(npc.after.storyScenes.a2.antagonists.some(listing => listing.key === "h2"));
  assert.equal(npc.after.storyScenes.a2.played.rows.h2, "faced");
  const trap = add(mission(), { kind: "complication", text: "Collapsed stairs 40", id: "h3" });
  assert.equal(trap.result.key, "h3");
  assert.deepEqual(
    trap.after.otherComplications.find(entry => entry.key === "h3"),
    { key: "h3", name: "Collapsed stairs", xp: 40, overcomeIn: "a2" }
  );
  assert.ok(trap.after.storyScenes.a2.complications.includes("h3"));
  assert.equal(trap.after.storyScenes.a2.played.rows.h3, "overcome");
  // Counted like any row overcome in a played story scene.
  assert.deepEqual(missionCounts(trap.after).complications.h3.countedIn, ["a2"]);
});

test("a line typed with no XP adds the row and says so", () => {
  const { result } = add(mission(), { kind: "antagonist", text: "Lookout", id: "h4" });
  assert.equal(result.noXp, true);
});

test("refused for an empty line, another story scene, another play or another run", () => {
  const record = mission();
  assert.throws(() => add(record, { kind: "objective", text: "  ", id: "x" }), /Type what happened/);
  assert.throws(() => add(record, { kind: "objective", text: "Win", id: "x", sceneId: "a1" }), /Another story scene/);
  assert.throws(() => add(record, { kind: "objective", text: "Win", id: "x", play: "old" }), /Another story scene/);
  assert.throws(() => add(record, { kind: "objective", text: "Win", id: "x", run: "j0:1" }), /mission in play changed/);
  const ended = mission({ state: "ended", active: false, ended: true });
  assert.throws(() => add(ended, { kind: "objective", text: "Win", id: "x" }), /No mission is in play/);
});

test("through the write path: one write to the mission in play", async () => {
  const record = mission();
  const server = makeServer({
    mission: { ...record, missionId: "j1", rev: 3, pending: null },
    journals: { j1: { name: "Cold Lantern", record } }
  });
  server.settings.sceneState = { ...playing };
  const ops = new Map();
  registerMissionOp("addHappenedHere", { writes: ["mission"], apply: addHappenedChanges }, { into: ops });
  const engine = server.client("ana", { registries: { ops, effects: new Map() } }).ops;
  const answer = await engine.missionOp("addHappenedHere", {
    kind: "objective",
    text: "Saved the defector",
    id: "h5",
    ...shown(record)
  });
  await settle();
  assert.equal(answer.ok, true, answer.message);
  assert.equal(server.settings.mission.storyScenes.a2.played.rows.h5, "done");
  assert.equal(server.settings.mission.objectives.at(-1).name, "Saved the defector");
});
