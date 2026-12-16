/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The one rule for the new console's dialogs (plan v17, 5.1 and 9): 560px wide, at most the viewport less 16px
 * tall, the body scrolls and the button row stays at the foot. Focus starts on `[data-sc2-first]`, else the first
 * field, else the filled button (the house helper `focusWithinDialog` does this for every system dialog).
 *
 *   consoleDialog("input" | "confirm" | "prompt" | "wait", options)   // options as `systemDialog` takes them
 *
 * **A step that is not undone** (Start) passes `deliberate: { hint, confirm? }` (`confirm`: a selector for the
 * confirm button when it is not `data-action="ok"`): a plain Enter never confirms. Ctrl+Enter
 * (⌘+Enter on macOS), a click on the confirm button, or Enter or Space on that button once focused, do; a plain
 * Enter anywhere else writes `hint` to the footer's status line. Put `data-sc2-first` on what should take the
 * focus first (never the confirm button), and name the keys with `confirmKeyLabel()`. A field marked
 * `data-sc2-enter-own` (a figure typed in place, `value-button.mjs`) handles its own plain Enter; a confirm, by any
 * key or click, waits for the writes such a figure announces (`sc2-commit`).
 *
 * After a redraw of a dialog's content, `refocusConsoleDialog(element, { step, action })` puts the focus back: the
 * same `data-step`, else the filled button, else the same action, else the dialog's heading. On a deliberate
 * dialog the confirm button is never chosen: `[data-sc2-first]` stands in for it.
 */
import { loc } from "../../../../i18n.mjs";
import { systemDialog } from "../../../dialog-theme.mjs";

/** The confirm button (input and prompt: `ok`; confirm: `yes`; wait: the default button), unless `deliberate.confirm` names another. */
const CONFIRM = ['button[data-action="ok"]', 'button[data-action="yes"]', "button.default"];

/** "Ctrl+Enter", or "⌘+Enter" on macOS: one string for the footer and the status line. */
export function confirmKeyLabel(
  platform = globalThis.navigator?.userAgentData?.platform ?? globalThis.navigator?.platform ?? ""
) {
  return /mac|iphone|ipad/i.test(platform) ? "⌘+Enter" : "Ctrl+Enter";
}

/**
 * Wire one console dialog's element. Safe to call again after a redraw.
 * @param {HTMLElement} element  the dialog's root
 * @param {{hint: string, confirm?: string}|null} deliberate
 */
export function wireConsoleDialog(element, deliberate = null) {
  if (!element?.addEventListener) return;
  element.classList.add("gc-console-dialog");
  if (!deliberate || element.dataset.sc2Deliberate) return;
  element.dataset.sc2Deliberate = "true";
  // The house helper's "Enter on a select submits" is not wired on a deliberate dialog.
  element.dataset.sc2EnterSelect = "true";
  // The confirming button by name first; the default button only when there is neither (it may be Cancel).
  const confirm = () =>
    deliberate.confirm
      ? element.querySelector(deliberate.confirm)
      : CONFIRM.map(button => element.querySelector(`.form-footer ${button}`)).find(Boolean);
  const say = text => {
    let line = element.querySelector(".gc-dialog-status");
    if (!line) {
      line = element.ownerDocument.createElement("p");
      line.className = "gc-dialog-status gc-note";
      line.setAttribute("role", "status");
      (element.querySelector(".form-footer") ?? element).prepend(line);
    }
    // Emptied now and filled on the next frame: a line just added, or told the same text twice, is still read out.
    line.textContent = "";
    const fill = () => void (line.textContent = text);
    (element.ownerDocument.defaultView?.requestAnimationFrame ?? setTimeout)(fill);
  };
  let confirmed = false;
  // A figure typed in place, or cleared, announces its write (`sc2-commit`, value-button.mjs). Every way of
  // confirming (Ctrl+Enter, a click on the confirm button, Enter or Space on it) waits until no write is pending, so
  // the confirm reads the figure saved. One wait at a time: a second request while it waits is the same request, and
  // a write announced meanwhile is waited for too. A write that failed, even one that failed before the click arrived,
  // stops that confirm once and says so: the GC sees the figure as it stands and confirms again. Failures are kept per
  // figure (`detail.name`): a later write of the same figure that succeeds clears its failure.
  const pending = new Set(),
    failed = new Set();
  let waiting = false,
    reopened = false;
  // A figure opened while a confirm waits means the GC is still editing: that confirm is dropped (it never keeps half a
  // figure), and the GC confirms again once done. A new confirm request takes it back up.
  element.addEventListener("focusin", event => {
    if (waiting && event.target?.matches?.("[data-sc2-enter-own]")) reopened = true;
  });
  element.addEventListener("sc2-commit", event => {
    const write = event.detail?.write;
    if (!write?.then) return;
    const key = event.detail.name == null ? write : JSON.stringify([event.detail.scope ?? "", event.detail.name]);
    pending.add(write);
    write.then(
      () => {
        pending.delete(write);
        failed.delete(key);
      },
      () => {
        pending.delete(write);
        failed.add(key);
      }
    );
  });
  /** Keep a figure still open in the dialog (its blur announces its write): the one a key was pressed in, or the one
   *  with the focus. */
  const keepOpenFigure = (from = null) => {
    const active = element.ownerDocument?.activeElement,
      open =
        from?.closest?.("[data-sc2-enter-own]") ??
        (active && element.contains?.(active) && active.matches?.("[data-sc2-enter-own]") ? active : null);
    if (!open) return;
    const wrap = open.closest?.(".gc-value-wrap");
    open.blur?.();
    // The field gave way to its figure: the keyboard stays there, in the dialog (Escape still reaches it).
    const doc = element.ownerDocument;
    if (doc && !element.contains?.(doc.activeElement)) wrap?.querySelector?.("[data-value-button]")?.focus?.();
  };
  const press = () => {
    confirmed = true;
    try {
      confirm()?.click();
    } finally {
      confirmed = false;
    }
  };
  // A stopped confirm keeps the keyboard in the dialog (a field it closed may have left the focus on the page), so the
  // GC can confirm again at once: on the first figure, else the dialog's first control, never the confirm button.
  const keepKeyboard = () => {
    const doc = element.ownerDocument;
    if (!doc || element.contains?.(doc.activeElement)) return;
    (element.querySelector("[data-value-button]") ?? element.querySelector("[data-sc2-first]"))?.focus?.();
  };
  const held = () => waiting || failed.size > 0 || pending.size > 0;
  // Each wait has its number; Cancel or a close while it waits moves the number on, so that wait never confirms.
  // A confirm asked again while a dropped one still waits takes its place: the wait confirms for the newest request.
  let asked = 0,
    wanted = -1;
  const confirmAfterWrites = async () => {
    wanted = ++asked;
    reopened = false;
    if (waiting) return;
    waiting = true;
    try {
      while (pending.size) await Promise.allSettled([...pending]);
    } finally {
      waiting = false;
    }
    if (wanted !== asked) return;
    if (reopened) {
      reopened = false;
      keepKeyboard();
      return say(loc`A figure was changed while waiting. Check it, then confirm again.`);
    }
    if (failed.size) {
      failed.clear();
      keepKeyboard();
      return say(loc`A figure was not saved. Check it, then confirm again.`);
    }
    // Never on a dialog that is closing: Escape, or Foundry's close, may run while the writes settle. Foundry
    // (ApplicationV2) keeps each open window in `foundry.applications.instances` by its element's id, with its render
    // state; one no longer RENDERED is closing or closed.
    const app = globalThis.foundry?.applications?.instances?.get?.(element.id),
      states = app?.constructor?.RENDER_STATES;
    if (app && states && app.state !== states.RENDERED) return;
    if (element.isConnected) press();
  };
  // Any other footer button (Cancel) or the window's close drops a confirm that is waiting (as does Escape, below),
  // from the moment it is pressed: a write settling while it is held down never confirms first.
  const dropping = target =>
    !!target?.closest?.(".form-footer button, [data-action='close']") && !confirm()?.contains?.(target);
  for (const type of ["pointerdown", "mousedown"])
    element.addEventListener(
      type,
      event => {
        if (dropping(event.target)) asked++;
      },
      true
    );
  element.addEventListener(
    "click",
    event => {
      const button = confirm();
      if (dropping(event.target)) {
        asked++;
        return;
      }
      if (confirmed || !button?.contains(event.target)) return;
      // A click with no mousedown first (a script, an access key, assistive technology) has not blurred the field.
      keepOpenFigure();
      // Asked again while waiting: the figure opened meanwhile has just been kept, so this confirm stands.
      reopened = false;
      if (!held()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      confirmAfterWrites();
    },
    true
  );
  element.addEventListener(
    "keydown",
    event => {
      if (event.key === "Escape" && !event.isComposing && !event.target?.closest?.("[data-sc2-enter-own]")) asked++;
      // Space or Enter on Cancel or the close button is a press of it (Space clicks only on release).
      const plain = !event.ctrlKey && !event.metaKey && !event.altKey && !event.isComposing;
      if (plain && (event.key === " " || event.key === "Enter") && dropping(event.target)) asked++;
      if (event.key !== "Enter" || event.isComposing) return;
      // An Enter held since before the dialog opened only repeats: it is not this dialog's press.
      if (event.repeat) return event.preventDefault();
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        event.stopPropagation();
        // A figure being typed in place is kept first (its blur commits it), and the confirm waits for the writes.
        keepOpenFigure(event.target);
        reopened = false;
        if (!held()) return press();
        confirmAfterWrites();
        return;
      }
      // A field that takes its own Enter (a figure typed in place, plan v18 19.1) is left to it.
      if (event.target?.closest?.("[data-sc2-enter-own]")) return;
      // A button, a fold or a link activates itself; a textarea takes its new line.
      if (event.target?.closest?.("button, summary, a[href]") || event.target?.tagName === "TEXTAREA") return;
      event.preventDefault();
      event.stopPropagation();
      say(deliberate.hint);
    },
    true
  );
  element.addEventListener(
    "submit",
    event => {
      // A press of any footer button (Cancel included) names its button; only a submit with none is held back.
      if (confirmed || event.submitter) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      say(deliberate.hint);
    },
    true
  );
}

/** After a dialog's content is drawn again: the same step, else the filled button, else the same action, else the heading. */
export function refocusConsoleDialog(element, { step = null, action = null } = {}) {
  if (!element?.querySelector) return null;
  const find = selector => {
    try {
      return selector ? element.querySelector(selector) : null;
    } catch {
      return null;
    }
  };
  // On a deliberate dialog the confirm button is never given the focus: Enter on it would confirm.
  const filled = element.dataset.sc2Deliberate
    ? "[data-sc2-first]:not([disabled])"
    : ".gc-primary:not([disabled]), .form-footer button.default:not([disabled])";
  const target =
    find(step != null && step !== "" && `[data-step="${CSS.escape(step)}"]`) ??
    find(filled) ??
    find(action && !element.dataset.sc2Deliberate && `[data-action="${CSS.escape(action)}"]:not([disabled])`) ??
    find("h1, h2, h3, .window-title");
  if (target && target.tabIndex < 0 && !target.hasAttribute("tabindex")) target.tabIndex = -1;
  target?.focus?.({ preventScroll: false });
  return target ?? null;
}

/** A system dialog under the console's rule. `deliberate` is taken out before Foundry sees the options. */
export function consoleDialog(kind, { deliberate = null, ...options } = {}) {
  const open = systemDialog[kind];
  if (typeof open !== "function") throw new RangeError(`Unknown dialog kind: ${kind}`);
  return open({
    ...options,
    // 560px is the house dialog's width already; said here so the rule does not lean on that default.
    position: { width: 560, ...(options.position ?? {}) },
    classes: [...new Set([...(options.classes ?? []), "gc-console-dialog"])],
    render: (event, dialog) => {
      // Before the theme's own render hook, so a deliberate dialog is marked before Enter-on-select is wired.
      wireConsoleDialog(dialog?.element ?? event?.target, deliberate);
      options.render?.(event, dialog);
    }
  });
}
