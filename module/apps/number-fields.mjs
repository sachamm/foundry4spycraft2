import { loc } from "../i18n.mjs";
import { announce } from "../announcements.mjs";
/**
 * Number boxes on the system's sheets and dialogs.
 *
 * Each click or Tab into a number box, or a dialog opening on one, selects its value, so typing replaces it ("4", not "40" after the caret lands before
 * the 0). A mouse wheel over a focused box scrolls the window instead of nudging the number by one.
 */
const SCOPE = ".spycraft2, .sc2-card";
const numberBox = target =>
  target?.matches?.('input[type="number"]') && !target.readOnly && !target.disabled && target.closest?.(SCOPE)
    ? target
    : null;

/** The nearest pane that can still scroll the way the wheel turns. */
function scroller(element, deltaY) {
  for (let node = element?.parentElement; node; node = node.parentElement) {
    const style = node.ownerDocument?.defaultView?.getComputedStyle?.(node);
    if (!/(auto|scroll)/.test(style?.overflowY ?? "") || node.scrollHeight <= node.clientHeight) continue;
    const room = deltaY < 0 ? node.scrollTop > 0 : node.scrollTop + node.clientHeight < node.scrollHeight - 1;
    if (room) return node;
  }
  return null;
}
// Wheel deltas come in pixels, lines or pages.
const pixels = event => event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1);

export function installNumberFieldHooks(doc = globalThis.document) {
  if (!doc?.addEventListener) return;
  let clicked = null;
  let tabAt = 0;
  doc.addEventListener(
    "keydown",
    event => {
      if (event.key === "Tab") tabAt = Date.now();
    },
    true
  );
  doc.addEventListener(
    "pointerdown",
    event => {
      const box = numberBox(event.target);
      // A click selects the value each time, even in the box that already has the focus.
      clicked = box;
    },
    true
  );
  doc.addEventListener(
    "focusin",
    event => {
      // Clicked, or first focused in a dialog (which opens on its field): typing replaces the value. A sheet's redraw
      // that hands the focus back to the box being typed in is left alone.
      const box = numberBox(event.target);
      if (!box) return;
      const firstInDialog = !!box.closest(".sc2-dialog, dialog") && !box.dataset.sc2Selected;
      // Reached by Tab: the value is selected, as a browser does for a text box, so "4" does not become "40".
      const tabbed = Date.now() - tabAt < 300;
      if (box === clicked || firstInDialog || tabbed) {
        box.dataset.sc2Selected = "true";
        box.select?.();
      }
    },
    true
  );
  // The click's own mouseup would put the caret back where the pointer is; keep the selection the focus made.
  doc.addEventListener(
    "mouseup",
    event => {
      if (clicked && event.target === clicked) {
        event.preventDefault();
        if (doc.activeElement === clicked) clicked.select?.();
      }
      clicked = null;
    },
    true
  );
  // A number past the box's range is said at once, rather than quietly changed by the save.
  doc.addEventListener(
    "change",
    event => {
      const box = numberBox(event.target);
      // A dialog says what it will not take in its own alert line.
      if (!box || box.value === "" || box.closest(".sc2-dialog, dialog, .application.dialog")) return;
      const value = Number(box.value),
        min = box.min === "" ? -Infinity : Number(box.min),
        max = box.max === "" ? Infinity : Number(box.max);
      if (Number.isFinite(value) && value >= min && value <= max) {
        if (box.dataset.sc2NumberError) {
          box.removeAttribute("aria-invalid");
          box.removeAttribute("aria-description");
          delete box.dataset.sc2NumberError;
        }
        return;
      }
      const name = box.getAttribute("aria-label") || box.closest("label")?.textContent?.trim() || "";
      const range =
        Number.isFinite(min) && Number.isFinite(max)
          ? `${min} to ${max}`
          : Number.isFinite(max)
            ? `≤ ${max}`
            : `≥ ${min}`;
      const message = name
        ? loc`${name}: ${value} is outside ${range}.`
        : loc`${value} is outside ${range} for this box.`;
      box.setAttribute("aria-invalid", "true");
      box.setAttribute("aria-description", message);
      box.dataset.sc2NumberError = "true";
      globalThis.ui?.notifications?.warn?.(message);
      announce(message);
    },
    true
  );
  doc.addEventListener(
    "wheel",
    event => {
      const box = numberBox(event.target);
      if (!box || doc.activeElement !== box) return;
      event.preventDefault();
      const top = pixels(event);
      scroller(box, top)?.scrollBy?.({ top });
    },
    { capture: true, passive: false }
  );
}
