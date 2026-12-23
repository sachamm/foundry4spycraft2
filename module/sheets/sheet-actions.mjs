/**
 * Lazy-loaded sheet action workflows. Every export here is only invoked when a user clicks an action button on an
 * actor sheet, so bundling them into a single dynamic chunk keeps ~55 dialog/workflow modules off initial world load.
 */
export { openGlossary } from "../apps/glossary.mjs";
export { confirmRuleExceptions, openExceptionLogDialog } from "../apps/exception-dialog.mjs";
export { editPortrait } from "../apps/portrait-picker.mjs";
export { manageNpcPackages } from "../apps/npc-packages.mjs";
export { manageThreadNeedle } from "../apps/thread-needle.mjs";
export { takeStrikingAttack, reviewStrikingAttack } from "../apps/striking-stance.mjs";
export { recordFendMovement } from "../apps/fend.mjs";
export { manageTripOutcomes } from "../apps/trip-outcomes.mjs";
export { managePowerStanceInitiative } from "../apps/power-stance.mjs";
export { manageDrivingStance } from "../apps/driving-stance.mjs";
export { manageStanceDamage } from "../apps/stance-damage.mjs";
export { reviewStanceMovement } from "../apps/stance-movement.mjs";
export { reviewFeintBenefits } from "../apps/feint-review.mjs";
export { manageFeintOutcomes } from "../apps/feint-outcomes.mjs";
export { declareCombatStance, managePunishingDamage } from "../apps/combat-stance.mjs";
export { declareDarting, takeDartingFinalAttack, reviewDarting } from "../apps/darting.mjs";
export { declareSuperiorCover, reviewSuperiorCover } from "../apps/superior-cover.mjs";
export { settlePendingDamageSave } from "../apps/damage-settlement.mjs";
export { rollPendingDamageSave } from "../apps/damage-saves.mjs";
export { reviewDamageLedger, applyAccumulatedDamage } from "../apps/damage-ledger.mjs";
export { reviewHazardResolution } from "../apps/hazard-resolution-records.mjs";
export { checkAccumulatedDamage } from "../apps/accumulated-damage.mjs";
export { settleGrapple } from "../apps/combat-actions.mjs";
export {
  acidStep,
  endSurvivalHazard,
  endTypedExposure,
  exposureFailedSave,
  sufferTypedDamage,
  survivalSave
} from "../apps/damage-types.mjs";
export { cancelReady, coupDeGraceSave, recordAnticipate, standOff, tireResult } from "../apps/combat-options.mjs";
export { takeMobileOffense } from "../apps/mobile-offense.mjs";
export {
  transmitContagion,
  resumeContagionTransmission,
  discardContagionTransmission
} from "../apps/contagion-transmission.mjs";
export { reviewFireSource } from "../apps/fire-sources.mjs";
export { takeContempt } from "../apps/contempt.mjs";
export { takeCombatInstincts } from "../apps/combat-instincts.mjs";
export { takeDropFollowUp, reviewTriggeredAttacks } from "../apps/drop-follow-up.mjs";
export { takeOpportunist } from "../apps/opportunist.mjs";
export { grantFortunate } from "../apps/fortunate.mjs";
export { applyBlackCat } from "../apps/black-cat.mjs";
export { enterBerserkerRage, endBerserkerRage } from "../apps/berserker.mjs";
export { useGunslingersEye } from "../apps/gunslinger.mjs";
export { takeFireTeamSupremacy } from "../apps/team-final-attack.mjs";
export { declareDuelingBasics } from "../apps/dueling-basics.mjs";
export { declareFightDefensively, declareIntenseStance } from "../apps/fight-defensively.mjs";
export { declareSnakeStrike } from "../apps/snake-strike.mjs";
export { editIdentity, removeIdentity, enterIdentity, leaveIdentity } from "../apps/flawless-identity.mjs";
export { rollDisarmResponse } from "../apps/disarm-response.mjs";
export { takeMissTrick } from "../apps/miss-tricks.mjs";
export { rollCheapShot } from "../apps/cheap-shot.mjs";
export { rollDisarm } from "../apps/disarm.mjs";
export { declareTwoWeapon, reviewTwoWeapon, takeTwoWeaponFinalAttack } from "../apps/two-weapon.mjs";
export { checkNumericalAdvantage } from "../apps/numerical-advantage.mjs";
export { takeTotalDefense } from "../apps/total-defense.mjs";
export { checkCombatMovement } from "../apps/combat-movement.mjs";
export { activateCombatExpertise } from "../apps/combat-expertise.mjs";
export { checkReflexDamage } from "../apps/reflex-damage.mjs";
export { checkIncomingDefense } from "../apps/incoming-defense.mjs";
export { checkBurrowMaterial } from "../apps/burrow-material.mjs";
export { selectCakewalkSkills } from "../apps/cakewalk.mjs";
export { recordUncontrolledFall } from "../apps/falling-damage.mjs";
export { calculateRecoveryRates } from "../apps/recovery-rates.mjs";
export { restAndRecover, rollDying } from "../apps/healing.mjs";
export { planAmmunitionStockpile } from "../apps/ammunition-planner.mjs";
export { reviewActorRules } from "../apps/rules-refresh.mjs";
export { manageSceneDisposition } from "../apps/scene-disposition.mjs";
export { reviewSkillPurchasePolicy } from "../apps/skill-purchase-policy.mjs";
export { configureAbilityCounter, resetCustomAbilityPeriod } from "../apps/ability-counters.mjs";
