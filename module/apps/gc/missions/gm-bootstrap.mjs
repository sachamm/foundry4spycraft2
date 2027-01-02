/**
 * Single lazy-loaded GM bundle entry: GC Console views, mission operations, maps, dialogs,
 * GC reference tables, console actions, conflicts, mission dialogs, GC spends, world migrations,
 * and first-load setups.
 */
import { registerMissionOps, onMissionsReconciled } from "./ops.mjs";
import { registerSummaryReconcile } from "./summary-page/hooks.mjs";
import "./console/start/index.mjs";
import { registerMissionOpDialogs } from "./ops-dialogs.mjs";
import { registerCampaignView } from "./console/campaign/campaign.mjs";
import { installSeasonOps } from "./seasons-ops.mjs";
import { registerMissionGuide } from "./console/guide/guide.mjs";
import { registerMissionMaps } from "./maps.mjs";
import { registerMissionMapsDirectory } from "./maps-directory.mjs";
import { registerTreatAsFiled } from "./treat-as-filed.mjs";
import { registerMissionCopyHooks } from "./copies-world.mjs";
import { registerStorySceneOps } from "./plans/next-story-scene-ops.mjs";
import { registerPlayView } from "./console/play/play.mjs";
import { registerPrepView } from "./console/prep/prep.mjs";
import "./console/wrapup/view.mjs";
import { settleFromCard } from "./console/wrapup/report-card.mjs";
import { registerPendingReportSync } from "./console/wrapup/pending-reports.mjs";
import "./today-writes-ops.mjs";
import { todayWrite } from "./today-writes.mjs";
import { fightHandoff } from "./plans/fight-handoff.mjs";
import { runConsoleTool } from "../console-actions.mjs";
import { openGCConsole, registerGCConsoleTab } from "../console.mjs";
import * as gcTables from "../tables.mjs";
import * as gcMission from "../mission.mjs";
import {
  startConflictDialog,
  advanceConflict,
  manageConflict,
  answerCrashQuery,
  reaskStrategy,
  lateStrategy
} from "../conflicts.mjs";
import { spendGCDice, setDramaticScene, doubleOpponentInitiative, dramaticOpponent } from "../spend.mjs";
import { runWorldMigrations } from "../../../migrations/index.mjs";
import { migrateMissions } from "./migrate-world.mjs";
import { setupSampleScenes } from "../../../sample-scenes.mjs";
import { setupActorFolders } from "../../../actor-folders.mjs";
import { setupGCTables } from "../../../gc-table-setup.mjs";
import { setupSoundtrack } from "../../../soundtrack.mjs";
import { installFire, onCommittedMove, queueFireMove, renderFire } from "../../suppressive-fire.mjs";

let initialized = false;
const completedSteps = new Set();

const INIT_STEPS = [
  ["missionOps", () => registerMissionOps()],
  ["summaryReconcile", () => registerSummaryReconcile(onMissionsReconciled)],
  ["missionOpDialogs", () => registerMissionOpDialogs()],
  ["campaignView", () => registerCampaignView()],
  ["seasonOps", () => installSeasonOps()],
  ["prepView", () => registerPrepView()],
  ["missionGuide", () => registerMissionGuide()],
  ["storySceneOps", () => registerStorySceneOps()],
  ["playView", () => registerPlayView()],
  ["missionMaps", () => registerMissionMaps()],
  ["missionMapsDirectory", () => registerMissionMapsDirectory()],
  ["treatAsFiled", () => registerTreatAsFiled()],
  ["missionCopyHooks", () => registerMissionCopyHooks()],
  ["pendingReportSync", () => registerPendingReportSync()]
];

/** Idempotently register every GC Console view, mission operation, map hook, and dialog. */
export function initMissionConsoleModules() {
  if (initialized) return;
  for (const [name, run] of INIT_STEPS) {
    if (completedSteps.has(name)) continue;
    run();
    completedSteps.add(name);
  }
  initialized = true;
}

export {
  openGCConsole,
  registerGCConsoleTab,
  runConsoleTool,
  gcTables,
  gcMission,
  startConflictDialog,
  advanceConflict,
  manageConflict,
  answerCrashQuery,
  reaskStrategy,
  lateStrategy,
  spendGCDice,
  setDramaticScene,
  doubleOpponentInitiative,
  dramaticOpponent,
  runWorldMigrations,
  migrateMissions,
  setupSampleScenes,
  setupActorFolders,
  setupGCTables,
  setupSoundtrack,
  todayWrite,
  fightHandoff,
  settleFromCard,
  installFire,
  onCommittedMove,
  queueFireMove,
  renderFire
};
