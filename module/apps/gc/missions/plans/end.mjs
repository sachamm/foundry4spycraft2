/**
 * End mission and Resume mission (GC Console plan 6.9, 4.2): the End dialog's contents and the record changes its
 * choices make, as pure functions over plain objects, and the two named operations built from them.
 *
 *   endPlan(record, world, choices) -> the dialog's parts, the record patch, the anchor moves and the digest lines
 *   resumePlan(record, world)       -> the record patch and what to put back
 *   END_OPS = { end, resume }       definitions for `registerMissionOp` (ops.mjs)
 *
 * `world` (all optional; the caller gathers it, the operation takes the settings from the lead's snapshot):
 *   storySceneId  the story scene being played (`sceneState.storySceneId`)
 *   seasons, campaign   the two settings
 *   clock         the game clock's date `{ year, month, day }`, or null when it has none
 *   team          `[{ id, name, downtimeFrom }]`: the team's agents and each one's downtime anchor
 *   triumph       whether the team has a Triumph this mission (settlement default)
 *   at            the moment of the press, kept with the settlement figures
 *
 * `choices`: `{ counted, rows, dramatic, ignored, done, scenesPlayed, baseXP }`: "Count it toward the mission";
 * the closing list's changed ticks as closing.mjs takes them; `{ [storySceneId]: "bypassed" | "none" }` for
 * scripted dramatic story scenes that did not run; `{ [rowId]: boolean }` for the mission-wide complications'
 * "ignored (half)" ticks; `{ ["objectives:" | "antagonists:" + key]: boolean }`, the "What happened" ticks the GC
 * changed (done, faced); the number of story scenes played of a narrated mission (one whose counts do not come
 * from story scenes); and the GC's own base XP, which the settlements then use whatever the rules say (Sacha,
 * 2026-12-16: every figure is the GC's to change).
 *
 * End fixes the figures settlements use (`settlementFigures`, `qualitiesAtEnd`), writes `endDate` (left out for a
 * mission with its own year or in a season played as a flashback) and moves each team anchor that still reads the
 * anchor Start left on that agent (`startAnchors`; without an entry, the day the mission started) on to the clock's day, keeping before and after in `endAnchors`. Resume
 * clears all of that and puts those anchors back where they still read End's value.
 */
import { loc } from "../../../../i18n.mjs";
import { Refusal } from "../../../../error-notices.mjs";
import { GC_DATA } from "../../../../rules/gc-tables.mjs";
import { exposurePenalty, missionBaseXP } from "../../../../rules/gc/mission.mjs";
import { missionCatalog } from "../../../../rules/gc/mission-catalog.mjs";
import { countsFromPlan, missionCounts, rowKey, storyScenesOf, withMissionCounts } from "../counts.mjs";
import { calendarDate, compareDates, dateLabel, startsAsFlashback } from "../dates.mjs";
import { digestOf } from "../ops-core.mjs";
import { missionState, stateFields } from "../record.mjs";
import { numberedStoryScenes, storySceneShort } from "../console/shell-view.mjs";
import { closeStoryScene, closingRows } from "./closing.mjs";

export const DOWNTIME_PATH = "flags.spycraft2.downtimeFrom";
const number = value => Number(value).toLocaleString("en-US");
const seasonEntries = qualities =>
  (qualities ?? []).map(id => ({ id: typeof id === "string" ? id : id?.id, scripted: true }));

/** A record's base XP with the season's qualities, counted from its story scenes (plan 11.1 "Derived counts"). */
export function recordBaseXP(record, qualities = []) {
  return missionBaseXP(
    withMissionCounts({ ...record, qualities: [...seasonEntries(qualities), ...(record.qualities ?? [])] }),
    missionCatalog
  ).total;
}

/** A date cut to its calendar day, or null when it names no full day. */
export function calendarDay(date) {
  const { year, month, day } = calendarDate(date);
  return year === null || month === null || day === null ? null : { year, month, day };
}
const sameDay = (a, b) => !!a && !!b && a.year === b.year && a.month === b.month && a.day === b.day;

const shortName = (record, id) => {
  const short = storySceneShort(record, id);
  return short ? `${short.title}${short.suffix}` : "";
};

/** The mission-wide complications that keep a row-wide "ignored (half)" tick (plan 4.3), with a stable row id. */
export function missionWideRows(record) {
  const rows = [];
  const named = (list, find) =>
    (record[list] ?? []).forEach((entry, index) => {
      if (list === "qualities" && entry?.scripted === false) return;
      rows.push({
        id: `${list}:${index}`,
        list,
        index,
        label: entry?.name || find?.(entry?.id)?.name || String(entry?.id ?? ""),
        ignored: entry?.ignored === true
      });
    });
  named("qualities", missionCatalog.quality);
  named("gearRestrictions", missionCatalog.gearRestriction);
  named("exposure", missionCatalog.exposure);
  if (record.timeLimit)
    rows.push({
      id: "timeLimit",
      list: "timeLimit",
      label: loc`Time limit`,
      ignored: record.timeLimit?.ignored === true
    });
  return rows;
}

/** A record patch that sets the "ignored (half)" ticks named in `ignored` (`{ [rowId]: boolean }`). */
export function ignoredPatch(record, ignored = {}) {
  const patch = {};
  for (const row of missionWideRows(record)) {
    const want = ignored[row.id];
    if (typeof want !== "boolean" || want === row.ignored) continue;
    if (row.list === "timeLimit")
      patch.timeLimit = { ...(typeof record.timeLimit === "object" ? record.timeLimit : {}), ignored: want };
    else {
      patch[row.list] ??= [...record[row.list]];
      patch[row.list][row.index] = { ...patch[row.list][row.index], ignored: want };
    }
  }
  return patch;
}

/** The field a "What happened" tick sets on a row of each list. */
export const DONE_FIELD = Object.freeze({ objectives: "complete", antagonists: "encountered" });

/** Objectives and antagonists with their done or faced mark, as End's "What happened" list and Wrap-up show them. */
export function doneRows(record) {
  return Object.entries(DONE_FIELD).flatMap(([list, field]) =>
    (record?.[list] ?? []).map(entry => ({
      id: `${list}:${rowKey(entry)}`,
      list,
      key: rowKey(entry),
      name: entry?.name || String(entry?.id ?? rowKey(entry)),
      done: entry?.[field] === true
    }))
  );
}

/** A record patch that sets the done and faced marks named in `done` (`{ [rowId]: boolean }`), whatever the rules say. */
export function donePatch(record, done = {}) {
  const patch = {};
  for (const [list, field] of Object.entries(DONE_FIELD)) {
    const entries = record?.[list] ?? [];
    if (!entries.some(entry => typeof done[`${list}:${rowKey(entry)}`] === "boolean")) continue;
    const next = entries.map(entry => {
      const want = done[`${list}:${rowKey(entry)}`];
      return typeof want === "boolean" && want !== (entry?.[field] === true) ? { ...entry, [field]: want } : entry;
    });
    if (next.some((entry, index) => entry !== entries[index])) patch[list] = next;
  }
  return patch;
}

/** A whole number from a form field, or null when it is blank or not one. */
export function wholeOrNull(value, { min = 0, max = 1_000_000 } = {}) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= min && number <= max ? number : null;
}

/**
 * An ended or filed mission's settlement figures after a change made in Wrap-up: the base XP follows the record
 * again unless the GC set their own. `settled`: uuids of agents holding a reward for it, who are reopened when the
 * figures move (settling again then adds only the difference). Returns `{ record, then }` to merge into the change.
 */
export function withFigures(record, patch, settled = []) {
  const figures = record?.settlementFigures;
  if (!figures) return { record: patch, then: [] };
  const after = { ...record, ...patch },
    baseXP = figures.baseXPSet ? figures.baseXP : recordBaseXP(after, record.qualitiesAtEnd ?? []);
  if (baseXP === figures.baseXP) return { record: patch, then: [] };
  return {
    record: { ...patch, settlementFigures: { ...figures, baseXP } },
    then: reopenThen(record, settled)
  };
}
const reopenThen = (record, settled) =>
  settled?.length
    ? [{ effect: "reopenSettlements", args: { periodKey: record.periodKey ?? null, uuids: [...settled] } }]
    : [];

/**
 * The GC's own settlement figures for an ended or filed mission: `baseXP` and `threatLevel`, each a whole number,
 * or null to go back to the rules' figure (the record's base XP, the mission's Threat Level).
 */
export function figuresPlan(record, { baseXP, threatLevel } = {}, settled = []) {
  const figures = record?.settlementFigures;
  if (!figures) return { refuse: loc`End the mission first: its figures are fixed when it ends.` };
  const next = { ...figures };
  if (baseXP !== undefined) {
    if (baseXP === null) {
      next.baseXP = recordBaseXP(record, record.qualitiesAtEnd ?? []);
      delete next.baseXPSet;
    } else if (wholeOrNull(baseXP) === null) return { refuse: loc`Enter a whole number of base XP, 0 or more.` };
    else Object.assign(next, { baseXP, baseXPSet: true });
  }
  if (threatLevel !== undefined) {
    if (threatLevel === null) {
      next.threatLevel = Number.isSafeInteger(record.threatLevel) ? record.threatLevel : null;
      delete next.threatLevelSet;
    } else if (wholeOrNull(threatLevel, { min: 1, max: 20 }) === null)
      return { refuse: loc`Enter a Threat Level from 1 to 20.` };
    else Object.assign(next, { threatLevel, threatLevelSet: true });
  }
  const moved = next.baseXP !== figures.baseXP || next.threatLevel !== figures.threatLevel;
  return { record: { settlementFigures: next }, then: moved ? reopenThen(record, settled) : [], moved };
}

/** Scripted dramatic story scenes that did not run dramatic, with the choice End records for each. */
function dramaticRows(record, choices) {
  return storyScenesOf(record)
    .filter(scene => scene.kind === "dramatic" && !scene.extra && scene.played?.ranDramatic !== true)
    .map(scene => ({
      id: scene.id,
      name: shortName(record, scene.id),
      choice:
        (choices?.[scene.id] ?? (scene.dramaticBypassed ? "bypassed" : "none")) === "bypassed" ? "bypassed" : "none"
    }));
}
const withBypassed = (record, marks) => ({
  ...record,
  storyScenes: Object.fromEntries(
    Object.entries(record.storyScenes ?? {}).map(([id, scene]) => [
      id,
      id in marks ? { ...scene, dramaticBypassed: marks[id] === "bypassed" } : scene
    ])
  )
});

/** "Counts against the plan": rows counted in fewer story scenes than list them, and planned ones never played. */
function countLines(record) {
  const counts = missionCounts(record),
    lines = [];
  const group = (rows, list, text) => {
    for (const entry of list ?? []) {
      const row = rows[rowKey(entry)];
      if (!row || row.source !== "played") continue;
      const listed = row.listedIn.length,
        counted = row.countedIn?.length ?? 0;
      if (listed > 1 && counted < listed) lines.push(text(entry.name || String(entry.id ?? row.key), counted, listed));
    }
  };
  group(
    counts.antagonists,
    record.antagonists,
    (name, counted, listed) => loc`${name}: faced in ${counted} of ${listed} listed story scenes`
  );
  const countedIn = (name, counted, listed) => loc`${name}: counted in ${counted} of ${listed} listed story scenes`;
  group(counts.objectives, record.objectives, countedIn);
  group(counts.complications, [...(record.security ?? []), ...(record.otherComplications ?? [])], countedIn);
  for (const scene of numberedStoryScenes(record))
    if (!scene.played) lines.push(loc`${shortName(record, scene.id)} was not played`);
  return lines;
}

/**
 * Everything the End mission dialog shows and everything pressing End writes.
 * @returns {object} `{ refuse }` when End cannot run; else `{ name, openObjectives, closing, counted, dramatic,
 *   counts, missionWide, endDate, endDateLabel, baseXP, record, anchors, then, lines }`
 */
export function endPlan(record, world = {}, choices = {}) {
  if (!record || missionState(record) !== "active")
    return { refuse: loc`No mission is active, so there is none to end.` };
  const season = world.seasons?.[record.seasonId] ?? null,
    qualities = world.campaign?.qualities ?? [],
    sceneId = world.storySceneId ?? null;

  // The story scene being played closes with the mission (6.9), as it does at Next story scene (6.7).
  const closing = sceneId ? closingRows(record, sceneId) : null,
    // Unasked, the count starts as stored: a story scene closed uncounted and resumed is not silently counted.
    counted = !!closing && !closing.intel && (choices.counted ?? closing.counted) !== false;
  let after = record;
  if (closing) after = { ...after, ...closeStoryScene(record, sceneId, { counted, rows: choices.rows ?? {} }).patch };

  // "What happened" shows each row as the closing list leaves it; a tick the GC changed there wins.
  const done = doneRows(after);
  after = { ...after, ...donePatch(after, choices.done) };
  // Narrated: no story scene beyond the Intel Phase was planned or played, so the GC types the count.
  const narrated = !storyScenesOf(record).some(scene => scene.kind !== "intel"),
    scenesPlayed = narrated ? wholeOrNull(choices.scenesPlayed, { max: 1000 }) : null;
  if (scenesPlayed !== null) after = { ...after, scenesPlayed };

  const dramatic = dramaticRows(after, choices.dramatic),
    marks = Object.fromEntries(dramatic.map(row => [row.id, row.choice]));
  after = withBypassed(after, marks);
  after = { ...after, ...ignoredPatch(after, choices.ignored) };
  for (const row of dramatic)
    row.xp = {
      none: recordBaseXP(withBypassed(after, { [row.id]: "none" }), qualities),
      bypassed: recordBaseXP(withBypassed(after, { [row.id]: "bypassed" }), qualities)
    };

  const clockDay = calendarDay(world.clock),
    flashback = startsAsFlashback(record, season),
    endDate = flashback || !clockDay ? null : { ...clockDay, hour: null };
  // A team anchor moves on only while it still reads what Start left on that agent (`startAnchors`, contract
  // decision 8; an agent without an entry is compared with the day the mission started), and never backwards (4.2).
  const startDay = calendarDay(record.playedAt) ?? calendarDay(record.date),
    anchors = {};
  if (clockDay)
    for (const agent of world.team ?? []) {
      const before = agent?.downtimeFrom ?? null,
        start = calendarDay(record.startAnchors?.[agent?.id]) ?? startDay;
      if (agent?.id && start && sameDay(calendarDay(before), start) && compareDates(clockDay, start) > 0)
        anchors[agent.id] = { before, after: clockDay };
    }

  const rulesXP = recordBaseXP(after, qualities),
    ownXP = wholeOrNull(choices.baseXP),
    baseXP = ownXP ?? rulesXP,
    patch = {
      ...stateFields("ended"),
      ...(after.storyScenes !== record.storyScenes ? { storyScenes: after.storyScenes } : {}),
      ...(after.scenesPlayed !== record.scenesPlayed ? { scenesPlayed: after.scenesPlayed } : {}),
      ...Object.fromEntries(
        [
          "objectives",
          "antagonists",
          "security",
          "otherComplications",
          "qualities",
          "gearRestrictions",
          "exposure",
          "timeLimit"
        ]
          .filter(key => after[key] !== record[key])
          .map(key => [key, after[key]])
      ),
      endDate,
      qualitiesAtEnd: seasonEntries(qualities).map(entry => entry.id),
      endAnchors: Object.keys(anchors).length ? anchors : null,
      // The settlement's figures stay with the ended mission, so a season quality changed later does not move them.
      settlementFigures: {
        baseXP,
        ...(ownXP === null ? {} : { baseXPSet: true }),
        threatLevel: Number.isSafeInteger(record.threatLevel) ? record.threatLevel : null,
        triumph: world.triumph === true,
        at: Number.isFinite(world.at) ? world.at : 0
      }
    };
  const then = Object.entries(anchors).map(([id, { before, after: value }]) => ({
    field: { uuid: `Actor.${id}`, path: DOWNTIME_PATH, value, expect: before }
  }));

  const missionWide = missionWideRows(after),
    counts = countLines(after),
    endDateLabel = endDate ? loc`${dateLabel(endDate)} (the clock)` : "";
  return {
    name: record.name ?? "",
    openObjectives: (after.objectives ?? []).filter(objective => !objective.complete).length,
    done,
    narrated,
    scenesPlayed: narrated ? (record.scenesPlayed ?? 0) : null,
    closing,
    counted,
    dramatic,
    counts,
    missionWide,
    endDate,
    endDateLabel,
    baseXP,
    rulesXP,
    baseXPLabel: number(baseXP),
    rulesXPLabel: number(rulesXP),
    record: patch,
    anchors,
    then,
    // What the GC was shown: the lead refuses when its own reading of the same choices differs (11.2).
    get digest() {
      return digestOf(this.lines);
    },
    lines: [
      record.name ?? "",
      closing ? [closing.label, closing.countLabel, closing.rows.map(row => [row.id, row.name, row.state])] : null,
      done.map(row => [row.id, row.name]),
      dramatic.map(row => [row.id, row.name, row.xp.none, row.xp.bypassed]),
      counts,
      missionWide.map(row => [row.id, row.label]),
      endDateLabel,
      Object.entries(anchors).map(([id, entry]) => [id, entry.before, entry.after])
    ]
  };
}

/**
 * Critical objectives left undone are exposure for every agent, by grade (pp.435–436): each with its table row, and
 * for one agent those not yet charged to them (an earlier End before a Resume charged some already).
 */
export function criticalExposure(record) {
  const table = GC_DATA.tables.exposure.find(row => row.id === "complete-critical-objective-complication");
  const failed = (record?.objectives ?? [])
    .filter(objective => objective.critical && !objective.complete)
    .map(objective => ({ objective, infraction: table?.infractions?.[Number(objective.grade) - 1] }))
    .filter(entry => entry.infraction)
    .map(entry => ({ ...entry, penalty: exposurePenalty(entry.infraction) }));
  const charged = actorId =>
    new Set(
      (record?.infractions ?? [])
        .filter(entry => entry.actor === actorId)
        .flatMap(entry => entry.criticalObjectives ?? [])
    );
  return { failed, dueFor: actorId => failed.filter(({ objective }) => !charged(actorId).has(objective.id)) };
}

/** One dramatic row's XP line: "Base XP: did not come up 1,325; bypassed 1,375 (p.435)". */
export const dramaticXPLine = row =>
  loc`Base XP: did not come up ${number(row.xp.none)}; bypassed ${number(row.xp.bypassed)} (p.435)`;

/**
 * Resume: Active again in the same usage period, End's fixed figures and bypassed marks cleared, End's anchors put
 * back where they still read its value, and settled agents reopened (the effect `reopenSettlements`).
 * `world.settled`: uuids of the team's agents holding a reward for this mission.
 */
export function resumePlan(record, world = {}) {
  if (!record || missionState(record) !== "ended") return { refuse: loc`Only an ended mission can be resumed.` };
  const scenes = record.storyScenes ?? {},
    bypassed = Object.keys(scenes).some(id => scenes[id]?.dramaticBypassed);
  const then = Object.entries(record.endAnchors ?? {}).map(([id, { before, after }]) => ({
    field: { uuid: `Actor.${id}`, path: DOWNTIME_PATH, value: before, expect: after }
  }));
  if (world.settled?.length)
    then.push({
      effect: "reopenSettlements",
      args: { periodKey: record.periodKey ?? null, uuids: [...world.settled] }
    });
  return {
    record: {
      ...stateFields("active"),
      settlementFigures: null,
      endDate: null,
      qualitiesAtEnd: null,
      endAnchors: null,
      ...(bypassed
        ? {
            storyScenes: Object.fromEntries(
              Object.entries(scenes).map(([id, scene]) => [id, { ...scene, dramaticBypassed: false }])
            )
          }
        : {})
    },
    then
  };
}

const endWorld = (current, args) => ({
  storySceneId: current.sceneState?.storySceneId ?? null,
  seasons: current.seasons,
  campaign: current.campaign,
  clock: args.clock ?? null,
  team: args.team ?? [],
  triumph: args.triumph === true,
  at: args.at
});
/** Both work on the mission in the setting only. */
const inSetting = current => {
  if (!current.inPlay || !current.record) throw new Refusal(loc`That mission is not the one in play.`);
  return current.record;
};
function planOrRefuse(plan) {
  if (plan.refuse) throw new Refusal(plan.refuse);
  return plan;
}

/**
 * The operations. `end` takes `{ clock, team, triumph, at, choices }` and needs the dialog's digest;
 * `resume` takes `{ settled }`.
 */
export const END_OPS = Object.freeze({
  end: {
    writes: ["mission"],
    digest: (current, args) => {
      const plan = endPlan(current.record, endWorld(current, args), args.choices);
      return digestOf(plan.refuse ? [plan.refuse] : plan.lines);
    },
    changed: () => loc`The mission changed while End mission was open. Look at the list again, then confirm.`,
    apply(current, args = {}) {
      const plan = planOrRefuse(endPlan(inSetting(current), endWorld(current, args), args.choices));
      return { record: plan.record, pending: { then: plan.then }, result: { baseXP: plan.baseXP } };
    }
  },
  resume: {
    writes: ["mission"],
    apply(current, args = {}) {
      const plan = planOrRefuse(resumePlan(inSetting(current), { settled: args.settled }));
      return { record: plan.record, pending: { then: plan.then } };
    }
  },
  /** `{ rows }`: exposure rows to add to the mission in the setting (End's charge for critical objectives). */
  addInfractions: {
    writes: ["mission"],
    apply(current, { rows = [] } = {}) {
      const record = inSetting(current);
      return { record: { infractions: [...(record.infractions ?? []), ...rows] } };
    }
  },
  /** `{ rowId, ignored }`: a mission-wide complication's "ignored (half)" tick, in Wrap-up. */
  setIgnored: {
    writes: ["mission"],
    apply(current, { rowId, ignored, settled } = {}) {
      const record = inSetting(current);
      if (!missionWideRows(record).some(row => row.id === rowId)) throw new Refusal(loc`That complication is gone.`);
      return withPending(withFigures(record, ignoredPatch(record, { [rowId]: ignored === true }), settled));
    }
  },
  /**
   * `{ list: "objectives" | "antagonists", key, value }`: the GC's own story-scene count for a row; null clears it.
   * A narrated mission (counts not from story scenes) keeps the count typed on the row, so `value` replaces that.
   */
  setScenesOverride: {
    writes: ["mission"],
    apply(current, { list, key, value = null, settled } = {}) {
      const record = inSetting(current);
      if (!["objectives", "antagonists"].includes(list) || !(record[list] ?? []).some(entry => rowKey(entry) === key))
        throw new Refusal(loc`That row is gone.`);
      if (value !== null && !(Number.isSafeInteger(value) && value >= 0 && value <= 1000))
        throw new Refusal(loc`Enter a whole number of story scenes, 0 or more.`);
      const typed = !countsFromPlan(record);
      const patch = {
        [list]: record[list].map(entry => {
          if (rowKey(entry) !== key) return entry;
          if (typed) return value === null ? entry : { ...entry, scenes: value };
          const { scenesOverride: _old, ...rest } = entry;
          return value === null ? rest : { ...rest, scenesOverride: value };
        })
      };
      return withPending(withFigures(record, patch, settled));
    }
  },
  /** `{ list: "objectives" | "antagonists", key, done }`: mark a row done (faced) or not, in any state, off the rules too. */
  setDone: {
    writes: ["mission"],
    apply(current, { list, key, done, settled } = {}) {
      const record = inSetting(current);
      if (!(list in DONE_FIELD) || !(record[list] ?? []).some(entry => rowKey(entry) === key))
        throw new Refusal(loc`That row is gone.`);
      return withPending(withFigures(record, donePatch(record, { [`${list}:${key}`]: done === true }), settled));
    }
  },
  /** `{ baseXP?, threatLevel?, settled }`: the GC's own settlement figures (null: back to the rules' figure). */
  setFigures: {
    writes: ["mission"],
    apply(current, { baseXP, threatLevel, settled } = {}) {
      const plan = planOrRefuse(figuresPlan(inSetting(current), { baseXP, threatLevel }, settled));
      return { ...withPending(plan), result: { changed: plan.moved, reopened: plan.then.length > 0 } };
    }
  }
});

/** An operation's answer from a `{ record, then }` change: `then` goes in `pending` only when there is one. */
function withPending({ record, then = [] }) {
  return then.length ? { record, pending: { then } } : { record };
}
