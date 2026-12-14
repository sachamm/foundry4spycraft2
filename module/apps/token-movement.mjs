/** Native v14 movement: each Speed of ordinary movement takes one half action. */
import { actionBudget, setActionsUsed } from "../rules/action-budget.mjs";
import { combatMovementRules, combatMovementPlan } from "../rules/combat-movement.mjs";
import { stanceMovementState } from "../rules/stance-movement.mjs";
import { actorOutOfFight } from "../rules/condition-context.mjs";
import { queueResources } from "../services/transactions.mjs";
import { primaryWriterFor } from "../writers.mjs";
import { halfActionsLeft } from "./gc/combat.mjs";
import { refuse, Refusal } from "../error-notices.mjs";
import { countNoun, loc } from "../i18n.mjs";
import { interceptMovement } from "./movement-interceptors.mjs";

export const FREE_MOVEMENT = "spycraftFree";
const EPSILON = 1e-7;
const positive = value => Number.isFinite(value) && value > 0;
const moves = feet => Math.ceil(Math.max(0, feet - EPSILON));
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
  if (!c) return { feet: 0, receipts: {}, speed: combatMovementRules(token?.actor?.system ?? {}).speed };
  const saved = c.own.flags?.spycraft2?.movement;
  return {
    ...(saved?.key === c.key ? saved : { key: c.key, feet: 0, receipts: {} }),
    speed: combatMovementRules(c.actor.system).speed
  };
}
function measuredFeet(movement) {
  // Scripted effects, position editing and core Undo are not declarations of Standard Move.
  if (!["dragging", "keyboard"].includes(movement.method)) return 0;
  const points = movement.passed?.waypoints ?? [];
  if (!points.length) return movement.passed?.cost ?? 0;
  return points.reduce((sum, point) => sum + (point.action === FREE_MOVEMENT ? 0 : Math.max(0, point.cost ?? 0)), 0);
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
    feet = measuredFeet(movement);
  if (!c || !positive(feet)) return;
  try {
    const state = tokenMovementState(token),
      ready = !c.onTurn && readyAvailable(c, state);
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
    combatMovementPlan(c.actor.system, {
      distanceFeet: Math.min(feet, state.speed),
      stanceDistanceFeet: movement.passed?.distance ?? feet,
      stanceCombat: stanceClock(c)
    });
    if (ready && state.feet + feet > state.speed + EPSILON)
      throw new Refusal(loc`This movement exceeds the triggered readied action’s remaining Speed allowance.`);
    const needed = moves((state.feet + feet) / state.speed) - moves(state.feet / state.speed);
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
    feet = measuredFeet(movement);
  if (!c || !positive(feet) || !movement.id || primaryWriterFor(c.actor)?.id !== globalThis.game?.user?.id) return null;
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
      const total = state.feet + added;
      const needed = ready ? 0 : moves(total / state.speed) - moves(state.feet / state.speed);
      const actions = actionBudget(c.own.flags?.spycraft2?.actions, { round: c.combat.round });
      const paid = Math.min(needed, Math.max(0, halfActionsLeft(c.own)));
      if (c.actor.type === "agent") {
        const round = stanceMovementState(c.actor.system, stanceClock(c));
        const stored = c.actor.flags?.spycraft2?.movementStanceReceipts;
        const receipts = stored?.key === round.key ? stored.receipts : {};
        const distance = Math.max(0, movement.passed?.distance ?? feet);
        const increase = Math.max(0, distance - (receipts[movement.id] ?? 0));
        if (increase)
          await c.actor.update({
            "system.stanceRoundMovement": { version: 1, key: round.key, feet: round.feet + increase },
            "flags.spycraft2.movementStanceReceipts": {
              key: round.key,
              receipts: { ...receipts, [movement.id]: distance }
            }
          });
      }
      // One document write keeps the distance receipt and its action marks together.
      await c.own.update({
        "flags.spycraft2.movement": {
          key,
          feet: total,
          receipts: { ...state.receipts, [movement.id]: feet },
          ...(ready ? { ready: true } : {})
        },
        ...(paid
          ? { "flags.spycraft2.actions": setActionsUsed(actions, actions.used + paid, loc`Standard Move`) }
          : {}),
        ...(ready ? { "flags.spycraft2.readiedTriggered.used": true } : {})
      });
      if (paid < needed)
        globalThis.ui?.notifications?.warn(
          loc`Movement used more actions than remained. The turn is used up; the GC decides whether the move stands.`
        );
      return { feet: total, actions: needed, ready };
    },
    { background: true }
  );
}

/** A colour from styles/tokens.css as a number for the canvas, or the fallback when the theme does not define it. */
function color(name, fallback) {
  const doc = globalThis.document;
  const themeKey = doc ? `${doc.documentElement?.className ?? ""}|${doc.body?.className ?? ""}` : null;
  const values = (color._values ??= new Map());
  if (themeKey !== null && themeKey === color._themeKey && values.has(name)) {
    const hit = values.get(name);
    return hit === null ? fallback : hit;
  }
  if (themeKey !== null && themeKey !== color._themeKey) {
    color._themeKey = themeKey;
    values.clear();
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
  const style = scope && globalThis.getComputedStyle?.(scope);
  const value = style?.getPropertyValue(name)?.trim();
  const parsed = /^#[0-9a-f]{6}$/i.test(value ?? "") ? Number.parseInt(value.slice(1), 16) : null;
  if (themeKey !== null) {
    values.set(name, parsed);
    // Warm the paired ruler token from the same style read so a drag frame never forces a second layout.
    const pair = name === "--sc2-good" ? "--sc2-warn" : name === "--sc2-warn" ? "--sc2-good" : null;
    if (pair && !values.has(pair)) {
      const pairVal = style?.getPropertyValue(pair)?.trim();
      values.set(pair, /^#[0-9a-f]{6}$/i.test(pairVal ?? "") ? Number.parseInt(pairVal.slice(1), 16) : null);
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
      this._movementColors = { green: color("--sc2-good", 0x2c6440), yellow: color("--sc2-warn", 0x8a6410) };
      const state = tokenMovementState(this.token.document);
      if (!positive(state.speed)) return;
      const represented = new Map();
      for (const point of path)
        if (point.action !== FREE_MOVEMENT && state.receipts[point.movementId] != null)
          represented.set(point.movementId, (represented.get(point.movementId) ?? 0) + Math.max(0, point.cost ?? 0));
      let total = Math.max(
        0,
        state.feet - [...represented].reduce((sum, [id, feet]) => sum + Math.min(feet, state.receipts[id]), 0)
      );
      for (let i = 0; i < path.length; i++) {
        const point = path[i],
          before = total;
        const counted =
          point.action !== FREE_MOVEMENT && (point.stage !== "passed" || state.receipts[point.movementId] != null);
        total += counted ? Math.max(0, point.cost ?? 0) : 0;
        point.sc2Feet = total;
        point.sc2Speed = state.speed;
        point.sc2Free = point.action === FREE_MOVEMENT;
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
    _getWaypointLabelContext(point, state) {
      const context = super._getWaypointLabelContext(point, state);
      if (!context) return context;
      return {
        ...context,
        sc2MovementLabel: point.sc2Free
          ? loc`Free / forced`
          : point.sc2Feet == null
            ? loc`${point.cost ?? 0} ft.`
            : loc`${Math.round(point.sc2Feet * 10) / 10} / ${point.sc2Speed} ft. · ${moves(point.sc2Feet / point.sc2Speed)} ${countNoun(moves(point.sc2Feet / point.sc2Speed), loc`move action`, loc`move actions`)}`
      };
    }
  };
}
export function installTokenMovement() {
  const config = globalThis.CONFIG?.Token;
  if (config?.rulerClass) config.rulerClass = movementRulerClass(config.rulerClass);
  if (config?.movement?.actions)
    config.movement.actions[FREE_MOVEMENT] = {
      label: loc`Free / forced (no action)`,
      icon: "fa-solid fa-arrows-up-down-left-right",
      order: 100,
      measure: true,
      visualize: true,
      walls: "move"
    };
  globalThis.Hooks?.on?.("preMoveToken", preTokenMovement);
  globalThis.Hooks?.on?.("moveToken", (token, movement) => {
    recordTokenMovement(token, movement).catch(error => refuse(error.message));
  });
}

// Shared with the grapple movement highlights. Kept apart from `color` itself, which the ruler layout test lifts as source.
export { color as themeColor };
