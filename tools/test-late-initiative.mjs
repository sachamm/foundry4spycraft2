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
