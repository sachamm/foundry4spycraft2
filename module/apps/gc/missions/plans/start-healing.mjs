/**
 * Healing between missions, per agent (GC Console plan v17, 4.2; rule p.332). Pure.
 *
 * Each open injury with a healing time in missions moves on at a mission's start: by one step for an agent on the
 * team, and by one more for each full month of downtime, counted per agent from `flags.spycraft2.downtimeFrom` (an
 * in-world calendar day). An agent off the team heals by the months alone.
 *
 * `healingPlan(agents, { team, clock, fromClock })` takes plain agents
 * (`{ id, name, downtimeFrom, injuries: [{ id, name, dice: { formula, fixed } | null, care }] }`), the team's ids,
 * the clock's date after Start's clock row (null while the clock has none) and the ticks "Count from the clock
 * instead" (`{ [agentId]: true }`). It returns one entry per agent that heals or whose anchor is worth showing:
 *
 *   { id, name, onTeam, anchor, anchorState, months, steps, anchorTo, injuries: [{ id, name, formula, total,
 *     leftBefore, leftAfter, healed, steps, missionsBefore }] }
 *
 *  - `anchorState`: "counted" (months counted from the anchor), "none" (no anchor yet), "ahead" (the anchor is after
 *    the clock: nothing counted, shown with its tick), "fromClock" (ahead, and the tick is set) or "noClock".
 *  - `anchorTo`: the day Start writes to the agent's anchor, or null to leave it. The team's anchor moves to the
 *    clock; an anchor off the team moves on by the months counted. An anchor never moves backwards, except by the
 *    tick (which the healing Undo note takes back).
 *  - An injury whose healing time is not rolled yet has `total: null` and its `formula`; Start rolls it, once, and
 *    `healedCare(care, total, steps)` then gives the care to store.
 */
import { injuryHealingLeft } from "../../../../rules/critical-injuries.mjs";
import { compareDates, daysInMonth, fullMonthsBetween, storedDate } from "../dates.mjs";

const count = value => Math.max(0, Math.trunc(Number(value) || 0));

/** A date cut to its calendar day (`{ year, month, day }`), or null unless it has all three. */
export function dayOf(date) {
  const stored = storedDate(date);
  return stored && stored.month !== null && stored.day !== null
    ? { year: stored.year, month: stored.month, day: stored.day }
    : null;
}

/** A day moved on by whole months, kept inside the month it lands in. */
export function monthsOn(day, months) {
  const index = day.year * 12 + (day.month - 1) + months,
    year = Math.floor(index / 12),
    month = (index % 12) + 1;
  return { year, month, day: Math.min(day.day, daysInMonth(year, month)) };
}

/**
 * An injury's care after `steps` more missions of healing, given its healing time: `{ care, left, healed }`. The
 * stored Surgery count is kept as it is read, so a Surgery recorded meanwhile keeps its place.
 */
export function healedCare(care = {}, total, steps) {
  const next = { ...care, healingTotal: total, missions: count(care.missions) + count(steps) },
    left = injuryHealingLeft(next),
    healed = left === 0;
  return { care: healed ? { ...next, healed: true } : next, left, healed };
}

/**
 * What Start writes on one agent, decided at the write from the agent as it is then. `live` and `before` are
 * `{ downtimeFrom, care }` now and when the rolls were stored; `change` is `{ liquidationMissions?, downtimeFrom?,
 * care: { [injuryId]: { healingTotal, missions } } }`. A resumed Start must not write over what someone
 * recorded meanwhile:
 *
 *  - a downtime day changed since `before` (and not to the day this Start writes) is left as it is, and so are the
 *    agent's injuries, whose healing was counted from the old day;
 *  - a healing time on the agent stands, whoever recorded it; this Start's roll is used only where there is none;
 *  - an injury whose mission count changed since `before` (and not to the count this Start writes) is left as it
 *    is: adding this Start's steps to it could not be told apart from the same write made again, and the Undo
 *    note could not put back a count it never saw.
 *
 * An injury already healed is left alone unless its count is the one this Start writes (the same write made
 * again). Returns `{ liquidationMissions?, downtimeFrom?, care: { [injuryId]: { healingTotal, missions, healed } } }`.
 */
export function agentWrite(live = {}, change = {}, before = null) {
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null),
    out = { care: {} };
  if ("liquidationMissions" in change) {
    // A liquidation count changed since `before` (an Undo note pressed, a correction) is left as it is too. A
    // correction to exactly the count Start writes cannot be told from Start's own landed write and is taken as it
    // (accepted limit: the outcome is the count both wanted).
    const now = count(live?.liquidationMissions),
      changedSince = before && now !== count(before.liquidationMissions) && now !== count(change.liquidationMissions);
    if (!changedSince) out.liquidationMissions = change.liquidationMissions;
  }
  if (change.downtimeFrom) {
    const now = dayOf(live?.downtimeFrom);
    const movedSince = before && !same(now, dayOf(before.downtimeFrom)) && !same(now, dayOf(change.downtimeFrom));
    // The months of healing were counted from the day that has since changed, so they are not applied either.
    if (movedSince) return out;
    out.downtimeFrom = change.downtimeFrom;
  }
  for (const [id, care] of Object.entries(change.care ?? {})) {
    // An injury removed since the plan (`live.injuries` lists those the agent still has) is not healed.
    if (Array.isArray(live?.injuries) && !live.injuries.includes(id)) continue;
    const now = live?.care?.[id] ?? {},
      total = Number.isSafeInteger(now.healingTotal) ? now.healingTotal : care.healingTotal,
      countedSince =
        before && count(now.missions) !== count(before.care?.[id]?.missions) && count(now.missions) !== care.missions,
      next = healedCare({ ...now, healed: false, missions: 0 }, total, care.missions).care;
    if (countedSince) continue;
    if (now.healed === true && !(next.healed && now.missions === next.missions)) continue;
    out.care[id] = { healingTotal: total, missions: next.missions, healed: next.healed === true };
  }
  return out;
}

const openInjury = injury =>
  injury && injury.care?.healed !== true && (injury.dice || Number.isSafeInteger(injury.care?.healingTotal));

export function healingPlan(agents = [], { team = [], clock = null, fromClock = {} } = {}) {
  const today = dayOf(clock);
  return (agents ?? []).flatMap(agent => {
    const onTeam = team.includes(agent.id),
      anchor = dayOf(agent.downtimeFrom),
      open = (agent.injuries ?? []).filter(openInjury);
    let anchorState = "counted",
      months = 0,
      anchorTo = null;
    if (!today) anchorState = "noClock";
    else if (!anchor) {
      anchorState = "none";
      anchorTo = onTeam ? today : null;
    } else if (compareDates(anchor, today) > 0) {
      const ticked = fromClock?.[agent.id] === true;
      anchorState = ticked ? "fromClock" : "ahead";
      anchorTo = ticked ? today : null;
    } else {
      months = fullMonthsBetween(anchor, today);
      const moved = onTeam ? today : months ? monthsOn(anchor, months) : anchor;
      anchorTo = compareDates(moved, anchor) === 0 ? null : moved;
    }
    const steps = (onTeam ? 1 : 0) + months;
    // An agent off the team with nothing to heal is left alone, anchor and all.
    if (!onTeam && !open.length) return [];
    if (!onTeam && !steps && anchorState === "counted") return [];
    const injuries = (steps ? open : []).map(injury => {
      const total = Number.isSafeInteger(injury.care?.healingTotal)
        ? injury.care.healingTotal
        : (injury.dice?.fixed ?? null);
      const base = {
        id: injury.id,
        name: injury.name,
        formula: total === null ? injury.dice.formula : null,
        steps,
        // The count this plan adds to; Start compares against it, so a count set by hand after the plan is kept.
        missionsBefore: count(injury.care?.missions)
      };
      if (total === null) return { ...base, total: null, leftBefore: null, leftAfter: null, healed: null };
      const after = healedCare(injury.care, total, steps);
      return {
        ...base,
        total,
        leftBefore: injuryHealingLeft({ ...injury.care, healingTotal: total }),
        leftAfter: after.left,
        healed: after.healed
      };
    });
    // A team agent whose anchor is ahead of the clock is always shown, hurt or not: that is the line with the
    // "count from the clock instead" tick, and it must not vanish while the tick is clear.
    const aheadOnTeam = onTeam && anchorState === "ahead";
    if (!injuries.length && !anchorTo && !aheadOnTeam && !(open.length && anchorState !== "counted")) return [];
    return [{ id: agent.id, name: agent.name, onTeam, anchor, anchorState, months, steps, anchorTo, injuries }];
  });
}
