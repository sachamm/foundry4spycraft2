/**
 * Mission copies, duplicates and imports (GC Console plan v17, 4.1 "Copies" to "Console Duplicate" and 4.7).
 *
 * A mission journal that arrives with a mission record is a copy unless its maker says otherwise
 * (`options.spycraft2.keepRecord`). The rules are the pure functions in the first half of this file, over plain
 * objects shaped as the plan's 11.1; the hooks and the console's Duplicate in the second half are a thin layer.
 *
 * Pure:
 * - `copyReset(record, opts)`: the plan of a record, as a new Planned record. A whitelist over `RECORD_KEYS`.
 *   opts: `keepFolder`, `exact` (take `plannedDate`), `runAgain: { seasonId, team }`, `codes` (codes in use),
 *   `order`, `copiedFrom`, `recordId`, `name`.
 * - `uniqueCode(code, used)`, `lastOrder(records)`, `exactCopyPlace(order, planned)`.
 * - `copyPages(pages)`, `ordinaryPageIds(pages)`: the pages a copy carries, all at NONE.
 * - `rewriteOwnLinks(text, pageIds, toId, { fromId, known })`, `copyLinkUpdates(entry, toId, opts)`,
 *   `copySourceId(entry, world)`: links into a copy's own pages follow the copy.
 * - `incomingMission(entry, options, world)`: what a journal on its way into the world becomes.
 * - `placeReturned(record, filed)`: where a Filed record back from a pack sits in played order.
 * - `adventureImportPlan(lists, world)`: what an Adventure import may create and update.
 * - `duplicatePlan(source, world, opts)`: the one create call of the console's Duplicate, and its toast.
 *
 * Foundry-bound: `registerMissionCopyHooks()` (called once from `spycraft2.mjs`) and `duplicateMission(journal,
 * { mode })` for the Campaign view. Every hook returns at once while `spycraft2.missionsNext` is off.
 */
import { loc } from "../../../i18n.mjs";
import { missionsNextEnabled } from "./gate.mjs";
import { RECORD_KEYS, defaultMissionRecord, keyUuid, missionState, uuidKey } from "./record.mjs";

/** The fixed id of every mission journal's Mission summary page (plan 4.9): the same in each, so never "own". */
export const SUMMARY_PAGE_ID = "sc2MissionSummry";
/** The page flag (`flags.spycraft2.afterActionNotes`) File sets on the After-action notes page (plan 4.9). */
export const AFTER_ACTION_FLAG = "afterActionNotes";

const NONE = 0;
const clone = value => (value === undefined ? undefined : structuredClone(value));
const recordIn = entry => entry?.flags?.spycraft2?.mission ?? null;

/**
 * A copy's flags: its source's with the copy's record, and without `missionSource`, the migration's mark on the
 * journals it made (a copy is no such journal, and a second migration run must not take it for one).
 */
export function copyFlags(flags, record) {
  const { missionSource: _missionSource, ...own } = flags?.spycraft2 ?? {};
  return { ...flags, spycraft2: { ...own, mission: record } };
}

/* ------------------------------------------------------------------ */
/* copyReset                                                           */
/* ------------------------------------------------------------------ */

/** What play leaves on a plan row (objective, antagonist, security device, complication): never part of a copy. */
export const ROW_RESULT_KEYS = ["complete", "doneIn", "encountered", "promoted", "overcome", "overcomeIn", "ignored"];

/** One plan entry without what play left on it. An entry that is not an object (an id, a tick) is kept as it is. */
const planEntry = entry => {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return clone(entry);
  const kept = { ...clone(entry) };
  for (const key of ROW_RESULT_KEYS) delete kept[key];
  return kept;
};

const planRows = rows => (Array.isArray(rows) ? rows : []).map(planEntry);
/** A plan value that is a list of entries or one entry: a complication ignored in play is not ignored in a copy. */
const planValue = value => (Array.isArray(value) ? value.map(planEntry) : planEntry(value));

/** Plan keys that hold results inside them, and how each is cleaned. */
const PLAN_CLEANERS = {
  storyScenes: scenes =>
    Object.fromEntries(
      Object.entries(scenes ?? {}).map(([id, scene]) => [
        id,
        { ...clone(scene), played: null, dramaticBypassed: false }
      ])
    ),
  objectives: planRows,
  antagonists: planRows,
  security: planRows,
  otherComplications: planRows,
  gearRestrictions: planValue,
  exposure: planValue,
  timeLimit: planValue,
  // A quality the GC paid for in play (scripted: false) belongs to that run.
  qualities: list => (Array.isArray(list) ? list : []).filter(entry => entry?.scripted !== false).map(planEntry),
  // A Marked for Death event from a liquidation roll belongs to the Start that rolled it (p.440).
  scriptedEvents: list => (Array.isArray(list) ? list : []).filter(entry => entry?.source !== "liquidation").map(clone)
};

/** A code no mission in `used` has: "SL" beside an "SL" becomes "SL2", then "SL3". An empty code stays empty. */
export function uniqueCode(code, used = []) {
  const text = String(code ?? "").trim(),
    taken = new Set([...used].map(entry => String(entry ?? "").trim()).filter(Boolean));
  if (!text || !taken.has(text)) return text;
  const base = text.replace(/\d+$/, "") || text;
  let n = 2;
  while (taken.has(`${base}${n}`)) n += 1;
  return `${base}${n}`;
}

/** The planned order that puts a mission last: one past the highest any record holds. */
export function lastOrder(records = []) {
  return 1 + Math.max(0, ...records.map(record => Number(record?.order) || 0));
}

/**
 * A new Planned record holding only the plan of `record`. Keys classed "plan" in `RECORD_KEYS` are kept (cleaned
 * of results where they nest them); everything else, an unclassed key included, comes from the model's defaults.
 * A `legacy` record's plan is its written page, so only its name and team are kept.
 */
export function copyReset(record, opts = {}) {
  const {
    keys = RECORD_KEYS,
    defaults = defaultMissionRecord(),
    keepFolder = record?.keepFolder === true,
    exact = false,
    runAgain = null,
    codes = [],
    order = null,
    copiedFrom = null,
    recordId = null,
    name
  } = opts;
  const source = record ?? {},
    copy = clone(defaults);
  if (source.legacy === true) {
    copy.name = source.name ?? copy.name;
    copy.team = clone(source.team ?? copy.team);
  } else {
    for (const [key, kind] of Object.entries(keys)) {
      if (kind !== "plan" || !(key in source)) continue;
      copy[key] = PLAN_CLEANERS[key] ? PLAN_CLEANERS[key](source[key]) : clone(source[key]);
    }
    // An exact copy is the plan as it was: the date it had before Start re-dated it (4.8).
    if (exact && source.plannedDate) copy.date = clone(source.plannedDate);
    if (runAgain) {
      copy.date = clone(defaults.date ?? null);
      copy.ownYear = defaults.ownYear ?? null;
      if (runAgain.seasonId !== undefined) copy.seasonId = runAgain.seasonId;
      if (runAgain.team) copy.team = [...runAgain.team];
    }
    copy.mapsFolderId = keepFolder ? (source.mapsFolderId ?? null) : (defaults.mapsFolderId ?? null);
  }
  if (name !== undefined) copy.name = name;
  // A copy is written by this build, whatever shape its source was stored in.
  for (const key of ["schema", "version"]) if (key in defaults) copy[key] = defaults[key];
  copy.state = "planned";
  copy.active = false;
  copy.ended = false;
  copy.legacy = false;
  copy.keepFolder = false;
  copy.plannedDate = null;
  copy.code = uniqueCode(copy.code, codes);
  copy.order = order ?? defaults.order ?? null;
  copy.copiedFrom = copiedFrom;
  if (recordId) copy.recordId = recordId;
  else if ("recordId" in copy && copy.recordId === source.recordId) copy.recordId = null;
  return copy;
}

/**
 * Where an exact copy of a Filed mission goes: its source's place in planned order, before the first Planned
 * mission with a higher `order`. `planned` is `[{ id, order }]`. Returns the copy's `order`, its `place` (1 is
 * first) and the `shifts` that make room: `[{ id, order }]` for each Planned mission that moves down one.
 */
export function exactCopyPlace(sourceOrder, planned = []) {
  const sorted = [...planned].sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0)),
    at = sorted.findIndex(entry => (Number(entry.order) || 0) > (Number(sourceOrder) || 0));
  if (at < 0) return { order: lastOrder(sorted), place: sorted.length + 1, shifts: [] };
  const order = Number(sorted[at].order) || 0;
  // Only as many as needed move: a gap in the numbering ends the run.
  const shifts = [];
  let next = order;
  for (const entry of sorted.slice(at)) {
    if ((Number(entry.order) || 0) > next) break;
    next += 1;
    shifts.push({ id: entry.id, order: next });
  }
  return { order, place: at + 1, shifts };
}

/* ------------------------------------------------------------------ */
/* Pages and links                                                     */
/* ------------------------------------------------------------------ */

const isAfterAction = page => page?.flags?.spycraft2?.[AFTER_ACTION_FLAG] === true;

/** The ids of a journal's pages that are its alone: not the Mission summary, whose id every mission shares. */
export function ordinaryPageIds(pages = []) {
  return pages.map(page => page?._id ?? page?.id).filter(id => id && id !== SUMMARY_PAGE_ID);
}

/** A page's ownership with every key at NONE (a merge leaves no key behind). */
function hidden(ownership) {
  return { ...Object.fromEntries(Object.keys(ownership ?? {}).map(key => [key, NONE])), default: NONE };
}

/**
 * The pages a copy carries: its source's, ids kept, without the After-action notes page (that account is of the
 * run that was filed), each shown to nobody. `legacy`: none, since a legacy record's page is its record.
 */
export function copyPages(pages = [], { legacy = false } = {}) {
  if (legacy) return [];
  return pages
    .filter(page => !isAfterAction(page))
    .map(page => ({ ...clone(page), ownership: hidden(page.ownership) }));
}

// A world link only: the same run of words inside a compendium UUID ("Compendium.<pack>.JournalEntry…") is left alone.
const OWN_LINK = /(?<![.\w])JournalEntry\.([A-Za-z0-9]{16})\.JournalEntryPage\.([A-Za-z0-9]{16})/g;

/**
 * Point links to a copy's own pages at the copy. A link `JournalEntry.<j>.JournalEntryPage.<p>` is rewritten to
 * journal `toId` when `p` is one of `pageIds` and `j` is the known source (`fromId`) or, as for a journal back from
 * a pack or another world, `known(j)` says no such journal is in the world.
 */
export function rewriteOwnLinks(text, pageIds, toId, { fromId = null, known = () => true } = {}) {
  if (typeof text !== "string" || !text.includes("JournalEntry.")) return text;
  const own = pageIds instanceof Set ? pageIds : new Set(pageIds);
  return text.replace(OWN_LINK, (match, journalId, pageId) => {
    if (journalId === toId || !own.has(pageId)) return match;
    if (journalId !== fromId && known(journalId)) return match;
    return `JournalEntry.${toId}.JournalEntryPage.${pageId}`;
  });
}

/**
 * Every change that makes a copy's own links resolve inside it. `entry` is plain journal data (`flags`, `pages`);
 * returns `{ record, pages: [{ _id, "text.content" }] }`, `record` null when no record link changed. Rewritten:
 * each story scene's `handouts`, the keys of `names` (stored through `uuidKey`), and page text.
 */
export function copyLinkUpdates(entry, toId, opts = {}) {
  const pageIds = new Set(ordinaryPageIds(entry?.pages ?? [])),
    fix = text => rewriteOwnLinks(text, pageIds, toId, opts),
    record = recordIn(entry);
  let changed = false,
    next = null;
  if (record) {
    next = clone(record);
    for (const scene of Object.values(next.storyScenes ?? {})) {
      const handouts = (scene?.handouts ?? []).map(fix);
      if (handouts.some((uuid, i) => uuid !== scene.handouts[i])) changed = true;
      if (scene?.handouts) scene.handouts = handouts;
    }
    if (next.names && typeof next.names === "object") {
      const names = Object.fromEntries(
        Object.entries(next.names).map(([key, value]) => [uuidKey(fix(keyUuid(key))), value])
      );
      if (Object.keys(names).some(key => !(key in next.names))) changed = true;
      next.names = names;
    }
  }
  const pages = [];
  for (const page of entry?.pages ?? []) {
    const content = page?.text?.content,
      fixed = fix(content);
    if (fixed !== content) pages.push({ _id: page._id ?? page.id, "text.content": fixed });
  }
  return { record: changed ? next : null, pages };
}

/**
 * The world mission a copy was made from: the journal `_stats.duplicateSource` names, else the mission journal
 * sharing one of the copy's ordinary page ids (of several, the one its own links name). `world.missions` is
 * `[{ id, pageIds }]`. Null when neither tells.
 */
export function copySourceId(entry, world = {}) {
  const missions = world.missions ?? [],
    named = /^JournalEntry\.([A-Za-z0-9]{16})$/.exec(entry?._stats?.duplicateSource ?? "")?.[1];
  if (named && named !== entry?._id && missions.some(mission => mission.id === named)) return named;
  const own = new Set(ordinaryPageIds(entry?.pages ?? []));
  if (!own.size) return null;
  const sharing = missions.filter(
    mission => mission.id && mission.id !== entry?._id && (mission.pageIds ?? []).some(id => own.has(id))
  );
  if (sharing.length < 2) return sharing[0]?.id ?? null;
  // A mission and a copy of it share page ids. The source is the one the arriving journal's own links name.
  const text = JSON.stringify([
      recordIn(entry)?.storyScenes ?? {},
      (entry.pages ?? []).map(page => page?.text?.content)
    ]),
    linked = new Set([...text.matchAll(OWN_LINK)].filter(match => own.has(match[2])).map(match => match[1]));
  return (sharing.find(mission => linked.has(mission.id)) ?? sharing[0]).id;
}

/* ------------------------------------------------------------------ */
/* What an arriving journal becomes                                    */
/* ------------------------------------------------------------------ */

/**
 * Where a Filed record back from a pack sits in played order: its own `playedOrder` when no filed mission has
 * it; else by date as the migration places a late record (plan 11.3): after the last dated no later than it; an
 * undated one after the last undated. `filed` is `[{ id, playedOrder, date }]`. Returns `{ playedOrder, shifts }`,
 * the shifts raising by one every filed mission at or above the number taken.
 */
export function placeReturned(record, filed = []) {
  const number = entry => Number(entry?.playedOrder) || 0,
    own = number(record);
  if (own > 0 && !filed.some(entry => number(entry) === own)) return { playedOrder: own, shifts: [] };
  const stamp = date =>
      Number.isFinite(date?.year)
        ? date.year * 10000 + (Number(date.month) || 0) * 100 + (Number(date.day) || 0)
        : null,
    mine = stamp(record?.date),
    sorted = [...filed].sort((a, b) => number(a) - number(b));
  let after = 0;
  for (const entry of sorted) {
    const theirs = stamp(entry.date);
    if (mine === null ? theirs === null : theirs !== null && theirs <= mine) after = number(entry);
  }
  // Undated with no undated record to follow: last, since nothing dates it before any other.
  if (mine === null && !after) after = Math.max(0, ...sorted.map(number));
  const playedOrder = after + 1,
    shifts = sorted
      .filter(entry => number(entry) >= playedOrder)
      .map(entry => ({ id: entry.id, playedOrder: number(entry) + 1 }));
  return { playedOrder, shifts };
}

/**
 * What a journal on its way into the world becomes. `entry` is its plain data, `options` the create options,
 * `world` is `{ missions: [{ id, pageIds, record }], newId }`.
 * Returns `{ kind }`: "none" (no record), "keep" (its maker keeps the record, or it goes into a pack),
 * "returned" (a Filed record this world lacks, back from a pack; with `record`), or "copy" (with `record`,
 * `pages`, `ownership`, `flags`, `sourceId`, `legacy`).
 */
export function incomingMission(entry, options = {}, world = {}) {
  const record = recordIn(entry);
  if (!record || typeof record !== "object") return { kind: "none" };
  if (options?.spycraft2?.keepRecord || options?.pack || entry?.pack) return { kind: "keep" };
  const missions = world.missions ?? [],
    records = missions.map(mission => mission.record).filter(Boolean),
    held = record.recordId && records.some(other => other.recordId === record.recordId);
  if (options?.fromCompendium === true && record.state === "filed" && !held) {
    const filed = missions
        .filter(mission => mission.record?.state === "filed")
        .map(mission => ({ id: mission.id, playedOrder: mission.record.playedOrder, date: mission.record.date })),
      place = placeReturned(record, filed);
    return {
      kind: "returned",
      record: {
        ...clone(record),
        playedOrder: place.playedOrder,
        recordId: record.recordId || world.newId?.() || null
      },
      shifts: place.shifts
    };
  }
  const sourceId = copySourceId(entry, world),
    legacy = record.legacy === true;
  const copy = copyReset(record, {
    name: entry.name,
    codes: records.map(other => other.code),
    order: lastOrder(records),
    copiedFrom: sourceId,
    recordId: world.newId?.() ?? null
  });
  return {
    kind: "copy",
    sourceId,
    legacy,
    record: copy,
    pages: copyPages(entry.pages ?? [], { legacy }),
    ownership: hidden(entry.ownership),
    flags: copyFlags(entry.flags, copy)
  };
}

/* ------------------------------------------------------------------ */
/* Adventure import                                                    */
/* ------------------------------------------------------------------ */

const FOLDER_FLAGS = ["missionsRoot", "sharedMaps"];

/**
 * What an Adventure import may do to missions (plan 4.7). `lists` is `{ toCreate, toUpdate }` as the
 * `preImportAdventure` hook gives them (plain data by document name); `world` is `{ missions, newId,
 * folderFlags: { missionsRoot, sharedMaps } (the id of the world folder holding each flag, or null), inPlay: {
 * name, sceneIds, actorIds } }`.
 *
 * - A mission journal the world already holds moves from `toUpdate` to `toCreate` under a new id, so an import
 *   never replaces a mission record; its own links follow it.
 * - Each incoming mission record is marked `keepFolder` when its maps folder comes along; the create hook then
 *   resets it as it does any copy.
 * - Incoming `missionsRoot` and `sharedMaps` folder flags are dropped when the world has such a folder.
 *
 * Returns new lists and what to tell the GC: `moved` (names) and `inPlayLinks` (`{ scenes, actors }` names the
 * import will overwrite while the mission in play links them).
 */
export function adventureImportPlan(lists, world = {}) {
  const toCreate = clone(lists?.toCreate ?? {}),
    toUpdate = clone(lists?.toUpdate ?? {}),
    moved = [];
  const folders = [...(toCreate.Folder ?? []), ...(toUpdate.Folder ?? [])],
    // A folder the import only updates is already some world mission's: a copy does not share it.
    folderIds = new Set((toCreate.Folder ?? []).map(folder => folder._id)),
    updated = toUpdate.JournalEntry ?? [],
    stay = [];
  for (const entry of updated) {
    if (!recordIn(entry)) {
      stay.push(entry);
      continue;
    }
    const fromId = entry._id,
      toId = world.newId();
    const links = copyLinkUpdates(entry, toId, { fromId });
    if (links.record) entry.flags.spycraft2.mission = links.record;
    for (const change of links.pages) {
      const page = entry.pages.find(candidate => (candidate._id ?? candidate.id) === change._id);
      page.text.content = change["text.content"];
    }
    entry._id = toId;
    (toCreate.JournalEntry ??= []).push(entry);
    moved.push(entry.name);
  }
  if (updated.length) toUpdate.JournalEntry = stay;
  for (const entry of toCreate.JournalEntry ?? []) {
    const record = recordIn(entry);
    if (record) record.keepFolder = Boolean(record.mapsFolderId) && folderIds.has(record.mapsFolderId);
  }
  for (const folder of folders)
    for (const flag of FOLDER_FLAGS)
      // The world's own flagged folder keeps its flag when the import updates it; only a rival loses it.
      if (world.folderFlags?.[flag] && world.folderFlags[flag] !== folder._id && folder.flags?.spycraft2?.[flag])
        delete folder.flags.spycraft2[flag];
  const linked = (list, ids) => (list ?? []).filter(doc => (ids ?? []).includes(doc._id)).map(doc => doc.name);
  return {
    toCreate,
    toUpdate,
    moved,
    inPlayLinks: {
      mission: world.inPlay?.name ?? null,
      scenes: linked(toUpdate.Scene, world.inPlay?.sceneIds),
      actors: linked(toUpdate.Actor, world.inPlay?.actorIds)
    }
  };
}

/* ------------------------------------------------------------------ */
/* Console Duplicate                                                   */
/* ------------------------------------------------------------------ */

/** "2nd", "3rd", "11th": a place in planned order, for the Duplicate toast. */
export function ordinal(n) {
  const tens = n % 100,
    unit = tens >= 11 && tens <= 13 ? 0 : n % 10;
  return unit === 1 ? loc`${n}st` : unit === 2 ? loc`${n}nd` : unit === 3 ? loc`${n}rd` : loc`${n}th`;
}

/**
 * The console's Duplicate as one create call. `source` is `{ id, entry (plain journal data), record (the
 * authority's) }`; `world` is `{ missions: [{ id, record }], newId, seasonId, lastTeam }`; `mode` is "asIs" (a
 * Planned or in-play source), or for a Filed one "runAgain" or "exact".
 * Returns `{ data, options, shifts, place, toast, legacy }`: `data` and `options` for `JournalEntry.create`,
 * `shifts` the Planned missions an exact copy moves down.
 */
export function duplicatePlan(source, world = {}, { mode = "asIs" } = {}) {
  const missions = world.missions ?? [],
    records = missions.map(mission => mission.record).filter(Boolean),
    // Only journals the world holds have a place to move; a record still on its way in has no id yet.
    planned = missions
      .filter(mission => mission.id && mission.record?.state === "planned")
      .map(mission => ({ id: mission.id, order: mission.record.order })),
    record = source.record ?? recordIn(source.entry) ?? {},
    filed = record.state === "filed",
    legacy = record.legacy === true,
    exact = filed && mode === "exact",
    id = world.newId(),
    spot = exact
      ? exactCopyPlace(record.order, planned)
      : { order: lastOrder(records), place: planned.length + 1, shifts: [] };
  const copy = copyReset(record, {
    exact,
    runAgain: filed && mode === "runAgain" ? { seasonId: world.seasonId, team: world.lastTeam } : null,
    codes: records.map(other => other.code),
    order: spot.order,
    copiedFrom: source.id,
    recordId: world.newId(),
    name: source.entry?.name ?? record.name
  });
  const { _stats: _stats, ...rest } = clone(source.entry ?? {}),
    data = {
      ...rest,
      _id: id,
      name: copy.name,
      ownership: hidden(rest.ownership),
      pages: copyPages(rest.pages ?? [], { legacy }),
      flags: copyFlags(rest.flags, copy)
    };
  const links = copyLinkUpdates(data, id, { fromId: source.id });
  if (links.record) data.flags.spycraft2.mission = links.record;
  for (const change of links.pages)
    data.pages.find(page => (page._id ?? page.id) === change._id).text.content = change["text.content"];
  const label = copy.code ? `${copy.name} (${copy.code})` : copy.name,
    where = loc`${ordinal(spot.place)} planned`,
    kind = exact ? loc`exact copy` : filed && mode === "runAgain" ? loc`planned again` : loc`copy`;
  return {
    data,
    options: { keepId: true, keepEmbeddedIds: true, spycraft2: { keepRecord: true } },
    shifts: spot.shifts,
    place: spot.place,
    legacy,
    toast: legacy
      ? loc`${label}: ${kind}, ${where}. An older record copies its name and team only, without its written page.`
      : loc`${label}: ${kind}, ${where}`
  };
}

/* ------------------------------------------------------------------ */
/* Foundry layer                                                       */
/* ------------------------------------------------------------------ */

/**
 * The options on this file's own repair writes: `spycraft2.ensure`, the mark ownership.mjs exports as
 * `ENSURE_OPTIONS`, so its ownership hooks skip them (written out here until that file is on main).
 */
const REPAIR = Object.freeze({ render: false, spycraft2: { ensure: true } });

const isLead = () => globalThis.game?.users?.activeGM?.isSelf === true;
const newId = () => foundry.utils.randomID();

/**
 * Records this client's create hook has handed out and the world may not hold yet. One call can create several
 * journals (an Adventure import), and each is reset before any exists, so codes, planned order and record ids
 * already given are counted until the journals show up, or ten seconds pass.
 */
const reserved = [];
/** Forget every reservation (tests: each stand-in world starts with none). */
export const forgetCopyReservations = () => void reserved.splice(0);
const RESERVED_MS = 10_000;

/** The stored `mission` setting: the authority for the journal its `missionId` names (plan 4.1). */
const storedSetting = () => {
  try {
    return game.settings.get("spycraft2", "mission") ?? {};
  } catch {
    return {};
  }
};

/** A world journal's record from its authority: the setting when it points at the journal, else the flag. */
function authorityRecord(journal) {
  const setting = storedSetting();
  return setting.missionId && setting.missionId === journal.id ? setting : recordIn(journal);
}

/** Every world mission journal, soft-deleted ones included, as the pure functions read them. */
function worldMissions() {
  const missions = [...(game.journal ?? [])]
    .filter(journal => recordIn(journal))
    .map(journal => ({
      id: journal.id,
      pageIds: ordinaryPageIds(journal.pages.contents),
      record: authorityRecord(journal)
    }));
  const held = new Set(missions.map(mission => mission.record.recordId).filter(Boolean)),
    now = Date.now();
  for (let i = reserved.length - 1; i >= 0; i -= 1)
    if (now - reserved[i].at > RESERVED_MS || held.has(reserved[i].record.recordId)) reserved.splice(i, 1);
  return [...missions, ...reserved.map(entry => ({ id: null, pageIds: [], record: entry.record }))];
}

/**
 * The entry update that stores a record whose links were rewritten. A document update merges objects, so a
 * `names` key that was renamed is deleted by name; story scenes merge cleanly, their `handouts` being arrays.
 */
export function recordLinkChange(before, after) {
  const gone = Object.keys(before?.names ?? {}).filter(key => !(key in (after.names ?? {})));
  return {
    "flags.spycraft2.mission.storyScenes": after.storyScenes ?? {},
    "flags.spycraft2.mission.names": { ...after.names, ...Object.fromEntries(gone.map(key => [`-=${key}`, null])) }
  };
}

/** A journal's own-link fixes, written by the lead in one entry update and one page batch. */
async function writeLinkUpdates(journal, links) {
  if (links.record) await journal.update(recordLinkChange(recordIn(journal), links.record), { ...REPAIR });
  if (links.pages.length) await journal.updateEmbeddedDocuments("JournalEntryPage", links.pages, { ...REPAIR });
}

function onPreCreateJournalEntry(doc, _data, options) {
  if (!missionsNextEnabled()) return;
  const entry = doc.toObject(),
    incoming = incomingMission({ ...entry, pack: doc.pack }, options, { missions: worldMissions(), newId });
  if (incoming.kind !== "returned" && incoming.kind !== "copy") return;
  reserved.push({ record: incoming.record, at: Date.now() });
  // Pages keep their ids (core's default, said outright): the record's page ids and links depend on it.
  if (options && typeof options === "object") options.keepEmbeddedIds = true;
  if (incoming.kind === "returned") {
    doc.updateSource({ flags: { ...entry.flags, spycraft2: { ...entry.flags.spycraft2, mission: incoming.record } } });
    ui.notifications.info(
      loc`${entry.name} is back as a filed record, ${ordinal(incoming.record.playedOrder)} played.`
    );
    return;
  }
  // The whole record is replaced, never merged: a merge would keep the source's results under the defaults.
  doc.updateSource(
    {
      ownership: incoming.ownership,
      pages: incoming.pages,
      flags: incoming.flags
    },
    { recursive: false }
  );
  if (incoming.legacy)
    ui.notifications.info(
      loc`${entry.name} is an older record: the copy has its name and team only, without its written page.`
    );
  else if (options?.fromCompendium) ui.notifications.info(loc`${entry.name} is a Planned copy: plan it in Prep.`);
}

/** Whether this client, as lead, has anything to do for a journal just created. */
const leadHandles = (journal, options) =>
  missionsNextEnabled() && isLead() && !journal.pack && !options?.spycraft2?.keepRecord && Boolean(recordIn(journal));

/** The lead finishes what the create hook could not: links that need the copy's id, and room in played order. */
async function onCreateJournalEntry(journal, options, waiting = new Set()) {
  if (!leadHandles(journal, options)) return;
  const record = recordIn(journal),
    entry = journal.toObject(),
    // A Filed record back from a pack was not copied just now: its `copiedFrom` is history, not its source.
    fromId =
      record.state !== "filed" && record.copiedFrom && record.copiedFrom !== journal.id ? record.copiedFrom : null;
  await writeLinkUpdates(journal, copyLinkUpdates(entry, journal.id, { fromId, known: id => game.journal.has(id) }));
  if (record.state !== "filed") return;
  // Its place is settled here, against the filed missions already handled: a record created in the same call and
  // still waiting is left out, and takes its own place in its turn.
  const number = other => Number(authorityRecord(other)?.playedOrder) || 0,
    settled = [...game.journal].filter(
      other => other.id !== journal.id && !waiting.has(other.id) && authorityRecord(other)?.state === "filed"
    ),
    place = placeReturned(
      record,
      settled.map(other => ({ id: other.id, playedOrder: number(other), date: authorityRecord(other).date }))
    );
  const changes = place.shifts.map(shift => ({
    _id: shift.id,
    "flags.spycraft2.mission.playedOrder": shift.playedOrder
  }));
  if (place.playedOrder !== record.playedOrder)
    changes.push({ _id: journal.id, "flags.spycraft2.mission.playedOrder": place.playedOrder });
  if (!changes.length) return;
  await CONFIG.JournalEntry.documentClass.updateDocuments(changes, { ...REPAIR });
  // The last Filed mission stays in the setting until the next Start: there the setting moves with its mirror.
  // Read after the journals were written, and only while it still holds that mission.
  const setting = storedSetting(),
    moved = place.shifts.find(shift => shift.id === setting.missionId);
  if (moved) await game.settings.set("spycraft2", "mission", { ...setting, playedOrder: moved.playedOrder });
}

function inPlayLinks() {
  // The last Filed mission stays in the setting until the next Start, and is not in play.
  const mission = storedSetting(),
    state = missionState(mission);
  if (state !== "active" && state !== "ended") return null;
  return {
    name: mission.name ?? "",
    sceneIds: Object.values(mission.storyScenes ?? {}).flatMap(scene => scene?.maps ?? []),
    // An antagonist names its NPC by UUID (`uuid`, and `typeKey` for the base actor of a token's).
    actorIds: [
      ...(mission.team ?? []),
      ...(mission.antagonists ?? []).flatMap(entry =>
        [entry?.uuid, entry?.typeKey].map(ref => /^Actor\.([A-Za-z0-9]{16})$/.exec(ref ?? "")?.[1]).filter(Boolean)
      )
    ]
  };
}

function onPreImportAdventure(adventure, formData, toCreate, toUpdate) {
  if (!missionsNextEnabled()) return;
  const flagged = flag => [...(game.folders ?? [])].find(folder => folder.flags?.spycraft2?.[flag])?.id ?? null;
  const plan = adventureImportPlan(
    { toCreate, toUpdate },
    {
      newId,
      folderFlags: { missionsRoot: flagged("missionsRoot"), sharedMaps: flagged("sharedMaps") },
      inPlay: inPlayLinks()
    }
  );
  // The hook's own objects are what core goes on to import, so they are changed in place.
  for (const [target, next] of [
    [toCreate, plan.toCreate],
    [toUpdate, plan.toUpdate]
  ]) {
    for (const key of Object.keys(target)) delete target[key];
    Object.assign(target, next);
  }
  const { mission, scenes, actors } = plan.inPlayLinks;
  if (scenes.length || actors.length)
    ui.notifications.warn(
      loc`This import overwrites what ${mission} uses in play: ${[...scenes, ...actors].join(", ")}.`,
      { permanent: true }
    );
  if (plan.moved.length)
    ui.notifications.info(
      loc`An import never replaces a mission: ${plan.moved.join(", ")} came in as a Planned copy beside the one here.`
    );
}

/** Register the copy and import hooks. They stay silent while `spycraft2.missionsNext` is off. */
export function registerMissionCopyHooks() {
  Hooks.on("preCreateJournalEntry", onPreCreateJournalEntry);
  // One at a time: journals created in one call each read the played order the one before left.
  let queue = Promise.resolve();
  const waiting = new Set();
  Hooks.on("createJournalEntry", (journal, options) => {
    if (!leadHandles(journal, options)) return;
    waiting.add(journal.id);
    queue = queue
      .then(() => {
        waiting.delete(journal.id);
        return onCreateJournalEntry(journal, options, waiting);
      })
      .catch(error => console.error("spycraft2 | mission copy", error));
  });
  Hooks.on("preImportAdventure", onPreImportAdventure);
}

/**
 * The console's Duplicate (plan 4.1). `mode`: "asIs" for a Planned or in-play mission; for a Filed one the
 * Campaign view asks and passes "runAgain" or "exact". `record` is the authority's record when the journal is
 * the mission in play (its mirror may be 2 s behind). Returns the new journal.
 */
export async function duplicateMission(journal, { mode = "asIs", record = null, seasonId, lastTeam } = {}) {
  if (!missionsNextEnabled()) return null;
  const plan = duplicatePlan(
    { id: journal.id, entry: journal.toObject(), record: record ?? authorityRecord(journal) },
    { missions: worldMissions(), newId, seasonId, lastTeam },
    { mode }
  );
  const Journal = CONFIG.JournalEntry.documentClass;
  if (plan.shifts.length)
    await Journal.updateDocuments(
      plan.shifts.map(shift => ({ _id: shift.id, "flags.spycraft2.mission.order": shift.order })),
      { ...REPAIR }
    );
  const copy = await Journal.create(plan.data, plan.options);
  ui.notifications.info(plan.toast);
  return copy;
}
