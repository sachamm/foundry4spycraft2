/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The Campaign view's named operations (docs/design/gc-console.md 6.1, 4.2 "Delete…", 11.2), as pure functions of
 * the write path's `current`, registered once with `registerMissionOp`:
 *
 * - `reorderMissions` `{ id, to, deletedFolderId? }`: move a Planned mission to index `to` of the planned order.
 *   Result `{ place, of }`.
 * - `deleteMission` `{ journalId, folderId }`: move a mission's journal into the Deleted missions folder
 *   (`folderId`, made by the caller). Refused for the mission the setting holds. Result `{ from }`, the folder it left.
 * - `restoreMission` `{ journalId, folderId }`: move it back out, to `folderId` (the Missions folder, or null).
 *
 * Being in the Deleted missions folder is the deleted state, so neither changes the record.
 */
import { loc } from "../../../../../i18n.mjs";
import { Refusal } from "../../../../../error-notices.mjs";
import { registerMissionOp } from "../../ops.mjs";
import { missionState } from "../../record.mjs";
import { plannedOrderAfterMove } from "./campaign-view.mjs";

export function reorderMissions(current, { id, to, deletedFolderId = null } = {}) {
  const planned = (current.journals ?? [])
    .filter(
      journal =>
        journal.record &&
        missionState(journal.record) === "planned" &&
        journal.id !== current.setting?.missionId &&
        (!deletedFolderId || journal.folderId !== deletedFolderId)
    )
    .map(journal => ({ id: journal.id, name: journal.name, order: journal.record.order }));
  if (!planned.some(entry => entry.id === id))
    throw new Refusal(loc`Only a Planned mission has a place in planned order.`);
  const moved = plannedOrderAfterMove(planned, id, to);
  return {
    journals: Object.fromEntries(Object.entries(moved.changes).map(([key, order]) => [key, { record: { order } }])),
    result: { place: moved.place, of: moved.of }
  };
}

const target = (current, journalId) => (current.journals ?? []).find(journal => journal.id === journalId) ?? null;

export function deleteMission(current, { journalId, folderId } = {}) {
  const journal = target(current, journalId);
  if (!journal) throw new Refusal(loc`That mission's journal is gone.`);
  if (!folderId) throw new TypeError("deleteMission needs the Deleted missions folder.");
  if (current.setting?.missionId === journalId) {
    const state = missionState(current.inPlayRecord ?? current.record ?? {});
    throw new Refusal(
      state === "filed"
        ? loc`${journal.name} still holds its Undo file. It can be deleted after the next Start.`
        : loc`${journal.name} is in play. End and file it first; a filed mission can be deleted after the next Start.`
    );
  }
  if (journal.folderId === folderId) return { result: { from: folderId } };
  return { journals: { [journalId]: { folderId } }, result: { from: journal.folderId ?? null } };
}

export function restoreMission(current, { journalId, folderId = null } = {}) {
  const journal = target(current, journalId);
  if (!journal) throw new Refusal(loc`That mission's journal is gone.`);
  return { journals: { [journalId]: { folderId } }, result: { from: journal.folderId ?? null } };
}

export const CAMPAIGN_OPS = Object.freeze({
  reorderMissions: { writes: ["journal"], apply: reorderMissions },
  deleteMission: { writes: ["journal"], apply: deleteMission },
  restoreMission: { writes: ["journal"], apply: restoreMission }
});

let registered = false;
/** Register the operations once (the view's module calls it at load). */
export function registerCampaignOps() {
  if (registered) return;
  registered = true;
  for (const [name, definition] of Object.entries(CAMPAIGN_OPS)) registerMissionOp(name, definition);
}
