import { characterName } from "../../rules/token-numbers.mjs";
import { deletionEntry } from "../../rules/record-patch.mjs";
/**
 * Combat tracker support for Spycraft's order of combat (pp.323–324):
 * flat-footed at the start, tie-breaking by Initiative bonus, fluid initiative at the end of each
 * round, Delay / Press / Ready, group initiative for NPCs and surprise rounds.
 */
import { lateTurnRedirect, lateTurnStart, skippedIds } from "./late-initiative.mjs";
import { describe, laterUnlessMoved, restore } from "../focus-return.mjs";
import { readSetting } from "../../settings.mjs";
import { esc } from "../../html.mjs";
import { refuse, refuseOrThrow, Refusal } from "../../error-notices.mjs";
import { systemDialog } from "../dialog-theme.mjs";
import { gcDiceStatus, offerSessionGCDiceSetup } from "../../services/gc-dice.mjs";
import { getMission, missionEpoch } from "./state.mjs";
import {
  FLUID_EVENTS,
  fluidModifier,
  addFluidModifier,
  endOfRound,
  delay,
  press,
  readyTrigger,
  compareCombatants,
  surpriseRound
} from "../../rules/gc/fluid-initiative.mjs";
import { setConditionStatus } from "../../rules/condition-status.mjs";
import { GC_CORE_DATA as GC_DATA } from "../../rules/gc-core-tables.mjs";
import {
  ENCOUNTER_DISTANCES,
  ENCOUNTER_LABELS,
  SURFACES,
  SURFACE_LABELS,
  deviationDie,
  encounterDistance,
  gasClearing,
  gasIncrements,
  fireSpreadPlan,
  ricochetSquares,
  senseLimit,
  surfaceMove
} from "../../rules/gc/combat-reference.mjs";
import { queueInitiative } from "../../services/combat-queue.mjs";
import { countNoun, loc, locKey } from "../../i18n.mjs";
import { aimAfterActionRefund, braceAfterActionRefund } from "../../rules/combat-actions.mjs";
import { reconcileInvalidatedStancesAfterRefund } from "../stance-refund.mjs";
import {
  ACTION_COST,
  HALF_ACTIONS_PER_TURN,
  actionBudget,
  pipSources,
  resetActions,
  setActionsUsed,
  giveBackAction,
  spendAction
} from "../../rules/action-budget.mjs";
import { actingCombatantFor, triggeredReadied } from "../../rules/action-budget.mjs";
import { combatStamp, staleStampReason } from "../turn-guard.mjs";
export { actingCombatantFor, triggeredReadied };
import { formDialog, raw } from "../dialog-kit.mjs";
import { gcAsk, gcOptions as options, gcSay as say } from "./ui.mjs";
import { woundState } from "../../rules/damage-application.mjs";
import { npcIsSpecial } from "../../rules/gc/npc-state.mjs";
import {
  antagonistRecorded,
  antagonistRowFor,
  markAntagonistsFacedAsync as markAntagonistsFaced,
  recordAntagonistAsync as recordAntagonist
} from "./antagonist-lookup.mjs";
import { fightHandoff } from "./missions/plans/fight-handoff.mjs";
import { queueResources } from "../../services/transactions.mjs";
import { settledCountEvents } from "../../documents/actor/count-shifts.mjs";
import { postUndo, turnRestorer, withUndo } from "../undo.mjs";
import { isLeadGM } from "../../writers.mjs";
import { tokenNumber, combatantName } from "../token-labels.mjs";
import { actorConditionContext, actorUnableToAct } from "../../rules/condition-context.mjs";
import { loadLazyUI } from "./gm-loader.mjs";
import "../../rolls/initiative-reminder.mjs";
import { redrawDrawnCard } from "../../chat-redraw.mjs";

const ask = (title, content, ok, validate = null, dialog = undefined) =>
  gcAsk(title, content, ok, { validate, dialog });
const setting = key => readSetting(key, false);
const fluid = combatant =>
  combatant.flags?.spycraft2?.fluid ?? { round: null, modifiers: [], delayed: 0, pressed: false };
const fluidForRound = (combatant, round) => {
  const saved = fluid(combatant);
  return saved.round === round ? saved : { round, modifiers: [], delayed: 0, pressed: false };
};
const bonusOf = combatant => combatant.actor?.system?.initiative?.total ?? 0;

async function condition(actor, id, label) {
  if (!actor) return;
  try {
    await setConditionStatus(actor, id, true, { label, quiet: true });
  } catch (error) {
    console.warn(loc`Field Agent's Handbook | ${label} not applied to ${characterName(actor)}`, error);
  }
}

/** Order combatants by Count, then Initiative bonus, then a stored roll-off (p.323). */
/** Combatants still without an Initiative Count, leaving out the defeated. */
export const unrolledCombatants = combat =>
  [...(combat?.combatants ?? [])].filter(c => !c.isDefeated && !Number.isFinite(c.initiative));

/**
 * Before a fight begins, say who has no Initiative yet. A character who rolls after the start sorts in above the
 * current turn and loses the first round, so the GC can roll for NPCs and remind players first.
 * @returns {Promise<boolean>} whether to begin now
 */
export async function confirmInitiativeBeforeStart(combat) {
  let missing = unrolledCombatants(combat);
  if (!missing.length || !game.user?.isGM) return true;
  // The GC rolls for whoever has no player here: no owning player at all, or none of them connected.
  const absent = c => !c.hasPlayerOwner || !(c.players ?? []).some(user => user.active);
  const npcs = missing.filter(absent);
  const names = missing.map(c => esc(c.name)).join(", ");
  // The button stays short; who counts as having no player here is said in the body.
  const rollLabel = npcs.length === 1 ? loc`Roll for ${esc(npcs[0]?.name)}` : loc`Roll for ${npcs.length}`;
  const noPlayer = npcs.length
    ? `<p>${loc`No player here to roll for: ${npcs.map(c => esc(c.name)).join(", ")}.`}</p>`
    : "";
  const choice = await systemDialog.wait({
    window: { title: loc`Begin combat` },
    content: `<p>${loc`No Initiative yet: ${names}.`}</p>${noPlayer}<p>${loc`Anyone who rolls after the fight begins on a Count already passed takes the next turn, then the order carries on.`}</p>`,
    rejectClose: false,
    buttons: [
      ...(npcs.length
        ? [
            {
              action: "roll",
              label: rollLabel,
              default: true
            }
          ]
        : []),
      { action: "remind", label: loc`Remind players`, default: !npcs.length },
      { action: "begin", label: loc`Begin anyway` }
    ]
  });
  if (!choice) return false;
  if (choice === "begin") return true;
  if (choice === "roll" && npcs.length) {
    await combat.rollInitiative(npcs.map(c => c.id));
    // Players still to roll: ask again, now between reminding them and beginning, rather than reminding unasked.
    return unrolledCombatants(combat).length ? confirmInitiativeBeforeStart(combat) : true;
  }
  missing = unrolledCombatants(combat).filter(c => !absent(c));
  if (missing.length) {
    for (const entry of missing) {
      const owners = entry.players?.map(user => user.id) ?? [];
      if (!owners.length) continue;
      await ChatMessage.create({
        content: `<p>${loc`Roll Initiative before the fight begins: ${esc(entry.name)}.`}</p>`,
        whisper: owners,
        ...(entry.actor?.uuid
          ? {
              flags: {
                spycraft2: {
                  actorUuid: entry.actor.uuid,
                  checkKind: "note",
                  initiativeReminder: { combatUuid: combat.uuid, combatantId: entry.id }
                }
              }
            }
          : {})
      });
    }
    ui.notifications.info(loc`Players reminded. Begin combat again once everyone has rolled.`);
    return false;
  }
  return true;
}

/** The Count a combatant acts on this round: the joint action's while one covers the round, else their own. */
export function jointCount(combatant, round) {
  const joint = combatant?.flags?.spycraft2?.jointAction;
  return joint && joint.round === round && Number.isFinite(joint.count) ? joint.count : combatant?.initiative;
}

/**
 * A Joint Action's limits (p.358): the leader may include Charisma modifier + 1 teammates or allies, 1 at least, and
 * the Tactics DC is 10 for each one included.
 */
export function jointActionPlan(charismaMod, included) {
  const limit = Math.max(1, (Number(charismaMod) || 0) + 1);
  return { limit, dc: 10 * included, over: included > limit, none: included < 1 };
}

/**
 * Where the turn stands once a joint action ends and its members go back to their own Counts. The acting combatant
 * keeps the turn unless it was one of the members, whose turns are used up: then it passes to the first combatant
 * in the new order who had not acted yet. `handed` says the turn passed on.
 */
export function turnAfterJointEnd({ order, turn }, newOrder, endedIds) {
  const acting = order[turn],
    waiting = order.slice(turn + 1).filter(id => !endedIds.includes(id));
  const next = endedIds.includes(acting) ? newOrder.findIndex(id => waiting.includes(id)) : -1;
  return next >= 0 ? { index: next, handed: true } : { index: newOrder.indexOf(acting), handed: false };
}

/**
 * Joint Action (p.358): after the leader's Tactics check succeeds, the leader and those included act on the leader's
 * Count during the next round, in any order, then go back to their own Counts. The same dialog ends one early, for
 * when a check or attack made as part of it fails.
 */
export async function jointActionDialog() {
  if (!game.user?.isGM) return refuse(loc`The GC records a Joint Action.`);
  const combat = game.combat;
  if (!combat?.started) return refuse(loc`Start the combat first.`);
  const labels = combatantLabels(combat),
    rolled = (combat.turns ?? [...combat.combatants]).filter(c => c.isOwner && Number.isFinite(c.initiative)),
    running = rolled.filter(c => (c.flags?.spycraft2?.jointAction?.round ?? -1) >= combat.round);
  if (rolled.length < 2)
    return refuse(loc`A Joint Action needs a leader and at least one other combatant with a Count.`);
  const name = c => labels.get(c.id) ?? c.name;
  const input = await ask(
    loc`Record a Joint Action`,
    `<p>${loc`The leader rolls Tactics (full action): DC 10 per teammate or ally included, max Cha modifier + 1 of them.` + " " + loc`On success all act on the leader's Count next round (p.358).`}</p>
    <label>${loc`Leader`} <select name="leader">${options(
      rolled.map(c => [c.id, `${name(c)}: ${c.initiative}`]),
      combat.combatant?.id
    )}</select></label>
    <fieldset><legend>${loc`Included`}</legend>${rolled
      .map(c => `<label><input type="checkbox" name="in-${esc(c.id)}" /> ${esc(name(c))}</label>`)
      .join("")}</fieldset>
    <label><input type="checkbox" name="passed" /> ${loc`The Tactics check succeeded`}</label>
    ${running.length ? `<label><input type="checkbox" name="end" /> ${loc`End the joint action the combatant chosen above is in: a check or attack in it failed`}</label>` : ""}`,
    loc`Record the Joint Action`,
    values => {
      if (values.end) return "";
      const leader = combat.combatants.get(values.leader),
        included = rolled.filter(c => c.id !== values.leader && values[`in-${c.id}`]),
        plan = jointActionPlan(leader?.actor?.system?.abilities?.cha?.mod, included.length);
      if (plan.none) return loc`Tick at least one teammate or ally to include.`;
      const busy = [leader, ...included].filter(c => running.includes(c));
      if (busy.length)
        return loc`${busy.map(name).join(", ")}: already in a joint action. End that one first, or wait until its round is over.`;
      if (plan.over) return loc`${name(leader)} may include ${plan.limit} at most (Charisma modifier + 1).`;
      if (!values.passed) return loc`Tick the box once the Tactics check, DC ${plan.dc}, has succeeded.`;
      return "";
    }
  );
  if (!input) return null;
  if (input.end) {
    // Only the joint action the chosen leader leads, or belongs to: another group's stays.
    const chosen = combat.combatants.get(input.leader)?.flags?.spycraft2?.jointAction,
      ending = running.filter(c => {
        const joint = c.flags.spycraft2.jointAction;
        return chosen && joint.leader === chosen.leader && joint.round === chosen.round;
      });
    if (!ending.length) return refuse(loc`Choose a leader or member of the joint action to end.`);
    // Ended in its own round, the actions its members still had are lost (p.358); ended before, nothing is.
    const underWay = chosen.round === combat.round,
      before = { order: (combat.turns ?? []).map(c => c.id), turn: combat.turn ?? 0 };
    for (const c of ending)
      await c.update({
        ...Object.fromEntries([deletionEntry("flags.spycraft2.jointAction")]),
        ...(underWay
          ? {
              "flags.spycraft2.actions": setActionsUsed(
                actionsOf(c),
                HALF_ACTIONS_PER_TURN + extraHalfActions(c),
                loc`Joint Action ended`
              )
            }
          : {})
      });
    await combat.setupTurns?.();
    // The members go back to their own Counts, so the order changes under the turn: point it at who acts now.
    const turn = turnAfterJointEnd(
      before,
      (combat.turns ?? []).map(c => c.id),
      underWay ? ending.map(c => c.id) : []
    );
    if (turn.index >= 0 && turn.index !== combat.turn) await combat.update({ turn: turn.index }, KEEP_TURN);
    actingIn.set(combat.id, combat.combatant?.id ?? null);
    if (turn.handed) await turnStart(combat, combat.combatant);
    await say(
      underWay
        ? loc`The joint action ends: the actions still to come in it are lost, and its members' turns are marked used (p.358).`
        : loc`The joint action planned for next round is called off.`
    );
    return { ended: ending.length };
  }
  const leader = combat.combatants.get(input.leader),
    members = [leader, ...rolled.filter(c => c.id !== input.leader && input[`in-${c.id}`])],
    joint = { round: combat.round + 1, count: leader.initiative, leader: leader.id };
  for (const c of members) await c.update({ "flags.spycraft2.jointAction": joint });
  await say(
    loc`Joint Action: next round ${esc(members.map(name).join(", "))} act on Count <b>${joint.count}</b>, in any order. If a check or attack in it fails, it ends and the actions still to come are lost (p.358).`
  );
  return joint;
}

export function fluidCombatClass(Base, { canAdvance = () => true } = {}) {
  const advancing = new WeakSet();
  return class extends Base {
    async nextTurn({ spycraft2Checked = false } = {}) {
      if (advancing.has(this)) return this;
      advancing.add(this);
      try {
        if (settling.has(this.id)) await fluidRoundSettled();
        if (!spycraft2Checked && !(await canAdvance(this, { ownTurn: !game.user?.isGM }))) return this;
        let result = await super.nextTurn();
        for (
          let skipped = 0;
          skipped < (this.turns?.length ?? 0) && this.combatant?.flags?.spycraft2?.readiedTurnSpentRound === this.round;
          skipped++
        )
          result = await super.nextTurn();
        return result;
      } finally {
        advancing.delete(this);
      }
    }

    async startCombat() {
      if (!(await confirmInitiativeBeforeStart(this))) return this;
      return super.startCombat();
    }

    /**
     * Foundry's round-start step: it runs on the lead GC's client only, once for each round entered (a round passed
     * over by a jump included, marked skipped), and not when the round steps back. Foundry waits for it before its
     * own remaining round and turn steps, so a failure here is logged and does not stop them.
     */
    async _onStartRound(context) {
      await super._onStartRound?.(context);
      await loadLazyUI()
        .then(mod => mod.vehiclePlay.vehicleRoundStart(this, context))
        .catch(console.error);
    }

    _sortCombatants(a, b) {
      // A joint action puts its members on the leader's Count for one round; each keeps their own Count (p.358).
      const round = a.parent?.round ?? b.parent?.round;
      return compareCombatants(
        { id: a.id, count: jointCount(a, round), bonus: bonusOf(a), tiebreak: a.flags?.spycraft2?.tiebreak },
        { id: b.id, count: jointCount(b, round), bonus: bonusOf(b), tiebreak: b.flags?.spycraft2?.tiebreak }
      );
    }
  };
}

/**
 * What recordFluidEvent would refuse for these values, worked out without writing anything, so the dialog can say it
 * and stay open with the choices kept. "" when the event can be recorded.
 */
export function fluidEventRefusal(combatant, id, input = {}) {
  if (!combatant) return loc`Choose a combatant.`;
  if (!combatant.isOwner) return loc`You do not control that combatant.`;
  const count = combatant.initiative;
  if (!Number.isFinite(count)) return loc`${combatantName(combatant)} has not rolled Initiative yet: roll it first.`;
  const state = fluidForRound(combatant, combatant.parent?.round);
  try {
    if (["delay", "ready"].includes(id) && actionUnavailable(combatant)) return actionUnavailable(combatant);
    if (id === "delay")
      delay(count, Number(input.times) || 1, { initiativeBonus: bonusOf(combatant), usedThisRound: state.delayed });
    else if (id === "press") press(count, { pressedThisRound: state.pressed });
    else if (id === "ready") readyTrigger(count, Number(input.triggerCount));
    else {
      const modifier = fluidModifier(id, {
        times: Number(input.times) || 1,
        amount: input.amount === undefined || input.amount === "" ? null : Number(input.amount),
        weapon: input.weapon ?? "",
        intBonus: Math.max(0, combatant.actor?.system?.abilities?.int?.mod ?? 0)
      });
      const added = addFluidModifier(state.modifiers, modifier);
      if (!added.added) return added.reason;
    }
  } catch (error) {
    return error.message;
  }
  return "";
}

/** Record one Table 5.2 event against a combatant for the current round; immediate ones change the Count now. */
export async function recordFluidEvent(combatant, id, input = {}) {
  return queueResources(
    [combatant?.actor],
    () => recordFluidEventLocked(combatant.parent?.combatants.get?.(combatant.id) ?? combatant, id, input),
    { messages: [combatant?.parent].filter(Boolean) }
  );
}
async function recordFluidEventLocked(combatant, id, input = {}) {
  if (combatant?.flags?.spycraft2?.fluidSettlement?.state === "effectsPending")
    throw new Refusal(loc`Finish this combatant's logged end-of-round conditions from Fluid initiative event first.`);
  if (!combatant?.isOwner) throw new Refusal(loc`You do not control that combatant.`);
  const combat = combatant.parent,
    round = combat.round,
    state = fluidForRound(combatant, round);
  const count = combatant.initiative;
  if (!Number.isFinite(count)) throw new Refusal(loc`Roll Initiative first.`);
  if (input.sourceUuid && state.modifiers.some(entry => entry.sourceUuid === input.sourceUuid))
    return { count, pending: state.modifiers.reduce((sum, entry) => sum + entry.amount, 0), already: true };
  if (id === "delay") {
    const result = delay(count, Number(input.times) || 1, {
      initiativeBonus: bonusOf(combatant),
      usedThisRound: state.delayed
    });
    const wasActing = combat?.started && combat.combatant?.id === combatant.id,
      turnBefore = combat?.turn;
    // The acting character stepping down hands the turn on; anyone else's Count change leaves the turn where it is.
    // The delaying character steps down the order; the turn goes to whoever now stands in that place, so the
    // characters between the old and the new Count still act this round (p.356). The lead GM moves the turn and
    // starts the next one (keepActingTurn), so a player who delays needs no right to change the fight.
    await combatant.update(
      {
        initiative: result.count,
        "flags.spycraft2.fluid": { ...state, delayed: result.used },
        "flags.spycraft2.readiedTriggering": false
      },
      wasActing && Number.isInteger(turnBefore) ? { spycraft2HandOver: true, spycraft2HandOverTurn: turnBefore } : {}
    );
    const stillFirst = wasActing && combat.turns?.findIndex(c => c.id === combatant.id) === turnBefore;
    return {
      count: result.count,
      ...(stillFirst ? { note: loc`This Delay passed nobody; this character still acts.` } : {})
    };
  }
  if (id === "press") {
    const result = press(count, { pressedThisRound: state.pressed });
    await combatant.update({
      initiative: result.count,
      "flags.spycraft2.fluid": { ...state, pressed: true },
      "flags.spycraft2.mustPress": false
    });
    return { count: result.count, note: loc`Gains 1 extra half action now; other actions happen at the new Count.` };
  }
  if (id === "ready") {
    const result = readyTrigger(count, Number(input.triggerCount));
    await combatant.update({ initiative: result.count, "flags.spycraft2.fluid": state });
    return { count: result.count };
  }
  const modifier = fluidModifier(id, {
    times: Number(input.times) || 1,
    amount: input.amount === undefined || input.amount === "" ? null : Number(input.amount),
    weapon: input.weapon ?? "",
    intBonus: Math.max(0, combatant.actor?.system?.abilities?.int?.mod ?? 0)
  });
  if (typeof input.sourceUuid === "string" && input.sourceUuid) modifier.sourceUuid = input.sourceUuid;
  const added = addFluidModifier(state.modifiers, modifier);
  if (!added.added) throw new Error(added.reason);
  await combatant.update({ "flags.spycraft2.fluid": { ...state, modifiers: added.list } });
  return { count, pending: added.list.reduce((sum, entry) => sum + entry.amount, 0) };
}

/** Find the eligible combatant for automatic Initiative events, preferring the affected token. */
export function automaticFluidCombatant(actor, token = null) {
  const enabled = readSetting("autoFluidEvents", true) !== false;
  if (!enabled || !actor) return null;
  // The character's own fight, whichever scene this client is viewing; the viewed fight is tried first.
  const fights = [game.combat, ...(game.combats ?? [])].filter(
      (combat, i, all) => combat?.started && all.indexOf(combat) === i
    ),
    all = fights.flatMap(combat => [...combat.combatants]),
    exact = all.filter(entry => entry.actor === actor || (entry.actor?.uuid && entry.actor.uuid === actor.uuid)),
    // A world actor whose one token in the fights is unlinked is still that combatant.
    loose = exact.length || actor.isToken ? [] : all.filter(entry => entry.actorId === actor.id),
    combatant =
      (token ? exact.find(c => c.token?.uuid === token.uuid) : null) ??
      exact[0] ??
      (loose.length === 1 ? loose[0] : null);
  if (!combatant?.isOwner || !Number.isFinite(combatant.initiative)) return null;
  return combatant;
}
export async function recordAutomaticFluidEvent(actor, id) {
  const combatant = automaticFluidCombatant(actor);
  if (!combatant) return null;
  const event = FLUID_EVENTS.find(entry => entry.id === id);
  try {
    await recordFluidEvent(combatant, id);
  } catch (error) {
    console.warn("Field Agent's Handbook | Fluid initiative was not recorded from damage.", error);
    return loc`Fluid initiative was not logged for this (${error?.message ?? ""}); add it with Fluid initiative event.`;
  }
  return loc`Initiative ${event?.amount ?? ""} at the end of the round (${event?.label ?? id}). The GC can take it back if it should not count.`;
}

/** Persistent fatigue is an event in every round it affects, including the first round after a reconnect. */
export async function queueRoundFatigue(combat) {
  if (!combat?.started || readSetting("autoFluidEvents", true) === false) return;
  for (const combatant of combat.combatants ?? []) {
    if (!combatant.isOwner || !Number.isFinite(combatant.initiative)) continue;
    const state = fluid(combatant);
    if (state.round !== null && state.round !== combat.round) continue;
    const context = actorConditionContext(combatant.actor);
    for (const id of ["fatigued", "exhausted"]) {
      if (!context[id] || state.dismissedConditions?.includes(id) || state.modifiers.some(entry => entry.id === id))
        continue;
      await queueResources(
        [combatant.actor],
        async () => {
          const current = fluidForRound(combatant, combat.round);
          if (!current.dismissedConditions?.includes(id) && !current.modifiers.some(entry => entry.id === id))
            await recordFluidEventLocked(combatant, id);
        },
        { messages: [combat] }
      );
    }
  }
}

export function registerAutomaticFluidSetting() {
  game.settings.register("spycraft2", "autoFluidEvents", {
    name: locKey`Record fluid initiative from damage`,
    hint: locKey`When applied damage costs a combatant wounds, the matching end-of-round Initiative change is logged for you.`,
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });
}

/** Dialog: choose a combatant and an event. */
/**
 * Each combatant's name as the console shows it: a name several combatants share gets "#1", "#2"… in turn order, so
 * three "Guard" rows, the acting heading and a notice can be told apart.
 */
export function combatantLabels(combat) {
  const turns = [...(combat?.turns ?? [])],
    totals = new Map(),
    seen = new Map();
  for (const combatant of turns) totals.set(combatant.name, (totals.get(combatant.name) ?? 0) + 1);
  return new Map(
    turns.map(combatant => {
      // The token's own number, the same one every picker and card shows, even when only one of its name fights;
      // turn order only when there is no token.
      const own = tokenNumber(combatant.token ?? combatant);
      if (own) return [combatant.id, `${combatant.name} ${own}`];
      if (totals.get(combatant.name) < 2) return [combatant.id, combatant.name];
      const number = (seen.get(combatant.name) ?? 0) + 1;
      seen.set(combatant.name, number);
      return [combatant.id, `${combatant.name} #${number}`];
    })
  );
}

/** Whether two recorded events are the same entry: every stored field equal. */
export const sameFluidEvent = (a, b) => !!a && !!b && JSON.stringify(a) === JSON.stringify(b);
/** The recorded event a "combatantId:index" choice names, or null when it is no longer there. */
function removalOf(combat, choice) {
  const [id, at] = String(choice ?? "").split(":"),
    combatant = combat?.combatants?.get?.(id),
    index = Number(at),
    entry = combatant ? fluidForRound(combatant, combat.round).modifiers[index] : null;
  return entry && combatant.isOwner ? { combatant, index, entry } : null;
}
/** Take one recorded end-of-round event off a combatant; nothing has been applied yet, so the Count stays. */
export async function removeFluidEvent(combatant, index, expected = null) {
  return queueResources(
    [combatant?.actor],
    async () => {
      const fresh = combatant.parent?.combatants.get?.(combatant.id) ?? combatant,
        state = fluidForRound(fresh, fresh.parent?.round),
        entry = state.modifiers[index];
      if (!entry || (expected && (entry.id !== expected.id || entry.amount !== expected.amount)))
        throw new Refusal(loc`That event is no longer logged.`);
      await fresh.update({
        "flags.spycraft2.fluid": {
          ...state,
          modifiers: state.modifiers.filter((_, at) => at !== index),
          ...(["fatigued", "exhausted"].includes(entry.id)
            ? { dismissedConditions: [...new Set([...(state.dismissedConditions ?? []), entry.id])] }
            : {})
        }
      });
      return entry;
    },
    { messages: [combatant?.parent].filter(Boolean) }
  );
}
/** One line saying when the chosen event moves the Count: at once, or with the rest at the end of the round. */
export function fluidPreviewLine(id, { count, due, immediate } = {}) {
  if (id === "remove") return loc`Nothing has been applied yet: the event just stops counting at the end of the round.`;
  if (immediate) return loc`Changes the Count at once${Number.isFinite(count) ? loc` (now ${count})` : ""}.`;
  if (!due || !Number.isFinite(count)) return loc`Applies when the round ends.`;
  const sign = value => `${value > 0 ? "+" : ""}${value}`;
  return due.rows.length
    ? loc`Applies when the round ends. As logged so far: ${count} → ${due.count} (${sign(due.delta)}${due.capped ? ", " + loc`limited to ±10` : ""}).`
    : loc`Applies when the round ends; nothing is logged for this combatant yet.`;
}

export async function fluidEventDialog(combat = game.combat, preset = null) {
  const pendingRounds = [
    ...new Set(
      [...(combat?.combatants ?? [])]
        .map(c => c.flags?.spycraft2?.fluidSettlement)
        .filter(s => s?.state === "effectsPending")
        .map(s => s.round)
    )
  ];
  for (const round of pendingRounds) await applyEndOfRound(combat, round);
  if (!combat?.started) return refuse(loc`Start the combat first.`);
  // The acting combatant first, then the rest in turn order, numbered when they share a name.
  const labels = combatantLabels(combat),
    mine = (combat.turns ?? [...combat.combatants])
      .filter(combatant => combatant.isOwner)
      .sort((a, b) => (b.id === combat.combatant?.id) - (a.id === combat.combatant?.id));
  if (!mine.length) return refuse(loc`You control no combatant in this fight.`);
  const signedCount = value => `${value > 0 ? "+" : ""}${value}`;
  // What the round's end will do to each Count as things stand: the raw sum, and what the ±10 limit leaves of it.
  const outlook = combatant => {
    const state = fluidForRound(combatant, combat.round);
    return endOfRound(combatant.initiative, state.modifiers, { alreadyApplied: -(Number(state.delayed) || 0) });
  };
  const rows = mine.map(combatant => {
    const due = outlook(combatant),
      raw = due.rows.reduce((sum, entry) => sum + entry.amount, 0);
    return [
      combatant.id,
      `${labels.get(combatant.id) ?? combatant.name}: ${combatant.initiative ?? loc`not rolled`}${
        raw
          ? due.capped
            ? loc` (${signedCount(raw)} pending, ${signedCount(due.delta)} after the ±10 limit)`
            : loc` (${signedCount(raw)} pending)`
          : ""
      }`
    ];
  });
  // Events already recorded this round, so a mistaken one can be taken back.
  const recorded = mine.flatMap(combatant =>
    fluidForRound(combatant, combat.round).modifiers.map((entry, index) => [
      `${combatant.id}:${index}`,
      `${labels.get(combatant.id) ?? combatant.name}: ${entry.label} (${signedCount(entry.amount)})`
    ])
  );
  // What each choice named when the dialog opened: a list changed meanwhile must not shift the choice to another event.
  const offered = new Map(
      mine.flatMap(combatant =>
        fluidForRound(combatant, combat.round).modifiers.map((entry, index) => [`${combatant.id}:${index}`, entry])
      )
    ),
    offeredRound = combat.round;
  const groups = [...new Set(FLUID_EVENTS.map(event => event.group))];
  const eventOptions =
    groups
      .map(
        group =>
          `<optgroup label="${esc(group)}">${options(FLUID_EVENTS.filter(event => event.group === group).map(event => [event.id, `${event.label}${event.amount === null ? "" : ` (${event.amount > 0 ? "+" : ""}${event.amount})`}`]))}</optgroup>`
      )
      .join("") +
    (recorded.length
      ? `<optgroup label="${esc(loc`Corrections`)}">${options([["remove", loc`Take back a logged event`]])}</optgroup>`
      : "");
  const immediate = new Set(["delay", "press", "ready"]);
  const input = await ask(
    loc`Log a fluid initiative event`,
    `
    <p>${loc`Logged modifiers apply when the round ends, limited to ±10 in a round (Table 5.2). Delay, Press and a triggered Ready change the Count at once.`}</p>
    <label>${loc`Combatant and Initiative Count`} <select name="combatantId">${options(rows, preset?.id ?? combat.combatant?.id)}</select></label>
    <label>${loc`Event`} <select name="id">${eventOptions}</select></label>
    <p class="hint" data-fluid-preview aria-live="polite"></p>
    ${recorded.length ? `<label data-when="id=remove">${loc`Logged event to take back`} <select name="removal">${options(recorded)}</select></label>` : ""}
    <label data-when="id!=press|ready|bleeding|fatigued|exhausted|shaken2|criticalInjury|diversion|regroup|remove">${loc`Times it applies (attacks, dice spent, damage points, Counts delayed)`} <input type="number" name="times" min="1" value="1" /></label>
    <label data-when="id=diversion">${loc`Rolled Count loss (Diversion only)`} <input type="number" name="amount" min="1" max="8" /></label>
    <label data-when="id=unproficient">${loc`Weapon (proficiency penalty only)`} <input name="weapon" /></label>
    <label data-when="id=ready">${loc`Count at which the Ready trigger occurred`} <input type="number" name="triggerCount" value="${combat.combatant?.initiative ?? 0}" /></label>`,
    loc`Record event`,
    // Refused inside the dialog, so the combatant and event chosen stay chosen.
    values => {
      if (values.id === "remove") return removalOf(combat, values.removal) ? "" : loc`Choose the event to take back.`;
      if (values.id === "diversion" && !(Number(values.amount) >= 1))
        return loc`Enter the rolled Count loss for Diversion.`;
      const timed = !/^(press|ready|bleeding|fatigued|exhausted|shaken2|criticalInjury|diversion|regroup)$/.test(
        values.id
      );
      if (timed && !(Number(values.times) >= 1)) return loc`Times it applies must be 1 or more.`;
      return fluidEventRefusal(combat.combatants.get(values.combatantId), values.id, values);
    },
    {
      // One line under the event says when the Count moves: now, or with the rest when the round ends.
      render: (event, app) => {
        const root = app?.element ?? event?.target,
          line = root?.querySelector?.("[data-fluid-preview]"),
          who = root?.querySelector?.('[name="combatantId"]'),
          what = root?.querySelector?.('[name="id"]');
        if (!line || !who || !what) return;
        const show = () => {
          const combatant = combat.combatants.get(who.value);
          line.textContent = fluidPreviewLine(what.value, {
            count: combatant?.initiative,
            due: combatant ? outlook(combatant) : null,
            immediate: immediate.has(what.value)
          });
        };
        for (const field of [who, what]) field.addEventListener("change", show);
        show();
      }
    }
  );
  if (!input) return null;
  if (input.id === "remove") {
    const removal = removalOf(combat, input.removal),
      shown = offered.get(input.removal);
    if (!removal) return refuse(loc`That event is no longer logged.`);
    if (combat.round !== offeredRound || !shown || !sameFluidEvent(shown, removal.entry))
      return refuse(loc`The events changed while this was open. Open Fluid initiative event again and choose.`);
    try {
      await withUndo(
        [removal.combatant.actor],
        loc`Fluid initiative: ${combatantName(removal.combatant)}, ${removal.entry.label} taken back`,
        () => removeFluidEvent(removal.combatant, removal.index, removal.entry)
      );
      await say(
        loc`${esc(combatantName(removal.combatant))}: ${esc(removal.entry.label)} (${signedCount(removal.entry.amount)}) taken back; it no longer counts at the end of the round.`
      );
      return { removed: removal.entry };
    } catch (error) {
      return refuseOrThrow(error);
    }
  }
  const combatant = combat.combatants.get(input.combatantId);
  try {
    // The Undo note puts the Count and the round's fluid record back, as long as nothing changed them since.
    const label = FLUID_EVENTS.find(event => event.id === input.id)?.label ?? input.id;
    const result = await withUndo([combatant.actor], loc`Fluid initiative: ${combatantName(combatant)}, ${label}`, () =>
      recordFluidEvent(combatant, input.id, input)
    );
    await say(
      `${esc(combatantName(combatant))}: ${esc(label)} — ${result.pending === undefined ? `${loc`Initiative Count is now`} <b>${result.count}</b>.` : loc`${result.pending > 0 ? "+" : ""}${result.pending} pending at the end of the round.`}${result.note ? ` ${esc(result.note)}` : ""}`
    );
    return result;
  } catch (error) {
    return refuseOrThrow(error);
  }
}

/** The actions a combatant has spent on the current turn. */
const actionsOf = combatant =>
  actionBudget(combatant.flags?.spycraft2?.actions, { round: combatant.parent?.round ?? 0 });

/** Give back up to `count` of the half actions a combatant has marked this turn (an Undo of a card's mark). */
export async function giveBackHalfActions(combatant, count) {
  let state = actionsOf(combatant);
  for (let given = 0; given < count && state.used > 0; given++) state = giveBackAction(state, -1);
  await combatant.update({ "flags.spycraft2.actions": state });
  return state;
}

/** Half actions a combatant has spent this turn, whatever a Press added to its budget. */
export const halfActionsSpent = combatant => actionsOf(combatant).used;

/** A Press this round buys one more half action. */
const extraHalfActions = combatant => (fluidForRound(combatant, combatant.parent?.round).pressed ? 1 : 0);

/** Half actions a combatant still has this turn, counting a Press. */
export const halfActionsLeft = combatant =>
  HALF_ACTIONS_PER_TURN + extraHalfActions(combatant) - actionsOf(combatant).used;

/** Spend a half or full action from a combatant's turn, or give the turn's actions back with kind "reset". */
export async function spendTurnAction(
  combatant,
  kind,
  { quiet = false, label = loc`the GC Console`, extraUpdate = null, reservation = null } = {}
) {
  if (!combatant) return null;
  if (triggeredReadied(combatant)) {
    if (kind !== "half")
      return refuse(loc`A triggered readied action supplies one half action; finish or spend that action first.`);
    await combatant.update({ "flags.spycraft2.readiedTriggered.used": true, ...(extraUpdate ?? {}) });
    return { ok: true, readied: true };
  }
  const state = actionsOf(combatant);
  if (kind === "reset") {
    const result = await combatant.update({ "flags.spycraft2.actions": resetActions(state), ...(extraUpdate ?? {}) });
    await reconcileActionRefund(combatant);
    return result;
  }
  const result = spendAction(state, kind, { extra: extraHalfActions(combatant), label });
  if (!result.ok) {
    // As with an attack that goes over: what is left is used up and the GC is told, rather than nothing recorded.
    if (!quiet)
      ui.notifications.warn(
        loc`${combatantName(combatant)} had ${result.left} ${countNoun(result.left, loc`half action`, loc`half actions`)} left this turn; this took more, and the turn is now used up.`
      );
    if (result.left > 0)
      await combatant.update({
        "flags.spycraft2.actions": setActionsUsed(state, state.used + result.left, label),
        ...(extraUpdate ?? {})
      });
    else if (extraUpdate) await combatant.update(extraUpdate);
    return null;
  }
  if (reservation)
    result.state.reservations = Array.from({ length: result.state.used }, (_, i) =>
      i < state.used ? (state.reservations?.[i] ?? null) : reservation
    );
  await combatant.update({ "flags.spycraft2.actions": result.state, ...(extraUpdate ?? {}) });
  return result;
}

/**
 * Before an action from the sheet: say so when the acting character's turn has too little left for it, so the
 * warning comes before the roll and not after. `need` is the half actions the action takes at least.
 * @returns {boolean} whether a warning was shown
 */
export function warnBeforeOverspend(actor, need = 1) {
  const combat = actor?.participatingCombat;
  const ready = combat?.started
    ? [...(combat.combatants ?? [])].find(c => c.actor?.uuid === actor.uuid && triggeredReadied(c, combat))
    : null;
  if (ready && need <= 1) return false;
  const combatant = combat?.started ? combat.combatant : null;
  if (!combatant || combatant.actor?.uuid !== actor.uuid) return false;
  const left = halfActionsLeft(combatant);
  if (left >= need) return false;
  ui.notifications.warn(
    left > 0
      ? loc`${combatantName(combatant)} has ${left} half action left this turn, and this takes ${need}. The GC decides whether it stands.`
      : loc`${combatantName(combatant)} has no half actions left this turn. The GC decides whether this stands.`
  );
  return true;
}

/**
 * Mark the time an action took on the acting character's turn, after the action went through. Only the combatant whose
 * turn it is spends; an action taken outside one's own turn (a reaction, a free attack) leaves the record alone. When
 * the turn has too little left the action still stands, as the GC decides, and the player is told.
 * @param {Actor} actor
 * @param {"half"|"full"} kind
 * @returns {Promise<object|null>} the spend, or null when nothing was marked
 */
export async function markActionSpent(
  actor,
  kind,
  { label = "", warned = false, preserveFlatFooted = false, extraUpdate = null } = {}
) {
  const combat = actor?.participatingCombat;
  const clearFlatFootedAfterAction = () => clearActionFlatFooted(actor, combat, preserveFlatFooted);
  const ready = combat?.started
    ? [...(combat.combatants ?? [])].find(c => c.actor?.uuid === actor.uuid && triggeredReadied(c, combat))
    : null;
  if (ready?.isOwner) {
    await ready.update({ "flags.spycraft2.readiedTriggered.used": true, ...(extraUpdate ?? {}) });
    return { ok: true, readied: true };
  }
  const combatant = combat?.started ? combat.combatant : null;
  if (!combatant || combatant.actor?.uuid !== actor.uuid || !combatant.isOwner) return null;
  const result = spendAction(actionsOf(combatant), kind, { extra: extraHalfActions(combatant), label });
  if (!result.ok) {
    if (!warned)
      ui.notifications.warn(
        game.user?.isGM
          ? loc`${combatantName(combatant)} had ${result.left} ${countNoun(result.left, loc`half action`, loc`half actions`)} left this turn; this took more, and the turn is now used up.`
          : loc`${combatantName(combatant)} had ${result.left} ${countNoun(result.left, loc`half action`, loc`half actions`)} left this turn; this took more. The GC decides whether it stands.`
      );
    if (result.left > 0)
      await combatant.update({
        "flags.spycraft2.actions": setActionsUsed(actionsOf(combatant), actionsOf(combatant).used + result.left, label),
        ...(extraUpdate ?? {})
      });
    else if (extraUpdate) await combatant.update(extraUpdate);
    await clearFlatFootedAfterAction();
    return null;
  }
  await combatant.update({ "flags.spycraft2.actions": result.state, ...(extraUpdate ?? {}) });
  await clearFlatFootedAfterAction();
  return result;
}

export async function clearActionFlatFooted(actor, combat, preserveFlatFooted = false) {
  if (preserveFlatFooted || !actor?.statuses?.has?.("flat-footed") || actor.statuses.has("reeling")) return;
  // Stand Up imposes flat-footed for the rest of the round (p.360); another half action on the same turn must not clear it.
  const ffSource = actor.flags?.spycraft2?.flatFootedSource;
  if (
    ffSource?.source === "standUp" &&
    ffSource.combatId === (combat?.id ?? null) &&
    ffSource.round === (combat?.round ?? null) &&
    ffSource.turn === (combat?.turn ?? null)
  )
    return;
  if (
    !flatFootedEndsOnTurn(
      { round: combat?.round, surprise: combat?.flags?.spycraft2?.surprise ?? null },
      { playerSide: actor.hasPlayerOwner === true }
    )
  )
    return;
  try {
    await setConditionStatus(actor, "flat-footed", false, { label: loc`Flat-footed`, aliases: ["flatFooted"] });
    if (ffSource?.source === "standUp") await actor.update?.({ "flags.spycraft2.flatFootedSource": null });
  } catch {
    /* flat-footed clearing stays non-fatal if another write raced */
  }
}

/**
 * Wrap a sheet action so that, once it goes through, it marks its time on the actor's turn. `kind` is the time, or a
 * function that reads it from the action's result (an attack's cost depends on what was declared).
 */
export const costsAction = (kind, handler, label = "") =>
  async function (event, target) {
    // Where the pressed control sits (its row, its window), read before the action can redraw it away.
    const place = target?.isConnected ? describe(target) : null;
    // A fixed cost is known before the action; one read from the result takes a half action at least. `label`
    // names the action on the pip it marks; an action that may cost nothing (no label) is not warned about.
    const result = await handler.call(this, event, target);
    const spent = typeof kind === "function" ? kind(result) : kind;
    const name = typeof label === "function" ? label() : label;
    // Only an action that went ahead is warned about: a refused one has said why already.
    const warned =
      result && spent && label && !this.actionPaid ? warnBeforeOverspend(this.actor, ACTION_COST[spent] ?? 1) : false;
    const mark = () => {
      this.validateHudTurn?.();
      return markActionSpent(this.actor, spent, {
        label: name,
        warned,
        preserveFlatFooted: result?.preserveFlatFooted === true
      });
    };
    if (result && spent && !this.actionPaid) {
      const marked = this.validateHudTurn ? await queueResources([this.actor], mark) : await mark();
      if (marked) this.render?.();
    }
    // The redraw replaces the pressed button: a keyboard user keeps the focus on its copy, not the page.
    // The copy on the same row, as focus-return finds it: never the first control of that kind on another row.
    const doc = target?.ownerDocument;
    if (doc && place && this.element) laterUnlessMoved(doc, () => restore(place, doc), [60, 400]);
    return result;
  };

/** Apply every combatant's recorded modifiers for the round that just ended. */
export function applyEndOfRound(combat, endedRound) {
  // Queued with the dramatic-scene doubling, so each reads the Count the other wrote.
  return queueInitiative(() => endOfRoundWork(combat, endedRound));
}
/**
 * An untriggered readied action stays active into the next round, until its owner's Initiative Count comes round
 * again (p.355); it lapses then. The note goes where the Ready note went: to the GC only for a GC character.
 */
export async function lapseReadied(combat, combatant) {
  const readied = combatant?.flags?.spycraft2?.readied;
  if (!readied || !Number.isFinite(readied.round) || readied.round >= combat.round) return false;
  await combatant.update({ "flags.spycraft2.readied": null });
  // The trigger itself is not repeated: this note may be read by the whole table.
  await say(loc`${esc(combatantName(combatant))}'s readied action lapsed unused.`, gcOnly(combatant));
  return true;
}
async function endOfRoundWork(combat, endedRound) {
  const lines = [];
  for (const candidate of [...combat.combatants]) {
    await queueResources(
      [candidate.actor],
      async () => {
        const combatant = combat.combatants.get?.(candidate.id) ?? candidate;
        const prior = combatant.flags?.spycraft2?.fluidSettlement;
        if (prior?.round === endedRound && prior.state === "effectsPending") {
          await finishFluidConditions(combatant, prior);
          return;
        }
        if (prior?.round === endedRound && prior.state === "complete") return;
        const state = fluid(combatant);
        if ((state.round !== null && state.round !== endedRound) || !Number.isFinite(combatant.initiative)) return;
        // Counts given up to Delay this round use up the same ±10 limit (p.324).
        let modifiers = state.round === endedRound ? state.modifiers : [];
        if (readSetting("autoFluidEvents", true) !== false) {
          const context = actorConditionContext(combatant.actor);
          for (const id of ["fatigued", "exhausted"])
            if (context[id] && !(state.round === endedRound && state.dismissedConditions?.includes(id)))
              modifiers = addFluidModifier(modifiers, fluidModifier(id)).list;
        }
        const result = endOfRound(combatant.initiative, modifiers, {
          alreadyApplied: state.round === endedRound ? -(Number(state.delayed) || 0) : 0
        });
        const pieces = result.rows.map(row => `${row.label} ${row.amount > 0 ? "+" : ""}${row.amount}`);
        if (!result.delta && !result.reeling && !result.mustPress) {
          await combatant.update({
            "flags.spycraft2.fluid": { round: null, modifiers: [], delayed: 0, pressed: false },
            "flags.spycraft2.fluidSettlement": { round: endedRound, result, state: "complete" },
            ...settledCountEvents(combatant, endedRound)
          });
          return;
        }
        await combatant.update({
          initiative: result.count,
          "flags.spycraft2.fluid": { round: null, modifiers: [], delayed: 0, pressed: false },
          "flags.spycraft2.mustPress": result.mustPress,
          "flags.spycraft2.fluidSettlement": {
            round: endedRound,
            result,
            state: result.reeling ? "effectsPending" : "complete"
          },
          ...settledCountEvents(combatant, endedRound)
        });
        if (result.reeling) await finishFluidConditions(combatant, { round: endedRound, result });
        lines.push(
          `${esc(combatantName(combatant))}: ${combatant.initiative}${pieces.length ? ` (${esc(pieces.join(", "))}${result.capped ? loc`; limited to ±10` : ""})` : ""}${result.reeling ? ` — <b>${loc`reeling and flat-footed`}</b>${loc`: Count was 0 or less, +20`}` : ""}${result.mustPress ? ` — <b>${loc`must Press`}</b> ${loc`as the first action (Count 50+)`}` : ""}`
        );
      },
      { messages: [combat] }
    );
  }
  if (lines.length) await say(`<b>${loc`Fluid initiative — end of round ${endedRound}`}</b><br>${lines.join("<br>")}`);
  return lines;
}

async function finishFluidConditions(combatant, settlement) {
  for (const [id, label] of [
    ["reeling", loc`Reeling`],
    ["flat-footed", loc`Flat-footed`]
  ])
    await setConditionStatus(combatant.actor, id, true, {
      label,
      operationId: `fluid-${combatant.id}-${settlement.round}-${id}`
    });
  await combatant.update({ "flags.spycraft2.fluidSettlement.state": "complete" });
}

/**
 * Break remaining ties (same Count and bonus) with a d20 roll-off stored on the combatants. Only members with no
 * stored roll-off roll, so two tied combatants never swap places when a third joins them; one pass runs at a time
 * for each fight.
 */
const tiebreakRuns = new Map();
export function rollTiebreaks(combat = game.combat) {
  const key = combat?.id ?? "";
  const run = (tiebreakRuns.get(key) ?? Promise.resolve()).catch(() => 0).then(() => rollTiebreaksNow(combat));
  tiebreakRuns.set(key, run);
  return run;
}
async function rollTiebreaksNow(combat) {
  const groups = new Map();
  for (const combatant of combat?.combatants ?? []) {
    if (!Number.isFinite(combatant.initiative)) continue;
    const key = `${combatant.initiative}|${bonusOf(combatant)}`;
    groups.set(key, [...(groups.get(key) ?? []), combatant]);
  }
  let rolled = 0;
  for (const tied of groups.values()) {
    const stored = combatant => Number.isFinite(combatant.flags?.spycraft2?.tiebreak);
    if (tied.length < 2 || tied.every(stored)) continue;
    const seen = new Set(tied.filter(stored).map(combatant => combatant.flags.spycraft2.tiebreak));
    for (const combatant of tied.filter(entry => !stored(entry))) {
      let value;
      do {
        value = (await new Roll("1d20").evaluate()).total + Math.random();
      } while (seen.has(value));
      seen.add(value);
      rolled++;
      await combatant.update({ "flags.spycraft2.tiebreak": value });
    }
  }
  return rolled;
}

/** One Initiative check for a set of NPCs (p.323): by default every unrolled non-player combatant, grouped by actor. */
const combatantsOf = combat => [...(combat?.combatants ?? [])];

export async function rollGroupInitiative(combat = game.combat, { single = false } = {}) {
  if (!game.user.isGM) return null;
  if (!combat) return refuse(loc`There is no active combat.`);
  // NPCs only: an agent nobody owns today (an absent player's character) still rolls its own check, so it can be
  // boosted, and is named in the report instead.
  const unrolled = combat.combatants.filter(
      combatant => combatant.initiative === null && combatant.actor && !combatant.isDefeated
    ),
    // An NPC a player runs is that player's to roll.
    pending = unrolled.filter(combatant => combatant.actor.type === "npc" && !combatant.hasPlayerOwner),
    left = unrolled.filter(combatant => combatant.actor.type !== "npc" && !combatant.hasPlayerOwner);
  const groups = new Map();
  for (const combatant of pending) {
    const key = single
      ? "all"
      : combatant.actor.isToken
        ? (combatant.token?.baseActor?.id ?? combatant.actorId)
        : combatant.actorId;
    groups.set(key, [...(groups.get(key) ?? []), combatant]);
  }
  const lines = [];
  let rolled = 0;
  const keyOf = combatant =>
    combatant.actor?.isToken ? (combatant.token?.baseActor?.id ?? combatant.actorId) : combatant.actorId;
  for (const [key, group] of groups) {
    // A late arrival of a kind already rolled joins that kind's Count instead of rolling its own (p.323).
    const rolledKin = single
      ? null
      : combatantsOf(combat).find(
          other => Number.isFinite(other.initiative) && other.actor?.type === "npc" && keyOf(other) === key
        );
    if (rolledKin) {
      for (const combatant of group) await combatant.update({ initiative: rolledKin.initiative });
      lines.push(
        loc`${esc(group.map(member => member.name).join(", "))}: joins ${esc(rolledKin.name)} on Count ${rolledKin.initiative}`
      );
      rolled += 1;
      continue;
    }
    // Each member's own Initiative roll is asked for first, so a Shaken source waiting for review holds that member
    // back, as it would on a roll of its own.
    const members = [],
      held = [];
    for (const combatant of group) {
      try {
        combatant.getInitiativeRoll?.();
        members.push(combatant);
      } catch (error) {
        held.push(loc`${esc(combatantName(combatant))}: not rolled (${esc(error.message)})`);
      }
    }
    lines.push(...held);
    if (!members.length) continue;
    // The group's d20 comes from the first member's own roll, so Lightning Reflexes (roll twice, keep one) applies.
    let roll;
    try {
      roll = await (members[0].getInitiativeRoll?.() ?? new Roll("1d20")).evaluate();
    } catch (error) {
      lines.push(loc`${esc(members.map(member => member.name).join(", "))}: not rolled (${esc(error.message)})`);
      continue;
    }
    const d20 = Number.isFinite(roll.dice?.[0]?.total) ? roll.dice[0].total : roll.total - bonusOf(members[0]);
    for (const combatant of members) await combatant.update({ initiative: d20 + bonusOf(combatant) });
    // The card gives each member's Count, with the shared die beside it.
    lines.push(
      loc`d20 ${d20}: ${esc(members.map(member => loc`${member.name} Count ${member.initiative}`).join(", "))}`
    );
    rolled += 1;
  }
  if (left.length)
    lines.push(
      loc`Not rolled, no player owns them: ${esc(left.map(member => member.name).join(", "))}. Roll from the sheet or the tracker.`
    );
  if (lines.length) await say(`<b>${loc`Group Initiative`}</b><br>${lines.join("<br>")}`, { whisper: true });
  else ui.notifications?.info(loc`Every NPC in this fight already has an Initiative Count.`);
  return rolled;
}

/** Surprise round (p.323): enter each group's opposed result; winners are flagged and announced. */
export async function surpriseRoundDialog(combat = game.combat) {
  if (!game.user.isGM) return null;
  if (!combat) return refuse(loc`Create the combat first.`);
  const input = await ask(
    loc`Set the surprise round`,
    `
    <p>${loc`Enter each side's opposed team Blend/Stealth or Sneak/Hide result (p.323). Winners get one free, half or full action in Initiative order (1 free action max).`}</p>
    <label>${loc`Awareness`} <select name="aware">${options(
      [
        ["none", loc`Neither side aware`, loc`Neither side knows the other is there.`],
        ["some", loc`One side concealing`, loc`One group is concealing itself from the other.`],
        ["all", loc`Everyone aware`, loc`No surprise round occurs.`]
      ],
      "none"
    )}</select></label>
    <label>${loc`Player characters’ result`} <input type="number" name="players" value="0" /></label>
    <label>${loc`Opponents’ result`} <input type="number" name="opponents" value="0" /></label>
    <label>${loc`Concealing group`} <select name="actingGroup">${options(
      [
        ["players", loc`Player characters`],
        ["opponents", loc`Opponents`]
      ],
      "opponents"
    )}</select></label>`,
    loc`Set the surprise round`
  );
  if (!input) return null;
  let result;
  try {
    result = surpriseRound({
      groups: [
        { id: "players", result: Number(input.players) },
        { id: "opponents", result: Number(input.opponents) }
      ],
      aware: input.aware,
      actingGroup: input.actingGroup
    });
  } catch (error) {
    return refuseOrThrow(error);
  }
  const was = combat.flags?.spycraft2?.surprise ?? null;
  await combat.update({
    "flags.spycraft2.surprise": result.occurs ? { winners: result.winners, round: combat.round } : null
  });
  // Undo sets the fight's surprise mark back to what it was before.
  await postUndo(loc`Surprise round set`, [], { combatSurprise: { combat: combat.id, was } }).catch(() => null);
  await say(
    result.occurs
      ? `<b>${loc`Surprise round:`}</b> ${loc`${result.winners[0] === "players" ? "the player characters" : "the opponents"} act — 1 free, half or full action each, in Initiative order. Everyone else waits for round 1.`}`
      : `<b>${loc`No surprise round.`}</b> ${esc(result.reason)}`
  );
  return result;
}

// The end-of-round pass of the latest round change; other hooks wait for it before reading the new order.
let endOfRoundPass = Promise.resolve();
/** Resolves once fluid initiative has finished reordering the combat for the latest round change. */
export const fluidRoundSettled = () => endOfRoundPass;

/**
 * Whether a combatant's flat-footedness ends as its turn begins: it is about to act (p.342). Not in a surprise round
 * the combatant's side did not win, since it takes no action then.
 * @param {{round:number, surprise?:{winners:string[], round:number}|null}} combat
 * @param {{playerSide:boolean}} combatant
 */
export function flatFootedEndsOnTurn(combat, { playerSide }) {
  const surprise = combat?.surprise;
  if (surprise && surprise.round === combat.round)
    return (surprise.winners ?? []).includes(playerSide ? "players" : "opponents");
  return true;
}

// The flat-footed marking at the start of the latest combat; the first turn waits for it before clearing.
let startPass = Promise.resolve();

/** Whose turn it is in each fight, as the lead GM last saw it, and the fights whose round is being settled. */
const actingIn = new Map(),
  settling = new Set();
/**
 * A Count that changes re-sorts the order, but the fight stores its turn as a place in that order, so the turn
 * would pass to whoever now stands in the old place. Unless the acting character stepped down on purpose, the
 * lead GM points the turn back at the same character.
 */
/**
 * How the turn is moved onto a combatant after the order changed. The core fight re-reads its turn locally from the
 * combatant it last started, so the stored turn number may already equal the one wanted while the fight still
 * shows the old combatant: the update is always written (diff false), never dropped as unchanged.
 */
const KEEP_TURN = { spycraft2KeepTurn: true, turnEvents: false, diff: false };

/** Whether the combat tracker skips defeated combatants (the world default here). */
function skipsDefeated() {
  try {
    return globalThis.game?.settings?.get?.("core", "combatTrackerConfig")?.skipDefeated === true;
  } catch {
    return false;
  }
}

/** The late-turn record as it stood before a Delay handed the turn to an owed late roller, by combat. */
const lateBeforeDelay = new Map();
/** A Delay's hand-over in progress: for a few seconds, a turn moved back onto the delayer is moved on again. */
const handOvers = new Map();
export async function holdHandOver(combat) {
  const pending = handOvers.get(combat?.id);
  if (!pending || Date.now() > pending.until) {
    handOvers.delete(combat?.id);
    return null;
  }
  if (!combat.started || combat.combatant?.id === pending.id) return null;
  const want = combat.turns?.findIndex?.(entry => entry.id === pending.id) ?? -1;
  if (want < 0) return null;
  return combat.update({ turn: want }, KEEP_TURN);
}

/**
 * Undo of a Delay: the turn goes back to the character who delayed, once its Count is back, and no hand-over still
 * under way moves it on again.
 */
export async function restoreActingTurn(combat, combatantId) {
  if (!combat?.started || !combatantId) return null;
  handOvers.delete(combat.id);
  // A Delay that handed the turn to a late roller took their owed turn off the record: it goes back with the Undo.
  const kept = lateBeforeDelay.get(combat.id);
  lateBeforeDelay.delete(combat.id);
  if (kept?.delayer === combatantId && kept.round === combat.round)
    await combat.update({ "flags.spycraft2.late": kept.late });
  actingIn.set(combat.id, combatantId);
  combat.setupTurns?.();
  const index = combat.turns?.findIndex?.(entry => entry.id === combatantId) ?? -1;
  if (index < 0) return null;
  return combat.update({ turn: index }, KEEP_TURN);
}

turnRestorer.run = restoreActingTurn;
lateTurnStart.run = (combat, combatant) => turnStart(combat, combatant);

export async function keepActingTurn(combat, { handOver = false, handOverTurn = null } = {}) {
  if (!combat?.started || settling.has(combat.id)) return null;
  combat.setupTurns?.();
  const expected = actingIn.get(combat.id);
  const index = expected ? (combat.turns?.findIndex?.(entry => entry.id === expected) ?? -1) : -1;
  if (handOver && Number.isInteger(handOverTurn)) {
    // The acting character delayed: whoever now stands in its old place acts next, with its turn start. That one is
    // named by id now, from the new order: Foundry may still move the turn to keep the delayer active, so the turn is
    // set after that settles and checked again by id, never left on the delayer.
    const delayer = expected;
    // The fight skips defeated combatants: the turn goes to the first standing one, and when only defeated ones were
    // passed the delayer keeps its turn.
    let next = combat.turns?.[handOverTurn] ?? null;
    if (skipsDefeated())
      for (let at = handOverTurn; next && next.id !== delayer && next.isDefeated;) next = combat.turns?.[++at] ?? null;
    // A turn owed to a late roller comes before whoever now stands in the delayer's old place, as at any turn's end.
    const order = (combat.turns ?? []).map(entry => entry.id);
    const owed =
      next && next.id !== delayer && combat.flags?.spycraft2?.late?.current !== delayer
        ? lateTurnRedirect({
            round: combat.round,
            turn: order.indexOf(delayer),
            nextTurn: order.indexOf(next.id),
            nextRound: combat.round,
            order,
            late: combat.flags?.spycraft2?.late ?? null,
            skip: skippedIds(combat)
          })
        : null;
    if (owed && !owed.round && combat.turns?.[owed.turn] && owed.turn !== order.indexOf(next.id)) {
      next = combat.turns[owed.turn];
      // Kept so an Undo of this Delay gives the late roller their owed turn back.
      lateBeforeDelay.set(combat.id, { delayer, round: combat.round, late: combat.flags?.spycraft2?.late ?? null });
      await combat.update({ "flags.spycraft2.late": owed.late ?? null });
    }
    // A Delay that passes nobody leaves the delayer in its place: its turn goes on, at the new Count.
    if (next && next.id === delayer) {
      if (combat.combatant?.id !== delayer)
        await combat.update({ turn: combat.turns.findIndex(entry => entry.id === delayer) }, KEEP_TURN);
      actingIn.set(combat.id, combat.combatant?.id ?? null);
      globalThis.ui?.notifications?.info?.(
        loc`This Delay passed nobody: ${combatantName(next)} still acts, at the lower Count.`
      );
      return null;
    }
    const nextId = next?.id ?? null;
    // Learned before anything is awaited: a tie roll-off or another Count change in the meantime keeps the turn with
    // the one taking over, not with the delayer.
    const token = nextId ? { id: nextId, until: Date.now() + 3000, round: combat.round } : null;
    if (token) {
      actingIn.set(combat.id, nextId);
      handOvers.set(combat.id, token);
    }
    for (let attempt = 0; attempt < 3 && nextId; attempt++) {
      // Next or Previous turn, or a new round, cancels the hand-over: the retry stops there.
      if (handOvers.get(combat.id) !== token || combat.round !== token.round) return null;
      combat.setupTurns?.();
      const want = combat.turns?.findIndex?.(entry => entry.id === nextId) ?? -1;
      if (want < 0 || (combat.turn === want && combat.combatant?.id === nextId && attempt > 0)) break;
      await combat.update({ turn: want }, KEEP_TURN);
      await new Promise(resolve => setTimeout(resolve, 60));
    }
    actingIn.set(combat.id, combat.combatant?.id ?? null);
    await turnStart(combat, combat.combatant);
    return null;
  }
  if (handOver || index < 0) {
    actingIn.set(combat.id, combat.combatant?.id ?? null);
    return null;
  }
  if (index === combat.turn) return null;
  return combat.update({ turn: index }, KEEP_TURN);
}

/**
 * What happens as a combatant's turn begins, whichever way the turn reached it (Next turn, a Delay handing it on): a
 * readied action left from an earlier round lapses (p.355), and flat-footedness ends (p.342).
 */
export async function turnStart(combat, combatant) {
  const actor = combatant?.actor;
  if (!combat?.started || !combatant) return;
  await lapseReadied(combat, combatant);
  // A reeling character loses its next 2 half actions (p.344): this turn's are marked spent and the condition ends.
  // It has not acted, so flat-footedness stays.
  if (actor?.statuses?.has?.("reeling")) {
    try {
      await combatant.update({ "flags.spycraft2.actions": setActionsUsed(actionsOf(combatant), 2, loc`Reeling`) });
      await setConditionStatus(actor, "reeling", false, { label: loc`Reeling` });
      await say(
        loc`${combatantName(combatant)} is reeling and loses this turn's 2 half actions (p.344).`,
        gcOnly(combatant)
      );
    } catch {
      /* left for the GC */
    }
    return;
  }
  if (!actor?.statuses?.has?.("flat-footed")) return;
  const facts = { round: combat.round, surprise: combat.flags?.spycraft2?.surprise ?? null };
  if (!flatFootedEndsOnTurn(facts, { playerSide: actor.hasPlayerOwner === true })) return;
  try {
    await setConditionStatus(actor, "flat-footed", false, { label: loc`Flat-footed`, aliases: ["flatFooted"] });
  } catch {
    /* supplied by another source: left for the GC */
  }
}

/**
 * Turns that went by while no GC was connected ran no turn start, so flat-footedness that should have ended is still
 * marked. When the lead GC's client loads, each started fight catches up: in round 1 everyone whose turn has come, and
 * the acting combatant in any round.
 */
export async function catchUpFlatFooted(combat) {
  if (!combat?.started) return;
  const turns = combat.turns ?? [];
  const due = combat.round === 1 ? turns.slice(0, Math.max(0, combat.turn) + 1) : [combat.combatant].filter(Boolean);
  const facts = { round: combat.round, surprise: combat.flags?.spycraft2?.surprise ?? null };
  for (const combatant of due) {
    const actor = combatant?.actor;
    if (!actor?.statuses?.has?.("flat-footed")) continue;
    // A turn lost to reeling is not acted, so its flat-footedness stays (see turnStart).
    const sources = actionsOf(combatant).sources ?? [];
    if (sources.includes(loc`Reeling`)) continue;
    // A late roller still owed their turn this round has not acted: flat-footed stays until that turn.
    const late = combat.flags?.spycraft2?.late;
    if (late?.round === combat.round && late.ids?.includes(combatant.id)) continue;
    if (combatant.flags?.spycraft2?.lateRoll === combat.round && combatant !== combat.combatant) continue;
    // The acting combatant counts only once it has acted: until then a flat-footed mark may be newer than its turn.
    // Its first action, or its turn ending, clears it then (see installFluidInitiativeHooks).
    if (combatant === combat.combatant && !sources.length) {
      awaitingFirstAction.add(combatant.uuid ?? combatant.id);
      continue;
    }
    if (!flatFootedEndsOnTurn(facts, { playerSide: actor.hasPlayerOwner === true })) continue;
    try {
      await setConditionStatus(actor, "flat-footed", false, { label: loc`Flat-footed`, aliases: ["flatFooted"] });
    } catch {
      /* supplied by another source: left for the GC */
    }
  }
}

/** Acting combatants the catch-up left flat-footed until they act: their first action ends it. */
const awaitingFirstAction = new Set();

/** The catch-up's waiting combatant has acted (or its turn has passed): its flat-footedness ends now. */
async function clearOnFirstAction(combatant) {
  const key = combatant?.uuid ?? combatant?.id;
  if (!key || !awaitingFirstAction.has(key)) return;
  awaitingFirstAction.delete(key);
  const combat = combatant.parent ?? combatant.combat,
    actor = combatant.actor;
  if (!combat?.started || !actor?.statuses?.has?.("flat-footed")) return;
  const facts = { round: combat.round, surprise: combat.flags?.spycraft2?.surprise ?? null };
  if (!flatFootedEndsOnTurn(facts, { playerSide: actor.hasPlayerOwner === true })) return;
  if ((actionsOf(combatant).sources ?? []).includes(loc`Reeling`)) return;
  try {
    await setConditionStatus(actor, "flat-footed", false, { label: loc`Flat-footed`, aliases: ["flatFooted"] });
  } catch {
    /* supplied by another source: left for the GC */
  }
}

/** Fights whose start has already made everyone flat-footed: the pass runs once per fight. */
const flatFootedFights = new Set();

/**
 * Recover a paid error's Count loss from its durable card, including after a GC reconnects. The lead GC runs this
 * for cards other users wrote, so the card's author has to be someone who could cost that combatant Count.
 */
export async function catchUpCriticalMiss(message) {
  const check = message?.flags?.spycraft2,
    activation = check?.criticalActivation;
  if (!check?.criticalFailure || activation?.kind !== "failure" || !(activation.cost > 0)) return false;
  if (readSetting("autoFluidEvents", true) === false) return false;
  const context = activation.initiativeContext ?? check.rollCombat;
  const combat = [...(game.combats ?? []), game.combat].find(entry => entry?.id === context?.id && entry.started);
  if (!combat || combat.round !== context.round) return false;
  const combatant = [...combat.combatants].find(entry => entry.actor?.uuid === check.actorUuid);
  if (!combatant || (!message.uuid && !message.id)) return false;
  // A card's flags only claim whose error it was; its author is who vouches for it. A GC or an owner of this
  // combatant's actor must have written it. A card whose author is gone counts for nothing.
  if (!message.author || !combatant.testUserPermission(message.author, "OWNER")) return false;
  return recordFluidEvent(combatant, "criticalMiss", {
    times: activation.cost,
    sourceUuid: message.uuid ?? message.id
  });
}

export function installFluidInitiativeHooks() {
  const catchUp = () => {
    if (!isLeadGM()) return;
    for (const combat of game.combats ?? []) {
      catchUpFlatFooted(combat).catch(() => null);
      queueRoundFatigue(combat).catch(error => ui.notifications.warn(error.message));
    }
    for (const message of game.messages ?? []) catchUpCriticalMiss(message).catch(() => null);
  };
  if (game.ready) catchUp();
  else Hooks.once("ready", catchUp);
  Hooks.on("updateChatMessage", message => {
    if (isLeadGM()) catchUpCriticalMiss(message).catch(error => ui.notifications.warn(error.message));
  });
  Hooks.on("userConnected", user => {
    if (user?.isGM) catchUp();
  });
  // A readied action set, triggered or used changes what the owner's sheet offers off-turn (Reload): redraw it.
  Hooks.on("updateCombatant", (combatant, changed) => {
    const flags = changed?.flags?.spycraft2 ?? {};
    if (!("readied" in flags || "readiedTriggered" in flags || "-=readied" in flags)) return;
    const sheet = combatant.actor?.sheet;
    if (sheet?.rendered) sheet.render();
  });
  Hooks.on("updateCombat", noteTurnAdvance);
  Hooks.on("updateCombatant", (combatant, changed) => {
    if (
      !awaitingFirstAction.size ||
      !isLeadGM() ||
      !foundry.utils.hasProperty(changed ?? {}, "flags.spycraft2.actions")
    )
      return;
    if ((actionsOf(combatant).sources ?? []).length) clearOnFirstAction(combatant).catch(() => null);
  });
  Hooks.on("updateCombat", (combat, changed) => {
    if (!awaitingFirstAction.size || !isLeadGM() || !("turn" in (changed ?? {}) || "round" in (changed ?? {}))) return;
    for (const combatant of combat.combatants ?? [])
      if (combatant !== combat.combatant && awaitingFirstAction.has(combatant.uuid ?? combatant.id))
        clearOnFirstAction(combatant).catch(() => null);
  });
  // Becoming fatigued or exhausted in a fight changes the Count at the end of the round (Table 5.2, p.324), recorded
  // for the round as wound loss is, once the application has gone through. The client that applied it records it.
  Hooks.on("spycraft2.fatigueApplied", (actor, kind) => {
    if (!["exhausted", "fatigued"].includes(kind)) return;
    recordAutomaticFluidEvent(actor, kind)
      .then(line => line && ui.notifications?.info?.(line))
      .catch(() => null);
  });
  Hooks.on("updateCombat", (combat, changed, options) => {
    if (isLeadGM() && changed?.round === 1 && !(options?.direction < 0))
      queueRoundFatigue(combat).catch(error => ui.notifications.warn(error.message));
  });
  // Everyone starts a fight flat-footed unless he joins it deliberately after it begins (p.323).
  // The start is read from the combat's own update, which every client sees: the lead GM marks the fight whoever
  // pressed Begin combat.
  Hooks.on("updateCombat", (combat, changed, options) => {
    if (changed?.round !== 1 || options?.direction < 0) return;
    if (!isLeadGM() || !setting("startFlatFooted")) return;
    // Round 1 can be entered twice (back to round 0 and forward again): the fight starts flat-footed once.
    if (flatFootedFights.has(combat.id)) return;
    flatFootedFights.add(combat.id);
    startPass = (async () => {
      for (const combatant of combat.combatants) await condition(combatant.actor, "flat-footed", "Flat-footed");
      const text = loc`Combat begins. Characters start flat-footed until they can act, unless an ability prevents it.`;
      await ChatMessage.create({
        content: `<p>${text}</p>`,
        speaker: { alias: loc`Game Control` },
        flags: { spycraft2: { combatStartNotice: text } }
      });
    })();
    return startPass;
  });
  // An NPC in a running fight has been faced: its row in the mission's XP list is marked, once, by the lead GM.
  const faced = combatants => {
    if (!isLeadGM()) return false;
    const actors = [...combatants].map(combatant => game.actors?.get?.(combatant.actorId));
    // The hand-off reads each combatant's own actor (an unlinked token's synthetic one has its own uuid and row).
    const ownActors = [...combatants].map(combatant => combatant.actor ?? game.actors?.get?.(combatant.actorId));
    // GC Console plan 4.3: the row is Faced in the story scene being played.
    if (!fightHandoff.faced) return Promise.resolve(markAntagonistsFaced(actors)).catch(() => 0);
    // 0 from the hand-off: nothing recorded, no mission in play, or a refused write. Marked met as before (a no-op
    // in the first two cases), and the GC is told, so no XP is lost.
    // The mission run the fight was in: when another starts meanwhile, nothing falls back onto it.
    // And the story scene it was in (null: none), so a write that lands after a transition credits this one.
    const run = fightHandoff.run?.(),
      epoch = missionEpoch(),
      sceneId = fightHandoff.scene?.() ?? null,
      play = sceneId ? fightHandoff.play?.(sceneId) : undefined;
    return Promise.resolve(fightHandoff.faced(ownActors, sceneId, run, play))
      .catch(() => 0)
      .then(async count => {
        // No mission in play (run null): nothing to fall back to, and nothing to tell.
        if (count || !run || missionEpoch() !== epoch || fightHandoff.run?.() !== run) return count;
        // The same actors as the hand-off (an unlinked token's own row is found by its own uuid).
        const met = await Promise.resolve(markAntagonistsFaced(ownActors)).catch(() => 0);
        const unmet = ownActors.filter(
          actor => actor && antagonistRowFor(actor) && !antagonistRowFor(actor).encountered
        );
        if (met || unmet.length)
          ui.notifications.warn(
            unmet.length
              ? loc`These could not be marked Faced or met: ${unmet.map(actor => characterName(actor)).join(", ")}. Set Faced in All at stake.`
              : loc`NPCs in the fight could not be marked Faced in the story scene; they count as met. Set Faced in All at stake if needed.`
          );
        return met;
      });
  };
  Hooks.on("updateCombat", (combat, changed, options) => {
    if (changed?.round === 1 && !(options?.direction < 0)) faced(combat.combatants);
  });
  // A fight starts with the GC's action dice unset for the session: queue one lead-GC attendance-aware setup offer
  // per session period (p.397), yielding automatically while Welcome Tour or another modal is open (W5.2).
  Hooks.on("updateCombat", (combat, changed, options) => {
    if (changed?.round !== 1 || options?.direction < 0) return;
    if (!isLeadGM() || gcDiceStatus().current) return;
    return offerSessionGCDiceSetup({
      isLead: isLeadGM,
      missionFn: () => getMission(),
      actorsFn: () => globalThis.game?.actors ?? [],
      usersFn: () => globalThis.game?.users ?? [],
      renderConsole: () => globalThis.ui?.gc?.render?.()
    }).catch(error => {
      ui.notifications.warn(error.message);
    });
  });
  Hooks.on("createCombatant", combatant => {
    if (combatant.combat?.started) faced([combatant]);
  });
  // Flat-footedness ends when the character acts (p.342): clear it as the combatant's turn begins.
  Hooks.on("updateCombat", (combat, changed) => {
    if (Object.hasOwn(changed, "turn") || Object.hasOwn(changed, "round"))
      actingIn.set(combat.id, combat.combatant?.id ?? null);
  });
  Hooks.on("deleteCombat", combat => {
    actingIn.delete(combat.id);
    flatFootedFights.delete(combat.id);
    // Flat-footedness belongs to a fight (p.342): a fight ended before someone acted leaves no stale marker, unless
    // that character is still in another running fight.
    if (!isLeadGM()) return;
    const stillFighting = new Set(
      [...(game.combats ?? [])]
        .filter(other => other.id !== combat.id && other.started)
        .flatMap(other => [...other.combatants].map(combatant => combatant.actor?.uuid))
    );
    return (async () => {
      for (const combatant of combat.combatants ?? []) {
        const actor = combatant.actor;
        if (!actor?.statuses?.has?.("flat-footed") || stillFighting.has(actor.uuid)) continue;
        await setConditionStatus(actor, "flat-footed", false, {
          label: loc`Flat-footed`,
          aliases: ["flatFooted"]
        }).catch(() => null);
      }
    })();
  });
  // After a reload the lead GM learns who is acting before any Count can move.
  const learn = () => {
    for (const combat of game.combats ?? []) if (combat.started) actingIn.set(combat.id, combat.combatant?.id ?? null);
  };
  if (game.ready) learn();
  else Hooks.once("ready", learn);
  // The core fight may keep its current combatant active after a Count change, moving the turn back onto a
  // character who just delayed past others: the lead GM moves it on again.
  Hooks.on("updateCombat", (combat, changed, options) => {
    if (!isLeadGM() || !Object.hasOwn(changed, "turn") || Object.hasOwn(changed, "round")) return;
    // Next or Previous turn is a real move: the hand-over is over and is not pressed again.
    if (options?.direction) return void handOvers.delete(combat.id);
    holdHandOver(combat).catch(() => null);
  });
  Hooks.on("updateCombat", async (combat, changed, options) => {
    if (!isLeadGM() || !combat?.started) return;
    if (!Object.hasOwn(changed, "turn") && !Object.hasOwn(changed, "round")) return;
    // The same character is still acting: only its place in the order moved.
    if (options?.direction < 0 || options?.spycraft2KeepTurn) return;
    // Who this turn belongs to is read now: a quick second Next turn must not make this pass act on someone else.
    const captured = combat.combatant;
    await startPass;
    if (Object.hasOwn(changed, "round")) {
      await null;
      await fluidRoundSettled();
      // A new round may have been reordered; its first turn is whoever leads the new order.
      return turnStart(combat, combat.combatant);
    }
    return turnStart(combat, captured);
  });
  Hooks.on("updateCombat", async (combat, changed, options) => {
    if (!isLeadGM() || !Object.hasOwn(changed, "round") || !setting("fluidInitiative")) return;
    const previous = combat.previous?.round ?? changed.round - 1;
    if (!(options?.direction > 0 || changed.round > previous) || previous < 1) return;
    let settle;
    endOfRoundPass = new Promise(resolve => (settle = resolve));
    settling.add(combat.id);
    try {
      const changedCounts = await applyEndOfRound(combat, previous);
      // Tiebreaks and the turn reset wait their place on the Initiative queue, behind any dramatic doubling the
      // pass set off, so the new order already holds the doubled Counts.
      await queueInitiative(async () => {
        await rollTiebreaks(combat);
        // The new round starts from the top of the revised order, not from whoever led the last one.
        if (changedCounts.length) {
          combat.setupTurns?.();
          if (combat.turn !== 0) await combat.update({ turn: 0 });
        }
      });
      await queueRoundFatigue(combat);
      ui.combat?.render();
    } catch (error) {
      ui.notifications.warn(loc`Fluid initiative needs review: ${error.message}`);
    } finally {
      settling.delete(combat.id);
      actingIn.set(combat.id, combat.combatant?.id ?? null);
      settle();
    }
  });
  Hooks.on("updateCombatant", (combatant, changed, options) => {
    if (Object.hasOwn(changed ?? {}, "initiative"))
      for (const message of game.messages ?? [])
        if (
          message.flags?.spycraft2?.initiativeReminder?.combatantId === combatant.id &&
          message.flags.spycraft2.initiativeReminder.combatUuid === combatant.parent?.uuid
        )
          redrawDrawnCard(message);
    // The sheet's half-action pips read the same record as the tracker's menu.
    if (changed.flags?.spycraft2?.actions && combatant.actor?.sheet?.rendered) combatant.actor.sheet.render();
    if (!isLeadGM()) return;
    const moved = Object.hasOwn(changed, "initiative");
    if (moved || Object.hasOwn(changed.flags?.spycraft2 ?? {}, "tiebreak"))
      keepActingTurn(combatant.parent, {
        handOver: options?.spycraft2HandOver === true,
        handOverTurn: options?.spycraft2HandOverTurn
      }).catch(() => {});
    if (moved) rollTiebreaks(combatant.parent).catch(() => {});
  });
  // Beside each name: what is left of the acting combatant's turn, clickable half-action pips, Delay/Ready/Trigger
  // controls, and the states that change how it is attacked.
  Hooks.on("renderCombatTracker", (_app, html) => {
    const root = html instanceof HTMLElement ? html : html?.[0];
    decorateCombatTracker(root, game.combat);
  });
  // Foundry 14 builds the tracker's right-click menu under the tracker's own class name.
  Hooks.on("getCombatTrackerContextOptions", (_app, entries) => {
    entries.push(...trackerMenuEntries());
  });
}

const trackerFocusState = new Map();
const trackerFocusBound = new WeakSet();
const trackerDocBound = new WeakSet();

function trackerFocusKey(root) {
  return root?.id || "combat";
}

function captureTrackerControl(element) {
  const button = element?.closest?.(
    ".spycraft2-tracker-controls button[data-action], .sc2-conditions-compact button[data-action]"
  );
  if (!button) return null;
  return {
    element: button,
    combatantId: button.dataset.combatant ?? "",
    action: button.dataset.action ?? "",
    index: button.dataset.index ?? ""
  };
}

function bindTrackerFocus(root) {
  if (!root || trackerFocusBound.has(root)) return;
  trackerFocusBound.add(root);
  const key = trackerFocusKey(root);
  const doc = root.ownerDocument;
  if (doc && !trackerDocBound.has(doc)) {
    trackerDocBound.add(doc);
    doc.addEventListener(
      "pointerdown",
      event => {
        for (const [savedKey] of trackerFocusState) {
          const container = doc.getElementById?.(savedKey);
          if (!container || !container.contains(event.target)) trackerFocusState.delete(savedKey);
        }
      },
      true
    );
  }
  root.addEventListener("sc2trackerpalettes", () => restoreTrackerFocus(root));
  root.addEventListener(
    "focusin",
    event => {
      const captured = captureTrackerControl(event.target);
      if (captured) trackerFocusState.set(key, captured);
      else if (event.target && event.target !== root) trackerFocusState.delete(key);
    },
    true
  );
  root.addEventListener(
    "focusout",
    event => {
      const next = event.relatedTarget;
      if (next && next !== doc?.body && !root.contains(next)) {
        trackerFocusState.delete(key);
        return;
      }
      if (!next || next === doc?.body) {
        const left = event.target;
        queueMicrotask(() => {
          const saved = trackerFocusState.get(key);
          if (saved && saved.element === left && left?.isConnected && doc?.activeElement !== left) {
            trackerFocusState.delete(key);
          }
        });
      }
    },
    true
  );
}

function restoreTrackerFocus(root) {
  const doc = root?.ownerDocument;
  if (!doc) return;
  const key = trackerFocusKey(root);
  const saved = trackerFocusState.get(key);
  if (!saved) return;
  // Only restore when this redraw actually destroyed the focused control.
  if (saved.element?.isConnected) return;
  if (root.hidden || root.checkVisibility?.() === false) {
    trackerFocusState.delete(key);
    return;
  }
  const active = doc.activeElement;
  const openDialog = doc.querySelector?.(".application.dialog, dialog[open]");
  if (openDialog && !openDialog.contains?.(root)) {
    trackerFocusState.delete(key);
    return;
  }
  if (active && active !== doc.body && active !== root && active.isConnected !== false && !root.contains(active)) {
    trackerFocusState.delete(key);
    return;
  }
  if (
    active &&
    root.contains(active) &&
    active.matches?.(":is(.spycraft2-tracker-controls, .sc2-conditions-compact) button:not([disabled])")
  )
    return;
  const rowSel = saved.combatantId ? `[data-combatant-id="${CSS.escape(saved.combatantId)}"]` : "";
  const exactSel =
    saved.action && rowSel
      ? `${rowSel} :is(.spycraft2-tracker-controls, .sc2-conditions-compact) button[data-action="${CSS.escape(saved.action)}"]${
          saved.index !== "" ? `[data-index="${CSS.escape(saved.index)}"]` : ""
        }:not([disabled])`
      : "";
  const exact = exactSel ? root.querySelector(exactSel) : null;
  if (!exact && saved.action === "openConditions" && !root.querySelector(".sc2-conditions-compact")) return;
  const target =
    exact ||
    (rowSel &&
      root.querySelector(
        `${rowSel} :is(.spycraft2-tracker-controls, .sc2-conditions-compact) button:not([disabled])`
      )) ||
    (rowSel && root.querySelector(rowSel));
  if (!target) {
    trackerFocusState.delete(key);
    return;
  }
  if (!target.matches?.("button, input, select, textarea, a[href], [tabindex]")) target.tabIndex = -1;
  target.focus?.({ preventScroll: true });
}

/** Compute the native Combat Tracker row controls for a combatant (pips, Delay, Ready, Trigger readied). */
export function trackerRowModel(combatant, combat = combatant?.parent) {
  const started = combat?.started === true;
  const isOwner = combatant?.isOwner === true && combatant?.actor?.isOwner === true;
  const isActing = started && combat.combatant?.id === combatant?.id;
  const activeReady = started ? actingCombatantFor(combat) : null;
  const readyInProgress = !!activeReady && triggeredReadied(activeReady, combat);
  const isTriggeredReady = started && triggeredReadied(combatant, combat);
  const readied = combatant?.flags?.spycraft2?.readied ?? null;
  if (!started || !isOwner) {
    return {
      isActing,
      isTriggeredReady,
      pips: [],
      delay: null,
      ready: null,
      triggerReadied: null
    };
  }
  const unavailable = actionUnavailable(combatant);
  let pips = [];
  let delayControl = null;
  let readyControl = null;
  if (isActing) {
    const limit = HALF_ACTIONS_PER_TURN + extraHalfActions(combatant);
    const record = actionsOf(combatant);
    const sources = pipSources(record, record.used);
    const pipReason = readyInProgress
      ? loc`Finish the readied half action before correcting the ordinary turn.`
      : unavailable;
    pips = Array.from({ length: limit }, (_, index) => {
      const spent = index < record.used;
      const source = sources[index] || "";
      const toSpend = index + 1 - record.used;
      const tip = pipReason
        ? pipReason
        : spent
          ? source
            ? loc`Half action ${index + 1} spent by ${source}: click to give back`
            : loc`Half action ${index + 1} spent: click to give back`
          : toSpend > 1
            ? loc`Half action ${index + 1} available: click to mark ${toSpend} half actions spent`
            : loc`Half action ${index + 1} available: click to mark spent`;
      return {
        index,
        spent,
        disabled: !!pipReason,
        reason: pipReason,
        label: tip,
        tip
      };
    });
    const delayReason = readyInProgress ? loc`Finish the triggered readied action first.` : delayUnavailable(combatant);
    delayControl = {
      disabled: !!delayReason,
      reason: delayReason,
      tip: delayReason || loc`Delay to a lower Initiative Count this round.`
    };
    const readyReason = readyInProgress
      ? loc`Finish the triggered readied action first.`
      : unavailable
        ? unavailable
        : readied
          ? loc`${combatantName(combatant)} already has a readied action.`
          : halfActionsLeft(combatant) < 2
            ? loc`Readying an action takes a full action; less than that is left this turn.`
            : "";
    readyControl = {
      disabled: !!readyReason,
      reason: readyReason,
      tip: readyReason || loc`Ready one half action for a trigger (full action).`
    };
  }
  let triggerControl = null;
  if (readied) {
    const triggerReason = unavailable
      ? unavailable
      : readiedLapsed(readied, combat, combatant)
        ? loc`${combatantName(combatant)}'s readied action was from round ${readied.round} and has lapsed.`
        : readyInProgress && activeReady.id !== combatant.id
          ? loc`Finish ${combatantName(activeReady)}'s triggered readied action before triggering another.`
          : "";
    triggerControl = {
      disabled: !!triggerReason,
      reason: triggerReason,
      tip:
        triggerReason ||
        (readied.trigger
          ? loc`Trigger readied action: ${readied.trigger}`
          : loc`Trigger this combatant's readied action.`)
    };
  }
  return {
    isActing,
    isTriggeredReady,
    pips,
    delay: delayControl,
    ready: readyControl,
    triggerReadied: triggerControl
  };
}

/** Toggle one half-action pip from a native tracker row with queueResources, combat-stamp guard and GC Undo. */
export async function toggleTrackerPip(combatant, index, stamp = null) {
  if (!combatant) return null;
  const actor = combatant.actor;
  if (!actor || !combatant.isOwner || !actor.isOwner)
    return refuse(loc`You no longer have permission for this action.`);
  const effectiveStamp = stamp ?? combatStamp(actor, combatant);
  const initialStale = staleStampReason(effectiveStamp);
  if (initialStale) return refuse(initialStale);
  return queueResources(
    [actor],
    async () => {
      const liveCombat = game.combats?.get?.(effectiveStamp?.combatId) ?? combatant.parent;
      const live = liveCombat?.combatants?.get?.(combatant.id) ?? combatant;
      const liveActor = live?.actor ?? actor;
      if (!live?.isOwner || !liveActor?.isOwner) return refuse(loc`You no longer have permission for this action.`);
      const stale = staleStampReason(effectiveStamp);
      if (stale) return refuse(stale);
      const active = actingCombatantFor(liveCombat);
      if (active && triggeredReadied(active, liveCombat))
        return refuse(loc`Finish the readied half action before correcting the ordinary turn.`);
      if (liveCombat?.combatant?.id !== live.id)
        return refuse(loc`The turn moved on while this was open. Close it and start again on the current turn.`);
      const unavailable = actionUnavailable(live);
      if (unavailable) return refuse(unavailable);
      const round = liveCombat.round;
      const record = actionBudget(live.flags?.spycraft2?.actions, { round });
      const limit = HALF_ACTIONS_PER_TURN + extraHalfActions(live);
      const pipIndex = Number(index);
      if (!Number.isInteger(pipIndex) || pipIndex < 0 || pipIndex >= limit) return null;
      const refunding = pipIndex < record.used;
      const targetUsed = Math.min(limit, pipIndex + 1);
      const delta = refunding ? 1 : targetUsed - record.used;
      const next = refunding
        ? giveBackAction(record, pipIndex)
        : setActionsUsed(record, targetUsed, loc`a click on the pip`);
      const label = refunding
        ? loc`Give back half action: ${combatantName(live)}`
        : delta === 2
          ? loc`Spend full action: ${combatantName(live)}`
          : delta > 1
            ? loc`Spend ${delta} half actions: ${combatantName(live)}`
            : loc`Spend half action: ${combatantName(live)}`;
      return withUndo([liveActor], label, async () => {
        await live.update({ "flags.spycraft2.actions": next });
        if (refunding) await reconcileActionRefund(live, pipIndex, round);
        return next;
      });
    },
    { messages: [combatant.parent].filter(Boolean) }
  );
}

/** Delay from a native tracker row or menu, reusing delayCombatant with stale-turn guard and GC Undo. */
export async function trackerDelay(combatant, stamp = null, counts = null) {
  if (!combatant) return null;
  const liveCombat = (stamp?.combatId ? game.combats?.get?.(stamp.combatId) : null) ?? combatant.parent;
  const live = liveCombat?.combatants?.get?.(combatant.id) ?? combatant;
  if (!live?.isOwner || !live.actor?.isOwner) return refuse(loc`You no longer have permission for this action.`);
  if (stamp) {
    const stale = staleStampReason(stamp);
    if (stale) return refuse(stale);
  }
  const active = actingCombatantFor(liveCombat);
  if (active && triggeredReadied(active, liveCombat)) return refuse(loc`Finish the triggered readied action first.`);
  return withUndo([live.actor], loc`Delay: ${combatantName(live)}`, () => delayCombatant(live, counts), {
    combatTurn: { combat: live.parent?.id, combatant: live.id, round: live.parent?.round }
  });
}

/** Ready an action from a native tracker row or menu, reusing readyCombatant with stale-turn guard and GC Undo. */
export async function trackerReady(combatant, stamp = null) {
  if (!combatant) return null;
  const liveCombat = (stamp?.combatId ? game.combats?.get?.(stamp.combatId) : null) ?? combatant.parent;
  const live = liveCombat?.combatants?.get?.(combatant.id) ?? combatant;
  if (!live?.isOwner || !live.actor?.isOwner) return refuse(loc`You no longer have permission for this action.`);
  if (stamp) {
    const stale = staleStampReason(stamp);
    if (stale) return refuse(stale);
  }
  const active = actingCombatantFor(liveCombat);
  if (active && triggeredReadied(active, liveCombat)) return refuse(loc`Finish the triggered readied action first.`);
  return withUndo([live.actor], loc`Ready an action: ${combatantName(live)}`, () => readyCombatant(live));
}

/** Trigger a readied action from a native tracker row or menu, reusing triggerReadied with stale-turn guard and GC Undo. */
export async function trackerTriggerReadied(combatant, stamp = null) {
  if (!combatant) return null;
  const liveCombat = (stamp?.combatId ? game.combats?.get?.(stamp.combatId) : null) ?? combatant.parent;
  const live = liveCombat?.combatants?.get?.(combatant.id) ?? combatant;
  if (!live?.isOwner || !live.actor?.isOwner) return refuse(loc`You no longer have permission for this action.`);
  if (stamp) {
    const stale = staleStampReason(stamp);
    if (stale) return refuse(stale);
  }
  return withUndo([live.actor], loc`Readied action triggered: ${combatantName(live)}`, () => triggerReadied(live));
}

/** Decorate Foundry's native Combat Tracker DOM with state badges, clickable pips, Delay/Ready/Trigger, and focus restoration. */
export function decorateCombatTracker(root, combat = game.combat) {
  if (!root) return;
  bindTrackerFocus(root);
  const start = root.querySelector?.('[data-action="startCombat"]');
  if (start) {
    (start.querySelector?.("span") ?? start).textContent = loc`Begin combat`;
    start.setAttribute("aria-label", loc`Begin combat`);
  }
  // A new GC meets the tracker first: it points to the console, where NPC turns, attacks and damage are run.
  if (game.user?.isGM && combat && !root.querySelector(".spycraft2-console-pointer")) {
    const pointer = document.createElement("button");
    pointer.type = "button";
    pointer.className = "spycraft2-console-pointer";
    pointer.textContent = loc`Run turns in the GC Console`;
    pointer.dataset.tooltip = loc`NPC turns, attacks, damage and the next step of each card are run from the GC Console.`;
    pointer.addEventListener("click", () => game.spycraft2?.gc?.open?.());
    const footer = root.querySelector(".combat-controls, footer, .directory-footer");
    if (footer) footer.before(pointer);
    else root.append(pointer);
  }
  for (const combatant of combat?.combatants ?? []) {
    const row = root.querySelector?.(`[data-combatant-id="${combatant.id}"]`);
    if (!row) continue;
    // The acting row says so to a screen reader too, not by its highlight alone.
    if (combat.started && combatant.id === combat.combatant?.id) row.setAttribute("aria-current", "true");
    else row.removeAttribute("aria-current");
    const name = row.querySelector?.(".token-name .name, .token-name");
    if (name && !name.querySelector(".spycraft2-row-state")) {
      // Same-named tokens carry the number every card and list uses for them.
      const own = tokenNumber(combatant.token ?? combatant);
      const title = name.matches?.(".name") ? name : name.querySelector?.(".name, h4, strong");
      if (own && title && !title.textContent.includes(own)) title.textContent = `${title.textContent.trim()} ${own}`;
      const notes = [];
      if (combat.started && triggeredReadied(combatant, combat)) {
        notes.push(loc`readied half action: act now`);
      } else if (combatant.id === combat.combatant?.id) {
        const left = HALF_ACTIONS_PER_TURN + extraHalfActions(combatant) - actionsOf(combatant).used;
        notes.push(left === 1 ? loc`1 half action left` : loc`${left} half actions left`);
      }
      // Health is shown only to someone who may open the sheet; a flat-footed character is plain to all.
      if (combatant.flags?.spycraft2?.readied) notes.push(loc`readied action`);
      notes.push(...trackerRowStates(combatant.actor, { health: combatant.actor?.isOwner === true }));
      if (notes.length) {
        const badge = document.createElement("span");
        badge.className = "spycraft2-actions-left spycraft2-row-state";
        // One line beside the name; a narrow tracker cuts it short and the tooltip keeps the whole of it.
        badge.textContent = notes.join(" · ");
        badge.dataset.tooltip = notes.join(", ");
        name.classList.add("spycraft2-row-name");
        name.append(badge);
      }
    }
    row.querySelector(".spycraft2-tracker-controls")?.remove();
    row.classList.remove("spycraft2-has-tracker-controls");
    const model = trackerRowModel(combatant, combat);
    if (!model.pips.length && !model.delay && !model.ready && !model.triggerReadied) continue;
    row.classList.add("spycraft2-has-tracker-controls");
    const stamp = combatStamp(combatant.actor, combatant);
    const bar = document.createElement("div");
    bar.className = "spycraft2 spycraft2-tracker-controls";
    bar.setAttribute("role", "group");
    bar.setAttribute("aria-label", loc`${combatantName(combatant)}: turn controls`);
    const makeButton = ({
      className,
      action,
      text,
      tip,
      disabled,
      reason,
      index = null,
      pressed = null,
      ariaLabel = ""
    }) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = className;
      btn.dataset.action = action;
      btn.dataset.combatant = combatant.id;
      if (index !== null) btn.dataset.index = String(index);
      if (pressed !== null) btn.setAttribute("aria-pressed", String(pressed));
      if (ariaLabel) btn.setAttribute("aria-label", ariaLabel);
      btn.textContent = text;
      btn.dataset.tooltip = tip;
      if (disabled) {
        btn.disabled = true;
        if (reason) btn.setAttribute("aria-description", reason);
      }
      return btn;
    };
    if (model.pips.length) {
      const pipsGroup = document.createElement("span");
      pipsGroup.className = "sc2-tracker-pips";
      pipsGroup.setAttribute("role", "group");
      pipsGroup.setAttribute("aria-label", loc`Half actions`);
      for (const pip of model.pips) {
        const btn = makeButton({
          className: `sc2-tracker-pip${pip.spent ? " spent" : ""}`,
          action: "trackerTogglePip",
          text: loc`Half action`,
          tip: pip.tip,
          disabled: pip.disabled,
          reason: pip.reason,
          index: pip.index,
          pressed: pip.spent,
          ariaLabel: pip.label
        });
        btn.addEventListener("click", event => {
          event.stopPropagation();
          toggleTrackerPip(combatant, pip.index, stamp);
        });
        pipsGroup.append(btn);
      }
      bar.append(pipsGroup);
    }
    if (model.delay) {
      const btn = makeButton({
        className: "sc2-action sc2-tracker-btn",
        action: "trackerDelay",
        text: loc`Delay`,
        tip: model.delay.tip,
        disabled: model.delay.disabled,
        reason: model.delay.reason
      });
      btn.addEventListener("click", event => {
        event.stopPropagation();
        trackerDelay(combatant, stamp);
      });
      bar.append(btn);
    }
    if (model.ready) {
      const btn = makeButton({
        className: "sc2-action sc2-tracker-btn",
        action: "trackerReady",
        text: loc`Ready`,
        tip: model.ready.tip,
        disabled: model.ready.disabled,
        reason: model.ready.reason
      });
      btn.addEventListener("click", event => {
        event.stopPropagation();
        trackerReady(combatant, stamp);
      });
      bar.append(btn);
    }
    if (model.triggerReadied) {
      const btn = makeButton({
        className: "sc2-action sc2-tracker-btn",
        action: "trackerTriggerReadied",
        text: loc`Trigger readied`,
        tip: model.triggerReadied.tip,
        disabled: model.triggerReadied.disabled,
        reason: model.triggerReadied.reason
      });
      btn.addEventListener("click", event => {
        event.stopPropagation();
        trackerTriggerReadied(combatant, stamp);
      });
      bar.append(btn);
    }
    row.append(bar);
  }
  restoreTrackerFocus(root);
}

const rowCombatant = li => {
  const id = (li?.dataset ?? li?.[0]?.dataset)?.combatantId;
  return (ui.combat?.viewed ?? game.combat)?.combatants?.get(id) ?? game.combat?.combatants?.get(id) ?? null;
};

/** Report one immediate fluid event for a combatant, or say why it cannot be recorded. */
/** Hidden combatants keep their posture private. Visible NPCs share the same turn notices as player characters. */
export const combatNoticeAudience = combatant => ({
  whisper:
    combatant?.hidden === true ||
    combatant?.token?.hidden === true ||
    (!(combatant?.hasPlayerOwner || combatant?.actor?.hasPlayerOwner) &&
      (!combatant?.token || combatant.token.object?.visible === false))
});
const gcOnly = combatNoticeAudience;
/**
 * Whether the combatant has acted this round: its place in the order is behind the turn pointer, or it is the acting
 * combatant and has already spent a half action this turn (Delay is chosen instead of acting, p.357).
 */
const hasActed = combatant => {
  const combat = combatant?.parent,
    at = combat?.turns?.findIndex?.(entry => entry.id === combatant.id) ?? -1;
  if (!combat?.started || !Number.isInteger(combat.turn) || at < 0) return false;
  if (at < combat.turn) return true;
  return at === combat.turn && (actionsOf(combatant)?.used ?? 0) > 0;
};

async function quickFluidEvent(combatant, id, input, label) {
  if (!combatant) return null;
  if (!combatant.parent?.started) return refuse(loc`Start the combat first.`);
  try {
    const result = await recordFluidEvent(combatant, id, input);
    await say(
      `${esc(combatantName(combatant))}: ${esc(label)} — ${loc`Initiative Count is now`} <b>${result.count}</b>.${result.note ? ` ${esc(result.note)}` : ""}`,
      gcOnly(combatant)
    );
    return result;
  } catch (error) {
    return refuseOrThrow(error);
  }
}

/** Whether this combatant is taking a turn owed for a late Initiative roll, out of its place in the order. */
function onOwedTurn(combatant) {
  const late = combatant?.parent?.flags?.spycraft2?.late;
  return !!late && late.round === combatant.parent.round && late.current === combatant.id && !late.afterOwn;
}
const owedTurnNoDelay = combatant =>
  loc`${combatantName(combatant)} is taking a turn owed for a late roll, after their Count passed: there is no later Count to Delay to this round. End the turn instead.`;

/** A stale dialog or tracker action must respect current conditions before spending or changing a Count. */
function actionUnavailable(combatant) {
  return combatant?.isDefeated || actorUnableToAct(combatant?.actor)
    ? loc`${combatantName(combatant)} cannot act in this condition. Recover before taking an action.`
    : "";
}

const delayAfterAction = combatant => {
  if (combatant.parent?.combatant?.id !== combatant.id)
    return loc`${combatantName(combatant)}'s turn has passed this round. Use Fluid initiative event to correct its Count.`;
  const left = halfActionsLeft(combatant);
  return left === 1
    ? loc`${combatantName(combatant)} has spent an action and cannot Delay; 1 half action is still left.`
    : loc`${combatantName(combatant)} has no actions left this turn. Use Fluid initiative event to correct its Count.`;
};

/** Why this combatant cannot Delay at all right now, or "": shown on the Console's Delay button before a press. */
export function delayUnavailable(combatant) {
  if (!combatant) return "";
  if (actionUnavailable(combatant)) return actionUnavailable(combatant);
  try {
    if (onOwedTurn(combatant)) return owedTurnNoDelay(combatant);
    if (hasActed(combatant)) return delayAfterAction(combatant);
    const now = combatant.initiative ?? 0;
    for (let count = GC_DATA.core.fluidInitiative.delayFloor; count < now; count++)
      if (!fluidEventRefusal(combatant, "delay", { times: now - count })) return "";
    return (
      fluidEventRefusal(combatant, "delay", { times: 1 }) ||
      loc`${combatantName(combatant)} cannot Delay any lower this round.`
    );
  } catch {
    return "";
  }
}

/** Delay by a number of Counts; with no number, ask for one. */
export async function delayCombatant(combatant, counts = null) {
  if (!combatant) return null;
  if (actionUnavailable(combatant)) return refuse(actionUnavailable(combatant));
  // Delay is chosen on a character's own turn, or before it: after it, a lower Count would be a second turn.
  if (hasActed(combatant)) return refuse(delayAfterAction(combatant));
  // An owed late turn is already out of order: a lower Count would hand the turn to those who have acted.
  if (onOwedTurn(combatant)) return refuse(owedTurnNoDelay(combatant));
  let times = counts;
  if (times === null) {
    // The GC names the Count to act on; the ones still to come this round are listed to choose from.
    const now = combatant.initiative ?? 0,
      turns = combatant.parent?.turns ?? [],
      at = turns.findIndex(other => other.id === combatant.id),
      // Those still to act are the ones after this character in the order (ties included), standing ones only.
      later = turns
        .slice(at + 1)
        .filter(other => other.id !== combatant.id && !other.isDefeated && Number.isFinite(other.initiative)),
      // The lowest Count this Delay can reach this round: never below the floor, nor past the round's Delay uses.
      floor = (() => {
        for (let count = GC_DATA.core.fluidInitiative.delayFloor; count < now; count++)
          if (!fluidEventRefusal(combatant, "delay", { times: now - count })) return count;
        return null;
      })();
    // No legal Count left (at the floor, or the round's Delays used up): said before any dialog opens.
    if (floor === null) {
      const why = fluidEventRefusal(combatant, "delay", { times: 1 });
      return refuse(why || loc`${combatantName(combatant)} cannot Delay any lower this round.`);
    }
    const reachable = later.filter(other => other.initiative > floor);
    // Late rollers still owed a turn this round take it before anyone after this character.
    const lateRecord = combatant.parent?.flags?.spycraft2?.late;
    const owedNames =
      lateRecord?.round === combatant.parent?.round
        ? (lateRecord.ids ?? [])
            .map(id => turns.find(other => other.id === id))
            .filter(other => other && other.id !== combatant.id && !other.isDefeated)
            .map(other => combatantName(other))
        : [];
    const suggested = Math.min(now - 1, Math.max(floor, later.length ? later[0].initiative - 1 : now - 1));
    const stepsFor = values => now - Math.trunc(Number(values.count));
    const stamp = combatStamp(combatant.actor, combatant);
    const input = await formDialog({
      title: loc`${combatantName(combatant)}: delay`,
      ok: loc`Delay to this Count`,
      fields: [
        raw(
          `<label>${loc`Act on Count (now ${now})`} <input type="number" name="count" required step="1" min="${floor}" max="${now - 1}" value="${suggested}" /></label><p class="hint">${esc(loc`A Delay goes no lower than Count ${floor}: the absolute minimum is 5, and this round's limit is Initiative bonus +10 Counts (p.356).`)}</p>${
            // Only those a Delay can still fall behind: one below the floor is out of reach.
            reachable.length
              ? `<p class="hint">${esc(loc`Still to act this round: ${reachable.map(other => `${combatantName(other)} ${other.initiative}`).join(", ")}. One below a Count acts after that character.`)}</p>`
              : ""
          }${
            owedNames.length ? `<p class="hint">${esc(loc`Owed a late turn first: ${owedNames.join(", ")}.`)}</p>` : ""
          }`
        )
      ],
      validate: values => {
        // The turn moved on, or the fight ended, while this stayed open: held here with the reason.
        const stale = staleStampReason(stamp);
        if (stale) return stale;
        // Each refusal is about the Count typed, so that field is the one marked.
        const field = "count";
        if (values.count === null || values.count === undefined || String(values.count).trim() === "")
          return { reason: loc`Enter the Count to act on, from ${floor} to ${now - 1}.`, field };
        const steps = stepsFor(values);
        if (!Number.isSafeInteger(steps) || steps < 1) return { reason: loc`Choose a Count below ${now}.`, field };
        if (Number(values.count) < floor)
          return { reason: loc`Count ${values.count} is too low: choose ${floor} to ${now - 1}.`, field };
        const why = fluidEventRefusal(combatant, "delay", { times: steps });
        return why ? { reason: why, field } : "";
      }
    });
    if (!input) return null;
    times = stepsFor(input);
    // Checked again here: an entry that slipped past the dialog never becomes a Delay it did not ask for.
    if (!Number.isSafeInteger(times) || times < 1) {
      ui.notifications.warn(loc`Choose a Count below ${now}.`);
      return null;
    }
  }
  return quickFluidEvent(combatant, "delay", { times }, loc`Delay`);
}

/**
 * Step back one turn. The first turn of round 1 is as far back as a fight goes: stepping past it would un-start the
 * fight, and starting it again would mark everyone flat-footed a second time.
 */
export async function stepBackTurn(combat) {
  if (!combat?.started) return null;
  if (settling.has(combat.id)) await fluidRoundSettled();
  if (!combat?.started) return null;
  if (combat.round <= 1 && !(combat.turn > 0)) {
    ui.notifications.info(loc`This is the first turn of the fight.`);
    return null;
  }
  // A defeated combatant takes no turn, so stepping back passes over it to the one who acted before.
  const turns = combat.turns ?? [];
  for (let index = (combat.turn ?? 0) - 1; index >= 0; index--)
    if (!turns[index]?.isDefeated) return combat.update({ turn: index }, { direction: -1 });
  return combat.previousTurn();
}

/** Mark a combatant as holding a readied action: a full action now (p.355), and a note on its tracker row. */
export async function readyCombatant(combatant) {
  if (!combatant) return null;
  if (actionUnavailable(combatant)) return refuse(actionUnavailable(combatant));
  const combat = combatant.parent;
  if (!combat?.started) return refuse(loc`Start the combat first.`);
  if (combatant.flags?.spycraft2?.readied)
    return refuse(loc`${combatantName(combatant)} already has a readied action.`);
  // Ready spends a full action on the character's own turn and holds one half action for its trigger.
  if (combat.combatant?.id !== combatant.id)
    return refuse(loc`${combatantName(combatant)} can ready an action only on its own turn.`);
  const spend = spendAction(actionsOf(combatant), "full", { extra: extraHalfActions(combatant), label: loc`Ready` });
  if (!spend.ok)
    return refuse(loc`${combatantName(combatant)} needs a full action left this turn to ready one (p.359).`);
  // What sets it off and what it does are written down, so the trigger can be recognised when it comes.
  const stamp = combatStamp(combatant.actor, combatant);
  const input = await formDialog({
    title: loc`${combatantName(combatant)}: ready an action`,
    ok: loc`Ready the action`,
    fields: [
      raw(`<label>${loc`Trigger and half action`} <input type="text" name="trigger" required maxlength="200" placeholder="${esc(loc`e.g. fire at the first guard through the door`)}" /></label>
      <label><input type="checkbox" name="endTurn" checked /> ${loc`Then end the turn`}</label>`)
    ],
    // The trigger is what makes it a readied action: without one there is nothing to watch for.
    validate: values =>
      staleStampReason(stamp) ||
      (String(values.trigger ?? "").trim() ? null : loc`Write what sets the action off and what it does.`)
  });
  if (!input) return null;
  // The dialog may have stayed open while the turn moved on or a half action was spent elsewhere: check again, and
  // take the full action from the budget as it stands now.
  if (actionUnavailable(combatant)) return refuse(actionUnavailable(combatant));
  if (combat.combatant?.id !== combatant.id || combatant.flags?.spycraft2?.readied)
    return refuse(loc`${combatantName(combatant)}'s turn changed while the dialog was open. Nothing was readied.`);
  const now = spendAction(actionsOf(combatant), "full", { extra: extraHalfActions(combatant), label: loc`Ready` });
  if (!now.ok) return refuse(loc`${combatantName(combatant)} needs a full action left this turn to ready one (p.359).`);
  const trigger = String(input.trigger ?? "")
    .trim()
    .slice(0, 200);
  // Clear any stale readiedTriggering flag before writing Ready so announceInitiativeAction still announces the new Ready.
  if (combatant.flags?.spycraft2?.readiedTriggering)
    await combatant.update({ "flags.spycraft2.readiedTriggering": false });
  // One write for the full action and the readied mark, so a second press finds the mark already there.
  await combatant.update({
    "flags.spycraft2.actions": now.state,
    "flags.spycraft2.readied": { round: combat.round, ...(trigger ? { trigger } : {}) }
  });
  const audience = gcOnly(combatant);
  if (!audience.whisper && !(combatant.hasPlayerOwner || combatant.actor?.hasPlayerOwner))
    await say(loc`${esc(combatantName(combatant))} readies an action.`);
  await say(
    trigger
      ? loc`${esc(combatantName(combatant))} readies an action: ${esc(trigger)}. When it happens, press Readied action triggered in the GC Console or on its tracker row.`
      : loc`${esc(combatantName(combatant))} readies an action. When its trigger happens, press Readied action triggered in the GC Console or on its tracker row.`,
    combatant.hasPlayerOwner || combatant.actor?.hasPlayerOwner ? audience : { whisper: true }
  );
  if (input.endTurn && combat.combatant?.id === combatant.id) await combat.nextTurn();
  return true;
}

/** The readied action goes off now: the combatant drops to the acting combatant's Count if that is lower. */
/**
 * Whether a readied action has lapsed (p.355): it lasts into the next round until its owner's Count comes round, so
 * one from the last round is gone once the owner's turn in this round has begun. An Undo can restore such a mark.
 */
export function readiedLapsed(readied, combat, combatant) {
  if (!readied || !Number.isFinite(readied.round) || !Number.isFinite(combat?.round)) return false;
  if (readied.round < combat.round - 1) return true;
  if (readied.round === combat.round - 1) {
    const index = [...(combat.turns ?? [])].findIndex(row => row.id === combatant?.id);
    return index >= 0 && Number.isFinite(combat.turn) && index <= combat.turn;
  }
  return false;
}

/** How many times each fight's turn was deliberately moved (Next, Previous, a new round), by fight id. */
const turnAdvances = new Map();
function noteTurnAdvance(combat, changed, options) {
  if (!("turn" in (changed ?? {}) || "round" in (changed ?? {}))) return;
  if (options?.direction) turnAdvances.set(combat.id, (turnAdvances.get(combat.id) ?? 0) + 1);
  // A triggered readied action not marked used (an attack, reload or skill check from the sheet marks it) ends once
  // the turn moves on: the table is told, without claiming it went unused, since other actions are not tracked.
  if (!isLeadGM()) return;
  for (const combatant of combat.combatants ?? []) {
    const fired = combatant.flags?.spycraft2?.readiedTriggered;
    if (!fired || fired.lapsed || (fired.round === combat.round && fired.turn === combat.turn)) continue;
    if (fired.used) {
      // A later rewind to the same turn must not make an old HUD attack refundable again.
      if (fired.hudAttackId)
        combatant.update({ "flags.spycraft2.readiedTriggered.hudAttackId": null }).catch(() => null);
      continue;
    }
    if (!(options?.direction > 0)) continue;
    combatant.update({ "flags.spycraft2.readiedTriggered.lapsed": true }).catch(() => null);
    ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ token: combatant.token, actor: combatant.actor }),
      flags: { spycraft2: { postureNote: true } },
      // An NPC's plans stay between the GCs, as its other readied-action notices do.
      ...(gcOnly(combatant).whisper ? { whisper: ChatMessage.getWhisperRecipients("GM").map(user => user.id) } : {}),
      content: `<p>${loc`${esc(combatantName(combatant))}'s triggered readied action ends as the turn moves on: if it was not taken, it is lost.`}</p>`
    })?.catch?.(() => null);
  }
}

export async function triggerReadied(combatant) {
  if (!combatant) return null;
  if (actionUnavailable(combatant)) return refuse(actionUnavailable(combatant));
  const combat = combatant.parent,
    at = combat?.combatant?.initiative ?? combatant.initiative;
  const acted = hasActed(combatant),
    readied = combatant.flags?.spycraft2?.readied ?? null;
  if (!readied) return refuse(loc`This character has no readied action waiting.`);
  const active = actingCombatantFor(combat);
  if (active && active.id !== combatant.id && triggeredReadied(active, combat))
    return refuse(loc`Finish ${combatantName(active)}'s triggered readied action before triggering another.`);
  // A readied action lasts into the next round until its owner's Count (p.355); one older than that has lapsed, even
  // if its mark was restored (Undo) or never cleared.
  if (readiedLapsed(readied, combat, combatant)) {
    await combatant.update({ "flags.spycraft2.readied": null });
    return refuse(loc`${combatantName(combatant)}'s readied action was from round ${readied.round} and has lapsed.`);
  }
  // The marker comes off before the Count moves and the card posts, so nobody sees a readied action that went off.
  // readiedTriggering marks this durable transition so remote owner clients do not announce "ended" before "triggered".
  await combatant.update({ "flags.spycraft2.readied": null, "flags.spycraft2.readiedTriggering": true });
  try {
    // Whose turn the trigger interrupts: the new Count can sort the readied character into that place in the order,
    // and the interrupted turn must not be lost to it.
    const interrupted = combat?.combatant?.id !== combatant.id ? (combat?.combatant?.id ?? null) : null;
    const advancesBefore = turnAdvances.get(combat?.id) ?? 0;
    let result;
    try {
      result = await quickFluidEvent(combatant, "ready", { triggerCount: at }, loc`Readied action triggered`);
    } catch (error) {
      await combatant.update({ "flags.spycraft2.readied": readied, "flags.spycraft2.readiedTriggering": false });
      throw error;
    }
    if (!result) {
      await combatant.update({ "flags.spycraft2.readied": readied, "flags.spycraft2.readiedTriggering": false });
      return result;
    }
    // Only the new Count's re-sort is put right: a turn the GC moved on while the card was posting stays moved on.
    if (interrupted && combat.combatant?.id !== interrupted && (turnAdvances.get(combat.id) ?? 0) === advancesBefore) {
      const back = [...(combat.turns ?? [])].findIndex(row => row.id === interrupted);
      // The interrupted turn resumes: it does not start again.
      if (back >= 0) await combat.update({ turn: back }, KEEP_TURN);
    }
    // The triggered action is taken now, during someone else's turn: until that turn passes the owner may act on it
    // (a readied Reload, say) without the sheet refusing it as off-turn.
    await combatant.update({
      "flags.spycraft2.readiedTriggering": false,
      "flags.spycraft2.readiedTriggered": {
        round: combat.round,
        turn: combat.turn,
        used: false,
        lapsed: false,
        hudAttackId: null,
        trigger: readied.trigger ?? ""
      }
    });
    // The readied action was this round's action. If the new Count puts the combatant ahead of the turn pointer
    // again, its turn is marked as used up so the tracker and console show nothing left to do.
    const again = acted && !hasActed(combatant) && combat.combatant?.id !== combatant.id;
    if (again)
      await combatant.update({
        "flags.spycraft2.readiedTurnSpentRound": combat.round,
        "flags.spycraft2.actions": {
          round: combat.round,
          used: HALF_ACTIONS_PER_TURN + Math.max(0, extraHalfActions(combatant))
        }
      });
    return result;
  } finally {
    if (combatant.flags?.spycraft2?.readiedTriggering)
      await combatant.update({ "flags.spycraft2.readiedTriggering": false }).catch(() => null);
  }
}

/**
 * The system's entries for the combat tracker's right-click menu, in the shape Foundry 14 reads: a label, an icon
 * class, a visibility test and a click handler that both receive the row.
 */
export function trackerMenuEntries() {
  const mine = li => rowCombatant(li)?.isOwner === true,
    started = li => mine(li) && rowCombatant(li)?.parent?.started === true,
    readied = li => !!rowCombatant(li)?.flags?.spycraft2?.readied,
    // A step the row's turn cannot take is left off the menu, as the Console turns its button off, not refused after.
    acting = li =>
      rowCombatant(li)?.parent?.started === true && rowCombatant(li)?.parent?.combatant?.id === rowCombatant(li)?.id,
    canPay = need => li =>
      mine(li) && (acting(li) ? halfActionsLeft(rowCombatant(li)) >= need : !hasActed(rowCombatant(li))),
    canDelay = li => started(li) && acting(li) && !delayUnavailable(rowCombatant(li));
  const entry = (label, icon, visible, run) => ({
    label,
    icon: `fa-solid ${icon}`,
    visible,
    onClick: (_event, li) => run(rowCombatant(li))
  });
  return [
    // Named as the GC Console names the same steps, so the two read as one tool.
    entry(loc`Spend half action`, "fa-circle-half-stroke", canPay(1), c =>
      withUndo([c?.actor], loc`Spend half action: ${combatantName(c)}`, () => spendTurnAction(c, "half"))
    ),
    entry(loc`Spend full action`, "fa-circle", canPay(2), c =>
      withUndo([c?.actor], loc`Spend full action: ${combatantName(c)}`, () => spendTurnAction(c, "full"))
    ),
    entry(loc`Give back this turn's actions`, "fa-rotate-left", mine, c =>
      withUndo([c?.actor], loc`Give back this turn's actions: ${combatantName(c)}`, () => spendTurnAction(c, "reset"))
    ),
    entry(loc`Delay 1 Count`, "fa-arrow-down", canDelay, c => trackerDelay(c, null, 1)),
    entry(loc`Delay…`, "fa-arrow-down-wide-short", canDelay, c => trackerDelay(c)),
    entry(
      loc`Ready an action`,
      "fa-hourglass-half",
      // Ready is a full action on the row's own turn (p.359), as the Console offers it.
      li => started(li) && !readied(li) && acting(li) && halfActionsLeft(rowCombatant(li)) >= 2,
      c => trackerReady(c)
    ),
    entry(
      loc`Readied action triggered`,
      "fa-bolt",
      li => started(li) && readied(li),
      c => trackerTriggerReadied(c)
    ),
    entry(loc`Fluid initiative event…`, "fa-arrows-up-down", started, c => fluidEventDialog(c?.parent, c))
  ];
}

/** The short state words a tracker row shows for an actor: flat-footed, and the wound state when it may be seen. */
export function trackerRowStates(actor, { health = false } = {}) {
  const states = [];
  if (!actor) return states;
  if (actor.statuses?.has?.("flat-footed")) states.push(loc`flat-footed`);
  if (actor.statuses?.has?.("reeling")) states.push(loc`reeling`);
  if (health && actor.system?.wounds && (actor.type !== "npc" || npcIsSpecial(actor))) {
    const state = woundState(Number(actor.system.wounds.value), actor.system.deathThreshold);
    const word = {
      unconscious: loc`unconscious`,
      dying: loc`dying`,
      dead: loc`dead`,
      destroyed: loc`destroyed`
    }[state];
    if (word) states.push(word);
  }
  return states;
}

/* -------------------------------------------- */
/*  Combat references (Tables 5.1, 5.3, 5.11)   */
/* -------------------------------------------- */

/** GC dialog: roll a base encounter distance, a deviation, a gas cloud's or a fire's spread, or look up a surface. */
export async function combatReferenceDialog(initialTool = "encounter") {
  const input = await ask(
    loc`Look up a combat reference`,
    `<label>${loc`Look up`} <select name="tool">${options(
      [
        ["encounter", loc`Base encounter distance`, loc`Roll starting distance by location (Table 5.1).`],
        [
          "deviation",
          loc`Deviation of a miss`,
          loc`Roll scatter direction and distance by range increment (Table 5.11).`
        ],
        ["gas", loc`Gas cloud spread`, loc`Check cloud radius and drift for the wind and rounds elapsed.`],
        ["fire", loc`Fire spread`, loc`Check end-of-round fire growth and save DC.`],
        ["surface", loc`Special surface`, loc`Look up movement and footing effects for a surface (Table 5.3).`]
      ],
      initialTool
    )}</select></label>
    <label data-when="tool=encounter">${loc`Location`} <select name="location">${options(Object.keys(ENCOUNTER_DISTANCES).map(key => [key, ENCOUNTER_LABELS[key]]))}</select></label>
    <label data-when="tool=deviation">${loc`Range increment to the target`} <input type="number" name="increment" min="1" max="10" value="1" /></label>
    <label data-when="tool=gas">${loc`Rounds since release`} <input type="number" name="rounds" min="0" value="0" /></label>
    <label data-when="tool=gas">${loc`Wind`} <select name="wind">${options([
      ["none", loc`Still`],
      ["light", loc`Light`],
      ["moderate", loc`Moderate`],
      ["strong", loc`Strong or severe`]
    ])}</select></label>
    <label data-when="tool=fire">${loc`Fire damage now`} <input type="number" name="fireDamage" min="1" max="100" value="10" /></label>
    <label data-when="tool=fire">${loc`Lowest Damage save bonus next to the fire`} <input type="number" name="saveBonus" value="0" /></label>
    <label data-when="tool=fire">${loc`Weather or other save modifier`} <input type="number" name="saveModifier" value="0" /></label>
    <label data-when="tool=surface">${loc`Surface`} <select name="surface">${options(Object.keys(SURFACES).map(key => [key, SURFACE_LABELS[key]]))}</select></label>
    <label data-when="tool=surface">${loc`Speed for the move`} <input type="number" name="speed" min="0" value="30" /></label>`,
    loc`Look up`,
    // Refused inside the dialog, so the tool and the figures chosen stay; nothing is quietly clamped.
    values => {
      const whole = (value, min, max = Infinity) =>
        Number.isInteger(Number(value)) && Number(value) >= min && Number(value) <= max && String(value).trim() !== "";
      if (values.tool === "deviation" && !whole(values.increment, 1, 10))
        return loc`Enter a range increment from 1 to 10.`;
      if (values.tool === "gas" && !whole(values.rounds, 0))
        return loc`Enter the whole rounds since release, 0 or more.`;
      if (values.tool === "surface" && !whole(values.speed, 0)) return loc`Enter the Speed in feet, 0 or more.`;
      if (values.tool === "fire" && !whole(values.fireDamage, 1, 100))
        return loc`Enter the fire's damage, from 1 to 100.`;
      if (values.tool === "fire" && (!whole(values.saveBonus, -100) || !whole(values.saveModifier, -100)))
        return loc`Enter whole numbers for the save bonus and modifier.`;
      return null;
    }
  );
  if (!input) return null;
  const roll = async formula => new Roll(formula).evaluate();
  if (input.tool === "encounter") {
    const entry = ENCOUNTER_DISTANCES[input.location];
    if (!entry?.dice) return say(loc`Encounter distance: line of sight.`, { whisper: true });
    const dice = await roll(entry.dice),
      limit = Math.max(0, ...[...(game.scenes?.viewed?.tokens ?? [])].map(t => senseLimit(t.actor?.system))),
      result = encounterDistance(input.location, dice.total, limit || null);
    return ChatMessage.create({
      speaker: { alias: loc`Game Control` },
      whisper: ChatMessage.getWhisperRecipients("GM").map(user => user.id),
      rolls: [dice],
      content: `<p>${loc`Encounter distance: ${result.feet} ft.`}${result.limited ? ` ${loc`(cut from ${result.rolledFeet} ft. to the farthest anyone on the scene can see or hear)`}` : ""}</p>`
    });
  }
  if (input.tool === "deviation") {
    const distance = await roll(deviationDie(input.increment)),
      direction = await roll("1d8");
    return ChatMessage.create({
      speaker: { alias: loc`Game Control` },
      whisper: ChatMessage.getWhisperRecipients("GM").map(user => user.id),
      rolls: [distance, direction],
      content: `<p>${loc`The miss strays ${distance.total} ${countNoun(distance.total, loc`square`, loc`squares`)} in direction ${direction.total} of the Deviation Diagram (p.346). Off something with a Damage save of +10 or better it ricochets, with ${ricochetSquares(distance.total)} ${countNoun(ricochetSquares(distance.total), loc`square`, loc`squares`)} left.`}</p>`
    });
  }
  if (input.tool === "gas") {
    const increments = gasIncrements(input.rounds, input.wind),
      linger = await roll("2d4"),
      clearing = gasClearing(linger.total, input.wind);
    return ChatMessage.create({
      speaker: { alias: loc`Game Control` },
      whisper: ChatMessage.getWhisperRecipients("GM").map(user => user.id),
      rolls: [linger],
      content: `<p>${loc`The cloud covers ${increments} ${countNoun(increments, loc`blast increment`, loc`blast increments`)}.`} ${
        clearing.immediate
          ? loc`The wind clears it at once.`
          : loc`Once fully grown it lingers ${clearing.lingerMinutes} ${countNoun(clearing.lingerMinutes, loc`minute`, loc`minutes`)}, then loses an increment every ${clearing.minutesPerIncrement} ${countNoun(clearing.minutesPerIncrement, loc`minute`, loc`minutes`)}.`
      }</p>`
    });
  }
  if (input.tool === "fire") {
    const save = await roll("1d20"),
      growth = await roll("1d6");
    const plan = fireSpreadPlan({
      damage: Number(input.fireDamage),
      saveBonus: Number(input.saveBonus),
      penalty: Number(input.saveModifier),
      d20: save.total,
      growth: growth.total
    });
    const directions = [];
    for (let i = 0; i < plan.squares; i++) directions.push((await roll("1d8")).total);
    const text =
      plan.outcome === "dying"
        ? loc`Fire Damage save ${plan.total} against DC ${plan.dc}: it starts to burn down, to ${plan.damage} damage.`
        : plan.outcome === "holding"
          ? loc`Fire Damage save ${plan.total} against DC ${plan.dc}: it holds at ${plan.damage} damage.`
          : loc`Fire Damage save ${plan.total} against DC ${plan.dc}: it spreads ${plan.squares} ${countNoun(plan.squares, loc`square`, loc`squares`)} (Deviation Diagram ${directions.join(", ")}, p.346) and now deals ${plan.damage} damage.`;
    return ChatMessage.create({
      speaker: { alias: loc`Game Control` },
      whisper: ChatMessage.getWhisperRecipients("GM").map(user => user.id),
      rolls: plan.outcome === "spreading" ? [save, growth] : [save],
      content: `<p>${text}</p>`
    });
  }
  const move = surfaceMove(input.surface, input.speed);
  return say(
    move.squares === null
      ? loc`${SURFACE_LABELS[input.surface]}: no movement across it without the check.`
      : loc`${SURFACE_LABELS[input.surface]}: a ${Number(input.speed) || 0} ft. move covers ${move.feet} ft.${move.bonusStep ? "" : loc` No bonus 5-ft. step across it.`}`,
    { whisper: true }
  );
}

/**
 * Put the selected tokens into a fight on this scene, starting one when there is none: the console's way into a fight,
 * so the GC does not need Foundry's tracker for it. Tokens already in that fight are left alone.
 */
export async function addSelectedToFight() {
  const scene = globalThis.canvas?.scene,
    tokens = [...(globalThis.canvas?.tokens?.controlled ?? [])].map(token => token.document).filter(Boolean);
  if (!scene) return refuse(loc`Open a scene first.`);
  if (!tokens.length) return refuse(loc`Select the tokens to add on the map first (click, or drag a box round them).`);
  // The fight the GC is viewing comes first, linked to a scene or not; only with none is one looked for or made here.
  let fight =
    game.combat ?? [...(game.combats ?? [])].find(entry => entry.scene?.id === scene.id && entry.active) ?? null;
  fight ??= await CONFIG.Combat.documentClass.create({ scene: scene.id, active: true });
  if (!fight) return null;
  const present = new Set([...(fight.combatants ?? [])].map(combatant => combatant.tokenId));
  const fresh = tokens.filter(token => !present.has(token.id));
  if (!fresh.length) {
    ui.notifications.info(loc`Every selected token is already in the fight.`);
    return fight;
  }
  await fight.createEmbeddedDocuments(
    "Combatant",
    fresh.map(token => ({ tokenId: token.id, sceneId: scene.id, actorId: token.actorId, hidden: token.hidden }))
  );
  ui.notifications.info(
    fresh.length === 1
      ? loc`${fresh[0].name} joins the fight.`
      : loc`${fresh.length} join the fight: ${fresh.map(token => token.name).join(", ")}.`
  );
  return fight;
}

/** The conditions an actor carries, by the names the status list gives them. */
const lingeringConditions = actor => {
  const known = globalThis.CONFIG?.statusEffects ?? [];
  // Flat-footed belongs to the fight and goes with it.
  return [...(actor?.statuses ?? [])]
    .filter(id => id !== "flat-footed")
    .map(id => known.find(status => status.id === id)?.name)
    .filter(Boolean)
    .map(name => game.i18n.localize(name));
};

/**
 * End the fight the console runs. The question uses the system's own verbs and says what stays behind: conditions on
 * the combatants are not cleared by ending a fight, so the GC is told which remain. `waitingDamage` lists the fight's
 * damage cards nobody applied (the Console passes its own reader, which depends on this module).
 */
export async function endFight(fight = game.combat, { waitingDamage = () => [] } = {}) {
  if (!fight) return refuse(loc`No fight is running.`);
  const lingering = [...(fight.combatants ?? [])]
    .filter(combatant => !combatant.isDefeated)
    .map(combatant => ({ name: combatantName(combatant), conditions: lingeringConditions(combatant.actor) }))
    .filter(entry => entry.conditions.length);
  const stays = lingering.length
    ? `<p>${loc`Conditions stay until you lift them:`} ${lingering
        .map(entry => `${esc(entry.name)} (${esc(entry.conditions.join(", "))})`)
        .join("; ")}.</p>`
    : "";
  // Damage rolled and not yet applied is easy to lose with the tracker: name it before the fight closes.
  let waiting = [];
  try {
    waiting = waitingDamage(fight) ?? [];
  } catch (error) {
    console.warn("Field Agent's Handbook | Waiting damage could not be read for End combat.", error);
  }
  const unapplied = waiting.length
    ? `<p><strong>${loc`Damage still waiting to be applied:`}</strong> ${waiting
        .map(entry => loc`${entry.amount} to ${esc(entry.target)}`)
        .join("; ")}. ${loc`Apply it from its card first if it should count.`}</p>`
    : "";
  const rounds = Math.max(0, Number(fight.round) || 0);
  const ok = await systemDialog.confirm({
    window: { title: loc`End combat` },
    content: `<p>${loc`The tracker is cleared and turn order ends. Damage already applied stays.`}</p>${unapplied}${stays}`,
    yes: { label: loc`End combat` },
    no: { label: loc`Keep fighting` },
    rejectClose: false
  });
  if (!ok) return null;
  const unrecorded = unrecordedOpposition(fight);
  // The story scene the fight was in, read before the offer below: another GC may begin the next one meanwhile.
  const foughtIn = fightHandoff.scene?.() ?? null,
    foughtInRun = missionEpoch(),
    foughtRun = fightHandoff.run?.() ?? undefined,
    foughtPlay = foughtIn ? fightHandoff.play?.(foughtIn) : undefined;
  await fight.delete();
  ui.notifications.info(
    rounds > 0
      ? loc`The fight is over after ${rounds} ${countNoun(rounds, loc`round`, loc`rounds`)}.`
      : loc`The fight is over.`
  );
  // NPCs prepared on the scene were never asked about (only Add NPC asks): the mission's XP record is offered them
  // once the fight they were met in is over.
  if (unrecorded.length) {
    // One tick for each, all ticked: an NPC that only stood by is left out with one press.
    const rows = unrecorded
      .map(
        (actor, index) =>
          `<label><input type="checkbox" name="npc" value="${index}" checked /> ${esc(characterName(actor))}</label>`
      )
      .join("");
    const chosen = await systemDialog.confirm({
      window: { title: loc`Add to mission XP` },
      content: `<p>${esc(loc`These fought and are not on this mission's antagonist list yet. Add the ticked ones as faced, so they count toward mission XP?`)}</p>${rows}`,
      yes: {
        label: loc`Add to mission XP`,
        default: true,
        // A form that cannot be read is no answer: nothing is added, and nobody is left out of the next offer.
        callback: (event, button) =>
          button?.form?.querySelectorAll
            ? [...button.form.querySelectorAll('input[name="npc"]:checked')].map(input => Number(input.value))
            : null
      },
      no: { label: loc`Not now` },
      rejectClose: false
    });
    let picked = Array.isArray(chosen) ? chosen.map(index => unrecorded[index]).filter(Boolean) : [];
    // Another mission started (or this one ran again) while the offer was open: its list is not the fight's, and
    // the answer counts for nothing (nobody is left out of the next offer).
    // Checked before every write: a mission started while one was being recorded gets none of the rest.
    const sameFight = () => missionEpoch() === foughtInRun && (!foughtRun || fightHandoff.run?.() === foughtRun);
    const stale = !sameFight();
    if (stale && picked.length)
      ui.notifications.warn(loc`The mission changed while this was open, so nothing was added to mission XP.`);
    if (stale) picked = [];
    // An NPC unticked in a confirmed offer is not offered again this session; "Not now" or a closed dialog asks
    // again after the next fight.
    if (Array.isArray(chosen) && !stale)
      for (const actor of unrecorded) if (!picked.includes(actor)) notOffered.add(oppositionKey(actor));
    // GC Console plan 4.3: the added NPCs are listed in the story scene being played, Faced. With a story scene kept, "met" comes from that scene's Faced state (the hand-off marks it, and
    // marks it met itself when the scene is no longer played), so clearing Faced or an Undo takes it away again.
    const viaScene = !!foughtIn && !!fightHandoff.added;
    // Those recorded are handed off even when a later one fails, so none of them loses its Faced mark.
    const recorded = [],
      failed = [];
    for (const actor of picked) {
      if (!sameFight()) break;
      const entry = await Promise.resolve(recordAntagonist(actor, { encountered: !viaScene })).catch(() => failed);
      if (entry === failed) failed.push(actor);
      else if (entry) recorded.push(actor);
    }
    const count = recorded.length;
    // Named, so the GC can add them by hand: the fight is gone and the offer will not come again for it.
    if (failed.length)
      ui.notifications.warn(
        loc`These could not be added to mission XP: ${failed.map(actor => characterName(actor)).join(", ")}. Add them under Antagonists.`
      );
    // Without a story scene they were recorded as met already: no hand-off, which could reach another mission.
    if (count && viaScene && sameFight()) {
      const marked = await Promise.resolve(fightHandoff.added?.(recorded, foughtIn, foughtRun, foughtPlay)).catch(
        () => 0
      );
      // The story scene could not take them (it ended, or the write failed): they are marked met as today, so no
      // XP is lost, and the GC is told where to set Faced by hand.
      if (!marked && sameFight()) {
        await Promise.resolve(markAntagonistsFaced(recorded)).catch(() => 0);
        // Read back: any still not met are named, for the GC to set by hand.
        const unmet = recorded.filter(actor => !antagonistRowFor(actor)?.encountered);
        ui.notifications.warn(
          unmet.length
            ? loc`These could not be marked Faced or met: ${unmet.map(actor => characterName(actor)).join(", ")}. Set Faced in All at stake.`
            : loc`The added NPCs could not be marked Faced in the story scene; they count as met. Set Faced in All at stake if needed.`
        );
      }
    }
    if (count) ui.notifications.info(loc`${count} added to mission XP, under Antagonists.`);
  }
  return true;
}

/**
 * NPC types the GC left out of the XP offer, kept for the play session and mission they were left out in: a new
 * session or another mission offers them again.
 */
const skips = { scope: "", keys: new Set() };
const notOffered = {
  scoped() {
    let scope;
    try {
      scope = `${getMission()?.recordId ?? ""}|${gcDiceStatus().session ?? ""}`;
    } catch {
      scope = "";
    }
    if (scope !== skips.scope) ((skips.scope = scope), skips.keys.clear());
    return skips.keys;
  },
  add: key => notOffered.scoped().add(key),
  has: key => notOffered.scoped().has(key)
};
const oppositionKey = actor => (actor.isToken ? (actor.token?.baseActor?.uuid ?? actor.uuid) : actor.uuid);

/**
 * The fight's hostile NPC types (a secret disposition counts: a hidden opponent) that are not on an active mission's XP
 * record, one actor for each. Neutral and friendly tokens are left out.
 */
export function unrecordedOpposition(
  fight,
  { mission = getMission(), recorded = antagonistRecorded, skipped = notOffered } = {}
) {
  if (!mission?.active) return [];
  const seen = new Set(),
    found = [];
  for (const combatant of fight?.combatants ?? []) {
    const actor = combatant.actor;
    if (actor?.type !== "npc" || !(combatant.token?.disposition < 0) || recorded(actor)) continue;
    const key = oppositionKey(actor);
    if (seen.has(key) || skipped.has(key)) continue;
    seen.add(key);
    found.push(actor);
  }
  return found;
}

export async function reconcileActionRefund(combatant, index = null, round = combatant.parent?.round) {
  const actor = combatant.actor;
  const refundInfo = {
    combatId: combatant.parent?.id,
    round,
    index,
    combatantUuid: combatant.uuid
  };
  const before = actor?.getFlag?.("spycraft2", "aim");
  const after = aimAfterActionRefund(before, refundInfo);
  if (after !== before) await actor.setFlag("spycraft2", "aim", after);
  const beforeBrace = actor?.getFlag?.("spycraft2", "brace");
  const afterBrace = braceAfterActionRefund(beforeBrace, refundInfo);
  if (afterBrace !== beforeBrace) await actor.setFlag("spycraft2", "brace", afterBrace);
  if (actor?.uuid) reconcileInvalidatedStancesAfterRefund(actor.uuid, refundInfo);
}
