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
 * 2026-12-16: every figure is the GC's to change), or `null` to go back to the rules' figure.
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
  return recordXP(record, qualities).total;
}

/** The whole base XP reading (rows, total, rules total) of a record under the given season qualities. */
export function recordXP(record, qualities = []) {
  return missionBaseXP(
    withMissionCounts({ ...record, qualities: [...seasonEntries(qualities), ...(record.qualities ?? [])] }),
    missionCatalog
  );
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
  // Only a number or a non-blank string counts: "  ", false and [] are not 0. `|| 0` turns -0 into 0.
  if (typeof value === "string") value = value.trim();
  if ((typeof value !== "number" && typeof value !== "string") || value === "") return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= min && number <= max ? number || 0 : null;
}

/**
 * The one refresh of an ended or filed mission's settlement figures (plan v18, 19.1): after any change, the base XP
 * (the GC's `baseXpOverride` when set, else the rules') and the Threat Level follow the record again. Returns the
 * patch with `settlementFigures` added when they moved. Nobody's XP changes here: an agent who settled at the old
 * figures is shown the difference in Wrap-up and settles again, or leaves it, on the GC's word.
 */
export function withFigures(record, patch = {}) {
  const figures = record?.settlementFigures;
  if (!figures) return patch;
  const after = { ...record, ...patch },
    baseXP = recordBaseXP(after, record.qualitiesAtEnd ?? []),
    threatLevel = Number.isSafeInteger(after.threatLevel) ? after.threatLevel : null;
  if (baseXP === figures.baseXP && threatLevel === figures.threatLevel) return patch;
  // New figures drop every Leave it: each was the GC's word on the figures then, not on these.
  return { ...patch, settlementFigures: { ...figures, baseXP, threatLevel, seen: {} } };
}

/** The rules' base XP of a record, leaving out the GC's own figure. */
export const rulesBaseXP = (record, qualities = []) => recordBaseXP({ ...record, baseXpOverride: null }, qualities);

/**
 * A settled agent whose reward was booked at other figures than the mission reads now, and not left as it is
 * (`settlementFigures.seen[actorId]` holds the figures the GC chose to leave). `reward`: the agent's reward record.
 */
export function figuresDiffer(record, actorId, reward) {
  const figures = record?.settlementFigures;
  // A reward that kept no base XP (an older build's) cannot be compared, so it is left as it is.
  if (!figures || !reward || reward.reopened || !Number.isSafeInteger(reward.baseXP)) return null;
  // No Threat Level on the record settles at the agent's level (the dialog's default), so compare with that.
  const level = Number.isSafeInteger(reward.level) ? reward.level : null,
    now = { baseXP: figures.baseXP, threatLevel: figures.threatLevel ?? level },
    then = {
      baseXP: Number(reward.baseXP),
      threatLevel: Number.isSafeInteger(reward.threatLevel) ? reward.threatLevel : null
    };
  if (then.baseXP === now.baseXP && (now.threatLevel === null || then.threatLevel === now.threatLevel)) return null;
  const seen = figures.seen?.[actorId];
  if (seen && seen.baseXP === now.baseXP && seen.threatLevel === (figures.threatLevel ?? null)) return null;
  // `shown` is what Leave it must send back as `expect`: the record's own figures, without the level stand-in.
  return { then, now, shown: { baseXP: figures.baseXP, threatLevel: figures.threatLevel ?? null } };
}

/**
 * What settling an agent again at the mission's figures now would change, in XP (new less old): the base and award
 * XP times the multiplier, as the agent's kept settlement recorded them. A settlement is worked out at the agent's
 * level when it is made and takes its later bonuses from the prompt, so the difference is given only where it is
 * sure: the agent is still at the level settled at, and that settlement held no bonus past the multiplier.
 * null when it cannot be said.
 * @param {object} reward  the agent's kept settlement for the mission
 * @param {{ baseXP: number, threatLevel: number|null }} now  the mission's figures now
 * @param {{ level?: number }} [agent]  the agent's Career Level now
 */
export function resettleDelta(reward, now, { level = null } = {}) {
  const whole = value => Number.isSafeInteger(value) && value >= 0;
  if (!reward || !now || !whole(reward.coreXP) || !whole(reward.level) || !whole(now.baseXP)) return null;
  if (level !== reward.level) return null;
  if (["triumphXP", "crossroadsXP", "additionalXP"].some(key => Number(reward[key]) > 0)) return null;
  const awards = whole(reward.awardBaseBonus) ? reward.awardBaseBonus : 0,
    threatLevel = whole(now.threatLevel) && now.threatLevel >= 1 ? now.threatLevel : reward.level,
    core = (now.baseXP + awards) * Math.min(reward.level, threatLevel);
  return Number.isSafeInteger(core) ? core - reward.coreXP : null;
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
  const storedDone = doneRows(after);
  after = { ...after, ...donePatch(after, choices.done) };
  const done = doneRows(after);
  // Narrated: no story scene beyond the Intel Phase was planned or played, so the GC types the count.
  const narrated = !storyScenesOf(record).some(scene => scene.kind !== "intel"),
    scenesPlayed = narrated ? wholeOrNull(choices.scenesPlayed, { max: 1000 }) : null;
  // A figure typed but not a whole number refuses, so the GC never loses what they asked for without a word.
  const typed = value => value !== undefined && value !== null && String(value).trim() !== "";
  if (narrated && typed(choices.scenesPlayed) && scenesPlayed === null)
    return { refuse: loc`Enter a whole number of story scenes, 0 or more.` };
  if (typed(choices.baseXP) && wholeOrNull(choices.baseXP) === null)
    return { refuse: loc`Enter a whole number of base XP, 0 or more.` };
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
    // Only agents still on the record's team: one removed while End was open keeps its anchor.
    for (const agent of (world.team ?? []).filter(agent => (record.team ?? []).includes(agent?.id))) {
      const before = agent?.downtimeFrom ?? null,
        start = calendarDay(record.startAnchors?.[agent?.id]) ?? startDay;
      if (agent?.id && start && sameDay(calendarDay(before), start) && compareDates(clockDay, start) > 0)
        anchors[agent.id] = { before, after: clockDay };
    }

  // A base XP typed in End is the GC's own figure (`baseXpOverride`); `null` (the figure cleared in the dialog) goes
  // back to the rules' figure; left out (or blank) keeps what the record holds.
  const ownXP = wholeOrNull(choices.baseXP);
  if (ownXP !== null) after = { ...after, baseXpOverride: ownXP };
  else if (choices.baseXP === null) after = { ...after, baseXpOverride: null };
  const rulesXP = rulesBaseXP(after, qualities),
    baseXP = recordBaseXP(after, qualities),
    patch = {
      ...(after.baseXpOverride !== record.baseXpOverride ? { baseXpOverride: after.baseXpOverride } : {}),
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
    scenesPlayed: narrated ? (after.scenesPlayed ?? 0) : null,
    closing,
    counted,
    dramatic,
    counts,
    missionWide,
    endDate,
    endDateLabel,
    baseXP,
    rulesXP,
    baseXPSet: Number.isSafeInteger(after.baseXpOverride) && after.baseXpOverride >= 0,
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
      // The stored done, faced and ignored marks and the settlement figures shown: another GC's edit while End is
      // open changes the XP, so it must change the digest too.
      storedDone.map(row => [row.id, row.name, row.done]),
      [...(record.team ?? [])],
      narrated ? (record.scenesPlayed ?? 0) : null,
      dramatic.map(row => [row.id, row.name, row.xp.none, row.xp.bypassed]),
      counts,
      missionWide.map(row => [row.id, row.label]),
      missionWideRows(record).map(row => [row.id, row.ignored]),
      [record.threatLevel ?? null, record.baseXpOverride ?? null, baseXP, rulesXP],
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
 * `world.settled`: the team's agents holding a reward for this mission, as `{ uuid, settlementId }` (or a bare uuid).
 */
export function resumePlan(record, world = {}) {
  if (!record || missionState(record) !== "ended") return { refuse: loc`Only an ended mission can be resumed.` };
  const scenes = record.storyScenes ?? {},
    bypassed = Object.keys(scenes).some(id => scenes[id]?.dramaticBypassed);
  const then = Object.entries(record.endAnchors ?? {}).map(([id, { before, after }]) => ({
    field: { uuid: `Actor.${id}`, path: DOWNTIME_PATH, value: before, expect: after }
  }));
  // Each settled agent's reward is named by its settlementId, so a replay never reopens a newer settlement and no
  // clock is compared. Accepted limit: an agent who settles while Resume runs is not in the list; Wrap-up shows them
  // settled and Settle again reopens them.
  const entries = (world.settled ?? [])
      .map(entry => (typeof entry === "string" ? { uuid: entry } : entry))
      .filter(entry => typeof entry?.uuid === "string" && entry.uuid),
    uuids = [...new Set(entries.map(entry => entry.uuid))],
    // An entry without a settlementId reopens only a reward that has none either (one booked by an older build).
    ids = Object.fromEntries(
      entries.filter(entry => typeof entry.settlementId === "string").map(entry => [entry.uuid, entry.settlementId])
    );
  if (uuids.length)
    then.push({
      effect: "reopenSettlements",
      args: { periodKey: record.periodKey ?? null, uuids, ...(Object.keys(ids).length ? { ids } : {}) }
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
    apply(current, { rows = [], periodKey } = {}) {
      const record = inSetting(current);
      // `periodKey`, when sent: the mission just ended; another one, or one in play again, refuses.
      if (periodKey !== undefined && ((record.periodKey ?? null) !== periodKey || record.active))
        throw new Refusal(loc`The mission in the setting changed after End. Exposure was not charged.`);
      if (!Array.isArray(rows)) throw new Refusal(loc`There are no infractions to add.`);
      // A critical objective already charged to that agent (another GC confirmed first) is not charged twice.
      const exposure = criticalExposure(record),
        fresh = rows.filter(row => {
          const objectives = row?.criticalObjectives;
          if (!Array.isArray(objectives) || !objectives.length) return true;
          const due = new Set(exposure.dueFor(row.actor).map(({ objective }) => objective.id));
          return objectives.every(id => due.has(id));
        });
      // `accepted`: the ids of the rows kept, so the caller takes back the deductions of any turned away.
      if (!fresh.length) return { result: { changed: false, accepted: [] } };
      return {
        record: withFigures(record, { infractions: [...(record.infractions ?? []), ...fresh] }),
        result: { changed: true, accepted: fresh.map(row => row.id) }
      };
    }
  },
  /**
   * `{ rowId, label, ignored }`: a mission-wide complication's "ignored (half)" tick, in Wrap-up. Row ids are list
   * positions, so `label` (the row the GC pressed) must still be at `rowId`: one removed elsewhere refuses.
   */
  setIgnored: {
    writes: ["mission"],
    apply(current, { rowId, label, ignored } = {}) {
      const record = inSetting(current);
      if (!missionWideRows(record).some(row => row.id === rowId && row.label === label))
        throw new Refusal(loc`That complication is gone.`);
      return { record: withFigures(record, ignoredPatch(record, { [rowId]: ignored === true })) };
    }
  },
  /**
   * `{ list: "objectives" | "antagonists", key, value }`: the GC's own story-scene count for a row; null clears it.
   * A narrated mission (counts not from story scenes) keeps the count typed on the row, so `value` replaces that.
   */
  setScenesOverride: {
    writes: ["mission"],
    apply(current, { list, key, value = null, periodKey } = {}) {
      const record = inSetting(current);
      // `periodKey`, when sent: the mission the dialog was opened on (a copy started since keeps the row keys).
      if (periodKey !== undefined && (record.periodKey ?? null) !== periodKey)
        throw new Refusal(loc`The mission in the setting changed since that was opened. Open it again.`);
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
      return { record: withFigures(record, patch) };
    }
  },
  /** `{ list: "objectives" | "antagonists", key, done }`: mark a row done (faced) or not, in any state, off the rules too. */
  setDone: {
    writes: ["mission"],
    apply(current, { list, key, done } = {}) {
      const record = inSetting(current);
      if (!Object.hasOwn(DONE_FIELD, list) || !(record[list] ?? []).some(entry => rowKey(entry) === key))
        throw new Refusal(loc`That row is gone.`);
      return { record: withFigures(record, donePatch(record, { [`${list}:${key}`]: done === true })) };
    }
  },
  /**
   * `{ value }`: the GC's own base XP for the mission in the setting, in any state (plan v18, 19.1); null goes back to
   * the rules' figure. An ended mission's settlement figures follow.
   */
  setBaseXp: {
    writes: ["mission"],
    apply(current, { value = null } = {}) {
      const record = inSetting(current),
        next = value === null ? null : wholeOrNull(value);
      if (value !== null && next === null) throw new Refusal(loc`Enter a whole number of base XP, 0 or more.`);
      if ((record.baseXpOverride ?? null) === next) return { result: { changed: false } };
      return { record: withFigures(record, { baseXpOverride: next }), result: { changed: true } };
    }
  },
  /**
   * The XP report card was posted for an ended or filed mission (Wrap-up step 2 reads "posted"). `{ periodKey? }`:
   * the mission the report was posted for; sent, another mission (or one in play) refuses.
   */
  markReportPosted: {
    writes: ["mission"],
    apply(current, { periodKey } = {}) {
      const record = inSetting(current);
      if (periodKey !== undefined && ((record.periodKey ?? null) !== periodKey || record.active))
        throw new Refusal(loc`The mission in the setting changed after the report was posted.`);
      return record.reportPosted
        ? { result: { changed: false } }
        : { record: withFigures(record, { reportPosted: true }), result: { changed: true } };
    }
  },
  /**
   * `{ actorId, expect: { baseXP, threatLevel } }`: Leave it, for an agent who settled at other figures; holds until
   * the figures change again. `expect` is what the GC was shown: figures that moved since refuse.
   */
  leaveFigures: {
    writes: ["mission"],
    apply(current, { actorId, expect } = {}) {
      const record = inSetting(current);
      if (!record.settlementFigures || !actorId) throw new Refusal(loc`There are no settlement figures to leave.`);
      // Left at the figures the record reads now, refreshed first like every Wrap-up write.
      const patch = withFigures(record),
        figures = patch.settlementFigures ?? record.settlementFigures,
        seen = { baseXP: figures.baseXP, threatLevel: figures.threatLevel ?? null };
      if (seen.baseXP !== expect?.baseXP || seen.threatLevel !== (expect?.threatLevel ?? null))
        throw new Refusal(loc`The mission's figures changed since you looked. Look at Wrap-up again.`);
      return {
        record: { ...patch, settlementFigures: { ...figures, seen: { ...(figures.seen ?? {}), [actorId]: seen } } }
      };
    }
  }
});
