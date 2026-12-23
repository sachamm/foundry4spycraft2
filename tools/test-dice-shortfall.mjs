/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import test from "node:test";
import assert from "node:assert/strict";

import { diceShortfall } from "../module/rules/dice-shortfall.mjs";
import { actionDicePaymentPlan, actionDicePaymentRefund, overdrawAllowance } from "../module/rules/bonus-pools.mjs";
import {
  multipartActionDicePlan,
  multipartPaymentRecord,
  multipartRefundPatch
} from "../module/rules/action-die-payments.mjs";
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
/**
 * The usual payment: takes its cost from the pool in one write, and refuses a pool that cannot cover it with the
 * dice it was allowed to go below 0 by.
 */
const pay =
  (actor, cost = 1) =>
  async (_shortfall, overdraw = 0) => {
    if (actor.system.actionDice.value + overdraw < cost) throw new Error("not enough dice");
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

test("a spend that is not made after all writes nothing", async () => {
  for (const outcome of [null, undefined, false]) {
    const actor = agent(0),
      { confirm } = answer("proceed");
    const result = await spendPastPool(actor, { purpose: "x", confirm }, async () => outcome);
    assert.equal(result, outcome);
    assert.equal(actor.system.actionDice.value, 0);
    assert.equal(actor.writes.length, 0);
  }
});

test("the pool never holds dice it does not have: the payment is given an allowance instead", async () => {
  // The payment sees the true pool and the number of dice it may go below 0 by. Nothing is written before it, so a
  // second spend pressed meanwhile reads the same pool, and a client that drops here leaves nothing to take back.
  const actor = agent(-1),
    { confirm } = answer("proceed"),
    seen = [];
  await spendPastPool(actor, { purpose: "x", baseCost: 2, confirm }, async (shortfall, overdraw) => {
    seen.push({ pool: actor.system.actionDice.value, writes: actor.writes.length, shortfall, overdraw });
    return pay(actor, 2)(shortfall, overdraw);
  });
  assert.deepEqual(seen, [{ pool: -1, writes: 0, shortfall: { cost: 2, left: -1, short: 3 }, overdraw: 3 }]);
  assert.equal(actor.system.actionDice.value, -3);
  // One write for the payment, one for the note in the GC's log.
  assert.equal(actor.writes.length, 2);
  assert.equal(logged(actor).length, 1);

  // A spend the pool covers is given no allowance.
  const rich = agent(2);
  let allowance = null;
  await spendPastPool(rich, { purpose: "x", confirm: never }, async (_shortfall, overdraw) => (allowance = overdraw));
  assert.equal(allowance, 0);
});

test("a pool that fell further after the answer is not taken lower than was agreed", async () => {
  // The dialog showed 0 going to -1. A die is spent elsewhere between the answer's last check and the payment.
  const actor = agent(0),
    { confirm } = answer("proceed");
  await assert.rejects(
    spendPastPool(actor, { purpose: "x", confirm }, async (shortfall, overdraw) => {
      actor.system.actionDice.value = -1;
      return pay(actor)(shortfall, overdraw);
    }),
    /not enough dice/
  );
  assert.equal(actor.system.actionDice.value, -1);
  assert.equal(actor.writes.length, 0);
});

test("a spend that fails writes nothing and passes the failure on", async () => {
  const actor = agent(0),
    { confirm } = answer("proceed");
  await assert.rejects(
    spendPastPool(actor, { purpose: "x", confirm }, async () => {
      throw new Error("broke");
    }),
    /broke/
  );
  assert.equal(actor.system.actionDice.value, 0);
  assert.equal(actor.writes.length, 0);
});

test("a card boost is reviewed but given no allowance: the roll ledger carries it", async () => {
  const actor = agent(0),
    { asked, confirm } = answer("proceed");
  const seen = [];
  const result = await spendPastPool(
    actor,
    { purpose: "Boost this roll", ledger: true, confirm },
    async (_shortfall, overdraw) => {
      seen.push(actor.system.actionDice.value);
      assert.equal(overdraw, 0);
      return { boosted: true };
    }
  );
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
  // The button measures the spend as the review does: a Shaken surcharge the pool cannot cover is said as well.
  const shaken = { conditionContext: { shakenGrade: 2 }, actionDice: { value: 1 } };
  assert.deepEqual(diceShortfall(shaken, { baseCost: 1 }), { cost: 2, left: 1, short: 1 });
  const surcharged = defenseBoostState(shaken, { started: true, round: 1, turn: 0 }, true);
  assert.equal(surcharged.available, true);
  assert.match(surcharged.reason, /Costs 2 action dice with the Shaken surcharge, 1 left: asks before spending/);
  assert.equal(
    defenseBoostState({ ...shaken, actionDice: { value: 2 } }, { started: true, turn: 0 }, true).reason,
    undefined
  );
});

test("a payment plan takes the ordinary pool below 0 only by an agreed allowance", () => {
  const system = value => ({ actionDice: { value, die: 6 } });
  // No allowance: the pool is never overdrawn, and a pool already below 0 is a balance to review.
  assert.equal(actionDicePaymentPlan(system(0), { count: 1 }).blocked, true);
  assert.equal(actionDicePaymentPlan(system(-1), { count: 1 }).blocked, true);
  const covered = actionDicePaymentPlan(system(2), { count: 1, overdraw: 1 });
  assert.equal(covered.afterBalance, 1);
  assert.equal(covered.overdrawn, undefined, "an allowance that is not needed marks nothing");
  assert.equal("rollSpend" in covered.system, false, "nor does it change how the benefit reads the pool");

  const plan = actionDicePaymentPlan(system(0), { count: 1, overdraw: 1 });
  assert.equal(plan.blocked, false);
  assert.equal(plan.balance, 0);
  assert.equal(plan.afterBalance, -1);
  assert.equal(plan.overdrawn, true);
  // The benefit reads a pool that holds the dice being paid, and none of the roll ledger's own reading of it.
  assert.equal(plan.system.actionDice.value, 1);
  assert.equal(plan.system.actionDice.die, 6);
  assert.equal("rollSpend" in plan.system, false);

  // From a pool already below 0, by no more than the allowance.
  assert.equal(actionDicePaymentPlan(system(-1), { count: 1, overdraw: 2 }).afterBalance, -2);
  assert.equal(actionDicePaymentPlan(system(-1), { count: 1, overdraw: 1 }).blocked, true);
  assert.equal(actionDicePaymentPlan(system(1), { count: 3, overdraw: 1 }).blocked, true);
  for (const bad of [-1, 0.5, "2", null, Infinity])
    assert.equal(actionDicePaymentPlan(system(0), { count: 1, overdraw: bad }).blocked, true, String(bad));

  // Given back to a pool that may still be below 0; an ordinary payment keeps the old guard.
  assert.deepEqual(actionDicePaymentRefund(system(-1), plan), { [POOL]: 0 });
  assert.deepEqual(actionDicePaymentRefund(system(-3), plan), { [POOL]: -2 });
  const ordinary = actionDicePaymentPlan(system(2), { count: 1 });
  assert.throws(() => actionDicePaymentRefund(system(-1), ordinary), /cannot be safely restored/);
});

test("a split payment with a Shaken surcharge takes the same allowance, and a grant never does", () => {
  const system = {
    conditionContext: { shakenGrade: 2 },
    actionDice: { value: 1, die: 4 },
    usagePeriods: {}
  };
  const parts = [
    { bonusPoolId: "", count: 1, scope: "general" },
    { bonusPoolId: "", count: 1, scope: "surcharge" }
  ];
  const options = { id: "pay1", actorUuid: "Actor.a1", purpose: "Roll a separate die" };
  assert.throws(() => multipartActionDicePlan(system, parts, options), /Not enough dice remain/);
  const plan = multipartActionDicePlan(system, parts, { ...options, overdraw: 1 });
  assert.equal(plan.count, 2);
  assert.equal(plan.afterBalance, -1);
  assert.deepEqual(
    plan.payments.map(({ balance, count, afterBalance, overdrawn }) => ({ balance, count, afterBalance, overdrawn })),
    [{ balance: 1, count: 2, afterBalance: -1, overdrawn: true }]
  );
  assert.equal(plan.system.actionDice.value, 2);
  assert.equal("rollSpend" in plan.system, false);
  assert.throws(
    () => multipartActionDicePlan({ ...system, actionDice: { value: 0, die: 4 } }, parts, { ...options, overdraw: 1 }),
    /Not enough dice remain/
  );
  // From a pool already below 0, the benefit die and its surcharge are both within the allowance.
  const below = multipartActionDicePlan({ ...system, actionDice: { value: -1, die: 4 } }, parts, {
    ...options,
    overdraw: 3
  });
  assert.equal(below.afterBalance, -3);
  assert.equal(below.payments[0].overdrawn, true);
  assert.equal("rollSpend" in below.system, false);
  // A bonus grant has a hard limit: no allowance reaches it.
  assert.equal(overdrawAllowance(2), 2);
  assert.equal(overdrawAllowance(2, "grant"), 0);
  // Its refund is made from the pool as the payment left it.
  const record = multipartPaymentRecord(plan, { at: 0 });
  const refund = multipartRefundPatch({ ...system, actionDice: { value: -1, die: 4 } }, record);
  assert.equal(refund[POOL], 1);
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
