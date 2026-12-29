import { characterName } from "../rules/token-numbers.mjs";
import { TARGET_NAME_SLOT, isTargetGCHidden } from "../rules/target-visibility.mjs";
import { setConditionStatus } from "../rules/condition-status.mjs";
import { queueResources } from "../services/transactions.mjs";
import { isLeadGM } from "../writers.mjs";
import { loc } from "../i18n.mjs";
import { Refusal } from "../error-notices.mjs";
import { withUndo } from "./undo.mjs";

const pendingOf = message => message?.flags?.spycraft2?.flatFootedEnd;
const flatFooted = actor => actor?.statuses?.has?.("flat-footed") || actor?.statuses?.has?.("flatFooted");
// Bind a delayed delivery to these condition sources, so a later instance is never removed by an old hit.
const sourcesOf = actor =>
  JSON.stringify(
    [...(actor.appliedEffects ?? actor.effects ?? [])]
      .filter(effect => effect.statuses?.has?.("flat-footed") || effect.statuses?.has?.("flatFooted"))
      .map(effect => [
        effect.id,
        effect.flags?.spycraft2?.conditionOperation ?? null,
        effect.duration?.startTime ?? null
      ])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
  );

/** Where the started combat stands now, so a later step can tell whether a character's turn has come round since. */
export function combatTurnMark() {
  const combat = globalThis.game?.combat;
  return combat?.started
    ? {
        combatUuid: combat.uuid,
        round: combat.round,
        turn: combat.turn ?? 0,
        order: [...(combat.turns ?? [])].map(c => c.id ?? null)
      }
    : null;
}

/**
 * Whether the actor's turn has come round since the mark was taken (its flat-footedness may have ended on its own by
 * now), or the marked combat has ended or been deleted. False with no mark, or when the actor is not in the marked
 * combat. If combatants were added, removed or re-sorted since the mark, the old position cannot be read against the
 * new order, so this answers true too. A skipped turn (reeling, surprise) still counts, so callers leave the decision
 * to the GC when this is true.
 */
const sameOrder = (order, turns) => order.length === turns.length && turns.every((c, i) => (c.id ?? null) === order[i]);

export function turnStartedSince(mark, actor) {
  if (!mark) return false;
  const combat = [...(globalThis.game?.combats ?? [])].find(c => c.uuid === mark.combatUuid);
  if (!combat?.started) return true;
  const turns = [...(combat.turns ?? [])],
    n = turns.length,
    index = turns.findIndex(c => c.actor?.uuid === actor?.uuid);
  if (index < 0 || !n) return false;
  if (mark.order && !sameOrder(mark.order, turns)) return true;
  const from = mark.round * n + mark.turn,
    to = combat.round * n + (combat.turn ?? 0),
    next = from + ((((index - from) % n) + n) % n || n);
  return next <= to;
}

export async function queueFlatFootedEnd(message, target) {
  const check = message?.flags?.spycraft2;
  if (!check?.attackResolution?.hit || check.attackResolution.targetUuid !== target.uuid || !flatFooted(target))
    return false;
  if (pendingOf(message)) return pendingOf(message).state === "waiting";
  const combat = globalThis.game?.combat;
  await message.update({
    "flags.spycraft2.flatFootedEnd": {
      state: "waiting",
      targetUuid: target.uuid,
      attackerUuid: check.actorUuid,
      sources: sourcesOf(target),
      combat: combat?.started ? { uuid: combat.uuid, round: combat.round } : null
    }
  });
  return true;
}

/**
 * Whether the user plays the attacker a card names: Foundry's own ownership test, which a GC always passes. Only a
 * world actor (or a token's actor) counts; a player owns other documents too, such as the cards they post.
 */
async function playsAttacker(user, attackerUuid) {
  const named = typeof attackerUuid === "string" && attackerUuid ? await fromUuid(attackerUuid) : null,
    attacker = named?.documentName === "Token" ? named.actor : named;
  return attacker?.documentName === "Actor" && !attacker.pack && attacker.testUserPermission?.(user, "OWNER") === true;
}

/**
 * Whether the card may speak for its attacker. A card's flags are whatever its author wrote, and any player may
 * post a card; the author is the one part Foundry's server vouches for. So the card counts when a GC wrote it or its
 * author plays the attacker it names. A card whose author is gone counts for nobody.
 */
async function postedForAttacker(message, attackerUuid) {
  const author = message?.author;
  if (!author) return false;
  return author.isGM === true || (await playsAttacker(author, attackerUuid));
}

/**
 * End the target's flat-footedness for a waiting hit, on a GC's client. `sender` is the player a relayed request
 * came from: a request is answered only for the card's author or the attacker's player. The card itself is checked
 * whoever asks, so the lead GC's own sweep of waiting cards holds to the same rule.
 */
export async function deliverFlatFootedEnd(message, { sender = null } = {}) {
  const asked = pendingOf(message);
  if (!globalThis.game?.user?.isGM || asked?.state !== "waiting") return false;
  if (sender && !sender.isGM && message.author?.id !== sender.id && !(await playsAttacker(sender, asked.attackerUuid)))
    throw new Refusal(loc`Only the attacker's own player can ask the GC to end this condition.`);
  const target = await fromUuid(asked.targetUuid);
  const actor = target?.actor ?? target;
  return queueResources(
    [actor],
    async () => {
      const pending = pendingOf(message),
        check = message?.flags?.spycraft2;
      if (pending?.state !== "waiting") return false;
      const combat = pending.combat && [...(game.combats ?? [])].find(row => row.uuid === pending.combat.uuid);
      // Asked before anything the card says about the hit: a card that fails this is left for the GC.
      const trusted = check?.checkKind === "attack" && (await postedForAttacker(message, pending.attackerUuid));
      const valid =
        !check?.superseded &&
        check?.attackResolution?.hit &&
        check.attackResolution.targetUuid === pending.targetUuid &&
        check.actorUuid === pending.attackerUuid &&
        actor &&
        (!pending.combat || (combat?.started && combat.round === pending.combat.round));
      if (!trusted || !valid || (flatFooted(actor) && sourcesOf(actor) !== pending.sources)) {
        await message.update({
          "flags.spycraft2.flatFootedEnd": {
            ...pending,
            state: "review",
            reason: trusted
              ? loc`The original hit, round or flat-footed source changed. The GC must review this condition.`
              : loc`This card is not an attack posted by its attacker's own player. If the hit stands, the GC clears flat-footed on the target.`
          }
        });
        return false;
      }
      if (flatFooted(actor)) {
        const targetHidden = check?.attackResolution?.targetNameHidden === true || isTargetGCHidden(actor);
        await withUndo(
          [actor],
          loc`Hit ends ${targetHidden ? loc`the target` : characterName(actor)}'s flat-footedness`,
          () => setConditionStatus(actor, "flat-footed", false, { label: loc`Flat-footed`, aliases: ["flatFooted"] }),
          {
            flatFootedEndAttackUuid: message.uuid,
            ...(targetHidden
              ? {
                  targetNameHidden: true,
                  labelTemplate: loc`Hit ends ${TARGET_NAME_SLOT}'s flat-footedness`
                }
              : {})
          }
        );
      }
      await message.update({ "flags.spycraft2.flatFootedEnd": { ...pending, state: "complete" } });
      return true;
    },
    { background: true, messages: [message] }
  );
}

export async function flushFlatFootedEnds() {
  if (!isLeadGM()) return [];
  return Promise.all(
    [...(game.messages ?? [])]
      .filter(message => pendingOf(message)?.state === "waiting")
      .map(async message => {
        try {
          return await deliverFlatFootedEnd(message);
        } catch (error) {
          await message.update({
            "flags.spycraft2.flatFootedEnd": { ...pendingOf(message), state: "review", reason: error.message }
          });
          globalThis.ui?.notifications?.warn?.(error.message);
          return false;
        }
      })
  );
}
const resume = () =>
  flushFlatFootedEnds().catch(error => {
    globalThis.ui?.notifications?.warn?.(error.message);
  });
for (const hook of ["ready", "userConnected", "canvasReady"]) globalThis.Hooks?.on?.(hook, resume);
globalThis.Hooks?.on?.("updateChatMessage", message => {
  if (isLeadGM() && pendingOf(message)?.state === "waiting") resume();
});
