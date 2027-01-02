/**
 * Pure leaf helper for computing any skill's total with any of the 6 attributes without mutating
 * `skill.totals` or `skill.checkTotals` (and without introducing heavy transitive imports into bonus-breakdown.mjs).
 */
import { conditionRollPenalties, conditionSkillPenalty } from "./attributes.mjs";
import { intrinsicSkillPenaltyDelta, skillPenaltyEntries } from "./skill-penalties.mjs";

export const ALL_ABILITIES = Object.freeze(["str", "dex", "con", "int", "wis", "cha"]);

const APPEARANCE_SKILLS = new Set(["cultures", "impress", "networking", "profession"]);

function stackBonuses(entries) {
  let total = 0;
  const groups = new Map();
  for (const e of entries) {
    if (!e.type || e.type === "unnamed" || e.type === "dodge") total += e.value;
    else {
      const group = groups.get(e.type) ?? [];
      group.push(e.value);
      groups.set(e.type, group);
    }
  }
  for (const group of groups.values()) total += Math.max(0, ...group) + Math.min(0, ...group);
  return total;
}

function bonusCondition(system, normal) {
  const c = system.conditionContext ?? {};
  const state = c.incompetent === true ? "incompetent" : c.baffled === true ? "baffled" : "";
  const total = state === "incompetent" ? 0 : state === "baffled" ? Math.ceil(normal / 2) || 0 : normal;
  return { state, normal, total, adjustment: total - normal };
}

function activeCheapShotPenalty(system, ability) {
  const scene = String(system.usagePeriods?.scene ?? "initial");
  const rows = Array.isArray(system.cheapShots) ? system.cheapShots : [];
  const hit = rows.find(r => r && r.scene === scene && !r.recovered && r.choice === ability);
  return hit ? -2 * (hit.doubled === true ? 2 : 1) : 0;
}

function checkPenaltyFor(system, ability) {
  return (
    activeCheapShotPenalty(system, ability) +
    conditionRollPenalties(system).skill +
    conditionSkillPenalty(system, ability)
  );
}

/**
 * Compute an exact skill total row for ANY of the 6 attributes without mutating `skill.totals` / `skill.checkTotals`.
 * Returns `null` when the skill or requested attribute score is missing/non-finite.
 */
export function skillTotalForAbility(system, key, ability) {
  const skill = system?.skillTotals?.[key];
  if (!skill || !ability) return null;
  const precomputed = [...(skill.totals ?? []), ...(skill.checkTotals ?? [])].find(r => r.ability === ability);
  if (precomputed) return { ...precomputed, customAbility: false };
  if (!ALL_ABILITIES.includes(ability)) return null;
  const targetMod = system?.abilities?.[ability]?.mod;
  if (!Number.isFinite(targetMod)) return null;
  const base = skill.totals?.[0];
  if (!base) return null;
  const baseAbility = base.ability;
  const baseMod = system?.abilities?.[baseAbility]?.mod;
  const baseNormal =
    base.normalSkillBonus ?? (Number.isFinite(base.total) ? base.total - checkPenaltyFor(system, baseAbility) : NaN);
  if (!Number.isFinite(baseNormal) || !Number.isFinite(baseMod)) return null;

  const normalSkillBonus = baseNormal - baseMod + targetMod;
  const halveSkillPenalties = (system.campaignEffects?.skillPenaltyDivisor ?? 1) === 2;
  const rawMiscEntries = skill.bonusEntries ?? [];
  let condDelta = 0;
  if (halveSkillPenalties && rawMiscEntries.length) {
    const condEntries =
      system.conditionContext?.sickened === true
        ? rawMiscEntries.filter(e => !(e.source === "Sickened" && e.value === -2))
        : rawMiscEntries;
    condDelta = stackBonuses(skillPenaltyEntries(system, condEntries)) - stackBonuses(condEntries);
  }
  const appearanceMod = APPEARANCE_SKILLS.has(key) ? (system.lifestyleAppearance ?? 0) : 0;
  const storedMisc = system.skills?.[key]?.misc ?? skill.misc ?? 0;
  const intrinsicDelta = halveSkillPenalties
    ? intrinsicSkillPenaltyDelta(system, ability, storedMisc, appearanceMod)
    : 0;
  const condition = bonusCondition(system, normalSkillBonus + condDelta + intrinsicDelta);
  const checkPenalty = checkPenaltyFor(system, ability);
  return {
    ability,
    normalSkillBonus,
    skillBonus: condition.total,
    conditionBonusAdjustment: condition.adjustment,
    checkPenalty,
    total: condition.total + checkPenalty,
    customAbility: true
  };
}
