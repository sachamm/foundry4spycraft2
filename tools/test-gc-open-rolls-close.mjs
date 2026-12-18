/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import test from "node:test";
import assert from "node:assert/strict";
import { closeAllOpenRolls, closeOpenRoll } from "../module/apps/gc/console-actions.mjs";

function makeMessage(id, spycraft2Flags = {}) {
  const flags = {
    spycraft2: {
      checkKind: "skill",
      actorUuid: "Actor.a1",
      baseFlavor: "Notice",
      ...spycraft2Flags
    }
  };
  const updates = [];
  const message = {
    id,
    speaker: { alias: "Agent One" },
    flags,
    updates,
    async update(patch) {
      updates.push(patch);
      for (const [key, value] of Object.entries(patch)) {
        if (key.startsWith("flags.spycraft2.")) {
          const prop = key.slice("flags.spycraft2.".length);
          if (prop.startsWith("-=")) delete flags.spycraft2[prop.slice(2)];
          else if (value && typeof value === "object" && value._deletion) delete flags.spycraft2[prop];
          else flags.spycraft2[prop] = value;
        } else if (key === "flags.spycraft2" && value && typeof value === "object") {
          for (const [sub, subVal] of Object.entries(value)) {
            if (sub.startsWith("-=")) delete flags.spycraft2[sub.slice(2)];
            else flags.spycraft2[sub] = subVal;
          }
        }
      }
      return message;
    }
  };
  return message;
}

test("closeOpenRoll and closeAllOpenRolls guard pending requests, handle resolved-unnarrated, and clear reopen requests", async () => {
  const prevFromUuidSync = globalThis.fromUuidSync;
  const prevUi = globalThis.ui;
  const notices = { info: [], warn: [] };
  const retired = [];
  const actor = {
    uuid: "Actor.a1",
    system: {},
    usagePeriods: {},
    async retireCheckBonusPool(msg) {
      retired.push(msg.id);
    }
  };
  globalThis.fromUuidSync = uuid => (uuid === "Actor.a1" ? actor : null);
  globalThis.ui = {
    notifications: {
      info: msg => notices.info.push(msg),
      warn: msg => notices.warn.push(msg)
    }
  };
  try {
    // 1. Pending standing spend orders (open or applying) are preserved and refused.
    const spendOrderMsg = makeMessage("m-order", {
      spendUpTo: 2
    });
    assert.equal(await closeOpenRoll("m-order", [spendOrderMsg], { quiet: true }), false);
    assert.equal(spendOrderMsg.flags.spycraft2.resolved, undefined);
    const spendOrderApplyingMsg = makeMessage("m-order-applying", {
      spendUpTo: 2,
      spendOrderState: { phase: "applying", at: Date.now() }
    });
    assert.equal(await closeOpenRoll("m-order-applying", [spendOrderApplyingMsg], { quiet: true }), false);
    assert.equal(spendOrderApplyingMsg.flags.spycraft2.resolved, undefined);

    // 2. Resolved-but-unnarrated roll closes without re-retiring bonus pool.
    const resolvedUnnarrated = makeMessage("m-res", {
      resolved: true,
      narrated: false
    });
    assert.equal(await closeOpenRoll("m-res", [resolvedUnnarrated], { quiet: true }), true);
    assert.equal(resolvedUnnarrated.flags.spycraft2.narrated, true);
    assert.deepEqual(retired, []);

    // 3. Reopen request is preserved by closeAllOpenRolls, and cleared by explicit per-row closeOpenRoll.
    const reopenMsg = makeMessage("m-reopen", {
      resolved: true,
      narrated: true,
      postedKeys: ["checkKind", "actorUuid", "baseFlavor"],
      reopenRequest: { by: "u1", at: 1 }
    });
    notices.info.length = 0;
    notices.warn.length = 0;
    assert.equal(await closeAllOpenRolls([reopenMsg]), 0);
    assert.deepEqual(reopenMsg.flags.spycraft2.reopenRequest, { by: "u1", at: 1 });
    assert.match(notices.warn[0], /1 open roll still has a pending request/i);
    assert.equal(await closeOpenRoll("m-reopen", [reopenMsg], { quiet: true }), true);
    assert.equal(reopenMsg.flags.spycraft2.reopenRequest, undefined);

    // 4. closeAllOpenRolls closes plain open rolls, skips pending spend orders, and emits accurate counts.
    const plainOpen = makeMessage("m-plain", {});
    const pendingCrit = makeMessage("m-crit", {
      criticalRequest: { state: "waiting", expiresAt: Date.now() + 60_000 }
    });
    notices.info.length = 0;
    notices.warn.length = 0;
    const count = await closeAllOpenRolls([plainOpen, spendOrderMsg, pendingCrit]);
    assert.equal(count, 1);
    assert.equal(plainOpen.flags.spycraft2.resolved, true);
    assert.equal(plainOpen.flags.spycraft2.narrated, true);
    assert.deepEqual(retired, ["m-plain"]);
    assert.equal(notices.info.length, 1);
    assert.equal(notices.warn.length, 1);
    assert.match(notices.warn[0], /2 open rolls still have pending requests/i);
  } finally {
    globalThis.fromUuidSync = prevFromUuidSync;
    globalThis.ui = prevUi;
  }
});

test("closeOpenRoll is recoverable on retireCheckBonusPool, settleBetterLuck, and final card-write failures without duplicate refunds", async () => {
  const prevFromUuidSync = globalThis.fromUuidSync;
  let failRetire = true,
    failSettle = true,
    failFinalWrite = true,
    refundCalls = 0;
  const actor = {
    uuid: "Actor.a2",
    system: {
      activeFeatNames: ["Better Luck Next Time"],
      actionDice: { value: 1, max: 5 }
    },
    usagePeriods: {},
    async retireCheckBonusPool() {
      if (failRetire) {
        failRetire = false;
        throw new Error("retire failed");
      }
    },
    async settleBetterLuck() {
      if (failSettle) {
        failSettle = false;
        throw new Error("settle failed");
      }
      refundCalls++;
    }
  };
  const msg = makeMessage("m-retry", {
    actorUuid: "Actor.a2",
    boostSpent: 1,
    betterLuckRefunds: [{ source: "action", dice: 1, rolls: [1] }]
  });
  const baseUpdate = msg.update.bind(msg);
  msg.update = async patch => {
    if (patch["flags.spycraft2.resolved"] === true && failFinalWrite) {
      failFinalWrite = false;
      throw new Error("final write failed");
    }
    return baseUpdate(patch);
  };
  globalThis.fromUuidSync = uuid => (uuid === "Actor.a2" ? actor : null);
  try {
    // 1. retireCheckBonusPool throws -> roll remains open and unresolved.
    await assert.rejects(() => closeOpenRoll("m-retry", [msg], { quiet: true }), /retire failed/);
    assert.equal(msg.flags.spycraft2.resolved, undefined);
    assert.equal(refundCalls, 0);

    // 2. settleBetterLuck throws -> betterLuckRefunded rolled back, roll remains open.
    await assert.rejects(() => closeOpenRoll("m-retry", [msg], { quiet: true }), /settle failed/);
    assert.equal(msg.flags.spycraft2.resolved, undefined);
    assert.equal(msg.flags.spycraft2.betterLuckRefunded, false);
    assert.equal(refundCalls, 0);

    // 3. settleBetterLuck succeeds, final resolved write throws -> roll remains open with betterLuckRefunded: true.
    await assert.rejects(() => closeOpenRoll("m-retry", [msg], { quiet: true }), /final write failed/);
    assert.equal(msg.flags.spycraft2.resolved, undefined);
    assert.equal(msg.flags.spycraft2.betterLuckRefunded, true);
    assert.equal(refundCalls, 1);

    // 4. Final retry completes closure without calling settleBetterLuck a second time.
    assert.equal(await closeOpenRoll("m-retry", [msg], { quiet: true }), true);
    assert.equal(msg.flags.spycraft2.resolved, true);
    assert.equal(msg.flags.spycraft2.narrated, true);
    assert.equal(refundCalls, 1);

    // 5. Deleted/missing actor on a done roll falls through cleanly without throwing.
    const orphanMsg = makeMessage("m-orphan", { actorUuid: "Actor.gone", happy: true });
    assert.equal(await closeOpenRoll("m-orphan", [orphanMsg], { quiet: true }), true);
    assert.equal(orphanMsg.flags.spycraft2.resolved, true);
    assert.equal(orphanMsg.flags.spycraft2.narrated, true);
  } finally {
    globalThis.fromUuidSync = prevFromUuidSync;
  }
});
