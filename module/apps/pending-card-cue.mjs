/**
 * A card that waits on the player's own click (Roll damage, Resolve) can arrive while the chat log is hidden, as a
 * chat notification that fades in seconds. A notice then names the step and the key that presses it, so the step can
 * still be found once the card has gone from view.
 */
import { loc } from "../i18n.mjs";
import { announce } from "../announcements.mjs";
import { appliedDamageEntries } from "../rules/damage-application.mjs";
import { noteAnnouncedCard, shortcutLabel } from "./keybindings-core.mjs";

const SELECTOR = "button.sc2-primary-action[data-roll-control]";
/** Messages created or changed in this session: a card drawn again when the log loads is not news. */
const fresh = new Set();
/** The steps already announced, by message and button, so a redraw of the same card says nothing new. */
const announced = new Set();
const stepLabel = label => label?.trim().replace(/(?:…|\.{3}|\.)$/, "");

/** One catch-up notice for existing cards, including a Defense response on somebody else's attack. */
export function startupPendingCardNotice(messages, { user, primaryStep } = {}) {
  if (!user || typeof primaryStep !== "function") return null;
  const waiting = [];
  for (const [index, message] of [...messages].entries()) {
    if (!message?.id || message.visible === false) continue;
    try {
      const label = stepLabel(primaryStep(message, user));
      if (!label || announced.has(`${message.id}:${label}`)) continue;
      waiting.push({ message, label, index });
    } catch (error) {
      console.debug("Field Agent's Handbook | Could not inspect a waiting card", message.id, error);
    }
  }
  if (!waiting.length) return null;
  waiting.sort((a, b) => (b.message.timestamp ?? 0) - (a.message.timestamp ?? 0) || b.index - a.index);
  for (const { message, label } of waiting) announced.add(`${message.id}:${label}`);
  const next = waiting[0];
  noteAnnouncedCard(next.message.id);
  // Worded like the cue after a roll: the key first, when there is one.
  const key = shortcutLabel("cardPrimary");
  if (waiting.length === 1)
    return key
      ? loc`A card is waiting for you: ${next.label}. Press ${key}, or find it in the Chat tab.`
      : loc`A card is waiting for you: ${next.label}. Find it in the Chat tab.`;
  return key
    ? loc`${waiting.length} cards are waiting for you. Latest: ${next.label}. Press ${key}, or find them in the Chat tab.`
    : loc`${waiting.length} cards are waiting for you. Latest: ${next.label}. Find them in the Chat tab.`;
}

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
  // Closing a card whose work is done is housekeeping, not a step that waits on anyone.
  const open = [...(html?.querySelectorAll?.("button[data-roll-control]") ?? [])].filter(other => !other.disabled);
  if (button?.dataset?.rollControl === "finishControl" && !check?.damageSave && open.length === 1) return null;
  // A label that already ends in an ellipsis or a stop is not given a second one by the sentence around it.
  const label = stepLabel(button?.textContent);
  if (!label || announced.has(`${message.id}:${label}`)) return null;
  announced.add(`${message.id}:${label}`);
  noteAnnouncedCard(message.id);
  const key = shortcutLabel("cardPrimary");
  return key
    ? loc`Your card is waiting for you: ${label}. Press ${key}, or find it in the Chat tab.`
    : loc`Your card is waiting for you: ${label}. Find it in the Chat tab.`;
}

export function installPendingCardCue({ primaryStep, isPrimaryStepReady, onPrimaryStepReady, loadPrimaryStep } = {}) {
  const relevantMessages = () => {
    // Cards from before the running fight began are not news for it.
    const fightStart = game.combat?.started ? Number(game.combat._stats?.createdTime) || 0 : 0;
    return [...(game.messages ?? [])].filter(message => !fightStart || (message.timestamp ?? 0) >= fightStart);
  };
  let catchUpPending = false;
  const runNotice = () => {
    const text = startupPendingCardNotice(relevantMessages(), { user: game.user, primaryStep });
    if (text) {
      ui.notifications.info(text);
      announce(text);
    }
  };
  const catchUp = () => {
    if (typeof isPrimaryStepReady === "function" && !isPrimaryStepReady()) {
      const messages = relevantMessages();
      const hasSpycraftCard = messages.some(m => m?.id && m.visible !== false && m.flags?.spycraft2);
      if (!hasSpycraftCard || catchUpPending) {
        // Nothing pending at startup; do not defer a late scan that could announce newly arrived cards later.
        return;
      }
      catchUpPending = true;
      if (typeof loadPrimaryStep === "function") {
        Promise.resolve(loadPrimaryStep())
          .then(() => {
            catchUpPending = false;
            runNotice();
          })
          .catch(() => {
            catchUpPending = false;
          });
      } else if (typeof onPrimaryStepReady === "function") {
        onPrimaryStepReady(() => {
          catchUpPending = false;
          runNotice();
        });
      }
      return;
    }
    runNotice();
  };
  // After migrations and actor preparation; no chat tab or already-rendered card is required.
  Hooks.once("spycraft2.ready", catchUp);
  Hooks.on("userConnected", (user, connected) => {
    if (connected && user?.id === game.user?.id) catchUp();
  });
  Hooks.on("createChatMessage", message => fresh.add(message.id));
  Hooks.on("updateChatMessage", message => fresh.add(message.id));
  // A damage save's card and its sheet tile tell one story: the open sheet is redrawn when the card changes.
  // So does an attack card and its target's standing "Check Defense" line on the Play tab.
  const redrawSaveSheet = message => {
    const check = message?.flags?.spycraft2;
    const uuid = check?.damageSave
      ? check.actorUuid
      : check?.checkKind === "attack"
        ? check.attackContext?.targetActorUuid
        : null;
    if (!uuid) return;
    try {
      const sheet = globalThis.fromUuidSync?.(uuid)?.sheet;
      if (sheet?.rendered) sheet.render();
    } catch {
      // A character that is gone has no sheet to redraw.
    }
  };
  Hooks.on("createChatMessage", redrawSaveSheet);
  Hooks.on("updateChatMessage", redrawSaveSheet);
  Hooks.on("deleteChatMessage", redrawSaveSheet);
  // After the system's own hooks have added the card's buttons.
  Hooks.on("renderChatMessageHTML", (message, html) => {
    const user = globalThis.game?.user;
    if (!message?.id || !user || user.isGM || !fresh.has(message.id)) return;
    if ((message.author?.id ?? message.author) !== user.id) return;
    setTimeout(() => {
      const text = pendingCardNotice(message, html, {
        user: game.user,
        shown: chatLogShown(),
        isFresh: fresh.has(message.id)
      });
      if (text) {
        ui.notifications.info(text);
        announce(text);
      }
    }, 0);
  });
}
