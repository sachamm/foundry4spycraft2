import { campaignRules } from "./campaign-rules.mjs";
import { preparedResistanceSource } from "./resistances.mjs";
import { loc } from "../i18n.mjs";
import { campaignStressPolicy, campaignStressDamage } from "./campaign-combat.mjs";
import { Refusal } from "../error-notices.mjs";
/** p.333 resistance still applies to stress; p.339 stress bypasses all DR. */
export function stressDefenseSource(system) {
  return {
    ...preparedResistanceSource(system, "stress"),
    noFear: structuredClone(system.survivalStats.noFear ?? null),
    ...(campaignStressPolicy(system.campaignEffects ?? campaignRules())
      ? { campaignStressPolicy: campaignStressPolicy(system.campaignEffects ?? campaignRules()) }
      : {})
  };
}
export const stressDefenseSourceSnapshot = system => JSON.stringify(stressDefenseSource(system));
export const fireStressDefenseSourceSnapshot = system =>
  JSON.stringify([stressDefenseSource(system), system.activeFeatNames?.includes("Firefighter Training") === true]);
export function stressDefensePlan(system, rawDamage, { fromFire = false, campaignAdjusted = false } = {}) {
  if (!Number.isSafeInteger(rawDamage) || rawDamage < 0)
    throw new Refusal(loc`Enter safe nonnegative whole stress damage before prepared resistance.`);
  if (typeof fromFire !== "boolean") throw new Refusal(loc`Confirm whether this stress damage was caused by fire.`);
  if (typeof campaignAdjusted !== "boolean")
    throw new Refusal(loc`Confirm whether campaign stress modifiers are already included.`);
  const source = stressDefenseSource(system),
    firefighter = fromFire && system.activeFeatNames?.includes("Firefighter Training") === true,
    campaign = campaignStressDamage(
      rawDamage,
      campaignAdjusted ? null : source.campaignStressPolicy,
      firefighter ? [0.5] : []
    ),
    adjustedDamage = campaign.adjustedDamage,
    resisted = source.resistance === "all" ? adjustedDamage : Math.min(adjustedDamage, source.resistance),
    netDamage = adjustedDamage - resisted;
  return {
    version: 1,
    kind: "stress",
    rawDamage,
    ...source,
    ...(source.campaignStressPolicy || campaignAdjusted
      ? { campaign: { ...campaign, alreadyApplied: campaignAdjusted } }
      : {}),
    ...(fromFire
      ? {
          fire: {
            confirmed: true,
            firefighter,
            source: firefighter ? "Firefighter Training" : null,
            adjustedDamage,
            reduction: rawDamage - adjustedDamage,
            rounding: "down"
          }
        }
      : {}),
    ...(source.campaignStressPolicy && !campaignAdjusted
      ? { campaignQuality: { multiplier: campaign.multiplier, before: rawDamage, after: adjustedDamage } }
      : {}),
    armorPiercing: "all",
    damageReductionApplied: 0,
    resisted,
    netDamage,
    companionEffectsNegated: netDamage === 0 && (!firefighter || adjustedDamage > 0 || rawDamage === 0)
  };
}
