/**
 * Lightweight lazy-loading shim for app-layer actor actions (`module/apps/actor-actions.mjs`).
 * Registers async proxy methods on `SpycraftActor.prototype` so the 17+ click-only workflow modules
 * are loaded on first invocation instead of at system startup.
 */
import { SpycraftActor } from "../documents/actor.mjs";
import { loadLazyUI } from "./gc/gm-loader.mjs";

export const LAZY_ACTION_NAMES = [
  "prepareAnalysisTaskPressure",
  "applyAnalysisTaskPressureStress",
  "useMark",
  "discloseMark",
  "correctMark",
  "manageAnalysisTasks",
  "createAnalysisTask",
  "expireAnalysisTask",
  "settleAnalysisTask",
  "reviewAnalysisTaskSettlement",
  "reviewCrossroadsMissionXP",
  "completeCrossroads",
  "rollCriticalInjury",
  "reviewCriticalInjury",
  "applyShaken",
  "reviewShakenApplication",
  "applyBaffled",
  "reviewBaffledApplication",
  "manageTakedown",
  "rollTakedown",
  "settleTakedown",
  "manageMeleeTradeoff",
  "manageCheapShots",
  "settleCheapShot",
  "rollCheapShotRecovery",
  "settleCheapShotRecovery",
  "reviewShakenInitiative",
  "recordFavoredGearLevelChoices",
  "reviewFavoredGearSession",
  "useSafeHouse",
  "correctSafeHouseRecord",
  "placeSafeHouse",
  "useCareerAgentReward",
  "reviewCareerAgentReward",
  "useWellFunded",
  "useToolShed",
  "reviewReserveTransaction",
  "allocateMissionReserves",
  "rollGearAcquisition",
  "claimGearAcquisition",
  "reviewVitality"
];

const loadActorActions = () => loadLazyUI();

for (const name of LAZY_ACTION_NAMES) {
  if (name in SpycraftActor.prototype) continue;
  const stub = async function (...args) {
    const mod = await loadActorActions();
    return mod.ACTOR_ACTIONS[name].apply(this, args);
  };
  stub._sc2Lazy = true;
  Object.defineProperty(SpycraftActor.prototype, name, { value: stub, writable: true, configurable: true });
}
