import { reopenBlocked } from "../module/rules/narration.mjs";
import { withLimitedBoost, queueResources } from "../module/services/transactions.mjs";
import { queueCriticalActivation } from "../module/apps/rule-resource-scope.mjs";
import { possessedActionDice, actionDicePoolFingerprint } from "../module/rules/bonus-pools.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { actionDieBoostPlan } from "../module/rules/action-dice.mjs";
import {
  encodeRollBalance,
  cardEntries,
  rollBalance,
  rollRecord,
  rollPatch,
  projectBoosts
} from "../module/rules/roll-ledger.mjs";
import { applyRollSpend, reconcileRoll, voidCardSpend } from "../module/documents/actor/roll-spends.mjs";
import { migrateRollReceipts, clearOldRollLocks } from "../module/migrations/index.mjs";
import { payMultipartActionDiceLocked, reviewMultipartActionDice } from "../module/apps/action-die-payments.mjs";
import { setPendingActionDieReview, getActionDieSettlementReview } from "../module/rules/action-die-payments.mjs";

globalThis.game = { user: { isGM: true, id: "gc" } };
function fixture(value = 1) {
  const actor = {
    uuid: "Actor.roller",
    isOwner: true,
    system: { _source: {}, actionDice: { value, die: 6 }, actionDiceSettlementReview: { needsReview: true } },
    flags: { spycraft2: { actionDiePayments: {} } },
    writes: 0,
    async update(patch) {
      this.writes++;
      for (const [path, data] of Object.entries(patch)) {
        if (path === "system.actionDice.value") value = data;
        else if (path === "flags.spycraft2.rollDicePaid") this.flags.spycraft2.rollDicePaid = data;
        else if (path === "system.bonusActionDice.grant.remaining") this.system.bonusActionDice.grant.remaining = data;
        else this.flags.spycraft2.actionDiePayments[path.split(".").at(-1)] = data;
      }
      this.system.actionDice.value = rollBalance(this, value);
    }
  };
  globalThis.fromUuidSync = () => actor;
  const message = {
    id: "rollId",
    uuid: "ChatMessage.rollId",
    flags: {
      spycraft2: {
        actorUuid: actor.uuid,
        checkKind: "skill",
        rawTotal: 10,
        effectiveTotal: 10,
        naturalDie: 10,
        actionDiceAllowed: true
      }
    },
    async update(patch) {
      this.flags.spycraft2 = patch["flags.spycraft2"];
    }
  };
  const entry = (id, face) => {
    const plan = actionDieBoostPlan(actor.system, message.flags.spycraft2);
    assert.equal(plan.blocked, false);
    return rollRecord(
      actor,
      message,
      {
        cost: 1,
        payments: [{ count: 1, bonusPoolId: "" }],
        allocations: [{ scope: "boost", count: 1, bonusPoolId: "" }]
      },
      { id, plan, purpose: "Check boost", faces: [face] }
    );
  };
  return { actor, message, entry };
}
test("concurrent keys survive a stale cache and the GC can void just one spend from the card", async () => {
  const { actor, message, entry } = fixture();
  const left = rollPatch(actor, entry("left", 3)),
    right = rollPatch(actor, entry("right", 5));
  await actor.update(left);
  await actor.update(right);
  assert.equal(actor.system.actionDice.value, -1);
  const projected = projectBoosts(
    message.flags.spycraft2,
    cardEntries(message).map(r => r.entry)
  );
  assert.equal(projected.effectiveTotal, 18);
  assert.equal(
    projectBoosts(
      projected,
      cardEntries(message).map(r => r.entry)
    ).effectiveTotal,
    18
  );
  game.messages = [message, { flags: { spycraft2: { boostReceipt: message.id } } }];
  game.user.isGM = false;
  await assert.rejects(voidCardSpend(message, actor.uuid, "left"));
  game.user.isGM = true;
  game.spycraft2 = { pendingUsagePeriodReview: { needsReview: true } };
  await assert.rejects(voidCardSpend(message, actor.uuid, "left"), /interrupted start/);
  delete game.spycraft2;
  const paid = actor.flags.spycraft2.actionDiePayments.left;
  paid.review = { needsReview: true };
  await assert.rejects(voidCardSpend(message, actor.uuid, "left"));
  delete paid.review;
  await voidCardSpend(message, actor.uuid, "left");
  assert.equal(actor.system.actionDice.value, 0);
  assert.equal(message.flags.spycraft2.effectiveTotal, 15);
  await assert.rejects(voidCardSpend(message, actor.uuid, "left"));
  await voidCardSpend(message, actor.uuid, "right");
  assert.equal(actor.system.actionDice.value, 1);
  assert.equal(message.flags.spycraft2.effectiveTotal, 10);
});
test("an interrupted settlement and empty balance allow another ordinary spend in one actor update", async () => {
  const { actor, entry } = fixture(0);
  const row = entry("spend", 4);
  await applyRollSpend(actor, row, async payment => assert.equal(payment.id, "spend"));
  assert.equal(actor.writes, 1);
  assert.equal(actor.system.actionDice.value, -1);
  assert.equal(possessedActionDice({ ...actor.system, actionDiceSettlementReview: null, rollOverdraft: -1 }).total, 0);
  assert.equal(row.messageUuid, "ChatMessage.rollId");
  assert.equal(row.userId, "gc");
  assert.deepEqual(row.faces, [4]);
  assert.equal(row.count, 1);
  assert.ok(row.at > 0);
  await assert.rejects(applyRollSpend(actor, row, async () => {}));
  assert.equal(actor.writes, 1);
});
test("migration keeps a reserved debit reviewable and removes only an orphaned resource item", async () => {
  const { actor } = fixture(2);
  const receipt = {
    id: "old",
    purpose: "Check boost",
    faces: [6, 2],
    actorUuid: actor.uuid,
    state: "reserved",
    payments: [{ count: 1 }],
    messageUuid: "ChatMessage.earlier"
  };
  actor.flags.spycraft2.actionDiePayments.old = receipt;
  const patch = migrateRollReceipts(actor);
  for (const [path, value] of Object.entries(patch)) {
    assert.ok(path.startsWith("flags.spycraft2.actionDiePayments.old."));
    receipt[path.split(".").at(-1)] = value;
  }
  assert.deepEqual(receipt.faces, [6, 2]);
  assert.equal(receipt.ledger, 1);
  assert.equal(migrateRollReceipts(actor), null);
  assert.equal(getActionDieSettlementReview(actor).id, "old");
  assert.equal(actor.system.actionDice.value, 2);
  const lock = { id: "sc2ResourceLock1", flags: { spycraft2: { resourceLock: { token: "t", userId: "away" } } } };
  actor.items = [lock, { id: "ordinary" }];
  actor.deleteEmbeddedDocuments = async (type, ids) => {
    assert.equal(type, "Item");
    actor.items = actor.items.filter(i => !ids.includes(i.id));
  };
  game.users = new Map([["away", { active: true }]]);
  await clearOldRollLocks({ actors: [actor] });
  assert.equal(actor.items.length, 2);
  game.users.get("away").query = async () => false;
  await clearOldRollLocks({ actors: [actor] });
  assert.deepEqual(actor.items, [{ id: "ordinary" }]);
});

test("a dependent action sees both ledger boosts and preserves confirmed Triumph", async () => {
  const { actor, message, entry } = fixture(2);
  await actor.update(rollPatch(actor, entry("a", 2)));
  await actor.update(rollPatch(actor, entry("b", 6)));
  message.flags.spycraft2.triumphed = true;
  await reconcileRoll(message);
  assert.equal(message.flags.spycraft2.effectiveTotal, 18);
  assert.equal(message.flags.spycraft2.triumphed, true);
  assert.equal(reconcileRoll(message), null);
});
test("blind spend receipts omit the hidden check evidence", () => {
  const { actor, message } = fixture();
  message.blind = true;
  message.author = { id: "player" };
  const row = rollRecord(
    actor,
    message,
    { cost: 1, payments: [], allocations: [] },
    {
      purpose: "Check boost",
      plan: { count: 1, rolls: 1 },
      faces: [4],
      details: { evidenceBefore: "hidden check", benefit: "checkBoost" }
    }
  );
  assert.equal(row.userId, "player");
  assert.deepEqual(row.faces, [4]);
  assert.equal(JSON.stringify(row).includes("hidden check"), false);
});
test("an acknowledged void survives a rejected response from either document", async () => {
  for (const which of ["actor", "message", "uncommitted"]) {
    const { actor, message, entry } = fixture();
    await actor.update(rollPatch(actor, entry("paid", 3)));
    await reconcileRoll(message);
    const doc = which === "actor" ? actor : message;
    const write = doc.update.bind(doc);
    doc.update = async patch => {
      if (which !== "uncommitted") await write(patch);
      throw Error("lost reply");
    };
    const run = voidCardSpend(message, actor.uuid, "paid");
    if (which === "uncommitted") await assert.rejects(run, /lost reply/);
    else await run;
    assert.equal(actor.system.actionDice.value, which === "uncommitted" ? 0 : 1);
    assert.equal(message.flags.spycraft2.effectiveTotal, which === "uncommitted" ? 13 : 10);
  }
});

test("the GC can keep a reviewed boost or cancel it without replaying the cost", async () => {
  const { actor, message, entry } = fixture(0);
  const row = entry("review", 5);
  await actor.update(rollPatch(actor, row));
  assert.equal(actor.system.actionDice.value, -1);
  for (const benefitRemains of [true, false]) {
    await actor.update({
      "flags.spycraft2.actionDiePayments.review": { ...row, state: "reviewed", benefitRemains },
      "system.actionDice.value": 2,
      "flags.spycraft2.rollDicePaid": 1
    });
    assert.equal(actor.system.actionDice.value, 2);
    await reconcileRoll(message);
    assert.equal(message.flags.spycraft2.effectiveTotal, benefitRemains ? 15 : 10);
  }
});

test("two different cards cannot spend the same last grant die", async () => {
  const { actor, entry } = fixture();
  const grant = { id: "grant", remaining: 1, granted: 1, die: 6 };
  actor.system.bonusActionDice = { grant };
  const update = actor.update.bind(actor);
  actor.update = async patch => {
    await new Promise(resolve => setTimeout(resolve, 5));
    return update(patch);
  };
  let applied = 0;
  const pay = id => {
    const row = entry(id, 4);
    row.messageUuid = "ChatMessage." + id;
    row.payments = [{ bonusPoolId: "grant", count: 1, poolFingerprint: actionDicePoolFingerprint(grant) }];
    return applyRollSpend(actor, row, async () => ++applied);
  };
  const results = await Promise.allSettled([pay("first"), pay("second")]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(applied, 1);
  assert.equal(grant.remaining, 0);
  assert.equal(actor.writes, 1);
});
test("credits repay overdraft without passing negative values to the schema", async () => {
  const { actor, entry } = fixture(0);
  for (const id of ["a", "b", "c"]) await actor.update(rollPatch(actor, entry(id, 3)));
  assert.equal(actor.system.actionDice.value, -3);
  for (const value of [-2, -1, 0, 1]) {
    const patch = encodeRollBalance(actor, { "system.actionDice.value": value });
    assert.equal(patch["system.actionDice.value"], Math.max(0, value));
    await actor.update(patch);
    assert.equal(actor.system.actionDice.value, value);
  }
});
test("replaying a confirmed failed threat respects the confirmed cap", () => {
  const { message, entry } = fixture();
  const check = {
    ...message.flags.spycraft2,
    rawTotal: 40,
    cap: 20,
    naturalDie: 20,
    threat: 20,
    successConfirmed: false
  };
  const projected = projectBoosts(check, [entry("boost", 4)]);
  assert.equal(projected.effectiveTotal, 24);
  assert.equal(projected.capped, true);
});

test("undo dependent boosts before returning the check surcharge", async () => {
  const { actor, message, entry } = fixture(4);
  const first = entry("first", 3);
  first.details = { benefit: "checkBoost", boostCount: 1, surcharge: 1 };
  first.payments[0].count = 2;
  first.count = 2;
  await actor.update(rollPatch(actor, first));
  await actor.update(rollPatch(actor, entry("second", 4)));
  await reconcileRoll(message);
  await assert.rejects(voidCardSpend(message, actor.uuid, "first"));
  assert.equal(actor.system.actionDice.value, 1);
  await voidCardSpend(message, actor.uuid, "second");
  await voidCardSpend(message, actor.uuid, "first");
  assert.equal(actor.system.actionDice.value, 4);
});

test("reciprocal critical activations take both scopes in the same order", { timeout: 1500 }, async () => {
  const a = { uuid: "Actor.a", isOwner: true },
    b = { uuid: "Actor.b", isOwner: true };
  let active = 0;
  async function work() {
    assert.equal(++active, 1);
    await new Promise(resolve => setTimeout(resolve, 5));
    active--;
    return true;
  }
  assert.deepEqual(
    await Promise.all([
      queueCriticalActivation(a, b, {}, work),
      queueCriticalActivation(b, a, {}, work),
      queueCriticalActivation(a, a, {}, work)
    ]),
    [true, true, true]
  );
});

test("an unrestricted grant consumed by a non-roll payment cannot also fund a card", async () => {
  const { actor, entry } = fixture();
  const grant = { id: "grant", remaining: 1, granted: 1, die: 6, unrestricted: true };
  actor.system.bonusActionDice = { grant };
  const row = entry("boost", 4);
  row.payments = [{ bonusPoolId: "grant", count: 1, poolFingerprint: actionDicePoolFingerprint(grant) }];
  const defense = queueResources([actor], async () => {
    await new Promise(resolve => setTimeout(resolve, 5));
    grant.remaining--;
  });
  await assert.rejects(
    applyRollSpend(actor, row, () => assert.fail("grant spent twice")),
    /Not enough/
  );
  await defense;
  assert.equal(grant.remaining, 0);
  assert.equal(actor.writes, 0);
});

test("an interrupted damage receipt prevents a second ordinary or Generous die", async () => {
  const { actor, message, entry } = fixture();
  message.flags.spycraft2.checkKind = "damage";
  await actor.update(rollPatch(actor, entry("damage", 4)));
  assert.equal(message.flags.spycraft2.boostSpent, undefined);
  const prior = globalThis.ui;
  globalThis.ui = { notifications: { warn: () => {}, info: () => {} } };
  try {
    await withLimitedBoost(actor, message, () => assert.fail("duplicate damage boost"));
  } finally {
    globalThis.ui = prior;
  }
  assert.equal(actor.writes, 1);
});

test("concurrent base changes survive the first ledger debit in either order and on copies", async () => {
  for (const value of [2, 4])
    for (const first of [true, false]) {
      const { actor, entry } = fixture(3);
      const debit = rollPatch(actor, entry("key", 3)),
        change = encodeRollBalance(actor, { "system.actionDice.value": value });
      assert.deepEqual(Object.keys(debit), ["flags.spycraft2.actionDiePayments.key"]);
      for (const patch of first ? [debit, change] : [change, debit]) await actor.update(patch);
      assert.equal(actor.system.actionDice.value, value - 1);
      await actor.update(encodeRollBalance(actor, { "system.actionDice.value": value }));
      assert.equal(rollBalance({ ...actor, uuid: "Actor.copy" }, value), value);
    }
});

test("reviewing an interrupted void preserves the GC balance after changing the receipt state", async () => {
  const { actor, entry } = fixture(2);
  Object.assign(actor.system, { vitality: { value: 5 }, wounds: { value: 4 } });
  const review = {
    id: "paid",
    needsReview: true,
    markerIds: ["paid"],
    payments: [{ count: 1, bonusPoolId: "", paymentPath: "system.actionDice.value" }]
  };
  actor.flags.spycraft2.actionDiePayments.paid = { ...entry("paid", 3), state: "void", review };
  await reviewMultipartActionDice(actor, { balance: 2, healthReviewed: true, resolution: "Refund confirmed" });
  assert.equal(actor.flags.spycraft2.actionDiePayments.paid.state, "reviewed");
  assert.equal(actor.system.actionDice.value, 2);
});
test("local pending review stays dismissed after a remote GC completes another review", () => {
  const { actor } = fixture();
  setPendingActionDieReview(actor, { id: "paid", needsReview: true });
  actor.flags.spycraft2.actionDiePayments.paid = { state: "reviewed" };
  actor.flags.spycraft2.actionDiceSettlementReview = { id: "other", needsReview: false };
  assert.equal(getActionDieSettlementReview(actor).needsReview, false);
});

test("a roll arriving during the lock check and a Defense debit both count", async () => {
  const { actor, entry } = fixture(3);
  actor.actionDiceFundingSystem = actor.system;
  const write = actor.update.bind(actor);
  actor.update = patch => write(encodeRollBalance(actor, patch));
  const defense = payMultipartActionDiceLocked(actor, [{ count: 1 }], async () => true, { id: "defense" });
  await actor.update(rollPatch(actor, entry("roll", 2)));
  await defense;
  assert.equal(actor.system.actionDice.value, 1);
});
test("a disconnected critical payer remains reachable from the card until acknowledged or reviewed", async () => {
  const { actor, message } = fixture(2);
  Object.assign(actor.system, { vitality: { value: 5 }, wounds: { value: 4 } });
  const check = message.flags.spycraft2;
  check.actorUuid = "Actor.other";
  check.rollPayers = { paid: actor.uuid };
  globalThis.fromUuidSync = uuid => (uuid === actor.uuid ? actor : null);
  const before = game.messages;
  game.messages = new Map([[message.id, message]]);
  try {
    const record = rollRecord(
      actor,
      message,
      { cost: 1, payments: [{ count: 1, bonusPoolId: "", paymentPath: "system.actionDice.value" }] },
      { id: "paid", purpose: "Critical activation" }
    );
    await applyRollSpend(actor, { ...record, id: "live", group: "live" }, async () => {
      assert.equal(getActionDieSettlementReview(actor).needsReview, undefined);
      check.criticalActivation = { paymentReceiptId: "live" };
    });
    await actor.update(rollPatch(actor, actor.flags.spycraft2.actionDiePayments.live, true));
    check.criticalActivation = null;
    await actor.update(rollPatch(actor, record));
    assert.equal(actor.system.actionDice.value, 1);
    assert.equal(cardEntries(message)[0].entry.id, "paid");
    assert.equal(getActionDieSettlementReview(actor).id, "paid");
    assert.equal(getActionDieSettlementReview(actor, false).needsReview, undefined);
    check.criticalActivation = { paymentReceiptId: "paid" };
    assert.equal(getActionDieSettlementReview(actor).needsReview, undefined);
    check.criticalActivation = null;
    actor.flags.spycraft2.actionDiceSettlementReview = { id: "defense", needsReview: true };
    const write = actor.update.bind(actor);
    actor.update = async patch => {
      await write(patch);
      throw new Error("Lost response");
    };
    await reviewMultipartActionDice(actor, {
      receiptId: "paid",
      balance: 2,
      healthReviewed: true,
      resolution: "No activation"
    });
    assert.equal(actor.system.actionDice.value, 2);
    assert.equal(actor.flags.spycraft2.actionDiePayments.paid.state, "reviewed");
    assert.equal(getActionDieSettlementReview(actor).id, "defense");
    assert.equal(actor.flags.spycraft2.actionDiePayments.paid.settlement.resolution, "No activation");
  } finally {
    game.messages = before;
  }
});

test("linking a Generous donor does not settle a narrated skill result", () => {
  assert.equal(
    reopenBlocked({
      checkKind: "skill",
      postedKeys: ["checkKind"],
      generousBoost: { paymentReceiptId: "paid" },
      rollPayers: { paid: "Actor.other" },
      resolved: true,
      narrated: true
    }),
    null
  );
});

test("interrupted session starts prevent new roll debits until GC review", async () => {
  const { actor, entry } = fixture(2);
  const before = game.settings;
  try {
    game.settings = { get: (_, key) => (key === "usagePeriodReview" ? { needsReview: true } : undefined) };
    await assert.rejects(
      applyRollSpend(actor, entry("roll", 2), () => assert.fail("benefit applied")),
      /interrupted start/
    );
    assert.equal(actor.writes, 0);
  } finally {
    game.settings = before;
  }
});

test("retained reviewed donations consume Generous even without the card acknowledgement", async () => {
  const { actor, message, entry } = fixture();
  const row = {
    ...entry("gift", 4),
    purpose: "Generous",
    awaitingCard: "generousBoost",
    state: "reviewed",
    benefitRemains: true
  };
  await actor.update(rollPatch(actor, row));
  assert.equal(projectBoosts(message.flags.spycraft2, [row]).effectiveTotal, 14);
  const prior = globalThis.ui;
  globalThis.ui = { notifications: { warn() {}, info() {} } };
  try {
    await withLimitedBoost(actor, message, () => assert.fail("second gift"), { generous: true });
  } finally {
    globalThis.ui = prior;
  }
});
