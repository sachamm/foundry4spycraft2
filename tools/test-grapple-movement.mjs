import test from "node:test";
import assert from "node:assert/strict";
import {
  grappleBenefitMoves,
  grappleGridStep,
  grappleMoveOptions,
  grappleMovePlan,
  grappleOffsetFeet,
  grappleOptionAt,
  grappleTokenCentre,
  grappleWallBlocks
} from "../module/rules/grapple-movement.mjs";

const grid = { type: 1, size: 100, distance: 5, units: "ft" };
const sceneRect = { x: 0, y: 0, width: 2000, height: 1400 };
const token = (uuid, gx, gy, statuses = [], size = 1) => ({
  uuid,
  name: uuid,
  x: gx * 100,
  y: gy * 100,
  width: size,
  height: size,
  statuses
});
const frame = extra => ({ grid, sceneRect, ...extra });
const refused = (fn, pattern) => assert.throws(fn, error => error.name === "Refusal" && pattern.test(error.message));
const squares = options => options.map(o => `${o.lead.x / 100},${o.lead.y / 100}`).sort();

test("the grid must be square, in feet, with a whole-pixel 5-ft. step", () => {
  assert.equal(grappleGridStep(grid), 100);
  assert.equal(grappleGridStep({ ...grid, size: 140, distance: 10 }), 70);
  refused(() => grappleGridStep({ ...grid, type: 2 }), /square grid/);
  refused(() => grappleGridStep({ ...grid, units: "m" }), /square grid/);
  refused(() => grappleGridStep({ ...grid, size: 100, distance: 3 }), /whole-pixel/);
});

test("diagonals cost 5 ft., or every second one 10 ft. under the alternating rule", () => {
  assert.equal(grappleOffsetFeet(3, 3), 15);
  assert.equal(grappleOffsetFeet(3, 3, "alternating"), 20);
  assert.equal(grappleOffsetFeet(-4, 1, "alternating"), 20);
});

test("the winner of an opening grapple steps into the adjacent opponent's square", () => {
  const plan = grappleMovePlan("enter", frame({ mover: token("A", 5, 5), target: token("B", 6, 6) }));
  assert.deepEqual(plan.moves, [{ uuid: "A", name: "A", from: { x: 500, y: 500 }, to: { x: 600, y: 600 } }]);
  assert.deepEqual([plan.dx, plan.dy, plan.feet], [1, 1, 5]);
  refused(() => grappleMovePlan("enter", frame({ mover: token("A", 5, 5), target: token("B", 7, 5) })), /not adjacent/);
  refused(
    () => grappleMovePlan("enter", frame({ mover: token("A", 6, 5), target: token("B", 6, 5) })),
    /already shares/
  );
});

test("Move takes a 5-ft. step with every held opponent; a longer Move needs them all pinned", () => {
  const mover = token("A", 6, 5),
    held = token("B", 6, 5, ["held"]);
  const plan = grappleMovePlan("step", frame({ mover, carried: [held], dx: -1, dy: 0 }));
  assert.deepEqual(
    plan.moves.map(m => [m.uuid, m.to]),
    [
      ["A", { x: 500, y: 500 }],
      ["B", { x: 500, y: 500 }]
    ]
  );
  refused(() => grappleMovePlan("step", frame({ mover, carried: [held], dx: -2, dy: 0 })), /one square/);
  refused(() => grappleMovePlan("standard", frame({ mover, carried: [held], dx: -2, dy: 0, speed: 30 })), /pinned/);
  const pinned = token("B", 6, 5, ["held", "pinned"]);
  const run = grappleMovePlan("standard", frame({ mover, carried: [pinned], dx: 0, dy: 3, speed: 30 }));
  assert.equal(run.feet, 15);
  assert.deepEqual(run.moves[1].to, { x: 600, y: 800 });
  refused(
    () => grappleMovePlan("standard", frame({ mover, carried: [pinned], dx: 0, dy: 7, speed: 30 })),
    /more than this character's Speed/
  );
  refused(() => grappleMovePlan("step", frame({ mover, carried: [token("B", 6, 5)], dx: -1 })), /held or pinned/);
  refused(
    () => grappleMovePlan("step", frame({ mover, carried: [token("B", 7, 5, ["held"])], dx: -1 })),
    /share the grapple square/
  );
  refused(() => grappleMovePlan("step", frame({ mover, carried: [held] })), /Choose a square/);
});

test("Throw puts the opponent in an unoccupied square next to the grapple square", () => {
  const mover = token("A", 6, 5),
    target = token("B", 6, 5);
  const plan = grappleMovePlan("throw", frame({ mover, target, dx: 1, dy: -1, others: [token("C", 7, 5)] }));
  assert.deepEqual(plan.moves, [{ uuid: "B", name: "B", from: { x: 600, y: 500 }, to: { x: 700, y: 400 } }]);
  refused(
    () => grappleMovePlan("throw", frame({ mover, target, dx: 1, dy: 0, others: [token("C", 7, 5)] })),
    /C occupies the destination square/
  );
  refused(() => grappleMovePlan("throw", frame({ mover, target, dx: 2, dy: 0 })), /next to the grapple square/);
  refused(() => grappleMovePlan("throw", frame({ mover, target: token("B", 7, 5), dx: 1 })), /share/);
});

test("Escape moves the freed participant 5 ft. or more, up to Speed, never onto another token", () => {
  const mover = token("B", 6, 5),
    grappler = token("A", 6, 5);
  const plan = grappleMovePlan("escape", frame({ mover, others: [grappler], dx: 0, dy: -2, speed: 30 }));
  assert.deepEqual(plan.moves[0].to, { x: 600, y: 300 });
  refused(
    () => grappleMovePlan("escape", frame({ mover, others: [grappler, token("C", 6, 4)], dx: 0, dy: -1, speed: 30 })),
    /occupies/
  );
  refused(() => grappleMovePlan("escape", frame({ mover, dx: 0, dy: -1, speed: 0 })), /Speed/);
});

test("no planned move leaves the scene, and only listed movements are planned", () => {
  const mover = token("A", 0, 0),
    held = token("B", 0, 0, ["held"]);
  refused(() => grappleMovePlan("step", frame({ mover, carried: [held], dx: -1, dy: -1 })), /leave the scene/);
  refused(() => grappleMovePlan("fling", frame({ mover })), /listed grapple movement/);
});

test("larger tokens keep their footprint when they move", () => {
  const big = token("A", 4, 4, [], 2),
    held = token("B", 4, 4, ["held"]);
  const plan = grappleMovePlan("step", frame({ mover: big, carried: [held], dx: 1, others: [token("C", 7, 5)] }));
  assert.deepEqual(plan.moves[0].to, { x: 500, y: 400 });
  refused(
    () => grappleMovePlan("step", frame({ mover: big, carried: [held], dx: 1, others: [token("C", 6, 5)] })),
    /occupies/
  );
});

test("the legal squares are every open destination of the lead token", () => {
  const mover = token("A", 6, 5),
    target = token("B", 6, 5);
  // Throw: the eight neighbours, less the occupied one and any a wall stops.
  const thrown = grappleMoveOptions(["throw"], frame({ mover, target, others: [token("C", 7, 5)] }), plan =>
    plan.moves.some(m => m.to.y < 500)
  );
  assert.deepEqual(squares(thrown), ["5,5", "5,6", "6,6", "7,6"]);
  // Move with a held opponent: one square; pinned: anywhere within Speed, as a step where one square is enough.
  const held = token("B", 6, 5, ["held"]);
  assert.equal(grappleMoveOptions(["step", "standard"], frame({ mover, carried: [held], speed: 10 })).length, 8);
  const pinned = token("B", 6, 5, ["pinned"]);
  const run = grappleMoveOptions(["step", "standard"], frame({ mover, carried: [pinned], speed: 10 }));
  assert.equal(run.length, 24);
  assert.equal(run.filter(o => o.kind === "step").length, 8);
  // Enter: just the opponent's square.
  assert.deepEqual(
    squares(grappleMoveOptions(["enter"], frame({ mover: token("A", 5, 5), target: token("B", 6, 5) }))),
    ["6,5"]
  );
  // A click inside a highlighted square finds its plan.
  assert.equal(grappleOptionAt(thrown, { x: 560, y: 690 }, target, 100)?.lead.y, 600);
  assert.equal(grappleOptionAt(thrown, { x: 760, y: 550 }, target, 100), null);
});

test("walls that stop movement block the straight path; open doors and pass-through walls do not", () => {
  const from = grappleTokenCentre({ width: 1, height: 1 }, { x: 600, y: 500 }, 100),
    to = grappleTokenCentre({ width: 1, height: 1 }, { x: 600, y: 300 }, 100);
  assert.deepEqual(from, { x: 650, y: 550 });
  const wall = { c: [600, 400, 800, 400], move: 20, door: 0, ds: 0 };
  assert.equal(grappleWallBlocks(from, to, [wall]), true);
  assert.equal(grappleWallBlocks(from, to, [{ ...wall, move: 0 }]), false);
  assert.equal(grappleWallBlocks(from, to, [{ ...wall, door: 1, ds: 1 }]), false);
  assert.equal(grappleWallBlocks(from, to, [{ ...wall, door: 1, ds: 0 }]), true);
  assert.equal(grappleWallBlocks(from, { x: 650, y: 650 }, [wall]), false);
});

test("a benefits card offers movement for Move, Throw and Escape until each is made", () => {
  const award = { benefits: ["pin", "move", "throw"], winnerUuid: "A", loserUuid: "B" };
  assert.deepEqual(
    grappleBenefitMoves(award).map(row => [row.index, row.kinds]),
    [
      [1, ["step", "standard"]],
      [2, ["throw"]]
    ]
  );
  assert.deepEqual(
    grappleBenefitMoves(award, { "benefit-1": { kind: "step" } }).map(row => row.index),
    [2]
  );
  assert.deepEqual(grappleBenefitMoves(null), []);
});
