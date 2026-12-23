/**
 * Dramatic Conflicts (pp.363–388): Lead, secret Strategies, an opposed check and Advantages.
 * The Predator wins at Lead 0 or less, the Prey at Lead 10 or more.
 * This module tracks the round structure and the numbers; each Advantage's narrative effect is
 * reported for the GC to apply.
 */
import { leadAdvantageShift } from "../campaign-rules.mjs";
import { GC_DATA } from "../gc-tables.mjs";
import { countNoun, loc } from "../../i18n.mjs";
import { Refusal } from "../../error-notices.mjs";

const C = GC_DATA.conflicts;
export const CONFLICT_TYPES = C.types;
const SIDES = ["predator", "prey"];
const other = side => (side === "predator" ? "prey" : "predator");
const whole = value => Number.isSafeInteger(value);
const type = id => {
  const found = C.types[id];
  if (!found) throw new Refusal(loc`Unknown Dramatic Conflict type.`);
  return found;
};

/**
 * Chase feats the tracker carries out (pp.192–193). Each side records which of them its participant has.
 * - Jackrabbit Start (Prey) / Relentless Pursuit (Predator), chase or manhunt: starting Lead ±2 in their favour, and
 *   every Strategy offers them the Lead Advantage.
 * - Daredevil, chase: Strategies are chosen as if Acceleration and Turning were 2 higher, and Stunt is open.
 * - Defensive Driving (Prey Strategies) / Offensive Driving (Predator Strategies), chase: the Strategy's penalty is
 *   halved, rounded down. Each also has a once-per-chase use, recorded with `useConflictFeat`.
 * - Photo Finish, chase: the side lowers its own Acceleration and Turning by 2, and every other participant's by 2.
 * - Breaking Points (Predator) / Hold Out (Prey), interrogation or brainwashing (pp.208–209): starting Lead ±1 in
 *   the side's favour; any Strategy of the side's own list regardless of its requirements; and, for +1 error range on
 *   the side's check, the round's duration is halved (Breaking Points) or doubled (Hold Out), via `declarePace`.
 */
export const CONFLICT_FEATS = Object.freeze([
  "Jackrabbit Start",
  "Relentless Pursuit",
  "Daredevil",
  "Defensive Driving",
  "Offensive Driving",
  "Photo Finish",
  "Breaking Points",
  "Hold Out",
  "Bail Out!",
  "Driving Instincts",
  "Dash",
  "Lane Dancer",
  "Mount Up",
  "Wind Rider"
]);

/**
 * Chase feats that let one side treat Tight Maneuvering Room as Close, or Close as Open, and give +2 on checks and
 * saves made because of a Crisis Advantage (pp.192–193), each for one way of moving: on foot (Dash), ground vehicles
 * (Lane Dancer), mounts (Mount Up) or aircraft (Wind Rider).
 */
export const ROOM_FEATS = Object.freeze({
  Dash: mover => mover?.kind === "foot",
  "Lane Dancer": mover => mover?.kind === "vehicle" && ["PGV", "SGV", "HGV"].includes(mover.vehicleClass),
  "Mount Up": mover => mover?.kind === "vehicle" && mover.vehicleClass === "M/AD",
  "Wind Rider": mover => mover?.kind === "vehicle" && ["PSA", "PFA", "SVA", "RWA"].includes(mover.vehicleClass)
});
/** The room-easing feat that applies to a side, if any. */
export const roomFeatFor = (feats = [], mover) =>
  Object.keys(ROOM_FEATS).find(feat => feats.includes(feat) && ROOM_FEATS[feat](mover)) ?? "";
/** Tight is treated as Close and Close as Open; other grades are unchanged. */
export const easedRoom = key => ({ tight: "close", close: "open" })[key] ?? key;
const has = (conflict, side, feat) => (conflict[side]?.feats ?? []).includes(feat);
const LEAD_FEATS = { prey: "Jackrabbit Start", predator: "Relentless Pursuit" };
const leadFeat = (conflict, side) =>
  ["chase", "manhunt"].includes(conflict.type) && has(conflict, side, LEAD_FEATS[side]);
const MIND_FEATS = { predator: "Breaking Points", prey: "Hold Out" };
const mindFeat = (conflict, side) =>
  ["interrogation", "brainwashing"].includes(conflict.type) && has(conflict, side, MIND_FEATS[side]);

/** A side's ratings with Photo Finish reductions applied. */
export function conflictRatings(conflict, side) {
  const ratings = { ...(conflict[side]?.ratings ?? {}) },
    drop = 2 * (conflict.photoFinish ?? 0);
  if (drop)
    for (const key of ["Acceleration", "Turning"])
      if (key in ratings) ratings[key] = Math.max(0, (ratings[key] ?? 0) - drop);
  return ratings;
}

/** Starting Lead from the type's printed rule: the listed default unless the GC picks one of its conditional values. */
export function startConflict(typeId, { lead = null, predator = {}, prey = {}, name = "" } = {}) {
  const rules = type(typeId);
  const start = lead ?? rules.startingLead?.default;
  if (start === null || start === undefined)
    throw new Refusal(
      loc`Enter the starting Lead: ${rules.startingLead?.summary ?? loc`see the Conflict description`}`
    );
  if (!whole(start) || start <= C.leadMin || start >= C.leadMax)
    throw new Refusal(loc`The starting Lead must be from ${C.leadMin + 1} to ${C.leadMax - 1}.`);
  const side = data => ({
    name: data.name ?? "",
    actorUuid: data.actorUuid ?? null,
    ratings: { ...(data.ratings ?? {}) },
    feats: (data.feats ?? []).filter(feat => CONFLICT_FEATS.includes(feat)),
    strategy: null,
    result: null,
    critical: null
  });
  const conflict = {
    version: 1,
    type: typeId,
    name: name || rules.name,
    round: 1,
    step: "strategies",
    lead: start,
    predator: side(predator),
    prey: side(prey),
    winner: null,
    history: [],
    carry: {}
  };
  // Jackrabbit Start raises the starting Lead by 2, Relentless Pursuit lowers it by 2; it stays inside the track.
  const shift =
    (leadFeat(conflict, "prey") ? 2 : 0) -
    (leadFeat(conflict, "predator") ? 2 : 0) +
    (mindFeat(conflict, "prey") ? 1 : 0) -
    (mindFeat(conflict, "predator") ? 1 : 0);
  if (shift) {
    conflict.lead = Math.min(C.leadMax - 1, Math.max(C.leadMin + 1, start + shift));
    conflict.startingLeadFeats = { before: start, shift };
  }
  return conflict;
}

/** Strategies a side may choose now. Requirements the tracker cannot verify are returned as `other` for the GC. */
export function availableStrategies(conflict, side) {
  if (!SIDES.includes(side)) throw new Refusal(loc`Choose Predator or Prey.`);
  const rules = type(conflict.type),
    daredevil = conflict.type === "chase" && has(conflict, side, "Daredevil"),
    ratings = conflictRatings(conflict, side);
  if (daredevil) for (const key of ["Acceleration", "Turning"]) ratings[key] = (ratings[key] ?? 0) + 2;
  return rules.strategies
    .filter(strategy => strategy.side === "general" || strategy.side === side)
    .map(strategy => {
      const reasons = [];
      if (strategy.leadMin !== null && conflict.lead < strategy.leadMin) reasons.push(loc`Lead ${strategy.leadMin}+`);
      if (strategy.leadMax !== null && conflict.lead > strategy.leadMax)
        reasons.push(loc`Lead ${strategy.leadMax} or less`);
      const needs = strategy.ratings ?? [];
      if (needs.length) {
        const met = needs.map(need => (ratings[need.rating] ?? 0) >= need.min);
        const ok = strategy.ratingsMode === "all" ? met.every(Boolean) : met.some(Boolean);
        if (!ok)
          reasons.push(
            needs.map(need => `${need.rating} ${need.min}+`).join(strategy.ratingsMode === "all" ? " and " : " or ")
          );
      }
      // Bail Out!: the Prey may attempt Long Gone at any time, and crashes at the end of the round.
      if (
        conflict.type === "chase" &&
        side === "prey" &&
        strategy.id === "long-gone" &&
        has(conflict, side, "Bail Out!")
      ) {
        reasons.length = 0;
        return {
          ...strategy,
          available: true,
          reasons,
          confirm: loc`Bail Out!: the Prey automatically crashes at the end of this Conflict round`
        };
      }
      // Daredevil supplies the Stunt Strategy's feat requirement.
      let confirm = daredevil && strategy.id === "stunt" ? "" : strategy.other || "";
      // Breaking Points and Hold Out open every Strategy of the side's own list, whatever it requires.
      if (strategy.side === side && mindFeat(conflict, side)) {
        reasons.length = 0;
        confirm = "";
      }
      return { ...strategy, available: reasons.length === 0, reasons, confirm };
    });
}

/** Step 1: each side secretly commits one Strategy; there is no backing out once chosen. */
export function chooseStrategy(conflict, side, strategyId, { confirmOther = false } = {}) {
  if (conflict.winner) throw new Refusal(loc`This conflict is over.`);
  if (conflict.step !== "strategies") throw new Refusal(loc`Strategies are chosen at the start of the Conflict round.`);
  const choice = availableStrategies(conflict, side).find(strategy => strategy.id === strategyId);
  if (!choice) throw new Refusal(loc`That Strategy is not open to this side.`);
  if (!choice.available) throw new Refusal(loc`${choice.name} requires ${choice.reasons.join("; ")}.`);
  if (choice.confirm && !confirmOther) throw new Refusal(loc`${choice.name}: the GC must confirm “${choice.confirm}”.`);
  if (conflict[side].strategy) throw new Refusal(loc`A chosen Strategy cannot be changed.`);
  const next = structuredClone(conflict);
  next[side].strategy = strategyId;
  if (SIDES.every(key => next[key].strategy)) next.step = "check";
  return next;
}

/**
 * Driving Instincts, p.192: after both Strategies are chosen and before they are revealed, the side guesses the
 * opponent's. A correct guess gives the opponent a penalty on this round's check equal to the side's Chase feats.
 */
export function guessStrategy(conflict, side, strategyId, chaseFeats) {
  if (!SIDES.includes(side)) throw new Refusal(loc`Choose Predator or Prey.`);
  if (conflict.winner) throw new Refusal(loc`This conflict is over.`);
  if (conflict.type !== "chase" || !has(conflict, side, "Driving Instincts"))
    throw new Refusal(loc`Driving Instincts needs a chase participant with the feat.`);
  if (conflict.step !== "strategies") throw new Refusal(loc`Guess before the Strategies are revealed.`);
  if (conflict.instinct?.round === conflict.round && conflict.instinct.side === side)
    throw new Refusal(loc`Already guessed this round.`);
  if (!Number.isSafeInteger(chaseFeats) || chaseFeats < 1)
    throw new Refusal(loc`Enter the side’s number of Chase feats.`);
  if (!type(conflict.type).strategies.some(entry => entry.id === strategyId))
    throw new Refusal(loc`Choose a Strategy.`);
  return {
    ...structuredClone(conflict),
    instinct: { round: conflict.round, side, guess: strategyId, penalty: chaseFeats }
  };
}
/** The Driving Instincts penalty on a side's check this round, once both Strategies are known. */
export function instinctPenalty(conflict, side) {
  const i = conflict.instinct;
  return i && i.round === conflict.round && i.side === other(side) && conflict[side]?.strategy === i.guess
    ? i.penalty
    : 0;
}

/** The Strategy's printed modifier to that side's opposed skill check, after Defensive or Offensive Driving. */
export function strategyModifier(conflict, side) {
  const strategy = type(conflict.type).strategies.find(entry => entry.id === conflict[side].strategy),
    printed = strategy?.modifier ?? 0;
  const halves =
    conflict.type === "chase" &&
    printed < 0 &&
    ((strategy.side === "prey" && has(conflict, side, "Defensive Driving")) ||
      (strategy.side === "predator" && has(conflict, side, "Offensive Driving")));
  return (halves ? -Math.floor(-printed / 2) : printed) - instinctPenalty(conflict, side);
}

/**
 * Step 2: opposed check. Results are final totals including the Strategy modifier.
 * The winner takes 1 Advantage plus 1 per full 4 points of margin. A winner's critical success
 * and a loser's critical failure each move the Lead 1 in the winner's favour.
 * A tie is broken as any opposed check (p.91): pass `tieWinner`.
 */
export function resolveCheck(conflict, { predator, prey, tieWinner = null }) {
  if (conflict.step !== "check") throw new Refusal(loc`Both sides must choose a Strategy first.`);
  for (const [side, entry] of Object.entries({ predator, prey }))
    if (!Number.isFinite(entry?.result)) throw new Refusal(loc`Enter the ${side}'s check result.`);
  let winner = predator.result > prey.result ? "predator" : prey.result > predator.result ? "prey" : tieWinner;
  if (!SIDES.includes(winner))
    throw new Refusal(loc`The opposed check is tied: break the tie (p.91) and name the winner.`);
  const loser = other(winner),
    results = { predator, prey };
  const margin = Math.abs(predator.result - prey.result);
  const next = structuredClone(conflict);
  for (const side of SIDES) {
    next[side].result = results[side].result;
    next[side].critical = results[side].critical ?? null;
  }
  let criticalShift = 0;
  if (results[winner].critical === "success") criticalShift += 1;
  if (results[loser].critical === "failure") criticalShift += 1;
  next.lead = moveLead(next.lead, winner, criticalShift);
  next.pending = { winner, margin, advantages: 1 + Math.floor(margin / 4), criticalShift, chosen: [] };
  next.step = "advantages";
  return finish(next);
}

const moveLead = (lead, winner, points) => lead + (winner === "prey" ? points : -points);

/** Advantages the winner may pick: those listed with the winner's Strategy ("*" opens every one except Victory). */
export function advantageOptions(conflict) {
  if (!conflict.pending) return [];
  const rules = type(conflict.type),
    strategy = rules.strategies.find(entry => entry.id === conflict[conflict.pending.winner].strategy);
  const names = strategy?.advantages ?? [],
    alwaysLead = leadFeat(conflict, conflict.pending.winner);
  return rules.advantages.filter(advantage =>
    names.includes("*") ? !advantage.victory : names.includes(advantage.name) || (alwaysLead && advantage.id === "lead")
  );
}

/**
 * Step 3: the winner spends his Advantage picks. `picks` is a list of advantage ids (repeats allowed).
 * `leadShift` overrides the computed Lead change when an Advantage's repeat rule needs the GC's count.
 */
export function chooseAdvantages(conflict, picks, { leadShift = null, room = null, movers = {} } = {}) {
  if (conflict.step !== "advantages" || !conflict.pending) throw new Refusal(loc`Resolve the opposed check first.`);
  const options = advantageOptions(conflict),
    { winner, advantages: allowed } = conflict.pending;
  if (!Array.isArray(picks) || picks.length < 1 || picks.length > allowed)
    throw new Refusal(loc`Choose 1 to ${allowed} ${countNoun(allowed, loc`Advantage`, loc`Advantages`)}.`);
  const chosen = picks.map(id => {
    const found = options.find(option => option.id === id);
    if (!found) throw new Refusal(loc`That Advantage is not listed with the winning Strategy.`);
    return found;
  });
  const counts = {},
    campaignShift = leadAdvantageShift();
  for (const advantage of chosen) counts[advantage.id] = (counts[advantage.id] ?? 0) + 1;
  // The Lead Advantage moves the Lead once, plus once more per `repeatEvery` further picks in the same round.
  const computed = Object.entries(counts).reduce((sum, [id, times]) => {
    const advantage = options.find(option => option.id === id),
      printed = advantage.leadShift ?? 0,
      // Speed-Frame raises every Lead Advantage's effect by 1 and Thriller lowers it by 1, minimum 0 (p.408).
      base = printed ? Math.max(0, printed + campaignShift) : 0;
    return (
      sum + (base ? base * (1 + (advantage.repeatEvery ? Math.floor((times - 1) / advantage.repeatEvery) : 0)) : 0)
    );
  }, 0);
  const shift = leadShift === null ? computed : leadShift;
  if (!whole(shift) || shift < 0) throw new Refusal(loc`Enter the Lead change as a whole number.`);
  let next = structuredClone(conflict);
  next.lead = moveLead(next.lead, winner, shift);
  const victory = chosen.some(advantage => advantage.victory);
  const swap = chosen.find(advantage => advantage.swapRoles);
  if (swap && !victory) {
    // Predator and Prey trade places, then the Lead changes by the printed flat amount.
    [next.predator, next.prey] = [next.prey, next.predator];
    // The chase's own record of who rides or runs as each role trades places with them.
    if (next.chase && ("predator" in next.chase || "prey" in next.chase))
      next.chase = { ...next.chase, predator: next.chase.prey, prey: next.chase.predator };
    // So does everything else recorded under a role: the once-per-chase feats each participant has used, and the
    // Smash points one of them holds.
    if (next.featUses) next.featUses = { predator: next.featUses.prey ?? [], prey: next.featUses.predator ?? [] };
    const smash = next.chase?.smash;
    if (smash && SIDES.includes(smash.side))
      next.chase = { ...next.chase, smash: { ...smash, side: other(smash.side) } };
    next.lead += swap.absoluteLeadChange ?? 0;
    next.swapped = (next.swapped ?? 0) + 1;
  }
  const halted = chosen.some(advantage => advantage.endsConflictNoWinner);
  if (counts.room) {
    const target = roomAfterAdvantage(conflictRoom(conflict), counts.room, room);
    if (next.chase) next.chase = { ...next.chase, room: target };
    else next.room = target;
  }
  if (counts.pause) next.paused = (next.paused ?? 0) + counts.pause;
  // The round is recorded in the roles it was played in, so its winner, Strategies and results agree; `swapped` marks
  // a round that ended with those roles traded.
  next.history.push({
    round: next.round,
    lead: next.lead,
    winner,
    margin: next.pending.margin,
    criticalShift: next.pending.criticalShift,
    strategies: { predator: conflict.predator.strategy, prey: conflict.prey.strategy },
    results: { predator: conflict.predator.result, prey: conflict.prey.result },
    advantages: chosen.map(advantage => advantage.id),
    leadShift: shift,
    ...(swap && !victory ? { swapped: true } : {})
  });
  next.pending = null;
  next.step = "outside";
  const effects = advantageEffects(conflict, counts, { winner, movers, room: conflictRoom(next) });
  next.history.at(-1).effects = effects;
  next.history.at(-1).notes = [...new Set(chosen)]
    .filter(advantage => !advantage.leadShift && !advantage.victory)
    .map(advantage => {
      const times = counts[advantage.id] > 1 ? ` × ${counts[advantage.id]}` : "",
        effect = effects.find(entry => entry.id === advantage.id);
      if (effect) return `${advantage.name}${times}: ${effect.text}`;
      return `${advantage.name}${times}: ${advantage.summary}${times && advantage.repeat ? ` ${advantage.repeat}` : ""}`;
    });
  if (victory) {
    next.winner = winner;
    next.step = "ended";
    return next;
  }
  if (halted) {
    next.winner = "none";
    next.step = "ended";
    return next;
  }
  return finish(next);
}

function finish(conflict) {
  if (conflict.lead <= C.leadMin) {
    conflict.winner = "predator";
    conflict.step = "ended";
  } else if (conflict.lead >= C.leadMax) {
    conflict.winner = "prey";
    conflict.step = "ended";
  }
  return conflict;
}

/**
 * Step 4 done: begin the next Conflict round with fresh Strategies. While a Pause Advantage holds, the new round
 * skips Steps 1–3 (the Lead stays put) and goes straight to actions outside the Conflict.
 */
export function nextRound(conflict) {
  if (conflict.winner) throw new Refusal(loc`This conflict is over.`);
  if (conflict.step !== "outside") throw new Refusal(loc`Finish the current Conflict round first.`);
  const next = structuredClone(conflict);
  next.round += 1;
  next.step = "strategies";
  for (const side of SIDES) Object.assign(next[side], { strategy: null, result: null, critical: null });
  if (next.paused > 0) {
    next.paused -= 1;
    next.step = "outside";
    next.history.push({ round: next.round, lead: next.lead, paused: true });
  }
  return next;
}

/* ---------------------------------------------------------------------- */
/*  Advantage effects (p.366)                                              */
/* ---------------------------------------------------------------------- */

/** Maneuvering Room grades from most to least open (Table 6.1). */
export const ROOM_GRADES = Object.freeze(["open", "close", "crowded", "tight"]);
/** The chase's current Maneuvering Room, wherever it is recorded. */
export const conflictRoom = conflict => conflict.chase?.room ?? conflict.room ?? null;

/**
 * The Room Advantage: one or two picks shift the Maneuvering Room 1 grade in the winner's chosen direction; 3 picks
 * in one round let the winner name any grade. Without a recorded grade the winner names it.
 */
export function roomAfterAdvantage(current, picks, target) {
  if (!ROOM_GRADES.includes(target)) throw new Refusal(loc`Choose the Maneuvering Room the Room Advantage moves to.`);
  if (picks >= 3 || !ROOM_GRADES.includes(current)) return target;
  if (Math.abs(ROOM_GRADES.indexOf(target) - ROOM_GRADES.indexOf(current)) !== 1)
    throw new Refusal(loc`Fewer than 3 Room picks move the Maneuvering Room 1 grade; 3 picks name any grade.`);
  return target;
}

/** The Crisis DC by Maneuvering Room grade (Table 6.1). */
const CRISIS_DC = { open: 15, close: 20, crowded: 30, tight: 40 };

/**
 * The Crisis Advantage's Maneuver DCs. Every participant rolls against the room's DC; a side whose room feat applies
 * treats Tight as Close and Close as Open (and has +2); each extra pick lowers the winner's own DC by 5, to a minimum
 * of 10.
 */
export function crisisDCs(conflict, picks, { winner, movers = {}, room = conflictRoom(conflict) } = {}) {
  return Object.fromEntries(
    SIDES.map(side => {
      const feat = roomFeatFor(conflict[side]?.feats ?? [], movers[side]),
        grade = feat ? easedRoom(room) : room;
      let dc = CRISIS_DC[grade] ?? null;
      if (dc !== null && side === winner) dc = Math.max(10, dc - 5 * (picks - 1));
      return [side, { dc, feat, bonus: feat ? 2 : 0 }];
    })
  );
}

const roleName = (conflict, side) => conflict[side]?.name || (side === "predator" ? loc`Predator` : loc`Prey`);
const ROOM_NAMES = () => ({ open: loc`Open`, close: loc`Close`, crowded: loc`Crowded`, tight: loc`Tight` });

/**
 * What the chosen Advantages do this round, worked out where the tracker knows the numbers. Each entry has the
 * Advantage `id` and a `text` line for the chat card; where dice are rolled, a `roll` with its formula.
 */
export function advantageEffects(conflict, counts, { winner, movers = {}, room = conflictRoom(conflict) } = {}) {
  const loser = other(winner),
    won = roleName(conflict, winner),
    lost = roleName(conflict, loser),
    effects = [],
    // Attack, Defense, Crisis, Impact, Stress and Room are chase rules; other conflicts keep their own summaries.
    chase = conflict.type === "chase";
  const n = id => counts[id] ?? 0;
  if (chase && n("attack")) {
    const more = n("attack") - 1;
    effects.push({
      id: "attack",
      bonus: 4 + 2 * more,
      threat: more,
      text: more
        ? loc`${won} has +${4 + 2 * more} and +${more} threat range on attacks against anyone else in the chase for 1 full round.`
        : loc`${won} has +4 on attacks against anyone else in the chase for 1 full round.`
    });
  }
  if (chase && n("defense")) {
    const more = n("defense") - 1;
    effects.push({
      id: "defense",
      bonus: 4 + 2 * more,
      error: more,
      text: more
        ? loc`${won} has +${4 + 2 * more} Defense and attacks against them have +${more} error range, from anyone else in the chase for 1 full round.`
        : loc`${won} has +4 Defense against attacks from anyone else in the chase for 1 full round.`
    });
  }
  if (chase && n("crisis")) {
    const dcs = crisisDCs(conflict, n("crisis"), { winner, movers, room });
    const line = side =>
      dcs[side].dc === null
        ? loc`${roleName(conflict, side)} against the room's Crisis DC`
        : loc`${roleName(conflict, side)} DC ${dcs[side].dc}${dcs[side].feat ? loc` (+2, ${dcs[side].feat})` : ""}`;
    effects.push({
      id: "crisis",
      dcs,
      text: loc`Every participant makes a Maneuver check: ${line(winner)}; ${line(loser)}. A failure crashes; a side that declines the check gives its opponent 3 Lead.`
    });
  }
  if (chase && n("impact")) {
    const more = n("impact") - 1,
      foot = movers.predator?.kind === "foot" && movers.prey?.kind === "foot";
    effects.push({
      id: "impact",
      foot,
      roll: foot ? { formula: `${n("impact")}d4`, type: "lethal" } : null,
      text: foot
        ? loc`${won} and ${lost} collide: ${n("impact")}d4 lethal damage to ${lost}, 1d4 to ${won}.`
        : more
          ? loc`${won} strikes ${lost}: both take damage equal to ${lost}'s check result (${conflict[loser]?.result ?? "?"}), and ${won} takes ${4 * more} less.`
          : loc`${won} strikes ${lost}: both take damage equal to ${lost}'s check result (${conflict[loser]?.result ?? "?"}).`
    });
  }
  if (chase && n("stress"))
    effects.push({
      id: "stress",
      roll: { formula: `${n("stress")}d4`, type: "stress" },
      text: loc`${lost} takes ${n("stress")}d4 stress damage, which lasts until the chase is over.`
    });
  if (n("pause")) {
    // A conflict's own Pause cost (a manhunt's publicity, say) is not applied for the GC, so it stays in the note.
    const own = chase ? null : type(conflict.type).advantages.find(option => option.id === "pause"),
      extra = own ? ` ${own.summary}${n("pause") > 1 && own.repeat ? ` ${own.repeat}` : ""}` : "";
    effects.push({
      id: "pause",
      text:
        loc`The Conflict pauses for ${n("pause")} ${countNoun(n("pause"), loc`round`, loc`rounds`)}: the Lead stays put and Steps 1–3 are skipped; outside actions still happen.` +
        extra
    });
  }
  if (chase && n("room"))
    effects.push({
      id: "room",
      text: loc`The Maneuvering Room is now ${ROOM_NAMES()[room] ?? loc`the winner's choice`}.`
    });
  return effects;
}

/* ---------------------------------------------------------------------- */
/*  Crashes and chained chases (pp.365–367)                                */
/* ---------------------------------------------------------------------- */

/** A crashed participant is out of the chase; with one participant a side, the opponent wins. */
export function crashOut(conflict, side) {
  if (!SIDES.includes(side)) throw new Refusal(loc`Choose Predator or Prey.`);
  if (conflict.winner) throw new Refusal(loc`This conflict is over.`);
  return { ...structuredClone(conflict), winner: other(side), step: "ended", crashed: side };
}

/**
 * The side whose participant took Long Gone through Bail Out! this round, or null. A Swap can move that participant
 * to the Predator's role, so the strategy and feat are looked for on both sides.
 */
const bailOutSide = conflict =>
  conflict.type === "chase"
    ? (SIDES.find(side => conflict[side]?.strategy === "long-gone" && has(conflict, side, "Bail Out!")) ?? null)
    : null;

/**
 * Bail Out!'s Long Gone always ends the round in a crash for its participant, so a chase that ends that round still
 * owes it, whichever side won; the result stands. Returns the side that crashes, or null.
 */
export const bailOutEndCrash = conflict =>
  conflict.winner && conflict.step === "ended" && !conflict.crashed ? bailOutSide(conflict) : null;

/** Bail Out!: the participant who took Long Gone through the feat crashes at the end of the round. Side, or null. */
export const bailOutCrash = conflict =>
  conflict.step === "outside" && !conflict.winner ? bailOutSide(conflict) : null;

const STEPS = ["strategies", "check", "advantages", "outside"];
const progress = conflict => conflict.round * STEPS.length + Math.max(0, STEPS.indexOf(conflict.step));

/**
 * Chained chases track a separate Lead per Predator/Prey pair and resolve each step pair by pair, front to back.
 * Returns the id of the pair that must move first (one ahead that has not yet taken this step, or one behind that
 * has not yet taken the step before it), or null.
 */
export function chainBlocker(conflicts, id) {
  const self = conflicts[id];
  if (!self?.chain || self.winner) return null;
  const ahead = Object.entries(conflicts)
    .filter(
      ([key, entry]) =>
        key !== id && !entry.winner && entry.chain?.group === self.chain.group && entry.chain.order < self.chain.order
    )
    .sort(([, a], [, b]) => a.chain.order - b.chain.order);
  const front = ahead.find(([, entry]) => progress(entry) <= progress(self))?.[0];
  if (front) return front;
  // Nor does a pair start its next step before every pair behind it has finished the step just taken.
  const behind = Object.entries(conflicts)
    .filter(
      ([key, entry]) =>
        key !== id && !entry.winner && entry.chain?.group === self.chain.group && entry.chain.order > self.chain.order
    )
    .sort(([, a], [, b]) => a.chain.order - b.chain.order);
  return behind.find(([, entry]) => progress(entry) < progress(self))?.[0] ?? null;
}

/**
 * Join a new pair to the back of the chain that `frontId` belongs to. The new pair starts in the chain's current round,
 * so it never replays rounds the chain has already resolved: at a round's start it chooses Strategies with the rest,
 * and once a round's Advantages are done it starts with the next round. A pair cannot join part-way through a round.
 */
export function chainBehind(conflicts, frontId, conflict) {
  const front = conflicts[frontId];
  if (!front) throw new Refusal(loc`That chase no longer exists.`);
  if (front.type !== "chase" || conflict.type !== "chase") throw new Refusal(loc`Only chases can be chained.`);
  if (front.winner) throw new Refusal(loc`That chase is over; start the new pair on its own.`);
  const group = front.chain?.group ?? frontId,
    members = [
      front,
      ...Object.entries(conflicts)
        .filter(([key, entry]) => key !== frontId && entry.chain?.group === group)
        .map(([, entry]) => entry)
    ],
    last = Math.max(front.chain?.order ?? 0, ...members.map(entry => entry.chain?.order ?? 0)),
    running = members.filter(entry => !entry.winner),
    // The pair furthest back in the chain sets where a newcomer can start.
    rear = running.reduce((low, entry) => (progress(entry) < progress(low) ? entry : low));
  const midRound =
    running.some(entry => entry.step === "check" || entry.step === "advantages") ||
    running.some(entry => entry.step === "strategies" && (entry.predator?.strategy || entry.prey?.strategy));
  if (midRound)
    throw new Refusal(
      loc`The chain is part-way through round ${rear.round}. Add the new pair once that round's Advantages are done.`
    );
  const round = rear.step === "outside" ? rear.round + 1 : rear.round,
    // Photo Finish already used slows the whole chase, so a pair that joins later starts with the same reduction.
    slowed = Math.max(0, ...running.map(entry => entry.photoFinish ?? 0));
  return {
    front: front.chain ? null : { ...structuredClone(front), chain: { group, order: 0 } },
    conflict: {
      ...structuredClone(conflict),
      round,
      step: "strategies",
      chain: { group, order: last + 1 },
      ...(slowed ? { photoFinish: slowed } : {})
    }
  };
}

/** Photo Finish: the side lowers its own Acceleration and Turning by 2, and each other participant's by 2. */
export function photoFinish(conflict, side) {
  if (!SIDES.includes(side)) throw new Refusal(loc`Choose Predator or Prey.`);
  if (conflict.winner) throw new Refusal(loc`This conflict is over.`);
  if (conflict.type !== "chase" || !has(conflict, side, "Photo Finish"))
    throw new Refusal(loc`Photo Finish needs a chase participant with the feat.`);
  return { ...structuredClone(conflict), photoFinish: (conflict.photoFinish ?? 0) + 1 };
}

const ONCE_PER_CHASE = {
  "Defensive Driving": () => loc`forces 1 opponent to suffer the effects of a Crisis Advantage`,
  "Offensive Driving": () => loc`ignores 1 Crisis without a skill check or save`
};
/** Defensive or Offensive Driving's once-per-chase use; the effect itself is resolved at the table. */
export function useConflictFeat(conflict, side, feat) {
  if (!SIDES.includes(side)) throw new Refusal(loc`Choose Predator or Prey.`);
  if (conflict.winner) throw new Refusal(loc`This conflict is over.`);
  if (conflict.type !== "chase" || !Object.hasOwn(ONCE_PER_CHASE, feat) || !has(conflict, side, feat))
    throw new Refusal(loc`That side has no once-per-chase use of this feat.`);
  if (conflict.featUses?.[side]?.includes(feat)) throw new Refusal(loc`${feat} was already used this chase.`);
  const next = structuredClone(conflict);
  next.featUses = { ...(next.featUses ?? {}), [side]: [...(next.featUses?.[side] ?? []), feat] };
  return { next, note: `${feat}: ${ONCE_PER_CHASE[feat]()}.` };
}

/**
 * Breaking Points / Hold Out: for +1 error range on the side's check this round, the round's duration is halved or
 * doubled. Declared while Strategies are being chosen or before the check; one declaration per side per round.
 */
export function declarePace(conflict, side) {
  if (!SIDES.includes(side)) throw new Refusal(loc`Choose Predator or Prey.`);
  if (conflict.winner) throw new Refusal(loc`This conflict is over.`);
  if (!mindFeat(conflict, side)) throw new Refusal(loc`That side cannot change the round’s duration.`);
  if (!["strategies", "check"].includes(conflict.step))
    throw new Refusal(loc`Declare it before the opposed check is resolved.`);
  if (conflict.pace?.round === conflict.round && conflict.pace.sides?.includes(side))
    throw new Refusal(loc`Already declared this round.`);
  const next = structuredClone(conflict),
    sides = next.pace?.round === next.round ? [...next.pace.sides, side] : [side];
  next.pace = { round: next.round, sides };
  const halved = side === "predator";
  return {
    next,
    note: halved
      ? loc`Breaking Points: this round takes half its usual time; the Predator’s check has +1 error range.`
      : loc`Hold Out: this round takes twice its usual time; the Prey’s check has +1 error range.`
  };
}

/** A side may concede at any time: the opponent applies its Victory result. */
export function concede(conflict, side) {
  if (!SIDES.includes(side)) throw new Refusal(loc`Choose Predator or Prey.`);
  if (conflict.winner) throw new Refusal(loc`This conflict is over.`);
  return { ...structuredClone(conflict), winner: other(side), step: "ended", conceded: side };
}

/** GC correction or an outside effect that moves the Lead directly. */
export function adjustLead(conflict, lead) {
  if (!whole(lead)) throw new Refusal(loc`Enter the Lead as a whole number.`);
  if (conflict.winner) throw new Refusal(loc`This conflict is over.`);
  return finish({ ...structuredClone(conflict), lead });
}

export function conflictSummary(conflict) {
  const rules = type(conflict.type);
  return {
    type: rules.name,
    round: conflict.round,
    step: conflict.step,
    lead: conflict.lead,
    winner: conflict.winner,
    result: conflict.winner ? (rules.victory?.[conflict.winner] ?? "") : "",
    roundTime: rules.roundTime,
    outsideActions: rules.outsideActions ?? ""
  };
}
