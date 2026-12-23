/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Mission readiness on the Gear tab (docs/design/player-experience.md §5): pick pools with their Charisma flex,
 * issued and personal gear, suggested packs, saved loadouts, returning issued gear, Caliber drops and the terms a
 * Personal Possession request is bound to. Pure: plain data in, plain data out.
 */
import { campaignPickCaliber } from "./campaign-gear.mjs";
import { historicalCaliber } from "./gear-era.mjs";
import { bigStickMatches, equipmentCategory } from "./gear.mjs";
import { missionCaliberMatches } from "./mission-gear.mjs";

const ROMAN = ["I", "II", "III", "IV", "V"];
const GEAR_TYPES = ["weapon", "armor", "gear", "vehicle"];
const CATEGORIES = ["W", "S", "V", "E", "G", "T", "R"];
/** The eight pools in the order the Gear tab reads them. */
export const POOL_ORDER = Object.freeze([...CATEGORIES, "CHA"]);

export const romanCaliber = caliber => ROMAN[Number(caliber) - 1] ?? "";
/** The categories a Charisma pick may pay for, by affiliation, in the order they are tried. */
export const charismaCategories = affiliationType =>
  affiliationType === "freelance" ? ["E", "S", "V", "W"] : ["G", "T", "V", "R"];

/** The category an item is, whatever pick paid for it: a not-yet-introduced Historical item is a gadget. */
export function gearCategoryOf(item) {
  const era = historicalCaliber(item?.system);
  return era.gadget && era.available ? "G" : equipmentCategory(item);
}

const managed = item => !!item?.system?.reserveAcquisition || !!item?.system?.armorMissionGrant;
/** Mission-issued: paid for with a mission pick, and so returned at mission end. */
export const isIssued = item =>
  GEAR_TYPES.includes(item?.type) && !!item.system?.pick && !item.system.possessionSource && !item.system.common;
/** A personal Possession: it costs no mission pick. */
export const isPersonal = item => GEAR_TYPES.includes(item?.type) && !!item.system?.possessionSource;

/**
 * The Caliber mission picks may reach now: the reserves' once allocated, else the running mission's; null with none.
 * Reserves only ever follow the mission up, so when the GC has lowered the mission below them the mission's stands:
 * the rows then agree with the header above them and with what the GC was shown when lowering it.
 */
export function missionAllowance(system) {
  const reserves =
    system?.activeMissionReserves ??
    (system?.missionReserves?.epoch === String(system?.usagePeriods?.mission ?? "initial")
      ? system.missionReserves
      : null);
  const running =
    Number.isSafeInteger(system?.missionCaliber) && system.missionCaliber >= 1 ? system.missionCaliber : null;
  const base = Number.isSafeInteger(reserves?.caliber)
    ? Math.min(reserves.caliber, running ?? reserves.caliber)
    : system?.missionCaliber;
  if (!Number.isSafeInteger(base) || base < 1 || base > 5) return null;
  return campaignPickCaliber(base, system?.campaignEffects ?? {}).caliber;
}

const hasCaliberGrant = (system, item) => {
  try {
    return bigStickMatches(system ?? {}, item) || missionCaliberMatches(system ?? {}, item);
  } catch {
    return false;
  }
};
/** Issued gear the agent paid a pick for and may ask to keep: not what a Request or a grant brought. */
export const canBecomePersonal = item => isIssued(item) && !managed(item);

/** True when an issued item's Caliber is above what mission picks may reach (a source-specific grant aside). */
export function isOverCaliber(system, item, allowance = missionAllowance(system)) {
  if (!isIssued(item) || managed(item) || !Number.isSafeInteger(allowance)) return false;
  const caliber = historicalCaliber(item.system).caliber ?? 6;
  if (caliber <= allowance) return false;
  // Big Stick and the other one-higher-Caliber grants count only while they are this mission's and still stand,
  // and only for the one Caliber they give: a stamp left from an earlier mission exempts nothing.
  return !(caliber <= allowance + 1 && hasCaliberGrant(system, item));
}

/**
 * The eight pools as the Gear tab shows them. A category's count includes what Charisma paid for, said in words
 * (`2/1 (1 from CHA)`), so the row matches the items below it.
 * @param {object} system    the agent's derived system data (`gearPicks`, `affiliationType`)
 * @param {object[]} items   the agent's items
 * @param {object} names     `{ W: "Weapons", … }`
 */
export function pickPoolRows(system, items = [], names = {}) {
  const pools = system?.gearPicks ?? {};
  const fromCha = Object.fromEntries(CATEGORIES.map(key => [key, 0]));
  for (const item of items) {
    if (!isIssued(item) || item.system.pick !== "CHA" || managed(item)) continue;
    const category = gearCategoryOf(item);
    if (category in fromCha) fromCha[category] += item.system.pickCount ?? 1;
  }
  const flex = charismaCategories(system?.affiliationType);
  return POOL_ORDER.map(key => {
    const pool = pools[key] ?? { spent: 0, available: 0, remaining: 0 };
    const borrowed = fromCha[key] ?? 0;
    return {
      key,
      name: names[key] ?? key,
      spent: (pool.spent ?? 0) + borrowed,
      available: pool.available ?? 0,
      remaining: pool.remaining ?? (pool.available ?? 0) - (pool.spent ?? 0),
      fromCha: borrowed,
      over: Math.max(0, -(pool.remaining ?? 0)),
      flexes: key === "CHA" ? flex : [],
      takesCha: flex.includes(key)
    };
  });
}

/**
 * The pool an item packed now is paid from: its own category while a pick is left there, else Charisma when the
 * affiliation lets Charisma pay for that category, else its own category (which then runs over).
 * @param {object} remaining   picks left by pool, changed in place when `spend` is true
 */
export function poolFor(category, remaining, affiliationType, { spend = true, count = 1 } = {}) {
  if (!CATEGORIES.includes(category)) return "";
  const own = remaining[category] ?? 0;
  const pool =
    own >= count
      ? category
      : charismaCategories(affiliationType).includes(category) && (remaining.CHA ?? 0) >= count
        ? "CHA"
        : category;
  if (spend) remaining[pool] = (remaining[pool] ?? 0) - count;
  return pool;
}

const remainingPicks = system =>
  Object.fromEntries(POOL_ORDER.map(key => [key, Math.max(0, system?.gearPicks?.[key]?.remaining ?? 0)]));
const sameName = (a, b) =>
  String(a ?? "")
    .trim()
    .toLowerCase() ===
  String(b ?? "")
    .trim()
    .toLowerCase();

/** False for a weapon the mission's own list of allowed weapons leaves out (Gear Restriction); true otherwise. */
export function weaponAllowed(system, entry) {
  if (entry?.type !== "weapon") return true;
  return (system?.gearRestriction?.lists ?? [])
    .filter(list => list?.category === "weapons" && list.names?.length)
    .every(list => list.names.some(name => sameName(name, entry.name)));
}

/**
 * Catalog gear that fits the picks left and the mission's Caliber: for each pool with picks left, the entries of its
 * category at the highest Caliber allowed, a weapon the agent is trained with first (one of a kind they already
 * carry before the rest), then by name. Never an item the agent already carries, a restricted one, a gadget, or one
 * that costs more than one pick.
 * @param {object[]} catalog   `{ uuid, name, type, system: { caliber, gearCategory, … } }`
 * @returns {Array<{ uuid, name, type, category, pick, caliber }>}
 */
export function suggestedPack(system, items = [], catalog = []) {
  const allowance = missionAllowance(system);
  if (!Number.isSafeInteger(allowance) || allowance < 1 || system?.standingStatus?.burned) return [];
  const remaining = remainingPicks(system);
  const proficiencies = system?.proficiencyTotals ?? system?.proficiencies ?? {};
  const trained = entry => (proficiencies[entry.system?.proficiency]?.proficient ? 1 : 0);
  const carried = items.filter(item => GEAR_TYPES.includes(item.type)).map(item => item.name);
  // A mission that allows only listed weapons: nothing off the list is suggested.
  const allowedHere = entry => weaponAllowed(system, entry);
  // A weapon of a kind the agent already carries is the likelier pick among those they are trained with.
  const used = new Set(items.filter(item => item.type === "weapon").map(item => item.system?.proficiency));
  const familiar = entry => (entry.type === "weapon" && used.has(entry.system?.proficiency) ? 1 : 0);
  const usable = catalog
    .filter(entry => GEAR_TYPES.includes(entry?.type))
    .map(entry => ({ entry, category: gearCategoryOf(entry), era: historicalCaliber(entry.system) }))
    .filter(
      ({ entry, category, era }) =>
        CATEGORIES.includes(category) &&
        // A gadget is put together from parts the player chooses, so none is suggested.
        category !== "G" &&
        era.available &&
        Number.isSafeInteger(era.caliber) &&
        era.caliber >= 1 &&
        era.caliber <= allowance &&
        !entry.system?.restricted &&
        allowedHere(entry) &&
        !entry.system?.common &&
        !entry.system?.ammunitionOnly &&
        !entry.system?.standingOnly &&
        !entry.system?.kitType &&
        !entry.system?.optionOf &&
        (entry.system?.pickCount ?? 1) === 1 &&
        !carried.some(name => sameName(name, entry.name))
    );
  const out = [];
  const ordered = category => {
    const ranked = usable
      .filter(row => row.category === category)
      .sort(
        (a, b) =>
          trained(b.entry) - trained(a.entry) ||
          familiar(b.entry) - familiar(a.entry) ||
          b.era.caliber - a.era.caliber ||
          String(a.entry.name).localeCompare(String(b.entry.name))
      );
    // One weapon of each kind before a second of any, so two picks are not spent on near-twins.
    const kinds = new Set(),
      firsts = [],
      rest = [];
    for (const row of ranked) {
      const kind = row.entry.type === "weapon" ? row.entry.system?.proficiency : null;
      if (kind && kinds.has(kind)) rest.push(row);
      else firsts.push(row);
      if (kind) kinds.add(kind);
    }
    return [...firsts, ...rest];
  };
  const take = ({ entry, era }, category, pick) =>
    out.push({ uuid: entry.uuid, name: entry.name, type: entry.type, category, pick, caliber: era.caliber });
  const left = {};
  for (const category of CATEGORIES) {
    const rows = ordered(category),
      room = Math.max(0, remaining[category]);
    for (const row of rows.slice(0, room)) take(row, category, category);
    left[category] = rows.slice(room);
  }
  // Charisma picks go where the affiliation lets them, one category at a time in turn, each paid from CHA.
  const flex = charismaCategories(system?.affiliationType).filter(category => left[category]?.length);
  for (let spare = remaining.CHA ?? 0; spare > 0 && flex.some(category => left[category].length);)
    for (const category of flex) {
      if (spare < 1) break;
      const row = left[category].shift();
      if (!row) continue;
      take(row, category, "CHA");
      spare -= 1;
    }
  return out;
}

/** `W 2 · E 1`: what a list of packed entries costs, by pool, in pool order. */
export function pickCostSummary(entries = []) {
  const cost = {};
  for (const entry of entries) if (entry.pick) cost[entry.pick] = (cost[entry.pick] ?? 0) + (entry.pickCount ?? 1);
  return POOL_ORDER.filter(key => cost[key]).map(key => ({ key, count: cost[key] }));
}

/* ------------------------------------------------------------------ */
/* Saved loadouts                                                      */
/* ------------------------------------------------------------------ */

const plainItem = item => (typeof item?.toObject === "function" ? item.toObject() : structuredClone(item));
const sourceOf = data => data?._stats?.compendiumSource ?? data?.flags?.core?.sourceId ?? "";
/** What a stored copy never carries: its state on one sheet, and anything one mission, grant or approval gave it. */
const LOADOUT_DROPS = [
  "equipped",
  "reserve",
  "reserveAcquisition",
  "armorMissionGrant",
  "acquisitionCheck",
  "possessionApproved",
  "possessionSource",
  "bigStickMissionPick",
  "missionCaliberGrant",
  "classGearGrant",
  "campaignBonusOf"
];
/**
 * A stored copy of one item, safe to make an item from: gear only, no id, not equipped, no approval, grant or
 * record of its own. Run when a loadout is saved and again when it is packed, because the stored copy sits in a
 * flag its owner can write: whoever presses Pack, the GC included, never makes an item that arrives approved.
 * @returns {object|null} null for anything that is not a piece of gear
 */
export function loadoutEntry(item, { common = false } = {}) {
  const data = plainItem(item);
  if (!data || typeof data !== "object" || !GEAR_TYPES.includes(data.type)) return null;
  if (common && data.type !== "gear") return null;
  delete data._id;
  delete data.folder;
  delete data.sort;
  delete data.ownership;
  const system = { ...(data.system && typeof data.system === "object" ? data.system : {}) };
  for (const key of LOADOUT_DROPS) delete system[key];
  if (common) Object.assign(system, { common: true, pick: "" });
  else delete system.common;
  const flags = { ...(data.flags && typeof data.flags === "object" ? data.flags : {}) };
  delete flags.spycraft2;
  return { ...data, name: String(data.name ?? ""), system, flags };
}
/** The Common Items of a stored loadout, made safe the same way. */
export const loadoutCommonItems = record =>
  (Array.isArray(record?.commonItems) ? record.commonItems : [])
    .map(entry => loadoutEntry(entry, { common: true }))
    .filter(Boolean);

/** The key a loadout is stored under: names are unique whatever their case. */
export const loadoutKey = name =>
  encodeURIComponent(
    String(name ?? "")
      .trim()
      .toLowerCase()
  ).replaceAll(".", "%2E");

/**
 * The record `Save loadout` stores: the issued items only, and the Common Items carried beside them (offered
 * separately when the loadout is packed again).
 */
export function loadoutRecord(name, items = [], { at = Date.now() } = {}) {
  const tidy = String(name ?? "")
    .trim()
    .slice(0, 60);
  if (!tidy) return null;
  return {
    name: tidy,
    savedAt: at,
    items: items
      .filter(isIssued)
      .filter(item => !managed(item))
      .map(item => loadoutEntry(item))
      .filter(Boolean),
    commonItems: items
      .filter(item => item.type === "gear" && item.system?.common && !item.system.reserve)
      .map(item => loadoutEntry(item, { common: true }))
      .filter(Boolean)
  };
}

/** The saved loadouts of an actor's flag map, by name. */
export const savedLoadouts = map =>
  Object.entries(map ?? {})
    .filter(([, record]) => record && typeof record === "object" && Array.isArray(record.items))
    .map(([key, record]) => ({ key, ...record }))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));

const termsOf = data => ({
  name: String(data?.name ?? ""),
  cost: String(data?.system?.streetValue ?? ""),
  caliber: Number(data?.system?.caliber ?? 0),
  pick: String(data?.system?.pick ?? ""),
  pickCount: Number(data?.system?.pickCount ?? 1)
});
const sameItem = (carried, entry) =>
  carried.type === entry.type &&
  ((sourceOf(plainItem(carried)) && sourceOf(plainItem(carried)) === sourceOf(entry)) ||
    sameName(carried.name, entry.name));

/**
 * What packing a loadout does: the entries to add, and those left alone because the agent already carries the item
 * (`packed`), carries an edited version (`edited`, "Kept as edited") or owns it personally (`personal`).
 * Each added entry is paid from the pool `poolFor` finds, so a loadout saved under another allowance still packs.
 */
export function loadoutPlan(system, items = [], record = {}) {
  const remaining = remainingPicks(system);
  const add = [],
    packed = [],
    edited = [],
    personal = [];
  // Each carried item answers for one entry only, so a loadout with two of a thing packs the one that is missing.
  const taken = new Set();
  for (const stored of Array.isArray(record.items) ? record.items : []) {
    const entry = loadoutEntry(stored);
    if (!entry) continue;
    const match = items.find(item => !taken.has(item) && GEAR_TYPES.includes(item.type) && sameItem(item, entry));
    if (match) {
      taken.add(match);
      if (isPersonal(match)) personal.push(entry.name);
      else if (JSON.stringify(termsOf(plainItem(match))) === JSON.stringify(termsOf(entry))) packed.push(entry.name);
      else edited.push(entry.name);
      continue;
    }
    const category = gearCategoryOf(entry);
    const count = entry.system?.pickCount ?? 1;
    const pick = entry.system?.pick === "CHA" || !CATEGORIES.includes(category) ? entry.system?.pick : category;
    const pool = CATEGORIES.includes(category)
      ? poolFor(category, remaining, system?.affiliationType, { count })
      : (pick ?? "");
    add.push({ ...entry, system: { ...entry.system, pick: pool || pick, equipped: false } });
  }
  return { add, packed, edited, personal };
}

/* ------------------------------------------------------------------ */
/* Rule conflicts a pack would create                                  */
/* ------------------------------------------------------------------ */

/**
 * What adding these issued entries breaks: each one above the mission's Caliber, and each pool they push (further)
 * over its picks. Plain rows for the rule-override prompt: `{ kind, name, before, after }`.
 */
export function packConflicts(system, entries = [], names = {}) {
  const allowance = missionAllowance(system);
  const out = [];
  if (system?.standingStatus?.burned && entries.length)
    out.push({ kind: "burned", name: "", before: 0, after: entries.length });
  for (const entry of entries) {
    const caliber = historicalCaliber(entry.system).caliber ?? 6;
    if (Number.isSafeInteger(allowance) && caliber > allowance)
      out.push({ kind: "caliber", name: entry.name, before: romanCaliber(allowance), after: romanCaliber(caliber) });
    // A loadout saved on another mission may hold a weapon this mission's list leaves out.
    if (!weaponAllowed(system, entry)) out.push({ kind: "restricted", name: entry.name, before: 0, after: 1 });
  }
  const cost = {};
  for (const entry of entries)
    if (entry.system?.pick) cost[entry.system.pick] = (cost[entry.system.pick] ?? 0) + (entry.system.pickCount ?? 1);
  for (const key of POOL_ORDER) {
    if (!cost[key]) continue;
    const left = system?.gearPicks?.[key]?.remaining ?? 0;
    const before = Math.max(0, -left),
      after = Math.max(0, cost[key] - left);
    if (after > before) out.push({ kind: "picks", name: names[key] ?? key, pool: key, before, after });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Returning issued gear                                               */
/* ------------------------------------------------------------------ */

/**
 * What `Return issued` does. An issued item the GC has granted as a Possession (waiting for `Make personal`) is
 * kept, so a grant is never destroyed; the rest go. `invalidatesUndo` when a returned item had a request or a
 * declined decision, which an Undo would otherwise bring back under a new id, detached from that decision.
 * @param {object} requests   the actor's `gearApprovalRequests` map
 */
export function returnIssuedPlan(items = [], requests = {}) {
  const issued = items.filter(isIssued);
  // An approved item stays for Make personal; one a Request brought is never that, so it goes back like the rest.
  const stays = item => item.system.possessionApproved === true && !managed(item);
  const kept = issued.filter(stays);
  const returned = issued.filter(item => !stays(item));
  return {
    returned,
    grantKept: kept.length,
    personalKept: items.filter(isPersonal).length,
    clearRequests: returned.filter(item => requests?.[item.id]?.status === "pending").map(item => item.id),
    // An item with a request, a decision or an approval record cannot be made again as it was by its owner.
    invalidatesUndo: returned.some(item => !!requests?.[item.id] || !!item.flags?.spycraft2?.approvalAudit)
  };
}

/* ------------------------------------------------------------------ */
/* Caliber drops                                                       */
/* ------------------------------------------------------------------ */

/**
 * The team members a lower mission Caliber leaves carrying issued gear above it.
 * @param {object[]} actors   `{ uuid, name, system, items }`
 * @returns {Array<{ actor, items: object[], before: number, after: number }>}
 */
export function caliberDropConflicts(actors = [], before, after) {
  if (!Number.isSafeInteger(after) || !Number.isSafeInteger(before) || after >= before) return [];
  const out = [];
  for (const actor of actors) {
    const effects = actor?.system?.campaignEffects ?? {};
    const limit = campaignPickCaliber(after, effects).caliber;
    const was = campaignPickCaliber(before, effects).caliber;
    // Judged the way the Gear tab judges a row, grants included: an item is named when the old Caliber allowed it
    // and the new one does not. A granted item the new Caliber still reaches is left alone.
    const over = (item, allowance) => isOverCaliber(actor.system, item, allowance);
    const all = [...(actor?.items ?? [])];
    const items = all.filter(item => over(item, limit) && !over(item, Math.max(was, limit)));
    const already = all.filter(item => over(item, limit) && over(item, Math.max(was, limit)));
    if (items.length) out.push({ actor, items: [...items, ...already], before, after });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Personal Possession requests                                        */
/* ------------------------------------------------------------------ */

/** The terms a request and a grant are bound to: change one and the approval no longer covers the item. */
export const BOUND_TERMS = Object.freeze([
  "name",
  "system.streetValue",
  "system.caliber",
  "system.pick",
  "system.pickCount"
]);
/** An item's terms as a request stores them: `{ name, cost, caliber, pick, pickCount }`. */
export const possessionTerms = item => termsOf(item);
const TERM_KEYS = ["name", "cost", "caliber", "pick", "pickCount"];
export const sameTerms = (a, b) => !!a && !!b && TERM_KEYS.every(key => String(a[key] ?? "") === String(b[key] ?? ""));

/**
 * Where an item stands: `approved` only ever from the item itself, `pending` or `denied` from the actor's request
 * map, else `none`. A map entry for an item that is already approved is stale and reads as approved.
 */
export function possessionState(item, requests = {}) {
  if (item?.system?.possessionApproved === true) return "approved";
  const status = requests?.[item?.id]?.status;
  return status === "pending" || status === "denied" ? status : "none";
}

/** Requests still waiting for a GC: the entries whose item exists and is not approved yet. */
export function pendingPossessionRequests(actor, requests = {}) {
  return Object.entries(requests ?? {}).flatMap(([itemId, entry]) => {
    const item = actor?.items?.get?.(itemId) ?? [...(actor?.items ?? [])].find(row => row.id === itemId);
    if (entry?.status !== "pending" || !item || item.system?.possessionApproved === true) return [];
    if (typeof entry.requestId !== "string" || !entry.requestId) return [];
    // The entry sits in a flag the owner can write: only its own few fields are read, and the item and its id
    // always come from the sheet, never from the entry.
    return [
      {
        status: "pending",
        requestId: entry.requestId,
        terms: entry.terms && typeof entry.terms === "object" ? termsOfRequest(entry.terms) : null,
        userId: typeof entry.userId === "string" ? entry.userId : "",
        userName: typeof entry.userName === "string" ? entry.userName : "",
        at: Number(entry.at) || 0,
        itemId,
        item
      }
    ];
  });
}

const termsOfRequest = terms => ({
  name: String(terms.name ?? ""),
  cost: String(terms.cost ?? ""),
  caliber: Number(terms.caliber ?? 0),
  pick: String(terms.pick ?? ""),
  pickCount: Number(terms.pickCount ?? 1)
});

/** The `-=key` spelling of a path: the mark older cores and plain updates use to delete a key. */
export const deletionMark = path => {
  const cut = path.lastIndexOf(".");
  return `${path.slice(0, cut + 1)}-=${path.slice(cut + 1)}`;
};
/**
 * What an update says about one key. `changed` may be dotted or nested, and may delete the key (a `-=key` mark or
 * Foundry 14's deletion operator): `{ found, value }`, with `deleted: true` and no value for a deletion.
 */
export function termGiven(changed, path) {
  const Deletion = globalThis.foundry?.data?.operators?.ForcedDeletion;
  const read = spelt => {
    if (Object.hasOwn(changed, spelt)) return { found: true, value: changed[spelt] };
    let at = changed;
    for (const key of spelt.split(".")) {
      if (!at || typeof at !== "object" || !Object.hasOwn(at, key)) return { found: false };
      at = at[key];
    }
    return { found: true, value: at };
  };
  if (!changed || typeof changed !== "object") return { found: false };
  if (read(deletionMark(path)).found) return { found: true, deleted: true, value: undefined };
  const plain = read(path);
  if (plain.found && Deletion && plain.value instanceof Deletion)
    return { found: true, deleted: true, value: undefined };
  return plain;
}

/**
 * True when an update changes one of an item's bound terms. Deleting a term counts: it resets the term to its
 * default, which is not what was approved.
 */
export function boundTermChanged(item, changed = {}) {
  const now = path => path.split(".").reduce((at, key) => at?.[key], item);
  return BOUND_TERMS.some(path => {
    const next = termGiven(changed, path);
    return next.found && (next.deleted || String(next.value ?? "") !== String(now(path) ?? ""));
  });
}

/** `Make personal`: the update, and the pick it gives back (`{ pool, name, before, after }`). */
export function makePersonalPlan(system, item, names = {}) {
  // Gear a Request or a grant brought is paid for in its own ledger, so no pick would come back for it.
  if (!canBecomePersonal(item) || item.system.possessionApproved !== true) return null;
  const pool = item.system.pick,
    count = item.system.pickCount ?? 1,
    before = system?.gearPicks?.[pool]?.remaining ?? 0;
  return {
    update: { "system.possessionSource": "gcGrant", "system.pick": "" },
    refund: { pool, name: names[pool] ?? pool, count, before, after: before + count }
  };
}
