/**
 * `ensureMissionPages()` (design 4.9): the lead GC's repair that leaves every world mission journal with exactly
 * one Mission summary, and no summary anywhere else. It carries out `missionPageRepairs()` and then the ownership
 * rule (ownership.mjs). Idempotent; `reconcileMissions()` runs it, and so do the hooks in hooks.mjs.
 *
 * Its writes are plain document writes marked options.spycraft2.ensure (contract decision 5): the page holds no
 * record, so no named operation is involved.
 */
import { isLeadGM } from "../../../../writers.mjs";
import { missionRecordOf } from "../access.mjs";
import { ensureOptions, ensureOwnership } from "../ownership.mjs";
import { MISSION_PAGE_TYPE } from "./constants.mjs";
import { inWorldJournal } from "./model.mjs";
import { missionPageRepairs, repairsEmpty } from "./repairs.mjs";
import { withoutExpectedServerError } from "../../../../error-notices.mjs";

/** The server's refusal of a summary another GC client created first under the same fixed id (#636). */
const TAKEN = /_id \[[^\]]+\] already exists within the parent collection/;
const queues = new Map();

/** The journal as `missionPageRepairs` reads it. */
export function plainSummaryJournal(journal, restore = null) {
  return {
    restore,
    world: inWorldJournal(journal),
    inCompendium: Boolean(journal?.inCompendium || journal?.pack),
    record: missionRecordOf(journal),
    pages: [...(journal?.pages ?? [])].map(page => ({
      _id: page.id,
      type: page.type,
      name: page.name,
      sort: page.sort,
      ownership: { ...page.ownership }
    }))
  };
}

/**
 * Repair one journal. Calls for one journal run one after another, so a second made while the first writes finds
 * nothing left to do.
 * @param {JournalEntry} journal
 * @param {object} [opts]  `ownership`: "always" (the default) applies the ownership rule afterwards, "ifRepaired"
 *   only when a page was written, "never" leaves it to the caller. `restore`: the name and sort of a summary
 *   just deleted, which the one put back takes.
 * @returns {Promise<object|null>} the repairs carried out, or null when this client is not the lead GC or the
 *   journal is not a world journal.
 */
export function ensureMissionPage(journal, { ownership = "always", restore = null } = {}) {
  if (!isLeadGM() || !inWorldJournal(journal)) return Promise.resolve(null);
  const run = async () => {
    if (!inWorldJournal(journal)) return null;
    const repairs = missionPageRepairs(plainSummaryJournal(journal, restore));
    if (!repairsEmpty(repairs)) {
      if (repairs.delete.length)
        await journal.deleteEmbeddedDocuments("JournalEntryPage", repairs.delete, ensureOptions());
      // The summary has a fixed id, so the server keeps one when two GC clients add it at once; this client's copy
      // being refused means the summary is there.
      if (repairs.create.length)
        await withoutExpectedServerError(TAKEN, () =>
          journal.createEmbeddedDocuments("JournalEntryPage", repairs.create, { ...ensureOptions(), keepId: true })
        ).catch(error => {
          if (!TAKEN.test(String(error?.message ?? error))) throw error;
        });
      if (repairs.update.length)
        await journal.updateEmbeddedDocuments("JournalEntryPage", repairs.update, ensureOptions());
    }
    // The ownership hooks skip writes marked as the system's own, so the rule is applied here after them.
    const moved = ownership === "always" || (ownership === "ifRepaired" && !repairsEmpty(repairs));
    if (moved && missionRecordOf(journal)) await ensureOwnership(journal);
    return repairs;
  };
  const next = (queues.get(journal.id) ?? Promise.resolve()).then(run, run);
  queues.set(journal.id, next);
  const done = () => queues.get(journal.id) === next && queues.delete(journal.id);
  next.then(done, done);
  return next;
}

/**
 * Repair every world journal that is a mission or holds a `mission` page.
 * @returns {Promise<number>} how many journals needed a repair
 */
export async function ensureMissionPages() {
  if (!isLeadGM()) return 0;
  let repaired = 0;
  for (const journal of [...(globalThis.game?.journal ?? [])]) {
    const concerned = missionRecordOf(journal) || [...journal.pages].some(page => page.type === MISSION_PAGE_TYPE);
    if (!concerned) continue;
    try {
      const repairs = await ensureMissionPage(journal);
      if (repairs && !repairsEmpty(repairs)) repaired += 1;
    } catch (error) {
      console.error(`spycraft2 | Mission summary: could not repair ${journal.name}`, error);
    }
  }
  return repaired;
}
