/**
 * Number boxes on the system's sheets and dialogs.
 *
 * A click into a number box selects its value, so typing replaces it ("4", not "40" after the caret lands before
 * the 0). A mouse wheel over a focused box scrolls the window instead of nudging the number by one.
 */
const SCOPE = ".spycraft2, .sc2-card";
const numberBox = target =>
  target?.matches?.('input[type="number"]') && !target.readOnly && !target.disabled && target.closest?.(SCOPE)
    ? target
    : null;

function scroller(element) {
  for (let node = element?.parentElement; node; node = node.parentElement) {
    const style = node.ownerDocument?.defaultView?.getComputedStyle?.(node);
    if (/(auto|scroll)/.test(style?.overflowY ?? "") && node.scrollHeight > node.clientHeight) return node;
  }
  return null;
}

export function installNumberFieldHooks(doc = globalThis.document) {
  if (!doc?.addEventListener) return;
  let clicked = null;
  doc.addEventListener(
    "pointerdown",
    event => {
      const box = numberBox(event.target);
      clicked = box && doc.activeElement !== box ? box : null;
    },
    true
  );
  doc.addEventListener(
    "focusin",
    event => {
      const box = numberBox(event.target);
      if (box && box === clicked) box.select?.();
    },
    true
  );
  // The click's own mouseup would put the caret back where the pointer is; keep the selection the focus made.
  doc.addEventListener(
    "mouseup",
    event => {
      if (clicked && event.target === clicked) event.preventDefault();
      clicked = null;
    },
    true
  );
  doc.addEventListener(
    "wheel",
    event => {
      const box = numberBox(event.target);
      if (!box || doc.activeElement !== box) return;
      event.preventDefault();
      scroller(box)?.scrollBy?.({ top: event.deltaY });
    },
    { capture: true, passive: false }
  );
}
