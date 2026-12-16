/**
 * Registers the `mission` page type with Foundry: its data model, icon, sheet and document class. Called once in
 * `init`, always, whatever the missions switch says: a page type with no sheet breaks the whole journal window, so
 * the two ship together and never conditionally (design 4.9). The type's label is the language key
 * TYPES.JournalEntryPage.mission. Nothing makes a page of the type while the switch is off.
 */
import { locKey } from "../../../../i18n.mjs";
import { MISSION_PAGE_TYPE } from "./constants.mjs";
import { summaryEmbed } from "./embed.mjs";
import { followEmbed, followView, registerSummaryRedraw } from "./follow.mjs";
import { onMissionsReconciled } from "../ops.mjs";
import { registerSummaryPageHooks, registerSummaryReconcile } from "./hooks.mjs";
import { missionPageDataModel, missionPageDocumentClass } from "./model.mjs";
import { missionSummarySheetClass } from "./sheet.mjs";

export function registerMissionSummaryPage() {
  const { CONFIG, foundry } = globalThis;
  CONFIG.JournalEntryPage.dataModels[MISSION_PAGE_TYPE] = missionPageDataModel(foundry.abstract.TypeDataModel, {
    toEmbed: summaryEmbed,
    onEmbed: followEmbed
  });
  CONFIG.JournalEntryPage.typeIcons[MISSION_PAGE_TYPE] = "fa-solid fa-clipboard-list";
  CONFIG.JournalEntryPage.documentClass = missionPageDocumentClass(CONFIG.JournalEntryPage.documentClass);
  foundry.applications.apps.DocumentSheetConfig.registerSheet(
    CONFIG.JournalEntryPage.documentClass,
    "spycraft2",
    missionSummarySheetClass(undefined, { onViewRender: followView }),
    { types: [MISSION_PAGE_TYPE], makeDefault: true, label: locKey`Mission summary` }
  );
  registerSummaryPageHooks();
  registerSummaryReconcile(onMissionsReconciled);
  registerSummaryRedraw();
}
