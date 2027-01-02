/**
 * The system's keyboard shortcuts. Each one is listed under Configure Controls, where it can be changed or removed.
 * The actions that move a combat or spend GC action dice are for the GC only; a player has End my turn, Open my
 * character sheet and the next step on a card.
 */
import { askTimeoutSeconds, outgoingRequests } from "./gc-relay.mjs";
import { sortedWeapons } from "../rules/item-order.mjs";
import { actorUnableToAct } from "../rules/condition-context.mjs";
import { weaponErrorState } from "../rules/weapon-use.mjs";
import { Refusal, refuse } from "../error-notices.mjs";
import { combatStamp, END_TURN_GUARD_MS, giveUpNotice, pressEndTurn, resolveCombatant } from "./turn-guard.mjs";
import { canUse, commitHudAttack, guardActor } from "./hud-operations.mjs";
import { quickAttackOptions, skipDialog } from "./remembered-choices.mjs";
import { TACTICAL_PEEK_DEFAULT_KEY, TACTICAL_PEEK_KEYBINDING, tacticalPeekHandlers } from "./canvas-telemetry.mjs";

let cardStepHooks = { nextCardStep: null, validateTurnTransition: null, runChatAction: null };

/** Register shared card-step and turn-transition validators from `chat-controls.mjs` without creating an import cycle. */
export function registerCardStepHooks(hooks = {}) {
  cardStepHooks = { ...cardStepHooks, ...hooks };
}
import { combatantName, shownCombatantName } from "./token-labels.mjs";
import { loc, locKey } from "../i18n.mjs";
import { systemDialog } from "./dialog-theme.mjs";
import { settleChatScroll } from "./chat-follow.mjs";
import { requestOf, requestTakesKey } from "./gc/request-state.mjs";
import { appliedDamageEntries } from "../rules/damage-application.mjs";
import { rollPendingDamageSave } from "./damage-saves.mjs";
import { settlePendingDamageSave } from "./damage-settlement.mjs";
import { currentDamageSaveMessage, pendingDamageSave } from "../rules/damage-saves.mjs";
import {
  actingCombatantFor,
  triggeredReadied,
  fluidRoundSettled,
  halfActionsLeft,
  stepBackTurn
} from "./gc/combat.mjs";

/** When this client saw the current turn begin (0 when not seen): cards from before it belong to an earlier turn. */
let turnSeenAt = 0,
  turnSeenFor = "",
  roundSeenAt = 0,
  roundSeenFor = "";
globalThis.Hooks?.on?.("updateCombat", (combat, changed) => {
  if (!Object.hasOwn(changed ?? {}, "turn") && !Object.hasOwn(changed ?? {}, "round")) return;
  // Another scene's fight moving on says nothing about the cards of the one in front.
  if (globalThis.game?.combat && combat !== globalThis.game.combat) return;
  // Only a new combatant or round starts a turn: a re-sort that keeps the same combatant acting does not.
  const round = `${combat.id}:${combat.round}`;
  if (round !== roundSeenFor) {
    // The first change this client sees (after a reload or a join) is not the round's start: that is unknown, and
    // the fight's start stands in for it.
    if (roundSeenFor) roundSeenAt = Date.now();
    roundSeenFor = round;
  }
  const now = `${combat.id}:${combat.round}:${combat.combatant?.id ?? ""}`;
  if (now === turnSeenFor) return;
  turnSeenFor = now;
  turnSeenAt = Date.now();
});
/** When this client saw the last fight end: with none running, the key leaves that fight's cards alone. */
let fightEndedAt = 0;
globalThis.Hooks?.on?.("deleteCombat", () => {
  if (!globalThis.game?.combat?.started) fightEndedAt = Date.now();
});
const thisTurn = card => {
  const recorded = cardMessage(card)?.flags?.spycraft2?.rollCombat;
  const combat = globalThis.game?.combat;
  if (
    combat?.started &&
    recorded &&
    (recorded.id !== combat.id || (Number.isInteger(recorded.round) && recorded.round !== combat.round))
  )
    return false;
  const at = Number(cardMessage(card)?.timestamp) || 0;
  // Never a card from before this fight, even when this client has not seen a turn change yet (a reload).
  const fightStart = Number(globalThis.game?.combat?._stats?.createdTime) || 0;
  if (at && fightStart && at < fightStart) return false;
  return !turnSeenAt || at >= turnSeenAt - 2000;
};
/**
 * Attack cards whose Defense this client has checked, with the attack roll as it stood: the key does not open that
 * check again, unless the attack on the card has changed since.
 */
const defenseChecked = new Map();
const attackRevision = messageId =>
  JSON.stringify((globalThis.game?.messages?.get?.(messageId)?.rolls ?? []).map(roll => roll?.total ?? null));
/** Called when this client finishes a Defense check against an attack card. */
export const noteDefenseChecked = messageId => messageId && defenseChecked.set(messageId, attackRevision(messageId));
const defenseDone = messageId =>
  defenseChecked.has(messageId) && defenseChecked.get(messageId) === attackRevision(messageId);
function noPlayerStepNotice() {
  const checked = [...defenseChecked.keys()].some(id => {
    const check = globalThis.game?.messages?.get?.(id)?.flags?.spycraft2;
    return check && defenseDone(id) && !check.resolved && !check.superseded && !check.attackResolution;
  });
  return checked
    ? loc`Defense is checked. Wait for the attacker to resolve the attack.`
    : loc`No card of yours is waiting for a next step.`;
}

/** Whether a card can still be live: during a fight any card, else one posted since the last fight ended. */
const sinceFightEnded = card =>
  !!globalThis.game?.combat?.started || !fightEndedAt || (Number(cardMessage(card)?.timestamp) || 0) >= fightEndedAt;
/** Whether a card belongs to this round of the fight (with none running, any card since the last fight ended). */
const thisRound = card => {
  const at = Number(cardMessage(card)?.timestamp) || 0;
  if (!globalThis.game?.combat?.started) return !fightEndedAt || !at || at >= fightEndedAt;
  const recorded = cardMessage(card)?.flags?.spycraft2?.rollCombat;
  if (
    recorded &&
    (recorded.id !== game.combat.id || (Number.isInteger(recorded.round) && recorded.round !== game.combat.round))
  )
    return false;
  const fightStart = Number(globalThis.game.combat._stats?.createdTime) || 0;
  if (at && fightStart && at < fightStart) return false;
  return !roundSeenAt || at >= roundSeenAt - 2000;
};
/** Whether a card speaks for the combatant now acting: its token, or its actor for a card with no token. */
const actingCard = (card, acting) => {
  const speaker = cardMessage(card)?.speaker ?? {},
    tokenId = acting?.tokenId ?? acting?.token?.id;
  if (tokenId && speaker.token) return speaker.token === tokenId;
  return !!acting?.actor && speaker.actor === acting.actor.id;
};

/** GC steps the key has pressed: the same button still on screen means its card has not moved on since. */
// Kept for this browser tab, so a GC who reloads is not offered again a step they already opened and left.
const GC_STEPS_STORE = "spycraft2.gcStepsPressed";
const gcStepsPressed = (() => {
  let saved;
  try {
    saved = JSON.parse(globalThis.sessionStorage?.getItem(GC_STEPS_STORE) ?? "[]");
  } catch {
    saved = [];
  }
  const set = new Set(Array.isArray(saved) ? saved.slice(-200) : []);
  const save = () => {
    try {
      globalThis.sessionStorage?.setItem(GC_STEPS_STORE, JSON.stringify([...set].slice(-200)));
    } catch {
      // Without storage the set lasts until the page reloads.
    }
  };
  const add = set.add.bind(set),
    remove = set.delete.bind(set);
  set.add = key => {
    add(key);
    save();
    return set;
  };
  set.delete = key => {
    const had = remove(key);
    save();
    return had;
  };
  return set;
})();
/** A GC step by its card and the step's words: the same after any redraw of the card. */
const gcStepKey = button => {
  const message = cardMessage(button.closest?.("[data-message-id]") ?? button);
  return [message?.id ?? "", button.textContent?.trim() ?? ""].join("|");
};

/** A button the keyboard may press: not spent, and not a request the GC has just declined. */
// The GC's key also leaves a step that waits for a connected player's answer (their Defense) to a click.
const playerAnswerPending = button => {
  if (!globalThis.game?.user?.isGM) return false;
  const uuid = button.dataset?.playerFirstActor;
  if (!uuid) return button.dataset?.playerFirst === "true";
  const actor = globalThis.fromUuidSync?.(uuid);
  const check = cardMessage(button.closest?.("[data-message-id]"))?.flags?.spycraft2;
  if (check?.incomingDefense?.targetUuid === uuid) return false;
  return [...(globalThis.game?.users ?? [])].some(
    user => user.active && !user.isGM && actor?.testUserPermission?.(user, "OWNER")
  );
};
const playerDamageRoll = button => {
  if (!globalThis.game?.user?.isGM || ![button.dataset?.rollKey, button.dataset?.rollControl].includes("rollDamage"))
    return false;
  const author = cardMessage(button.closest?.("[data-message-id]"))?.author;
  return !!author && !author.isGM;
};
const pressable = button =>
  !button.disabled &&
  button.dataset?.gcDeclined !== "true" &&
  !playerAnswerPending(button) &&
  !playerDamageRoll(button) &&
  // A GC step the key pressed once and the GC let be (a declined critical miss) is left for a click, on every path.
  !gcStepsPressed.has(gcStepKey(button));

function clickShortcut(button, event = null) {
  if (globalThis.game?.user?.isGM && button.dataset?.gcStep === "true") gcStepsPressed.add(gcStepKey(button));
  if (
    event &&
    (event.shiftKey || event.altKey) &&
    typeof button.dispatchEvent === "function" &&
    globalThis.MouseEvent
  ) {
    button.dispatchEvent(
      new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        shiftKey: Boolean(event.shiftKey),
        altKey: Boolean(event.altKey)
      })
    );
    return;
  }
  button.click();
}

/** The newest chat card on screen that holds a button matching the selector, and that button. */
export function newestCardButton(root, selector, keep = () => true) {
  const cards = [...(root?.querySelectorAll?.("[data-message-id]") ?? [])].filter(keep);
  for (const card of cards.reverse()) {
    const button = [...card.querySelectorAll(selector)].find(pressable);
    if (button) return button;
    // The card's lead was a GC step the key opened and the GC let be (an unpaid threat): Roll damage takes the key,
    // so the card does not stall with no step.
    const passed = [...card.querySelectorAll(selector)].find(
      b => b.dataset?.gcStep === "true" && !b.disabled && gcStepsPressed.has(gcStepKey(b))
    );
    if (passed) {
      // Roll damage only: it asks before giving the threat up, where another control (a paid decline) would not.
      const next = [...card.querySelectorAll('button[data-roll-key="rollDamage"]')].find(pressable);
      if (next) return next;
    }
  }
  return null;
}

/** Every place a chat log is drawn: the sidebar and any popped-out or detached chat window. */
const chatRoots = () => {
  const roots = new Set();
  const add = el => {
    if (el && el.isConnected !== false) roots.add(el);
  };
  add(globalThis.ui?.chat?.element);
  add(globalThis.document?.querySelector?.("#chat"));
  add(globalThis.ui?.chat?.popout?.element);
  for (const app of globalThis.foundry?.applications?.instances?.values?.() ?? []) {
    const el = app?.element;
    if (el && (app.id === "chat-popout" || el.id === "chat-popout" || el.querySelector?.("#chat-log, .chat-log")))
      add(el);
  }
  return roots.size ? [...roots] : globalThis.document ? [globalThis.document] : [];
};
const cardMessage = card => globalThis.game?.messages?.get?.(card?.dataset?.messageId);
/** Read both views as one timeline. A duplicate view never changes a card's place in the queue. */
function chatCards() {
  const cards = chatRoots().flatMap(root => [...(root?.querySelectorAll?.("[data-message-id]") ?? [])]);
  return [...new Map(cards.map(card => [card.dataset.messageId, card])).values()].sort(
    (a, b) => (Number(cardMessage(a)?.timestamp) || 0) - (Number(cardMessage(b)?.timestamp) || 0)
  );
}
const newestChatButton = (selector, keep) => newestCardButton({ querySelectorAll: chatCards }, selector, keep);
/** A burst's already rolled hits are applied in shot order before its attack rolls another hit. */
function damageButtons(selector, keep = () => true) {
  const cards = chatCards()
    .filter(card => {
      const check = cardMessage(card)?.flags?.spycraft2;
      return (
        check?.checkKind === "damage" &&
        !check.resolved &&
        !check.superseded &&
        appliedDamageEntries(check).length === 0 &&
        keep(card)
      );
    })
    .reverse();
  const source = card => cardMessage(card)?.flags?.spycraft2?.sourceAttack;
  const groups = new Map();
  for (const card of cards) {
    const key = source(card)?.uuid ?? card.dataset.messageId;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(card);
  }
  return [...groups.values()].flatMap(group =>
    group
      .sort((a, b) => (source(a)?.hitIndex ?? 0) - (source(b)?.hitIndex ?? 0))
      .flatMap(card => [...card.querySelectorAll(selector)].filter(pressable))
  );
}

/** A mob's cards keep attack order, including each member's rolled damage, after redraw or reload. */
function mobNextStep(selector) {
  const combat = globalThis.game?.combat,
    batch = combat?.flags?.spycraft2?.mobAttack;
  if (
    !game.user?.isGM ||
    !combat?.started ||
    !batch ||
    batch.round !== combat.round ||
    !batch.members?.includes(actingCombatantFor(combat)?.id)
  )
    return null;
  const timeline = chatCards();
  for (const id of batch.cards ?? []) {
    const message = game.messages?.get?.(id),
      check = message?.flags?.spycraft2;
    if (!check || check.superseded) continue;
    const damage = timeline
      .filter(card => {
        const c = cardMessage(card)?.flags?.spycraft2;
        return (
          c?.sourceAttack?.uuid === message.uuid && !c.resolved && !c.superseded && !appliedDamageEntries(c).length
        );
      })
      .sort(
        (a, b) =>
          (cardMessage(a).flags.spycraft2.sourceAttack.hitIndex ?? 0) -
          (cardMessage(b).flags.spycraft2.sourceAttack.hitIndex ?? 0)
      );
    for (const card of damage) {
      const button = [...card.querySelectorAll(selector)].find(pressable);
      if (button) return { button };
    }
    const card = timeline.find(card => card.dataset.messageId === id);
    if (!card) continue;
    if (!check.attackResolution && !check.resolved && [...card.querySelectorAll("button")].some(playerAnswerPending))
      return { waiting: true };
    const button = newestCardButton({ querySelectorAll: () => [card] }, selector);
    if (button && !(button.dataset?.gcOptional === "true" && check.attackResolution?.hit === false)) return { button };
  }
  return null;
}
/** The button's own words and the card's speaker, for the notice that says what was pressed. */
function describePress(button) {
  const id = button.closest?.("[data-message-id]")?.dataset.messageId,
    message = globalThis.game?.messages?.get?.(id),
    alias = message?.speaker?.alias ?? message?.alias,
    who = alias ? loc`${alias}’s card` : loc`the newest card`;
  return { label: button.textContent?.trim() || loc`its next step`, who };
}

/**
 * Press the matching button on the newest chat card that has one, and say which card it was.
 * Returns whether a button was pressed.
 */
export function pressNewestCard(
  selector,
  { notify = false, mineOnly = false, playersOnly = false, quietMiss = false, since = 0, event = null } = {}
) {
  const authorOf = card => globalThis.game?.messages?.get?.(card.dataset?.messageId)?.author;
  const mine = card => (authorOf(card)?.id ?? authorOf(card)) === game.user?.id;
  // A card a player posted: what a player waits on the GC for.
  const players = card => !!authorOf(card)?.id && !authorOf(card).isGM;
  const recent = card => !since || (Number(cardMessage(card)?.timestamp) || 0) >= since;
  const button = newestChatButton(
    selector,
    card => recent(card) && (mineOnly ? mine(card) : playersOnly ? players(card) : true)
  );
  if (!button) {
    if (notify && !quietMiss) ui.notifications.info(loc`No chat card is waiting for a next step.`);
    return false;
  }
  return invokeGuardedCardButton(button, event, () => {
    if (notify) {
      const { label, who } = describePress(button);
      ui.notifications.info(loc`Pressed “${label}” on ${who}.`);
    }
    showPressed(button);
  });
}

/** Invoke the guarded `nextCardStep().run` when a matching structured step exists, else fall back to DOM click. */
function invokeGuardedCardButton(button, event, announcePress = null) {
  const card = button?.closest?.("[data-message-id]");
  const message = card ? cardMessage(card) : null;
  if (message && typeof cardStepHooks.nextCardStep === "function") {
    const expectedRevision = button.dataset?.expectedRevision ? Number(button.dataset.expectedRevision) : undefined;
    const step = cardStepHooks.nextCardStep(message, {
      user: globalThis.game?.user,
      expectedRevision: Number.isSafeInteger(expectedRevision) ? expectedRevision : undefined
    });
    const controlId = button.dataset?.rollKey || button.dataset?.rollControl || "";
    if (step?.permission === "waiting-owner") {
      ui.notifications.info(step.reason);
      return true;
    }
    if (step?.permission === "blocked" && (step.operation === "stale" || (controlId && step.controlId === controlId))) {
      ui.notifications.warn(step.reason);
      return true;
    }
    if (
      step?.permission === "allowed" &&
      typeof step.run === "function" &&
      (!controlId || step.controlId === controlId)
    ) {
      announcePress?.();
      if (globalThis.game?.user?.isGM && button.dataset?.gcStep === "true") gcStepsPressed.add(gcStepKey(button));
      const exec = () => step.run(event);
      const result =
        typeof cardStepHooks.runChatAction === "function" ? cardStepHooks.runChatAction(button, exec) : exec();
      Promise.resolve(result).catch(() => {});
      return true;
    }
  }
  announcePress?.();
  clickShortcut(button, event);
  return true;
}

/** The oldest request card still waiting on the GC: its leading Allow is pressed, or its first button focused. */
function pressWaitingRequest({ includeDamage = true } = {}) {
  const waiting = card => {
    const message = globalThis.game?.messages?.get?.(card.dataset?.messageId),
      flags = message?.flags?.spycraft2;
    // A request past its answer time has lapsed, even when its card was not yet marked (a reload lost the timer).
    const at = Number(message?.timestamp) || 0;
    const lapsed = at > 1e12 && Date.now() - at > (askTimeoutSeconds() + 10) * 1000;
    return !!flags?.relayAsk && !flags.relayAnswered && !lapsed;
  };
  // Both chat views are read together, the oldest request first: a popped-out log does not jump the queue.
  const stamp = card => Number(globalThis.game?.messages?.get?.(card.dataset?.messageId)?.timestamp) || 0;
  const asked = chatCards()
    .filter(waiting)
    .sort((a, b) => stamp(a) - stamp(b));
  {
    for (const card of asked) {
      const buttons = [...card.querySelectorAll(".roll-controls button")].filter(pressable);
      if (!buttons.length) continue;
      const lead = buttons.find(button => button.classList.contains("sc2-primary-action"));
      // The ruling is made on the card: the chat log comes forward so the keyboard lands where it can be seen.
      if (!lead) {
        if (globalThis.ui?.sidebar?.expanded === false) globalThis.ui.sidebar.toggleExpanded?.(true);
        globalThis.ui?.sidebar?.changeTab?.("chat", "primary");
      }
      showPressed(buttons[0]);
      if (lead) {
        // The notice says what was allowed, in the request's own words, so a ruling made by key is not a blind one.
        const question = (card.querySelector(".relay-ask p")?.textContent ?? "").trim().slice(0, 110);
        ui.notifications.info(
          question
            ? loc`Pressed “${lead.textContent.trim()}” on the oldest waiting request: ${question}`
            : loc`Pressed “${lead.textContent.trim()}” on the oldest waiting request.`
        );
        clickShortcut(lead);
      } else {
        ui.notifications.info(loc`This request needs your ruling: Allow or Decline.`);
        buttons[0].focus({ preventScroll: true });
        // A tab that has only just come forward takes focus a moment later.
        const btnDoc = buttons[0].ownerDocument ?? globalThis.document;
        (btnDoc?.defaultView?.setTimeout ?? setTimeout)(() => {
          // Only when the chat's activation lost the focus: a GC who has moved on to Decline keeps it there.
          const now = btnDoc?.activeElement;
          if (!now || now === btnDoc?.body) buttons[0].focus?.({ preventScroll: true });
        }, 120);
      }
      return true;
    }
  }
  if (!includeDamage) return false;
  // Damage a player rolled and could not apply (no GC was there to ask) waits on the GC as well: the oldest first.
  // A player's attack card is theirs to resolve and is never pressed from here.
  const unapplied = card => {
    const message = globalThis.game?.messages?.get?.(card.dataset?.messageId),
      flags = message?.flags?.spycraft2;
    return (
      !!message?.author?.id &&
      !message.author.isGM &&
      // A connected player applies their own card, or asks: only one whose player has gone waits on the GC here.
      message.author.active !== true &&
      flags?.checkKind === "damage" &&
      !flags.resolved &&
      appliedDamageEntries(flags).length === 0
    );
  };
  for (const card of chatCards().filter(unapplied)) {
    // Pressed once and left (the GC closed its dialog): the next press moves on to the turn's own steps.
    const step = [...card.querySelectorAll("button.sc2-primary-action[data-roll-control]")].find(
      button => pressable(button) && !gcStepsPressed.has(gcStepKey(button))
    );
    if (!step) continue;
    gcStepsPressed.add(gcStepKey(step));
    const { label, who } = describePress(step);
    ui.notifications.info(loc`Pressed “${label}” on ${who}.`);
    showPressed(step);
    clickShortcut(step);
    return true;
  }
  return false;
}

/** Bring the pressed card into view and mark it for a moment, so a GC sees which card a key or button acted on. */
function showPressed(button) {
  const card = button.closest?.("[data-message-id]");
  if (!card) return;
  const doc = card.ownerDocument ?? globalThis.document;
  if (
    doc === globalThis.document &&
    globalThis.ui?.sidebar?.expanded === false &&
    !globalThis.ui?.chat?.popout?.element?.contains?.(card)
  ) {
    globalThis.ui.sidebar.toggleExpanded?.(true);
    globalThis.ui.sidebar.changeTab?.("chat", "primary");
  }
  settleChatScroll(card, { block: "nearest" });
  card.classList?.add("sc2-pressed");
  (doc?.defaultView?.setTimeout ?? setTimeout)(() => card.classList?.remove("sc2-pressed"), 1500);
}

/**
 * Alt+Enter: during a fight, the acting combatant's newest card when it has a next step, else this user's own newest
 * card that has one; outside a fight, the newest card in the log. The console's "Next step on this combatant's card" uses the first half alone.
 */
/** The card the newest "your card is waiting" notice named: the key it advertises presses that card. */
let lastAnnounced = null;
export function noteAnnouncedCard(id) {
  lastAnnounced = { id, at: Date.now() };
}
const announcedCard = (within = 60000) =>
  lastAnnounced && Date.now() - lastAnnounced.at < within ? lastAnnounced.id : null;

/** An open dialog this user still has to answer: a next step is not pressed under it, which would open a second copy. */
export function openDialog(event = null) {
  const DialogV2 = globalThis.foundry?.applications?.api?.DialogV2;
  if (!DialogV2) return null;
  const open = [...(globalThis.foundry.applications.instances?.values?.() ?? [])].filter(
    app =>
      app instanceof DialogV2 &&
      app.rendered &&
      !(app.constructor.RENDER_STATES?.CLOSING !== undefined && app.state === app.constructor.RENDER_STATES.CLOSING) &&
      !app.element?.classList?.contains("sc2-outcome-dialog") &&
      !app.element?.classList?.contains("closing")
  );
  if (!open.length) return null;
  // 1. Dialog directly containing the event target.
  if (event?.target) {
    const direct = open.find(app => app.element?.contains?.(event.target));
    if (direct) return direct;
  }
  // 2. Dialog whose owning document actually holds OS/browser focus and whose activeElement is inside it.
  const focused = open.find(app => {
    const doc = app.element?.ownerDocument;
    return doc?.hasFocus?.() === true && app.element?.contains?.(doc.activeElement);
  });
  if (focused) return focused;
  // 3. Topmost by z-index, preferring dialogs in the event's own document.
  const eventDoc = event?.target?.ownerDocument ?? null;
  const byZ = list =>
    [...list].sort((a, b) => (Number(b.position?.zIndex) || 0) - (Number(a.position?.zIndex) || 0))[0];
  if (eventDoc) {
    const sameDoc = open.filter(app => app.element?.ownerDocument === eventDoc);
    if (sameDoc.length) return byZ(sameDoc);
  }
  return byZ(open) ?? null;
}

export function pressNextStep(selector, { event } = {}) {
  // Never hijack Shift+Enter when focus is on a roll control, skill chip, open skill menu, or micro-popover.
  const activeEl = event?.target ?? globalThis.document?.activeElement;
  if (
    activeEl?.closest?.(
      '.sc2-skill-menu, .sc2-skill-micro, .sc2-roll, .sc2-stat-action, [data-action="rollSkill"], [data-action="openSkillMenu"], [popover]:popover-open'
    )
  ) {
    return false;
  }
  const waiting = openDialog(event);
  if (waiting) {
    // An Enter aimed at a dialog is its own answer, including while its close animation begins.
    if (event && waiting.element?.contains?.(event.target)) return false;
    waiting.bringToFront?.();
    // Focus already in the dialog stays where it is; otherwise its first field takes it.
    const waitDoc = waiting.element?.ownerDocument ?? globalThis.document;
    if (!waiting.element?.contains?.(waitDoc?.activeElement))
      waiting.element
        ?.querySelector?.("input:not([disabled]), select:not([disabled]), textarea:not([disabled])")
        ?.focus?.();
    ui.notifications.info(loc`Finish or close the open dialog first.`);
    return true;
  }
  // Requests and results awaiting the GC must not be hidden by the NPC currently taking its turn.
  if (globalThis.game?.user?.isGM && pressWaitingRequest({ includeDamage: false })) return true;
  // So does a step only the GC can take on any card (a cover review, an opponent-paid critical miss): it holds up a
  // player's attack until the GC takes it.
  if (globalThis.game?.user?.isGM) {
    // Only on the newest card with a step, or a card of the combatant now acting: a step the GC passed over on an
    // older card (an optional critical miss) does not take the key from the turn in hand.
    const newest = chatCards()
      .reverse()
      .find(card => [...(card.querySelectorAll?.("button[data-roll-control]") ?? [])].some(pressable));
    const actingNow = globalThis.game?.combat?.started ? game.combat.combatant : null;
    // The acting token's own cards from this turn: another token of the same NPC, or an earlier round, waits.
    const actingNewest = actingNow
      ? chatCards()
          .filter(card => actingCard(card, actingNow) && thisTurn(card))
          .at(-1)
      : null;
    const current = card => (actingNow ? card === actingNewest : card === newest);
    // A GC step pressed once whose card has not changed since (the dialog closed with nothing done, a refusal) is
    // passed over: it stays on the card for a click, and the key moves on to the turn's own steps.
    // On an NPC's turn only its own card counts: an earlier NPC's unanswered step does not take the key from it.
    const npcTurn = !!actingNow && !actingNow.actor?.hasPlayerOwner;
    // A player's card keeps its place: a step only the GC can take there holds up that player.
    const otherNpcCard = card => {
      const speaker = globalThis.game?.actors?.get?.(cardMessage(card)?.speaker?.actor);
      return !!speaker && !speaker.hasPlayerOwner;
    };
    const required = chatCards()
      .filter(card => thisRound(card) && (!npcTurn || !actingNewest || card === actingNewest || !otherNpcCard(card)))
      .flatMap(card =>
        [...card.querySelectorAll("button[data-gc-step]:not([disabled])")].filter(
          button => button.dataset?.gcOptional !== "true" && pressable(button)
        )
      )[0];
    const mob = mobNextStep(selector);
    const gcStep =
      required ??
      (mob
        ? mob.button?.dataset?.gcStep === "true"
          ? mob.button
          : null
        : newestChatButton(
            "button[data-gc-step]:not([disabled])",
            card =>
              current(card) &&
              ![...(card.querySelectorAll?.("button[data-gc-step]") ?? [])].some(b => gcStepsPressed.has(gcStepKey(b)))
          ));
    if (gcStep) {
      gcStepsPressed.add(gcStepKey(gcStep));
      const { label, who } = describePress(gcStep);
      ui.notifications.info(loc`Pressed “${label}” on ${who}.`);
      showPressed(gcStep);
      clickShortcut(gcStep, event);
      return true;
    }
  }
  // A player with steps waiting on two or more of their agents chooses which to take: no card is pressed, and no
  // save rolled, for an agent they did not mean (docs/design/player-experience.md §6.3).
  // A request of theirs already with the GC is waited for first, as for a single agent.
  if (!globalThis.game?.user?.isGM && outgoingRequests() === 0) {
    const steps = agentSteps(selector);
    if (steps.length >= 2) {
      chooseAgentStep(selector, steps, { event }).catch(error => ui.notifications.warn(error.message));
      return true;
    }
  }
  // A player just told "Your card is waiting" gets that card pressed.
  const announced = globalThis.game?.user?.isGM ? null : announcedCard();
  const pressAnnounced = () => {
    if (!announced) return false;
    // A Defense this client already checked is not opened again, even when it is the card announced.
    const button = newestChatButton(
      selector,
      card => card.dataset?.messageId === announced && !defenseDone(card.dataset.messageId) && sinceFightEnded(card)
    );
    if (button) {
      showPressed(button);
      clickShortcut(button, event);
      return true;
    }
    // The announced card is not drawn (the log was cleared or scrolled away): say so rather than press another card.
    // A card that is drawn but has no next step left is done: the announcement is dropped and the usual order runs.
    const announcedMessage = globalThis.game?.messages?.get?.(announced);
    const drawn = chatRoots().some(root =>
      root.querySelector?.(`[data-message-id="${CSS.escape(String(announced))}"]`)
    );
    if (drawn) lastAnnounced = null;
    else if (announcedMessage) {
      ui.notifications.info(loc`Your waiting card is not shown in the chat log. Open the chat log and scroll to it.`);
      return true;
    }
    return false;
  };
  const acting = globalThis.game?.combat?.started ? game.combat.combatant : null;
  if (mobNextStep(selector)?.waiting) {
    ui.notifications.info(loc`Waiting for the target's player to check Defense on the mob's next attack card.`);
    return true;
  }
  if (globalThis.game?.user?.isGM && acting) {
    const card = chatCards()
      .filter(card => actingCard(card, acting) && thisTurn(card))
      .at(-1);
    if ([...(card?.querySelectorAll?.("button") ?? [])].some(playerAnswerPending)) {
      ui.notifications.info(
        loc`Waiting for the target's player to check Defense. Click Resolve on the card to settle it without them.`
      );
      return true;
    }
  }
  const ownTurn = !globalThis.game?.user?.isGM && !!acting?.actor?.isOwner;
  // A save a damage report asks for waits on nobody's turn: the newest one this user can roll goes first.
  const owedSave = card => {
    const check = globalThis.game?.messages?.get?.(card.dataset?.messageId)?.flags?.spycraft2;
    if (check?.coverFire && !check.coverFire.saveResolved)
      return globalThis.fromUuidSync?.(check.coverFire.targetUuid)?.isOwner === true;
    // A damage save already rolled waits to be settled: that step counts as well.
    const settle = !!check?.damageSave && !check.resolved && !check.superseded;
    if (!settle && (!check?.pendingSave || check.pendingSave.rolled)) return false;
    return !!(check.actorUuid && globalThis.fromUuidSync?.(check.actorUuid)?.isOwner);
  };
  // So does a Defense check this user's character owes an attack: the card is found whoever's turn it is, with no
  // need for a fresh notice (a reconnect loses it).
  // An attack from an earlier round still open (its review was left) is not this round's Defense, and the step the
  // newest notice named comes before it.
  const saveButton = newestChatButton(selector, owedSave);
  if (!saveButton && pressAnnounced()) return true;
  const defenseButton = saveButton
    ? null
    : newestChatButton(
        'button.sc2-primary-action[data-roll-control="targetSendDefense"], button.sc2-primary-action[data-roll-control="targetCheckDefense"]',
        card => thisRound(card) && !defenseDone(card.dataset?.messageId)
      );
  if (defenseButton) {
    const { label, who } = describePress(defenseButton);
    ui.notifications.info(loc`Pressed “${label}” on ${who}.`);
    showPressed(defenseButton);
    clickShortcut(defenseButton, event);
    return true;
  }
  if (saveButton) {
    const { label, who } = describePress(saveButton);
    ui.notifications.info(loc`Pressed “${label}” on ${who}.`);
    showPressed(saveButton);
    clickShortcut(saveButton, event);
    return true;
  }
  // A stress or subdual save not yet rolled has no card: it waits on the player's own sheet, so roll it from there.
  const agents = globalThis.game?.user?.isGM
    ? [...(game.actors ?? [])].filter(
        actor =>
          actor.type === "agent" &&
          ![...(game.users ?? [])].some(user => user.active && !user.isGM && actor.testUserPermission?.(user, "OWNER"))
      )
    : [...(game.actors ?? [])].filter(actor => playsAgent(actor));
  for (const mine of agents.filter(actor => actor?.type === "agent" && actor.isOwner)) {
    // A save whose card cannot be read needs a look by hand: the usual order carries on and nothing is rolled anew.
    let unrolled,
      finished = false;
    try {
      const record = pendingDamageSave(mine, undefined, { allowSettling: true });
      const card = record ? currentDamageSaveMessage(mine, record, game.messages ?? []) : null;
      unrolled = !!record && !card;
      // A secret save is the GC's to apply: it is no step of the player's.
      finished = card?.flags?.spycraft2?.resolved === true && !card.blind;
    } catch {
      unrolled = false;
    }
    // Finished in chat: applying its result is the sheet's step, and the next one.
    if (finished) {
      ui.notifications.info(loc`Applying the finished save on ${mine.name}'s sheet.`);
      Promise.resolve(settlePendingDamageSave(mine)).catch(error => ui.notifications.warn(error.message));
      return true;
    }
    if (unrolled) {
      ui.notifications.info(loc`Opening the save waiting on ${mine.name}'s sheet.`);
      Promise.resolve(rollPendingDamageSave(mine)).catch(error => ui.notifications.warn(error.message));
      return true;
    }
  }
  // A check the GC asked one of this player's agents for is theirs to roll, whoever's turn it is.
  if (!globalThis.game?.user?.isGM) {
    const asked = newestChatButton(
      'button[data-roll-control="answerCheckRequest"]',
      card => sinceFightEnded(card) && requestTakesKey(cardMessage(card))
    );
    if (asked) {
      ui.notifications.info(loc`Pressed “${asked.textContent.trim()}” on the GC's check request.`);
      showPressed(asked);
      clickShortcut(asked);
      return true;
    }
  }
  // A connected player presses their own card: the GC's key leaves it to them, and takes it only on a second press.
  const theirs = card => {
    const author = globalThis.game?.messages?.get?.(card.dataset?.messageId)?.author;
    // A step only the GC can take (a cover review) is the GC's whoever wrote the card.
    if ([...(card.querySelectorAll?.("button[data-gc-step]:not([disabled])") ?? [])].some(pressable)) return false;
    return !!globalThis.game?.user?.isGM && !!author && !author.isGM && author.active === true;
  };
  // The step the newest notice named comes before older damage cards still on the log.
  if (pressAnnounced()) return true;
  // A player's request is with the GC: an older card is not pressed while they wait on that answer.
  if (!globalThis.game?.user?.isGM && outgoingRequests() > 0) {
    ui.notifications.info(loc`Waiting for the GC to answer your request.`);
    return true;
  }
  // In a fight only this round's damage goes first: an older card left unapplied waits behind the acting card.
  const damage =
    mobNextStep(selector)?.button ??
    damageButtons(
      selector,
      card =>
        !theirs(card) &&
        thisRound(card) &&
        (globalThis.game?.user?.isGM || (cardMessage(card)?.author?.id ?? cardMessage(card)?.author) === game.user?.id)
    )[0];
  if (damage) {
    return invokeGuardedCardButton(damage, event, () => {
      const { label, who } = describePress(damage);
      ui.notifications.info(loc`Pressed “${label}” on ${who}.`);
      showPressed(damage);
    });
  }
  if (pressAnnounced()) return true;
  if (ownTurn && pressActorCard(acting, selector, { quiet: true, event })) return true;
  if (acting && !ownTurn && pressActorCard(acting, selector, { quiet: true, keep: card => !theirs(card), event }))
    return true;
  // Outside a fight a request put to the GC still comes first.
  if (!acting && globalThis.game?.user?.isGM && pressWaitingRequest()) return true;
  if (!acting) {
    if (pressNewestCard(selector, { notify: true, quietMiss: true, since: fightEndedAt, event })) return true;
    ui.notifications.info(game.user?.isGM ? loc`No chat card is waiting for a next step.` : noPlayerStepNotice());
    return true;
  }
  // During a fight the acting combatant has nothing waiting: say so first, so another NPC's card is never pressed by
  // surprise. A second press within twelve seconds takes this user's own newest card.
  // A player has only their own cards to press, so nothing can surprise them: their newest waiting card goes at once.
  if (!globalThis.game?.user?.isGM) {
    // A request of theirs is with the GC: the card waits on that answer, not on a choice, and focus stays put.
    if (outgoingRequests() > 0) {
      ui.notifications.info(loc`Waiting for the GC to answer your request.`);
      return true;
    }
    if (!pressNewestCard(selector, { notify: true, mineOnly: true, quietMiss: true, event })) {
      // A card of theirs with buttons but no single next step (a threat: ask for the critical, or roll damage and give
      // it up) is a choice, not nothing: the keyboard is put on it.
      const choice = newestChatButton(
        "button[data-roll-control]",
        card => (cardMessage(card)?.author?.id ?? cardMessage(card)?.author) === game.user?.id
      );
      if (choice) {
        const { who } = describePress(choice);
        showPressed(choice);
        choice.focus?.();
        ui.notifications.info(loc`${who} needs a choice rather than one next step: pick a button on it.`);
      } else ui.notifications.info(noPlayerStepNotice());
    }
    return true;
  }
  // The acting combatant's attack waits for a connected player's Defense: the key stops there and says so, rather
  // than going on to some other card.
  const actingActorId = acting.actor?.id;
  const fightStart = Number(game.combat?._stats?.createdTime) || 0;
  // The acting token's own cards: another token of the same actor has its own attacks.
  const actingTokenId = acting.tokenId ?? acting.token?.id;
  const actingSpeaker = speaker =>
    !!speaker &&
    ((actingTokenId && speaker.token === actingTokenId) || (!speaker.token && speaker.actor === actingActorId));
  // Read straight from the cards: a player-first button is never pressable for the GC, so the pressable lookup misses it.
  // Only the acting token's newest card in this fight counts: an older attack left open does not hold up a fresh one.
  const actingCards = chatRoots()
    .flatMap(root => [...(root.querySelectorAll?.("[data-message-id]") ?? [])])
    .filter(
      card =>
        actingSpeaker(cardMessage(card)?.speaker) &&
        (Number(cardMessage(card)?.timestamp) || 0) >= fightStart &&
        // A receipt posted after the attack (a boost, a Count change) is a record, not the attack.
        !["countShiftReceipt", "boostReceipt", "aimReceipt", "postureNote", "tableAgreement", "saveApplied"].some(
          key => cardMessage(card)?.flags?.spycraft2?.[key]
        )
    )
    .sort((a, b) => (Number(cardMessage(a)?.timestamp) || 0) - (Number(cardMessage(b)?.timestamp) || 0));
  const newestActing = actingCards.at(-1);
  const waitsForPlayer = [...(newestActing?.querySelectorAll?.("button") ?? [])].some(playerAnswerPending);
  if (waitsForPlayer) {
    ui.notifications.info(
      loc`Waiting for the target's player to check Defense. Click Resolve on the card to settle it without them.`
    );
    return true;
  }
  // The GC's off-turn NPC and mob cards belong to the same workflow and need no takeover confirmation; a card from
  // before this fight began is not part of it.
  if (pressNewestCard(selector, { notify: true, mineOnly: true, quietMiss: true, since: fightStart })) return true;
  // A request a player has put to the GC goes at once too, the oldest first: Allow when it leads, else the keyboard
  // lands on the card for the GC to choose. A player's own card is never pressed for them from here.
  if (pressWaitingRequest()) return true;
  const key = `${game.combat.id}:${acting.id}:${game.combat.round}`;
  if (fallbackArmed?.key !== key || Date.now() - fallbackArmed.at > FALLBACK_CONFIRM_MS) {
    fallbackArmed = { key, at: Date.now() };
    fallbackArmed.notice = ui.notifications.info(
      pressActorCard(acting, selector, { quiet: true, keep: theirs, dry: true })
        ? loc`${acting.name}'s card is their player's to press. Press again within 12 seconds to press it for them.`
        : loc`No card of ${acting.name} is waiting for a next step. Press again within 12 seconds for your own newest card.`
    );
    return true;
  }
  try {
    if (fallbackArmed.notice) ui.notifications?.remove?.(fallbackArmed.notice);
  } catch {
    // Already gone.
  }
  fallbackArmed = null;
  if (pressActorCard(acting, selector, { quiet: true })) return true;
  // The GC settles players' cards too: with none of the GC's own waiting, the newest waiting card of anyone's.
  if (globalThis.game?.user?.isGM)
    return (
      pressNewestCard(selector, { notify: true, mineOnly: true, quietMiss: true }) ||
      pressNewestCard(selector, { notify: true })
    );
  return pressNewestCard(selector, { notify: true, mineOnly: true });
}
const FALLBACK_CONFIRM_MS = 12000;
let fallbackArmed = null;

/** Cards that record something done (a boost, a Count change) and are never a step themselves. */
const RECEIPT_FLAGS = [
  "countShiftReceipt",
  "boostReceipt",
  "aimReceipt",
  "postureNote",
  "tableAgreement",
  "saveApplied"
];

/**
 * Whether this player is the one playing an agent they own, for the shortcut's sake: their assigned character, or an
 * agent no other connected player owns. Owner on a teammate's agent, held to cover for them when they are away, never
 * has the key roll or choose for that agent while the teammate is at the table.
 */
export function playsAgent(actor, user = globalThis.game?.user, users = Array.from(globalThis.game?.users ?? [])) {
  if (actor?.type !== "agent" || actor.isOwner !== true) return false;
  const assigned = user?.character;
  if (assigned && (assigned === actor || (!!assigned.uuid && assigned.uuid === actor.uuid))) return true;
  return !users.some(
    other => other?.active && !other.isGM && other.id !== user?.id && actor.testUserPermission?.(other, "OWNER")
  );
}

/**
 * The one step waiting on each agent this player owns, in the order the key takes them for a single agent: a save, a
 * Defense check, a check the GC asked for, then the agent's own newest card. An agent with nothing waiting is left
 * out. Agents are found among the world's actors and on the cards themselves, so an unlinked token's agent counts.
 * @returns {{actor: object, actorUuid: string, kind: string, label: string, messageId: string|null,
 *            button: HTMLElement|null}[]}
 */
export function agentSteps(
  selector,
  { user = globalThis.game?.user, actors = [...(globalThis.game?.actors ?? [])], cards = chatCards() } = {}
) {
  if (!user || user.isGM) return [];
  const owned = new Map();
  const add = actor => {
    if (actor?.uuid && playsAgent(actor, user)) owned.set(actor.uuid, actor);
  };
  const resolve = uuid => {
    try {
      return uuid ? globalThis.fromUuidSync?.(uuid) : null;
    } catch {
      return null;
    }
  };
  actors.forEach(add);
  const facts = cards
    .map(card => ({ card, message: cardMessage(card) }))
    .filter(({ message }) => !!message)
    .map(({ card, message }) => ({ card, message, check: message.flags?.spycraft2 ?? {} }))
    .reverse();
  for (const { message, check } of facts)
    for (const uuid of [
      check.actorUuid,
      check.attackContext?.targetActorUuid,
      check.coverFire?.targetUuid,
      ...(requestOf(message)?.actorUuids ?? [])
    ])
      if (uuid && uuid !== "GC" && !owned.has(uuid)) add(resolve(uuid));
  const first = (card, pick, keep = () => true) =>
    [...(card.querySelectorAll?.(pick) ?? [])].find(button => keep(button) && pressable(button)) ?? null;
  const authorId = message => message.author?.id ?? message.author;
  const fighting = !!globalThis.game?.combat?.started;
  const steps = [];
  for (const [uuid, actor] of owned) {
    let step = null;
    const onCard = (kind, button, message) => ({
      kind,
      button,
      messageId: message.id,
      // Which control this is: a card's main step can change while the chooser is open.
      control: `${button.dataset?.rollControl ?? ""}:${button.dataset?.rollKey ?? ""}`,
      label: button.textContent.trim()
    });
    for (const { card, message, check } of facts) {
      const owes =
        (check.coverFire && !check.coverFire.saveResolved && check.coverFire.targetUuid === uuid) ||
        (check.actorUuid === uuid &&
          ((!!check.damageSave && !check.resolved && !check.superseded) ||
            (!!check.pendingSave && !check.pendingSave.rolled)));
      const button = owes ? first(card, selector) : null;
      if (button) {
        step = onCard("save", button, message);
        break;
      }
    }
    // A save not yet rolled has no card: it waits on the agent's own sheet.
    if (!step)
      try {
        const record = pendingDamageSave(actor, undefined, { allowSettling: true });
        const card = record ? currentDamageSaveMessage(actor, record, globalThis.game?.messages ?? []) : null;
        if (record && !card)
          step = { kind: "sheetSave", button: null, messageId: null, label: loc`Roll the save waiting on the sheet` };
        else if (card?.flags?.spycraft2?.resolved === true && !card.blind)
          step = { kind: "sheetSettle", button: null, messageId: card.id, label: loc`Apply the finished save` };
      } catch {
        // A save whose card cannot be read needs a look by hand: it is no step for the key.
      }
    if (!step)
      for (const { card, message, check } of facts) {
        if (check.attackContext?.targetActorUuid !== uuid || !thisRound(card) || defenseDone(message.id)) continue;
        const button = first(card, 'button.sc2-primary-action[data-roll-control="targetCheckDefense"]');
        if (button) {
          step = onCard("defense", button, message);
          break;
        }
      }
    if (!step)
      for (const { card, message } of facts) {
        // A request drawn a while ago is no longer the next step, whatever its button still says.
        if (!sinceFightEnded(card) || !requestTakesKey(message)) continue;
        const button = first(
          card,
          'button[data-roll-control="answerCheckRequest"]',
          candidate => candidate.dataset?.actorUuid === uuid
        );
        if (button) {
          step = onCard("request", button, message);
          break;
        }
      }
    if (!step) {
      // The agent's own newest card only, as for a single agent: an older card's step is not dug up.
      const own = facts.find(
        ({ message, check }) =>
          check.actorUuid === uuid && authorId(message) === user.id && !RECEIPT_FLAGS.some(key => check[key])
      );
      const live = own && (fighting ? thisRound(own.card) : sinceFightEnded(own.card));
      const button = live ? first(own.card, selector) : null;
      if (button) step = onCard("card", button, own.message);
    }
    if (step) steps.push({ actor, actorUuid: uuid, ...step });
  }
  return steps;
}

/** Take one agent's step: press its card's button, or open the save waiting on its sheet. */
function takeAgentStep(step) {
  const name = step.actor.name;
  if (step.kind === "sheetSave") {
    ui.notifications.info(loc`Opening the save waiting on ${name}'s sheet.`);
    return Promise.resolve(rollPendingDamageSave(step.actor)).catch(error => {
      ui.notifications.warn(error.message);
    });
  }
  if (step.kind === "sheetSettle") {
    ui.notifications.info(loc`Applying the finished save on ${name}'s sheet.`);
    return Promise.resolve(settlePendingDamageSave(step.actor)).catch(error => {
      ui.notifications.warn(error.message);
    });
  }
  ui.notifications.info(loc`Pressed “${step.label}” for ${name}.`);
  showPressed(step.button);
  clickShortcut(step.button);
  return null;
}

/**
 * Choose action: which agent's waiting step the key takes. The step is looked up again once chosen, against the
 * cards, the agent and its ownership as they stand then, and nothing else is pressed in its place.
 */
export async function chooseAgentStep(selector, steps, { find = agentSteps, take = takeAgentStep, event = null } = {}) {
  const preferred = pickPreferredAgent(steps.map(step => step.actor));
  const key = await chooseAgentRow({
    title: loc`Choose action`,
    hint: loc`More than one of your agents has a step waiting. Choose which to take.`,
    rows: steps.map(step => ({ key: step.actorUuid, name: step.actor.name, img: step.actor.img, detail: step.label })),
    preferredKey: preferred?.uuid ?? "",
    event
  });
  if (!key) return null;
  const chosen = steps.find(step => step.actorUuid === key);
  const fresh = find(selector).find(
    step =>
      step.actorUuid === key &&
      step.kind === chosen?.kind &&
      step.messageId === chosen?.messageId &&
      // The same control as the row named: never another step that has taken its place on the card.
      step.control === chosen?.control &&
      step.label === chosen?.label
  );
  if (!chosen || !fresh || fresh.actor?.isOwner !== true) {
    ui.notifications.warn(
      loc`That step is no longer waiting for ${chosen?.actor?.name ?? loc`that agent`}. Nothing was pressed.`
    );
    return null;
  }
  await take(fresh);
  return fresh;
}

/**
 * Press the next step on the newest card about this combatant: its actor posted it, or the card is about its token.
 * Another combatant's card, or a player's card about someone else, is never pressed in its place.
 * @param {Combatant} combatant
 */
export function pressActorCard(
  combatant,
  selector,
  { quiet = false, keep = () => true, dry = false, event = null } = {}
) {
  const actorId = combatant?.actor?.id,
    tokenId = combatant?.tokenId ?? combatant?.token?.id;
  const about = card => {
    const message = globalThis.game?.messages?.get?.(card.dataset?.messageId);
    // A Count-modifier or action-die receipt posted after an attack is a record, not a step: the attack card stays
    // the newest.
    if (
      ["countShiftReceipt", "boostReceipt", "aimReceipt", "postureNote", "tableAgreement", "saveApplied"].some(
        key => message?.flags?.spycraft2?.[key]
      )
    )
      return false;
    const speaker = message?.speaker ?? {};
    return (tokenId && speaker.token === tokenId) || (!speaker.token && actorId && speaker.actor === actorId);
  };
  {
    // Only the newest card about this combatant: an older card's step, still live after its damage card was
    // settled, is never pressed a second time from here.
    const timeline = chatCards();
    const cards = timeline.filter(about).reverse().slice(0, 1);
    // A damage card that is done hands on to its attack card, which may have another hit to roll.
    const newest = cards[0] && globalThis.game?.messages?.get?.(cards[0].dataset?.messageId);
    const source = newest?.flags?.spycraft2?.checkKind === "damage" ? newest.flags.spycraft2.sourceAttack?.uuid : null;
    const attackCard = source
      ? timeline.find(card => globalThis.game?.messages?.get?.(card.dataset?.messageId)?.uuid === source)
      : null;
    if (source) {
      const siblings = timeline.filter(card => cardMessage(card)?.flags?.spycraft2?.sourceAttack?.uuid === source);
      siblings.sort(
        (a, b) =>
          (cardMessage(a).flags.spycraft2.sourceAttack.hitIndex ?? 0) -
          (cardMessage(b).flags.spycraft2.sourceAttack.hitIndex ?? 0)
      );
      cards.splice(0, cards.length, ...siblings);
      if (attackCard) cards.push(attackCard);
    }
    for (const card of cards) {
      const button = [...card.querySelectorAll(selector)].find(pressable);
      if (!button || !keep(card)) continue;
      if (dry) return true;
      return invokeGuardedCardButton(button, event, () => {
        const { label } = describePress(button);
        ui.notifications.info(loc`Pressed “${label}” on ${combatantName(combatant)}’s card.`);
        showPressed(button);
      });
    }
  }
  if (quiet) return false;
  ui.notifications.info(
    loc`No card of ${combatant ? combatantName(combatant) : loc`this combatant`} is waiting for a next step.`
  );
  return false;
}

/** The keys bound to one of this system's shortcuts, as a person reads them ("Alt+N"), or "" when unbound. */
export function shortcutLabel(id) {
  try {
    const bound = globalThis.game?.keybindings?.get?.("spycraft2", id) ?? [];
    const first = bound[0];
    if (!first?.key) return "";
    const key = first.key.replace(/^Key/, "").replace(/^Digit/, "");
    return [...(first.modifiers ?? []), key].join("+");
  } catch {
    return "";
  }
}

/**
 * The card a GC boost shortcut acts on: the one under the pointer, else the newest card this user posted that can
 * still be boosted. Another GC's card is never picked unless the pointer is on it.
 * @param {{querySelector: Function, querySelectorAll: Function}} root
 * @param {(id: string) => boolean} mine  Whether this user posted the message with that id.
 */
export function boostCardButton(root, mine, selector = 'button[data-roll-key="gcBoost"]', pointRoot = root) {
  const usable = card => [...(card?.querySelectorAll?.(selector) ?? [])].find(pressable) ?? null;
  // The pointer names the card: when that card cannot be boosted, no other card is boosted in its place.
  // The pointer is looked for everywhere a card is drawn: the sidebar, a popped-out chat log, a notification.
  const pointed = pointRoot?.querySelector?.("[data-message-id]:hover");
  if (pointed) return usable(pointed);
  const cards = [...(root?.querySelectorAll?.("[data-message-id]") ?? [])].reverse();
  for (const card of cards) {
    if (!mine(card.dataset?.messageId)) continue;
    const button = usable(card);
    if (button) return button;
  }
  return null;
}

/** Why the shortcut found nothing, from what is actually on screen, not a guess. */
export function boostRefusal(root, selector = 'button[data-roll-key="gcBoost"]', pointRoot = root) {
  const pointed = pointRoot?.querySelector?.("[data-message-id]:hover");
  if (pointed) {
    const button = pointed.querySelector?.(selector);
    if (!button) return loc`The card under the pointer has no GC boost.`;
    const reason = button.dataset?.tooltip || button.getAttribute?.("aria-description") || "";
    return reason
      ? loc`The card under the pointer cannot be boosted: ${reason}`
      : loc`The card under the pointer cannot be boosted now.`;
  }
  return globalThis.game?.combat?.started
    ? loc`Nothing to boost on the acting combatant's cards. Point at a card to boost that one.`
    : loc`None of your cards can be boosted now. Point at a card to boost that one.`;
}

function gcBoostShortcut() {
  const messages = game.messages,
    acting = game.combat?.started ? game.combat.combatant : null,
    mine = id => {
      const message = messages?.get(id),
        author = message?.author;
      if ((author?.id ?? author) !== game.user.id) return false;
      // In a fight, with no card pointed at, only the acting combatant's own cards: an earlier NPC's card is not
      // boosted in its place.
      if (!acting) return true;
      const card = { dataset: { messageId: id } };
      return actingCard(card, acting) && thisTurn(card);
    };
  const roots = chatRoots();
  const docs = [...new Set(roots.map(r => r.ownerDocument ?? globalThis.document).filter(Boolean))];
  const combinedRoot = { querySelectorAll: () => chatCards() };
  const combinedPoint = {
    querySelector: sel => {
      for (const doc of docs) {
        const hit = doc.querySelector?.(sel);
        if (hit) return hit;
      }
      return null;
    }
  };
  const button = boostCardButton(combinedRoot, mine, undefined, combinedPoint);
  if (!button) {
    ui.notifications.info(boostRefusal(combinedRoot, undefined, combinedPoint));
    return true;
  }
  const id = button.closest("[data-message-id]")?.dataset.messageId,
    message = messages?.get(id),
    who = message?.speaker?.alias ?? message?.alias ?? loc`the newest result`;
  // A die spent cannot be taken back from here, so the first press names the card and a second press spends.
  const now = Date.now();
  if (boostArmed?.button !== button || now > boostArmed.until) {
    boostArmed = { button, until: now + BOOST_CONFIRM_MS };
    showPressed(button);
    ui.notifications.info(loc`GC boost on ${who}? Press the key again within 3 seconds to spend the die.`);
    return true;
  }
  boostArmed = null;
  ui.notifications.info(loc`GC boost on ${who}.`);
  button.click();
  return true;
}
const BOOST_CONFIRM_MS = 3000;
let boostArmed = null;

// A turn change is still on its way to the server when the next key arrives, so the sheet shortcut waits for it.
let turnChange = null;
// One turn change at a time: a second press while the first is still on its way is dropped, so a quick double press
// never skips a combatant.
let turnChanging = false;
const oneTurnChange = run => {
  if (turnChanging) return false;
  turnChanging = true;
  turnChange = Promise.resolve()
    .then(run)
    .catch(() => null)
    .finally(() => (turnChanging = false));
  return true;
};
const changeTurn = step => {
  if (!game.combat?.started) return false;
  const fight = game.combat,
    acting = fight.combatant?.id;
  // Next turn checks first for damage still waiting on the acting combatant's card, as the console's button does.
  oneTurnChange(() =>
    step === "previousTurn"
      ? stepBackTurn(fight)
      : step === "nextTurn"
        ? import("./gc/console-turn.mjs").then(module =>
            fight.combatant?.id === acting && module.nextTurnAllowed(fight)
              ? fight.nextTurn({ spycraft2Checked: true })
              : null
          )
        : fight[step]()
  );
  return true;
};
let shortcutSheet = null;
/**
 * Resolve which character Alt+1/Alt+2 attacks for:
 * - GC: the acting combatant of the active fight.
 * - Player: acting owned agent, then controlled owned token, then assigned agent (or sole owned agent).
 * Returns a plain-English `reason` and `actor: null` whenever the choice is missing or ambiguous.
 */
export function resolveWeaponShortcutTarget({
  user = globalThis.game?.user,
  combat = globalThis.game?.combat ?? null,
  combats = [...(globalThis.game?.combats ?? [])],
  controlledTokens = globalThis.canvas?.tokens?.controlled ?? [],
  actors = [...(globalThis.game?.actors ?? [])]
} = {}) {
  if (user?.isGM) {
    const combatant = actingCombatantFor(combat);
    const actor = combatant?.actor ?? null;
    if (!actor)
      return {
        actor: null,
        combatant: null,
        token: null,
        reason: combat?.started ? "" : loc`No fight is running: attack from the character's sheet.`
      };
    return { actor, combatant, token: combatant.token ?? null, reason: "" };
  }
  // 1. Acting owned agent in a running combat (active combat first).
  const fights = [...new Set([combat, ...combats].filter(fight => fight?.started))];
  const actingOwned = fight => {
    const c = actingCombatantFor(fight);
    return c?.isOwner === true && c.actor?.type === "agent" && c.actor.isOwner === true ? c : null;
  };
  const activeActing = combat?.started ? actingOwned(combat) : null;
  if (activeActing)
    return { actor: activeActing.actor, combatant: activeActing, token: activeActing.token ?? null, reason: "" };
  const otherActing = fights.map(actingOwned).filter(Boolean);
  const uniqueActing = [...new Map(otherActing.map(c => [c.actor.uuid ?? c.actor.id, c])).values()];
  if (uniqueActing.length === 1) {
    const c = uniqueActing[0];
    return { actor: c.actor, combatant: c, token: c.token ?? null, reason: "" };
  }
  if (uniqueActing.length > 1)
    return {
      actor: null,
      combatant: null,
      token: null,
      reason: loc`More than one of your agents is acting right now. Select one token or attack from its sheet.`
    };

  // 2. Controlled owned token on the scene.
  const ownedTokens = [...(controlledTokens ?? [])].filter(token => canUse(token?.actor));
  if (ownedTokens.length === 1) {
    const token = ownedTokens[0];
    const tokenDoc = token.document ?? token;
    const actor = token.actor;
    const combatant = resolveCombatant(actor, { token: tokenDoc, active: combat, combats });
    return { actor, combatant, token: tokenDoc, reason: "" };
  }
  if (ownedTokens.length > 1)
    return {
      actor: null,
      combatant: null,
      token: null,
      reason: loc`More than one owned token is selected. Select one token and press again.`
    };

  // 3. Assigned agent (or sole owned agent when unassigned).
  if (user?.character) {
    if (canUse(user.character)) {
      const actor = user.character;
      const combatant = resolveCombatant(actor, { active: combat, combats });
      return { actor, combatant, token: null, reason: "" };
    }
    return {
      actor: null,
      combatant: null,
      token: null,
      reason: loc`You do not own your assigned character. Select a token you own or update User Configuration.`
    };
  }
  const ownedAgents = [...(actors ?? [])].filter(actor => actor?.type === "agent" && actor.isOwner === true);
  if (ownedAgents.length === 1) {
    const actor = ownedAgents[0];
    const combatant = resolveCombatant(actor, { active: combat, combats });
    return { actor, combatant, token: null, reason: "" };
  }
  if (ownedAgents.length > 1)
    return {
      actor: null,
      combatant: null,
      token: null,
      reason: loc`You own more than one agent and none is assigned or selected. Select one token or assign a character in User Configuration.`
    };
  return {
    actor: null,
    combatant: null,
    token: null,
    reason: loc`No character is assigned to you. Select a token you own or choose one in User Configuration.`
  };
}

/** Attack with one weapon of the resolved character, by its place on the sheet (0 for the first). */
export function actingWeapon(index, event = null) {
  const { actor, combatant, token, reason } = resolveWeaponShortcutTarget();
  if (!actor) {
    if (!reason) return false;
    ui.notifications.info(reason);
    return true;
  }
  if (game.user?.isGM) {
    // These are the Console's weapon buttons, including an agent the GC is acting for.
    if (!["agent", "npc"].includes(actor.type) || combatant?.isDefeated || actorUnableToAct(actor)) {
      ui.notifications.info(
        !combatant?.isDefeated && actorUnableToAct(actor)
          ? loc`${combatantName(combatant)} cannot act now: pass the turn.`
          : loc`${combatantName(combatant)} cannot attack now: choose a standing character's turn.`
      );
      return true;
    }
    // The same order as the console's buttons, which list the sheet's weapons as the sheet does.
    const weapon = sortedWeapons(actor.items)[index];
    if (!weapon) {
      ui.notifications.info(loc`${combatantName(combatant)} has no weapon ${index + 1} on its sheet.`);
      return true;
    }
    // The Console's Attack is off with no half action left; the key says so rather than opening the attack.
    if (!triggeredReadied(combatant) && halfActionsLeft(combatant) < 1) {
      ui.notifications.info(loc`No half actions left this turn.`);
      return true;
    }
    import("./gc/console-turn.mjs")
      .then(module => module.attackWith(actor, weapon.id, event, combatant))
      .catch(error => ui.notifications.warn(error.message));
    return true;
  }

  // Player path: reuse turn-guard and HUD attack commit guards.
  if (!canUse(actor)) {
    ui.notifications.info(loc`You do not own that character.`);
    return true;
  }
  if (combatant?.isDefeated || actorUnableToAct(actor)) {
    ui.notifications.info(loc`${actor.name} cannot act now.`);
    return true;
  }
  const stamp = combatStamp(actor, combatant);
  const fight = combatant?.parent ?? actor.participatingCombat ?? null;
  const effective = actingCombatantFor(fight);
  const ready = !!combatant && effective === combatant && triggeredReadied(combatant, fight);
  if (stamp && (!effective || stamp.combatantId !== effective.id || combatant?.id !== effective.id)) {
    ui.notifications.info(loc`Wait for ${actor.name}’s turn.`);
    return true;
  }
  const allowance = ready ? 1 : stamp?.halfActionsLeft;
  if (stamp && allowance < 1) {
    ui.notifications.info(loc`No half actions left this turn.`);
    return true;
  }
  const weapon = sortedWeapons(actor.items)[index];
  if (!weapon) {
    ui.notifications.info(loc`${actor.name} has no weapon ${index + 1} on its sheet.`);
    return true;
  }
  const errorState = weaponErrorState(weapon.system);
  if (errorState?.reason) {
    ui.notifications.info(errorState.reason);
    return true;
  }
  const attack = actor.weaponAttack?.(weapon);
  if (attack?.trained === false && attack.trainedOnly?.trainedOnly) {
    ui.notifications.info(loc`Training required.`);
    return true;
  }
  const validateTurn = () => {
    guardActor(actor, stamp);
    if (
      stamp &&
      (actingCombatantFor(fight) !== effective ||
        ready !== (effective === combatant && triggeredReadied(combatant, fight)))
    )
      throw new Refusal(loc`The fight changed. Choose again.`);
  };
  const resolvedToken =
    token?.object ?? combatant?.token?.object ?? (typeof token?.control === "function" ? token : null);
  Promise.resolve()
    .then(async () => {
      const selected = [...(globalThis.canvas?.tokens?.controlled ?? [])].map(entry => entry.id);
      const switched = !!resolvedToken && !(selected.length === 1 && selected[0] === resolvedToken.id);
      if (switched) resolvedToken.control?.({ releaseOthers: true });
      try {
        const options = {
          ...(skipDialog(event) ? quickAttackOptions(actor, weapon) : { askContext: true }),
          ...(stamp ? { turnHalfActionsLeft: allowance } : {})
        };
        return stamp
          ? await actor.rollAttack(weapon, options, (cost, post) =>
              commitHudAttack(actor, stamp, cost, post, validateTurn)
            )
          : await actor.rollAttack(weapon, options);
      } finally {
        if (switched) {
          globalThis.canvas?.tokens?.releaseAll?.();
          for (const id of selected) globalThis.canvas?.tokens?.get?.(id)?.control?.({ releaseOthers: false });
        }
      }
    })
    .catch(error => (error instanceof Refusal ? refuse(error.message) : ui.notifications.warn(error.message)));
  return true;
}

function openActingSheet() {
  if (!game.combat?.combatant) return false;
  // At a round change the end-of-round reorder lands after the turn does: wait for it, so the sheet is the new
  // order's first combatant and not the old one's.
  Promise.resolve(turnChange)
    .then(() => fluidRoundSettled())
    .catch(() => null)
    .then(() => {
      const sheet = game.combat?.combatant?.actor?.sheet;
      if (!sheet) return;
      // One sheet follows the turn: the one this shortcut opened last is closed when the turn has moved on.
      if (shortcutSheet && shortcutSheet !== sheet && shortcutSheet.rendered) shortcutSheet.close();
      // A sheet the GC already had open is theirs: the shortcut does not close it later.
      shortcutSheet = sheet.rendered ? null : sheet;
      sheet.render(true);
    });
  return true;
}

/**
 * The running fight in which it is this user's turn: for a player, a fight whose acting combatant they own; for a GC,
 * the active fight, since every combatant is theirs.
 */
export function myTurnCombat({ user, combats = [], active = null } = {}) {
  if (user?.isGM) return active?.started && active.combatant ? active : null;
  const fights = [active, ...combats].filter(fight => fight?.started && fight.combatant);
  return fights.find(fight => actingCombatantFor(fight)?.isOwner === true) ?? null;
}

/** Whether the fight's turn moves off the given combatant within a few seconds. */
function turnMoved(fight, acting, ms = 4000, round = fight.round) {
  return new Promise(resolve => {
    const done = moved => {
      Hooks.off("updateCombat", hook);
      clearTimeout(timer);
      resolve(moved);
    };
    const hook = Hooks.on("updateCombat", combat => {
      if (combat === fight && (combat.combatant?.id !== acting || combat.round !== round)) done(true);
    });
    const timer = setTimeout(() => done(false), ms);
  });
}

/** End my turn: the same as the sheet's End turn, from any window. Says why when it is not this user's turn. */
function endMyTurn() {
  const fight = myTurnCombat({ user: game.user, combats: [...(game.combats ?? [])], active: game.combat });
  if (fight && game.user.isGM) return changeTurn("nextTurn");
  if (fight) {
    const ready = actingCombatantFor(fight);
    if (triggeredReadied(ready, fight)) {
      ready
        .update({ "flags.spycraft2.readiedTriggered.used": true })
        .catch(error => ui.notifications.warn(error.message));
      return true;
    }
    // Half actions still unspent: the same 12-second second press as the sheet's End turn button, and the same
    // armed state, so a first press here can be confirmed there and the other way round.
    const press = pressEndTurn(fight, fight.combatant, { bypass: actorUnableToAct(fight.combatant?.actor) });
    if (!press.proceed) {
      ui.notifications.info(giveUpNotice(press.left));
      // An open sheet shows the armed button at once.
      const sheet = fight.combatant?.actor?.sheet;
      if (sheet?.rendered) {
        sheet.render(false);
        // And goes back to End turn once the offer has run out.
        setTimeout(() => sheet.rendered && sheet.render(false), END_TURN_GUARD_MS + 100);
      }
      return true;
    }
    // The same guard as the sheet's End turn: newest damage still waiting asks for a second press.
    const acting = fight.combatant?.id,
      round = fight.round;
    const combatStamp = { id: fight.id, round: fight.round, turn: fight.turn };
    oneTurnChange(() =>
      import("./gc/console-turn.mjs").then(async module => {
        const turnCheck =
          typeof cardStepHooks.validateTurnTransition === "function"
            ? cardStepHooks.validateTurnTransition(fight, {
                action: "endTurn",
                user: game.user,
                combatStamp,
                surrenderConfirmed: true,
                unableToAct: actorUnableToAct(fight.combatant?.actor)
              })
            : { allowed: true };
        // The turn this press was for: a turn that has already moved on is not ended a second time.
        if (
          !turnCheck.allowed ||
          fight.combatant?.id !== acting ||
          !module.nextTurnAllowed(fight, { ownTurn: true, unspentAnswered: true })
        )
          return null;
        const result = await fight.nextTurn({ spycraft2Checked: true });
        // A late turn is moved by the lead GC: the press is announced only once the turn has really moved.
        // A round that moved on counts, even when the same combatant acts first in it.
        if (fight.combatant?.id === acting && fight.round === round && !(await turnMoved(fight, acting, 4000, round))) {
          ui.notifications.info(loc`Waiting for the GC to move the turn.`);
          return result;
        }
        // The keyboard user hears that the turn ended and who acts now.
        ui.notifications.info(turnEndedNotice(fight.combatant));
        return result;
      })
    );
    return true;
  }
  const acting = game.combat?.started ? game.combat.combatant : null;
  ui.notifications.info(acting ? notYourTurnNotice(acting) : loc`No fight is running.`);
  return true;
}

/**
 * What End my turn says once the turn has moved, and when it is another combatant's turn. A combatant the GC keeps
 * hidden from this user is not named.
 */
export function turnEndedNotice(next, user = globalThis.game?.user) {
  const name = shownCombatantName(next, user);
  return name ? loc`Turn ended. Next: ${name}.` : loc`Turn ended.`;
}
export function notYourTurnNotice(acting, user = globalThis.game?.user) {
  const name = shownCombatantName(acting, user);
  return name ? loc`It is ${name}'s turn, not yours.` : loc`It is not your turn.`;
}

/** The character this user plays: the one chosen in their User Configuration, else the only agent they own. */
export function myCharacter(user, actors = []) {
  if (user?.character) return user.character;
  if (user?.isGM) return null;
  const owned = actors.filter(actor => actor.type === "agent" && actor.isOwner === true);
  return owned.length === 1 ? owned[0] : null;
}

/** Pick the preferred owned agent to pre-focus in the multi-agent chooser: acting combatant, single controlled token, else first. */
export function pickPreferredAgent(
  owned = [],
  { combat = globalThis.game?.combat, controlledTokens = globalThis.canvas?.tokens?.controlled ?? [] } = {}
) {
  if (!owned.length) return null;
  const byUuid = new Map(owned.map(actor => [actor.uuid ?? actor.id, actor]));
  const byId = new Map(owned.filter(actor => actor.id).map(actor => [actor.id, actor]));
  const match = candidate =>
    candidate ? (byUuid.get(candidate.uuid ?? candidate.id) ?? byId.get(candidate.id) ?? null) : null;
  if (combat?.started && combat.combatant?.actor) {
    const acting = match(combat.combatant.actor);
    if (acting) return acting;
  }
  if (controlledTokens.length === 1) {
    const controlled = match(controlledTokens[0]?.actor);
    if (controlled) return controlled;
  }
  return owned[0];
}

/** Open an agent's sheet, bring it to front, and move keyboard focus to its primary actionable control. */
export function focusOpenedSheet(actor) {
  const sheet = actor?.sheet;
  if (!sheet) return false;
  if (sheet.rendered) sheet.bringToFront?.();
  Promise.resolve(sheet.render(true))
    .then(() => {
      const root = sheet.element;
      const shown = selector =>
        [...(root?.querySelectorAll?.(selector) ?? [])].find(element => element.getClientRects?.().length > 0);
      const combat = globalThis.game?.combat?.started ? globalThis.game.combat : null;
      const mine = combat ? [...combat.combatants].find(row => row.actor?.uuid === actor.uuid) : null;
      const ownTurn = !!mine && combat.combatant?.id === mine.id;
      let fresh;
      try {
        fresh = ownTurn && halfActionsLeft(mine) >= 1;
      } catch {
        fresh = false;
      }
      const target =
        (mine && !Number.isFinite(mine.initiative) ? shown('[data-action="rollInitiative"]') : null) ??
        (fresh ? shown('.quick-actions [data-action="rollAttack"]') : null) ??
        (fresh ? shown(".quick-actions button:not([disabled]):not([data-action='endTurn'])") : null) ??
        shown('[data-action="endTurn"]:not([disabled])') ??
        shown('.sheet-rail [data-action="setupTask"].sc2-primary-action') ??
        shown('.sc2-compact-setup-cue [data-action="setupTask"].sc2-primary-action') ??
        shown('[data-action="reviewWarnings"]') ??
        shown('[aria-current="step"]') ??
        shown(".window-content .tab.active button:not([disabled]), .window-content nav [aria-selected='true']") ??
        shown(".window-content button:not([disabled]), .window-content [tabindex='0']");
      target?.focus?.({ preventScroll: true });
      target?.scrollIntoView?.({ block: "nearest" });
    })
    .catch(() => null);
  return true;
}

const escHtml = value =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

let activeAgentChooser = null;
let chooserOpening = false;

/**
 * The single-instance, keyboard-accessible list both agent choosers use: one button per agent, the preferred one
 * focused, Enter to confirm, Escape to cancel with the focus put back. A second call while one is open brings that
 * one forward and answers `undefined`.
 * @param {{title: string, hint: string, rows: {key: string, name: string, img?: string, detail?: string}[],
 *          preferredKey?: string, validate?: (key: string) => boolean}} options
 * @returns {Promise<string|null|undefined>} the chosen row's key, or null when nothing was chosen
 */
async function chooseAgentRow({ title, hint, rows, preferredKey = "", validate = () => true, event = null }) {
  if (activeAgentChooser || chooserOpening) {
    activeAgentChooser?.bringToFront?.();
    const el = activeAgentChooser?.element;
    (el?.querySelector?.("[data-sc2-preferred]") ?? el?.querySelector?.(".sc2-agent-choice"))?.focus?.();
    return undefined;
  }
  chooserOpening = true;
  const priorDoc =
    event?.target?.ownerDocument ??
    globalThis.foundry?.applications?.detached?.focused?.document ??
    globalThis.document;
  const priorFocus = priorDoc?.activeElement ?? null;
  let chosen = null;
  // The row the keyboard starts on. The dialog's own focus pass (dialog-theme.mjs) runs a frame later and would
  // otherwise put the focus on Cancel, where Enter dismisses the chooser.
  const firstKey = (rows.find(row => row.key === preferredKey) ?? rows[0])?.key;
  const list = rows
    .map(row => {
      const portrait = row.img
        ? `<img class="sc2-agent-choice-img" src="${escHtml(row.img)}" alt="" width="32" height="32" />`
        : "";
      const detail = row.detail ? `<span class="sc2-agent-choice-detail">${escHtml(row.detail)}</span>` : "";
      return `<li>
        <button type="button" class="sc2-action sc2-agent-choice"${row.key === preferredKey ? ' data-sc2-preferred="true"' : ""}${row.key === firstKey ? " data-sc2-first" : ""} data-actor-key="${escHtml(row.key)}">
          ${portrait}
          <span class="sc2-agent-choice-name">${escHtml(row.name)}</span>
          ${detail}
        </button>
      </li>`;
    })
    .join("");
  const content = `<div class="sc2-agent-chooser">
    <p class="sc2-agent-chooser-hint">${escHtml(hint)}</p>
    <ul class="sc2-agent-chooser-list">
      ${list}
    </ul>
  </div>`;
  try {
    await systemDialog.wait({
      window: { title },
      position: { width: 420 },
      content,
      rejectClose: false,
      buttons: [{ action: "cancel", label: loc`Cancel` }],
      render: (_event, dialog) => {
        activeAgentChooser = dialog;
        const root = dialog?.element;
        const choices = [...(root?.querySelectorAll?.(".sc2-agent-choice") ?? [])];
        const first = root?.querySelector?.("[data-sc2-preferred]") ?? choices[0];
        first?.focus?.();
        // Foundry focuses the dialog's default button (Cancel) once it has drawn: take the list back, so Enter
        // picks a row and never dismisses the chooser.
        const again = () => {
          if (
            activeAgentChooser === dialog &&
            first?.isConnected &&
            !choices.includes(root.ownerDocument?.activeElement)
          )
            first.focus?.();
        };
        const win = root?.ownerDocument?.defaultView ?? globalThis;
        (win.requestAnimationFrame ?? globalThis.requestAnimationFrame ?? (run => setTimeout(run, 0)))(again);
        (win.setTimeout ?? setTimeout)(again, 60);
        choices.forEach((button, index) => {
          button.addEventListener("click", () => {
            const key = button.dataset.actorKey;
            if (validate(key)) chosen = key;
            dialog?.close?.();
          });
          // The arrow keys walk the list, as Tab does.
          button.addEventListener("keydown", event => {
            const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
            if (!step) return;
            event.preventDefault();
            choices[(index + step + choices.length) % choices.length]?.focus?.();
          });
        });
      }
    });
  } finally {
    activeAgentChooser = null;
    chooserOpening = false;
  }
  if (chosen === null && priorFocus && priorFocus.isConnected !== false) priorFocus.focus?.();
  return chosen;
}

/**
 * Single-instance, keyboard-accessible chooser when a player owns 2+ agents without an assigned character
 * (docs/design/player-experience.md §3.1). Never overwrites `game.user.character`.
 */
export async function openAgentChooser({
  actors = [...(globalThis.game?.actors ?? [])],
  combat = globalThis.game?.combat,
  controlledTokens = globalThis.canvas?.tokens?.controlled ?? [],
  opener = focusOpenedSheet,
  event = null
} = {}) {
  const owned = actors.filter(actor => actor?.type === "agent" && actor.isOwner === true);
  if (!owned.length) return null;
  if (owned.length === 1) {
    opener(owned[0]);
    return owned[0];
  }
  const keyOf = actor => actor.uuid ?? actor.id ?? "";
  const preferred = pickPreferredAgent(owned, { combat, controlledTokens });
  // The agent as it stands when chosen: one deleted or handed to someone else meanwhile is not opened.
  const live = key => {
    const current = globalThis.game?.actors ? [...globalThis.game.actors] : owned;
    return current.find(actor => keyOf(actor) === key) ?? null;
  };
  const key = await chooseAgentRow({
    title: loc`Choose agent`,
    hint: loc`Choose which agent sheet to open.`,
    rows: owned.map(actor => ({ key: keyOf(actor), name: actor.name, img: actor.img })),
    preferredKey: preferred ? keyOf(preferred) : "",
    event,
    validate: chosen => {
      if (live(chosen)?.isOwner === true) return true;
      globalThis.ui?.notifications?.warn?.(loc`You no longer own that agent.`);
      return false;
    }
  });
  const chosenActor = key ? live(key) : null;
  if (chosenActor?.isOwner === true) {
    opener(chosenActor);
    return chosenActor;
  }
  return null;
}

function openMySheet(context = null) {
  const actors = [...(game.actors ?? [])];
  const actor = myCharacter(game.user, actors);
  if (actor?.sheet) return focusOpenedSheet(actor);
  if (!game.user?.isGM) {
    const owned = actors.filter(a => a.type === "agent" && a.isOwner === true);
    if (owned.length >= 2) {
      openAgentChooser({ actors, event: context?.event ?? null }).catch(() => null);
      return true;
    }
  }
  ui.notifications.info(loc`No character is assigned to you. Choose one in your User Configuration.`);
  return true;
}

/** Open or focus the Token HUD for the single controlled owned token; otherwise show a clear message. */
export function openControlledTokenHud() {
  if (globalThis.game?.settings?.get?.("core", "noCanvas") || !globalThis.canvas?.ready) {
    globalThis.ui?.notifications?.info?.(loc`Open a map first to use the Token HUD.`);
    return true;
  }
  const controlled = [...(globalThis.canvas?.tokens?.controlled ?? [])];
  if (controlled.length === 0) {
    globalThis.ui?.notifications?.info?.(loc`Select one token you own to open its HUD.`);
    return true;
  }
  if (controlled.length > 1) {
    globalThis.ui?.notifications?.info?.(loc`Select only one token you own to open its HUD.`);
    return true;
  }
  const token = controlled[0];
  if (!canUse(token?.actor)) {
    globalThis.ui?.notifications?.info?.(loc`You do not own the selected token.`);
    return true;
  }
  const hud = globalThis.canvas?.hud?.token;
  if (!hud || typeof hud.bind !== "function") {
    globalThis.ui?.notifications?.info?.(loc`Token HUD is not available right now.`);
    return true;
  }
  const focusToolbar = () => {
    const hudDoc = hud.element?.ownerDocument ?? globalThis.document;
    const box = hudDoc?.querySelector?.(".sc2-token-actions");
    const target = box?.querySelector?.('button[tabindex="0"]') ?? box?.querySelector?.("button");
    target?.focus?.({ preventScroll: true });
  };
  if (hud.object === token && hud.rendered) {
    focusToolbar();
    return true;
  }
  Promise.resolve(hud.bind(token))
    .then(() => {
      const win = hud.element?.ownerDocument?.defaultView ?? globalThis;
      (win.requestAnimationFrame ?? (fn => setTimeout(fn, 0)))(focusToolbar);
    })
    .catch(error => globalThis.ui?.notifications?.warn?.(error.message));
  return true;
}

/**
 * Foundry ignores its keyboard shortcuts while a button holds the focus, and a button keeps the focus after a mouse
 * click. Release it after a pointer click on this system's sheets, cards and console, so the next shortcut works.
 * A press from the keyboard keeps its focus.
 */
export function releaseFocusAfterClick(
  event,
  active = event?.target?.ownerDocument?.activeElement ?? globalThis.document?.activeElement
) {
  if (!event || event.detail === 0) return false;
  const button = event.target?.closest?.("button, a[data-action]");
  if (!button || button !== active) return false;
  // This system's own surfaces only: Foundry's sidebar tabs and chat controls keep their usual focus.
  if (!button.closest?.(".spycraft2, .chat-message .message-content, .spycraft2-row-state")) return false;
  if (button.closest?.("dialog, .dialog, .application.dialog")) return false;
  button.blur?.();
  return true;
}
/** Request bookkeeping alone does not make a canceled optional step ready again. */
export function shortcutProgress(changed = {}) {
  const bookkeeping = new Set(["gcDeclinedSteps", "criticalRequest", "coverRequest", "opponentCriticalAsk"]);
  const flags = Object.keys(changed.flags?.spycraft2 ?? {}).filter(key => !bookkeeping.has(key.split(".")[0]));
  const freshRequest = [changed.flags?.spycraft2?.criticalRequest, changed.flags?.spycraft2?.coverRequest].some(
    request => request?.state === "waiting"
  );
  return Object.hasOwn(changed, "content") || Object.hasOwn(changed, "rolls") || flags.length > 0 || freshRequest;
}
let shortcutHooksInstalled = false;
export function installShortcutFocusRelease() {
  if (shortcutHooksInstalled) return;
  shortcutHooksInstalled = true;
  // A card that changed since its step was pressed (a review now ready, a cover save rolled) offers that step to the
  // key again: only a step left on an unchanged card is passed over.
  globalThis.Hooks?.on?.("updateChatMessage", (message, changed) => {
    // A change that only records which steps were declined or pressed is not the card moving on.
    if (!shortcutProgress(changed)) return;
    for (const key of gcStepsPressed) if (key.startsWith(`${message.id}|`)) gcStepsPressed.delete(key);
  });
  // An optional GC step whose dialog was closed with nothing chosen, by a click or Space: the key passes over it too.
  globalThis.Hooks?.on?.("spycraft2.gcStepLeft", button => {
    if (globalThis.game?.user?.isGM) gcStepsPressed.add(gcStepKey(button));
  });
}

/** [id, name, hint, default keys, GC only, handler] */
const bindings = ({ openConsole }) => [
  [
    "nextTurn",
    locKey`Next turn`,
    locKey`Ends the current turn in the active combat.`,
    [{ key: "KeyN", modifiers: ["Alt"] }],
    true,
    () => changeTurn("nextTurn")
  ],
  [
    "previousTurn",
    locKey`Previous turn`,
    locKey`Steps the active combat back one turn.`,
    [{ key: "KeyP", modifiers: ["Alt"] }],
    true,
    () => changeTurn("previousTurn")
  ],
  [
    "gcConsole",
    locKey`Open the GC Console`,
    locKey`Opens the GC Console, or brings it to the front.`,
    [{ key: "KeyG", modifiers: ["Alt"] }],
    true,
    () => (openConsole(), true)
  ],
  [
    "activeSheet",
    locKey`Open the acting character's sheet`,
    locKey`Opens the sheet of the combatant whose turn it is.`,
    [{ key: "KeyS", modifiers: ["Alt"] }],
    true,
    openActingSheet
  ],
  [
    "endMyTurn",
    locKey`End my turn`,
    locKey`Ends your combatant's turn, as End turn on its sheet does. Works only while it is your turn.`,
    [{ key: "KeyE", modifiers: ["Alt"] }],
    false,
    endMyTurn
  ],
  [
    "mySheet",
    locKey`Open my character sheet`,
    locKey`Opens the sheet of the character you play, or brings it to the front.`,
    [{ key: "KeyC", modifiers: ["Alt"] }],
    false,
    openMySheet
  ],
  [
    "cardPrimary",
    locKey`Press the next step on the newest card`,
    locKey`Presses waiting requests, saves and damage first, then the acting combatant's step or your newest card. Taking a player's card needs a double press.`,
    [{ key: "Enter", modifiers: ["Alt"] }],
    false,
    context => pressNextStep("button.sc2-primary-action[data-roll-control]", context)
  ],
  [
    "cardQuick",
    locKey`Quick-press the next step on the newest card`,
    locKey`Runs the next card step with Shift held (for example, quick damage on a confirmed hit).`,
    [{ key: "Enter", modifiers: ["Shift"] }],
    false,
    context =>
      pressNextStep("button.sc2-primary-action[data-roll-control]", {
        ...context,
        event: { ...(context?.event ?? {}), shiftKey: true }
      })
  ],
  [
    "spendDice",
    locKey`Spend GC action dice`,
    locKey`Opens Spend dice, with the acting NPC chosen when one is acting.`,
    [{ key: "KeyD", modifiers: ["Alt"] }],
    true,
    () => {
      const actor = game.combat?.started ? game.combat.combatant?.actor : null;
      import("./gc/gm-loader.mjs")
        .then(({ loadGM }) => loadGM())
        .then(module => module.spendGCDice({ preferActor: actor?.type === "npc" ? actor : null }))
        .catch(error => ui.notifications.warn(error.message));
      return true;
    }
  ],
  ...[1, 2].map(number => [
    `actingWeapon${number}`,
    number === 1 ? locKey`Attack with the first weapon` : locKey`Attack with the second weapon`,
    locKey`Attacks with the first or second weapon of the acting character (for the GC) or your active agent (for a player).`,
    [{ key: `Digit${number}`, modifiers: ["Alt"] }],
    false,
    context => actingWeapon(number - 1, context?.event ?? null)
  ]),
  [
    "mobAttack",
    locKey`Mob attack for the acting NPC's group`,
    locKey`Opens the mob attack for the group of standard NPCs the acting combatant belongs to.`,
    [{ key: "KeyM", modifiers: ["Alt"] }],
    true,
    () => {
      const fight = game.combat?.started ? game.combat : null;
      if (!fight?.combatant) return false;
      import("./gc/console-turn.mjs")
        .then(module => {
          const group = module.mobGroups(fight).find(entry => entry.members.some(m => m.id === fight.combatant.id));
          if (!group) {
            ui.notifications.info(loc`${combatantName(fight.combatant)} is not part of a mob in this fight.`);
            return null;
          }
          // As the Console shows it: one member acting is an ordinary attack, and a blocked mob says why.
          if (module.mobAttackers(fight, group).length < 2) {
            ui.notifications.info(loc`Only one of ${group.name} acts now: attack with its weapon instead.`);
            return null;
          }
          const blocked = module.mobAttackBlocked(fight, group);
          if (blocked) {
            ui.notifications.info(blocked);
            return null;
          }
          return module.mobAttackDialog(fight, group.key);
        })
        .catch(error => ui.notifications.warn(error.message));
      return true;
    }
  ],
  [
    "gcBoost",
    locKey`GC boost on your newest NPC card`,
    locKey`Spends a GC action die on the card under the pointer, or on the newest result you posted that can still be boosted. Press twice: the first press names the card.`,
    [{ key: "KeyB", modifiers: ["Alt"] }],
    true,
    gcBoostShortcut
  ],
  [
    "openTokenHud",
    locKey`Open Token HUD`,
    locKey`Opens the Token HUD for your single selected token and focuses its toolbar.`,
    [{ key: "KeyH", modifiers: ["Alt"] }],
    false,
    openControlledTokenHud
  ],
  (() => {
    const { onDown, onUp } = tacticalPeekHandlers();
    return [
      TACTICAL_PEEK_KEYBINDING,
      locKey`Peek tactical map overlay`,
      locKey`Hold to show the on-canvas tactical overlay for the selected token when the overlay setting is enabled.`,
      [...TACTICAL_PEEK_DEFAULT_KEY],
      false,
      onDown,
      onUp
    ];
  })()
];

let registeredHandlers = [];
const attachedKeybindingDocs = new WeakMap();
const handledShortcutEvents = new WeakSet();
let detachedKeybindingHooksInstalled = false;

export function registerKeybindings(actions) {
  installShortcutFocusRelease();
  const handlers = [];
  for (const [id, name, hint, editable, restricted, onDown, onUp] of bindings(actions)) {
    game.keybindings.register("spycraft2", id, {
      name,
      hint,
      editable,
      restricted,
      onDown,
      ...(onUp ? { onUp } : {})
    });
    handlers.push({ id, restricted, onDown });
  }
  registeredHandlers = handlers;
  installChoiceControlShortcuts(handlers);
  if (!detachedKeybindingHooksInstalled && globalThis.Hooks?.on) {
    detachedKeybindingHooksInstalled = true;
    globalThis.Hooks.on("renderApplicationV2", (_app, element) => {
      if (element?.ownerDocument) attachKeybindingDocument(element.ownerDocument);
    });
    globalThis.Hooks.on("renderChatMessageHTML", (_msg, html) => {
      if (html?.ownerDocument) attachKeybindingDocument(html.ownerDocument);
    });
  }
}

/** Inputs Foundry leaves to typing; a checkbox, radio button, slider or select is not one of them for this system. */
const TEXT_INPUTS = new Set(["text", "search", "number", "email", "password", "tel", "url", "date", "time"]);
// A button inside a form counts as a form field to Foundry too, so sheet buttons (a step tile, End turn) are included.
const choiceControl = node =>
  node?.tagName === "SELECT" ||
  (node?.tagName === "BUTTON" && !!node.closest?.("form")) ||
  (node?.tagName === "INPUT" && !TEXT_INPUTS.has(String(node.type).toLowerCase()));

/**
 * Install per-document click focus-release and choice-control shortcut listeners once per document,
 * releasing them automatically when a detached window closes.
 * Foundry v14's WindowManager#applyHarness already calls game.keyboard._activateListeners(document)
 * on every detached window, so this listener only handles targets Foundry's KeyboardManager#hasFocus
 * ignores (choice controls, form buttons, console search, and typing targets for mySheet) plus the
 * HUD peek exception, ensuring no handler can fire twice even when it returns false.
 */
export function attachKeybindingDocument(doc, handlers = registeredHandlers) {
  if (!doc?.addEventListener || attachedKeybindingDocs.has(doc)) return false;
  const win = doc.defaultView ?? globalThis;
  const Controller =
    typeof win?.AbortController === "function" && win.AbortController.prototype?.abort
      ? win.AbortController
      : AbortController;
  const controller = new Controller();
  attachedKeybindingDocs.set(doc, controller);
  const cleanup = () => {
    controller.abort();
    attachedKeybindingDocs.delete(doc);
  };
  if (doc !== globalThis.document && win?.addEventListener) {
    win.addEventListener("pagehide", cleanup, { once: true, signal: controller.signal });
  }
  const schedule = win?.setTimeout?.bind(win) ?? setTimeout;
  doc.addEventListener("click", event => schedule(() => releaseFocusAfterClick(event), 0), {
    signal: controller.signal
  });
  doc.addEventListener(
    "keydown",
    event => {
      if (handledShortcutEvents.has(event)) return;
      const choice = choiceControl(event.target);
      const hudButton = event.target?.tagName === "BUTTON" && !!event.target?.closest?.(".spycraft2");
      const typing =
        event.target?.tagName === "TEXTAREA" ||
        event.target?.isContentEditable ||
        (event.target?.tagName === "INPUT" && TEXT_INPUTS.has(String(event.target.type).toLowerCase()));
      if (event.repeat || (!choice && !hudButton && !typing) || !(event.altKey || event.ctrlKey || event.metaKey))
        return;
      const held = new Set(
        [event.altKey && "Alt", event.ctrlKey && "Control", event.shiftKey && "Shift", event.metaKey && "Meta"].filter(
          Boolean
        )
      );
      for (const { id, restricted, onDown } of handlers) {
        // The GC Console opens with the focus in its tool search: the GC's turn keys (Alt+N, Alt+1…) work from there.
        const consoleSearch = !!event.target?.closest?.(".sc2-tool-search") && event.altKey && !event.ctrlKey;
        const allowPeekFromHud = hudButton && id === TACTICAL_PEEK_KEYBINDING;
        if (!choice && !consoleSearch && !allowPeekFromHud && !(typing && id === "mySheet")) continue;
        if (restricted && !game.user?.isGM) continue;
        const keys = game.keybindings.get?.("spycraft2", id) ?? [];
        const match = keys.some(
          binding =>
            binding.key === event.code &&
            (binding.modifiers ?? []).length === held.size &&
            (binding.modifiers ?? []).every(modifier => held.has(modifier))
        );
        if (!match) continue;
        handledShortcutEvents.add(event);
        if (onDown({ event }) !== false) {
          event.preventDefault();
          event.stopPropagation();
        }
        return;
      }
    },
    { capture: true, signal: controller.signal }
  );
  return true;
}

/**
 * Foundry runs no shortcut while focus is in a form field, so a keyboard user who just ticked a box would have to
 * leave it first. The system's own modified shortcuts (Alt+C, Alt+E…) also work from a checkbox or select.
 */
function installChoiceControlShortcuts(handlers) {
  attachKeybindingDocument(globalThis.document, handlers);
}
