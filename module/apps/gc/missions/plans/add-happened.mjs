/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * "+ Add what happened here" on the Play panel (plan v18 19.3): one typed line becomes a row of the mission, listed in
 * the story scene being played and already in its counted state, in one write. The line reads as Prep's quick-add
 * lines do (K's `quickRowArgs`): "3 Saved the defector" is a grade 3 objective, "Kray 300" an NPC or a complication
 * worth 300 XP. Pure: `next-story-scene-ops.mjs` registers it as the `addHappenedHere` operation.
 *
 *   addHappenedHere { kind, text, id, sceneId, run, play }
 *     kind   objective | antagonist | complication
 *     sceneId, run, play  the story scene the line was typed in, as the panel showed it: refused once another began
 */
import { loc } from "../../../../i18n.mjs";
import { Refusal } from "../../../../error-notices.mjs";
import { PLAN_OPS } from "../console/prep/plan.mjs";
import { ROW_OPS, quickRowArgs } from "../console/prep/rows.mjs";
import { missionState } from "../record.mjs";
import { missionRun, rowStateChanges, storySceneInPlay } from "./closing.mjs";

/** The kinds the panel's select offers, in its order, with the Prep list each one adds to. */
export const HAPPENED_KINDS = Object.freeze(["objective", "antagonist", "complication"]);
const LIST = { objective: "objectives", antagonist: "antagonists", complication: "complications" };
/** Where a row added as having happened lands: Done, Faced here, Overcome. */
const LANDS = { objective: "done", antagonist: "faced", complication: "overcome" };

export function addHappenedChanges(current, { kind, text, id, sceneId, run, play } = {}) {
  const record = current?.record ?? null;
  if (!HAPPENED_KINDS.includes(kind)) throw new RangeError(`No happened kind "${kind}".`);
  if (!record || missionState(record) !== "active") throw new Refusal(loc`No mission is in play.`);
  if (run !== missionRun(record)) throw new Refusal(loc`The mission in play changed before that could be added.`);
  const playing = storySceneInPlay(record, current.sceneState);
  if (!sceneId || playing !== sceneId || (record.storyScenes?.[sceneId]?.played?.play ?? "") !== (play ?? ""))
    throw new Refusal(loc`Another story scene has begun since that line was typed. Look again, then add.`);
  const quick = quickRowArgs(LIST[kind], text, id);
  if (!quick) throw new Refusal(loc`Type what happened first.`);
  // Objectives and NPCs are listed in the story scene by their own operation; a complication is listed after it.
  const added = ROW_OPS[quick.op].apply(current, kind === "complication" ? quick.args : { ...quick.args, sceneId });
  let next = { ...record, ...added.record };
  const key = String(added.result?.id ?? added.result?.key ?? id);
  if (kind === "complication")
    next = {
      ...next,
      ...PLAN_OPS.listInStoryScene.apply({ ...current, record: next }, { id: sceneId, list: "complications", key })
        .record
    };
  next = { ...next, ...rowStateChanges(next, { kind, key, state: LANDS[kind], sceneId }, current.sceneState) };
  const patch = {};
  for (const field of Object.keys(next)) if (next[field] !== record[field]) patch[field] = next[field];
  return { record: patch, result: { kind, key, name: quick.name, noXp: !!quick.noXp } };
}
