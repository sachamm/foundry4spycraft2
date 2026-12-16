/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** Play's story-scene rules (docs/design/gc-console.md 4.3, 6.6, 6.7): At stake, state choices, the closing list,
 * the Next story scene plan and its operations, run through the write path's engine. */
import test from "node:test";
import assert from "node:assert/strict";
import { digestOf } from "../module/apps/gc/missions/ops-core.mjs";
import { completeMissionRecord } from "../module/apps/gc/missions/record.mjs";
import { facedChanges, ranDramaticChanges, rowStateChanges } from "../module/apps/gc/missions/plans/closing.mjs";
import { nextStorySceneLines, undoNextStorySceneChanges } from "../module/apps/gc/missions/plans/next-story-scene.mjs";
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
test("a placing's Undo is refused once its story scene was taken back and played again", () => {
  const record = mission();
  record.storyScenes.a2.played = { ...record.storyScenes.a2.played, play: "a2:2::s1:x" };
  const unface = { sceneId: "a2", kind: "antagonist", key: "kray", state: "notfaced", play: "a2:2::s1:x" };
  assert.ok(rowStateChanges(record, unface, playing));
  record.storyScenes.a2.played = { ...record.storyScenes.a2.played, play: "a2:2::s1:y" };
  assert.throws(() => rowStateChanges(record, unface, playing), /played again/);
  // So are a fight's Faced write and a Next story scene Undo note from the first play.
  assert.throws(() => facedChanges(record, { keys: ["kray"], sceneId: "a2", play: "a2:2::s1:x" }), /played again/);
  const note = { undo: { toId: "a2", play: "a2:2::s1:x" } };
  assert.throws(() => undoNextStorySceneChanges({ record, sceneState: playing }, note), /played again/);
});
