/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The Campaign view's named operations (docs/design/gc-console.md 6.1, 4.2 "Delete…", 11.2), as pure functions of
 * the write path's `current`, registered by the view's module (`campaign.mjs`):
 *
 * - `reorderMissions` `{ id, to }`: move a Planned mission to index `to` of the planned order (deleted ones,
 *   which the write path marks `deleted` wherever under Deleted missions they sit, have no place in it).
 *   Result `{ place, of }`.
 * - `deleteMission` `{ journalId, folderId }`: move a mission's journal into the Deleted missions folder
 *   (`folderId`, made by the caller). Refused for the mission the setting holds. Result `{ from, undo? }`: the folder
 *   it left, and the Undo note's `restoreMission` back to it (none when it was already deleted).
 * - `restoreMission` `{ journalId, folderId }`: move it back out, to `folderId` (the Missions folder, or null).
 *
 * - `placeNewMission` `{ journalId }`: give a just-made mission a code and a planned place no other mission has.
 * - `updateMissionDetails` `{ journalId, changes }`, `setStateByHand`: see mission-details.mjs.
 * - `setPlayedOrder` `{ rows }`: see played-order.mjs.
 *
 * Being in the Deleted missions folder is the deleted state, so delete and restore do not change the record.
 */
import { loc } from "../../../../../i18n.mjs";
import { Refusal } from "../../../../../error-notices.mjs";
import { missionLevelSnapshot } from "../../../../../rules/advancement.mjs";
import { withGCPeriodLock } from "../../../../../services/gc-dice.mjs";
import { getUsagePeriodReview } from "../../../../../services/periods.mjs";
import { lastOrder, uniqueCode } from "../../copies.mjs";
import { missionState } from "../../record.mjs";
import { plannedOrderAfterMove } from "./campaign-view.mjs";
import { DETAILS_OPS } from "./mission-details.mjs";
import { PLAYED_ORDER_OPS } from "./played-order.mjs";

export function reorderMissions(current, { id, to } = {}) {
  const planned = (current.journals ?? [])
    .filter(
      journal =>
        journal.record &&
        missionState(journal.record) === "planned" &&
        journal.id !== current.setting?.missionId &&
        journal.deleted !== true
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
  if (journal.deleted === true || journal.folderId === folderId) return { result: { from: journal.folderId } };
  const from = journal.folderId ?? null;
  // The Undo note puts it back where it was; an already-deleted mission gets none, so Undo never moves it into Deleted.
  const undo = { label: loc`Deleted ${journal.name}`, op: "restoreMission", args: { journalId, folderId: from } };
  return { journals: { [journalId]: { folderId } }, result: { from, undo } };
}

export function restoreMission(current, { journalId, folderId = null } = {}) {
  const journal = target(current, journalId);
  if (!journal) throw new Refusal(loc`That mission's journal is gone.`);
  // A Restore sent twice, or after another GC restored or moved it, leaves the journal where it now is.
  if (journal.deleted !== true) return { result: { from: journal.folderId ?? null, already: true } };
  const change = { folderId },
    record = {},
    live = (current.journals ?? []).filter(other => other.id !== journalId && other.record && !other.deleted);
  // A code given to another mission while this one was away (a collision repair skips deleted missions): it comes
  // back with a code of its own.
  if (journal.record?.code && live.some(other => other.record.code === journal.record.code))
    record.code = uniqueCode(
      journal.record.code,
      live.map(other => other.record.code)
    );
  // The planned order may have been renumbered while it was away: it comes back last, not onto a taken place.
  if (journal.record && missionState(journal.record) === "planned") {
    const planned = live.filter(other => missionState(other.record) === "planned");
    if (planned.some(other => other.record.order === journal.record.order))
      record.order = lastOrder(planned.map(other => other.record));
  }
  if (Object.keys(record).length) change.record = record;
  return { journals: { [journalId]: change }, result: { from: journal.folderId ?? null } };
}

/**
 * Two GCs who make a mission in the same moment each read the world before the other's journal existed, so both
 * can end with the same code or the same place in planned order. The lead GC settles it, one mission at a time.
 */
export function placeNewMission(current, { journalId } = {}) {
  const journal = target(current, journalId);
  if (!journal?.record) throw new Refusal(loc`That mission's journal is gone.`);
  const others = (current.journals ?? []).filter(other => other.id !== journalId && other.record && !other.deleted),
    record = {};
  if (journal.record.code && others.some(other => other.record.code === journal.record.code))
    record.code = uniqueCode(
      journal.record.code,
      others.map(other => other.record.code)
    );
  const planned = others.filter(other => missionState(other.record) === "planned");
  if (missionState(journal.record) === "planned" && planned.some(other => other.record.order === journal.record.order))
    record.order = lastOrder(planned.map(other => other.record));
  const filed = others.filter(other => missionState(other.record) === "filed");
  if (
    missionState(journal.record) === "filed" &&
    filed.some(other => other.record.playedOrder === journal.record.playedOrder)
  ) {
    const maxPlayed = Math.max(
      0,
      ...filed.map(other => Math.max(0, Math.trunc(Number(other.record?.playedOrder) || 0)))
    );
    record.playedOrder = maxPlayed + 1;
  }
  return Object.keys(record).length ? { journals: { [journalId]: { record } }, result: record } : { result: {} };
}

/**
 * Adopt a newly created imported active/ended mission journal through the authoritative lead-GC queue.
 * Mirrors any outgoing Filed mission automatically via `tools.adopt` and refuses if another mission is already in play.
 */
const adoptImportedMission = {
  writes: ["mission", "sceneState"],
  adopts: true,
  apply(current, { journalId, record, sceneState } = {}) {
    const inPlayState = current.setting?.missionId ? missionState(current.inPlayRecord) : "none";
    if (inPlayState === "active" || inPlayState === "ended") {
      throw new Refusal(
        loc`Another mission (${current.inPlayRecord?.name ?? loc`in play`}) is already in play. End and file it before importing an active or ended mission.`
      );
    }
    const journal = target(current, journalId);
    if (!journal?.record) throw new Refusal(loc`That mission's journal is gone.`);
    const others = (current.journals ?? []).filter(other => other.id !== journalId && other.record && !other.deleted);
    const code =
      record?.code && others.some(other => other.record.code === record.code)
        ? uniqueCode(
            record.code,
            others.map(other => other.record.code)
          )
        : record?.code;
    const usedPlayed = new Set(
      [current.inPlayRecord, ...others.map(other => other.record)]
        .map(entry => Number(entry?.playedOrder))
        .filter(n => Number.isSafeInteger(n) && n > 0)
    );
    const maxPlayed = usedPlayed.size ? Math.max(...usedPlayed) : 0;
    const playedOrder =
      Number.isSafeInteger(record?.playedOrder) && record.playedOrder > 0 && !usedPlayed.has(record.playedOrder)
        ? record.playedOrder
        : maxPlayed + 1;
    const genId = tag => globalThis.foundry?.utils?.randomID?.() ?? `${tag}-${journalId}-${Date.now()}`;
    const missionPeriod = genId("imp-m"),
      scenePeriod = genId("imp-s");
    const importedRecord = { ...record, ...(code ? { code } : {}), playedOrder, periodKey: missionPeriod };
    return { pending: { importedRecord, importedSceneState: sceneState ?? null, missionPeriod, scenePeriod } };
  },
  steps: [
    {
      id: "period",
      idempotent: true,
      async run(state, tools) {
        const { missionPeriod, scenePeriod } = state.setting?.pending ?? {};
        if (!missionPeriod || !scenePeriod) return;
        // Read and written under the lock every other period change takes, so neither overwrites the other. A busy
        // lock, or a GC payment or start that awaits review, is thrown before anything is written: the step stops
        // with `pending` kept, and "Try again" or the next repair finishes the import.
        await withGCPeriodLock(async () => {
          // The review writes back the periods it saved, over anything written while it was open.
          if (getUsagePeriodReview().needsReview)
            throw new Refusal(loc`Review the interrupted start before starting another scene or session.`);
          const before = tools.world.getSetting("usagePeriods") ?? {};
          // Everything below goes in one write, so this import's mission period says it all landed. A scene another
          // GC began since is left running when a repair runs the step again.
          if (before.mission === missionPeriod) return;
          const actors = [...(globalThis.game?.actors ?? [])];
          const next = {
            ...before,
            mission: missionPeriod,
            scene: scenePeriod,
            missionCareerLevels: missionLevelSnapshot(actors, missionPeriod)
          };
          if (Number.isSafeInteger(before.sceneSequence) && before.sceneSequence >= 0) {
            next.sceneSequence = before.sceneSequence + 1;
          }
          await tools.world.setSetting("usagePeriods", next);
        });
      }
    },
    {
      id: "adopt",
      done: state => state.setting?.missionId === state.journalId,
      async run(state, tools) {
        const { importedRecord } = state.setting?.pending ?? {};
        if (!importedRecord) return tools.abandon(loc`The imported mission data is missing.`);
        await tools.adopt(state.journalId, importedRecord);
      }
    },
    {
      id: "sceneState",
      idempotent: true,
      async run(state, tools) {
        const imported = state.setting?.pending?.importedSceneState;
        const running = String(tools.world.getSetting("usagePeriods")?.scene ?? "initial");
        const scene = state.setting?.pending?.scenePeriod ?? running;
        // Another GC began a scene since: the imported one is over, and the new scene's state is not replaced by it.
        if (scene !== running) return;
        await tools.world.setSetting("sceneState", {
          scene,
          dramatic: imported?.dramatic === true,
          source: typeof imported?.source === "string" && imported.source ? imported.source : null,
          dcBoosts: Number.isSafeInteger(imported?.dcBoosts) && imported.dcBoosts > 0 ? imported.dcBoosts : 0,
          storySceneId: imported?.storySceneId ?? null
        });
      }
    }
  ]
};

export const CAMPAIGN_OPS = Object.freeze({
  ...DETAILS_OPS,
  ...PLAYED_ORDER_OPS,
  reorderMissions: { writes: ["journal"], apply: reorderMissions },
  deleteMission: { writes: ["journal"], apply: deleteMission },
  restoreMission: { writes: ["journal"], apply: restoreMission },
  placeNewMission: { writes: ["journal"], apply: placeNewMission },
  adoptImportedMission
});
