/**
 * Single lazy-loaded player-UI chunk: click-only sheet actions, actor action workflows,
 * actor prompt dialogs, and dated gear-year index.
 */
import * as sheetActions from "./sheet-actions.mjs";
import { ACTOR_ACTIONS, finishGearAcquisition, settleFavoredGearSession } from "../apps/actor-actions.mjs";
import "../apps/actor-prompts/index.mjs";
import { GEAR_YEARS } from "../data/gear-year-index.mjs";

export { sheetActions, ACTOR_ACTIONS, finishGearAcquisition, settleFavoredGearSession, GEAR_YEARS };
