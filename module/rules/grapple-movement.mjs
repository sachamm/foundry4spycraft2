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

export const GRAPPLE_MOVES = ["enter", "second", "exit", "step", "standard", "throw", "escape"];

/** Which kinds of movement a grapple benefit allows. */
export const GRAPPLE_BENEFIT_MOVES = {
  second: ["second"],
  move: ["step", "standard"],
  throw: ["throw"],
  escape: ["escape"]
};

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
  // Token footprints are whole grid squares, so a 5-ft. step must be exactly one square: on a 10-ft. grid it would
  // leave a token between squares.
  if (grid.distance !== SQUARE_FEET)
    throw new Refusal(loc`Grapple movement needs 5-ft. grid squares. Move the tokens by hand.`);
  if (!Number.isSafeInteger(grid.size))
    throw new Refusal(loc`This grid cannot show exactly 5 ft. at whole-pixel positions. Move the tokens by hand.`);
  return grid.size;
}

/** Feet covered by an offset in squares: alternating (every second diagonal costs 10 ft., p.325) by default. */
export function grappleOffsetFeet(dx, dy, diagonal = "alternating") {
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

/** Check whether the mover's active combat stance forbids this grapple movement (p.187). */
export function grappleStanceRefusal(kind, stanceKey = "") {
  if (stanceKey === "rooted" && kind !== "throw")
    return loc`Rooted Stance: you may not leave your current square (p.187).`;
  if (stanceKey === "forward" && (kind === "standard" || kind === "escape"))
    return loc`Forward Stance: move only with Acrobatics/Jump checks or your bonus 5-ft. step (p.187).`;
  return null;
}

/**
 * Plan one grapple movement. Refuses anything the rules or the map do not allow; walls are checked by the caller.
 * @param {string} kind one of GRAPPLE_MOVES
 * @param {object} input { grid, sceneRect, mover, carried, target, others, dx, dy, speed, diagonal, stanceKey, posture,
 *   stanceRemainingFeet }
 *   mover     the token that acts: the grappler, thrower or escaping participant
 *   carried   held or pinned opponents brought along by a Move benefit
 *   target    the opponent whose square is entered, or the thrown opponent
 *   others    every other token on the scene, which destinations must not overlap
 *   dx, dy    the lead token's offset in squares (ignored for enter)
 *   posture   the mover's { standardMove, bonusStep } (prone or sprawled characters cannot take a Standard Move)
 *   stanceRemainingFeet  feet the mover's capped combat stance still allows this round, or null when uncapped
 *   rooted    uuids of opponents in Rooted Stance, which even forced movement cannot shift (p.187)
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
    diagonal = "alternating",
    stanceKey = "",
    posture = null,
    stanceRemainingFeet = null,
    rooted = []
  } = {}
) {
  if (!GRAPPLE_MOVES.includes(kind)) throw new Refusal(loc`Choose a listed grapple movement.`);
  const stanceBlock = grappleStanceRefusal(kind, stanceKey);
  if (stanceBlock) throw new Refusal(stanceBlock);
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
    // The nearest place where the two footprints overlap, so the mover steps 5 ft. into a larger opponent's square.
    const nearest = (from, at, span) => Math.min(Math.max(from, Math.min(at, at + span)), Math.max(at, at + span));
    const to = {
      x: nearest(mover.x, target.x, (target.width - mover.width) * size),
      y: nearest(mover.y, target.y, (target.height - mover.height) * size)
    };
    if (!insideScene(box(mover, size, to), sceneRect))
      throw new Refusal(loc`The opponent's square runs past the scene edge. Move the tokens by hand.`);
    if (posture?.bonusStep === false) throw new Refusal(loc`This character's condition stops even a 5-ft. step.`);
    if (Number.isFinite(stanceRemainingFeet) && SQUARE_FEET > stanceRemainingFeet)
      throw new Refusal(
        loc`This stance allows only ${stanceRemainingFeet} ft. more movement this round. Choose a closer square.`
      );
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
  const feet = kind === "throw" ? SQUARE_FEET : grappleOffsetFeet(dx, dy, diagonal);
  if (kind === "step" && Math.max(Math.abs(dx), Math.abs(dy)) !== 1)
    throw new Refusal(loc`A 5-ft. step moves one square. A longer Move needs every opponent pinned.`);
  if ((kind === "standard" || kind === "escape") && (!finite(speed) || speed <= 0))
    throw new Refusal(loc`Resolve this character's Speed before moving.`);
  if ((kind === "standard" || kind === "escape") && feet > speed)
    throw new Refusal(loc`${feet} ft. is more than this character's Speed of ${speed} ft.`);
  if (posture?.standardMove === false && (kind === "standard" || (kind === "escape" && feet > SQUARE_FEET)))
    throw new Refusal(loc`A prone or sprawled character cannot take a Standard Move. Choose a square 5 ft. away.`);
  if (posture?.bonusStep === false && ["step", "escape", "second", "exit"].includes(kind))
    throw new Refusal(loc`This character's condition stops even a 5-ft. step.`);
  if (kind !== "throw" && Number.isFinite(stanceRemainingFeet) && feet > stanceRemainingFeet)
    throw new Refusal(
      loc`This stance allows only ${stanceRemainingFeet} ft. more movement this round. Choose a closer square.`
    );
  const offset = { x: dx * step, y: dy * step };
  const shift = token => ({ x: token.x + offset.x, y: token.y + offset.y });

  // Second Opponent precedes the new check. Only the grappler enters the new opponent's square.
  if (kind === "second") {
    const first = carried[0];
    if (carried.length !== 1 || !held(first) || pinned(first) || !overlaps(moverBox, box(first, size)))
      throw new Refusal(loc`Share a square with one held, unpinned opponent first.`);
    const destination = box(mover, size, shift(mover));
    const occupants = others.filter(t => overlaps(destination, box(t, size)));
    if (
      Math.max(Math.abs(dx), Math.abs(dy)) !== 1 ||
      occupants.length !== 1 ||
      !occupants[0].character ||
      !touching(moverBox, box(occupants[0], size)) ||
      overlaps(destination, box(first, size))
    )
      throw new Refusal(loc`Choose an adjacent square with one new opponent.`);
  }
  if (kind === "exit" && !touching(moverBox, box(mover, size, shift(mover))))
    throw new Refusal(loc`Leave the grapple for an adjacent square.`);
  let moving;
  if (kind === "step" || kind === "standard") {
    if (!carried.length) throw new Refusal(loc`Choose the held or pinned opponents brought along.`);
    if (!carried.every(held)) throw new Refusal(loc`Move needs every opponent in the grapple held or pinned.`);
    if (kind === "standard" && !carried.every(pinned))
      throw new Refusal(loc`A Standard Move needs every opponent in the grapple pinned. Take a 5-ft. step instead.`);
    if (!carried.every(token => overlaps(box(token, size), moverBox)))
      throw new Refusal(loc`Each opponent brought along must share the grapple square.`);
    if (carried.some(token => rooted.includes(token.uuid)))
      throw new Refusal(loc`An opponent in Rooted Stance cannot be moved from its square (p.187).`);
    moving = [mover, ...carried];
  } else if (kind === "throw") {
    if (!validToken(target)) throw new Refusal(loc`Place the thrown opponent's token on the scene shown.`);
    if (!overlaps(box(target, size), moverBox))
      throw new Refusal(loc`The thrown opponent must share the thrower's grapple square.`);
    if (rooted.includes(target.uuid))
      throw new Refusal(loc`An opponent in Rooted Stance cannot be moved from its square (p.187).`);
    // A thrown token must land adjacent to the thrower's full footprint without overlapping it.
    if (!touching(moverBox, box(target, size, shift(target))))
      throw new Refusal(loc`A throw lands in a square next to the grapple square.`);
    moving = [target];
  } else moving = [mover];

  const staying = [...(kind === "second" ? [] : others), ...(kind === "throw" ? [mover] : [])].filter(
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
  const step = grappleGridStep(input.grid),
    size = input.grid.size;
  const options = new Map();
  for (const kind of kinds) {
    let reach = 1;
    if (kind === "standard" || kind === "escape") reach = Math.floor((Number(input.speed) || 0) / SQUARE_FEET);
    else if (kind === "exit" && input.mover) reach = Math.ceil(Math.max(input.mover.width, input.mover.height));
    else if (kind === "throw" && input.mover && input.target) {
      const span = Math.max(input.mover.width + input.target.width, input.mover.height + input.target.height);
      reach = Math.ceil((span * size) / step);
    }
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

/**
 * The plan for a clicked point. Footprints of tokens larger than one square overlap, so among the destinations that
 * cover the point, the one whose centre is nearest the point wins.
 */
export function grappleOptionAt(options, point, token, gridSize) {
  const w = token.width * gridSize,
    h = token.height * gridSize;
  let best = null,
    bestDistance = Infinity;
  for (const o of options) {
    if (point.x < o.lead.x || point.y < o.lead.y || point.x >= o.lead.x + w || point.y >= o.lead.y + h) continue;
    const distance = (o.lead.x + w / 2 - point.x) ** 2 + (o.lead.y + h / 2 - point.y) ** 2;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = o;
    }
  }
  return best;
}

/** Move the keyboard selection among highlighted squares using Arrow keys or Tab/Shift+Tab. */
export function grappleNextOptionIndex(options, currentIndex, key, shiftKey = false) {
  if (!options?.length) return -1;
  const cur = currentIndex >= 0 && currentIndex < options.length ? currentIndex : 0;
  if (key === "Tab") return (cur + (shiftKey ? -1 : 1) + options.length) % options.length;
  const dirs = {
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0]
  };
  const dir = dirs[key];
  if (!dir) return cur;
  const [vx, vy] = dir,
    from = options[cur].lead;
  let best = -1,
    bestScore = Infinity;
  for (let i = 0; i < options.length; i++) {
    if (i === cur) continue;
    const dx = options[i].lead.x - from.x,
      dy = options[i].lead.y - from.y;
    const forward = dx * vx + dy * vy;
    if (forward <= 0) continue;
    const lateral = Math.abs(dx * vy - dy * vx);
    // Prefer squares aligned with the pressed arrow, then closest along that direction.
    const score = forward + lateral * 3;
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best >= 0 ? best : (cur + (vx + vy > 0 ? 1 : -1) + options.length) % options.length;
}

/** The centre of a token at a position, in pixels. */
export function grappleTokenCentre(token, at, gridSize) {
  return { x: at.x + (token.width * gridSize) / 2, y: at.y + (token.height * gridSize) / 2 };
}

const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
const onSegment = (a, b, p) =>
  cross(a, b, p) === 0 &&
  p.x >= Math.min(a.x, b.x) &&
  p.x <= Math.max(a.x, b.x) &&
  p.y >= Math.min(a.y, b.y) &&
  p.y <= Math.max(a.y, b.y);

/**
 * Whether a straight path crosses or hits a wall that stops movement (including joined wall endpoints and corners).
 * Walls are { c: [x1, y1, x2, y2], move, door, ds }: move 0 and open doors (ds 1) let tokens through.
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
    return (
      (d1 * d2 < 0 && d3 * d4 < 0) ||
      onSegment(from, to, a) ||
      onSegment(from, to, b) ||
      onSegment(a, b, from) ||
      onSegment(a, b, to)
    );
  });
}

/** Kinds of movement a grapple benefits card still offers, by benefit index: [{ index, benefit, kinds }]. */
export function grappleBenefitMoves(award, done = {}) {
  if (!award || !Array.isArray(award.benefits)) return [];
  return award.benefits
    .map((benefit, index) => ({ index, benefit, kinds: GRAPPLE_BENEFIT_MOVES[benefit] ?? [] }))
    .filter(
      row =>
        (row.benefit !== "second" ||
          (award.eligibility?.[row.index]?.heldTarget && !award.eligibility[row.index].pinnedTarget)) &&
        row.kinds.length &&
        !done?.[`benefit-${row.index}`]
    );
}

/** The card button for each movement, in the reader's language. */
export function grappleMoveButtonText(benefit) {
  return {
    second: loc`Approach a second opponent`,
    enter: loc`Step into the opponent's square`,
    move: loc`Move on the map`,
    throw: loc`Throw on the map`,
    escape: loc`Escape on the map`
  }[benefit];
}

/** The GC undo button for a completed grapple movement, in the reader's language. */
export function grappleUndoButtonText(benefit) {
  return {
    second: loc`Undo second opponent move`,
    enter: loc`Undo grapple step`,
    move: loc`Undo grapple move`,
    throw: loc`Undo grapple throw`,
    escape: loc`Undo grapple escape`
  }[benefit];
}

/** What to do once the squares are shown, in the reader's language. */
export function grappleMoveHint(kind) {
  return kind === "throw"
    ? loc`Click a highlighted square, or use Arrow keys and Enter to throw the opponent there. Esc cancels.`
    : loc`Drag the token, click a highlighted square, or use Arrow keys and Enter. Esc cancels.`;
}
