/**
 * Show to players for one journal page (GC Console plan v17, Prep's Briefing and handouts). Kept apart from the
 * story scene editor, with what it needs from Foundry passed in, so the sharing itself runs in Node tests.
 */

import { loc } from "../../../../../i18n.mjs";
import { Refusal } from "../../../../../error-notices.mjs";
import { keptLevels, shownLine } from "./editor-view.mjs";

/**
 * Make one page readable by the players and open it on their screens, then say who can read it now.
 * A mission journal's page follows the mission sharing rule (#481). A page of an ordinary world journal is shown as
 * core's Show Players does (its own ownership only), so its sibling pages keep what they had.
 * @param {object} page  a JournalEntryPage
 * @param {object} deps
 * @param {(page: object) => Promise<boolean>} deps.showToPlayers  ownership.mjs, for a mission journal's page
 * @param {(journal: object) => boolean} deps.isMissionJournal  access.mjs `isWorldMissionJournal`
 * @param {(page: object) => Promise<unknown>} deps.open  opens the page on the players' screens
 * @param {{INHERIT: number, OBSERVER: number}} deps.levels  CONST.DOCUMENT_OWNERSHIP_LEVELS
 * @param {object[]} [deps.users]  for the audience line; game.users by default
 * @returns {Promise<string>}  who reads it now, as `shownLine` says it
 */
export async function showPage(page, { showToPlayers, isMissionJournal, open, levels, users } = {}) {
  if (page?.documentName !== "JournalEntryPage")
    throw new Refusal(loc`Link the page to show, not the whole journal: a journal may hold the GC's own pages.`);
  let shown = false;
  if (isMissionJournal(page.parent)) shown = !!(await showToPlayers(page));
  else if (!page.pack && page.parent && !page.parent.pack) {
    // Readable from now on: unless players already read it by default (its own default, or its journal's when it
    // inherits), the page's own default becomes Observer. Only this page changes; its siblings and their inheritance
    // are left as they are.
    const observer = levels.OBSERVER,
      own = Number(page.ownership?.default),
      level = own === levels.INHERIT ? Number(page.parent.ownership?.default) : own;
    if (!(level >= observer)) {
      // Breaking inheritance keeps each player's own level from the journal, higher or lower (a "None" stays).
      const kept = own === levels.INHERIT ? keptLevels(page, observer) : {};
      await page.update({ "ownership.default": observer, ...kept });
    }
    await open(page);
    shown = true;
  }
  if (!shown) throw new Refusal(loc`${page.name} could not be shown: it is not a journal page of this world.`);
  // Said as it now is: a player's own "None" on the page keeps it from them, and Show does not override that.
  const line = users ? shownLine([page], users) : shownLine([page]);
  if (!line)
    throw new Refusal(
      loc`${page.name} was opened, but no player can read it: a player's own setting on it keeps it hidden.`
    );
  return line;
}
