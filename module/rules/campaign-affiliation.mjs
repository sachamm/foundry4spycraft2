import { loc } from "../i18n.mjs";
import { Refusal } from "../error-notices.mjs";

/** Campaign affiliation constrains gear rules and the currency used for standing (p.407). */
export function campaignAffiliationProblem(system = {}, effects = {}) {
  if (system.companionOf?.ownerUuid) return null;
  const rules = effects.gearRules;
  if (!["faction", "freelance", "hybrid"].includes(rules)) return null;
  if (!["faction", "freelance"].includes(system.affiliationType))
    return loc`Choose Faction or Freelance affiliation before using campaign gear and standing.`;
  if (rules !== "hybrid" && system.affiliationType !== rules)
    return loc`This campaign requires ${rules === "faction" ? "Faction" : "Freelance"} affiliation; review the character's selection.`;
  return null;
}

export function campaignStandingCurrency(system, effects = {}, fallback = "reputation") {
  if (system?.companionOf?.ownerUuid) throw new Refusal(loc`PC standing rewards do not apply to a companion.`);
  const problem = campaignAffiliationProblem(system, effects);
  if (problem) throw new Refusal(problem);
  if (["faction", "freelance", "hybrid"].includes(effects.gearRules))
    return system.affiliationType === "freelance" ? "netWorth" : "reputation";
  if (!["reputation", "netWorth"].includes(fallback)) throw new Refusal(loc`Choose Reputation or Net Worth.`);
  return fallback;
}
