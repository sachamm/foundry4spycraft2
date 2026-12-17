/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The rules of Mission details (docs/design/gc-console.md 6.2), as pure functions of plain data: what the dialog
 * shows for a mission in each state, what a saved form changes, and the operation that writes it. Nothing is locked
 * (the owner's ruling): the lines warn. `mission-details-dialog.mjs` shows the dialog.
 *
 * Operation `updateMissionDetails` `{ journalId, changes }`, with `changes` any of `name`, `code`, `seasonId`,
 * `date`, `ownYear`, `caliber`, `team`, `threatAdjust`, `threatOverride`, `published`, and for a mission in play
 * `threatLevel` (fixed at Start; the GC may set it to any value 1 to 20, plan 19.1). Nothing a rule prefers is refused:
 * a dated season with no date only warns (Sacha, 2026-12-16).
 *
 * Operation `setStateByHand` `{ journalId, state, restore? }` (plan 19.1): mark a mission that is not in the setting
 * as filed, or make it Planned again. It changes nothing on agents. To Planned clears its results as `copyReset`
 * does; the answer's `result.undo` puts the record back as it was.
 */
import { countNoun, loc } from "../../../../../i18n.mjs";
import { Refusal } from "../../../../../error-notices.mjs";
import { GC_DATA } from "../../../../../rules/gc-tables.mjs";
import { copyReset, lastOrder, uniqueCode } from "../../copies.mjs";
import { storedDate } from "../../dates.mjs";
import { missionState, stateFields } from "../../record.mjs";
import { tidyMissionForm } from "./new-mission.mjs";

const M = GC_DATA.core.mission;
const text = value => String(value ?? "").trim();
const whole = (value, min, max) => {
  const number = typeof value === "string" && value.trim() === "" ? NaN : Number(value);
  return value !== null && Number.isSafeInteger(number) && number >= min && number <= max ? number : null;
};
const stateWord = state => (state === "filed" ? loc`Filed` : loc`Planned`);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
export const DETAIL_KEYS = Object.freeze([
  "name",
  "code",
  "seasonId",
  "date",
  "ownYear",
  "caliber",
  "team",
  "threatAdjust",
  "threatOverride",
  "published",
  "threatLevel"
]);
export const DETAIL_FIELDS = Object.freeze(["name", "code", "season", "date", "caliber", "team", "threat"]);

/** A mission's own values, as the form starts with them. */
export function detailsValues(record = {}, name = record.name) {
  return {
    name: text(name),
    code: text(record.code),
    seasonId: record.seasonId ?? null,
    date: storedDate(record.date),
    ownYear: whole(record.ownYear, 1, 9999),
    caliber: whole(record.caliber, 1, 5) ?? 1,
    team: [...(record.team ?? [])],
    threatAdjust: whole(record.threatAdjust, -M.threatLevel.maxAdjust, M.threatLevel.maxAdjust) ?? 0,
    threatOverride: whole(record.threatOverride, 1, 20),
    published: record.published === true,
    threatLevel: whole(record.threatLevel, 1, 20)
  };
}

/** The lines the dialog adds for a mission's state (6.2's table): what an edit does and does not change. */
export function detailsNotes(record = {}, { seasonInForce = null, isSetting = false, owing = [], name = null } = {}) {
  const state = missionState(record),
    playing = state === "active" || state === "ended";
  return {
    state,
    lines:
      state === "filed"
        ? [loc`Filed. Changes here do not change XP or standing already paid.`]
        : playing
          ? [loc`This mission is in play: changes here change the mission being played.`]
          : [],
    seasonLine: playing
      ? seasonInForce
        ? loc`The season in force (${seasonInForce}) does not change; use Switch… in Prep.`
        : loc`The season in force does not change; use Switch… in Prep.`
      : "",
    playLine: playing ? loc`GC dice at the next Begin session and who settles follow the team and Caliber.` : "",
    threatFixed: playing
      ? Number.isSafeInteger(record.threatLevel)
        ? loc`Fixed at Start from the team. Type another to set it by hand; Recalculate Threat Level in Prep sets it again from the team.`
        : loc`Fixed at Start. Type one to set it by hand.`
      : "",
    threatLevel: whole(record.threatLevel, 1, 20) ?? "",
    // Start, End, Resume and File move the mission in play; this is only for the others (plan 19.1).
    // A Filed mission someone still owes for stays filed until they settle or are waived (19.1, 6.5).
    stateOptions:
      !isSetting && (state === "planned" || (state === "filed" && Array.isArray(owing) && !owing.length))
        ? [
            { value: "planned", label: loc`Planned`, selected: state === "planned" },
            { value: "filed", label: loc`Filed`, selected: state === "filed" }
          ]
        : null,
    stateLine:
      isSetting || playing
        ? loc`State: use End or Resume for the mission in play.`
        : state === "filed" && !Array.isArray(owing)
          ? UNKNOWN_OWING
          : state === "filed" && owing.length
            ? owingLine(owing, name ?? record.name)
            : ""
  };
}

/** Said when the agents' rewards could not be read, so nobody can tell who has settled. */
export const UNKNOWN_OWING = loc`Who has settled this mission could not be read, so it stays filed for now.`;

/**
 * The order a saved Mission details form is written in: back to Planned first, checked against the team as filed,
 * then the edited fields, so a team change never makes the old mission owed or blocks its own reset.
 */
export function detailsSteps(changes = {}, fromState, toState) {
  const state = toState && toState !== fromState && ["planned", "filed"].includes(toState) ? toState : null,
    details = Object.keys(changes).length > 0;
  return [
    ...(state === "planned" ? ["state"] : []),
    ...(details ? ["details"] : []),
    ...(state === "filed" ? ["state"] : [])
  ];
}

/** Why a Filed mission cannot go back to Planned yet: who has still to settle it. */
export function owingLine(owing, name) {
  return loc`${owing.join(", ")} ${countNoun(owing.length, loc`has`, loc`have`)} not settled ${name || loc`this mission`}: settle or answer Won't settle first.`;
}

/** A form as the dialog hands it back, tidied; the fields New mission lacks are read here. */
export function tidyDetailsForm(form = {}) {
  const { copyFrom: _copyFrom, mapsFolder: _mapsFolder, notes: _notes, ...tidy } = tidyMissionForm(form);
  return {
    ...tidy,
    ownYear: whole(form.ownYear, 1, 9999),
    threatOverride: whole(form.threatOverride, 1, 20),
    published: form.published === true,
    threatLevel: whole(form.threatLevel, 1, 20)
  };
}

/**
 * What a saved form changes against the mission's own values: only the keys that differ; {} when nothing does.
 * `shownAgents` (ids the form had a box for) keeps team members it could not show.
 */
export function detailsChanges(record, name, form, { shownAgents = null } = {}) {
  const before = detailsValues(record, name),
    after = tidyDetailsForm(form),
    fixed = ["active", "ended"].includes(missionState(record ?? {}));
  // The form has no hour field: a stored hour stays with the date the GC kept or retyped.
  if (Number.isSafeInteger(before.date?.hour) && after.date)
    after.date = storedDate({ ...after.date, hour: before.date.hour }) ?? after.date;
  // Team members the form had no box for (an agent deleted or not in this world) stay on the team.
  if (shownAgents) {
    after.team = [...after.team, ...before.team.filter(id => !shownAgents.has(id) && !after.team.includes(id))];
    // The same members in another order are no change: the stored order stands.
    if (after.team.length === before.team.length && after.team.every(id => before.team.includes(id)))
      after.team = before.team;
  }
  const changes = {};
  for (const key of DETAIL_KEYS) {
    if (fixed ? key === "threatAdjust" || key === "threatOverride" : key === "threatLevel") continue;
    // An emptied Threat Level field keeps the one Start fixed.
    if (key === "threatLevel" && after[key] === null) continue;
    if (!same(before[key], after[key])) changes[key] = after[key];
  }
  return changes;
}

/** `updateMissionDetails`: check each change and write the record's fields; the name goes to the journal too. */
export function updateMissionDetails(current, { journalId, changes = {} } = {}) {
  const record = current.record;
  if (!record) throw new Refusal(loc`That mission's journal is gone.`);
  const unknown = Object.keys(changes).filter(key => !DETAIL_KEYS.includes(key));
  if (unknown.length) throw new TypeError(`updateMissionDetails: unknown keys ${unknown.join(", ")}.`);
  const id = journalId ?? current.journalId,
    state = missionState(record),
    patch = {},
    out = {};
  if ("name" in changes) {
    const name = text(changes.name);
    if (!name) throw new Refusal(loc`A mission needs a name.`);
    out.name = name;
  }
  if ("code" in changes) {
    const others = (current.journals ?? []).filter(journal => journal.id !== id).map(journal => journal.record?.code);
    patch.code = uniqueCode(text(changes.code).slice(0, 6), others);
  }
  if ("seasonId" in changes) {
    patch.seasonId = text(changes.seasonId) || null;
    // A season another GC deleted while the dialog was open is refused; an unchanged imported one never reaches here.
    if (patch.seasonId && patch.seasonId !== record.seasonId && !current.seasons?.[patch.seasonId])
      throw new Refusal(loc`That season was deleted while the dialog was open. Pick another.`);
  }
  if ("date" in changes) patch.date = storedDate(changes.date);
  if ("ownYear" in changes) patch.ownYear = whole(changes.ownYear, 1, 9999);
  if ("caliber" in changes) {
    patch.caliber = whole(changes.caliber, 1, 5);
    if (patch.caliber === null) throw new Refusal(loc`Caliber runs from I to V.`);
  }
  if ("team" in changes) patch.team = [...new Set((changes.team ?? []).map(text).filter(Boolean))];
  if ("published" in changes) patch.published = changes.published === true;
  if (state === "planned" || state === "filed") {
    if ("threatAdjust" in changes)
      patch.threatAdjust = whole(changes.threatAdjust, -M.threatLevel.maxAdjust, M.threatLevel.maxAdjust) ?? 0;
    if ("threatOverride" in changes) patch.threatOverride = whole(changes.threatOverride, 1, 20);
  } else if ("threatLevel" in changes) {
    const level = whole(changes.threatLevel, 1, 20);
    if (level !== null) patch.threatLevel = level;
  }
  return { ...out, ...(Object.keys(patch).length ? { record: patch } : {}), result: { changed: Object.keys(changes) } };
}

/** A whole-record replacement as a top-level patch: every key of `next`, and the keys only `before` has removed. */
const replaceWith = (before, next) => {
  const patch = { ...next };
  for (const key of Object.keys(before ?? {})) if (!(key in next)) patch[key] = undefined;
  return patch;
};

/**
 * `setStateByHand`: Planned to Filed or back, for a mission that is not in the setting (plan 19.1). Filed takes the
 * next place in played order and no `periodKey`, so nobody is asked to settle it. Planned clears its results as a
 * copy does, keeps its code, maps folder and record id, and goes last in planned order. With `restore` (the Undo),
 * the record is put back as given, so edits made after the step are taken back with it; refused when the mission is
 * already in that state (taken back twice, or set by hand again meanwhile), or Filed with a `periodKey` (played and
 * filed since; filing by hand clears it). A played or planned place another mission took meanwhile is not shared:
 * the mission comes back last.
 */
export function setStateByHand(current, { journalId, state, restore = null } = {}) {
  const record = current.record;
  if (!record) throw new Refusal(loc`That mission's journal is gone.`);
  const id = journalId ?? current.journalId;
  if (!id || current.setting?.missionId === id) throw new Refusal(loc`This is the mission in play: use End or Resume.`);
  const from = missionState(record),
    name = (current.journals ?? []).find(journal => journal.id === id)?.name ?? record.name ?? loc`That mission`;
  if (!["planned", "filed"].includes(from))
    throw new Refusal(loc`Only a Planned or Filed mission can be changed here.`);
  if (restore) {
    if (missionState(restore) !== state) throw new TypeError("setStateByHand: restore does not have that state.");
    // Another GC took it back already, or set it by hand themselves: the Undo would overwrite their step.
    if (from === state) throw new Refusal(loc`${name} is already ${stateWord(state)}.`);
    // Filing by hand clears `periodKey`; a Filed record that has one was played and filed since, so an old Undo
    // would wipe those results (and skip the rewards check Make Planned again asks first).
    if (from === "filed" && record.periodKey)
      throw new Refusal(loc`${name} was played and filed since. Its old Undo would clear those results.`);
    // A place another mission took meanwhile is not shared: the mission comes back last instead (as Restore does).
    const live = (current.journals ?? []).filter(journal => journal.id !== id && !journal.deleted && journal.record);
    const back = { ...restore };
    if (state === "filed") {
      // Every held place counts, in play too: Start gives a mission its played place and File keeps it.
      const taken = [
        ...live.map(journal => journal.record.playedOrder),
        current.setting?.missionId !== id ? current.inPlayRecord?.playedOrder : null
      ]
        .map(Number)
        .filter(place => Number.isFinite(place) && place > 0);
      if (taken.includes(Number(back.playedOrder))) back.playedOrder = Math.max(0, ...taken) + 1;
    } else {
      const planned = live.map(journal => journal.record).filter(other => missionState(other) === "planned");
      if (planned.some(other => other.order === back.order)) back.order = lastOrder(planned);
    }
    return { record: replaceWith(record, back), result: { state } };
  }
  if (state === from) return { result: { state, unchanged: true } };
  const others = (current.journals ?? []).filter(journal => journal.id !== id && !journal.deleted);
  const undo = {
    label: state === "filed" ? loc`${name} marked as filed by hand` : loc`${name} made Planned again`,
    op: "setStateByHand",
    args: { journalId: id, state: from, restore: record }
  };
  if (state === "filed") {
    const played = Math.max(0, ...others.map(journal => Number(journal.record?.playedOrder) || 0));
    return {
      record: { ...stateFields("filed"), playedOrder: Number(record.playedOrder) || played + 1, periodKey: null },
      result: { state, undo }
    };
  }
  if (state !== "planned") throw new RangeError(`setStateByHand: unknown state ${state}`);
  const planned = others.map(journal => journal.record).filter(other => other && missionState(other) === "planned");
  const next = copyReset(record, {
    keepFolder: true,
    codes: others.map(journal => journal.record?.code),
    order: lastOrder(planned),
    recordId: record.recordId ?? null,
    name: record.name
  });
  return { record: replaceWith(record, next), result: { state, undo } };
}

export const DETAILS_OPS = Object.freeze({
  updateMissionDetails: { writes: ["mission", "journal"], apply: updateMissionDetails },
  setStateByHand: { writes: ["mission", "journal"], apply: setStateByHand }
});
