/**
 * Keeping open Mission summaries current (design 6.12, "Redraw: one list"). The mirror writes a journal with
 * `render: false`, so nothing of Foundry's redraws an open summary; this list does, for page views and embed
 * cards alike.
 *
 * One registry holds every open view. A change asks for a redraw; requests within 250 ms are one redraw. A redraw
 * whose HTML is unchanged touches nothing. A changed one waits while the reader has text selected inside the view,
 * then is written into the view's own element, and focus goes back to the button or link that had it. (Writing
 * into the element, rather than re-rendering the frameless page sheet in place, is the plan's fallback for a fact
 * nobody could check without a running Foundry; it serves both cases.)
 *
 * `createRedrawRegistry` is pure but for the functions handed to it, so its timing has Node tests; the DOM
 * helpers below it have a browser test.
 */
export const REDRAW_DELAY = 250;

/**
 * @param {object} deps
 * @param {(view: object) => Promise<string>} deps.render   the view's HTML now
 * @param {(view: object, html: string) => void} deps.apply write it into the view's element
 * @param {(view: object) => boolean} deps.connected        the view's element is still in the document
 * @param {(view: object) => boolean} deps.selecting        the reader has text selected inside it
 * @param {(fn: () => void, view: object) => void} deps.onSelectionChange call `fn` once, at the next change of
 *   selection in the view's document
 * @param {(view: object) => any} [deps.scope]               the view's document (a popped-out window has its own)
 * @param {number} [deps.delay]
 */
export function createRedrawRegistry({
  render,
  apply,
  connected = () => true,
  selecting = () => false,
  onSelectionChange = () => {},
  scope = () => null,
  delay = REDRAW_DELAY,
  setTimer = (fn, ms) => globalThis.setTimeout(fn, ms),
  report = error => console.error("spycraft2 | Mission summary: redraw failed", error)
}) {
  const views = new Set();
  let timer = null,
    // The documents a selection is being waited on in: one listener each.
    waiting = new Set(),
    running = Promise.resolve();

  const schedule = () => {
    if (timer !== null) return;
    timer = setTimer(() => {
      timer = null;
      running = running.then(flush).catch(report);
    }, delay);
  };

  async function flush() {
    for (const view of [...views]) {
      if (!connected(view)) {
        views.delete(view);
        continue;
      }
      if (!view.dirty) continue;
      // One view that cannot be drawn does not hold up the others.
      try {
        await redraw(view);
      } catch (error) {
        report(error);
      }
    }
    // A document none of the views is in any more (a closed pop-out) is let go.
    for (const where of [...waiting]) if (![...views].some(view => scope(view) === where)) waiting.delete(where);
  }

  async function redraw(view) {
    // Taken before the render: a request that arrives while the template renders marks it again, and the
    // flush that request scheduled then draws the newer page.
    view.dirty = false;
    const html = await render(view);
    // Removed, or redrawn by Foundry, while the template rendered.
    if (!views.has(view)) return;
    if (!connected(view)) {
      views.delete(view);
      return;
    }
    if (html === view.html) return;
    if (selecting(view)) {
      // Dirty again: the reader keeps the older page until the selection changes.
      view.dirty = true;
      const where = scope(view);
      if (!waiting.has(where)) {
        waiting.add(where);
        onSelectionChange(() => {
          waiting.delete(where);
          schedule();
        }, view);
      }
      return;
    }
    apply(view, html);
    // Only once written: a write that failed is tried again at the next request.
    view.html = html;
  }

  return {
    /**
     * Add an open view: `{ kind: "view" | "embed", journalId, team: string[], html, ...whatever render needs }`.
     * `html` is what it shows now, when known. Returns the function that takes it off the list.
     */
    add(view) {
      // Closed views go as new ones come, not only at the next redraw.
      for (const other of views) if (!connected(other)) views.delete(other);
      views.add(view);
      return () => views.delete(view);
    },
    /** Ask for a redraw of the views `matches` accepts (default: all). */
    request(matches = () => true) {
      let any = false;
      for (const view of views) {
        let wanted = false;
        // A view whose own record cannot be read does not keep the others from being asked.
        try {
          wanted = Boolean(matches(view));
        } catch (error) {
          report(error);
        }
        if (wanted) {
          view.dirty = true;
          any = true;
        }
      }
      if (any) schedule();
    },
    /** Resolves when the redraws under way are done. For tests. */
    settled: () => running,
    get size() {
      return views.size;
    }
  };
}

/**
 * The actor changes a full view follows: a name, the reward ledger, the level progression (career level is its
 * length; a first level in a class also adds a class item, which has its own hooks below), or the standing that
 * Readiness reads for a burned or targeted agent. Not wounds, dice or anything else.
 */
export function actorChangeCounts(changes) {
  if (!changes || typeof changes !== "object") return false;
  if ("name" in changes) return true;
  const system = changes.system;
  if (!system || typeof system !== "object") return false;
  return ["codename", "missionXPRewards", "progression", "reputation", "netWorth", "affiliationType"].some(
    key => key in system || `-=${key}` in system || `==${key}` in system
  );
}

/** True when a journal update touches the system's flags, a whole namespace removed or replaced included. */
export function flagsChanged(changes) {
  if (!changes || typeof changes !== "object") return false;
  if ("-=flags" in changes || "==flags" in changes) return true;
  const flags = changes.flags;
  if (!flags || typeof flags !== "object") return false;
  return ["spycraft2", "-=spycraft2", "==spycraft2"].some(key => key in flags);
}

/** The world settings whose change redraws every summary. */
export const REDRAW_SETTINGS = Object.freeze(
  ["mission", "sceneState", "campaign", "seasons", "clock"].map(key => `spycraft2.${key}`)
);

/**
 * The redraw triggers, by hook name (design 6.12). Not on wounds, dice, tokens, fights or chat, and on the clock
 * only when its month changes (Readiness compares a mission's date with it); an embed card never follows an actor.
 * `clockMonth()` names the month the clock shows ("1962-3"), or null with no date.
 */
export function redrawHooks({ registry, enabled, isMission, wasMission = isMission, clockMonth = () => null }) {
  const full = () => registry.request(view => view.kind === "view");
  let month;
  const all = () => registry.request();
  const journal = entry => {
    if (enabled() === true && isMission(entry)) all();
  };
  const readMonth = () => {
    try {
      return clockMonth();
    } catch {
      return null;
    }
  };
  const settingChanged = setting => {
    if (enabled() !== true || !REDRAW_SETTINGS.includes(setting?.key)) return;
    // The date set outright: what the clock shows now is what the next tick is compared with.
    if (setting.key === "spycraft2.clock") month = readMonth();
    all();
  };
  const agent = actor => registry.request(view => view.kind === "view" && (view.team ?? []).includes(actor?.id));
  /** An agent's level is the sum of its class items' levels. */
  const classLevel = item => {
    if (enabled() === true && item?.type === "class" && item.parent?.documentName === "Actor") agent(item.parent);
  };
  /** The Pages list and the briefing Readiness reads: only the views of that page's own journal. */
  const page = document => {
    const id = document?.parent?.id;
    if (enabled() === true && id && isMission(document.parent)) registry.request(view => view.journalId === id);
  };
  /** A map made or deleted: Readiness notes a linked map that is gone. */
  const map = () => {
    if (enabled() === true) full();
  };
  return {
    createJournalEntry: journal,
    createJournalEntryPage: page,
    updateJournalEntryPage: page,
    deleteJournalEntryPage: page,
    createScene: map,
    deleteScene: map,
    deleteJournalEntry(entry) {
      if (enabled() === true && wasMission(entry)) all();
    },
    updateJournalEntry(entry, changes) {
      if (enabled() !== true) return;
      // Its flag (the mirror included), its name, or a move in or out of Deleted missions.
      const flagged = flagsChanged(changes),
        counts = flagged || "name" in (changes ?? {}) || "folder" in (changes ?? {});
      if (counts && (isMission(entry) || flagged)) all();
    },
    createSetting: settingChanged,
    updateSetting: settingChanged,
    updateActor(actor, changes) {
      if (enabled() === true && actorChangeCounts(changes)) agent(actor);
    },
    /**
     * A team agent restored or imported under its id: its name is back. An actor of any kind made or deleted can
     * also be an antagonist row's, which Readiness notes when it is gone.
     */
    createActor: map,
    deleteActor: map,
    /** World time moves every round of a fight: only a new month on the clock asks for anything. */
    updateWorldTime() {
      if (enabled() !== true) return;
      const now = readMonth();
      if (now === month) return;
      month = now;
      full();
    },
    createItem: classLevel,
    updateItem: classLevel,
    deleteItem: classLevel
  };
}

/* ------------------------------------------------------------------ */
/* DOM                                                                */
/* ------------------------------------------------------------------ */

/** True when the reader has a text selection that lies inside `element`, at either end or across it. */
export function selectionInside(element) {
  const selection = element?.ownerDocument?.getSelection?.();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return false;
  if (element.contains(selection.anchorNode) || element.contains(selection.focusNode)) return true;
  // A selection that starts before the summary and ends after it.
  return selection.containsNode?.(element, true) === true;
}

/** What had focus inside `element`: the console button, or a link by its document and place. */
function focusKey(element) {
  const active = element.ownerDocument?.activeElement;
  if (!active || !element.contains(active)) return null;
  if (active.matches("button[data-mission-console]")) return { selector: "button[data-mission-console]", index: 0 };
  const uuid = active.getAttribute?.("data-uuid");
  if (!uuid) return null;
  const selector = `a[data-uuid="${globalThis.CSS?.escape ? CSS.escape(uuid) : uuid}"]`;
  return { selector, index: [...element.querySelectorAll(selector)].indexOf(active) };
}

/**
 * Write new HTML into a view's element and put focus back where it was.
 * @param {HTMLElement} element
 * @param {string} html
 * @param {object} [opts]  `unwrap`: the HTML has one root element standing for `element`; take its children.
 */
export function writeSummary(element, html, { unwrap = false } = {}) {
  const key = focusKey(element);
  const fragment = element.ownerDocument.createRange().createContextualFragment(html);
  const source = unwrap ? (fragment.firstElementChild ?? fragment) : fragment;
  element.replaceChildren(...source.childNodes);
  if (!key) return;
  const again = element.querySelectorAll(key.selector);
  (again[key.index] ?? again[0])?.focus?.({ preventScroll: true });
}

/** A copy of `node` with the white space between its tags left out: a partial is indented where it is called. */
function tidied(node) {
  const copy = node.cloneNode(true);
  const walker = copy.ownerDocument.createTreeWalker(copy, 4 /* NodeFilter.SHOW_TEXT */);
  const texts = [];
  while (walker.nextNode()) texts.push(walker.currentNode);
  for (const text of texts) {
    const value = text.nodeValue.replace(/\s+/g, " ").trim();
    if (value) text.nodeValue = value;
    else text.remove();
  }
  copy.normalize();
  return copy;
}

/**
 * True when `element` already shows `html` (for `unwrap`, the children of its one root): the new markup is parsed
 * into a copy of the element and the two are compared node by node, white space between tags aside.
 */
export function showsSummary(element, html, { unwrap = false } = {}) {
  const fragment = element.ownerDocument.createRange().createContextualFragment(html);
  const copy = element.cloneNode(false);
  copy.replaceChildren(...(unwrap ? (fragment.firstElementChild ?? fragment) : fragment).childNodes);
  return tidied(copy).isEqualNode(tidied(element));
}

/**
 * The page a view draws from now. A view of a world journal looks its page up again at each draw: the journal may
 * have been deleted since, or made again under the same id, and the document the view first held would still read
 * the old flags. `null` when the source is gone. A copy in a compendium has no such list, and keeps what it holds.
 */
export function currentPage(view, journals, type = null) {
  if (view?.world !== true) return view?.page ?? null;
  const page = journals?.get?.(view.journalId)?.pages?.get?.(view.pageId) ?? null;
  return page && (type === null || page.type === type) ? page : null;
}
