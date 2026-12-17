/**
 * Who reads the pages of a mission journal (GC Console plan 4.1, "Pages and ownership").
 *
 * One rule: no page of a world mission journal inherits, and the journal's own ownership is derived from its pages.
 * A page is shown to a key (the default, or one player) when that key's level on it is Observer or above; the
 * journal gives a key Observer while any page is shown to it, else None. So it does not matter how a page was
 * shown: Show to players, or Foundry's own ownership tools, for everyone or for one player.
 *
 * Pure part (plain objects, tested in tools/test-missions-ownership.mjs):
 *   ownershipRepairs(entry, opts)  the writes that bring a journal to the rule, and the notices to show
 *   shownPages(entry, opts)        which ordinary pages are shown, and to whom
 *   showPlan(page, userIds)        the page update behind Show to players
 *   hidePlan(entry)                the page updates behind File's "Hide its shown pages from players" tick
 * with entry = { id, name, ownership, deleted, pages: [{ id, name, type, ownership }] }.
 *
 * Foundry part (GC clients; every write carries options.spycraft2.ensure so our own hooks leave it alone):
 *   ensureOwnership(entry, opts)   applies ownershipRepairs to a world journal
 *   showToPlayers(page, users)     shows one page to everyone (or to the given users) and opens it for them
 *   hideShownPages(entry)          applies hidePlan, then the rule
 *   ownershipNotices(notices, entry)  the sentences for a repair's notices
 *
 * Choices where the plan left a finding open (council round 17):
 * - Only the default and the keys of current non-GC users are read or written; a GC's or a deleted user's key
 *   stays as found and is never a hand change.
 * - An inheriting page takes the journal's levels only with `inherit: "entry"` (the migration and "Treat as a
 *   filed mission…", where the journal first becomes a mission), and then every key the journal holds, so a
 *   player who read it through the journal still does. Otherwise an inheriting key becomes None, so GC notes
 *   arriving in an import cannot turn readable; a notice names pages that players could read before.
 * - A journal in Deleted missions (`deleted`) derives None for every key; its pages keep their levels.
 * - The Mission summary (any page of type "mission") is never shown: its levels go back to None.
 */
import { loc } from "../../../i18n.mjs";
import { DELETED_MISSIONS_FLAG } from "./access.mjs";

const INHERIT = -1;
const NONE = 0;
const OBSERVER = 2;

/**
 * Options that mark a write as one of the system's own repairs; hooks skip it. A new object each time, because
 * Foundry writes into the options it is given.
 */
export const ensureOptions = () => ({ spycraft2: { ensure: true } });

const isSummary = page => page?.type === "mission";
const level = value => (Number.isInteger(value) ? value : undefined);
/** A journal has no parent to defer to: anything below None reads as None. */
const entryLevel = (entry, key) => {
  const own = level(entry.ownership?.[key]);
  return Math.max(own >= NONE ? own : (level(entry.ownership?.default) ?? NONE), NONE);
};
/** A key's level on a page: its own, else the page's default. */
const pageLevel = (ownership, key) => level(ownership[key]) ?? level(ownership.default) ?? INHERIT;
const shownTo = (ownership, key) => pageLevel(ownership, key) >= OBSERVER;

/**
 * The writes that bring a mission journal to the ownership rule.
 * @param {object} entry                    plain journal (see the file header)
 * @param {object} [opts]
 * @param {string[]} [opts.players]         ids of the world's non-GC users
 * @param {"entry"|"page"|null} [opts.cause]  what changed: "entry" when the journal's own ownership was set by hand
 * @param {"none"|"entry"} [opts.inherit]   what an inheriting page key becomes (default "none")
 * @returns {{ entry: object|null, pages: object[], notices: object[] }} `entry` and `pages` are update data
 *   ({ ownership } and { _id, ownership }); a notice is { kind: "entry"|"summary"|"inherit", level, pages? }.
 */
export function ownershipRepairs(entry, { players = [], cause = null, inherit = "none" } = {}) {
  const keys = ["default", ...players];
  const pages = [];
  const notices = [];
  const resolved = [];
  const lostReaders = [];
  let summaryTouched = false;

  for (const page of entry.pages ?? []) {
    const before = page.ownership ?? {};
    const after = { ...before };
    if (isSummary(page)) {
      for (const key of keys) {
        const own = level(before[key]);
        if (key === "default" ? own !== NONE : own !== undefined && own !== NONE) {
          after[key] = NONE;
          if (own > NONE) summaryTouched = true;
        }
      }
    } else {
      const defers = (level(before.default) ?? INHERIT) === INHERIT;
      let lost = false;
      for (const key of keys) {
        const own = level(before[key]);
        const inheriting = key === "default" ? defers : own === INHERIT;
        const through = key !== "default" && own === undefined && defers && level(entry.ownership?.[key]) !== undefined;
        if (inherit === "entry") {
          if (inheriting || through) after[key] = entryLevel(entry, key);
        } else if (inheriting) {
          after[key] = NONE;
          if (entryLevel(entry, key) >= OBSERVER) lost = true;
        } else if (through && entryLevel(entry, key) >= OBSERVER) lost = true;
      }
      if (lost) lostReaders.push(page.name);
      resolved.push(after);
    }
    const changed = Object.fromEntries(keys.filter(key => after[key] !== before[key]).map(key => [key, after[key]]));
    if (Object.keys(changed).length) pages.push({ _id: page.id, ownership: changed });
  }

  if (summaryTouched) notices.push({ kind: "summary", level: "warn" });
  if (lostReaders.length) notices.push({ kind: "inherit", level: "info", pages: lostReaders });

  const named = players.filter(
    id => level(entry.ownership?.[id]) !== undefined || resolved.some(o => level(o[id]) !== undefined)
  );
  const derived = {};
  for (const key of ["default", ...named]) {
    const want = !entry.deleted && resolved.some(o => shownTo(o, key)) ? OBSERVER : NONE;
    if (level(entry.ownership?.[key]) !== want) derived[key] = want;
  }
  const entryChange = Object.keys(derived).length ? { ownership: derived } : null;
  if (entryChange && cause === "entry") notices.push({ kind: "entry", level: "warn" });
  return { entry: entryChange, pages, notices };
}

/**
 * The ordinary pages players can read: [{ id, name, all, users, except }]. `all`: shown by the page's default, and
 * then `except` lists the players whose own key hides it. Otherwise `users` lists the players shown it by their
 * own key.
 */
export function shownPages(entry, { players = [] } = {}) {
  const out = [];
  for (const page of entry.pages ?? []) {
    if (isSummary(page)) continue;
    const ownership = page.ownership ?? {};
    const all = shownTo(ownership, "default");
    const users = all ? [] : players.filter(id => shownTo(ownership, id));
    const except = all ? players.filter(id => !shownTo(ownership, id)) : [];
    if (all || users.length) out.push({ id: page.id, name: page.name, all, users, except });
  }
  return out;
}

/**
 * Show to players: the page's default to Observer, or with `userIds` those players' keys. Never lowers a level.
 * @returns {object|null} page update data, or null when nothing changes or the page is a Mission summary.
 */
export function showPlan(page, userIds = null) {
  if (isSummary(page)) return null;
  const ownership = page.ownership ?? {};
  const keys = userIds?.length ? userIds : ["default"];
  const changed = Object.fromEntries(keys.filter(key => !shownTo(ownership, key)).map(key => [key, OBSERVER]));
  return Object.keys(changed).length ? { ownership: changed } : null;
}

/**
 * File's hide tick (plan 6.10): each ordinary page shown by its default goes back to None. A page given to one
 * player by that player's own key stays theirs.
 * @returns {object[]} page updates ({ _id, ownership }).
 */
export function hidePlan(entry) {
  return (entry.pages ?? [])
    .filter(page => !isSummary(page) && shownTo({ default: page.ownership?.default }, "default"))
    .map(page => ({ _id: page.id, ownership: { default: NONE } }));
}

/* ------------------------------------------------------------------ */
/* Foundry                                                            */
/* ------------------------------------------------------------------ */

/** True for a journal the rule applies to: in the world, not in a compendium. */
export const isWorldJournal = entry =>
  !!entry && !entry.inCompendium && !entry.pack && globalThis.game?.journal?.get?.(entry.id) === entry;

/** True for a journal inside the flagged Deleted missions folder (plan 4.2). */
export function inDeletedMissions(entry) {
  for (let folder = entry?.folder, depth = 0; folder && depth < 10; folder = folder.folder, depth += 1)
    if (folder.flags?.spycraft2?.[DELETED_MISSIONS_FLAG]) return true;
  return false;
}

/** Ids of the world's non-GC users. */
export const playerIds = () => [...(globalThis.game?.users ?? [])].filter(user => !user.isGM).map(user => user.id);

/** The journal as the plain object the pure functions read. */
export function plainJournal(entry, { deleted = inDeletedMissions(entry) } = {}) {
  return {
    id: entry.id,
    name: entry.name,
    deleted,
    ownership: { ...entry.ownership },
    pages: [...entry.pages].map(page => ({
      id: page.id,
      name: page.name,
      type: page.type,
      ownership: { ...page.ownership }
    }))
  };
}

/** The sentence for each notice of a repair, as [{ level, text }]. */
export function ownershipNotices(notices, entry) {
  const name = entry.name;
  return notices.map(notice => {
    if (notice.kind === "entry")
      return {
        level: notice.level,
        text: loc`${name}'s journal ownership was set back: it follows its pages. Use Show to players (Intel Phase, in Prep or Play), or a page's own ownership.`
      };
    if (notice.kind === "summary")
      return {
        level: notice.level,
        text: loc`The Mission summary stays GC only. For players, use Show to players on the Briefing or a handout (Intel Phase, in Prep or Play).`
      };
    const list = notice.pages.join(", ");
    return {
      level: notice.level,
      text: loc`${name}: ${list} had no level set: now GC only. To show a page, use Show to players or the page's own ownership.`
    };
  });
}

const queues = new Map();

/**
 * Bring a world journal to the ownership rule now. Calls for one journal run one after another, so a second call
 * made while the first writes finds nothing left to do. A GC client only; elsewhere, and for a journal outside
 * the world, it does nothing.
 * @param {JournalEntry} entry
 * @param {object} [opts]  `cause` and `inherit` as ownershipRepairs; `notify`: show the notices on this client.
 * @returns {Promise<object|null>} the repairs applied, or null when the rule does not apply here.
 */
export function ensureOwnership(entry, { cause = null, inherit = "none", notify = false } = {}) {
  if (!globalThis.game?.user?.isGM || !isWorldJournal(entry)) return Promise.resolve(null);
  const run = async () => {
    if (!isWorldJournal(entry)) return null;
    const repairs = ownershipRepairs(plainJournal(entry), { players: playerIds(), cause, inherit });
    if (repairs.pages.length) await entry.updateEmbeddedDocuments("JournalEntryPage", repairs.pages, ensureOptions());
    if (!isWorldJournal(entry)) return null;
    if (repairs.entry) await entry.update(repairs.entry, ensureOptions());
    if (notify)
      for (const { level: kind, text } of ownershipNotices(repairs.notices, entry))
        globalThis.ui?.notifications?.[kind]?.(text);
    return repairs;
  };
  const next = (queues.get(entry.id) ?? Promise.resolve()).then(run, run);
  queues.set(entry.id, next);
  const done = () => queues.get(entry.id) === next && queues.delete(entry.id);
  next.then(done, done);
  return next;
}

/**
 * Show to players: make one page of a mission journal readable (for everyone, or for `users`), let the journal
 * follow, and open the page on those players' screens. Unlike Foundry's own Show Players, the page then stays in
 * the players' Journal.
 * @param {JournalEntryPage} page
 * @param {Array<User|string>|null} [users]  users or ids; null or an empty list: every player (as core's Show Players)
 * @returns {Promise<boolean>} false when refused (not a GC, a Mission summary, a journal outside the world or in
 *   Deleted missions).
 */
export async function showToPlayers(page, users = null) {
  const entry = page?.parent;
  if (!globalThis.game?.user?.isGM || !isWorldJournal(entry) || inDeletedMissions(entry)) return false;
  if (isSummary(page)) {
    globalThis.ui?.notifications?.warn(ownershipNotices([{ kind: "summary", level: "warn" }], entry)[0].text);
    return false;
  }
  const ids = users?.length ? users.map(user => user?.id ?? user) : null;
  const change = showPlan({ type: page.type, ownership: { ...page.ownership } }, ids);
  if (change) await page.update(change, ensureOptions());
  await ensureOwnership(entry);
  await globalThis.game.journal.constructor.show(page, { force: false, users: ids ?? [] });
  return true;
}

/**
 * Give every page of a plain world journal that inherits the journal's levels as its own, and change nothing else
 * (the journal's own ownership included). "Treat as a filed mission…" runs it before the record is written.
 * `pages` is `inheritingPageChanges(entry)`, read by the caller first so it knows what may have been written if
 * the update throws part way.
 * @returns {Promise<boolean>} whether none is left to make (a module's hook can stop an update without an error)
 *
 * Accepted limit (contract decision 10(b)): Foundry has no compare-and-set, so this checks what it can last thing
 * after the call (nothing left inheriting, the journal's own levels unchanged). A module that rewrites a level inside
 * the update itself (Observer written as None, say) is not detected: that one-call gap stays.
 */
export const inheritingPageChanges = entry =>
  ownershipRepairs(plainJournal(entry), { players: playerIds(), inherit: "entry" }).pages;
export async function settleInheritingPages(entry, pages) {
  if (!globalThis.game?.user?.isGM || !isWorldJournal(entry)) return false;
  const levels = () => JSON.stringify(Object.entries(entry.ownership ?? {}).sort());
  const before = levels();
  if (pages.length) await entry.updateEmbeddedDocuments("JournalEntryPage", pages, ensureOptions());
  // The journal's own levels changed meanwhile (another GC): the pages took the old ones, so it is not settled.
  return inheritingPageChanges(entry).length === 0 && levels() === before;
}

/**
 * File's hide tick: every page shown by its default goes back to GC only and the journal follows.
 * @returns {Promise<number>} how many pages were hidden.
 */
export async function hideShownPages(entry, opts = {}) {
  if (!globalThis.game?.user?.isGM || !isWorldJournal(entry)) return 0;
  // `opts.pageIds`: only the pages a confirmed dialog named; a page shown while it was open stays shown.
  const only = Array.isArray(opts.pageIds) ? new Set(opts.pageIds) : null,
    updates = hidePlan(plainJournal(entry)).filter(update => !only || only.has(update._id));
  if (updates.length) await entry.updateEmbeddedDocuments("JournalEntryPage", updates, ensureOptions());
  await ensureOwnership(entry, opts);
  return updates.length;
}
