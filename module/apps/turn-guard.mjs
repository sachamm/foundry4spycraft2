/**
 * Guards around a character's own turn, shared by the agent sheet and the keyboard shortcuts: which combatant a sheet
 * speaks for, a second press before End turn gives up unspent half actions, and a check that a dialog opened on one
 * turn is not confirmed on another.
 */
import { loc } from "../i18n.mjs";
import { actionBudget, HALF_ACTIONS_PER_TURN } from "../rules/action-budget.mjs";

/** How long a first End turn press stays armed. */
export const END_TURN_GUARD_MS = 12000;

/**
 * The combatant a sheet's character is in a fight: its own token's combatant first, then the acting combatant of the
 * fight in view when that is this character, then any combatant of that fight, then one in another fight.
 *
 * A combatant is matched on its token when the sheet is a token's, and otherwise on its actor's own identity. An
 * unlinked token has an actor of its own, so the world actor's sheet never takes a combatant made from an unlinked
 * copy of it, and one unlinked copy never takes a sibling's.
 */
export function resolveCombatant(
  actor,
  {
    token = null,
    active = globalThis.game?.combat ?? null,
    combats = globalThis.game?.combats ?? [],
    started = true
  } = {}
) {
  if (!actor) return null;
  const usable = combat => !!combat && (!started || combat.started === true);
  const own = token?.combatant ?? null;
  if (own && usable(own.parent ?? own.combat)) return own;
  const sceneOf = entry => entry?.sceneId ?? entry?.parent?.scene?.id ?? null;
  const matches = entry => {
    if (!entry) return false;
    if (token) {
      const sameToken =
        entry.tokenId === token.id && (!sceneOf(entry) || !token.parent?.id || sceneOf(entry) === token.parent.id);
      // A linked token shares its actor with every other token of that actor.
      return sameToken || (token.actorLink === true && entry.actor?.uuid === actor.uuid);
    }
    return entry.actor?.uuid === actor.uuid;
  };
  const inFight = combat =>
    usable(combat)
      ? matches(combat.combatant)
        ? combat.combatant
        : ([...(combat.combatants ?? [])].find(matches) ?? null)
      : null;
  const first = inFight(active);
  if (first) return first;
  for (const combat of combats) {
    if (combat === active) continue;
    const found = inFight(combat);
    if (found) return found;
  }
  return null;
}

/** Half actions a combatant has left this turn, a Press counted. */
export function halfActionsOpen(combatant) {
  if (!combatant) return 0;
  const round = combatant.parent?.round ?? 0,
    fluid = combatant.flags?.spycraft2?.fluid,
    pressed = fluid?.pressed && fluid.round === round ? 1 : 0,
    used = Number(actionBudget(combatant.flags?.spycraft2?.actions, { round }).used) || 0;
  return Math.max(0, HALF_ACTIONS_PER_TURN + pressed - used);
}

const armed = new Map();
// A second press already given: it stands for a further 12 seconds, so a press that answers another warning on the
// same turn (damage not applied, an attack not resolved) is not asked about the half actions again.
const answered = new Map();
const guardKey = (combat, combatant, left) =>
  JSON.stringify([combat?.id ?? "", combatant?.id ?? "", combat?.round ?? 0, combat?.turn ?? 0, left]);
const sweep = now => {
  for (const held of [armed, answered]) for (const [key, until] of held) if (until <= now) held.delete(key);
};

/** Whether End turn is armed for this exact turn and count of unspent half actions. */
export function endTurnArmed(combat, combatant, left = halfActionsOpen(combatant), now = Date.now()) {
  sweep(now);
  return armed.has(guardKey(combat, combatant, left));
}

/**
 * One End turn press, from the sheet's button or the keyboard shortcut. With half actions unspent the first press only
 * arms the guard; a second within 12 seconds, on the same turn with the same count left, ends the turn. A turn with
 * nothing left, a readied action to finish, or a character unable to act (`bypass`) ends at once.
 * @returns {{proceed: boolean, armedNow: boolean, left: number, label: string}}
 */
export function pressEndTurn(
  combat,
  combatant,
  { left = halfActionsOpen(combatant), bypass = false, now = Date.now() } = {}
) {
  sweep(now);
  const key = guardKey(combat, combatant, left);
  if (bypass || left <= 0 || answered.has(key)) return { proceed: true, armedNow: false, left, label: "" };
  if (armed.has(key)) {
    armed.delete(key);
    answered.set(key, now + END_TURN_GUARD_MS);
    return { proceed: true, armedNow: false, left, label: "" };
  }
  // An offer made for another count of half actions on this turn is withdrawn: only the newest one stands.
  const own = JSON.stringify([combat?.id ?? "", combatant?.id ?? ""]).slice(0, -1);
  for (const held of [armed, answered])
    for (const other of [...held.keys()]) if (other.startsWith(own + ",")) held.delete(other);
  armed.set(key, now + END_TURN_GUARD_MS);
  return { proceed: false, armedNow: true, left, label: giveUpLabel(left) };
}

/** Forget every armed press (a fight ended, or a test starts clean). */
export const clearEndTurnGuard = () => {
  armed.clear();
  answered.clear();
};

/** What the armed End turn button says. */
export const giveUpLabel = left =>
  left === 1 ? loc`Give up 1 half action & end turn` : loc`Give up ${left} half actions & end turn`;

/** What a first press announces: what a second press gives up, and for how long it is offered. */
export const giveUpNotice = left =>
  left === 1
    ? loc`1 half action is unspent. Press End turn again within 12 seconds to give it up and end the turn.`
    : loc`${left} half actions are unspent. Press End turn again within 12 seconds to give them up and end the turn.`;

/**
 * Where a character stands in its fight when a confirmation dialog opens, or null outside a running fight.
 * @returns {{combatId: string, combatantId: string, round: number, turn: number, halfActionsLeft: number, actorUuid: string}|null}
 */
export function combatStamp(actor, combatant = resolveCombatant(actor)) {
  const combat = combatant?.parent ?? null;
  if (!actor || !combatant || combat?.started !== true) return null;
  return {
    combatId: combat.id,
    combatantId: combatant.id,
    round: combat.round,
    turn: combat.turn,
    actingId: combat.combatant?.id ?? null,
    halfActionsLeft: halfActionsOpen(combatant),
    actorUuid: actor.uuid
  };
}

/**
 * Why a dialog stamped earlier can no longer be confirmed, or "" while the fight still stands where the dialog found
 * it. A dialog opened outside a fight has no stamp and is never stale.
 */
export function staleStampReason(stamp, { combats = globalThis.game?.combats } = {}) {
  if (!stamp) return "";
  const combat = combats?.get?.(stamp.combatId);
  if (combat?.started !== true) return loc`The fight ended while this was open. Close it; nothing was changed.`;
  const combatant = combat.combatants?.get?.(stamp.combatantId);
  if (!combatant || combatant.actor?.uuid !== stamp.actorUuid)
    return loc`This character left the fight while this was open. Close it; nothing was changed.`;
  const acting = combat.combatant?.id ?? null;
  if (combat.round !== stamp.round || combat.turn !== stamp.turn || (stamp.actingId ?? acting) !== acting)
    return loc`The turn moved on while this was open. Close it and start again on the current turn.`;
  if (halfActionsOpen(combatant) !== stamp.halfActionsLeft)
    return loc`The half actions left this turn changed while this was open. Close it and start again.`;
  return "";
}
