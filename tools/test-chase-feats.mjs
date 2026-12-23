import test from "node:test";
import assert from "node:assert/strict";
import {
  startConflict,
  availableStrategies,
  chooseStrategy,
  strategyModifier,
  resolveCheck,
  advantageOptions,
  conflictRatings,
  photoFinish,
  useConflictFeat,
  CONFLICT_FEATS,
  guessStrategy,
  instinctPenalty,
  roomFeatFor,
  easedRoom
} from "../module/rules/gc/conflict.mjs";

const chase = (pFeats = [], qFeats = [], lead = 5, ratings = { Acceleration: 5, Turning: 5 }) =>
  startConflict("chase", {
    lead,
    predator: { name: "P", ratings, feats: pFeats },
    prey: { name: "Q", ratings, feats: qFeats }
  });
const strategies = (c, side) => Object.fromEntries(availableStrategies(c, side).map(s => [s.id, s]));

test("only the tracked chase feats are kept on a side", () => {
  assert.deepEqual(chase(["Daredevil", "Quick Draw"]).predator.feats, ["Daredevil"]);
  assert.equal(CONFLICT_FEATS.length, 14);
});

test("Jackrabbit Start and Relentless Pursuit move the starting Lead by 2, inside the track", () => {
  assert.equal(chase([], ["Jackrabbit Start"]).lead, 7);
  assert.equal(chase(["Relentless Pursuit"]).lead, 3);
  assert.equal(chase(["Relentless Pursuit"], ["Jackrabbit Start"]).lead, 5);
  assert.equal(chase([], ["Jackrabbit Start"], 8).lead, 9);
  assert.equal(chase(["Relentless Pursuit"], [], 2).lead, 1);
  assert.deepEqual(chase([], ["Jackrabbit Start"]).startingLeadFeats, { before: 5, shift: 2 });
  const manhunt = startConflict("manhunt", { lead: 5, prey: { feats: ["Jackrabbit Start"] } });
  assert.equal(manhunt.lead, 7);
  const seduction = startConflict("seduction", { lead: 5, prey: { feats: ["Jackrabbit Start"] } });
  assert.equal(seduction.lead, 5, "other Conflicts are unaffected");
});

test("with Jackrabbit Start or Relentless Pursuit, every won Strategy offers the Lead Advantage", () => {
  const play = (pFeats, qFeats, winner) => {
    let c = chase(pFeats, qFeats);
    c = chooseStrategy(c, "predator", "set-up");
    c = chooseStrategy(c, "prey", "set-up");
    return advantageOptions(
      resolveCheck(c, {
        predator: { result: winner === "predator" ? 20 : 10 },
        prey: { result: winner === "prey" ? 20 : 10 }
      })
    ).map(a => a.id);
  };
  assert.deepEqual(play([], [], "prey").sort(), ["stress", "twist"]);
  assert.ok(play([], ["Jackrabbit Start"], "prey").includes("lead"));
  assert.ok(play(["Relentless Pursuit"], [], "predator").includes("lead"));
  assert.ok(!play(["Relentless Pursuit"], [], "prey").includes("lead"), "only for the side with the feat");
});

test("Daredevil chooses Strategies as if Acceleration and Turning were 2 higher, and opens Stunt", () => {
  const low = { Acceleration: 4, Turning: 4 };
  assert.equal(strategies(chase([], [], 5, low), "predator")["stunt"].available, false);
  const dd = strategies(chase(["Daredevil"], [], 5, low), "predator");
  assert.equal(dd["stunt"].available, true);
  assert.equal(dd["stunt"].confirm, "");
  assert.equal(dd["redline"].available, true, "Acceleration 6+ met as 4 + 2");
  assert.equal(dd["cut-off"].available, false, "7+ still out of reach");
  assert.ok(strategies(chase(), "predator")["stunt"].confirm, "without the feat the GC must confirm it");
  assert.deepEqual(chase(["Daredevil"], [], 5, low).predator.ratings, low, "stored ratings are unchanged");
});

test("Defensive and Offensive Driving halve their side's Strategy penalties, rounded down", () => {
  const pick = (pFeats, qFeats, p, q) => {
    let c = chase(pFeats, qFeats, 5, { Acceleration: 9, Turning: 9 });
    c = chooseStrategy(c, "predator", p);
    return chooseStrategy(c, "prey", q);
  };
  const plain = pick([], [], "cut-off", "long-gone");
  assert.equal(strategyModifier(plain, "predator"), -12);
  assert.equal(strategyModifier(plain, "prey"), -12);
  const driven = pick(["Offensive Driving"], ["Defensive Driving"], "cut-off", "long-gone");
  assert.equal(strategyModifier(driven, "predator"), -6);
  assert.equal(strategyModifier(driven, "prey"), -6);
  const general = pick(["Offensive Driving"], ["Defensive Driving"], "set-up", "set-up");
  assert.equal(strategyModifier(general, "predator"), -4, "general Strategies are not Predator Strategies");
  const wrongSide = pick(["Defensive Driving"], [], "close-in", "set-up");
  assert.equal(strategyModifier(wrongSide, "predator"), -2, "Defensive Driving covers Prey Strategies only");
  const bonus = pick(["Offensive Driving"], [], "redline", "set-up");
  assert.equal(strategyModifier(bonus, "predator"), 2, "bonuses are unchanged");
  const odd = pick([], ["Defensive Driving"], "set-up", "chicken");
  assert.equal(strategyModifier(odd, "prey"), -2);
});

test("Defensive and Offensive Driving each have one use per chase", () => {
  const c = chase(["Offensive Driving"], ["Defensive Driving"]);
  const used = useConflictFeat(c, "prey", "Defensive Driving");
  assert.match(used.note, /Defensive Driving: forces 1 opponent/);
  assert.deepEqual(used.next.featUses, { prey: ["Defensive Driving"] });
  assert.throws(() => useConflictFeat(used.next, "prey", "Defensive Driving"), /already used/);
  assert.match(useConflictFeat(used.next, "predator", "Offensive Driving").note, /ignores 1 Crisis/);
  assert.throws(() => useConflictFeat(c, "predator", "Defensive Driving"), /no once-per-chase use/);
  assert.throws(() => useConflictFeat(c, "prey", "Daredevil"), /no once-per-chase use/);
});

test("Photo Finish lowers every participant's Acceleration and Turning by 2 and survives a ratings refresh", () => {
  const c = chase(["Photo Finish"], [], 5, { Acceleration: 7, Turning: 3 }),
    once = photoFinish(c, "predator");
  assert.deepEqual(conflictRatings(once, "predator"), { Acceleration: 5, Turning: 1 });
  assert.deepEqual(conflictRatings(once, "prey"), { Acceleration: 5, Turning: 1 });
  const twice = photoFinish(once, "predator");
  assert.deepEqual(conflictRatings(twice, "prey"), { Acceleration: 3, Turning: 0 });
  assert.equal(strategies(once, "predator")["cut-off"].available, false, "availability uses the lowered ratings");
  assert.deepEqual(once.predator.ratings, { Acceleration: 7, Turning: 3 }, "stored ratings stay as refreshed");
  assert.throws(() => photoFinish(c, "prey"), /Photo Finish needs/);
});

test("Breaking Points and Hold Out: interrogation or brainwashing Lead ±1 and any Strategy of their own list", async () => {
  const { declarePace } = await import("../module/rules/gc/conflict.mjs");
  const talk = (pFeats = [], qFeats = []) =>
    startConflict("interrogation", {
      lead: 5,
      predator: { ratings: { "Base Will Save": 0 }, feats: pFeats },
      prey: { ratings: { "Base Will Save": 0 }, feats: qFeats }
    });
  assert.equal(talk(["Breaking Points"]).lead, 4);
  assert.equal(talk([], ["Hold Out"]).lead, 6);
  assert.equal(startConflict("chase", { lead: 5, predator: { feats: ["Breaking Points"] } }).lead, 5, "not in a chase");
  const plain = strategies(talk(), "predator"),
    broken = strategies(talk(["Breaking Points"]), "predator");
  assert.equal(plain["worse-cop"].available, false);
  assert.equal(broken["worse-cop"].available, true);
  assert.equal(broken["worse-cop"].confirm, "", "the printed extra requirement is waived too");
  assert.equal(strategies(talk([], ["Hold Out"]), "prey")["the-5th"].available, true);
  assert.equal(strategies(talk(["Breaking Points"]), "prey")["the-5th"].available, false, "only the side's own list");

  const paced = declarePace(talk(["Breaking Points"], ["Hold Out"]), "predator");
  assert.match(paced.note, /half its usual time.*\+1 error range/);
  assert.deepEqual(paced.next.pace, { round: 1, sides: ["predator"] });
  assert.match(declarePace(paced.next, "prey").note, /twice its usual time/);
  assert.throws(() => declarePace(paced.next, "predator"), /Already declared/);
  assert.throws(() => declarePace(talk(), "predator"), /cannot change/);
});

test("Bail Out! opens Long Gone to the Prey whatever its ratings, with the crash to confirm", () => {
  assert.equal(strategies(chase(), "prey")["long-gone"].available, false);
  const open = strategies(chase([], ["Bail Out!"]), "prey")["long-gone"];
  assert.equal(open.available, true);
  assert.match(open.confirm, /crashes at the end of this Conflict round/);
  assert.throws(() => chooseStrategy(chase([], ["Bail Out!"]), "prey", "long-gone"), /must confirm/);
  assert.equal(
    chooseStrategy(chase([], ["Bail Out!"]), "prey", "long-gone", { confirmOther: true }).prey.strategy,
    "long-gone"
  );
});

test("Driving Instincts: a right guess costs the opponent the guesser's Chase feats on this check", () => {
  let c = chase(["Driving Instincts"]);
  const preyPick = Object.values(strategies(c, "prey")).find(s => s.available && !s.confirm).id;
  c = guessStrategy(c, "predator", preyPick, 3);
  assert.throws(() => guessStrategy(c, "predator", preyPick, 3), /Already/);
  assert.throws(() => guessStrategy(chase(), "predator", preyPick, 3), /needs a chase participant/);
  const before = strategyModifier(c, "prey");
  const predatorPick = Object.values(strategies(c, "predator")).find(s => s.available && !s.confirm).id;
  c = chooseStrategy(chooseStrategy(c, "prey", preyPick), "predator", predatorPick);
  assert.equal(instinctPenalty(c, "prey"), 3);
  assert.equal(instinctPenalty(c, "predator"), 0);
  assert.equal(strategyModifier(c, "prey"), strategyModifier({ ...c, instinct: null }, "prey") - 3);
  assert.ok(Number.isFinite(before));
  assert.throws(() => guessStrategy(c, "predator", preyPick, 3), /before the Strategies are revealed/);
});

test("Dash, Lane Dancer, Mount Up and Wind Rider ease the room for their own way of moving", () => {
  assert.equal(roomFeatFor(["Dash"], { kind: "foot" }), "Dash");
  assert.equal(roomFeatFor(["Dash"], { kind: "vehicle", vehicleClass: "SGV" }), "");
  assert.equal(roomFeatFor(["Lane Dancer"], { kind: "vehicle", vehicleClass: "SGV" }), "Lane Dancer");
  assert.equal(roomFeatFor(["Lane Dancer"], { kind: "vehicle", vehicleClass: "RWA" }), "");
  assert.equal(roomFeatFor(["Wind Rider"], { kind: "vehicle", vehicleClass: "RWA" }), "Wind Rider");
  assert.equal(roomFeatFor(["Mount Up"], { kind: "vehicle", vehicleClass: "M/AD" }), "Mount Up");
  assert.deepEqual(["tight", "close", "crowded", "open"].map(easedRoom), ["close", "open", "crowded", "open"]);
});

test("Dash: a Run covers Speed × 5", async () => {
  const { combatMovementRules } = await import("../module/rules/combat-movement.mjs");
  assert.equal(combatMovementRules({ speed: 30, activeFeatNames: ["Dash"] }).runFeet, 150);
  assert.equal(combatMovementRules({ speed: 30, activeFeatNames: [] }).runFeet, 120);
});

/* Advantage effects, crashes and chained chases (pp.365–367). */
const {
  chooseAdvantages,
  nextRound,
  roomAfterAdvantage,
  crisisDCs,
  advantageEffects,
  crashOut,
  bailOutCrash,
  bailOutEndCrash,
  chainBlocker,
  chainBehind
} = await import("../module/rules/gc/conflict.mjs");
const fast = { Acceleration: 10, Turning: 10 };
const won = (c, pStrategy, qStrategy, winner = "predator", margin = 12) => {
  c = chooseStrategy(c, "predator", pStrategy, { confirmOther: true });
  c = chooseStrategy(c, "prey", qStrategy, { confirmOther: true });
  return resolveCheck(c, {
    predator: { result: winner === "predator" ? 10 + margin : 10 },
    prey: { result: winner === "prey" ? 10 + margin : 10 }
  });
};

test("the Room Advantage moves the room 1 grade, or anywhere with 3 picks", () => {
  assert.equal(roomAfterAdvantage("close", 1, "crowded"), "crowded");
  assert.equal(roomAfterAdvantage("close", 1, "open"), "open");
  assert.throws(() => roomAfterAdvantage("open", 2, "tight"), /1 grade/);
  assert.equal(roomAfterAdvantage("open", 3, "tight"), "tight");
  assert.equal(roomAfterAdvantage(null, 1, "tight"), "tight", "an unrecorded room is named outright");
  let c = { ...chase([], [], 5, fast), room: "close" };
  c = chooseAdvantages(won(c, "shortcut", "detour"), ["room"], { room: "crowded" });
  assert.equal(c.room, "crowded");
  assert.match(c.history.at(-1).notes.join(" "), /Maneuvering Room is now Crowded/);
  let d = { ...chase([], [], 5, fast), chase: { room: "open", predator: "", prey: "" } };
  d = chooseAdvantages(won(d, "shortcut", "detour"), ["room"], { room: "close" });
  assert.equal(d.chase.room, "close");
});

test("Pause freezes the next rounds' Steps 1–3 and keeps the Lead", () => {
  let c = chooseAdvantages(won(chase([], [], 5, fast), "close-in", "careful-timing", "predator", 4), [
    "pause",
    "pause"
  ]);
  assert.equal(c.paused, 2);
  const lead = c.lead;
  c = nextRound(c);
  assert.equal(c.step, "outside");
  assert.equal(c.lead, lead);
  assert.equal(c.history.at(-1).paused, true);
  c = nextRound(c);
  assert.equal(c.step, "outside");
  c = nextRound(c);
  assert.equal(c.step, "strategies", "the pause is over");
  assert.equal(c.round, 4);
});

test("Crisis DCs follow the room, the room feats and extra picks", () => {
  const c = { ...chase([], ["Dash"], 5, fast), room: "tight" };
  const dcs = crisisDCs(c, 3, { winner: "predator", movers: { prey: { kind: "foot" } } });
  assert.deepEqual(dcs.predator, { dc: 30, feat: "", bonus: 0 });
  assert.deepEqual(dcs.prey, { dc: 20, feat: "Dash", bonus: 2 });
  assert.equal(
    crisisDCs({ ...chase([], [], 5, fast), room: "open" }, 4, { winner: "prey" }).prey.dc,
    10,
    "never below 10"
  );
});

test("Attack, Defense, Stress and Impact effects carry their numbers", () => {
  const c = won(chase([], [], 5, fast), "tactical-ploy", "detour");
  const effects = Object.fromEntries(
    advantageEffects(c, { attack: 2, defense: 1, stress: 3, impact: 2 }, { winner: "predator" }).map(e => [e.id, e])
  );
  assert.equal(effects.attack.bonus, 6);
  assert.equal(effects.attack.threat, 1);
  assert.equal(effects.defense.bonus, 4);
  assert.equal(effects.defense.error, 0);
  assert.equal(effects.stress.roll.formula, "3d4");
  assert.match(effects.impact.text, /check result \(10\), and P takes 4 less/);
  const foot = advantageEffects(
    c,
    { impact: 2 },
    {
      winner: "predator",
      movers: { predator: { kind: "foot" }, prey: { kind: "foot" } }
    }
  )[0];
  assert.equal(foot.roll.formula, "2d4");
});

test("a crash puts the side out and ends the pair; Bail Out! crashes after Long Gone", () => {
  const out = crashOut(chase([], [], 5, fast), "prey");
  assert.equal(out.winner, "predator");
  assert.equal(out.crashed, "prey");
  assert.throws(() => crashOut(out, "predator"), /over/);
  let c = won(chase([], ["Bail Out!"], 3, fast), "attack-run", "long-gone", "predator", 2);
  c = chooseAdvantages(c, ["attack"]);
  assert.equal(bailOutCrash(c), "prey");
  assert.equal(
    bailOutCrash(chooseAdvantages(won(chase([], [], 5, fast), "attack-run", "outfox", "predator", 2), ["attack"])),
    null
  );
});

test("chained chases resolve each step front to back", () => {
  const front = chase([], [], 5, fast),
    back = chase([], [], 5, fast);
  const joined = chainBehind({ a: front }, "a", back);
  assert.deepEqual(joined.front.chain, { group: "a", order: 0 });
  assert.deepEqual(joined.conflict.chain, { group: "a", order: 1 });
  let all = { a: joined.front, b: joined.conflict };
  assert.equal(chainBlocker(all, "b"), "a", "the front pair takes Step 1 first");
  assert.equal(chainBlocker(all, "a"), null);
  all.a = chooseStrategy(chooseStrategy(all.a, "predator", "redline"), "prey", "outfox");
  assert.equal(chainBlocker(all, "b"), null);
  assert.equal(chainBlocker(all, "a"), "b", "the front pair waits for the pair behind to finish Step 1");
  all.b = chooseStrategy(chooseStrategy(all.b, "predator", "redline"), "prey", "outfox");
  assert.equal(chainBlocker(all, "b"), "a", "both at the check: the front pair goes first");
  all.a = crashOut(all.a, "prey");
  assert.equal(chainBlocker(all, "b"), null, "a finished pair no longer holds the chain");
  assert.throws(() => chainBehind(all, "b", chase([], [], 5, fast)), /part-way through round 1/);
  all.b = { ...all.b, step: "outside" };
  const third = chainBehind(all, "b", chase([], [], 5, fast));
  assert.equal(third.front, null);
  assert.equal(third.conflict.chain.order, 2);
  assert.equal(third.conflict.round, 2, "a pair joining after a round's Advantages starts with the next round");
  assert.throws(() => chainBehind(all, "a", chase([], [], 5, fast)), /over/);
  assert.throws(() => chainBehind(all, "a", startConflict("manhunt", { lead: 5 })), /Only chases/);
});

test("a pair joining a chain in a later round starts in that round, not round 1", () => {
  const front = { ...chase([], [], 5, fast), round: 4 };
  const joined = chainBehind({ a: front }, "a", chase([], [], 5, fast));
  assert.equal(joined.conflict.round, 4);
  assert.equal(joined.conflict.step, "strategies");
  const all = { a: joined.front, b: joined.conflict };
  assert.equal(chainBlocker(all, "b"), "a", "the front pair still takes round 4's Strategies first");
  assert.equal(chainBlocker(all, "a"), null, "the new pair does not hold the front back to replay old rounds");
  const picked = { a: chooseStrategy(all.a, "predator", "redline"), b: all.b };
  assert.throws(() => chainBehind(picked, "a", chase([], [], 5, fast)), /part-way through round 4/);
  const checking = { a: chooseStrategy(picked.a, "prey", "outfox") };
  assert.throws(() => chainBehind(checking, "a", chase([], [], 5, fast)), /part-way/);
});

test("chase-only Advantage effects stay out of other conflicts, and a manhunt Pause keeps its publicity cost", () => {
  const interrogation = startConflict("interrogation", { lead: 5 });
  assert.deepEqual(
    advantageEffects(interrogation, { crisis: 1, attack: 1 }, { winner: "predator" }).map(e => e.id),
    []
  );
  const manhunt = startConflict("manhunt", { lead: 5 });
  const [pause] = advantageEffects(manhunt, { pause: 2 }, { winner: "predator" });
  assert.match(pause.text, /publicity/);
  const [chasePause] = advantageEffects(chase(), { pause: 1 }, { winner: "predator" });
  assert.doesNotMatch(chasePause.text, /publicity/);
});

test("Swap trades the chase's participant records with the roles", () => {
  const c = { ...chase([], [], 5, fast), chase: { room: "open", predator: "Actor.car", prey: "Actor.bike" } };
  const swapped = chooseAdvantages(won(c, "tactical-ploy", "quick-reverse", "prey"), ["swap"]);
  assert.equal(swapped.predator.name, "Q");
  assert.deepEqual([swapped.chase.predator, swapped.chase.prey], ["Actor.bike", "Actor.car"]);
});

test("Swap takes a participant's used feats and Smash points to their new role", () => {
  const both = ["Defensive Driving", "Offensive Driving"];
  // Q, the Prey, uses Defensive Driving and holds 3 Smash points; P, the Predator, has used Offensive Driving.
  let c = { ...chase(both, both, 5, fast), chase: { room: "open", smash: { side: "prey", points: 3 } } };
  c = useConflictFeat(c, "prey", "Defensive Driving").next;
  c = useConflictFeat(c, "predator", "Offensive Driving").next;
  const swapped = chooseAdvantages(won(c, "quick-reverse", "outfox"), ["swap"]);
  assert.equal(swapped.predator.name, "Q");
  assert.deepEqual(swapped.featUses, { predator: ["Defensive Driving"], prey: ["Offensive Driving"] });
  assert.throws(() => useConflictFeat(swapped, "predator", "Defensive Driving"), /already used/, "Q used it as Prey");
  assert.doesNotThrow(() => useConflictFeat(swapped, "prey", "Defensive Driving"), "P has not used it");
  assert.deepEqual(swapped.chase.smash, { side: "predator", points: 3 }, "Q still holds the Smash points");
  // A second Swap puts everything back.
  const back = chooseAdvantages(won(nextRound(swapped), "redline", "quick-reverse", "prey"), ["swap"]);
  assert.equal(back.prey.name, "Q");
  assert.deepEqual(back.featUses, { predator: ["Offensive Driving"], prey: ["Defensive Driving"] });
  assert.deepEqual(back.chase.smash, { side: "prey", points: 3 });
  // Only one side has used a feat: the other side's list stays empty rather than missing.
  let one = useConflictFeat(chase(both, both, 5, fast), "prey", "Defensive Driving").next;
  one = chooseAdvantages(won(one, "quick-reverse", "outfox"), ["swap"]);
  assert.deepEqual(one.featUses.predator, ["Defensive Driving"]);
  assert.doesNotThrow(() => useConflictFeat(one, "prey", "Defensive Driving"));
  // A chase nobody has used a feat or held Smash in gains neither record.
  const plain = chooseAdvantages(
    won({ ...chase([], [], 5, fast), chase: { room: "open" } }, "quick-reverse", "outfox"),
    ["swap"]
  );
  assert.equal(plain.featUses, undefined);
  assert.equal(plain.chase.smash, undefined);
});

test("a Swap round's history entry keeps the roles the round was played in", () => {
  const c = won(chase([], [], 5, fast), "quick-reverse", "outfox", "predator", 5);
  const swapped = chooseAdvantages(c, ["swap"]);
  const entry = swapped.history.at(-1);
  // P won as the Predator with Quick Reverse, 15 against 10, and is the Prey from now on.
  assert.equal(swapped.prey.name, "P");
  assert.equal(entry.winner, "predator");
  assert.deepEqual(entry.strategies, { predator: "quick-reverse", prey: "outfox" });
  assert.deepEqual(entry.results, { predator: 15, prey: 10 });
  assert.equal(entry.swapped, true);
  assert.equal(entry.lead, 6, "the Lead after the Swap");
  const kept = chooseAdvantages(c, ["lead"]).history.at(-1);
  assert.equal(kept.swapped, undefined, "a round without a Swap is not marked");
  assert.deepEqual(kept.results, { predator: 15, prey: 10 });
});

test("Bail Out! crashes a Prey whose Long Gone round ends the chase, without changing who won", () => {
  const c = chooseAdvantages(won(chase([], ["Bail Out!"], 5, fast), "attack-run", "long-gone", "prey", 2), ["victory"]);
  assert.equal(c.winner, "prey");
  assert.equal(bailOutEndCrash(c), "prey");
  assert.equal(bailOutEndCrash({ ...c, crashed: "prey" }), null);
  const plain = chooseAdvantages(won(chase([], [], 5, fast), "attack-run", "long-gone", "prey", 2), ["victory"]);
  assert.equal(bailOutEndCrash(plain), null);
  // Long Gone through Bail Out! crashes at the round's end even when the Predator ends the chase that round.
  const caught = chooseAdvantages(won(chase([], ["Bail Out!"], 1, fast), "redline", "long-gone", "predator", 2), [
    "lead"
  ]);
  assert.equal(caught.winner, "predator");
  assert.equal(bailOutEndCrash(caught), "prey");
  // A Swap moves the Long Gone participant into the Predator's role; the crash follows them there.
  const slow = { Acceleration: 5, Turning: 5 };
  const swapped = chooseAdvantages(
    won(chase([], ["Bail Out!"], 3, slow), "quick-reverse", "long-gone", "predator", 4),
    ["swap"]
  );
  assert.deepEqual([swapped.step, swapped.winner, swapped.predator.strategy], ["outside", null, "long-gone"]);
  assert.equal(bailOutCrash(swapped), "predator");
});
