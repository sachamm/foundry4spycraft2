/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The agent sheet's side of the advisory rule-override review (docs/design/player-experience.md §4.2, §9.1):
 * an Edit save records where each followed field started, Done reviews what still differs from the standard
 * rule in one dialog, and a Play edit past a pool's maximum asks before it is written.
 */
import {
  actorPendingBaselines,
  buildExceptionCommitPatch,
  deltaScopedFlags,
  encodeFieldKey,
  isExceptionLoggingEnabled,
  randomEntryId
} from "../exceptions.mjs";
import { Refusal } from "../error-notices.mjs";
import { deletionEntry } from "../rules/record-patch.mjs";
import { loc } from "../i18n.mjs";
import {
  isFieldRuleValid,
  isTrackedFieldRuleValid,
  level1SkillKey,
  level1SkillPath,
  trackedExceptionField
} from "../rules/exception-fields.mjs";

const BASELINE_PATH = "flags.spycraft2.pendingExceptionBaseline";
const LOG_PATH = "flags.spycraft2.exceptionLog";
const PLAY_PROMPT_FIELDS = ["system.vitality.value", "system.wounds.value"];

const isPlain = value => !!value && typeof value === "object" && !Array.isArray(value);
const sameValue = (a, b) => (a == null && b == null) || Number(a) === Number(b) || a === b;

/** Every leaf of a save, by its full dotted path, whether the save arrived nested, flat or mixed. */
function flatLeaves(data, prefix = "", out = new Map()) {
  for (const [key, value] of Object.entries(data ?? {})) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (isPlain(value) && Object.getPrototypeOf(value) === Object.prototype) flatLeaves(value, path, out);
    else out.set(path, value);
  }
  return out;
}

const readPath = (object, path) => {
  let current = object;
  for (const key of path.split(".")) {
    if (current == null || typeof current !== "object") return undefined;
    current = current[key];
  }
  return current;
};

/** Add `value` under `mapPath` without placing a dotted key beside a nested copy of the same branch. */
function writeMapEntry(data, mapPath, key, value) {
  const parts = mapPath.split(".");
  if (!isPlain(data[parts[0]])) {
    data[`${mapPath}.${key}`] = value;
    return;
  }
  let current = data;
  for (const part of parts) {
    if (!isPlain(current[part])) current[part] = {};
    current = current[part];
  }
  current[key] = value;
}

/** What a save holds for one field, whether it arrived as a dotted key or nested. */
export const submittedValue = (submitData, path) => flatLeaves(submitData).get(path);

const savedValue = (actor, path) => readPath(actor?._source ?? {}, path) ?? readPath(actor, path);

/** The career is one list, always saved whole; the skill points of its first level are followed one skill at a time. */
const PROGRESSION_PATH = "system.progression";
const points = value => Number(value) || 0;
/** The level-1 skills whose points a career save changes, as `[skill, points]`; none when level 1 comes or goes. */
function level1SkillEdits(actor, rows) {
  const before = savedValue(actor, PROGRESSION_PATH)?.[0],
    after = Array.isArray(rows) ? rows[0] : null;
  if (!before || !after) return [];
  return [...new Set([...Object.keys(before.skills ?? {}), ...Object.keys(after.skills ?? {})])]
    .filter(key => points(before.skills?.[key]) !== points(after.skills?.[key]))
    .map(key => [key, points(after.skills?.[key])]);
}

/**
 * Before an Edit-mode save is sent: for each followed field it changes that has no record yet, note the value
 * it started from. Returns the number of records added. The update guard stamps the author for a player.
 */
export function trackEditSave(actor, submitData, { user = globalThis.game?.user, miscLabels = {} } = {}) {
  if (!actor || !isPlain(submitData)) return 0;
  const pending = deltaScopedFlags(actor).pendingExceptionBaseline ?? {};
  let added = 0;
  const follow = (path, value) => {
    const field = trackedExceptionField(path, { miscLabels });
    if (!field) return;
    // A field with nothing stored yet starts from 0, so its record can always be put back.
    const before = savedValue(actor, path) ?? 0;
    if (sameValue(before, value ?? 0)) return;
    const key = encodeFieldKey(path);
    if (pending[key]) return;
    writeMapEntry(submitData, BASELINE_PATH, key, {
      fieldPath: path,
      category: field.category,
      label: field.label,
      reason: field.reason,
      baselineValue: before,
      userId: user?.id ?? "",
      userName: user?.name ?? "",
      role: user?.isGM ? "GC" : "Owner",
      at: Date.now()
    });
    added += 1;
  };
  for (const [path, value] of flatLeaves(submitData)) {
    if (path === PROGRESSION_PATH)
      for (const [key, points] of level1SkillEdits(actor, value)) follow(level1SkillPath(key), points);
    else follow(path, value);
  }
  return added;
}

/**
 * A Play-mode edit that needs a yes before it is written: a pool typed above its maximum.
 * Returns the review item, or null when the edit is within the rule or is not one this asks about.
 */
export function playEditOverride(actor, fieldPath, value, { miscLabels = {} } = {}) {
  if (!PLAY_PROMPT_FIELDS.includes(fieldPath)) return null;
  const before = savedValue(actor, fieldPath);
  if (sameValue(before, value) || isTrackedFieldRuleValid(actor, fieldPath, value)) return null;
  const field = trackedExceptionField(fieldPath, { miscLabels });
  return { category: field.category, label: field.label, reason: field.reason, before, after: Number(value) };
}

/**
 * Ask about a Play edit that breaks a rule, judged against the agent as it stands when answered.
 * The dialog can stay open through other saves (damage, healing), so the edit is checked again
 * afterwards and asked again if its starting value moved.
 * Resolves `{ proceed, item }`: `item` is null when nothing needed asking.
 */
export async function confirmPlayEdit(actor, fieldPath, value, { confirm, miscLabels = {} } = {}) {
  let item = playEditOverride(actor, fieldPath, value, { miscLabels });
  while (item) {
    const { decision } = await confirm({ actor, items: [item], mode: "discrete" });
    if (decision !== "proceed") return { proceed: false, item: null };
    const now = playEditOverride(actor, fieldPath, value, { miscLabels });
    if (!now || sameValue(now.before, item.before)) return { proceed: true, item: now };
    item = now;
  }
  return { proceed: true, item: null };
}

/** A save holding only the one edited field, so a form read before a prompt cannot undo later changes. */
export function onlyEditedField(fieldPath, value) {
  const data = {};
  const keys = fieldPath.split(".");
  let node = data;
  for (const key of keys.slice(0, -1)) node = node[key] = {};
  node[keys.at(-1)] = value;
  return data;
}

/** Add the log record for a confirmed Play edit to the save that writes it. */
export function logConfirmedEdit(actor, submitData, item, { user = globalThis.game?.user } = {}) {
  if (!isExceptionLoggingEnabled(item.category)) return false;
  writeMapEntry(submitData, LOG_PATH, randomEntryId(), {
    actorUuid: actor?.uuid ?? actor?.id ?? "",
    actorName: actor?.name ?? "",
    userId: user?.id ?? "",
    userName: user?.name ?? "",
    role: user?.isGM ? "GC" : "Owner",
    at: Date.now(),
    category: item.category,
    label: item.label,
    before: item.before,
    after: item.after,
    reason: item.reason
  });
  return true;
}

/** Records whose field still differs from the standard rule: what Done reviews and the chip counts. */
export const pendingOverrides = actor => actorPendingBaselines(actor, { isFieldRuleValid });

/** Drop records whose field is back at its start or within the rule again. Nothing is logged for them. */
export async function clearSettledOverrides(actor) {
  const map = deltaScopedFlags(actor).pendingExceptionBaseline ?? {};
  const active = new Set(pendingOverrides(actor).map(row => row.keyId));
  const settled = Object.keys(map).filter(key => !active.has(key));
  if (!settled.length) return 0;
  try {
    await actor.update(Object.fromEntries(settled.map(key => deletionEntry(`${BASELINE_PATH}.${key}`))));
  } catch (error) {
    // A record another client settled first has nothing left to clear.
    if (!(error instanceof Refusal)) throw error;
    return 0;
  }
  return settled.length;
}

const reviewItem = row => ({
  keyId: row.keyId,
  category: row.category,
  label: row.label || row.fieldPath,
  reason: row.reason ?? "",
  before: row.baselineValue,
  after: row.current
});

/** True when a record and its field are unchanged since the review showed them. */
const sameRecord = (shown, now) =>
  ["userId", "at", "baselineValue", "current"].every(key => Object.is(shown[key], now[key]));

/** Who made the change a record stands for, when that is not the user now confirming it. */
const authorOf = (row, user) =>
  row.userId && row.userId !== user?.id ? { userId: row.userId, userName: row.userName, role: row.role } : null;

/**
 * Proceed: log each shown override and drop its record, in one write. A change someone else made stays theirs in
 * the log, with who confirmed it. The GC writes that entry; for a player the update guard builds it from the stored
 * record, so a player can never write an entry in another's name.
 */
async function commitRows(actor, rows, user) {
  const clearBaselineKeys = rows.map(row => row.keyId);
  if (user?.isGM) {
    const items = rows.map(row => ({ ...reviewItem(row), author: authorOf(row, user) }));
    return actor.update(buildExceptionCommitPatch(actor, items, { user, clearBaselineKeys }));
  }
  const own = rows.filter(row => !authorOf(row, user)),
    others = rows.filter(row => authorOf(row, user)).map(row => row.keyId);
  return actor.update(
    buildExceptionCommitPatch(actor, own.map(reviewItem), { user, clearBaselineKeys }),
    others.length ? { spycraft2: { flushBaselineKeys: others } } : {}
  );
}

/**
 * Revert to standard: put each shown field back where it started and drop its record, in one write. Nothing is
 * logged for the user's own change or for the GC's revert. A player who puts back another owner's change has that
 * change noted under its author's name by the update guard. Level-1 skill points go back inside the career list,
 * which is saved whole.
 */
async function revertRows(actor, rows, user) {
  const patch = {};
  let career = null;
  for (const row of rows) {
    const skill = level1SkillKey(row.fieldPath),
      start = row.baselineValue ?? 0;
    if (!skill) patch[row.fieldPath] = start;
    else {
      career ??= (savedValue(actor, PROGRESSION_PATH) ?? []).map(level => ({ ...level, skills: { ...level.skills } }));
      // With no level 1 left there is nothing to put back: the record is still dropped.
      if (career[0] && points(start)) career[0].skills[skill] = start;
      else if (career[0]) delete career[0].skills[skill];
    }
    Object.assign(patch, Object.fromEntries([deletionEntry(`${BASELINE_PATH}.${row.keyId}`)]));
  }
  if (career?.[0]) patch[PROGRESSION_PATH] = career;
  const others = user?.isGM ? [] : rows.filter(row => authorOf(row, user)).map(row => row.keyId);
  return actor.update(patch, {
    spycraft2: { editBatch: true, revertToStandard: true, ...(others.length ? { flushBaselineKeys: others } : {}) }
  });
}

/**
 * Review an agent's unconfirmed overrides in one dialog.
 * Resolves "none" (nothing to review), "back" (keep editing), "revert" or "proceed".
 * `confirm` is `confirmRuleExceptions`; it is passed in because the dialog loads on first use.
 */
export async function reviewPendingOverrides(actor, { confirm, user = globalThis.game?.user } = {}) {
  if (!actor || (!user?.isGM && !actor.isOwner)) return "none";
  let outcome = "none";
  for (;;) {
    // Records of fields that are within the rules are kept until the review ends: Back to Edit
    // may yet push the build over budget, and then every changed attribute is reviewed.
    const shown = pendingOverrides(actor);
    if (!shown.length) {
      await clearSettledOverrides(actor);
      return outcome;
    }
    const { decision } = await confirm({ actor, items: shown.map(reviewItem), mode: "editBatch" });
    if (decision !== "proceed" && decision !== "revert") return "back";
    // The dialog can stay open through other saves. Act only on what was shown: if a record
    // was replaced or its field moved on meanwhile, show the review again with the new values.
    const fresh = new Map(pendingOverrides(actor).map(row => [row.keyId, row]));
    if (shown.some(row => fresh.has(row.keyId) && !sameRecord(row, fresh.get(row.keyId)))) continue;
    const rows = shown.filter(row => fresh.has(row.keyId));
    outcome = decision;
    if (rows.length) await (decision === "proceed" ? commitRows(actor, rows, user) : revertRows(actor, rows, user));
    // Putting one value back can leave other changed fields over a budget they share (an attribute set out of
    // range costs nothing until it returns to the range). The loop reviews those before the review ends.
  }
}

/* ---- Edits that ask before they are written, in Edit or Play (§9.1 "Immediate discrete commits") ---- */

const PICK_ALLOWANCE = /^system\.(?:gearPickLosses|gearRestrictionLosses)\.[A-Za-z]+$/;
/** True for a Gear tab box that takes mission picks away from a pool. */
export const isPickAllowanceField = fieldPath => PICK_ALLOWANCE.test(String(fieldPath ?? ""));

const shortBy = pool => Math.max(0, -(Number(pool?.remaining) || 0));
/**
 * The review rows for a change to the pick pools: one for each pool the change leaves short, or shorter than it
 * was, of the picks its carried gear has used (§5.3). `before` and `after` are `system.gearPicks` either side of
 * the change; `labels` names the pools. A pool that is no worse off asks nothing.
 */
export function pickAllowanceItems(before = {}, after = {}, labels = {}) {
  return Object.keys(after ?? {}).flatMap(key => {
    const was = shortBy(before?.[key]),
      now = shortBy(after[key]);
    if (now <= was) return [];
    return [
      {
        category: "gear",
        label: loc`${labels[key] ?? key} picks short`,
        before: was,
        after: now,
        reason: loc`Carried mission gear has used more picks than this allowance leaves. The gear stays on the sheet.`
      }
    ];
  });
}

const sameItems = (a, b) =>
  a.length === b.length &&
  a.every((item, at) => ["label", "before", "after"].every(key => Object.is(item[key], b[at][key])));

/**
 * Ask about an edit that breaks a rule before it is written. `judge()` returns the review rows for the edit
 * against the agent as it stands; it is run again once the dialog is answered, because other saves can land while
 * it is open, and the question is asked again if the rows changed.
 * Resolves `{ proceed, items, asked }`: `items` are the rows to log, empty when nothing needs logging; `asked`
 * says a dialog was shown, so the caller's snapshot of the form is older than the answer.
 */
export async function confirmDiscreteEdit(actor, judge, { confirm, title = null } = {}) {
  let items = judge(),
    asked = false;
  while (items.length) {
    asked = true;
    const { decision } = await confirm({ actor, items, mode: "discrete", title });
    if (decision !== "proceed") return { proceed: false, items: [], asked };
    const now = judge();
    if (sameItems(now, items)) return { proceed: true, items: now, asked };
    items = now;
  }
  return { proceed: true, items: [], asked };
}

const GEAR_TYPES = new Set(["gear", "weapon", "armor", "vehicle"]);
const ROMAN = ["0", "I", "II", "III", "IV", "V"];
const GEAR_TERMS = [
  ["caliber", () => loc`Caliber`, value => ROMAN[Number(value)] ?? String(value ?? 0), 0],
  ["pick", () => loc`pick`, value => String(value || loc`none`), ""],
  ["pickCount", () => loc`picks paid`, value => String(value ?? 1), 1]
];

/**
 * Review rows for a hand edit to the terms of mission gear an agent carries (player-experience.md §9.1): its
 * Caliber, its pick, or the picks paid for it. Those come with the item when it is issued; a personal possession's
 * terms are covered by its approval instead. `submitted` is the item sheet's save, flat or nested.
 */
export function gearTermItems(item, submitted = {}) {
  const actor = item?.parent;
  if (actor?.type !== "agent" || !GEAR_TYPES.has(item.type)) return [];
  const system = item.system ?? {},
    sent = key => (Object.hasOwn(submitted, `system.${key}`) ? submitted[`system.${key}`] : submitted.system?.[key]),
    next = (key, empty) => (sent(key) === undefined ? (system[key] ?? empty) : (sent(key) ?? empty));
  if (!(system.pick || next("pick", ""))) return [];
  const rows = [];
  for (const [key, name, show, empty] of GEAR_TERMS) {
    const before = system[key] ?? empty,
      after = next(key, empty);
    if (String(before) === String(after)) continue;
    rows.push({
      field: `system.${key}`,
      value: after,
      category: "gear",
      label: loc`${item.name}: ${name()}`,
      before: show(before),
      after: show(after),
      reason: loc`Mission gear keeps the terms it was issued with.`
    });
  }
  return rows;
}
