/**
 * Measuring from the map: distance, adjacency, flanking, cover and who stands where in a blast.
 *
 * Everything here works on plain boxes in feet, so it runs without a canvas. module/apps/map.mjs turns tokens
 * into boxes and feeds the results to the roll dialogs, where the player can still correct them.
 *
 *   box: { x, y, width, height, elevation }   — the space a token fills, top-left corner and size, in feet
 */

const centre = box => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
const EPSILON = 1e-6;

/**
 * Normalize a Foundry grid diagonal rule constant to our measuring mode.
 * Spycraft 2.0 counts every second diagonal as 10 ft. ("alternating", pp.325–326) by default.
 */
export function normalizeDiagonalRule(rule, modes = globalThis.CONST?.GRID_DIAGONALS ?? {}) {
  const alternating = [modes.ALTERNATING_1 ?? 4, modes.ALTERNATING_2 ?? 5];
  const exact = [modes.EXACT ?? 1, modes.APPROXIMATE ?? 2];
  const equal = [modes.EQUIDISTANT ?? 0];
  if (rule === undefined || rule === null || rule === "") return "alternating";
  if (alternating.includes(rule) || rule === "alternating") return "alternating";
  if (exact.includes(rule) || rule === "exact") return "exact";
  if (equal.includes(rule) || rule === "equal") return "equal";
  return "alternating";
}

/**
 * Distance between two characters or occupied-space sets in feet, honoring elevation/levels and scene diagonal rules.
 * Accepts either plain boxes `{ x, y, width, height, elevation }` or `{ offsets: [{ i, j }], elevation, level }`.
 */
export function occupiedGridDistance(a, b, { square = 5, diagonal = "alternating" } = {}) {
  const offsetsA = Array.isArray(a?.offsets) && a.offsets.length ? a.offsets : null;
  const offsetsB = Array.isArray(b?.offsets) && b.offsets.length ? b.offsets : null;
  if (offsetsA && offsetsB) {
    const dz = Math.round(Math.abs((a.elevation ?? 0) - (b.elevation ?? 0)) / square);
    let best = Infinity;
    for (const p of offsetsA) {
      for (const q of offsetsB) {
        const dx = Math.abs(p.j - q.j),
          dy = Math.abs(p.i - q.i);
        let feet;
        if (diagonal === "exact") {
          const straight = Math.hypot(dx * square, dy * square, (a.elevation ?? 0) - (b.elevation ?? 0));
          feet = Math.round(straight / square) * square;
        } else {
          const sorted = [dx, dy, dz].sort((m, n) => n - m);
          const count = diagonal === "alternating" ? sorted[0] + Math.floor(sorted[1] / 2) : sorted[0];
          feet = count * square;
        }
        if (feet < best) best = feet;
      }
    }
    return Number.isFinite(best) ? best : 0;
  }
  return distanceFeet(a, b, { square, diagonal });
}

/** The space a token fills, in feet, from its position in pixels and size in squares. */
export function tokenBox({ x, y, width = 1, height = 1, elevation = 0 }, { size, distance }) {
  if (!(size > 0) || !(distance > 0)) throw new Error("A grid needs a square size in pixels and in feet.");
  const feet = distance / size;
  return {
    x: x * feet,
    y: y * feet,
    width: width * distance,
    height: height * distance,
    elevation: Number(elevation) || 0
  };
}

/** The empty space between two boxes along each axis, in feet (0 when they touch or overlap). */
export function gapFeet(a, b) {
  const along = (start, length, otherStart, otherLength) =>
    Math.max(0, otherStart - (start + length), start - (otherStart + otherLength));
  return {
    x: along(a.x, a.width, b.x, b.width),
    y: along(a.y, a.height, b.y, b.height),
    z: Math.abs((a.elevation ?? 0) - (b.elevation ?? 0))
  };
}

/** Whether two characters are within reach of each other: no more than `reach` feet of empty space any way. */
export function withinReach(a, b, reach = 5) {
  const gap = gapFeet(a, b);
  // Touching squares have no gap; a reach of 5 ft. covers the next square over, 10 ft. the one beyond.
  return Math.max(gap.x, gap.y) <= reach - 5 + EPSILON && gap.z <= reach + EPSILON;
}

/** Adjacent: in a neighbouring square, at about the same height. */
export function adjacent(a, b) {
  return withinReach(a, b, 5);
}

/** Squares apart on each axis: 0 in the same column, row or level; 1 for the next one over; and so on. */
export function squareSteps(a, b, square = 5) {
  const gap = gapFeet(a, b);
  const overlaps = (start, length, otherStart, otherLength) =>
    start < otherStart + otherLength - EPSILON && otherStart < start + length - EPSILON;
  const steps = (empty, overlapping) => (overlapping ? 0 : Math.round(empty / square) + 1);
  return {
    x: steps(gap.x, overlaps(a.x, a.width, b.x, b.width)),
    y: steps(gap.y, overlaps(a.y, a.height, b.y, b.height)),
    z: Math.round(gap.z / square)
  };
}

/**
 * Distance between two characters in feet, counted in squares from one to the other.
 * `diagonal` says what a diagonal step costs:
 *   "equal" (default) — the same as a straight step
 *   "alternating"     — every second diagonal step costs two
 *   "exact"           — straight-line distance between centres, rounded to the nearest square
 * A difference in height counts as a third axis.
 */
export function distanceFeet(a, b, { square = 5, diagonal = "equal" } = {}) {
  if (diagonal === "exact") {
    const p = centre(a),
      q = centre(b),
      straight = Math.hypot(p.x - q.x, p.y - q.y, (a.elevation ?? 0) - (b.elevation ?? 0));
    return Math.round(straight / square) * square;
  }
  const steps = squareSteps(a, b, square),
    sorted = [steps.x, steps.y, steps.z].sort((m, n) => n - m);
  const count = diagonal === "alternating" ? sorted[0] + Math.floor(sorted[1] / 2) : sorted[0];
  return count * square;
}

/**
 * Whether an attacker and an ally flank a target: they are on opposite sides of it, in line (p.341).
 * The line between the two flankers' centres has to cross the target's space from one side to the opposite side,
 * or from one corner to the opposite corner.
 */
export function flanking(attacker, ally, target) {
  const p = centre(attacker),
    q = centre(ally);
  const left = target.x,
    right = target.x + target.width,
    top = target.y,
    bottom = target.y + target.height;
  // Both flankers have to be outside the target's space, on different sides.
  const sides = point => ({
    left: point.x < left - EPSILON,
    right: point.x > right + EPSILON,
    top: point.y < top - EPSILON,
    bottom: point.y > bottom + EPSILON
  });
  const a = sides(p),
    b = sides(q);
  const opposite = (a.left && b.right) || (a.right && b.left) || (a.top && b.bottom) || (a.bottom && b.top);
  if (!opposite) return false;
  // The line between them has to pass through the middle of the target, not merely clip it.
  const middle = centre(target),
    length = Math.hypot(q.x - p.x, q.y - p.y);
  if (length < EPSILON) return false;
  const offLine = Math.abs((q.x - p.x) * (p.y - middle.y) - (p.x - middle.x) * (q.y - p.y)) / length;
  return offLine <= Math.min(target.width, target.height) * 0.25 + EPSILON;
}

/** Cover grades of Table 5.10, by index: none, 1/4, 1/2, 3/4, total. */
export const COVER = [
  { id: "none", defense: 0, reflex: 0 },
  { id: "quarter", defense: 2, reflex: 1 },
  { id: "half", defense: 4, reflex: 2 },
  { id: "threeQuarters", defense: 6, reflex: 3 },
  { id: "total", defense: 8, reflex: 4 }
];

/** The cover grade when `blocked` of `lines` sight lines to a target are stopped: a quarter per line in four. */
export function coverGrade(blocked, lines = 4) {
  if (!(lines > 0)) return 0;
  const fraction = Math.max(0, Math.min(1, blocked / lines));
  return Math.round(fraction * 4);
}

/** The points on a target the sight lines are drawn to: its four corners, pulled in a little from the edges. */
export function coverPoints(target, inset = 0.5) {
  const x1 = target.x + inset,
    x2 = target.x + target.width - inset,
    y1 = target.y + inset,
    y2 = target.y + target.height - inset;
  return [
    { x: x1, y: y1 },
    { x: x2, y: y1 },
    { x: x1, y: y2 },
    { x: x2, y: y2 }
  ];
}

const CONE_VECTORS = Object.freeze({
  n: { x: 0, y: -1 },
  north: { x: 0, y: -1 },
  ne: { x: Math.SQRT1_2, y: -Math.SQRT1_2 },
  northeast: { x: Math.SQRT1_2, y: -Math.SQRT1_2 },
  e: { x: 1, y: 0 },
  east: { x: 1, y: 0 },
  se: { x: Math.SQRT1_2, y: Math.SQRT1_2 },
  southeast: { x: Math.SQRT1_2, y: Math.SQRT1_2 },
  s: { x: 0, y: 1 },
  south: { x: 0, y: 1 },
  sw: { x: -Math.SQRT1_2, y: Math.SQRT1_2 },
  southwest: { x: -Math.SQRT1_2, y: Math.SQRT1_2 },
  w: { x: -1, y: 0 },
  west: { x: -1, y: 0 },
  nw: { x: -Math.SQRT1_2, y: -Math.SQRT1_2 },
  northwest: { x: -Math.SQRT1_2, y: -Math.SQRT1_2 }
});

/**
 * Whether `target` lies inside a 90-degree blast cone originating from `origin` (p.344).
 * Supports both cardinal (`n/e/s/w`) and diagonal (`ne/se/sw/nw`) orientations as well as numeric degree bearings.
 */
export function inBlastCone(origin, target, direction) {
  if (direction === undefined || direction === null || direction === "") return true;
  const from = centre(origin),
    to = centre(target);
  const dx = to.x - from.x,
    dy = to.y - from.y;
  const dist = Math.hypot(dx, dy);
  if (dist < EPSILON) return true;
  let axis;
  if (typeof direction === "number" && Number.isFinite(direction)) {
    const rad = (direction * Math.PI) / 180;
    axis = { x: Math.cos(rad), y: Math.sin(rad) };
  } else {
    axis = CONE_VECTORS[String(direction).trim().toLowerCase()];
  }
  if (!axis) return false;
  // A 90-degree cone covers ±45 degrees around its axis (cos 45° = SQRT1_2).
  const dot = (dx / dist) * axis.x + (dy / dist) * axis.y;
  return dot >= Math.SQRT1_2 - 1e-4;
}

/**
 * Which blast increment a character stands in: 0 for Ground Zero, 1 for the first ring outside Ground Zero, and so on.
 * Uses the scene's diagonal rule (5/10 alternating by default, pp.326, 343–344) and rounds up on leaving Ground Zero.
 * For a cone continuation through an opening, `openingRing` carries the ring count onward.
 */
export function blastRing(
  origin,
  target,
  incrementFeet = 5,
  { square = 5, diagonal = "alternating", shape = "circle", direction = null, openingRing = 0 } = {}
) {
  const step = Math.max(5, Number(incrementFeet) || 5);
  const carry = Math.max(0, Math.trunc(Number(openingRing) || 0));
  if (shape === "cone" && direction != null) {
    // Test each occupied square of a multi-square target so tokens straddling a cone boundary match the drawn
    // footprint and attenuate from their nearest affected square (p.344).
    const cols = Math.max(1, Math.round((target.width ?? square) / square));
    const rows = Math.max(1, Math.round((target.height ?? square) / square));
    let bestRing = null;
    for (let cx = 0; cx < cols; cx++) {
      for (let cy = 0; cy < rows; cy++) {
        const cell = {
          x: target.x + cx * square,
          y: target.y + cy * square,
          width: square,
          height: square,
          elevation: target.elevation ?? 0
        };
        if (!inBlastCone(origin, cell, direction)) continue;
        const dist = occupiedGridDistance(origin, cell, { square, diagonal });
        const ring = (dist <= EPSILON ? 0 : Math.ceil(dist / step)) + carry;
        if (bestRing === null || ring < bestRing) bestRing = ring;
      }
    }
    return bestRing;
  }
  const distance = occupiedGridDistance(origin, target, { square, diagonal });
  const baseRing = distance <= EPSILON ? 0 : Math.ceil(distance / step);
  return baseRing + carry;
}

/**
 * Enumerate grid squares affected by a blast, grouped by ring index, using the exact same ring math as
 * `blastRing()` (alternating 5/10 circular footprints or 90-degree cones, never a Chebyshev square).
 * Optionally clips to scene `bounds` (in feet) and caps enumeration at `maxCells` to stay responsive on huge blasts.
 */
export function blastFootprintCells(
  origin,
  damage,
  incrementFeet = 5,
  {
    square = 5,
    diagonal = "alternating",
    shape = "circle",
    direction = null,
    openingRing = 0,
    bounds = null,
    maxCells = 2500
  } = {}
) {
  const totalRings = blastRings(damage);
  if (!totalRings) return [];
  const step = Math.max(5, Number(incrementFeet) || 5);
  const maxRing = totalRings - 1;
  const maxFeet = Math.max(0, maxRing - Math.max(0, Math.trunc(Number(openingRing) || 0))) * step;
  const span = Math.ceil(maxFeet / square);
  let minCol = Math.floor(origin.x / square) - span;
  let maxCol = Math.ceil((origin.x + origin.width) / square) - 1 + span;
  let minRow = Math.floor(origin.y / square) - span;
  let maxRow = Math.ceil((origin.y + origin.height) / square) - 1 + span;
  if (bounds) {
    if (Number.isFinite(bounds.minX)) minCol = Math.max(minCol, Math.floor(bounds.minX / square));
    if (Number.isFinite(bounds.maxX)) maxCol = Math.min(maxCol, Math.ceil(bounds.maxX / square) - 1);
    if (Number.isFinite(bounds.minY)) minRow = Math.max(minRow, Math.floor(bounds.minY / square));
    if (Number.isFinite(bounds.maxY)) maxRow = Math.min(maxRow, Math.ceil(bounds.maxY / square) - 1);
  }
  if (minCol > maxCol || minRow > maxRow) return [];
  const widthCols = maxCol - minCol + 1;
  const heightRows = maxRow - minRow + 1;
  if (Number.isFinite(maxCells) && maxCells > 0 && widthCols * heightRows > maxCells) return [];
  const cells = [];
  for (let col = minCol; col <= maxCol; col++) {
    for (let row = minRow; row <= maxRow; row++) {
      const cell = {
        x: col * square,
        y: row * square,
        width: square,
        height: square,
        elevation: origin.elevation ?? 0
      };
      const ring = blastRing(origin, cell, step, { square, diagonal, shape, direction, openingRing });
      if (ring === null || ring > maxRing) continue;
      cells.push({ col, row, x: cell.x, y: cell.y, ring });
    }
  }
  return cells;
}

/**
 * Everyone a blast reaches, nearest first.
 * @param {object} origin    Ground Zero's box
 * @param {{id: string, name: string, box: object}[]} tokens
 * @param {number} damage    the damage at Ground Zero
 * @returns {{id: string, name: string, ring: number, damage: number}[]} only those who take 1 or more
 */
export function blastTargets(origin, tokens, damage, incrementFeet = 5, options = {}) {
  const hit = [];
  for (const token of tokens) {
    const ring = blastRing(origin, token.box, incrementFeet, options);
    if (ring === null) continue;
    let value = Math.max(0, Math.trunc(Number(damage) || 0));
    for (let i = 0; i < ring; i++) value = Math.floor(value / 2);
    if (value >= 1) hit.push({ id: token.id, name: token.name, ring, damage: value });
  }
  return hit.sort((a, b) => a.ring - b.ring || a.name.localeCompare(b.name));
}

/** How many rings a blast has before its damage halves away to nothing: 1 for Ground Zero alone. */
export function blastRings(damage) {
  let value = Math.max(0, Math.trunc(Number(damage) || 0)),
    rings = 0;
  while (value >= 1) {
    rings += 1;
    value = Math.floor(value / 2);
  }
  return rings;
}

/** Whether the straight line between two points crosses a box (touching an edge or corner does not count). */
export function lineCrossesBox(from, to, box) {
  // Liang–Barsky clipping against the box shrunk by a hair, so a line along an edge is not a crossing.
  const minX = box.x + EPSILON,
    maxX = box.x + box.width - EPSILON,
    minY = box.y + EPSILON,
    maxY = box.y + box.height - EPSILON;
  const dx = to.x - from.x,
    dy = to.y - from.y;
  let enter = 0,
    leave = 1;
  for (const [p, q] of [
    [-dx, from.x - minX],
    [dx, maxX - from.x],
    [-dy, from.y - minY],
    [dy, maxY - from.y]
  ]) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) enter = Math.max(enter, t);
    else leave = Math.min(leave, t);
    if (enter > leave) return false;
  }
  return true;
}

/**
 * The characters standing in the line between an attacker and a target, centre to centre.
 * @param {object} attacker  box
 * @param {object} target    box
 * @param {{id: string, name: string, box: object}[]} others  everyone else on the scene
 * @returns {{id: string, name: string}[]}
 */
export function inLineOfFire(attacker, target, others) {
  const from = centre(attacker),
    to = centre(target);
  return (others ?? [])
    .filter(other => lineCrossesBox(from, to, other.box))
    .map(other => ({ id: other.id, name: other.name }));
}
