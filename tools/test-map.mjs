import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { escapeHTML } from "./lib/fake-foundry.mjs";
import {
  COVER,
  adjacent,
  blastFootprintCells,
  blastRing,
  blastTargets,
  coverGrade,
  coverPoints,
  distanceFeet,
  flanking,
  gapFeet,
  inBlastCone,
  normalizeDiagonalRule,
  occupiedGridDistance,
  squareSteps,
  tokenBox,
  withinReach
} from "../module/rules/map.mjs";

const grid = { size: 100, distance: 5 };
/** A token by its square (column, row), one square wide unless said otherwise. */
const at = (column, row, { squares = 1, elevation = 0 } = {}) =>
  tokenBox({ x: column * 100, y: row * 100, width: squares, height: squares, elevation }, grid);

test("a token's space is measured in feet from its pixels and squares", () => {
  assert.deepEqual(at(2, 3), { x: 10, y: 15, width: 5, height: 5, elevation: 0 });
  assert.deepEqual(at(0, 0, { squares: 2, elevation: 10 }), { x: 0, y: 0, width: 10, height: 10, elevation: 10 });
  assert.throws(() => tokenBox({ x: 0, y: 0 }, { size: 0, distance: 5 }), /grid needs/);
});

test("gaps and steps count the squares between two tokens", () => {
  assert.deepEqual(gapFeet(at(0, 0), at(1, 0)), { x: 0, y: 0, z: 0 });
  assert.deepEqual(gapFeet(at(0, 0), at(3, 0)), { x: 10, y: 0, z: 0 });
  assert.deepEqual(squareSteps(at(0, 0), at(0, 0)), { x: 0, y: 0, z: 0 });
  assert.deepEqual(squareSteps(at(0, 0), at(1, 1)), { x: 1, y: 1, z: 0 });
  assert.deepEqual(squareSteps(at(0, 0), at(4, 2)), { x: 4, y: 2, z: 0 });
  // A large token is measured from its nearest edge.
  assert.deepEqual(squareSteps(at(0, 0, { squares: 2 }), at(3, 0)), { x: 2, y: 0, z: 0 });
});

test("distance is counted in squares, with the chosen cost for diagonals and height", () => {
  assert.equal(distanceFeet(at(0, 0), at(0, 0)), 0);
  assert.equal(distanceFeet(at(0, 0), at(1, 0)), 5);
  assert.equal(distanceFeet(at(0, 0), at(1, 1)), 5);
  assert.equal(distanceFeet(at(0, 0), at(6, 0)), 30);
  assert.equal(distanceFeet(at(0, 0), at(6, 4)), 30);
  assert.equal(distanceFeet(at(0, 0), at(6, 4), { diagonal: "alternating" }), 40);
  assert.equal(distanceFeet(at(0, 0), at(3, 4), { diagonal: "exact" }), 25);
  assert.equal(distanceFeet(at(0, 0), at(1, 0, { elevation: 30 })), 30);
  assert.equal(distanceFeet(at(0, 0, { squares: 2 }), at(4, 0)), 15);
});

test("adjacent means the next square over at about the same height; reach extends it", () => {
  assert.equal(adjacent(at(0, 0), at(1, 0)), true);
  assert.equal(adjacent(at(0, 0), at(1, 1)), true);
  assert.equal(adjacent(at(0, 0), at(2, 0)), false);
  assert.equal(adjacent(at(0, 0), at(1, 0, { elevation: 10 })), false);
  assert.equal(adjacent(at(0, 0, { squares: 2 }), at(2, 1)), true);
  assert.equal(withinReach(at(0, 0), at(2, 0), 10), true);
  assert.equal(withinReach(at(0, 0), at(3, 0), 10), false);
});

test("two opponents flank a target only from directly opposite sides or corners", () => {
  const target = at(5, 5);
  assert.equal(flanking(at(4, 5), at(6, 5), target), true, "left and right");
  assert.equal(flanking(at(5, 4), at(5, 6), target), true, "above and below");
  assert.equal(flanking(at(4, 4), at(6, 6), target), true, "opposite corners");
  assert.equal(flanking(at(4, 5), at(6, 6), target), false, "side and far corner");
  assert.equal(flanking(at(4, 5), at(5, 4), target), false, "neighbouring sides");
  assert.equal(flanking(at(4, 5), at(4, 5), target), false, "the same place");
  assert.equal(flanking(at(4, 5), at(3, 5), target), false, "both on one side");
  // At range the line still has to pass through the target.
  assert.equal(flanking(at(1, 5), at(9, 5), target), true);
  assert.equal(flanking(at(1, 5), at(9, 7), target), false);
  // A large target is flanked across its whole body.
  const big = at(5, 5, { squares: 2 });
  assert.equal(flanking(at(4, 5), at(7, 6), big), true);
  assert.equal(flanking(at(4, 5), at(7, 5), big), true, "across one of its rows");
  assert.equal(flanking(at(4, 5), at(7, 3), big), false, "the line misses its body");
});

test("cover is a quarter for each blocked sight line in four, with Table 5.10's bonuses", () => {
  assert.deepEqual(
    [0, 1, 2, 3, 4].map(blocked => COVER[coverGrade(blocked)].id),
    ["none", "quarter", "half", "threeQuarters", "total"]
  );
  assert.deepEqual(
    COVER.map(cover => [cover.defense, cover.reflex]),
    [
      [0, 0],
      [2, 1],
      [4, 2],
      [6, 3],
      [8, 4]
    ]
  );
  assert.equal(coverGrade(9, 4), 4);
  assert.equal(coverGrade(1, 0), 0);
  assert.deepEqual(coverPoints(at(0, 0)), [
    { x: 0.5, y: 0.5 },
    { x: 4.5, y: 0.5 },
    { x: 0.5, y: 4.5 },
    { x: 4.5, y: 4.5 }
  ]);
});

test("a blast halves with each alternating-diagonal ring out from Ground Zero and lists only those it still hurts", () => {
  const origin = at(5, 5);
  assert.equal(blastRing(origin, at(5, 5)), 0);
  // 5/10 alternating diagonals (pp.325–326, 343–344): (1,1)=5ft->1, (2,2)=15ft->3, (3,3)=20ft->4.
  assert.equal(blastRing(origin, at(6, 6)), 1);
  assert.equal(blastRing(origin, at(7, 7)), 3);
  assert.equal(blastRing(origin, at(8, 8)), 4);
  assert.equal(blastRing(origin, at(8, 5)), 3);
  // A 10-ft. increment halves immediately on leaving Ground Zero (p.344 ceiling rule).
  assert.equal(blastRing(origin, at(6, 5), 10), 1);
  assert.equal(blastRing(origin, at(7, 5), 10), 1);
  assert.equal(blastRing(origin, at(8, 5), 10), 2);
  // 90-degree cones support both cardinal and diagonal directions and carry openingRing onward.
  assert.equal(inBlastCone(origin, at(8, 5), "e"), true);
  assert.equal(inBlastCone(origin, at(5, 8), "e"), false);
  assert.equal(inBlastCone(origin, at(7, 7), "se"), true);
  assert.equal(inBlastCone(origin, at(3, 7), "se"), false);
  assert.equal(blastRing(origin, at(6, 5), 5, { shape: "cone", direction: "e", openingRing: 2 }), 3);
  assert.equal(blastRing(origin, at(5, 6), 5, { shape: "cone", direction: "e", openingRing: 2 }), null);
  // Footprint cells follow the alternating ring count rather than a square outline.
  const cells = blastFootprintCells(origin, 10, 5);
  assert.equal(
    cells.some(c => c.col === 7 && c.row === 7 && c.ring === 3),
    true
  );
  assert.equal(
    cells.some(c => c.col === 7 && c.row === 7 && c.ring === 2),
    false
  );
  const tokens = [
    { id: "far", name: "Far", box: at(10, 5) },
    { id: "near", name: "Near", box: at(6, 5) },
    { id: "zero", name: "Zero", box: at(5, 5) },
    { id: "mid", name: "Mid", box: at(7, 6) },
    { id: "up", name: "Up", box: at(5, 5, { elevation: 15 }) }
  ];
  assert.deepEqual(blastTargets(origin, tokens, 20), [
    { id: "zero", name: "Zero", ring: 0, damage: 20 },
    { id: "near", name: "Near", ring: 1, damage: 10 },
    { id: "mid", name: "Mid", ring: 2, damage: 5 },
    { id: "up", name: "Up", ring: 3, damage: 2 }
  ]);
  assert.deepEqual(blastTargets(origin, tokens, 0), []);
});

test("system.json defaults to 5/10 alternating diagonals and occupiedGridDistance matches offsets", () => {
  const manifest = JSON.parse(readFileSync(new URL("../system.json", import.meta.url), "utf8"));
  assert.equal(manifest.grid.diagonals, 4);
  assert.equal(normalizeDiagonalRule(undefined), "alternating");
  assert.equal(normalizeDiagonalRule(4), "alternating");
  assert.equal(normalizeDiagonalRule(0), "equal");
  assert.equal(normalizeDiagonalRule(1), "exact");
  // Five diagonals = 35 ft., six diagonals = 45 ft. under alternating 5/10 (pp.325–326).
  assert.equal(occupiedGridDistance(at(0, 0), at(5, 5)), 35);
  assert.equal(occupiedGridDistance(at(0, 0), at(6, 6)), 45);
  assert.equal(
    occupiedGridDistance({ offsets: [{ i: 0, j: 0 }], elevation: 0 }, { offsets: [{ i: 2, j: 2 }], elevation: 0 }),
    15
  );
});

/* ---- on a scene ---- */

const token = (id, name, column, row, { disposition = 1, controlled = false, actorUuid = `Actor.${id}` } = {}) => ({
  id,
  name,
  controlled,
  document: { x: column * 100, y: row * 100, width: 1, height: 1, elevation: 0, disposition, hidden: false },
  actor: { uuid: actorUuid, statuses: new Set() }
});

test("Cover Fire excludes allies, down targets and melee, and remeasures the selected opponent's range", async () => {
  const previous = { game: globalThis.game, canvas: globalThis.canvas, CONFIG: globalThis.CONFIG };
  const shooter = token("shooter", "Shooter", 0, 0, { disposition: -1 }),
    target = token("target", "Target", 5, 0),
    ally = token("ally", "Ally", 3, 0, { disposition: -1 }),
    far = token("far", "Far", 15, 0),
    melee = token("melee", "Melee", 5, 1, { disposition: -1 });
  shooter.actor.getActiveTokens = () => [shooter];
  shooter.actor.weaponAttack = () => ({ maximumRange: 100 });
  for (const t of [target, ally, far, melee]) t.actor.getActiveTokens = () => [t];
  const tokens = [shooter, target, ally, far, melee];
  globalThis.game = {
    settings: { get: () => true },
    combat: { turns: tokens.map(t => ({ actor: t.actor, token: { ...t.document, object: t } })) }
  };
  globalThis.canvas = { ready: true, scene: {}, grid, tokens: { placeables: tokens } };
  globalThis.CONFIG = {};
  const { coverFireTargetIssue } = await import("../module/apps/combat-actions.mjs");
  try {
    assert.match(coverFireTargetIssue(shooter.actor, {}, target.actor), /in melee/);
    canvas.tokens.placeables = tokens.filter(t => t !== melee);
    assert.equal(coverFireTargetIssue(shooter.actor, {}, target.actor), "");
    assert.match(coverFireTargetIssue(shooter.actor, {}, ally.actor), /other side/);
    assert.match(coverFireTargetIssue(shooter.actor, {}, far.actor, { distanceFeet: 5 }), /50 ft/);
    target.actor.statuses.add("unconscious");
    assert.match(coverFireTargetIssue(shooter.actor, {}, target.actor), /able to act/);
    target.actor.statuses.clear();
    canvas.ready = false;
    assert.match(coverFireTargetIssue(shooter.actor, {}, target.actor, {}, { requireFacts: true }), /distance/);
    assert.equal(
      coverFireTargetIssue(
        shooter.actor,
        {},
        target.actor,
        { distanceFeet: 25, targetNotInMelee: true },
        { requireFacts: true }
      ),
      ""
    );
    assert.match(
      coverFireTargetIssue(
        shooter.actor,
        {},
        target.actor,
        { distanceFeet: 50.9, targetNotInMelee: true },
        { requireFacts: true }
      ),
      /50 ft/
    );
  } finally {
    globalThis.game = previous.game;
    globalThis.canvas = previous.canvas;
    globalThis.CONFIG = previous.CONFIG;
  }
});

test("an attack is measured from the character's token to the single targeted token", async () => {
  const hero = token("h", "Hero", 4, 5, { controlled: true }),
    ally = token("a", "Ally", 6, 5),
    bystander = token("b", "Bystander", 5, 4),
    guard = token("g", "Guard", 5, 5, { disposition: -1 }),
    far = token("f", "Sniper", 20, 5, { disposition: -1 });
  const walls = [];
  globalThis.CONST = { GRID_DIAGONALS: { EQUIDISTANT: 0, EXACT: 1, ALTERNATING_1: 4 } };
  globalThis.CONFIG = {
    Canvas: { polygonBackends: { sight: { testCollision: (a, b) => walls.some(blocks => blocks(a, b)) } } }
  };
  globalThis.canvas = {
    ready: true,
    scene: { grid: { distance: 5 } },
    grid: { size: 100, distance: 5, diagonals: 0 },
    tokens: { placeables: [hero, ally, bystander, guard, far] }
  };
  globalThis.game = { settings: { get: () => true }, user: { targets: new Set([guard]) } };
  const { measureAttack, measurementLine, applyMeasurement, mapAvailable } = await import("../module/apps/map.mjs");
  const actor = { system: { cqbRange: 30 }, getActiveTokens: () => [hero] };
  assert.equal(mapAvailable(), true);

  const melee = measureAttack(actor, { melee: true });
  // A ranged attacker standing next to the target does not flank it (p.341).
  assert.equal(measureAttack(actor).flanked, false);
  assert.deepEqual(
    {
      d: melee.distanceFeet,
      adjacent: melee.adjacent,
      flanked: melee.flanked,
      flankers: melee.flankers,
      cover: melee.coverId
    },
    { d: 5, adjacent: true, flanked: true, flankers: ["Ally"], cover: "none" }
  );
  assert.equal(melee.targetActorUuid, "Actor.g");
  assert.match(measurementLine(melee), /5 ft\. to Guard; adjacent; flanking with Ally; no cover from walls/);

  // Two squares away with an ally opposite: a ranged attacker flanks, a melee one only within its Reach (p.341).
  const back = token("k", "Hero at range", 3, 5, { controlled: true });
  canvas.tokens.placeables.push(back);
  const ranged = { system: { cqbRange: 30 }, getActiveTokens: () => [back] };
  assert.equal(measureAttack(ranged).flanked, true);
  assert.equal(measureAttack(ranged, { melee: true }).flanked, false);
  assert.equal(measureAttack(ranged, { melee: true, reachFeet: 10 }).flanked, true);
  canvas.tokens.placeables.pop();

  // A far target: measured, not adjacent, nobody opposite.
  game.user.targets = new Set([far]);
  const shot = measureAttack(actor);
  assert.equal(shot.distanceFeet, 80);
  assert.equal(shot.adjacent, false);
  assert.equal(shot.flanked, false);
  // A wall across the lower half of the line of fire blocks two of the four sight lines.
  walls.push((a, b) => b.y > 550);
  assert.equal(measureAttack(actor).coverId, "half");
  walls.length = 0;

  // No target, two targets, or no token: nothing is measured.
  game.user.targets = new Set();
  assert.equal(measureAttack(actor), null);
  game.user.targets = new Set([guard, far]);
  assert.equal(measureAttack(actor), null);
  game.user.targets = new Set([guard]);
  assert.equal(measureAttack({ system: {}, getActiveTokens: () => [] }), null);
  // Turned off in the settings.
  game.settings.get = () => false;
  assert.equal(measureAttack(actor), null);
  game.settings.get = () => true;

  // Filling a dialog: empty fields take the measurement, filled ones are kept, missing ones are skipped.
  const fields = {
    distanceFeet: { value: "" },
    targetFlanked: { checked: false },
    targetActorUuid: { value: "", options: [{ value: "" }, { value: "Actor.g" }] }
  };
  const element = { querySelector: selector => fields[selector.match(/name="(\w+)"/)?.[1]] ?? null };
  assert.equal(applyMeasurement(element, melee), true);
  assert.equal(fields.distanceFeet.value, "5");
  assert.equal(fields.targetFlanked.checked, true);
  assert.equal(fields.targetActorUuid.value, "Actor.g");
  fields.distanceFeet.value = "40";
  applyMeasurement(element, shot);
  assert.equal(fields.distanceFeet.value, "40", "what the player typed stays");
  applyMeasurement(element, shot, { overwriteDistance: true });
  assert.equal(
    fields.distanceFeet.value,
    String(shot.distanceFeet),
    "a fresh target replaces the previous saved distance"
  );
  assert.equal(applyMeasurement(null, melee), false);
  assert.equal(applyMeasurement(element, null), false);
});

test("a blast has one ring for each halving that still does damage", async () => {
  const { blastRings } = await import("../module/rules/map.mjs");
  assert.equal(blastRings(0), 0);
  assert.equal(blastRings(1), 1);
  assert.equal(blastRings(8), 4);
  assert.equal(blastRings(20), 5);
});

test("incoming Defense adjacency uses the attack card's token without changing selection", async () => {
  const before = { game: globalThis.game, canvas: globalThis.canvas };
  const distant = token("distant-attacker", "Distant", 8, 0),
    near = token("near-attacker", "Near", 0, 0),
    target = token("defender", "Defender", 1, 0);
  const attacker = { getActiveTokens: () => [distant, near] },
    defender = { getActiveTokens: () => [target] };
  const selected = new Set([distant]);
  globalThis.game = { settings: { get: () => true }, user: { targets: selected } };
  globalThis.canvas = { ready: true, scene: {}, grid: { size: 100, distance: 5 } };
  try {
    const { adjacentBetween } = await import("../module/apps/map.mjs");
    assert.equal(adjacentBetween(attacker, defender, { tokenId: near.id }), true);
    assert.equal(adjacentBetween(attacker, defender, { tokenId: distant.id }), false);
    assert.equal(game.user.targets, selected);
    canvas.ready = false;
    assert.equal(adjacentBetween(attacker, defender), null);
  } finally {
    Object.assign(globalThis, before);
  }
});

test("characters between an attacker and a target stand in the line of fire", async () => {
  const { inLineOfFire, lineCrossesBox } = await import("../module/rules/map.mjs");
  const box = (x, y) => ({ x, y, width: 5, height: 5 });
  const attacker = box(0, 0),
    target = box(30, 0);
  const others = [
    { id: "mid", name: "Between", box: box(15, 0) },
    { id: "side", name: "Beside", box: box(15, 5) },
    { id: "far", name: "Beyond", box: box(40, 0) }
  ];
  assert.deepEqual(inLineOfFire(attacker, target, others), [{ id: "mid", name: "Between" }]);
  // A diagonal shot crosses the squares on the diagonal, not the ones it only touches at a corner.
  assert.deepEqual(
    inLineOfFire(box(0, 0), box(20, 20), [
      { id: "d", name: "Diagonal", box: box(10, 10) },
      { id: "c", name: "Corner", box: box(10, 0) }
    ]).map(row => row.id),
    ["d"]
  );
  assert.equal(lineCrossesBox({ x: 0, y: 5 }, { x: 30, y: 5 }, box(10, 5)), false, "along an edge");
  assert.equal(lineCrossesBox({ x: 0, y: 6 }, { x: 30, y: 6 }, box(10, 5)), true);
  assert.deepEqual(inLineOfFire(attacker, target, undefined), []);
});

test("an attack with no target marked suggests the adjacent opponent, else the one clearly nearest", async () => {
  const before = { canvas: globalThis.canvas };
  globalThis.canvas = { grid: { size: 100, distance: 5 } };
  const row = (id, column, row, disposition, extra = {}) => ({
    actor: { uuid: `Actor.${id}`, statuses: new Set(extra.statuses ?? []) },
    token: { x: column * 100, y: row * 100, width: 1, height: 1, elevation: 0, disposition },
    defeated: false,
    hidden: false
  });
  const fight = rows => ({ started: true, combatants: rows });
  try {
    const { soleOpponent } = await import("../module/apps/map.mjs");
    const hero = row("hero", 0, 0, 1);
    // One adjacent opponent wins over a nearer-looking crowd elsewhere.
    assert.equal(soleOpponent(hero.actor, fight([hero, row("a", 1, 0, -1), row("b", 4, 0, -1)])), "Actor.a");
    // Nobody adjacent: the one clearly nearest is suggested (B-504).
    assert.equal(soleOpponent(hero.actor, fight([hero, row("a", 3, 0, -1), row("b", 6, 2, -1)])), "Actor.a");
    // The scene's diagonal rule decides who is nearer: alternating diagonals make (4, 4) 30 ft. against 25 ft.
    globalThis.CONST = { GRID_DIAGONALS: { EQUIDISTANT: 0, EXACT: 1, ALTERNATING_1: 4 } };
    canvas.grid.diagonals = 4;
    assert.equal(soleOpponent(hero.actor, fight([hero, row("a", 4, 4, -1), row("b", 5, 0, -1)])), "Actor.b");
    canvas.grid.diagonals = 0;
    assert.equal(soleOpponent(hero.actor, fight([hero, row("a", 4, 4, -1), row("b", 5, 0, -1)])), "Actor.a");
    // Two equally near: no guess.
    assert.equal(soleOpponent(hero.actor, fight([hero, row("a", 3, 0, -1), row("b", 0, 3, -1)])), null);
    // Two adjacent: no guess.
    assert.equal(soleOpponent(hero.actor, fight([hero, row("a", 1, 0, -1), row("b", 0, 1, -1)])), null);
    // Allies and the fallen are not suggested.
    assert.equal(
      soleOpponent(
        hero.actor,
        fight([hero, row("ally", 2, 0, 1), row("down", 2, 1, -1, { statuses: ["unconscious"] }), row("c", 5, 0, -1)])
      ),
      "Actor.c"
    );
    assert.equal(soleOpponent(hero.actor, { started: false, combatants: [hero] }), null);
  } finally {
    Object.assign(globalThis, before);
  }
});

test("tri-state cover never collapses collision errors to zero, and attackContext detects drift and multi-token ambiguity", async () => {
  const before = {
    game: globalThis.game,
    canvas: globalThis.canvas,
    CONFIG: globalThis.CONFIG,
    CONST: globalThis.CONST
  };
  const atk = {
    ...token("atk", "Agent", 0, 0, { controlled: true }),
    uuid: "Scene.s1.Token.atk"
  };
  atk.document.uuid = "Scene.s1.Token.atk";
  const tgt = {
    ...token("tgt", "Guard", 4, 0, { disposition: -1 }),
    uuid: "Scene.s1.Token.tgt"
  };
  tgt.document.uuid = "Scene.s1.Token.tgt";
  const clone = {
    ...token("tgt2", "Guard 2", 6, 0, { disposition: -1, actorUuid: "Actor.tgt" }),
    uuid: "Scene.s1.Token.tgt2"
  };
  clone.document.uuid = "Scene.s1.Token.tgt2";
  const attackerActor = { uuid: "Actor.atk", getActiveTokens: () => [atk] };
  const targetActor = { uuid: "Actor.tgt", getActiveTokens: () => [tgt, clone] };
  globalThis.CONST = { GRID_DIAGONALS: { EQUIDISTANT: 0, EXACT: 1, ALTERNATING_1: 4 } };
  globalThis.game = { settings: { get: () => true }, user: { isGM: true, targets: new Set() } };
  globalThis.canvas = {
    ready: true,
    scene: { id: "s1", uuid: "Scene.s1", grid: { distance: 5, diagonals: 4 } },
    grid: { size: 100, distance: 5, diagonals: 4 },
    tokens: { placeables: [atk, tgt, clone] }
  };
  // Collision failure returns status "unknown" and coverBetween returns null (never 0).
  globalThis.CONFIG = {
    Canvas: {
      polygonBackends: {
        sight: {
          testCollision() {
            throw new Error("backend failure");
          }
        }
      }
    }
  };
  try {
    const {
      coverCheck,
      coverBetween,
      resolveExplicitToken,
      buildAttackContext,
      recheckAttackContext,
      migrateSceneDiagonals
    } = await import("../module/apps/map.mjs");
    assert.equal(resolveExplicitToken(targetActor, { preferControlled: false }).status, "ambiguous");
    const errCover = coverCheck(attackerActor, targetActor, { targetTokenUuid: tgt.document.uuid });
    assert.equal(errCover.status, "unknown");
    assert.equal(errCover.grade, null);
    assert.equal(coverBetween(attackerActor, targetActor, { targetTokenUuid: tgt.document.uuid }), null);

    // Working collision backend produces canonical snapshot and detects movement drift.
    globalThis.CONFIG.Canvas.polygonBackends.sight.testCollision = () => false;
    const snap = buildAttackContext({
      operationId: "op-1",
      attackerActor,
      targetActor,
      attackerToken: atk,
      targetToken: tgt,
      weaponUuid: "Item.w1",
      action: "standardAttack"
    });
    assert.equal(snap.geometry.status, "known");
    assert.equal(snap.geometry.distanceFeet, 20);
    assert.equal(recheckAttackContext(snap).status, "match");
    // Equidistant position shift (from (400,0) to (0,400)) still reports drift via target-position.
    tgt.document.x = 0;
    tgt.document.y = 400;
    const equidistantDrift = recheckAttackContext(snap);
    assert.equal(equidistantDrift.status, "drifted");
    assert.ok(equidistantDrift.changes.includes("target-position"));

    tgt.document.x = 600;
    tgt.document.y = 0;
    const drifted = recheckAttackContext(snap);
    assert.equal(drifted.status, "drifted");
    assert.ok(drifted.changes.includes("distance"));

    // Scene diagonal migration respects explicit per-scene override flag.
    let updated = null;
    const scene = { grid: { diagonals: 0 }, flags: {}, update: async patch => (updated = patch) };
    assert.equal(await migrateSceneDiagonals(scene), true);
    assert.deepEqual(updated, { "grid.diagonals": 4 });
    updated = null;
    const overridden = {
      grid: { diagonals: 0 },
      flags: { spycraft2: { diagonalOverride: true } },
      update: async patch => (updated = patch)
    };
    assert.equal(await migrateSceneDiagonals(overridden), false);
    assert.equal(updated, null);
  } finally {
    Object.assign(globalThis, before);
  }
});

test("blastOnMap keeps uniform replicated flags for GC blasts and marks player blasts for unseen GC review", async () => {
  const before = {
    game: globalThis.game,
    canvas: globalThis.canvas,
    CONFIG: globalThis.CONFIG,
    CONST: globalThis.CONST,
    ChatMessage: globalThis.ChatMessage,
    foundry: globalThis.foundry
  };
  const zero = { ...token("z", "Ground Zero", 5, 5), uuid: "Scene.s1.Token.z", visible: true };
  zero.document.uuid = "Scene.s1.Token.z";
  zero.document.object = zero;
  const unseen = { ...token("u", "Ambush", 6, 5, { disposition: -1 }), uuid: "Scene.s1.Token.u", visible: false };
  unseen.document.uuid = "Scene.s1.Token.u";
  unseen.document.object = unseen;
  const hidden = { ...token("h", "Hidden", 5, 6, { disposition: -1 }), uuid: "Scene.s1.Token.h", visible: false };
  hidden.document.hidden = true;
  hidden.document.uuid = "Scene.s1.Token.h";
  hidden.document.object = hidden;
  let stored = {};
  const posted = [];
  globalThis.CONST = { GRID_DIAGONALS: { EQUIDISTANT: 0, EXACT: 1, ALTERNATING_1: 4 } };
  globalThis.CONFIG = { Canvas: { polygonBackends: { move: { testCollision: () => false } } } };
  globalThis.foundry = { utils: { escapeHTML } };
  globalThis.ChatMessage = {
    getSpeaker: () => ({}),
    create: async data => posted.push(data)
  };
  globalThis.canvas = {
    ready: true,
    visibility: { tokenVision: true },
    scene: { id: "s1", uuid: "Scene.s1", tokenVision: true, grid: { distance: 5, diagonals: 4 } },
    grid: { size: 100, distance: 5, diagonals: 4 },
    tokens: { placeables: [zero, unseen, hidden] }
  };
  globalThis.game = {
    world: { id: "w1" },
    user: { id: "gm1", isGM: true, targets: new Set([zero]) },
    settings: {
      get: (_ns, key) => (key === "gcAdjudicationSecrets" ? stored : true),
      set: async (_ns, key, val) => {
        if (key === "gcAdjudicationSecrets") stored = val;
      }
    }
  };
  const msg = { id: "m1", flags: { spycraft2: { effectiveTotal: 20, weaponQualities: "BLS (5 ft.)", actorUuid: "" } } };
  try {
    const { blastOnMap } = await import("../module/apps/map.mjs");
    // GC run WITH hidden and unseen-but-non-hidden tokens:
    // - flags carry blastSealed;
    // - the GC's vision cannot establish player visibility;
    // - public HTML excludes GM-hidden Hidden;
    // - uniform GC review prompt always appears without leaking hidden presence.
    await blastOnMap(msg);
    const withHidden = posted.pop();
    assert.ok(withHidden.flags.spycraft2.blastSealed);
    assert.doesNotMatch(JSON.stringify(withHidden), /Ambush/);
    assert.ok(
      stored[`w1::${withHidden.flags.spycraft2.blastSealed.operationId}::1`].payload.allTargets.some(t =>
        t.name.includes("Ambush")
      )
    );
    assert.doesNotMatch(withHidden.content, /Hidden/);
    assert.match(withHidden.content, /GC review: confirm hidden or unseen occupants/);
    assert.equal(withHidden.flags.spycraft2.blastReview.gcUnseenCheckRequired, true);

    // GC run WITHOUT hidden token: flags carry the exact same blastSealed shape (zero side-channel leak).
    canvas.tokens.placeables = [zero];
    await blastOnMap({ ...msg, id: "m2" });
    const withoutHidden = posted.pop();
    assert.deepEqual(
      Object.keys(withHidden.flags.spycraft2.blastSealed),
      Object.keys(withoutHidden.flags.spycraft2.blastSealed)
    );
    assert.match(withoutHidden.content, /GC review: confirm hidden or unseen occupants/);

    // Player run with unseen non-hidden enemy: player card omits unseen enemy and flags GC unseen check.
    canvas.tokens.placeables = [zero, unseen];
    game.user = { id: "p1", isGM: false, targets: new Set([zero]) };
    await blastOnMap({ ...msg, id: "m3" });
    const playerCard = posted.pop();
    assert.doesNotMatch(playerCard.content, /Ambush/);
    assert.match(playerCard.content, /GC review: confirm hidden or unseen occupants/);
    assert.equal(playerCard.flags.spycraft2.blastReview.gcUnseenCheckRequired, true);

    // GC run when Ground Zero itself is a hidden token: neither its name nor UUID leaks in public chat/flags;
    // the real originTokenUuid stays sealed in the GC-local secret store.
    canvas.tokens.placeables = [hidden, zero];
    game.user = { id: "gm1", isGM: true, targets: new Set([hidden]) };
    await blastOnMap({ ...msg, id: "m4" });
    const hiddenOriginCard = posted.pop();
    assert.doesNotMatch(hiddenOriginCard.content, /Hidden/);
    assert.match(hiddenOriginCard.content, /selected square/);
    assert.equal(hiddenOriginCard.flags.spycraft2.blastReview.originTokenUuid, "");
    const sealed = hiddenOriginCard.flags.spycraft2.blastSealed;
    assert.equal(stored[`w1::${sealed.operationId}::${sealed.revision}`].payload.originTokenUuid, "Scene.s1.Token.h");
  } finally {
    Object.assign(globalThis, before);
  }
});

test("blastFootprintCells supports 90-degree cones, multi-square cone edge targets, unique sealed review IDs, and bounded large blasts", async () => {
  const { blastFootprintCells, blastTargets } = await import("../module/rules/map.mjs");
  const origin = { x: 0, y: 0, width: 5, height: 5 };
  const cone = blastFootprintCells(origin, 20, 5, { shape: "cone", direction: "east", openingRing: 1 });
  assert.ok(cone.length > 0);
  // Every cell in an east cone has x >= origin.x and carries openingRing >= 1 outside origin.
  for (const cell of cone) {
    assert.ok(cell.x >= 0);
    if (cell.x > 0) assert.ok(cell.ring >= 2);
  }
  assert.equal(
    cone.some(cell => cell.x < 0),
    false
  );
  // Multi-square token at (5, 10) (10x10 ft.) straddles the east cone boundary via occupied square (10, 10).
  const straddling = blastTargets(
    origin,
    [{ id: "large", name: "Large Target", box: { x: 5, y: 10, width: 10, height: 10 } }],
    40,
    5,
    { shape: "cone", direction: "east" }
  );
  assert.equal(straddling.length, 1);
  assert.equal(straddling[0].id, "large");

  // Huge blast (e.g. 100-ft. bomb increment × Blockbuster) caps cell enumeration instead of hanging.
  const huge = blastFootprintCells(origin, 44, 300, { maxCells: 2500 });
  assert.deepEqual(huge, []);
});

test("coverCheckTokens, measureAttack and buildAttackContext integrate v14 tactical Scene Regions with confidentiality", async () => {
  const { buildAttackContext, coverCheckTokens, measureAttack, measureTacticalEnvironment } =
    await import("../module/apps/map.mjs");
  const { TACTICAL_REGION_TYPE, clearTacticalEnvironmentCache } = await import("../module/data/region-tactical.mjs");
  clearTacticalEnvironmentCache();

  const before = { canvas: globalThis.canvas, game: globalThis.game, CONFIG: globalThis.CONFIG };
  try {
    const lowWallRegion = {
      id: "reg-wall",
      name: "Low Wall",
      shapes: [{ type: "rectangle", x: 100, y: 0, width: 100, height: 100 }],
      behaviors: [
        {
          id: "b-cover",
          type: TACTICAL_REGION_TYPE,
          disabled: false,
          system: {
            cover: "half",
            coverMode: "barrier",
            obscurant: "fog",
            obscurantDensity: "moderate",
            tags: ["terrain:urban", "gm:secret-note"],
            concealed: false
          }
        }
      ]
    };
    const concealedRegion = {
      id: "reg-secret",
      name: "Secret Mist",
      shapes: [{ type: "rectangle", x: 0, y: 0, width: 500, height: 200 }],
      behaviors: [
        {
          id: "b-secret",
          type: TACTICAL_REGION_TYPE,
          disabled: false,
          system: {
            cover: "total",
            coverMode: "occupant",
            ambientLight: "none",
            tags: ["concealed"],
            concealed: true
          }
        }
      ]
    };

    const atkActor = {
      uuid: "Actor.atk",
      name: "Agent",
      type: "agent",
      system: { cqbRange: 30, abilities: { wis: { value: 12 } } },
      items: [],
      getActiveTokens: () => [attacker]
    };
    const tgtActor = {
      uuid: "Actor.tgt",
      name: "Guard",
      type: "npc",
      system: {},
      items: [],
      getActiveTokens: () => [target]
    };
    const attacker = {
      id: "t-atk",
      name: "Agent",
      actor: atkActor,
      controlled: true,
      visible: true,
      document: {
        id: "t-atk",
        uuid: "Scene.s1.Token.t-atk",
        x: 0,
        y: 0,
        width: 1,
        height: 1,
        elevation: 0,
        disposition: 1
      }
    };
    const target = {
      id: "t-tgt",
      name: "Guard",
      actor: tgtActor,
      visible: true,
      document: {
        id: "t-tgt",
        uuid: "Scene.s1.Token.t-tgt",
        x: 300,
        y: 0,
        width: 1,
        height: 1,
        elevation: 0,
        disposition: -1
      }
    };

    globalThis.CONFIG = {
      Canvas: { polygonBackends: { sight: { testCollision: () => false }, move: { testCollision: () => false } } }
    };
    globalThis.canvas = {
      ready: true,
      grid: { size: 100, distance: 5, diagonals: 4 },
      scene: {
        id: "s1",
        uuid: "Scene.s1",
        grid: { distance: 5, diagonals: 4 },
        regions: [lowWallRegion, concealedRegion]
      },
      tokens: { placeables: [attacker, target] }
    };
    globalThis.game = {
      user: { id: "p1", isGM: false, targets: new Set([target]) },
      settings: { get: () => true }
    };

    // Player: attacker hugs partial low-wall barrier -> Decision D ruling 8 ignores it; concealed total cover stays hidden.
    const playerCover = coverCheckTokens(attacker, target);
    assert.equal(playerCover.status, "known");
    assert.equal(playerCover.grade, 0);
    assert.equal(playerCover.ignoredBarriers.length, 1);

    // Move attacker back so it no longer hugs the low wall -> half cover applies.
    attacker.document.x = -100;
    const nonHuggingCover = coverCheckTokens(attacker, target);
    assert.equal(nonHuggingCover.grade, 2);
    assert.equal(nonHuggingCover.id, "half");

    // measureTacticalEnvironment strips concealed regions & gm tags for non-GC clients.
    const playerEnv = measureTacticalEnvironment(attacker, target, { viewerIsGM: false });
    assert.equal(playerEnv.obscurants.obscurant, "fog");
    assert.equal(playerEnv.lighting.status, "unknown");
    assert.deepEqual(playerEnv.tags, []);

    // measureAttack includes coverSource and environment; buildAttackContext strips concealed data even on GM client.
    globalThis.game.user.isGM = true;
    const gmMeasure = measureAttack(atkActor, {}, target);
    assert.equal(gmMeasure.cover, 4);
    assert.equal(gmMeasure.environment.hasConcealedSources, true);

    const ctx = buildAttackContext({
      attackerActor: atkActor,
      targetActor: tgtActor,
      attackerToken: attacker,
      targetToken: target
    });
    assert.equal(ctx.geometry.cover.grade, 2, "shared attackContext cover excludes concealed total cover");
    assert.equal(ctx.environment.hasConcealedSources, false);
    assert.equal(ctx.environment.lighting.status, "unknown");

    // Passing gmMeasure.environment explicitly into buildAttackContext still strips all concealed data.
    const ctxExplicit = buildAttackContext({
      attackerActor: atkActor,
      targetActor: tgtActor,
      attackerToken: attacker,
      targetToken: target,
      environment: gmMeasure.environment
    });
    assert.equal(ctxExplicit.environment.hasConcealedSources, false);
    assert.equal(ctxExplicit.environment.lighting.status, "unknown");
    assert.deepEqual(ctxExplicit.environment.tags, []);

    // Passing a cloned/serialized gmMeasure.environment still strips all concealed data (no WeakMap dependency).
    const ctxCloned = buildAttackContext({
      attackerActor: atkActor,
      targetActor: tgtActor,
      attackerToken: attacker,
      targetToken: target,
      environment: structuredClone(gmMeasure.environment)
    });
    assert.equal(ctxCloned.environment.hasConcealedSources, false);
    assert.equal(ctxCloned.environment.lighting.status, "unknown");
    assert.deepEqual(ctxCloned.environment.tags, []);

    // Night Training attacker targeting an NPC 5 ft. away in pitch-dark region waives blindness & +8 Defense.
    clearTacticalEnvironmentCache();
    const darkRoom = {
      id: "dark-room",
      name: "Pitch Dark",
      shapes: [{ type: "rectangle", x: 0, y: 0, width: 300, height: 200 }],
      behaviors: [{ id: "b-dark", type: TACTICAL_REGION_TYPE, disabled: false, system: { ambientLight: "none" } }]
    };
    globalThis.canvas.scene.regions = [darkRoom];
    attacker.document.x = 0;
    target.document.x = 100;
    atkActor.system.activeFeatNames = ["Night Training"];
    const nightEnv = measureTacticalEnvironment(attacker, target, { viewerIsGM: false });
    assert.equal(nightEnv.sensoryDefense.nightTrainingException, true);
    assert.equal(nightEnv.sensoryDefense.blinded, false);
    assert.equal(nightEnv.sensoryDefense.targetDefenseBonus, 0);

    // Approved lighting override on a GM environment with concealed sources survives public attackContext recomputation.
    clearTacticalEnvironmentCache();
    globalThis.canvas.scene.regions = [lowWallRegion, concealedRegion];
    globalThis.game.user.isGM = true;
    const gmEnvWithOverride = measureTacticalEnvironment(attacker, target, {
      viewerIsGM: true,
      approvedLightOverride: "bright"
    });
    assert.equal(gmEnvWithOverride.lighting.status, "override");
    for (const supplied of [gmEnvWithOverride, structuredClone(gmEnvWithOverride)]) {
      const ctxOverride = buildAttackContext({
        attackerActor: atkActor,
        targetActor: tgtActor,
        attackerToken: attacker,
        targetToken: target,
        environment: supplied
      });
      assert.equal(ctxOverride.environment.lighting.status, "override");
      assert.equal(ctxOverride.environment.lighting.ambientLight, "bright");
      assert.equal(ctxOverride.environment.hasConcealedSources, false);
    }
  } finally {
    clearTacticalEnvironmentCache();
    Object.assign(globalThis, before);
  }
});
