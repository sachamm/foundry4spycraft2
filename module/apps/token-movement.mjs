/** Native v14 movement: tactical Spycraft 2.0 movement modes, free 5-ft. step, enemy adjacency & terrain costs. */
import { actionBudget, setActionsUsed } from "../rules/action-budget.mjs";
import {
  bonusStepPlan,
  canConvertBonusStepToPaidMove,
  combatMovementPlan,
  combatMovementRules,
  INCAPACITATED_OCCUPANT_CONDITIONS,
  isThreateningOpponent,
  occupiedSquareLegality
} from "../rules/combat-movement.mjs";
import { adjacent, normalizeDiagonalRule, tokenBox } from "../rules/map.mjs";
import { stanceMovementState } from "../rules/stance-movement.mjs";
import { replacementEntry } from "../rules/record-patch.mjs";
import { totalDefensePlan, totalDefenseState } from "../rules/total-defense.mjs";
import { restraintSourceSnapshot } from "../rules/restraints.mjs";
import { actorOutOfFight } from "../rules/condition-context.mjs";
import { setConditionStatus } from "../rules/condition-status.mjs";
import { queueResources } from "../services/transactions.mjs";
import { primaryWriterFor } from "../writers.mjs";
import { halfActionsLeft } from "./gc/combat.mjs";
import { refuse, Refusal } from "../error-notices.mjs";
import { countNoun, loc } from "../i18n.mjs";
import { interceptMovement } from "./movement-interceptors.mjs";
import { effectiveTerrainStepCost, getCachedPointEnvironment, regionContainsPoint } from "../data/region-tactical.mjs";

export const FREE_MOVEMENT = "spycraftFree";
export const STANDARD_MOVE_ACTION = "spycraftStandard";
export const BONUS_STEP_ACTION = "spycraftBonusStep";
export const PRONE_CRAWL_ACTION = "spycraftProneCrawl";
export const RUN_ACTION = "spycraftRun";
export const WITHDRAW_ACTION = "spycraftWithdraw";
export const TOTAL_DEFENSE_ACTION = "spycraftTotalDefense";

const EPSILON = 1e-7;
const positive = value => Number.isFinite(value) && value > 0;
const moves = feet => Math.ceil(Math.max(0, feet - EPSILON));
const MOVEMENT_ACTION_MAP = Object.freeze({
  walk: "standardMove",
  [STANDARD_MOVE_ACTION]: "standardMove",
  [BONUS_STEP_ACTION]: "bonusStep",
  [PRONE_CRAWL_ACTION]: "proneCrawl",
  [RUN_ACTION]: "run",
  [WITHDRAW_ACTION]: "withdraw",
  [TOTAL_DEFENSE_ACTION]: "totalDefense",
  [FREE_MOVEMENT]: "free"
});

function routeActionOf(movement) {
  const points = movement?.passed?.waypoints ?? [];
  const lastExplicit = [...points].reverse().find(point => point?.action && point.action !== FREE_MOVEMENT);
  const raw = lastExplicit?.action ?? movement?.action ?? "walk";
  if (points.length && points.every(point => point.action === FREE_MOVEMENT || !positive(point.cost))) return "free";
  return MOVEMENT_ACTION_MAP[raw] ?? "standardMove";
}

function physicalFeetOf(movement) {
  if (!["dragging", "keyboard"].includes(movement?.method)) return 0;
  const dist = Number(movement?.passed?.distance);
  if (Number.isFinite(dist) && dist > 0) return dist;
  return measuredFeet(movement);
}

function waypointBox(token, point, grid) {
  const doc = token?.document ?? token;
  const x = Number.isFinite(point?.x) ? point.x : (doc?.x ?? 0);
  const y = Number.isFinite(point?.y) ? point.y : (doc?.y ?? 0);
  const elevation = Number.isFinite(point?.elevation) ? point.elevation : (doc?.elevation ?? 0);
  return tokenBox({ x, y, width: doc?.width ?? 1, height: doc?.height ?? 1, elevation }, grid);
}

function routeTurnGeometry(originPoint, points, initialHeading = null) {
  const turns = [];
  let prev = originPoint;
  let prevHeading = Number.isFinite(initialHeading) ? initialHeading : null;
  for (const pt of points) {
    const dx = (pt?.x ?? prev?.x ?? 0) - (prev?.x ?? 0);
    const dy = (pt?.y ?? prev?.y ?? 0) - (prev?.y ?? 0);
    if (Math.hypot(dx, dy) > EPSILON) {
      const heading = (Math.atan2(dy, dx) * 180) / Math.PI;
      if (prevHeading !== null) {
        let diff = Math.abs(heading - prevHeading) % 360;
        if (diff > 180) diff = 360 - diff;
        if (diff > 1) turns.push(Math.round(diff));
      }
      prevHeading = heading;
    }
    prev = pt;
  }
  return { turns, lastHeading: prevHeading };
}

function liveGrapplerIds(actor, placeables = []) {
  const ids = new Set();
  const addFrom = sourceActor => {
    try {
      const snap = sourceActor ? restraintSourceSnapshot(sourceActor) : null;
      for (const entry of snap?.sources ?? []) {
        if (entry?.grapplerId) ids.add(entry.grapplerId);
        if (entry?.actorUuid) {
          for (const token of placeables) {
            if (token?.actor?.uuid === entry.actorUuid) ids.add(token.document?.id ?? token.id);
          }
        }
      }
    } catch {
      /* actor lacks restraint data */
    }
  };
  addFrom(actor);
  for (const token of placeables) {
    const statuses = token?.actor?.statuses;
    if (statuses?.has?.("held") || statuses?.has?.("pinned")) {
      ids.add(token.document?.id ?? token.id);
      addFrom(token.actor);
    }
  }
  return ids;
}

function boxesOverlap(a, b) {
  return (
    a.x < b.x + b.width - EPSILON &&
    b.x < a.x + a.width - EPSILON &&
    a.y < b.y + b.height - EPSILON &&
    b.y < a.y + a.height - EPSILON &&
    Math.abs((a.elevation ?? 0) - (b.elevation ?? 0)) < 5
  );
}

function wallBlocksBetween(boxA, boxB, grid) {
  const backend = globalThis.CONFIG?.Canvas?.polygonBackends?.move;
  if (!backend?.testCollision || !(grid?.size > 0) || !(grid?.distance > 0)) return false;
  const scale = grid.size / grid.distance;
  const p1 = { x: (boxA.x + boxA.width / 2) * scale, y: (boxA.y + boxA.height / 2) * scale };
  const p2 = { x: (boxB.x + boxB.width / 2) * scale, y: (boxB.y + boxB.height / 2) * scale };
  try {
    return backend.testCollision(p1, p2, { type: "move", mode: "any" }) === true;
  } catch {
    return false;
  }
}

/**
 * Inspect a movement route against the live scene for enemy adjacency (p.326), wall blocking, grappler exemption,
 * Decision D ruling 4 (Bull Rush / Grapple target exemption), first mandatory stop, and occupied-square legality.
 * Safe when no canvas is active.
 */
export function inspectRouteAdjacency(
  token,
  movement,
  {
    bullRushTargetId = null,
    grappleTargetId = null,
    grapplerIds = null,
    withdrawRemainingFeet = null,
    withdrawStartThreatIds = null
  } = {}
) {
  const empty = {
    adjacentThreateningOpponent: false,
    startingThreatCount: 0,
    startingThreatIds: [],
    passesThreateningAdjacency: false,
    withdrawClearsFirstSquare: true,
    withdrawBetweenOpponents: false,
    withdrawCoveredFeet: 0,
    withdrawClearFeet: 5,
    withdrawCheckpointClear: true,
    endThreatCount: 0,
    occupiedError: ""
  };
  const placeables = globalThis.canvas?.ready ? (globalThis.canvas?.tokens?.placeables ?? []) : [];
  const grid = {
    size: Number(globalThis.canvas?.grid?.size) || 100,
    distance: Number(globalThis.canvas?.grid?.distance ?? globalThis.canvas?.scene?.grid?.distance) || 5
  };
  if (!placeables.length || !token) return empty;
  const moverDoc = token.document ?? token;
  const moverId = moverDoc.id ?? token.id;
  const moverInfo = {
    id: moverId,
    disposition: moverDoc.disposition ?? 0,
    actor: token.actor
  };
  const isGM = globalThis.game?.user?.isGM === true;
  const others = placeables.filter(other => {
    const oDoc = other?.document ?? other;
    if (!oDoc || (oDoc.id ?? other.id) === moverId) return false;
    if (!isGM && (oDoc.hidden || other.visible === false)) return false;
    return true;
  });
  if (!others.length) return empty;

  const waypoints = movement?.passed?.waypoints ?? [];
  const hasExplicitOrigin =
    movement?.origin && Number.isFinite(movement.origin.x) && Number.isFinite(movement.origin.y);
  const originPoint = hasExplicitOrigin
    ? movement.origin
    : (waypoints[0] ?? {
        x: moverDoc.x ?? 0,
        y: moverDoc.y ?? 0,
        elevation: moverDoc.elevation ?? 0
      });
  const rawRoutePoints = hasExplicitOrigin
    ? waypoints.filter(
        (pt, idx) => !(idx === 0 && pt?.x === originPoint.x && pt?.y === originPoint.y && (pt?.cost ?? 0) === 0)
      )
    : waypoints.length > 1
      ? waypoints.slice(1)
      : [];
  // Enumerate every traversed grid square along each waypoint segment so straight two-point drags cannot skip over
  // intermediate occupied squares or threatening opponent adjacency (p.326).
  const routePoints = [];
  let segStart = originPoint;
  for (const pt of rawRoutePoints) {
    const startX = Number(segStart?.x ?? 0),
      startY = Number(segStart?.y ?? 0),
      startEl = Number(segStart?.elevation ?? 0);
    const endX = Number(pt?.x ?? startX),
      endY = Number(pt?.y ?? startY),
      endEl = Number(pt?.elevation ?? startEl);
    const dx = endX - startX,
      dy = endY - startY;
    const steps = Math.max(1, Math.round(Math.max(Math.abs(dx), Math.abs(dy)) / grid.size));
    const segCost = Math.max(0, pt?.cost ?? pt?.distance ?? steps * grid.distance);
    for (let step = 1; step <= steps; step++) {
      const ratio = step / steps;
      const sampleX = step === steps ? endX : Math.round((startX + dx * ratio) / grid.size) * grid.size;
      const sampleY = step === steps ? endY : Math.round((startY + dy * ratio) / grid.size) * grid.size;
      const sampleEl = startEl + (endEl - startEl) * ratio;
      const prevSample = routePoints.at(-1);
      if (
        step < steps &&
        prevSample &&
        Math.abs(prevSample.x - sampleX) < EPSILON &&
        Math.abs(prevSample.y - sampleY) < EPSILON
      )
        continue;
      routePoints.push({
        x: sampleX,
        y: sampleY,
        elevation: sampleEl,
        cost: segCost / steps,
        distance: (pt?.distance ?? segCost) / steps
      });
    }
    segStart = pt;
  }
  const originBox = waypointBox(token, originPoint, grid);

  const derivedGrapplers = liveGrapplerIds(token.actor, others);
  if (grapplerIds) {
    for (const id of grapplerIds) derivedGrapplers.add(id);
  }
  const threateningAt = box =>
    others.filter(other => {
      const oDoc = other.document ?? other;
      const oBox = waypointBox(other, oDoc, grid);
      if (!adjacent(box, oBox)) return false;
      const wallBlocked = wallBlocksBetween(box, oBox, grid);
      return isThreateningOpponent(
        moverInfo,
        {
          id: oDoc.id ?? other.id,
          disposition: oDoc.disposition ?? 0,
          hidden: oDoc.hidden === true,
          defeated: other.combatant?.isDefeated === true,
          statuses: other.actor?.statuses,
          actor: other.actor
        },
        { grapplerIds: derivedGrapplers, bullRushTargetId, grappleTargetId, wallBlocked }
      );
    });

  const startingThreats = threateningAt(originBox);
  const startingThreatIds = new Set(startingThreats.map(t => t.document?.id ?? t.id));
  const adjacentThreateningOpponent = startingThreats.length > 0;
  const withdrawBetweenOpponents = startingThreats.length >= 2;
  let withdrawClearsFirstSquare = true;
  let withdrawCoveredFeet = 0;
  let withdrawClearFeet = withdrawBetweenOpponents ? 10 : 5;
  if (adjacentThreateningOpponent && routePoints.length) {
    let checkPoint = routePoints[0];
    for (const pt of routePoints) {
      // Accumulate physical squares (not multiplying terrain cost) when testing Withdraw's 5/10-ft. clearance.
      withdrawCoveredFeet += Math.max(0, pt.distance ?? grid.distance);
      checkPoint = pt;
      if (withdrawCoveredFeet >= withdrawClearFeet - EPSILON) break;
    }
    withdrawClearsFirstSquare = threateningAt(waypointBox(token, checkPoint, grid)).length === 0;
  }
  let withdrawCheckpointClear = true;
  if (Number.isFinite(withdrawRemainingFeet) && withdrawRemainingFeet > 0 && routePoints.length) {
    let acc = 0;
    let cp = routePoints[0];
    for (const pt of routePoints) {
      acc += Math.max(0, pt.distance ?? grid.distance);
      cp = pt;
      if (acc >= withdrawRemainingFeet - EPSILON) break;
    }
    const threatsAtCp = threateningAt(waypointBox(token, cp, grid));
    if (Array.isArray(withdrawStartThreatIds) && withdrawStartThreatIds.length) {
      const startSet = new Set(withdrawStartThreatIds);
      withdrawCheckpointClear = !threatsAtCp.some(t => startSet.has(t.document?.id ?? t.id));
    } else {
      withdrawCheckpointClear = threatsAtCp.length === 0;
    }
  }
  const endThreats = routePoints.length ? threateningAt(waypointBox(token, routePoints.at(-1), grid)) : startingThreats;

  let passesThreateningAdjacency = false;
  let clearedInitialThreats = !adjacentThreateningOpponent;
  let occupiedError = "";
  for (let i = 0; i < routePoints.length; i++) {
    const pt = routePoints[i];
    const box = waypointBox(token, pt, grid);
    const isLast = i === routePoints.length - 1;
    // Check occupied-square legality (p.326).
    for (const other of others) {
      const oDoc = other.document ?? other;
      const oBox = waypointBox(other, oDoc, grid);
      if (!boxesOverlap(box, oBox)) continue;
      const oId = oDoc.id ?? other.id;
      const moverSide = moverInfo.disposition ?? 0,
        otherSide = oDoc.disposition ?? 0;
      // Ignore SECRET (-2) and non-combatant dispositions so secret tokens never block or leak presence.
      if (![-1, 0, 1].includes(moverSide) || ![-1, 0, 1].includes(otherSide)) continue;
      const relation = moverSide * otherSide < 0 ? "opponent" : "ally";
      const statuses = other.actor?.statuses;
      const incapacitated =
        other.combatant?.isDefeated === true ||
        INCAPACITATED_OCCUPANT_CONDITIONS.some(cond => statuses?.has?.(cond) || statuses?.includes?.(cond));
      const checkOcc = occupiedSquareLegality({
        occupantRelation: relation,
        occupantIncapacitated: incapacitated,
        endingInSquare: isLast,
        bullRushOrGrappleTarget: !!oId && (oId === bullRushTargetId || oId === grappleTargetId)
      });
      if (!checkOcc.legal) {
        occupiedError = checkOcc.reason;
        break;
      }
    }
    if (occupiedError) break;
    // First mandatory stop (p.326): enforce stopping when entering adjacency to any new threatening opponent, or any
    // threatening opponent after initial starting adjacency has been cleared (e.g. Withdraw past foe A into foe B).
    const midThreats = threateningAt(box);
    if (!clearedInitialThreats) {
      const enteredNewThreat = midThreats.some(t => !startingThreatIds.has(t.document?.id ?? t.id));
      if (!isLast && enteredNewThreat) {
        passesThreateningAdjacency = true;
        break;
      }
      if (!midThreats.some(t => startingThreatIds.has(t.document?.id ?? t.id))) clearedInitialThreats = true;
    } else if (!isLast && midThreats.length > 0) {
      passesThreateningAdjacency = true;
      break;
    }
  }

  return {
    adjacentThreateningOpponent,
    startingThreatCount: startingThreats.length,
    startingThreatIds: [...startingThreatIds],
    passesThreateningAdjacency,
    withdrawClearsFirstSquare,
    withdrawBetweenOpponents,
    withdrawCoveredFeet,
    withdrawClearFeet,
    withdrawCheckpointClear,
    endThreatCount: endThreats.length,
    occupiedError
  };
}
const stanceClock = c => ({
  id: c.combat.id,
  started: true,
  round: c.combat.round,
  turn: c.combat.turn,
  combatantId: c.own.id,
  ownTurnIndex: c.combat.turns?.findIndex(row => row.id === c.own.id) ?? 0
});
function context(token) {
  const actor = token?.actor,
    combat = actor?.participatingCombat;
  if (!combat?.started) return null;
  const own =
    combat.combatants?.find(c => c.tokenId === token.id) ?? combat.combatants?.find(c => c.actor?.uuid === actor.uuid);
  if (!own) return null;
  return { actor, combat, own, key: `${combat.round}:${combat.turn}`, onTurn: combat.combatant?.id === own.id };
}
export function tokenMovementState(token) {
  const c = context(token);
  if (!c)
    return {
      feet: 0,
      receipts: {},
      physicalReceipts: {},
      bonusStepUsed: false,
      bonusStepActionsSnapshot: 0,
      mode: null,
      modeFeet: 0,
      actionDiagonals: 0,
      speed: combatMovementRules(token?.actor?.system ?? {}).speed
    };
  const saved = c.own.flags?.spycraft2?.movement;
  return {
    ...(saved?.key === c.key
      ? { mode: null, modeFeet: 0, physicalReceipts: {}, ...saved }
      : {
          key: c.key,
          feet: 0,
          receipts: {},
          physicalReceipts: {},
          bonusStepUsed: false,
          bonusStepActionsSnapshot: 0,
          mode: null,
          modeFeet: 0,
          actionDiagonals: 0
        }),
    speed: combatMovementRules(c.actor.system).speed
  };
}

/** Whether a planned or dragged 5-ft. movement qualifies as a free bonus 5-ft. step (once per round, no other move). */
function qualifiesAsFreeBonusStep(c, state, { routeAction, costFeet, physicalFeet }) {
  if (!c?.onTurn) return false;
  if (routeAction === "run" || routeAction === "withdraw" || routeAction === "totalDefense") return false;
  // Once any movement has been taken this turn (free or paid), no second free bonus step is permitted (pp.323, 325).
  if (state.feet > EPSILON || state.bonusStepUsed || state.mode) return false;
  const check = bonusStepPlan(c.actor.system, {
    distanceFeet: physicalFeet,
    costFeet,
    priorMoveFeet: state.feet,
    multiplyingTerrain: costFeet > physicalFeet + EPSILON,
    statuses: c.actor.statuses
  });
  return check.eligible;
}
/**
 * Compute per-step grid distances along a segment preserving 5/10 alternating diagonal parity.
 * Returns `{ stepDistances, nextDiagonals }`.
 */
function segmentStepDistances(dx, dy, steps, { gridSize, square, diagonal, priorDiagonals = 0, totalDistance = 0 }) {
  const dxSteps = Math.round(Math.abs(dx) / gridSize);
  const dySteps = Math.round(Math.abs(dy) / gridSize);
  const diagSteps = Math.min(dxSteps, dySteps);
  if (steps <= 1 || diagonal !== "alternating" || diagSteps === 0) {
    return {
      stepDistances: Array.from({ length: steps }, () => totalDistance / steps),
      nextDiagonals: priorDiagonals + diagSteps
    };
  }
  let diagCount = priorDiagonals;
  const raw = [];
  for (let step = 1; step <= steps; step++) {
    const isDiag = step <= diagSteps;
    if (isDiag) {
      diagCount += 1;
      raw.push(diagCount % 2 === 0 ? square * 2 : square);
    } else {
      raw.push(square);
    }
  }
  const rawSum = raw.reduce((a, b) => a + b, 0);
  if (rawSum > EPSILON && Math.abs(rawSum - totalDistance) > EPSILON) {
    const scale = totalDistance / rawSum;
    return { stepDistances: raw.map(d => d * scale), nextDiagonals: diagCount };
  }
  return { stepDistances: raw, nextDiagonals: diagCount };
}

/**
 * Compute a movement waypoint's effective terrain cost, stepping across every traversed square from `fromPoint` to
 * `point` (preserving alternating 5/10 diagonal distances and unsnapped offsets), applying tactical Scene Region
 * terrain multipliers **once** (inspecting all overlapping regions for native `modifyMovementCost` behaviors),
 * preserving discounted/zero-cost native movement when no tactical multiplier applies, and using public visible
 * terrain (`viewerIsGM: false`) consistently across player validation and GM recording.
 */
export function waypointTerrainCost(token, point, { fromPoint = null, grid = null, priorDiagonals = 0 } = {}) {
  if (!point || point.action === FREE_MOVEMENT) return 0;
  const hasNative = point.cost !== null && point.cost !== undefined && Number.isFinite(Number(point.cost));
  const nativeCost = hasNative ? Math.max(0, Number(point.cost)) : 0;
  const distance = Number.isFinite(Number(point.distance)) ? Math.max(0, Number(point.distance)) : nativeCost;
  const baseCost = hasNative ? nativeCost : distance;
  const scene = globalThis.canvas?.scene;
  const regions = scene?.regions ? [...scene.regions] : [];
  if (!token || !regions.length || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    return baseCost;
  }
  const gridSize = Number(grid?.size ?? globalThis.canvas?.grid?.size) || 100;
  const square = Number(grid?.distance ?? globalThis.canvas?.grid?.distance ?? scene?.grid?.distance) || 5;
  const diagonal = normalizeDiagonalRule(
    grid?.diagonals ?? globalThis.canvas?.grid?.diagonals ?? scene?.grid?.diagonals
  );
  const doc = token.document ?? token;
  const widthPx = (Number(doc.width) || 1) * gridSize;
  const heightPx = (Number(doc.height) || 1) * gridSize;
  const levelId = point.level ?? doc.level ?? doc.flags?.spycraft2?.level ?? null;

  const sampleAt = (x, y, elevation) => {
    const pointPx = { x: x + widthPx / 2, y: y + heightPx / 2 };
    const env = getCachedPointEnvironment({
      scene,
      regions,
      pointPx,
      gridSize,
      elevation,
      levelId,
      viewerIsGM: false
    });
    const mult = Math.max(1, Number(env.terrainMultiplier) || 1);
    // Check ALL applicable regions at this point (including separate Region documents that only hold Foundry's
    // native `modifyMovementCost` behavior) so overlapping native + tactical regions combine accurately per step.
    let hasNativeCostBehavior = false;
    let explicitNativeMult = 0;
    const actionKey = point.action || "walk";
    for (const reg of regions) {
      if (!regionContainsPoint(reg, pointPx, { elevation, levelId })) continue;
      for (const b of reg?.behaviors ?? []) {
        if (b?.disabled || b?.type !== "modifyMovementCost") continue;
        hasNativeCostBehavior = true;
        const m = Number(b.system?.difficulties?.[actionKey] ?? b.system?.difficulty ?? b.system?.multiplier);
        if (Number.isFinite(m) && m > explicitNativeMult) explicitNativeMult = m;
      }
    }
    return { mult, hasNativeCostBehavior, explicitNativeMult };
  };

  const endEl = Number.isFinite(point.elevation) ? point.elevation : Number(doc.elevation) || 0;
  if (fromPoint && Number.isFinite(fromPoint.x) && Number.isFinite(fromPoint.y)) {
    const startX = Number(fromPoint.x);
    const startY = Number(fromPoint.y);
    const startEl = Number.isFinite(fromPoint.elevation) ? fromPoint.elevation : endEl;
    const dx = point.x - startX;
    const dy = point.y - startY;
    const dElSteps = Math.round(Math.abs(endEl - startEl) / square);
    const steps = Math.max(1, Math.round(Math.max(Math.abs(dx), Math.abs(dy)) / gridSize), dElSteps);
    const { stepDistances } = segmentStepDistances(dx, dy, steps, {
      gridSize,
      square,
      diagonal,
      priorDiagonals,
      totalDistance: distance
    });
    const stepNativeCosts = Array.isArray(point.stepCosts) && point.stepCosts.length === steps ? point.stepCosts : null;
    const samples = [];
    let maxMult = 1;
    let nativeBehaviorDistance = 0;
    let ordinaryStepsDistance = 0;
    for (let step = 1; step <= steps; step++) {
      const ratio = step / steps;
      // Preserve actual segment coordinates (including unsnapped offsets) instead of snapping to grid multiples.
      const sx = startX + dx * ratio;
      const sy = startY + dy * ratio;
      const sel = startEl + (endEl - startEl) * ratio;
      const stepDistance = stepDistances[step - 1];
      const sample = sampleAt(sx, sy, sel);
      if (sample.mult > maxMult) maxMult = sample.mult;
      if (sample.hasNativeCostBehavior) nativeBehaviorDistance += stepDistance;
      if (sample.mult <= 1 + EPSILON) ordinaryStepsDistance += stepDistance;
      samples.push({ stepDistance, ...sample });
    }
    if (stepNativeCosts) {
      return samples.reduce(
        (sum, s, i) =>
          sum +
          effectiveTerrainStepCost({
            distance: s.stepDistance,
            nativeCost: stepNativeCosts[i],
            regionMultiplier: s.mult
          }),
        0
      );
    }
    if (maxMult <= 1 + EPSILON) return baseCost;
    // Combine native and tactical costs per traversed step before summing (preserving both surcharges and discounts).
    const nativeDelta = hasNative ? nativeCost - distance : 0;
    const hasExplicitAll =
      nativeBehaviorDistance > EPSILON && samples.every(s => !s.hasNativeCostBehavior || s.explicitNativeMult > 0);
    let combinedTotal = 0;
    for (const s of samples) {
      let stepNative = s.stepDistance;
      if (nativeDelta > EPSILON) {
        if (nativeBehaviorDistance > EPSILON) {
          if (s.hasNativeCostBehavior) {
            const nMult = hasExplicitAll ? Math.max(1, s.explicitNativeMult) : 1 + nativeDelta / nativeBehaviorDistance;
            stepNative = s.stepDistance * nMult;
          }
        } else if (ordinaryStepsDistance > EPSILON) {
          if (s.mult <= 1 + EPSILON) {
            stepNative = s.stepDistance * (1 + nativeDelta / ordinaryStepsDistance);
          }
        } else if (distance > EPSILON) {
          stepNative = s.stepDistance * (nativeCost / distance);
        }
      } else if (nativeDelta < -EPSILON) {
        if (ordinaryStepsDistance > EPSILON) {
          if (s.mult <= 1 + EPSILON) {
            stepNative = Math.max(0, s.stepDistance + nativeDelta * (s.stepDistance / ordinaryStepsDistance));
          }
        } else if (distance > EPSILON) {
          stepNative = s.stepDistance * (nativeCost / distance);
        }
      }
      combinedTotal += s.mult <= 1 + EPSILON ? stepNative : Math.max(stepNative, s.stepDistance * s.mult);
    }
    return Math.max(baseCost, combinedTotal);
  }

  const { mult } = sampleAt(point.x, point.y, endEl);
  return effectiveTerrainStepCost({
    distance,
    nativeCost: hasNative ? nativeCost : null,
    regionMultiplier: mult
  });
}

function measuredFeet(movement, token = null) {
  // Scripted effects, position editing and core Undo are not declarations of Standard Move.
  if (!["dragging", "keyboard"].includes(movement.method)) return 0;
  const points = movement.passed?.waypoints ?? [];
  if (!points.length) return movement.passed?.cost ?? 0;
  const gridSize = Number(globalThis.canvas?.grid?.size) || 100;
  let prev =
    movement?.origin && Number.isFinite(movement.origin.x) && Number.isFinite(movement.origin.y)
      ? movement.origin
      : null;
  let priorDiagonals = 0;
  let sum = 0;
  for (const point of points) {
    if (point.action !== FREE_MOVEMENT) {
      sum += waypointTerrainCost(token, point, { fromPoint: prev, priorDiagonals });
      if (prev && Number.isFinite(point?.x) && Number.isFinite(point?.y)) {
        const dxSteps = Math.round(Math.abs(point.x - prev.x) / gridSize);
        const dySteps = Math.round(Math.abs(point.y - prev.y) / gridSize);
        priorDiagonals += Math.min(dxSteps, dySteps);
      }
    }
    if (Number.isFinite(point?.x) && Number.isFinite(point?.y)) prev = point;
  }
  return sum;
}
function readyAvailable(c, state) {
  const ready = c.own.flags?.spycraft2?.readiedTriggered;
  return (
    ready &&
    !ready.lapsed &&
    ready.round === c.combat.round &&
    ready.turn === c.combat.turn &&
    (!ready.used || state.ready === true)
  );
}
/** Initiator-only synchronous hook: cancelled/blocked movement never spends an action. */
export function preTokenMovement(token, movement) {
  // A drag another feature handles (a grapple movement on its highlighted squares) never reaches Standard Move.
  if (interceptMovement(token, movement) === false) return false;
  const c = context(token),
    feet = measuredFeet(movement, token);
  if (!c || !positive(feet)) return;
  const routeAction = routeActionOf(movement);
  if (routeAction === "free") return;
  try {
    const state = tokenMovementState(token),
      ready = !c.onTurn && readyAvailable(c, state),
      physicalFeet = physicalFeetOf(movement);
    if (!globalThis.game?.users?.activeGM && !c.own.isOwner)
      throw new Refusal(loc`No GC is online to record this movement. Reconnect a GC, then move again.`);
    if (!c.onTurn && !ready)
      throw new Refusal(
        loc`Move on your own turn, or wait for the GC to trigger a readied action. Choose Free / forced for movement that spends no action.`
      );
    if (actorOutOfFight(c.actor) || c.own.isDefeated)
      throw new Refusal(
        loc`This character cannot take a movement action. Choose Free / forced for a forced reposition.`
      );
    if (!positive(state.speed)) throw new Refusal(loc`Resolve the character’s current Speed before moving.`);

    const mapCheck = inspectRouteAdjacency(token, movement, {
      bullRushTargetId: movement?.spycraftBullRushTargetId ?? null,
      grappleTargetId: movement?.spycraftGrappleTargetId ?? null,
      withdrawRemainingFeet:
        state.mode === "withdraw" && state.withdrawPendingClear
          ? Math.max(0, 10 - (state.withdrawPhysicalFeet ?? 0))
          : null,
      withdrawStartThreatIds:
        state.mode === "withdraw" && state.withdrawPendingClear ? (state.withdrawStartThreatIds ?? null) : null
    });
    if (mapCheck.occupiedError) throw new Refusal(mapCheck.occupiedError);

    const actions = actionBudget(c.own.flags?.spycraft2?.actions, { round: c.combat.round });
    const explicitBonusStep = routeAction === "bonusStep" || routeAction === "proneCrawl";
    if (!c.onTurn && explicitBonusStep) {
      throw new Refusal(loc`Bonus 5-ft. step and Prone crawl are only available on your own turn.`);
    }
    const useFreeStep = qualifiesAsFreeBonusStep(c, state, {
      routeAction,
      costFeet: feet,
      physicalFeet
    });

    // If the user explicitly selected Bonus 5-ft. step / Prone crawl, enforce its eligibility rather than silently
    // falling through to a paid Standard Move when already used or ineligible.
    if (useFreeStep || explicitBonusStep) {
      combatMovementPlan(c.actor.system, {
        action: routeAction === "proneCrawl" || c.actor.statuses?.has?.("prone") ? "proneCrawl" : "bonusStep",
        distanceFeet: physicalFeet,
        costFeet: feet,
        priorMoveFeet: state.bonusStepUsed ? Math.max(5, state.feet) : state.feet,
        multiplyingTerrain: feet > physicalFeet + EPSILON,
        statuses: c.actor.statuses,
        stanceDistanceFeet: movement.passed?.distance ?? physicalFeet,
        stanceCombat: stanceClock(c)
      });
      movement.showRuler = true;
      return;
    }

    const fullModes = ["run", "withdraw", "totalDefense"];
    if (ready && fullModes.includes(routeAction)) {
      throw new Refusal(
        loc`A triggered readied action supplies one half action and cannot be used for Run, Withdraw or Total Defense.`
      );
    }
    const points = movement?.passed?.waypoints ?? [];
    const lastExplicitRaw = [...points]
      .reverse()
      .find(point => point?.action && point.action !== FREE_MOVEMENT)?.action;
    const explicitStandardMove = lastExplicitRaw === STANDARD_MOVE_ACTION;
    // Once a full-action movement mode (Run / Withdraw / Total Defense) is active this turn, plain drags continue
    // within that mode's cap instead of sneaking free Standard Move distance; switching to a different mode is refused.
    if (state.mode && fullModes.includes(state.mode)) {
      if (explicitStandardMove || (fullModes.includes(routeAction) && routeAction !== state.mode)) {
        throw new Refusal(loc`A full-action movement mode is already active this turn. Continue that mode or undo it.`);
      }
    }
    const planAction =
      state.mode && fullModes.includes(state.mode) && routeAction === "standardMove"
        ? state.mode
        : fullModes.includes(routeAction)
          ? routeAction
          : "standardMove";
    const continuingFullMode = fullModes.includes(planAction) && state.mode === planAction;
    if (continuingFullMode && state.modeStoppedAtThreat) {
      throw new Refusal(
        loc`This movement already stopped upon entering adjacency with a threatening opponent (p.326).`
      );
    }
    if (fullModes.includes(planAction) && !continuingFullMode && !state.bonusStepUsed && state.feet > EPSILON) {
      throw new Refusal(
        loc`You already took a paid movement this turn and cannot start a full-action movement mode afterward.`
      );
    }

    // Converting an earlier free 5-ft. bonus step into a paid move requires no intervening non-movement action AND
    // must validate the combined route including whether the bonus step started adjacent to a threatening enemy.
    let priorPaidFeet = state.feet;
    let combinedAdjacentThreat = mapCheck.adjacentThreateningOpponent;
    let combinedPassesThreat = mapCheck.passesThreateningAdjacency;
    let combinedWithdrawClears = mapCheck.withdrawClearsFirstSquare;
    let combinedWithdrawBetween = mapCheck.withdrawBetweenOpponents;
    let combinedWithdrawCoveredFeet = mapCheck.withdrawCoveredFeet ?? physicalFeet;
    if (state.bonusStepUsed) {
      const intervening = actions.used > (state.bonusStepActionsSnapshot ?? 0);
      const neededAfterConvert = fullModes.includes(planAction) ? 2 : moves((state.feet + feet) / state.speed);
      const convert = canConvertBonusStepToPaidMove({
        bonusStepUsed: true,
        interveningAction: intervening,
        remainingHalfActions: halfActionsLeft(c.own),
        neededHalfActions: neededAfterConvert,
        postureAllowsStandardMove: c.actor.system?.postureMovement?.standardMove !== false
      });
      if (!convert.allowed) throw new Refusal(convert.reason);
      if (state.bonusStepStartedAdjacent) combinedAdjacentThreat = true;
      if (state.bonusStepOrigin) {
        const combinedMovement = {
          ...movement,
          origin: state.bonusStepOrigin,
          passed: {
            ...(movement.passed ?? {}),
            waypoints: [
              ...(state.bonusStepFirstPoint ? [state.bonusStepFirstPoint] : []),
              ...(movement.passed?.waypoints ?? [])
            ]
          }
        };
        const combinedCheck = inspectRouteAdjacency(token, combinedMovement, {
          bullRushTargetId: movement?.spycraftBullRushTargetId ?? null,
          grappleTargetId: movement?.spycraftGrappleTargetId ?? null
        });
        if (combinedCheck.occupiedError) throw new Refusal(combinedCheck.occupiedError);
        combinedAdjacentThreat = combinedAdjacentThreat || combinedCheck.adjacentThreateningOpponent;
        combinedPassesThreat = combinedPassesThreat || combinedCheck.passesThreateningAdjacency;
        combinedWithdrawClears = combinedCheck.withdrawClearsFirstSquare;
        combinedWithdrawBetween = combinedCheck.withdrawBetweenOpponents;
        combinedWithdrawCoveredFeet = combinedCheck.withdrawCoveredFeet ?? 5 + physicalFeet;
      } else {
        combinedWithdrawCoveredFeet = 5 + physicalFeet;
      }
      priorPaidFeet = 0;
    }

    const cumulativeModeFeet = continuingFullMode
      ? (state.modeFeet ?? 0) + feet
      : state.bonusStepUsed
        ? state.feet + feet
        : feet;
    const planDistance = planAction === "standardMove" ? Math.min(cumulativeModeFeet, state.speed) : cumulativeModeFeet;
    const useBonusRunRoute =
      planAction === "run" &&
      !continuingFullMode &&
      state.bonusStepUsed &&
      state.bonusStepOrigin &&
      state.bonusStepFirstPoint;
    const runOrigin = useBonusRunRoute
      ? state.bonusStepOrigin
      : movement?.origin && Number.isFinite(movement.origin.x) && Number.isFinite(movement.origin.y)
        ? movement.origin
        : (points[0] ?? { x: token.document?.x ?? 0, y: token.document?.y ?? 0 });
    const runRoutePoints = useBonusRunRoute
      ? [state.bonusStepFirstPoint, ...points.slice(movement?.origin ? 0 : 1)]
      : points.slice(movement?.origin ? 0 : 1);
    const runGeometry =
      planAction === "run"
        ? routeTurnGeometry(runOrigin, runRoutePoints, continuingFullMode ? state.modeHeading : null)
        : { turns: [], lastHeading: null };
    const turnDegrees =
      planAction === "run" ? [...(continuingFullMode ? (state.modeTurns ?? []) : []), ...runGeometry.turns] : [];
    // Multi-segment / keyboard Withdraw between two foes needs 10 ft. to clear adjacency (p.361): defer the clearance
    // check while the first 5-ft. segment is still short of 10 ft., and enforce it once cumulative Withdraw reaches 10 ft.
    const startingSegmentedTwoFoeWithdraw =
      planAction === "withdraw" &&
      !continuingFullMode &&
      combinedWithdrawBetween &&
      !combinedWithdrawClears &&
      combinedWithdrawCoveredFeet < 10 - EPSILON;
    if (startingSegmentedTwoFoeWithdraw) {
      if (combatMovementRules(c.actor.system).withdrawFeet < 10 - EPSILON) {
        throw new Refusal(loc`Withdraw must clear the starting opponents within the first 10 ft.`);
      }
      combinedWithdrawBetween = false;
      combinedWithdrawClears = true;
    } else if (planAction === "withdraw" && continuingFullMode && state.withdrawPendingClear) {
      const cumulativeWithdrawPhysical = (state.withdrawPhysicalFeet ?? 0) + physicalFeet;
      if (cumulativeWithdrawPhysical >= 10 - EPSILON) {
        combinedAdjacentThreat = true;
        combinedWithdrawBetween = true;
        combinedWithdrawClears = mapCheck.withdrawCheckpointClear === true;
      } else {
        combinedWithdrawBetween = false;
        combinedWithdrawClears = true;
      }
    }
    combatMovementPlan(c.actor.system, {
      action: planAction,
      distanceFeet: planDistance,
      costFeet: feet,
      turnDegrees,
      statuses: c.actor.statuses,
      adjacentThreateningOpponent: combinedAdjacentThreat,
      passesThreateningAdjacency: combinedPassesThreat,
      withdrawClearsFirstSquare: combinedWithdrawClears,
      withdrawBetweenOpponents: combinedWithdrawBetween,
      stanceDistanceFeet: movement.passed?.distance ?? feet,
      stanceCombat: stanceClock(c)
    });
    // Validate Total Defense declaration BEFORE committing movement/actions so invalid declarations never spend actions.
    if (
      planAction === "totalDefense" &&
      !continuingFullMode &&
      c.onTurn &&
      !totalDefenseState({ ...c.actor.system, totalDefenseCombatContext: stanceClock(c) }).active
    ) {
      totalDefensePlan(c.actor.system, stanceClock(c), {
        actionConfirmed: true,
        distanceFeet: planDistance,
        stanceCombat: stanceClock(c),
        stanceDistanceFeet: movement.passed?.distance ?? feet
      });
    }
    if (ready && state.feet + feet > state.speed + EPSILON)
      throw new Refusal(loc`This movement exceeds the triggered readied action’s remaining Speed allowance.`);
    const needed = fullModes.includes(planAction)
      ? continuingFullMode
        ? 0
        : 2
      : moves((state.feet + feet) / state.speed) - moves(priorPaidFeet / state.speed);
    if (c.onTurn && needed > halfActionsLeft(c.own))
      throw new Refusal(
        loc`This route needs ${needed} ${countNoun(needed, loc`more half action`, loc`more half actions`)}, but ${halfActionsLeft(c.own)} remain. Shorten the route or ask the GC to review the turn.`
      );
    movement.showRuler = true;
  } catch (error) {
    if (globalThis.game?.user?.isGM) {
      globalThis.ui?.notifications?.warn(error.message);
      movement.showRuler = true;
    } else return refuse(error.message);
  }
}
/** All-client hook; the elected writer records only the committed section, once. */
export async function recordTokenMovement(token, movement) {
  const c = context(token),
    feet = measuredFeet(movement, token);
  const routeAction = routeActionOf(movement);
  if (
    !c ||
    routeAction === "free" ||
    !positive(feet) ||
    !movement.id ||
    primaryWriterFor(c.actor)?.id !== globalThis.game?.user?.id
  )
    return null;
  const key = c.key;
  return queueResources(
    [c.actor],
    async () => {
      const now = context(token);
      if (!now || now.key !== key || now.own.id !== c.own.id)
        throw new Refusal(
          loc`The turn changed before movement could be logged. Review the completed movement and action marks with the GC.`
        );
      const state = tokenMovementState(token),
        prior = state.receipts[movement.id] ?? 0;
      const added = Math.max(0, feet - prior);
      if (!positive(added)) return null;
      if (!positive(state.speed))
        throw new Refusal(loc`Movement completed, but Speed is unresolved. The GC must record its action cost.`);
      const ready = !c.onTurn && readyAvailable(c, state);
      if (!c.onTurn && !ready) {
        globalThis.ui?.notifications?.warn(
          loc`Off-turn movement completed without an action charge. Review it with the GC; use Free / forced for a deliberate reposition.`
        );
        return null;
      }
      const physicalFeet = physicalFeetOf(movement);
      const priorPhysical = state.physicalReceipts?.[movement.id] ?? 0;
      const addedPhysical = Math.max(0, physicalFeet - priorPhysical);
      const actions = actionBudget(c.own.flags?.spycraft2?.actions, { round: c.combat.round });
      const total = state.feet + added;
      const useFreeStep = qualifiesAsFreeBonusStep(c, state, {
        routeAction,
        costFeet: added,
        physicalFeet: addedPhysical
      });
      const fullModes = ["run", "withdraw", "totalDefense"];
      const planAction = useFreeStep
        ? routeAction === "proneCrawl" || c.actor.statuses?.has?.("prone")
          ? "proneCrawl"
          : "bonusStep"
        : state.mode && fullModes.includes(state.mode) && routeAction === "standardMove"
          ? state.mode
          : fullModes.includes(routeAction)
            ? routeAction
            : "standardMove";
      const continuingFullMode = fullModes.includes(planAction) && state.mode === planAction;
      // Declaration restrictions (such as starting a full-action mode after paid movement) are enforced in
      // preTokenMovement(), where players are refused and GCs receive a warning-only override. Once a move has
      // actually completed on the canvas, record its distance and action budget faithfully.
      const bonusStepCheck = useFreeStep ? inspectRouteAdjacency(token, movement) : null;
      const bonusStepOrigin = useFreeStep
        ? movement?.origin && Number.isFinite(movement.origin.x) && Number.isFinite(movement.origin.y)
          ? {
              x: movement.origin.x,
              y: movement.origin.y,
              elevation: movement.origin.elevation ?? 0
            }
          : movement?.passed?.waypoints?.[0]
            ? {
                x: movement.passed.waypoints[0].x ?? 0,
                y: movement.passed.waypoints[0].y ?? 0,
                elevation: movement.passed.waypoints[0].elevation ?? 0
              }
            : null
        : null;
      const bonusStepFirstPoint =
        useFreeStep && movement?.passed?.waypoints?.at(-1)
          ? {
              x: movement.passed.waypoints.at(-1).x ?? 0,
              y: movement.passed.waypoints.at(-1).y ?? 0,
              elevation: movement.passed.waypoints.at(-1).elevation ?? 0,
              cost: added,
              distance: addedPhysical
            }
          : null;
      const priorPaidFeet = state.bonusStepUsed ? 0 : state.feet;
      const needed =
        ready || useFreeStep
          ? 0
          : fullModes.includes(planAction)
            ? continuingFullMode
              ? 0
              : 2
            : moves(total / state.speed) - moves(priorPaidFeet / state.speed);
      const paid = Math.min(needed, Math.max(0, halfActionsLeft(c.own)));
      const nextMode = fullModes.includes(planAction) ? planAction : state.mode;
      const nextModeFeet = fullModes.includes(planAction)
        ? (continuingFullMode ? (state.modeFeet ?? 0) : state.bonusStepUsed ? state.feet : 0) + added
        : (state.modeFeet ?? 0);
      const actionLabel =
        planAction === "run"
          ? loc`Run`
          : planAction === "withdraw"
            ? loc`Withdraw`
            : planAction === "totalDefense"
              ? loc`Total Defense`
              : loc`Standard Move`;
      if (c.actor.type === "agent") {
        const round = stanceMovementState(c.actor.system, stanceClock(c));
        const stored = c.actor.flags?.spycraft2?.movementStanceReceipts;
        const receipts = stored?.key === round.key ? stored.receipts : {};
        const distance = Math.max(0, movement.passed?.distance ?? feet);
        const increase = Math.max(0, distance - (receipts[movement.id] ?? 0));
        if (increase)
          await c.actor.update(
            Object.fromEntries([
              replacementEntry("system.stanceRoundMovement", {
                version: 1,
                key: round.key,
                feet: round.feet + increase
              }),
              replacementEntry("flags.spycraft2.movementStanceReceipts", {
                key: round.key,
                receipts: { ...receipts, [movement.id]: distance }
              })
            ])
          );
      }
      const runPoints = movement?.passed?.waypoints ?? [];
      const useBonusRunRoute =
        planAction === "run" &&
        !continuingFullMode &&
        state.bonusStepUsed &&
        state.bonusStepOrigin &&
        state.bonusStepFirstPoint;
      const runOrigin = useBonusRunRoute
        ? state.bonusStepOrigin
        : movement?.origin && Number.isFinite(movement.origin.x) && Number.isFinite(movement.origin.y)
          ? movement.origin
          : (runPoints[0] ?? { x: token.document?.x ?? 0, y: token.document?.y ?? 0 });
      const runRoutePoints = useBonusRunRoute
        ? [state.bonusStepFirstPoint, ...runPoints.slice(movement?.origin ? 0 : 1)]
        : runPoints.slice(movement?.origin ? 0 : 1);
      // Cumulative checkpoint events share one movement.id: replace this movement's recorded turns from its entry
      // heading rather than appending the whole route's turns on every checkpoint update.
      const priorEntryHeading =
        continuingFullMode && state.modeHeadingByMovement?.[movement.id] !== undefined
          ? state.modeHeadingByMovement[movement.id]
          : continuingFullMode
            ? state.modeHeading
            : null;
      const runGeometry = planAction === "run" ? routeTurnGeometry(runOrigin, runRoutePoints, priorEntryHeading) : null;
      const priorTurnsByMove = continuingFullMode ? { ...(state.modeTurnsByMovement ?? {}) } : {};
      const priorHeadingByMove = continuingFullMode ? { ...(state.modeHeadingByMovement ?? {}) } : {};
      if (planAction === "run") {
        priorTurnsByMove[movement.id] = runGeometry?.turns ?? [];
        priorHeadingByMove[movement.id] = priorEntryHeading;
      }
      const nextModeTurns = planAction === "run" ? Object.values(priorTurnsByMove).flat() : [];
      const nextModeHeading = planAction === "run" ? (runGeometry?.lastHeading ?? state.modeHeading ?? null) : null;
      let nextWithdrawPendingClear = false;
      let nextWithdrawPhysicalFeet = 0;
      let nextWithdrawStartThreatIds = [];
      let nextModeStoppedAtThreat = false;
      const recordAdj = inspectRouteAdjacency(token, movement, {
        bullRushTargetId: movement?.spycraftBullRushTargetId ?? null,
        grappleTargetId: movement?.spycraftGrappleTargetId ?? null
      });
      if (planAction === "withdraw") {
        if (continuingFullMode) {
          nextWithdrawPhysicalFeet = (state.withdrawPhysicalFeet ?? 0) + addedPhysical;
          nextWithdrawPendingClear = Boolean(state.withdrawPendingClear) && nextWithdrawPhysicalFeet < 10 - EPSILON;
          nextWithdrawStartThreatIds = nextWithdrawPendingClear ? (state.withdrawStartThreatIds ?? []) : [];
          if (!nextWithdrawPendingClear && recordAdj.endThreatCount > 0) nextModeStoppedAtThreat = true;
        } else {
          nextWithdrawPhysicalFeet = (state.bonusStepUsed ? 5 : 0) + addedPhysical;
          nextWithdrawPendingClear =
            recordAdj.withdrawBetweenOpponents &&
            !recordAdj.withdrawClearsFirstSquare &&
            nextWithdrawPhysicalFeet < 10 - EPSILON;
          nextWithdrawStartThreatIds = nextWithdrawPendingClear ? (recordAdj.startingThreatIds ?? []) : [];
          if (!nextWithdrawPendingClear && recordAdj.endThreatCount > 0) nextModeStoppedAtThreat = true;
        }
      } else if (fullModes.includes(planAction) && recordAdj.endThreatCount > 0) {
        nextModeStoppedAtThreat = true;
      }
      // One document write keeps the distance receipt, active full-action mode, diagonal reset, and action marks together.
      await c.own.update({
        ...Object.fromEntries([
          replacementEntry("flags.spycraft2.movement", {
            key,
            feet: total,
            receipts: { ...state.receipts, [movement.id]: feet },
            physicalReceipts: { ...(state.physicalReceipts ?? {}), [movement.id]: physicalFeet },
            bonusStepUsed: useFreeStep,
            blastMove: {
              combat: c.combat.id,
              round: c.combat.round,
              count: c.combat.combatant?.initiative,
              action: useFreeStep ? "none" : fullModes.includes(planAction) ? "full" : "half"
            },
            bonusStepActionsSnapshot: useFreeStep ? actions.used : 0,
            bonusStepStartedAdjacent: useFreeStep ? bonusStepCheck?.adjacentThreateningOpponent === true : false,
            bonusStepOrigin: useFreeStep ? bonusStepOrigin : null,
            bonusStepFirstPoint: useFreeStep ? bonusStepFirstPoint : null,
            mode: nextMode,
            modeFeet: nextModeFeet,
            modeHeading: nextModeHeading,
            modeTurns: nextModeTurns,
            modeTurnsByMovement: priorTurnsByMove,
            modeHeadingByMovement: priorHeadingByMove,
            modeStoppedAtThreat: nextModeStoppedAtThreat,
            withdrawPendingClear: nextWithdrawPendingClear,
            withdrawPhysicalFeet: nextWithdrawPhysicalFeet,
            withdrawStartThreatIds: nextWithdrawStartThreatIds,
            actionDiagonals: 0,
            ...(ready ? { ready: true } : {}),
            ...(planAction === "totalDefense" || state.totalDefenseBonus
              ? {
                  totalDefenseRound: state.totalDefenseRound ?? c.combat.round,
                  totalDefenseBonus: state.totalDefenseBonus ?? 4
                }
              : {})
          }),
          ...(paid
            ? [replacementEntry("flags.spycraft2.actions", setActionsUsed(actions, actions.used + paid, actionLabel))]
            : [])
        ]),
        ...(ready ? { "flags.spycraft2.readiedTriggered.used": true } : {})
      });
      // Activate the real `system.totalDefense` state so Defense calculations grant +4 (+ Equilibrium Basics) for 1 full round.
      // Pass stanceCombat with stanceDistanceFeet: 0 since movement was already validated and written to stanceRoundMovement.
      if (
        planAction === "totalDefense" &&
        c.onTurn &&
        typeof c.actor.update === "function" &&
        !totalDefenseState({ ...c.actor.system, totalDefenseCombatContext: stanceClock(c) }).active
      ) {
        try {
          const tdRecord = totalDefensePlan(c.actor.system, stanceClock(c), {
            actionConfirmed: true,
            distanceFeet: 0,
            stanceCombat: stanceClock(c),
            stanceDistanceFeet: 0
          });
          await c.actor.update(Object.fromEntries([replacementEntry("system.totalDefense", tdRecord)]));
        } catch (error) {
          globalThis.ui?.notifications?.warn?.(
            loc`Total Defense movement completed, but the Defense bonus could not be saved: ${error.message}. Apply Total Defense manually or review with the GC.`
          );
        }
      }
      // Apply linked Run flat-footed only AFTER the movement receipt commits so failed writes never leave orphan statuses.
      const rules = combatMovementRules(c.actor.system);
      if (
        planAction === "run" &&
        rules.runFlatFooted &&
        !c.actor.statuses?.has?.("flat-footed") &&
        typeof c.actor.createEmbeddedDocuments === "function"
      ) {
        try {
          await setConditionStatus(c.actor, "flat-footed", true, { label: loc`Flat-footed`, aliases: ["flatFooted"] });
        } catch (error) {
          globalThis.ui?.notifications?.warn?.(
            loc`Run completed, but flat-footed could not be applied automatically: ${error.message}`
          );
        }
      }
      if (paid < needed)
        globalThis.ui?.notifications?.warn(
          loc`Movement used more actions than remained. The turn is used up; the GC decides whether the move stands.`
        );
      return { feet: total, actions: needed, ready, bonusStep: useFreeStep, action: planAction };
    },
    { background: true }
  );
}

/** A colour from styles/tokens.css as a number for the canvas, or the fallback when the theme does not define it. */
function color(name, fallback, doc = globalThis.document) {
  const byDoc = (color._byDoc ??= new WeakMap());
  const themeKey = doc ? `${doc.documentElement?.className ?? ""}|${doc.body?.className ?? ""}` : null;
  let entry = doc ? byDoc.get(doc) : null;
  if (doc && !entry) {
    entry = { themeKey: null, values: new Map() };
    byDoc.set(doc, entry);
  }
  if (entry && themeKey !== null && themeKey === entry.themeKey && entry.values.has(name)) {
    const hit = entry.values.get(name);
    return hit === null ? fallback : hit;
  }
  if (entry && themeKey !== null && themeKey !== entry.themeKey) {
    entry.themeKey = themeKey;
    entry.values.clear();
  }
  let scope = doc?.querySelector?.(".sc2-movement-label"),
    probe;
  if (!scope && doc?.body) {
    probe = doc.createElement("span");
    probe.className = "spycraft2 sc2-movement-label";
    probe.hidden = true;
    doc.body.append(probe);
    scope = probe;
  }
  const win = doc?.defaultView ?? globalThis;
  const style = scope && (win?.getComputedStyle ?? globalThis.getComputedStyle)?.(scope);
  const value = style?.getPropertyValue(name)?.trim();
  const parsed = /^#[0-9a-f]{6}$/i.test(value ?? "") ? Number.parseInt(value.slice(1), 16) : null;
  if (entry && themeKey !== null) {
    entry.values.set(name, parsed);
    // Warm the paired ruler token from the same style read so a drag frame never forces a second layout.
    const pair = name === "--sc2-good" ? "--sc2-warn" : name === "--sc2-warn" ? "--sc2-good" : null;
    if (pair && !entry.values.has(pair)) {
      const pairVal = style?.getPropertyValue(pair)?.trim();
      entry.values.set(pair, /^#[0-9a-f]{6}$/i.test(pairVal ?? "") ? Number.parseInt(pairVal.slice(1), 16) : null);
    }
  }
  probe?.remove();
  return parsed ?? fallback;
}
/** Visual-only subdivision: never changes the movement path sent to the server. */
export function movementRulerClass(Base) {
  return class SpycraftTokenRuler extends Base {
    static WAYPOINT_LABEL_TEMPLATE = "systems/spycraft2/templates/hud/movement-label.hbs";
    _preparePath(path) {
      super._preparePath(path);
      const controlledCount = globalThis.canvas?.tokens?.controlled?.length;
      const singleControlled =
        this.token?.controlled === true && (controlledCount === undefined || controlledCount === 1);
      const currentUser = globalThis.game?.user;
      const localRuler = !this.user || !currentUser || this.user === currentUser;
      if (singleControlled && localRuler) {
        const dest = Array.isArray(path) && path.length >= 2 ? path.at(-1) : null;
        const localDest = !dest?.userId || !currentUser?.id || dest.userId === currentUser.id;
        const isPlanned = !dest?.stage || dest.stage === "planned";
        if (
          dest &&
          localDest &&
          isPlanned &&
          this.token.isAnimating !== true &&
          Number.isFinite(dest.x) &&
          Number.isFinite(dest.y)
        ) {
          globalThis.Hooks?.callAll?.("spycraft2.movementPreview", this.token, {
            x: dest.x,
            y: dest.y,
            elevation: dest.elevation,
            level: dest.level,
            movementId: dest.movementId ?? null
          });
        } else {
          globalThis.Hooks?.callAll?.("spycraft2.movementPreviewEnd", this.token);
        }
      } else if (this.token?.controlled === true && controlledCount > 1) {
        globalThis.Hooks?.callAll?.("spycraft2.movementPreviewEnd", this.token);
      }
      this._movementColors = { green: color("--sc2-good", 0x2c6440), yellow: color("--sc2-warn", 0x8a6410) };
      const state = tokenMovementState(this.token.document);
      if (!positive(state.speed)) return;
      const c = typeof context === "function" ? context(this.token.document) : null;
      const actionMap =
        typeof MOVEMENT_ACTION_MAP !== "undefined"
          ? MOVEMENT_ACTION_MAP
          : { walk: "standardMove", [FREE_MOVEMENT]: "free" };
      const rulerGridSize = Number(globalThis.canvas?.grid?.size) || 100;
      let rulerDiagonals = 0;
      const stepCosts = path.map((pt, idx) => {
        const counted = pt.action !== FREE_MOVEMENT && (pt.stage !== "passed" || state.receipts[pt.movementId] != null);
        if (!counted) return 0;
        const prev = pt.previous ?? (idx > 0 ? path[idx - 1] : null);
        const costVal =
          typeof waypointTerrainCost === "function"
            ? waypointTerrainCost(this.token.document, pt, { fromPoint: prev, priorDiagonals: rulerDiagonals })
            : Math.max(0, pt.cost ?? 0);
        if (
          prev &&
          Number.isFinite(pt?.x) &&
          Number.isFinite(pt?.y) &&
          Number.isFinite(prev?.x) &&
          Number.isFinite(prev?.y)
        ) {
          const dxSteps = Math.round(Math.abs(pt.x - prev.x) / rulerGridSize);
          const dySteps = Math.round(Math.abs(pt.y - prev.y) / rulerGridSize);
          rulerDiagonals += Math.min(dxSteps, dySteps);
        }
        return costVal;
      });
      const represented = new Map();
      for (let i = 0; i < path.length; i++) {
        const point = path[i];
        if (point.action !== FREE_MOVEMENT && state.receipts[point.movementId] != null) {
          represented.set(point.movementId, (represented.get(point.movementId) ?? 0) + stepCosts[i]);
        }
      }
      let total = Math.max(
        0,
        state.feet - [...represented].reduce((sum, [id, feet]) => sum + Math.min(feet, state.receipts[id]), 0)
      );
      const totalPlannedCost = stepCosts.reduce((sum, cVal) => sum + cVal, 0);
      let physicalTotal = total;
      let stepIdx = 0;
      for (let i = 0; i < path.length; i++) {
        const point = path[i],
          before = total,
          beforePhysical = physicalTotal;
        const counted =
          point.action !== FREE_MOVEMENT && (point.stage !== "passed" || state.receipts[point.movementId] != null);
        const stepCost = stepCosts[stepIdx++] ?? 0;
        const stepPhysical = counted ? Math.max(0, point.distance ?? point.cost ?? 0) : 0;
        total += stepCost;
        physicalTotal += stepPhysical;
        point.sc2Feet = total;
        point.sc2PhysicalFeet = physicalTotal;
        point.sc2Speed = state.speed;
        point.sc2Free = point.action === FREE_MOVEMENT;
        const pointRouteAction = actionMap[point.action] ?? "standardMove";
        point.sc2RouteAction = pointRouteAction;
        point.sc2BonusStep =
          !point.sc2Free &&
          total > 0 &&
          totalPlannedCost <= 5 + EPSILON &&
          total <= 5 + EPSILON &&
          physicalTotal <= 5 + EPSILON &&
          total <= physicalTotal + EPSILON &&
          (c
            ? qualifiesAsFreeBonusStep(c, state, {
                routeAction: pointRouteAction,
                costFeet: total,
                physicalFeet: physicalTotal
              })
            : false);
        if (before < state.speed - EPSILON && total > state.speed + EPSILON && point.previous && point.ray) {
          const previous = point.previous,
            ratio = (state.speed - before) / (total - before);
          const at = field => previous[field] + (point[field] - previous[field]) * ratio;
          const boundary = {
            ...point,
            x: at("x"),
            y: at("y"),
            elevation: at("elevation"),
            center: {
              x: previous.center.x + (point.center.x - previous.center.x) * ratio,
              y: previous.center.y + (point.center.y - previous.center.y) * ratio
            },
            cost: state.speed - before,
            explicit: true,
            intermediate: false,
            sc2Feet: state.speed,
            sc2PhysicalFeet: beforePhysical + (physicalTotal - beforePhysical) * ratio,
            sc2Boundary: true,
            previous,
            next: point
          };
          boundary.ray = new point.ray.constructor(previous.center, boundary.center);
          point.ray = new point.ray.constructor(boundary.center, point.center);
          point.cost -= boundary.cost;
          previous.next = boundary;
          point.previous = boundary;
          if (point.measurement && previous.measurement) {
            const end = point.measurement,
              start = previous.measurement;
            boundary.measurement = { ...end };
            for (const field of ["cost", "distance", "euclidean", "spaces", "diagonals"])
              boundary.measurement[field] = start[field] + (end[field] - start[field]) * ratio;
            const segment = end.backward;
            if (segment) {
              const first = { ...segment, from: start, to: boundary.measurement };
              const second = { ...segment, from: boundary.measurement, to: end };
              for (const field of ["cost", "distance", "euclidean", "spaces", "diagonals"]) {
                first[field] = segment[field] * ratio;
                second[field] = segment[field] * (1 - ratio);
              }
              start.forward = first;
              boundary.measurement.backward = first;
              boundary.measurement.forward = second;
              end.backward = second;
            }
          }
          path.splice(i++, 0, boundary);
        }
      }
    }
    _shouldRenderWaypoint(point) {
      return (
        point.sc2Boundary ||
        (point.next && point.sc2Feet <= point.sc2Speed && point.next.sc2Feet > point.sc2Speed) ||
        super._shouldRenderWaypoint(point)
      );
    }
    _movementColor(point) {
      if (point.sc2Feet == null || point.sc2Free) return null;
      return point.sc2Feet > point.sc2Speed + EPSILON ? this._movementColors.yellow : this._movementColors.green;
    }
    _getSegmentStyle(point) {
      const style = super._getSegmentStyle(point),
        tint = this._movementColor(point);
      return tint == null ? style : { ...style, color: tint };
    }
    _getGridHighlightStyle(point, offset) {
      const style = super._getGridHighlightStyle(point, offset),
        tint = this._movementColor(point);
      return tint == null ? style : { ...style, color: tint };
    }
    clear() {
      globalThis.Hooks?.callAll?.("spycraft2.movementPreviewEnd", this.token);
      return super.clear?.();
    }
    _getWaypointLabelContext(point, state) {
      const context = super._getWaypointLabelContext(point, state);
      if (!context) return context;
      const costText = Math.round((point.sc2Feet ?? 0) * 10) / 10;
      const physText = Math.round((point.sc2PhysicalFeet ?? point.sc2Feet ?? 0) * 10) / 10;
      const hasTerrainCost =
        Number.isFinite(point.sc2PhysicalFeet) &&
        Number.isFinite(point.sc2Feet) &&
        Math.abs(point.sc2Feet - point.sc2PhysicalFeet) > 0.1;
      const feetSummary = hasTerrainCost
        ? loc`${physText} ft. (${costText} ft. cost) / ${point.sc2Speed} ft.`
        : loc`${costText} / ${point.sc2Speed} ft.`;
      const isFullMode = ["run", "withdraw", "totalDefense"].includes(point.sc2RouteAction);
      return {
        ...context,
        sc2MovementLabel: point.sc2Free
          ? loc`Free / forced`
          : point.sc2BonusStep
            ? loc`Bonus 5-ft. step (free)`
            : point.sc2Feet == null
              ? loc`${point.cost ?? 0} ft.`
              : isFullMode
                ? loc`${feetSummary} · full action`
                : loc`${feetSummary} · ${moves(point.sc2Feet / point.sc2Speed)} ${countNoun(moves(point.sc2Feet / point.sc2Speed), loc`move action`, loc`move actions`)}`
      };
    }
  };
}
export function installTokenMovement() {
  const config = globalThis.CONFIG?.Token;
  if (config?.rulerClass) config.rulerClass = movementRulerClass(config.rulerClass);
  if (config?.movement?.actions) {
    config.movement.actions[STANDARD_MOVE_ACTION] = {
      label: loc`Standard Move`,
      icon: "fa-solid fa-person-walking",
      order: 10,
      measure: true,
      visualize: true,
      walls: "move"
    };
    config.movement.actions[BONUS_STEP_ACTION] = {
      label: loc`Bonus 5-ft. step (free)`,
      icon: "fa-solid fa-shoe-prints",
      order: 20,
      measure: true,
      visualize: true,
      walls: "move"
    };
    config.movement.actions[PRONE_CRAWL_ACTION] = {
      label: loc`Prone crawl (5-ft. step)`,
      icon: "fa-solid fa-person-falling",
      order: 25,
      measure: true,
      visualize: true,
      walls: "move"
    };
    config.movement.actions[RUN_ACTION] = {
      label: loc`Run (full action)`,
      icon: "fa-solid fa-person-running",
      order: 30,
      measure: true,
      visualize: true,
      walls: "move"
    };
    config.movement.actions[WITHDRAW_ACTION] = {
      label: loc`Withdraw (full action)`,
      icon: "fa-solid fa-person-walking-arrow-right",
      order: 40,
      measure: true,
      visualize: true,
      walls: "move"
    };
    config.movement.actions[TOTAL_DEFENSE_ACTION] = {
      label: loc`Total Defense Move (full action)`,
      icon: "fa-solid fa-shield-halved",
      order: 50,
      measure: true,
      visualize: true,
      walls: "move"
    };
    config.movement.actions[FREE_MOVEMENT] = {
      label: loc`Free / forced (no action)`,
      icon: "fa-solid fa-arrows-up-down-left-right",
      order: 100,
      measure: true,
      visualize: true,
      walls: "move"
    };
  }
  globalThis.Hooks?.on?.("preMoveToken", preTokenMovement);
  globalThis.Hooks?.on?.("moveToken", (token, movement) => {
    recordTokenMovement(token, movement).catch(error => refuse(error.message));
  });
}

// Shared with the grapple movement highlights. Kept apart from `color` itself, which the ruler layout test lifts as source.
export { color as themeColor };
