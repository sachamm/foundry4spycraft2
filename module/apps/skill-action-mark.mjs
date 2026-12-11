import { loc } from "../i18n.mjs";
import { refuse } from "../error-notices.mjs";
import { queueResources } from "../services/transactions.mjs";
import { giveBackHalfActions, halfActionsSpent, markActionSpent } from "./gc/combat.mjs";

/**
 * A skill check never spends the turn's actions by itself (Sacha's ruling, 2026-12-10): many checks in a fight are
 * free or reactions. A check whose listed time is one half or one full action offers a button on its card instead.
 */
export function skillActionKind(time = "") {
  const match = /^\s*1\s+(half|full)\s+action\b/i.exec(String(time));
  return match ? match[1].toLowerCase() : null;
}

/** The acting combatant, when it is still the turn this card's check was rolled in. */
function rolledTurn(message, combat = globalThis.game?.combat) {
  const check = message?.flags?.spycraft2;
  const combatant = combat?.started ? combat.combatant : null;
  if (check?.checkKind !== "skill" || !combatant?.actor) return null;
  const speaker = message.speaker ?? {};
  const same = speaker.token
    ? speaker.token === combatant.tokenId
    : !!speaker.actor && speaker.actor === combatant.actor.id;
  // Only on the turn the check was rolled in: an old card does not offer to spend, or give back, a later turn.
  const turn = check.actionTurn;
  if (!turn || turn.combatId !== combat.id || turn.round !== combat.round || turn.combatantId !== combatant.id)
    return null;
  return same ? combatant : null;
}

/** Whether an earlier roll of the same check (this card rerolls it) already carries the mark. */
function markedBefore(check) {
  let uuid = check?.rerollOf;
  for (let step = 0; uuid && step < 8; step++) {
    let earlier;
    try {
      earlier = globalThis.fromUuidSync?.(uuid)?.flags?.spycraft2 ?? null;
    } catch {
      earlier = null;
    }
    if (earlier?.actionMarked) return true;
    uuid = earlier?.rerollOf;
  }
  return false;
}

/** The combatant whose turn it is, when this card is that character's own skill check with its action unmarked. */
export function markableTurn(message, combat = globalThis.game?.combat) {
  const check = message?.flags?.spycraft2;
  // One mark for a check and its rerolls: a replaced card hands the offer to its replacement, and a replacement
  // offers nothing when a roll before it was marked.
  if (check?.actionMarked || check?.superseded || markedBefore(check)) return null;
  const kind = skillActionKind(check?.actionTime);
  const combatant = kind ? rolledTurn(message, combat) : null;
  return combatant ? { kind, combatant } : null;
}

/** The combatant a GC's Undo gives the marked action back to, while that turn lasts. */
export function undoableTurn(message, combat = globalThis.game?.combat) {
  return message?.flags?.spycraft2?.actionMarked ? rolledTurn(message, combat) : null;
}

export const markLabel = kind => (kind === "full" ? loc`Mark 1 full action spent` : loc`Mark 1 half action spent`);

/** Mark the card, then spend: one at a time for this character, with the card read again once it is our turn. */
export function markSkillAction(message) {
  const actor = markableTurn(message)?.combatant.actor;
  if (!actor) return Promise.resolve(refuse(loc`This turn has ended: mark the action on the tracker by hand.`));
  return queueResources(
    [actor],
    async () => {
      const now = markableTurn(message);
      if (!now) return refuse(loc`This action is already marked, or the turn has ended.`);
      const before = halfActionsSpent(now.combatant);
      // The card is marked first, so a second press finds nothing left to spend. Should the spend itself fail,
      // the mark comes off again: the card never claims what the tracker does not show.
      await message.update({ "flags.spycraft2.actionMarked": now.kind });
      try {
        await markActionSpent(now.combatant.actor, now.kind, { label: loc`Skill check` });
      } catch (error) {
        await message.update({ "flags.spycraft2.actionMarked": null });
        throw error;
      }
      // What the tracker took (less when the turn had less left), for the GC's Undo.
      const spent = Math.max(0, halfActionsSpent(now.combatant) - before);
      await message.update({ "flags.spycraft2.actionMarkSpent": spent });
      return spent;
    },
    { messages: [message] }
  );
}

/** The GC's Undo on the card: the half actions it took go back and the card offers the mark again. */
export function undoSkillAction(message) {
  const combatant = undoableTurn(message);
  if (!combatant) return Promise.resolve(refuse(loc`This turn has ended: nothing is left to give back.`));
  return queueResources(
    [combatant.actor],
    async () => {
      const check = message.flags?.spycraft2;
      if (!check?.actionMarked || !undoableTurn(message)) return refuse(loc`This mark was already undone.`);
      const spent = Number.isSafeInteger(check.actionMarkSpent) ? check.actionMarkSpent : 0;
      if (spent > 0) await giveBackHalfActions(combatant, spent);
      await message.update({ "flags.spycraft2.actionMarked": null, "flags.spycraft2.actionMarkSpent": null });
      return spent;
    },
    { messages: [message] }
  );
}

function cardButton(label, run) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.addEventListener("click", async event => {
    event.preventDefault();
    button.disabled = true;
    try {
      await run();
    } catch (error) {
      refuse(error.message);
    } finally {
      button.disabled = false;
    }
  });
  return button;
}

/** The button under a skill check rolled on the character's own turn (the `renderChatMessageHTML` hook). */
export function renderSkillActionMark(message, html) {
  const root = html instanceof HTMLElement ? html : html?.[0];
  const content = root?.querySelector(".message-content");
  if (!content || content.querySelector("[data-spycraft2-action-mark]")) return;
  const check = message?.flags?.spycraft2;
  const holder = document.createElement("div");
  holder.className = "spycraft2 chat-note";
  if (check?.checkKind === "skill" && check.actionMarked) {
    holder.dataset.spycraft2ActionMark = "done";
    const done = document.createElement("span");
    done.textContent =
      check.actionMarked === "full" ? loc`1 full action marked spent.` : loc`1 half action marked spent.`;
    holder.append(done);
    // Any write from a card can be undone by the GC on that card (style guide 8.3), while the turn lasts.
    if (globalThis.game?.user?.isGM && undoableTurn(message)) {
      const undo = cardButton(loc`Undo`, () => undoSkillAction(message));
      undo.title = loc`Give the marked action back on the tracker`;
      holder.append(" ", undo);
    }
    content.append(holder);
    return;
  }
  const turn = markableTurn(message);
  if (!turn || !turn.combatant.isOwner || !(message.isAuthor || globalThis.game?.user?.isGM)) return;
  const button = cardButton(markLabel(turn.kind), () => markSkillAction(message));
  button.dataset.spycraft2ActionMark = turn.kind;
  button.title = loc`Skill checks do not spend the turn's actions by themselves. Press to mark this one on the tracker.`;
  holder.append(button);
  content.append(holder);
}

export function installSkillActionMark() {
  Hooks.on("renderChatMessageHTML", renderSkillActionMark);
  // The offer follows the turn: redraw recent skill cards when the turn or round moves on.
  Hooks.on("updateCombat", (_combat, changed) => {
    if (!Object.hasOwn(changed, "turn") && !Object.hasOwn(changed, "round")) return;
    for (const message of globalThis.game?.messages?.contents?.slice(-30) ?? [])
      if (message.flags?.spycraft2?.checkKind === "skill" && message.flags.spycraft2.actionTurn)
        globalThis.ui?.chat?.updateMessage?.(message);
  });
}
