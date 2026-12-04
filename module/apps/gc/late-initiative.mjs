/**
 * A combatant who rolls Initiative after the round began, on a Count already passed, would sort above the turn and
 * lose the round. Such a late roller takes the next turn instead, once this round; the order then carries on from
 * where it was.
 *
 * The record lives on the combat (flags.spycraft2.late = { round, ids, resume }), so whoever presses Next turn, GC or
 * player, reads the same state.
 */
import { isLeadGM } from "../../writers.mjs";
import { loc } from "../../i18n.mjs";

/**
 * Where a forward turn change should go instead, or null to let it stand.
 * @param {{round:number, turn:number, nextTurn:number, nextRound:number, order:string[], late:object|null}} state
 * @returns {{turn:number, late:object|null}|null}
 */
export function lateTurnRedirect({ round, turn, nextTurn, nextRound, order, late }) {
  if (!late || late.round !== round) return null;
  // The round ends: whatever was owed this round is dropped.
  if (nextRound !== round) return { turn: nextTurn, late: null };
  const acting = order[turn];
  // A combatant who rolled on their own turn sorted to the top: after them comes whoever had still to act, or the
  // round's end when nobody had.
  if (late.current === acting && late.afterOwn) {
    const index = late.resume ? order.indexOf(late.resume) : -1;
    return index >= 0 ? { turn: index, late: null } : { turn: 0, round: round + 1, late: null };
  }
  // A late roller just had its turn: back to the one who would have come next.
  if (late.resume && late.current === acting) {
    const index = order.indexOf(late.resume);
    const rest = { ...late, current: null, resume: null };
    if (index >= 0) return { turn: index, late: rest };
    return { turn: nextTurn, late: rest };
  }
  const owed = (late.ids ?? []).filter(id => {
    const index = order.indexOf(id);
    return index >= 0 && index < nextTurn;
  });
  if (!owed.length) return null;
  const [first, ...others] = owed;
  return {
    turn: order.indexOf(first),
    late: {
      round,
      ids: [...others, ...(late.ids ?? []).filter(id => !owed.includes(id))],
      current: first,
      resume: late.resume ?? order[nextTurn] ?? null
    }
  };
}

/** Record that a combatant rolled late on a Count already passed this round. */
export function lateEntry(late, { round, id }) {
  const same = late?.round === round ? late : { round, ids: [] };
  return same.ids.includes(id) ? same : { ...same, ids: [...same.ids, id] };
}

/**
 * Whether this update gave a first Initiative to the combatant after the fight began. Read from the update's own data
 * (a flag the rolling client writes with the Count), which every client receives; custom update options may not
 * reach the GC's client when a player rolls.
 */
export const rolledLate = (combatant, options, changed = {}) =>
  !!combatant.parent?.started &&
  (Number.isFinite(changed?.flags?.spycraft2?.lateRoll) || (options?.spycraft2LateRolls ?? []).includes(combatant.id));

export function installLateInitiative() {
  // Only the client that rolls sees the Count before it was set, and only the lead GC records the late turn. The
  // rolling client marks the update itself, so the GC's client reads it from the changed data.
  Hooks.on("preUpdateCombatant", (combatant, changed, options) => {
    if (combatant.initiative === null && Number.isFinite(changed?.initiative) && combatant.parent?.started) {
      options.spycraft2LateRolls = [...(options.spycraft2LateRolls ?? []), combatant.id];
      foundry.utils.setProperty(changed, "flags.spycraft2.lateRoll", combatant.parent.round);
    }
  });
  Hooks.on("updateCombatant", async (combatant, changed, options) => {
    const combat = combatant.parent;
    if (!rolledLate(combatant, options, changed)) return;
    // The roller hears what happens next on their own screen.
    const passed = () => {
      const index = (combatant.parent?.turns ?? []).findIndex(entry => entry.id === combatant.id);
      return index >= 0 && index < (combatant.parent?.turn ?? 0);
    };
    if (!game.user?.isGM && combatant.isOwner && options?.spycraft2LateRolls?.includes?.(combatant.id) && passed())
      ui.notifications.info(
        loc`${combatant.name} rolled after their Count passed: they take the next turn once the GC records it.`
      );
    if (!isLeadGM()) return;
    // Who is acting is read before the order re-sorts: the roller's new place can take the current index before the
    // turn pointer follows the acting combatant.
    const actingId = combat.current?.combatantId ?? combat.combatant?.id;
    combat.setupTurns?.();
    const index = combat.turns.findIndex(entry => entry.id === combatant.id);
    // Rolled on their own turn: the order re-sorts them to the top, so the turn must go on from where it was, not
    // to the combatants after their new place who have already acted.
    if (index >= 0 && actingId === combatant.id) {
      const waiting = combat.turns.find(entry => entry.id !== combatant.id && entry.initiative === null);
      await combat.update({
        "flags.spycraft2.late": {
          round: combat.round,
          ids: [],
          current: combatant.id,
          resume: waiting?.id ?? null,
          afterOwn: true
        }
      });
      return;
    }
    // A Count still to come this round needs nothing; one already passed (before the acting combatant) is owed a turn.
    const actingIndex = combat.turns.findIndex(entry => entry.id === actingId);
    if (index < 0 || index >= (actingIndex >= 0 ? actingIndex : combat.turn)) return;
    await combat.update({
      "flags.spycraft2.late": lateEntry(combat.flags?.spycraft2?.late ?? null, {
        round: combat.round,
        id: combatant.id
      })
    });
    ui.notifications.info(game.i18n.format("SPYCRAFT.Console.LateTurn", { name: combatant.name }));
  });
  Hooks.on("preUpdateCombat", (combat, changed, options) => {
    if (!combat.started || options?.direction < 0 || options?.spycraft2KeepTurn) return;
    if (!Object.hasOwn(changed, "turn") && !Object.hasOwn(changed, "round")) return;
    const late = combat.flags?.spycraft2?.late ?? null;
    if (!late) return;
    const redirect = lateTurnRedirect({
      round: combat.round,
      turn: combat.turn,
      nextTurn: changed.turn ?? combat.turn,
      nextRound: changed.round ?? combat.round,
      order: combat.turns.map(entry => entry.id),
      late
    });
    if (!redirect) return;
    changed.turn = redirect.turn;
    if (redirect.round) changed.round = redirect.round;
    if (game.user?.isGM) {
      foundry.utils.setProperty(changed, "flags.spycraft2.late", redirect.late);
      return;
    }
    // A player may change only the turn of a combat: the new late record goes to the lead GC through the player's own
    // combatant, which they can write, and the GC stores it on the combat.
    const own = combat.combatant;
    if (own?.isOwner)
      own.update({ "flags.spycraft2.lateHandoff": { late: redirect.late, round: combat.round } }).catch(() => null);
  });
  // A late roll made while no GC was connected is caught up when the lead GC joins: the flag the roll wrote says so.
  Hooks.once("ready", async () => {
    const combat = game.combat;
    if (!combat?.started || !isLeadGM()) return;
    combat.setupTurns?.();
    let late = combat.flags?.spycraft2?.late ?? null;
    const before = JSON.stringify(late);
    for (const [index, entry] of (combat.turns ?? []).entries())
      if (entry.flags?.spycraft2?.lateRoll === combat.round && index < combat.turn)
        late = lateEntry(late, { round: combat.round, id: entry.id });
    if (JSON.stringify(late) !== before) await combat.update({ "flags.spycraft2.late": late });
  });
  Hooks.on("updateCombatant", async (combatant, changed) => {
    const handoff = changed?.flags?.spycraft2?.lateHandoff;
    if (!handoff || !isLeadGM()) return;
    const combat = combatant.parent;
    if (!combat || handoff.round !== combat.round) return;
    await combat.update({ "flags.spycraft2.late": handoff.late ?? null });
  });
}
