/**
 * Single lazy-loaded player-UI chunk: click-only sheet actions, actor action workflows,
 * actor prompt dialogs, dated gear-year index, and deferred combat/HUD/chat/keybinding runtimes.
 */
import * as vehiclePlay from "../apps/vehicle-play.mjs";
import * as rememberedChoices from "../apps/remembered-choices.mjs";
import * as damageApplication from "../apps/damage-application.mjs";
import * as chatControls from "../apps/chat-controls.mjs";
import { registerChatControlsModule } from "../apps/chat-controls-lazy.mjs";
import * as keybindings from "../apps/keybindings.mjs";
import * as targetResponse from "../apps/target-response.mjs";
import { registerTargetResponseModule } from "../apps/target-response-state.mjs";
import * as requestCheck from "../apps/gc/request-check.mjs";
import { registerRequestCheckModule } from "../apps/gc/request-check-init.mjs";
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
import "../apps/actor-prompts/index.mjs";
import { GEAR_YEARS } from "../data/gear-year-index.mjs";

registerChatControlsModule(chatControls);
registerTargetResponseModule(targetResponse);
registerRequestCheckModule(requestCheck);

export {
  vehiclePlay,
  rememberedChoices,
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
  ACTOR_ACTIONS,
  finishGearAcquisition,
  settleFavoredGearSession,
  GEAR_YEARS
};
