import { classFeatureLevels } from "./class-features.mjs";
import { triumphAt } from "./check-candidates.mjs";
import { campaignRules, criticalInjuryCostShift, threatsAutoActivate } from "./campaign-rules.mjs";
import { appearanceCheckPlan } from "./appearance.mjs";
import { cleaveCriticalPlan } from "./cleave.mjs";
import { finesseCriticalEligible } from "./finesse.mjs";
import { homeTurfSkillPlan } from "./terrain.mjs";
import { appliesToSkill } from "./limited-uses.mjs";
import { specialistApplies } from "./weapon-specialist.mjs";
import { loc } from "../i18n.mjs";
import { coverCriticalContext } from "./cover-interception.mjs";
/** Activation resources, pp.62,96–97,329–330. Effect and its table cost are adjudicated by the GC. */
/** A character Bloodbath does not cover: a standard NPC that has not been promoted (p.406). */
const bloodbathExcluded = system =>
  typeof system?.npcType === "string" &&
  !["special", "villain"].includes(system.npcType) &&
  !system.promoted &&
  !system.animalPartner;

/**
 * Bloodbath (p.406) on this card: a confirmed attack threat by a player or special character, not yet a critical
 * hit and not declined. Such a threat is a critical hit unless the attacker spends 1 action die.
 */
export function bloodbathPending(system, check, effects = campaignRules()) {
  return (
    check?.checkKind === "attack" &&
    check.threatConfirmed === true &&
    !check.criticalSuccess &&
    !check.criticalFailure &&
    !check.criticalDeclined &&
    !check.resolved &&
    !check.superseded &&
    !bloodbathExcluded(system) &&
    threatsAutoActivate(effects)
  );
}

export function criticalPlan(
  system,
  check,
  {
    kind = "success",
    baseCost = 1,
    effect = "",
    effectConfirmed = false,
    beforeDamage = false,
    opponent = false,
    lineOfSight = false,
    samePayer = true,
    available = 0,
    vehicleMountedConfirmed = false,
    legacyStandardTargetConfirmed = false,
    preset = "",
    criticalInjuryConfirmed = false,
    campaignEffects = system.campaignEffects ?? campaignRules()
  } = {}
) {
  const reject = reason => ({ blocked: true, reason });
  let coverScope = null;
  if (kind === "success" && check?.coverAwaiting) {
    try {
      const scoped = coverCriticalContext(check);
      check = scoped.check;
      coverScope = scoped.scope;
    } catch (error) {
      return reject(error.message);
    }
  }
  if (!check || check.resolved || check.superseded || check.criticalSuccess || check.criticalFailure)
    return reject(loc`This result has already been resolved, replaced or activated.`);
  if (
    check.checkKind === "save" &&
    !(
      kind === "success" &&
      check.oneInAMillion === true &&
      check.checkId === "fort" &&
      check.naturalDie === 20 &&
      check.forcedThreat === true
    )
  )
    return reject(
      loc`Saves cannot cause threats, errors or critical results, except the explicit One in a Million Fortitude threat (pp.50,347).`
    );
  if (!["success", "failure"].includes(kind)) return reject(loc`Choose a critical success or failure.`);
  if (kind === "success" && check.criticalDeclined)
    return reject(loc`The attacker spent an action die to decline this critical hit (p.406).`);
  if (kind === "success" && !check.threatConfirmed)
    return reject(loc`Confirm a successful threat before activating it.`);
  if (kind === "failure" && !check.errorConfirmed) return reject(loc`Confirm an error before activating it.`);
  if (kind === "success" && !samePayer)
    return reject(loc`A character must pay for their own critical success unless a specific rule allows otherwise.`);
  if (kind === "failure" && (samePayer || !opponent || !lineOfSight))
    return reject(loc`An opponent within line of sight must pay to activate this error (p.62).`);
  if (kind === "failure" && check.boostSpent > 0)
    return reject(loc`Error activation must be decided before the acting character boosts the result.`);
  // Gritty (p.406) can bring a Table of Ouch injury down to a table cost of 0 on an attack.
  const lowestCost = kind === "success" && check.checkKind === "attack" && criticalInjuryCostShift() < 0 ? 0 : 1;
  if (!Number.isSafeInteger(baseCost) || baseCost < lowestCost || (check.checkKind === "attack" && baseCost > 4))
    return reject(loc`Choose the effect’s whole-number table cost (1–4 for attack results).`);
  if (!effectConfirmed || !String(effect).trim())
    return reject(
      loc`Confirm the GC’s applicable critical effect and its base cost. No dice are spent when no critical effect is possible.`
    );
  if (kind === "success" && check.checkKind === "attack" && !beforeDamage)
    return reject(loc`A critical hit must be activated before damage is rolled (p.62).`);
  const recordedMount = check.attackContext?.vehicleMounted,
    vehicleMountDeclared =
      kind === "success" &&
      check.checkKind === "attack" &&
      typeof recordedMount !== "boolean" &&
      vehicleMountedConfirmed === true;
  const vehicleMounted = typeof recordedMount === "boolean" ? recordedMount : vehicleMountDeclared;
  const sources = [];
  let targetStandardDeclared = false,
    adjustment = 0,
    minimum = kind === "success" ? 0 : 1;
  if (kind === "success" && check.checkKind === "skill") {
    if (homeTurfSkillPlan(system, check.skillKey, { homeTurf: check.terrain?.homeTurf }).eligible) {
      adjustment--;
      sources.push("Home Turf –1");
    }
    if (
      check.skillKey === "tactics" &&
      check.checkId === "ambush" &&
      system.activeFeatNames?.includes("Ambush Supremacy")
    ) {
      adjustment--;
      sources.push("Ambush Supremacy –1");
    }
    const choices = new Map();
    for (const rule of system.skillFeatRules ?? [])
      if (
        rule.name === "Grand Skill Mastery" &&
        String(rule.choice ?? "").trim() &&
        appliesToSkill(rule, check.skillKey, check.focus)
      )
        choices.set(String(rule.choice).trim().toLowerCase(), String(rule.choice));
    for (const choice of choices.values()) {
      adjustment--;
      sources.push(`Grand Skill Mastery (${choice}) –1`);
    }
  }
  if (kind === "success" && check.checkKind === "attack") {
    if (
      (["hit.ouch", "hit.ouchAtZero"].includes(preset) || (!preset && criticalInjuryConfirmed === true)) &&
      campaignEffects.criticalInjuryActivationCost
    ) {
      const change = campaignEffects.criticalInjuryActivationCost;
      if (!Number.isSafeInteger(change)) return reject(loc`Review the campaign's critical-injury activation cost.`);
      adjustment += change;
      sources.push(loc`Campaign injury policy ${change >= 0 ? "+" : ""}${change}`);
    }
    if (check.attackContext?.damageType === "laser" || check.attackContext?.laser === true) {
      adjustment--;
      sources.push(loc`Laser damage –1`);
    }
    const cleave = cleaveCriticalPlan(system, check, { legacyStandardTargetConfirmed });
    if (cleave.blocked) return reject(cleave.reason);
    if (cleave.discount) {
      adjustment--;
      targetStandardDeclared = cleave.declared === true;
      sources.push(loc`Cleave Supremacy (standard target) –1`);
    }
    if (system.activeFeatNames?.includes("Finesse Supremacy") && finesseCriticalEligible(check)) {
      adjustment--;
      sources.push("Finesse Supremacy –1");
    }
    if (check.attackContext?.disarm?.active === true && system.activeFeatNames?.includes("Expert Disarm")) {
      adjustment--;
      sources.push("Expert Disarm –1");
    }
    if (
      vehicleMounted &&
      (system.classOptionSelections ?? []).some(e => e.classId === "wheelman" && e.name === "Most Lethal")
    ) {
      adjustment--;
      sources.push(loc`Most Lethal (vehicle-mounted weapon) –1`);
    }
    const triumphIncluded =
      check.triumphed && check.successConfirmed === true && check.effectiveTotal >= triumphAt(check);
    if (triumphIncluded) {
      adjustment--;
      sources.push(loc`Attack Triumph: one-die critical hit included`);
    }
    // Bloodbath (p.406): a player or special character's threat on a hit is a critical hit without paying its one
    // die; a dearer effect still costs the difference, and a Triumph's included critical is the same die.
    if (!triumphIncluded && !bloodbathExcluded(system) && threatsAutoActivate(campaignEffects)) {
      adjustment--;
      sources.push(loc`Bloodbath: one-die critical hit included (p.406)`);
    }
    if (
      system.activeFeatNames?.includes("Sharpshooter Supremacy") &&
      (check.attackContext?.ranged ||
        [
          "hurled",
          "exoticHurled",
          "handgun",
          "rifle",
          "shotgun",
          "submachineGun",
          "tactical",
          "guided",
          "indirectFire"
        ].includes(check.weaponProficiency))
    ) {
      adjustment--;
      sources.push("Sharpshooter Supremacy –1");
    }
    if (specialistApplies(system, { proficiency: check.weaponProficiency }, "Most Deadly")) {
      adjustment--;
      sources.push("Most Deadly –1");
    }
    if (
      (classFeatureLevels(system)?.grunt ?? 0) >= 8 &&
      ["tactical", "indirectFire"].includes(check.weaponProficiency)
    ) {
      adjustment--;
      sources.push("Overkill –1");
    }
  }
  if (kind === "failure") {
    if (check.cleanAndPolished) {
      adjustment++;
      sources.push("Clean and Polished +1");
    }
    const qualities = String(check.weaponQualities ?? ""),
      dependable = /\bDEP\b/.test(qualities),
      unreliable = /\bUNR\b/.test(qualities);
    if (dependable && !unreliable) {
      adjustment++;
      sources.push("Dependable +1");
    }
    if (unreliable && !dependable) {
      adjustment--;
      minimum = 0;
      sources.push("Unreliable –1 (minimum 0)");
    }

    const practice = Number(check.criticalFailureCostIncrease) || 0;
    if (practice > 0) {
      adjustment += practice;
      sources.push(`Practice Makes Perfect +${practice}`);
    }
    const appearance =
      check.checkKind === "skill"
        ? appearanceCheckPlan(
            system,
            check.skillKey,
            { id: check.checkId },
            { manhuntPrey: check.appearanceModifiers?.manhuntPrey === true }
          )
        : null;
    if (appearance?.criticalFailureDiscount) {
      adjustment--;
      minimum = Math.max(minimum, 1);
      sources.push("Simply Irresistible –1 (minimum 1)");
    }
    if (
      system.coreClassIds?.includes("wheelman") &&
      (check.checkId === "maneuver" || (check.skillKey === "mechanics" && check.checkId === "repair"))
    ) {
      adjustment++;
      sources.push("Driven +1");
    }
  }
  if (kind === "success" && check.blackCat?.toughLuck === true) {
    adjustment++;
    sources.push(loc`Tough Luck (Black Cat target) +1`);
  }
  // A Henchman or Mastermind is dearer to score a critical against (pp.447-448); recorded when the attack was rolled.
  const role = check.attackContext?.targetRole;
  if (kind === "success" && Number.isSafeInteger(role?.extraDiceToActivate) && role.extraDiceToActivate > 0) {
    adjustment += role.extraDiceToActivate;
    sources.push(loc`${role.label} target +${role.extraDiceToActivate}`);
  }
  const cost = Math.max(minimum, baseCost + adjustment);
  const maximumCost =
    kind === "failure" &&
    check.checkKind === "skill" &&
    Number.isSafeInteger(campaignEffects.skillErrorActivationMaximum)
      ? campaignEffects.skillErrorActivationMaximum
      : null;
  if (maximumCost !== null && cost > maximumCost)
    return reject(
      loc`This campaign limits the action dice spent on a skill error to ${campaignEffects.skillErrorActivationMaximum}. Choose a less costly effect.`
    );
  if (cost > available) return reject(loc`Not enough action dice remain in the paying character’s pool.`);
  return {
    blocked: false,
    cost,
    kind,
    baseCost,
    effect: String(effect).trim(),
    sources,
    ...(coverScope ? { coverScope } : {}),
    ...(maximumCost !== null ? { maximumCost } : {}),
    vehicleMounted,
    vehicleMountDeclared,
    ...(targetStandardDeclared ? { targetStandardDeclared: true } : {})
  };
}
