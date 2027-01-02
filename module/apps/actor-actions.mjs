/**
 * Actor methods that only hand the actor to an app-layer workflow (a dialog, a chat card or a GC review). They live
 * here, not in the document mixins, so the documents layer does not import apps. The system entry point imports this
 * module, which adds the methods to SpycraftActor once; sheets and macros call them on the actor as before.
 */
import { getRegisteredActorClass } from "../documents/actor/runtime-loader.mjs";
import {
  prepareAnalysisTaskPressure,
  applyAnalysisTaskPressureStress,
  manageAnalysisTasks,
  createAnalysisTask,
  expireAnalysisTask,
  settleAnalysisTask,
  reviewAnalysisTaskSettlement
} from "./analysis-tasks.mjs";
import { applyBaffled, reviewBaffledApplication } from "./baffled-application.mjs";
import { useCareerAgentReward, reviewCareerAgentReward } from "./career-agent.mjs";
import {
  manageCheapShots,
  settleCheapShot,
  rollCheapShotRecovery,
  settleCheapShotRecovery
} from "./cheap-shot-effects.mjs";
import { rollCriticalInjury, reviewCriticalInjury } from "./critical-injuries.mjs";
import { reviewCrossroadsMissionXP, completeCrossroads } from "./gc/mission-defaults.mjs";
import {
  recordFavoredGearLevelChoices,
  reviewFavoredGearSession,
  allocateMissionReserves,
  rollGearAcquisition,
  claimGearAcquisition,
  finishGearAcquisition,
  settleFavoredGearSession
} from "./gear-acquisition.mjs";
export { finishGearAcquisition, settleFavoredGearSession };
import { useMark, discloseMark, correctMark } from "./mark.mjs";
import { manageMeleeTradeoff } from "./melee-tradeoff-outcomes.mjs";
import { reviewReserveTransaction } from "./reserve-review.mjs";
import { useSafeHouse, correctSafeHouseRecord, placeSafeHouse } from "./safe-house.mjs";
import { applyShaken, reviewShakenApplication } from "./shaken-application.mjs";
import { reviewShakenInitiative } from "./shaken-initiative.mjs";
import { manageTakedown, rollTakedown, settleTakedown } from "./takedown.mjs";
import { useToolShed } from "./tool-shed.mjs";
import { reviewCareerVitality } from "./vitality.mjs";
import { useWellFunded } from "./well-funded.mjs";

export const ACTOR_ACTIONS = {
  prepareAnalysisTaskPressure(id, message, options = {}) {
    return prepareAnalysisTaskPressure(this, id, message, options);
  },
  applyAnalysisTaskPressureStress(id, message, options = {}) {
    return applyAnalysisTaskPressureStress(this, id, message, options);
  },
  useMark(options = {}) {
    return useMark(this, options);
  },
  discloseMark(id, options = {}) {
    return discloseMark(this, id, options);
  },
  correctMark(id, options = {}) {
    return correctMark(this, id, options);
  },
  manageAnalysisTasks(options = {}) {
    return manageAnalysisTasks(this, options);
  },
  createAnalysisTask(options = {}) {
    return createAnalysisTask(this, options);
  },
  expireAnalysisTask(id, options = {}) {
    return expireAnalysisTask(this, id, options);
  },
  settleAnalysisTask(id, message, options = {}) {
    return settleAnalysisTask(this, id, message, options);
  },
  reviewAnalysisTaskSettlement(options = {}) {
    return reviewAnalysisTaskSettlement(this, options);
  },
  reviewCrossroadsMissionXP(options = {}) {
    return reviewCrossroadsMissionXP(this, options);
  },
  completeCrossroads(options = {}) {
    return completeCrossroads(this, options);
  },
  rollCriticalInjury(options = {}) {
    return rollCriticalInjury(this, options);
  },
  reviewCriticalInjury(id, options = {}) {
    return reviewCriticalInjury(this, id, options);
  },
  applyShaken(options = {}) {
    return applyShaken(this, options);
  },
  reviewShakenApplication(options = {}) {
    return reviewShakenApplication(this, options);
  },
  applyBaffled(options = {}) {
    return applyBaffled(this, options);
  },
  reviewBaffledApplication(options = {}) {
    return reviewBaffledApplication(this, options);
  },
  manageTakedown(input = {}) {
    return manageTakedown(this, input);
  },
  rollTakedown(input = {}) {
    return rollTakedown(this, input);
  },
  settleTakedown(message) {
    return settleTakedown(this, message);
  },
  manageMeleeTradeoff() {
    return manageMeleeTradeoff(this);
  },
  manageCheapShots() {
    return manageCheapShots(this);
  },
  settleCheapShot(message) {
    return settleCheapShot(this, message);
  },
  rollCheapShotRecovery(source) {
    return rollCheapShotRecovery(this, source);
  },
  settleCheapShotRecovery(message) {
    return settleCheapShotRecovery(this, message);
  },
  reviewShakenInitiative(combatId, combatantId, options = {}) {
    return reviewShakenInitiative(this, combatId, combatantId, options);
  },
  recordFavoredGearLevelChoices(options = {}) {
    return recordFavoredGearLevelChoices(this, options);
  },
  reviewFavoredGearSession(options = {}) {
    return reviewFavoredGearSession(this, options);
  },
  useSafeHouse(options = {}) {
    return useSafeHouse(this, options);
  },
  correctSafeHouseRecord(id, options = {}) {
    return correctSafeHouseRecord(this, id, options);
  },
  placeSafeHouse(id, options = {}) {
    return placeSafeHouse(this, id, options);
  },
  useCareerAgentReward(options = {}) {
    return useCareerAgentReward(this, options);
  },
  reviewCareerAgentReward(options = {}) {
    return reviewCareerAgentReward(this, options);
  },
  useWellFunded(options = {}) {
    return useWellFunded(this, options);
  },
  useToolShed(options = {}) {
    return useToolShed(this, options);
  },
  reviewReserveTransaction(options = {}) {
    return reviewReserveTransaction(this, options);
  },
  allocateMissionReserves(options = {}) {
    return allocateMissionReserves(this, options);
  },
  rollGearAcquisition(options = {}) {
    return rollGearAcquisition(this, options);
  },
  claimGearAcquisition(options = {}) {
    return claimGearAcquisition(this, options);
  },
  reviewVitality(index, options = {}) {
    return reviewCareerVitality(this, index, options);
  }
};

/** Add the methods to an Actor class; a non-lazy method the class already has is left alone. */
export function installActorActions(ActorClass) {
  for (const [name, method] of Object.entries(ACTOR_ACTIONS))
    if (!(name in ActorClass.prototype) || ActorClass.prototype[name]?._sc2Lazy)
      Object.defineProperty(ActorClass.prototype, name, { value: method, writable: true, configurable: true });
}

const ActorClass = getRegisteredActorClass();
if (ActorClass) installActorActions(ActorClass);
