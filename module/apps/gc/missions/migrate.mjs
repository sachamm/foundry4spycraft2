/**
 * Moving today's missions into mission journals (GC Console plan, section 11.3), as a pure plan.
 *
 * Nothing here reads or writes Foundry, and nothing calls it yet: the switch-over wires `missionsMigrationPlan` into
 * `module/migrations/index.mjs` and carries the plan out on the lead GC.
 *
 * missionsMigrationPlan(settings, journalIndex, options) → plan
 *
 *   settings      the stored world settings, as plain objects:
 *                 { mission, missionDrafts, campaign, seasons, sceneState }
 *   journalIndex  { folders: [{ id, name, type, folder, flags }],
 *                   entries: [{ id, name, folder, flags, createdTime, ownership, pages }] }
 *                 `folder` is the parent folder's id; `createdTime` is the entry's `_stats.createdTime`.
 *   options       { newId, clockDate, sceneEpoch, missionPeriod, ownershipRepairs }
 *                 newId(...parts)     a 16-character document id for what `parts` name. Wired, it is worked out from
 *                                     them (stableId, module/migrations/exclusive.mjs), so two GC clients that plan
 *                                     the same world ask for the same folders, journals and keys, and the server
 *                                     admits one copy of each (#636). Without it, ids are random.
 *                 clockDate           { year, month, day } the game clock shows, or null while it has no date
 *                 sceneEpoch          the scene usage period running (`usagePeriods.scene`; "initial" with none)
 *                 missionPeriod       the mission usage period running (`usagePeriods.mission`), or null
 *                 ownershipRepairs    the ownership rule for one entry (step 7); optional. Wire it as
 *                                     entry => ownershipRepairs(entry, { players: playerIds(), inherit: "entry" })
 *                                     from ../ownership.mjs: with one argument that rule makes inheriting pages
 *                                     GC only, which is wrong here. It returns { entry, pages, notices }.
 *
 *   plan          { nothing,          true when a world needs none of it (a second run after a full first one)
 *                   folders,          journal folders to create, each with its `_id` (create with keepId)
 *                   journals: { create, update },
 *                                     create: whole entries with `_id`, `flags.spycraft2.mission` and
 *                                     `flags.spycraft2.missionSource` (create with keepId and
 *                                     `spycraft2: { keepRecord: true }`); update: `{ _id, flags… }` for old filed
 *                                     records
 *                   settings,         whole new values for the settings that change, by key
 *                   ownership,        [{ id, repairs }] for the old entries that became mission journals
 *                   counts }          { inPlay, planned, drafts, filed } for the GC's notice
 *
 * Carry it out in this order: folders, ownership (before an old entry holds its record, so no rule that hides
 * inheriting pages can reach it first), journals, settings, then the summary pages. Every creation carries
 * `missionSource: { kind, key }` ("setting" with the record id, or "draft" with the draft id), and a run skips what a
 * source already names, so a run that failed half-way is safe to repeat.
 *
 * Choices this file makes where the plan leaves them open:
 * - Records are built on the record model's defaults (record.mjs), so every key it names is present.
 * - Only the mission in play takes its date from the clock. Planned missions stay undated, so Start dates them.
 * - A planning record that holds nothing but a team and a Caliber is left in the setting as it is.
 * - The mission in play gets no new `recordId`: today's settlement key is built from it, and it must still match.
 *   Every other migrated record gets one when it has none.
 * - A mission that was already ended keeps the season's qualities of the day as `qualitiesAtEnd`.
 * - No mission codes are made here.
 */
import { defaultMission, missionPlan } from "../../../rules/gc/mission.mjs";
import { MISSION_SCHEMA, defaultMissionRecord, defaultStoryScene, stateFields } from "./record.mjs";
import { loc } from "../../../i18n.mjs";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const randomId = () => {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, byte => ALPHABET[byte % ALPHABET.length]).join("");
};
const whole = value => Number.isSafeInteger(value);
const missionFlag = document => document?.flags?.spycraft2?.mission ?? null;
const sourceFlag = document => document?.flags?.spycraft2?.missionSource ?? null;

/** A record in the new shape: the model's defaults, then what was stored, then what the migration decides. */
function migratedRecord(stored, state, { order, seasonId, storyScenes, dramaticOverride }) {
  return {
    ...defaultMissionRecord(),
    ...stored,
    ...stateFields(state),
    schema: MISSION_SCHEMA,
    order,
    seasonId,
    storyScenes,
    dramaticOverride
  };
}

const storyScene = (sort, title, kind, played = null, extra = false) => ({
  ...defaultStoryScene(kind),
  sort,
  title,
  played,
  extra
});
const playedAs = (order, counted) => ({ session: null, at: null, order, counted, ranDramatic: false, rows: {} });

/** Today's reading of the stored record (getMission in state.mjs): defaults filled, an old ended record recognised. */
function storedMission(stored) {
  const value = stored && typeof stored === "object" ? stored : {};
  const endedBefore = !("ended" in value) && !value.active && value.threatLevel != null;
  return { ...defaultMission(), ...value, ...(endedBefore ? { ended: true } : {}) };
}

/** Whether a record that was never started holds a plan worth keeping: more than a team and a Caliber. */
export function planHasContent(stored) {
  const blank = defaultMission(),
    record = { ...blank, ...stored };
  const ignored = new Set(["version", "team", "caliber", "recordId", "active", "ended"]);
  return Object.keys(blank).some(
    key => !ignored.has(key) && JSON.stringify(record[key]) !== JSON.stringify(blank[key])
  );
}

const dramaticCount = record => {
  const value = Math.trunc(Number(record?.dramaticScenes));
  return Number.isFinite(value) && value >= 0 ? value : 0;
};

/** The record an old filed journal entry takes (step 6). */
export function legacyRecord({ name, seasonId, playedOrder, recordId }) {
  return {
    ...migratedRecord({}, "filed", { order: 0, seasonId, storyScenes: {}, dramaticOverride: null }),
    name,
    legacy: true,
    playedOrder,
    recordId
  };
}

/** Ids of the "Mission records" folders (the English or the translated name) and of every folder beneath one. */
function recordFolderIds(folders) {
  const names = new Set(["Mission records", loc`Mission records`]),
    journal = folders.filter(folder => (folder.type ?? "JournalEntry") === "JournalEntry"),
    found = new Set(journal.filter(folder => names.has(folder.name)).map(folder => folder.id));
  for (let grew = true; grew;) {
    grew = false;
    for (const folder of journal)
      if (!found.has(folder.id) && found.has(folder.folder)) {
        found.add(folder.id);
        grew = true;
      }
  }
  return found;
}

const byCreation = (a, b) =>
  (a.createdTime ?? 0) - (b.createdTime ?? 0) ||
  String(a.name ?? "").localeCompare(String(b.name ?? "")) ||
  String(a.id).localeCompare(String(b.id));

export function missionsMigrationPlan(settings = {}, journalIndex = {}, options = {}) {
  const newId = options.newId ?? randomId,
    clock = options.clockDate ?? null,
    folders = [...(journalIndex.folders ?? [])],
    entries = [...(journalIndex.entries ?? [])],
    campaign = { qualities: [], ...(settings.campaign ?? {}) },
    plan = {
      nothing: true,
      folders: [],
      journals: { create: [], update: [] },
      settings: {},
      ownership: [],
      counts: { inPlay: 0, planned: 0, drafts: 0, filed: 0 }
    };

  // 1. The Missions folder.
  let rootId =
    folders.find(
      folder => (folder.type ?? "JournalEntry") === "JournalEntry" && folder.flags?.spycraft2?.missionsRoot === true
    )?.id ?? null;
  if (!rootId) {
    rootId = newId("folder", "missionsRoot");
    plan.folders.push({
      _id: rootId,
      name: loc`Missions`,
      type: "JournalEntry",
      flags: { spycraft2: { missionsRoot: true } }
    });
  }

  // 2. Season 1, and the season in force.
  const seasons = { ...(settings.seasons ?? {}) };
  let seasonId = Object.hasOwn(seasons, campaign.seasonId) ? campaign.seasonId : null;
  if (!seasonId) {
    const first = Object.entries(seasons).sort(([, a], [, b]) => (a?.sort ?? 0) - (b?.sort ?? 0))[0]?.[0];
    if (first) seasonId = first;
    else {
      seasonId = "s1";
      plan.settings.seasons = {
        [seasonId]: {
          name: loc`Season 1`,
          qualities: [...(campaign.qualities ?? [])],
          historicalYear: "dates",
          playedAsFlashback: false,
          introMapId: null,
          notes: "",
          sort: 0
        }
      };
    }
    plan.settings.campaign = { ...campaign, seasonId };
  }

  // 6. Old filed records, numbered in the order they were made. (Before step 3, which numbers after them.)
  const inRecords = recordFolderIds(folders);
  // The mission in play is numbered after them; a journal an interrupted run made for it does not count here.
  const numberedBefore = entries.filter(entry => sourceFlag(entry)?.kind !== "setting");
  let highest = Math.max(0, ...numberedBefore.map(entry => missionFlag(entry)?.playedOrder).filter(whole));
  const legacy = entries.filter(entry => inRecords.has(entry.folder) && !missionFlag(entry)).sort(byCreation);
  for (const entry of legacy) {
    highest += 1;
    const record = legacyRecord({
      name: entry.name ?? "",
      seasonId,
      playedOrder: highest,
      recordId: newId("record", "legacy", entry.id)
    });
    plan.journals.update.push({ _id: entry.id, flags: { spycraft2: { mission: record } } });
  }
  plan.counts.filed = legacy.length;

  // 7. Page ownership of the entries that are mission journals from now on.
  for (const entry of entries) {
    const fresh = legacy.includes(entry);
    if (!fresh && !missionFlag(entry)) continue;
    const repairs = options.ownershipRepairs?.(entry) ?? null;
    if (fresh || repairs?.entry || repairs?.pages?.length) plan.ownership.push({ id: entry.id, repairs });
  }

  const madeFrom = (kind, key) =>
    entries.find(entry => sourceFlag(entry)?.kind === kind && sourceFlag(entry)?.key === key) ?? null;
  const journal = (id, name, record, source) => ({
    _id: id,
    name,
    folder: rootId,
    flags: { spycraft2: { mission: { ...record, name }, missionSource: source } }
  });
  const intelPhase = played => storyScene(0, loc`Intel Phase`, "intel", played);
  let order = Math.max(0, ...entries.map(entry => missionFlag(entry)?.order).filter(whole));

  // 3. The mission in the setting.
  const stored = settings.mission && typeof settings.mission === "object" ? settings.mission : {},
    mission = storedMission(stored),
    inPlay = mission.active || mission.ended,
    source = { kind: "setting", key: String(stored.recordId || "mission") };
  if (!stored.missionId && inPlay) {
    const made = madeFrom(source.kind, source.key),
      missionId = made?.id ?? newId("journal", source.kind, source.key),
      name = mission.name || loc`Unnamed mission`,
      // A journal made by an earlier, interrupted run is the record to keep; only its number is worked out again.
      fresh = () => ({
        ...migratedRecord(mission, mission.active ? "active" : "ended", {
          order: 0,
          seasonId,
          storyScenes: {
            [newId("storyScene", source.kind, source.key, 0).slice(0, 8)]: intelPhase(playedAs(1, false)),
            [newId("storyScene", source.kind, source.key, 1).slice(0, 8)]: storyScene(
              1,
              loc`In play at the update`,
              "standard",
              playedAs(2, true),
              true
            )
          },
          dramaticOverride: dramaticCount(mission)
        }),
        date: clock
          ? { year: clock.year ?? null, month: clock.month ?? null, day: clock.day ?? null, hour: null }
          : null,
        qualitiesAtEnd: mission.active ? null : [...(campaign.qualities ?? [])],
        // The mission usage period running is this mission's: its settlements and its report card's buttons go by it.
        periodKey: options.missionPeriod != null && options.missionPeriod !== "" ? String(options.missionPeriod) : null
      }),
      record = { ...(made ? missionFlag(made) : fresh()), playedOrder: highest + 1 };
    if (made && missionFlag(made)?.playedOrder !== record.playedOrder)
      plan.journals.update.push({
        _id: made.id,
        flags: { spycraft2: { mission: { playedOrder: record.playedOrder } } }
      });
    if (!made) plan.journals.create.push(journal(missionId, name, { ...record, mirrorOf: 1 }, source));
    // Every stored key stays, so Undo notes and settlement still match.
    plan.settings.mission = { ...stored, ...record, mirrorOf: 0, name, missionId, rev: 1 };
    plan.counts.inPlay = 1;
  } else if (!stored.missionId && planHasContent(stored)) {
    if (!madeFrom(source.kind, source.key)) {
      order += 1;
      const record = {
        ...migratedRecord(mission, "planned", {
          order,
          seasonId,
          storyScenes: { [newId("storyScene", source.kind, source.key, 0).slice(0, 8)]: intelPhase(null) },
          dramaticOverride: dramaticCount(mission)
        }),
        recordId: stored.recordId || newId("record", source.kind, source.key)
      };
      plan.journals.create.push(
        journal(newId("journal", source.kind, source.key), mission.name || loc`Unnamed mission`, record, source)
      );
    }
    plan.settings.mission = {};
    plan.counts.planned = 1;
  }

  // The story scene being played, also when an earlier run wrote the mission and stopped before the scene state.
  const settled = plan.settings.mission ?? stored,
    migrated = entries.find(entry => entry.id === settled.missionId && sourceFlag(entry)?.kind === "setting");
  // Stamped with the scene usage period running: a scene state of another period is read as none (state.mjs), so a
  // story scene stored under another period, or none, is no story scene and is set again.
  const scene = String(options.sceneEpoch ?? "initial"),
    kept = settings.sceneState?.scene === scene ? settings.sceneState : {};
  if (settled.state === "active" && (plan.settings.mission || migrated) && !kept.storySceneId) {
    const playing = Object.entries(settled.storyScenes ?? {}).find(([, scene]) => scene?.extra)?.[0];
    if (playing) plan.settings.sceneState = { ...kept, scene, storySceneId: playing };
  }

  // 4. Drafts, oldest first.
  const drafts = Object.entries(settings.missionDrafts ?? {})
    .filter(([, draft]) => draft && typeof draft === "object")
    .sort(
      ([a, x], [b, y]) =>
        (x.savedAt ?? 0) - (y.savedAt ?? 0) ||
        String(x.name ?? "").localeCompare(String(y.name ?? "")) ||
        a.localeCompare(b)
    );
  for (const [id, draft] of drafts) {
    if (madeFrom("draft", id)) continue;
    order += 1;
    const kept = missionPlan(draft.plan ?? {}),
      record = {
        ...migratedRecord(kept, "planned", {
          order,
          seasonId,
          storyScenes: { [newId("storyScene", "draft", id, 0).slice(0, 8)]: intelPhase(null) },
          dramaticOverride: dramaticCount(kept)
        }),
        recordId: newId("record", "draft", id)
      };
    plan.journals.create.push(
      journal(newId("journal", "draft", id), draft.name || kept.name || loc`Unnamed mission`, record, {
        kind: "draft",
        key: id
      })
    );
    plan.counts.drafts += 1;
  }

  plan.nothing =
    !plan.folders.length &&
    !plan.journals.create.length &&
    !plan.journals.update.length &&
    !plan.ownership.length &&
    !Object.keys(plan.settings).length;
  return plan;
}

/** The GC's one notice after the move, or "" when nothing was moved. Each part is a whole sentence. */
export function missionsMigrationNotice(counts = {}) {
  const drafts = counts.drafts ?? 0,
    filed = counts.filed ?? 0,
    parts = [];
  if ((counts.planned ?? 0) + (counts.inPlay ?? 0)) parts.push(loc`Your mission is now in the Campaign view.`);
  if (drafts === 1) parts.push(loc`1 draft is now a planned mission in the Campaign view.`);
  else if (drafts) parts.push(loc`${drafts} drafts are now planned missions in the Campaign view.`);
  if (filed === 1) parts.push(loc`1 filed record is now a filed mission in the Campaign view.`);
  else if (filed) parts.push(loc`${filed} filed records are now filed missions in the Campaign view.`);
  return parts.join(" ");
}

/** -1, 0 or 1: two dates compared at the precision both have (a bare year equals any month of it). */
function compareDates(a, b) {
  for (const part of ["year", "month", "day"]) {
    if (a?.[part] == null || b?.[part] == null) return 0;
    if (a[part] !== b[part]) return a[part] < b[part] ? -1 : 1;
  }
  return 0;
}
const dated = record => record?.date?.year != null;

/**
 * Where "Treat as a filed mission…" puts one more old record among the played missions (step 6), without reordering
 * the others.
 *
 * A dated record goes after the last old record dated no later than it (none: first of the old records). An undated
 * one goes after the last undated old record made no later than it, else before the first undated one (no undated
 * ones: after the last old record). Every played number at or above the one it takes rises by one.
 *
 * @param {Array<{id: string, playedOrder: number|null, legacy?: boolean, date?: object, createdTime?: number}>} records
 *        every mission record with a played number, old or not
 * @param {{date?: object|null, createdTime?: number}} entry  the journal entry being added
 * @returns {{playedOrder: number, shifts: Array<{id: string, playedOrder: number}>}}
 */
export function legacyInsertPlan(records, entry) {
  const numbered = records.filter(record => whole(record.playedOrder)),
    block = numbered.filter(record => record.legacy).sort((a, b) => a.playedOrder - b.playedOrder),
    first = block[0]?.playedOrder ?? 1,
    afterBlock = block.length ? block.at(-1).playedOrder + 1 : first;
  let playedOrder;
  if (dated(entry)) {
    const before = block.filter(record => dated(record) && compareDates(record.date, entry.date) <= 0).at(-1);
    playedOrder = before ? before.playedOrder + 1 : first;
  } else {
    const undated = block.filter(record => !dated(record)),
      before = undated.filter(record => (record.createdTime ?? 0) <= (entry?.createdTime ?? 0)).at(-1);
    playedOrder = before ? before.playedOrder + 1 : (undated[0]?.playedOrder ?? afterBlock);
  }
  return {
    playedOrder,
    shifts: numbered
      .filter(record => record.playedOrder >= playedOrder)
      .map(record => ({ id: record.id, playedOrder: record.playedOrder + 1 }))
  };
}
