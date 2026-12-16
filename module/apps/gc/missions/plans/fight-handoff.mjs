/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Where a fight hands the mission its news while `spycraft2.missionsNext` is on (docs/design/gc-console.md 4.3 "A
 * fight marks faced"; workstream M, #487). The combat code imports only this file, which imports nothing, so the
 * fight never depends on the new console; `plans/next-story-scene-ops.mjs` fills the two functions in.
 *
 *   faced(actors)   NPCs in a running fight have been met: their rows are Faced in the story scene being played
 *   added(actors)   NPCs the end-of-fight offer or Add NPC to map added to the mission: listed in that story scene
 *                   and Faced
 *
 *   notFaced(actors, sceneId)   the keys of their rows not yet Faced there (for a placing's Undo)
 *   unface({ sceneId, keys })   a placing's Undo: those rows back to Not faced while they still read Faced
 *                               (undo.mjs calls it only in the mission run that placed)
 *   run()                       the mission run in play; faced, added and unface take it last (or in the object)
 *                               and refuse their write in another run
 *   play(sceneId)               which play of that story scene it is; unface refuses on a later play
 *
 * faced and added return a promise of how many rows changed.
 */
export const fightHandoff = {
  faced: null,
  added: null,
  scene: null,
  notFaced: null,
  unface: null,
  run: null,
  play: null
};
