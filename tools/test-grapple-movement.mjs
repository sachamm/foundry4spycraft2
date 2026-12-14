import test from "node:test";
import assert from "node:assert/strict";
import {
  grappleBenefitMoves,
  grappleGridStep,
  grappleMoveOptions,
  grappleMovePlan,
  grappleNextOptionIndex,
  grappleOffsetFeet,
  grappleOptionAt,
  grappleStanceRefusal,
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

test("the grid must be square, in feet, with whole-pixel 5-ft. squares", () => {
  assert.equal(grappleGridStep(grid), 100);
  refused(() => grappleGridStep({ ...grid, size: 140, distance: 10 }), /5-ft\. grid squares/);
  refused(() => grappleGridStep({ ...grid, type: 2 }), /square grid/);
  refused(() => grappleGridStep({ ...grid, units: "m" }), /square grid/);
  refused(() => grappleGridStep({ ...grid, size: 100, distance: 3 }), /5-ft\. grid squares/);
  refused(() => grappleGridStep({ ...grid, size: 100.5 }), /whole-pixel/);
});

test("diagonals default to Spycraft's alternating rule (every second diagonal costs 10 ft.)", () => {
  assert.equal(grappleOffsetFeet(2, 2), 15);
  assert.equal(grappleOffsetFeet(3, 3), 20);
  assert.equal(grappleOffsetFeet(6, 6), 45);
  assert.equal(grappleOffsetFeet(3, 3, "equal"), 15);
  assert.equal(grappleOffsetFeet(-4, 1, "alternating"), 20);
  // Two diagonal squares cost 15 ft., exceeding Speed 10; six diagonals cost 45 ft., exceeding Speed 30.
  const mover = token("B", 6, 5);
  refused(() => grappleMovePlan("escape", frame({ mover, dx: 2, dy: -2, speed: 10 })), /15 ft\. is more than/);
  refused(() => grappleMovePlan("escape", frame({ mover, dx: 6, dy: -6, speed: 30 })), /45 ft\. is more than/);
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

test("Throw puts the opponent in an unoccupied square next to the grapple square, including large tokens", () => {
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

  // 2x2 thrower + 2x2 target at (4,4): shifting east by 2 squares lands at (6,4), adjacent to [4..6, 4..6].
  const bigMover = token("BigA", 4, 4, [], 2),
    bigTarget = token("BigB", 4, 4, [], 2);
  const bigThrow = grappleMovePlan("throw", frame({ mover: bigMover, target: bigTarget, dx: 2, dy: 0 }));
  assert.deepEqual(bigThrow.moves[0].to, { x: 600, y: 400 });
  const bigOptions = grappleMoveOptions(["throw"], frame({ mover: bigMover, target: bigTarget }));
  assert.ok(bigOptions.some(o => o.lead.x === 600 && o.lead.y === 400));
  assert.ok(bigOptions.some(o => o.lead.x === 200 && o.lead.y === 400));

  // 2x2 thrower at (4,4) + 1x1 target at (4,4): can throw east to (6,4) or south to (4,6) outside the 2x2 footprint.
  const smallTarget = token("SmallB", 4, 4, [], 1);
  const mixedOptions = grappleMoveOptions(["throw"], frame({ mover: bigMover, target: smallTarget }));
  assert.equal(mixedOptions.length, 12);
  assert.ok(mixedOptions.some(o => o.lead.x === 600 && o.lead.y === 400));
  assert.ok(mixedOptions.some(o => o.lead.x === 400 && o.lead.y === 600));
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

test("combat stances restrict voluntary grapple movement (Rooted and Forward Stance, p.187)", () => {
  const mover = token("A", 6, 5),
    pinned = token("B", 6, 5, ["held", "pinned"]);
  assert.ok(grappleStanceRefusal("escape", "rooted"));
  assert.equal(grappleStanceRefusal("throw", "rooted"), null);
  refused(
    () => grappleMovePlan("step", frame({ mover, carried: [pinned], dx: 1, stanceKey: "rooted" })),
    /Rooted Stance/
  );
  refused(() => grappleMovePlan("escape", frame({ mover, dx: 1, speed: 30, stanceKey: "rooted" })), /Rooted Stance/);
  // Throw moves the opponent, not the thrower, so Rooted Stance still permits Throw.
  assert.ok(grappleMovePlan("throw", frame({ mover, target: pinned, dx: 1, stanceKey: "rooted" })));
  // Forward Stance forbids Standard Move / Escape but still allows the bonus 5-ft. step.
  refused(
    () => grappleMovePlan("standard", frame({ mover, carried: [pinned], dx: 2, speed: 30, stanceKey: "forward" })),
    /Forward Stance/
  );
  refused(() => grappleMovePlan("escape", frame({ mover, dx: 1, speed: 30, stanceKey: "forward" })), /Forward Stance/);
  assert.ok(grappleMovePlan("step", frame({ mover, carried: [pinned], dx: 1, stanceKey: "forward" })));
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
  // Move with a held opponent: one square; pinned: anywhere within Speed (alternating diagonals exclude 2-diagonal corners at Speed 10).
  const held = token("B", 6, 5, ["held"]);
  assert.equal(grappleMoveOptions(["step", "standard"], frame({ mover, carried: [held], speed: 10 })).length, 8);
  const pinned = token("B", 6, 5, ["pinned"]);
  const run = grappleMoveOptions(["step", "standard"], frame({ mover, carried: [pinned], speed: 10 }));
  assert.equal(run.length, 20);
  assert.equal(run.filter(o => o.kind === "step").length, 8);
  // Enter: just the opponent's square.
  assert.deepEqual(
    squares(grappleMoveOptions(["enter"], frame({ mover: token("A", 5, 5), target: token("B", 6, 5) }))),
    ["6,5"]
  );
  // A click inside a highlighted square finds its plan.
  assert.equal(grappleOptionAt(thrown, { x: 560, y: 690 }, target, 100)?.lead.y, 600);
  assert.equal(grappleOptionAt(thrown, { x: 760, y: 550 }, target, 100), null);
  // Keyboard selection navigates highlighted squares via Arrow keys and Tab.
  const idxRight = grappleNextOptionIndex(thrown, 0, "ArrowRight");
  assert.notEqual(idxRight, 0);
  assert.equal(grappleNextOptionIndex(thrown, 0, "Tab"), 1);
  assert.equal(grappleNextOptionIndex(thrown, 0, "Tab", true), thrown.length - 1);
});

test("walls stop straight crossings, joined corners and split wall endpoints; open doors and pass-through walls do not", () => {
  const from = grappleTokenCentre({ width: 1, height: 1 }, { x: 600, y: 500 }, 100),
    to = grappleTokenCentre({ width: 1, height: 1 }, { x: 600, y: 300 }, 100);
  assert.deepEqual(from, { x: 650, y: 550 });
  const wall = { c: [600, 400, 800, 400], move: 20, door: 0, ds: 0 };
  assert.equal(grappleWallBlocks(from, to, [wall]), true);
  assert.equal(grappleWallBlocks(from, to, [{ ...wall, move: 0 }]), false);
  assert.equal(grappleWallBlocks(from, to, [{ ...wall, door: 1, ds: 1 }]), false);
  assert.equal(grappleWallBlocks(from, to, [{ ...wall, door: 1, ds: 0 }]), true);
  assert.equal(grappleWallBlocks(from, { x: 650, y: 650 }, [wall]), false);

  // Diagonal movement through a closed room corner at (500, 500) is blocked.
  const roomWalls = [
    { c: [300, 500, 500, 500], move: 20, door: 0, ds: 0 },
    { c: [500, 300, 500, 500], move: 20, door: 0, ds: 0 }
  ];
  assert.equal(grappleWallBlocks({ x: 450, y: 450 }, { x: 550, y: 550 }, roomWalls), true);
  // Straight movement through the shared endpoint of two collinear wall segments is blocked.
  const splitWall = [
    { c: [300, 500, 450, 500], move: 20, door: 0, ds: 0 },
    { c: [450, 500, 600, 500], move: 20, door: 0, ds: 0 }
  ];
  assert.equal(grappleWallBlocks({ x: 450, y: 550 }, { x: 450, y: 450 }, splitWall), true);
  // Moving parallel along the north side of the wall is not blocked.
  assert.equal(grappleWallBlocks({ x: 350, y: 450 }, { x: 450, y: 450 }, roomWalls), false);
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

test("entering a larger opponent's square steps into its nearest square, not its far corner", () => {
  // A 1x1 mover east of a 4x4 opponent at (5,5)-(8,8) enters the square next to it.
  const plan = grappleMovePlan("enter", frame({ mover: token("A", 9, 6), target: token("B", 5, 5, [], 4) }));
  assert.deepEqual(plan.moves[0].to, { x: 800, y: 600 });
  assert.deepEqual([plan.dx, plan.dy], [-1, 0]);
  // A 2x2 mover entering a 1x1 opponent covers it from the near side.
  const big = grappleMovePlan("enter", frame({ mover: token("A", 3, 5, [], 2), target: token("B", 5, 5) }));
  assert.deepEqual(big.moves[0].to, { x: 400, y: 500 });
});

test("a click on overlapping large-token destinations picks the one centred nearest the click", () => {
  const options = [{ lead: { x: 600, y: 300 } }, { lead: { x: 700, y: 300 } }];
  const big = { width: 2, height: 2 };
  assert.equal(grappleOptionAt(options, { x: 720, y: 350 }, big, 100), options[0]);
  assert.equal(grappleOptionAt(options, { x: 850, y: 450 }, big, 100), options[1]);
  assert.equal(grappleOptionAt(options, { x: 200, y: 200 }, big, 100), null);
});

test("a prone or sprawled mover takes no Standard Move, and a capped stance limits the round's movement", () => {
  const mover = token("B", 6, 5);
  const prone = { standardMove: false, bonusStep: true };
  refused(
    () => grappleMovePlan("escape", frame({ mover, dx: 2, dy: 0, speed: 30, posture: prone })),
    /cannot take a Standard Move/
  );
  assert.equal(grappleMovePlan("escape", frame({ mover, dx: 1, dy: 0, speed: 30, posture: prone })).feet, 5);
  refused(
    () =>
      grappleMovePlan(
        "escape",
        frame({ mover, dx: 1, dy: 0, speed: 30, posture: { standardMove: false, bonusStep: false } })
      ),
    /stops even a 5-ft\. step/
  );
  refused(
    () => grappleMovePlan("escape", frame({ mover, dx: 3, dy: 0, speed: 30, stanceRemainingFeet: 10 })),
    /only 10 ft\. more/
  );
  assert.equal(grappleMovePlan("escape", frame({ mover, dx: 2, dy: 0, speed: 30, stanceRemainingFeet: 10 })).feet, 10);
  // A throw moves the opponent, not the thrower, so the thrower's stance total does not limit it.
  const thrower = token("A", 5, 5),
    target = token("B", 5, 5, ["held"]);
  assert.equal(
    grappleMovePlan("throw", frame({ mover: thrower, target, dx: 1, dy: 0, stanceRemainingFeet: 0 })).feet,
    5
  );
});

test("an opponent in Rooted Stance is neither carried by Move nor thrown (p.187)", () => {
  const mover = token("A", 5, 5),
    held = token("B", 5, 5, ["held"]);
  refused(
    () => grappleMovePlan("step", frame({ mover, carried: [held], dx: 1, dy: 0, rooted: ["B"] })),
    /Rooted Stance cannot be moved/
  );
  refused(
    () => grappleMovePlan("throw", frame({ mover, target: held, dx: 1, dy: 0, rooted: ["B"] })),
    /Rooted Stance cannot be moved/
  );
  assert.equal(grappleMovePlan("step", frame({ mover, carried: [held], dx: 1, dy: 0 })).moves.length, 2);
});

test("stepping into the opponent's square respects posture and a capped stance's remaining movement", () => {
  const input = { mover: token("A", 5, 5), target: token("B", 6, 5) };
  refused(() => grappleMovePlan("enter", frame({ ...input, stanceRemainingFeet: 0 })), /only 0 ft\. more/);
  refused(
    () => grappleMovePlan("enter", frame({ ...input, posture: { bonusStep: false } })),
    /stops even a 5-ft\. step/
  );
  assert.equal(grappleMovePlan("enter", frame({ ...input, stanceRemainingFeet: 5 })).feet, 5);
});

test("Second Opponent moves only the grappler before the new check, onto exactly one adjacent character", () => {
  const mover = token("a", 4, 4),
    first = token("b", 4, 4, ["held"]),
    next = { ...token("c", 5, 4), character: true };
  const input = frame({ mover, carried: [first], others: [next] });
  assert.deepEqual(squares(grappleMoveOptions(["second"], input)), ["5,4"]);
  assert.deepEqual(
    grappleMovePlan("second", { ...input, dx: 1, dy: 0 }).moves.map(m => m.uuid),
    ["a"]
  );
  for (const change of [
    { carried: [] },
    { carried: [{ ...first, statuses: ["pinned"] }] },
    { carried: [{ ...first, y: 800 }] },
    { others: [next, token("d", 5, 4)] },
    { others: [{ ...next, character: false }] },
    { others: [{ ...next, x: 700 }] }
  ])
    assert.deepEqual(grappleMoveOptions(["second"], { ...input, ...change }), []);
});

test("Departures wait for an open adjacent square and respect walls and occupied destinations", () => {
  const mover = token("a", 4, 4);
  const others = Array.from({ length: 9 }, (_, i) => token(String(i), 3 + (i % 3), 3 + Math.floor(i / 3)));
  const options = () => grappleMoveOptions(["exit"], frame({ mover, others }));
  assert.deepEqual(options(), []);
  others.pop();
  assert.deepEqual(squares(options()), ["5,5"]);
  assert.deepEqual(
    grappleMoveOptions(["exit"], frame({ mover, others }), () => true),
    []
  );
  refused(() => grappleMovePlan("exit", frame({ mover, dx: 2, dy: 0 })), /adjacent/);
});

test("An immobile grappler cannot approach a second opponent or leave after escape", () => {
  const mover = token("a", 4, 4),
    first = token("b", 4, 4, ["held"]),
    next = { ...token("c", 5, 4), character: true };
  for (const kind of ["second", "exit"]) {
    const input = frame({
      mover,
      speed: 0,
      posture: { bonusStep: false, standardMove: false },
      ...(kind === "second" ? { carried: [first], others: [next] } : {})
    });
    assert.deepEqual(grappleMoveOptions([kind], input), []);
    refused(() => grappleMovePlan(kind, { ...input, dx: 1, dy: 0 }), /condition stops/);
  }
});
