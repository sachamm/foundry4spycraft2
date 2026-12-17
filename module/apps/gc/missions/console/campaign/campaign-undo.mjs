/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The Campaign view's Undo notes (docs/design/gc-console.md 4.2 "Delete…", plan 19.1): Delete…, Mark as filed, Make
 * Planned again and the season steps that answer `result.undo` leave a note through the Play view's
 * `postMissionUndo`, whose button (any GC's) runs the operation that takes the step back:
 *
 * - Delete… → `restoreMission` to the folder the journal left.
 * - Mark as filed / Make Planned again → `setStateByHand` with `restore`, the record as it was.
 * - Delete a season → `createSeason` with the season as it was; Switch, or an edit of the qualities in force →
 *   `restoreSeasonInForce`.
 *
 * The step is already written when the note is posted: a note that fails to post is logged and the step stands.
 */
import { allowMissionUndo, postMissionUndo } from "../../plans/next-story-scene-ops.mjs";

/** The operations a Campaign Undo note runs. */
export const CAMPAIGN_UNDO_OPS = Object.freeze([
  "restoreMission",
  "setStateByHand",
  "createSeason",
  "restoreSeasonInForce"
]);
for (const op of CAMPAIGN_UNDO_OPS) allowMissionUndo(op);

/**
 * Post the Undo note an operation answered with (`result.undo`), if any.
 * @param {{ label: string, op: string, args: object }|null|undefined} undo
 * @param {(label: string, op: string, args: object) => any} [post] stands in for `postMissionUndo` in tests
 * @returns {Promise<any>} the note, or null when there was none to post or it could not be posted
 */
export async function postCampaignUndo(undo, post = postMissionUndo) {
  if (!undo?.op || !CAMPAIGN_UNDO_OPS.includes(undo.op)) return null;
  try {
    return (await post(undo.label, undo.op, undo.args)) ?? null;
  } catch (error) {
    console.error(error);
    return null;
  }
}
