import test from "node:test";
import assert from "node:assert/strict";
import { installFoundry } from "./lib/fake-foundry.mjs";
import {
  preTokenMovement,
  recordTokenMovement,
  movementRulerClass,
  tokenMovementState,
  installTokenMovement,
  inspectRouteAdjacency,
  FREE_MOVEMENT,
  BONUS_STEP_ACTION,
  PRONE_CRAWL_ACTION,
  RUN_ACTION,
  WITHDRAW_ACTION,
  TOTAL_DEFENSE_ACTION
} from "../module/apps/token-movement.mjs";
import {
  bonusStepPlan,
  canConvertBonusStepToPaidMove,
  isThreateningOpponent,
  occupiedSquareLegality
} from "../module/rules/combat-movement.mjs";

import { withUndo, applyUndo } from "../module/apps/undo.mjs";

const isPlainObject = value =>
  value !== null &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  Object.getPrototypeOf(value) === Object.prototype;

function mergeInto(target, source) {
  for (const [k, v] of Object.entries(source)) {
    if (v?.__forcedDeletion) {
      delete target[k];
    } else if (v?.__forcedReplacement) {
      target[k] = structuredClone(v.value);
    } else if (k.startsWith("-=")) {
      delete target[k.slice(2)];
    } else if (k.startsWith("==")) {
      target[k.slice(2)] = structuredClone(v);
    } else if (isPlainObject(target[k]) && isPlainObject(v)) {
      mergeInto(target[k], v);
    } else {
      target[k] = structuredClone(v);
    }
  }
}

/** Foundry 14-style recursive object merge with support for ==, -=, ForcedReplacement and ForcedDeletion. */
function apply(object, patch) {
  for (const [key, value] of Object.entries(patch)) {
    const parts = key.split(".");
    let target = object;
    for (const part of parts.slice(0, -1)) {
      if (!isPlainObject(target[part])) target[part] = {};
      target = target[part];
    }
    const leaf = parts.at(-1);
    if (value?.__forcedDeletion) {
      delete target[leaf];
    } else if (value?.__forcedReplacement) {
      target[leaf] = structuredClone(value.value);
    } else if (leaf.startsWith("-=")) {
      delete target[leaf.slice(2)];
    } else if (leaf.startsWith("==")) {
      target[leaf.slice(2)] = structuredClone(value);
    } else if (isPlainObject(target[leaf]) && isPlainObject(value)) {
      mergeInto(target[leaf], value);
    } else {
      target[leaf] = structuredClone(value);
    }
  }
}
function setup(t, { gm = true } = {}) {
  const world = installFoundry({ user: { id: "writer", isGM: gm }, settings: { usagePeriodReview: null } });
  t.after(world.restore);
  const actor = {
    uuid: "Actor.agent",
    type: "agent",
    isOwner: true,
    flags: {},
    system: {
      speed: 30,
      conditionContext: {},
      postureMovement: { standardMove: true }
    },
    update: async patch => apply(actor, patch),
    testUserPermission: () => true
  };
  const own = { id: "a", tokenId: "t", actor, isOwner: true, flags: {}, update: async patch => apply(own, patch) };
  const combat = { id: "fight", started: true, round: 1, turn: 0, turns: [own], combatants: [own], combatant: own };
  own.parent = combat;
  actor.participatingCombat = combat;
  if (!gm) game.users = Object.assign([{ id: "writer", active: true }], { activeGM: null });
  return { world, actor, own, combat, token: { id: "t", actor } };
}
const move = (id, cost, extra = {}) => ({
  id,
  method: "dragging",
  passed: { cost, distance: cost, waypoints: [{ cost: 0 }, { cost, action: "walk", movementId: id }] },
  ...extra
});

test("arrow steps start as a free 5-ft. bonus step, convert on a second step, cross into a second action, and reject excess", async t => {
  const { token, own, world } = setup(t, { gm: false });
  own.initiative = 11;
  for (let i = 0; i < 6; i++) {
    const movement = move(`step${i}`, 5, { method: "keyboard" });
    assert.notEqual(preTokenMovement(token, movement), false);
    await recordTokenMovement(token, movement);
    assert.deepEqual(own.flags.spycraft2.movement.blastMove, {
      combat: "fight",
      round: 1,
      count: 11,
      action: i === 0 ? "none" : "half"
    });
    // First eligible 5-ft. step is a free bonus step (0 half actions); second step converts cleanly to 1 half action.
    assert.equal(own.flags.spycraft2.actions?.used ?? 0, i === 0 ? 0 : 1);
  }
  assert.equal(tokenMovementState(token).feet, 30);
  await recordTokenMovement(token, move("second", 30));
  assert.equal(own.flags.spycraft2.actions.used, 2);
  assert.equal(preTokenMovement(token, move("too-far", 5)), false);
  assert.match(world.notices.at(-1).message, /Shorten the route/);
  assert.equal(tokenMovementState(token).feet, 60);
});

test("duplicate and cumulative checkpoint events charge only newly completed distance", async t => {
  const { token, own, actor } = setup(t);
  await Promise.all([recordTokenMovement(token, move("drag", 10)), recordTokenMovement(token, move("drag", 10))]);
  assert.equal(tokenMovementState(token).feet, 10);
  await recordTokenMovement(token, move("drag", 35));
  assert.equal(tokenMovementState(token).feet, 35);
  assert.equal(own.flags.spycraft2.actions.used, 2);
  assert.equal(actor.system.stanceRoundMovement.feet, 35);
  assert.deepEqual(own.flags.spycraft2.actions.sources, ["Standard Move", "Standard Move"]);
});

test("free/forced and scripted repositioning never spend actions", async t => {
  const { token, own, actor } = setup(t);
  const free = move("push", 60);
  free.passed.waypoints[1].action = FREE_MOVEMENT;
  actor.statuses = new Set(["unconscious"]);
  assert.notEqual(preTokenMovement(token, free), false);
  await recordTokenMovement(token, free);
  for (const method of ["api", "config", "paste", "undo", "hud"])
    await recordTokenMovement(token, move(method, 60, { method }));
  assert.equal(own.flags.spycraft2, undefined);
});

test("one elected writer records movement and next round starts a new allowance", async t => {
  const { token, own, combat } = setup(t);
  game.users.activeGM.id = "other";
  await recordTokenMovement(token, move("ignored", 20));
  assert.equal(own.flags.spycraft2, undefined);
  game.users.activeGM.id = game.user.id;
  await recordTokenMovement(token, move("first", 20));
  combat.round++;
  await recordTokenMovement(token, move("next", 10));
  assert.equal(tokenMovementState(token).feet, 10);
  assert.equal(own.flags.spycraft2.actions.used, 1);
});

test("off-turn and down movement explain refusal; triggered Ready shares just one Speed", async t => {
  const { token, own, combat, actor, world } = setup(t, { gm: false });
  actor.statuses = new Set(["unconscious"]);
  assert.equal(preTokenMovement(token, move("down", 5)), false);
  assert.match(world.notices.at(-1).message, /cannot take/);
  actor.statuses.clear();
  combat.combatant = { id: "other" };
  assert.equal(preTokenMovement(token, move("early", 5)), false);
  own.flags.spycraft2 = { readiedTriggered: { round: 1, turn: 0, used: false } };
  for (let i = 0; i < 3; i++) {
    const movement = move(`ready${i}`, 10);
    assert.notEqual(preTokenMovement(token, movement), false);
    await recordTokenMovement(token, movement);
  }
  assert.equal(own.flags.spycraft2.actions, undefined);
  assert.equal(own.flags.spycraft2.readiedTriggered.used, true);
  assert.equal(preTokenMovement(token, move("excess", 5)), false);
  assert.match(world.notices.at(-1).message, /readied action/);
});

test("offline player receives an explanation if combatant bookkeeping needs a GC", t => {
  const { token, own, world } = setup(t, { gm: false });
  own.isOwner = false;
  assert.equal(preTokenMovement(token, move("offline", 5)), false);
  assert.match(world.notices.at(-1).message, /No GC is online/);
});

test("terrain costs spend movement while actual distance updates the stance round total", async t => {
  const { token, own, actor } = setup(t);
  const difficult = move("terrain", 40);
  difficult.passed.distance = 20;
  await recordTokenMovement(token, difficult);
  assert.equal(own.flags.spycraft2.actions.used, 2);
  assert.equal(tokenMovementState(token).feet, 40);
  assert.equal(actor.system.stanceRoundMovement.feet, 20);
});

test("retrying an interrupted action write does not double the actor's movement total", async t => {
  const { token, own, actor } = setup(t);
  const update = own.update;
  own.update = async () => {
    throw Error("disconnected");
  };
  await assert.rejects(recordTokenMovement(token, move("interrupted", 15)), /disconnected/);
  assert.equal(actor.system.stanceRoundMovement.feet, 15);
  own.update = update;
  await recordTokenMovement(token, move("interrupted", 15));
  assert.equal(actor.system.stanceRoundMovement.feet, 15);
  assert.equal(tokenMovementState(token).feet, 15);
  assert.equal(own.flags.spycraft2.actions.used, 1);
});

test("a cancelled movement hook leaves all distance and action records alone", t => {
  const { token, own } = setup(t, { gm: false });
  assert.notEqual(preTokenMovement(token, move("cancelled", 20)), false);
  assert.equal(own.flags.spycraft2, undefined);
});

class Ray {
  constructor(A, B) {
    this.A = A;
    this.B = B;
  }
}
class BaseRuler {
  _preparePath() {}
  _shouldRenderWaypoint(point) {
    return point.explicit;
  }
  _getSegmentStyle() {
    return { width: 4 };
  }
  _getGridHighlightStyle() {
    return { alpha: 0.3 };
  }
  _getWaypointLabelContext() {
    return {};
  }
}
function pathFor(cost) {
  const a = { x: 0, y: 0, elevation: 0, center: { x: 0, y: 0 }, cost: 0, stage: "planned", action: "walk" };
  const b = { ...a, x: 120, center: { x: 120, y: 0 }, cost, previous: a, ray: new Ray(a.center, { x: 120, y: 0 }) };
  a.next = b;
  return [a, b];
}
test("long segments split green/yellow exactly at Speed, with textual distance and action counts", t => {
  const { token } = setup(t);
  const Ruler = movementRulerClass(BaseRuler),
    ruler = new Ruler();
  ruler.token = { document: token };
  const path = pathFor(60);
  ruler._preparePath(path);
  assert.equal(path.length, 3);
  assert.equal(path[1].x, 60);
  assert.equal(path[1].cost, 30);
  assert.equal(path[2].cost, 30);
  assert.equal(path[1].next, path[2]);
  assert.equal(path[2].previous, path[1]);
  assert.equal(ruler._shouldRenderWaypoint(path[1]), true);
  assert.equal(ruler._getSegmentStyle(path[1]).color, 0x2c6440);
  assert.equal(ruler._getSegmentStyle(path[2]).color, 0x8a6410);
  assert.match(ruler._getWaypointLabelContext(path[2]).sc2MovementLabel, /60 \/ 30 ft.*2 move action/);
});

test("ruler includes prior arrow steps but does not double count their visible history", async t => {
  const { token } = setup(t);
  await recordTokenMovement(token, move("prior", 20));
  const ruler = new (movementRulerClass(BaseRuler))();
  ruler.token = { document: token };
  const path = pathFor(20);
  ruler._preparePath(path);
  assert.equal(path[1].x, 60);
  assert.equal(path.at(-1).sc2Feet, 40);
  const history = pathFor(20);
  history[1].stage = "passed";
  history[1].movementId = "prior";
  const planned = { ...history[1], stage: "planned", cost: 20, previous: history[1], x: 240, center: { x: 240, y: 0 } };
  history[1].next = planned;
  history.push(planned);
  ruler._preparePath(history);
  assert.equal(history.at(-1).sc2Feet, 40);
});

test("ruler labels retain the native positioning context and respect suppressed origin labels", t => {
  const { token } = setup(t);
  class NativeLabelContract extends BaseRuler {
    _getWaypointLabelContext(point) {
      if (!point.previous) return undefined;
      return { position: { x: point.center.x, y: point.center.y + 16 }, cssClass: "planned last" };
    }
  }
  const ruler = new (movementRulerClass(NativeLabelContract))();
  ruler.token = { document: token };
  const path = pathFor(60);
  ruler._preparePath(path);
  assert.equal(ruler._getWaypointLabelContext(path[0], {}), undefined);
  const context = ruler._getWaypointLabelContext(path.at(-1), {});
  assert.deepEqual(context.position, { x: 120, y: 16 });
  assert.equal(context.cssClass, "planned last");
  assert.match(context.sc2MovementLabel, /60 \/ 30 ft/);
});

test("W1.7 bonus 5-ft. step: multiplying terrain charges an action, intervening action blocks conversion, prone crawls while sprawled/held/pinned are barred", async t => {
  const { token, own, actor } = setup(t, { gm: false });
  // Multiplying terrain (5 ft. physical, 10 ft. cost) does NOT qualify for a free 5-ft. step.
  const rough = move("rough", 10);
  rough.passed.distance = 5;
  await recordTokenMovement(token, rough);
  assert.equal(own.flags.spycraft2.actions.used, 1);
  assert.equal(tokenMovementState(token).bonusStepUsed, false);

  // Fresh turn: first 5-ft. step is free; an intervening non-move action blocks converting it into a paid move.
  own.flags.spycraft2 = {};
  await recordTokenMovement(token, move("free5", 5));
  assert.equal(tokenMovementState(token).bonusStepUsed, true);
  assert.equal(own.flags.spycraft2.actions, undefined);
  // Simulate an intervening attack spending 1 half action.
  own.flags.spycraft2.actions = { round: 1, used: 1, sources: ["Attack"] };
  assert.equal(preTokenMovement(token, move("after-attack", 5)), false);

  // Prone character can crawl 5 ft. with the bonus step; sprawled, held and pinned cannot.
  assert.equal(bonusStepPlan(actor.system, { distanceFeet: 5, statuses: ["prone"] }).eligible, true);
  assert.equal(bonusStepPlan(actor.system, { distanceFeet: 5, statuses: ["prone"] }).proneCrawl, true);
  for (const barred of ["sprawled", "held", "pinned"]) {
    assert.equal(bonusStepPlan(actor.system, { distanceFeet: 5, statuses: [barred] }).eligible, false, barred);
  }
  assert.equal(
    canConvertBonusStepToPaidMove({ bonusStepUsed: true, interveningAction: true, remainingHalfActions: 1 }).allowed,
    false
  );
});

test("W1.7 enemy adjacency, p.326 inactive list, grappler exemption, Bull Rush/Grapple ruling 4, and occupied squares", async t => {
  const { token, actor } = setup(t, { gm: false });
  token.x = 0;
  token.y = 0;
  token.width = 1;
  token.height = 1;
  token.disposition = 1;
  token.document = token;
  const guard = {
    id: "g1",
    x: 100,
    y: 0,
    width: 1,
    height: 1,
    disposition: -1,
    hidden: false,
    visible: true,
    actor: { statuses: new Set(), system: {} }
  };
  guard.document = guard;
  const prevCanvas = globalThis.canvas;
  globalThis.canvas = {
    ready: true,
    grid: { size: 100, distance: 5 },
    tokens: { placeables: [token, guard] }
  };
  try {
    // Starting adjacent to an active enemy blocks Standard Move.
    const stepAway = {
      id: "away",
      method: "dragging",
      passed: {
        cost: 15,
        distance: 15,
        waypoints: [
          { x: 0, y: 0, cost: 0 },
          { x: -100, y: 0, cost: 5, action: "walk" },
          { x: -300, y: 0, cost: 10, action: "walk" }
        ]
      }
    };
    assert.equal(preTokenMovement(token, stepAway), false);

    // Decision D ruling 4: Bull Rush / Grapple target is exempt from both adjacency ban and first mandatory stop.
    assert.equal(isThreateningOpponent({ id: "t", disposition: 1 }, guard, { bullRushTargetId: "g1" }), false);
    assert.equal(isThreateningOpponent({ id: "t", disposition: 1 }, guard, { grapplerIds: new Set(["g1"]) }), false);
    for (const cond of ["bound", "flat-footed", "helpless", "hidden", "invisible", "stunned", "unconscious", "dead"]) {
      guard.actor.statuses = new Set([cond]);
      assert.equal(isThreateningOpponent({ id: "t", disposition: 1 }, guard), false, cond);
    }
    guard.actor.statuses = new Set();

    // Entering adjacency mid-route triggers mandatory stop (p.326).
    token.x = -200;
    const passBy = {
      id: "pass",
      method: "dragging",
      passed: {
        cost: 20,
        distance: 20,
        waypoints: [
          { x: -200, y: 0, cost: 0 },
          { x: 0, y: 0, cost: 10, action: "walk" },
          { x: 0, y: 200, cost: 10, action: "walk" }
        ]
      }
    };
    const adj = inspectRouteAdjacency(token, passBy);
    assert.equal(adj.passesThreateningAdjacency, true);
    assert.equal(preTokenMovement(token, passBy), false);

    // Occupied-square rules (p.326).
    assert.equal(occupiedSquareLegality({ occupantRelation: "ally", endingInSquare: false }).legal, true);
    assert.equal(occupiedSquareLegality({ occupantRelation: "ally", endingInSquare: true }).legal, false);
    assert.equal(
      occupiedSquareLegality({ occupantRelation: "opponent", occupantIncapacitated: true, endingInSquare: false })
        .legal,
      true
    );
    assert.equal(
      occupiedSquareLegality({ occupantRelation: "opponent", occupantIncapacitated: false, endingInSquare: false })
        .legal,
      false
    );
    assert.equal(
      occupiedSquareLegality({ occupantRelation: "opponent", endingInSquare: true, bullRushOrGrappleTarget: true })
        .legal,
      true
    );
    assert.ok(actor);
  } finally {
    globalThis.canvas = prevCanvas;
  }
});

test("W1.7 registers all native v14 movement modes, Run/Total Defense effects, and displays physical vs terrain cost", async t => {
  const { token, own, actor } = setup(t);
  actor.system.canRun = true;
  const prevConfig = globalThis.CONFIG;
  globalThis.CONFIG = { Token: { movement: { actions: {} } } };
  try {
    installTokenMovement();
    for (const key of [
      BONUS_STEP_ACTION,
      PRONE_CRAWL_ACTION,
      RUN_ACTION,
      WITHDRAW_ACTION,
      TOTAL_DEFENSE_ACTION,
      FREE_MOVEMENT
    ]) {
      assert.ok(globalThis.CONFIG.Token.movement.actions[key], `registered ${key}`);
    }
  } finally {
    globalThis.CONFIG = prevConfig;
  }
  const tdMove = move("td", 30);
  tdMove.passed.waypoints[1].action = TOTAL_DEFENSE_ACTION;
  await recordTokenMovement(token, tdMove);
  assert.equal(own.flags.spycraft2.actions.used, 2);
  assert.equal(own.flags.spycraft2.movement.totalDefenseBonus, 4);

  // Ruler displays physical feet vs movement cost separately when terrain multiplies cost.
  const ruler = new (movementRulerClass(BaseRuler))();
  ruler.token = { document: token };
  own.flags.spycraft2 = {};
  const roughPath = pathFor(20);
  roughPath[1].distance = 10;
  ruler._preparePath(roughPath);
  assert.match(ruler._getWaypointLabelContext(roughPath[1], {}).sc2MovementLabel, /10 ft\. \(20 ft\. cost\)/);
});

test("W1.7 pre-review fixes: repeated explicit Bonus Step is refused and multi-segment Run charges once up to runFeet", async t => {
  const { token, own, actor } = setup(t, { gm: false });
  actor.system.canRun = true;

  // Explicit Bonus 5-ft. step succeeds once, then a second explicit Bonus 5-ft. step is refused (no infinite free movement).
  const firstBonus = move("b1", 5);
  firstBonus.passed.waypoints[1].action = BONUS_STEP_ACTION;
  assert.notEqual(preTokenMovement(token, firstBonus), false);
  await recordTokenMovement(token, firstBonus);
  assert.equal(own.flags.spycraft2.actions, undefined);

  const secondBonus = move("b2", 5);
  secondBonus.passed.waypoints[1].action = BONUS_STEP_ACTION;
  assert.equal(preTokenMovement(token, secondBonus), false);

  // Explicit Bonus 5-ft. step after a paid Standard Move is also refused.
  own.flags.spycraft2 = {};
  await recordTokenMovement(token, move("std1", 15));
  assert.equal(own.flags.spycraft2.actions.used, 1);
  assert.equal(preTokenMovement(token, secondBonus), false);

  // Multi-segment Run (keyboard / segmented drag) charges 2 half actions ONCE and enforces cumulative runFeet (120 ft.).
  own.flags.spycraft2 = {};
  const runSeg1 = move("run1", 30, { method: "keyboard" });
  runSeg1.passed.waypoints[1].action = RUN_ACTION;
  assert.notEqual(preTokenMovement(token, runSeg1), false);
  await recordTokenMovement(token, runSeg1);
  assert.equal(own.flags.spycraft2.actions.used, 2);
  assert.equal(tokenMovementState(token).mode, "run");
  assert.equal(tokenMovementState(token).modeFeet, 30);

  const runSeg2 = move("run2", 30, { method: "keyboard" });
  runSeg2.passed.waypoints[1].action = RUN_ACTION;
  assert.notEqual(preTokenMovement(token, runSeg2), false);
  await recordTokenMovement(token, runSeg2);
  assert.equal(own.flags.spycraft2.actions.used, 2);
  assert.equal(tokenMovementState(token).modeFeet, 60);

  // Exceeding cumulative runFeet (60 + 70 = 130 > 120) is refused.
  const runTooFar = move("run3", 70, { method: "keyboard" });
  runTooFar.passed.waypoints[1].action = RUN_ACTION;
  assert.equal(preTokenMovement(token, runTooFar), false);

  // Ruler never mislabels a 5-ft. Withdraw, Run or Total Defense route as a free bonus step.
  own.flags.spycraft2 = {};
  const ruler = new (movementRulerClass(BaseRuler))();
  ruler.token = { document: token };
  const withdraw5 = pathFor(5);
  withdraw5[1].action = WITHDRAW_ACTION;
  ruler._preparePath(withdraw5);
  assert.equal(withdraw5[1].sc2BonusStep, false);
  assert.match(ruler._getWaypointLabelContext(withdraw5[1], {}).sc2MovementLabel, /full action/);
});

test("W1.7 agent-review fixes: two-point drags enumerate intermediate squares, Withdraw stops at a second foe, bonus step preserves starting adjacency, active modes cannot switch to free walk, and ruler baseline matches prior feet", async t => {
  const { token, own, actor } = setup(t, { gm: false });
  actor.system.canRun = true;
  token.document = { id: "t", x: 0, y: 0, width: 1, height: 1, elevation: 0, disposition: 1 };
  const prevCanvas = globalThis.canvas;
  const foeA = {
    id: "foeA",
    visible: true,
    document: { id: "foeA", x: 100, y: 100, width: 1, height: 1, elevation: 0, disposition: -1, hidden: false },
    actor: { statuses: new Set() }
  };
  const foeB = {
    id: "foeB",
    visible: true,
    document: { id: "foeB", x: 300, y: 100, width: 1, height: 1, elevation: 0, disposition: -1, hidden: false },
    actor: { statuses: new Set() }
  };
  globalThis.canvas = {
    ready: true,
    grid: { size: 100, distance: 5 },
    scene: { grid: { distance: 5 } },
    tokens: { placeables: [token, foeA, foeB] }
  };
  try {
    // 1. Two-waypoint straight drag from (0,0) -> (400,0) passes adjacent to foeA at (100,100) without explicit
    // intermediate waypoints, and must trigger passesThreateningAdjacency.
    const straightDrag = {
      id: "straight",
      method: "dragging",
      origin: { x: 0, y: 0, elevation: 0 },
      passed: {
        cost: 20,
        distance: 20,
        waypoints: [
          { x: 0, y: 0, cost: 0 },
          { x: 400, y: 0, cost: 20, distance: 20, action: "walk" }
        ]
      }
    };
    assert.equal(inspectRouteAdjacency(token, straightDrag).passesThreateningAdjacency, true);
    assert.equal(preTokenMovement(token, straightDrag), false);

    // 2. Withdraw starting adjacent to foeA at (100,0), clearing foeA at (200,0) then passing foeB at (300,100) to (400,0)
    // must still detect passesThreateningAdjacency for foeB.
    token.document.x = 100;
    const withdrawPastSecond = {
      id: "w2",
      method: "dragging",
      origin: { x: 100, y: 0, elevation: 0 },
      passed: {
        cost: 20,
        distance: 20,
        waypoints: [
          { x: 100, y: 0, cost: 0 },
          { x: 500, y: 0, cost: 20, distance: 20, action: WITHDRAW_ACTION }
        ]
      }
    };
    const wAdj = inspectRouteAdjacency(token, withdrawPastSecond);
    assert.equal(wAdj.adjacentThreateningOpponent, true);
    assert.equal(wAdj.passesThreateningAdjacency, true);
    assert.equal(preTokenMovement(token, withdrawPastSecond), false);

    // 3. Starting adjacent to foeA, taking a free 5-ft. bonus step away to (100,-100), and then trying to convert
    // into a paid Standard Move is refused because the combined route began adjacent to a threatening foe.
    const stepAway = {
      id: "bs-away",
      method: "dragging",
      origin: { x: 100, y: 0, elevation: 0 },
      passed: {
        cost: 5,
        distance: 5,
        waypoints: [
          { x: 100, y: 0, cost: 0 },
          { x: 100, y: -100, cost: 5, distance: 5, action: "walk" }
        ]
      }
    };
    assert.notEqual(preTokenMovement(token, stepAway), false);
    await recordTokenMovement(token, stepAway);
    assert.equal(tokenMovementState(token).bonusStepStartedAdjacent, true);
    token.document.y = -100;
    const tryConvert = {
      id: "bs-convert",
      method: "dragging",
      origin: { x: 100, y: -100, elevation: 0 },
      passed: {
        cost: 10,
        distance: 10,
        waypoints: [
          { x: 100, y: -100, cost: 0 },
          { x: 100, y: -300, cost: 10, distance: 10, action: "walk" }
        ]
      }
    };
    assert.equal(preTokenMovement(token, tryConvert), false);

    // 4. Starting a 5-ft. Run and then dragging with walk continues under Run's modeFeet cap (not free Standard Move),
    // and switching to explicit Withdraw mid-Run is refused.
    own.flags.spycraft2 = {};
    token.document.x = 0;
    token.document.y = -500;
    const runStart = move("r1", 5);
    runStart.passed.waypoints[1].action = RUN_ACTION;
    await recordTokenMovement(token, runStart);
    assert.equal(tokenMovementState(token).mode, "run");
    const walkAfterRun = move("r2", 25);
    await recordTokenMovement(token, walkAfterRun);
    assert.equal(tokenMovementState(token).modeFeet, 30);
    // Exceeding Run's 120-ft. allowance via walk is refused.
    assert.equal(preTokenMovement(token, move("r3", 100)), false);
    // Switching directly to Withdraw mid-Run is refused.
    const switchMode = move("r4", 10);
    switchMode.passed.waypoints[1].action = WITHDRAW_ACTION;
    assert.equal(preTokenMovement(token, switchMode), false);

    // 5. Ruler physicalTotal starts from prior recorded movement so ordinary terrain never shows "(cost)" falsely.
    own.flags.spycraft2 = {};
    await recordTokenMovement(token, move("prior10", 10));
    const ruler = new (movementRulerClass(BaseRuler))();
    ruler.token = { document: token };
    const next5 = pathFor(5);
    next5[1].distance = 5;
    ruler._preparePath(next5);
    const label = ruler._getWaypointLabelContext(next5[1], {}).sc2MovementLabel;
    assert.doesNotMatch(label, /cost/);
    assert.match(label, /15 \/ 30 ft\./);

    // 6. Codex P2 fixes:
    // (a) Synthetic Speed boundary interpolates physicalTotal so a 60-ft. ordinary drag displays 30/30 ft. at boundary.
    own.flags.spycraft2 = {};
    const drag60 = pathFor(60);
    drag60[1].distance = 60;
    ruler._preparePath(drag60);
    assert.equal(drag60[1].sc2Boundary, true);
    assert.equal(drag60[1].sc2Feet, 30);
    assert.equal(drag60[1].sc2PhysicalFeet, 30);
    assert.doesNotMatch(ruler._getWaypointLabelContext(drag60[1], {}).sc2MovementLabel, /cost/);

    // (b) Triggered Ready off-turn rejects full-action modes (Run, Withdraw, Total Defense).
    const prevCombatant = actor.participatingCombat.combatant;
    actor.participatingCombat.combatant = { id: "other" };
    own.flags.spycraft2 = { readiedTriggered: { round: 1, turn: 0, used: false } };
    const readyWithdraw = move("rw", 10);
    readyWithdraw.passed.waypoints[1].action = WITHDRAW_ACTION;
    assert.equal(preTokenMovement(token, readyWithdraw), false);
    actor.participatingCombat.combatant = prevCombatant;

    // (c) Native Run rejects a 90-degree turn without Combat Mobility.
    own.flags.spycraft2 = {};
    const bentRun = {
      id: "bent-run",
      method: "dragging",
      origin: { x: 0, y: -500, elevation: 0 },
      passed: {
        cost: 20,
        distance: 20,
        waypoints: [
          { x: 0, y: -500, cost: 0 },
          { x: 200, y: -500, cost: 10, distance: 10, action: RUN_ACTION },
          { x: 200, y: -700, cost: 10, distance: 10, action: RUN_ACTION }
        ]
      }
    };
    assert.equal(preTokenMovement(token, bentRun), false);

    // (d) Native Total Defense activates real actor.system.totalDefense state.
    own.flags.spycraft2 = {};
    const tdNative = move("td-native", 20);
    tdNative.passed.waypoints[1].action = TOTAL_DEFENSE_ACTION;
    await recordTokenMovement(token, tdNative);
    assert.equal(actor.system.totalDefense?.dueRound, 2);

    // (e) Held opponent (live grapple state) does not threaten adjacency.
    foeA.actor.statuses.add("held");
    token.document.x = 100;
    token.document.y = 0;
    assert.equal(inspectRouteAdjacency(token, stepAway).adjacentThreateningOpponent, false);
    foeA.actor.statuses.delete("held");

    // (f) Withdraw clearance uses physical distance, not multiplying terrain cost.
    const foeLeft = {
      id: "fl",
      visible: true,
      document: { id: "fl", x: 0, y: 100, width: 1, height: 1, elevation: 0, disposition: -1, hidden: false },
      actor: { statuses: new Set() }
    };
    const foeRight = {
      id: "fr",
      visible: true,
      document: { id: "fr", x: 200, y: 100, width: 1, height: 1, elevation: 0, disposition: -1, hidden: false },
      actor: { statuses: new Set() }
    };
    globalThis.canvas.tokens.placeables = [token, foeLeft, foeRight];
    token.document.x = 100;
    token.document.y = 100;
    const withdrawRough = {
      id: "w-rough",
      method: "dragging",
      origin: { x: 100, y: 100, elevation: 0 },
      passed: {
        cost: 20,
        distance: 10,
        waypoints: [
          { x: 100, y: 100, cost: 0 },
          { x: 100, y: 200, cost: 10, distance: 5, action: WITHDRAW_ACTION },
          { x: 100, y: 300, cost: 10, distance: 5, action: WITHDRAW_ACTION }
        ]
      }
    };
    assert.equal(inspectRouteAdjacency(token, withdrawRough).withdrawClearsFirstSquare, true);

    // (g) Keyboard / segmented Withdraw between two foes: first 5-ft. step succeeds with pending clearance,
    // second 5-ft. step that clears both foes succeeds, while a second 5-ft. step staying adjacent is refused.
    own.flags.spycraft2 = {};
    token.document.x = 100;
    token.document.y = 100;
    const kbWithdraw1 = {
      id: "kb-w1",
      method: "keyboard",
      origin: { x: 100, y: 100, elevation: 0 },
      passed: {
        cost: 5,
        distance: 5,
        waypoints: [
          { x: 100, y: 100, cost: 0 },
          { x: 100, y: 200, cost: 5, distance: 5, action: WITHDRAW_ACTION }
        ]
      }
    };
    assert.notEqual(preTokenMovement(token, kbWithdraw1), false);
    await recordTokenMovement(token, kbWithdraw1);
    assert.equal(tokenMovementState(token).mode, "withdraw");
    assert.equal(tokenMovementState(token).withdrawPendingClear, true);
    assert.equal(tokenMovementState(token).withdrawPhysicalFeet, 5);

    token.document.y = 200;
    const kbWithdraw2Fail = {
      id: "kb-w2-fail",
      method: "keyboard",
      origin: { x: 100, y: 200, elevation: 0 },
      passed: {
        cost: 5,
        distance: 5,
        waypoints: [
          { x: 100, y: 200, cost: 0 },
          { x: 0, y: 200, cost: 5, distance: 5, action: WITHDRAW_ACTION }
        ]
      }
    };
    assert.equal(preTokenMovement(token, kbWithdraw2Fail), false);

    const kbWithdraw2Clear = {
      id: "kb-w2-ok",
      method: "keyboard",
      origin: { x: 100, y: 200, elevation: 0 },
      passed: {
        cost: 5,
        distance: 5,
        waypoints: [
          { x: 100, y: 200, cost: 0 },
          { x: 100, y: 300, cost: 5, distance: 5, action: WITHDRAW_ACTION }
        ]
      }
    };
    assert.notEqual(preTokenMovement(token, kbWithdraw2Clear), false);
    await recordTokenMovement(token, kbWithdraw2Clear);
    assert.equal(tokenMovementState(token).withdrawPendingClear, false);
    assert.equal(tokenMovementState(token).withdrawPhysicalFeet, 10);

    // (g2) 5-ft. keyboard Withdraw + 15-ft. drag continuation evaluates clearance at the exact 10-ft. checkpoint:
    // accepts when 10-ft. square clears starting foes even if ending adjacent to a third foe, and refuses when
    // 10-ft. square is still adjacent to a starting foe even if the 20-ft. endpoint is clear.
    own.flags.spycraft2 = {};
    const foeFar = {
      id: "ffar",
      visible: true,
      document: { id: "ffar", x: 200, y: 600, width: 1, height: 1, elevation: 0, disposition: -1, hidden: false },
      actor: { statuses: new Set() }
    };
    globalThis.canvas.tokens.placeables = [token, foeLeft, foeRight, foeFar];
    token.document.x = 100;
    token.document.y = 100;
    assert.notEqual(preTokenMovement(token, kbWithdraw1), false);
    await recordTokenMovement(token, kbWithdraw1);
    token.document.y = 200;
    // Continues (100,200) -> (100,300) [10 ft., clear of foeLeft/foeRight] -> (100,500) [20 ft., adjacent to foeFar]: legal!
    const kbPlusDragAccept = {
      id: "kb-drag-ok",
      method: "dragging",
      origin: { x: 100, y: 200, elevation: 0 },
      passed: {
        cost: 15,
        distance: 15,
        waypoints: [
          { x: 100, y: 200, cost: 0 },
          { x: 100, y: 500, cost: 15, distance: 15, action: WITHDRAW_ACTION }
        ]
      }
    };
    assert.notEqual(preTokenMovement(token, kbPlusDragAccept), false);
    // Continues (100,200) -> (0,200) [10 ft., still adjacent to foeLeft at (0,100)] -> (-200,200) [20 ft., clear]: refused!
    const kbPlusDragRefuse = {
      id: "kb-drag-bad",
      method: "dragging",
      origin: { x: 100, y: 200, elevation: 0 },
      passed: {
        cost: 15,
        distance: 15,
        waypoints: [
          { x: 100, y: 200, cost: 0 },
          { x: -200, y: 200, cost: 15, distance: 15, action: WITHDRAW_ACTION }
        ]
      }
    };
    assert.equal(preTokenMovement(token, kbPlusDragRefuse), false);

    // (h) Foundry SECRET (-2) disposition tokens never threaten adjacency or block movement.
    const secretToken = {
      id: "sec1",
      visible: true,
      document: { id: "sec1", x: 100, y: 0, width: 1, height: 1, elevation: 0, disposition: -2, hidden: false },
      actor: { statuses: new Set() }
    };
    globalThis.canvas.tokens.placeables = [token, secretToken];
    token.document.x = 0;
    token.document.y = 0;
    const passSecret = {
      id: "pass-secret",
      method: "dragging",
      origin: { x: 0, y: 0, elevation: 0 },
      passed: {
        cost: 10,
        distance: 10,
        waypoints: [
          { x: 0, y: 0, cost: 0 },
          { x: 200, y: 0, cost: 10, distance: 10, action: "walk" }
        ]
      }
    };
    assert.equal(inspectRouteAdjacency(token, passSecret).adjacentThreateningOpponent, false);
    assert.equal(inspectRouteAdjacency(token, passSecret).occupiedError, "");

    // (i) Starting a full-action movement mode (Run) after a paid Standard Move is refused for players,
    // while a GC override warns and records the completed distance and action budget faithfully.
    own.flags.spycraft2 = {};
    await recordTokenMovement(token, move("paid-first", 10));
    const runAfterPaid = move("run-after", 30);
    runAfterPaid.passed.waypoints[1].action = RUN_ACTION;
    assert.equal(preTokenMovement(token, runAfterPaid), false);
    const prevGM = game.user.isGM;
    game.user.isGM = true;
    try {
      assert.notEqual(preTokenMovement(token, runAfterPaid), false);
      await recordTokenMovement(token, runAfterPaid);
      assert.equal(tokenMovementState(token).feet, 40);
      assert.equal(tokenMovementState(token).mode, "run");
      assert.equal(tokenMovementState(token).modeFeet, 30);
      assert.equal(own.flags.spycraft2.actions.used, 2);
    } finally {
      game.user.isGM = prevGM;
    }

    // (j) Cumulative checkpoint events sharing one movement.id delta-track physical feet so Withdraw never double-counts.
    globalThis.canvas.tokens.placeables = [token, foeLeft, foeRight];
    own.flags.spycraft2 = {};
    token.document.x = 100;
    token.document.y = 100;
    const ckpt1 = {
      id: "withdraw-ckpt",
      method: "dragging",
      origin: { x: 100, y: 100, elevation: 0 },
      passed: {
        cost: 5,
        distance: 5,
        waypoints: [
          { x: 100, y: 100, elevation: 0, cost: 0, distance: 0, action: WITHDRAW_ACTION },
          { x: 100, y: 200, elevation: 0, cost: 5, distance: 5, action: WITHDRAW_ACTION }
        ]
      }
    };
    const ckpt2 = {
      id: "withdraw-ckpt",
      method: "dragging",
      origin: { x: 100, y: 100, elevation: 0 },
      passed: {
        cost: 10,
        distance: 10,
        waypoints: [
          { x: 100, y: 100, elevation: 0, cost: 0, distance: 0, action: WITHDRAW_ACTION },
          { x: 100, y: 200, elevation: 0, cost: 5, distance: 5, action: WITHDRAW_ACTION },
          { x: 100, y: 300, elevation: 0, cost: 5, distance: 5, action: WITHDRAW_ACTION }
        ]
      }
    };
    await recordTokenMovement(token, ckpt1);
    assert.equal(tokenMovementState(token).withdrawPhysicalFeet, 5);
    assert.equal(tokenMovementState(token).withdrawPendingClear, true);
    assert.equal(tokenMovementState(token).physicalReceipts["withdraw-ckpt"], 5);
    await recordTokenMovement(token, ckpt2);
    assert.equal(
      tokenMovementState(token).withdrawPhysicalFeet,
      10,
      "same movement.id must not double-count physical feet"
    );
    assert.equal(tokenMovementState(token).withdrawPendingClear, false);
    assert.equal(tokenMovementState(token).physicalReceipts["withdraw-ckpt"], 10);
  } finally {
    globalThis.canvas = prevCanvas;
  }
});

test("tactical Scene Region terrain multiplier applies once and never double-multiplies native v14 terrain costs", async t => {
  const { TACTICAL_REGION_TYPE, clearTacticalEnvironmentCache } = await import("../module/data/region-tactical.mjs");
  const { waypointTerrainCost } = await import("../module/apps/token-movement.mjs");
  const { token, own, actor } = setup(t);
  token.document = { id: "t", x: 0, y: 0, width: 1, height: 1, elevation: 0 };
  const prevCanvas = globalThis.canvas;
  try {
    clearTacticalEnvironmentCache();
    const mud2x = {
      id: "mud2",
      name: "Mud",
      shapes: [{ type: "rectangle", x: 0, y: 0, width: 400, height: 400 }],
      behaviors: [{ id: "b1", type: TACTICAL_REGION_TYPE, disabled: false, system: { terrainMultiplier: 2 } }]
    };
    const swamp3x = {
      id: "swamp3",
      name: "Deep Swamp",
      shapes: [{ type: "rectangle", x: 200, y: 0, width: 200, height: 200 }],
      behaviors: [{ id: "b2", type: TACTICAL_REGION_TYPE, disabled: false, system: { terrainMultiplier: 3 } }]
    };
    globalThis.canvas = {
      ready: true,
      grid: { size: 100, distance: 5 },
      scene: { id: "scene-terrain", regions: [mud2x, swamp3x] },
      tokens: { placeables: [token] }
    };

    // Case 1: Foundry native cost ALREADY multiplied 2x (distance 10, cost 20) inside 2x region -> stays 20 (NEVER 40).
    const nativeAlreadyMultiplied = { x: 100, y: 0, elevation: 0, distance: 10, cost: 20, action: "walk" };
    assert.equal(waypointTerrainCost(token, nativeAlreadyMultiplied), 20);

    // Case 2: Foundry native cost unmultiplied (distance 10, cost 10) inside 2x region -> becomes 20 once.
    const unmultiplied = { x: 100, y: 0, elevation: 0, distance: 10, cost: 10, action: "walk" };
    assert.equal(waypointTerrainCost(token, unmultiplied), 20);

    // Case 3: Overlapping 2x and 3x regions -> takes max (3x = 30), applied once.
    const overlap = { x: 200, y: 0, elevation: 0, distance: 10, cost: 10, action: "walk" };
    assert.equal(waypointTerrainCost(token, overlap), 30);

    // End-to-end recordTokenMovement with UNMULTIPLIED native cost (20) inside 2x region -> records 40 ft. (2 actions)
    // while stanceRoundMovement records physical 20 ft.
    const dragUnmultiplied = {
      id: "reg-terrain-drag-unmult",
      method: "dragging",
      origin: { x: 0, y: 0, elevation: 0 },
      passed: {
        cost: 20,
        distance: 20,
        waypoints: [
          { x: 0, y: 0, cost: 0, distance: 0 },
          { x: 100, y: 0, cost: 20, distance: 20, action: "walk", movementId: "reg-terrain-drag-unmult" }
        ]
      }
    };
    await recordTokenMovement(token, dragUnmultiplied);
    assert.equal(tokenMovementState(token).feet, 40);
    assert.equal(own.flags.spycraft2.actions.used, 2);
    assert.equal(actor.system.stanceRoundMovement.feet, 20);

    // Sparse single-segment drag crossing intermediate mud (col 1..2 is 2x mud, col 3 is open ground) produces the
    // exact same cost as a square-by-square subdivided drag: 5 (col 1->2? Wait: col 0 -> col 1 (mud 10) + col 2 (mud 10) + col 3 (open 5) = 25).
    const mudStrip = {
      id: "mud-strip",
      name: "Mud Strip",
      shapes: [{ type: "rectangle", x: 100, y: 0, width: 200, height: 100 }],
      behaviors: [{ id: "b-strip", type: TACTICAL_REGION_TYPE, disabled: false, system: { terrainMultiplier: 2 } }]
    };
    const concealedMud = {
      id: "hidden-mud",
      name: "Concealed Quicksand",
      shapes: [{ type: "rectangle", x: 300, y: 0, width: 100, height: 100 }],
      behaviors: [
        {
          id: "b-hidden",
          type: TACTICAL_REGION_TYPE,
          disabled: false,
          system: { terrainMultiplier: 3, concealed: true }
        }
      ]
    };
    clearTacticalEnvironmentCache();
    globalThis.canvas.scene.regions = [mudStrip, concealedMud];

    const sparseCost = waypointTerrainCost(
      token,
      { x: 300, y: 0, elevation: 0, distance: 15, cost: 15, action: "walk" },
      { fromPoint: { x: 0, y: 0, elevation: 0 } }
    );
    const subdividedCost =
      waypointTerrainCost(
        token,
        { x: 100, y: 0, elevation: 0, distance: 5, cost: 5, action: "walk" },
        { fromPoint: { x: 0, y: 0, elevation: 0 } }
      ) +
      waypointTerrainCost(
        token,
        { x: 200, y: 0, elevation: 0, distance: 5, cost: 5, action: "walk" },
        { fromPoint: { x: 100, y: 0, elevation: 0 } }
      ) +
      waypointTerrainCost(
        token,
        { x: 300, y: 0, elevation: 0, distance: 5, cost: 5, action: "walk" },
        { fromPoint: { x: 200, y: 0, elevation: 0 } }
      );
    assert.equal(sparseCost, 25, "sparse drag charges 2x on intermediate mud squares and 1x on open destination");
    assert.equal(subdividedCost, sparseCost, "subdivided and sparse drags agree exactly");

    // Discounted, zero-cost, and absent native costs are handled accurately when no tactical multiplier > 1 applies.
    const discounted = waypointTerrainCost(
      token,
      { x: 400, y: 0, elevation: 0, distance: 10, cost: 5, action: "walk" },
      { fromPoint: { x: 300, y: 0, elevation: 0 } }
    );
    assert.equal(discounted, 5);
    assert.equal(
      waypointTerrainCost(
        token,
        { x: 400, y: 0, elevation: 0, distance: 5, cost: 0, action: "walk" },
        { fromPoint: { x: 300, y: 0, elevation: 0 } }
      ),
      0
    );
    assert.equal(
      waypointTerrainCost(
        token,
        { x: 400, y: 0, elevation: 0, distance: 5, action: "walk" },
        { fromPoint: { x: 300, y: 0, elevation: 0 } }
      ),
      5,
      "missing native cost falls back to physical distance"
    );
    assert.equal(
      waypointTerrainCost(
        token,
        { x: 400, y: 0, elevation: 0, distance: 5, cost: null, action: "walk" },
        { fromPoint: { x: 300, y: 0, elevation: 0 } }
      ),
      5,
      "null native cost falls back to physical distance"
    );

    // Disjoint native 2x terrain (col 0..1 ordinary for tactical) + tactical 2x terrain (col 1..2):
    // sparse drag (distance 10, native aggregate cost 15) and subdivided drag (10 + 10 = 20) agree at 20.
    const disjointTactical = {
      id: "disjoint-tact",
      name: "Tactical Mud",
      shapes: [{ type: "rectangle", x: 200, y: 0, width: 100, height: 100 }],
      behaviors: [{ id: "b-dt", type: TACTICAL_REGION_TYPE, disabled: false, system: { terrainMultiplier: 2 } }]
    };
    clearTacticalEnvironmentCache();
    globalThis.canvas.scene.regions = [disjointTactical];
    const sparseDisjoint = waypointTerrainCost(
      token,
      { x: 200, y: 0, elevation: 0, distance: 10, cost: 15, action: "walk" },
      { fromPoint: { x: 0, y: 0, elevation: 0 } }
    );
    assert.equal(sparseDisjoint, 20, "sparse drag preserves disjoint native terrain surcharge + tactical surcharge");

    // Overlapping separate native modifyMovementCost Region + tactical 2x Region on square 2:
    // sparse drag (distance 10, native cost 15) must stay 15 (NOT 20), matching subdivided drag.
    const separateNativeRegion = {
      id: "native-only",
      name: "Native Mud",
      shapes: [{ type: "rectangle", x: 200, y: 0, width: 100, height: 100 }],
      behaviors: [{ id: "b-nat", type: "modifyMovementCost", disabled: false, system: {} }]
    };
    clearTacticalEnvironmentCache();
    globalThis.canvas.scene.regions = [disjointTactical, separateNativeRegion];
    const sparseOverlappingNative = waypointTerrainCost(
      token,
      { x: 200, y: 0, elevation: 0, distance: 10, cost: 15, action: "walk" },
      { fromPoint: { x: 0, y: 0, elevation: 0 } }
    );
    assert.equal(
      sparseOverlappingNative,
      15,
      "overlapping separate native modifyMovementCost region prevents double-charging"
    );

    // Alternating 5/10 diagonal drag: 2 diagonal steps (1st = 5 ft. ordinary, 2nd = 10 ft. in 2x tactical mud)
    // costs 5 + 20 = 25 ft. for both sparse (distance 15) and subdivided drags.
    const diagMud = {
      id: "diag-mud",
      name: "Diagonal Mud",
      shapes: [{ type: "rectangle", x: 200, y: 200, width: 100, height: 100 }],
      behaviors: [{ id: "b-dm", type: TACTICAL_REGION_TYPE, disabled: false, system: { terrainMultiplier: 2 } }]
    };
    clearTacticalEnvironmentCache();
    globalThis.canvas.grid.diagonals = 4;
    globalThis.canvas.scene.regions = [diagMud];
    const sparseDiag = waypointTerrainCost(
      token,
      { x: 200, y: 200, elevation: 0, distance: 15, cost: 15, action: "walk" },
      { fromPoint: { x: 0, y: 0, elevation: 0 } }
    );
    const subdividedDiag =
      waypointTerrainCost(
        token,
        { x: 100, y: 100, elevation: 0, distance: 5, cost: 5, action: "walk" },
        { fromPoint: { x: 0, y: 0, elevation: 0 }, priorDiagonals: 0 }
      ) +
      waypointTerrainCost(
        token,
        { x: 200, y: 200, elevation: 0, distance: 10, cost: 10, action: "walk" },
        { fromPoint: { x: 100, y: 100, elevation: 0 }, priorDiagonals: 1 }
      );
    assert.equal(sparseDiag, 25, "sparse alternating diagonal drag charges 5 + 2*10 = 25 ft.");
    assert.equal(subdividedDiag, sparseDiag, "subdivided alternating diagonal drag matches sparse drag");

    // Partially overlapping native 2x (steps 1-2) + tactical 2x (steps 2-3):
    // sparse 3-step drag (distance 15, native cost 25) must charge 30, matching subdivided (10 + 10 + 10 = 30).
    const nativeSteps12 = {
      id: "nat-12",
      name: "Native 1-2",
      shapes: [{ type: "rectangle", x: 100, y: 0, width: 200, height: 100 }],
      behaviors: [{ id: "b-n12", type: "modifyMovementCost", disabled: false, system: {} }]
    };
    const tacticalSteps23 = {
      id: "tact-23",
      name: "Tactical 2-3",
      shapes: [{ type: "rectangle", x: 200, y: 0, width: 200, height: 100 }],
      behaviors: [{ id: "b-t23", type: TACTICAL_REGION_TYPE, disabled: false, system: { terrainMultiplier: 2 } }]
    };
    clearTacticalEnvironmentCache();
    globalThis.canvas.scene.regions = [nativeSteps12, tacticalSteps23];
    const sparsePartialOverlap = waypointTerrainCost(
      token,
      { x: 300, y: 0, elevation: 0, distance: 15, cost: 25, action: "walk" },
      { fromPoint: { x: 0, y: 0, elevation: 0 } }
    );
    assert.equal(sparsePartialOverlap, 30, "partially overlapping native + tactical terrain charges 30 ft.");

    // Stronger tactical 3x on step 1 overlapping native 2x on steps 1-2:
    // sparse 2-step drag (distance 10, native cost 20) combines per step: max(10, 15) + max(10, 5) = 25.
    const tactical3xStep1 = {
      id: "tact-3x-s1",
      name: "Tactical 3x Step 1",
      shapes: [{ type: "rectangle", x: 100, y: 0, width: 100, height: 100 }],
      behaviors: [{ id: "b-t3", type: TACTICAL_REGION_TYPE, disabled: false, system: { terrainMultiplier: 3 } }]
    };
    clearTacticalEnvironmentCache();
    globalThis.canvas.scene.regions = [nativeSteps12, tactical3xStep1];
    const sparseStrongerOverlap = waypointTerrainCost(
      token,
      { x: 200, y: 0, elevation: 0, distance: 10, cost: 20, action: "walk" },
      { fromPoint: { x: 0, y: 0, elevation: 0 } }
    );
    assert.equal(sparseStrongerOverlap, 25, "stronger tactical 3x on step 1 + native 2x on steps 1-2 charges 25 ft.");

    // Ruler deducts terrain-adjusted historical receipt (20 ft.) before adding back history + new step (10 ft.) = 30 ft.
    clearTacticalEnvironmentCache();
    globalThis.canvas.scene.regions = [mud2x];
    own.flags.spycraft2 = {
      movement: { key: "1:0", feet: 20, receipts: { hist1: 20 }, physicalReceipts: { hist1: 10 } }
    };
    const HistRuler = movementRulerClass(
      class {
        constructor(tok) {
          this.token = tok;
        }
        _preparePath() {}
      }
    );
    const histRuler = new HistRuler({ document: token });
    const h0 = { x: 0, y: 0, cost: 0, distance: 0, action: "walk", stage: "passed", movementId: "hist1" };
    const h1 = {
      x: 200,
      y: 0,
      cost: 10,
      distance: 10,
      action: "walk",
      stage: "passed",
      movementId: "hist1",
      previous: h0
    };
    const h2 = { x: 300, y: 0, cost: 5, distance: 5, action: "walk", stage: "pending", previous: h1 };
    histRuler._preparePath([h0, h1, h2]);
    assert.equal(h2.sc2Feet, 30, "ruler deducts terrain-adjusted historical receipt (20) so total is 30, not 40");

    // Vertical climb from elevation 0 to 15 through a 2x region spanning elevations 4..11 charges 25 ft.
    // (steps at elev 5 -> 10 ft., elev 10 -> 10 ft., elev 15 -> 5 ft. = 25 ft.).
    const midAirMud = {
      id: "mid-air-mud",
      name: "Dense Updraft",
      elevation: { bottom: 4, top: 11 },
      shapes: [{ type: "rectangle", x: 0, y: 0, width: 200, height: 200 }],
      behaviors: [{ id: "b-air", type: TACTICAL_REGION_TYPE, disabled: false, system: { terrainMultiplier: 2 } }]
    };
    clearTacticalEnvironmentCache();
    globalThis.canvas.scene.regions = [midAirMud];
    const verticalCost = waypointTerrainCost(
      token,
      { x: 0, y: 0, elevation: 15, distance: 15, cost: 15, action: "walk" },
      { fromPoint: { x: 0, y: 0, elevation: 0 } }
    );
    assert.equal(verticalCost, 25, "vertical movement samples intermediate elevation-bounded terrain");

    // Native discount on non-tactical step 1 (cost 2.5) + tactical 2x on step 2 (cost 10) -> total 12.5 (not 15).
    clearTacticalEnvironmentCache();
    globalThis.canvas.scene.regions = [disjointTactical];
    const discountedMixed = waypointTerrainCost(
      token,
      { x: 200, y: 0, elevation: 0, distance: 10, cost: 7.5, action: "walk" },
      { fromPoint: { x: 0, y: 0, elevation: 0 } }
    );
    assert.equal(discountedMixed, 12.5, "preserves native discount on ordinary step when combining with tactical step");

    // Movement ruler carries alternating diagonal parity across waypoints identically to validation/recording:
    // Waypoint 1 = 1st diagonal (5 ft. open), Waypoint 2 = 2nd+3rd diagonals (10 ft. in 2x mud + 5 ft. open = 25 ft.) -> total 30 ft.
    const diag2Mud = {
      id: "diag2-mud",
      name: "Second Diagonal Mud",
      shapes: [{ type: "rectangle", x: 200, y: 200, width: 100, height: 100 }],
      behaviors: [{ id: "b-d2", type: TACTICAL_REGION_TYPE, disabled: false, system: { terrainMultiplier: 2 } }]
    };
    clearTacticalEnvironmentCache();
    globalThis.canvas.scene.regions = [diag2Mud];
    own.flags.spycraft2 = {};
    const Ruler = movementRulerClass(
      class {
        constructor(tok) {
          this.token = tok;
        }
        _preparePath() {}
      }
    );
    const ruler = new Ruler({ document: token });
    const wp0 = { x: 0, y: 0, cost: 0, distance: 0, action: "walk", stage: "pending" };
    const wp1 = { x: 100, y: 100, cost: 5, distance: 5, action: "walk", stage: "pending", previous: wp0 };
    const wp2 = { x: 300, y: 300, cost: 15, distance: 15, action: "walk", stage: "pending", previous: wp1 };
    const rulerPath = [wp0, wp1, wp2];
    ruler._preparePath(rulerPath);
    assert.equal(wp2.sc2Feet, 30, "ruler carries prior diagonal parity so 2nd diagonal in 2x mud costs 20 (total 30)");

    // Unsnapped horizontal movement from (0,60) to (200,60) travels along center y=110 and avoids a strip at y=140..160.
    const lowStrip = {
      id: "low-strip",
      name: "Low Strip",
      shapes: [{ type: "rectangle", x: 0, y: 140, width: 300, height: 20 }],
      behaviors: [{ id: "b-ls", type: TACTICAL_REGION_TYPE, disabled: false, system: { terrainMultiplier: 2 } }]
    };
    clearTacticalEnvironmentCache();
    globalThis.canvas.scene.regions = [lowStrip];
    const unsnappedCost = waypointTerrainCost(
      token,
      { x: 200, y: 60, elevation: 0, distance: 10, cost: 10, action: "walk" },
      { fromPoint: { x: 0, y: 60, elevation: 0 } }
    );
    assert.equal(unsnappedCost, 10, "unsnapped interpolation stays on actual path y=110 instead of snapping to y=150");

    // Concealed terrain uses consistent public costing across player validation and GM recording (non-stationary traversal).
    clearTacticalEnvironmentCache();
    globalThis.canvas.scene.regions = [concealedMud];
    own.flags.spycraft2 = {};
    const concealedDrag = {
      id: "concealed-drag",
      method: "dragging",
      origin: { x: 200, y: 0, elevation: 0 },
      passed: {
        cost: 5,
        distance: 5,
        waypoints: [
          { x: 200, y: 0, cost: 0, distance: 0 },
          { x: 300, y: 0, cost: 5, distance: 5, action: "walk", movementId: "concealed-drag" }
        ]
      }
    };
    globalThis.game.user.isGM = false;
    assert.notEqual(preTokenMovement(token, concealedDrag), false);
    globalThis.game.user.isGM = true;
    await recordTokenMovement(token, concealedDrag);
    assert.equal(tokenMovementState(token).feet, 5, "GM recorder agrees with player validation on concealed terrain");
  } finally {
    clearTacticalEnvironmentCache();
    globalThis.canvas = prevCanvas;
  }
});

test("#891 walking, ruler history, and multiple moves in one turn across a round change", async t => {
  const { token, own, actor, combat } = setup(t);
  let updates = 0;
  const rawUpdate = own.update;
  own.update = async patch => {
    updates++;
    return rawUpdate(patch);
  };
  // Round 1: two moves add up, plus a HUD action reservation from an earlier attack.
  own.flags.spycraft2 = { actions: { round: 1, used: 1, sources: ["Attack"], reservations: ["hud-r1"] } };
  await recordTokenMovement(token, move("r1m1", 15));
  await recordTokenMovement(token, move("r1m2", 10));
  assert.equal(tokenMovementState(token).feet, 25);
  assert.deepEqual(own.flags.spycraft2.actions.reservations, ["hud-r1"], "same-round reservations persist");
  assert.deepEqual(own.flags.spycraft2.movement.receipts, { r1m1: 15, r1m2: 10 });
  assert.deepEqual(own.flags.spycraft2.movement.physicalReceipts, { r1m1: 15, r1m2: 10 });
  assert.deepEqual(actor.flags.spycraft2.movementStanceReceipts, { key: "fight:1", receipts: { r1m1: 15, r1m2: 10 } });
  assert.deepEqual(actor.system.stanceRoundMovement, { version: 1, key: "fight:1", feet: 25 });

  // Round 2: first move replaces the movement, stance receipts, and actions records in one combatant write.
  combat.round = 2;
  updates = 0;
  await recordTokenMovement(token, move("r2m1", 10));
  assert.equal(updates, 1, "movement and actions stay in a single combatant update");
  assert.deepEqual(own.flags.spycraft2.movement.receipts, { r2m1: 10 });
  assert.deepEqual(own.flags.spycraft2.movement.physicalReceipts, { r2m1: 10 });
  assert.equal("reservations" in own.flags.spycraft2.actions, false, "round 1 action reservations do not leak");
  assert.deepEqual(actor.flags.spycraft2.movementStanceReceipts, { key: "fight:2", receipts: { r2m1: 10 } });
  assert.deepEqual(actor.system.stanceRoundMovement, { version: 1, key: "fight:2", feet: 10 });

  // Ruler with a passed Round 1 waypoint still in history must not count r1m1 as Round 2 distance.
  const ruler = new (movementRulerClass(BaseRuler))();
  ruler.token = { document: token };
  const p0 = { x: 0, y: 0, elevation: 0, center: { x: 0, y: 0 }, cost: 0, stage: "passed", action: "walk" };
  const p1 = {
    ...p0,
    x: 300,
    center: { x: 300, y: 0 },
    cost: 15,
    distance: 15,
    stage: "passed",
    movementId: "r1m1",
    previous: p0
  };
  const p2 = {
    ...p0,
    x: 500,
    center: { x: 500, y: 0 },
    cost: 10,
    distance: 10,
    stage: "passed",
    movementId: "r2m1",
    previous: p1
  };
  const p3 = {
    ...p0,
    x: 700,
    center: { x: 700, y: 0 },
    cost: 10,
    distance: 10,
    stage: "planned",
    previous: p2
  };
  p0.next = p1;
  p1.next = p2;
  p2.next = p3;
  ruler._preparePath([p0, p1, p2, p3]);
  assert.equal(p3.sc2Feet, 20, "ruler counts only round 2's 10 ft. + planned 10 ft., not stale round 1 history");

  // Second move in Round 2 still adds up with r2m1.
  await recordTokenMovement(token, move("r2m2", 15));
  assert.equal(tokenMovementState(token).feet, 25);
  assert.deepEqual(own.flags.spycraft2.movement.receipts, { r2m1: 10, r2m2: 15 });
  assert.deepEqual(actor.flags.spycraft2.movementStanceReceipts, { key: "fight:2", receipts: { r2m1: 10, r2m2: 15 } });
  assert.equal(actor.system.stanceRoundMovement.feet, 25);
});

test("#891 Run turns and heading do not carry over from an earlier round", async t => {
  const { token, own, actor, combat } = setup(t);
  actor.system.canRun = true;
  // Round 1: Run with two 45-degree turns (east -> northeast -> north).
  const r1 = {
    id: "run-r1",
    method: "dragging",
    origin: { x: 0, y: 0 },
    passed: {
      cost: 30,
      distance: 30,
      waypoints: [
        { x: 0, y: 0, cost: 0, distance: 0 },
        { x: 200, y: 0, cost: 10, distance: 10, action: RUN_ACTION, movementId: "run-r1" },
        { x: 400, y: -200, cost: 10, distance: 10, action: RUN_ACTION, movementId: "run-r1" },
        { x: 400, y: -400, cost: 10, distance: 10, action: RUN_ACTION, movementId: "run-r1" }
      ]
    }
  };
  assert.notEqual(preTokenMovement(token, r1), false);
  await recordTokenMovement(token, r1);
  assert.deepEqual(own.flags.spycraft2.movement.modeTurns, [45, 45]);
  assert.deepEqual(Object.keys(own.flags.spycraft2.movement.modeTurnsByMovement), ["run-r1"]);

  // Round 2: new Run starts straight, then turns 45 degrees twice — must not inherit round 1's turns.
  combat.round = 2;
  const r2a = {
    id: "run-r2a",
    method: "dragging",
    origin: { x: 400, y: -400 },
    passed: {
      cost: 10,
      distance: 10,
      waypoints: [
        { x: 400, y: -400, cost: 0, distance: 0 },
        { x: 600, y: -400, cost: 10, distance: 10, action: RUN_ACTION, movementId: "run-r2a" }
      ]
    }
  };
  await recordTokenMovement(token, r2a);
  assert.deepEqual(Object.keys(own.flags.spycraft2.movement.modeTurnsByMovement), ["run-r2a"]);
  assert.deepEqual(Object.keys(own.flags.spycraft2.movement.modeHeadingByMovement), ["run-r2a"]);

  const r2b = {
    id: "run-r2b",
    method: "dragging",
    origin: { x: 600, y: -400 },
    passed: {
      cost: 10,
      distance: 10,
      waypoints: [
        { x: 600, y: -400, cost: 0, distance: 0 },
        { x: 800, y: -600, cost: 10, distance: 10, action: RUN_ACTION, movementId: "run-r2b" }
      ]
    }
  };
  assert.notEqual(preTokenMovement(token, r2b), false);
  await recordTokenMovement(token, r2b);
  assert.deepEqual(own.flags.spycraft2.movement.modeTurns, [45]);

  const r2c = {
    id: "run-r2c",
    method: "dragging",
    origin: { x: 800, y: -600 },
    passed: {
      cost: 10,
      distance: 10,
      waypoints: [
        { x: 800, y: -600, cost: 0, distance: 0 },
        { x: 800, y: -800, cost: 10, distance: 10, action: RUN_ACTION, movementId: "run-r2c" }
      ]
    }
  };
  assert.notEqual(preTokenMovement(token, r2c), false, "second legal 45-degree turn in round 2 must be allowed");
  await recordTokenMovement(token, r2c);
  assert.deepEqual(own.flags.spycraft2.movement.modeTurns, [45, 45]);
  assert.deepEqual(Object.keys(own.flags.spycraft2.movement.modeTurnsByMovement), ["run-r2a", "run-r2b", "run-r2c"]);
});

test("#891 Withdraw, free 5-ft. step, readied move, Total Defense, and pre-fix merged records clear cleanly across rounds", async t => {
  const { token, own, actor, combat } = setup(t);

  // Withdraw in round 1 -> standard move in round 2.
  const wd = {
    id: "wd-r1",
    method: "dragging",
    origin: { x: 0, y: 0 },
    passed: {
      cost: 15,
      distance: 15,
      waypoints: [
        { x: 0, y: 0, cost: 0, distance: 0 },
        { x: 300, y: 0, cost: 15, distance: 15, action: WITHDRAW_ACTION, movementId: "wd-r1" }
      ]
    }
  };
  await recordTokenMovement(token, wd);
  assert.equal(own.flags.spycraft2.movement.mode, "withdraw");
  combat.round = 2;
  await recordTokenMovement(token, move("walk-r2", 10));
  assert.equal(own.flags.spycraft2.movement.mode, null);
  assert.deepEqual(own.flags.spycraft2.movement.receipts, { "walk-r2": 10 });

  // Free 5-ft. step in round 3 -> normal move in round 4.
  combat.round = 3;
  await recordTokenMovement(token, move("step-r3", 5));
  assert.equal(own.flags.spycraft2.movement.bonusStepUsed, true);
  combat.round = 4;
  await recordTokenMovement(token, move("walk-r4", 15));
  assert.equal(own.flags.spycraft2.movement.bonusStepUsed, false);
  assert.equal(own.flags.spycraft2.movement.bonusStepOrigin, null);
  assert.deepEqual(own.flags.spycraft2.movement.receipts, { "walk-r4": 15 });

  // Readied move in round 5 -> on-turn move in round 6 must not carry ready: true.
  combat.round = 5;
  combat.combatant = { id: "other" };
  own.flags.spycraft2.readiedTriggered = { round: 5, turn: 0, used: false, lapsed: false };
  await recordTokenMovement(token, move("ready-r5", 10));
  assert.equal(own.flags.spycraft2.movement.ready, true);
  combat.round = 6;
  combat.combatant = own;
  await recordTokenMovement(token, move("walk-r6", 10));
  assert.equal("ready" in own.flags.spycraft2.movement, false, "ready flag does not carry into next round");
  assert.deepEqual(own.flags.spycraft2.movement.receipts, { "walk-r6": 10 });

  // Total Defense in round 7 -> normal moves in round 8 must not carry totalDefenseRound/totalDefenseBonus.
  combat.round = 7;
  const td = {
    id: "td-r7",
    method: "dragging",
    passed: {
      cost: 10,
      distance: 10,
      waypoints: [
        { cost: 0, distance: 0 },
        { cost: 10, distance: 10, action: TOTAL_DEFENSE_ACTION, movementId: "td-r7" }
      ]
    }
  };
  await recordTokenMovement(token, td);
  assert.equal(own.flags.spycraft2.movement.totalDefenseRound, 7);
  assert.equal(own.flags.spycraft2.movement.totalDefenseBonus, 4);
  combat.round = 8;
  await recordTokenMovement(token, move("walk-r8a", 10));
  assert.equal("totalDefenseRound" in own.flags.spycraft2.movement, false);
  assert.equal("totalDefenseBonus" in own.flags.spycraft2.movement, false);
  await recordTokenMovement(token, move("walk-r8b", 10));
  assert.equal("totalDefenseRound" in own.flags.spycraft2.movement, false);
  assert.equal("totalDefenseBonus" in own.flags.spycraft2.movement, false);

  // Pre-existing merged record left over from before the fix is cleaned up on the next write without migration.
  own.flags.spycraft2.movement = {
    key: "8:0",
    feet: 20,
    receipts: { old1: 10, old2: 20, "walk-r8a": 10 },
    physicalReceipts: { old1: 10, old2: 20 },
    modeTurnsByMovement: { oldRun: [45, 45] },
    modeHeadingByMovement: { oldRun: 0 },
    ready: true,
    totalDefenseRound: 7,
    totalDefenseBonus: 4
  };
  actor.flags.spycraft2.movementStanceReceipts = {
    key: "fight:8",
    receipts: { old1: 10, old2: 20 }
  };
  combat.round = 9;
  await recordTokenMovement(token, move("clean-r9", 10));
  assert.deepEqual(own.flags.spycraft2.movement.receipts, { "clean-r9": 10 });
  assert.deepEqual(own.flags.spycraft2.movement.physicalReceipts, { "clean-r9": 10 });
  assert.deepEqual(own.flags.spycraft2.movement.modeTurnsByMovement, {});
  assert.deepEqual(own.flags.spycraft2.movement.modeHeadingByMovement, {});
  assert.equal("ready" in own.flags.spycraft2.movement, false);
  assert.equal("totalDefenseRound" in own.flags.spycraft2.movement, false);
  assert.equal("totalDefenseBonus" in own.flags.spycraft2.movement, false);
  assert.deepEqual(actor.flags.spycraft2.movementStanceReceipts, { key: "fight:9", receipts: { "clean-r9": 10 } });
});

test("#891 ForcedReplacement operators and Undo optimistic checks work cleanly across rounds", async t => {
  const { token, own, actor, combat } = setup(t);
  const prevOperators = globalThis.foundry.data?.operators;
  globalThis.foundry.data = {
    ...(globalThis.foundry.data ?? {}),
    operators: {
      ForcedReplacement: { create: value => ({ __forcedReplacement: true, value }) },
      ForcedDeletion: { create: () => ({ __forcedDeletion: true }) }
    }
  };
  t.after(() => {
    if (!globalThis.foundry?.data) return;
    if (prevOperators === undefined) delete globalThis.foundry.data.operators;
    else globalThis.foundry.data.operators = prevOperators;
  });

  // Wire up minimal Undo environment for actor + combatant.
  actor.name = "Agent";
  actor.effects = Object.assign([], { get: () => undefined });
  actor.toObject = () => structuredClone({ system: actor.system, flags: actor.flags });
  const combats = Object.assign([combat], { get: id => (id === combat.id ? combat : undefined) });
  combat.combatants = Object.assign([own], { get: id => (id === own.id ? own : undefined) });
  game.combats = combats;
  const prevFromUuid = globalThis.fromUuid;
  globalThis.fromUuid = async uuid => (uuid === actor.uuid ? actor : null);
  const createdMessages = [];
  const prevChatMessage = globalThis.ChatMessage;
  globalThis.ChatMessage = {
    create: async data => {
      const msg = {
        id: `m${createdMessages.length + 1}`,
        uuid: `ChatMessage.m${createdMessages.length + 1}`,
        author: game.user,
        isAuthor: true,
        flags: structuredClone(data.flags ?? {}),
        update: async patch => apply(msg, patch)
      };
      createdMessages.push(msg);
      return msg;
    }
  };
  t.after(() => {
    globalThis.fromUuid = prevFromUuid;
    globalThis.ChatMessage = prevChatMessage;
  });

  // Round 1 movement leaves round 1 records.
  await recordTokenMovement(token, move("op-r1", 15));
  assert.deepEqual(own.flags.spycraft2.movement.receipts, { "op-r1": 15 });
  assert.deepEqual(actor.flags.spycraft2.movementStanceReceipts, { key: "fight:1", receipts: { "op-r1": 15 } });

  // Round 2 step wrapped in withUndo: records clean replacement and Undo restores exact Round 1 actor/combatant state.
  combat.round = 2;
  await withUndo([actor], "Round 2 move", () => recordTokenMovement(token, move("op-r2", 10)));
  assert.deepEqual(own.flags.spycraft2.movement.receipts, { "op-r2": 10 });
  assert.deepEqual(actor.flags.spycraft2.movementStanceReceipts, { key: "fight:2", receipts: { "op-r2": 10 } });
  assert.equal(own.flags.spycraft2.actions.round, 2);
  assert.equal(own.flags.spycraft2.actions.used, 1);

  const undoNote = createdMessages.at(-1);
  assert.ok(undoNote, "Undo note created");
  await applyUndo(undoNote);
  assert.deepEqual(actor.flags.spycraft2.movementStanceReceipts, { key: "fight:1", receipts: { "op-r1": 15 } });
  assert.deepEqual(actor.system.stanceRoundMovement, { version: 1, key: "fight:1", feet: 15 });
  assert.equal(own.flags.spycraft2.actions.round, 1);
  assert.equal(own.flags.spycraft2.actions.used, 1);

  // Optimistic check: if a later action spend changes combatant.flags.spycraft2.actions after the step,
  // Undo keeps the later combatant action spend rather than overwriting it.
  combat.round = 3;
  await withUndo([actor], "Round 3 move", () => recordTokenMovement(token, move("op-r3", 10)));
  const undoNote3 = createdMessages.at(-1);
  own.flags.spycraft2.actions = { round: 3, used: 2, sources: ["Standard Move", "Attack"] };
  await applyUndo(undoNote3);
  assert.deepEqual(own.flags.spycraft2.actions, { round: 3, used: 2, sources: ["Standard Move", "Attack"] });
  // Round 2 was already undone above, so Round 3's Undo restores the actor's stance receipts back to Round 1.
  assert.deepEqual(actor.flags.spycraft2.movementStanceReceipts, { key: "fight:1", receipts: { "op-r1": 15 } });
});
