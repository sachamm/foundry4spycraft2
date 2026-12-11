import { loc } from "../i18n.mjs";
import { refuse } from "../error-notices.mjs";
import { markActionSpent } from "./gc/combat.mjs";

/**
 * A skill check never spends the turn's actions by itself (Sacha's ruling, 2026-12-10): many checks in a fight are
 * free or reactions. A check whose listed time is one half or one full action offers a button on its card instead.
 */
export function skillActionKind(time = "") {
  const match = /^\s*1\s+(half|full)\s+action\b/i.exec(String(time));
  return match ? match[1].toLowerCase() : null;
}

/** The combatant whose turn it is, when this card is that character's own skill check. */
export function markableTurn(message, combat = globalThis.game?.combat) {
  const check = message?.flags?.spycraft2;
  if (check?.checkKind !== "skill" || check.actionMarked) return null;
  const kind = skillActionKind(check.actionTime);
  const combatant = combat?.started ? combat.combatant : null;
  if (!kind || !combatant?.actor) return null;
  const speaker = message.speaker ?? {};
  const same = speaker.token
    ? speaker.token === combatant.tokenId
    : !!speaker.actor && speaker.actor === combatant.actor.id;
  // Only on the turn the check was rolled in: an old card does not offer to spend a later turn.
  const turn = check.actionTurn;
  if (!turn || turn.combatId !== combat.id || turn.round !== combat.round || turn.combatantId !== combatant.id)
    return null;
  return same ? { kind, combatant } : null;
}

export const markLabel = kind => (kind === "full" ? loc`Mark 1 full action spent` : loc`Mark 1 half action spent`);

/** The button under a skill check rolled on the character's own turn (the `renderChatMessageHTML` hook). */
export function renderSkillActionMark(message, html) {
  const root = html instanceof HTMLElement ? html : html?.[0];
  const content = root?.querySelector(".message-content");
  if (!content || content.querySelector("[data-spycraft2-action-mark]")) return;
  const check = message?.flags?.spycraft2;
  if (check?.checkKind === "skill" && check.actionMarked) {
    const done = document.createElement("p");
    done.className = "spycraft2 chat-note";
    done.dataset.spycraft2ActionMark = "done";
    done.textContent =
      check.actionMarked === "full" ? loc`1 full action marked spent.` : loc`1 half action marked spent.`;
    content.append(done);
    return;
  }
  const turn = markableTurn(message);
  if (!turn || !turn.combatant.isOwner || !(message.isAuthor || globalThis.game?.user?.isGM)) return;
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.spycraft2ActionMark = turn.kind;
  button.textContent = markLabel(turn.kind);
  button.title = loc`Skill checks do not spend the turn's actions by themselves. Press to mark this one on the tracker.`;
  button.addEventListener("click", async event => {
    event.preventDefault();
    button.disabled = true;
    try {
      const now = markableTurn(message);
      if (!now) return refuse(loc`This turn has ended: mark the action on the tracker by hand.`);
      // The card is marked first: a second press, here or on another client, finds nothing left to spend. Should
      // the spend itself fail, the mark comes off again, so the card never claims what the tracker does not show.
      await message.update({ "flags.spycraft2.actionMarked": now.kind });
      try {
        await markActionSpent(now.combatant.actor, now.kind, { label: loc`Skill check` });
      } catch (error) {
        await message.update({ "flags.spycraft2.actionMarked": null });
        throw error;
      }
    } catch (error) {
      refuse(error.message);
      button.disabled = false;
    }
  });
  const holder = document.createElement("div");
  holder.className = "spycraft2 chat-note";
  holder.append(button);
  content.append(holder);
}

export function installSkillActionMark() {
  Hooks.on("renderChatMessageHTML", renderSkillActionMark);
  // The offer follows the turn: redraw recent skill cards when the turn or round moves on.
  Hooks.on("updateCombat", (_combat, changed) => {
    if (!Object.hasOwn(changed, "turn") && !Object.hasOwn(changed, "round")) return;
    for (const message of globalThis.game?.messages?.contents?.slice(-30) ?? [])
      if (message.flags?.spycraft2?.checkKind === "skill" && !message.flags.spycraft2.actionMarked)
        globalThis.ui?.chat?.updateMessage?.(message);
  });
}
