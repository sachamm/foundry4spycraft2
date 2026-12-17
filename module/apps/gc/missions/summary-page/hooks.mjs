/**
 * When the Mission summary's repair runs (design 4.9), and the one notice of its own: a deleted summary is put
 * back. All for world journals only, and all return at once while the missions code is switched off.
 *
 * The lead GC writes; the user who acted is told, on their own client. A summary whose ownership changed is set
 * back by the ownership hooks (ownership-hooks.mjs), which also say so.
 *
 * `summaryPageHooks(deps)` returns the handlers by hook name, so Node tests can call them.
 */
import { loc } from "../../../../i18n.mjs";
import { isLeadGM } from "../../../../writers.mjs";
import { missionRecordOf } from "../access.mjs";
import { missionsNextEnabled } from "../gate.mjs";
import { MISSION_PAGE_ID, MISSION_PAGE_TYPE } from "./constants.mjs";
import { ensureMissionPage, ensureMissionPages, plainSummaryJournal } from "./ensure.mjs";
import { inWorldJournal } from "./model.mjs";
import { missionPageRepairs, repairsEmpty } from "./repairs.mjs";
import { missionTitle } from "./view.mjs";

export function summaryPageHooks({
  enabled = missionsNextEnabled,
  isLead = isLeadGM,
  ensure = ensureMissionPage,
  isWorld = inWorldJournal,
  recordOf = missionRecordOf,
  needsRepair = journal => !repairsEmpty(missionPageRepairs(plainSummaryJournal(journal))),
  hasSummary = journal => journal?.pages?.get?.(MISSION_PAGE_ID)?.type === MISSION_PAGE_TYPE,
  me = () => globalThis.game?.user?.id ?? null,
  notify = text => globalThis.ui?.notifications?.info(text)
} = {}) {
  const ours = options => options?.spycraft2?.ensure === true;
  const repair = (journal, restore = null) => {
    const options = restore ? { ownership: "ifRepaired", restore } : { ownership: "ifRepaired" };
    if (isLead()) Promise.resolve(ensure(journal, options)).catch(report);
  };
  return {
    /** A new journal, or an imported one: its summary rode in with it, or is missing. */
    createJournalEntry(journal, options) {
      if (enabled() !== true || ours(options) || !isWorld(journal)) return;
      if (needsRepair(journal)) repair(journal);
    },

    /**
     * Pages replaced by an import, or a record put on or taken off the journal. The mirror writes a journal's
     * flags every few seconds, so the cheap pure check runs first and the lead writes only when it finds work.
     */
    updateJournalEntry(journal, changes, options) {
      if (enabled() !== true || ours(options) || !isWorld(journal)) return;
      // Any change under `flags` counts: a whole namespace can go as "-=spycraft2".
      const touched = "pages" in (changes ?? {}) || Boolean(changes?.flags);
      if (touched && needsRepair(journal)) repair(journal);
    },

    /** A `mission` page that got past the refusals (an older client, the API with its hooks skipped). */
    createJournalEntryPage(page, options) {
      if (enabled() !== true || ours(options) || page?.type !== MISSION_PAGE_TYPE) return;
      if (isWorld(page.parent)) repair(page.parent);
    },

    /** A summary renamed in its Edit window, or a page dragged above it in the list of pages. */
    updateJournalEntryPage(page, changes, options) {
      if (enabled() !== true || ours(options) || !isWorld(page?.parent)) return;
      const touched = ["name", "sort", "type"].some(key => key in (changes ?? {}));
      if (touched && needsRepair(page.parent)) repair(page.parent);
    },

    /** Deleting the summary is allowed, and loses nothing: the lead puts it back. */
    deleteJournalEntryPage(page, options, userId) {
      if (enabled() !== true || ours(options) || page?.type !== MISSION_PAGE_TYPE) return;
      const journal = page.parent,
        record = isWorld(journal) ? recordOf(journal) : null;
      // A stray second summary deleted by hand: the one under the fixed id is still there, so nothing comes back.
      if (!record || !needsRepair(journal)) return;
      // Only a summary that was taken away is "put back": a stray one deleted from a journal that needs some
      // other repair (its ownership, say) is repaired without a word.
      if (userId === me() && (page.id === MISSION_PAGE_ID || !hasSummary(journal)))
        notify(
          loc`The Mission summary only shows ${missionTitle(record, journal)}'s record, so it was put back; to remove the mission, use Delete… on its Campaign row.`
        );
      // Put back with its name and place (design 4.9).
      repair(journal, page.id === MISSION_PAGE_ID ? { name: page.name, sort: page.sort } : null);
    }
  };
}

const report = error => console.error("spycraft2 | Mission summary: repair failed", error);

/**
 * After each full repair of the missions (a crash, a change of lead: design 4.2) every mission journal's summary is
 * checked too. The write path runs its listeners on the lead once its queue is free, and `ensureMissionPages`
 * returns at once anywhere else or while the switch is off. `on` is the write path's `onMissionsReconciled`, handed
 * in because its module needs Foundry to load. Returns the function that takes the listener off.
 */
export function registerSummaryReconcile(on, { ensure = ensureMissionPages } = {}) {
  return on(() => Promise.resolve().then(ensure).catch(report));
}

/** Hand the handlers to Foundry. Called once in `init`. */
export function registerSummaryPageHooks() {
  for (const [name, handler] of Object.entries(summaryPageHooks())) globalThis.Hooks.on(name, handler);
}
