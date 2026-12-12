/**
 * Keep each `<details data-key>` open or closed across redraws, as the user last left it. One mechanism for every
 * sheet; the GC Console keeps its own, because its sections are stored in a setting and step aside while searching.
 */
const stores = new WeakMap();

/**
 * @param {ParentNode} root
 * @param {Record<string, boolean>} open  the remembered states, kept by the caller for the life of the sheet
 * @param {object} [options]
 * @param {string} [options.prefix]  separates views that keep their own memory (an NPC's Play and Edit)
 * @param {Record<string, string>} [options.forced]  when given, a section marked `data-force-open` opens once when its
 *   reason first appears (an owed Charisma pick), after which the user's choice holds again
 */
export function rememberDisclosures(root, open, { prefix = "", forced = null } = {}) {
  for (const details of root?.querySelectorAll?.("details[data-key]") ?? []) {
    const key = prefix + details.dataset.key;
    if (forced) {
      const reason = details.dataset.forceOpen;
      if (reason && !forced[key]) {
        forced[key] = reason;
        open[key] = true;
      } else if (!reason) delete forced[key];
    }
    if (Object.hasOwn(open, key)) details.open = open[key];
    // The listener reads the current key and store, so a section kept across a redraw follows its new view.
    stores.set(details, { open, key });
    if (details.dataset.sc2Remembered) continue;
    details.dataset.sc2Remembered = "true";
    // Buttons in a banner expand it before its action can trigger a synchronous redraw.
    const summary = details.querySelector?.(":scope > summary[data-expand-actions]");
    summary?.addEventListener("click", event => {
      const button = event.target.closest?.("button[data-action]");
      if (!button || button.closest("summary") !== summary) return;
      details.open = true;
      const store = stores.get(details);
      if (store) store.open[store.key] = true;
      // Native buttons do not toggle their summary; let the application's action listener receive the click.
    });
    details.addEventListener("toggle", () => {
      const store = stores.get(details);
      if (details.isConnected && store) store.open[store.key] = details.open;
    });
  }
}
