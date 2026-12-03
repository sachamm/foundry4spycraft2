import test from "node:test";
import assert from "node:assert/strict";
import { installFoundry } from "./lib/fake-foundry.mjs";
import {
  preTokenMovement,
  recordTokenMovement,
  movementRulerClass,
  tokenMovementState,
  FREE_MOVEMENT
} from "../module/apps/token-movement.mjs";

function apply(object, patch) {
  for (const [key, value] of Object.entries(patch)) {
    const parts = key.split(".");
    let target = object;
    for (const part of parts.slice(0, -1)) target = target[part] ??= {};
    target[parts.at(-1)] = value;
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

test("arrow steps and drags share Speed, cross into a second action, and reject excess before moving", async t => {
  const { token, own, world } = setup(t, { gm: false });
  for (let i = 0; i < 6; i++) {
    const movement = move(`step${i}`, 5, { method: "keyboard" });
    assert.notEqual(preTokenMovement(token, movement), false);
    await recordTokenMovement(token, movement);
    assert.equal(own.flags.spycraft2.actions.used, 1);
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
