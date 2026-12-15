/**
 * When the ownership rule of ownership.mjs runs (GC Console plan 4.1): at once, on any change that can move it.
 *
 * Triggers, all for world mission journals only: a page created or deleted, a page's ownership changed, the
 * journal created, the journal's ownership, pages or folder changed (imports included; the folder because a journal
 * in Deleted missions is shown to nobody), and a journal folder moved or flagged, for every mission journal in it.
 * A page made without a level of its own starts GC only. Writes marked
 * options.spycraft2.ensure are the system's own and are skipped.
 *
 * The lead GC writes. The GC who made the change is told what was set back, on their own client, whether or not
 * they lead. With no GC connected nothing runs; the next load's reconcile applies the rule.
 *
 * `ownershipHooks(deps)` returns the handlers by hook name, so Node tests can call them; `registerOwnershipHooks`
 * hands them to Foundry. Both default to:
 *   enabled()         the missionsNext gate; every handler returns at once while it is false
 *   isMission(entry)  the journal is a world journal that holds a mission record
 */
import { isWorldMissionJournal } from "./access.mjs";
import { missionsNextEnabled } from "./gate.mjs";
import { isLeadGM } from "../../../writers.mjs";
import {
  ensureOwnership,
  isWorldJournal,
  ownershipNotices,
  ownershipRepairs,
  plainJournal,
  playerIds
} from "./ownership.mjs";

const INHERIT = -1;
const NONE = 0;

export function ownershipHooks({
  enabled = missionsNextEnabled,
  isMission = isWorldMissionJournal,
  isLead = isLeadGM,
  ensure
} = {}) {
  const apply = ensure ?? ensureOwnership;
  const applies = (entry, options) =>
    enabled() === true && !options?.spycraft2?.ensure && isWorldJournal(entry) && isMission(entry) === true;

  const follow = (entry, cause, userId) => {
    const user = globalThis.game?.user;
    const acted = !!user?.isGM && userId === user.id;
    if (isLead()) {
      Promise.resolve(apply(entry, { cause, notify: acted })).catch(error =>
        console.error("spycraft2 | mission journal ownership", error)
      );
    } else if (acted) {
      const { notices } = ownershipRepairs(plainJournal(entry), { players: playerIds(), cause });
      for (const { level, text } of ownershipNotices(notices, entry)) globalThis.ui?.notifications?.[level]?.(text);
    }
  };

  return {
    preCreateJournalEntryPage(page, data, options) {
      // The Mission summary is included: made without a level, it must not inherit even for a moment.
      if (!applies(page?.parent, options)) return;
      const own = data?.ownership?.default;
      if (own === undefined || own === INHERIT) page.updateSource({ ownership: { default: NONE } });
    },
    createJournalEntryPage(page, options, userId) {
      if (applies(page?.parent, options)) follow(page.parent, "page", userId);
    },
    deleteJournalEntryPage(page, options, userId) {
      if (applies(page?.parent, options)) follow(page.parent, "page", userId);
    },
    updateJournalEntryPage(page, changed, options, userId) {
      if (changed && "ownership" in changed && applies(page?.parent, options)) follow(page.parent, "page", userId);
    },
    createJournalEntry(entry, options, userId) {
      if (applies(entry, options)) follow(entry, "page", userId);
    },
    updateJournalEntry(entry, changed, options, userId) {
      if (!changed || !applies(entry, options)) return;
      if ("ownership" in changed) follow(entry, "entry", userId);
      else if ("pages" in changed || "folder" in changed) follow(entry, "page", userId);
    },
    updateFolder(folder, changed, options, userId) {
      if (enabled() !== true || folder?.type !== "JournalEntry" || options?.spycraft2?.ensure) return;
      if (!changed || !("folder" in changed || "flags" in changed)) return;
      for (const entry of globalThis.game?.journal ?? []) {
        let inside = false;
        for (let at = entry.folder, depth = 0; at && depth < 10 && !inside; at = at.folder, depth += 1)
          inside = at === folder;
        if (inside && applies(entry, options)) follow(entry, "page", userId);
      }
    }
  };
}

/** Register the handlers with Foundry. Call once, in `init`. */
export function registerOwnershipHooks(deps) {
  for (const [name, handler] of Object.entries(ownershipHooks(deps))) Hooks.on(name, handler);
}
