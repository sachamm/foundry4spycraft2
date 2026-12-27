import { classFeatureLevels } from "./class-features.mjs";
import { uncannyDodgePlan, reflexDamagePlan } from "./save-avoidance.mjs";
export { uncannyDodgePlan, evasionPlan, evasionSaveContext, reflexDamagePlan } from "./save-avoidance.mjs";
import { gladiatorsDefense } from "./campaign-rules.mjs";
import { rollPipeline } from "./roll-pipeline.mjs";
import { MODIFIER_IDS } from "./attack-defense-ledger.mjs";
import { whirlingStancePlan } from "./whirling-stance.mjs";
import { sharpshooterDefensePlan } from "./sharpshooter.mjs";
import { guardDefensePlan } from "./guard.mjs";
import { whateversHandyBonus } from "./gear.mjs";
import { greatSwordDefensePlan } from "./great-sword-defense.mjs";
import { totalDefenseState } from "./total-defense.mjs";
import { coverPlan } from "./cover.mjs";
import { circlingDefensePlan } from "./knife-basics.mjs";
import { wrestlingDefense } from "./wrestling.mjs";
import { duelingChosenDodge } from "./dueling-basics.mjs";
import { knownSneakAttackImmunity } from "./sneak-attack.mjs";
import { attributeCollapsePlan, attributeDefensePlan } from "./attributes.mjs";
import { loc } from "../i18n.mjs";
import { specialistDefense, specialistDRIncrement } from "./weapon-specialist.mjs";
import { Refusal } from "../error-notices.mjs";
export function initiativeLossPlan(system, { loss, selfInflicted = false } = {}) {
  if (!Number.isSafeInteger(loss) || loss < 0 || typeof selfInflicted !== "boolean")
    throw new Refusal(
      loc`Enter a nonnegative whole Initiative Count loss and declare whether it comes from your own action.`
    );
  const uncanny = uncannyDodgePlan(system),
    halved = uncanny.halveIncomingInitiative && !selfInflicted;
  return { listedLoss: loss, selfInflicted, halved, loss: halved ? Math.floor(loss / 2) : loss, grade: uncanny.grade };
}
/** Read-only incoming-attack context. Does not resolve attacks, damage or Coup de Grace. */
export function incomingDefensePlan(system, options = {}) {
  const {
    flatFooted = false,
    invisibleAttacker = false,
    flanked = false,
    securityDevice = false,
    adjacent = false,
    withinMeleeRange = false,
    ranged = false,
    coupDeGraceException = false,
    coupDeGraceExceptionSource = "",
    sensoryDefenseBonus = 0
  } = options;
  const resolvedSensoryDefense = Number.isSafeInteger(sensoryDefenseBonus) ? sensoryDefenseBonus : 0;
  const whirling = whirlingStancePlan(system, {
    flanked: flanked && !uncannyDodgePlan(system).cannotBeFlanked,
    attackerLevel: options.whirlingAttackerLevel ?? null
  });
  const totalDefense = totalDefenseState(system);
  if (totalDefense.needsReview) throw new Refusal(totalDefense.reason);
  if (
    [
      flatFooted,
      invisibleAttacker,
      flanked,
      securityDevice,
      adjacent,
      withinMeleeRange,
      ranged,
      coupDeGraceException
    ].some(v => typeof v !== "boolean")
  )
    throw new Refusal(loc`Declare each incoming-attack circumstance.`);
  if (
    coupDeGraceException &&
    (typeof coupDeGraceExceptionSource !== "string" ||
      !coupDeGraceExceptionSource.trim() ||
      coupDeGraceExceptionSource.length > 500)
  )
    throw new Refusal(loc`Name the character option permitting Coup de Grace without helplessness.`);
  if (!Number.isFinite(system.defense?.total) || !Number.isFinite(system.abilities?.dex?.mod))
    throw new Refusal(loc`Prepare the character Defense before checking an attack.`);
  const uncanny = uncannyDodgePlan(system),
    manual = system.conditionContext ?? {},
    collapse = system.attributeCollapse ?? attributeCollapsePlan(system);
  const attackFlatFooted =
    (typeof options.flatFootedAtAttack === "boolean" ? options.flatFootedAtAttack : manual.flatFooted) || flatFooted;
  const state = attributeDefensePlan({
    ...system,
    uncannyDodge: uncanny,
    conditionContext: {
      ...manual,
      flatFooted: attackFlatFooted
    }
  });
  const vulnerable = state.vulnerable || invisibleAttacker,
    dexterity = state.vulnerable
      ? state.dexterity
      : invisibleAttacker && !uncanny.retainDexterity
        ? Math.min(0, system.abilities.dex.mod)
        : system.abilities.dex.mod;
  const ignoreDodge = vulnerable || options.damageType === "laser" || options.laser === true;
  const dodgeLost = ignoreDodge ? (system.defense.dodgeBonuses ?? 0) : 0;
  const securityBonus = securityDevice ? uncanny.securityBonus : 0;
  const triggerman = classFeatureLevels(system)?.triggerman ?? 0,
    eyeOfStorm = adjacent && triggerman >= 4 ? 3 : 0;
  const foibles = specialistDefense(system, options.weaponProficiency);
  const specialistDodge = ignoreDodge ? 0 : foibles.dodge;
  const extraDodge = (ignoreDodge ? 0 : eyeOfStorm) + specialistDodge;
  const circling = circlingDefensePlan({
    ...options.circling,
    ranged,
    dodgeBonus: ignoreDodge ? 0 : (system.defense.dodgeBonuses ?? 0) + extraDodge
  });
  const cover = coverPlan({ ...options.cover, defenderSystem: system, ranged });
  const sharpshooter = sharpshooterDefensePlan(system, { ...options.cover, ranged }),
    greatSword = greatSwordDefensePlan(system, { ranged }),
    guard = guardDefensePlan(system, { ranged }),
    wrestling = wrestlingDefense(system, { adjacent, ranged }),
    // Whatever's Handy (Brawler): the same bonus to Defense while an improvised weapon is readied.
    whateversHandy = system.readiedImprovised === true ? whateversHandyBonus(system) : 0,
    dueling = ignoreDodge ? 0 : duelingChosenDodge(system, options.fromDuelingOpponent),
    // Anticipate (p.354): the dodge bonus recorded against this attacker, checked by the caller.
    anticipate =
      ignoreDodge || !Number.isSafeInteger(options.anticipateDodge) ? 0 : Math.max(0, options.anticipateDodge);
  const gladiators = gladiatorsDefense(system, ranged);
  const breakdown = [
    { label: loc`Sheet Defense`, value: system.defense.total },
    { label: loc`Restore sheet dodge before checking this attack`, value: system.defense.dodgeLost ?? 0 },
    { label: loc`DEX adjustment`, value: dexterity - (system.defense.dexterity ?? system.abilities.dex.mod) },
    { label: loc`Dodge removed for this attack`, value: -dodgeLost },
    { label: loc`Cover`, value: cover.defenseBonus },
    { label: loc`Lighting and visibility`, value: resolvedSensoryDefense },
    { label: loc`Gladiators`, value: gladiators },
    { label: loc`Circling or Shifting Stance`, value: -circling.dodgeReduction },
    { label: loc`Sharpshooter Basics`, value: -sharpshooter.sizeReduction },
    { label: loc`Guard`, value: guard.bonus },
    { label: loc`Whatever's Handy`, value: whateversHandy },
    { label: loc`Wrestling Basics`, value: wrestling },
    { label: loc`Dueling Basics`, value: dueling },
    { label: loc`Anticipate`, value: anticipate },
    { label: loc`Greatsword`, value: greatSword.increment },
    { label: loc`Security device`, value: securityBonus },
    { label: loc`Eye of the Storm`, value: ignoreDodge ? 0 : eyeOfStorm },
    { label: loc`Foibles`, value: specialistDodge }
  ].filter((part, index) => index === 0 || part.value !== 0);
  const total = breakdown.reduce((sum, part) => sum + part.value, 0);
  const restrictedException =
    manual.held ||
    manual.pinned ||
    manual.paralyzed ||
    manual.unconscious ||
    system.mentalLeapState?.unconscious ||
    collapse.conditions.some(c => ["Paralyzed", "Unconscious"].includes(c));
  const stickyFingers =
    adjacent === true &&
    system.activeFeatNames?.includes("Rolling Supremacy") === true &&
    system.totalDefenseState?.active === true;
  const pinnedAttackerBonus = manual.pinned === true && adjacent && !ranged ? 4 : 0;
  const crouchedAttackerPenalty = manual.crouched === true && ranged && !adjacent ? -1 : 0,
    proneAttackerPenalty = manual.prone === true && ranged && !adjacent ? -2 : 0;
  const includedModifierIds = [];
  if (cover.defenseBonus) includedModifierIds.push(MODIFIER_IDS.COVER);
  if (resolvedSensoryDefense) includedModifierIds.push(MODIFIER_IDS.SENSORY_DEFENSE);
  if (vulnerable) includedModifierIds.push(MODIFIER_IDS.VULNERABLE_TARGET);
  if (pinnedAttackerBonus) includedModifierIds.push(MODIFIER_IDS.PINNED_ADJACENT_MELEE);
  if (crouchedAttackerPenalty) includedModifierIds.push(MODIFIER_IDS.CROUCHED_RANGED_NON_ADJACENT);
  if (proneAttackerPenalty) includedModifierIds.push(MODIFIER_IDS.PRONE_RANGED_NON_ADJACENT);
  if (manual.blinded === true || manual.sleeping === true) includedModifierIds.push(MODIFIER_IDS.BLINDED_TARGET);
  if (state.helpless && (withinMeleeRange || adjacent)) includedModifierIds.push(MODIFIER_IDS.HELPLESS_TARGET);
  return {
    includedModifierIds,
    sensoryDefenseBonus: resolvedSensoryDefense,
    circling,
    specialistDodge,
    specialistDR: foibles.damageReduction,
    whirling,
    sharpshooter,
    guard,
    greatSword,
    cover,
    armorMasteryRequiresHelpless: system.armorFeatRules?.coupDeGraceRequiresHelpless === true,
    sneakAttackImmune: knownSneakAttackImmunity(system).immune,
    anticipate,
    // Sticky Fingers (Rolling Supremacy, p.187): DR 5/— against adjacent opponents during Total Defense.
    stickyFingersDR: stickyFingers ? 5 : 0,
    foibles,
    gladiators,
    listedDR:
      (stickyFingers || foibles.damageReduction) && system.armorDRByAttack
        ? Object.fromEntries(
            Object.entries(system.armorDRByAttack).map(([k, v]) => [
              k,
              v + (stickyFingers ? 5 : 0) + specialistDRIncrement(system, k, options.weaponProficiency)
            ])
          )
        : (system.armorDRByAttack ?? null),
    coupDeGraceException,
    coupDeGraceExceptionSource: coupDeGraceException ? coupDeGraceExceptionSource.trim() : "",
    pinnedAttackerBonus,
    proneAttackerPenalty,
    crouchedAttackerPenalty,
    total,
    breakdown,
    dexterity,
    dodgeLost,
    securityBonus,
    eyeOfStorm: ignoreDodge ? 0 : eyeOfStorm,
    vulnerable,
    helpless: state.helpless,
    flatFooted: !!attackFlatFooted && !uncanny.cannotBeFlatFooted,
    flanked: whirling.flanked && !uncanny.cannotBeFlanked,
    blindedAttackerBonus: manual.blinded === true || manual.sleeping === true ? 2 : 0,
    helplessAttackerBonus: state.helpless && (withinMeleeRange || adjacent) ? 4 : 0,
    attackerBonus:
      pinnedAttackerBonus +
      proneAttackerPenalty +
      crouchedAttackerPenalty +
      (manual.blinded === true || manual.sleeping === true ? 2 : 0) +
      (state.helpless && (withinMeleeRange || adjacent) ? 4 : 0),
    coupDeGraceEligible:
      adjacent &&
      (state.helpless || coupDeGraceException) &&
      (uncanny.grade < 5 || !!restrictedException) &&
      (!system.armorFeatRules?.coupDeGraceRequiresHelpless || state.helpless),
    uncanny,
    notes: [
      ...(options.damageType === "laser" ? [loc`Laser attacks ignore dodge bonuses to Defense (p.338).`] : []),
      ...(foibles.damageReduction
        ? [
            loc`Foibles: +${specialistDodge} dodge and 1 class damage reduction against this weapon; natural quality damage reduction remains an alternative (p.49).`
          ]
        : []),
      ...(whirling.stance
        ? [
            loc`Whirling Stance: career level ${whirling.defenderLevel}; ${whirling.declared ? loc`this attacker level ` + whirling.attackerLevel + (whirling.prevented ? loc` cannot flank you.` : loc` retains ordinary flanking eligibility.`) : loc`review the attacker’s career level if flanking is declared.`} No unconditional Defense bonus (p.179).`
          ]
        : []),
      ...(wrestling ? [loc`Wrestling Basics: +1 to Defense against this adjacent opponent (p.189).`] : []),
      ...(whateversHandy ? [loc`Whatever's Handy: +${whateversHandy} Defense with an improvised weapon readied.`] : []),
      ...(dueling ? [loc`Dueling Basics: +2 dodge against the opponent you chose this round (p.178).`] : []),
      ...(anticipate ? [loc`Anticipate: +${anticipate} dodge against this opponent (p.354).`] : []),
      ...(circling.shifting
        ? [
            circling.active
              ? loc`Shifting Stance: against this unarmed attack your dodge bonus to Defense +${circling.originalDodgeBonus} becomes +${circling.retainedDodgeBonus}, rounded up (p.186).`
              : loc`Shifting Stance: no reduction (${circling.unarmedConfirmed ? loc`no positive dodge bonus applies` : loc`the attack was not confirmed as unarmed`}) (p.186).`
          ]
        : circling.stance
          ? [
              circling.active
                ? loc`Circling Stance: this melee attacker has an empty square beside it, so your dodge bonus +${circling.originalDodgeBonus} becomes +${circling.retainedDodgeBonus}, rounded up, against this attack (p.179).`
                : loc`Circling Stance: no reduction (${circling.unoccupiedAdjacentConfirmed ? loc`no positive dodge bonus applies to this attack` : loc`no unoccupied square adjacent to the attacker was confirmed`}) (p.179).`
            ]
          : []),
      ...(sharpshooter.active
        ? [
            loc`Sharpshooter Basics: target Size Defense bonus +${sharpshooter.originalSizeBonus} becomes +${sharpshooter.retainedSizeBonus}, rounded down, against this ranged attack (p.182).`
          ]
        : []),
      ...(guard.bonus
        ? [
            loc`Guard (GAR): +${guard.bonus} Defense against this melee/unarmed attack from ${guard.weapons.map(w => w.name + " (+" + w.bonus + ")").join(", ")}; two readied weapons stack with proficiency (p.301); not gear or dodge bonuses.`
          ]
        : []),
      ...(greatSword.source
        ? [
            loc`Great Sword Basics: +2 gear Defense against this melee attack; existing gear bonus +${greatSword.existingGearBonus}, additional Defense +${greatSword.increment} (pp.179,329). This is not a dodge bonus.`
          ]
        : []),
      // Standing notes print only for the case they are about.
      ...(manual.pinned || manual.held
        ? [loc`Pinned grants adjacent unarmed/melee attackers +4; Held alone grants no such bonus (p.342).`]
        : []),
      ...(state.helpless || coupDeGraceException
        ? [
            loc`The helpless-target +4 applies only in Melee Range. Coup de Grace normally needs an adjacent helpless foe and its full action or shot; this doesn't resolve it.`
          ]
        : []),
      ...(system.armorFeatRules?.coupDeGraceRequiresHelpless
        ? [
            loc`Armor Mastery prevents other character options from permitting Coup de Grace against a non-helpless wearer.`
          ]
        : []),
      ...(invisibleAttacker
        ? [
            loc`Invisible-attacker blindness also affects vision checks and other attack effects; those are separate from this Defense calculation.`
          ]
        : [])
    ]
  };
}

/** A recorded save's damage adjustment; the GC identifies sources that normally allow a save for half. */
export function savingThrowDamagePlan(check, options = {}) {
  const { damage, normalSuccessDamage, succeeded = check.successConfirmed, successHalves = false } = options;
  if (check.checkKind !== "save" || !["ref", "fort", "will"].includes(check.checkId) || check.superseded)
    throw new Refusal(loc`Choose an original save.`);
  if (typeof succeeded !== "boolean" || typeof successHalves !== "boolean")
    throw new Refusal(loc`Choose the save outcome and whether the source halves damage on a success.`);
  if (typeof check.successConfirmed === "boolean" && succeeded !== check.successConfirmed)
    throw new Refusal(loc`The save outcome changed; use its currently confirmed outcome.`);
  if (
    ![damage, normalSuccessDamage].every(Number.isSafeInteger) ||
    damage < 0 ||
    normalSuccessDamage < 0 ||
    normalSuccessDamage > damage
  )
    throw new Refusal(
      loc`Enter whole source damage and ordinary successful-save damage between zero and the source damage.`
    );
  if (successHalves && ![Math.floor(damage / 2), Math.ceil(damage / 2)].includes(normalSuccessDamage))
    throw new Refusal(loc`A save for half must use the source rule's half-damage amount.`);
  const recorded = check.campaignSaveContext;
  if (recorded && (recorded.version !== 1 || typeof recorded.ignoreSuccessfulHalfSave !== "boolean"))
    throw new Refusal(loc`Review the save's logged campaign policy.`);
  const ordinary = succeeded ? normalSuccessDamage : damage;
  const evasion =
    check.checkId === "ref" && check.evasionContext
      ? reflexDamagePlan(check, { ...options, succeeded })
      : {
          damage,
          normalSuccessDamage,
          succeeded,
          ordinary,
          total: ordinary,
          evaded: false,
          halved: false,
          context: null
        };
  const blockbuster = succeeded && successHalves && recorded?.ignoreSuccessfulHalfSave === true;
  return { ...evasion, total: blockbuster ? 0 : evasion.total, blockbuster };
}

// Uncanny Dodge against a security device as part of a Reflex save plan.
rollPipeline.register({
  id: "securityDeviceSaveTerm",
  kinds: ["save"],
  order: 9470,
  terms({ system, saveKey, input }) {
    const bonus = saveKey === "ref" && input.securityDevice === true ? uncannyDodgePlan(system).securityBonus : 0;
    return {
      rowAt: 80,
      rows: [[loc`Security device`, bonus]],
      flavorAt: 60,
      flavor: bonus ? loc` — Uncanny Dodge/security device +${bonus}` : "",
      options: { securityBonus: bonus }
    };
  }
});

// Recorded on the posted check as the roll was given them.
rollPipeline.register({ id: "defenseRecord", order: 9655, record: ["evasionContext", "campaignSaveContext"] });
