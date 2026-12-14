import test from "node:test";
import assert from "node:assert/strict";
import { actionDieBoostPlan } from "../module/rules/action-dice.mjs";
import { cardEntries, rollBalance, rollRecord, rollPatch, projectBoosts } from "../module/rules/roll-ledger.mjs";
import { applyRollSpend, voidCardSpend } from "../module/documents/actor/roll-spends.mjs";
import { migrateRollReceipts, clearOldRollLocks } from "../module/migrations/index.mjs";
import { getActionDieSettlementReview } from "../module/rules/action-die-payments.mjs";

globalThis.game = { user: { isGM: true, id: "gc" } };
function fixture(value = 1) {
  const actor = {
    uuid: "Actor.roller",
    isOwner: true,
    system: { actionDice: { value, die: 6 }, actionDiceSettlementReview: { needsReview: true } },
    flags: { spycraft2: { actionDiePayments: {} } },
    writes: 0,
    async update(patch) {
      this.writes++;
      for (const [path, data] of Object.entries(patch)) {
        if (path === "system.actionDice.value") value = data;
        else if (path === "flags.spycraft2.rollDicePaid") this.flags.spycraft2.rollDicePaid = data;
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
  const receipt = { id: "old", state: "reserved", payments: [{ count: 1 }], messageUuid: "ChatMessage.earlier" };
  actor.flags.spycraft2.actionDiePayments.old = receipt;
  const patch = migrateRollReceipts(actor);
  for (const [path, value] of Object.entries(patch)) {
    assert.ok(path.startsWith("flags.spycraft2.actionDiePayments.old."));
    receipt[path.split(".").at(-1)] = value;
  }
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
  game.users.clear();
  await clearOldRollLocks({ actors: [actor] });
  assert.deepEqual(actor.items, [{ id: "ordinary" }]);
});
