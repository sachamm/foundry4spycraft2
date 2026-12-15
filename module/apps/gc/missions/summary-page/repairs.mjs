/**
 * What it takes to leave a journal with exactly the Mission summary it should have (design 4.9,
 * `ensureMissionPages()`): pure, over plain objects, so the lead GC's hook only carries the answer out.
 *
 * A world mission journal ends with one `mission` page, under the fixed id, at ownership NONE. A `mission` page under
 * another id goes, and the fixed one takes its name and place when it was missing. A journal with no record keeps no
 * summary. Compendium journals and journals outside the world are never touched.
 */
import { MISSION_PAGE_ID, MISSION_PAGE_NAME, MISSION_PAGE_TYPE, OWNERSHIP, SORT_GAP } from "./constants.mjs";

const idOf = page => page._id ?? page.id;

/** True when a page's ownership is exactly "nobody but GCs": a default of NONE and no key above it. */
function gcOnly(ownership) {
  if (!ownership || ownership.default !== OWNERSHIP.NONE) return false;
  return Object.entries(ownership).every(([key, level]) => key === "default" || level === OWNERSHIP.NONE);
}

/**
 * @param {object} journal
 * @param {boolean} journal.world        in `game.journal` (false for a pack's or a detached document)
 * @param {boolean} [journal.inCompendium]
 * @param {object|null} journal.record   its mission record, or null when it is no mission
 * @param {{_id: string, type: string, name?: string, sort?: number, ownership?: object}[]} journal.pages
 * @param {{name?: string, sort?: number}|null} [journal.restore]  a summary just deleted: its name and place
 * @returns {{create: object[], update: object[], delete: string[]}} page data to create, updates by `_id` (to be
 *   merged, as a document update does), ids to delete. Carry them out in the order delete, create, update: a page
 *   of another type found under the summary's id is in both `delete` and `create`. All three are empty when
 *   nothing is wrong, so running it twice changes nothing.
 */
export function missionPageRepairs(journal) {
  const repairs = { create: [], update: [], delete: [] };
  if (!journal?.world || journal.inCompendium) return repairs;
  const pages = [...(journal.pages ?? [])],
    summaries = pages.filter(page => page.type === MISSION_PAGE_TYPE);
  if (!journal.record) {
    repairs.delete.push(...summaries.map(idOf));
    return repairs;
  }
  const fixed = pages.find(page => idOf(page) === MISSION_PAGE_ID),
    strays = summaries.filter(page => idOf(page) !== MISSION_PAGE_ID);
  repairs.delete.push(...strays.map(idOf));
  // A page of another type under the summary's id is not ours to judge: the server would refuse a second one, so
  // it is replaced.
  if (fixed && fixed.type !== MISSION_PAGE_TYPE) repairs.delete.push(MISSION_PAGE_ID);
  if (!fixed || fixed.type !== MISSION_PAGE_TYPE) {
    // A stray gives its name and place; else the summary just deleted does (`restore`), so it comes back as it was.
    const model = strays[0] ?? journal.restore ?? null,
      others = pages.filter(page => page.type !== MISSION_PAGE_TYPE && idOf(page) !== MISSION_PAGE_ID),
      sorts = others.map(page => Number(page.sort) || 0);
    // First in the contents list, so a link to the journal lands on it; last in an older record, whose written
    // page is the record.
    const place = !sorts.length
      ? SORT_GAP
      : journal.record.legacy
        ? Math.max(...sorts) + SORT_GAP
        : Math.min(...sorts) - SORT_GAP;
    repairs.create.push({
      _id: MISSION_PAGE_ID,
      type: MISSION_PAGE_TYPE,
      name: model?.name || MISSION_PAGE_NAME,
      sort: Number.isFinite(model?.sort) ? model.sort : place,
      ownership: { default: OWNERSHIP.NONE },
      title: { show: true, level: 1 }
    });
  } else if (!gcOnly(fixed.ownership)) {
    // A document update merges `ownership` key by key, so every key that is not NONE is named and set to NONE.
    const ownership = { default: OWNERSHIP.NONE };
    for (const [key, level] of Object.entries(fixed.ownership ?? {}))
      if (key !== "default" && level !== OWNERSHIP.NONE) ownership[key] = OWNERSHIP.NONE;
    repairs.update.push({ _id: MISSION_PAGE_ID, ownership });
  }
  return repairs;
}

/** True when `missionPageRepairs` found nothing to do. */
export const repairsEmpty = repairs => !repairs.create.length && !repairs.update.length && !repairs.delete.length;
