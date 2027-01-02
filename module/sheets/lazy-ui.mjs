/**
 * Single lazy-loaded player-UI, sheets, browser & roll-runtime chunk: roll contributors (first, preserving
 * registration order), async actor workflows, sheets, compendium browser, vehicle play, damage application,
 * chat controls, keybindings, target responses, check requests, console turn guards, click-only sheet actions,
 * actor prompt dialogs, and gear-year index.
 */
import "../apps/roll-contributors.mjs";
import "../apps/actor-workflows.mjs";
import { installActorRuntimeMixins } from "../documents/actor/runtime-mixins.mjs";
import { getRegisteredActorClass } from "../documents/actor/runtime-loader.mjs";
import * as actorSheet from "./actor-sheet.mjs";
import * as itemSheet from "./item-sheet.mjs";
import * as vehicleSheet from "./vehicle-sheet.mjs";
import * as vehiclePlay from "../apps/vehicle-play.mjs";
import * as browser from "../apps/browser.mjs";
import * as rememberedChoices from "../apps/remembered-choices.mjs";
import * as operationJournal from "../services/operation-journal.mjs";
import { upgradeLazySheets } from "./lazy-sheets.mjs";
import * as damageApplication from "../apps/damage-application.mjs";
import * as chatControls from "../apps/chat-controls.mjs";
import { registerChatControlsModule } from "../apps/chat-controls-lazy.mjs";
import * as keybindings from "../apps/keybindings.mjs";
import * as targetResponse from "../apps/target-response.mjs";
import { registerTargetResponseModule } from "../apps/target-response-state.mjs";
import * as requestCheck from "../apps/gc/request-check.mjs";
import { registerRequestCheckModule } from "../apps/gc/request-check-init.mjs";
import { announce } from "../announcements.mjs";
import * as consoleTurn from "../apps/gc/console-turn.mjs";
import * as combatActions from "../apps/combat-actions.mjs";
import * as healing from "../apps/healing.mjs";
import * as hazards from "../apps/hazards.mjs";
import * as hudOperations from "../apps/hud-operations.mjs";
import * as npcPlay from "../apps/gc/npc-play.mjs";
import * as tokenHud from "../apps/token-hud.mjs";
import * as conditionPalette from "../apps/condition-palette.mjs";
import * as sheetActions from "./sheet-actions.mjs";
import { ACTOR_ACTIONS, finishGearAcquisition, settleFavoredGearSession } from "../apps/actor-actions.mjs";
import * as summaryPageIndex from "../apps/gc/missions/summary-page/index.mjs";
import { summaryEmbed } from "../apps/gc/missions/summary-page/embed.mjs";
import { followEmbed, followView, registerSummaryRedraw } from "../apps/gc/missions/summary-page/follow.mjs";
import { bindConsoleButton, summaryContext } from "../apps/gc/missions/summary-page/sheet.mjs";
import "../apps/actor-prompts/index.mjs";
import { GEAR_YEARS } from "../data/gear-year-index.mjs";

const ActorClass = getRegisteredActorClass();
if (ActorClass) installActorRuntimeMixins(ActorClass);
registerChatControlsModule(chatControls);
registerTargetResponseModule(targetResponse);
registerRequestCheckModule(requestCheck);
upgradeLazySheets({ actorSheet, itemSheet, vehicleSheet, vehiclePlay, browser });

const summaryPage = {
  ...summaryPageIndex,
  summaryEmbed,
  followEmbed,
  followView,
  registerSummaryRedraw,
  summaryContext,
  bindConsoleButton
};

export {
  announce,
  actorSheet,
  itemSheet,
  vehicleSheet,
  vehiclePlay,
  browser,
  rememberedChoices,
  operationJournal,
  damageApplication,
  chatControls,
  keybindings,
  targetResponse,
  requestCheck,
  consoleTurn,
  combatActions,
  healing,
  hazards,
  hudOperations,
  npcPlay,
  tokenHud,
  conditionPalette,
  sheetActions,
  summaryPage,
  ACTOR_ACTIONS,
  finishGearAcquisition,
  settleFavoredGearSession,
  GEAR_YEARS
};
