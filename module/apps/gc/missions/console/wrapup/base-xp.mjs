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
 *   opened again, with its text, in the next drawing. Enter, Esc, a write, or the GC leaving the field (its blur; a
 *   redraw takes the field away without one) ends the draft.
 */
import { wireValueButtons } from "../value-button.mjs";

/** The largest base XP End and Wrap-up keep (plans/end.mjs `wholeOrNull`). */
export const BASE_XP_MAX = 1_000_000;

const NAME = "baseXp",
  FIELD_KEY = "wrapup-base-xp-field";
const scopeOf = node => node?.closest?.(".gc-value-wrap")?.dataset?.valueScope ?? "";
const baseXpField = node => node?.matches?.(".gc-value-field") && node.closest?.(`[data-value-for="${NAME}"]`);

let draft = null;
const wiredRoots = new WeakSet();

export function wireBaseXp(element, app, { scope, save, queue }) {
  if (!element) return;
  wireValueButtons(element, {
    onSet: (name, value, control, at) => save(value, at),
    onClear: (name, control, at) => save(null, at),
    max: BASE_XP_MAX
  });
  if (!wiredRoots.has(element)) {
    wiredRoots.add(element);
    element.addEventListener("sc2-commit", event => {
      if (event.detail?.name !== NAME) return;
      draft = null;
      const write = event.detail?.write;
      // The value button reports its own failure; the queue only waits for it.
      if (write?.then) queue(write.catch(() => null));
    });
    element.addEventListener("focusin", event => {
      const field = event.target;
      if (!baseXpField(field)) return;
      // The shell puts the focus back on this key after a redraw (focusSelector), so the field opened again keeps it.
      field.dataset.focusKey = FIELD_KEY;
      draft = { app, scope: scopeOf(field), text: field.value };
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
    element.addEventListener(
      "blur",
      event => {
        if (baseXpField(event.target)) draft = null;
      },
      true
    );
  }
  // The field a redraw took away comes back, for the same window and mission only.
  const open = draft;
  if (!open || (open.app && app && open.app !== app)) return;
  const button = [...element.querySelectorAll(`[data-value-button][data-name="${NAME}"]`)].find(
    node => scopeOf(node) === open.scope
  );
  if (open.scope !== scope() || !button) return void (draft = null);
  const wrap = button.closest(".gc-value-wrap");
  button.click();
  const field = wrap?.querySelector(".gc-value-field");
  if (!field) return void (draft = null);
  field.value = open.text;
  field.dataset.focusKey = FIELD_KEY;
  draft = open;
}
