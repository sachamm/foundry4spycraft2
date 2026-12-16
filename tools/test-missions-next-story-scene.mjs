/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** Play's story-scene rules (docs/design/gc-console.md 4.3, 6.6, 6.7): At stake, state choices, the closing list,
 * the Next story scene plan and its operations, run through the write path's engine. */
import test from "node:test";
import assert from "node:assert/strict";
import { facedChanges, rowStateChanges } from "../module/apps/gc/missions/plans/closing.mjs";
import { undoNextStorySceneChanges } from "../module/apps/gc/missions/plans/next-story-scene.mjs";
import { mission } from "./lib/missions-story-fixture.mjs";

const playing = { storySceneId: "a2", dramatic: false };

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
