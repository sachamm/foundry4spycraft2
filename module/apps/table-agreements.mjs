/**
 * Agreements made at the table. A dialog box that only says "the GC has agreed…" or "this is legal now" asks a
 * person to click for something the table settles by talking, so it is not shown. The chat keeps the record
 * instead: the action's own card carries it, and an action that posts no card gets a one-line note saying what was
 * done, who took it and on which character. A step shown on a card already in the chat counts as carded too.
 *
 * Such a box is marked in its markup with `data-sc2-agreed` (a dialog-kit field takes `agreed: true`). It stays in
 * the form, ticked and out of sight, so the rule code that reads the form is unchanged. A box whose value changes
 * the result (a bonus, a choice between two readings) is never marked: it stays a visible control.
 *
 * An agreement that belongs to one option only names it, so the record leaves it out when that option is not used:
 * `data-sc2-agreed="kind=request"`, `data-sc2-agreed="politicalOption!="` (any choice but none), or several rules
 * joined by ";" that must all hold. A tick box counts as "on" when ticked and "" when not.
 */
import { loc } from "../i18n.mjs";
import { esc } from "../html.mjs";
import { onRefusal } from "../error-notices.mjs";

/** The marker on an agreement box. */
export const AGREED_SELECTOR = 'input[type="checkbox"][data-sc2-agreed]';
/** A dialog still open this long (ms) after its main button was pressed was held open: nothing was taken. */
const PRESS_WINDOW = 5000;
/** With nothing else to go on, the action counts as taken this long (ms) after the dialog closes. */
const SETTLE_DELAY = 2500;
/** A record still waiting on a later dialog after this long (ms) is dropped rather than posted late. */
const LONGEST_WAIT = 10 * 60 * 1000;

/**
 * Tick every agreement box in a dialog and hide its line. Returns how many there were. The line is hidden with a
 * class rather than the hidden attribute, which conditional fields (data-when) set and clear for their own use.
 */
export function settleAgreements(element) {
  const boxes = [...(element?.querySelectorAll?.(AGREED_SELECTOR) ?? [])];
  for (const box of boxes) {
    (box.closest?.("label") ?? box).classList?.add("sc2-agreed");
    if (box.checked) continue;
    box.checked = true;
    box.dispatchEvent?.(new Event("change", { bubbles: true }));
  }
  return boxes.length;
}

/**
 * What the GC agreed to in this dialog as it stands: the wording of each agreement that applies to the choices made.
 * One in a part of the form hidden because another option was chosen is left out, and so is one whose rule names an
 * option not chosen. One without a rule inside a closed fold counts only if something in that fold was changed.
 */
export function agreedStatements(element) {
  const seen = new Set();
  for (const box of element?.querySelectorAll?.(AGREED_SELECTOR) ?? []) {
    if (box.disabled || box.closest?.("[hidden]")) continue;
    const rule = box.dataset?.sc2Agreed;
    if (rule) {
      // The option it belongs to decides, open fold or not: closing a fold does not undo what was chosen in it.
      if (!agreementApplies(rule, name => controlValue(element, name))) continue;
    } else {
      const fold = box.closest?.("details:not([open])");
      if (fold && !foldInUse(fold)) continue;
    }
    const text = String((box.closest?.("label") ?? box.parentElement)?.textContent ?? "")
      .replace(/\s+/g, " ")
      .trim();
    if (text) seen.add(text);
  }
  return [...seen];
}

/** Whether anything in a fold was changed from how the dialog opened, so the option it holds is in use. */
function foldInUse(fold) {
  for (const control of fold.querySelectorAll?.("input, select, textarea") ?? []) {
    if (control.disabled || control.hasAttribute?.("data-sc2-agreed")) continue;
    if (control.type === "checkbox" || control.type === "radio") {
      if (control.checked !== control.defaultChecked) return true;
    } else if (control.tagName === "SELECT") {
      if ([...control.options].some(option => option.selected !== option.defaultSelected)) return true;
    } else if (control.value !== control.defaultValue) return true;
  }
  return false;
}

/** A control's value as an agreement rule reads it: a tick box is "on" when ticked and "" when not. */
function controlValue(element, name) {
  const control = element?.querySelector?.(`[name="${name}"]`);
  if (!control) return "";
  if (control.type === "checkbox") return control.checked ? "on" : "";
  return String(control.value ?? "");
}

/**
 * Whether an agreement applies to the choices made: every rule in "name=a|b;other!=" holds. No rule always applies.
 * @param {string} [rules]
 * @param {(name: string) => string} valueOf
 */
export function agreementApplies(rules, valueOf) {
  for (const rule of String(rules ?? "")
    .split(";")
    .map(r => r.trim())
    .filter(Boolean)) {
    const match = /^([\w-]+)(!?=)(.*)$/.exec(rule);
    if (!match) continue;
    const listed = match[3].split("|").includes(String(valueOf(match[1]) ?? ""));
    if (match[2] === "=" ? !listed : listed) return false;
  }
  return true;
}

/**
 * The chat note for one action taken with the GC's agreement: one line saying what was done, by whom and for which
 * character. The agreement wording itself says nothing the table did not settle aloud, so it is kept on the
 * message's flags (tableAgreement.statements) rather than shown.
 * @param {object} record
 * @param {string} record.title       The dialog's title: what was done
 * @param {string} record.userName    Who did it
 * @param {string} [record.actorName] On which character, when known
 */
export function agreementRecordContent({ title, userName, actorName = "" }) {
  const who = actorName ? loc`${esc(userName)} for ${esc(actorName)}` : esc(userName);
  return `<div class="spycraft2 chat-note sc2-agreement-record"><p><strong>${esc(title)}</strong>: ${loc`taken by ${who}`}</p></div>`;
}

/** The character a dialog was opened for: the sheet or chat card its opener sits in, else the user's own. */
export function actorForOpener(opener) {
  const appElement = opener?.closest?.(".application, [data-appid]");
  const app =
    (appElement?.id && globalThis.foundry?.applications?.instances?.get?.(appElement.id)) ||
    globalThis.ui?.windows?.[appElement?.dataset?.appid];
  const document = app?.actor ?? app?.document;
  if (document?.documentName === "Actor") return document;
  if (document?.parent?.documentName === "Actor") return document.parent;
  const messageId = opener?.closest?.("[data-message-id]")?.dataset?.messageId;
  const message = messageId && globalThis.game?.messages?.get?.(messageId);
  const speaker = message && globalThis.ChatMessage?.getSpeakerActor?.(message.speaker);
  if (speaker) return speaker;
  return globalThis.canvas?.tokens?.controlled?.[0]?.actor ?? globalThis.game?.user?.character ?? null;
}

const isCancel = button => ["cancel", "close", "no"].includes(button?.dataset?.action);

/** The character a dialog itself names as the one acting (a GC tool's chosen participant), or null. */
function actorChosenIn(element) {
  const uuid = element?.querySelector?.('[name="actorUuid"]')?.value;
  if (!uuid) return null;
  const actor = globalThis.fromUuidSync?.(uuid);
  return actor?.documentName === "Actor" ? actor : null;
}

/** When this client last refused a step, so a press that was just refused starts no record. */
let lastRefusalAt = 0;
onRefusal(() => (lastRefusalAt = Date.now()));

/** Records waiting for their action to finish, so a later dialog of that action can call them off. */
const waiting = new Set();

/**
 * When this user last clicked or typed outside any dialog. A dialog that opens with no such input since an action's
 * press was opened by that action; one opened after such input is the user's own next step, unrelated to it.
 */
let lastOutsideInput = 0;
const outsideInput = event => {
  if (!event.target?.closest?.("dialog, .application.dialog, .sc2-dialog")) lastOutsideInput = Date.now();
};
let listening = null;
const listenForOutsideInput = () => {
  const doc = globalThis.document;
  if (!doc?.addEventListener || listening === doc) return;
  listening = doc;
  for (const type of ["pointerdown", "keydown"])
    doc.addEventListener(type, outsideInput, { capture: true, passive: true });
};

/** Whether a dialog, from the moment it opened, belongs to an action pressed at `pressedAt`. */
const followsFrom = (renderedAt, inputAt, pressedAt) => pressedAt < renderedAt && inputAt < pressedAt;

/**
 * Watch a system dialog's main button (the `renderDialogV2` hook, after theming). A press that passes the dialog's
 * own checks notes what was agreed at that moment and starts listening for the outcome at once, since the action can
 * be refused before the dialog has finished closing. The record is posted only if the dialog then closes from it.
 * Every system dialog is watched, so one that a recorded action opens next and that is then cancelled is noticed.
 */
export function watchAgreements(dialog) {
  const element = dialog?.element;
  if (!element?.addEventListener || element.dataset.sc2AgreementWatch) return;
  element.dataset.sc2AgreementWatch = "true";
  listenForOutsideInput();
  dialog._sc2RenderedAt = Date.now();
  element.dataset.sc2RenderedAt = String(dialog._sc2RenderedAt);
  element.dataset.sc2InputAt = String(lastOutsideInput);
  settleAgreements(element);
  const press = button => {
    dialog._sc2AgreementPending?.drop();
    dialog._sc2AgreementPending = null;
    dialog._sc2Pressed = !isCancel(button);
    if (!dialog._sc2Pressed) return;
    // The dialog's own handler runs first: a step it refused in this same press took nothing.
    if (Date.now() - lastRefusalAt < 150) return;
    const statements = agreedStatements(element);
    if (!statements.length) return;
    const user = globalThis.game?.user;
    dialog._sc2AgreementPending = awaitOutcome({
      title: element.querySelector?.(".window-title")?.textContent?.trim() || dialog.title || "",
      statements,
      user,
      actor: actorChosenIn(element) ?? actorForOpener(dialog._sc2Opener),
      // A GC's own tools and a secret check stay between the GC and whoever took it.
      private: user?.isGM === true || !!element.querySelector?.('input[name="secret"]:checked')
    });
  };
  // Bubbling, so a press the dialog's own check holds back (stopped in the capture phase) is never seen here.
  element.addEventListener("click", event => {
    const button = event.target?.closest?.("button[data-action]");
    if (button?.closest?.(".form-footer, footer")) press(button);
  });
  element.addEventListener("submit", event => press(event.submitter));
}

/**
 * The `closeDialogV2` hook. A dialog closed by its main button records what was agreed, once the action stands. A
 * dialog closed any other way, opened after a recorded press, means that action was abandoned partway: its record
 * is dropped.
 */
export function recordAgreementsOnClose(dialog) {
  const pending = dialog?._sc2AgreementPending;
  if (pending) {
    dialog._sc2AgreementPending = null;
    return pending.closed();
  }
  if (!dialog?._sc2Pressed && dialog?._sc2RenderedAt)
    for (const record of [...waiting])
      if (followsFrom(dialog._sc2RenderedAt, Number(dialog.element?.dataset?.sc2InputAt ?? 0), record.pressedAt))
        record.drop();
  return false;
}

/**
 * Settle the record once the dialog has closed and the action stands: right after the first chat message this user
 * posts (the action's own card, which then carries the agreement in place of a line), or a moment after the last
 * further dialog it opened closes, when a line is posted. A refusal on this client in the meantime means the action did not go ahead, and
 * so does a dialog still open well after the press. Returns `{ pressedAt, closed, drop }`.
 */
function awaitOutcome(record) {
  const pressedAt = Date.now();
  let done = false,
    closed = false,
    card = null,
    carded = false,
    timer = null,
    relays = 0;
  const handle = { pressedAt };
  const finish = run => {
    if (done) return false;
    done = true;
    waiting.delete(handle);
    clearTimeout(timer);
    stopRefusals();
    globalThis.Hooks?.off?.("createChatMessage", hookId);
    globalThis.Hooks?.off?.("updateChatMessage", updateId);
    globalThis.Hooks?.off?.("spycraft2.relaySent", sentId);
    globalThis.Hooks?.off?.("spycraft2.relayAnswered", answeredId);
    // The action's own card already says what was done, by whom and for which character: the agreement is kept on
    // it, and no second line is posted. An action that posts no card gets the line.
    if (run && card) noteAgreementOnCard(card, record);
    else if (run && !carded) postAgreementRecord(record);
    return true;
  };
  const stopRefusals = onRefusal(() => finish(false));
  // A further system dialog is still open, or a request waits on the GC's Allow or Decline: the action may still be
  // asking, and may yet be cancelled or declined.
  const stillAsking = () =>
    relays > 0 ||
    [...(globalThis.document?.querySelectorAll?.(".application.sc2-dialog") ?? [])].some(
      el =>
        el.isConnected &&
        (!el.dataset?.sc2RenderedAt ||
          followsFrom(Number(el.dataset.sc2RenderedAt), Number(el.dataset.sc2InputAt ?? 0), pressedAt))
    );
  const sentId = globalThis.Hooks?.on?.("spycraft2.relaySent", () => relays++);
  const answeredId = globalThis.Hooks?.on?.("spycraft2.relayAnswered", (action, allowed) => {
    relays = Math.max(0, relays - 1);
    // A declined or failed request: the action did not go ahead (askGC also throws, but a caller may catch it).
    if (allowed === false) finish(false);
    else {
      // The GC's client carried the step out on a card that already exists (a Defense sent to an attack card).
      carded = true;
      if (closed && card && !stillAsking()) setTimeout(() => finish(true), 0);
    }
  });
  const hookId = globalThis.Hooks?.on?.("createChatMessage", message => {
    if (card || message?.author?.id !== globalThis.game?.user?.id || message.flags?.spycraft2?.tableAgreement) return;
    // Only a card this system wrote, or a roll, can be the action's own: a line typed into the chat is not.
    if (!message.flags?.spycraft2 && !message.rolls?.length) return;
    card = message;
    if (closed && !stillAsking()) setTimeout(() => finish(true), 0);
  });
  // A step that changes a card already in the chat (a critical activated on its attack card) is shown there.
  const updateId = globalThis.Hooks?.on?.("updateChatMessage", (message, changed, options, userId) => {
    if (userId === globalThis.game?.user?.id && message?.flags?.spycraft2 && !changed?.flags?.spycraft2?.agreedAtTable)
      carded = true;
  });
  const settle = () => {
    if (!stillAsking()) return finish(true);
    if (Date.now() - pressedAt > LONGEST_WAIT) return finish(false);
    timer = setTimeout(settle, SETTLE_DELAY);
  };
  // The press did not close the dialog (its own handler held it open): nothing was taken.
  timer = setTimeout(() => finish(false), PRESS_WINDOW);
  handle.closed = () => {
    if (done) return false;
    closed = true;
    clearTimeout(timer);
    if (card && !stillAsking()) setTimeout(() => finish(true), 0);
    else timer = setTimeout(settle, SETTLE_DELAY);
    return true;
  };
  handle.drop = () => finish(false);
  waiting.add(handle);
  return handle;
}

/** Agreement writes in flight, by card, so two for one card never overwrite each other. */
const cardWrites = new WeakMap();

/** Keep what was agreed on the action's own chat card (flag `agreedAtTable`), which this user posted. */
async function noteAgreementOnCard(card, { title, statements, user }) {
  try {
    // An action that went through several dialogs keeps every one's agreement: writes wait their turn per card.
    const before = cardWrites.get(card) ?? Promise.resolve();
    const write = before.then(() => {
      const kept = card.flags?.spycraft2?.agreedAtTable;
      const list = Array.isArray(kept) ? kept : kept ? [kept] : [];
      return card.setFlag?.("spycraft2", "agreedAtTable", [...list, { title, statements, userId: user?.id ?? null }]);
    });
    cardWrites.set(
      card,
      write.catch(() => null)
    );
    await write;
  } catch (error) {
    console.warn("Field Agent's Handbook | A table agreement could not be noted on its card.", error);
  }
}

/** Post the record of one action taken with the GC's agreement. */
export async function postAgreementRecord({
  title,
  statements,
  actor = null,
  user = globalThis.game?.user,
  private: hidden = false
}) {
  if (!statements?.length || !globalThis.ChatMessage?.create) return null;
  const gcs = globalThis.ChatMessage.getWhisperRecipients?.("GM")?.map?.(u => u.id) ?? [];
  try {
    return await globalThis.ChatMessage.create({
      speaker: globalThis.ChatMessage.getSpeaker?.(actor ? { actor } : {}),
      content: agreementRecordContent({ title, userName: user?.name ?? "", actorName: actor?.name ?? "" }),
      ...(hidden ? { whisper: [...new Set([...gcs, user?.id].filter(Boolean))] } : {}),
      flags: {
        spycraft2: {
          tableAgreement: { title, statements, userId: user?.id ?? null, actorUuid: actor?.uuid ?? null }
        }
      }
    });
  } catch (error) {
    console.warn("Field Agent's Handbook | The record of a table agreement could not be posted.", error);
    return null;
  }
}
