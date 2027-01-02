/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import { readSetting } from "../settings.mjs";
import { countNoun, loc, locKey } from "../i18n.mjs";
import { holdUntilValid } from "./hold-until-valid.mjs";
import { watchDialogSpace } from "./dialog-space.mjs";
import { hasRequirements, markRequiredFields, rulesHold } from "./required-fields.mjs";
import { wireConditionalFields } from "./conditional-fields.mjs";
export { formValues } from "./hold-until-valid.mjs";

/** Keep Foundry's dialog behavior and callbacks; opt system-owned dialogs into the skin. */
function themedOptions(options = {}) {
  return {
    ...options,
    // The style guide's width for an ordinary dialog, unless the dialog sets its own.
    position: { width: 560, ...(options.position ?? {}) },
    classes: [...new Set([...(options.classes ?? []), "spycraft2", "sc2-dialog"])]
  };
}

/**
 * An option dialog that answers null when closed also gets a Cancel button, which answers the same way, so no dialog
 * has only its main button and the corner cross to leave by. A dialog that names its own buttons is left as written.
 */
export function withCancel(options = {}) {
  if (options.rejectClose !== false || (options.buttons ?? []).length) return options;
  return { ...options, buttons: [{ action: "cancel", label: loc`Cancel` }] };
}
/**
 * `validate(values)` keeps the dialog open with the reason shown in it while the entry would be refused, so the
 * choices made are not lost to a toast.
 */
function withValidation({ validate, ...options }) {
  if (typeof validate !== "function") return options;
  const render = options.render;
  return {
    ...options,
    render: (event, dialog) => {
      render?.(event, dialog);
      holdUntilValid(dialog?.element ?? event?.target, validate);
    }
  };
}
/**
 * Roll dialogs open now, by `single` key. Asked for again while it is open, the same roll brings its dialog to the
 * front instead of opening a second one (player-experience.md 6.1); that second ask answers null, as a closed
 * dialog does. A key stands from the ask to the dialog's close, so a press made before the dialog has drawn is not
 * a second dialog either.
 */
const openDialogs = new Map();

/** The key of one roll's dialog: the same actor, roll and options asked for make the same dialog. */
export function rollDialogKey(kind, actor, id = "", options = null) {
  let asked = "";
  if (options && typeof options === "object") {
    try {
      asked = JSON.stringify(options, (name, value) =>
        typeof value === "function" ? "fn" : typeof value?.uuid === "string" && value.documentName ? value.uuid : value
      );
    } catch {
      // Options that cannot be compared are never taken for the same ask.
      return "";
    }
  }
  return `${kind}:${actor?.uuid ?? ""}:${id ?? ""}:${asked}`;
}

/** Bring the dialog open under this key to the front and give it the keyboard. False when none is open. */
export function raiseOpenDialog(key) {
  if (!key || !openDialogs.has(key)) return false;
  const dialog = openDialogs.get(key),
    element = dialog?.element;
  // Asked for and not drawn yet: it is on its way, and comes up in front by itself.
  if (!dialog) return true;
  if (!element?.isConnected) {
    openDialogs.delete(key);
    return false;
  }
  dialog.bringToFront?.();
  if (!element.contains(element.ownerDocument?.activeElement))
    (element.querySelector('button[data-action="ok"]') ?? element.querySelector("button, input, select"))?.focus?.();
  return true;
}

async function inputWithCancel({ single = "", ...options }) {
  if (single && raiseOpenDialog(single)) return null;
  const themed = themedOptions(withCancel(withValidation(options)));
  if (!single) {
    const result = await foundry.applications.api.DialogV2.input(themed);
    return result === "cancel" ? null : result;
  }
  const render = themed.render;
  // This ask's own entry: a later dialog under the same key is never mistaken for it.
  let mine = null;
  openDialogs.set(single, mine);
  try {
    const result = await foundry.applications.api.DialogV2.input({
      ...themed,
      render: (event, dialog) => {
        // Foundry hands the dialog itself; an older core handed its element.
        const app = dialog?.element ? dialog : globalThis.foundry?.applications?.instances?.get?.(event?.target?.id);
        if (app && openDialogs.get(single) === mine) openDialogs.set(single, (mine = app));
        render?.(event, dialog);
      }
    });
    return result === "cancel" ? null : result;
  } finally {
    if (openDialogs.get(single) === mine) openDialogs.delete(single);
  }
}

export const systemDialog = {
  input: options => inputWithCancel(options),
  confirm: options => foundry.applications.api.DialogV2.confirm(themedOptions(options)),
  prompt: options => foundry.applications.api.DialogV2.prompt(themedOptions(options)),
  wait: options => foundry.applications.api.DialogV2.wait(themedOptions(options))
};

/** Existing roll-option dialogs identify themselves through their system-owned content. */
export function themeSystemDialog(dialog) {
  const element = dialog.element;
  if (!element || (!element.classList.contains("sc2-dialog") && !element.querySelector(".spycraft2-roll-options")))
    return;
  element.classList.add("spycraft2", "sc2-dialog");
  globalThis.game?.tooltip?.deactivate?.();
  // A dialog opened with Foundry's stock 400px takes the style guide's 560px, as one opened through systemDialog does.
  if (dialog.position?.width === 400 && !dialog._sc2Widened) {
    dialog._sc2Widened = true;
    dialog.setPosition?.({ width: 560 });
  }
  nameMainButton(element);
  addCancelButton(dialog);
  enterFromSelect(element);
  wireSelectDetails(element);
  wireConditionalFields(element);
  // Cancel always closes: it skips the browser's field checks, which would otherwise hold the dialog open.
  for (const button of element.querySelectorAll?.('button[data-action="cancel"]') ?? []) button.formNoValidate = true;
  // What the action cannot go ahead without is ticked and tagged before the trust note counts the rest, and a
  // missing entry holds the dialog open.
  markRequiredFields(element);
  if (hasRequirements(element)) holdUntilValid(element);
  if (tableTrusted()) trustConfirmations(element);
  // The GC is the one these boxes ask: they open ticked for the GC, who unticks any that do not hold.
  else if (globalThis.game?.user?.isGM) trustConfirmations(element, { asGC: true });
  focusWithinDialog(element);
  watchDialogSpace(element);
}

/** Start on the first missing requirement and keep keyboard navigation inside the active dialog. */
export function focusWithinDialog(element) {
  if (!element?.addEventListener || element.dataset.sc2FocusWithin) return;
  element.dataset.sc2FocusWithin = "true";
  const controls = () =>
    // A fold's summary takes Tab too: without it, Tab from a summary counted as outside the ring and jumped to the
    // dialog's first field.
    [
      ...element.querySelectorAll(
        'button, input:not([type="hidden"]), select, textarea, a[href], [tabindex], details > summary'
      )
    ].filter(
      control =>
        !control.disabled &&
        control.tabIndex >= 0 &&
        !control.closest("[hidden], [inert]") &&
        control.getClientRects().length
    );
  element.addEventListener("keydown", event => {
    if (event.key !== "Tab" || event.altKey || event.ctrlKey || event.metaKey) return;
    const entries = controls(),
      first = entries[0],
      last = entries.at(-1);
    if (!first) return;
    const active = element.ownerDocument.activeElement;
    if (event.shiftKey ? active === first || !entries.includes(active) : active === last || !entries.includes(active)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  });
  const missing = [...element.querySelectorAll("[required]")].find(
    control => !control.disabled && !control.closest("[hidden], [inert]") && control.validity?.valueMissing
  );
  const preferred =
    controls().find(control => control.matches("[data-sc2-first]")) ??
    missing ??
    controls().find(control => control.matches("input, select, textarea")) ??
    element.querySelector("[autofocus]");
  if (!preferred) return;
  for (const control of element.querySelectorAll("[autofocus]")) control.removeAttribute("autofocus");
  preferred.setAttribute("autofocus", "");
  if (missing)
    for (let fold = missing.closest("details"); fold; fold = fold.parentElement?.closest("details")) fold.open = true;
  const raf = element.ownerDocument?.defaultView?.requestAnimationFrame ?? globalThis.requestAnimationFrame;
  (raf ?? (run => run()))(() => {
    if (!element.isConnected) return;
    const activeDialog = element.ownerDocument.activeElement?.closest("dialog, .sc2-dialog");
    if (activeDialog && activeDialog !== element) return;
    preferred.focus({ preventScroll: true });
  });
}

/** A footer button that already lets the person back out. */
const LEAVES = ["cancel", "close", "no"];

/**
 * A system dialog that asks for something and has no way out but the corner cross gets a Cancel button, which does
 * what the cross does. A dialog that only tells (one button, nothing to fill in) is left as it is. Returns whether
 * a button was added.
 */
export function addCancelButton(dialog) {
  const element = dialog?.element,
    footer = element?.querySelector?.(".form-footer");
  if (!footer || footer.querySelector('[data-sc2-added-cancel], button[data-action="cancel"]')) return false;
  const buttons = [...footer.querySelectorAll("button")];
  if (!buttons.length || buttons.some(button => LEAVES.includes(button.dataset?.action))) return false;
  const asks = [...(element.querySelectorAll?.("input, select, textarea") ?? [])].some(
    control => control.type !== "hidden" && !control.disabled
  );
  if (!asks && buttons.length < 2) return false;
  const cancel = element.ownerDocument.createElement("button");
  cancel.type = "button";
  cancel.dataset.action = "cancel";
  cancel.dataset.sc2AddedCancel = "true";
  cancel.formNoValidate = true;
  cancel.className = buttons
    .at(-1)
    .className.replace(/\b(default|sc2-primary-action)\b/g, "")
    .trim();
  const face = element.ownerDocument.createElement("span");
  face.textContent = loc`Cancel`;
  cancel.append(face);
  // Foundry knows no action by this name: the press is handled here and closes the dialog as the cross does.
  cancel.addEventListener("click", event => {
    event.preventDefault();
    event.stopPropagation();
    dialog.close?.();
  });
  footer.append(cancel);
  return true;
}

/**
 * Enter on a closed select rolls, as Enter in a field does: a keyboard user picking a target need not reach for Roll.
 * An Enter that picks an option in an open list changes the value, and that one is left alone.
 */
export function enterFromSelect(element) {
  if (!element?.addEventListener || element.dataset.sc2EnterSelect) return;
  element.dataset.sc2EnterSelect = "true";
  let changes = 0,
    answered = 0;
  element.addEventListener(
    "click",
    event => {
      const button = event.target?.closest?.("button");
      if (button?.dataset?.action || button?.type === "submit") answered++;
    },
    true
  );
  element.addEventListener("change", event => event.target?.tagName === "SELECT" && changes++, true);
  element.addEventListener("keydown", event => {
    const select = event.target;
    if (event.key === "Escape") {
      answered++;
      return;
    }
    if (event.key !== "Enter" || select?.tagName !== "SELECT" || event.altKey || event.ctrlKey || event.metaKey) return;
    const changesAtPress = changes;
    const answerAtPress = answered;
    const schedule =
      element.ownerDocument?.defaultView?.setTimeout?.bind(element.ownerDocument.defaultView) ?? setTimeout;
    schedule(() => {
      if (element.isConnected === false || answered !== answerAtPress || changes !== changesAtPress) return;
      element.querySelector('.form-footer button[data-action="ok"], .form-footer button[type="submit"]')?.click();
    }, 50);
  });
}

let selectDetailId = 0;

/**
 * Show one detail line under each select whose options carry `data-detail`, so option labels stay short names
 * (docs/ui-style-guide.md, Roll dialogs). Safe to call again on the same dialog.
 */
export function wireSelectDetails(element) {
  const doc = element?.ownerDocument ?? globalThis.document;
  if (!doc || !element?.querySelectorAll) return 0;
  const form = element.querySelector?.("form") ?? element;
  const valueOf = name => {
    const control = form.querySelector?.(`[name="${name}"]`);
    if (!control) return "";
    if (control.type === "checkbox") return control.checked ? "on" : "";
    if (control.type === "radio") return String(form.querySelector?.(`[name="${name}"]:checked`)?.value ?? "");
    return String(control.value ?? "");
  };
  let wired = 0;
  for (const select of element.querySelectorAll("select")) {
    if (select.dataset?.sc2SelectDetail || !select.querySelector?.("option[data-detail]")) continue;
    const host = select.closest?.("label") ?? select;
    if (
      host.nextElementSibling?.classList?.contains?.("sc2-check-detail") ||
      (select.name && form.querySelector?.(`.sc2-check-detail[data-sc2-detail-for="${select.name}"]`))
    )
      continue;
    select.dataset.sc2SelectDetail = "true";
    const detail = doc.createElement("p");
    detail.className = "hint sc2-check-detail";
    detail.id = `sc2-select-detail-${++selectDetailId}`;
    detail.setAttribute?.("aria-live", "polite");
    if (select.name) detail.dataset.sc2DetailFor = select.name;
    host.after?.(detail);
    select.setAttribute?.(
      "aria-describedby",
      [...new Set([...(select.getAttribute?.("aria-describedby") ?? "").split(/\s+/), detail.id].filter(Boolean))].join(
        " "
      )
    );
    const whenRules = [];
    for (let node = host; node && node !== form; node = node.parentElement) {
      if (node.dataset?.when) whenRules.push(node.dataset.when);
    }
    const update = () => {
      const selected = select.selectedOptions?.[0] ?? select.options?.[select.selectedIndex];
      const text = selected?.dataset?.detail ?? "";
      const visible = whenRules.length
        ? whenRules.every(rule => rulesHold(rule, valueOf))
        : !host.hidden && !host.closest?.("[hidden]");
      detail.textContent = text;
      detail.hidden = !text || !visible;
    };
    select.addEventListener?.("change", update);
    if (whenRules.length) form.addEventListener?.("change", update);
    update();
    wired++;
  }
  return wired;
}

/**
 * A main button still carrying Foundry's stock "Confirm" takes the dialog's own title, so it says what it will do
 * (style guide, Dialogs). A long title or a question is left alone. Returns the label set, or "".
 */
export function nameMainButton(element) {
  const button = element.querySelector?.('.form-footer button[data-action="ok"]'),
    title = element.querySelector?.(".window-title")?.textContent?.trim() ?? "";
  if (!button || !title || title.length > 36 || /[?:…]$/.test(title)) return "";
  const stock = globalThis.game?.i18n?.localize?.("Confirm") ?? "Confirm",
    text = button.querySelector("span") ?? button;
  if (text.textContent.trim() !== stock) return "";
  text.textContent = title;
  // The accessible name follows the face: a stock aria-label would still read "Confirm".
  if (button.getAttribute?.("aria-label")) button.setAttribute("aria-label", title);
  return title;
}

/** The world setting that lets players' declarations stand without ticking each one. */
export function tableTrusted() {
  return readSetting("trustTheTable", false) === true;
}

/**
 * Tick every unticked declaration box ("…Confirmed") in a dialog and say so at the top, so the declarations still
 * show and any that do not hold can be unticked. Returns how many were ticked. `asGC` words the note for the GC,
 * whose own dialogs open ticked whatever the setting says.
 */
export function trustConfirmations(element, { asGC = false } = {}) {
  const boxes = [...(element.querySelectorAll?.('input[type="checkbox"][name$="Confirmed"]') ?? [])].filter(
    // A box that states a choice rather than confirms a check (data-sc2-choice) is never ticked for anyone.
    // A box marked data-sc2-required is owned by required-fields.mjs and ticks itself when its rule holds.
    box =>
      !box.checked &&
      !box.disabled &&
      !box.hasAttribute?.("data-sc2-choice") &&
      !box.hasAttribute?.("data-sc2-required")
  );
  const doc = element?.ownerDocument ?? globalThis.document;
  const EventCtor = doc?.defaultView?.Event ?? Event;
  for (const box of boxes) {
    box.checked = true;
    box.classList.add("sc2-trusted");
    box.dispatchEvent(new EventCtor("change", { bubbles: true }));
  }
  if (boxes.length && doc) {
    const holder = element.querySelector(".spycraft2-roll-options") ?? element.querySelector("form") ?? element;
    const note = doc.createElement("p");
    note.className = "hint sc2-trusted-note";
    note.textContent = asGC
      ? loc`You are the GC: ${boxes.length} ${countNoun(boxes.length, loc`confirmation`, loc`confirmations`)} ticked for you. Untick any that do not hold.`
      : loc`Trusting the table: ${boxes.length} ${countNoun(boxes.length, loc`confirmation`, loc`confirmations`)} ticked for you. Untick any that do not hold.`;
    holder.prepend?.(note);
  }
  return boxes.length;
}

const dialogToggleDocs = new WeakMap();

function attachDialogToggleListener(doc) {
  if (!doc?.addEventListener || dialogToggleDocs.has(doc)) return;
  const win = doc.defaultView ?? globalThis;
  const Controller =
    typeof win?.AbortController === "function" && win.AbortController.prototype?.abort
      ? win.AbortController
      : AbortController;
  const controller = new Controller();
  dialogToggleDocs.set(doc, controller);
  const cleanup = () => {
    controller.abort();
    dialogToggleDocs.delete(doc);
  };
  if (doc !== globalThis.document && win?.addEventListener) {
    win.addEventListener("pagehide", cleanup, { once: true, signal: controller.signal });
  }
  // A fold opened inside a dialog makes it taller: the window is placed again so its buttons stay on screen.
  doc.addEventListener(
    "toggle",
    event => {
      const details = event.target;
      if (!details?.matches?.("details")) return;
      const element = details.closest(".spycraft2.application.sc2-dialog");
      const app = element && globalThis.foundry?.applications?.instances?.get?.(element.id);
      app?.setPosition?.({ height: "auto" });
    },
    { capture: true, signal: controller.signal }
  );
}

function syncOpenDialogBodyClass(doc = globalThis.document) {
  const body = doc?.body;
  if (!body?.classList) return;
  const open = Boolean(body.querySelector?.(":is(.application.dialog, .sc2-dialog):not([hidden], dialog:not([open]))"));
  body.classList.toggle("sc2-dialog-open", open);
}

export function installDialogThemeHooks() {
  Hooks.on("renderDialogV2", (dialog, ...rest) => {
    if (dialog?.element?.ownerDocument) attachDialogToggleListener(dialog.element.ownerDocument);
    const res = themeSystemDialog(dialog, ...rest);
    syncOpenDialogBodyClass(dialog?.element?.ownerDocument);
    return res;
  });
  // A tooltip left from the control that opened a window would cover the window's fields: it goes as a window opens.
  Hooks.on("renderApplicationV2", (app, element, context, options) => {
    if (options?.isFirstRender) globalThis.game?.tooltip?.deactivate?.();
    if (element?.classList?.contains?.("dialog") || element?.classList?.contains?.("sc2-dialog"))
      syncOpenDialogBodyClass(element.ownerDocument);
  });
  Hooks.on("closeApplicationV2", app => {
    const el = app?.element;
    if (!el || el.classList?.contains?.("dialog") || el.classList?.contains?.("sc2-dialog"))
      syncOpenDialogBodyClass(el?.ownerDocument);
  });
  Hooks.on("renderDialog", (_app, html) => syncOpenDialogBodyClass(html?.[0]?.ownerDocument ?? html?.ownerDocument));
  Hooks.on("closeDialog", (_app, html) => syncOpenDialogBodyClass(html?.[0]?.ownerDocument ?? html?.ownerDocument));
  attachDialogToggleListener(globalThis.document);
}

/** Register the table-trust setting. Call during `init`. */
export function registerTableTrustSetting() {
  game.settings.register("spycraft2", "trustTheTable", {
    name: locKey`Trust the table`,
    hint: locKey`Dialogs open with the remaining declaration boxes already ticked, so they stand unless someone unticks them. The chat logs every GC agreement.`,
    scope: "world",
    config: true,
    type: Boolean,
    default: false
  });
}
