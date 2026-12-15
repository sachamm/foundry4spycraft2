/**
 * Readers of mission records (docs/design/gc-console.md, 3 and 4.1). Nothing here writes: every write is a named
 * operation (ops.mjs), and the Missions folder is made by the operation that first needs it.
 *
 * Where a record lives:
 *   - The mission in play (Active or Ended), or the last Filed one until the next Start, is in the `mission`
 *     setting, whose `missionId` names its journal. The setting is its authority; the journal's flag is a mirror.
 *   - Every other mission is in its own journal's `flags.spycraft2.mission`.
 *
 * Every function returns plain data completed to the current shape (`completeMissionRecord`), never validated, and
 * works in Node against a `game` stand-in.
 */
import { completeMissionRecord, missionState } from "./record.mjs";

const SYSTEM = "spycraft2";
/** The flag on a mission journal that holds its record. */
export const MISSION_FLAG = "mission";
/** The flag on the journal folder that holds missions ("Missions"). */
export const MISSIONS_ROOT_FLAG = "missionsRoot";
/** The flag on the journal folder that holds deleted missions; being in it is the deleted state (4.2). */
export const DELETED_MISSIONS_FLAG = "deletedMissions";

const flagOf = (document, key) => document?.flags?.[SYSTEM]?.[key];

/** The stored `mission` setting, envelope included, or an empty object before settings exist. */
const storedSetting = () => {
  try {
    return globalThis.game?.settings?.get(SYSTEM, "mission") ?? {};
  } catch {
    return {};
  }
};

/** True for a journal of this world (not a compendium copy, not an unsaved one) that carries a mission record. */
export function isWorldMissionJournal(journal) {
  if (!journal || journal.inCompendium || journal.pack) return false;
  if (flagOf(journal, MISSION_FLAG) == null) return false;
  const world = globalThis.game?.journal;
  return world?.get ? world.get(journal.id) === journal : true;
}

/**
 * The record of a mission journal, the one accessor (4.9): the `mission` setting when its `missionId` is this
 * journal, else the journal's flag. A compendium copy always reads its flag. The name is the journal's.
 * A record read from the setting also carries the setting's envelope (`ENVELOPE_KEYS` in record.mjs); one read from
 * a flag does not.
 * @returns {object|null} null when the journal carries no mission record
 */
export function missionRecordOf(journal) {
  if (!journal) return null;
  const world = isWorldMissionJournal(journal);
  const setting = world ? storedSetting() : null;
  const inSetting = Boolean(setting?.missionId) && setting.missionId === journal.id;
  const stored = inSetting ? setting : flagOf(journal, MISSION_FLAG);
  if (stored == null) return null;
  const record = completeMissionRecord(stored);
  return journal.name ? { ...record, name: journal.name } : record;
}

const inFolderFlagged = (journal, flag) => {
  for (let folder = journal?.folder, depth = 0; folder && depth < 10; folder = folder.folder, depth += 1)
    if (flagOf(folder, flag)) return true;
  return false;
};

/**
 * Every mission journal of this world, wherever it sits, found by its own flag. Deleted missions (those in the
 * flagged Deleted missions folder) are left out unless `deleted` is true.
 * @returns {object[]} JournalEntry documents
 */
export function missionJournals({ deleted = false } = {}) {
  const journals = [...(globalThis.game?.journal ?? [])];
  return journals.filter(
    journal => isWorldMissionJournal(journal) && (deleted || !inFolderFlagged(journal, DELETED_MISSIONS_FLAG))
  );
}

/**
 * The mission in play: the Active or Ended mission the `mission` setting holds (one at a time).
 * @returns {{ id: string|null, journal: object|null, record: object }|null} null when none is in play. `journal`
 * is null when the setting's journal is missing; `id` is null for a setting an older build wrote without a pointer.
 */
export function missionInPlay() {
  const setting = storedSetting();
  const state = missionState(setting);
  if (state !== "active" && state !== "ended") return null;
  const id = typeof setting.missionId === "string" && setting.missionId ? setting.missionId : null;
  const journal = (id && globalThis.game?.journal?.get?.(id)) || null;
  const record = completeMissionRecord(setting);
  return { id, journal, record: journal?.name ? { ...record, name: journal.name } : record };
}

/** A record's planned order; one without a usable number sorts last. */
const plannedOrder = record => (Number.isFinite(record.order) ? record.order : Number.MAX_VALUE);

/** True when the stored setting holds a mission at all (in play, or the last one filed). */
const settingHoldsMission = setting =>
  Boolean(setting?.missionId) || missionState(setting) !== "planned" || Boolean(setting?.name);

/**
 * The record a reader takes its defaults from when it needs one before the first Start (4.1 "Readers"): the
 * setting's mission, else the first Planned mission by planned order, else a record of defaults.
 */
export function missionForDefaults() {
  const setting = storedSetting();
  if (settingHoldsMission(setting)) {
    const name = setting.missionId ? globalThis.game?.journal?.get?.(setting.missionId)?.name : null;
    return { ...completeMissionRecord(setting), ...(name ? { name } : {}) };
  }
  const planned = missionJournals()
    .map(journal => missionRecordOf(journal))
    .filter(record => record && missionState(record) === "planned")
    .sort((a, b) => plannedOrder(a) - plannedOrder(b) || String(a.name).localeCompare(String(b.name)));
  return planned[0] ?? completeMissionRecord({});
}

/** The journal folder flagged as the missions root ("Missions"), or null before the first mission is made. */
export function missionsRootFolder() {
  const folders = [...(globalThis.game?.folders ?? [])];
  return folders.find(folder => folder.type === "JournalEntry" && flagOf(folder, MISSIONS_ROOT_FLAG)) ?? null;
}
