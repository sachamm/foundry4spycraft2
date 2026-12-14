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
    // A banner's buttons sit beside its summary (never inside it) in a .gear-section-frame. They expand the section
    // before their action can trigger a synchronous redraw, and the summary leaves room for them.
    const actions = details.parentElement?.querySelector?.(":scope > [data-expand-actions]");
    if (actions && details.parentElement.querySelector(":scope > details[data-key]") === details) {
      actions.addEventListener("click", event => {
        if (!event.target.closest?.("button[data-action]")) return;
        details.open = true;
        const store = stores.get(details);
        if (store) store.open[store.key] = true;
      });
      fitBannerActions(details, actions);
    }
    details.addEventListener("toggle", () => {
      const store = stores.get(details);
      if (details.isConnected && store) store.open[store.key] = details.open;
    });
  }
}

/** Size a section's summary to the actions drawn over its right end, so the title never runs under them. */
function fitBannerActions(details, actions) {
  const summary = details.querySelector(":scope > summary");
  const Observer = globalThis.ResizeObserver;
  if (!summary || !Observer) return;
  const apply = (width, height) => {
    summary.style.setProperty("--sc2-banner-actions-width", `${Math.ceil(width)}px`);
    summary.style.setProperty("--sc2-banner-actions-height", `${Math.ceil(height)}px`);
  };
  new Observer(entries => {
    const box = entries?.[0]?.borderBoxSize?.[0];
    if (box) apply(box.inlineSize, box.blockSize);
    else {
      const w = actions.offsetWidth,
        h = actions.offsetHeight;
      apply(w, h);
    }
  }).observe(actions);
}
