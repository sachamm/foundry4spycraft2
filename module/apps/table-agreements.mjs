/**
 * Agreements made at the table. A dialog box that only says "the GC has agreed…" or "this is legal now" asks a
 * person to click for something the table settles by talking, so it is not shown. The chat keeps the record
 * instead: when the action goes ahead, a note says who took it, on which character, and what the GC agreed to.
 *
 * Such a box is marked in its markup with `data-sc2-agreed` (a dialog-kit field takes `agreed: true`). It stays in
 * the form, ticked and out of sight, so the rule code that reads the form is unchanged. A box whose value changes
 * the result (a bonus, a choice between two readings) is never marked: it stays a visible control.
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
 * One inside a fold left closed, or in a part of the form hidden because another option was chosen, is left out.
 */
export function agreedStatements(element) {
  const seen = new Set();
  for (const box of element?.querySelectorAll?.(AGREED_SELECTOR) ?? []) {
    if (box.disabled || box.closest?.("[hidden], details:not([open])")) continue;
    const text = String((box.closest?.("label") ?? box.parentElement)?.textContent ?? "")
      .replace(/\s+/g, " ")
      .trim();
    if (text) seen.add(text);
  }
  return [...seen];
}

/**
 * The chat note for one action taken with the GC's agreement.
 * @param {object} record
 * @param {string} record.title       The dialog's title: what was done
 * @param {string} record.userName    Who did it
 * @param {string} [record.actorName] On which character, when known
 * @param {string[]} record.statements What the GC agreed to
 */
export function agreementRecordContent({ title, userName, actorName = "", statements = [] }) {
  const who = actorName ? loc`${esc(userName)} for ${esc(actorName)}` : esc(userName);
  return `<div class="spycraft2 chat-note sc2-agreement-record"><p><strong>${esc(title)}</strong></p><p>${loc`Taken by ${who} with the GC’s agreement:`}</p><ul>${statements.map(s => `<li>${esc(s)}</li>`).join("")}</ul></div>`;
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

/**
 * Watch a system dialog's main button (the `renderDialogV2` hook, after theming). A press that passes the dialog's
 * own checks notes what was agreed at that moment and starts listening for the outcome at once, since the action can
 * be refused before the dialog has finished closing. The record is posted only if the dialog then closes from it.
 */
export function watchAgreements(dialog) {
  const element = dialog?.element;
  if (!element?.addEventListener || element.dataset.sc2AgreementWatch) return;
  if (!settleAgreements(element)) return;
  element.dataset.sc2AgreementWatch = "true";
  const press = button => {
    dialog._sc2AgreementPending?.drop();
    dialog._sc2AgreementPending = null;
    if (isCancel(button)) return;
    const statements = agreedStatements(element);
    if (!statements.length) return;
    const title = element.querySelector?.(".window-title")?.textContent?.trim() || dialog.title || "",
      user = globalThis.game?.user,
      actor = actorForOpener(dialog._sc2Opener),
      // A GC's own tools and a secret check stay between the GC and whoever took it.
      hidden = user?.isGM === true || !!element.querySelector?.('input[name="secret"]:checked');
    dialog._sc2AgreementPending = awaitOutcome(() =>
      postAgreementRecord({ title, statements, actor, user, private: hidden })
    );
  };
  // Bubbling, so a press the dialog's own check holds back (stopped in the capture phase) is never seen here.
  element.addEventListener("click", event => {
    const button = event.target?.closest?.("button[data-action]");
    if (button?.closest?.(".form-footer, footer")) press(button);
  });
  element.addEventListener("submit", event => press(event.submitter));
}

/** The `closeDialogV2` hook: a dialog closed by its main button records what was agreed, once the action stands. */
export function recordAgreementsOnClose(dialog) {
  const pending = dialog?._sc2AgreementPending;
  if (!pending) return false;
  dialog._sc2AgreementPending = null;
  return pending.closed();
}

/**
 * Run `post` once the dialog has closed and the action stands: right after the first chat message this user posts
 * (the action's own card), or a moment after the last further dialog it opened closes. A refusal on this client in
 * the meantime means the action did not go ahead, and so does a dialog still open well after the press.
 * Returns `{ closed, drop }`.
 */
function awaitOutcome(post) {
  const pressed = Date.now();
  let done = false,
    closed = false,
    chatSeen = false,
    timer = null;
  const finish = run => {
    if (done) return false;
    done = true;
    clearTimeout(timer);
    stopRefusals();
    globalThis.Hooks?.off?.("createChatMessage", hookId);
    if (run) post();
    return true;
  };
  const stopRefusals = onRefusal(() => finish(false));
  const hookId = globalThis.Hooks?.on?.("createChatMessage", message => {
    if (message?.author?.id !== globalThis.game?.user?.id || message.flags?.spycraft2?.tableAgreement) return;
    chatSeen = true;
    if (closed) setTimeout(() => finish(true), 0);
  });
  const settle = () => {
    // A further dialog from the same action is still open: the action has not finished yet.
    const open = [...(globalThis.document?.querySelectorAll?.(".application.sc2-dialog") ?? [])].some(
      el => el.isConnected
    );
    if (!open) return finish(true);
    if (Date.now() - pressed > LONGEST_WAIT) return finish(false);
    timer = setTimeout(settle, SETTLE_DELAY);
  };
  // The press did not close the dialog (its own handler held it open): nothing was taken.
  timer = setTimeout(() => finish(false), PRESS_WINDOW);
  return {
    closed: () => {
      if (done) return false;
      closed = true;
      clearTimeout(timer);
      if (chatSeen) setTimeout(() => finish(true), 0);
      else timer = setTimeout(settle, SETTLE_DELAY);
      return true;
    },
    drop: () => finish(false)
  };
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
      content: agreementRecordContent({ title, userName: user?.name ?? "", actorName: actor?.name ?? "", statements }),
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
