import { fallingStress } from "./damage-types.mjs";
import { loc } from "../i18n.mjs";
import { campaignStressDamage } from "./campaign-combat.mjs";
import { Refusal } from "../error-notices.mjs";

/** Resolve the saved fall distances, surface and Acrobatics outcome before armor or damage resistance. */
export function fallingDamagePlan(
  proof,
  {
    surface = "solid",
    diving = false,
    waterDepthFeet = 0,
    result,
    succeeded,
    dice = null,
    damageDivisor = 1,
    stressCampaignPolicy = null
  } = {}
) {
  if (
    !proof ||
    proof.version !== 1 ||
    !Number.isFinite(proof.actualDistanceFeet) ||
    proof.actualDistanceFeet < 0 ||
    proof.actualDistanceFeet > Number.MAX_SAFE_INTEGER ||
    !Number.isFinite(proof.damageDistanceFeet) ||
    proof.damageDistanceFeet < 0 ||
    proof.damageDistanceFeet > proof.actualDistanceFeet ||
    !Number.isSafeInteger(proof.perDieReduction ?? 0) ||
    (proof.perDieReduction ?? 0) < 0
  )
    throw new Refusal(loc`Review the fall distances and per-die reductions.`);
  if (!["solid", "fluid"].includes(surface) || typeof diving !== "boolean" || !Number.isFinite(result))
    throw new Refusal(loc`Choose a solid or fluid landing and a logged Acrobatics result.`);
  if (![1, 2].includes(damageDivisor)) throw new Refusal(loc`Review the falling damage modifier.`);
  if (
    diving &&
    (surface !== "fluid" || !Number.isFinite(waterDepthFeet) || waterDepthFeet < proof.actualDistanceFeet / 3)
  )
    throw new Refusal(
      loc`A dive needs water at least 10 feet deep per 30 feet fallen. Otherwise resolve an ordinary fluid landing.`
    );
  const dc = diving ? 15 + 5 * Math.floor(proof.actualDistanceFeet / 25) : 20;
  if (succeeded != null && typeof succeeded !== "boolean")
    throw new Refusal(loc`Review the confirmed Falling outcome.`);
  const success = succeeded ?? result >= dc,
    count = success && diving ? 0 : Math.min(20, Math.floor(proof.damageDistanceFeet / 10)),
    kind = surface === "fluid" ? "subdual" : "lethal";
  if (
    dice !== null &&
    (!Array.isArray(dice) || dice.length !== count || dice.some(n => !Number.isSafeInteger(n) || n < 1 || n > 6))
  )
    throw new Refusal(loc`Record one d6 result from 1 to 6 for each falling damage die.`);
  const adjustedDice = dice?.map(n => Math.max(1, n - (proof.perDieReduction ?? 0))) ?? null,
    total = adjustedDice?.reduce((n, value) => n + value, 0) ?? null,
    checkReduction = success && !diving ? Math.max(0, Math.floor(result / 4)) : 0;
  return {
    version: 1,
    actualDistanceFeet: proof.actualDistanceFeet,
    damageDistanceFeet: proof.damageDistanceFeet,
    surface,
    diving,
    ...(diving ? { waterDepthFeet } : {}),
    result,
    dc,
    succeeded: success,
    diceCount: count,
    armorPiercing: Math.floor(proof.actualDistanceFeet / 10),
    kind,
    dice,
    adjustedDice,
    checkReduction,
    ...(damageDivisor === 2 ? { damageDivisor } : {}),
    ...(stressCampaignPolicy ? { stressCampaignPolicy } : {}),
    impact: total === null ? null : Math.floor(Math.max(count, total - checkReduction) / damageDivisor),
    stress:
      kind === "lethal"
        ? campaignStressDamage(
            fallingStress(Math.floor(proof.actualDistanceFeet), count),
            stressCampaignPolicy,
            damageDivisor === 2 ? [0.5] : []
          ).adjustedDamage
        : 0,
    sprawled: !success
  };
}
