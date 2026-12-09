import test from "node:test";
import assert from "node:assert/strict";
import {
  GRAPPLE_DIRECTIONS,
  grappleBenefitMoves,
  grappleGridStep,
  grappleMovePlan,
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

test("the grid must be square, in feet, with a whole-pixel 5-ft. step", () => {
  assert.equal(grappleGridStep(grid), 100);
  assert.equal(grappleGridStep({ ...grid, size: 140, distance: 10 }), 70);
  refused(() => grappleGridStep({ ...grid, type: 2 }), /square grid/);
  refused(() => grappleGridStep({ ...grid, units: "m" }), /square grid/);
  refused(() => grappleGridStep({ ...grid, size: 100, distance: 3 }), /whole-pixel/);
});

test("the winner of an opening grapple steps into the adjacent opponent's square", () => {
  const plan = grappleMovePlan("enter", frame({ mover: token("A", 5, 5), target: token("B", 6, 6) }));
  assert.deepEqual(plan.moves, [{ uuid: "A", name: "A", from: { x: 500, y: 500 }, to: { x: 600, y: 600 } }]);
  assert.equal(plan.feet, 5);
  refused(() => grappleMovePlan("enter", frame({ mover: token("A", 5, 5), target: token("B", 7, 5) })), /not adjacent/);
  refused(
    () => grappleMovePlan("enter", frame({ mover: token("A", 6, 5), target: token("B", 6, 5) })),
    /already shares/
  );
});

test("Move takes a 5-ft. step with every held opponent; a Standard Move needs them all pinned", () => {
  const mover = token("A", 6, 5),
    held = token("B", 6, 5, ["held"]);
  const plan = grappleMovePlan("step", frame({ mover, carried: [held], direction: "w" }));
  assert.deepEqual(
    plan.moves.map(m => [m.uuid, m.to]),
    [
      ["A", { x: 500, y: 500 }],
      ["B", { x: 500, y: 500 }]
    ]
  );
  refused(
    () => grappleMovePlan("standard", frame({ mover, carried: [held], direction: "w", squares: 2, speed: 30 })),
    /pinned/
  );
  const pinned = token("B", 6, 5, ["held", "pinned"]);
  const run = grappleMovePlan("standard", frame({ mover, carried: [pinned], direction: "s", squares: 3, speed: 30 }));
  assert.equal(run.feet, 15);
  assert.deepEqual(run.moves[1].to, { x: 600, y: 800 });
  refused(
    () => grappleMovePlan("standard", frame({ mover, carried: [pinned], direction: "s", squares: 7, speed: 30 })),
    /more than this character's Speed/
  );
  refused(
    () => grappleMovePlan("step", frame({ mover, carried: [token("B", 6, 5)], direction: "w" })),
    /held or pinned/
  );
  refused(
    () => grappleMovePlan("step", frame({ mover, carried: [token("B", 7, 5, ["held"])], direction: "w" })),
    /share the grapple square/
  );
});

test("a step is always one square, whatever squares are asked for", () => {
  const plan = grappleMovePlan(
    "step",
    frame({ mover: token("A", 6, 5), carried: [token("B", 6, 5, ["held"])], direction: "e", squares: 4 })
  );
  assert.equal(plan.squares, 1);
  assert.deepEqual(plan.moves[0].to, { x: 700, y: 500 });
});

test("Throw puts the opponent in an unoccupied square next to the grapple square", () => {
  const mover = token("A", 6, 5),
    target = token("B", 6, 5);
  const plan = grappleMovePlan("throw", frame({ mover, target, direction: "ne", others: [token("C", 7, 5)] }));
  assert.deepEqual(plan.moves, [{ uuid: "B", name: "B", from: { x: 600, y: 500 }, to: { x: 700, y: 400 } }]);
  refused(
    () => grappleMovePlan("throw", frame({ mover, target, direction: "e", others: [token("C", 7, 5)] })),
    /C occupies the destination square/
  );
  refused(() => grappleMovePlan("throw", frame({ mover, target: token("B", 7, 5), direction: "e" })), /share/);
});

test("Escape moves the freed participant 5 ft. or more, up to Speed, never onto another token", () => {
  const mover = token("B", 6, 5),
    grappler = token("A", 6, 5);
  const plan = grappleMovePlan("escape", frame({ mover, others: [grappler], direction: "n", squares: 2, speed: 30 }));
  assert.deepEqual(plan.moves[0].to, { x: 600, y: 300 });
  refused(
    () => grappleMovePlan("escape", frame({ mover, others: [grappler], direction: "n", squares: 0, speed: 30 })),
    /1 or more/
  );
  refused(
    () =>
      grappleMovePlan(
        "escape",
        frame({ mover, others: [grappler, token("C", 6, 4)], direction: "n", squares: 1, speed: 30 })
      ),
    /occupies/
  );
  refused(() => grappleMovePlan("escape", frame({ mover, direction: "n", speed: 0 })), /Speed/);
});

test("no planned move leaves the scene, and a direction is required", () => {
  const mover = token("A", 0, 0),
    held = token("B", 0, 0, ["held"]);
  refused(() => grappleMovePlan("step", frame({ mover, carried: [held], direction: "nw" })), /leave the scene/);
  refused(() => grappleMovePlan("step", frame({ mover, carried: [held], direction: "up" })), /direction/);
  refused(() => grappleMovePlan("fling", frame({ mover })), /listed grapple movement/);
  assert.equal(GRAPPLE_DIRECTIONS.length, 8);
});

test("larger tokens keep their footprint when they move", () => {
  const big = token("A", 4, 4, [], 2),
    held = token("B", 4, 4, ["held"]);
  const plan = grappleMovePlan(
    "step",
    frame({ mover: big, carried: [held], direction: "e", others: [token("C", 7, 5)] })
  );
  assert.deepEqual(plan.moves[0].to, { x: 500, y: 400 });
  refused(
    () => grappleMovePlan("step", frame({ mover: big, carried: [held], direction: "e", others: [token("C", 6, 5)] })),
    /occupies/
  );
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
