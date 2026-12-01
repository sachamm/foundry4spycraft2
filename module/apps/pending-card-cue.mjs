/**
 * A card that waits on the player's own click (Roll damage, Resolve) can arrive while the chat log is hidden, as a
 * chat notification that fades in seconds. A notice then names the step and the key that presses it, so the step can
 * still be found once the card has gone from view.
 */
import { loc } from "../i18n.mjs";
import { appliedDamageEntries } from "../rules/damage-application.mjs";
import { noteAnnouncedCard, shortcutLabel } from "./keybindings.mjs";

const SELECTOR = "button.sc2-primary-action[data-roll-control]";
/** Messages created or changed in this session: a card drawn again when the log loads is not news. */
const fresh = new Set();
/** The steps already announced, by message and button, so a redraw of the same card says nothing new. */
const announced = new Set();

/** Whether the chat log can be seen now: the sidebar's Chat tab is open, or the log is in its own window. */
export function chatLogShown(doc = globalThis.document) {
  if (globalThis.ui?.chat?.popout?.rendered) return true;
  const log = doc?.querySelector?.("#chat");
  if (!log || !(log.checkVisibility?.() ?? log.offsetParent !== null)) return false;
  // A collapsed sidebar slides the log off the screen while it still counts as visible to the browser.
  if (globalThis.ui?.sidebar?.expanded === false || doc.querySelector?.("#sidebar.collapsed")) return false;
  const box = log.getBoundingClientRect?.(),
    width = doc.defaultView?.innerWidth ?? globalThis.innerWidth;
  return !(box && Number.isFinite(width) && (box.left >= width || box.right <= 0 || box.width === 0));
}

/**
 * The notice for a card of this user's that waits on their click, or null when none is due: the GC (whose console
 * presses cards), another user's card, a card drawn from the log, a step already announced, or a log in view.
 */
export function pendingCardNotice(message, html, { user, shown = false, isFresh = true } = {}) {
  if (!message?.id || !user || user.isGM || !isFresh || shown) return null;
  if ((message.author?.id ?? message.author) !== user.id) return null;
  // A damage card the GC has applied has nothing left for the player, whatever an earlier drawing of it still shows.
  const check = message.flags?.spycraft2;
  if (check?.checkKind === "damage" && appliedDamageEntries(check).length > 0) return null;
  const button = [...(html?.querySelectorAll?.(SELECTOR) ?? [])].find(candidate => !candidate.disabled);
  // A label that already ends in an ellipsis or a stop is not given a second one by the sentence around it.
  const label = button?.textContent?.trim().replace(/(?:…|\.{3}|\.)$/, "");
  if (!label || announced.has(`${message.id}:${label}`)) return null;
  announced.add(`${message.id}:${label}`);
  noteAnnouncedCard(message.id);
  const key = shortcutLabel("cardPrimary");
  return key
    ? loc`Your card is waiting for you: ${label}. Press ${key}, or find it in the Chat tab.`
    : loc`Your card is waiting for you: ${label}. Find it in the Chat tab.`;
}

export function installPendingCardCue() {
  Hooks.on("createChatMessage", message => fresh.add(message.id));
  Hooks.on("updateChatMessage", message => fresh.add(message.id));
  // A damage save's card and its sheet tile tell one story: the open sheet is redrawn when the card changes.
  const redrawSaveSheet = message => {
    const check = message?.flags?.spycraft2;
    if (!check?.damageSave || !check.actorUuid) return;
    try {
      const sheet = globalThis.fromUuidSync?.(check.actorUuid)?.sheet;
      if (sheet?.rendered) sheet.render();
    } catch {
      // A character that is gone has no sheet to redraw.
    }
  };
  Hooks.on("createChatMessage", redrawSaveSheet);
  Hooks.on("updateChatMessage", redrawSaveSheet);
  // After the system's own hooks have added the card's buttons.
  Hooks.on("renderChatMessageHTML", (message, html) =>
    setTimeout(() => {
      const text = pendingCardNotice(message, html, {
        user: game.user,
        shown: chatLogShown(),
        isFresh: fresh.has(message.id)
      });
      if (text) ui.notifications.info(text);
    }, 0)
  );
}
