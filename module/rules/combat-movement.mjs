import { stanceMovementRoutePlan } from "./stance-movement.mjs";
import { combatStanceState } from "./combat-stance.mjs";
import { attributeActionBlock } from "./attributes.mjs";
import { restraintActionBlock } from "./restraints.mjs";
import { countNoun, loc } from "../i18n.mjs";
import { Refusal } from "../error-notices.mjs";

const EPSILON = 1e-7;

/**
 * Conditions under which an opponent does not threaten adjacency or stop movement (p.326).
 * Includes bound, flat-footed, helpless, hidden, invisible, stunned, unconscious and dead (plus incapacitated states).
 */
export const NON_THREATENING_CONDITIONS = Object.freeze([
  "bound",
  "flat-footed",
  "helpless",
  "hidden",
  "invisible",
  "stunned",
  "stun",
  "unconscious",
  "dead",
  "dying",
  "paralyzed",
  "paralysis",
  "sleeping",
  "sleep",
  "buried"
]);

/** Conditions that allow moving through an opponent's square as incapacitated (p.326). */
export const INCAPACITATED_OCCUPANT_CONDITIONS = Object.freeze([
  "helpless",
  "unconscious",
  "dead",
  "dying",
  "paralyzed",
  "paralysis",
  "sleeping",
  "sleep",
  "bound"
]);

/**
 * Whether `other` is an active threatening opponent for `mover` under p.326 adjacency and stopping rules.
 * Excludes non-opponents, defeated/inactive foes, grapplers (p.326), and a declared Bull Rush or Grapple target
 * (Decision D ruling 4: Bull Rush/Grapple may start adjacent to and enter its target's square; other active threats
 * still stop or bar movement).
 */
export function isThreateningOpponent(
  mover,
  other,
  { grapplerIds = null, bullRushTargetId = null, grappleTargetId = null, wallBlocked = false } = {}
) {
  if (!mover || !other || mover === other) return false;
  if (wallBlocked) return false;
  if (other.id && (other.id === bullRushTargetId || other.id === grappleTargetId)) return false;
  if (other.id && grapplerIds && (grapplerIds.has?.(other.id) || grapplerIds.includes?.(other.id))) return false;
  if (other.hidden === true || other.defeated === true || other.isDefeated === true) return false;
  const moverSide = mover.disposition ?? 0,
    otherSide = other.disposition ?? 0;
  // Exclude Foundry SECRET (-2) and any non-combatant dispositions outside {-1, 0, 1} so secret tokens never threaten or leak.
  if (![-1, 0, 1].includes(moverSide) || ![-1, 0, 1].includes(otherSide)) return false;
  if (moverSide * otherSide >= 0) return false;
  const statuses = other.statuses ?? other.actor?.statuses;
  if (statuses) {
    for (const cond of NON_THREATENING_CONDITIONS) {
      if (statuses.has?.(cond) || statuses.includes?.(cond)) return false;
    }
    // Live grapple state (p.326): held/pinned opponents or active grapple participants do not threaten adjacency.
    if (
      statuses.has?.("held") ||
      statuses.includes?.("held") ||
      statuses.has?.("pinned") ||
      statuses.includes?.("pinned")
    )
      return false;
  }
  const ctx = other.actor?.system?.conditionContext;
  if (ctx?.sleeping === true || ctx?.unconscious === true || ctx?.paralyzed === true || ctx?.stunned === true)
    return false;
  const activeGrapple =
    other.grappling === true ||
    other.actor?.system?.conditionContext?.grappling === true ||
    other.actor?.system?.conditionContext?.held === true ||
    other.actor?.system?.conditionContext?.pinned === true;
  if (activeGrapple) return false;
  return true;
}

/**
 * Validate crossing or ending in an occupied square under p.326.
 * Friendly squares and incapacitated opponents may be crossed (not ended in); active opponents block crossing unless
 * entering a declared Bull Rush or Grapple target's square (Decision D ruling 4).
 */
export function occupiedSquareLegality({
  occupantRelation = "none",
  occupantIncapacitated = false,
  endingInSquare = false,
  bullRushOrGrappleTarget = false
} = {}) {
  if (occupantRelation === "none") return { legal: true, reason: "" };
  if (bullRushOrGrappleTarget) return { legal: true, reason: "" };
  if (endingInSquare)
    return {
      legal: false,
      reason: loc`You cannot end your movement in an occupied square (p.326).`
    };
  if (occupantRelation === "ally" || occupantIncapacitated) return { legal: true, reason: "" };
  return {
    legal: false,
    reason: loc`You cannot move through an active opponent's square without a special ability or GC override (p.326).`
  };
}

/**
 * Evaluate whether a 5-ft. move qualifies as a free bonus 5-ft. step (pp.323, 325–326, 342).
 * Cannot cross multiplying terrain, cannot combine with other move actions this turn, allows prone crawl, and bars
 * sprawled, held or pinned characters.
 */
export function bonusStepPlan(
  system,
  {
    distanceFeet = 5,
    costFeet = distanceFeet,
    priorMoveFeet = 0,
    priorActionsUsed = 0,
    multiplyingTerrain = false,
    statuses = null
  } = {}
) {
  const statusSet = statuses instanceof Set ? statuses : new Set(statuses ?? []);
  const has = id => statusSet.has(id) || system?.conditionContext?.[id] === true;
  if (has("sprawled") || has("held") || has("pinned"))
    return {
      eligible: false,
      reason: loc`Sprawled, held or pinned characters cannot take a bonus 5-ft. step (p.342).`
    };
  const stanceKey = combatStanceState(system)?.key;
  if (stanceKey === "rooted")
    return { eligible: false, reason: loc`Rooted Stance: you may not leave your current square (p.187).` };
  if (priorMoveFeet > EPSILON)
    return { eligible: false, reason: loc`A bonus 5-ft. step cannot be combined with another move action this turn.` };
  if (multiplyingTerrain || costFeet > distanceFeet + EPSILON)
    return {
      eligible: false,
      reason: loc`A bonus 5-ft. step cannot cross terrain that multiplies movement cost (p.325).`
    };
  if (!Number.isFinite(distanceFeet) || distanceFeet <= 0 || distanceFeet > 5 + EPSILON)
    return { eligible: false, reason: loc`A bonus 5-ft. step covers at most 5 ft.` };
  const block = restraintActionBlock(system) || attributeActionBlock(system, { kind: "skill", ability: "dex" });
  if (block || system?.wounds?.value < 0)
    return { eligible: false, reason: block || loc`This character cannot take a movement action.` };
  const prone = has("prone") || system?.postureMovement?.prone === true;
  return {
    eligible: true,
    proneCrawl: prone,
    priorActionsUsed,
    actionCost: "free",
    reason: ""
  };
}

/**
 * Whether a previously taken free bonus 5-ft. step can convert into a paid move action on a subsequent move this turn.
 * Conversion is allowed only if no non-movement action intervened and the full resulting route validates (W1.7).
 */
export function canConvertBonusStepToPaidMove({
  bonusStepUsed = false,
  interveningAction = false,
  remainingHalfActions = 0,
  neededHalfActions = 1,
  postureAllowsStandardMove = true
} = {}) {
  if (!bonusStepUsed) return { allowed: false, reason: "" };
  if (interveningAction)
    return {
      allowed: false,
      reason: loc`Another action was taken after the bonus 5-ft. step, so it can no longer convert into a move action (p.323).`
    };
  if (!postureAllowsStandardMove)
    return {
      allowed: false,
      reason: loc`Current posture does not allow converting the bonus step into a Standard Move.`
    };
  if (remainingHalfActions < neededHalfActions)
    return {
      allowed: false,
      reason: loc`Not enough half actions remain to convert the bonus step into a paid move.`
    };
  return { allowed: true, reason: "" };
}

/** Movement actions pp.326,348,359,361; Combat Mobility/Mobile Defense pp.172,175. */
export function combatMovementRules(system) {
  const mobility = system.activeFeatNames?.includes("Combat Mobility") === true,
    mobileDefense = system.activeFeatNames?.includes("Mobile Defense") === true;
  const fullArmor = (system.armor?.adjustments ?? []).some(row => row.slot === "body" && row.type === "F");
  const speed = Number.isFinite(system.speed) && system.speed >= 0 ? system.speed : null;
  // Dash, p.192: a Run covers up to Speed × 5 instead of × 4 (full body armor still limits it to × 3).
  const run = fullArmor ? 3 : system.activeFeatNames?.includes("Dash") ? 5 : 4;
  return {
    mobility,
    mobileDefense,
    fullArmor,
    speed,
    standardMoveFeet: speed,
    totalDefenseMoveFeet: speed === null ? null : speed * (mobility ? 2 : 1),
    // Withdraw, p.361: a full action to break away from adjacent opponents, up to twice Speed.
    withdrawFeet: speed === null ? null : speed * 2,
    runMultiplier: run,
    runFeet: speed === null ? null : speed * run,
    maximumRunTurns: mobility ? Math.max(1, system.abilities?.dex?.mod ?? 0) : 0,
    maximumRunTurnDegrees: mobility ? 90 : 0,
    runFlatFooted: !mobileDefense && system.uncannyDodge?.cannotBeFlatFooted !== true
  };
}
export function combatMovementPlan(
  system,
  {
    action = "standardMove",
    distanceFeet,
    costFeet = distanceFeet,
    priorMoveFeet = 0,
    multiplyingTerrain = false,
    statuses = null,
    turnDegrees = [],
    adjacentThreateningOpponent = false,
    withdrawClearsFirstSquare = false,
    withdrawBetweenOpponents = false,
    passesThreateningAdjacency = false,
    stanceDistanceFeet = null,
    stanceCombat = null,
    wireFu = false,
    routeDirection = "ground",
    endsOnStableSurface = true
  } = {}
) {
  if (!["standardMove", "run", "totalDefense", "withdraw", "bonusStep", "proneCrawl"].includes(action))
    throw new Refusal(loc`Choose Standard Move, Bonus 5-ft. step, Run, Total Defense or Withdraw.`);
  if (action === "bonusStep" || action === "proneCrawl") {
    const step = bonusStepPlan(system, {
      distanceFeet,
      costFeet,
      priorMoveFeet,
      multiplyingTerrain,
      statuses
    });
    if (!step.eligible) throw new Refusal(step.reason);
    // Enforce round-scoped stance movement caps (e.g. Side Stance 20 ft.) before granting a free 5-ft. step.
    const stanceDistance = stanceDistanceFeet ?? distanceFeet;
    if (stanceCombat && Number.isFinite(stanceDistance) && stanceDistance > 0) {
      stanceMovementRoutePlan(system, { distanceFeet: stanceDistance, combat: stanceCombat });
    }
    const rules = combatMovementRules(system);
    return {
      ...rules,
      action,
      distanceFeet,
      turnDegrees: [],
      maximumFeet: 5,
      actionCost: "free",
      proneCrawl: step.proneCrawl,
      errorIncrease: 0,
      becomesFlatFooted: false,
      dodgeBonus: 0,
      routeConfirmed: true,
      wireFu: false,
      routeDirection: "ground",
      endsOnStableSurface: true,
      startsFall: false,
      notes: [
        step.proneCrawl
          ? loc`Prone crawl: 5-ft. bonus step while prone; cannot combine with another move action this turn (p.342).`
          : loc`Bonus 5-ft. step: free once per round if you take no other move action and cross no multiplying terrain (pp.323, 325).`
      ]
    };
  }
  if (
    typeof wireFu !== "boolean" ||
    typeof endsOnStableSurface !== "boolean" ||
    !["ground", "air", "vertical"].includes(routeDirection)
  )
    throw new Refusal(loc`Review the route direction and final stable surface.`);
  if (routeDirection !== "ground" && !wireFu)
    throw new Refusal(
      loc`This movement route needs an active Wire Fu campaign quality or a separately adjudicated movement ability.`
    );
  if (
    [adjacentThreateningOpponent, passesThreateningAdjacency, withdrawClearsFirstSquare, withdrawBetweenOpponents].some(
      v => typeof v !== "boolean"
    )
  )
    throw new Refusal(loc`Confirm each movement circumstance.`);
  const block = restraintActionBlock(system) || attributeActionBlock(system, { kind: "skill", ability: "dex" });
  if (block || system.wounds?.value < 0) throw new Refusal(block || loc`This character cannot take a movement action.`);
  const rules = combatMovementRules(system);
  const stanceKey = combatStanceState(system)?.key;
  if (action === "run" && stanceKey === "open") throw new Refusal(loc`Open Stance allows no Run actions (p.189).`);
  if (stanceKey === "rooted" && distanceFeet > 0)
    throw new Refusal(loc`Rooted Stance: you may not leave your current square (p.187).`);
  if (stanceKey === "forward" && distanceFeet > 0)
    throw new Refusal(loc`Forward Stance: move only with Acrobatics/Jump checks or your bonus 5-ft. step (p.187).`);
  if (rules.speed === null || system.conditionSpeedReview)
    throw new Refusal(loc`Resolve the character’s current Speed before checking movement.`);
  if (!Number.isFinite(distanceFeet) || distanceFeet < 0)
    throw new Refusal(loc`Enter a nonnegative counted movement distance in feet.`);
  if (!Array.isArray(turnDegrees) || turnDegrees.some(d => !Number.isFinite(d) || d < 0 || d > 180))
    throw new Refusal(loc`Enter each direction change as an angle from 0 to 180 degrees.`);
  if (adjacentThreateningOpponent && action !== "withdraw" && !(action === "standardMove" && rules.mobility))
    throw new Refusal(
      loc`While adjacent to a threatening opponent, choose Withdraw in the Action list, or a movement exception (p.326). Combat Mobility permits Standard Move away.`
    );
  if (passesThreateningAdjacency)
    throw new Refusal(
      loc`Stop upon entering adjacency with a threatening opponent (p.326); Combat Mobility does not remove this stopping rule.`
    );
  if (action === "withdraw" && system.postureMovement?.withdraw === false)
    throw new Refusal(loc`The current posture or immobility prevents Withdraw.`);
  if (action === "withdraw" && adjacentThreateningOpponent) {
    const firstFeet = withdrawBetweenOpponents ? 10 : 5;
    if (distanceFeet < firstFeet)
      throw new Refusal(
        loc`Withdraw must clear the starting opponents within the first ${firstFeet} ft.; enter at least that distance.`
      );
    if (!withdrawClearsFirstSquare)
      throw new Refusal(
        loc`Confirm that Withdraw leaves no opponent adjacent within the first ${firstFeet} ft. of the route.`
      );
  }
  if (action === "run" && system.canRun !== true)
    throw new Refusal(loc`A condition stops this character from running (see Conditions). Use Standard Move instead.`);
  if (
    (action === "standardMove" || (distanceFeet > 0 && action === "totalDefense")) &&
    system.postureMovement?.standardMove === false
  )
    throw new Refusal(loc`The current posture or immobility prevents Standard Move movement.`);
  const stanceMovement = stanceMovementRoutePlan(system, { combat: stanceCombat, distanceFeet: stanceDistanceFeet });
  if (stanceMovement && distanceFeet > 0 && stanceDistanceFeet <= 0)
    throw new Refusal(loc`A moving route must add a positive distance toward the stance limit.`);
  const maximumFeet =
    action === "run"
      ? rules.runFeet
      : action === "totalDefense"
        ? rules.totalDefenseMoveFeet
        : action === "withdraw"
          ? rules.withdrawFeet
          : rules.standardMoveFeet;
  if (distanceFeet > maximumFeet)
    throw new Refusal(loc`The declared counted distance exceeds this action’s ${maximumFeet} ft. allowance.`);
  const turns = turnDegrees.filter(d => d > 0);
  if (action === "run" && (turns.length > rules.maximumRunTurns || turns.some(d => d > rules.maximumRunTurnDegrees)))
    throw new Refusal(
      loc`Run permits ${rules.maximumRunTurns} ${countNoun(rules.maximumRunTurns, loc`direction change`, loc`direction changes`)}, each at most ${rules.maximumRunTurnDegrees} degrees.`
    );
  return {
    ...rules,
    ...(stanceMovement ? { stanceMovement } : {}),
    action,
    distanceFeet,
    turnDegrees: [...turnDegrees],
    maximumFeet,
    actionCost: action === "standardMove" ? "1 half action" : "1 full action",
    errorIncrease: action === "run" ? 1 : 0,
    becomesFlatFooted: action === "run" && rules.runFlatFooted,
    dodgeBonus: action === "totalDefense" ? 4 : 0,
    routeConfirmed: true,
    wireFu,
    routeDirection,
    endsOnStableSurface,
    startsFall: wireFu && distanceFeet > 0 && !endsOnStableSurface,
    notes: [
      ...(wireFu
        ? [
            loc`Wire Fu: move through the air or up walls, within normal distances and limits. If the move ends with no stable surface, fall from that height (p.408).`
          ]
        : []),
      ...(stanceMovement
        ? [
            loc`Combat stance: ${stanceMovement.priorFeet} ft. already moved +${stanceMovement.distanceFeet} ft. for this route =${stanceMovement.totalFeet} /${stanceMovement.maximumRoundFeet} ft. this round. Record the completed round total after moving.`
          ]
        : []),
      loc`Count every other diagonal square as 10 ft.; include terrain and other movement costs in the declared distance (pp.325–326).`,
      loc`Threatening adjacency excludes bound, flat-footed, helpless, hidden, invisible, stunned, unconscious and dead opponents (p.326).`,
      ...(action === "totalDefense"
        ? [
            loc`Total Defense grants +4 dodge Defense for 1 full round and one Standard Move; Combat Mobility doubles only that movement allowance.`
          ]
        : []),
      ...(action === "run"
        ? [loc`Run is a full action with error range +1; full armor reduces its distance multiplier to 3.`]
        : []),
      ...(action === "withdraw"
        ? [
            loc`Withdraw: a full action, up to twice Speed; your first 5 ft. (10 ft. between two foes) must leave you beside no opponent (p.361).`
          ]
        : []),
      loc`This checks the declared route and action allowance. Move the token, spend the action and resolve its condition/Defense effects at the table.`
    ]
  };
}

const STAND_UP_POSTURES = ["crouched", "prone", "sprawled"];

/**
 * Unified Stand Up plan from crouched, prone or sprawled for both agents and NPCs (pp.353, 356, 360).
 * Standing up costs 1 half action and applies flat-footed, unless the character has Rolling Basics (p.187).
 */
export function standUpPlan(actor) {
  const statuses = actor?.statuses instanceof Set ? actor.statuses : new Set(actor?.statuses ?? []);
  const postureMovement = actor?.system?.postureMovement ?? {};
  const fromPostures = STAND_UP_POSTURES.filter(
    id => statuses.has(id) || postureMovement[id] === true || actor?.system?.conditionContext?.[id] === true
  );
  if (!fromPostures.length) {
    return {
      canStandUp: false,
      fromPostures: [],
      actionCost: null,
      appliesFlatFooted: false,
      featExemption: null,
      reason: loc`Already standing.`
    };
  }
  const hasDerivedActiveFeats = Array.isArray(actor?.system?.activeFeatNames);
  const hasRollingBasics = hasDerivedActiveFeats
    ? actor.system.activeFeatNames.includes("Rolling Basics")
    : [...(actor?.items ?? [])].some(
        item =>
          item?.type === "feat" && (item.flags?.spycraft2?.ruleName ?? item.ruleName ?? item.name) === "Rolling Basics"
      );
  return {
    canStandUp: true,
    fromPostures,
    actionCost: hasRollingBasics ? "free" : "half",
    appliesFlatFooted: !hasRollingBasics,
    featExemption: hasRollingBasics ? "Rolling Basics" : null,
    reason: ""
  };
}
