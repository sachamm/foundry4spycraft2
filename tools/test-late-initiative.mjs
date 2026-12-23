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
