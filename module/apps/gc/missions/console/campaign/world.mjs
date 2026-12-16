/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Reads the world for the Campaign view and its dialogs, as the plain data their pure rules take. The only file of
 * the view that reads documents and settings.
 */
import { getCampaign, getMission } from "../../../state.mjs";
import {
  isWorldMissionJournal,
  DELETED_MISSIONS_FLAG,
  missionJournals,
  missionRecordOf,
  missionsRootFolder
} from "../../access.mjs";
import { AFTER_ACTION_FLAG, SUMMARY_PAGE_ID } from "../../copies.mjs";
import { getSeasons } from "../../seasons.mjs";
import { criticalInjuryRows } from "../../../../critical-injuries.mjs";
import { teamOwing } from "./campaign-view.mjs";
import { standingStatus } from "../../../../../rules/standing.mjs";
import { organizationRows } from "../../../organizations.mjs";

const SYSTEM = "spycraft2";
const safe = (read, fallback) => {
  try {
    return read() ?? fallback;
  } catch {
    return fallback;
  }
};
const flagged = (folder, flag) => folder?.flags?.[SYSTEM]?.[flag] === true;

/** A journal's ordinary pages that hold some text: the "2 notes" of a mission with no plan yet. */
function writtenPages(journal) {
  return [...(journal.pages ?? [])].filter(
    page =>
      page.id !== SUMMARY_PAGE_ID &&
      page.type === "text" &&
      !page.flags?.[SYSTEM]?.[AFTER_ACTION_FLAG] &&
      String(page.text?.content ?? "")
        .replace(/<[^>]*>/g, "")
        // An emptied editor saves "<p>&nbsp;</p>", which is no note.
        .replace(/&(nbsp|#160|#xa0);/gi, " ")
        .trim()
  ).length;
}

/** The agents a team is ticked from: every agent that is not somebody's companion, players' agents first. */
function agents() {
  return [...(globalThis.game?.actors ?? [])]
    .filter(actor => actor.type === "agent" && !actor.system?.companionOf?.ownerUuid)
    .map(actor => ({
      id: actor.id,
      name: actor.name,
      codename: actor.system?.codename ?? "",
      level: actor.system?.level ?? 0,
      hasPlayer: actor.hasPlayerOwner === true,
      standing: safe(() => standingStatus(actor.system), null),
      // Critical injuries not yet marked healed (the sheet's Injuries list); null when they cannot be read.
      openInjuries: safe(() => criticalInjuryRows(actor).filter(row => !row.healed).length, null)
    }))
    .sort((a, b) => Number(b.hasPlayer) - Number(a.hasPlayer) || a.name.localeCompare(b.name));
}

/**
 * The world as the Campaign view's rules read it.
 * @param {{prepMissionId?: string|null}} [options]
 */
export function campaignWorld({ prepMissionId = null } = {}) {
  const rewardsOf = id => {
    const actor = game.actors?.get(id);
    return actor ? (actor.system?.missionXPRewards ?? {}) : null;
  };
  const kept = new Set(safe(() => missionJournals().map(journal => journal.id), []));
  const missions = safe(() => missionJournals({ deleted: true }), [])
    .map(journal => {
      const record = safe(() => missionRecordOf(journal), null),
        // null when the agents' rewards could not be read: unknown, never "nobody owes".
        owing = record ? safe(() => teamOwing(record, rewardsOf), null) : [];
      return record
        ? {
            id: journal.id,
            name: journal.name,
            record,
            deleted: !kept.has(journal.id),
            notes: writtenPages(journal),
            owing,
            toSettle: owing?.length ?? 0
          }
        : null;
    })
    .filter(Boolean);
  return {
    missions,
    seasons: safe(() => getSeasons(), {}),
    campaign: safe(() => getCampaign(), {}),
    settingId: safe(() => getMission().missionId, null),
    prepMissionId,
    agents: safe(agents, []),
    organizations: safe(organizationRows, [])
  };
}

/**
 * Does a journal update change what Campaign draws? A mission journal's, and any world journal whose system flags
 * changed: one whose mission flag was just cleared no longer reads as a mission, but its row is still drawn.
 */
export function journalUpdateRedraws(journal, changed) {
  if (!journal || journal.pack) return false;
  if (isWorldMissionJournal(journal)) return true;
  const flags = changed?.flags ?? {};
  return SYSTEM in flags || `-=${SYSTEM}` in flags;
}

const folders = () => [...(globalThis.game?.folders ?? [])];
/** The journal folder deleted missions sit in, or null before the first Delete. */
export const deletedMissionsFolder = () =>
  folders().find(folder => folder.type === "JournalEntry" && flagged(folder, DELETED_MISSIONS_FLAG)) ?? null;
export { missionsRootFolder };
