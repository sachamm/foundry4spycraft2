import { blastRing, occupiedGridDistance } from "./map.mjs";
import { deviationDie } from "./gc/combat-reference.mjs";
import { blastExposurePlan } from "./blast-exposure.mjs";
import { Refusal } from "../error-notices.mjs";
import { loc } from "../i18n.mjs";

export async function blastAttack(total, range, roll) {
  if (!Number.isSafeInteger(total) || !Number.isInteger(range) || range < 1 || range > 10)
    throw new Refusal(loc`Check the attack total and range increment.`);
  const hit = total >= 15;
  const die = deviationDie(range);
  const direction = hit ? 0 : await roll("1d8"),
    distance = hit ? 0 : await roll(die);
  const angle = ((direction - 1) * Math.PI) / 4;
  return {
    total,
    defense: 15,
    hit,
    range,
    die,
    direction,
    distance,
    dx: Math.round(Math.sin(angle)) * distance,
    dy: -Math.round(Math.cos(angle)) * distance
  };
}

export function groundZero({ x, y, elevation, square, increment, offsetX, offsetY, attack }) {
  const span = Math.max(1, Math.ceil(increment / square));
  if (
    ![x, y, offsetX, offsetY].every(Number.isSafeInteger) ||
    !Number.isFinite(elevation) ||
    !(square > 0) ||
    !(increment > 0) ||
    [offsetX, offsetY].some(v => v < 0 || v >= span)
  )
    throw new Refusal(loc`Ground Zero must include the landing square.`);
  return {
    x: (x + attack.dx - offsetX) * square,
    y: (y + attack.dy - offsetY) * square,
    elevation,
    width: span * square,
    height: span * square
  };
}

export function freezeBlast(geometry, rows) {
  const { rolled, increment, smothererUuid, maximum } = geometry;
  const seen = new Set();
  const targets = rows.map(row => {
    const key = row.tokenUuid;
    if (!key || seen.has(key)) throw new Refusal(loc`Review each token once.`);
    seen.add(key);
    if (row.included && row.barrier && row.route === "clear")
      throw new Refusal(loc`Record a failed Damage save before passing through cover.`);
    const result = blastExposurePlan(
      rolled,
      [{ ...row, uuid: key, distanceFeet: row.ring * increment }],
      increment,
      geometry
    ).targets[0];
    const damage = !row.included || row.route === "blocked" ? 0 : key === smothererUuid ? maximum : result.damage;
    return { ...row, damage };
  });
  if (!targets.some(row => row.damage > 0))
    throw new Refusal(loc`Include a target reached by the blast before resolving it.`);
  return structuredClone({ ...geometry, targets });
}

export function blastTypes(type, { deaf = false, blind = false, lineOfSight = true } = {}) {
  return (type === "flashBang" ? ["flash", "bang"] : [type]).filter(
    t => !(t === "bang" && deaf) && !(t === "flash" && (blind || !lineOfSight))
  );
}

export function previousMove(record, combat) {
  if (
    !record ||
    !combat?.started ||
    record.combat !== combat.id ||
    record.round !== combat.round ||
    record.count !== combat.combatant?.initiative + 1
  )
    return "none";
  return record.action;
}

const overlaps = (a, b) =>
  a.elevation === b.elevation &&
  a.x < b.x + b.width &&
  a.x + a.width > b.x &&
  a.y < b.y + b.height &&
  a.y + a.height > b.y;

/** One increment of travel at most. Inspect each occupied square along the displacement, including intermediate cells. */
export function escapeSquares(geometry, row, { bounds, occupied, clear }) {
  const { originBox, increment, square, diagonal } = geometry,
    start = row.box,
    steps = Math.min(Math.ceil(increment / square), Math.ceil(Math.max(bounds.width, bounds.height) / square));
  const choices = [];
  for (let i = -steps; i <= steps; i++)
    for (let j = -steps; j <= steps; j++) {
      const dest = { ...start, x: start.x + i * square, y: start.y + j * square };
      const point = { ...start, width: square, height: square };
      if (occupiedGridDistance(point, { ...point, x: dest.x, y: dest.y }, { square, diagonal }) > increment) continue;
      if (blastRing(originBox, dest, increment, { square, diagonal }) !== row.ring + 1) continue;
      if (
        dest.x < bounds.x ||
        dest.y < bounds.y ||
        dest.x + start.width > bounds.x + bounds.width ||
        dest.y + start.height > bounds.y + bounds.height
      )
        continue;
      const count = Math.max(Math.abs(i), Math.abs(j));
      let valid = count > 0;
      for (let k = 1; k <= count && valid; k++) {
        const cell = {
          ...start,
          x: start.x + Math.round((i * k) / count) * square,
          y: start.y + Math.round((j * k) / count) * square
        };
        if (occupied.some(b => overlaps(cell, b))) valid = false;
      }
      for (let left = 0; left < start.width && valid; left += square)
        for (let top = 0; top < start.height && valid; top += square) {
          const x = left + Math.min(square, start.width - left) / 2,
            y = top + Math.min(square, start.height - top) / 2;
          valid = clear({ x: start.x + x, y: start.y + y }, { x: dest.x + x, y: dest.y + y }) === true;
        }
      if (valid) choices.push({ x: dest.x, y: dest.y });
    }
  return choices.sort((a, b) => Math.hypot(a.x - start.x, a.y - start.y) - Math.hypot(b.x - start.x, b.y - start.y));
}
