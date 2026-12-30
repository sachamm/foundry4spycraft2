import { characterName } from "../../rules/token-numbers.mjs";
import { isLeadGM } from "../../writers.mjs";
/**
 * Running a turn from the GC Console: what the Combat section shows about the acting combatant and each row, and the
 * actions behind them (open a combatant, attack with the acting character, act for a mob of identical NPCs).
 */
import { lateTurnRedirect, skippedIds } from "./late-initiative.mjs";
import { sortedWeapons } from "../../rules/item-order.mjs";
import { weaponErrorState } from "../../rules/weapon-use.mjs";
import { actorOutOfFight, actorUnableToAct } from "../../rules/condition-context.mjs";
import { setConditionStatus } from "../../rules/condition-status.mjs";
import { pendingCoverFire } from "../combat-actions.mjs";
import { combatantName } from "../token-labels.mjs";
import { loc } from "../../i18n.mjs";
import { esc } from "../../html.mjs";
import { refuse } from "../../error-notices.mjs";
import { formDialog, raw } from "../dialog-kit.mjs";
import { quickAttackHasTarget, quickAttackOptions, skipDialog } from "../remembered-choices.mjs";
import {
  coverOutcomeOf,
  closedDamageTarget,
  damageCardsFor,
  damageCardTarget,
  resolveQuickAttack,
  targetedForDamage
} from "../damage-application.mjs";
import { damageHitCount } from "../../documents/actor/damage-hits.mjs";
import { appliedDamageEntries, applyDamageLabel } from "../../rules/damage-application.mjs";
import { damageSaveState, npcIsSpecial } from "./npc-play.mjs";
import {
  combatantLabels,
  delayUnavailable,
  flatFootedEndsOnTurn,
  halfActionsLeft,
  halfActionsSpent,
  jointCount,
  markActionSpent,
  readiedLapsed,
  spendTurnAction,
  trackerRowStates
} from "./combat.mjs";
import { actingCombatantFor, triggeredReadied } from "../../rules/action-budget.mjs";
import { cqbRangedWeapon as cqbRanged } from "../../rules/cqb.mjs";
import { reachIncreaseFeet } from "../../rules/reach.mjs";
import { meleeReachBetween } from "../map.mjs";
import { spendWeaponShots, weaponAmmunition } from "../ammunition-use.mjs";

export { combatantLabels };
import { attackActionCost } from "../../rules/combat-actions.mjs";
import { signed } from "./ui.mjs";

/** The names of an actor's conditions, as the status list spells them. */
export function conditionNames(actor) {
  const known = globalThis.CONFIG?.statusEffects ?? [];
  return [...(actor?.statuses ?? [])].map(id => {
    const name = known.find(status => status.id === id)?.name;
    return name ? game.i18n.localize(name) : id;
  });
}

/**
 * The acting character's conditions as the Console's removable tags: each status with its name and, for one with a
 * time limit, the time left as Foundry counts it (XG1-08).
 */
export function conditionTags(actor) {
  const known = globalThis.CONFIG?.statusEffects ?? [];
  // The defeated mark belongs to the tracker, which keeps its own state for it: it is not a tag to take off here.
  const defeatedId = globalThis.CONFIG?.specialStatusEffects?.DEFEATED ?? "dead";
  return [...(actor?.statuses ?? [])]
    .filter(id => id !== defeatedId)
    .map(id => {
      const name = known.find(status => status.id === id)?.name;
      const timed = [...(actor.effects ?? [])].find(
        effect => effect.statuses?.has?.(id) && Number.isFinite(effect.duration?.value) && !effect.duration?.expired
      );
      const label = name ? game.i18n.localize(name) : id;
      return { id, name: label, left: timed?.duration?.label ?? "", remove: loc`Remove ${label}` };
    });
}

/**
 * The conditions a console row adds to its own state words: each status but flat-footed, which the row says already,
 * and the defeated mark on a combatant already tagged defeated.
 */
export function rowConditions(actor, { defeated = false } = {}) {
  const defeatedId = globalThis.CONFIG?.specialStatusEffects?.DEFEATED ?? "dead";
  const rest = [...(actor?.statuses ?? [])].filter(id => id !== "flat-footed" && !(defeated && id === defeatedId));
  return conditionTags({ statuses: rest, effects: actor?.effects }).map(tag =>
    tag.left ? loc`${tag.name} (${tag.left} left)` : tag.name
  );
}

/** One line on how hurt an actor is: vitality and wounds, or a standard NPC's Damage save. */
export function healthLine(actor) {
  const system = actor?.system;
  if (!system) return "";
  if (actor.type === "npc" && !npcIsSpecial(actor)) {
    const save = damageSaveState(actor);
    if (save.track.state && save.track.state !== "active") return loc`Out of the fight (${save.track.state})`;
    return loc`Damage save ${signed(save.bonus)}, DC ${save.nextDC} before a new hit`;
  }
  const base = loc`Vitality ${system.vitality?.value ?? 0}/${system.vitality?.max ?? 0}, wounds ${system.wounds?.value ?? 0}/${system.wounds?.max ?? 0}`;
  // Stress and subdual totals sit beside vitality and wounds (an agent's ledger, a special NPC's running totals).
  const totals = actor.type === "npc" ? actor.flags?.spycraft2?.nonLethal : system.accumulatedDamage;
  const stress = Math.max(0, Math.trunc(Number(totals?.stress) || 0)),
    subdual = Math.max(0, Math.trunc(Number(totals?.subdual) || 0));
  const extra = [stress ? loc`stress ${stress}` : "", subdual ? loc`subdual ${subdual}` : ""].filter(Boolean);
  return extra.length ? `${base}, ${extra.join(", ")}` : base;
}

/** Compact health summary for narrow columns so a standard NPC's save bonus and DC are never cut off. */
export function healthLineShort(actor) {
  const system = actor?.system;
  if (!system || actor.type !== "npc" || npcIsSpecial(actor)) return "";
  const save = damageSaveState(actor);
  if (save.track.state && save.track.state !== "active") return "";
  return loc`Save ${signed(save.bonus)}, DC ${save.nextDC}`;
}

const OUTCOME_KEY = "SPYCRAFT.Template.ActorAgentMain.";
// Loaded when pressed; each import names its file, so the release bundle keeps it.
const tripOutcomes = () => import("../trip-outcomes.mjs"),
  feintOutcomes = () => import("../feint-outcomes.mjs"),
  combatActions = () => import("../combat-actions.mjs"),
  combatOptions = () => import("../combat-options.mjs");
/**
 * The combat outcomes the sheets offer (templates/actor/parts/combat-outcome-buttons.hbs), for the acting combatant:
 * step (the function's name), label key, and the module that settles it.
 */
export const ACTING_OUTCOMES = Object.freeze([
  ["manageTripOutcomes", "TripOutcomes", tripOutcomes],
  ["manageFeintOutcomes", "FeintOutcomes", feintOutcomes],
  ["settleGrapple", "SettleAGrapple", combatActions],
  ["recordAnticipate", "AnticipateResult", combatOptions],
  ["standOff", "StandOff", combatOptions],
  ["tireResult", "TireResult", combatOptions],
  ["coupDeGraceSave", "SurviveACoupDeGrace", combatOptions],
  ["cancelReady", "CancelAReadiedAction", combatOptions]
]);

/** One line each on what an outcome button settles, shown as its tooltip. */
const OUTCOME_HINTS = {
  get manageTripOutcomes() {
    return loc`Settle what follows a trip this combatant made or suffered`;
  },
  get manageFeintOutcomes() {
    return loc`Settle what follows a feint this combatant made`;
  },
  get settleGrapple() {
    return loc`Settle the grapple check this combatant is part of`;
  },
  get recordAnticipate() {
    return loc`Record the result of an Anticipate Action check (p.354)`;
  },
  get standOff() {
    return loc`Start a Stand Off, its round's stress, or a surrender (p.359)`;
  },
  get tireResult() {
    return loc`Settle a Tire action once both Resolve checks are rolled (p.361)`;
  },
  get coupDeGraceSave() {
    return loc`Roll the Fortitude save after surviving a Coup de Grace (p.355)`;
  },
  get cancelReady() {
    return loc`Drop this combatant's readied action`;
  }
};

/** Settle one of the combat outcomes for the acting combatant's actor. */
export async function actingOutcome(actor, step) {
  const row = ACTING_OUTCOMES.find(([name]) => name === step);
  if (!actor || !row) return null;
  const settle = (await row[2]())[row[0]];
  return settle(actor);
}

// A readied action lasts into the next round until its owner's Count (p.355); an older mark has lapsed (an Undo can
// restore one), so it is not offered or shown.
const liveReadied = (readied, combat, combatant) => !!readied && !readiedLapsed(readied, combat, combatant);

/** Combatants holding a readied action, with what sets it off, for the console's "triggered" buttons. */
export function readiedRows(combat) {
  const labels = combatantLabels(combat);
  return [...(combat?.turns ?? [])]
    .filter(
      combatant =>
        liveReadied(combatant.flags?.spycraft2?.readied, combat, combatant) &&
        !combatant.isDefeated &&
        !actorUnableToAct(combatant.actor) &&
        combatant.isOwner !== false
    )
    .map(combatant => {
      const name = labels.get(combatant.id) ?? combatant.name,
        trigger = combatant.flags.spycraft2.readied.trigger ?? "";
      return {
        id: combatant.id,
        trigger,
        label: loc`Readied action triggered: ${name}`,
        hint: trigger
          ? loc`"${trigger}". ${name} acts now, dropping to the acting Count if that is lower. Leaves an Undo note.`
          : loc`${name} acts now, dropping to the acting Count if that is lower. Leaves an Undo note.`
      };
    });
}

/** What the console shows for the combatant whose turn it is; null before the fight starts. */
export function actingBlock(combat) {
  const combatant = actingCombatantFor(combat),
    actor = combatant?.actor;
  if (!actor) return null;
  const ready = triggeredReadied(combatant, combat),
    left = ready ? 1 : halfActionsLeft(combatant),
    // A combatant who is down has no actions to offer: the block names it and leaves Next turn.
    defeated = !!combatant.isDefeated || actorUnableToAct(actor);
  const pending = defeated ? false : pendingAttackOf(combatant);
  const weapons = sortedWeapons(defeated ? [] : actor.items).map(item => weaponButton(actor, item, left));
  const users = typeof globalThis.game?.users?.[Symbol.iterator] === "function" ? [...globalThis.game.users] : [];
  const connectedPlayer =
    actor.type === "agent" &&
    users.some(
      user =>
        user?.active &&
        !user.isGM &&
        (user.character?.id === actor.id || user.character === actor.id || actor.testUserPermission?.(user, "OWNER"))
    );
  const actingName = combatantLabels(combat).get(combatant.id) ?? combatant.name;
  const next = nextUp(combat);
  const health = healthLine(actor);
  const tags = conditionTags(actor);
  const extraConditions = tags
    .slice(1)
    .map(tag => (tag.left ? `${tag.name} · ${tag.left}` : tag.name))
    .join(", ");
  const extraCount = tags.length > 1 ? tags.length - 1 : 0;
  const conditionsMoreLabel = extraCount
    ? extraCount === 1
      ? loc`1 more condition: ${extraConditions}. Open conditions picker`
      : loc`${extraCount} more conditions: ${extraConditions}. Open conditions picker`
    : "";
  return {
    resetOut: ready ? loc`Finish the readied half action before correcting the ordinary turn.` : "",
    defeated,
    id: combatant.id,
    name: actingName,
    actingTip: loc`${esc(actingName)}. Opens the sheet`,
    nextTip: next ? loc`Next: ${esc(next)}` : "",
    npc: actor.type === "npc",
    connectedPlayer,
    standard: actor.type === "npc" && !npcIsSpecial(actor),
    defense: actor.system?.defense?.total ?? null,
    health,
    healthShort: healthLineShort(actor),
    healthTip: health ? esc(health) : "",
    conditions: conditionNames(actor).join(", "),
    conditionTags: tags,
    conditionsMoreCount: extraCount,
    conditionsMoreLabel,
    conditionsMoreTip: conditionsMoreLabel ? esc(conditionsMoreLabel) : "",
    pendingCoverFire: pendingCoverFire(actor),
    // At no half actions left the spend buttons are off, with the reason; Give back stays.
    spentOut: !defeated && left <= 0 ? loc`No half actions left this turn.` : "",
    // A full action needs two half actions left, as Ready does.
    fullOut: ready
      ? loc`A readied action supplies one half action.`
      : !defeated && left === 1
        ? loc`A full action takes two half actions; one is left this turn.`
        : "",
    // Delay is off, with its reason, when no lower Count is left to reach this round.
    delayOut: ready ? loc`Finish the triggered readied action first.` : defeated ? "" : delayUnavailable(combatant),
    // Readying takes a full action (p.359): with less left, the button is off and says so.
    readyOut:
      !defeated && left < 2 ? loc`Readying an action takes a full action; less than that is left this turn.` : "",
    halfActions: ready
      ? loc`Readied half action: act now`
      : defeated
        ? loc`Unable to act: pass the turn`
        : left === 1
          ? loc`1 half action left`
          : loc`${left} half actions left`,
    halfActionsShort: ready ? loc`Readied` : defeated ? loc`Pass` : loc`${left} half`,
    weapons,
    weaponsPrimary: connectedPlayer ? [] : weapons.slice(0, 2),
    weaponsMore: connectedPlayer ? weapons : weapons.slice(2),
    // The newest card about this combatant is its damage, not yet applied: the next-step button says so.
    applyTarget: defeated ? "" : pendingDamageTarget(combatant),
    // The card's own first step, when the cover took the shot: the button says what it opens.
    applyLabel: defeated ? "" : applyStepLabel(combatant),
    pendingStep: defeated
      ? ""
      : pending === "cover"
        ? loc`Waiting for GC: review cover on the attack card.`
        : pending === "defense"
          ? loc`Waiting for the target's player to check Defense on the attack card.`
          : pending === "resolve"
            ? loc`Attack waiting for Resolve on its card.`
            : "",
    // Who acts after this one, so the GC can look ahead without scrolling to the order.
    next,
    outcomes: ACTING_OUTCOMES.map(([step, label]) => ({
      step,
      label: `${OUTCOME_KEY}${label}`,
      hint: OUTCOME_HINTS[step]
    }))
  };
}

/** The next combatant in the order who is not defeated, as "Name (Count)"; "" when there is none. */
function nextUp(combat) {
  const turns = [...(combat?.turns ?? [])],
    at = turns.findIndex(entry => entry.id === combat?.combatant?.id);
  if (at < 0) return "";
  const labels = combatantLabels(combat);
  // An owed late turn comes before the order's own next, as Next turn will go.
  const late = lateTurnRedirect({
    round: combat.round,
    turn: at,
    nextTurn: (at + 1) % turns.length,
    nextRound: at + 1 >= turns.length ? combat.round + 1 : combat.round,
    order: turns.map(entry => entry.id),
    late: combat.flags?.spycraft2?.late ?? null,
    skip: skippedIds(combat)
  });
  const from =
    late && Number.isInteger(late.turn) && turns[late.turn] ? (late.turn - at - 1 + turns.length) % turns.length : 0;
  for (let step = 1 + from; step < turns.length + from; step++) {
    const entry = turns[(at + step) % turns.length];
    if (entry.isDefeated || actorOutOfFight(entry.actor)) continue;
    const name = labels.get(entry.id) ?? entry.name,
      // A Joint Action member acts on the shared Count, as the order is sorted.
      count = jointCount(entry, combat.round);
    return Number.isFinite(count) ? loc`${name} · count ${count}` : name;
  }
  return "";
}

/** The target named on this combatant's newest card when that card is damage nobody has applied yet; else "". */
// Long enough to read the warning before pressing again.
const SKIP_CONFIRM_MS = 12000;
let skipArmed = null;
/**
 * Next turn while the acting combatant's newest card still has damage nobody applied: the first press says so and
 * stays, a second press within twelve seconds moves on. Returns whether the turn may change.
 */
export function nextTurnAllowed(combat = globalThis.game?.combat, { ownTurn = false, unspentAnswered = false } = {}) {
  const acting = combat?.started ? combat.combatant : null,
    canAct = acting && !acting.isDefeated && !actorUnableToAct(acting.actor);
  const ready = actingCombatantFor(combat),
    pendingReady = !actorUnableToAct(ready?.actor) && triggeredReadied(ready, combat) ? ready : null;
  let target = canAct ? pendingDamageTarget(acting) : "";
  // A player with no GC online cannot apply damage to someone else's character: asking twice over it gains nothing.
  // The turn ends, and the player is told the damage waits for the GC.
  // Damage the player can apply themselves (to a character they own) is still asked about.
  if (
    target &&
    ownTurn &&
    !globalThis.game?.user?.isGM &&
    !globalThis.game?.users?.activeGM &&
    !ownsPendingTarget(acting)
  ) {
    globalThis.ui?.notifications?.info?.(loc`The damage to ${target} waits for the GC to apply.`);
    target = "";
  }
  // A player ending their own turn before doing anything is asked once too: a stray key must not skip a turn.
  let idle,
    attack = false;
  try {
    // An attack still waiting for Resolve is asked about too, so a turn never moves on past an unanswered roll.
    attack = !target && canAct && pendingAttackOf(acting);
    // The sheet's End turn and its shortcut ask about unspent half actions themselves, so it is not asked twice.
    idle = !unspentAnswered && !target && !attack && canAct && halfActionsLeft(acting) >= 2;
  } catch {
    idle = false;
  }
  if (!target && !idle && !attack && !pendingReady) {
    skipArmed = null;
    return true;
  }
  // A new card or a changed pending step needs its own answer, even within the same turn.
  const tokenId = acting?.tokenId ?? acting?.token?.id,
    cards = [...(globalThis.game?.messages ?? [])].filter(
      card =>
        ["attack", "damage"].includes(card.flags?.spycraft2?.checkKind) &&
        ((tokenId && card.speaker?.token === tokenId) ||
          (!card.speaker?.token && card.speaker?.actor === acting?.actor?.id))
    ),
    waiting = JSON.stringify(cards.map(card => [card.uuid ?? card.id, card.flags.spycraft2]));
  const key = JSON.stringify([
    combat.id,
    acting?.id,
    combat.round,
    combat.turn,
    pendingReady?.id,
    target,
    attack,
    halfActionsLeft(acting),
    waiting
  ]);
  if (skipArmed?.key === key && Date.now() - skipArmed.at < SKIP_CONFIRM_MS) {
    // The second press is the answer: its "press again" notice goes.
    dismissNotice(skipArmed.notice);
    skipArmed = null;
    return true;
  }
  dismissNotice(skipArmed?.notice);
  skipArmed = { key, at: Date.now() };
  skipArmed.notice = ui.notifications.warn(
    pendingReady
      ? loc`${combatantName(pendingReady)} has a triggered readied action left. Press again within ${SKIP_CONFIRM_MS / 1000} seconds to drop it and move on.`
      : target
        ? loc`Damage to ${target} is not applied yet. Press again within ${SKIP_CONFIRM_MS / 1000} seconds to move on anyway.`
        : attack === "damage"
          ? loc`${acting.name}'s hit has no damage rolled yet. Press again within ${SKIP_CONFIRM_MS / 1000} seconds to move on anyway.`
          : attack
            ? loc`${acting.name}'s attack is not resolved yet. Press again within ${SKIP_CONFIRM_MS / 1000} seconds to move on anyway.`
            : loc`${acting.name} has not acted this turn. Press again within ${SKIP_CONFIRM_MS / 1000} seconds to end the turn anyway.`
  );
  return false;
}

/** Takes a notice off the screen, when Foundry handed one back. */
function dismissNotice(notice) {
  try {
    if (notice) ui.notifications?.remove?.(notice);
  } catch {
    // An older notice already gone.
  }
}

/** When this client saw each fight's current turn begin: the cards of that turn are the ones after it. */
const turnStartedAt = new Map();
// A new round or another combatant starts a turn; the same combatant moved to another place in the order does not.
globalThis.Hooks?.on?.("updateCombat", (combat, changed) => {
  if (!Object.hasOwn(changed ?? {}, "turn") && !Object.hasOwn(changed ?? {}, "round")) return;
  const acting = combat.combatant?.id ?? null,
    seen = turnStartedAt.get(combat.id);
  if (Object.hasOwn(changed ?? {}, "round") || seen?.id !== acting)
    turnStartedAt.set(combat.id, { id: acting, at: Date.now() });
});

export function pendingDamageTarget(combatant) {
  return pendingDamageCard(combatant)?.name ?? "";
}

/** The Console's next-step label for this turn's waiting damage card, as the card's own main button puts it. */
function applyStepLabel(combatant) {
  const pending = pendingDamageCard(combatant);
  if (!pending) return "";
  let attack;
  try {
    const uuid = pending.card.flags?.spycraft2?.sourceAttack?.uuid;
    attack = uuid ? globalThis.fromUuidSync?.(uuid)?.flags?.spycraft2 : null;
  } catch {
    attack = null;
  }
  if (attack?.coverAwaiting && attack.coverInterception?.state !== "complete")
    return loc`Review cover: ${attack.coverAwaiting.criticalName || loc`Scenery`} (protecting ${pending.name})`;
  const check = pending.card.flags.spycraft2;
  const amount =
    coverOutcomeOf(pending.card)?.amount ?? Math.max(0, Math.trunc(check.effectiveTotal ?? check.rawTotal ?? 0));
  return applyDamageLabel(amount, pending.name);
}

/** Whether this viewer owns the character the waiting damage card would hurt, and so can apply it without the GC. */
function ownsPendingTarget(combatant) {
  try {
    const check = pendingDamageCard(combatant)?.card?.flags?.spycraft2;
    const uuid =
      check?.sourceAttack?.targetUuid ||
      check?.grappleDamage?.targetUuid ||
      check?.sneakAttackTarget?.actorUuid ||
      check?.attackDamageBenefit?.targetUuid;
    if (uuid) return globalThis.fromUuidSync?.(uuid)?.isOwner === true;
    // With no named target, the canvas targets stand in, as the card's own button uses them.
    const targeted = targetedForDamage();
    return targeted.length > 0 && targeted.every(actor => actor.isOwner);
  } catch {
    return false;
  }
}

/** This turn's damage card still waiting to be applied, with its target's name: the newest such card, not just the newest card. */
export function pendingDamageCard(combatant) {
  const cards = cardsForTurn(combatant);
  for (const card of cards) {
    const name = pendingOn(card);
    if (name) return { card, name };
  }
  return null;
}

/** True while one of this turn's attack cards still waits for its hit or miss (Resolve not pressed, not Finished). */
export function pendingAttackOf(combatant) {
  const cards = cardsForTurn(combatant, { untouchedLegacy: false });
  const live = card => {
    const check = card?.flags?.spycraft2;
    return check?.checkKind === "attack" && !check.superseded && !check.criticalFailure && !closedDamageTarget(check);
  };
  if (
    cards.some(
      card =>
        live(card) &&
        !card.flags.spycraft2.resolved &&
        !card.flags.spycraft2.attackResolution &&
        ["queued", "waiting", "failed"].includes(card.flags.spycraft2.coverRequest?.state)
    )
  )
    return "cover";
  // The target's player is checking Defense from the card: the same state the card and the next-step key name.
  if (
    cards.some(
      card =>
        live(card) &&
        !card.flags.spycraft2.resolved &&
        !card.flags.spycraft2.attackResolution &&
        card.flags.spycraft2.defenseResponsePending?.state === "waiting"
    )
  )
    return "defense";
  if (
    cards.some(
      card =>
        live(card) &&
        !card.flags.spycraft2.resolved &&
        card.flags.spycraft2.attackResolution === undefined &&
        // A miss confirmed by hand is an outcome too.
        card.flags.spycraft2.successConfirmed !== false
    )
  )
    return "resolve";
  // A hit settled against its Defense still has its damage to roll, one card per hit: the turn is not over with any
  // of them left undone.
  const unrolled = card => {
    const resolution = card.flags.spycraft2.attackResolution;
    // Only a weapon hit has damage to roll from its card (a pummel does not).
    const check = card.flags.spycraft2;
    // A card Finished by hand, or whose weapon is gone (it offers no Roll damage), has nothing left to roll here.
    // A shot that struck the cover still rolls its damage against the cover.
    if (
      (resolution?.hit !== true && resolution?.hitsCover !== true) ||
      check.resolved ||
      !check.weaponUuid ||
      check.attackContext?.pummel
    )
      return false;
    if (!globalThis.fromUuidSync?.(check.weaponUuid)) return false;
    const actor = globalThis.fromUuidSync?.(card.flags.spycraft2.actorUuid ?? "") ?? combatant?.actor;
    let rolled;
    try {
      rolled = damageHitCount(actor, card);
    } catch {
      rolled = null;
    }
    return (rolled ?? damageCardsFor(card)) < Math.max(1, resolution.hits || 1);
  };
  if (cards.some(card => live(card) && unrolled(card))) return "damage";
  return false;
}

/**
 * With no turn start seen (after a reload): this combatant's cards back to the newest attack or damage card of
 * another combatant in the fight, which marks a turn before this one. Reactions such as Defense rolls do not count.
 */
/**
 * Without a recorded start (the page was reloaded mid-turn), a turn that has spent nothing has made no attack: a card
 * still waiting is from an earlier round and belongs to that turn, not this one.
 */
function freshTurn(combatant) {
  try {
    return halfActionsSpent(combatant) === 0;
  } catch {
    return false;
  }
}

/** Prefer the roll's combat and round; timing heuristics remain only for older cards without that evidence. */
function cardsForTurn(combatant, { untouchedLegacy = true } = {}) {
  const fight = combatant?.parent ?? combatant?.combat,
    tokenId = combatant?.tokenId ?? combatant?.token?.id;
  const about = message =>
    (tokenId && message.speaker?.token === tokenId) ||
    (!message.speaker?.token && combatant?.actor?.id && message.speaker?.actor === combatant.actor.id);
  const newestFirst = [...(globalThis.game?.messages?.values?.() ?? globalThis.game?.messages ?? [])].reverse();
  const started = turnStartedAt.get(fight?.id),
    since = started && started.id === combatant?.id ? started.at : null;
  const legacy = Number.isFinite(since)
    ? newestFirst.filter(about).filter(message => (message.timestamp ?? 0) >= since)
    : !untouchedLegacy && freshTurn(combatant)
      ? []
      : sinceOthersActed(newestFirst, about, combatant);
  const legacySet = new Set(legacy);
  return newestFirst.filter(message => {
    if (!about(message)) return false;
    const check = message.flags?.spycraft2;
    let source = null;
    try {
      source = check?.sourceAttack?.uuid ? globalThis.fromUuidSync?.(check.sourceAttack.uuid)?.flags?.spycraft2 : null;
    } catch {
      /* An unavailable original card leaves the damage card's own evidence. */
    }
    const evidence = source && Object.hasOwn(source, "rollCombat") ? source : check;
    if (evidence && Object.hasOwn(evidence, "rollCombat")) {
      const recorded = evidence.rollCombat;
      return !!recorded && recorded.id === fight?.id && recorded.round === fight?.round;
    }
    return legacySet.has(message);
  });
}

/**
 * Damage cards rolled in this fight that still wait to be applied, oldest first, each with who it would hurt: what
 * End combat warns about. Cards from before rolls recorded their fight are left out.
 */
export function waitingDamageInFight(fight) {
  if (!fight?.id) return [];
  const waiting = [];
  for (const message of globalThis.game?.messages?.values?.() ?? globalThis.game?.messages ?? []) {
    const check = message.flags?.spycraft2;
    if (check?.checkKind !== "damage") continue;
    let source = null;
    try {
      source = check.sourceAttack?.uuid ? globalThis.fromUuidSync?.(check.sourceAttack.uuid)?.flags?.spycraft2 : null;
    } catch {
      /* The damage card's own record stands in. */
    }
    const recorded = (source && Object.hasOwn(source, "rollCombat") ? source : check).rollCombat;
    if (recorded?.id !== fight.id) continue;
    const target = pendingOn(message);
    // What the card will apply: after a cover review that let some through, the remainder, as its own button says.
    if (target)
      waiting.push({
        card: message,
        target,
        amount: coverOutcomeOf(message)?.amount ?? Math.max(0, Math.trunc(check.effectiveTotal ?? check.rawTotal ?? 0))
      });
  }
  return waiting;
}

function sinceOthersActed(newestFirst, about, combatant) {
  const fight = combatant?.parent ?? combatant?.combat,
    others = [...(fight?.combatants ?? [])].filter(entry => entry.id !== combatant?.id),
    byOther = message =>
      others.some(
        entry =>
          (entry.tokenId && message.speaker?.token === entry.tokenId) ||
          (!message.speaker?.token && entry.actor?.id && message.speaker?.actor === entry.actor.id)
      );
  const cards = [];
  for (const message of newestFirst) {
    if (about(message)) cards.push(message);
    else if (["attack", "damage"].includes(message.flags?.spycraft2?.checkKind) && byOther(message)) break;
  }
  return cards;
}

function pendingOn(card) {
  const check = card?.flags?.spycraft2;
  // A card its roller Finished is settled: nothing on it is waiting, whatever was applied.
  if (check?.checkKind !== "damage" || check.superseded || check.resolved || closedDamageTarget(check)) return "";
  // The GC declined its apply request: the card is no longer waiting on anyone.
  if (Object.keys(check.gcDeclinedSteps ?? {}).length) return "";
  // A shot the cover stopped whole leaves nothing to apply.
  const cover = coverOutcomeOf(card);
  if (cover?.settled && cover.amount === 0) return "";
  // The same choice the card's own main button makes: several targeted tokens get one press each, else the named one.
  try {
    const applied = appliedDamageEntries(check);
    // As on the card: the target the attack was resolved against comes first; map targets only stand in without one.
    const resolved = damageCardTarget(check);
    if (resolved) return applied.some(entry => entry.targetUuid === resolved.uuid) ? "" : resolved.name;
    // A target this viewer cannot see (a player's view of an NPC) is still the card's target: its damage waits.
    const namedUuid =
      check.sourceAttack?.targetUuid ||
      check.grappleDamage?.targetUuid ||
      check.sneakAttackTarget?.actorUuid ||
      check.attackDamageBenefit?.targetUuid;
    if (namedUuid)
      return applied.some(entry => entry.targetUuid === namedUuid)
        ? ""
        : (globalThis.fromUuidSync?.(namedUuid)?.name ?? check.sourceAttack?.targetName ?? loc`the target`);
    const targeted = !card.author || card.author.id === globalThis.game?.user?.id ? targetedForDamage() : [];
    if (targeted.length > 1) {
      const left = targeted.filter(actor => !applied.some(entry => entry.targetUuid === actor.uuid));
      if (left.length > 1) return loc`${left.length} targets`;
      return left.length ? left[0].name : "";
    }
    const named = targeted.length === 1 ? targeted[0] : null;
    return named && !applied.some(entry => entry.targetUuid === named.uuid) ? named.name : "";
  } catch {
    return "";
  }
}

/** Why a weapon recovery cannot be paid from what is left of the turn, or "" when it can. */
export function recoveryUnaffordable(cost, left, recovery = "") {
  const need = cost === "full" ? 2 : cost === "half" ? 1 : 0;
  if (left >= need) return "";
  // Named like the sheet's refusal, so the same step reads the same in both places.
  if (!recovery)
    return left > 0
      ? loc`This needs a full action, and one half action is left this turn.`
      : loc`No actions are left this turn for this.`;
  return need === 2
    ? loc`${recovery} takes a full action, and less is left this turn.`
    : loc`No half actions left this turn to ${recovery.toLocaleLowerCase()}.`;
}

/** One attack button's facts: the bonus and damage the GC would otherwise open the sheet to read. */
function weaponButton(actor, item, left = 2) {
  let total;
  try {
    total = actor.weaponAttack?.(item)?.total ?? null;
  } catch {
    total = null;
  }
  const facts = [Number.isFinite(total) ? signed(total) : "", item.system?.damage ?? ""].filter(Boolean).join(" · ");
  // A jammed, dropped or broken weapon says so here, with its recovery beside it, so the GC need not open the sheet.
  const error = weaponErrorState(item.system);
  return {
    id: item.id,
    name: item.name,
    facts,
    ...(error
      ? {
          errorLabel: error.label,
          tip: error.reason,
          errorReason: error.reason,
          recovery: error.recovery,
          recoveryCost: error.cost ?? "",
          // A recovery the turn cannot pay for is shown but not offered, with the reason.
          recoveryOut: recoveryUnaffordable(error.cost, left, error.recovery)
        }
      : {})
  };
}

/** The combat list, one row per combatant, with the words a GC reads at a glance. */
export function combatRows(combat) {
  if (!combat) return [];
  const labels = combatantLabels(combat);
  return combat.turns.map(combatant => {
    const fluid = combatant.flags?.spycraft2?.fluid,
      pending = fluid?.round === combat.round ? fluid.modifiers.reduce((sum, entry) => sum + entry.amount, 0) : 0,
      current = actingCombatantFor(combat)?.id === combatant.id,
      acting = jointCount(combatant, combat.round);
    // Short tags, coloured by what they mean: out of the fight, hurt, or a plain reminder.
    const tags = [];
    if (combatant.isDefeated) tags.push({ text: loc`defeated`, tone: "bad" });
    tags.push(...trackerRowStates(combatant.actor, { health: true }).map(text => ({ text, tone: "warn" })));
    // Every other condition too (stunned, prone, held…), so a hampered NPC does not look whole until its turn.
    const said = new Set(tags.map(tag => tag.text.toLocaleLowerCase()));
    for (const text of rowConditions(combatant.actor, { defeated: combatant.isDefeated })) {
      if (said.has(text.toLocaleLowerCase())) continue;
      said.add(text.toLocaleLowerCase());
      tags.push({ text, tone: "warn" });
    }
    const readied = liveReadied(combatant.flags?.spycraft2?.readied, combat, combatant)
      ? combatant.flags.spycraft2.readied
      : null;
    // The tag stays short; the trigger itself is its tooltip, so a long one never squeezes the name.
    if (readied) tags.push({ text: loc`readied`, tone: "muted", ...(readied.trigger ? { tip: readied.trigger } : {}) });
    if (pending) tags.push({ text: loc`${signed(pending)} at round end`, tone: "muted" });
    if (combatant.flags?.spycraft2?.mustPress) tags.push({ text: loc`must Press`, tone: "warn" });
    const notes = tags.map(tag => tag.text);
    const name = labels.get(combatant.id) ?? combatant.name;
    return {
      id: combatant.id,
      name,
      // Escape the player-editable name before embedding it in Foundry's HTML-rendered data-tooltip.
      rowTip: loc`${esc(name)}. Selects the token and centers the map on it. Double-click or Shift-click also opens the sheet`,
      // A video token image cannot sit in an <img>: the actor's portrait stands in.
      img:
        [combatant.img, combatant.token?.texture?.src, combatant.actor?.img].find(
          src => src && !/\.(webm|mp4|m4v|ogv)$/i.test(src)
        ) ?? "",
      // Hidden from the players in the tracker: marked here, so the GC knows the table cannot see it.
      hidden: !!combatant.hidden,
      current,
      defeated: !!combatant.isDefeated,
      // A defeated combatant needs no roll, so it is not counted as waiting for one.
      count: Number.isFinite(acting)
        ? acting !== combatant.initiative
          ? loc`Count ${acting} (joint action; own ${combatant.initiative})`
          : loc`Count ${acting}`
        : combatant.isDefeated
          ? // The row's tag already says defeated: the Count only says no roll is owed.
            loc`no roll needed`
          : loc`not rolled`,
      // The number alone, for the list's Count column; "—" until rolled.
      countValue: Number.isFinite(acting) ? String(acting) : "—",
      notes: notes.join(", "),
      tags,
      tagsOverflowCount: tags.length > 1 ? tags.length - 1 : 0,
      tagsOverflowTip:
        tags.length > 1
          ? esc(
              tags
                .slice(1)
                .map(tag => tag.text)
                .join(", ")
            )
          : "",
      // Kept for callers that read the older fields.
      pending: pending ? signed(pending) : "",
      mustPress: !!combatant.flags?.spycraft2?.mustPress
    };
  });
}

const baseActorId = combatant =>
  combatant.actor?.isToken ? (combatant.token?.baseActor?.id ?? combatant.actorId) : combatant.actorId;

/** Groups of two or more standing standard NPCs of one kind: the mobs a GC can act for in one step. */
export function mobGroups(combat) {
  const groups = new Map();
  for (const combatant of combat?.turns ?? []) {
    const actor = combatant.actor;
    if (!actor || actor.type !== "npc" || npcIsSpecial(actor) || combatant.isDefeated) continue;
    const key = baseActorId(combatant);
    groups.set(key, [...(groups.get(key) ?? []), combatant]);
  }
  return [...groups.entries()]
    .filter(([, members]) => members.length > 1)
    .map(([key, members]) => ({
      key,
      name: members[0].token?.baseActor?.name ?? members[0].actor.name,
      count: members.length,
      members
    }));
}

/** Show a combatant: centre the map on its token, select it and open its sheet. */
/**
 * A combat row works as the tracker's does: a press selects the token and pans to it; a double press (or the acting
 * name) opens the sheet as well, so a run of quick looks does not stack sheets.
 */
export async function openCombatant(combat, id, { sheet = false } = {}) {
  const combatant = combat?.combatants?.get(id);
  if (!combatant) return null;
  const canvasReady = Boolean(globalThis.canvas?.ready && globalThis.canvas?.scene);
  const token = canvasReady ? combatant.token?.object : null;
  if (token && canvasReady) {
    try {
      token.control?.({ releaseOthers: true });
      if (token.center && Number.isFinite(token.center.x) && Number.isFinite(token.center.y)) {
        // Not awaited: the sheet does not wait for the camera.
        canvas.animatePan?.({ x: token.center.x, y: token.center.y, duration: 250 });
      }
    } catch {
      /* noCanvas or token mid-teardown */
    }
  }
  if (sheet || !token) combatant.actor?.sheet?.render(true);
  return combatant;
}

/** Light up a row's token on the map while the pointer is over the row, as the tracker does. */
export function hoverCombatant(combat, id, on) {
  if (!globalThis.canvas?.ready || !globalThis.canvas?.scene) return;
  const token = combat?.combatants?.get(id)?.token?.object;
  if (!token?.visible) return;
  try {
    if (on) token._onHoverIn?.(new PointerEvent("pointerenter"), { hoverOutOthers: true });
    else token._onHoverOut?.(new PointerEvent("pointerleave"));
  } catch {
    /* a token mid-redraw */
  }
}

/** Attack with one of the acting character's weapons: straight to hit or miss with one target, else the dialog. */
export async function attackWith(actor, itemId, event = null, combatant = null) {
  if (combatant?.isDefeated || actorUnableToAct(actor))
    return refuse(loc`${characterName(actor)} cannot attack while down. Pass the turn or remove the condition first.`);
  const item = actor?.items?.get(itemId);
  if (!item) return refuse(loc`That weapon is no longer on the sheet.`);
  // Range and flanking are measured from the selected token: with several tokens of one actor, the acting one.
  // The GC's own selection comes back afterwards, so the map does not stay on that token's vision.
  const selected = [...(globalThis.canvas?.tokens?.controlled ?? [])].map(token => token.id),
    token = combatant?.token?.object;
  const switched = !!token && !(selected.length === 1 && selected[0] === token.id);
  if (switched) token.control?.({ releaseOthers: true });
  let message;
  const quick = skipDialog(event) && quickAttackHasTarget(actor);
  try {
    message = await actor.rollAttack(item, {
      ...(skipDialog(event) ? quickAttackOptions(actor, item) : { askContext: true }),
      ...(combatant ? { turnHalfActionsLeft: triggeredReadied(combatant) ? 1 : halfActionsLeft(combatant) } : {})
    });
  } finally {
    if (switched) {
      canvas?.tokens?.releaseAll?.();
      for (const id of selected) canvas?.tokens?.get?.(id)?.control?.({ releaseOthers: false });
    }
  }
  return attackMade(actor, message, quick);
}

/** A rolled attack marks its time on the attacker's turn, as one made from the sheet does; a cancelled one does not. */
async function attackMade(actor, message, quick = true) {
  if (!message) return null;
  await markActionSpent(actor, attackActionCost(message), { label: loc`an attack from the GC Console` });
  return quick ? resolveQuickAttack(message) : message;
}

/** Build a durable mob batch record with stable per-pair operation IDs before any roll is made (W1.6b). */
export function createMobBatchRecord({
  combat,
  weapon,
  attackers,
  targets,
  beyondReach = false,
  advance = true,
  batchId = "",
  groupKey = ""
}) {
  const id = String(batchId || globalThis.foundry?.utils?.randomID?.() || `mob-${Date.now()}`);
  const armed = attackers.filter(member => weapon.items.has(member.id));
  const pairs = shareTargets(armed, targets).map(([attacker, target], index) => {
    const item = weapon.items.get(attacker.id);
    return {
      operationId: `${id}:p${index}`,
      attackerCombatantId: attacker.id,
      attackerActorUuid: attacker.actor?.uuid ?? "",
      attackerTokenUuid: attacker.token?.uuid ?? attacker.token?.document?.uuid ?? "",
      targetCombatantId: target.id,
      targetActorUuid: target.actor?.uuid ?? "",
      targetTokenUuid: target.token?.uuid ?? target.token?.document?.uuid ?? "",
      weaponId: item?.id ?? weapon.id ?? "",
      weaponName: item?.name ?? weapon.name ?? "",
      state: "pending",
      cardId: null,
      actionPaid: false,
      ammoPaid: false,
      resolved: false,
      reason: ""
    };
  });
  return {
    version: 1,
    batchId: id,
    groupKey: String(groupKey ?? ""),
    combatId: combat.id,
    round: combat.round,
    turn: combat.turn,
    actingCombatantId: combat.combatant?.id ?? "",
    actingCount: combat.combatant?.initiative ?? null,
    sceneId: combat.scene?.id ?? globalThis.canvas?.scene?.id ?? "",
    weaponId: weapon.id ?? "",
    beyondReach: !!beyondReach,
    advance: !!advance,
    advanceCompleted: !advance,
    members: attackers.map(member => member.id),
    cards: [],
    pairs
  };
}

/**
 * Revalidate one durable mob pair immediately before rolling: combat, round, acting Count, membership, explicit
 * token/actor identities, scene, geometry, weapon, ammunition and action eligibility (never canvas selection).
 */
export function validateMobPair(combat, batch, pair, { currentSceneId = null, allowOverBudget = true } = {}) {
  if (!combat?.started || combat.id !== batch.combatId) return { ok: false, reason: loc`Combat changed.` };
  if (combat.round !== batch.round || combat.turn !== batch.turn || combat.combatant?.id !== batch.actingCombatantId)
    return { ok: false, reason: loc`Turn changed.` };
  if (batch.actingCount !== null && combat.combatant?.initiative !== batch.actingCount)
    return { ok: false, reason: loc`Acting Initiative Count changed.` };
  const activeScene = currentSceneId ?? combat.scene?.id ?? globalThis.canvas?.scene?.id ?? "";
  if (batch.sceneId && activeScene && batch.sceneId !== activeScene) return { ok: false, reason: loc`Scene changed.` };
  if (!batch.members.includes(pair.attackerCombatantId))
    return { ok: false, reason: loc`Attacker is no longer in this mob group.` };
  const attacker =
    combat.combatants?.get?.(pair.attackerCombatantId) ?? combat.turns?.find?.(c => c.id === pair.attackerCombatantId);
  const target =
    combat.combatants?.get?.(pair.targetCombatantId) ?? combat.turns?.find?.(c => c.id === pair.targetCombatantId);
  if (!attacker || !target) return { ok: false, reason: loc`Combatant removed.` };
  if (batch.actingCount !== null && attacker.id !== combat.combatant?.id && attacker.initiative !== batch.actingCount)
    return { ok: false, reason: loc`Attacker is no longer on the acting Initiative Count.` };
  if (batch.groupKey && Array.isArray(combat.turns)) {
    const liveGroup = mobGroups(combat).find(group => group.key === batch.groupKey);
    if (liveGroup && !liveGroup.members.some(member => member.id === attacker.id))
      return { ok: false, reason: loc`Attacker is no longer in this mob group.` };
  }
  if (pair.attackerActorUuid && attacker.actor?.uuid !== pair.attackerActorUuid)
    return { ok: false, reason: loc`Attacker actor changed.` };
  if (pair.targetActorUuid && target.actor?.uuid !== pair.targetActorUuid)
    return { ok: false, reason: loc`Target actor changed.` };
  const atkTokenUuid = attacker.token?.uuid ?? attacker.token?.document?.uuid ?? "";
  const tgtTokenUuid = target.token?.uuid ?? target.token?.document?.uuid ?? "";
  if (pair.attackerTokenUuid && atkTokenUuid !== pair.attackerTokenUuid)
    return { ok: false, reason: loc`Attacker token changed.` };
  if (pair.targetTokenUuid && tgtTokenUuid !== pair.targetTokenUuid)
    return { ok: false, reason: loc`Target token changed.` };
  const item =
    attacker.actor?.items?.get?.(pair.weaponId) ??
    [...(attacker.actor?.items ?? [])].find(entry => entry.type === "weapon" && entry.id === pair.weaponId) ??
    null;
  if (!item) return { ok: false, reason: loc`Weapon no longer carried.` };
  if (item.system?.destroyed === true) return { ok: false, reason: loc`Weapon destroyed.` };
  const trackedAmmo = weaponAmmunition(item);
  if (trackedAmmo && trackedAmmo.loaded <= 0) return { ok: false, reason: loc`Out of ammunition.` };
  const ammoCap = Number(item.system?.ammo?.max ?? 0);
  if (ammoCap > 0 && Number(item.system?.ammo?.value ?? 0) <= 0) return { ok: false, reason: loc`Out of ammunition.` };
  const halfLeft = halfActionsLeft(attacker);
  const overBudget = Number.isFinite(halfLeft) && halfLeft < 1;
  if (overBudget && allowOverBudget === false) return { ok: false, reason: loc`No half actions remaining.` };
  const singleWeapon = { id: item.id, name: item.name, items: new Map([[attacker.id, item]]), without: [] };
  const pairing = mobAttackPlan([attacker], [target], singleWeapon, { beyondReach: batch.beyondReach })[0];
  if (!pairing || pairing.blocked) return { ok: false, reason: pairing?.blocked ?? loc`Gone` };
  return { ok: true, attacker, target, item, pairing, overBudget };
}

/**
 * Follow an explicit `superseded` chain among matching mob cards. Returns the sole live replacement card if every
 * other matching card supersedes into that chain; returns `{ ambiguous: true }` for genuine duplicate writes.
 */
function resolveMobOperationCard(matching) {
  if (matching.length === 0) return { card: null, ambiguous: false };
  if (matching.length === 1) return { card: matching[0], ambiguous: false };
  const byKey = new Map();
  for (const m of matching) {
    if (m.id) byKey.set(m.id, m);
    if (m.uuid) byKey.set(m.uuid, m);
  }
  const live = matching.filter(m => !m?.flags?.spycraft2?.superseded);
  if (live.length !== 1) return { card: null, ambiguous: true };
  const terminal = live[0];
  for (const m of matching) {
    if (m === terminal) continue;
    const seen = new Set([m]);
    let cur = m;
    while (cur !== terminal) {
      const nextKey = cur?.flags?.spycraft2?.superseded;
      if (typeof nextKey !== "string" || !nextKey) return { card: null, ambiguous: true };
      const next = byKey.get(nextKey);
      if (!next || seen.has(next)) return { card: null, ambiguous: true };
      seen.add(next);
      cur = next;
    }
  }
  return { card: terminal, ambiguous: false };
}

/**
 * Reconcile a persisted mob batch against existing chat cards and combatant receipts after a reload or interruption.
 * Retries only proven pending pairs, flags ambiguous duplicate writes as `review-required`, and never repeats dice.
 */
export function reconcileMobBatch(batch, { messages = [], combat = null } = {}) {
  if (!batch || !Array.isArray(batch.pairs)) {
    return { batch: null, pendingPairs: [], unfinishedPairs: [], completedMemberIds: [], needsReviewPairs: [] };
  }
  const msgList = typeof messages?.values === "function" ? [...messages.values()] : [...(messages ?? [])];
  const nextPairs = batch.pairs.map(pair => {
    if (pair.state === "review-required") return { ...pair };
    const matching = msgList.filter(m => m?.flags?.spycraft2?.mobOperationId === pair.operationId);
    const resolvedCard = resolveMobOperationCard(matching);
    if (resolvedCard.ambiguous) {
      return { ...pair, state: "review-required", reason: loc`More than one attack was logged for this pair.` };
    }
    const card = resolvedCard.card ?? (pair.cardId ? (msgList.find(m => m?.id === pair.cardId) ?? null) : null);
    if (!card) {
      if (pair.state === "omitted") return { ...pair };
      if (pair.state === "rolled" || pair.state === "action-paid" || pair.state === "resolved") {
        return { ...pair, state: "review-required", reason: loc`The logged attack for this pair could not be found.` };
      }
      return { ...pair, state: "pending" };
    }
    const check = card.flags?.spycraft2 ?? {};
    const settled =
      !!check.attackResolution &&
      !check.npcDefensePending &&
      (!check.coverAwaiting || check.coverInterception?.state === "complete");
    const combatant =
      combat?.combatants?.get?.(pair.attackerCombatantId) ??
      combat?.turns?.find?.(c => c.id === pair.attackerCombatantId);
    const turnKey = `${batch.round}:${batch.turn}`;
    const actionReceipts = combatant?.flags?.spycraft2?.mobActionReceipts;
    const paidByReceipt =
      pair.actionPaid === true ||
      (actionReceipts?.key === turnKey &&
        Array.isArray(actionReceipts.ops) &&
        actionReceipts.ops.includes(pair.operationId));
    const shotsNeeded = Number(check.shotsFired ?? 0);
    const weaponItem =
      combatant?.actor?.items?.get?.(pair.weaponId) ??
      [...(combatant?.actor?.items ?? [])].find(entry => entry.type === "weapon" && entry.id === pair.weaponId) ??
      null;
    if (shotsNeeded > 0 && pair.ammoPaid !== true && !weaponItem) {
      return {
        ...pair,
        cardId: card.id ?? pair.cardId,
        actionPaid: paidByReceipt,
        ammoPaid: false,
        resolved: settled,
        state: "review-required",
        reason: loc`Ammunition spend could not be verified: weapon missing.`
      };
    }
    const ammoTracked = shotsNeeded > 0 && weaponItem ? !!weaponAmmunition(weaponItem) : false;
    const ammoByReceipt =
      !ammoTracked ||
      pair.ammoPaid === true ||
      Boolean(weaponItem?.flags?.spycraft2?.mobAmmoReceipts?.[pair.operationId]);
    const state = settled && paidByReceipt && ammoByReceipt ? "resolved" : paidByReceipt ? "action-paid" : "rolled";
    return {
      ...pair,
      cardId: card.id ?? pair.cardId,
      actionPaid: paidByReceipt,
      ammoPaid: ammoByReceipt,
      resolved: settled,
      state
    };
  });
  const cards = nextPairs.map(pair => pair.cardId).filter(Boolean);
  const reconciled = { ...batch, cards, pairs: nextPairs };
  const pendingPairs = nextPairs.filter(pair => pair.state === "pending");
  const needsReviewPairs = nextPairs.filter(pair => pair.state === "review-required");
  const unfinishedPairs = nextPairs.filter(
    pair =>
      pair.state === "pending" ||
      pair.state === "rolled" ||
      (pair.state === "action-paid" && (!pair.resolved || !pair.ammoPaid))
  );
  const completedMemberIds = nextPairs
    .filter(pair => ["action-paid", "resolved"].includes(pair.state))
    .map(pair => pair.attackerCombatantId);
  return { batch: reconciled, pendingPairs, unfinishedPairs, completedMemberIds, needsReviewPairs };
}

/** Share targets among attackers in turn: the first attacker takes the first target, and so on round the list. */
export function shareTargets(attackers, targets) {
  if (!targets.length) return [];
  return attackers.map((attacker, index) => [attacker, targets[index % targets.length]]);
}

/** The same explicit-token pairings drive the preview, validation and each actual attack. */
export function mobAttackPlan(attackers, targets, weapon, { beyondReach = false } = {}) {
  return shareTargets(
    attackers.filter(member => weapon.items.has(member.id)),
    targets
  ).map(([attacker, target]) => {
    const item = weapon.items.get(attacker.id);
    let blocked = "",
      reach = null;
    if (!item || !attacker.actor || !target.actor || !attacker.token || !target.token)
      blocked = loc`No longer on the map`;
    else if (
      attacker.isDefeated ||
      target.isDefeated ||
      actorUnableToAct(attacker.actor) ||
      actorOutOfFight(target.actor)
    )
      blocked = loc`Out of the fight`;
    else if (attacker.actor.statuses?.has?.("reeling")) blocked = loc`Reeling: the next 2 half actions are lost.`;
    else if (!cqbRanged(item.system)) {
      let extra = 0;
      try {
        extra = reachIncreaseFeet(item.system.qualities ?? "");
      } catch {
        /* review adds no Reach */
      }
      const tokenOf = member => member.token.object ?? { document: member.token, name: member.token.name };
      reach = meleeReachBetween(tokenOf(attacker), tokenOf(target), 5 + extra);
      if (reach && !reach.within && !beyondReach)
        blocked = loc`Beyond Reach (${reach.distanceFeet} ft.; Reach ${reach.reachFeet} ft.)`;
    }
    return { attacker, target, item, reach, blocked };
  });
}

/** The weapons a mob can attack with: one per item on the first member, with the members that carry it. */
export function mobWeapons(members) {
  const first = [...(members[0]?.actor?.items ?? [])].filter(item => item.type === "weapon");
  return first.map(weapon => {
    const carried = members.map(member => {
      const items = [...(member.actor?.items ?? [])].filter(item => item.type === "weapon");
      // Copies of one NPC keep the item's id; a member rebuilt by hand is matched by the weapon's name instead.
      return [member, items.find(item => item.id === weapon.id) ?? items.find(item => item.name === weapon.name)];
    });
    return {
      id: weapon.id,
      name: weapon.name,
      items: new Map(carried.filter(([, item]) => item).map(([member, item]) => [member.id, item])),
      without: carried.filter(([, item]) => !item).map(([member]) => member)
    };
  });
}

/** The members who attack now: those on the acting member's Count whose turn has not passed this round. */
export function mobAttackers(combat, group) {
  const actingIndex = combat.turns.findIndex(entry => entry.id === combat.combatant?.id),
    count = combat.combatant?.initiative;
  return group.members.filter(
    member =>
      combat.turns.findIndex(entry => entry.id === member.id) >= actingIndex &&
      (member.id === combat.combatant?.id || member.initiative === count)
  );
}

/** Who a mob may attack: standing combatants on another side, with a token on the map. */
export function mobFoes(combat, group) {
  const side = group.members[0]?.token?.disposition;
  return combat.turns.filter(
    combatant =>
      combatant.actor &&
      !combatant.isDefeated &&
      !actorOutOfFight(combatant.actor) &&
      !group.members.includes(combatant) &&
      combatant.token &&
      (side === undefined || combatant.token.disposition !== side)
  );
}

/** Why the mob button cannot run now, or "" when it can. */
export function mobAttackBlocked(combat, group, { ignorePending = false } = {}) {
  if (!combat?.started) return loc`Start the combat first.`;
  if (!group.members.some(member => member.id === combat.combatant?.id))
    return loc`Mob attack is for the group's own turn: wait until one of ${group.name} is acting.`;
  if (!ignorePending && inspectPendingMobBatch(combat, { groupKey: group.key })) return "";
  if (!mobWeapons(group.members).length) return loc`${group.name} has no weapon on its sheet.`;
  if (!mobFoes(combat, group).length) return loc`There is nobody on another side in the fight to attack.`;
  return "";
}

/**
 * Act for a mob: every standing member of one group on the acting Count makes one attack with the same weapon, the
 * targets shared out in order, and the turn then moves past those members.
 */
export async function finishMobAction(combatant, message, { operationId = "" } = {}) {
  const combat = combatant.parent ?? combatant.combat,
    actor = combatant.actor;
  const turnKey = `${combat.round}:${combat.turn}`;
  const savedReceipts = combatant.flags?.spycraft2?.mobActionReceipts;
  const alreadyRecorded =
    !!operationId &&
    savedReceipts?.key === turnKey &&
    Array.isArray(savedReceipts.ops) &&
    savedReceipts.ops.includes(operationId);
  if (!alreadyRecorded) {
    let extraUpdate = null;
    if (operationId) {
      const ops = savedReceipts?.key === turnKey && Array.isArray(savedReceipts.ops) ? [...savedReceipts.ops] : [];
      if (!ops.includes(operationId)) ops.push(operationId);
      extraUpdate = { "flags.spycraft2.mobActionReceipts": { key: turnKey, ops } };
    }
    if (combatant.id === combat.combatant?.id)
      await markActionSpent(actor, attackActionCost(message), { label: loc`Mob attack`, extraUpdate });
    else
      await spendTurnAction(combatant, attackActionCost(message), {
        quiet: true,
        label: loc`Mob attack`,
        extraUpdate
      });
  }
  if (!actor?.statuses?.has?.("flat-footed") || actor.statuses.has("reeling")) return;
  if (
    !flatFootedEndsOnTurn(
      { round: combat.round, surprise: combat.flags?.spycraft2?.surprise ?? null },
      { playerSide: actor.hasPlayerOwner === true }
    )
  )
    return;
  try {
    await setConditionStatus(actor, "flat-footed", false, { label: loc`Flat-footed`, aliases: ["flatFooted"] });
  } catch (error) {
    globalThis.ui?.notifications?.warn?.(
      loc`${characterName(actor)} acted; flat-footed needs GC review: ${error.message}`
    );
  }
}

/**
 * Inspect any saved mob batch on this combat for the current round and acting turn, reconciling against live chat
 * messages and combatant receipts so an interrupted batch can resume without repeating already-rolled attacks.
 */
export function inspectPendingMobBatch(combat, { messages = globalThis.game?.messages ?? [], groupKey = "" } = {}) {
  const saved = combat?.flags?.spycraft2?.mobAttack;
  if (!saved || !Array.isArray(saved.pairs)) return null;
  if (saved.combatId && saved.combatId !== combat.id) return null;
  if (
    saved.round !== combat.round ||
    (saved.turn !== undefined && saved.turn !== combat.turn) ||
    saved.actingCombatantId !== combat.combatant?.id
  )
    return null;
  if (groupKey && saved.groupKey && saved.groupKey !== groupKey) return null;
  const reconciled = reconcileMobBatch(saved, { messages, combat });
  const advancePending = saved.advance === true && saved.advanceCompleted !== true;
  const hasUnfinished =
    reconciled.unfinishedPairs.length > 0 || reconciled.needsReviewPairs.length > 0 || advancePending;
  return hasUnfinished ? { ...reconciled, advancePending } : null;
}

/** Run the remaining pending pairs of a persisted mob batch with immediate revalidation and cleanup. */
async function executeMobBatchPairs({ combat, batch, attackers, sameTurn, initialLeftOut = [] }) {
  const before = [...(game.user?.targets ?? [])].map(token => token.id),
    selected = [...(canvas?.tokens?.controlled ?? [])].map(token => token.id);
  const attacked = [],
    waiting = [],
    leftOut = [...initialLeftOut];
  const saveBatch = () => combat.update({ "flags.spycraft2.mobAttack": structuredClone(batch) });
  try {
    // The GC's own target must not stand in for a ticked one whose token is not on this map.
    for (const token of [...(game.user?.targets ?? [])]) token.setTarget?.(false, { releaseOthers: false });
    for (const pair of batch.pairs) {
      if (pair.state === "resolved") continue;
      if (pair.state === "omitted" || pair.state === "review-required") {
        const memberName = combat.combatants?.get?.(pair.attackerCombatantId)?.name ?? pair.attackerCombatantId;
        leftOut.push(loc`${memberName} (${pair.reason || pair.state})`);
        continue;
      }
      if (!sameTurn()) {
        for (const rest of batch.pairs) {
          if (rest.state === "pending") {
            rest.state = "omitted";
            rest.reason = loc`Turn changed`;
          }
        }
        leftOut.push(loc`Turn changed: remaining members did not attack`);
        await saveBatch();
        break;
      }
      // If a card was already created before an interruption (`rolled` or `action-paid` awaiting resolution), reconcile
      // ammunition, action payment, and resolution without re-rolling.
      if ((pair.state === "rolled" || pair.state === "action-paid") && pair.cardId) {
        const existingMessage = game.messages?.get?.(pair.cardId) ?? null;
        const attacker =
          combat.combatants?.get?.(pair.attackerCombatantId) ??
          combat.turns?.find?.(c => c.id === pair.attackerCombatantId);
        if (existingMessage && attacker) {
          const checkBefore = existingMessage.flags?.spycraft2 ?? {};
          const shotsNeeded = Number(checkBefore.shotsFired ?? 0);
          if (shotsNeeded > 0 && !pair.ammoPaid) {
            const weaponItem =
              attacker.actor?.items?.get?.(pair.weaponId) ??
              [...(attacker.actor?.items ?? [])].find(entry => entry.type === "weapon" && entry.id === pair.weaponId) ??
              null;
            if (!weaponItem) {
              pair.state = "review-required";
              pair.reason = loc`Ammunition spend could not be verified: weapon missing.`;
              leftOut.push(loc`${combatantName(attacker)} (${pair.reason})`);
              await saveBatch();
              continue;
            }
            if (weaponAmmunition(weaponItem) && !weaponItem.flags?.spycraft2?.mobAmmoReceipts?.[pair.operationId]) {
              const spent = await spendWeaponShots(weaponItem, shotsNeeded, { mobOperationId: pair.operationId });
              if (!spent && !weaponItem.flags?.spycraft2?.mobAmmoReceipts?.[pair.operationId]) {
                pair.state = "review-required";
                pair.reason = loc`Ammunition spend could not be reconciled.`;
                leftOut.push(loc`${combatantName(attacker)} (${pair.reason})`);
                await saveBatch();
                continue;
              }
            }
            pair.ammoPaid = true;
            await saveBatch();
          }
          if (!pair.actionPaid) {
            await finishMobAction(attacker, existingMessage, { operationId: pair.operationId });
            pair.actionPaid = true;
            pair.state = "action-paid";
            await saveBatch();
          }
          if (!pair.resolved) {
            await resolveQuickAttack(existingMessage);
            const check = existingMessage.flags?.spycraft2;
            if (
              !check?.attackResolution ||
              check.npcDefensePending ||
              (check.coverAwaiting && check.coverInterception?.state !== "complete")
            ) {
              waiting.push(existingMessage.id);
            } else {
              pair.resolved = true;
              pair.state = "resolved";
              await saveBatch();
            }
          } else if (pair.actionPaid && pair.ammoPaid) {
            pair.state = "resolved";
            await saveBatch();
          }
        } else {
          pair.state = "review-required";
          pair.reason = !attacker ? loc`Attacker is no longer in combat.` : loc`The logged attack could not be found.`;
          leftOut.push(loc`${pair.attackerCombatantId} (${pair.reason})`);
          await saveBatch();
        }
        continue;
      }
      const checkPair = validateMobPair(combat, batch, pair, { allowOverBudget: true });
      if (!checkPair.ok) {
        pair.state = "omitted";
        pair.reason = checkPair.reason;
        const memberName = combat.combatants?.get?.(pair.attackerCombatantId)?.name ?? pair.attackerCombatantId;
        leftOut.push(loc`${memberName} (${checkPair.reason})`);
        await saveBatch();
        continue;
      }
      const { attacker, target, item } = checkPair;
      const actor = attacker.actor;
      // Set explicit token control/target only for Foundry's measurement layer; pairing never reads prior selection.
      attacker.token?.object?.control?.({ releaseOthers: true });
      target.token.object?.setTarget?.(true, { releaseOthers: true });
      const options = quickAttackHasTarget(actor)
        ? quickAttackOptions(actor, item)
        : { targetActorUuid: target.actor.uuid };
      // Attach stable mobBatchId and mobOperationId at card creation so reloads reconcile cleanly.
      const message = await actor.rollAttack(item, {
        ...options,
        reachConfirmed: true,
        quickTargetSettled: true,
        mobBatchId: batch.batchId,
        mobOperationId: pair.operationId
      });
      if (!message) {
        pair.state = "omitted";
        pair.reason = loc`not rolled`;
        leftOut.push(loc`${combatantName(attacker)} (not rolled)`);
        await saveBatch();
        continue;
      }
      pair.cardId = message.id;
      const shotsFired = Number(message.flags?.spycraft2?.shotsFired ?? 0);
      pair.ammoPaid =
        shotsFired <= 0 ||
        !weaponAmmunition(item) ||
        Boolean(item.flags?.spycraft2?.mobAmmoReceipts?.[pair.operationId]);
      pair.state = "rolled";
      if (!batch.cards.includes(message.id)) batch.cards.push(message.id);
      await saveBatch();
      await finishMobAction(attacker, message, { operationId: pair.operationId });
      pair.actionPaid = true;
      if (!pair.ammoPaid) {
        pair.state = "review-required";
        pair.reason = loc`Ammunition spend could not be reconciled.`;
        leftOut.push(loc`${combatantName(attacker)} (${pair.reason})`);
        await saveBatch();
        continue;
      }
      pair.state = "action-paid";
      await saveBatch();
      await resolveQuickAttack(message);
      const check = message.flags?.spycraft2;
      if (
        !check?.attackResolution ||
        check.npcDefensePending ||
        (check.coverAwaiting && check.coverInterception?.state !== "complete")
      ) {
        waiting.push(message.id);
      } else if (pair.ammoPaid) {
        pair.resolved = true;
        pair.state = "resolved";
        await saveBatch();
      }
      attacked.push(loc`${combatantName(attacker)} → ${combatantName(target)}`);
    }
  } finally {
    // Leave the GC's own targets as they were.
    for (const token of [...(game.user?.targets ?? [])]) token.setTarget?.(false, { releaseOthers: false });
    for (const id of before) canvas?.tokens?.get?.(id)?.setTarget?.(true, { releaseOthers: false });
    // And the GC's own selection.
    canvas?.tokens?.releaseAll?.();
    for (const id of selected) canvas?.tokens?.get?.(id)?.control?.({ releaseOthers: false });
  }
  const survivingIds = new Set(attackers.map(c => c.id));
  const completedTotal = batch.pairs.filter(
    pair => survivingIds.has(pair.attackerCombatantId) && ["action-paid", "resolved"].includes(pair.state)
  ).length;
  // One line says who attacked whom and who did not, whether or not every roll went through.
  if (attacked.length || leftOut.length)
    ui.notifications.info(
      [
        attacked.length ? loc`Attacked: ${attacked.join(", ")}.` : "",
        leftOut.length ? loc`Left out: ${leftOut.join(", ")}.` : ""
      ]
        .filter(Boolean)
        .join(" ")
    );
  // A member whose attack was cancelled has not acted, so the turn stays for the GC to finish by hand.
  if (batch.advance && (!sameTurn() || waiting.length)) {
    // The advance is kept: once the cards are settled, Next turn passes over the members who already attacked.
    if (completedTotal >= attackers.length) await rememberGroupPass(combat, attackers);
    batch.advanceCompleted = true;
    await saveBatch();
    ui.notifications.info(
      loc`The turn stayed in place: settle the mob's waiting Defense and cover cards, then Next turn passes the group.`
    );
  } else if (batch.advance && completedTotal >= attackers.length) {
    await passGroup(combat, attackers);
    batch.advanceCompleted = true;
    await saveBatch();
  } else if (batch.advance) {
    batch.advanceCompleted = true;
    await saveBatch();
    ui.notifications.info(
      loc`${completedTotal} of ${attackers.length} attacks were rolled, so the turn has not been moved on.`
    );
  }
  return attacked.length;
}

export async function mobAttackDialog(combat, key = null) {
  if (!combat?.started) return refuse(loc`Start the combat first.`);
  const openedTurn = JSON.stringify([combat.id, combat.round, combat.turn, combat.combatant?.id]);
  const sameTurn = () =>
    combat.started && JSON.stringify([combat.id, combat.round, combat.turn, combat.combatant?.id]) === openedTurn;
  const groups = mobGroups(combat);
  // A group that has since fallen below two members is not replaced by another one.
  const group = key ? groups.find(entry => entry.key === key) : groups[0];
  // Check for an interrupted mob batch BEFORE enforcing new-attack prerequisites (e.g. living foes or two standing
  // members) so pending payments or saved group advancement always remain recoverable.
  const interrupted = inspectPendingMobBatch(combat, { groupKey: group?.key ?? key ?? "" });
  if (interrupted) {
    await combat.update({ "flags.spycraft2.mobAttack": structuredClone(interrupted.batch) });
    const pendingCount = interrupted.unfinishedPairs.length;
    const reviewCount = interrupted.needsReviewPairs.length;
    const titleName = group?.name ?? combat.combatant?.name ?? loc`Mob`;
    const summaryParts = [
      pendingCount ? loc`${pendingCount} unfinished` : "",
      interrupted.completedMemberIds.length ? loc`${interrupted.completedMemberIds.length} already rolled` : "",
      interrupted.advancePending && !pendingCount ? loc`group turn advancement pending` : "",
      reviewCount ? loc`${reviewCount} needing GC review` : ""
    ].filter(Boolean);
    const resumeChoice = await formDialog({
      title: loc`${titleName}: unfinished mob attack`,
      ok: loc`Continue`,
      fields: [
        raw(`<p>${loc`This turn has an unfinished mob attack (${summaryParts.join(", ")}).`}</p>
        <label><input type="radio" name="recovery" value="resume" checked /> ${loc`Resume remaining steps without re-rolling completed attacks`}</label>
        <label><input type="radio" name="recovery" value="fresh" /> ${loc`Discard saved progress and start a new mob attack`}</label>`)
      ]
    });
    if (!resumeChoice) return null;
    if (!sameTurn())
      return refuse(loc`The turn changed while the mob attack was open. Open it again for the current turn.`);
    if (resumeChoice.recovery === "resume") {
      const batchAttackers = interrupted.batch.members
        .map(id => combat.combatants?.get?.(id) ?? combat.turns?.find?.(c => c.id === id))
        .filter(Boolean);
      const fallbackAttackers = group ? mobAttackers(combat, group) : [];
      return executeMobBatchPairs({
        combat,
        batch: interrupted.batch,
        attackers: batchAttackers.length ? batchAttackers : fallbackAttackers,
        sameTurn
      });
    }
  }
  if (!groups.length) return refuse(loc`No group of two or more standard NPCs of one kind is in this fight.`);
  if (!group) return refuse(loc`That group no longer has two standing members.`);
  const blocked = mobAttackBlocked(combat, group, { ignorePending: true });
  if (blocked) return refuse(blocked);
  // Members on a later Count act on their own turn, so only those on this Count attack now.
  const attackers = mobAttackers(combat, group),
    weapons = mobWeapons(attackers),
    foes = mobFoes(combat, group);
  // The group check counts every member's weapons; those acting on this Count may carry none of them.
  if (!weapons.length) return refuse(loc`None of ${group.name} acting on this Count has a weapon on its sheet.`);
  const down = combatant => ["dead", "dying", "unconscious"].some(state => combatant.actor.statuses?.has?.(state));
  // The GC's own targets come first; otherwise the standing agents.
  const targeted = new Set([...(game.user?.targets ?? [])].map(token => token.id));
  const gcPicks = foes.filter(combatant => targeted.has(combatant.token?.id ?? combatant.tokenId));
  // Never more starting ticks than the members armed with the first weapon: the form would refuse its own defaults.
  const firstArmed = attackers.filter(member => weapons[0]?.items?.has(member.id)).length || attackers.length;
  const likely = (
    gcPicks.length ? gcPicks : foes.filter(combatant => combatant.actor.type === "agent" && !down(combatant))
  ).slice(0, firstArmed);
  const weaponLabel = weapon =>
    weapon.without.length
      ? loc`${weapon.name} (${weapon.items.size} of ${attackers.length}; not ${weapon.without.map(member => member.name).join(", ")})`
      : weapon.name;
  const pairingPlan = (weaponId, targetIds, beyondReach = false) => {
    const weapon = weapons.find(entry => entry.id === weaponId) ?? weapons[0],
      picked = foes.filter(combatant => targetIds.includes(combatant.id));
    return mobAttackPlan(attackers, picked, weapon, { beyondReach });
  };
  const pairingText = plan =>
    plan.length
      ? plan
          .map(
            ({ attacker, target, blocked }) =>
              loc`${combatantName(attacker)} → ${combatantName(target)}${blocked ? loc` — left out: ${blocked}` : ""}`
          )
          .join(", ")
      : loc`Tick at least one target.`;
  const firstPlan = pairingPlan(
    weapons[0].id,
    likely.map(c => c.id)
  );
  const rollLabel = count => (count === 1 ? loc`Roll 1 attack` : loc`Roll ${count} attacks`);
  const melee = weapon => weapon && !cqbRanged(weapon);
  const input = await formDialog({
    title: loc`${group.name}: mob attack (×${attackers.length})`,
    ok: rollLabel(firstPlan.filter(pair => !pair.blocked).length),
    fields: [
      raw(`<p>${loc`Each standing member on this Count makes one attack. Ticked targets are shared out in order, measured from each attacker on the map.`}</p>
      <label>${loc`Weapon`} <select name="weapon">${weapons.map(weapon => `<option value="${esc(weapon.id)}">${esc(weaponLabel(weapon))}</option>`).join("")}</select></label>
      <fieldset><legend>${loc`Targets`}</legend>${foes
        .map(
          combatant =>
            `<label><input type="checkbox" name="target-${combatant.id}"${likely.includes(combatant) ? " checked" : ""} /> ${esc(combatantName(combatant))}</label>`
        )
        .join("")}</fieldset>
      <p class="gc-note" data-mob-pairing aria-live="polite">${esc(pairingText(firstPlan))}</p>
      ${weapons.some(weapon => melee(weapon.items.values().next().value?.system)) ? `<label><input type="checkbox" name="beyondReach" /> ${loc`Members beyond Reach attack anyway (otherwise they are left out)`}</label>` : ""}
      <label><input type="checkbox" name="advance" checked /> ${loc`Then move the turn past the group`}</label>`)
    ],
    validate: values => {
      const picked = foes.filter(combatant => values[`target-${combatant.id}`]).length;
      if (!picked) return loc`Tick at least one target.`;
      // Only the members carrying the chosen weapon attack with it, so they set how many targets can be paired.
      const weapon = weapons.find(entry => entry.id === values.weapon) ?? weapons[0],
        armed = attackers.filter(member => weapon.items.has(member.id)).length;
      if (picked > armed)
        return loc`${picked} targets are ticked for ${armed} attackers with ${weapon.name}. Untick ${picked - armed}.`;
      const plan = pairingPlan(
        values.weapon,
        foes.filter(c => values[`target-${c.id}`]).map(c => c.id),
        values.beyondReach
      );
      if (!plan.some(pair => !pair.blocked))
        return loc`No attacks can reach the ticked targets. Choose another weapon or target, or confirm the Reach override.`;
      return "";
    },
    dialog: {
      render: (event, app) => {
        const root = app?.element ?? event?.target,
          form = root?.querySelector?.("form") ?? root,
          line = root?.querySelector?.("[data-mob-pairing]");
        if (!form || !line) return;
        // The pairing is shown before the roll and follows the ticks.
        const refresh = () => {
          const ids = foes.filter(combatant => form.elements?.[`target-${combatant.id}`]?.checked).map(c => c.id);
          const plan = pairingPlan(form.elements?.weapon?.value, ids, form.elements?.beyondReach?.checked);
          line.textContent = pairingText(plan);
          const count = plan.filter(pair => !pair.blocked).length;
          const button = root.querySelector('button[data-action="ok"]');
          if (button) {
            button.textContent = rollLabel(count);
            button.disabled = count === 0;
            button.title = count ? "" : loc`No attacks can reach the ticked targets.`;
          }
        };
        form.addEventListener("change", refresh);
        refresh();
      }
    }
  });
  if (!input) return null;
  if (!sameTurn())
    return refuse(loc`The turn changed while the mob attack was open. Open it again for the current turn.`);
  const targets = foes.filter(combatant => input[`target-${combatant.id}`]);
  if (!targets.length) return refuse(loc`Tick at least one target.`);
  const weapon = weapons.find(entry => entry.id === input.weapon) ?? weapons[0],
    armed = attackers.filter(member => weapon.items.has(member.id));
  const plan = mobAttackPlan(armed, targets, weapon, input);
  if (!plan.some(pair => !pair.blocked)) return refuse(loc`No attacks can reach the ticked targets.`);
  const batch = createMobBatchRecord({
    combat,
    weapon,
    attackers,
    targets,
    beyondReach: input.beyondReach,
    advance: input.advance,
    groupKey: group.key
  });
  // Persist the approved batch and stable pair operation IDs BEFORE rolling the first attack (W1.6b).
  await combat.update({ "flags.spycraft2.mobAttack": structuredClone(batch) });
  return executeMobBatchPairs({
    combat,
    batch,
    attackers,
    sameTurn,
    initialLeftOut: weapon.without.map(member => loc`${member.name} (no ${weapon.name})`)
  });
}

/** Mob advancement is shared combat state, so reloads and a second GC retain the same members. */
export async function rememberGroupPass(combat, members) {
  const saved = combat.flags?.spycraft2?.groupPass,
    ids = new Set(saved?.round === combat.round ? saved.ids : []);
  for (const member of members) ids.add(member.id);
  await combat.update({ "flags.spycraft2.groupPass": { round: combat.round, ids: [...ids] } });
}
const groupPassTimers = new Map(),
  passingGroups = new WeakSet();
function queueGroupPass(combat) {
  if (groupPassTimers.has(combat.id)) return;
  groupPassTimers.set(
    combat.id,
    setTimeout(() => {
      groupPassTimers.delete(combat.id);
      passWaitingGroup(combat)
        .then(moved => {
          if (moved) queueGroupPass(combat);
        })
        .catch(error => globalThis.ui?.notifications?.warn?.(error.message));
    }, 0)
  );
}

/** Automatic advancement never acknowledges its own pending-card warning. */
export async function passWaitingGroup(combat) {
  const saved = combat.flags?.spycraft2?.groupPass,
    acting = combat.combatant;
  if (!saved || passingGroups.has(combat)) return false;
  if (saved.round !== combat.round) {
    await combat.update({ "flags.spycraft2.groupPass": null });
    return false;
  }
  if (
    !saved.ids.includes(acting?.id) ||
    pendingDamageCard(acting) ||
    pendingAttackOf(acting) ||
    triggeredReadied(acting, combat)
  )
    return false;
  passingGroups.add(combat);
  try {
    const round = combat.round,
      id = acting.id;
    await combat.nextTurn();
    if (combat.round === round && combat.combatant?.id === id) return false;
    const current = combat.flags?.spycraft2?.groupPass,
      ids = (current?.round === round ? current.ids : []).filter(member => member !== id);
    await combat.update({ "flags.spycraft2.groupPass": combat.round === round && ids.length ? { round, ids } : null });
    return true;
  } finally {
    passingGroups.delete(combat);
  }
}
globalThis.Hooks?.on?.("updateCombat", (combat, changed, options) => {
  if (
    isLeadGM() &&
    Object.hasOwn(changed ?? {}, "turn") &&
    options?.direction > 0 &&
    combat.flags?.spycraft2?.groupPass
  )
    queueGroupPass(combat);
});

/** Move the turn on until it reaches someone outside the group, within the round. */
export async function passGroup(combat, members) {
  const ids = new Set(members.map(member => member.id));
  let steps = 0;
  while (ids.has(combat.combatant?.id) && steps < ids.size) {
    const round = combat.round,
      turn = combat.turn,
      acting = combat.combatant?.id;
    await combat.nextTurn();
    if (combat.round === round && combat.turn === turn && combat.combatant?.id === acting) break;
    steps++;
    if (combat.round !== round) break;
  }
  return steps;
}
