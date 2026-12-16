/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** Play's story-scene rules (docs/design/gc-console.md 4.3, 6.6, 6.7): At stake, state choices, the closing list,
 * the Next story scene plan and its operations, run through the write path's engine. */
import test from "node:test";
import assert from "node:assert/strict";
import { digestOf } from "../module/apps/gc/missions/ops-core.mjs";
import { completeMissionRecord } from "../module/apps/gc/missions/record.mjs";
import {
  actorRowKeys,
  facedChanges,
  ranDramaticChanges,
  rowStateChanges,
  shownKey
} from "../module/apps/gc/missions/plans/closing.mjs";
import {
  droppedDramaticChanges,
  nextStorySceneLines,
  offeredMapLines,
  undoNextStorySceneChanges
} from "../module/apps/gc/missions/plans/next-story-scene.mjs";
import { begun, mission } from "./lib/missions-story-fixture.mjs";

const playing = { storySceneId: "a2", dramatic: false };
const apply = (record, patch) => completeMissionRecord({ ...record, ...patch });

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
test("an NPC with its own row credits only that row, not a type made from the same compendium entry", () => {
  const antagonists = [
    { key: "boss", uuid: "Actor.boss", typeKey: "Actor.boss" },
    { key: "guard", typeKey: "Compendium.npcs.guard" }
  ];
  const boss = { own: ["Actor.boss"], source: "Compendium.npcs.guard" };
  assert.deepEqual(actorRowKeys(antagonists, [boss]), ["boss"]);
  assert.deepEqual(actorRowKeys(antagonists, [{ own: ["Actor.g2"], source: "Compendium.npcs.guard" }]), ["guard"]);
  assert.deepEqual(actorRowKeys(antagonists, [boss, { own: ["Actor.g2"], source: "Compendium.npcs.guard" }]), [
    "boss",
    "guard"
  ]);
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
  // A scripted dramatic mark asked for in another run is refused.
  record.storyScenes.a3 = { ...record.storyScenes.a3, kind: "dramatic", played: { ...begun(4), ranDramatic: false } };
  const args = { sceneId: "a3", run: "other:1" };
  assert.throws(() => ranDramaticChanges({ ...record, recordId: "r1", startedAt: 5 }, args), /mission in play changed/);
});
