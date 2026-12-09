/**
 * Grapple forced movement on a square map (p.356–357). Pure planning: the app layer reads token positions and walls,
 * shows the legal squares, and applies the positions planned here.
 *
 *   enter     the winner of an opening grapple steps into the opponent's square
 *   step      Move benefit: a bonus 5-ft. step, bringing held or pinned opponents along
 *   standard  Move benefit with every opponent pinned: a Standard Move, bringing them along
 *   throw     Throw benefit: the opponent lands in an unoccupied square next to the grapple square
 *   escape    Escape Hold: the freed participant moves 5 ft. or more, up to Speed
 *
 * Tokens are { uuid, name, x, y, width, height, statuses } with x, y in pixels and width, height in squares.
 * A movement is given as an offset in whole squares, { dx, dy }, of the token that is placed (the lead token).
 */
import { loc } from "../i18n.mjs";
import { Refusal } from "../error-notices.mjs";

export const GRAPPLE_MOVES = ["enter", "step", "standard", "throw", "escape"];

/** Which kinds of movement a grapple benefit allows. */
export const GRAPPLE_BENEFIT_MOVES = { move: ["step", "standard"], throw: ["throw"], escape: ["escape"] };

const finite = n => Number.isFinite(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER;
const SQUARE_FEET = 5;

/** Pixels in one 5-ft. square, refusing any grid the plan cannot measure exactly. */
export function grappleGridStep(grid) {
  const unit = String(grid?.units ?? "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");
  if (
    grid?.type !== 1 ||
    !["ft", "feet", "foot"].includes(unit) ||
    !finite(grid.size) ||
    grid.size <= 0 ||
    !finite(grid.distance) ||
    grid.distance <= 0
  )
    throw new Refusal(loc`Grapple movement needs a square grid measured in feet. Move the tokens by hand.`);
  const step = (grid.size * SQUARE_FEET) / grid.distance;
  if (!Number.isSafeInteger(step) || step < 1)
    throw new Refusal(loc`This grid cannot show exactly 5 ft. at whole-pixel positions. Move the tokens by hand.`);
  return step;
}

/** Feet covered by an offset in squares: "alternating" counts every second diagonal as 10 ft., otherwise 5 ft. */
export function grappleOffsetFeet(dx, dy, diagonal = "equal") {
  const long = Math.max(Math.abs(dx), Math.abs(dy)),
    short = Math.min(Math.abs(dx), Math.abs(dy));
  return SQUARE_FEET * (diagonal === "equal" ? long : long + Math.floor(short / 2));
}

function validToken(token) {
  return (
    !!token &&
    typeof token.uuid === "string" &&
    !!token.uuid &&
    [token.x, token.y, token.width, token.height].every(finite) &&
    token.width > 0 &&
    token.height > 0
  );
}

const box = (token, size, at = token) => ({
  x0: at.x,
  y0: at.y,
  x1: at.x + token.width * size,
  y1: at.y + token.height * size
});
const overlaps = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
/** Boxes that touch on a side or corner without overlapping: the next square over. */
const touching = (a, b) => !overlaps(a, b) && a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1;
const insideScene = (b, rect) =>
  b.x0 >= rect.x && b.y0 >= rect.y && b.x1 <= rect.x + rect.width && b.y1 <= rect.y + rect.height;
const held = token => token.statuses?.includes("held") || token.statuses?.includes("pinned");
const pinned = token => token.statuses?.includes("pinned");

/** The token a movement places: the opponent for a throw, otherwise the mover. */
export const grappleLeadToken = (kind, { mover, target }) => (kind === "throw" ? target : mover);

/**
 * Plan one grapple movement. Refuses anything the rules or the map do not allow; walls are checked by the caller.
 * @param {string} kind one of GRAPPLE_MOVES
 * @param {object} input { grid, sceneRect, mover, carried, target, others, dx, dy, speed, diagonal }
 *   mover     the token that acts: the grappler, thrower or escaping participant
 *   carried   held or pinned opponents brought along by a Move benefit
 *   target    the opponent whose square is entered, or the thrown opponent
 *   others    every other token on the scene, which destinations must not overlap
 *   dx, dy    the lead token's offset in squares (ignored for enter)
 * @returns {{ kind, dx, dy, feet, moves: {uuid, name, from, to}[] }}
 */
export function grappleMovePlan(
  kind,
  {
    grid,
    sceneRect,
    mover,
    carried = [],
    target = null,
    others = [],
    dx = 0,
    dy = 0,
    speed = 0,
    diagonal = "equal"
  } = {}
) {
  if (!GRAPPLE_MOVES.includes(kind)) throw new Refusal(loc`Choose a listed grapple movement.`);
  const step = grappleGridStep(grid),
    size = grid.size;
  if (
    ![sceneRect?.x, sceneRect?.y, sceneRect?.width, sceneRect?.height].every(finite) ||
    sceneRect.width <= 0 ||
    sceneRect.height <= 0
  )
    throw new Refusal(loc`Review the scene bounds before moving tokens.`);
  if (!validToken(mover)) throw new Refusal(loc`Place this character's token on the scene shown.`);
  if (!Array.isArray(carried) || !carried.every(validToken) || !Array.isArray(others) || !others.every(validToken))
    throw new Refusal(loc`Review the grapple participants' tokens on this scene.`);
  const moverBox = box(mover, size);

  if (kind === "enter") {
    if (!validToken(target)) throw new Refusal(loc`Place the opponent's token on the scene shown.`);
    const targetBox = box(target, size);
    if (overlaps(moverBox, targetBox)) throw new Refusal(loc`This character already shares the opponent's square.`);
    if (!touching(moverBox, targetBox))
      throw new Refusal(loc`The opponent's token is not adjacent. Move next to it before entering its square.`);
    const to = { x: target.x, y: target.y };
    if (!insideScene(box(mover, size, to), sceneRect))
      throw new Refusal(loc`The opponent's square runs past the scene edge. Move the tokens by hand.`);
    return {
      kind,
      dx: (to.x - mover.x) / step,
      dy: (to.y - mover.y) / step,
      feet: SQUARE_FEET,
      moves: [{ uuid: mover.uuid, name: mover.name ?? "", from: { x: mover.x, y: mover.y }, to }]
    };
  }

  if (!Number.isSafeInteger(dx) || !Number.isSafeInteger(dy) || (dx === 0 && dy === 0))
    throw new Refusal(loc`Choose a square to move to.`);
  const feet = grappleOffsetFeet(dx, dy, diagonal);
  if ((kind === "step" || kind === "throw") && Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
    throw new Refusal(
      kind === "throw"
        ? loc`A throw lands in a square next to the grapple square.`
        : loc`A 5-ft. step moves one square. A longer Move needs every opponent pinned.`
    );
  if ((kind === "standard" || kind === "escape") && (!finite(speed) || speed <= 0))
    throw new Refusal(loc`Resolve this character's Speed before moving.`);
  if ((kind === "standard" || kind === "escape") && feet > speed)
    throw new Refusal(loc`${feet} ft. is more than this character's Speed of ${speed} ft.`);
  const offset = { x: dx * step, y: dy * step };
  const shift = token => ({ x: token.x + offset.x, y: token.y + offset.y });

  let moving;
  if (kind === "step" || kind === "standard") {
    if (!carried.length) throw new Refusal(loc`Choose the held or pinned opponents brought along.`);
    if (!carried.every(held)) throw new Refusal(loc`Move needs every opponent in the grapple held or pinned.`);
    if (kind === "standard" && !carried.every(pinned))
      throw new Refusal(loc`A Standard Move needs every opponent in the grapple pinned. Take a 5-ft. step instead.`);
    if (!carried.every(token => overlaps(box(token, size), moverBox)))
      throw new Refusal(loc`Each opponent brought along must share the grapple square.`);
    moving = [mover, ...carried];
  } else if (kind === "throw") {
    if (!validToken(target)) throw new Refusal(loc`Place the thrown opponent's token on the scene shown.`);
    if (!overlaps(box(target, size), moverBox))
      throw new Refusal(loc`The thrown opponent must share the thrower's grapple square.`);
    moving = [target];
  } else moving = [mover];

  const staying = [...others, ...(kind === "throw" ? [mover] : [])].filter(
    token => !moving.some(m => m.uuid === token.uuid)
  );
  const moves = moving.map(token => {
    const to = shift(token),
      destination = box(token, size, to);
    if (!insideScene(destination, sceneRect))
      throw new Refusal(loc`${token.name || loc`A token`} would leave the scene. Choose another square.`);
    const blocker = staying.find(other => overlaps(destination, box(other, size)));
    if (blocker)
      throw new Refusal(
        loc`${blocker.name || loc`Another token`} occupies the destination square. Choose an unoccupied square.`
      );
    return { uuid: token.uuid, name: token.name ?? "", from: { x: token.x, y: token.y }, to };
  });
  return { kind, dx, dy, feet, moves };
}

/**
 * Every legal plan for the given kinds, one per destination of the lead token: the squares to highlight.
 * `blocked(plan)` lets the caller drop plans a wall stops. The first kind listed wins a shared destination.
 * @returns {object[]} plans, each with `lead`: the lead token's destination
 */
export function grappleMoveOptions(kinds, input, blocked = () => false) {
  const lead = kind => grappleLeadToken(kind, input);
  const options = new Map();
  for (const kind of kinds) {
    const reach = kind === "standard" || kind === "escape" ? Math.floor((Number(input.speed) || 0) / SQUARE_FEET) : 1;
    const offsets =
      kind === "enter"
        ? [[0, 0]]
        : Array.from({ length: (2 * reach + 1) ** 2 }, (_, i) => [
            (i % (2 * reach + 1)) - reach,
            Math.floor(i / (2 * reach + 1)) - reach
          ]);
    for (const [dx, dy] of offsets) {
      let plan;
      try {
        plan = grappleMovePlan(kind, { ...input, dx, dy });
      } catch (error) {
        if (error?.name === "Refusal") continue;
        throw error;
      }
      const to = plan.moves.find(m => m.uuid === lead(kind)?.uuid)?.to;
      if (!to || options.has(`${to.x},${to.y}`) || blocked(plan)) continue;
      options.set(`${to.x},${to.y}`, { ...plan, lead: to });
    }
  }
  return [...options.values()];
}

/** The plan whose lead token lands on the square containing a point, if any. */
export function grappleOptionAt(options, point, token, gridSize) {
  return (
    options.find(
      o =>
        point.x >= o.lead.x &&
        point.y >= o.lead.y &&
        point.x < o.lead.x + token.width * gridSize &&
        point.y < o.lead.y + token.height * gridSize
    ) ?? null
  );
}

/** The centre of a token at a position, in pixels. */
export function grappleTokenCentre(token, at, gridSize) {
  return { x: at.x + (token.width * gridSize) / 2, y: at.y + (token.height * gridSize) / 2 };
}

const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

/**
 * Whether a straight path crosses a wall that stops movement. Walls are { c: [x1, y1, x2, y2], move, door, ds }: a
 * wall with move 0 lets tokens through, and so does an open door (ds 1). Touching a wall's end does not count.
 */
export function grappleWallBlocks(from, to, walls = []) {
  return walls.some(wall => {
    const [x1, y1, x2, y2] = wall?.c ?? [];
    if (![x1, y1, x2, y2].every(finite) || wall.move === 0 || (wall.door && wall.ds === 1)) return false;
    const a = { x: x1, y: y1 },
      b = { x: x2, y: y2 };
    const d1 = cross(a, b, from),
      d2 = cross(a, b, to),
      d3 = cross(from, to, a),
      d4 = cross(from, to, b);
    return d1 * d2 < 0 && d3 * d4 < 0;
  });
}

/** Kinds of movement a grapple benefits card still offers, by benefit index: [{ index, benefit, kinds }]. */
export function grappleBenefitMoves(award, done = {}) {
  if (!award || !Array.isArray(award.benefits)) return [];
  return award.benefits
    .map((benefit, index) => ({ index, benefit, kinds: GRAPPLE_BENEFIT_MOVES[benefit] ?? [] }))
    .filter(row => row.kinds.length && !done?.[`benefit-${row.index}`]);
}

/** The card button for each movement, in the reader's language. */
export function grappleMoveButtonText(benefit) {
  return {
    enter: loc`Step into the opponent's square`,
    move: loc`Move on the map`,
    throw: loc`Throw on the map`,
    escape: loc`Escape on the map`
  }[benefit];
}

/** What to do once the squares are shown, in the reader's language. */
export function grappleMoveHint(kind) {
  return kind === "throw"
    ? loc`Click a highlighted square to throw the opponent there. Esc cancels.`
    : loc`Drag the token, or click a highlighted square. Esc cancels.`;
}
