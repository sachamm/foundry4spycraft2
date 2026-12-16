/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The rules of the Campaign view's season dialogs (docs/design/gc-console.md 4.8, 6.1), as pure functions of plain
 * data: what "New season…" and "Edit season…" show, the season a saved form describes, a season row's menu and what
 * stands in the way of deleting one. The season operations themselves are in `missions/seasons.mjs`.
 */
import { countNoun, loc } from "../../../../../i18n.mjs";
import { qualityClash } from "../../../../../rules/gc/campaign.mjs";
import {
  EACH_MISSION_DATE,
  HISTORICAL,
  normalSeason,
  seasonFixedYear,
  seasonHasHistorical,
  sortedSeasons
} from "../../seasons.mjs";

const text = value => String(value ?? "").trim();
const year = value => {
  const number = text(value) === "" ? NaN : Number(value);
  return Number.isSafeInteger(number) && number >= 1 && number <= 9999 ? number : null;
};

/**
 * What the season dialog shows.
 * @param {object|null} season  the stored season, or null for a new one
 * @param {object} lists  `{ qualities: [{ id, name, page, summary }], maps: [{ id, name }] }`
 */
export function seasonFormModel(season, { qualities = [], maps = [] } = {}) {
  const now = normalSeason(season ?? {}),
    fixed = seasonFixedYear(now),
    ticked = new Set(now.qualities);
  return {
    isNew: !season,
    name: now.name ?? "",
    notes: now.notes ?? "",
    qualities: [...qualities]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(quality => ({
        id: quality.id,
        label: quality.page ? loc`${quality.name} (p.${quality.page})` : quality.name,
        hint: quality.summary ?? "",
        ticked: ticked.has(quality.id),
        historical: quality.id === HISTORICAL
      })),
    historical: seasonHasHistorical(now),
    fixedYear: fixed ?? "",
    yearFixed: fixed !== null,
    yearDates: fixed === null,
    flashback: now.playedAsFlashback === true,
    maps: [
      { value: "", label: loc`None`, selected: !now.introMapId },
      ...[...maps]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(map => ({ value: map.id, label: map.name, selected: map.id === now.introMapId })),
      // A map this world no longer lists stays chosen until the GC picks another.
      ...(now.introMapId && !maps.some(map => map.id === now.introMapId)
        ? [{ value: now.introMapId, label: loc`Unknown map`, selected: true }]
        : [])
    ]
  };
}

/**
 * The season a saved form describes, for `createSeason` (whole) or `updateSeason` (as `changes`). `values` are the
 * form's flat values: `name`, `notes`, `quality.<id>` ticks, `yearMode` ("fixed" | "dates"), `fixedYear`,
 * `flashback`, `introMapId`.
 */
export function seasonOfForm(values = {}) {
  const qualities = Object.keys(values)
      .filter(key => key.startsWith("quality.") && values[key] === true)
      .map(key => key.slice(8)),
    historical = qualities.includes(HISTORICAL),
    fixed = historical && values.yearMode === "fixed" ? year(values.fixedYear) : null;
  return {
    name: text(values.name),
    qualities,
    // A Historical season with no fixed year follows each mission's date (p.407).
    historicalYear: historical ? (fixed ?? EACH_MISSION_DATE) : null,
    playedAsFlashback: fixed !== null && values.flashback === true,
    introMapId: text(values.introMapId) || null,
    notes: text(values.notes)
  };
}

/** A stored season as the form's flat values, so an edit can be told apart from what the form opened with. */
export function seasonFormValues(season) {
  const now = normalSeason(season ?? {}),
    fixed = seasonFixedYear(now),
    values = {
      name: now.name ?? "",
      notes: now.notes ?? "",
      yearMode: fixed === null ? "dates" : "fixed",
      fixedYear: fixed ?? "",
      flashback: now.playedAsFlashback === true,
      introMapId: now.introMapId ?? ""
    };
  for (const id of now.qualities ?? []) values[`quality.${id}`] = true;
  return values;
}

/** The fields of `after` that differ from `before` (both from `seasonOfForm`); qualities compare as a set. */
export function seasonEdits(before, after) {
  const key = value => (Array.isArray(value) ? JSON.stringify([...value].sort()) : JSON.stringify(value ?? null));
  return Object.fromEntries(Object.entries(after).filter(([name, value]) => key(value) !== key(before[name])));
}

/** Why a typed season cannot be saved, or "". The operation checks the rest (unknown and clashing qualities). */
export function seasonFormRefusal(values = {}) {
  if (!text(values.name)) return loc`Give the season a name.`;
  const ticked = values[`quality.${HISTORICAL}`] === true;
  if (ticked && values.yearMode === "fixed" && year(values.fixedYear) === null)
    return loc`Give the Historical year as a whole year, such as 1962, or choose each mission's date (p.407).`;
  // The season operation refuses the same pair; asking here keeps the dialog and what was typed.
  return qualityClash(seasonOfForm(values).qualities);
}

/** A season row's menu. */
export function seasonMenu(row) {
  const items = [{ id: "edit", label: loc`Edit season…` }];
  if (!row.inForce) items.push({ id: "switch", label: loc`Put in force…` });
  items.push({ id: "delete", label: loc`Delete…`, danger: true });
  return items;
}

/**
 * What stands between a season and its deletion (4.8): the one in force and the last one stay; one that missions use
 * is deleted once they move to another season.
 * @returns {{ refusal: string, missions: number, moveTo: {value: string, label: string}[], moveLine: string }}
 */
export function seasonDeletion(id, { seasons = {}, campaign = {}, missions = [] } = {}) {
  const all = sortedSeasons(seasons),
    season = all.find(entry => entry.id === id),
    used = missions.filter(mission => mission.record?.seasonId === id).length;
  if (!season) return { refusal: loc`That season is no longer in this world.`, missions: 0, moveTo: [], moveLine: "" };
  let refusal = "";
  if (campaign?.seasonId === id)
    refusal = loc`${season.name} is the season in force. Put another season in force first.`;
  else if (all.length < 2) refusal = loc`${season.name} is the only season. Every mission has one.`;
  return {
    refusal,
    missions: used,
    moveTo: all.filter(entry => entry.id !== id).map(entry => ({ value: entry.id, label: entry.name })),
    moveLine: used ? loc`Move its ${used} ${countNoun(used, loc`mission`, loc`missions`)} to` : ""
  };
}
