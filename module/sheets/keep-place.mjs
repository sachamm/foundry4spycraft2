/**
 * A sheet saves on every change and redraws its parts, and other people's actions redraw it too. Foundry puts focus
 * back on a field that has an id or a name, but not the text still being typed there, and not on a button at all.
 * These helpers carry both across a redraw of one part.
 */

const TEXT_TYPES = new Set(["text", "search", "url", "tel", "password", "email", "number"]);
const escape = value => globalThis.CSS?.escape?.(String(value)) ?? String(value).replace(/["\\]/g, "\\$&");
const disclosureStates = root =>
  [...(root?.querySelectorAll?.("details:not([data-key])") ?? [])].map(details => ({
    title: details.querySelector("summary")?.textContent?.trim() ?? "",
    open: details.open
  }));

/** A selector for a control that has no id or name: its action and the data that tells it from its neighbours. */
function controlSelector(control) {
  const data = Object.entries(control.dataset ?? {}).filter(
    ([key]) => !key.startsWith("sc2") && !key.startsWith("tooltip")
  );
  if (!data.length) return null;
  const tag = control.tagName.toLowerCase();
  const attribute = key => `data-${key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`;
  const own = data.map(([key, value]) => `[${attribute(key)}="${escape(value)}"]`).join("");
  // A row verb (edit, remove) repeats for every item; the row's item id tells the rows apart.
  const row = control.closest("[data-item-id]");
  return `${row && row !== control ? `[data-item-id="${escape(row.dataset.itemId)}"] ` : ""}${tag}${own}`;
}

/**
 * What to carry across a redraw of `prior`: the focused field's unsaved text and caret, or the focused button.
 * @param {HTMLElement} prior  The part about to be replaced
 * @param {{name: string, value: string}|null} [committed]  The field and text of the change being saved, if any
 * @returns {object|null}
 */
export function capturePlace(prior, committed = null) {
  const active = prior?.ownerDocument?.activeElement;
  if (!active || !prior.contains(active)) return null;
  if (active.tagName === "SUMMARY")
    return { selector: "details > summary", summary: active.textContent.trim(), focusOnly: true };
  const typing =
    active.tagName === "TEXTAREA" ||
    (active.tagName === "INPUT" && TEXT_TYPES.has(active.type)) ||
    active.tagName === "SELECT";
  if (typing && (active.name || active.id)) {
    // Only text the document does not hold yet needs carrying; a clean field takes the new value.
    // Text that was just sent for saving is not carried either: the document may correct it (a clamped number).
    const sent = committed && committed.name === active.name && committed.value === active.value;
    const dirty = active.tagName !== "SELECT" && active.value !== active.defaultValue && !sent;
    const selector = active.id
      ? `#${escape(active.id)}`
      : `${active.tagName.toLowerCase()}[name="${escape(active.name)}"]`;
    // A clean field keeps the focus alone (a Wealth number just saved stays focused), and takes the new value.
    if (!dirty) return { selector, index: 0, focusOnly: true };
    const place = { selector, value: active.value };
    try {
      place.caret = [active.selectionStart, active.selectionEnd, active.selectionDirection];
    } catch {
      // A number field has no caret to read.
    }
    return place;
  }
  if (active.id || active.name) return null;
  const selector = controlSelector(active);
  if (!selector) return null;
  // Several controls can share one description; remember which of them had focus.
  return { selector, index: [...prior.querySelectorAll(selector)].indexOf(active), focusOnly: true };
}

/**
 * Put back what capturePlace() kept, in the freshly drawn part.
 * @param {HTMLElement} fresh
 * @param {object|null} place
 */
export function restorePlace(fresh, place, { focus = true } = {}) {
  if (!place || !fresh?.querySelectorAll) return;
  const matches = [...fresh.querySelectorAll(place.selector)];
  const target = place.summary
    ? matches.find(summary => summary.textContent.trim() === place.summary)
    : place.focusOnly
      ? (matches[place.index] ?? matches[0])
      : matches[0];
  if (!target || target.disabled) return;
  if (!place.focusOnly) {
    target.value = place.value;
    // A browser reports a change only for text the user typed into this element, and this text was typed into the
    // one it replaced. Report the change on leaving the field unless further typing has made the browser do so.
    let reported = false;
    target.addEventListener("change", () => (reported = true), { once: true });
    target.addEventListener(
      "blur",
      () => {
        if (!reported && target.isConnected && target.value !== target.defaultValue)
          target.dispatchEvent(new Event("change", { bubbles: true }));
      },
      { once: true }
    );
    if (!focus) return;
    target.focus({ preventScroll: true });
    if (place.caret?.[0] !== null && place.caret?.[0] !== undefined)
      try {
        target.setSelectionRange(...place.caret);
      } catch {
        // Not a field with a caret.
      }
    return;
  }
  if (!focus) return;
  target.focus({ preventScroll: true });
  // A field reached by Tab just before the redraw has its value selected again, so typing replaces it rather than
  // adding digits to it.
  if (target.tagName === "INPUT" && ["number", "text", ""].includes(target.type)) {
    target.select?.();
    // The window can still be settling (its own focus pass, a second redraw part): select again once it has, unless
    // the user has typed or moved on meanwhile.
    const value = target.value,
      view = target.ownerDocument?.defaultView;
    view?.requestAnimationFrame?.(() => {
      if (target.isConnected && target.ownerDocument.activeElement === target && target.value === value)
        target.select?.();
    });
  }
}

/** Sheets that keep the user's place across a redraw. Wrap the Handlebars mixin, which owns the part hooks. */
export const KeepPlace = Base =>
  class extends Base {
    _onRender(context, options) {
      super._onRender?.(context, options);
      const root = this.element;
      if (!root?.addEventListener || root.dataset.sc2KeepPlace) return;
      root.dataset.sc2KeepPlace = "true";
      // Remember what each change sent, so the redraw that follows does not write it back over the saved value.
      root.addEventListener(
        "change",
        event => {
          const field = event.target;
          if (field?.name) this._committedField = { name: field.name, value: field.value };
        },
        true
      );
      root.addEventListener("input", () => (this._committedField = null), true);
      root.addEventListener("focusin", event => {
        if (event.target.name?.startsWith("system.wealthAllocation.")) root.dataset.sc2LastWealth = event.target.name;
      });
    }

    _preSyncPartState(partId, newElement, priorElement, state) {
      super._preSyncPartState?.(partId, newElement, priorElement, state);
      const captured = capturePlace(priorElement, this._committedField),
        remembered = this._sc2Places?.get(partId),
        field = remembered?.selector ? priorElement?.querySelector?.(remembered.selector) : null,
        unsent =
          remembered &&
          !remembered.focusOnly &&
          field?.value === remembered.value &&
          field.value !== field.defaultValue &&
          !(this._committedField?.name === field.name && this._committedField.value === field.value);
      state.sc2Place = captured ?? (unsent ? remembered : null);
      if (captured) (this._sc2Places ??= new Map()).set(partId, captured);
      const active = priorElement?.ownerDocument?.activeElement;
      state.sc2Focus = !active || active === priorElement.ownerDocument.body || priorElement.contains(active);
      // Keep the scroll containers around a part as well as the part itself (Wealth lives inside Gear).
      state.sc2Scroll = [];
      for (let node = priorElement; node && node !== this.element?.parentElement; node = node.parentElement) {
        if (node.scrollTop || node.scrollLeft)
          state.sc2Scroll.push({ node, root: node === priorElement, top: node.scrollTop, left: node.scrollLeft });
        if (node === this.element) break;
      }
      state.sc2Details = disclosureStates(priorElement);
    }

    _syncPartState(partId, newElement, priorElement, state) {
      super._syncPartState?.(partId, newElement, priorElement, state);
      const kept = [...(state.sc2Details ?? [])];
      for (const details of newElement?.querySelectorAll?.("details:not([data-key])") ?? []) {
        const title = details.querySelector("summary")?.textContent?.trim() ?? "";
        const index = kept.findIndex(row => row.title === title);
        if (index >= 0) details.open = kept.splice(index, 1)[0].open;
      }
      restorePlace(newElement, state.sc2Place, { focus: state.sc2Focus !== false });
      for (const scroll of state.sc2Scroll ?? []) {
        const node = scroll.root ? newElement : scroll.node;
        node.scrollTop = scroll.top;
        node.scrollLeft = scroll.left;
      }
    }
  };
