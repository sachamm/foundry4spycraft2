/**
 * The Mission summary page (design: docs/design/gc-console.md, 4.9 and 6.12): a view-only window onto a mission
 * journal's record, for GCs. This is the folder's one door; other code imports from here.
 *
 *   constants.mjs  the page type, its fixed id and name
 *   repairs.mjs    `missionPageRepairs(journal)`: what leaves a journal with exactly one summary (pure)
 *   view.mjs       `missionSummaryView(record, world)` and `missionEmbedView`: what the page and card say (pure)
 *   context.mjs    the world facts the view needs, read from Foundry
 *   model.mjs      the page type's data model and the JournalEntryPage class mixin
 *   sheet.mjs      the sheet (page column and Edit window)
 *   embed.mjs      the embed card
 *   ensure.mjs     `ensureMissionPages()`: the lead GC's repair
 *   hooks.mjs      when the repair runs
 *   redraw.mjs     the list that keeps open summaries current, and its triggers
 *   follow.mjs     puts open page views and embed cards on that list
 *   register.mjs   `registerMissionSummaryPage()`, called once in `init`
 */
export { MISSION_PAGE_ID, MISSION_PAGE_NAME, MISSION_PAGE_TYPE } from "./constants.mjs";
export { missionPageRepairs, repairsEmpty } from "./repairs.mjs";
export { lineText, missionEmbedView, missionSummaryView } from "./view.mjs";
export { ensureMissionPage, ensureMissionPages } from "./ensure.mjs";
export { openMissionConsole } from "./sheet.mjs";
export { registerMissionSummaryPage } from "./register.mjs";
