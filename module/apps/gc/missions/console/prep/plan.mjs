/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Editing a mission's story-scene plan (docs/design/gc-console.md, 4.3, 6.3 and 6.4), as named operations for the
 * one write path (11.2). Each entry of `PLAN_OPS` is `{ writes, apply(current, args) => changes }`, pure over the
 * plain snapshot the write path hands it; `prep.mjs` in this folder registers them. Every caller passes
 * `journalId`, since Prep may show a mission that is not the one in play.
 *
 * Order: the Intel Phase sorts first (0), the planned story scenes 1..n, extra ones (made in play) after them.
 * Every operation that adds, moves or removes a story scene writes the sorts afresh.
 *
 * Operations:
 *   addStoryScene      { id, title, kind? }            kind "standard" (default), "dramatic" or "intel"
 *   updateStoryScene   { id, changes }                 title, kind, style, ownYear, notesPageId
 *   moveStoryScene     { id, to }                      `to`: the new place among the planned ones, from 0
 *   removeStoryScene   { id }                          result `{ id, scene, leadsFrom }`, what restore takes
 *   restoreStoryScene  { id, scene, leadsFrom? }       the Undo of a removal
 *   listInStoryScene   { id, list, key, listed?, place?, mayTurnUp?, keepCounting?, at? }
 *                      `at`: where a new entry of a plain list goes (an Undo puts a map back as the main one)
 *                      `state`: an Undo's played-row state to put back with the listing (null: none recorded)
 *                      `undo`: an Undo; a row already listed again keeps its listing as it is
 *                      `after`: the state the removal left; `state` is put back only if the row still has it and
 *                      is still off the list (another client may have relisted it or pressed a result since)
 *                      list: objectives | complications | antagonists | events | maps | handouts | leadsTo
 *   claimNotesPage     { id, pageId, gone? }   a story scene's notes page, first one written wins: an id already
 *                      recorded is kept (and returned) unless it is `gone`, the page the caller found missing
 *   setOwnYear         { year }   and   clearDate {}   Readiness's two answers to "A flashback?"
 *   setBaseXpOverride  { value }                       the GC's own base XP (v18 19.1): a whole number of 0 or more,
 *                                                      or null for the rules' figure
 */
import { loc } from "../../../../../i18n.mjs";
import { Refusal } from "../../../../../error-notices.mjs";
import { rowKey, rowStartState } from "../../counts.mjs";
import { STORY_SCENE_KINDS, defaultStoryScene, missionState } from "../../record.mjs";
import { withFigures } from "../../plans/end.mjs";

export const TITLE_MAX = 80;
const WRITES = ["mission", "journal"];
/** A story scene's lists and, for those that name a row of the record, where that row is kept. */
const LISTS = {
  objectives: { rows: ["objectives"], kind: "objective", start: "open" },
  complications: { rows: ["security", "otherComplications"], kind: "complication", start: "counted" },
  antagonists: { rows: ["antagonists"], kind: "antagonist" },
  events: { rows: ["scriptedEvents"] },
  maps: {},
  handouts: {},
  leadsTo: {}
};

/** The states that count nothing in a story scene (counts.mjs). */
const NOT_HERE = ["nothere", "notfaced"];

const recordOf = current => {
  if (!current?.record) throw new Refusal(loc`That mission's journal is gone.`);
  return current.record;
};
const idOf = value => {
  const id = String(value ?? "");
  // A dotted key would be expanded by a document update (ops-core.mjs, `dottedKeys`).
  if (!id || id.includes(".")) throw new TypeError("A story scene needs an id without a dot.");
  return id;
};
const titleOf = value =>
  String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, TITLE_MAX);
const bySort = scenes =>
  Object.entries(scenes)
    .map(([id, scene]) => ({ id, scene }))
    .sort((a, b) => (Number(a.scene.sort) || 0) - (Number(b.scene.sort) || 0) || a.id.localeCompare(b.id));
const isPlanned = scene => scene.kind !== "intel" && !scene.extra;

/** The ids of the planned story scenes (not the Intel Phase, not extra ones) in plan order. */
export const plannedIds = record =>
  bySort(record?.storyScenes ?? {})
    .filter(entry => isPlanned(entry.scene))
    .map(entry => entry.id);

/** The story scenes with their sorts written afresh: Intel Phase 0, `planned` 1..n in the order given, extras after. */
function sorted(scenes, planned) {
  const entries = bySort(scenes),
    extras = entries.filter(entry => entry.scene.extra && entry.scene.kind !== "intel").map(entry => entry.id),
    out = {};
  for (const { id, scene } of entries) {
    const at = planned.indexOf(id),
      extra = extras.indexOf(id);
    out[id] = { ...scene, sort: scene.kind === "intel" ? 0 : at >= 0 ? at + 1 : planned.length + 1 + extra };
  }
  return out;
}

function sceneOf(record, id) {
  const scene = record.storyScenes?.[id];
  if (!scene) throw new Refusal(loc`That story scene is no longer in the plan.`);
  return scene;
}
/** The story scene the table is in: only the mission in play has one. */
const beingPlayed = (current, id) =>
  current.inPlay === true &&
  missionState(current.record) === "active" &&
  current.sceneState?.storySceneId === id &&
  !!current.record?.storyScenes?.[id]?.played;

function addStoryScene(current, { id, title = "", kind = "standard" } = {}) {
  const record = recordOf(current),
    key = idOf(id),
    scenes = { ...(record.storyScenes ?? {}) };
  if (scenes[key]) throw new Refusal(loc`That story scene is already in the plan.`);
  if (!STORY_SCENE_KINDS.includes(kind)) throw new RangeError(`Unknown story scene kind: ${kind}`);
  // A second Intel Phase is the GC's call: Readiness notes it (a mission has one, p.423), nothing refuses it (19.1).
  scenes[key] = { ...defaultStoryScene(kind), title: titleOf(title) };
  const planned = plannedIds({ storyScenes: scenes }).filter(entry => entry !== key);
  return {
    record: { storyScenes: sorted(scenes, kind === "intel" ? planned : [...planned, key]) },
    result: { id: key }
  };
}

const FIELDS = {
  title: value => titleOf(value),
  kind(value, scene) {
    if (scene.kind === "intel") throw new Refusal(loc`The Intel Phase is neither standard nor dramatic.`);
    if (value !== "standard" && value !== "dramatic") throw new RangeError(`Unknown story scene kind: ${value}`);
    return value;
  },
  style: value => (value ? String(value) : null),
  ownYear(value) {
    if (value === null || value === undefined || String(value).trim() === "") return null;
    const year = Number(value);
    if (!Number.isSafeInteger(year)) throw new Refusal(loc`A year is a whole number.`);
    return year;
  },
  notesPageId: value => (value ? String(value) : null)
};

function updateStoryScene(current, { id, changes = {} } = {}) {
  const record = recordOf(current),
    scene = sceneOf(record, id),
    next = { ...scene };
  for (const [key, value] of Object.entries(changes)) {
    if (!Object.hasOwn(FIELDS, key)) throw new RangeError(`A story scene's ${key} is not set this way.`);
    next[key] = FIELDS[key](value, scene);
  }
  return { record: { storyScenes: { ...record.storyScenes, [id]: next } } };
}

function claimNotesPage(current, { id, pageId, gone = null } = {}) {
  const record = recordOf(current),
    scene = sceneOf(record, id),
    page = String(pageId ?? "");
  if (!page) throw new TypeError("claimNotesPage needs a page id.");
  const held = scene.notesPageId ?? null;
  if (held && held !== page && held !== gone) return { record: {}, result: { pageId: held } };
  return {
    record: { storyScenes: { ...record.storyScenes, [id]: { ...scene, notesPageId: page } } },
    result: { pageId: page }
  };
}

function moveStoryScene(current, { id, to } = {}) {
  const record = recordOf(current),
    scene = sceneOf(record, id);
  if (scene.kind === "intel") throw new Refusal(loc`The Intel Phase stays first.`);
  if (scene.extra) throw new Refusal(loc`An extra story scene is not part of the planned order.`);
  const planned = plannedIds(record).filter(entry => entry !== id),
    at = Math.max(0, Math.min(planned.length, Math.trunc(Number(to)) || 0));
  planned.splice(at, 0, id);
  return { record: { storyScenes: sorted(record.storyScenes, planned) }, result: { to: at, of: planned.length } };
}

function removeStoryScene(current, { id } = {}) {
  const record = recordOf(current),
    scene = sceneOf(record, id);
  // What a played story scene recorded counts toward XP (4.3); removing it would change a result, not the plan.
  if (scene.played)
    throw new Refusal(
      loc`${scene.title || loc`This story scene`} has been played: its results count toward XP, so it stays.`
    );
  const scenes = {},
    leadsFrom = [];
  for (const [key, other] of Object.entries(record.storyScenes)) {
    if (key === id) continue;
    if ((other.leadsTo ?? []).includes(id)) {
      // With its place in that list, so Undo puts the link back where it was.
      leadsFrom.push({ id: key, at: other.leadsTo.indexOf(id) });
      scenes[key] = { ...other, leadsTo: other.leadsTo.filter(entry => entry !== id) };
    } else scenes[key] = other;
  }
  return {
    record: { storyScenes: sorted(scenes, plannedIds({ storyScenes: scenes })) },
    result: { id, scene, leadsFrom }
  };
}

function restoreStoryScene(current, { id, scene, leadsFrom = [] } = {}) {
  const record = recordOf(current),
    key = idOf(id),
    scenes = { ...(record.storyScenes ?? {}) };
  if (scenes[key]) throw new Refusal(loc`That story scene is already back in the plan.`);
  if (!scene || typeof scene !== "object") throw new TypeError("restoreStoryScene needs the removed story scene.");
  // Back at the place it left: before the one that now holds its old sort.
  const planned = plannedIds(record),
    at = planned.findIndex(other => (Number(scenes[other].sort) || 0) >= (Number(scene.sort) || 0));
  if (isPlanned(scene)) planned.splice(at < 0 ? planned.length : at, 0, key);
  // A row deleted between the removal and the Undo does not come back as a dangling listing.
  const restored = {
    ...defaultStoryScene(scene.kind),
    ...scene,
    leadsTo: (scene.leadsTo ?? []).filter(to => scenes[to])
  };
  for (const [list, spec] of Object.entries(LISTS)) {
    if (!spec.rows || !Array.isArray(restored[list])) continue;
    const keys = new Set(rowsOf(record, list).map(rowKey));
    restored[list] = restored[list].filter(listing => keys.has(list === "antagonists" ? listing?.key : listing));
  }
  scenes[key] = restored;
  for (const link of leadsFrom) {
    const from = typeof link === "string" ? link : link?.id,
      links = [...(scenes[from]?.leadsTo ?? [])];
    if (!scenes[from] || links.includes(key)) continue;
    const place = Number.isSafeInteger(link?.at) ? Math.min(Math.max(link.at, 0), links.length) : links.length;
    links.splice(place, 0, key);
    scenes[from] = { ...scenes[from], leadsTo: links };
  }
  return { record: { storyScenes: sorted(scenes, planned) }, result: { id: key } };
}

const rowsOf = (record, list) => LISTS[list].rows.flatMap(name => record[name] ?? []);

function listInStoryScene(
  current,
  {
    id,
    list,
    key,
    listed = true,
    place,
    mayTurnUp,
    disposition,
    hidden,
    map,
    keepCounting = false,
    at = null,
    state,
    after,
    undo = false
  } = {}
) {
  const record = recordOf(current),
    scene = sceneOf(record, id),
    spec = Object.hasOwn(LISTS, list) ? LISTS[list] : null;
  if (!Object.hasOwn(LISTS, list)) throw new RangeError(`A story scene has no list "${list}".`);
  const entry = String(key ?? "");
  if (!entry) throw new TypeError("listInStoryScene needs a key.");
  const row = spec.rows ? rowsOf(record, list).find(candidate => rowKey(candidate) === entry) : null;
  const next = { ...scene },
    live = beingPlayed(current, id),
    rows = { ...(scene.played?.rows ?? {}) },
    wasListed = (scene[list] ?? []).some(listing => (list === "antagonists" ? listing?.key : listing) === entry);
  if (list === "antagonists") {
    const before = scene.antagonists ?? [],
      known = before.find(listing => listing?.key === entry);
    if (listed) {
      if (!row) throw new Refusal(loc`That NPC is no longer among the mission's antagonists.`);
      const perScene = !!(row.full || row.promoted),
        count = place === undefined ? (known?.place ?? 1) : Math.max(0, Math.min(99, Math.trunc(Number(place)) || 0)),
        rawDisposition = disposition === undefined ? known?.disposition : disposition,
        nextDisposition = ["hostile", "neutral", "friendly", "keep"].includes(rawDisposition) ? rawDisposition : null,
        nextHidden = hidden === undefined ? known?.hidden : !!hidden,
        nextMap = map === undefined ? known?.map : map,
        listing = {
          key: entry,
          place: count,
          // "May turn up" is for full and promoted NPCs only (4.3).
          mayTurnUp: perScene && (mayTurnUp === undefined ? !!known?.mayTurnUp : !!mayTurnUp),
          ...(nextDisposition ? { disposition: nextDisposition } : {}),
          ...(nextHidden !== undefined ? { hidden: !!nextHidden } : {}),
          ...(nextMap ? { map: nextMap } : {})
        };
      // An Undo of a row listed again meanwhile keeps that listing as the other client left it.
      if (known && undo) next.antagonists = before;
      else
        next.antagonists = known ? before.map(other => (other?.key === entry ? listing : other)) : [...before, listing];
    } else next.antagonists = before.filter(listing => listing?.key !== entry);
  } else {
    const before = scene[list] ?? [];
    if (listed) {
      if (spec.rows && !row) throw new Refusal(loc`That row is no longer in the mission.`);
      if (list === "leadsTo") {
        const target = record.storyScenes?.[entry];
        if (!target || entry === id || target.kind === "intel")
          throw new Refusal(loc`A story scene leads to another story scene of this mission.`);
      }
      if (before.includes(entry)) next[list] = before;
      else {
        const spot = Number.isSafeInteger(at) ? Math.max(0, Math.min(at, before.length)) : before.length;
        next[list] = [...before.slice(0, spot), entry, ...before.slice(spot)];
      }
    } else next[list] = before.filter(other => other !== entry);
  }
  // The story scene being played (4.3): listing an objective or a complication also starts it here; unlisting a
  // row either keeps what it counts here (its state is then written down) or stops counting it.
  if (live && spec.kind) {
    if (listed && spec.start && (!rows[entry] || NOT_HERE.includes(rows[entry]))) rows[entry] = spec.start;
    // Only a listing really taken off changes what was recorded: a late, repeated request changes nothing.
    if (!listed && wasListed) {
      const state = rows[entry] ?? rowStartState(record, id, spec.kind, entry);
      // Stop counting writes "not here" down: with no state at all, a row no story scene lists would fall back to
      // its typed count (counts.mjs) and count again.
      rows[entry] = keepCounting ? state : spec.kind === "antagonist" ? "notfaced" : "nothere";
    }
    next.played = { ...scene.played, rows };
  } else if (scene.played && spec.kind && !rows[entry] && listed !== wasListed) {
    // A story scene played earlier: a result never pressed is read from the listing, so a change to the listing
    // first writes down what it counted. Taken off, the row keeps its result; put on, it counts nothing here.
    rows[entry] = listed
      ? spec.kind === "antagonist"
        ? "notfaced"
        : "nothere"
      : rowStartState(record, id, spec.kind, entry);
    next.played = { ...scene.played, rows };
  }
  // An Undo of a removal puts back the state the row had here, as well as the listing.
  const untouched = after === undefined || (scene.played?.rows?.[entry] ?? null) === after;
  if (listed && !wasListed && untouched && scene.played && spec.kind && state !== undefined) {
    const restored = { ...(next.played?.rows ?? rows) };
    if (state === null) delete restored[entry];
    else restored[entry] = String(state);
    next.played = { ...scene.played, ...next.played, rows: restored };
  }
  // A removal answers with what it took off, read inside this serialized write, so the editor's Undo puts back
  // exactly that: the antagonist listing's count and "may turn up", or a plain entry's place in its list, and what
  // the row had recorded here before and after it (a played story scene only).
  if (listed || !wasListed) return { record: { storyScenes: { ...record.storyScenes, [id]: next } } };
  const taken = list === "antagonists" ? (scene.antagonists ?? []).find(listing => listing?.key === entry) : null,
    spot = list === "antagonists" ? -1 : (scene[list] ?? []).indexOf(entry);
  return {
    record: { storyScenes: { ...record.storyScenes, [id]: next } },
    result: {
      ...(taken
        ? {
            place: taken.place,
            mayTurnUp: !!taken.mayTurnUp,
            ...(taken.disposition ? { disposition: taken.disposition } : {}),
            ...(taken.hidden !== undefined ? { hidden: !!taken.hidden } : {}),
            ...(taken.map ? { map: taken.map } : {})
          }
        : spot >= 0
          ? { at: spot }
          : {}),
      ...(scene.played ? { state: scene.played?.rows?.[entry] ?? null, after: next.played?.rows?.[entry] ?? null } : {})
    }
  };
}

function setOwnYear(current, { year } = {}) {
  recordOf(current);
  return { record: { ownYear: FIELDS.ownYear(year) } };
}

function setBaseXpOverride(current, { value = null } = {}) {
  const record = recordOf(current);
  // A number, or only digits typed; blank (or nothing) gives the rules' figure back. Anything else is refused.
  const typed = typeof value === "string" ? value.trim() : value;
  let xp = null;
  if (typed !== null && typed !== undefined && typed !== "") {
    const whole = typeof typed === "number" || (typeof typed === "string" && /^\d+$/.test(typed));
    xp = whole ? Number(typed) : NaN;
    if (!Number.isSafeInteger(xp) || xp < 0) throw new TypeError("The GC's base XP is a whole number of 0 or more.");
    xp = Math.abs(xp); // -0 is 0
  }
  // An ended or filed mission's settlement figures follow, as End's own setBaseXp does (Wrap-up shows the change).
  return { record: withFigures(record, { baseXpOverride: xp }) };
}

function clearDate(current) {
  recordOf(current);
  return { record: { date: null } };
}

export const PLAN_OPS = Object.freeze(
  Object.fromEntries(
    Object.entries({
      addStoryScene,
      updateStoryScene,
      claimNotesPage,
      moveStoryScene,
      removeStoryScene,
      restoreStoryScene,
      listInStoryScene,
      setOwnYear,
      clearDate,
      setBaseXpOverride
    }).map(([name, apply]) => [name, Object.freeze({ writes: WRITES, apply })])
  )
);
