/**
 * Open skill checks close by themselves when play has plainly moved on: the same character rolls again, or that
 * character's turn in combat ends. Only a card that asks nothing more is closed (no spend or critical request waiting,
 * no threat, error or class outcome to confirm); every other card stays for the GC. A card closed here is narrated, so
 * the GC can reopen it. An attack closes too once damage has been rolled for every hit. The lead GC's client does
 * this, one card at a time.
 */
import { isLeadGM } from "../writers.mjs";
import { attackDamageDone, narrateReady } from "../rules/narration.mjs";

const SCAN = 200;
let chain = Promise.resolve(0);

const listOf = game => (Array.isArray(game.messages?.contents) ? game.messages.contents : [...(game.messages ?? [])]);

/**
 * Close this character's open skill checks that ask nothing more, leaving `except` (the card just posted) alone. The
 * cards are picked now: one posted while this waits its turn is not among them.
 */
export function closeOpenRolls({ actorUuid, except = null, reason }, game = globalThis.game) {
  if (!isLeadGM(game) || !actorUuid) return Promise.resolve(0);
  const cards = listOf(game)
    .slice(-SCAN)
    .filter(
      message =>
        message !== except &&
        !(except?.id && message.id === except.id) &&
        message.flags?.spycraft2?.actorUuid === actorUuid
    );
  if (!cards.length) return Promise.resolve(0);
  chain = chain.catch(() => 0).then(() => close(cards, { actorUuid, reason }));
  return chain;
}

async function close(cards, { actorUuid, reason }) {
  const actor = globalThis.fromUuidSync?.(actorUuid);
  if (!actor) return 0;
  let closed = 0;
  for (const message of cards) {
    const check = message.flags?.spycraft2;
    // A card the GC opened again stays open until the GC narrates it.
    if (!check || check.keptOpen || !narrateReady(check, actor, { marked: false })) continue;
    try {
      if (await actor.finishCheck(message, { narrate: true, closedBy: reason })) closed++;
    } catch (error) {
      // A card that cannot be closed now stays open for the GC.
      console.error(error);
    }
  }
  return closed;
}

/**
 * A damage card was posted: the attack it answers closes once every hit has its damage card and nothing else waits
 * on it. Nothing could be spent on that attack any more, so this only takes it off the GC's list.
 */
export function closeDamagedAttack(damage, game = globalThis.game) {
  const uuid = damage?.flags?.spycraft2?.sourceAttack?.uuid;
  if (!isLeadGM(game) || damage.flags.spycraft2.checkKind !== "damage" || !uuid) return Promise.resolve(0);
  const list = listOf(game),
    attack = list.find(message => message.uuid === uuid);
  if (!attack) return Promise.resolve(0);
  chain = chain
    .catch(() => 0)
    .then(async () => {
      const check = attack.flags?.spycraft2,
        cards = listOf(game).filter(
          message =>
            message.flags?.spycraft2?.checkKind === "damage" && message.flags.spycraft2.sourceAttack?.uuid === uuid
        ).length,
        actor = globalThis.fromUuidSync?.(check?.actorUuid);
      if (!actor || !attackDamageDone(check, cards)) return 0;
      try {
        return (await actor.finishCheck(attack, { narrate: true, closedBy: "damage" })) ? 1 : 0;
      } catch (error) {
        console.error(error);
        return 0;
      }
    });
  return chain;
}

/**
 * The character whose turn a combat update ends, or null when the turn did not move forward. `from` is where the
 * combat stood before the update ({ combatantId, round, turn }); stepping back a turn ends nobody's.
 */
export function turnEnded(combat, changed, options = {}) {
  if (!combat?.started || !(Object.hasOwn(changed ?? {}, "turn") || Object.hasOwn(changed ?? {}, "round"))) return null;
  const from = options.spycraft2TurnFrom ?? combat.previous;
  if (!from?.combatantId) return null;
  const forward =
    Number(combat.round) > Number(from.round) ||
    (Number(combat.round) === Number(from.round) && Number(combat.turn) > Number(from.turn));
  if (!forward) return null;
  return combat.combatants?.get?.(from.combatantId)?.actor?.uuid ?? null;
}

export function installAutoClose() {
  Hooks.on("createChatMessage", message => {
    const check = message.flags?.spycraft2;
    if (check?.checkKind === "damage") return void closeDamagedAttack(message).catch(console.error);
    if (!check?.actorUuid || !["skill", "attack"].includes(check.checkKind)) return;
    // A reroll replaces its card by itself, and a roll that answers an earlier card leaves that card as it is.
    if (check.rerollOf) return;
    closeOpenRolls({ actorUuid: check.actorUuid, except: message, reason: "newRoll" }).catch(console.error);
  });
  Hooks.on("preUpdateCombat", (combat, changed, options) => {
    if (Object.hasOwn(changed, "turn") || Object.hasOwn(changed, "round"))
      options.spycraft2TurnFrom = {
        combatantId: combat.combatant?.id ?? null,
        round: combat.round,
        turn: combat.turn
      };
  });
  Hooks.on("updateCombat", (combat, changed, options) => {
    const actorUuid = turnEnded(combat, changed, options);
    if (actorUuid) closeOpenRolls({ actorUuid, reason: "turn" }).catch(console.error);
  });
}
