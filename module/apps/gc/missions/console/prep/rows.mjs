/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Adding the mission's rows from the story scene editor (docs/design/gc-console.md, 6.4): an objective or an
 * antagonist is added to the mission and listed in the story scene it was added from, in one operation. Pure, as
 * plan.mjs is; `prep.mjs` registers `ROW_OPS` with the write path.
 *
 *   addObjective   { id, name, grade?, critical?, secondary?, sceneId? }
 *   addAntagonist  { id, name, uuid?, typeKey?, actorName?, xp?, type?, full?, sceneId?, place? }
 *                  An NPC already among the antagonists (the same `uuid`) is not added twice: its row is listed.
 *
 * And the rows as Prep's own sections change them (6.3):
 *
 *   updateObjective    { id, changes }   name, grade, critical, secondary
 *   updateAntagonist   { id, changes }   name, xp, type (standard or special), full; uuid, typeKey, actorName
 *   addComplication    { kind, key, ... }  quality { quality }, security { id, name, pr, xp, count }, gear { id,
 *                      names? }, exposure { id }, bundle { name, caliber, count }, other { name, xp }
 *   updateComplication { key, changes }  name, xp of an "other" complication
 *   removeRow          { list, key }     refused once the row has a result; result { list, key, row, at, listings }
 *   restoreRow         { list, row, at, listings }   the Undo of a removal
 */
import { loc } from "../../../../../i18n.mjs";
import { Refusal } from "../../../../../error-notices.mjs";
import { ROW_RESULT_KEYS } from "../../copies.mjs";
import { rowKey, rowState } from "../../counts.mjs";
import { PLAN_OPS } from "./plan.mjs";

const WRITES = ["mission", "journal"];
export const NAME_MAX = 120;

const recordOf = current => {
  if (!current?.record) throw new Refusal(loc`That mission's journal is gone.`);
  return current.record;
};
const idOf = value => {
  const id = String(value ?? "");
  if (!id || id.includes(".")) throw new TypeError("A mission row needs an id without a dot.");
  return id;
};
const nameOf = value =>
  String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, NAME_MAX);
/** The rules' highest objective grade (p.431). A higher one is the GC's to set: it warns, never refuses (19.1). */
export const GRADE_MAX = 5;
const gradeOf = value => {
  const grade = Math.trunc(Number(value));
  return Number.isSafeInteger(grade) && grade >= 1 ? grade : 1;
};

/**
 * An objective typed as one line (6.4): an optional grade 1 to 5 first, then the name, and a closing "!" for a
 * critical one, as in "3 Steal the plans !". A line with no grade is grade 1; an empty line is null. A leading number
 * above 5 is part of the name ("7 safes to crack"); a grade above the rules' is set in Edit.
 */
export function parseObjectiveLine(text) {
  const line = String(text ?? "")
    .trim()
    .replace(/^[-*•]\s*/, "");
  const critical = /\s*!$/.test(line);
  let rest = line.replace(/\s*!$/, "").trim();
  const graded = /^([1-5])(?:\s*[:.)-])?\s+(.+)$/.exec(rest);
  // A grade with no name is not an objective.
  if (/^[1-5]\s*[:.)-]?$/.test(rest)) return null;
  if (graded) rest = graded[2].trim();
  return rest ? { name: nameOf(rest), grade: graded ? Number(graded[1]) : 1, critical } : null;
}

/**
 * An antagonist or a complication typed as one line (v18 19.2): the name, then its XP as the last word, as in
 * "Dock guard 120", "Alarm grid -25" or "Vault 1,000"; "XP" after the number is allowed. No number: `xp` is null. Empty: null.
 */
export function parseNamedXpLine(text) {
  const line = String(text ?? "")
    .trim()
    .replace(/^[-*•]\s*/, "");
  // "1,000" as the console writes XP, or plain digits; six digits at most either way.
  const priced = /^(.*?)\s+([+\-−]?(?:[1-9]\d{0,2},\d{3}|\d{1,6}))\s*(?:xp)?$/i.exec(line);
  const name = nameOf(priced ? priced[1] : line);
  if (!name) return null;
  return { name, xp: priced ? Number(priced[2].replace("−", "-").replaceAll(",", "")) : null };
}

/**
 * What a quick-add line of Prep's Objectives, Antagonists or Complications adds (v18 19.2): the operation, its
 * arguments and the name to announce, or null for an empty line. An antagonist needs no NPC actor (it is a standard
 * type with the XP typed, linked to an actor later if ever); a complication is an "other" one. M's Play line uses the
 * same operations with `sceneId`.
 */
export function quickRowArgs(list, text, id) {
  if (list === "objectives") {
    const objective = parseObjectiveLine(text);
    return objective
      ? {
          op: "addObjective",
          args: { id, name: objective.name, grade: objective.grade, critical: objective.critical },
          name: objective.name
        }
      : null;
  }
  const line = parseNamedXpLine(text);
  if (!line) return null;
  if (list === "antagonists")
    return {
      op: "addAntagonist",
      args: { id, name: line.name, xp: Math.max(0, line.xp ?? 0), type: "standard" },
      name: line.name,
      noXp: line.xp === null
    };
  if (list === "complications")
    return {
      op: "addComplication",
      args: { kind: "other", key: id, name: line.name, xp: line.xp ?? 0 },
      name: line.name,
      noXp: line.xp === null
    };
  throw new RangeError(`No quick-add line for "${list}".`);
}

/** List a row just added in the story scene it was added from, with the same rules as any listing (plan.mjs). */
function listed(current, record, sceneId, list, key, extra = {}) {
  if (!sceneId) return record;
  const changes = PLAN_OPS.listInStoryScene.apply({ ...current, record }, { id: sceneId, list, key, ...extra });
  return { ...record, ...changes.record };
}

function addObjective(current, { id, name, grade = 1, critical = false, secondary = false, sceneId = null } = {}) {
  const record = recordOf(current),
    key = idOf(id),
    label = nameOf(name);
  if (!label) throw new Refusal(loc`Name the objective.`);
  if ((record.objectives ?? []).some(entry => entry.id === key))
    throw new Refusal(loc`That objective is already in the mission.`);
  const objective = {
    id: key,
    name: label,
    grade: gradeOf(grade),
    critical: !!critical,
    secondary: !!secondary,
    complete: false,
    scenes: 1
  };
  const next = listed(
    current,
    { ...record, objectives: [...(record.objectives ?? []), objective] },
    sceneId,
    "objectives",
    key
  );
  return {
    record: { objectives: next.objectives, ...(sceneId ? { storyScenes: next.storyScenes } : {}) },
    result: { id: key, name: label }
  };
}

function addAntagonist(
  current,
  {
    id,
    name,
    uuid = null,
    typeKey = null,
    actorName = null,
    xp = 0,
    type = "standard",
    full = false,
    sceneId = null,
    place
  } = {}
) {
  const record = recordOf(current),
    before = record.antagonists ?? [],
    // The same actor, or a world copy of the compendium NPC a row was added from (its typeKey is that row's uuid).
    // Either may come first; a token's own actor stays its own row.
    sameType = entry =>
      !!typeKey && (entry.uuid === typeKey || (entry.typeKey === typeKey && !String(entry.uuid).includes(".Token."))),
    known = uuid
      ? (before.find(entry => entry.uuid === uuid) ??
        (String(uuid).includes(".Token.") ? null : before.find(sameType)) ??
        null)
      : null,
    key = known ? rowKey(known) : idOf(id);
  let antagonists = before;
  // Found through its type, a world copy's row takes the actor picked now (the copy it had may be gone); the row's id
  // and what it recorded stay. A compendium row keeps its compendium uuid.
  // A row keyed by its uuid (an old row with no id) is not rebound: its key, listings and results would be lost.
  if (
    known &&
    uuid &&
    known.uuid !== uuid &&
    known.uuid &&
    !String(known.uuid).startsWith("Compendium.") &&
    key &&
    rowKey({ ...known, uuid }) === key
  )
    antagonists = before.map(entry => (entry === known ? { ...entry, uuid } : entry));
  if (!known) {
    const label = nameOf(name);
    if (!label) throw new Refusal(loc`Choose an NPC, or name the antagonist.`);
    if (before.some(entry => entry.id === key)) throw new Refusal(loc`That antagonist is already in the mission.`);
    const reward = Number(xp);
    antagonists = [
      ...before,
      {
        id: key,
        uuid: uuid || null,
        typeKey: typeKey || uuid || null,
        name: label,
        actorName: actorName || null,
        xp: Number.isFinite(reward) && reward >= 0 ? Math.trunc(reward) : 0,
        type: type === "special" ? "special" : "standard",
        full: !!full,
        scenes: 1,
        encountered: false
      }
    ];
  }
  const next = listed(current, { ...record, antagonists }, sceneId, "antagonists", key, { place });
  return {
    record: {
      ...(antagonists === before ? {} : { antagonists }),
      ...(sceneId ? { storyScenes: next.storyScenes } : {})
    },
    result: { id: key, name: known?.name ?? nameOf(name), reused: !!known }
  };
}

const wholeIn = (value, low, high, fallback) => {
  const number = Math.trunc(Number(value));
  // Above the highest is the highest (99 typed as 100 stays 99); anything else unreadable is the fallback.
  if (Number.isFinite(number) && number > high) return high;
  return number >= low && number <= high ? number : fallback;
};

const OBJECTIVE_FIELDS = {
  name: value => {
    const label = nameOf(value);
    if (!label) throw new Refusal(loc`Name the objective.`);
    return label;
  },
  grade: gradeOf,
  critical: value => !!value,
  secondary: value => !!value
};
const ANTAGONIST_FIELDS = {
  name: value => {
    const label = nameOf(value);
    if (!label) throw new Refusal(loc`Name the antagonist.`);
    return label;
  },
  xp: value => Math.max(0, finite(value)),
  type: value => (value === "special" ? "special" : "standard"),
  full: value => !!value,
  // Linking a row typed with no NPC actor to one (v18 19.2).
  uuid: value => (value ? String(value) : null),
  typeKey: value => (value ? String(value) : null),
  actorName: value => (value ? String(value) : null)
};

/** A whole number, 0 for anything else (an empty field, text, or a number too large to be finite). */
const finite = value => {
  const number = Math.trunc(Number(value));
  return Number.isFinite(number) ? number : 0;
};

/** Change the named fields of one row of a list; any other field is a programming error. */
function changed(record, list, key, changes, fields, gone) {
  const rows = record[list] ?? [];
  if (!rows.some(entry => rowKey(entry) === key)) throw new Refusal(gone);
  const patch = {};
  for (const [field, value] of Object.entries(changes ?? {})) {
    if (!Object.hasOwn(fields, field)) throw new RangeError(`A row of ${list} has no field "${field}" to change here.`);
    patch[field] = fields[field](value);
  }
  return {
    record: {
      [list]: rows.map(entry => {
        if (rowKey(entry) !== key) return entry;
        const next = { ...entry, ...patch };
        // A standard NPC is never a full special one. Made standard, it stops being full; asked to be full while it
        // is standard (another GC may have changed its type meanwhile), it is refused so the GC sees why.
        if (list === "antagonists" && next.type !== "special" && next.full) {
          if (patch.full === true) throw new Refusal(loc`A full NPC is a special one: ${next.name} is standard now.`);
          next.full = false;
        }
        return next;
      })
    }
  };
}

const updateObjective = (current, { id, changes } = {}) =>
  changed(
    recordOf(current),
    "objectives",
    String(id ?? ""),
    changes,
    OBJECTIVE_FIELDS,
    loc`That objective is no longer in the mission.`
  );

const updateAntagonist = (current, { id, changes } = {}) =>
  changed(
    recordOf(current),
    "antagonists",
    String(id ?? ""),
    changes,
    ANTAGONIST_FIELDS,
    loc`That NPC is no longer among the mission's antagonists.`
  );

const updateComplication = (current, { key, changes } = {}) =>
  changed(
    recordOf(current),
    "otherComplications",
    String(key ?? ""),
    changes,
    {
      name: value => {
        const label = nameOf(value);
        if (!label) throw new Refusal(loc`Name the complication.`);
        return label;
      },
      xp: value => finite(value)
    },
    loc`That complication is no longer in the mission.`
  );

/**
 * A complication as the dialog resolved it (the rules lookups are the dialog's: a device's XP at its Power Rating,
 * whether a campaign quality may be scripted).
 */
function addComplication(current, { kind, key, ...row } = {}) {
  const record = recordOf(current),
    list = name => record[name] ?? [];
  if (kind === "timelimit") {
    if (record.timeLimit) throw new Refusal(loc`This mission already has a time limit.`);
    return { record: { timeLimit: true }, result: { key: "timeLimit" } };
  }
  if (kind === "common") {
    const next = Math.min(1000, (Number(record.bundleCommonItems) || 0) + wholeIn(row.count, 1, 1000, 1));
    return { record: { bundleCommonItems: next }, result: { key: "bundleCommonItems" } };
  }
  const id = idOf(key),
    count = wholeIn(row.count, 1, 99, 1);
  switch (kind) {
    case "quality": {
      const quality = String(row.quality ?? "");
      if (!quality) throw new TypeError("A scripted campaign quality needs its id.");
      if (list("qualities").some(entry => entry.id === quality))
        throw new Refusal(loc`That campaign quality is already scripted into this mission.`);
      return {
        record: { qualities: [...list("qualities"), { id: quality, scripted: true }] },
        result: { key: quality }
      };
    }
    case "security": {
      const xp = Number(row.xp);
      if (!row.id || !Number.isFinite(xp)) throw new TypeError("A security device needs its id and XP.");
      const device = {
        key: id,
        id: String(row.id),
        name: nameOf(row.name) || String(row.id),
        xp: Math.max(0, Math.trunc(xp)),
        count
      };
      // An empty or missing Power Rating is left out, never stored as 0.
      const pr = row.pr === null || row.pr === undefined || row.pr === "" ? NaN : Number(row.pr);
      if (Number.isFinite(pr)) device.pr = Math.trunc(pr);
      return { record: { security: [...list("security"), device] }, result: { key: id } };
    }
    case "gear": {
      if (!row.id) throw new TypeError("A gear restriction needs its id.");
      const entry = { key: id, id: String(row.id), count: 1 };
      if (Array.isArray(row.names)) entry.names = row.names.map(nameOf).filter(Boolean).slice(0, 12);
      return { record: { gearRestrictions: [...list("gearRestrictions"), entry] }, result: { key: id } };
    }
    case "exposure": {
      if (!row.id) throw new TypeError("An exposure objective needs its id.");
      const exposure = String(row.id);
      // One of each: adding it again replaces it, unless the one there already has a result in play (kept, as a
      // removal keeps it).
      if (exposureKept(record, exposure))
        throw new Refusal(loc`That exposure objective already has a result in play: it stays as it is.`);
      return {
        record: { exposure: [...list("exposure").filter(entry => entry.id !== exposure), { key: id, id: exposure }] },
        result: { key: id }
      };
    }
    case "bundle":
      return {
        record: {
          bundle: [
            ...list("bundle"),
            { key: id, name: nameOf(row.name) || loc`Gear pick`, caliber: wholeIn(row.caliber, 1, 5, 1), count }
          ]
        },
        result: { key: id }
      };
    case "other": {
      const label = nameOf(row.name);
      if (!label) throw new Refusal(loc`Name the complication.`);
      return {
        record: {
          otherComplications: [...list("otherComplications"), { key: id, name: label, xp: finite(row.xp) }]
        },
        result: { key: id }
      };
    }
    default:
      throw new RangeError(`Unknown kind of complication: ${kind}`);
  }
}

/** The lists Prep's sections remove from, and the story-scene list that names their rows. */
const REMOVABLE = {
  objectives: "objectives",
  antagonists: "antagonists",
  security: "complications",
  otherComplications: "complications",
  scriptedEvents: "events",
  qualities: null,
  gearRestrictions: null,
  exposure: null,
  bundle: null,
  bundleCommonItems: null,
  timeLimit: null
};

/** Whether a row already has a result that XP is worked out from: it then stays in the mission. */
function hasResult(record, list, key, row) {
  // Any result play left on the row itself (the same keys a copy strips, copies.mjs), "ignored" included: an ignored
  // complication still earns half its XP (missionBaseXP), so it stays whether listed anywhere or mission-wide.
  if (row.counted || ROW_RESULT_KEYS.some(field => row[field])) return true;
  if (!REMOVABLE[list] || list === "scriptedEvents") return false;
  // A state pressed in a played story scene, or one a played story scene counts from its listing alone (a listed
  // complication counts there with nothing pressed, counts.mjs `rowState`, which reads a pressed state first).
  const kind = { objectives: "objective", antagonists: "antagonist" }[list] ?? "complication";
  return Object.entries(record.storyScenes ?? {}).some(([id, scene]) => {
    if (!scene?.played) return false;
    // What was pressed there, else what its listing counts there; "not here" and "not faced" count nothing.
    const state = rowState(record, { ...scene, id }, kind, key);
    return !!state && !NO_RESULT.includes(state);
  });
}

/** Whether the mission's exposure objective of this kind already has a result in play, so adding it again is refused. */
export function exposureKept(record, id) {
  const there = (record?.exposure ?? []).find(entry => entry.id === id);
  return !!there && hasResult(record, "exposure", rowKey(there), there);
}

/** The start states that count nothing: a row listed but not there, or an NPC not faced. */
const NO_RESULT = ["nothere", "notfaced"];

function removeRow(current, { list, key } = {}) {
  const record = recordOf(current);
  if (!Object.hasOwn(REMOVABLE, list)) throw new RangeError(`Rows are not removed from "${list}" here.`);
  if (list === "timeLimit") {
    if (!record.timeLimit) throw new Refusal(loc`That row is no longer in the mission.`);
    if (record.timeLimit?.ignored === true)
      throw new Refusal(loc`Time limit already has a result in play: it stays, so the XP it counts toward is kept.`);
    return {
      record: { timeLimit: false },
      result: {
        list: "timeLimit",
        key: "timeLimit",
        row: { value: record.timeLimit },
        at: null,
        listings: {},
        listingAt: {}
      }
    };
  }
  if (list === "bundleCommonItems") {
    if (!(Number(record.bundleCommonItems) > 0)) throw new Refusal(loc`That row is no longer in the mission.`);
    return {
      record: { bundleCommonItems: 0 },
      result: {
        list: "bundleCommonItems",
        key: "bundleCommonItems",
        row: { count: Math.trunc(Number(record.bundleCommonItems)) },
        at: null,
        listings: {},
        listingAt: {}
      }
    };
  }
  const rows = record[list] ?? [],
    entry = String(key ?? ""),
    at = rows.findIndex(candidate => rowKey(candidate) === entry);
  if (at < 0) throw new Refusal(loc`That row is no longer in the mission.`);
  const row = rows[at];
  if (hasResult(record, list, entry, row))
    throw new Refusal(
      loc`${row.name || loc`This row`} already has a result in play: it stays, so the XP it counts toward is kept.`
    );
  const inScene = REMOVABLE[list],
    listings = {},
    // Where each listing stood in its story scene's list, so Undo puts it back in its place.
    listingAt = {},
    patch = { [list]: rows.filter((candidate, index) => index !== at) };
  if (inScene) {
    const scenes = {};
    for (const [id, scene] of Object.entries(record.storyScenes ?? {})) {
      const before = scene[inScene] ?? [],
        listing = before.find(other => (inScene === "antagonists" ? other?.key : other) === entry);
      if (listing === undefined) {
        scenes[id] = scene;
        continue;
      }
      listings[id] = listing;
      listingAt[id] = before.indexOf(listing);
      scenes[id] = { ...scene, [inScene]: before.filter(other => other !== listing) };
    }
    if (Object.keys(listings).length) patch.storyScenes = scenes;
  }
  return { record: patch, result: { list, key: entry, row, at, listings, listingAt } };
}

function restoreRow(current, { list, row, at = null, listings = {}, listingAt = {} } = {}) {
  const record = recordOf(current);
  if (!Object.hasOwn(REMOVABLE, list)) throw new RangeError(`Rows are not put back into "${list}" here.`);
  if (!row || typeof row !== "object") throw new TypeError("restoreRow needs the removed row.");
  if (list === "timeLimit") {
    if (record.timeLimit) throw new Refusal(loc`That row is already back in the mission.`);
    return { record: { timeLimit: row.value ?? true }, result: { list: "timeLimit", key: "timeLimit" } };
  }
  if (list === "bundleCommonItems") {
    if (Number(record.bundleCommonItems) > 0) throw new Refusal(loc`That row is already back in the mission.`);
    return {
      record: { bundleCommonItems: wholeIn(row.count, 1, 1000, 1) },
      result: { list: "bundleCommonItems", key: "bundleCommonItems" }
    };
  }
  const rows = [...(record[list] ?? [])],
    key = rowKey(row);
  if (rows.some(candidate => rowKey(candidate) === key))
    throw new Refusal(loc`That row is already back in the mission.`);
  // One exposure objective of each kind: one added again since the removal stands, and Undo changes nothing.
  if (list === "exposure" && rows.some(candidate => candidate?.id === row.id))
    throw new Refusal(loc`That exposure objective is already in the mission again.`);
  // An NPC added again since the removal is one row per actor: that row stands.
  // The same identity as addAntagonist: the same actor, or the same NPC type (a compendium NPC and its world copy
  // share a typeKey; a token's own actor stays its own row).
  const tokenRow = entry => String(entry?.uuid ?? "").includes(".Token."),
    typeOf = entry => entry?.typeKey || entry?.uuid || null;
  if (
    list === "antagonists" &&
    rows.some(
      candidate =>
        (row.uuid && candidate?.uuid === row.uuid) ||
        (!tokenRow(row) && !tokenRow(candidate) && typeOf(row) && typeOf(candidate) === typeOf(row))
    )
  )
    throw new Refusal(loc`That NPC is already among the mission's antagonists again.`);
  rows.splice(Number.isSafeInteger(at) && at >= 0 && at <= rows.length ? at : rows.length, 0, row);
  const patch = { [list]: rows },
    inScene = REMOVABLE[list];
  if (inScene && Object.keys(listings ?? {}).length) {
    const scenes = { ...(record.storyScenes ?? {}) };
    // A story scene removed since then no longer lists it.
    for (const [id, listing] of Object.entries(listings)) {
      if (!scenes[id]) continue;
      const before = scenes[id][inScene] ?? [],
        spot = Number(listingAt?.[id]),
        place = Number.isSafeInteger(spot) && spot >= 0 && spot <= before.length ? spot : before.length;
      const next = { ...scenes[id], [inScene]: [...before.slice(0, place), listing, ...before.slice(place)] };
      // A story scene played since the removal had the row absent: it is written down as not there, so the listing
      // put back does not count it there after the fact (as listInStoryScene does for a played story scene).
      const kind =
        { objectives: "objective", antagonists: "antagonist", security: "complication" }[list] ??
        (list === "otherComplications" ? "complication" : null);
      if (kind && next.played && !Object.hasOwn(next.played.rows ?? {}, key))
        next.played = {
          ...next.played,
          rows: { ...(next.played.rows ?? {}), [key]: kind === "antagonist" ? "notfaced" : "nothere" }
        };
      scenes[id] = next;
    }
    patch.storyScenes = scenes;
  }
  return { record: patch, result: { list, key } };
}

export const ROW_OPS = Object.freeze(
  Object.fromEntries(
    Object.entries({
      addObjective,
      addAntagonist,
      updateObjective,
      updateAntagonist,
      addComplication,
      updateComplication,
      removeRow,
      restoreRow
    }).map(([name, apply]) => [name, Object.freeze({ writes: WRITES, apply })])
  )
);
