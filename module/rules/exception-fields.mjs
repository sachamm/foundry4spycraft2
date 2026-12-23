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
/** Skill points spent at career level 1, by skill: the only career level whose purchases are creation choices. */
const LEVEL1_SKILL = /^system\.progression\.0\.skills\.([a-zA-Z0-9_]+)$/;
/** What the rules engine reports about one skill's purchase that makes it stand outside the standard rule. */
const SKILL_FINDINGS = new Set(["allocation", "point-cost", "rank-limit"]);

/** The skill a followed level-1 purchase path names, or null for any other path. */
export const level1SkillKey = fieldPath => LEVEL1_SKILL.exec(String(fieldPath ?? ""))?.[1] ?? null;
/** The followed path of one skill's level-1 purchase. */
export const level1SkillPath = key => `system.progression.0.skills.${key}`;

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
  if ((m = LEVEL1_SKILL.exec(path)) && !BLOCKED.has(m[1]))
    return {
      fieldPath: path,
      category: "creation",
      label: loc`${(globalThis.CONFIG?.SPYCRAFT ?? SPYCRAFT).skills?.[m[1]]?.name ?? m[1]} skill points at level 1`,
      reason: loc`Level 1 skill points must fit the class budget and each skill's rank limit.`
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
  if ((m = LEVEL1_SKILL.exec(path))) {
    // A skill with nothing spent on it is not stored at all, so a missing value is 0 points.
    const points = value === "" || value == null ? 0 : next;
    if (!Number.isInteger(points) || points < 0) return false;
    const level = system.skillPoints?.[0];
    if (!level) return true;
    const stored = number(read(actor?._source ?? actor, path));
    const current = Number.isFinite(stored) ? stored : 0;
    // Judged with the rest of the level's purchases as they stand, like a point-buy score: every changed skill of
    // an overspent level counts until the budget fits again.
    const remaining = Number(level.remaining);
    if (Number.isFinite(remaining) && remaining + current - points < 0) return false;
    // Rank limits and point costs are the engine's to work out; its findings stand for the skill as stored.
    return (
      points === 0 ||
      !(system.skillPurchaseIssues ?? []).some(
        issue => issue?.level === 1 && issue.skill === m[1] && SKILL_FINDINGS.has(issue.code)
      )
    );
  }
  if (Object.hasOwn(POOLS, path)) {
    const max = Number(system[POOLS[path]]?.max);
    return !Number.isFinite(next) || !Number.isFinite(max) || next <= max;
  }
  return true;
}

/** The guard's rule check: same test, with the argument order `guardProtectedFlagsUpdate` calls it by. */
export const isFieldRuleValid = (actor, fieldPath, value) => isTrackedFieldRuleValid(actor, fieldPath, value);
