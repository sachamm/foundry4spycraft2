/**
 * Mission dates and the year in force (GC Console plan v17, 4.8).
 *
 * Everything above "Foundry layer" is pure: plain objects in, plain objects out, tested by
 * tools/test-missions-dates.mjs. A date is `{ year, month, day, hour }` with month 1–12 and day 1–31, each part
 * optional from the right (a year alone, a year and month, and so on); null or a date without a year is "no date".
 * A clock is the game clock's date in the same shape, or null while the GC has set none.
 *
 * Dates and durations use the real (proleptic Gregorian) calendar whatever world calendar is configured, so weekdays
 * and leap years are those of the campaign's own decades.
 *
 *  - `calendarDate(date)`: the date tidied, with its precision and weekday.
 *  - `compareDates(a, b)`, `dateDifference(from, to)`, `fullMonthsBetween(from, to)`: at the precision both have.
 *  - `dateLabel`, `durationLabel`, `missionDatesLabel`: the words rows and dialogs show.
 *  - `missionYear(record, season)`: the year rule (prices and gear follow the mission's year).
 *  - `yearInForce(world)`: the year money and gear follow now.
 *  - `startDate(record, season, clock)`: the date rule at Start.
 *  - `startClockRow(record, season, clock)`: the one row the Start dialog shows about the clock.
 *  - `startDateChanges(record, season, clock, choice)`: what Start writes for that row and the GC's choice.
 *  - `clockDate()`, `currentYearInForce()`: the same, read from this world.
 *  - `refreshForYear()`: recompute what follows the year in force, only when that year changed.
 *  - `installMissionYear()`: the `seasons` setting, the year source and the hooks, all behind the missions switch.
 */
import { countNoun, loc } from "../../../i18n.mjs";
import { campaignYear, setCampaignYearSource } from "../../../rules/period-money.mjs";
import { readSetting } from "../../../settings.mjs";
import { clockEpoch, clockYear } from "../../game-clock.mjs";
import { getSceneState } from "../state.mjs";
import { missionsNextEnabled } from "./gate.mjs";
import { missionState } from "./record.mjs";
import { getSeasons, registerSeasonsSetting, seasonById, seasonFixedYear, seasonIsFlashback } from "./seasons.mjs";

/* -------------------------------------------- */
/*  The calendar                                 */
/* -------------------------------------------- */

const PRECISIONS = ["none", "year", "month", "day"];
const whole = (value, min, max) => {
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return Number.isSafeInteger(number) && number >= min && number <= max ? number : null;
};
// Date.UTC reads years 0–99 as 1900–1999, so the year is set on its own.
const utc = (year, month = 1, day = 1) => {
  const date = new Date(Date.UTC(2000, month - 1, day));
  date.setUTCFullYear(year);
  return date.getTime();
};
const DAY_MS = 86400000;

export const isLeapYear = year => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
export const daysInMonth = (year, month) =>
  month === 2 ? (isLeapYear(year) ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;

/**
 * A date tidied: parts that are not whole numbers in range, or that follow a missing part, are null; a day past the
 * end of its month is the month's last. Adds `precision` ("none", "year", "month" or "day") and `weekday` (0 Sunday
 * to 6 Saturday, null without a day).
 */
export function calendarDate(date) {
  const year = whole(date?.year, 1, 9999),
    month = year === null ? null : whole(date?.month, 1, 12);
  let day = month === null ? null : whole(date?.day, 1, 31);
  if (day !== null) day = Math.min(day, daysInMonth(year, month));
  const hour = day === null ? null : whole(date?.hour, 0, 23);
  const precision = year === null ? "none" : month === null ? "year" : day === null ? "month" : "day";
  return {
    year,
    month,
    day,
    hour,
    precision,
    weekday: day === null ? null : new Date(utc(year, month, day)).getUTCDay()
  };
}

/** The four stored parts of a date, tidied, or null when it has no year. */
export function storedDate(date) {
  const { year, month, day, hour } = calendarDate(date);
  return year === null ? null : { year, month, day, hour };
}

/** Has this date a year? */
export const hasDate = date => calendarDate(date).precision !== "none";

/** The coarser of two dates' precisions. */
export function sharedPrecision(a, b) {
  return PRECISIONS[
    Math.min(PRECISIONS.indexOf(calendarDate(a).precision), PRECISIONS.indexOf(calendarDate(b).precision))
  ];
}

/** A date cut to a precision (never finer than its own). */
export function atPrecision(date, precision) {
  const d = calendarDate(date),
    level = Math.min(PRECISIONS.indexOf(precision), PRECISIONS.indexOf(d.precision));
  return calendarDate({
    year: level >= 1 ? d.year : null,
    month: level >= 2 ? d.month : null,
    day: level >= 3 ? d.day : null,
    hour: level >= 3 && precision === d.precision ? d.hour : null
  });
}

/** A date with its missing month and day filled in as the first (1 January, or the 1st of its month). */
export function filledDate(date) {
  const d = calendarDate(date);
  return d.year === null ? null : { year: d.year, month: d.month ?? 1, day: d.day ?? 1, hour: d.hour };
}

const ordinal = d => d.year * 372 + ((d.month ?? 1) - 1) * 31 + ((d.day ?? 1) - 1);

/** −1, 0 or 1 as `a` is before, the same as or after `b` at the precision both have; null when either has no date. */
export function compareDates(a, b) {
  const precision = sharedPrecision(a, b);
  if (precision === "none") return null;
  return Math.sign(ordinal(atPrecision(a, precision)) - ordinal(atPrecision(b, precision)));
}

const addMonths = (d, months) => {
  const index = d.year * 12 + (d.month - 1) + months,
    year = Math.floor(index / 12),
    month = (index % 12) + 1;
  return { year, month, day: Math.min(d.day, daysInMonth(year, month)) };
};

/**
 * The exact time between two dates at the precision both have: `{ years, months, days, precision, sign }`, where
 * `sign` is −1 when `to` is before `from` (the figures are then those of the reverse). Null when either has no date.
 */
export function dateDifference(from, to) {
  const precision = sharedPrecision(from, to);
  if (precision === "none") return null;
  const sign = compareDates(from, to) > 0 ? -1 : 1;
  let a = atPrecision(from, precision),
    b = atPrecision(to, precision);
  if (sign < 0) [a, b] = [b, a];
  if (precision === "year") return { years: b.year - a.year, months: 0, days: 0, precision, sign };
  if (precision === "month") {
    const months = (b.year - a.year) * 12 + (b.month - a.month);
    return { years: Math.floor(months / 12), months: months % 12, days: 0, precision, sign };
  }
  let months = (b.year - a.year) * 12 + (b.month - a.month);
  if (ordinal(addMonths(a, months)) > ordinal(b)) months -= 1;
  const reached = addMonths(a, months);
  return {
    years: Math.floor(months / 12),
    months: months % 12,
    days: Math.round((utc(b.year, b.month, b.day) - utc(reached.year, reached.month, reached.day)) / DAY_MS),
    precision,
    sign
  };
}

/** Full months from one date forward to another (0 when `to` is not after `from`, or either has no date). */
export function fullMonthsBetween(from, to) {
  const difference = dateDifference(from, to);
  if (!difference || difference.sign < 0) return 0;
  return difference.years * 12 + difference.months;
}

/* -------------------------------------------- */
/*  Words                                        */
/* -------------------------------------------- */

const MONTHS = [
  () => loc`Jan`,
  () => loc`Feb`,
  () => loc`Mar`,
  () => loc`Apr`,
  () => loc`May`,
  () => loc`Jun`,
  () => loc`Jul`,
  () => loc`Aug`,
  () => loc`Sep`,
  () => loc`Oct`,
  () => loc`Nov`,
  () => loc`Dec`
];
const WEEKDAYS = [
  () => loc`Sun`,
  () => loc`Mon`,
  () => loc`Tue`,
  () => loc`Wed`,
  () => loc`Thu`,
  () => loc`Fri`,
  () => loc`Sat`
];

/** A month's short name ("Oct"). */
export const monthLabel = month => MONTHS[month - 1]?.() ?? "";

/**
 * A date in words at its own precision, or at a coarser one: "Mon 1 Oct 1962", "Oct 1962", "1962"; "" with no date.
 * @param {object} date
 * @param {{ precision?: "year"|"month"|"day", weekday?: boolean }} [options]
 */
export function dateLabel(date, { precision = "day", weekday = true } = {}) {
  const d = atPrecision(date, precision);
  if (d.precision === "none") return "";
  if (d.precision === "year") return String(d.year);
  if (d.precision === "month") return loc`${monthLabel(d.month)} ${d.year}`;
  return weekday
    ? loc`${WEEKDAYS[d.weekday]()} ${d.day} ${monthLabel(d.month)} ${d.year}`
    : loc`${d.day} ${monthLabel(d.month)} ${d.year}`;
}

/** A difference in words, leaving out zeros: "3 years 9 months 17 days", "3 months"; "" when nothing is left. */
export function durationLabel(difference) {
  if (!difference) return "";
  return [
    [difference.years, loc`year`, loc`years`],
    [difference.months, loc`month`, loc`months`],
    [difference.days, loc`day`, loc`days`]
  ]
    .filter(([count]) => count > 0)
    .map(([count, one, many]) => `${count} ${countNoun(count, one, many)}`)
    .join(" ");
}

/**
 * When a mission is set, as a list row shows it: "Oct 1962", "Oct–Nov 1962", "Dec 1962–Jan 1963", "1962",
 * "1955 (played Mar 1964)" for a mission with its own year or in a season played as a flashback, "" when undated.
 */
export function missionDatesLabel(record, season = null) {
  const flashbackYear = whole(record?.ownYear, 1, 9999) ?? (seasonIsFlashback(season) ? seasonFixedYear(season) : null);
  if (flashbackYear !== null) {
    const played = dateLabel(record?.playedAt, { precision: "month" });
    return played ? loc`${flashbackYear} (played ${played})` : String(flashbackYear);
  }
  const start = atPrecision(record?.date, "month");
  if (start.precision === "none") return "";
  const end = atPrecision(record?.endDate, start.precision);
  if (end.precision !== start.precision || compareDates(start, end) >= 0) return dateLabel(start);
  if (start.precision === "year") return loc`${start.year}–${end.year}`;
  if (start.year === end.year) return loc`${monthLabel(start.month)}–${monthLabel(end.month)} ${end.year}`;
  return loc`${dateLabel(start)}–${dateLabel(end)}`;
}

/* -------------------------------------------- */
/*  The year rule                                */
/* -------------------------------------------- */

/**
 * The year a mission's prices and gear follow: its own year if it has one, else its season's fixed Historical year,
 * else the year of its date (a season set to each mission's date, or one without Historical); null when none.
 */
export function missionYear(record, season = null) {
  return whole(record?.ownYear, 1, 9999) ?? seasonFixedYear(season) ?? calendarDate(record?.date).year;
}

/** Is this record the mission in play (Active or Ended)? */
export const recordInPlay = record => {
  const state = record ? missionState(record) : "planned";
  return state === "active" || state === "ended";
};

/**
 * The year money and gear follow now: the own year of the flashback story scene being played, else the year of the
 * mission in play, else the season in force's fixed year, else the clock's year, else null (no gear is held back).
 * It moves at Start, when the mission is dated, and not when the clock passes New Year during a mission.
 * @param {{ mission?: object, storySceneId?: string|null, seasons?: object, campaign?: object, clockYear?: number|null }} world
 */
export function yearInForce({
  mission = null,
  storySceneId = null,
  seasons = {},
  campaign = {},
  clockYear = null
} = {}) {
  if (recordInPlay(mission)) {
    const scenes = mission.storyScenes,
      scene =
        typeof storySceneId === "string" && scenes && Object.hasOwn(scenes, storySceneId) ? scenes[storySceneId] : null;
    const year = whole(scene?.ownYear, 1, 9999) ?? missionYear(mission, seasonById(seasons, mission.seasonId));
    if (year !== null) return year;
  }
  return seasonFixedYear(seasonById(seasons, campaign?.seasonId)) ?? whole(clockYear, 1, 9999);
}

/* -------------------------------------------- */
/*  The date rule at Start                       */
/* -------------------------------------------- */

/** Does the clock stay where it is at Start: a mission with its own year, or in a season played as a flashback? */
export const startsAsFlashback = (record, season = null) =>
  whole(record?.ownYear, 1, 9999) !== null || seasonIsFlashback(season);

/**
 * The date a mission starts on: its own date; else, undated, 1 January of its season's fixed year when the clock has
 * no date or is before that year; else the clock's date; else null.
 */
export function startDate(record, season = null, clock = null) {
  const own = storedDate(record?.date);
  if (own) return own;
  const fixed = seasonFixedYear(season),
    now = calendarDate(clock);
  if (fixed !== null && (now.year === null || now.year < fixed)) return { year: fixed, month: 1, day: 1, hour: null };
  return now.year === null ? null : { year: now.year, month: now.month, day: now.day, hour: null };
}

/**
 * The Start dialog's row about the clock. `kind` is one of:
 *
 *  - "flashback": the clock stays; `text`, `year` (prices and gear).
 *  - "noDate": no date anywhere and the clock has none; `text`, and the dialog offers Set a date….
 *  - "set": the clock has no date yet; a ticked box `text`, `clockTo`.
 *  - "forward": the mission is ahead of the clock; a ticked box `text`, `clockTo`.
 *  - "fromClock": an undated mission takes the clock's date; `text`.
 *  - "behind": the mission is dated before the clock; two `options` ("redate", the default, and "back"), `clockTo`
 *    for "back", and a `hint` when it is a year or more behind.
 *  - "same": the same at the precision given; no row.
 *
 * `clockTo` is a full date (missing parts filled as the first), with the mission's hour when it has one.
 */
export function startClockRow(record, season = null, clock = null) {
  const now = calendarDate(clock),
    hasClock = now.precision !== "none",
    name = record?.name ?? "";
  if (startsAsFlashback(record, season)) {
    const year = missionYear(record, season);
    return {
      kind: "flashback",
      year,
      text: hasClock
        ? loc`A flashback mission: the clock stays at ${dateLabel(now)}; prices and gear ${year}.`
        : loc`A flashback mission: the clock stays unset; prices and gear ${year}.`
    };
  }
  const own = storedDate(record?.date),
    start = startDate(record, season, clock);
  if (!start) return { kind: "noDate", text: loc`No date: the clock stays unset; gear is not held back by year.` };
  const clockTo = filledDate(start);
  if (!hasClock)
    return {
      kind: "set",
      clockTo,
      text: own
        ? loc`Set the clock to ${dateLabel(start)}, the mission's date`
        : loc`Set the clock to ${dateLabel(start)}, ${season?.name ?? ""}'s year`
    };
  if (!own && compareDates(start, now) <= 0)
    return { kind: "fromClock", text: loc`Dated from the clock: ${dateLabel(now, { precision: "month" })}` };
  const order = compareDates(start, now),
    precision = sharedPrecision(start, now),
    label = date => dateLabel(date, { precision });
  if (order === 0) return { kind: "same", text: null };
  const difference = dateDifference(now, start),
    duration = durationLabel(difference);
  if (order > 0)
    return {
      kind: "forward",
      clockTo,
      difference,
      text: loc`Set the clock forward: ${label(now)} → ${label(start)}, ${duration}`
    };
  return {
    kind: "behind",
    clockTo,
    difference,
    options: [
      {
        value: "redate",
        default: true,
        text: loc`Re-date ${name} to the clock: ${label(start)} → ${label(now)}, ${duration} later`
      },
      { value: "back", default: false, text: loc`Set the clock back: ${label(now)} → ${label(start)}, ${duration}` }
    ],
    hint: difference.years >= 1 ? loc`If it is set in the past, give it its own year in Mission details.` : null
  };
}

/**
 * What Start writes for the clock row and the GC's choice: `{ record, clockTo }`, where `record` holds only the keys
 * that change (`date`, `plannedDate`, `playedAt`) and `clockTo` is the date to move the clock to, or null to leave
 * it. `choice.setClock === false` is an unticked "Set the clock" box; `choice.behind` is "redate" (default) or "back".
 */
export function startDateChanges(record, season = null, clock = null, choice = {}) {
  const row = startClockRow(record, season, clock),
    now = storedDate(clock),
    today = now ? { ...now, hour: null } : null;
  switch (row.kind) {
    case "flashback":
      return { record: { playedAt: now }, clockTo: null };
    case "set":
    case "forward": {
      const own = storedDate(record?.date),
        moved = choice?.setClock !== false;
      // An undated mission is dated where the clock ends up: the season's year when it moves, else the clock's own.
      const date = own ? null : moved ? startDate(record, season, clock) : today;
      return { record: date ? { date } : {}, clockTo: moved ? row.clockTo : null };
    }
    case "fromClock":
      return { record: { date: today }, clockTo: null };
    case "behind":
      return choice?.behind === "back"
        ? { record: {}, clockTo: row.clockTo }
        : { record: { date: today, plannedDate: storedDate(record?.date) }, clockTo: null };
    default:
      return { record: {}, clockTo: null };
  }
}

/* -------------------------------------------- */
/*  Foundry layer                                */
/* -------------------------------------------- */

let lastYear;
/** Forget the year last noted, so the next `refreshForYear` only notes the year it is given. */
export const forgetYear = () => void (lastYear = undefined);
/**
 * Recompute what follows the year in force (agents' money under Historical, open item browsers), only when that
 * year changed since the last call. The first call only notes the year.
 * @param {number|null} [year] the year in force now; by default the campaign year the rules read
 * @returns {boolean} whether anything was refreshed
 */
export function refreshForYear(year = campaignYear()) {
  const changed = lastYear !== undefined && year !== lastYear;
  lastYear = year;
  if (!changed) return false;
  // Linked agents, and unlinked agent tokens on every map (their actors are not in the world's list).
  const seen = new Set();
  const reset = actor => {
    if (!actor || actor.type !== "agent" || seen.has(actor)) return;
    seen.add(actor);
    actor.reset();
    if (actor.sheet?.rendered) actor.sheet.render(false);
  };
  for (const actor of globalThis.game?.actors ?? []) reset(actor);
  for (const scene of globalThis.game?.scenes ?? [])
    for (const token of scene.tokens ?? []) if (token.actor?.isToken) reset(token.actor);
  for (const app of globalThis.foundry?.applications?.instances?.values?.() ?? [])
    if (app.rendered && typeof app.refreshForClock === "function") app.refreshForClock();
  return true;
}

/** The game clock's date as `{ year, month, day, hour }`, or null while the GC has set none. */
export function clockDate() {
  const epoch = clockEpoch(),
    calendar = globalThis.game?.time?.calendar;
  if (epoch === null || typeof calendar?.timeToComponents !== "function") return null;
  const time = Math.max(0, Math.floor(Number(game.time?.worldTime) || 0)),
    parts = calendar.timeToComponents(time + epoch);
  return storedDate({
    year: parts?.year,
    month: parts?.month == null ? null : Number(parts.month) + 1,
    day: parts?.dayOfMonth == null ? null : Number(parts.dayOfMonth) + 1,
    hour: parts?.hour
  });
}

// The rules ask for the year many times in one synchronous pass; the answer is kept until that pass ends.
let cachedYear;
/** The year in force in this world (`yearInForce` over its settings and clock). */
export function currentYearInForce() {
  if (cachedYear !== undefined) return cachedYear;
  cachedYear = yearInForce({
    mission: readSetting("mission", null),
    storySceneId: getSceneState().storySceneId ?? null,
    seasons: getSeasons(),
    campaign: readSetting("campaign", {}) ?? {},
    clockYear: clockYear()
  });
  queueMicrotask(() => (cachedYear = undefined));
  return cachedYear;
}

// `usagePeriods` is here because a new scene period ends the story scene being played without a `sceneState` write.
const YEAR_SETTINGS = new Set(
  ["clock", "campaign", "seasons", "sceneState", "mission", "usagePeriods"].map(key => `spycraft2.${key}`)
);

/**
 * Register the `seasons` setting and, while the new missions code is switched on, make the year in force the
 * campaign year the rules read and refresh what follows it when it changes. With the switch off the campaign year
 * stays the clock's, as before. Call once during `init`, after the game clock and the missions switch.
 */
export function installMissionYear() {
  const redraw = () => globalThis.game?.spycraft2?.gc?.console?.render?.(false);
  registerSeasonsSetting(redraw);
  // A fresh install starts from no year, so its first reading only notes the year.
  forgetYear();
  cachedYear = undefined;
  setCampaignYearSource(() => (missionsNextEnabled() ? currentYearInForce() : clockYear()));
  const changed = () => {
    if (!missionsNextEnabled()) return;
    cachedYear = undefined;
    refreshForYear();
  };
  Hooks.on("updateWorldTime", changed);
  for (const event of ["createSetting", "updateSetting"])
    Hooks.on(event, setting => {
      if (YEAR_SETTINGS.has(setting?.key)) changed();
    });
  Hooks.once("ready", changed);
}
