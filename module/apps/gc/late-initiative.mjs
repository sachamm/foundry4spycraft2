/**
 * A combatant who rolls Initiative after the round began, on a Count already passed, would sort above the turn and
 * lose the round. Such a late roller takes the next turn instead, once this round; the order then carries on from
 * where it was.
 *
 * The record lives on the combat (flags.spycraft2.late = { round, ids, current, resume, still }), so whoever presses
 * Next turn, GC or player, reads the same state. The still list names who had yet to act when the late turn was
 * granted, so play can go on to the right one even when the resume point has left the fight by then.
 */
import { isLeadGM } from "../../writers.mjs";
import { loc } from "../../i18n.mjs";
import { deletionEntry } from "../../rules/record-patch.mjs";
import { heldNow } from "../../rules/held-clock.mjs";

/**
 * Where a forward turn change should go instead, or null to let it stand.
 * @param {{round:number, turn:number, nextTurn:number, nextRound:number, order:string[], late:object|null}} state
 * @returns {{turn:number, late:object|null}|null}
 */
export function lateTurnRedirect({ round, turn, nextTurn, nextRound, order, late, skip = [] }) {
  if (!late || late.round !== round) return null;
  if (late.current && late.current === order[turn])
    return afterLateTurn({ round, nextTurn, nextRound, order, late, skip });
  const pending = (late.ids ?? []).filter(id => order.includes(id) && !skip.includes(id));
  // The round would end with turns still owed: they come first, then the round ends.
  if (nextRound !== round) {
    if (!pending.length) return { turn: nextTurn, late: null };
    const [owedFirst, ...others] = pending;
    return {
      turn: order.indexOf(owedFirst),
      round,
      late: { round, ids: others, current: owedFirst, resume: null, endRound: true }
    };
  }
  const owed = pending.filter(id => order.indexOf(id) < nextTurn);
  if (!owed.length) return null;
  const [first, ...others] = owed;
  // Everyone from the one who would have been next has still to act. A resume point already on the record keeps the
  // list recorded with it.
  const still = late.resume ? late.still : order.slice(nextTurn);
  return {
    turn: order.indexOf(first),
    late: {
      round,
      ids: [...others, ...pending.filter(id => !owed.includes(id))],
      current: first,
      resume: late.resume ?? order[nextTurn] ?? null,
      ...(still ? { still } : {})
    }
  };
}

/**
 * Where play goes once the late turn on the record is over: the next owed turn, else on to whoever had still to act
 * when the late turn was granted, else the round ends. nextTurn is where the turn would go by the order alone.
 */
function afterLateTurn({ round, nextTurn, nextRound, order, late, skip }) {
  const present = id => order.includes(id) && !skip.includes(id);
  // A combatant the tracker passes over (defeated, when it skips them) is owed nothing and does not open a round.
  const endRound = { turn: Math.max(0, order.findIndex(present)), round: round + 1, late: null };
  // A turn kept inside this round: when the change would have ended the round, the round is held.
  const stay = (to, rest) => (nextRound !== round ? { turn: to, round, late: rest } : { turn: to, late: rest });
  const pending = (late.ids ?? []).filter(present);
  if (pending.length) {
    const [first, ...others] = pending;
    // One owed a turn may also have been still to act: once served, they are not waited for again.
    const rest = { ...late, ids: others, current: first };
    if (Array.isArray(late.still)) rest.still = late.still.filter(id => id !== first && id !== late.current);
    return stay(order.indexOf(first), rest);
  }
  // Of those who had still to act, the first in the order who is still in the fight and not passed over. With none
  // left, as when the resume point was removed during the late turn, the round ends.
  if (Array.isArray(late.still)) {
    const left = late.still.filter(id => id !== late.current && present(id)).map(id => order.indexOf(id));
    return left.length ? stay(Math.min(...left), null) : endRound;
  }
  // A record written before the list was kept has only its resume point. One the tracker now skips hands on to the
  // next combatant after it who is not skipped.
  let index = late.resume ? order.indexOf(late.resume) : -1;
  while (index >= 0 && index < order.length && skip.includes(order[index])) index += 1;
  // Everyone from the resume point on is skipped: nobody is left to act, so the round ends.
  if (index >= order.length) return endRound;
  if (index >= 0) return stay(index, null);
  // Rolled on their own turn, or owed at the round's end: nobody else had still to act.
  if (late.afterOwn || late.endRound) return endRound;
  return { turn: nextTurn, late: null };
}

/**
 * Where the turn goes when the combatant taking a late turn leaves the fight during it: on as if that turn had ended.
 * order and skip describe the fight without those removed, and turn is where the turn would otherwise stand.
 * null when the acting combatant was not removed, or was not taking a late turn.
 * @param {{round:number, acting:string|null, removed:string[], turn:number, order:string[], late:object|null}} state
 * @returns {{turn:number, round?:number, late:object|null}|null}
 */
export function lateTurnAfterRemoval({ round, acting, removed, turn, order, late, skip = [] }) {
  if (!late || late.round !== round || !late.current || late.current !== acting || !removed.includes(acting))
    return null;
  return afterLateTurn({ round, nextTurn: turn, nextRound: round, order, late, skip });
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

/**
 * What a late roll needs from the order as it stood before the roll re-sorts it: who was acting, and the unrolled
 * combatants still to act after them this round.
 */
export function rollContext(combat, rollerId) {
  const turns = combat?.turns ?? [];
  const at = combat?.turn ?? 0;
  return {
    acting: turns[at]?.id ?? null,
    still: turns
      .slice(at + 1)
      .filter(entry => entry.id !== rollerId && entry.initiative === null)
      .map(entry => entry.id)
  };
}

/** The combatants the tracker passes over: the defeated, when its setting skips them. */
export function skippedIds(combat) {
  let skip;
  try {
    skip = !!game.settings.get("core", "combatTrackerConfig")?.skipDefeated;
  } catch {
    skip = false;
  }
  return skip ? combat.turns.filter(entry => entry.isDefeated).map(entry => entry.id) : [];
}

/**
 * The Combatant class with the one turn change Foundry makes that no Combat update carries. When the acting combatant
 * is deleted, Foundry picks the next in the order and saves that turn with the delete itself. For a late roller
 * deleted during their late turn, the next in the order has already acted, so the turn is sent on as if the late turn
 * had ended. This runs on the client that deletes; the lead GC settles the record afterwards (deleteCombatant below).
 * A factory, so this module loads in Node tests without Foundry's classes.
 */
export const lateCombatantClass = Base =>
  class extends Base {
    static async _preDeleteOperation(documents, operation, user) {
      const allowed = await super._preDeleteOperation(documents, operation, user);
      if (allowed === false) return false;
      const combat = operation.parent,
        late = combat?.flags?.spycraft2?.late ?? null,
        removed = operation.ids ?? [];
      if (!combat?.started || !late) return allowed;
      const order = (combat.turns ?? []).map(entry => entry.id).filter(id => !removed.includes(id));
      const next = lateTurnAfterRemoval({
        round: combat.round,
        acting: combat.combatant?.id ?? null,
        removed,
        turn: operation.combatTurn,
        order,
        late,
        skip: skippedIds(combat).filter(id => !removed.includes(id))
      });
      if (next && !next.round && Number.isInteger(next.turn)) {
        operation.combatTurn = next.turn;
        operation.turnEvents = true;
      }
      // A delete can move the turn but not end the round: the lead GC ends it. Meanwhile the one Foundry moves the
      // turn to, who has already acted, does not have a turn start.
      else if (next?.round) operation.turnEvents = false;
      return allowed;
    }
  };

/**
 * On the lead GC, once the combatant who was taking a late turn is gone: the record moves on with the turn, and the
 * round ends when nobody is left to act. A turn the delete already moved reaches no updateCombat, so the system's turn
 * start is run here for whoever took it.
 */
async function settleLateRemoval(combat, late) {
  // The record or the round changed in the meantime: whoever changed it has dealt with it.
  const now = combat.flags?.spycraft2?.late;
  if (!combat.started || combat.round !== late.round || now?.round !== late.round || now.current !== late.current)
    return false;
  // The delete hook and a GC's catch-up can reach the same removal together: it is settled once.
  if (settlingRemovals.has(combat.id)) return false;
  settlingRemovals.add(combat.id);
  try {
    await settleRecord(combat, now);
    return true;
  } finally {
    settlingRemovals.delete(combat.id);
  }
}
/** Combats whose removed late turn is being settled here. */
const settlingRemovals = new Set();

async function settleRecord(combat, now) {
  const next = afterLateTurn({
    round: combat.round,
    nextTurn: combat.turn,
    nextRound: combat.round,
    order: (combat.turns ?? []).map(entry => entry.id),
    late: now,
    skip: skippedIds(combat)
  });
  // Next round clears the record on its way through preUpdateCombat. A fight with nobody left has no round to end.
  if (next.round && combat.turns?.length) return combat.nextRound();
  if (next.round) return combat.update({ "flags.spycraft2.late": null }, { spycraft2LateSettled: true });
  const update = { "flags.spycraft2.late": next.late };
  // A turn written here starts through updateCombat, as any other.
  if (Number.isInteger(next.turn) && next.turn !== combat.turn) update.turn = next.turn;
  await combat.update(update, { spycraft2LateSettled: true });
  if (!Object.hasOwn(update, "turn")) await lateTurnStart.run?.(combat, combat.combatant);
}

/** The system's turn start, which combat.mjs registers here (that module imports this one). */
export const lateTurnStart = { run: null };

/**
 * On the lead GC: settle each late record whose acting combatant was deleted while no GC was connected to settle it.
 * Until a GC is back, nobody can move such a turn on (preUpdateCombat holds it), so the fight is as the delete left it.
 */
export async function settleLateRemovals({ game = globalThis.game } = {}) {
  if (!isLeadGM(game)) return 0;
  let settled = 0;
  for (const combat of game.combats ?? []) {
    const late = combat?.flags?.spycraft2?.late;
    if (!combat?.started || late?.round !== combat.round || !late.current) continue;
    if (combat.combatants?.has?.(late.current)) continue;
    combat.setupTurns?.();
    if (await settleLateRemoval(combat, late)) settled += 1;
  }
  return settled;
}

/** Characters crossed by the acting character's Count loss still owe their turns this round. */
export function countLossTurns(context, order) {
  const at = order.indexOf(context?.acting);
  return at < 0 ? [] : (context.still ?? []).filter(id => order.indexOf(id) >= 0 && order.indexOf(id) < at);
}

export function installLateInitiative() {
  Hooks.on("preUpdateCombatant", (combatant, changed, options) => {
    const combat = combatant.parent;
    if (
      !combat?.started ||
      combat.combatant?.id !== combatant.id ||
      options?.spycraft2HandOver ||
      !Number.isFinite(combatant.initiative) ||
      !Number.isFinite(changed.initiative) ||
      changed.initiative >= combatant.initiative ||
      combat.flags?.spycraft2?.late?.current === combatant.id
    )
      return;
    foundry.utils.setProperty(changed, "flags.spycraft2.countLossContext", {
      round: combat.round,
      acting: combatant.id,
      still: combat.turns.slice(combat.turn + 1).map(entry => entry.id)
    });
  });
  Hooks.on("updateCombatant", async (combatant, changed) => {
    const context = changed.flags?.spycraft2?.countLossContext,
      combat = combatant.parent;
    if (!isLeadGM() || !context || !combat?.started || context.round !== combat.round) return;
    combat.setupTurns?.();
    const skipped = skippedIds(combat),
      owed = countLossTurns(
        context,
        combat.turns.map(entry => entry.id)
      ).filter(id => !skipped.includes(id));
    if (!owed.length) return;
    let late = combat.flags?.spycraft2?.late ?? null;
    for (const id of owed) late = lateEntry(late, { round: combat.round, id });
    await combat.update({ "flags.spycraft2.late": late });
  });
  // Only the client that rolls sees the Count before it was set, and only the lead GC records the late turn. The
  // rolling client marks the update itself, so the GC's client reads it from the changed data.
  Hooks.on("preUpdateCombatant", (combatant, changed, options) => {
    if (combatant.initiative === null && Number.isFinite(changed?.initiative) && combatant.parent?.started) {
      const combat = combatant.parent;
      options.spycraft2LateRolls = [...(options.spycraft2LateRolls ?? []), combatant.id];
      foundry.utils.setProperty(changed, "flags.spycraft2.lateRoll", combat.round);
      foundry.utils.setProperty(changed, "flags.spycraft2.lateContext", rollContext(combat, combatant.id));
    } else if (
      combatant.parent?.started &&
      // A new Count, or the random tie-break that orders equal Counts.
      (Number.isFinite(changed?.initiative) || Object.hasOwn(changed?.flags?.spycraft2 ?? {}, "tiebreak")) &&
      // The acting combatant's own Count changing (a Delay) moves them, not a late roller past them.
      combatant.id !== combatant.parent.combatant?.id &&
      combatant.flags?.spycraft2?.lateRoll === combatant.parent.round
    ) {
      // A later change to a late roller's own Count this round (a tie-break) can move them past the acting combatant:
      // who was acting, and whether the roller was still to come, are recorded with it so the lead GC can look again.
      const turns = combatant.parent.turns ?? [];
      const acting = combatant.parent.combatant?.id ?? null;
      const ahead = turns.findIndex(entry => entry.id === combatant.id) > turns.findIndex(entry => entry.id === acting);
      if (ahead)
        foundry.utils.setProperty(changed, "flags.spycraft2.lateRecheck", {
          acting,
          round: combatant.parent.round,
          nonce: foundry.utils.randomID()
        });
    }
  });
  // A tie-break or other change to a Count after a late roll: a late roller now before the acting combatant, and not
  // yet owed a turn, is owed one.
  Hooks.on("updateCombatant", async (combatant, changed) => {
    // Read as stored: the update carries only the keys that changed.
    if (!changed?.flags?.spycraft2?.lateRecheck) return;
    const recheck = combatant.flags?.spycraft2?.lateRecheck ?? {};
    const combat = combatant.parent;
    if (!combat?.started || !isLeadGM()) return;
    // A re-check made in an earlier round is stale.
    if (recheck.round !== combat.round) return;
    combat.setupTurns?.();
    const order = (combat.turns ?? []).map(entry => entry.id);
    const actingIndex = order.indexOf(recheck.acting ?? combat.combatant?.id);
    if (actingIndex < 0) return;
    let late = combat.flags?.spycraft2?.late ?? null;
    const before = JSON.stringify(late);
    // Only the roller whose Count changed, and who was still to come before it did.
    for (const [index, entry] of combat.turns.entries()) {
      if (entry.id !== combatant.id) continue;
      if (index >= actingIndex || entry.flags?.spycraft2?.lateRoll !== combat.round) continue;
      if (late?.round === combat.round && (late.ids?.includes(entry.id) || late.current === entry.id)) continue;
      late = lateEntry(late, { round: combat.round, id: entry.id });
      ui.notifications.info(game.i18n.format("SPYCRAFT.Console.LateTurn", { name: entry.name }));
    }
    if (JSON.stringify(late) !== before) await combat.update({ "flags.spycraft2.late": late });
  });
  Hooks.on("updateCombatant", async (combatant, changed, options) => {
    const combat = combatant.parent;
    if (!rolledLate(combatant, options, changed)) return;
    // A roll from an earlier round reaching this client late is not a late roll in this one.
    const rolledIn = changed?.flags?.spycraft2?.lateRoll;
    if (Number.isFinite(rolledIn) && rolledIn !== combat.round) return;
    // Who was acting, and who still had a turn to come, as the rolling client saw it before the order re-sorted;
    // by the time this hook runs the order here has already changed.
    // Read as stored once updated: the update itself carries only the keys that changed.
    const context = changed?.flags?.spycraft2?.lateContext ? (combatant.flags?.spycraft2?.lateContext ?? null) : null;
    const actingId = context?.acting ?? combat.current?.combatantId ?? combat.combatant?.id;
    combat.setupTurns?.();
    const index = combat.turns.findIndex(entry => entry.id === combatant.id);
    const actingIndex = combat.turns.findIndex(entry => entry.id === actingId);
    const ownTurn = index >= 0 && actingId === combatant.id;
    const passed = !ownTurn && index >= 0 && index < (actingIndex >= 0 ? actingIndex : combat.turn);
    // The roller hears what happens next on their own screen.
    if (!game.user?.isGM && combatant.isOwner && Number.isFinite(changed?.flags?.spycraft2?.lateRoll) && passed)
      ui.notifications.info(
        loc`${combatant.name} rolled after their Count passed: they take the next turn once the GC records it.`
      );
    if (!isLeadGM()) return;
    // Rolled on their own turn: the order re-sorts them, so the turn must go on from where it was, not to the
    // combatants after their new place who have already acted.
    if (ownTurn) {
      // Only an unrolled combatant after this one in the order as it stood has still to act.
      const still = context?.still ?? [];
      const waiting = combat.turns
        .filter(entry => entry.id !== combatant.id && still.includes(entry.id))
        .map(entry => entry.id);
      // Turns already owed this round stay owed.
      const prior = combat.flags?.spycraft2?.late;
      await combat.update({
        "flags.spycraft2.late": {
          round: combat.round,
          ids: prior?.round === combat.round ? (prior.ids ?? []).filter(id => id !== combatant.id) : [],
          current: combatant.id,
          resume: waiting[0] ?? null,
          still: waiting,
          afterOwn: true
        }
      });
      return;
    }
    // A Count still to come this round needs nothing; one already passed (before the acting combatant) is owed a turn.
    if (!passed) return;
    await combat.update({
      "flags.spycraft2.late": lateEntry(combat.flags?.spycraft2?.late ?? null, {
        round: combat.round,
        id: combatant.id
      })
    });
    ui.notifications.info(game.i18n.format("SPYCRAFT.Console.LateTurn", { name: combatant.name }));
  });
  Hooks.on("preUpdateCombat", (combat, changed, options) => {
    if (!combat.started || options?.direction < 0 || options?.spycraft2KeepTurn || options?.spycraft2LateSettled)
      return;
    if (!Object.hasOwn(changed, "turn") && !Object.hasOwn(changed, "round")) return;
    const late = combat.flags?.spycraft2?.late ?? null;
    if (!late) return;
    // The late roller was deleted during their late turn with no GC here to settle the record. The turn waits for a
    // GC, whose catch-up settles it from where the delete left it; moving on first would have it replay turns.
    const orphaned = late.round === combat.round && late.current && !combat.combatants?.has?.(late.current);
    if (orphaned && !game.user?.isGM && !game.users?.activeGM) {
      ui.notifications.warn(loc`A GC must reconnect before this owed turn can end.`);
      return false;
    }
    const redirect = lateTurnRedirect({
      round: combat.round,
      turn: combat.turn,
      nextTurn: changed.turn ?? combat.turn,
      nextRound: changed.round ?? combat.round,
      order: combat.turns.map(entry => entry.id),
      late,
      skip: skippedIds(combat)
    });
    if (!redirect) return;
    const own = combat.combatant;
    // A player may change only the turn of a combat, not its late record. With a GC connected, the player's change is
    // held and handed to the lead GC through the player's own combatant, which they can write; the GC makes the turn
    // and the record change together, so neither can overtake the other.
    if (!game.user?.isGM && own?.isOwner) {
      if (!game.users?.activeGM) {
        ui.notifications.warn(loc`A GC must reconnect before this owed turn can end.`);
        return false;
      }
      // Only the request to move on goes: the GC works out where against its own, current late record, so a debt
      // recorded while this was on its way is kept.
      // `at` lets a GC who becomes lead afterwards tell a hand-off just made from one left over from earlier. It is
      // the server's clock, so a player's own clock being off does not age the hand-off; never this computer's own
      // clock in its place, which is on another scale. With no server time yet, the hand-off goes with none (null, so
      // the update also clears the time an earlier hand-off left on the combatant): the lead GC still takes it as it
      // arrives, and only a GC who leads afterwards leaves it.
      const at = heldNow(game);
      const handoff = {
        from: { round: combat.round, turn: combat.turn },
        nonce: foundry.utils.randomID(),
        at: Number.isFinite(at) ? at : null
      };
      own.update({ "flags.spycraft2.lateHandoff": handoff }).catch(() => null);
      // Whichever control pressed it (the tracker's own included) hears where the change went.
      ui.notifications.info(loc`The GC moves the turn on for the late turn.`);
      return false;
    }
    changed.turn = redirect.turn;
    if (redirect.round) changed.round = redirect.round;
    if (game.user?.isGM) foundry.utils.setProperty(changed, "flags.spycraft2.late", redirect.late);
  });
  // The combatant taking a late turn was deleted. Foundry applies the turn the delete carries right after this hook,
  // so who was acting is read now and the record is settled once that is done.
  Hooks.on("deleteCombatant", combatant => {
    const combat = combatant.parent,
      late = combat?.flags?.spycraft2?.late;
    if (!isLeadGM() || !combat?.started || late?.round !== combat.round || late.current !== combatant.id) return;
    if ((combat.current?.combatantId ?? combat.combatant?.id) !== combatant.id) return;
    Promise.resolve()
      .then(() => settleLateRemoval(combat, late))
      .catch(error => console.warn("Field Agent's Handbook | A removed late turn was not settled.", error));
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
  // A late roller whose turn has come is served: their mark is cleared, so a GC who reloads later this round does
  // not owe them a second turn.
  Hooks.on("updateCombat", async combat => {
    if (!isLeadGM() || !combat.started) return;
    const acting = combat.combatant;
    if (acting?.flags?.spycraft2?.lateRoll !== undefined && acting.flags.spycraft2.lateRoll !== null)
      await acting.update(Object.fromEntries([deletionEntry("flags.spycraft2.lateRoll")]));
    // A combatant owed a late turn whose own turn has come by the order is served by it: the debt goes.
    const late = combat.flags?.spycraft2?.late;
    if (acting && late?.round === combat.round && late.current !== acting.id && late.ids?.includes(acting.id))
      await combat.update({ "flags.spycraft2.late": { ...late, ids: late.ids.filter(id => id !== acting.id) } });
  });
  Hooks.on("updateCombatant", async (combatant, changed) => {
    // The update carries only the keys that changed (a hand-off from the same turn as the last one sends just its
    // nonce), so the whole hand-off is read from the combatant as stored.
    if (!changed?.flags?.spycraft2?.lateHandoff || !isLeadGM()) return;
    await takeLateHandoff(combatant);
  });
  // A hand-off the lead GC never acted on (its page had stopped answering, then it left) is taken by the GC who
  // leads next: when a GC leaves, and when a GC's own page starts.
  const catchUp = () => {
    void takeWaitingHandoffs().catch(() => 0);
    void settleLateRemovals().catch(error =>
      console.warn("Field Agent's Handbook | A removed late turn was not settled.", error)
    );
  };
  Hooks.on("userConnected", user => {
    // After the other handlers of this event, so the lead GC is already the new one.
    if (user?.isGM) setTimeout(catchUp, 0);
  });
  Hooks.once("ready", catchUp);
}

/** How long a hand-off nobody acted on is still taken by a GC who becomes lead afterwards. */
export const HANDOFF_FRESH_MS = 2 * 60 * 1000;
/** Hand-offs being acted on here, by nonce: the hook and the catch-up never move the same turn on twice. */
const takingHandoffs = new Set();

/**
 * Move the turn on for a player's hand-off, if it was made on the turn the combat is still on. The hand-off stays
 * on the combatant until the turn has moved, so a GC who leaves part way leaves it for the next; a hand-off whose
 * turn has moved is spent and only taken off.
 * @returns {Promise<boolean>} whether the turn was moved on
 */
export async function takeLateHandoff(combatant) {
  const handoff = combatant?.flags?.spycraft2?.lateHandoff,
    combat = combatant?.parent;
  if (!handoff || !combat) return false;
  // One taking for a turn, whichever hand-off asks: a second written for the same turn meanwhile moves nothing more.
  const key = `${combat.id ?? ""}:${handoff.from?.round}:${handoff.from?.turn}`;
  if (takingHandoffs.has(key)) return false;
  takingHandoffs.add(key);
  try {
    const current = handoff.from?.round === combat.round && handoff.from?.turn === combat.turn;
    // The player's client already ran End turn's checks (and any confirmation) before handing the move over.
    if (current) await combat.nextTurn({ spycraft2Checked: true });
    // Taken off once dealt with: a turn the GC steps back to later is not ended by an old hand-off.
    if (combatant.flags?.spycraft2?.lateHandoff?.nonce === handoff.nonce)
      await combatant.update(Object.fromEntries([deletionEntry("flags.spycraft2.lateHandoff")])).catch(() => null);
    return current;
  } finally {
    takingHandoffs.delete(key);
  }
}

/**
 * On the lead GC: take each hand-off still waiting on the turn it was made on. Only one made within two minutes of
 * now by the server's clock: an older one is left for the player to press again, and so is every one while this
 * client does not have the server's time yet.
 */
export async function takeWaitingHandoffs({ game = globalThis.game, now = heldNow(game) } = {}) {
  if (!isLeadGM(game) || !Number.isFinite(now)) return 0;
  let taken = 0;
  for (const combat of game.combats ?? []) {
    if (!combat?.started) continue;
    for (const combatant of combat.combatants ?? []) {
      const handoff = combatant.flags?.spycraft2?.lateHandoff;
      if (!handoff || !Number.isFinite(handoff.at) || Math.abs(now - handoff.at) > HANDOFF_FRESH_MS) continue;
      if (handoff.from?.round !== combat.round || handoff.from?.turn !== combat.turn) continue;
      if (await takeLateHandoff(combatant)) taken += 1;
    }
  }
  return taken;
}
