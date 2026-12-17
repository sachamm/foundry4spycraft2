/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Wrap-up's base XP on the shared value button (plan v18, 19.1; value-button.mjs), wired by the view's `onRender`.
 * Kept apart from view.mjs (which needs Foundry) so a layout test can load it alone.
 *
 *   wireBaseXp(element, app, { scope, save, queue })
 *
 * `scope()` names the mission the view shows now; `save(value, scope)` writes the GC's figure (`null`: the rules')
 * and refuses for another mission; `queue(write)` puts an announced write in the console's write queue.
 *
 * - A figure kept by leaving its field with a press (Post XP report) is written only after that press's click
 *   (value-button.mjs). Its write is queued the moment it is announced (`sc2-commit`), so the action that click runs,
 *   which flushes the queue first, reads the new figure.
 * - A field still being typed when the view is drawn again (another GC's write redraws the console) would go unsaved:
 *   the shared control keeps what was typed only in its field. It is kept as a draft for its window and mission and
 *   opened again, with its text, in the next drawing; nothing half typed is written. Enter, Esc, a write, or the GC
 *   leaving the field ends the draft.
 * - `queue(write)` gets the write as the value button runs it, failure included, so an action clicked straight from
 *   the field stops when the figure it would read was not saved.
 */
import { wireValueButtons } from "../value-button.mjs";

/** The largest base XP End and Wrap-up keep (plans/end.mjs `wholeOrNull`). */
export const BASE_XP_MAX = 1_000_000;

const NAME = "baseXp",
  FIELD_KEY = "wrapup-base-xp-field";
const scopeOf = node => node?.closest?.(".gc-value-wrap")?.dataset?.valueScope ?? "";
const baseXpField = node => node?.matches?.(".gc-value-field") && node.closest?.(`[data-value-for="${NAME}"]`);

// `text` is null until the GC types: a field opened again then shows the figure drawn now, selected, as a fresh one.
let draft = null;
/** How long a field taken off the page waits for the drawing that brings it back (a view switch never does). */
const KEEP_MS = 2000;
// Each view element's window and queue, the newest call's (as `wireValueButtons` keeps its callbacks).
const wiredRoots = new WeakMap();

export function wireBaseXp(element, app, { scope, save, queue }) {
  if (!element) return;
  wireValueButtons(element, {
    onSet: (name, value, control, at) => save(value, at),
    onClear: (name, control, at) => save(null, at),
    max: BASE_XP_MAX
  });
  const first = !wiredRoots.has(element);
  wiredRoots.set(element, { app, queue });
  if (first) {
    const own = () => wiredRoots.get(element);
    element.addEventListener("sc2-commit", event => {
      if (event.detail?.name !== NAME) return;
      draft = null;
      const write = event.detail?.write;
      if (write?.then) own().queue(write);
    });
    element.addEventListener("focusin", event => {
      const field = event.target;
      if (!baseXpField(field)) return;
      // The shell puts the focus back on this key after a redraw (focusSelector), so the field opened again keeps it.
      field.dataset.focusKey = FIELD_KEY;
      draft = { app: own().app, scope: scopeOf(field), text: null, removedAt: null };
    });
    element.addEventListener("input", event => {
      if (draft && baseXpField(event.target)) draft.text = event.target.value;
    });
    // Capture phase: these run before the field's own listeners, which take the field off the page.
    element.addEventListener(
      "keydown",
      event => {
        if (baseXpField(event.target) && (event.key === "Enter" || event.key === "Escape")) draft = null;
      },
      true
    );
    // A blur is held back for a moment: a redraw that takes the field off the page also blurs it (Chromium), and that
    // must not keep a figure half typed ("14" of "1400", or a blank that clears). Once the removal is through (a
    // microtask later, still before the click of the press that left the field), a field still on the page was left
    // by the GC: its blur is sent again and the value button keeps the figure. A field taken away keeps its draft.
    element.addEventListener(
      "blur",
      event => {
        const field = event.target;
        if (!baseXpField(field) || field.sc2BlurAgain) return;
        event.stopPropagation();
        // The draft of this field, as it is now: a drawing that wires its replacement at once restores a new draft
        // before the microtask below runs, and that one is never expired here.
        const kept = draft;
        queueMicrotask(() => {
          if (!field.isConnected) {
            // Taken away: kept only for the drawing that follows at once, never for a later visit to Wrap-up.
            if (!kept || draft !== kept) return;
            kept.removedAt = Date.now();
            setTimeout(() => {
              if (draft === kept && kept?.removedAt) draft = null;
            }, KEEP_MS);
            return;
          }
          // Focused again meanwhile: still open.
          if (field.ownerDocument.activeElement === field) return;
          draft = null;
          field.sc2BlurAgain = true;
          try {
            field.dispatchEvent(new FocusEvent("blur", { relatedTarget: event.relatedTarget }));
          } finally {
            field.sc2BlurAgain = false;
          }
        });
      },
      true
    );
  }
  // The field a redraw took away comes back, for the same window and mission only.
  const open = draft;
  if (!open || (open.app && app && open.app !== app)) return;
  if (open.removedAt && Date.now() - open.removedAt > KEEP_MS) return void (draft = null);
  const button = [...element.querySelectorAll(`[data-value-button][data-name="${NAME}"]`)].find(
    node => scopeOf(node) === open.scope
  );
  if (open.scope !== scope() || !button) return void (draft = null);
  const wrap = button.closest(".gc-value-wrap");
  button.click();
  const field = wrap?.querySelector(".gc-value-field");
  if (!field) return void (draft = null);
  // Untouched, the field keeps the figure drawn now, selected; typed, it gets its text back.
  if (open.text !== null) field.value = open.text;
  field.dataset.focusKey = FIELD_KEY;
  draft = { ...open, removedAt: null };
}
