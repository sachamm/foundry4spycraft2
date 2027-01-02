/**
 * Lazy-loading bridge for `SpycraftActor`'s async roll, outcome, condition, action-die, ability, and gear mixins.
 * Keeps `documents/` free of upward imports while letting `spycraft2.mjs` register `loadLazyUI` so roll contributors,
 * workflows, prompts, and actor mixins all load in a single chunk on first roll or interactive action.
 */

export const LAZY_ACTOR_MIXIN_METHODS = [
  // rolls.mjs
  "rollCheck",
  "rollAbility",
  "rollSave",
  "rollActionDie",
  "payAndRollActionDie",
  // skill-rolls.mjs
  "rollSkill",
  "useFinalDeduction",
  "useGlobalSearch",
  "useLittleDetails",
  "rollKnowledge",
  // attack-rolls.mjs
  "rollAttack",
  "useOneInAMillion",
  "rollRangedAttack",
  "resolveUnnerving",
  "rollDamage",
  // outcomes.mjs
  "boostCheck",
  "applyCardBoost",
  "boostWithGenerous",
  "syncRollErrorEffect",
  "useCardAbility",
  "useCunningPlan",
  "confirmCheckOutcome",
  "bloodbathPending",
  "declineCritical",
  "activateCritical",
  "finishCheck",
  "requestSecretBoost",
  "withdrawWaitingBoosts",
  "markCheckHappy",
  "askReopen",
  "declineReopen",
  "reopenCheck",
  "settleBetterLuck",
  "retireCheckBonusPool",
  "migrateBrightIdeaUses",
  "removeFlanking",
  "restoreFlanking",
  "useManualAdjustment",
  "recordHintResponse",
  "rerollCheck",
  // conditions.mjs
  "applyRestraintEscape",
  "confirmRestraintEscapeMove",
  "reviewRestraintRelease",
  "editShakenSource",
  "setSickened",
  "setReviewedCondition",
  "settleSleepWake",
  "wakeFromSleep",
  "sufferInitiativeLoss",
  "rollDrunkReposition",
  "applyDrunkReposition",
  "confirmDrunkReposition",
  "beginDrunkSleep",
  "completeDrunkSleep",
  "beginFatigueRest",
  "completeFatigueRest",
  "applyFatigue",
  "recordFatigueEscalation",
  "startMentalLeapSleep",
  "completeMentalLeapSleep",
  "rollWisdomCollapse",
  // action-dice.mjs
  "reviewCrossroadsSession",
  "settleActionDiceHealing",
  "healWithActionDice",
  "refreshWithActionDie",
  "activateNoFear",
  "boostFortunesOfWar",
  "boostDefenseWithActionDie",
  "refundActionDicePayment",
  "reviewActionDiceSettlement",
  "markActionDiceSettlementReview",
  "spendActionDiceBenefit",
  "payActionDiceBenefitLocked",
  "spendMultipartActionDice",
  "payMultipartActionDiceLocked",
  "spendActionDice",
  "payActionDiceLocked",
  "markActionDieAwardReview",
  "awardActionDice",
  "reviewActionDieAward",
  "settleMissionXP",
  "reviewMissionXP",
  "resetActionDice",
  "recoverResourceTransaction",
  // abilities.mjs
  "reviewLimitedUseCounter",
  "useManualLimitedAbility",
  "useFeatFreeAction",
  "useLimitedAbility",
  "configureFortuneTeammates",
  "useEagleEye",
  "useIntelTemporaryFeats",
  "chooseTemporaryFocuses",
  "useKnowItAll",
  "useAnyTimeAnyPlace",
  "activateMentalLeap",
  "endMentalLeap",
  "detachMentalLeapCombat",
  "recordAdrenalineWoundLoss",
  "useStrut",
  "activateMasterPlan",
  "summonClassAssistants",
  "withdrawClassAssistants",
  "spendDeferredSkillPoints",
  "useEverydayGenius",
  "useRenaissanceMan",
  "shareTemporaryFeats",
  "reviewTemporaryShare",
  "withdrawTemporaryShare",
  // gear.mjs
  "settleFavoredGearSession",
  "useMasterThief",
  "improviseCommonItem",
  "selectMissionCaliberGear",
  "selectBigStickGear",
  "selectArmorUseGear",
  "findImprovisedWeapon"
];

let runtimeHook = null;
let loadPromise = null;

let registeredActorClass = null;

/** Return the `SpycraftActor` class registered by `installActorRuntimeProxies`, or null if not yet loaded. */
export function getRegisteredActorClass() {
  return registeredActorClass;
}

/** Register the app-layer chunk loader (e.g. `loadLazyUI`) that bundles roll contributors + actor runtime. */
export function setActorRuntimeHook(loader) {
  runtimeHook = loader;
}

/** Ensure all async actor mixins (and registered app-layer roll contributors/workflows) are installed. */
export function ensureActorRuntime(ActorClass) {
  if (!loadPromise) {
    loadPromise = Promise.resolve()
      .then(async () => {
        if (runtimeHook) {
          await runtimeHook();
          return;
        }
        // Node unit tests import `documents/actor.mjs` directly without `spycraft2.mjs` registering `runtimeHook`.
        const mod = await import(new URL("./runtime-" + "mixins.mjs", import.meta.url).href);
        mod.installActorRuntimeMixins(ActorClass);
      })
      .catch(error => {
        loadPromise = null;
        throw error;
      });
  }
  return loadPromise;
}

/** Install lightweight async proxies on `ActorClass.prototype` that self-replace on first call. */
export function installActorRuntimeProxies(ActorClass) {
  registeredActorClass = ActorClass;
  for (const name of LAZY_ACTOR_MIXIN_METHODS) {
    if (name in ActorClass.prototype) continue;
    const proxy = async function (...args) {
      await ensureActorRuntime(ActorClass);
      const target = ActorClass.prototype[name];
      if (typeof target !== "function" || target === proxy) {
        throw new TypeError(`Actor runtime method "${name}" failed to install.`);
      }
      return target.apply(this, args);
    };
    proxy._sc2ActorMixinLazy = true;
    Object.defineProperty(ActorClass.prototype, name, { value: proxy, writable: true, configurable: true });
  }
}
