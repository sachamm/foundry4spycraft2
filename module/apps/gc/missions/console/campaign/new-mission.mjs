/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The rules of the New mission dialog, as pure functions of plain data (docs/design/gc-console.md 6.2, 4.3, 4.8):
 * what the dialog offers, what it refuses, and the Planned record it makes. `new-mission-dialog.mjs` shows the
 * dialog and `create.mjs` makes the journal.
 *
 * The world comes in as `{ missions: [{ id, name, record }], seasons, campaign, prepMissionId, settingId,
 * agents: [{ id, name, codename, level, hasPlayer }] }`; a form as `{ name, code, copyFrom, seasonId,
 * date: { year, month, day }, caliber, team: [actorId], threatAdjust, mapsFolder }`.
 */
import { esc } from "../../../../../html.mjs";
import { loc } from "../../../../../i18n.mjs";
import { GC_DATA } from "../../../../../rules/gc-tables.mjs";
import { defaultThreatLevel, threatLevel } from "../../../../../rules/gc/mission.mjs";
import { lastOrder, uniqueCode } from "../../copies.mjs";
import { monthLabel, storedDate } from "../../dates.mjs";
import { defaultMissionRecord, defaultStoryScene, missionState } from "../../record.mjs";
import { newMissionSeasonId, normalSeason, seasonUsesMissionDates, sortedSeasons } from "../../seasons.mjs";

const M = GC_DATA.core.mission;
const text = value => String(value ?? "").trim();
const whole = (value, min, max) => {
  const number = typeof value === "string" && value.trim() === "" ? NaN : Number(value);
  return Number.isSafeInteger(number) && number >= min && number <= max ? number : null;
};
const ROMAN = ["I", "II", "III", "IV", "V"];
export const CALIBERS = Object.freeze([1, 2, 3, 4, 5]);
/** The most the New mission notes box keeps: a few paragraphs; a longer write-up goes in the journal. */
export const NOTES_MAX = 4000;

/** A short code for map badges from a mission's name: the initials of its words, without a leading "Operation". */
export function suggestCode(name) {
  const words = text(name)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  if (words.length > 1 && words[0].toLocaleLowerCase() === loc`Operation`.toLocaleLowerCase()) words.shift();
  if (words.length === 1) return words[0].slice(0, 2).toLocaleUpperCase();
  return words
    .slice(0, 3)
    .map(word => word[0])
    .join("")
    .toLocaleUpperCase();
}

/** The team a new mission starts with: the last mission's, else every agent a player owns. */
export function lastTeam({ missions = [], settingId = null, agents = [] } = {}) {
  const known = new Set(agents.map(agent => agent.id)),
    teamOf = record => (record?.team ?? []).filter(id => known.has(id));
  const setting = missions.find(mission => mission.id === settingId);
  const started = missions
    .filter(mission => !mission.deleted && missionState(mission.record) !== "planned")
    .sort((a, b) => (Number(b.record?.playedOrder) || 0) - (Number(a.record?.playedOrder) || 0));
  for (const mission of [setting, ...started].filter(Boolean)) {
    const team = teamOf(mission.record);
    if (team.length) return team;
  }
  return agents.filter(agent => agent.hasPlayer).map(agent => agent.id);
}

/** The Caliber a new mission starts with: the last mission's (the setting's, else the last one started), else I. */
export function lastCaliber({ missions = [], settingId = null } = {}) {
  const setting = missions.find(mission => mission.id === settingId);
  const started = missions
    .filter(mission => !mission.deleted && missionState(mission.record) !== "planned")
    .sort((a, b) => (Number(b.record?.playedOrder) || 0) - (Number(a.record?.playedOrder) || 0));
  for (const mission of [setting, ...started].filter(Boolean)) {
    const caliber = whole(mission.record?.caliber, 1, 5);
    if (caliber) return caliber;
  }
  return 1;
}

/** The Threat Level line for a ticked team: the figure and how it comes about (p.423). */
export function threatLine(levels = [], adjust = 0) {
  const valid = levels.filter(level => Number.isSafeInteger(level) && level > 0);
  if (!valid.length) return loc`Set at Start from the team's career levels (p.423).`;
  const tl = threatLevel({ threatAdjust: adjust }, valid),
    sum = valid.reduce((total, level) => total + level, 0),
    base = defaultThreatLevel(valid),
    shown = valid.length > 1 ? loc`${valid.join(" + ")} = ${sum}` : String(sum),
    how = loc`career levels ${shown}, divided by ${M.threatLevel.divisor}, rounded up (p.423)`;
  if (!tl.adjust) return loc`${tl.value}: ${how}.`;
  const shift = tl.adjust > 0 ? loc`raised by ${tl.adjust}` : loc`lowered by ${-tl.adjust}`;
  return loc`${tl.value}: ${how} gives ${base}, ${shift}.`;
}

/**
 * What the dialog shows when it opens. `initial` holds a mission's own values for Mission details (`name`, `code`,
 * `seasonId`, `date`, `caliber`, `team`, `threatAdjust`); New mission leaves it out and gets the defaults.
 */
export function newMissionModel(world = {}, initial = null) {
  const { missions = [], seasons = {}, campaign = {}, prepMissionId = null, agents = [] } = world,
    prep = missions.find(mission => mission.id === prepMissionId)?.record ?? null,
    seasonId = initial ? (initial.seasonId ?? null) : newMissionSeasonId({ prepRecord: prep, seasons, campaign }),
    team = new Set(initial ? (initial.team ?? []) : lastTeam(world)),
    date = storedDate(initial?.date) ?? {},
    caliber = initial ? (whole(initial.caliber, 1, 5) ?? 1) : lastCaliber(world),
    adjust = whole(initial?.threatAdjust, -M.threatLevel.maxAdjust, M.threatLevel.maxAdjust) ?? 0,
    max = M.threatLevel.maxAdjust;
  const agentRows = agents.map(agent => {
    const call = text(agent.codename),
      name = call && call !== agent.name ? loc`${call} (${agent.name})` : agent.name,
      level = Number.isSafeInteger(agent.level) && agent.level > 0 ? loc`L${agent.level}` : "";
    return {
      id: agent.id,
      label: [name, level].filter(Boolean).join(" "),
      level: Number.isSafeInteger(agent.level) ? agent.level : 0,
      // A mission's own team stands as listed; a new one starts without agents nobody plays.
      ticked: team.has(agent.id) && (initial ? true : agent.hasPlayer),
      note: agent.hasPlayer ? "" : loc`(no player; tick to include)`
    };
  });
  const seasonRows = sortedSeasons(seasons).map(season => ({
    value: season.id,
    label: season.name,
    selected: season.id === seasonId,
    needsYear: seasonUsesMissionDates(season),
    yearWarning: seasonUsesMissionDates(season) ? yearWarning(season.name) : ""
  }));
  // A season the world no longer has (an import) stays chosen until the GC picks another.
  if (seasonId && !seasonRows.some(row => row.selected))
    seasonRows.unshift({ value: seasonId, label: loc`Unknown season`, selected: true, needsYear: false });
  // A mission with no season keeps none until the GC picks one.
  if (initial && !seasonId && seasonRows.length)
    seasonRows.unshift({ value: "", label: loc`No season`, selected: true, needsYear: false });
  return {
    seasonId,
    name: text(initial?.name),
    code: text(initial?.code),
    year: date.year ?? "",
    day: date.day ?? "",
    seasons: seasonRows,
    copies: [
      { value: "", label: loc`Blank mission`, selected: true },
      ...[...missions]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(mission => ({
          value: mission.id,
          label: mission.record?.code ? loc`${mission.name} (${mission.record.code})` : mission.name
        }))
    ],
    months: [
      { value: "", label: "", selected: !date.month },
      ...Array.from({ length: 12 }, (_, index) => ({
        value: String(index + 1),
        label: monthLabel(index + 1),
        selected: date.month === index + 1
      }))
    ],
    calibers: CALIBERS.map(value => ({ value: String(value), label: ROMAN[value - 1], selected: value === caliber })),
    agents: agentRows,
    noAgents: !agentRows.length,
    adjusts: Array.from({ length: 2 * max + 1 }, (_, index) => {
      const value = index - max;
      return { value: String(value), label: value > 0 ? `+${value}` : String(value), selected: value === adjust };
    }),
    adjusted: adjust !== 0,
    // Open when a shift or a fixed level is set, so what makes the line is in view.
    adjustOpen: adjust !== 0 || whole(initial?.threatOverride, 1, 20) !== null,
    // A Threat Level the GC fixed by hand shows as the change handler shows it.
    threat:
      whole(initial?.threatOverride, 1, 20) !== null
        ? loc`${whole(initial.threatOverride, 1, 20)}, fixed.`
        : threatLine(
            agentRows.filter(agent => agent.ticked).map(agent => agent.level),
            adjust
          )
  };
}

/** A form as read from the dialog, tidied. */
export function tidyMissionForm(form = {}) {
  return {
    name: text(form.name),
    code: text(form.code).slice(0, 6),
    copyFrom: text(form.copyFrom) || null,
    seasonId: text(form.seasonId) || null,
    date: storedDate({
      year: whole(form.date?.year, 1, 9999),
      month: whole(form.date?.month, 1, 12),
      day: whole(form.date?.day, 1, 31),
      hour: null
    }),
    caliber: whole(form.caliber, 1, 5) ?? 1,
    team: [...new Set((Array.isArray(form.team) ? form.team : []).map(text).filter(Boolean))],
    threatAdjust: whole(form.threatAdjust, -M.threatLevel.maxAdjust, M.threatLevel.maxAdjust) ?? 0,
    mapsFolder: form.mapsFolder !== false,
    notes: String(form.notes ?? "")
      .replace(/\r\n?/g, "\n")
      .trim()
      .slice(0, NOTES_MAX)
  };
}

/**
 * Why this form cannot make a mission, or "": only a missing name, or a season deleted while the dialog was open.
 * Nothing else is refused (Sacha, 2026-12-16: the GC's value stands; a rule may only warn).
 */
export function newMissionRefusal(form, { seasons = {} } = {}) {
  const tidy = tidyMissionForm(form);
  if (!tidy.name) return loc`A mission needs a name.`;
  if (tidy.seasonId && !seasons[tidy.seasonId]) return loc`That season is no longer in this world. Pick another.`;
  return "";
}

/**
 * What the rules would ask of this form, as a warning the dialog shows and does not enforce: "" when nothing.
 * @param {{ ownYear?: number|null }} [extra]  Mission details' own year, which stands in for a date
 */
export function newMissionWarning(form, { seasons = {} } = {}, { ownYear = null } = {}) {
  const tidy = tidyMissionForm(form);
  const season = tidy.seasonId && seasons[tidy.seasonId] ? normalSeason(seasons[tidy.seasonId]) : null;
  if (season && seasonUsesMissionDates(season) && !tidy.date && !ownYear) return yearWarning(season.name);
  return "";
}

const yearWarning = name =>
  loc`${name} takes its prices and gear from each mission's date. With no year here, Start dates it from the game clock.`;

/** The New mission notes box as HTML for the GC notes page: a paragraph per blank-line block, "" when empty. */
export function notesHTML(notes) {
  return String(notes ?? "")
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .map(block => block.trim())
    .filter(Boolean)
    .map(block => `<p>${block.split("\n").map(esc).join("<br>")}</p>`)
    .join("");
}

/**
 * The fields the dialog decides, laid over a record: a blank one, or the plan copied from another mission.
 * @param {object} form
 * @param {object} world  `{ missions, seasons, newId }`
 * @param {object|null} [base]  a Planned record to build on ("Copy from"); a blank mission when null
 * @param {{pageIds?: string[]|null}} [copied]  the ids of the pages that came with the copy, when known
 * @returns {{ record: object, intelId: string|null, briefingId: string|null }}  the ids are null on a copy that
 *   brought its Intel Phase and pages from its source; a copy without one (a legacy source) gets them like a blank
 */
export function newMissionRecord(form, world = {}, base = null, { pageIds = null } = {}) {
  const tidy = tidyMissionForm(form),
    { missions = [], seasons = {}, newId } = world,
    records = missions.map(mission => mission.record).filter(Boolean),
    codes = records.map(record => record.code),
    record = { ...(base ?? defaultMissionRecord()) };
  Object.assign(record, {
    name: tidy.name,
    seasonId: tidy.seasonId,
    date: tidy.date,
    caliber: tidy.caliber,
    team: tidy.team,
    threatAdjust: tidy.threatAdjust
  });
  // The code is the one typed, else one from the new name, as the dialog says; a copy's own code is not kept.
  record.code = uniqueCode(tidy.code || suggestCode(tidy.name), codes);
  if (base) {
    // The dialog shows the Threat Level from the team and Adjust alone, so a copied fixed level is not kept.
    record.threatOverride = null;
    // Nor is a copied own year, which would outrank the date typed here.
    record.ownYear = null;
    const intel = Object.entries(record.storyScenes ?? {}).find(([, scene]) => scene?.kind === "intel");
    if (intel) {
      const [id, scene] = intel;
      // Its Briefing page came with the copy, unless the source's was deleted: then it gets a new one.
      if (!pageIds || (scene.notesPageId && pageIds.includes(scene.notesPageId)))
        return { record, intelId: null, briefingId: null };
      const briefingId = newId();
      record.storyScenes = { ...record.storyScenes, [id]: { ...scene, notesPageId: briefingId } };
      return { record, intelId: id, briefingId };
    }
  }
  const intelId = newId(),
    briefingId = newId(),
    introMap = tidy.seasonId ? (seasons[tidy.seasonId]?.introMapId ?? null) : null;
  if (!base) {
    record.order = lastOrder(records);
    record.recordId = newId();
  }
  // Every mission has its Intel Phase (p.423), with the Briefing page as its notes.
  record.storyScenes = {
    ...(base ? record.storyScenes : {}),
    [intelId]: { ...defaultStoryScene("intel"), sort: 0, notesPageId: briefingId, maps: introMap ? [introMap] : [] }
  };
  return { record, intelId, briefingId };
}

/**
 * Does a just-made mission share its code or its planned place with another? (Two GCs made one at once.)
 * @param {{id: string}} journal
 * @param {{id: string, record: object, deleted?: boolean}[]} missions  the world as it is now
 */
export function newMissionCollides(journal, missions = []) {
  const mine = missions.find(mission => mission.id === journal?.id)?.record;
  if (!mine) return false;
  return missions.some(
    ({ id, record, deleted }) =>
      id !== journal.id &&
      !deleted &&
      ((mine.code && record.code === mine.code) ||
        (missionState(record) === "planned" && missionState(mine) === "planned" && record.order === mine.order) ||
        (missionState(record) === "filed" &&
          missionState(mine) === "filed" &&
          Number.isSafeInteger(mine.playedOrder) &&
          record.playedOrder === mine.playedOrder))
  );
}

/**
 * What to tell the GC when the lead did not place a just-made mission that shares a code or place: `placed` is what
 * the placing run answered (null when the GC cancelled the wait for the lead) or `{ error }` when it failed. The
 * mission exists in both cases; the warning names it and the way to put it right. Nothing when it was placed.
 */
export function placingWarning(name, placed) {
  if (placed && !placed.error) return "";
  return loc`${name} was made, but it may share a code or a planned place with another mission. Give it a code of its own with Edit details… and drag its row into place.`;
}
