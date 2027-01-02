/**
 * Lightweight startup registration for the Operation Journal world setting and lead-GC write query.
 * Keeps the full 2,500-line `operation-journal.mjs` transaction/recovery engine out of the eager startup bundle
 * until an operation actually runs or a world migration needs it.
 */

export const OPERATION_JOURNAL_SETTING = "operationJournal";
export const OPERATION_JOURNAL_WRITE_QUERY = "spycraft2.operationJournalWrite";

/** Ensure the world-scoped Operation Journal setting is registered once. */
export function ensureOperationJournalSetting(world = globalThis.game) {
  if (!world?.settings?.register) return;
  if (world.settings.settings?.has?.(`spycraft2.${OPERATION_JOURNAL_SETTING}`)) return;
  try {
    world.settings.register("spycraft2", OPERATION_JOURNAL_SETTING, {
      scope: "world",
      config: false,
      type: Object,
      default: { version: 1, seq: 0, touchSeq: 0, entries: {}, eventIndex: {} }
    });
  } catch {
    /* ignore if already registered or headless */
  }
}

/** Register the world-scoped Operation Journal setting and lazy lead-GC write query during `init`. */
export function registerOperationJournal(world = globalThis.game, config = globalThis.CONFIG, { loadLazyUI } = {}) {
  ensureOperationJournalSetting(world);
  if (config?.queries && typeof loadLazyUI === "function") {
    config.queries[OPERATION_JOURNAL_WRITE_QUERY] = async (payload, context = {}) => {
      const { operationJournal } = await loadLazyUI();
      return operationJournal.handleOperationJournalWriteQuery(payload, context, world);
    };
  }
}
