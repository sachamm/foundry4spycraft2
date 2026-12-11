/**
 * Open skill checks close by themselves when play has plainly moved on: the same character rolls again, or that
 * character's turn in combat ends. Only a card that asks nothing more is closed (no spend or critical request waiting,
 * no threat, error or class outcome to confirm); every other card stays for the GC. A card closed here is narrated, so
 * the GC can reopen it. The lead GC's client does this, one card at a time.
 */
import { isLeadGM } from "../writers.mjs";
import { narrateReady } from "../rules/narration.mjs";

const SCAN = 200;
let chain = Promise.resolve(0);

/** Close this character's open skill checks that ask nothing more, leaving `except` (the card just posted) alone. */
export function closeOpenRolls({ actorUuid, except = null, reason }, game = globalThis.game) {
  if (!isLeadGM(game) || !actorUuid) return Promise.resolve(0);
  chain = chain.catch(() => 0).then(() => close({ actorUuid, except, reason }, game));
  return chain;
}

async function close({ actorUuid, except, reason }, game) {
  const actor = globalThis.fromUuidSync?.(actorUuid);
  if (!actor) return 0;
  const list = Array.isArray(game.messages?.contents) ? game.messages.contents : [...(game.messages ?? [])];
  let closed = 0;
  for (const message of list.slice(-SCAN)) {
    if (message === except || (except?.id && message.id === except.id)) continue;
    const check = message.flags?.spycraft2;
    if (check?.actorUuid !== actorUuid || !narrateReady(check, actor, { marked: false })) continue;
    try {
      if (!(await actor.finishCheck(message, { narrate: true }))) continue;
      closed++;
      await message.update({ "flags.spycraft2.closedBy": reason });
    } catch (error) {
      // A card that cannot be closed now stays open for the GC.
      console.error(error);
    }
  }
  return closed;
}

/** The character whose turn a combat update ends, or null when the turn did not move. */
export function turnEnded(combat, changed, options = {}) {
  if (!combat?.started || !(Object.hasOwn(changed ?? {}, "turn") || Object.hasOwn(changed ?? {}, "round"))) return null;
  const id = options.spycraft2TurnFrom ?? combat.previous?.combatantId;
  if (!id || id === combat.combatant?.id) return null;
  return combat.combatants?.get?.(id)?.actor?.uuid ?? null;
}

export function installAutoClose() {
  Hooks.on("createChatMessage", message => {
    const check = message.flags?.spycraft2;
    if (!check?.actorUuid || !["skill", "attack"].includes(check.checkKind)) return;
    // A reroll replaces its card by itself, and a roll that answers an earlier card leaves that card as it is.
    if (check.rerollOf) return;
    void closeOpenRolls({ actorUuid: check.actorUuid, except: message, reason: "newRoll" });
  });
  Hooks.on("preUpdateCombat", (combat, changed, options) => {
    if (Object.hasOwn(changed, "turn") || Object.hasOwn(changed, "round"))
      options.spycraft2TurnFrom = combat.combatant?.id ?? null;
  });
  Hooks.on("updateCombat", (combat, changed, options) => {
    const actorUuid = turnEnded(combat, changed, options);
    if (actorUuid) void closeOpenRolls({ actorUuid, reason: "turn" });
  });
}
