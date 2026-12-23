/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Which agent-sheet fields the advisory rule-override review follows, and when a value on one of them
 * is within the standard rule (docs/design/player-experience.md §4.2, §9.2).
 */
import { SPYCRAFT } from "../config.mjs";
import { loc } from "../i18n.mjs";

const ABILITY_BASE = /^system\.abilities\.(str|dex|con|int|wis|cha)\.base$/;
const ABILITY_MISC = /^system\.abilities\.(str|dex|con|int|wis|cha)\.misc$/;
const SHEET_MISC = /^system\.misc\.([a-zA-Z0-9_]+)$/;
const POOLS = { "system.vitality.value": "vitality", "system.wounds.value": "wounds" };

const BLOCKED = new Set(["__proto__", "constructor", "prototype"]);
const read = (object, path) => {
  let current = object;
  for (const key of String(path).split(".")) {
    if (current == null || typeof current !== "object" || BLOCKED.has(key)) return undefined;
    current = current[key];
  }
  return current;
};
const number = value => (value === "" || value == null ? NaN : Number(value));
const abilityCost = score =>
  (globalThis.CONFIG?.SPYCRAFT ?? SPYCRAFT).tables?.abilityScores?.find?.(row => row.score === score)?.cost;

/**
 * The override category, label and standard-rule sentence for a followed field, or null for any other field.
 * `miscLabels` names the sheet's Misc boxes (Defense, Initiative and so on) the way the sheet shows them.
 */
export function trackedExceptionField(fieldPath, { miscLabels = {} } = {}) {
  const path = String(fieldPath ?? "");
  let m;
  if ((m = ABILITY_BASE.exec(path)))
    return {
      fieldPath: path,
      category: "creation",
      label: loc`${m[1].toUpperCase()} base score`,
      reason: loc`Starting attributes run from 8 to 18 and must fit the point-buy budget.`
    };
  if ((m = ABILITY_MISC.exec(path)))
    return {
      fieldPath: path,
      category: "override",
      label: loc`${m[1].toUpperCase()} Misc modifier`,
      reason: loc`An attribute Misc modifier stands only when the GC grants it.`
    };
  if ((m = SHEET_MISC.exec(path)) && !BLOCKED.has(m[1]))
    return {
      fieldPath: path,
      category: "override",
      label: loc`${(Object.hasOwn(miscLabels, m[1]) && miscLabels[m[1]]) || m[1]} Misc modifier`,
      reason: loc`A Misc modifier replaces the calculated total.`
    };
  if (path === "system.actionDice.value")
    return {
      fieldPath: path,
      category: "dice",
      label: loc`Action dice`,
      reason: loc`Action dice change through play, awards and the session refresh.`
    };
  if (path === "system.xp")
    return {
      fieldPath: path,
      category: "xp",
      label: loc`Experience points`,
      reason: loc`XP is awarded when the GC settles a mission.`
    };
  if (Object.hasOwn(POOLS, path))
    return {
      fieldPath: path,
      category: "override",
      label: POOLS[path] === "vitality" ? loc`Current vitality` : loc`Current wounds`,
      reason: loc`A pool does not rise above its maximum.`
    };
  return null;
}

/**
 * True when `value` on a followed field is within the standard rule for this actor.
 * A point-buy field is judged with the rest of the build as it stands, so every changed attribute of an
 * overspent build counts until the budget fits again. A field this module does not follow is never judged.
 */
export function isTrackedFieldRuleValid(actor, fieldPath, value) {
  const path = String(fieldPath ?? "");
  const system = actor?.system ?? {};
  const next = number(value);
  let m;
  if ((m = ABILITY_BASE.exec(path))) {
    if (!Number.isInteger(next) || next < 8 || next > 18) return false;
    const remaining = Number(system.pointBuy?.remaining);
    if (!Number.isFinite(remaining)) return true;
    const current = number(read(actor?._source ?? actor, path) ?? system.abilities?.[m[1]]?.base);
    const before = abilityCost(current),
      after = abilityCost(next);
    if (current === next || typeof before !== "number" || typeof after !== "number") return remaining >= 0;
    return remaining + before - after >= 0;
  }
  if ((m = ABILITY_MISC.exec(path))) {
    if (!Number.isFinite(next) || next === 0) return true;
    return Math.abs(next) <= 20 && system.abilities?.[m[1]]?.miscGrantedValue === next;
  }
  if ((m = SHEET_MISC.exec(path))) return BLOCKED.has(m[1]) || !Number.isFinite(next) || next === 0;
  if (Object.hasOwn(POOLS, path)) {
    const max = Number(system[POOLS[path]]?.max);
    return !Number.isFinite(next) || !Number.isFinite(max) || next <= max;
  }
  return true;
}

/** The guard's rule check: same test, with the argument order `guardProtectedFlagsUpdate` calls it by. */
export const isFieldRuleValid = (actor, fieldPath, value) => isTrackedFieldRuleValid(actor, fieldPath, value);
