/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Played order and dates… (docs/design/gc-console.md 6.1, 11.3), as pure functions of plain data: the old missions
 * the migration filed (`legacy: true`) in one list, in played order, each with its season, year, month and team, so
 * the GC can put them in the order they were played and date them. The dialog is played-order-dialog.mjs.
 *
 * Operation `setPlayedOrder` `{ rows: [{ journalId, seasonId, date, team, shown?, was? }], opened? }`: the rows in
 * their new order (`opened`: the ids in the order the dialog showed them). The old missions get played numbers 1..N in that order, with the season, date and team given (`shown`: the
 * agents the row had a box for; `was`: the values it opened with, so untouched fields are not written); every other
 * mission with a played number keeps its order after them (N+1, N+2, …). One operation, so numbers never collide.
 */
import { loc } from "../../../../../i18n.mjs";
import { Refusal } from "../../../../../error-notices.mjs";
import { storedDate } from "../../dates.mjs";
import { missionState } from "../../record.mjs";

const whole = (value, min, max) => {
  const number = typeof value === "string" && value.trim() === "" ? NaN : Number(value);
  return value !== null && Number.isSafeInteger(number) && number >= min && number <= max ? number : null;
};
const byPlayed = (a, b) => (Number(a.record?.playedOrder) || 0) - (Number(b.record?.playedOrder) || 0);

/** The old filed missions, in played order: `[{ id, name, seasonId, year, month, team }]`. */
export function legacyRows(missions = []) {
  return missions
    .filter(mission => !mission.deleted && mission.record?.legacy === true && missionState(mission.record) === "filed")
    .sort(byPlayed)
    .map(mission => ({
      id: mission.id,
      name: mission.name,
      seasonId: mission.record.seasonId ?? null,
      year: whole(mission.record.date?.year, 1, 9999),
      month: whole(mission.record.date?.month, 1, 12),
      team: [...(mission.record.team ?? [])]
    }));
}

/**
 * "Order by the dates given": the dated rows sorted by year, then month (a year alone first), in the places dated
 * rows held; undated rows keep their places. Stable, so rows with one date keep their order.
 */
export function orderByDates(rows = []) {
  const dated = rows.filter(row => row.year !== null && row.year !== undefined),
    sorted = [...dated].sort((a, b) => a.year - b.year || (a.month ?? 0) - (b.month ?? 0));
  let next = 0;
  return rows.map(row => (row.year !== null && row.year !== undefined ? sorted[next++] : row));
}

/** `setPlayedOrder`: see the header. */
export function setPlayedOrder(current, { rows: given = [], opened = null } = {}) {
  let rows = given;
  const journals = current.journals ?? [],
    byId = new Map(journals.map(journal => [journal.id, journal])),
    legacy = journals.filter(
      journal => !journal.deleted && journal.record?.legacy === true && missionState(journal.record) === "filed"
    );
  const ids = rows.map(row => row.journalId);
  if (new Set(ids).size !== ids.length) throw new TypeError("setPlayedOrder: a mission is listed twice.");
  for (const id of ids)
    if (!legacy.some(journal => journal.id === id))
      throw new Refusal(loc`An old mission in the list changed meanwhile. Open Played order and dates again.`);
  // `opened`: the ids in the order the dialog showed. Another GC may have reordered, restored or filed an old mission
  // meanwhile: when this GC kept the order, the current order stands whole (only this GC's field edits apply); when
  // this GC reordered too, nothing is written.
  if (Array.isArray(opened)) {
    const now = [...legacy].sort(byPlayed).map(journal => journal.id);
    const same = (a, b) => a.length === b.length && a.every((id, at) => id === b[at]);
    if (!same(now, opened)) {
      if (!same(ids, opened))
        throw new Refusal(loc`Another GC changed the played order while the dialog was open. Open it again.`);
      const byRow = new Map(rows.map(row => [row.journalId, row]));
      rows = now.map(id => byRow.get(id) ?? { journalId: id, keep: true });
      ids.splice(0, ids.length, ...now);
    }
  }
  // Another GC may have filed or migrated an old mission since the dialog opened: it keeps its place after the list.
  const missing = legacy.filter(journal => !ids.includes(journal.id)).sort(byPlayed);
  // Everyone else with a played number keeps their order after them, deleted missions too, so one restored later
  // never shares a played number with another.
  const others = journals
    .filter(
      journal =>
        journal.record &&
        !ids.includes(journal.id) &&
        !missing.includes(journal) &&
        Number(journal.record.playedOrder) > 0
    )
    .sort(byPlayed);
  const changes = {};
  let number = 0;
  for (const row of rows) {
    const record = byId.get(row.journalId).record,
      patch = {};
    number += 1;
    if (record.playedOrder !== number) patch.playedOrder = number;
    if (row.keep) {
      // An old mission the dialog did not list: it keeps its fields and only takes its place.
      if (Object.keys(patch).length) changes[row.journalId] = { record: patch };
      continue;
    }
    // `row.was` holds the values the dialog opened with: a field the GC left as it was is not written, so another
    // GC's edit made meanwhile stands; a field both changed is refused rather than overwritten.
    const was = row.was ?? null,
      name = byId.get(row.journalId).name ?? row.journalId;
    const clash = () =>
      new Refusal(loc`${name} was changed while the dialog was open. Open Played order and dates again.`);
    const seasonId = typeof row.seasonId === "string" && row.seasonId ? row.seasonId : null;
    if (!(was && (was.seasonId ?? null) === seasonId) && (record.seasonId ?? null) !== seasonId) {
      if (was && (record.seasonId ?? null) !== (was.seasonId ?? null)) throw clash();
      // A season deleted while the dialog was open has had its missions moved: never write its id back.
      if (seasonId && !current.seasons?.[seasonId])
        throw new Refusal(
          loc`A season in the list was deleted while the dialog was open. Open Played order and dates again.`
        );
      patch.seasonId = seasonId;
    }
    // The dialog edits year and month only: a stored day and hour stay unless the year or month changed.
    const before = storedDate(record.date) ?? null,
      year = whole(row.date?.year, 1, 9999),
      month = whole(row.date?.month, 1, 12);
    const opening = was ? (storedDate(was.date) ?? null) : null,
      left = was && (opening?.year ?? null) === year && (opening?.month ?? null) === month;
    if (!left && ((before?.year ?? null) !== year || (before?.month ?? null) !== month)) {
      // The whole stored date (day and hour too) must be as the dialog opened it.
      if (was && JSON.stringify(before) !== JSON.stringify(opening)) throw clash();
      patch.date = storedDate({ year, month }) ?? null;
    }
    const stored = record.team ?? [],
      shown = Array.isArray(row.shown) ? new Set(row.shown.map(String)) : null,
      ticked = [...new Set((row.team ?? []).map(String).filter(Boolean))];
    // Members the row had no box for stay; the same members in another order are no change.
    const withHidden = base =>
      shown ? [...ticked, ...base.filter(id => !shown.has(id) && !ticked.includes(id))] : ticked;
    const same = (a, b) => a.length === b.length && a.every(id => b.includes(id));
    if (!(was && same(withHidden(was.team ?? []), was.team ?? []))) {
      const team = withHidden(stored);
      if (!same(team, stored)) {
        if (was && !same(stored, was.team ?? [])) throw clash();
        patch.team = team;
      }
    }
    if (Object.keys(patch).length) changes[row.journalId] = { record: patch };
  }
  for (const journal of [...missing, ...others]) {
    number += 1;
    if (journal.record.playedOrder !== number) changes[journal.id] = { record: { playedOrder: number } };
  }
  return { journals: changes, result: { renumbered: Object.keys(changes).length } };
}

export const PLAYED_ORDER_OPS = Object.freeze({
  setPlayedOrder: { writes: ["journal"], apply: setPlayedOrder }
});
