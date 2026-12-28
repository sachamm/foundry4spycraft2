/**
 * Focus after a dialog. A dialog that closes leaves the browser's focus on the page itself, so a keyboard user starts
 * again from the top. The control that opened it takes the focus back instead; when a redraw has replaced that control,
 * its new copy does (the same action on the same row), else the same kind of control in that window, else the window.
 */

import { settleChatScroll } from "./chat-follow.mjs";

/** The last control focused outside any dialog, with what is needed to find its copy after a redraw. */
let lastOutside = null;
/** A control that moves the turn on: a stray Enter on it ends someone's turn, so a dialog it did not open never
 * hands the focus back to it. */
const movesTurn = record => /^(nextTurn|endTurn|nextRound)$/.test(record?.element?.dataset?.action ?? "");
const opened = new WeakMap();

const inDialog = element => !!element?.closest?.(".application.dialog, dialog");

/** The Remove or Delete control last pressed: its row is gone (or going), so its place is not one to come back to. */
let pressedDestructive = null;
const destructive = element => /^(remove|delete)|^itemDelete$/i.test(element?.dataset?.action ?? "");

/** What counts as one list of rows on a sheet. */
const GROUP = "ul, ol, tbody, fieldset";
/** A list's name for comparing: its tag and first class, which a redraw keeps (state classes come and go). */
const groupOf = element => {
  const list = element?.closest?.(GROUP);
  return list
    ? `${list.tagName}.${
        String(list.className ?? "")
          .trim()
          .split(/\s+/)[0] ?? ""
      }`
    : null;
};

export function describe(element) {
  // A window, or a chat card (the sidebar's log is not a window of its own).
  const card = element.closest?.("[data-message-id]");
  // The sidebar's own panels (the GC Console, the combat tracker) are told apart by their ids, as windows are.
  const app = card ?? element.closest?.(".application, .sidebar-tab[id], .combat-sidebar[id], #combat");
  if (!app?.id && !card) return null;
  const keys = [
    "action",
    "itemId",
    "key",
    "skill",
    "save",
    "ability",
    "condition",
    "field",
    "list",
    // A row of a list (a subplot, a contact) is told apart by its place: without it every row's Remove looks alike.
    "index",
    // A console button for one weapon or one combatant among several with the same action.
    "id",
    "combatant",
    // Toggles that share an action and a row (an objective's Done and Critical), and the console's view buttons.
    "change",
    "view",
    // Buttons that share an action and differ by an amount (the clock's steps, the acting NPC's spends).
    "kind",
    "seconds",
    "type",
    "tab",
    "order",
    // A chat card's step (Check Defense, Roll damage): its card is drawn again once the step is done (NP7-02).
    "rollControl",
    "rollKey"
  ].filter(key => element.dataset?.[key] !== undefined);
  const attribute = key => `data-${key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`;
  const exact = keys.map(key => `[${attribute(key)}="${CSS.escape(element.dataset[key])}"]`).join("");
  const name = element.getAttribute?.("name");
  // A button on a row (a weapon, a contact) is told apart from its neighbours by the row it sits in.
  const row = element.dataset?.itemId === undefined ? element.parentElement?.closest?.("[data-item-id]") : null;
  const within = row ? `[data-item-id="${CSS.escape(row.dataset.itemId)}"] ` : "";
  const loose = element.dataset?.action
    ? `[data-action="${CSS.escape(element.dataset.action)}"]`
    : element.dataset?.rollControl
      ? `[data-roll-control="${CSS.escape(element.dataset.rollControl)}"]`
      : "";
  return {
    element,
    // Its place among the same controls: a row deleted from under it leaves the focus on the row now in that place.
    index: loose ? [...app.querySelectorAll(loose)].indexOf(element) : -1,
    appId: card ? "" : app.id,
    messageId: card?.dataset?.messageId ?? "",
    summary: element.tagName === "SUMMARY" ? element.textContent.trim() : "",
    exact: within + (name ? `[name="${CSS.escape(name)}"]` : exact),
    loose,
    // The list it sits in, by its classes: a row of another list with the same action is not its neighbour.
    group: groupOf(element)
  };
}

/** The window or chat card a record names, if it is on the page; a card in the chat log before any other copy. */
function containerOf(record, doc) {
  if (record.messageId) {
    // A pop-up copy that is fading out (or hidden) cannot hold the focus.
    const cards = [...doc.querySelectorAll(`[data-message-id="${CSS.escape(record.messageId)}"]`)].filter(
      card => !card.closest(".deleting") && (card.closest("#chat-log, .chat-log") || !card.closest("[hidden]"))
    );
    return cards.find(card => card.closest("#chat-log, .chat-log")) ?? cards[0] ?? null;
  }
  return doc.getElementById(record.appId);
}

/** The control of the same kind now at the recorded place, or the last one when the list got shorter. */
function nearest(app, record) {
  const all = [...app.querySelectorAll(record.loose)];
  if (!all.length) return null;
  return record.index >= 0 ? all[Math.min(record.index, all.length - 1)] : all[0];
}

/** The enabled Add control named after a Remove action, if the window has one. */
function addFor(app, action) {
  const add = /^remove/i.test(action ?? "") ? action.replace(/^remove/i, "add") : "";
  return add ? app.querySelector(`[data-action="${CSS.escape(add)}"]:not([disabled])`) : null;
}

export function restore(record, doc) {
  if (!record) return;
  const active = doc.activeElement;
  // A dialog that handed the focus somewhere on purpose (a new row, another dialog) is left alone.
  const placeholder = active?.classList?.contains("window-content") || (record.appId && active?.id === record.appId);
  const unsafeTurn = movesTurn({ element: active }) && !movesTurn(record);
  if (active && active !== doc.body && active.isConnected !== false && !placeholder && !unsafeTurn) return;
  // An open dialog owns the keyboard: a redraw behind it never takes the focus (an Enter meant for the dialog would
  // press whatever got it). The dialog gets the focus back instead.
  const dialog = [...(doc.querySelectorAll?.(".application.dialog, dialog[open]") ?? [])].at(-1);
  if (dialog && !dialog.contains?.(record.element)) {
    // A control of the dialog's own body or footer, never the header's Close: Enter there would shut the dialog.
    const body = dialog.querySelector?.(".window-content, form") ?? dialog;
    const first = body.querySelector?.(
      "[autofocus], input:not([type='hidden']):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])"
    );
    return void first?.focus?.({ preventScroll: true });
  }
  const app = containerOf(record, doc);
  if (!app) return;
  if (record.messageId && app.closest?.("#chat, #chat-log, .chat-log")) {
    if (globalThis.ui?.sidebar?.expanded === false) globalThis.ui.sidebar.toggleExpanded?.(true);
    globalThis.ui?.sidebar?.changeTab?.("chat", "primary");
  }
  const usable = element =>
    element &&
    !element.disabled &&
    !element.closest?.("[hidden], [inert], .deleting") &&
    (element.checkVisibility?.() ?? true)
      ? element
      : null;
  if (record.element?.isConnected && usable(record.element) && (!record.messageId || app.contains(record.element))) {
    if (!record.element.matches("button, input, select, textarea, a[href], [tabindex]")) record.element.tabIndex = -1;
    settleChatScroll(record.element, { block: "nearest", inline: "nearest" });
    return record.element.focus({ preventScroll: true });
  }
  // A pressed Remove took its row away: the copy now at that place belongs to the next row, and a second Enter there
  // would remove that row too. The row's first field takes the focus instead (or the window when no row is left).
  // A Remove that was only focused (Tab) when a save redrew the sheet keeps the focus on its own copy, as any control.
  if (
    destructive(record.element) &&
    pressedDestructive?.element === record.element &&
    Date.now() - pressedDestructive.at < 10000
  ) {
    // Only a row of the same list counts: with its list emptied, that list's Add button takes the focus, never a
    // field of another list that happens to share the action's name.
    const list = record.element?.dataset?.list;
    const found = record.loose ? nearest(app, record) : null;
    const sameList =
      found &&
      (list !== undefined ? found.dataset?.list === list : record.group == null || groupOf(found) === record.group);
    // The control at the recorded place may belong to the next list: the last one of the row's own list is the
    // neighbour then.
    const own = el => (list !== undefined ? el.dataset?.list === list : groupOf(el) === record.group);
    const neighbour = sameList
      ? found
      : record.loose
        ? ([...app.querySelectorAll(record.loose)].filter(own).at(-1) ?? null)
        : null;
    const row = (sameList ? found : neighbour)?.closest?.("li, tr, fieldset, [data-item-id]") ?? null;
    const safe =
      row?.querySelector?.('[data-action="itemEdit"]') ??
      row?.querySelector?.("input:not([type='hidden']), select, textarea") ??
      (list !== undefined ? app.querySelector(`[data-action="addRow"][data-list="${CSS.escape(list)}"]`) : null) ??
      // The matching Add of a Remove whose last row is gone ("removeLevel" hands on to "addLevel").
      addFor(app, record.element?.dataset?.action) ??
      // An item row has no paired Add: the open tab's first way to add or browse is the nearest useful place.
      app.querySelector(
        ".tab.active [data-action^='add']:not([disabled]), .tab.active [data-action^='browse']:not([disabled]), .tab.active [data-action='itemCreate']:not([disabled])"
      ) ??
      app.querySelector(".window-content") ??
      app;
    if (!safe.matches("button, input, select, textarea, a[href], [tabindex]")) safe.tabIndex = -1;
    safe.scrollIntoView?.({ block: "nearest" });
    return safe.focus({ preventScroll: true });
  }
  // A copy that is now off (End turn once the turn has passed) cannot hold the focus: the next candidate takes it.
  const inChecklist = !!record.element?.closest?.(".gc-checklist, .gc-checklist-next");
  const target =
    (record.summary &&
      usable([...app.querySelectorAll("summary")].find(summary => summary.textContent.trim() === record.summary))) ||
    // A first-session step: its own copy while it still waits in the list (its dialog was closed with nothing done),
    // else the step that took its place, so the list is walked with Enter alone. Both come before a same-named button
    // elsewhere in the console.
    (inChecklist
      ? usable(
          [...(record.exact ? app.querySelectorAll(record.exact) : [])].find(copy =>
            copy.closest(".gc-checklist, .gc-checklist-next")
          )
        ) ||
        usable(
          app.querySelector('.gc-checklist li[aria-current="step"] button, .gc-checklist-next button:not([disabled])')
        )
      : null) ||
    (record.exact && usable(app.querySelector(record.exact))) ||
    (record.loose && usable(nearest(app, record))) ||
    app.querySelector(".window-content") ||
    // A card whose pressed step is gone: its next step, so Space presses that and does not fall through to the page.
    (record.messageId
      ? usable(app.querySelector("button[data-roll-control].sc2-primary-action")) ||
        usable(app.querySelector(".sc2-result-guide .sc2-guide-title")) ||
        app
      : null);
  if (!target) return;
  if (!target.matches("button, input, select, textarea, a[href], [tabindex]")) target.tabIndex = -1;
  settleChatScroll(target, { block: "nearest", inline: "nearest" });
  target.focus({ preventScroll: true });
}

export function installFocusReturn(doc = globalThis.document) {
  if (!doc?.addEventListener || !globalThis.Hooks?.on) return;
  doc.addEventListener(
    "focusin",
    event => {
      const element = event.target;
      if (element && element !== doc.body && !inDialog(element)) {
        lastOutside = describe(element);
      }
    },
    true
  );
  // A redraw that takes the focused control away (a sheet, card or the GC Console drawn again after a press) hands the
  // focus to its new copy on the same row, else the same action in that window or card, never the page body.
  // A field a save redraws keeps the focus on its copy, so typing and Tab carry on. Never once another window has
  // opened meanwhile: keys typed as a browser or dialog opens would land in the old field and overwrite it.
  let windowsOpened = 0;
  Hooks.on("renderApplicationV2", (app, element, context, options) => {
    if (options?.isFirstRender) windowsOpened++;
  });
  doc.addEventListener(
    "focusout",
    event => {
      const element = event.target;
      if (event.relatedTarget || !element || element === doc.body || inDialog(element)) return;
      const record = describe(element);
      if (!record) return;
      const opened = windowsOpened;
      setTimeout(() => {
        if (!element.isConnected && windowsOpened === opened) restore(record, doc);
      }, 0);
    },
    true
  );
  // A press whose work redraws its window or card a moment later (a roll, a turn passing) can take the control away
  // without any focus event: for a few seconds after the press, a redraw that leaves the focus on the page body
  // hands it to the pressed control's copy, or its window or card.
  let pressed = null;
  // Any later click or key is the user moving on (a press of its own sets it again on its click).
  const moveOn = () => (pressed = null);
  doc.addEventListener("pointerdown", moveOn, true);
  doc.addEventListener("keydown", moveOn, true);
  // Foundry may prevent a pointer press from focusing its button before opening the dialog.
  doc.addEventListener(
    "pointerdown",
    event => {
      const control = event.target?.closest?.("button, [role='button'], a[data-action]");
      if (!inDialog(event.target)) {
        lastOutside = control ? describe(control) : null;
      }
    },
    true
  );
  doc.addEventListener(
    "click",
    event => {
      const control = event.target?.closest?.("button, [role='button'], a[data-action]");
      if (control && destructive(control)) pressedDestructive = { element: control, at: Date.now() };
      if (!control || inDialog(control)) return;
      // A press made for the user by a key or by the GC Console ("Card: next step" clicks the card's button) is not
      // where the user is: the focus goes back to what they pressed, and the sidebar stays on their tab.
      if (event.isTrusted === false && control.closest?.("[data-message-id]")) return;
      const record = describe(control);
      if (record) {
        lastOutside = record;
        pressed = { record, at: Date.now(), windows: windowsOpened };
      }
    },
    true
  );
  const afterRedraw = () =>
    setTimeout(() => {
      if (!pressed || Date.now() - pressed.at > 5000 || pressed.windows !== windowsOpened) return;
      const active = doc.activeElement;
      if (active && active !== doc.body && active.isConnected !== false) return;
      restore(pressed.record, doc);
    }, 0);
  Hooks.on("renderApplicationV2", (app, element, context, options) => {
    if (!options?.isFirstRender) afterRedraw();
  });
  Hooks.on("renderChatMessageHTML", afterRedraw);
  Hooks.on("updateCombat", afterRedraw);
  // A sheet opened from a control (an item's name on a row, a setup step) hands the focus back to it when it closes.
  const isDialog = app => !!app?.element?.matches?.(".dialog, dialog") || opened.has(app);
  const openers = new WeakMap();
  Hooks.on("renderApplicationV2", (app, element, context, options) => {
    if (!options?.isFirstRender || isDialog(app) || openers.has(app)) return;
    if (!pressed || Date.now() - pressed.at > 1500 || pressed.record.messageId) return;
    openers.set(app, pressed.record);
  });
  Hooks.on("closeApplicationV2", app => {
    const record = openers.get(app);
    if (!record) return;
    openers.delete(app);
    laterUnlessMoved(doc, () => restore(record, doc), [16, 150]);
  });
  Hooks.on("renderDialogV2", (app, element, context, options) => {
    // A dialog that opens a while after a turn control was last touched was opened by something else (a card, a
    // player's request): the focus does not go back to the turn control when it closes.
    if (movesTurn(lastOutside)) {
      const owner = containerOf(lastOutside, doc),
        safe = owner?.querySelector(".window-content") ?? owner;
      if (safe && !opened.has(app))
        opened.set(app, { ...lastOutside, element: safe, exact: "", loose: "", summary: "" });
      return;
    }
    if (lastOutside && !opened.has(app)) {
      opened.set(app, lastOutside);
      app._sc2Opener = lastOutside.element;
    }
  });
  // A roll dialog that posts a card hands the keyboard to that card's marked step: the next Space or Enter carries the
  // roll on, and never presses an older card the focus had rested on. The card is often made before the dialog has
  // closed, so the press that sends the dialog starts the wait; any other click or key is the user moving on.
  let rollSentAt = 0,
    followCard = null;
  const sends = event => {
    const dialog = event.target?.closest?.(".application.dialog, dialog");
    if (!dialog?.querySelector?.(".spycraft2-roll-options")) return false;
    return event.type === "keydown"
      ? (event.key === "Enter" && !event.target.matches?.("textarea, button:not([data-action='ok'])")) ||
          // Space on the dialog's own button sends it too.
          (event.key === " " && !!event.target.matches?.('[data-action="ok"]'))
      : !!event.target.closest?.('[data-action="ok"]');
  };
  const note = event => {
    followCard = null;
    rollSentAt = sends(event) ? Date.now() : 0;
  };
  doc.addEventListener("pointerdown", note, true);
  doc.addEventListener("keydown", note, true);
  Hooks.on("createChatMessage", (message, options, userId) => {
    if (userId !== globalThis.game?.user?.id || Date.now() - rollSentAt > 3000) return;
    rollSentAt = 0;
    followCard = message.id;
  });
  Hooks.on("renderChatMessageHTML", message => {
    if (!followCard || message.id !== followCard) return;
    let looks = 0;
    const look = () => {
      if (followCard !== message.id) return;
      // The dialog is still closing: the card waits for it, for a few seconds at most.
      if (doc.querySelector(".application.dialog .spycraft2-roll-options") && ++looks < 20)
        return void setTimeout(look, 150);
      // One look only: a later redraw of the card never moves the focus.
      followCard = null;
      const card = [...doc.querySelectorAll(`[data-message-id="${CSS.escape(message.id)}"]`)].find(copy =>
        copy.closest("#chat-log, .chat-log")
      );
      const step = card?.querySelector("button[data-roll-control].sc2-primary-action:not([disabled])");
      // Only a step in view takes the focus: a closed or switched sidebar is left as it is.
      if (!step || !(step.checkVisibility?.() ?? true) || inDialog(doc.activeElement)) return;
      settleChatScroll(step, { block: "nearest", inline: "nearest" });
      step.focus({ preventScroll: true });
    };
    setTimeout(look, 200);
  });
  Hooks.on("closeDialogV2", app => {
    // A roll that takes its time (dice shown first, a second question) still has its card followed: the wait runs
    // on from the dialog's close.
    if (rollSentAt && app?.element?.querySelector?.(".spycraft2-roll-options")) rollSentAt = Date.now();
    const record = opened.get(app);
    opened.delete(app);
    // After the dialog's own close work and any redraw it set off.
    // A save may redraw again after closing. A later click or key cancels these repairs.
    laterUnlessMoved(doc, () => restore(record, doc), [16, 150, 400]);
  });
}

/**
 * Run a focus repair after each delay, unless the user has clicked or pressed a key since: a later click (on the map,
 * another row) or key is the user moving on, and the focus is then theirs.
 * @param {Document} doc
 * @param {Function} repair
 * @param {number[]} delays  milliseconds, ascending
 */
export function laterUnlessMoved(doc, repair, delays) {
  if (!doc?.addEventListener || !delays?.length) return;
  let moved = false,
    repairing = false;
  const onMove = event => {
    // Dialog teardown can focus the body, a window placeholder or its former turn button automatically.
    // A real click or key still cancels the repair before any of those targets receive focus.
    if (
      event.type === "focusin" &&
      (event.target === doc.body ||
        event.target?.classList?.contains("window-content") ||
        movesTurn({ element: event.target }))
    )
      return;
    if (!repairing) moved = true;
  };
  doc.addEventListener("focusin", onMove, { capture: true });
  doc.addEventListener("pointerdown", onMove, { capture: true, once: true });
  doc.addEventListener("keydown", onMove, { capture: true, once: true });
  const last = Math.max(...delays);
  for (const delay of delays)
    setTimeout(() => {
      if (!moved) {
        repairing = true;
        try {
          repair();
        } finally {
          repairing = false;
        }
      }
      if (delay === last) {
        doc.removeEventListener("focusin", onMove, { capture: true });
        doc.removeEventListener("pointerdown", onMove, { capture: true });
        doc.removeEventListener("keydown", onMove, { capture: true });
      }
    }, delay);
}
