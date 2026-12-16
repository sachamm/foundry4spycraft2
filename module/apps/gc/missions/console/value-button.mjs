/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * A figure the GC can set by hand (plan v18, 19.1 "Overrides: one pattern"): the rules give a figure, the GC types
 * another and it stands. One shared control for every view (Start's GC dice, Prep's and Wrap-up's Base XP, …).
 *
 * The figure is a borderless button. Click (or Enter, or Space) turns it into a number field in place, focused and
 * selected; Enter or leaving the field keeps what was typed, a blank field gives the rule's figure back, Esc keeps
 * the old figure. Set by the GC, it reads "1,200 (set by GC) [Clear]" and the rule's figure is in the tooltip
 * ("By the rules: 1,325").
 *
 *   valueButtonModel({ name, value, rule, set, label, field, scope })   what the partial draws
 *   valueButtonHtml(input)                                       the same markup, for views built as strings
 *   VALUE_BUTTON_TEMPLATE                                        the partial: {{> (VALUE_BUTTON_TEMPLATE) model}}
 *   wireValueButtons(root, { onSet, onClear })                   the click, Enter, Esc and blur wiring
 *   typedValue(text, { min })                                    what a typed figure means
 *
 * `name` keys the figure (`data-name`). `value` is the figure shown (the GC's while `set`), `rule` the rules' own,
 * `label` names the figure for screen readers ("Base XP"). With `field: true` the control also carries a hidden
 * input named `name`: "" while the rule's figure stands, else the GC's, so a dialog reads it with its other fields.
 * `scope` names whose figure it is (a mission's id) when one view shows several in turn: a save that lands after the
 * view has moved on never touches another's control of the same name.
 *
 * In a console view's template: `{{> "systems/spycraft2/templates/apps/gc/missions/value-button.hbs" model}}` (the
 * shell loads the partial before it draws a view, `loadValueButtonPartial()`), then `wireValueButtons(viewElement,
 * …)` in the view's `onRender`. A dialog built as a string uses `valueButtonHtml`.
 *
 * `onSet(name, value, control, scope)` and `onClear(name, control, scope)` write the override (one named operation)
 * and normally redraw the view. They write the figure where it is kept, for `scope` (the control's when the GC acted),
 * never into the control they are given: by the time a slow write lands the view may have drawn it again or reused it
 * for another mission, and a Clear queued behind a save gets `null` once no control of that scope is drawn. Once the
 * write lands, the control of that figure and scope shows the saved figure by itself. Without callbacks, a control
 * with a field sets its hidden input and sends a bubbling `change` from it, so a dialog that redraws on change picks
 * the figure up. A field typed in a deliberate console dialog keeps its own Enter (`data-sc2-enter-own`, see
 * `dialog.mjs`).
 *
 * The data write is the authority; this control is a convenience over it. Races are handled so that no typed figure is
 * lost, no figure is written to another mission and no dialog confirms unasked. By design, focus placement and
 * `aria-busy` after a race (a save landing while the view redraws or the GC moves on) are best effort: the figure
 * takes the focus back only if the focus is on it or on nothing, and a control the view draws itself carries no
 * `aria-busy` (the busy map still refuses an edit).
 */
import { refuseOrThrow } from "../../../../error-notices.mjs";
import { loc } from "../../../../i18n.mjs";

export const VALUE_BUTTON_TEMPLATE = "systems/spycraft2/templates/apps/gc/missions/value-button.hbs";

let partial = null;
/** Register the partial once, so any console view's template can include it (the shell calls this). */
export function loadValueButtonPartial() {
  // A load that fails is forgotten, so the next draw tries again rather than failing for the rest of the session;
  // so is a call made before Foundry's template loader exists.
  const load = globalThis.foundry?.applications?.handlebars?.loadTemplates;
  if (typeof load !== "function") return Promise.resolve();
  return (partial ??= Promise.resolve()
    .then(() => load([VALUE_BUTTON_TEMPLATE]))
    .catch(error => {
      partial = null;
      throw error;
    }));
}

const shownOf = value => (Number.isFinite(value) ? value.toLocaleString("en-US") : String(value ?? ""));

/** What the control draws (the partial's context). */
export function valueButtonModel({ name, value, rule, set = false, label = "", field = false, scope = "" } = {}) {
  const shown = shownOf(value),
    byRules = shownOf(rule);
  return {
    name,
    value: Number.isFinite(value) ? value : null,
    dataValue: Number.isFinite(value) ? String(value) : "",
    ruleValue: Number.isFinite(rule) ? String(rule) : "",
    label,
    scope: scope == null ? "" : String(scope),
    shown,
    set: Boolean(set),
    field: Boolean(field),
    fieldValue: set && Number.isFinite(value) ? String(value) : "",
    tooltip: loc`By the rules: ${byRules}`,
    aria: label ? loc`${label}: ${shown}. Type another figure.` : loc`${shown}. Type another figure.`,
    setText: loc`(set by GC)`,
    clear: loc`Clear`,
    clearAria: label ? loc`Clear ${label}: back to ${byRules}` : loc`Clear: back to ${byRules}`
  };
}

const esc = text =>
  String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/** The partial's markup, from the same model (a Node test keeps the two the same). */
export function valueButtonHtml(input) {
  const m = input?.tooltip ? input : valueButtonModel(input);
  return [
    `<span class="gc-value-wrap" data-value-for="${esc(m.name)}"${m.scope ? ` data-value-scope="${esc(m.scope)}"` : ""}>`,
    m.field ? `<input type="hidden" name="${esc(m.name)}" value="${esc(m.fieldValue)}">` : "",
    `<button type="button" class="gc-value" data-value-button data-name="${esc(m.name)}" data-value="${esc(m.dataValue)}"`,
    ` data-rule="${esc(m.ruleValue)}" data-label="${esc(m.label)}"`,
    ` data-tooltip="${esc(m.tooltip)}" aria-label="${esc(m.aria)}">${esc(m.shown)}</button>`,
    m.set
      ? ` <span class="gc-value-set">${esc(m.setText)}</span> <button type="button" class="gc-value-clear" data-value-clear data-name="${esc(m.name)}" aria-label="${esc(m.clearAria)}">${esc(m.clear)}</button>`
      : "",
    `</span>`
  ].join("");
}

/**
 * What a typed figure means: a whole number at least `min`, `null` for a blank field (the rule's figure back), or
 * `undefined` for anything else (the old figure stays). Thousands separators are allowed only where they belong
 * ("1,200"); "2,5", a lone ",", "0x10" or "1e3" are not figures.
 */
export function typedValue(text, { min = 0 } = {}) {
  const typed = String(text ?? "").trim();
  if (typed === "") return null;
  if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(typed)) return undefined;
  const value = Number(typed.replaceAll(",", ""));
  // "-0" is 0.
  return Number.isSafeInteger(value) && value >= min ? value + 0 : undefined;
}

// Whether a pointer is pressed in each document (kept by `watchPresses`): a field left by a press (its blur comes on
// mousedown) writes only once that press's click is through, so a view or dialog that redraws on the write never
// takes away the control the GC is clicking.
const pressed = new WeakMap();
const RELEASES = ["pointerup", "mouseup", "pointercancel", "contextmenu", "dragend"];
function watchPresses(doc) {
  if (!doc || pressed.has(doc)) return;
  pressed.set(doc, false);
  // A touch sends its compatibility mousedown (and the blur) after pointerup, so the mouse events count as a press too.
  // Only a primary press makes a click; a right press (its release may go to a context menu) never holds a write.
  const press = event => {
    if (!event.button) pressed.set(doc, true);
  };
  doc.addEventListener("pointerdown", press, true);
  doc.addEventListener("mousedown", press, true);
  // Released at pointerup (or mouseup): a write waiting for it runs a task later, after the click that press makes.
  const release = () => pressed.set(doc, false);
  for (const type of RELEASES) doc.addEventListener(type, release, true);
  // A press whose release never reaches the page (the window lost the focus, a native menu took the release) holds
  // nothing either: a pointer seen moving with no button down ends it.
  const lost = () => {
    release();
    flushWrites(doc);
  };
  doc.defaultView?.addEventListener?.("blur", lost);
  doc.addEventListener(
    "pointermove",
    event => {
      if (pressed.get(doc) && event.buttons === 0) lost();
    },
    true
  );
}

// The writes waiting for a press's click, per document: each `go` starts one now.
const waitingWrites = new WeakMap();

/**
 * Wait, if a pointer is pressed, until after its click; `null` if none is. `flushWrites` starts the waiting writes at
 * once (a click that opens another figure does so first).
 */
function afterPress(doc) {
  if (!doc || !pressed.get(doc)) return null;
  const waiting = waitingWrites.get(doc) ?? new Set();
  waitingWrites.set(doc, waiting);
  return new Promise(resolve => {
    let started = false;
    const go = () => {
      if (started) return;
      started = true;
      waiting.delete(go);
      for (const type of RELEASES) doc.removeEventListener(type, after, true);
      resolve();
    };
    const after = () => setTimeout(go);
    waiting.add(go);
    for (const type of RELEASES) doc.addEventListener(type, after, true);
  });
}

/** Start every write still waiting for a press's click. */
function flushWrites(doc) {
  for (const go of [...(waitingWrites.get(doc) ?? [])]) go();
}

/** The hidden field of a control drawn with `field: true`, set and announced (the default when no callback). */
function setField(wrap, value) {
  const hidden = wrap?.querySelector('input[type="hidden"]');
  if (!hidden) return;
  hidden.value = value === null ? "" : String(value);
  hidden.dispatchEvent(new Event("change", { bubbles: true }));
}

/**
 * Run one write of a figure: announced from `from` as `sc2-commit` (bubbling, `detail.write` its promise, `detail.name`
 * the figure) so a console dialog waits for it. Only a real write is announced (not Esc, a typo or the same figure).
 * The figure is busy until the write settles: it is held in `busy` (by scope and name, to its write), kept for the
 * element `wireValueButtons` was given, which outlives a redraw of the view, so a control drawn again meanwhile opens
 * no field and two writes of one figure never overlap, while another mission's figure of the same name stays free;
 * `aria-busy` shows it on the control. A write that fails is reported as the system reports any: a refusal as a warning, a fault rethrown to the error notice (`error-notices.mjs`).
 */
function track(busy, name, scope, wrap, from, run, root) {
  const key = busyKey(scope, name);
  wrap?.setAttribute("aria-busy", "true");
  // Announced before the write starts: `from` may leave the page as it runs (the field gives way to the button).
  let release;
  const write = new Promise((resolve, reject) => (release = { resolve, reject }));
  from.dispatchEvent(new CustomEvent("sc2-commit", { bubbles: true, detail: { write, name, scope } }));
  busy.set(key, write);
  run().then(release.resolve, release.reject);
  // Only the last write of a figure (a Clear may queue behind a save) ends its busy state, on whatever control shows
  // it then.
  const idle = () => {
    if (busy.get(key) !== write) return;
    busy.delete(key);
    // The control it started on, unless the view reused it for a figure busy of its own; and every control of it now.
    if (!busy.has(busyKey(wrap?.dataset?.valueScope ?? "", wrap?.dataset?.valueFor)))
      wrap?.removeAttribute("aria-busy");
    for (const control of controlsOf(root, name, scope)) control.removeAttribute("aria-busy");
  };
  write.then(idle, error => {
    idle();
    refuseOrThrow(error);
  });
  return write;
}

/**
 * Whether a control may take the focus back after its save: the focus is on it, or on nothing. The element it started
 * on counts only while it is still the same figure as `shown` (a view may have reused it for another mission, where
 * the GC may now be typing).
 */
function focusFree(wrap, shown) {
  const doc = (shown ?? wrap)?.ownerDocument,
    active = doc?.activeElement,
    mine = shown?.closest?.(".gc-value-wrap"),
    same =
      Boolean(wrap && mine) &&
      wrap.dataset.valueFor === mine.dataset.valueFor &&
      (wrap.dataset.valueScope ?? "") === (mine.dataset.valueScope ?? "");
  return !active || active === doc.body || (same && wrap.contains(active)) || Boolean(mine?.contains(active));
}

/** Draw a control again for the figure now saved (`null`: the rule's figure), and return its new button. */
function redrawControl(wrap, value, busy = false) {
  const button = wrap?.querySelector("[data-value-button]");
  if (!button?.isConnected) return null;
  const rule = button.dataset.rule === "" ? null : Number(button.dataset.rule),
    html = valueButtonHtml({
      name: button.dataset.name,
      value: value ?? rule,
      rule,
      set: value !== null,
      label: button.dataset.label ?? "",
      field: Boolean(wrap.querySelector('input[type="hidden"]')),
      scope: wrap.dataset.valueScope ?? ""
    });
  // Focus inside the control (Tab from the field lands on Clear) stays on the same part of the new one.
  const active = wrap.ownerDocument.activeElement,
    part = wrap.contains(active)
      ? active.matches("[data-value-clear]")
        ? "[data-value-clear]"
        : "[data-value-button]"
      : null;
  const fresh = wrap.ownerDocument.createRange().createContextualFragment(html).firstElementChild;
  if (busy) fresh.setAttribute("aria-busy", "true");
  wrap.replaceWith(fresh);
  const figure = fresh.querySelector("[data-value-button]");
  if (part) (fresh.querySelector(part) ?? figure).focus();
  return figure;
}

/** The key of a figure in the busy map: its scope and name. */
const busyKey = (scope, name) => JSON.stringify([scope ?? "", name ?? null]);

/** Every control of figure `name` and `scope` in `root`. */
function controlsOf(root, name, scope) {
  const key = globalThis.CSS?.escape ? CSS.escape(name) : String(name).replaceAll("\\", "\\\\").replaceAll('"', '\\"');
  // A closed window's controls are nowhere: nothing is written into a form no longer on the page.
  return [...(root?.querySelectorAll?.(`.gc-value-wrap[data-value-for="${key}"]`) ?? [])].filter(
    control => control.isConnected && (control.dataset.valueScope ?? "") === scope
  );
}

/**
 * The control of figure `name` now for `scope`: `wrap` itself, or the one a redraw of the view put in its place. Either
 * must still be this figure's (same name and scope): a view may also change a control in place for another mission.
 */
function controlNow(root, wrap, name, scope) {
  // The same element first, if it is still this figure's; else the one of this name and scope wherever it is now (a
  // view may have reused the element for another mission and drawn this one elsewhere).
  if (wrap?.isConnected && wrap.dataset.valueFor === name && (wrap.dataset.valueScope ?? "") === scope) return wrap;
  return controlsOf(root, name, scope)[0] ?? null;
}

/**
 * After a save of `value` (`null`: the rule's figure), the control of this figure and scope shows it, drawn again with
 * its own rule's figure (a redraw meanwhile may have changed the rule), and its figure button is returned. The save
 * is the figure's newest: a view drawn while it ran read the figure before it, and no other write of the figure
 * overlaps it (see `track`). A control of another scope (the view moved on to another mission) is left alone.
 */
function showSaved(root, wrap, name, scope, value, busy) {
  const now = controlNow(root, wrap, name, scope);
  return now ? redrawControl(now, value, busy.has(busyKey(scope, name))) : null;
}

/** Turn one value button into its number field. */
function typeOver(
  button,
  { onSet, onClear, min },
  busy,
  root,
  clears,
  { typed = "", edited = false, quiet = false } = {}
) {
  const name = button.dataset.name,
    wrap = button.closest(".gc-value-wrap"),
    field = button.ownerDocument.createElement("input"),
    scope = wrap?.dataset?.valueScope ?? "";
  Object.assign(field, { type: "text", value: button.dataset.value ?? "", inputMode: "numeric" });
  field.className = "gc-value-field";
  field.dataset.sc2EnterOwn = "true";
  field.setAttribute("aria-label", button.getAttribute("aria-label") ?? "");
  // `refocus`: Enter and Esc put the focus back on the figure; leaving the field (Tab, a click) keeps it where it went.
  // The first Enter, Esc or blur settles the field: `started` is set before anything else runs, so the blur that
  // putting the button back sends never settles it a second time. The write goes through `track`.
  let started = false;
  const finish = (keep, refocus) => {
    if (started) return;
    started = true;
    wrap?.removeEventListener("mousedown", clearing, true);
    const value = keep ? typedValue(field.value, { min }) : undefined,
      before = button.dataset.value === "" ? null : Number(button.dataset.value);
    // Esc, a typo or the same figure: no write, nothing announced. The button comes back in the field's place.
    if (
      value === undefined ||
      (value !== null && value === before) ||
      (value === null && !wrap?.querySelector(".gc-value-set"))
    ) {
      if (field.isConnected) field.replaceWith(button);
      if (refocus) button.focus();
      return;
    }
    // A blank field clears: a Clear pressed meanwhile adds nothing, as for a second Clear.
    const key = busyKey(scope, name);
    if (value === null) clears.add(key);
    const write = track(busy, name, scope, wrap, field, () => commit(value, refocus), root);
    if (value === null)
      write.then(
        () => clears.delete(key),
        () => clears.delete(key)
      );
    return write;
  };
  const commit = async (value, refocus) => {
    // Put the button back first: a callback that redraws replaces it anyway, and one that does not leaves it whole.
    // After Enter it takes the focus at once, so a Ctrl+Enter pressed during the save still reaches the dialog.
    if (field.isConnected) field.replaceWith(button);
    if (refocus) button.focus();
    try {
      // Left by a press: the write waits until that press's click is through (see `watchPresses`).
      const wait = afterPress(button.ownerDocument);
      if (wait) await wait;
      // The field written is the one of this figure in place now (a redraw meanwhile draws it from what it knew). With
      // no control of this scope left (the wrapper reused for another mission) nothing is written into another
      // mission's field: a callback gets no control and writes by its scope; a field-only figure has nowhere to go.
      const target = controlNow(root, wrap, name, scope);
      if (value === null) await (onClear ? onClear(name, target, scope) : setField(target, null));
      else await (onSet ? onSet(name, value, target, scope) : setField(target, value));
    } catch (error) {
      // A refused write leaves the focus on the figure rather than on the page (after Enter, or after a Ctrl+Enter that
      // closed the field), so the GC can retry at once; focus the GC moved elsewhere stays there. A control drawn again
      // meanwhile takes it in this one's place. Left by Tab or a click, the focus lands on its new place only after the
      // blur: that is waited for first, as on success.
      if (!refocus) await new Promise(resolve => setTimeout(resolve));
      const figure = controlNow(root, wrap, name, scope)?.querySelector("[data-value-button]");
      if (figure && focusFree(wrap, figure)) figure.focus();
      throw error;
    }
    // Left by Tab or a click: the focus lands on its new place only after the blur, so wait for it first.
    if (!refocus) await new Promise(resolve => setTimeout(resolve));
    // The control shows what was saved, whether it is still this one (a callback that does not draw the view again) or
    // the one a redraw of the view put in its place meanwhile.
    const shown = showSaved(root, wrap, name, scope, value, busy);
    // The focus comes back only if it is still here (or nowhere): a GC already typing another figure keeps it.
    // Focus already on the new control (Tab to its Clear during the save) stays where it is.
    const active = shown?.ownerDocument.activeElement;
    if (refocus && !shown?.parentElement?.contains(active) && focusFree(wrap, shown)) shown?.focus();
  };
  field.addEventListener("keydown", event => {
    if ((event.key !== "Enter" && event.key !== "Escape") || event.isComposing) return;
    // An Enter held down to open the figure repeats: the repeats neither keep nor submit anything.
    if (event.repeat) return event.preventDefault();
    // The field takes its Enter (no form submit, no dialog confirm) and its Esc (the window stays open).
    event.preventDefault();
    event.stopPropagation();
    finish(event.key === "Enter", true);
  });
  field.addEventListener("change", event => event.stopPropagation());
  // Kept on blur: the write is announced at once, so a confirm that blurs the field first waits for it. A press on this
  // figure's own Clear keeps the focus in the field (no blur, so what was typed is not saved); the Clear then drops
  // the field (`sc2Drop`) and clears.
  const clearing = event => {
    if (!field.isConnected) return wrap.removeEventListener("mousedown", clearing, true);
    if (event.target?.closest?.("[data-value-clear]")) event.preventDefault();
  };
  wrap?.addEventListener("mousedown", clearing, true);
  field.sc2Drop = () => finish(false, false);
  // Keep what is typed now (the write's promise, or nothing if there is nothing to write).
  field.sc2Keep = refocus => finish(true, refocus);
  field.addEventListener("blur", () => finish(true, false));
  button.replaceWith(field);
  // `quiet`: the GC has already moved on, so the field takes no focus (it is kept at once by the caller).
  if (!quiet) field.focus();
  // Keys typed while the opening waited for another figure's save replace the figure, as if typed into the field.
  if (edited || typed) field.value = typed;
  else if (!quiet) field.select();
  return field;
}

const wired = new WeakMap();

// Input types that take no typing (a tick, a button): focus on one is not typing somewhere else.
const UNTYPED = new Set([
  "checkbox",
  "radio",
  "button",
  "submit",
  "reset",
  "hidden",
  "image",
  "file",
  "range",
  "color"
]);

/** Whether the focus is in a field the GC types into (a deferred opening must not take it). */
function editing(doc) {
  const active = doc?.activeElement;
  if (!active) return false;
  if (active.isContentEditable || /^(TEXTAREA|SELECT)$/.test(active.tagName ?? "")) return true;
  return active.tagName === "INPUT" && !UNTYPED.has(active.type);
}

/**
 * Wire every value button inside `root`. Safe to call again after a redraw: the listener goes on `root` once, and a
 * later call's callbacks and minimum replace the earlier ones.
 */
export function wireValueButtons(root, { onSet = null, onClear = null, min = 0 } = {}) {
  if (!root?.addEventListener) return;
  watchPresses(root.ownerDocument);
  const first = !wired.has(root);
  wired.set(root, { onSet, onClear, min });
  if (!first) return;
  // The figures being saved, by name (to the write): kept here on the root, which outlives the view's redraws.
  const busy = new Map(),
    clears = new Set();
  // Counts the figure clicks, so an opening that waited for a save knows whether a later click came first.
  let asks = 0;
  root.addEventListener("click", event => {
    const { onSet, onClear, min } = wired.get(root);
    const button = event.target?.closest?.("[data-value-button], [data-value-clear]");
    if (!button || !root.contains(button)) return;
    event.preventDefault();
    event.stopPropagation();
    const wrap = button.closest(".gc-value-wrap"),
      name = button.dataset.name,
      scope = wrap?.dataset?.valueScope ?? "";
    // A figure still being saved takes no new edit until that write settles, even if drawn again. A Clear pressed
    // meanwhile waits for it, then clears (announced at once, so a confirm waits for both).
    const before = busy.get(busyKey(scope, name));
    if (button.hasAttribute("data-value-button")) {
      if (before) return;
      // A write still waiting for this click (another figure closed by the same press) goes first, and is waited for:
      // a view or dialog that redraws on it then draws this figure again, and the field opens on the figure as drawn.
      // The opening is dropped if the GC clicked another figure meanwhile, or is typing somewhere else.
      const doc = button.ownerDocument;
      const ask = ++asks;
      if (waitingWrites.get(doc)?.size) {
        const others = [...busy.values()];
        // Keys typed meanwhile are the field's (the focus may sit on this figure, or wherever a redraw put it, but not
        // in a field): what is typed (Backspace and Delete included), and Enter to keep it once the field opens.
        // Untouched, the opening is dropped by Esc, Tab, a press anywhere but this figure, a click on another figure
        // or typing elsewhere. Once typed into, leaving it the same ways (Esc aside, which drops what was typed) keeps
        // the figure, as leaving an open field does. The opening is announced like a write, so a confirm waits for it.
        const early = { typed: "", edited: false, enter: false };
        let dropped = false;
        const grab = event => {
          if (early.enter || dropped || ask !== asks || editing(doc)) return;
          if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
          const key = event.key;
          if (key === "Tab") {
            dropped = true;
            return;
          }
          if (key === "Escape") {
            Object.assign(early, { typed: "", edited: false });
            dropped = true;
          } else if (key === "Enter") early.enter = true;
          else if (key === "Backspace") early.typed = early.typed.slice(0, -1);
          else if (key === "Delete") early.typed = "";
          else if (key === " ") {
            // Space would press the figure again; elsewhere it is not this figure's key.
            if (!doc.activeElement?.matches?.("[data-value-button]")) return;
          } else if (key?.length === 1) early.typed += key;
          else return;
          if (key === "Backspace" || key === "Delete" || (key.length === 1 && key !== " ")) early.edited = true;
          event.preventDefault();
          event.stopPropagation();
        };
        const away = event => {
          if (!controlNow(root, wrap, name, scope)?.contains(event.target) && !button.contains(event.target))
            dropped = true;
        };
        let settle;
        const opening = new Promise(resolve => (settle = resolve));
        button.dispatchEvent(
          new CustomEvent("sc2-commit", {
            bubbles: true,
            detail: { write: opening, name, scope: wrap?.dataset?.valueScope ?? "" }
          })
        );
        doc.addEventListener("keydown", grab, true);
        doc.addEventListener("pointerdown", away, true);
        flushWrites(doc);
        Promise.allSettled(others).then(() => {
          doc.removeEventListener("keydown", grab, true);
          doc.removeEventListener("pointerdown", away, true);
          const kept = early.edited || early.enter,
            left = dropped || ask !== asks || editing(doc);
          const now = controlNow(root, wrap, name, scope)?.querySelector("[data-value-button]");
          if ((left && !kept) || !now || busy.get(busyKey(scope, name))) return settle();
          const field = typeOver(now, { onSet, onClear, min }, busy, root, clears, { ...early, quiet: left });
          // Kept at once after Enter (the focus back on the figure) or when the GC has moved on (the focus left alone).
          settle(left || early.enter ? field.sc2Keep(!left) : undefined);
        });
        return;
      }
      typeOver(button, { onSet, onClear, min }, busy, root, clears);
      return;
    }
    // A second Clear of the same figure while one is pending or queued adds nothing.
    const key = busyKey(scope, name);
    if (clears.has(key)) return;
    // Clear pressed while the figure is being typed over: what was typed goes, the figure clears. The field had the
    // focus (its mousedown was held back): the Clear takes it, as a click on it would, so Ctrl+Enter still reaches a
    // dialog during the write.
    const open = wrap?.querySelector(".gc-value-field");
    if (open) {
      open.sc2Drop?.();
      if (button.isConnected && focusFree(wrap, button)) button.focus();
    }
    clears.add(key);
    // As after a typed figure: a callback that does not draw the view again leaves this control to show the rule's.
    track(
      busy,
      name,
      scope,
      wrap,
      button,
      async () => {
        let target = wrap;
        if (before) {
          await before.catch(() => {});
          // The save waited for drew its control again: the one now in place is cleared, if it is still this figure
          // (same scope); one showing the rule's figure already needs nothing. With the view moved on to another
          // mission the Clear still goes through its callback, which writes the figure it was pressed for (the
          // callbacks of the click, not of a later wiring); a figure kept only in a dialog's field has nowhere to go.
          target = controlNow(root, wrap, name, scope);
          if (target && !target.querySelector(".gc-value-set")) return;
          if (!target && !onClear) return;
        }
        // The callback gets the scope of the click, and no control if none of this scope is drawn any more.
        try {
          await (onClear ? onClear(name, target, scope) : setField(target, null));
        } catch (error) {
          // A refused Clear leaves the focus on its figure (or the one drawn in its place) if it is on nothing.
          const figure = controlNow(root, target, name, scope)?.querySelector("[data-value-button]");
          if (figure && focusFree(target, figure)) figure.focus();
          throw error;
        }
        const shown = showSaved(root, target, name, scope, null, busy);
        if (focusFree(target, shown)) shown?.focus();
      },
      root
    ).then(
      () => clears.delete(key),
      () => clears.delete(key)
    );
  });
}
