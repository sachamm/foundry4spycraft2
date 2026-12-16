/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * What a story scene counts, without Foundry (docs/design/gc-console.md 4.3, 6.6, 6.7 and 6.9; workstream M, #487):
 * the At stake rows with their state choices, and the closing list that Next story scene and End mission share.
 * Pure functions over plain records shaped as plan 11.1.
 *
 *   atStake(record, sceneId)                    the At stake rows of one story scene and of the whole mission
 *   rowStateChanges(record, args, sceneState)   the `setRowState` operation: one row's state in one story scene
 *   closingRows(record, sceneId, { fought })    the "Counted in it" list of a story scene that is ending
 *   closeStoryScene(record, sceneId, choices)   the record patch that ends it, and what puts that back
 *
 * Shapes this file settles (the plan leaves them to the owner):
 * - A row is named by its kind ("objective" | "complication" | "antagonist") and its key (`rowKey`); a dialog tick
 *   is sent under `rowId(kind, key)`.
 * - A state choice also keeps the engine's gates in step: Done sets the objective's `complete` and `doneIn`,
 *   Overcome the complication's `overcomeIn`, Faced the NPC's `encountered`. Leaving such a state clears the mark
 *   unless another played story scene still gives it.
 * - `played.closed` is true once a story scene's end was handled (by Next story scene or End mission), so a Resume
 *   followed by another End or Next story scene never raises `scenesPlayed` for it twice.
 */
import { loc } from "../../../../i18n.mjs";
import { Refusal } from "../../../../error-notices.mjs";
import { rowKey, rowStartState, rowState, storyScenesOf } from "../counts.mjs";
import { numberedStoryScenes, storySceneShort } from "../console/shell-view.mjs";
import { missionState } from "../record.mjs";

export const ROW_KINDS = Object.freeze(["objective", "complication", "antagonist"]);
/** The states a row can be given in one story scene, start state first (4.3). */
export const ROW_STATES = Object.freeze({
  objective: Object.freeze(["open", "done", "nothere"]),
  complication: Object.freeze(["counted", "overcome", "bypassed", "nothere"]),
  antagonist: Object.freeze(["notfaced", "faced"])
});
const COUNTS = { open: true, done: true, counted: true, overcome: true, bypassed: true, faced: true };
/** The state Count here and a re-tick give a row. */
const COUNTING_STATE = { objective: "open", complication: "counted", antagonist: "faced" };
const UNCOUNTED_STATE = { objective: "nothere", complication: "nothere", antagonist: "notfaced" };
/** The state that closes a row for later story scenes, and the record field that remembers where. */
export const CLOSING = { objective: "done", complication: "overcome", antagonist: "faced" };
const COMPLICATION_LISTS = ["security", "otherComplications"];

/** The id a dialog tick or a choice is sent under: kind and key, so an objective and an NPC never collide. */
export const rowId = (kind, key) => `${kind}:${key}`;
export const stateCounts = state => COUNTS[state] === true;

const stateWords = () => ({
  open: loc`Open`,
  done: loc`Done`,
  nothere: loc`Not here`,
  counted: loc`Counted`,
  overcome: loc`Overcome`,
  bypassed: loc`Bypassed`,
  notfaced: loc`Not faced`,
  faced: loc`Faced`,
  facedHere: loc`Faced here`
});
/** The word on a state's segment; a full or promoted NPC is "Faced here", an ordinary type "Faced". */
export const stateWord = (state, row = null) =>
  stateWords()[state === "faced" && row?.full ? "facedHere" : state] ?? String(state ?? "");

/** Every row of the record a story scene can count, with its kind, key and name. */
export function missionRows(record) {
  const rows = [];
  for (const entry of record?.objectives ?? []) {
    const key = rowKey(entry);
    if (key != null)
      rows.push({ kind: "objective", key, list: "objectives", name: entry.name || loc`Objective`, entry });
  }
  for (const list of COMPLICATION_LISTS)
    for (const entry of record?.[list] ?? []) {
      const key = rowKey(entry);
      if (key == null) continue;
      const name = entry.name || (list === "security" ? entry.id : "") || loc`Complication`;
      rows.push({ kind: "complication", key, list, name, security: list === "security", entry });
    }
  for (const entry of record?.antagonists ?? []) {
    const key = rowKey(entry);
    if (key == null) continue;
    const full = !!(entry.full || entry.promoted);
    rows.push({ kind: "antagonist", key, list: "antagonists", name: entry.name || loc`Antagonist`, full, entry });
  }
  return rows;
}
export const findRow = (record, kind, key) =>
  missionRows(record).find(row => row.key === key && (!kind || row.kind === kind)) ?? null;

const listedHere = (scene, row) =>
  row.kind === "objective"
    ? (scene?.objectives ?? []).includes(row.key)
    : row.kind === "complication"
      ? (scene?.complications ?? []).includes(row.key)
      : (scene?.antagonists ?? []).some(entry => entry?.key === row.key);

/** A story scene's long name: "Story scene 2: Docks at night", "Intel Phase", "Extra: Back alley". */
export function storySceneLong(record, id) {
  const short = storySceneShort(record, id);
  if (!short) return "";
  const number = numberedStoryScenes(record).find(scene => scene.id === id)?.number;
  return number ? loc`Story scene ${number}: ${short.title}` : short.title;
}
/** Its short name in one piece: "Cellar (3)". */
export function storySceneLabel(record, id) {
  const short = storySceneShort(record, id);
  return short ? `${short.title}${short.suffix}` : "";
}
/** How a line names a story scene after "in": its number, else its short title. */
const sceneRef = (record, id) =>
  String(numberedStoryScenes(record).find(scene => scene.id === id)?.number ?? storySceneLabel(record, id));

/** The story scene being played: the one the scene state names, when it has begun. */
export function storySceneInPlay(record, sceneState) {
  const id = sceneState?.storySceneId ?? null;
  return id && record?.storyScenes?.[id]?.played ? id : null;
}

/**
 * The other played story scene that closed a row (Done, Overcome) or faced an ordinary type, first by play order.
 * A type's once-per-mission credit comes only from a story scene that counts: one closed uncounted, or the Intel
 * Phase, faced it for nothing, so a later story scene may still face it.
 */
function closedElsewhere(record, row, sceneId) {
  const closing = CLOSING[row.kind];
  const pays = scene => row.kind !== "antagonist" || (scene.played.counted !== false && scene.kind !== "intel");
  return (
    storyScenesOf(record)
      .filter(scene => scene.id !== sceneId && scene.played?.rows?.[row.key] === closing && pays(scene))
      .sort((a, b) => (a.played.order ?? 0) - (b.played.order ?? 0))[0] ?? null
  );
}

/**
 * What is at stake (6.6). `here`: the rows the story scene lists or counts; `all`: every row of the mission.
 * A row: `{ id, kind, key, name, full, security, listed, state, counts, choices, muted, countHere }`. `choices`
 * (`[{ value, label, selected }]`) is null for a row with no choice here: one closed earlier or not listed (`muted`
 * says why, `countHere` offers Count here), and an ordinary NPC type faced in another story scene.
 */
export function atStake(record, sceneId) {
  const scene = sceneId ? { ...record?.storyScenes?.[sceneId], id: sceneId } : null;
  const played = !!scene?.played;
  const rows = missionRows(record).map(row => {
    const listed = !!scene && listedHere(scene, row);
    const recorded = scene?.played?.rows?.[row.key] ?? null;
    const state = played ? rowState(record, scene, row.kind, row.key) : null;
    const elsewhere = closedElsewhere(record, row, sceneId);
    const base = {
      id: rowId(row.kind, row.key),
      kind: row.kind,
      key: row.key,
      name: row.name,
      full: !!row.full,
      security: !!row.security,
      listed,
      state,
      counts: stateCounts(state),
      choices: null,
      muted: null,
      countHere: false
    };
    // An ordinary type pays once per mission: only the story scene that faced it shows the choice (4.3).
    if (row.kind === "antagonist" && !row.full && elsewhere && recorded !== "faced")
      return {
        ...base,
        state: null,
        counts: false,
        muted: loc`faced in ${sceneRef(record, elsewhere.id)} (pays once)`
      };
    const closedBefore =
      row.kind !== "antagonist" &&
      !recorded &&
      played &&
      rowStartState(record, sceneId, row.kind, row.key) === "nothere";
    if (closedBefore || (!listed && !recorded)) {
      // An earlier story scene closed it, so `elsewhere` names one; said without a scene should that ever fail.
      const muted = !closedBefore
        ? loc`not listed here`
        : row.kind === "objective"
          ? elsewhere
            ? loc`done in ${sceneRef(record, elsewhere.id)}`
            : loc`done earlier`
          : elsewhere
            ? loc`overcome in ${sceneRef(record, elsewhere.id)}`
            : loc`overcome earlier`;
      return { ...base, state: null, counts: false, muted, countHere: played };
    }
    return {
      ...base,
      choices: ROW_STATES[row.kind].map(value => ({ value, label: stateWord(value, row), selected: value === state }))
    };
  });
  // An unlisted row stays here only while it counts (Count here); set back, it is in All at stake alone.
  return { here: rows.filter(row => row.listed || (row.choices && row.counts)), all: rows };
}

/** The record's row lists with one row's entry replaced. */
export function withEntry(record, row, change) {
  return { [row.list]: (record[row.list] ?? []).map(entry => (entry === row.entry ? { ...entry, ...change } : entry)) };
}

/** The mark the engine reads for a row, worked out again from the played story scenes. */
export function markOf(scenes, row) {
  const closing = CLOSING[row.kind];
  // An NPC's reward needs a story scene that counts: one closed uncounted, or the Intel Phase, faced it for nothing.
  const pays = scene => row.kind !== "antagonist" || (scene.played.counted !== false && scene.kind !== "intel");
  // A story scene that found the mark already set by other means (`had`) never gave it: such a mark keeps no
  // "done in", however many story scenes later close the row too.
  const where =
    Object.entries(scenes)
      .filter(([, scene]) => scene?.played?.rows?.[row.key] === closing && !scene.played.had?.[row.key] && pays(scene))
      .sort(([, a], [, b]) => (a.played.order ?? 0) - (b.played.order ?? 0))[0]?.[0] ?? null;
  if (row.kind === "objective") return { complete: !!where, doneIn: where };
  if (row.kind === "complication") return { overcomeIn: where };
  return { encountered: !!where };
}

/** Whether an entry (or a mark worked out for it) says done, overcome or met. */
export const marked = entry => !!(entry?.complete || entry?.overcomeIn || entry?.encountered);

/**
 * The record patch that gives rows their states in one played story scene: `storyScenes` and each row list whose
 * mark changes. `states` is `[{ row, state }]`. A mark is only worked out again for a row that enters or leaves its
 * closing state here, so a mark the GC set by other means stays.
 */
function withRowStates(record, sceneId, states) {
  const scene = record.storyScenes[sceneId];
  const rows = { ...(scene.played.rows ?? {}) };
  // `had`: rows whose mark was already set by other means (an NPC met before any story scene) when they entered
  // their closing state here. Leaving that state, or an Undo, then leaves the mark as it was.
  const had = { ...(scene.played.had ?? {}) };
  const touched = [];
  for (const { row, state } of states) {
    const before = rows[row.key] ?? null;
    if (before === state) continue;
    rows[row.key] = state;
    const closing = CLOSING[row.kind];
    // Such a row's own mark fields are never rewritten here, entering or leaving (no "done in" this scene either).
    if (state === closing && marked(row.entry) && !marked(markOf(record.storyScenes, row))) {
      had[row.key] = true;
      continue;
    }
    if (before === closing && had[row.key]) {
      delete had[row.key];
      continue;
    }
    if (before === closing || state === closing) touched.push(row);
  }
  const played = { ...scene.played, rows, ...(Object.keys(had).length ? { had } : {}) };
  if (!Object.keys(had).length) delete played.had;
  const storyScenes = { ...record.storyScenes, [sceneId]: { ...scene, played } };
  let patch = { storyScenes };
  for (const row of touched) {
    const now = findRow({ ...record, ...patch }, row.kind, row.key);
    patch = { ...patch, ...withEntry({ ...record, ...patch }, now, markOf(storyScenes, row)) };
  }
  return patch;
}

export const endedLine = name => loc`${name || loc`The mission`} has ended.`;

/** Which run of the mission something was drawn for: a copy or a later run keeps the same scene ids and row keys. */
export const missionRun = record => `${record?.recordId ?? ""}:${record?.startedAt ?? ""}`;
/** What a drawn row sends as `shownIn`: the story scene it was drawn for, in that run. */
// With the play of that story scene: a row drawn before an Undo and replay of it is refused.
export const shownKey = (record, sceneId) =>
  sceneId ? `${sceneId}@${missionRun(record)}@${record?.storyScenes?.[sceneId]?.played?.play ?? ""}` : "";

/**
 * The `setRowState` operation (4.3): one row's state in a played story scene, by default the one being played.
 * @param {object} record  the mission in play
 * `shownIn` is the story scene the pressed row was drawn for (`shownKey`, with the mission run): when another has
 * begun since, or another run is in play, the press is refused.
 * @param {{ sceneId?: string, shownIn?: string, kind?: string, key: string, state: string }} args
 * @param {{ storySceneId?: string }} [sceneState]
 * @returns {object} a top-level record patch
 */
export function rowStateChanges(record, args = {}, sceneState = {}) {
  const state = record ? missionState(record) : "planned";
  // A GC fixing a named played story scene after the fact (All at stake from Wrap-up, or for an Ended or Filed
  // mission): the GC's states stand whatever the mission's state (plan 19.1).
  const fixing = !!args.sceneId && (state === "ended" || state === "filed");
  if (state === "ended" && !fixing)
    throw new Refusal(
      loc`${endedLine(record.name)} Set another count with a row's override in Wrap-up, or Resume to change story-scene states.`
    );
  if (state !== "active" && !fixing) throw new Refusal(loc`No mission is in play.`);
  if (args.run && args.run !== missionRun(record))
    throw new Refusal(loc`The mission in play changed before that could be saved.`);
  if (args.shownIn) {
    const [shownScene, run, play] = String(args.shownIn).split("@");
    if (run !== undefined && run !== missionRun(record))
      throw new Refusal(loc`The mission in play changed since that row was shown. Look again, then choose.`);
    if (
      shownScene !== storySceneInPlay(record, sceneState) ||
      (play !== undefined && play !== (record.storyScenes?.[shownScene]?.played?.play ?? ""))
    )
      throw new Refusal(loc`Another story scene has begun since that row was shown. Look again, then choose.`);
  }
  const sceneId = args.sceneId ?? sceneState?.storySceneId ?? null;
  if (!sceneId || !record.storyScenes?.[sceneId]?.played)
    throw new Refusal(loc`That story scene has not been played, so nothing can be counted in it.`);
  // Asked for one play of the story scene (a placing's Undo): refused once it was taken back and played again.
  if (args.play !== undefined && (record.storyScenes[sceneId].played.play ?? "") !== args.play)
    throw new Refusal(loc`That story scene was played again since, so its Faced state is left as it is.`);
  const row = findRow(record, args.kind, args.key);
  if (!row) throw new Refusal(loc`That row is no longer in the mission.`);
  if (!ROW_STATES[row.kind].includes(args.state)) throw new RangeError(`Unknown ${row.kind} state: ${args.state}`);
  return withRowStates(record, sceneId, [{ row, state: args.state }]);
}

/** The state Count here gives a row of this kind. */
export const countHereState = kind => COUNTING_STATE[kind];

/** What a counted row's line says after its name. */
function countedNote(row, state, fought) {
  if (state === "done") return loc`done`;
  if (state === "open") return loc`open, not done yet`;
  if (state === "bypassed") return loc`bypassed: half`;
  if (state === "overcome") return loc`overcome`;
  if (state === "counted") return loc`counted`;
  if (state === "faced") {
    const word = row.full ? loc`faced here` : loc`faced`;
    const parts = [fought ? `${word}: ${fought}` : word, ...(row.full ? [] : [loc`pays once`])];
    return parts.join("; ");
  }
  if (state === "notfaced") return row.listed ? loc`listed, not faced` : loc`not faced`;
  return loc`not here`;
}

/** The marks on a row's entry that a state choice keeps in step. */
const MARKS = ["complete", "doneIn", "overcomeIn", "encountered"];

const ORDER = { done: 0, overcome: 0, bypassed: 0, open: 1, counted: 2, faced: 3 };

/**
 * The "Counted in it" list of a story scene that is ending (6.7, 6.9): every row it lists or counts, ticked when its
 * state counts; done rows first, then open objectives. An ordinary NPC type faced in another story scene is left out.
 * `fought` is `{ [rowId]: "fought in rounds 1-3" }`. Null when that story scene is not being played.
 *
 * A row: `{ id, kind, key, name, state, ticked, note, other, paysWhenDone }`; `other` is what the line reads once the
 * GC flips the tick (ticks are local until confirm).
 */
export function closingRows(record, sceneId, { fought = {} } = {}) {
  const scene = sceneId ? record?.storyScenes?.[sceneId] : null;
  if (!scene?.played) return null;
  const intel = scene.kind === "intel";
  const numbered = numberedStoryScenes(record);
  // As the line will read once this story scene is counted, whatever an earlier close stored for it.
  const after = numbered.filter(
    entry => entry.played && (entry.id === sceneId || entry.played.counted !== false)
  ).length;
  const rows = atStake(record, sceneId)
    .here.filter(row => row.choices)
    .map(row => ({
      id: row.id,
      kind: row.kind,
      key: row.key,
      name: row.name,
      state: row.state,
      ticked: row.counts,
      note: countedNote(row, row.state, fought?.[row.id]),
      other: row.counts
        ? countedNote({ ...row, listed: false }, UNCOUNTED_STATE[row.kind])
        : countedNote(row, COUNTING_STATE[row.kind], fought?.[row.id]),
      paysWhenDone: row.state === "open"
    }))
    .sort((a, b) => (ORDER[a.state] ?? 9) - (ORDER[b.state] ?? 9));
  return {
    id: sceneId,
    label: storySceneLong(record, sceneId),
    intel,
    // The count as stored: a story scene resumed after being closed uncounted stays uncounted unless the GC ticks it.
    counted: !intel && scene.played.counted !== false,
    // The GC's own words for what happened, for a story scene told at the table rather than ticked row by row.
    happened: typeof scene.played.note === "string" ? scene.played.note : "",
    // A brief transition the table did not play out may be left uncounted; the Intel Phase never counts.
    countLabel: intel
      ? null
      : numbered.some(entry => entry.id === sceneId)
        ? loc`Count it toward the mission (${after} of ${numbered.length} played after)`
        : loc`Count it toward the mission`,
    rows
  };
}

/** The longest "What happened" note a story scene keeps. */
export const NOTE_LIMIT = 2000;

/**
 * End a played story scene: its ticks, its count and `scenesPlayed` (a counted one that is not the Intel Phase, once).
 * `rows` is `{ [rowId]: boolean }` and holds only the ticks the GC changed: an untick writes Not here or Not faced,
 * a re-tick Open, Counted or Faced.
 * @returns {{ patch: object, undo: { fromId, fromPlayed, fromAfter, marks, scenesPlayed } }} `patch` is a top-level record patch;
 *   `undo` holds what puts it back (the story scene's `played` and each changed row's marks as they were).
 */
export function closeStoryScene(record, sceneId, { counted = true, rows = {}, note } = {}) {
  const closing = closingRows(record, sceneId);
  if (!closing) throw new RangeError("Only a played story scene can be ended.");
  const before = record.storyScenes[sceneId].played;
  const undo = { fromId: sceneId, fromPlayed: before, fromAfter: null, marks: [], scenesPlayed: 0 };
  const counts = !closing.intel && counted !== false;
  const ticks = closing.rows
    .filter(row => rows?.[row.id] !== undefined && !!rows[row.id] !== row.ticked)
    .map(row => ({
      row: findRow(record, row.kind, row.key),
      state: rows[row.id] ? COUNTING_STATE[row.kind] : UNCOUNTED_STATE[row.kind]
    }));
  let patch = {};
  let scenes = record.storyScenes;
  // An uncounted transition keeps its row states as they were: nothing in it is counted anyway.
  if (ticks.length && counts) {
    patch = withRowStates(record, sceneId, ticks);
    scenes = patch.storyScenes;
  }
  const played = { ...scenes[sceneId].played, counted: counts, closed: true };
  // Free text, kept as typed (trimmed); left alone when the dialog sent none, cleared when sent empty.
  if (typeof note === "string") {
    const text = note.trim().slice(0, NOTE_LIMIT);
    if (text) played.note = text;
    else delete played.note;
  }
  patch = { ...patch, storyScenes: { ...scenes, [sceneId]: { ...scenes[sceneId], played } } };
  // The count decides whether an NPC faced here keeps its reward: worked out again with the count as it now is.
  for (const row of missionRows(record).filter(
    row => row.kind === "antagonist" && played.rows?.[row.key] === "faced" && !played.had?.[row.key]
  )) {
    const now = findRow({ ...record, ...patch }, row.kind, row.key);
    const mark = markOf(patch.storyScenes, row);
    if (now && !!now.entry.encountered !== mark.encountered)
      patch = { ...patch, ...withEntry({ ...record, ...patch }, now, mark) };
  }
  // Only the marks this step changed, each as it was and as it was left: Undo puts a mark back only while it
  // still reads what this step left, so a correction made since is kept.
  for (const row of missionRows(record)) {
    const after = patch[row.list]?.find(entry => rowKey(entry) === row.key);
    if (!after) continue;
    const changed = MARKS.filter(mark => (row.entry[mark] ?? null) !== (after[mark] ?? null));
    if (!changed.length) continue;
    undo.marks.push({
      list: row.list,
      key: row.key,
      // A mark the entry did not carry is named in `absent`, since a stored note cannot hold undefined.
      before: Object.fromEntries(
        changed.filter(mark => row.entry[mark] !== undefined).map(mark => [mark, row.entry[mark]])
      ),
      absent: changed.filter(mark => row.entry[mark] === undefined),
      after: Object.fromEntries(changed.map(mark => [mark, after[mark] ?? null]))
    });
  }
  // What this step left, so its Undo can tell an edit made since.
  undo.fromAfter = played;
  const wasCounted = before.closed === true && before.counted !== false && !closing.intel;
  const delta = (counts ? 1 : 0) - (wasCounted ? 1 : 0);
  if (delta) {
    undo.scenesPlayed = delta;
    patch.scenesPlayed = Math.max(0, (Number(record.scenesPlayed) || 0) + delta);
  }
  return { patch, undo };
}

/**
 * The `setFaced` operation (4.3 "A fight marks faced"): NPC rows met in a fight are Faced here (a full or promoted
 * NPC) or Faced (an ordinary type, once per mission) in the story scene being played. With `list`, a row the story
 * scene does not list is listed there first (the end-of-fight offer). A type faced in an earlier story scene is
 * left alone, and so is a row already faced here. With no story scene in play the rows are only marked met, as today.
 * @param {object} record  the mission in play
 * @param {{ keys: string[], list?: boolean, sceneId?: string|null }} args
 * @returns {object|null} a top-level record patch, or null when nothing changes
 */
export function facedChanges(record, { keys = [], list = false, sceneId: foughtIn, run, play } = {}, sceneState = {}) {
  if (!record || missionState(record) !== "active") return null;
  // Asked for in another run of the mission (a copy or a later run keeps the same keys): refused.
  if (run && run !== missionRun(record))
    throw new Refusal(loc`The mission in play changed before that could be saved.`);
  const wanted = missionRows(record).filter(row => row.kind === "antagonist" && keys.includes(row.key));
  if (!wanted.length) return null;
  // `sceneId` is the story scene the fight was in, when the caller kept it (null: none was being played).
  const kept = foughtIn !== undefined;
  const sceneId = kept
    ? record.storyScenes?.[foughtIn]?.played
      ? foughtIn
      : null
    : storySceneInPlay(record, sceneState);
  if (!sceneId) {
    const unmet = new Set(wanted.filter(row => !row.entry.encountered).map(row => row.key));
    return unmet.size
      ? {
          antagonists: record.antagonists.map(entry =>
            unmet.has(rowKey(entry)) ? { ...entry, encountered: true } : entry
          )
        }
      : null;
  }
  const scene = record.storyScenes[sceneId];
  // Asked for one play of that story scene: after an Undo and replay, the replay is not credited.
  if (play !== undefined && (scene.played.play ?? "") !== play)
    throw new Refusal(loc`That story scene was played again since, so its Faced state is left as it is.`);
  const states = wanted
    .filter(row => scene.played.rows?.[row.key] !== "faced")
    .filter(row => row.full || !closedElsewhere(record, row, sceneId))
    .map(row => ({ row, state: "faced" }));
  if (!states.length) return null;
  const unlisted = list ? states.map(({ row }) => row).filter(row => !listedHere(scene, row)) : [];
  const listed = unlisted.length
    ? {
        ...record,
        storyScenes: {
          ...record.storyScenes,
          [sceneId]: {
            ...scene,
            antagonists: [
              ...(scene.antagonists ?? []),
              ...unlisted.map(row => ({ key: row.key, place: null, mayTurnUp: false }))
            ]
          }
        }
      }
    : record;
  return withRowStates(listed, sceneId, states);
}

/**
 * The `setStorySceneNote` operation: the GC's "What happened" line for a played story scene (`{ sceneId, note }`).
 * Free text, as typed (trimmed, at most `NOTE_LIMIT` characters); an empty note clears it. Not while the mission is
 * ended (Resume first, as for states).
 */
export function storySceneNoteChanges(record, { sceneId, note, run, play, was } = {}) {
  const state = record ? missionState(record) : "planned";
  if (state === "ended")
    throw new Refusal(loc`${endedLine(record.name)} Resume the mission to change what a story scene's note says.`);
  if (state !== "active") throw new Refusal(loc`No mission is in play.`);
  const scene = record.storyScenes?.[sceneId];
  if (!scene?.played) throw new Refusal(loc`That story scene has not been played, so it has no note.`);
  // A note typed for one play of the story scene: refused once the mission or that play changed under it.
  if ((run !== undefined && run !== missionRun(record)) || (play !== undefined && play !== (scene.played.play ?? "")))
    throw new Refusal(loc`That story scene was taken back or played again since, so the note was not saved.`);
  // The note the GC saw: another GC's newer note is never overwritten without being shown first.
  if (was !== undefined && was !== (typeof scene.played.note === "string" ? scene.played.note : ""))
    throw new Refusal(loc`Another GC changed What happened meanwhile. Look at it again, then save.`);
  const text = String(note ?? "")
    .trim()
    .slice(0, NOTE_LIMIT);
  const played = { ...scene.played };
  if (text) played.note = text;
  else delete played.note;
  return { storyScenes: { ...record.storyScenes, [sceneId]: { ...scene, played } } };
}

/**
 * The antagonist rows a fight's actors stand for, one actor at a time: the rows of the actor itself (its own or its
 * base actor's uuid) first; the compendium source only for an actor that has none, so an NPC with its own row
 * never also credits an ordinary type made from the same compendium entry. `actors`: `[{ own: [uuid], source }]`.
 */
export function actorRowKeys(antagonists, actors) {
  const keys = new Set();
  const rowsOf = id => (antagonists ?? []).filter(entry => id && (entry.typeKey === id || entry.uuid === id));
  // The most specific match wins: the actor's own uuid (an unlinked token's synthetic one), then its base actor's,
  // then the compendium source.
  for (const { own = [], source = null } of actors ?? [])
    for (const id of [...own, source]) {
      const rows = rowsOf(id);
      if (!rows.length) continue;
      for (const entry of rows) keys.add(entry.key ?? entry.id);
      break;
    }
  return [...keys];
}

/**
 * The `ranDramatic` operation: a planned dramatic story scene begun without its dramatic state, made scripted dramatic
 * later from the GC dice tools, did run dramatic (p.435): its `played.ranDramatic` is set. Null when nothing changes
 * (not a planned dramatic story scene, not played, or already so).
 */
export function ranDramaticChanges(record, { sceneId, run } = {}) {
  if (!record || missionState(record) !== "active") return null;
  // Asked for in another run of the mission: refused, as for Faced.
  if (run && run !== missionRun(record))
    throw new Refusal(loc`The mission in play changed before that could be saved.`);
  const scene = record.storyScenes?.[sceneId];
  if (scene?.kind !== "dramatic" || !scene.played || scene.played.ranDramatic) return null;
  return {
    storyScenes: { ...record.storyScenes, [sceneId]: { ...scene, played: { ...scene.played, ranDramatic: true } } }
  };
}
