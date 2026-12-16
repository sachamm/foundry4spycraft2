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
  ranDramaticChanges,
  rowStateChanges,
  shownKey
} from "../module/apps/gc/missions/plans/closing.mjs";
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
});
