import { loc } from "../../../../i18n.mjs";

/**
 * The Mission summary page (design: docs/design/gc-console.md, 4.9): the fixed facts every part of it shares.
 * No Foundry here, so the pure modules and their Node tests can import it.
 */

/** The JournalEntryPage sub-type. */
export const MISSION_PAGE_TYPE = "mission";

/**
 * The one `_id` the summary has in every mission journal. A put-back page so keeps its UUID, "has one" is a lookup,
 * and a second page under it is refused by the server.
 */
export const MISSION_PAGE_ID = "sc2MissionSummry";

/** The name the system gives the page. A GC's rename is kept. */
export const MISSION_PAGE_NAME = "Mission summary";

/** Written out in full: tools/test-templates.mjs checks each partial is preloaded by its full path. */
export const SUMMARY_TEMPLATES = Object.freeze({
  page: "systems/spycraft2/templates/apps/gc/missions/summary-page.hbs",
  body: "systems/spycraft2/templates/apps/gc/missions/summary-body.hbs",
  line: "systems/spycraft2/templates/apps/gc/missions/summary-line.hbs",
  edit: "systems/spycraft2/templates/apps/gc/missions/summary-edit.hbs",
  embed: "systems/spycraft2/templates/apps/gc/missions/summary-embed.hbs"
});

/** "Paper Moon (PM)". */
export function missionTitle(record, journal) {
  const name = journal?.name || record?.name || loc`Unnamed mission`;
  return record?.code ? `${name} (${record.code})` : name;
}

/** Foundry's ownership levels, as CONST.DOCUMENT_OWNERSHIP_LEVELS has them. */
export const OWNERSHIP = Object.freeze({ INHERIT: -1, NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3 });

/** The gap Foundry leaves between sorted siblings (CONST.SORT_INTEGER_DENSITY). */
export const SORT_GAP = 100000;
