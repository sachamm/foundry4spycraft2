/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Reads the world for the Prep view and hands plain data to the pure rules in prep-view.mjs. The only file of the
 * view that reads settings and documents; the layout tests replace it with a world they set.
 */
import { missionCatalog } from "../../../../../rules/gc/mission-catalog.mjs";
import { missionBaseXP, threatLevel } from "../../../../../rules/gc/mission.mjs";
import { standingStatus } from "../../../../../rules/standing.mjs";
import { getMission, getSceneState, teamLevels } from "../../../state.mjs";
import { DELETED_MISSIONS_FLAG, missionInPlay, missionJournals, missionRecordOf } from "../../access.mjs";
import { withMissionCounts } from "../../counts.mjs";
import { clockDate } from "../../dates.mjs";
import { missionReadiness, storySceneXP } from "../../readiness.mjs";
import { missionState } from "../../record.mjs";
import { currentSeasonInForce, getSeasons, normalSeason, seasonQualityIds } from "../../seasons.mjs";
import { consoleAction, consoleFact } from "../registry.mjs";

const safe = (read, fallback) => {
  try {
    return read() ?? fallback;
  } catch {
    return fallback;
  }
};

/** A journal sits in Deleted missions when a folder above it carries that folder's flag. */
function inDeletedFolder(journal) {
  for (let folder = journal?.folder; folder; folder = folder.folder)
    if (folder.flags?.spycraft2?.[DELETED_MISSIONS_FLAG]) return true;
  return false;
}

/** Whether a journal page holds no words (an empty Briefing). */
function pageEmpty(page) {
  const html = String(page?.text?.content ?? ""),
    text = html.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ");
  return !text.trim();
}

/** The record's season as the rules read it, or null when this world has none by that id. */
export function seasonOf(record) {
  const raw = safe(() => getSeasons(), {})[record?.seasonId];
  return raw ? { id: record.seasonId, ...normalSeason(raw) } : null;
}

/** The season's qualities as `missionBaseXP` takes them, ahead of the mission's own (p.435). */
const seasonQualities = season => (season ? seasonQualityIds(season).map(id => ({ id, scripted: true })) : []);

/**
 * The XP rows of a mission as planned, whatever its state: the rows behind Prep's Base XP fact, which is the
 * planned total (`storySceneXP`). What a played mission earned is Wrap-up's to show.
 */
export function missionXPRows(record, season = seasonOf(record)) {
  const qualities = [...seasonQualities(season), ...(record.qualities ?? [])];
  return missionBaseXP(withMissionCounts({ ...record, qualities, state: "planned" }), missionCatalog, {
    planned: true
  });
}

/**
 * Everything Prep shows for one mission, or null when its journal or record is gone.
 * @param {string} missionId  a mission journal's id
 */
export function prepWorld(missionId) {
  const journal = globalThis.game?.journal?.get(missionId) ?? null,
    record = journal ? safe(() => missionRecordOf(journal), null) : null;
  if (!record) return null;
  const state = missionState(record),
    season = seasonOf(record),
    playing = safe(() => missionInPlay(), null),
    // The `mission` setting holds this one: in play, or the last one filed (a journal's own copy says nothing here).
    inSetting = safe(() => getMission()?.missionId, null) === missionId,
    inForce = safe(() => currentSeasonInForce(), null),
    // A Planned mission's XP uses its own season's qualities; the mission in play uses those in force (4.8). A
    // filed one, the last one filed included, keeps its own season's.
    xpSeason = state !== "planned" && state !== "filed" && inSetting && inForce ? inForce : season,
    qualities = seasonQualities(xpSeason),
    intel = Object.values(record.storyScenes ?? {}).find(scene => scene?.kind === "intel"),
    briefing = intel?.notesPageId ? (journal.pages?.get(intel.notesPageId) ?? null) : null,
    // An Intel Phase whose Briefing page was never made, or is gone, has no briefing either.
    briefingEmpty = !!intel && pageEmpty(briefing),
    agents = [...(globalThis.game?.actors ?? [])].filter(actor => actor.type === "agent");
  const lookup = missionCatalog;
  const readiness = missionReadiness(record, season, {
    clock: safe(() => clockDate(), null),
    mapIds: new Set([...(globalThis.game?.scenes ?? [])].map(scene => scene.id)),
    // An antagonist row's actor may live in a compendium: it exists while its UUID still resolves.
    actorUuids: new Set(
      (record.antagonists ?? []).map(npc => npc.uuid).filter(uuid => uuid && safe(() => fromUuidSync(uuid), null))
    ),
    team: agents.map(actor => {
      const standing = safe(() => standingStatus(actor.system), {});
      return { id: actor.id, name: actor.name, burned: !!standing.burned, targeted: !!standing.liquidation };
    }),
    briefingEmpty,
    lookup,
    qualities
  });
  const copy =
    state === "filed"
      ? safe(
          () =>
            missionJournals()
              .map(other => ({ other, copied: missionRecordOf(other) }))
              .find(({ copied }) => copied?.copiedFrom === missionId && missionState(copied) === "planned"),
          null
        )
      : null;
  return {
    missionId,
    record,
    name: journal.name,
    season,
    readiness,
    // The season whose qualities the XP figures use: the breakdown reads the same one.
    xpSeason,
    xp: storySceneXP(record, { lookup, qualities }),
    world: {
      inPlay: playing ? { id: playing.id, name: playing.journal?.name ?? playing.record?.name ?? "" } : null,
      inSetting,
      deleted: inDeletedFolder(journal),
      inForce: inForce ? { id: inForce.id, name: inForce.name ?? "" } : null,
      copy: copy ? { id: copy.other.id, name: copy.other.name, code: copy.copied.code ?? "" } : null,
      // Late settlement and Undo file belong to Wrap-up's workstream; it says when they apply.
      settle: safe(() => consoleFact("prepSettleBanner", null)?.(missionId), null),
      canUndoFile: safe(() => !!consoleAction("undoFile") && consoleFact("canUndoFile", true) !== false, false),
      nowId:
        playing?.id === missionId && state === "active" ? (safe(() => getSceneState(), {}).storySceneId ?? null) : null,
      briefingEmpty,
      threatLevel:
        (state !== "planned" && Number.isSafeInteger(record.threatLevel) ? record.threatLevel : null) ??
        // Only the agents ticked count: with none ticked there are no levels (Readiness says so), never every agent.
        safe(() => threatLevel(record, record.team?.length ? teamLevels(record) : []).value, null),
      // The maps workstream lists the maps of the mission's folder that no story scene links (4.4).
      unlistedMaps: safe(() => consoleFact("unlistedMaps", null)?.(missionId), [])
    }
  };
}
