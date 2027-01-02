import { queueCriticalActivation } from "./rule-resource-scope.mjs";
/**
 * Registers every app-layer workflow called by actor document mixins (`module/documents/actor/workflows.mjs`).
 * The system entry point (and `module/apps/actor-prompts/index.mjs` for isolated actor tests) imports this once.
 */
import { callLazyUIWorkflow } from "./gc/gm-loader.mjs";
import { sealGCAdjudicationSecret, readGCAdjudicationSecret } from "./gc/client-secrets.mjs";
import { spendPastPool } from "./dice-shortfall.mjs";
import { registerActorWorkflows } from "../documents/actor/workflows.mjs";
import {
  payActionDieBenefitLocked,
  surchargeFundingControl,
  unrolledPaymentFundingControl
} from "./action-die-benefits.mjs";
import {
  payMultipartActionDiceLocked,
  reviewMultipartActionDice,
  markMultipartActionDieReview
} from "./action-die-payments.mjs";
import {
  spendWeaponShots,
  weaponAmmunition,
  weaponHasUnlimitedAmmunition,
  weaponShotsLeft
} from "./ammunition-use.mjs";
import { eligibleAttackDamageHits, makeAttackDamageProof } from "./attack-damage-benefits.mjs";
import {
  completeCharacterTarget,
  validateCharacterTarget,
  attackCharacterTargetChoices,
  observedAttackTargetChoices
} from "./character-target.mjs";
import { validateCheapShotTarget } from "./cheap-shot.mjs";
import { prepareStrafe } from "./fire-squares.mjs";
import { coverFire, suppressiveFire } from "./combat-actions.mjs";
import { endCombatStance } from "./combat-stance.mjs";
import { validateTripCounterIntent } from "./counter-trip.mjs";
import { damageTargetChoices, resolveDamageTarget, sneakAttackTargetSnapshot } from "./damage-target.mjs";
import { detectionObserverContext } from "./detection-observer.mjs";
import { feintTargetInput } from "./feint.mjs";
import {
  missionSettlementDefaults,
  reviewCrossroadsMissionXP,
  reviewCrossroadsSession,
  crossroadsXPContext
} from "./gc/mission-defaults.mjs";
import { mixedHealingFundingInput, healFromMultipleSources } from "./healing-payments.mjs";
import { withJinxReservation } from "./jinx.mjs";
import { meleeReach } from "./map.mjs";
import { oldSchoolContext } from "./old-school.mjs";
import { applyPaidCheckBoost, recheckBoostedAttack } from "./paid-check-boost.mjs";
import { reachContextInput } from "./reach.mjs";
import {
  choiceKey,
  noteAttackTarget,
  pruneChoicesForNewTarget,
  quickAssumptions,
  quickTargetChanged,
  rememberChoices,
  rememberedChoices
} from "./remembered-choices.mjs";
import { applyRestraintEscape, reviewRestraintRelease, confirmRestraintEscapeMove } from "./restraint-release.mjs";
import { shakenInitiativeReviews, changeInitiativeCountPreservingShaken } from "./shaken-initiative.mjs";
import { eligibleSideStanceHits, makeSideStanceDamageProof } from "./side-stance-damage.mjs";
import { stillStandingSaveContent } from "./still-standing.mjs";
import { targetSkillContext, dispositionSkillContext } from "./target-skill-effects.mjs";
import { maneuverFacts } from "./maneuver.mjs";
import { tokenSeen } from "./sight.mjs";
import { tripAttackTargetInput } from "./trip-attack.mjs";
import { tripDefenseTargetInput } from "./trip.mjs";
import { rollCareerVitality } from "./vitality.mjs";
import { whirlingAttackProof } from "./whirling-stance.mjs";

registerActorWorkflows({
  applyPaidCheckBoost,
  applyRestraintEscape,
  attackCharacterTargetChoices,
  changeInitiativeCountPreservingShaken,
  choiceKey,
  completeCharacterTarget,
  confirmRestraintEscapeMove,
  prepareStrafe,
  coverFire,
  crossroadsXPContext,
  damageTargetChoices,
  detectionObserverContext,
  dispositionSkillContext,
  eligibleAttackDamageHits,
  eligibleSideStanceHits,
  endCombatStance,
  feintTargetInput,
  finishGearAcquisition: (...args) => callLazyUIWorkflow("finishGearAcquisition", ...args),
  healFromMultipleSources,
  makeAttackDamageProof,
  makeSideStanceDamageProof,
  markMultipartActionDieReview,
  meleeReach,
  missionSettlementDefaults,
  mixedHealingFundingInput,
  noteAttackTarget,
  observedAttackTargetChoices,
  oldSchoolContext,
  payActionDieBenefitLocked,
  payMultipartActionDiceLocked,
  pruneChoicesForNewTarget,
  queueCriticalActivation,
  quickAssumptions,
  quickTargetChanged,
  reachContextInput,
  recheckBoostedAttack,
  rememberChoices,
  rememberedChoices,
  resolveDamageTarget,
  reviewCrossroadsMissionXP,
  reviewCrossroadsSession,
  reviewMultipartActionDice,
  reviewRestraintRelease,
  readNpcPrivateRoll: readGCAdjudicationSecret,
  rollCareerVitality,
  sealNpcPrivateRoll: sealGCAdjudicationSecret,
  settleFavoredGearSession: (...args) => callLazyUIWorkflow("settleFavoredGearSession", ...args),
  shakenInitiativeReviews,
  sneakAttackTargetSnapshot,
  /** A spend the ordinary pool may not cover: asks first, with the rule-override review loaded on first use. */
  spendPastPool: async (actor, options, spend) =>
    spendPastPool(
      actor,
      { ...options, confirm: (await import("./exception-dialog.mjs")).confirmRuleExceptions },
      spend
    ),
  spendWeaponShots,
  stillStandingSaveContent,
  suppressiveFire,
  surchargeFundingControl,
  targetSkillContext,
  maneuverFacts,
  tokenSeen,
  tripAttackTargetInput,
  tripDefenseTargetInput,
  unrolledPaymentFundingControl,
  validateCharacterTarget,
  validateCheapShotTarget,
  validateTripCounterIntent,
  weaponAmmunition,
  weaponHasUnlimitedAmmunition,
  weaponShotsLeft,
  whirlingAttackProof,
  withJinxReservation
});
