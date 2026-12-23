/**
 * A player's own undo of an action-die spend, or of a die rolled by itself, while the roll is still open
 * (docs/design/player-experience.md §6.2). The rules for when it is allowed live with the spend ledger
 * (module/documents/actor/roll-spends.mjs); this module decides which client makes the change.
 *
 *  - The player wrote the card and owns its roller: their own client makes it.
 *  - Otherwise (their die on another player's roll): the GC's client makes it, with no question put to the GC. It
 *    checks the same open-roll rules again, against the player who asked, and notes the undo under that player.
 *  - With no GC connected, that second case is refused before any die is returned.
 */
import { Refusal } from "../error-notices.mjs";
import { loc } from "../i18n.mjs";
import {
  actionDieVoidRefusal,
  ownerVoidRefusal,
  ownerVoidsHere,
  voidActionDieRoll,
  voidCardSpend,
  waitsForGC
} from "../documents/actor/roll-spends.mjs";
import { cardEntries } from "../rules/roll-ledger.mjs";
import { askGC, gcAvailable, registerRelay } from "./gc-relay.mjs";

const messageFor = id =>
  globalThis.game?.messages?.get?.(
    String(id ?? "")
      .split(".")
      .at(-1)
  ) ?? null;

/** Undo this player's spend on a roll card: here when this client can, else through the GC's client. */
export async function undoOwnSpend(message, actorUuid, id, { user = globalThis.game?.user } = {}) {
  const refusal = ownerVoidRefusal(message, actorUuid, id, user);
  if (refusal) throw new Refusal(refusal);
  if (ownerVoidsHere(message, user)) return voidCardSpend(message, actorUuid, id);
  if (!gcAvailable()) throw new Refusal(waitsForGC());
  return askGC("undoOwnSpend", { messageId: message.id, actorUuid, id });
}

/** Undo a die this player rolled by itself. */
export async function undoOwnActionDie(message, { user = globalThis.game?.user } = {}) {
  const refusal = actionDieVoidRefusal(message, user);
  if (refusal) throw new Refusal(refusal);
  if (ownerVoidsHere(message, user)) return voidActionDieRoll(message);
  if (!gcAvailable()) throw new Refusal(waitsForGC());
  return askGC("undoOwnActionDie", { messageId: message.id });
}

/**
 * The spends on a card this player may undo now: one per spend (a spend's surcharge and its die are one group).
 * @returns {{actorUuid: string, id: string, count: number, name: string}[]}
 */
export function ownUndoableSpends(message, user = globalThis.game?.user) {
  if (!user || user.isGM || !message?.flags?.spycraft2?.actorUuid) return [];
  const seen = new Set(),
    spends = [];
  for (const { actor, entry } of cardEntries(message)) {
    if (entry.state !== "spent" || seen.has(entry.group)) continue;
    if (ownerVoidRefusal(message, actor.uuid, entry.id, user)) continue;
    seen.add(entry.group);
    spends.push({ actorUuid: actor.uuid, id: entry.id, count: entry.count, name: actor.name });
  }
  return spends;
}

// No `describe`: the GC's client runs these without a question in chat. What the player may do is checked here
// in full, against the player who asked.
registerRelay("undoOwnSpend", {
  async run({ messageId, actorUuid, id } = {}, user) {
    const message = messageFor(messageId);
    if (!message) throw new Refusal(loc`That roll is no longer in the chat log.`);
    const refusal = ownerVoidRefusal(message, actorUuid, id, user);
    if (refusal) throw new Refusal(refusal);
    await voidCardSpend(message, actorUuid, id, { owner: user });
    return true;
  }
});
registerRelay("undoOwnActionDie", {
  async run({ messageId } = {}, user) {
    const message = messageFor(messageId);
    if (!message) throw new Refusal(loc`That roll is no longer in the chat log.`);
    const refusal = actionDieVoidRefusal(message, user);
    if (refusal) throw new Refusal(refusal);
    await voidActionDieRoll(message, { owner: user });
    return true;
  }
});
