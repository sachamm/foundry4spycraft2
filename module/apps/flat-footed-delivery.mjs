import { characterName } from "../rules/token-numbers.mjs";
import { setConditionStatus } from "../rules/condition-status.mjs";
import { queueResources } from "../services/transactions.mjs";
import { isLeadGM } from "../writers.mjs";
import { loc } from "../i18n.mjs";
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

export async function deliverFlatFootedEnd(message) {
  if (!globalThis.game?.user?.isGM || pendingOf(message)?.state !== "waiting") return false;
  const target = await fromUuid(pendingOf(message).targetUuid);
  const actor = target?.actor ?? target;
  return queueResources(
    [actor],
    async () => {
      const pending = pendingOf(message),
        check = message?.flags?.spycraft2;
      if (pending?.state !== "waiting") return false;
      const combat = pending.combat && [...(game.combats ?? [])].find(row => row.uuid === pending.combat.uuid);
      const valid =
        !check?.superseded &&
        check?.attackResolution?.hit &&
        check.attackResolution.targetUuid === pending.targetUuid &&
        check.actorUuid === pending.attackerUuid &&
        actor &&
        (!pending.combat || (combat?.started && combat.round === pending.combat.round));
      if (!valid || (flatFooted(actor) && sourcesOf(actor) !== pending.sources)) {
        await message.update({
          "flags.spycraft2.flatFootedEnd": {
            ...pending,
            state: "review",
            reason: loc`The original hit, round or flat-footed source changed. The GC must review this condition.`
          }
        });
        return false;
      }
      if (flatFooted(actor))
        await withUndo(
          [actor],
          loc`Hit ends ${characterName(actor)}'s flat-footedness`,
          () => setConditionStatus(actor, "flat-footed", false, { label: loc`Flat-footed`, aliases: ["flatFooted"] }),
          { flatFootedEndAttackUuid: message.uuid }
        );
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
