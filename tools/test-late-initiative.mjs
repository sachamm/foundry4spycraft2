import test from "node:test";
import assert from "node:assert/strict";
import { lateEntry, lateTurnRedirect } from "../module/apps/gc/late-initiative.mjs";

const order = ["late", "a", "b", "c"];

test("a late roller on a passed Count takes the next turn, then the order resumes", () => {
  let late = lateEntry(null, { round: 1, id: "late" });
  // a acts (index 1); Next turn would go to b (2): the late roller goes first.
  let step = lateTurnRedirect({ round: 1, turn: 1, nextTurn: 2, nextRound: 1, order, late });
  assert.equal(order[step.turn], "late");
  late = step.late;
  // The late roller ends its turn: back to b, who would have been next.
  step = lateTurnRedirect({ round: 1, turn: 0, nextTurn: 1, nextRound: 1, order, late });
  assert.equal(order[step.turn], "b");
  late = step.late;
  // b to c goes as normal.
  assert.equal(lateTurnRedirect({ round: 1, turn: 2, nextTurn: 3, nextRound: 1, order, late }), null);
});

test("an owed turn is taken before the round ends, and is not recorded twice", () => {
  const late = lateEntry(lateEntry(null, { round: 2, id: "late" }), { round: 2, id: "late" });
  assert.deepEqual(late.ids, ["late"]);
  // The last combatant ends their turn: the owed turn comes first, in the same round.
  const owed = lateTurnRedirect({ round: 2, turn: 3, nextTurn: 0, nextRound: 3, order, late });
  assert.deepEqual(owed, {
    turn: 0,
    round: 2,
    late: { round: 2, ids: [], current: "late", resume: null, endRound: true }
  });
  // Then the round ends.
  assert.deepEqual(lateTurnRedirect({ round: 2, turn: 0, nextTurn: 1, nextRound: 2, order, late: owed.late }), {
    turn: 0,
    round: 3,
    late: null
  });
  assert.equal(lateTurnRedirect({ round: 1, turn: 1, nextTurn: 2, nextRound: 1, order, late }), null, "another round");
});

test("a late roll is read from the update's options, so the lead GC sees one a player made", async () => {
  const { rolledLate } = await import("../module/apps/gc/late-initiative.mjs");
  const combatant = { id: "c1", parent: { started: true } };
  assert.equal(rolledLate(combatant, { spycraft2LateRolls: ["c1"] }), true);
  assert.equal(rolledLate(combatant, {}), false);
  // A player's roll reaches the GC's client as data: the flag the rolling client wrote, not its options.
  assert.equal(rolledLate(combatant, {}, { initiative: 7, flags: { spycraft2: { lateRoll: 1 } } }), true);
  assert.equal(rolledLate({ ...combatant, parent: { started: false } }, { spycraft2LateRolls: ["c1"] }), false);
});

test("a combatant who rolls on their own turn hands on to whoever had still to act, or ends the round", async () => {
  const { lateTurnRedirect } = await import("../module/apps/gc/late-initiative.mjs");
  const order = ["late", "a", "b", "waiting"];
  const late = { round: 1, ids: [], current: "late", resume: "waiting", afterOwn: true };
  assert.deepEqual(lateTurnRedirect({ round: 1, turn: 0, nextTurn: 1, nextRound: 1, order, late }), {
    turn: 3,
    late: null
  });
  assert.deepEqual(
    lateTurnRedirect({ round: 1, turn: 0, nextTurn: 1, nextRound: 1, order, late: { ...late, resume: null } }),
    { turn: 0, round: 2, late: null }
  );
});

test("a late roll records who was acting and who had still to act, before the order re-sorts", async () => {
  const { rollContext } = await import("../module/apps/gc/late-initiative.mjs");
  const turns = [
    { id: "a", initiative: 15 },
    { id: "roller", initiative: null },
    { id: "b", initiative: null },
    { id: "c", initiative: null }
  ];
  assert.deepEqual(rollContext({ turns, turn: 1 }, "roller"), { acting: "roller", still: ["b", "c"] });
  assert.deepEqual(rollContext({ turns, turn: 0 }, "c"), { acting: "a", still: ["roller", "b"] });
});

test("owed turns and the new round pass over combatants the tracker skips", () => {
  const order = ["down", "late", "a", "b"];
  const late = { round: 1, ids: ["down"], current: "late", resume: null, endRound: true };
  assert.deepEqual(lateTurnRedirect({ round: 1, turn: 1, nextTurn: 2, nextRound: 1, order, late, skip: ["down"] }), {
    turn: 1,
    round: 2,
    late: null
  });
});

test("a skipped resume point hands on to the next combatant after it", () => {
  const order = ["roller", "acted", "down", "waiting"];
  const late = { round: 1, ids: [], current: "roller", resume: "down", afterOwn: true };
  assert.deepEqual(lateTurnRedirect({ round: 1, turn: 0, nextTurn: 1, nextRound: 1, order, late, skip: ["down"] }), {
    turn: 3,
    late: null
  });
});

test("a resume point with only skipped combatants after it ends the round", () => {
  const order = ["a", "roller", "down"];
  const late = { round: 1, ids: [], current: "roller", resume: "down", afterOwn: false };
  assert.deepEqual(lateTurnRedirect({ round: 1, turn: 1, nextTurn: 2, nextRound: 1, order, late, skip: ["down"] }), {
    turn: 0,
    round: 2,
    late: null
  });
});

test("a Count loss preserves crossed unacted turns and resumes below the acting character", async () => {
  const { countLossTurns } = await import("../module/apps/gc/late-initiative.mjs");
  const context = { acting: "a", still: ["b", "c", "d"] },
    order = ["earlier", "b", "c", "a", "d"];
  assert.deepEqual(countLossTurns(context, order), ["b", "c"]);
  let late = null;
  for (const id of countLossTurns(context, order)) late = lateEntry(late, { round: 1, id });
  let step = lateTurnRedirect({ round: 1, turn: 3, nextTurn: 4, nextRound: 1, order, late });
  assert.equal(order[step.turn], "b");
  step = lateTurnRedirect({ round: 1, turn: step.turn, nextTurn: 2, nextRound: 1, order, late: step.late });
  assert.equal(order[step.turn], "c");
  step = lateTurnRedirect({ round: 1, turn: step.turn, nextTurn: 3, nextRound: 1, order, late: step.late });
  assert.equal(order[step.turn], "d", "the acting character and earlier turns do not repeat");
  assert.equal(step.late, null);
  assert.deepEqual(countLossTurns(context, ["earlier", "a", "b", "c", "d"]), []);
});

test("Count-loss context reaches the lead GC as data and records durable owed turns", async () => {
  const { installLateInitiative } = await import("../module/apps/gc/late-initiative.mjs");
  const previous = { Hooks: globalThis.Hooks, game: globalThis.game, foundry: globalThis.foundry };
  const hooks = new Map();
  globalThis.Hooks = {
    on(name, fn) {
      if (!hooks.has(name)) hooks.set(name, []);
      hooks.get(name).push(fn);
    },
    once() {}
  };
  globalThis.foundry = {
    utils: {
      setProperty(object, path, value) {
        const keys = path.split(".");
        for (const key of keys.slice(0, -1)) object = object[key] ??= {};
        object[keys.at(-1)] = value;
      }
    }
  };
  globalThis.game = {
    user: { id: "gc", isGM: true },
    users: { activeGM: { id: "gc" } },
    settings: { get: () => ({ skipDefeated: true }) }
  };
  try {
    installLateInitiative();
    const a = { id: "a", initiative: 20 },
      b = { id: "b", initiative: 18 },
      c = { id: "c", initiative: 10 };
    const fight = {
      started: true,
      round: 1,
      turn: 0,
      combatant: a,
      turns: [a, b, c],
      flags: {},
      async update(patch) {
        this.flags.spycraft2 = { late: structuredClone(patch["flags.spycraft2.late"]) };
      }
    };
    a.parent = fight;
    const changed = { initiative: 16 };
    hooks.get("preUpdateCombatant")[0](a, changed, {});
    assert.deepEqual(changed.flags.spycraft2.countLossContext.still, ["b", "c"]);
    fight.turns = [b, a, c];
    fight.turn = 1;
    a.initiative = 16;
    await hooks.get("updateCombatant")[0](a, structuredClone(changed));
    assert.deepEqual(fight.flags.spycraft2.late, { round: 1, ids: ["b"] });
    await hooks.get("updateCombatant")[0](a, structuredClone(changed));
    assert.deepEqual(fight.flags.spycraft2.late.ids, ["b"], "one debt per crossed turn");
    const delay = { initiative: 12 };
    hooks.get("preUpdateCombatant")[0](a, delay, { spycraft2HandOver: true });
    assert.equal(delay.flags, undefined, "Delay retains its own handover");
  } finally {
    Object.assign(globalThis, previous);
  }
});

test("an owned owed turn waits for a GC before consuming its debt", async () => {
  const { installLateInitiative } = await import("../module/apps/gc/late-initiative.mjs");
  const previous = { Hooks: globalThis.Hooks, game: globalThis.game, foundry: globalThis.foundry, ui: globalThis.ui };
  const hooks = new Map(),
    warnings = [],
    handoffs = [];
  globalThis.Hooks = { on: (name, fn) => hooks.set(name, [...(hooks.get(name) ?? []), fn]), once() {} };
  globalThis.foundry = {
    utils: {
      randomID: () => "request",
      setProperty(object, path, value) {
        const keys = path.split(".");
        for (const key of keys.slice(0, -1)) object = object[key] ??= {};
        object[keys.at(-1)] = value;
      }
    }
  };
  globalThis.game = { user: { isGM: false }, users: { activeGM: null }, settings: { get: () => ({}) } };
  globalThis.ui = { notifications: { warn: text => warnings.push(text), info() {} } };
  try {
    installLateInitiative();
    const own = {
      id: "late",
      isOwner: true,
      async update(patch) {
        handoffs.push(patch);
      }
    };
    const late = { round: 1, ids: [], current: own.id, resume: "waiting" };
    const fight = {
      started: true,
      round: 1,
      turn: 0,
      combatant: own,
      turns: [own, { id: "acted" }, { id: "waiting" }],
      flags: { spycraft2: { late } }
    };
    const before = structuredClone(late),
      advance = hooks.get("preUpdateCombat")[0];
    for (let retry = 0; retry < 2; retry++) {
      const changed = { turn: 1 };
      assert.equal(advance(fight, changed, {}), false);
      assert.deepEqual(changed, { turn: 1 }, "no partial redirect without permission to consume the debt");
      assert.deepEqual(late, before);
    }
    assert.equal(warnings.length, 2);
    assert.match(warnings[0], /GC must reconnect/);
    assert.equal(handoffs.length, 0);
    game.users.activeGM = { id: "gc" };
    assert.equal(advance(fight, { turn: 1 }, {}), false);
    assert.deepEqual(handoffs[0]["flags.spycraft2.lateHandoff"].from, { round: 1, turn: 0 });
    game.user.isGM = true;
    const changed = { turn: 1 };
    advance(fight, changed, {});
    assert.equal(changed.turn, 2);
    assert.equal(changed.flags.spycraft2.late, null, "the GC resumes the order and clears the debt together");
  } finally {
    Object.assign(globalThis, previous);
  }
});

test("a hand-off the lead GC never acted on is taken by the GC who leads next (#616)", async () => {
  const { HANDOFF_FRESH_MS, takeLateHandoff, takeWaitingHandoffs } =
    await import("../module/apps/gc/late-initiative.mjs");
  const NOW = 5_000_000;
  /** A combat on round 3, turn 1, whose acting combatant handed its owed turn over. */
  function fight(handoff) {
    const combat = { started: true, round: 3, turn: 1, moved: 0 };
    combat.nextTurn = async options => {
      assert.deepEqual(options, { spycraft2Checked: true });
      combat.moved += 1;
      combat.turn += 1;
    };
    const combatant = { parent: combat, flags: { spycraft2: { lateHandoff: handoff } }, cleared: 0 };
    combatant.update = async () => {
      combatant.cleared += 1;
      delete combatant.flags.spycraft2.lateHandoff;
    };
    combat.combatants = [combatant, { flags: {} }];
    return { combat, combatant };
  }
  const game = (combats, lead = true) => ({
    user: { id: "gc2", isGM: true },
    users: { activeGM: { id: lead ? "gc2" : "gc1" } },
    combats
  });
  const made = (extra = {}) => ({ from: { round: 3, turn: 1 }, nonce: "n1", at: NOW - 30000, ...extra });

  // The GC who now leads moves the turn on, once, and the hand-off comes off the combatant.
  let { combat, combatant } = fight(made());
  assert.equal(await takeWaitingHandoffs({ game: game([combat]), now: NOW }), 1);
  assert.equal(combat.moved, 1);
  assert.equal(combatant.cleared, 1);
  assert.equal(await takeWaitingHandoffs({ game: game([combat]), now: NOW }), 0);
  assert.equal(combat.moved, 1);

  // Only the lead GC takes it.
  ({ combat } = fight(made()));
  assert.equal(await takeWaitingHandoffs({ game: game([combat], false), now: NOW }), 0);
  assert.equal(combat.moved, 0);

  // One from before hand-offs carried their time, or made long ago, is left for the player to press again: the GC
  // may have stepped back to that turn since.
  for (const handoff of [made({ at: undefined }), made({ at: NOW - HANDOFF_FRESH_MS - 1 })]) {
    ({ combat, combatant } = fight(handoff));
    assert.equal(await takeWaitingHandoffs({ game: game([combat]), now: NOW }), 0);
    assert.equal(combat.moved, 0);
    assert.equal(combatant.cleared, 0);
  }

  // A hand-off whose turn has already moved is spent: nothing moves, and it comes off when it is next read.
  ({ combat, combatant } = fight(made({ from: { round: 3, turn: 0 } })));
  assert.equal(await takeWaitingHandoffs({ game: game([combat]), now: NOW }), 0);
  assert.equal(await takeLateHandoff(combatant), false);
  assert.equal(combat.moved, 0);
  assert.equal(combatant.cleared, 1);

  // The hook and the catch-up reaching the same hand-off together move the turn once.
  ({ combat, combatant } = fight(made()));
  const both = await Promise.all([takeLateHandoff(combatant), takeLateHandoff(combatant)]);
  assert.deepEqual(both.sort(), [false, true]);
  assert.equal(combat.moved, 1);
});

test("a resume point removed from the fight hands on to whoever had still to act, or ends the round (#638)", () => {
  const granted = full => {
    // a, b and c have acted; c ends its turn and the late roller, owed a turn, takes it before d.
    const step = lateTurnRedirect({
      round: 1,
      turn: 3,
      nextTurn: 4,
      nextRound: 1,
      order: full,
      late: lateEntry(null, { round: 1, id: "late" })
    });
    assert.equal(full[step.turn], "late");
    assert.equal(step.late.resume, "d");
    return step.late;
  };
  // d leaves the fight during the late turn. Nobody else had still to act: the round ends.
  let late = granted(["a", "late", "b", "c", "d"]);
  let order = ["a", "late", "b", "c"];
  assert.deepEqual(lateTurnRedirect({ round: 1, turn: 1, nextTurn: 2, nextRound: 1, order, late }), {
    turn: 0,
    round: 2,
    late: null
  });
  // With e waiting after d, play goes on to e, not back to b.
  late = granted(["a", "late", "b", "c", "d", "e"]);
  order = ["a", "late", "b", "c", "e"];
  const step = lateTurnRedirect({ round: 1, turn: 1, nextTurn: 2, nextRound: 1, order, late });
  assert.equal(order[step.turn], "e");
  assert.equal(step.late, null);
  // e is still there but the tracker skips it: the round ends.
  assert.deepEqual(lateTurnRedirect({ round: 1, turn: 1, nextTurn: 2, nextRound: 1, order, late, skip: ["e"] }), {
    turn: 0,
    round: 2,
    late: null
  });
});

test("a late roller removed during their late turn: the delete sends the turn on to whoever had still to act (#638)", async () => {
  const { lateCombatantClass } = await import("../module/apps/gc/late-initiative.mjs");
  const previous = globalThis.game;
  globalThis.game = { settings: { get: () => ({ skipDefeated: false }) } };
  try {
    class Base {
      // What Foundry core does: the turn goes to the next survivor by position.
      static async _preDeleteOperation(documents, operation) {
        operation.combatTurn = 1;
        operation.turnEvents = true;
      }
    }
    const Late = lateCombatantClass(Base);
    const turns = ["a", "late", "b", "c", "d", "e"].map(id => ({ id }));
    const combat = {
      started: true,
      round: 1,
      turn: 1,
      turns,
      combatant: turns[1],
      flags: { spycraft2: { late: { round: 1, ids: [], current: "late", resume: "d", still: ["d", "e"] } } }
    };
    const operation = { parent: combat, ids: ["late"] };
    await Late._preDeleteOperation([], operation, {});
    assert.equal(operation.combatTurn, 3, "d, in the order without the late roller");
    assert.equal(operation.turnEvents, true);

    // Nobody left to act: the delete cannot end the round, so the turn stays where core put it, with no turn start.
    combat.flags.spycraft2.late.still = [];
    const ending = { parent: combat, ids: ["late"] };
    await Late._preDeleteOperation([], ending, {});
    assert.equal(ending.combatTurn, 1);
    assert.equal(ending.turnEvents, false);

    // Someone else removed, or no late turn under way: core's choice stands.
    for (const [ids, late] of [
      [["b"], combat.flags.spycraft2.late],
      [["late"], { round: 1, ids: ["late"] }]
    ]) {
      const other = { parent: { ...combat, flags: { spycraft2: { late } } }, ids };
      await Late._preDeleteOperation([], other, {});
      assert.deepEqual([other.combatTurn, other.turnEvents], [1, true]);
    }
  } finally {
    globalThis.game = previous;
  }
});

test("the lead GC settles the record of a late roller removed during their late turn (#638)", async () => {
  const { installLateInitiative, lateTurnStart } = await import("../module/apps/gc/late-initiative.mjs");
  const previous = { Hooks: globalThis.Hooks, game: globalThis.game };
  const hooks = new Map();
  lateTurnStart.run = (combat, combatant) => combat.calls.push(["turnStart", combatant?.id]);
  globalThis.Hooks = { on: (name, fn) => hooks.set(name, [...(hooks.get(name) ?? []), fn]), once() {} };
  globalThis.game = {
    user: { id: "gc", isGM: true },
    users: { activeGM: { id: "gc" } },
    settings: { get: () => ({ skipDefeated: false }) }
  };
  try {
    installLateInitiative();
    const removed = hooks.get("deleteCombatant")[0];
    const flush = () => new Promise(resolve => setTimeout(resolve, 0));
    const fight = still => {
      const late = { round: 1, ids: [], current: "late", resume: still[0] ?? null, still };
      const combat = {
        started: true,
        round: 1,
        turn: 1,
        current: { combatantId: "late" },
        turns: ["a", "late", "b", "c", "d"].map(id => ({ id })),
        flags: { spycraft2: { late } },
        calls: [],
        get combatant() {
          return this.turns[this.turn];
        },
        async update(patch, options) {
          this.calls.push(["update", patch, options]);
        },
        async nextRound() {
          this.calls.push(["nextRound"]);
        }
      };
      return combat;
    };
    // The delete already put the turn on d: the record is cleared and d's turn starts.
    let combat = fight(["d"]);
    removed({ id: "late", parent: combat });
    combat.turns = ["a", "b", "c", "d"].map(id => ({ id }));
    combat.turn = 3;
    await flush();
    assert.deepEqual(combat.calls, [
      ["update", { "flags.spycraft2.late": null }, { spycraft2LateSettled: true }],
      ["turnStart", "d"]
    ]);
    // d was removed too: nobody is left to act, so the round ends.
    combat = fight(["d"]);
    removed({ id: "late", parent: combat });
    combat.turns = ["a", "b", "c"].map(id => ({ id }));
    await flush();
    assert.deepEqual(combat.calls, [["nextRound"]]);
    // A combatant who was not acting leaves: nothing to settle.
    combat = fight(["d"]);
    removed({ id: "b", parent: combat });
    await flush();
    assert.deepEqual(combat.calls, []);
  } finally {
    Object.assign(globalThis, previous);
  }
});

test("one owed a turn who was also still to act is not given a second turn after it (#638)", () => {
  // b ends its turn with two owed late turns: "late" (passed) and "x", whose place is still to come.
  let order = ["a", "late", "b", "x", "c"];
  let step = lateTurnRedirect({
    round: 1,
    turn: 2,
    nextTurn: 3,
    nextRound: 1,
    order,
    late: { round: 1, ids: ["late", "x"] }
  });
  assert.equal(order[step.turn], "late");
  assert.deepEqual(step.late.still, ["x", "c"]);
  // The late turn ends: x's owed turn comes next and x is no longer waited for.
  step = lateTurnRedirect({ round: 1, turn: 1, nextTurn: 2, nextRound: 1, order, late: step.late });
  assert.equal(order[step.turn], "x");
  assert.deepEqual(step.late.still, ["c"]);
  // x re-sorts before the others meanwhile; when x ends, play goes on to c, not back to x.
  order = ["x", "a", "late", "b", "c"];
  step = lateTurnRedirect({ round: 1, turn: 0, nextTurn: 1, nextRound: 1, order, late: step.late });
  assert.deepEqual(step, { turn: 4, late: null });
});

test("a late roller deleted while no GC was connected is settled when a GC leads again (#638)", async () => {
  const { settleLateRemovals, lateTurnStart } = await import("../module/apps/gc/late-initiative.mjs");
  lateTurnStart.run = (combat, combatant) => combat.calls.push(["turnStart", combatant?.id]);
  const previous = globalThis.game;
  const make = (current, present) => {
    const turns = present.map(id => ({ id }));
    return {
      started: true,
      round: 1,
      // The delete already moved the turn on to x, who is owed a turn.
      turn: 0,
      turns,
      combatants: new Map(turns.map(entry => [entry.id, entry])),
      flags: { spycraft2: { late: { round: 1, ids: ["x"], current, resume: "d", still: ["d"] } } },
      calls: [],
      get combatant() {
        return this.turns[this.turn];
      },
      async update(patch, options) {
        this.calls.push([patch, options]);
      }
    };
  };
  const gone = make("late", ["x", "a", "b", "d"]),
    acting = make("late", ["x", "a", "late", "b", "d"]);
  const game = lead => ({
    user: { id: "gc", isGM: true },
    users: { activeGM: { id: lead ? "gc" : "other" } },
    settings: { get: () => ({ skipDefeated: false }) },
    combats: [gone, acting]
  });
  globalThis.game = game(true);
  try {
    assert.equal(await settleLateRemovals({ game: game(false) }), 0, "only the lead GC settles");
    assert.equal(await settleLateRemovals({ game: game(true) }), 1);
    // x's owed turn is the one under way: x is no longer owed it, and its turn start runs.
    assert.deepEqual(gone.calls, [
      [
        { "flags.spycraft2.late": { round: 1, ids: [], current: "x", resume: "d", still: ["d"] } },
        { spycraft2LateSettled: true }
      ],
      ["turnStart", "x"]
    ]);
    assert.deepEqual(acting.calls, [], "a late roller still in the fight is left alone");
  } finally {
    globalThis.game = previous;
  }
});

test("with the late roller deleted and no GC connected, the turn waits for a GC to settle it (#638)", async () => {
  const { installLateInitiative } = await import("../module/apps/gc/late-initiative.mjs");
  const previous = { Hooks: globalThis.Hooks, game: globalThis.game, foundry: globalThis.foundry, ui: globalThis.ui };
  const hooks = new Map(),
    warnings = [];
  globalThis.Hooks = { on: (name, fn) => hooks.set(name, [...(hooks.get(name) ?? []), fn]), once() {} };
  globalThis.foundry = { utils: { setProperty() {}, randomID: () => "n" } };
  globalThis.game = { user: { isGM: false }, users: { activeGM: null }, settings: { get: () => ({}) } };
  globalThis.ui = { notifications: { warn: text => warnings.push(text), info() {} } };
  try {
    installLateInitiative();
    const turns = ["a", "b", "c", "d", "e"].map(id => ({ id, isOwner: id === "d" }));
    // The delete moved the turn to d; nobody else is owed a turn, so the redirect alone would let d's turn end.
    const fight = {
      started: true,
      round: 1,
      turn: 3,
      turns,
      combatant: turns[3],
      combatants: new Map(turns.map(entry => [entry.id, entry])),
      flags: { spycraft2: { late: { round: 1, ids: [], current: "late", resume: "d", still: ["d", "e"] } } }
    };
    const advance = hooks.get("preUpdateCombat")[0];
    assert.equal(advance(fight, { turn: 4 }, {}), false);
    assert.match(warnings[0], /GC must reconnect/);
    // With a GC connected, the GC settles it: the change is not held here.
    game.users.activeGM = { id: "gc" };
    assert.notEqual(advance(fight, { turn: 4 }, {}), false);
    assert.equal(warnings.length, 1);
  } finally {
    Object.assign(globalThis, previous);
  }
});

// A hand-off is stamped and judged on the server's clock alone (#694). That clock counts from the world's launch, so
// a computer's own clock in its place is decades away from it, and NaN before it is known.
test("a player's hand-off carries the server's time, and no time when the client has none", async () => {
  const { installLateInitiative } = await import("../module/apps/gc/late-initiative.mjs");
  const previous = { Hooks: globalThis.Hooks, game: globalThis.game, foundry: globalThis.foundry, ui: globalThis.ui };
  const hooks = new Map(),
    handoffs = [];
  globalThis.Hooks = { on: (name, fn) => hooks.set(name, [...(hooks.get(name) ?? []), fn]), once() {} };
  globalThis.foundry = { utils: { randomID: () => "request", setProperty() {} } };
  globalThis.ui = { notifications: { warn() {}, info() {} } };
  try {
    installLateInitiative();
    const advance = hooks.get("preUpdateCombat")[0];
    for (const [time, at] of [
      [{ serverTime: 90_000 }, 90_000],
      [{ serverTime: NaN }, null],
      [undefined, null]
    ]) {
      globalThis.game = { user: { isGM: false }, users: { activeGM: { id: "gc" } }, settings: { get: () => ({}) } };
      if (time) game.time = time;
      const own = { id: "late", isOwner: true, update: async patch => void handoffs.push(patch) };
      const fight = {
        started: true,
        round: 1,
        turn: 0,
        combatant: own,
        turns: [own, { id: "acted" }, { id: "waiting" }],
        flags: { spycraft2: { late: { round: 1, ids: [], current: own.id, resume: "waiting" } } }
      };
      assert.equal(advance(fight, { turn: 1 }, {}), false);
      const handoff = handoffs.at(-1)["flags.spycraft2.lateHandoff"];
      assert.deepEqual(handoff.from, { round: 1, turn: 0 }, "the turn is still handed to the GC");
      assert.equal(handoff.at, at, "never this computer's own clock in its place");
    }
  } finally {
    Object.assign(globalThis, previous);
  }
});

test("a GC whose client has no server time takes no waiting hand-off, and an off-scale time is never fresh", async () => {
  const { takeWaitingHandoffs } = await import("../module/apps/gc/late-initiative.mjs");
  const SERVER = 600_000;
  const table = (handoff, time) => {
    const combat = { started: true, round: 3, turn: 1, moved: 0 };
    combat.nextTurn = async () => void (combat.moved += 1);
    const combatant = { parent: combat, flags: { spycraft2: { lateHandoff: handoff } }, update: async () => {} };
    combat.combatants = [combatant];
    return {
      combat,
      game: { user: { id: "gc", isGM: true }, users: { activeGM: { id: "gc" } }, combats: [combat], time }
    };
  };
  const made = at => ({ from: { round: 3, turn: 1 }, nonce: "n", at });
  // Before the server's time is known nothing is taken, however old the hand-off.
  for (const time of [undefined, { serverTime: NaN }]) {
    const { combat, game } = table(made(SERVER - 30_000), time);
    assert.equal(await takeWaitingHandoffs({ game }), 0);
    assert.equal(combat.moved, 0);
  }
  // A time from a computer's own clock, kept on a combatant by an earlier version, is not taken, and nor is a
  // hand-off sent without one.
  for (const at of [1_800_000_000_000, null, undefined]) {
    const { combat, game } = table(made(at), { serverTime: SERVER });
    assert.equal(await takeWaitingHandoffs({ game }), 0);
    assert.equal(combat.moved, 0);
  }
  let combat, game;
  // One made 30 s ago on the server's clock is.
  ({ combat, game } = table(made(SERVER - 30_000), { serverTime: SERVER }));
  assert.equal(await takeWaitingHandoffs({ game }), 1);
  assert.equal(combat.moved, 1);
});
