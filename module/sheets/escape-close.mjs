/**
 * Escape closes a sheet when the keyboard is on one of its own controls (XP1-27). Foundry closes the top window on
 * Escape only when nothing has the focus, so after Alt+C or a pressed button the key did nothing. A field keeps
 * Escape for itself (a select's list, an edit to drop), and a dialog or menu opened over the sheet closes first.
 */

/** Whether this Escape press closes the sheet. */
export function escapeCloses(event) {
  if (event?.key !== "Escape" || event.defaultPrevented || event.isComposing) return false;
  const target = event.target;
  if (target?.closest?.("dialog, [role='dialog'], [role='menu'], [role='listbox']")) return false;
  // A context menu or a locked tooltip open over the page closes first, through Foundry's own Escape handling; the
  // focus stays on the sheet button that opened it, so the open element is looked for in the document.
  if (target?.ownerDocument?.querySelector?.("#context-menu, .locked-tooltip")) return false;
  if (target?.isContentEditable) return false;
  const tag = String(target?.tagName ?? "").toUpperCase();
  if (tag === "TEXTAREA" || tag === "SELECT") return false;
  // Only inputs that act like buttons give Escape to the sheet; the list is kept short on purpose.
  if (tag === "INPUT" && !["button", "checkbox", "radio", "submit", "reset"].includes(String(target.type ?? "")))
    return false;
  return true;
}

/** Listen once per sheet element: Escape from the sheet's own controls closes it. */
export function installEscapeClose(app) {
  const root = app?.element;
  if (!root || root.dataset.sc2EscapeClose) return;
  root.dataset.sc2EscapeClose = "true";
  root.addEventListener("keydown", event => {
    if (!escapeCloses(event)) return;
    event.preventDefault();
    event.stopPropagation();
    app.close();
  });
}
