/**
 * The Mission summary page (design: docs/design/gc-console.md, 4.9 and 6.12): a view-only window onto a mission
 * journal's record, for GCs. This is the folder's one door; other code imports from here.
 *
 *   constants.mjs  the page type, its fixed id and name
 *   repairs.mjs    `missionPageRepairs(journal)`: what leaves a journal with exactly one summary (pure)
 *   view.mjs       `missionSummaryView(record, world)` and `missionEmbedView`: what the page and card say (pure)
 */
export { MISSION_PAGE_ID, MISSION_PAGE_NAME, MISSION_PAGE_TYPE } from "./constants.mjs";
export { missionPageRepairs, repairsEmpty } from "./repairs.mjs";
export { lineText, missionEmbedView, missionSummaryView } from "./view.mjs";
