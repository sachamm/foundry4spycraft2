/**
 * Story-scene counts of a mission record (GC Console plan 4.3 and 11.1 "Derived counts"; pp.435, 440, 452).
 * Pure functions over plain objects shaped as the plan's record: nothing here reads or writes Foundry.
 *
 * A row pays once for each played story scene in which it is counted; a bypassed complication pays half for that
 * story scene. `missionCounts(record)` works those figures out, and `withMissionCounts(record)` puts them on a copy
 * of the record in the fields `missionBaseXP` reads. Nothing stores them.
 *
 * Conventions this file settles (the plan leaves them to the owner):
 * - A row's key is `entry.key ?? entry.id`, as in today's record.
 * - A story scene is *played* once it has a `played` object (the one being played has it from its start). It counts
 *   unless `played.counted === false` or its kind is "intel".
 * - A listed row with no entry in `played.rows` is in its start state (`rowStartState`): an objective is "open"
 *   unless done in an earlier played story scene, a placed complication "counted" unless overcome earlier, an
 *   NPC "notfaced".
 * - A scripted dramatic story scene ran when `played.ranDramatic === true`; else it was bypassed when the story
 *   scene's own `dramaticBypassed` is true (End sets it, also on a scene never played); else it did not come up.
 * - `dramaticOverride` is the GC's own count of scripted dramatic scenes: with it set the engine uses today's rule
 *   on that number and no outcome (so a migrated record's XP does not change).
 * - Records without story scenes, and `legacy` ones, are left exactly as they are.
 */

/** A row's key, for every row kind: `row.key ?? row.id`. Story-scene lists and `played.rows` hold this key. */
export const rowKey = row => row?.key ?? row?.id ?? null;
const keyOf = rowKey;
const whole = value => Number.isSafeInteger(value) && value >= 0 && value <= 1000;

/** Row lists of the record that a story scene may list, by the kind of row. */
const PLACED_LISTS = ["security", "otherComplications"];

/** What each state adds for one story scene: [full, half]. */
const WEIGHT = {
  objective: { open: [1, 0], done: [1, 0] },
  complication: { counted: [1, 0], overcome: [1, 0], bypassed: [0, 1] },
  antagonist: { faced: [1, 0] }
};

/** The record's story scenes as a list in plan order, each with its id. */
export function storyScenesOf(record) {
  return Object.entries(record?.storyScenes ?? {})
    .filter(([, scene]) => scene && typeof scene === "object")
    .map(([id, scene]) => ({ ...scene, id }))
    .sort((a, b) => (Number(a.sort) || 0) - (Number(b.sort) || 0) || a.id.localeCompare(b.id));
}

/** True when the counts come from the story-scene plan: a record with story scenes that is not a legacy one. */
export function countsFromPlan(record) {
  return !!record && !record.legacy && storyScenesOf(record).length > 0;
}

const isIntel = scene => scene.kind === "intel";
const isPlanned = scene => !isIntel(scene) && !scene.extra;
const isCounted = scene => !!scene.played && scene.played.counted !== false && !isIntel(scene);
const playOrder = scene => (Number.isFinite(scene.played?.order) ? scene.played.order : Infinity);

function listing(scene, kind, key) {
  if (kind === "objective") return (scene.objectives ?? []).includes(key) ? {} : null;
  if (kind === "complication") return (scene.complications ?? []).includes(key) ? {} : null;
  return (scene.antagonists ?? []).find(entry => entry?.key === key) ?? null;
}

/**
 * The state a listed row starts a story scene in, before the GC presses anything (plan 4.3's table).
 * @param {"objective"|"complication"|"antagonist"} kind
 */
export function rowStartState(record, sceneId, kind, key) {
  if (kind === "antagonist") return "notfaced";
  const scenes = storyScenesOf(record),
    here = scenes.find(scene => scene.id === sceneId),
    closed = kind === "objective" ? "done" : "overcome",
    before = here?.played ? playOrder(here) : Infinity;
  const earlier = scenes.some(
    scene => scene.id !== sceneId && scene.played?.rows?.[key] === closed && playOrder(scene) < before
  );
  return earlier ? "nothere" : kind === "objective" ? "open" : "counted";
}

/** The state of a row in one played story scene: the recorded one, else its start state if listed, else null. */
export function rowState(record, scene, kind, key) {
  if (!scene?.played) return null;
  const recorded = scene.played.rows?.[key];
  if (recorded) return recorded;
  return listing(scene, kind, key) ? rowStartState(record, scene.id, kind, key) : null;
}

function countRow(record, scenes, kind, entry) {
  const key = keyOf(entry),
    typed = kind === "complication" ? entry.count : entry.scenes,
    typedCount = whole(typed) && typed > 0 ? typed : 1;
  const listedIn = scenes.filter(scene => listing(scene, kind, key)),
    statedIn = scenes.filter(scene => scene.played?.rows?.[key]),
    planned = listedIn.filter(scene => isPlanned(scene) && !listing(scene, kind, key).mayTurnUp).length;
  const base = { key, typed: typedCount, planned, listedIn: listedIn.map(scene => scene.id) };

  if (kind !== "complication" && whole(entry.scenesOverride))
    return { ...base, source: "override", count: entry.scenesOverride, full: entry.scenesOverride, half: 0 };
  // A row no story scene lists keeps its typed number in the plan, even once Count here has given it a state.
  const isPlan = (record.state ?? "planned") === "planned";
  if (!listedIn.length && (isPlan || !statedIn.length))
    return { ...base, source: "typed", count: typedCount, full: typedCount, half: 0 };
  if (isPlan)
    // A complication keeps a floor of 1 in the plan, as an objective and an NPC do in the engine.
    return {
      ...base,
      source: "planned",
      count: planned,
      full: kind === "complication" ? Math.max(1, planned) : planned,
      half: 0
    };

  let full = 0,
    half = 0;
  const countedIn = [];
  for (const scene of scenes.filter(isCounted)) {
    const weight = WEIGHT[kind][rowState(record, scene, kind, key)];
    if (!weight) continue;
    full += weight[0];
    half += weight[1];
    countedIn.push(scene.id);
  }
  return { ...base, source: "played", count: full + half / 2, full, half, countedIn };
}

/**
 * How the scripted dramatic story scenes turned out: `{ scripted, ran, bypassed }`, or null where today's rule
 * applies (a Planned mission, a GC override, a legacy record or one with no story scenes).
 */
export function dramaticOutcome(record) {
  if (!countsFromPlan(record) || whole(record.dramaticOverride)) return null;
  if ((record.state ?? "planned") === "planned") return null;
  const scripted = storyScenesOf(record).filter(scene => scene.kind === "dramatic" && !scene.extra);
  const ran = scene => scene.played?.ranDramatic === true;
  return {
    scripted: scripted.length,
    ran: scripted.filter(ran).length,
    bypassed: scripted.filter(scene => !ran(scene) && scene.dramaticBypassed === true).length
  };
}

/** The scripted dramatic scenes the engine counts: the GC's override, else the plan's, else the stored number. */
/** True when the GC set the number of scripted dramatic scenes by hand. */
export const hasDramaticOverride = record => whole(record?.dramaticOverride);

export function scriptedDramaticScenes(record) {
  if (!countsFromPlan(record)) return record?.dramaticScenes;
  if (whole(record.dramaticOverride)) return record.dramaticOverride;
  return storyScenesOf(record).filter(scene => scene.kind === "dramatic" && !scene.extra).length;
}

/**
 * Every row's story-scene count, and the dramatic figures.
 *
 * Each row gives `{ key, source, count, full, half, planned, typed, listedIn, countedIn? }`:
 * `source` is "override" (set by the GC), "planned" (a Planned mission: the planned story scenes listing it, "may
 * turn up" listings left out), "played" (counted played story scenes; `half` counts bypassed ones) or "typed"
 * (listed by no story scene: today's typed number). `planned` and `typed` are always given, for lines such as
 * "1 so far (2 planned)" and the typed-against-plan question.
 *
 * @returns {{ fromPlan: boolean, objectives: object, antagonists: object, complications: object,
 *   dramaticScenes: number|undefined, dramaticOutcome: object|null }}
 */
export function missionCounts(record) {
  const out = {
    fromPlan: countsFromPlan(record),
    objectives: {},
    antagonists: {},
    complications: {},
    dramaticScenes: scriptedDramaticScenes(record),
    dramaticOutcome: dramaticOutcome(record)
  };
  if (!out.fromPlan) return out;
  const scenes = storyScenesOf(record);
  for (const entry of record.objectives ?? []) {
    const key = keyOf(entry);
    if (key != null) out.objectives[key] = countRow(record, scenes, "objective", entry);
  }
  for (const entry of record.antagonists ?? []) {
    const key = keyOf(entry);
    if (key == null) continue;
    // An ordinary NPC type pays once per mission when faced (p.441): its count never multiplies.
    out.antagonists[key] =
      entry.full || entry.promoted
        ? countRow(record, scenes, "antagonist", entry)
        : {
            key,
            source: "once",
            count: 1,
            full: 1,
            half: 0,
            planned: 1,
            typed: 1,
            listedIn: scenes.filter(scene => listing(scene, "antagonist", key)).map(scene => scene.id)
          };
  }
  for (const list of PLACED_LISTS)
    for (const entry of record[list] ?? []) {
      const key = keyOf(entry);
      if (key != null) out.complications[key] = { ...countRow(record, scenes, "complication", entry), list };
    }
  return out;
}

/**
 * A copy of the record with the derived counts in the fields `missionBaseXP` reads: `scenes` on objectives and on
 * full or promoted NPCs, `counted: { full, half }` on placed complications that the plan counts, `dramaticScenes`
 * and `dramaticOutcome`. A record whose counts do not come from the plan is returned as it is.
 */
export function withMissionCounts(record) {
  if (!countsFromPlan(record)) return record;
  const counts = missionCounts(record);
  const scenesOn = group => entry => {
    const row = group[keyOf(entry)];
    // The engine keeps its floor of 1 for a done objective and a faced antagonist.
    return row && row.source !== "once" ? { ...entry, scenes: Math.floor(row.count) } : entry;
  };
  const out = {
    ...record,
    objectives: (record.objectives ?? []).map(scenesOn(counts.objectives)),
    antagonists: (record.antagonists ?? []).map(scenesOn(counts.antagonists)),
    dramaticScenes: counts.dramaticScenes,
    dramaticOutcome: counts.dramaticOutcome
  };
  for (const list of PLACED_LISTS)
    if (record[list])
      out[list] = record[list].map(entry => {
        const row = counts.complications[keyOf(entry)];
        return row && row.source !== "typed" ? { ...entry, counted: { full: row.full, half: row.half } } : entry;
      });
  return out;
}

/**
 * The hidden world setting that keeps the new missions code dark, read without importing Foundry so this file
 * stays loadable in Node. False outside Foundry and before the setting is registered.
 */
function gateOpen() {
  try {
    return globalThis.game?.settings?.get?.("spycraft2", "missionsNext") === true;
  } catch {
    return false;
  }
}

/**
 * The counts source `missionBaseXP` is given (`setMissionCountsSource`): the record with its derived counts while
 * the hidden setting is on, else the record untouched. A planned total uses the plan's counts whatever the state.
 */
export function engineCounts(mission, { planned = false } = {}) {
  if (!gateOpen()) return mission;
  return withMissionCounts(planned && mission ? { ...mission, state: "planned" } : mission);
}
