/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import test from "node:test";
import assert from "node:assert/strict";

import { diceShortfall } from "../module/rules/dice-shortfall.mjs";
import { shortfallItem, spendPastPool } from "../module/apps/dice-shortfall.mjs";
import { defenseBoostState } from "../module/sheets/agent-ux.mjs";

const POOL = "system.actionDice.value";

/** An agent whose pool is the balance the sheet shows: it can stand below 0, as the roll ledger lets it. */
function agent(value) {
  const actor = {
    id: "a1",
    uuid: "Actor.a1",
    name: "Agent",
    system: { actionDice: { value, die: 4 } },
    writes: [],
    async update(patch) {
      actor.writes.push(patch);
      if (POOL in patch) actor.system.actionDice.value = patch[POOL];
      return actor;
    }
  };
  return actor;
}
const logged = actor => actor.writes.flatMap(w => Object.entries(w).filter(([k]) => k.includes("exceptionLog")));
const never = async () => assert.fail("the review opened for a spend that was already answered");
const answer = decision => {
  const asked = [];
  const confirm = async request => (asked.push(request), { decision });
  return { asked, confirm };
};
/** The usual payment: takes its cost from the pool and refuses a pool that cannot cover it. */
const pay =
  (actor, cost = 1) =>
  async () => {
    if (actor.system.actionDice.value < cost) throw new Error("not enough dice");
    await actor.update({ [POOL]: actor.system.actionDice.value - cost });
    return { paid: cost };
  };

test("a spend is measured against the ordinary pool only", () => {
  assert.equal(diceShortfall({ actionDice: { value: 1 } }, { baseCost: 1 }), null);
  assert.deepEqual(diceShortfall({ actionDice: { value: 0 } }, { baseCost: 1 }), { cost: 1, left: 0, short: 1 });
  assert.deepEqual(diceShortfall({ actionDice: { value: 1 } }, { baseCost: 3 }), { cost: 3, left: 1, short: 2 });
  assert.deepEqual(diceShortfall({ actionDice: { value: -1 } }, { baseCost: 1 }), { cost: 1, left: -1, short: 2 });
  // A grant has a hard limit: it is never overdrawn, so it is never reviewed here.
  assert.equal(diceShortfall({ actionDice: { value: 0 } }, { baseCost: 1, input: { bonusPoolId: "grant" } }), null);
  assert.equal(
    diceShortfall({ actionDice: { value: 0 } }, { input: { allocations: [{ bonusPoolId: "", count: 1 }] } }),
    null
  );
});

test("the review row shows the pool before and after the spend", () => {
  const row = shortfallItem({ cost: 1, left: 0, short: 1 }, { purpose: "Boost Defense" });
  assert.equal(row.category, "dice");
  assert.equal(row.before, 0);
  assert.equal(row.after, -1);
  assert.match(row.label, /Boost Defense/);
});

test("a covered spend is made without a question", async () => {
  const actor = agent(2),
    { asked, confirm } = answer("proceed");
  const result = await spendPastPool(actor, { purpose: "x", confirm }, pay(actor));
  assert.deepEqual(result, { paid: 1 });
  assert.equal(asked.length, 0);
  assert.equal(actor.system.actionDice.value, 1);
  assert.equal(logged(actor).length, 0);
});

test("keeping the standard rule writes nothing", async () => {
  const actor = agent(0),
    { asked, confirm } = answer("cancel");
  let spent = false;
  const result = await spendPastPool(actor, { purpose: "x", confirm }, async () => (spent = true));
  assert.equal(result, null);
  assert.equal(asked.length, 1);
  assert.equal(asked[0].mode, "discrete");
  assert.equal(spent, false);
  assert.equal(actor.writes.length, 0);
});

test("Proceed makes the spend, leaves the pool below 0 and logs it", async () => {
  const actor = agent(0),
    { confirm } = answer("proceed");
  const result = await spendPastPool(actor, { purpose: "Roll a separate die", confirm }, pay(actor));
  assert.deepEqual(result, { paid: 1 });
  assert.equal(actor.system.actionDice.value, -1);
  const entries = logged(actor);
  assert.equal(entries.length, 1);
  assert.equal(entries[0][1].category, "dice");
  assert.equal(entries[0][1].before, 0);
  assert.equal(entries[0][1].after, -1);
});

test("a spend of several dice is short only by what is missing", async () => {
  const actor = agent(1),
    { confirm } = answer("proceed");
  await spendPastPool(actor, { purpose: "x", baseCost: 3, confirm }, pay(actor, 3));
  assert.equal(actor.system.actionDice.value, -2);
});

test("a spend that is not made after all puts the pool back and logs nothing", async () => {
  for (const outcome of [null, undefined, false]) {
    const actor = agent(0),
      { confirm } = answer("proceed");
    const result = await spendPastPool(actor, { purpose: "x", confirm }, async () => outcome);
    assert.equal(result, outcome);
    assert.equal(actor.system.actionDice.value, 0);
    assert.equal(logged(actor).length, 0);
  }
});

test("a spend that fails puts the pool back and passes the failure on", async () => {
  const actor = agent(0),
    { confirm } = answer("proceed");
  await assert.rejects(
    spendPastPool(actor, { purpose: "x", confirm }, async () => {
      throw new Error("broke");
    }),
    /broke/
  );
  assert.equal(actor.system.actionDice.value, 0);
  assert.equal(logged(actor).length, 0);
});

test("a card boost is reviewed but nothing is lent: the roll ledger carries it", async () => {
  const actor = agent(0),
    { asked, confirm } = answer("proceed");
  const seen = [];
  const result = await spendPastPool(actor, { purpose: "Boost this roll", ledger: true, confirm }, async () => {
    seen.push(actor.system.actionDice.value);
    return { boosted: true };
  });
  assert.deepEqual(result, { boosted: true });
  assert.equal(asked.length, 1);
  assert.deepEqual(seen, [0]);
  assert.equal(actor.writes.length, 1);
  assert.equal(logged(actor).length, 1);
});

test("the answer holds only for the figures the dialog showed", async () => {
  // A die is spent elsewhere while the dialog is open: the question is put again with the new figures.
  const actor = agent(0),
    asked = [];
  const confirm = async request => {
    asked.push(request.items[0].before);
    if (asked.length === 1) actor.system.actionDice.value = -1;
    return { decision: "proceed" };
  };
  await spendPastPool(actor, { purpose: "x", confirm }, pay(actor));
  assert.deepEqual(asked, [0, -1]);
  assert.equal(actor.system.actionDice.value, -2);

  // A die is awarded meanwhile: the pool now covers the spend, which is made and not logged.
  const lucky = agent(0);
  const award = async () => ((lucky.system.actionDice.value = 1), { decision: "proceed" });
  await spendPastPool(lucky, { purpose: "x", confirm: award }, pay(lucky));
  assert.equal(lucky.system.actionDice.value, 0);
  assert.equal(logged(lucky).length, 0);
});

test("the Defense boost stays open with no dice left and says it will ask", () => {
  const state = defenseBoostState({ actionDice: { value: 0 } }, { started: true, round: 1, turn: 0 }, true);
  assert.equal(state.available, true);
  assert.match(state.reason, /asks before spending/);
  assert.equal(defenseBoostState({ actionDice: { value: 1 } }, { started: true, turn: 0 }, true).reason, undefined);
});

test("a boost that is only asked for is reviewed but not logged; the client that makes it keeps to the answer", async () => {
  // The roller's client: the question is put, the request carries what was agreed, and nothing is written.
  const actor = agent(0),
    { asked, confirm } = answer("proceed");
  let floor = null;
  const sent = await spendPastPool(
    actor,
    { purpose: "Boost this roll", ledger: true, log: false, confirm },
    async agreed => {
      floor = agreed.left - agreed.cost;
      return { requested: "r1" };
    }
  );
  assert.deepEqual(sent, { requested: "r1" });
  assert.equal(asked.length, 1);
  assert.equal(floor, -1);
  assert.equal(actor.writes.length, 0);
  // The GC's client, making it: no second question, and the override is noted once the boost is made.
  const made = await spendPastPool(
    actor,
    { purpose: "Boost this roll (asked by Pat)", ledger: true, agreed: true, floor, confirm: never },
    async () => ({ boosted: true })
  );
  assert.deepEqual(made, { boosted: true });
  assert.equal(logged(actor).length, 1);
  assert.match(logged(actor)[0][1].label, /asked by Pat/);
  // A request the GC's client does not make after all leaves no entry.
  const declined = agent(0);
  await spendPastPool(
    declined,
    { purpose: "x", ledger: true, agreed: true, floor: -1, confirm: never },
    async () => null
  );
  assert.equal(declined.writes.length, 0);
});

test("a waiting boost is not made past what its roller agreed to", async () => {
  const spent = [];
  const make = (actor, options) =>
    spendPastPool(actor, { purpose: "x", ledger: true, agreed: true, confirm: never, ...options }, async () => {
      spent.push(actor.system.actionDice.value);
      return { boosted: true };
    });
  // The pool covered the boost when it was asked for, so nobody was asked; the dice have gone since.
  const unasked = agent(0);
  assert.equal(await make(unasked, { floor: null }), null);
  // Two requests each agreed to end at -1; the first has been made, so the second would end at -2.
  const second = agent(-1);
  assert.equal(await make(second, { floor: -1 }), null);
  assert.deepEqual(spent, []);
  assert.equal(unasked.writes.length + second.writes.length, 0);
  // Dice came back meanwhile: a pool that covers the boost needs no answer at all.
  const covered = agent(1);
  assert.deepEqual(await make(covered, { floor: null }), { boosted: true });
  assert.equal(logged(covered).length, 0);
});

test("a Shaken surcharge this roll has already paid is not counted again", () => {
  const shaken = { conditionContext: { shakenGrade: 2 }, actionDice: { value: 1 } };
  assert.deepEqual(diceShortfall(shaken, { baseCost: 1 }), { cost: 2, left: 1, short: 1 });
  assert.equal(diceShortfall(shaken, { baseCost: 1, surchargePaid: 1 }), null);
});
