import test from "node:test";
import assert from "node:assert/strict";

import {
  OPERATION_STATES,
  OPERATION_JOURNAL_SETTING,
  OperationJournal,
  createMemoryJournalStore,
  createWorldJournalStore,
  migrateOperationJournal,
  registerOperationJournal,
  sanitizeSharedEntry,
  selectCardOperationId
} from "../module/services/operation-journal.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";
import {
  settleAttackResolution,
  rollDamageBatch,
  applyJournaledHitBatch,
  undoJournaledHitBatch
} from "../module/apps/damage-application.mjs";
import { reportIncomingDefense } from "../module/apps/target-response.mjs";
import { registerRelay } from "../module/apps/gc-relay.mjs";
import { damageApplicationKey } from "../module/rules/attack-damage-hits.mjs";
import { Refusal } from "../module/error-notices.mjs";

const MARKERS = {
  targetUuid: "Actor.SECRET_TARGET_UUID_859",
  targetName: "MARKED_VIPER_859",
  defense: "84729",
  attackTotal: "85319",
  damage: "83941",
  evidence: "EVIDENCE_MARKER_859",
  reason: "SECRET_REASON_859"
};

const SAFE_CLOCK = () => 100_000;

async function withFrozenClock(fn, now = SAFE_CLOCK()) {
  const origNow = Date.now;
  Date.now = () => now;
  try {
    return await fn();
  } finally {
    Date.now = origNow;
  }
}

function assertNoMarkers(serialized, context, extras = []) {
  const needles = [...Object.values(MARKERS), ...extras].filter(Boolean);
  for (const needle of needles) {
    assert.equal(
      serialized.includes(String(needle)),
      false,
      `${context}: shared operation journal must not contain "${needle}"`
    );
  }
}

function makeSharedWorld({ userId = "gm-1", isGM = true, users = null, initial = null } = {}) {
  const state = {
    setting: initial ? structuredClone(initial) : { version: 1, seq: 0, touchSeq: 0, entries: {}, eventIndex: {} }
  };
  const actors = new Map();
  const messages = new Map();
  const gmUsers = users ?? [{ id: userId, isGM: true, active: true }];
  const usersCollection = Object.assign([...gmUsers], {
    activeGM: gmUsers.find(u => u.isGM && u.active !== false) ?? null,
    get: id => gmUsers.find(u => u.id === id) ?? null
  });
  const world = {
    user: { id: userId, isGM, active: true },
    users: usersCollection,
    actors,
    messages,
    settings: {
      settings: new Map([[`spycraft2.${OPERATION_JOURNAL_SETTING}`, {}]]),
      get: (_ns, key) => {
        if (key === OPERATION_JOURNAL_SETTING) return structuredClone(state.setting);
        return undefined;
      },
      set: async (_ns, key, value) => {
        if (key === OPERATION_JOURNAL_SETTING) state.setting = structuredClone(value);
      }
    }
  };
  return { world, state };
}

function makeMockMessage(id, spycraft2Flags, { failUpdate = null } = {}) {
  const msg = {
    id,
    uuid: `ChatMessage.${id}`,
    flavor: "Attack",
    flags: { spycraft2: structuredClone(spycraft2Flags) },
    update: async patch => {
      if (typeof failUpdate === "function") failUpdate(patch);
      for (const [k, v] of Object.entries(patch)) {
        if (k.startsWith("flags.spycraft2.-=")) {
          const prop = k.slice("flags.spycraft2.-=".length);
          delete msg.flags.spycraft2[prop];
        } else if (k.startsWith("flags.spycraft2.")) {
          const prop = k.slice("flags.spycraft2.".length);
          if (prop.includes(".-=")) continue;
          msg.flags.spycraft2[prop] = structuredClone(v);
        }
      }
      return msg;
    }
  };
  return msg;
}

async function withGlobals(overrides, fn) {
  const prev = new Map();
  for (const [key, value] of Object.entries(overrides)) {
    prev.set(key, Object.hasOwn(globalThis, key) ? globalThis[key] : undefined);
    globalThis[key] = value;
  }
  return withFrozenClock(async () => {
    try {
      return await fn();
    } finally {
      for (const [key, value] of prev.entries()) {
        if (value === undefined) delete globalThis[key];
        else globalThis[key] = value;
      }
    }
  });
}

test("#859: shared store allowlist strips private, nested receipt, and unknown fields while memory store keeps full entries", async () => {
  const { world, state } = makeSharedWorld();
  const sharedJournal = new OperationJournal({
    store: createWorldJournalStore(world),
    world: () => world,
    clock: SAFE_CLOCK,
    requireLeadGC: true
  });

  const res = await sharedJournal.execute({
    operationId: "op-allowlist-1",
    eventId: "evt-allowlist-1",
    kind: "resolve",
    rollEvidence: { total: 85319, defense: 84729, targetUuid: MARKERS.targetUuid },
    meta: {
      unknownField: MARKERS.targetName,
      damageMessageId: "should-not-stick-on-resolve",
      hitIndex: 1,
      applicationId: "should-not-stick-on-resolve"
    },
    actors: [{ uuid: MARKERS.targetUuid }],
    messages: [{ id: "msg-secret-1" }],
    captureBefore: () => ({ targetName: MARKERS.targetName, defense: 84729 }),
    captureAfter: () => ({ targetName: MARKERS.targetName, damage: 83941 }),
    work: async ({ recordReceipt }) => {
      await recordReceipt({
        stepId: "step-1",
        summary: `Defense ${MARKERS.defense} on ${MARKERS.targetName}`,
        data: { damage: 83941, targetUuid: MARKERS.targetUuid }
      });
      return { secretOutcome: MARKERS.evidence };
    }
  });
  assert.equal(res.status, OPERATION_STATES.COMPLETE);
  assert.deepEqual(res.result, { secretOutcome: MARKERS.evidence });

  const persisted = state.setting.entries["op-allowlist-1"];
  assert.ok(persisted);
  assert.equal("rollEvidence" in persisted, false);
  assert.equal("before" in persisted, false);
  assert.equal("after" in persisted, false);
  assert.equal("result" in persisted, false);
  assert.equal("reason" in persisted, false);
  assert.equal("actorUuids" in persisted, false);
  assert.equal("messageIds" in persisted, false);
  assert.equal("recoveryEvidence" in persisted, false);
  assert.equal("unknownField" in persisted, false);
  assert.equal("damageMessageId" in persisted, false);
  assert.equal("hitIndex" in persisted, false);
  assert.equal("applicationId" in persisted, false);
  assert.equal(persisted.hasBefore, true);
  assert.equal(persisted.hasAfter, true);
  assert.deepEqual(Object.keys(persisted.receipts[0]).sort(), ["at", "status", "stepId"]);
  assertNoMarkers(JSON.stringify(state.setting), "allowlist shared entry");

  // Memory store keeps full entries untouched.
  const memoryStore = createMemoryJournalStore();
  const memJournal = new OperationJournal({ store: memoryStore });
  await memJournal.execute({
    operationId: "op-mem-1",
    eventId: "evt-mem-1",
    kind: "resolve",
    rollEvidence: { total: 31 },
    captureBefore: () => ({ hp: 20 }),
    captureAfter: () => ({ hp: 10 }),
    work: async ({ recordReceipt }) => {
      await recordReceipt({ stepId: "step-1", summary: "Kept in memory", data: { dmg: 10 } });
      return { kept: true };
    }
  });
  const memEntry = memoryStore.snapshot().entries["op-mem-1"];
  assert.deepEqual(memEntry.rollEvidence, { total: 31 });
  assert.deepEqual(memEntry.before, { hp: 20 });
  assert.deepEqual(memEntry.after, { hp: 10 });
  assert.deepEqual(memEntry.result, { kept: true });
  assert.equal(memEntry.receipts[0].summary, "Kept in memory");
  assert.deepEqual(memEntry.receipts[0].data, { dmg: 10 });
});

test("#859: write relay payload and conflict responses are sanitized", async () => {
  const { world: leadWorld, state } = makeSharedWorld({
    userId: "gm-1",
    users: [
      { id: "gm-1", isGM: true, active: true },
      { id: "gm-2", isGM: true, active: true }
    ]
  });
  // Seed a legacy-like entry with private fields directly in backing store to verify conflict sanitization.
  state.setting.entries["op-conflict"] = {
    operationId: "op-conflict",
    revision: 3,
    eventId: "evt-conflict",
    kind: "resolve",
    writer: "gm-1",
    state: OPERATION_STATES.COMPLETE,
    dependencies: [],
    receipts: [{ stepId: "s1", status: "complete", summary: MARKERS.targetName, data: { defense: 27 }, at: 1 }],
    rollEvidence: { targetUuid: MARKERS.targetUuid },
    before: { hp: 19 },
    after: { hp: 0 },
    reason: MARKERS.reason,
    createdAt: 1,
    updatedAt: 1
  };
  state.setting.eventIndex["evt-conflict"] = "op-conflict";

  const capturedPayloads = [];
  const capturedReplies = [];
  const config = { queries: {} };
  registerOperationJournal(leadWorld, config);

  const leadProxy = {
    id: "gm-1",
    isGM: true,
    active: true,
    query: async (name, payload) => {
      capturedPayloads.push(structuredClone(payload));
      const reply = await config.queries[name](payload, { user: { id: "gm-2", isGM: true, active: true } });
      capturedReplies.push(structuredClone(reply));
      return reply;
    }
  };
  const secondUsers = Object.assign([leadProxy, { id: "gm-2", isGM: true, active: true }], {
    activeGM: leadProxy,
    get: id => (id === "gm-1" ? leadProxy : { id: "gm-2", isGM: true, active: true })
  });
  const secondWorld = {
    user: { id: "gm-2", isGM: true, active: true },
    users: secondUsers,
    settings: {
      settings: new Map([[`spycraft2.${OPERATION_JOURNAL_SETTING}`, {}]]),
      get: leadWorld.settings.get,
      set: leadWorld.settings.set
    }
  };

  await withGlobals({ CONFIG: config }, async () => {
    const nonLeadStore = createWorldJournalStore(secondWorld);
    const nonLeadJournal = new OperationJournal({
      store: nonLeadStore,
      world: () => secondWorld,
      clock: SAFE_CLOCK,
      requireLeadGC: false
    });
    const ok = await nonLeadJournal.execute({
      operationId: "op-relayed",
      eventId: "evt-relayed",
      kind: "resolve",
      rollEvidence: { targetUuid: MARKERS.targetUuid, defense: 47 },
      captureBefore: () => ({ targetName: MARKERS.targetName }),
      work: async ({ recordReceipt }) => {
        await recordReceipt({ stepId: "s", summary: MARKERS.reason, data: { damage: 39 } });
        return { secret: MARKERS.evidence };
      }
    });
    assert.equal(ok.status, OPERATION_STATES.COMPLETE);

    // Trigger conflict on op-conflict with stale expected revision.
    await assert.rejects(
      () =>
        nonLeadStore.write(
          {
            version: 1,
            seq: 1,
            touchSeq: 1,
            entries: {
              "op-conflict": {
                operationId: "op-conflict",
                revision: 2,
                eventId: "evt-conflict-2",
                kind: "resolve",
                state: OPERATION_STATES.CLAIMED,
                reason: MARKERS.reason
              }
            },
            eventIndex: { "evt-conflict-2": "op-conflict" }
          },
          { touched: { "op-conflict": 1 } }
        ),
      err => err.name === "JournalConflictError"
    );
  });

  assert.ok(capturedPayloads.length >= 2);
  assertNoMarkers(JSON.stringify(capturedPayloads), "outbound relay payloads");
  const conflictReply = capturedReplies.find(r => r?.conflict === true);
  assert.ok(conflictReply);
  assertNoMarkers(JSON.stringify(conflictReply), "relay conflict reply");
  assertNoMarkers(JSON.stringify(state.setting), "world setting after relay");
});

test("#859: serialized shared setting contains no private markers across resolve, defense, Burst roll/apply/Undo, and failures", async () => {
  const { world, state } = makeSharedWorld();
  const target = {
    id: "target-859",
    uuid: MARKERS.targetUuid,
    name: MARKERS.targetName,
    type: "npc",
    isOwner: true,
    statuses: new Set(),
    system: { vitality: 30, wounds: 12 },
    flags: { spycraft2: { damageApplications: {} } },
    update: async patch => {
      for (const [k, v] of Object.entries(patch)) {
        if (k.startsWith("flags.spycraft2.damageApplications.")) {
          const rest = k.slice("flags.spycraft2.damageApplications.".length);
          target.flags.spycraft2.damageApplications[rest] = structuredClone(v);
        }
      }
    }
  };
  world.actors.set(target.id, target);

  const attacker = {
    id: "atk-859",
    uuid: "Actor.atk-859",
    name: "Shooter",
    type: "agent",
    isOwner: true,
    system: { activeFeatNames: [] },
    confirmCheckOutcome: async message => {
      message.flags.spycraft2.successConfirmed = true;
    },
    rollDamage: async (_weapon, opts) => {
      const idx = opts.sourceAttack?.hitIndex ?? 1;
      const card = {
        id: `dmg-${idx}`,
        uuid: `ChatMessage.dmg-${idx}`,
        flags: {
          spycraft2: {
            checkKind: "damage",
            effectiveTotal: 39,
            sourceAttack: structuredClone(opts.sourceAttack)
          }
        }
      };
      world.messages.set(card.id, card);
      return card;
    }
  };

  const attackMsg = makeMockMessage("atk-msg-1", {
    checkKind: "attack",
    effectiveTotal: 53,
    rawTotal: 53,
    weaponProficiency: "handgun",
    attackContext: {
      operationId: "atk-op-859",
      revision: 1,
      targetActorUuid: MARKERS.targetUuid,
      fireAction: { action: "burst", volleys: 1, shots: 3, error: 2 }
    }
  });
  world.messages.set(attackMsg.id, attackMsg);

  registerRelay("markCard", {
    run: async ({ messageId, key, value }) => {
      const m = world.messages.get(messageId);
      m.flags.spycraft2[key] = structuredClone(value);
      return true;
    }
  });

  let randCounter = 0;
  await withGlobals(
    {
      game: world,
      CONFIG: { queries: {} },
      fromUuidSync: uuid => (uuid === target.uuid ? target : uuid === attackMsg.uuid ? attackMsg : null),
      foundry: {
        utils: {
          randomID: () => `rnd859_${++randCounter}`,
          escapeHTML
        }
      },
      ui: { notifications: { info: () => {}, warn: () => {}, error: () => {} } }
    },
    async () => {
      // 1. Defense submission (success + failure)
      await reportIncomingDefense(
        attackMsg,
        target,
        { total: 84729, cover: { grade: 2, defenseBonus: 4 } },
        { evidence: MARKERS.evidence }
      );
      assertNoMarkers(JSON.stringify(state.setting), "after defense submission");

      // 2. Attack resolution (normal)
      await settleAttackResolution(attackMsg, attacker, target, {
        total: 85319,
        defense: 84729,
        hit: true,
        hits: 2,
        targetUuid: MARKERS.targetUuid,
        targetName: MARKERS.targetName,
        cover: null
      });
      assertNoMarkers(JSON.stringify(state.setting), "after attack resolution");

      // 3. Burst roll batch + apply batch + per-hit Undo
      const sharedJournal = new OperationJournal({
        store: createWorldJournalStore(world),
        world: () => world,
        clock: SAFE_CLOCK,
        requireLeadGC: true
      });
      const weapon = { id: "wpn-1", name: "SMG", system: { traits: [], qualities: [] } };
      const rolled = await rollDamageBatch(attackMsg, attacker, weapon, {
        journal: sharedJournal,
        viewerIsGM: true
      });
      assert.equal(rolled.status, OPERATION_STATES.COMPLETE);
      assertNoMarkers(JSON.stringify(state.setting), "after Burst rollDamageBatch");

      const applied = await applyJournaledHitBatch(
        rolled.rolledCards.map((card, i) => ({
          card,
          hitIndex: i + 1,
          damage: 83941,
          damageMessageId: card.id,
          targetUuid: MARKERS.targetUuid
        })),
        {
          journal: sharedJournal,
          attackKey: "atk-op-859",
          target,
          applyHit: async entry => {
            const appKey = damageApplicationKey(entry.card.flags.spycraft2, entry.damageMessageId);
            target.flags.spycraft2.damageApplications[appKey] = {
              state: "complete",
              attempt: `app_${entry.hitIndex}`,
              messageId: entry.damageMessageId
            };
            return { applied: entry.damage, targetName: MARKERS.targetName };
          }
        }
      );
      assert.equal(applied.status, OPERATION_STATES.COMPLETE);
      assertNoMarkers(JSON.stringify(state.setting), "after Burst applyJournaledHitBatch");

      // 4. Undo by a second GC after simulated reload (fresh world object, empty localPrivateCache)
      const { world: gc2World } = makeSharedWorld({ userId: "gm-2", initial: state.setting });
      gc2World.settings.get = world.settings.get;
      gc2World.settings.set = world.settings.set;
      const gc2Journal = new OperationJournal({
        store: createWorldJournalStore(gc2World),
        world: () => gc2World,
        clock: SAFE_CLOCK,
        requireLeadGC: true
      });
      const restoredHits = [];
      const undone = await undoJournaledHitBatch(applied.batchOperationId, {
        journal: gc2Journal,
        restoreHit: async entry => {
          if (entry.kind === "burstAutofireApplyHit") restoredHits.push(entry.hitIndex);
          return true;
        }
      });
      assert.equal(undone.status, "undone");
      assert.deepEqual(restoredHits, [2, 1]);
      assertNoMarkers(JSON.stringify(state.setting), "after second-GC reload Undo");

      // 5. Failure / interruption with sensitive error message
      const failed = await sharedJournal.execute({
        operationId: "op-fail-859",
        eventId: "evt-fail-859",
        kind: "resolve",
        work: async () => {
          throw new Error(`${MARKERS.reason} on ${MARKERS.targetName} (${MARKERS.targetUuid}) Defense 84729`);
        }
      });
      assert.equal(failed.status, OPERATION_STATES.INTERRUPTED);
      assertNoMarkers(JSON.stringify(state.setting), "after interrupted error");
    }
  );
});

test("#859: correcting Defense after failed resolve/defense write succeeds via :attempt:N, while distinct review phases get distinct IDs", async () => {
  const { world, state } = makeSharedWorld();
  const target = {
    id: "t-retry",
    uuid: MARKERS.targetUuid,
    name: MARKERS.targetName,
    type: "npc",
    isOwner: true,
    statuses: new Set(),
    system: {}
  };
  const attackMsg = makeMockMessage("atk-retry-1", {
    checkKind: "attack",
    effectiveTotal: 25,
    rawTotal: 25,
    attackContext: { operationId: "atk-retry-op", revision: 1, targetActorUuid: target.uuid }
  });
  world.messages.set(attackMsg.id, attackMsg);

  let failConfirmOnce = true;
  const attacker = {
    id: "a-retry",
    uuid: "Actor.a-retry",
    name: "Agent",
    type: "agent",
    isOwner: true,
    system: {},
    confirmCheckOutcome: async (message, { succeeded } = {}) => {
      if (failConfirmOnce) {
        failConfirmOnce = false;
        throw new Error("Simulated write failure");
      }
      message.flags.spycraft2.successConfirmed = succeeded;
    }
  };

  let failMarkOnce = true;
  registerRelay("markCard", {
    run: async ({ messageId, key, value }) => {
      if (failMarkOnce) {
        failMarkOnce = false;
        throw new Refusal("Card update failed");
      }
      const m = world.messages.get(messageId);
      m.flags.spycraft2[key] = structuredClone(value);
      return true;
    }
  });

  let rand = 0;
  await withGlobals(
    {
      game: world,
      CONFIG: { queries: {} },
      fromUuidSync: uuid => (uuid === target.uuid ? target : null),
      foundry: { utils: { randomID: () => `r_${++rand}`, escapeHTML } },
      ui: { notifications: { info: () => {}, warn: () => {}, error: () => {} } }
    },
    async () => {
      // Defense: first fails (submissionSeq stays 0), second with corrected Defense succeeds via :attempt:2.
      const firstDef = await reportIncomingDefense(attackMsg, target, { total: 20, cover: { grade: 0 } });
      assert.equal(firstDef.cardStatusBad, true);
      assert.equal(attackMsg.flags.spycraft2.incomingDefense, undefined);

      const secondDef = await reportIncomingDefense(attackMsg, target, { total: 27, cover: { grade: 0 } });
      assert.equal(secondDef.cardStatusBad, undefined);
      assert.equal(attackMsg.flags.spycraft2.incomingDefense?.total, 27);
      assert.ok(state.setting.entries["atk-retry-op:defense:seq1:attempt:2"]);
      assert.equal(state.setting.entries["atk-retry-op:defense:seq1:attempt:2"].state, OPERATION_STATES.COMPLETE);

      // Resolve: first fails and rolls operationRevision back; second with corrected Defense succeeds via :attempt:2.
      await settleAttackResolution(attackMsg, attacker, target, {
        total: 25,
        defense: 20,
        hit: true,
        hits: 1,
        targetUuid: target.uuid
      });
      assert.equal(attackMsg.flags.spycraft2.operationRevision, undefined);

      await settleAttackResolution(attackMsg, attacker, target, {
        total: 25,
        defense: 27,
        hit: false,
        hits: 0,
        targetUuid: target.uuid
      });
      assert.equal(attackMsg.flags.spycraft2.operationRevision, 2);
      assert.equal(attackMsg.flags.spycraft2.attackResolution?.defense, 27);
      assert.ok(state.setting.entries["atk-retry-op:resolve:rev2:r0:attempt:2"]);
      assert.equal(state.setting.entries["atk-retry-op:resolve:rev2:r0:attempt:2"].state, OPERATION_STATES.COMPLETE);
      // Partial completed work blocks :attempt:N advancement so GC review is required.
      const partialEntries = {
        "atk-p:resolve:rev2:r0": {
          operationId: "atk-p:resolve:rev2:r0",
          state: OPERATION_STATES.INTERRUPTED,
          workCompleted: false,
          receipts: [{ stepId: "write-attack-resolution", status: "complete", at: 1 }]
        }
      };
      assert.equal(selectCardOperationId(partialEntries, "atk-p:resolve:rev2:r0"), "atk-p:resolve:rev2:r0");

      // Reopen produces a distinct opaque journal ID (`:r1` vs `:r0`) on settleAttackResolution.
      const reopenedMsg = makeMockMessage("atk-reopen-1", {
        checkKind: "attack",
        effectiveTotal: 25,
        rawTotal: 25,
        attackContext: { operationId: "atk-phase-op", revision: 1, targetActorUuid: target.uuid },
        npcDefenseReopenHistory: [{ reopenedAt: 1 }]
      });
      world.messages.set(reopenedMsg.id, reopenedMsg);
      await settleAttackResolution(reopenedMsg, attacker, target, {
        total: 25,
        defense: 84729,
        hit: false,
        hits: 0,
        targetUuid: target.uuid,
        cover: null
      });
      assert.ok(state.setting.entries["atk-phase-op:resolve:rev2:r1"]);
      assert.equal(state.setting.entries["atk-phase-op:resolve:rev2:r1"].state, OPERATION_STATES.COMPLETE);
      assertNoMarkers(JSON.stringify(state.setting), "after retry with corrected Defense");
    }
  );
});

test("#859: two GCs racing at the same revision/sequence result in one winner and one clear conflict", async () => {
  const { world: worldA, state } = makeSharedWorld({ userId: "gm-1" });
  const worldB = {
    ...worldA,
    user: { id: "gm-1", isGM: true, active: true },
    settings: {
      settings: new Map([[`spycraft2.${OPERATION_JOURNAL_SETTING}`, {}]]),
      get: worldA.settings.get,
      set: worldA.settings.set
    }
  };
  const jA = new OperationJournal({
    store: createWorldJournalStore(worldA),
    world: () => worldA,
    clock: SAFE_CLOCK,
    requireLeadGC: true
  });
  const jB = new OperationJournal({
    store: createWorldJournalStore(worldB),
    world: () => worldB,
    clock: SAFE_CLOCK,
    requireLeadGC: true
  });

  let releaseA;
  const holdA = new Promise(r => {
    releaseA = r;
  });

  const pA = jA.execute({
    operationId: "atk-race:resolve:rev2:r0",
    eventId: "atk-race:resolve:rev2:r0",
    kind: "resolve",
    work: async () => {
      await holdA;
      return true;
    }
  });
  const resB = await jB.execute({
    operationId: "atk-race:resolve:rev2:r0",
    eventId: "atk-race:resolve:rev2:r0",
    kind: "resolve",
    work: async () => true
  });
  releaseA();
  const resA = await pA;

  assert.equal(resA.status, OPERATION_STATES.COMPLETE);
  assert.equal(resB.status, "conflict");
  assert.ok(resB.reason);
  assertNoMarkers(JSON.stringify(state.setting), "after two-GC race");
});

test("#859: same damage card on two targets, undo one, re-apply, and refuse when applicationId is missing", async () => {
  const { world, state } = makeSharedWorld();
  const journal = new OperationJournal({
    store: createWorldJournalStore(world),
    world: () => world,
    clock: SAFE_CLOCK,
    requireLeadGC: true
  });

  const makeTarget = (id, uuid) => ({
    id,
    uuid,
    flags: { spycraft2: { damageApplications: {} } }
  });
  const targetA = makeTarget("tA", "Actor.TARGET_A_SECRET");
  const targetB = makeTarget("tB", "Actor.TARGET_B_SECRET");
  const card = makeMockMessage("dmg-shared-1", { checkKind: "damage", effectiveTotal: 39 });
  const appKey = damageApplicationKey(card.flags.spycraft2, card.id);

  let seq = 0;
  const applyFor = target =>
    applyJournaledHitBatch([{ card, hitIndex: 1, damage: 39, damageMessageId: card.id, targetUuid: target.uuid }], {
      journal,
      attackKey: "atk-two-targets",
      target,
      applyHit: async () => {
        const attempt = `app_${++seq}`;
        target.flags.spycraft2.damageApplications[appKey] = {
          state: "complete",
          attempt,
          messageId: card.id
        };
        return { ok: true };
      }
    });

  const resA = await applyFor(targetA);
  const resB = await applyFor(targetB);
  assert.equal(resA.status, OPERATION_STATES.COMPLETE);
  assert.equal(resB.status, OPERATION_STATES.COMPLETE);

  const opA = resA.perHitOperations[0].operationId;
  const opB = resB.perHitOperations[0].operationId;
  assert.notEqual(opA, opB);
  assert.equal(state.setting.entries[opA].applicationId, "app_1");
  assert.equal(state.setting.entries[opB].applicationId, "app_2");
  assertNoMarkers(JSON.stringify(state.setting), "two-target apply", [targetA.uuid, targetB.uuid]);

  // Undo Target B outside batch (mark receipt undone), then re-apply to Target B: Target A must stay complete.
  targetB.flags.spycraft2.damageApplications[appKey].state = "undone";
  const resB2 = await applyFor(targetB);
  assert.equal(resB2.status, OPERATION_STATES.COMPLETE);
  assert.equal(state.setting.entries[opA].state, OPERATION_STATES.COMPLETE);
  assert.equal(state.setting.entries[opB].state, OPERATION_STATES.UNDONE);
  const opB2 = resB2.perHitOperations[0].operationId;
  assert.equal(state.setting.entries[opB2].state, OPERATION_STATES.COMPLETE);
  assert.equal(state.setting.entries[opB2].applicationId, "app_3");

  // Cancelled apply on Target A (declined, no applicationId) must NOT block Undo/re-apply on Target B.
  const cancelledA = await applyJournaledHitBatch(
    [{ card, hitIndex: 2, damage: 39, damageMessageId: card.id, targetUuid: targetA.uuid }],
    {
      journal,
      attackKey: "atk-cancel-other",
      target: targetA,
      applyHit: async () => null
    }
  );
  assert.equal(cancelledA.status, OPERATION_STATES.DECLINED);
  const cancelledOp = state.setting.entries[cancelledA.perHitOperations[0].operationId];
  assert.equal(cancelledOp.state, OPERATION_STATES.DECLINED);
  assert.equal(cancelledOp.applicationId, undefined);
  // Target B can still reconcile/re-apply cleanly despite Target A's declined entry for the same card.
  targetB.flags.spycraft2.damageApplications[appKey].state = "undone";
  const resB3 = await applyFor(targetB);
  assert.equal(resB3.status, OPERATION_STATES.COMPLETE);

  // Missing applicationId on an otherwise matching COMPLETE entry refuses for GC review.
  const opB3 = resB3.perHitOperations[0].operationId;
  delete state.setting.entries[opB3].applicationId;
  targetB.flags.spycraft2.damageApplications[appKey].state = "undone";
  await assert.rejects(
    () => applyFor(targetB),
    err => err instanceof Refusal
  );
});

test("#859: post-reload Undo/reconciliation on a shared entry that captured before/after refuses for GC review instead of skipping checks", async () => {
  const { world: w1, state } = makeSharedWorld({ userId: "gm-1" });
  const j1 = new OperationJournal({ store: createWorldJournalStore(w1), world: () => w1, requireLeadGC: true });

  await j1.execute({
    operationId: "op-with-state",
    eventId: "evt-with-state",
    kind: "operation",
    captureBefore: () => ({ hp: 20 }),
    captureAfter: () => ({ hp: 10 }),
    work: async () => true
  });

  // Simulated reload / second GC has no localPrivateCache.
  const { world: w2 } = makeSharedWorld({ userId: "gm-1", initial: state.setting });
  w2.settings.get = w1.settings.get;
  w2.settings.set = w1.settings.set;
  const j2 = new OperationJournal({ store: createWorldJournalStore(w2), world: () => w2, requireLeadGC: true });

  let restoreCalled = false;
  const undoRes = await j2.undo("op-with-state", {
    readCurrentState: () => ({ hp: 10 }),
    applyRestore: async () => {
      restoreCalled = true;
    }
  });
  assert.equal(undoRes.status, OPERATION_STATES.NEEDS_REVIEW);
  assert.equal(restoreCalled, false);
  // Entry state remains complete (unchanged) so it can be reviewed.
  assert.equal(state.setting.entries["op-with-state"].state, OPERATION_STATES.COMPLETE);
});

test("#859: lead-GC failover reconciles cleanly without leaking private data", async () => {
  let now = 10_000;
  const { world: w1, state } = makeSharedWorld({
    userId: "gm-1",
    users: [
      { id: "gm-1", isGM: true, active: true },
      { id: "gm-2", isGM: true, active: true }
    ]
  });
  // Seed an interrupted entry owned by gm-1 whose lease expired when gm-1 left.
  state.setting.entries["op-failover"] = {
    operationId: "op-failover",
    revision: 2,
    eventId: "evt-failover",
    claimToken: "claim-old",
    claimOwner: "client-gm1",
    leaseExpiresAt: 5_000,
    parentId: null,
    kind: "resolve",
    writer: "gm-1",
    state: OPERATION_STATES.APPLYING,
    dependencies: [],
    receipts: [{ stepId: "write-attack-resolution", status: "complete", at: 4_000 }],
    workStarted: true,
    workCompleted: false,
    commitOrder: null,
    journalOrder: 1,
    createdAt: 4_000,
    updatedAt: 4_000
  };
  state.setting.eventIndex["evt-failover"] = "op-failover";

  // gm-1 leaves; gm-2 becomes lead GC.
  const { world: w2 } = makeSharedWorld({
    userId: "gm-2",
    users: [
      { id: "gm-1", isGM: true, active: false },
      { id: "gm-2", isGM: true, active: true }
    ]
  });
  w2.settings.get = w1.settings.get;
  w2.settings.set = w1.settings.set;

  const j2 = new OperationJournal({
    store: createWorldJournalStore(w2),
    world: () => w2,
    clock: () => now,
    requireLeadGC: true
  });
  const outcomes = await j2.reconcileInterrupted({
    verify: async () => ({ status: "complete" })
  });
  assert.equal(outcomes.length, 1);
  assert.equal(outcomes[0].status, "reconciled-complete");
  assert.equal(state.setting.entries["op-failover"].state, OPERATION_STATES.COMPLETE);
  assertNoMarkers(JSON.stringify(state.setting), "after lead-GC failover");
});

test("#859: old-world migration removes finished legacy resolve/defense, re-keys unfinished ones, fills Burst applicationId, and is idempotent", async () => {
  const legacyFinishedResolveId = `atk1:resolve:rev2:0:31:${MARKERS.targetUuid}:27:2:open:`;
  const legacyFinishedDefenseId = `ChatMessage.m1:defense:${MARKERS.targetUuid}:seq1:${MARKERS.evidence}:27:2:4`;
  const legacyUnfinishedResolveId = `atk2:resolve:rev2:0:31:${MARKERS.targetUuid}:27:0:open:`;
  const legacyUnfinishedDefenseId = `ChatMessage.m2:defense:${MARKERS.targetUuid}:seq1:${MARKERS.evidence}:27:0:0`;

  const oldWorldData = {
    version: 1,
    seq: 4,
    touchSeq: 6,
    entries: {
      [legacyFinishedResolveId]: {
        operationId: legacyFinishedResolveId,
        revision: 3,
        eventId: legacyFinishedResolveId,
        kind: "resolve",
        writer: "gm-1",
        state: OPERATION_STATES.COMPLETE,
        dependencies: [],
        rollEvidence: 31,
        before: { targetName: MARKERS.targetName },
        after: { defense: 27 },
        receipts: [{ stepId: "write-attack-resolution", status: "complete", summary: MARKERS.targetName, at: 1 }],
        reason: MARKERS.reason,
        createdAt: 1,
        updatedAt: 2
      },
      [legacyFinishedDefenseId]: {
        operationId: legacyFinishedDefenseId,
        revision: 2,
        eventId: legacyFinishedDefenseId,
        kind: "defense",
        writer: "gm-1",
        state: OPERATION_STATES.COMPLETE,
        dependencies: [],
        rollEvidence: MARKERS.evidence,
        receipts: [{ stepId: "send-defense", status: "complete", summary: "Defense 27 sent", at: 2 }],
        createdAt: 2,
        updatedAt: 2
      },
      [legacyUnfinishedResolveId]: {
        operationId: legacyUnfinishedResolveId,
        revision: 2,
        eventId: legacyUnfinishedResolveId,
        kind: "resolve",
        writer: "gm-1",
        state: OPERATION_STATES.APPLYING,
        dependencies: [],
        rollEvidence: 31,
        before: { targetName: MARKERS.targetName },
        receipts: [{ stepId: "write-attack-resolution", status: "complete", summary: "Attack settled", at: 3 }],
        createdAt: 3,
        updatedAt: 3
      },
      "child-of-unfinished": {
        operationId: "child-of-unfinished",
        revision: 1,
        eventId: "evt-child-unfinished",
        parentId: legacyUnfinishedResolveId,
        dependencies: [legacyUnfinishedResolveId, legacyFinishedResolveId],
        kind: "operation",
        writer: "gm-1",
        state: OPERATION_STATES.PENDING,
        receipts: [],
        createdAt: 4,
        updatedAt: 4
      },
      [legacyUnfinishedDefenseId]: {
        operationId: legacyUnfinishedDefenseId,
        revision: 2,
        eventId: legacyUnfinishedDefenseId,
        kind: "defense",
        writer: "gm-1",
        state: OPERATION_STATES.INTERRUPTED,
        dependencies: [],
        rollEvidence: MARKERS.evidence,
        receipts: [],
        reason: MARKERS.reason,
        createdAt: 4,
        updatedAt: 4
      },
      "atk3:fireBatch:apply:hit:1": {
        operationId: "atk3:fireBatch:apply:hit:1",
        revision: 3,
        eventId: "atk3:fireBatch:apply:hit:1",
        kind: "burstAutofireApplyHit",
        writer: "gm-1",
        state: OPERATION_STATES.COMPLETE,
        dependencies: [],
        rollEvidence: {
          hitIndex: 1,
          damage: 19,
          damageMessageId: "dmg-old-1",
          targetUuid: MARKERS.targetUuid
        },
        receipts: [
          { stepId: "apply-hit-1", status: "complete", summary: "Applied hit 1", data: { hitIndex: 1 }, at: 5 }
        ],
        createdAt: 5,
        updatedAt: 5
      }
    },
    eventIndex: {
      [legacyFinishedResolveId]: legacyFinishedResolveId,
      [legacyFinishedDefenseId]: legacyFinishedDefenseId,
      [legacyUnfinishedResolveId]: legacyUnfinishedResolveId,
      "evt-child-unfinished": "child-of-unfinished",
      [legacyUnfinishedDefenseId]: legacyUnfinishedDefenseId,
      "atk3:fireBatch:apply:hit:1": "atk3:fireBatch:apply:hit:1"
    }
  };

  const { world, state } = makeSharedWorld({ initial: oldWorldData });
  const targetActor = {
    id: "SECRET_TARGET_UUID_859",
    uuid: MARKERS.targetUuid,
    flags: {
      spycraft2: {
        damageApplications: {
          "dmg-old-1": { state: "complete", attempt: "opaque_old_app_1", messageId: "dmg-old-1" }
        }
      }
    }
  };
  world.actors.set(targetActor.id, targetActor);

  let rand = 0;
  await withGlobals(
    {
      fromUuidSync: uuid => (uuid === MARKERS.targetUuid ? targetActor : null),
      foundry: { utils: { randomID: () => `mig_${++rand}` } }
    },
    async () => {
      const first = await migrateOperationJournal(world);
      assert.equal(first.migrated, true);

      // Finished legacy resolve/defense removed along with their eventIndex rows.
      assert.equal(state.setting.entries[legacyFinishedResolveId], undefined);
      assert.equal(state.setting.entries[legacyFinishedDefenseId], undefined);
      assert.equal(state.setting.eventIndex[legacyFinishedResolveId], undefined);
      assert.equal(state.setting.eventIndex[legacyFinishedDefenseId], undefined);

      // Unfinished legacy resolve/defense re-keyed, marked needsReview, and child references updated.
      assert.equal(state.setting.entries[legacyUnfinishedResolveId], undefined);
      assert.equal(state.setting.entries[legacyUnfinishedDefenseId], undefined);
      const child = state.setting.entries["child-of-unfinished"];
      assert.ok(child.parentId && child.parentId.startsWith("legacy-"));
      assert.deepEqual(child.dependencies, [child.parentId]);
      assert.equal(state.setting.entries[child.parentId].state, OPERATION_STATES.NEEDS_REVIEW);

      const legacyDefEntries = Object.values(state.setting.entries).filter(e => e.kind === "defense");
      assert.equal(legacyDefEntries.length, 1);
      assert.ok(legacyDefEntries[0].operationId.startsWith("legacy-"));
      assert.equal(legacyDefEntries[0].state, OPERATION_STATES.NEEDS_REVIEW);

      // Old Burst apply hit has opaque applicationId filled from target receipt and rollEvidence stripped.
      const burstHit = state.setting.entries["atk3:fireBatch:apply:hit:1"];
      assert.equal(burstHit.damageMessageId, "dmg-old-1");
      assert.equal(burstHit.hitIndex, 1);
      assert.equal(burstHit.applicationId, "opaque_old_app_1");
      assert.equal("rollEvidence" in burstHit, false);

      // Zero markers anywhere in serialized setting (keys included).
      assertNoMarkers(JSON.stringify(state.setting), "after old-world migration");

      // Second pass is a strict no-op (idempotent).
      const snapshotAfterFirst = structuredClone(state.setting);
      const second = await migrateOperationJournal(world);
      assert.equal(second.migrated, false);
      assert.deepEqual(state.setting, snapshotAfterFirst);
    }
  );
});

test("#859: sanitizeSharedEntry rejects unknown fields and strips nested receipt summary/data", () => {
  const cleaned = sanitizeSharedEntry({
    operationId: "op-1",
    revision: 1,
    eventId: "evt-1",
    kind: "resolve",
    state: OPERATION_STATES.COMPLETE,
    writer: "gm-1",
    dependencies: ["dep-1"],
    receipts: [{ stepId: "s1", status: "complete", summary: "Defense 27", data: { secret: true }, at: 100 }],
    undoReceipts: [{ stepId: "u1", status: "complete", summary: "Undo 27", data: { hp: 10 }, at: 200 }],
    rollEvidence: { secret: 1 },
    before: { hp: 20 },
    after: { hp: 10 },
    result: { hit: true },
    reason: "Private error",
    actorUuids: ["Actor.secret"],
    messageIds: ["msg-secret"],
    recoveryEvidence: { before: {} },
    customSurpriseField: "leak"
  });
  assert.deepEqual(cleaned.receipts, [{ stepId: "s1", status: "complete", at: 100 }]);
  assert.deepEqual(cleaned.undoReceipts, [{ stepId: "u1", status: "complete", at: 200 }]);
  assert.equal("customSurpriseField" in cleaned, false);
  assert.equal("rollEvidence" in cleaned, false);
  assert.equal("reason" in cleaned, false);
  assert.equal("recoveryEvidence" in cleaned, false);
});

function makeReadyNativeWorld({ actors = [], initial = null } = {}) {
  const state = {
    setting: initial ? structuredClone(initial) : { version: 1, seq: 0, touchSeq: 0, entries: {}, eventIndex: {} },
    writes: 0,
    locks: 0
  };
  const actorMap = new Map(actors.map(a => [a.id, a]));
  const actorsCollection = Object.assign([...actors], {
    get: id => actorMap.get(id) ?? null,
    filter: fn => [...actors].filter(fn)
  });
  const gm = { id: "gm-1", isGM: true, active: true };
  const world = {
    ready: true,
    user: gm,
    users: Object.assign([gm], { activeGM: gm, get: id => (id === gm.id ? gm : null) }),
    actors: actorsCollection,
    messages: new Map(),
    spycraft2: {
      resourceLocks: { native: true }
    },
    settings: {
      settings: new Map([
        [`spycraft2.${OPERATION_JOURNAL_SETTING}`, {}],
        ["spycraft2.gcActionDice", {}]
      ]),
      get: (_ns, key) => {
        if (key === OPERATION_JOURNAL_SETTING) return structuredClone(state.setting);
        if (key === "gcActionDice") return {};
        return undefined;
      },
      set: async (_ns, key, value) => {
        if (key === OPERATION_JOURNAL_SETTING) {
          state.writes += 1;
          state.setting = structuredClone(value);
        }
      }
    }
  };
  return { world, state };
}

test("#877: empty world with fresh journal migrates cleanly without taking lock or logging error, while tracked GC ops still refuse", async () => {
  const { world, state } = makeReadyNativeWorld({ actors: [] });
  const errors = [];
  const origError = console.error;
  const origWarn = console.warn;
  console.error = (...args) => errors.push(args.join(" "));
  console.warn = (...args) => errors.push(args.join(" "));
  try {
    await withGlobals({ game: world }, async () => {
      const res = await migrateOperationJournal(world);
      assert.deepEqual(res, { migrated: false });
      assert.equal(state.writes, 0);
      assert.deepEqual(errors, []);

      // Tracked GC operations in an empty world still refuse with the same actionable message.
      const journal = new OperationJournal({
        store: createWorldJournalStore(world),
        world: () => world,
        requireLeadGC: true
      });
      await assert.rejects(
        () => journal.execute({ operationId: "op-empty-877", eventId: "evt-empty-877", work: async () => true }),
        err => err instanceof Refusal && /Create a character before running tracked GC operations/i.test(err.message)
      );
    });
  } finally {
    console.error = origError;
    console.warn = origWarn;
  }
});

test("#877: clean journal skips lock and write; dirty journal takes lock, re-reads inside it, and refuses without writing when no bookkeeping actor exists", async () => {
  // 1. Clean journal with entries: neither lock nor write is invoked.
  const cleanData = {
    version: 1,
    seq: 1,
    touchSeq: 1,
    entries: {
      "atk-clean:resolve:rev2:r0": {
        operationId: "atk-clean:resolve:rev2:r0",
        revision: 2,
        eventId: "atk-clean:resolve:rev2:r0",
        kind: "resolve",
        writer: "gm-1",
        state: OPERATION_STATES.COMPLETE,
        dependencies: [],
        receipts: [{ stepId: "write-attack-resolution", status: "complete", at: 100 }],
        workStarted: true,
        workCompleted: true,
        commitOrder: 1,
        journalOrder: 1,
        createdAt: 100,
        updatedAt: 100
      }
    },
    eventIndex: { "atk-clean:resolve:rev2:r0": "atk-clean:resolve:rev2:r0" }
  };
  const { world: cleanWorld, state: cleanState } = makeReadyNativeWorld({ initial: cleanData });
  cleanWorld.spycraft2.journalLock = async fn => {
    cleanState.locks += 1;
    return fn();
  };
  const cleanRes = await migrateOperationJournal(cleanWorld);
  assert.deepEqual(cleanRes, { migrated: false });
  assert.equal(cleanState.locks, 0);
  assert.equal(cleanState.writes, 0);

  // 2. Dirty journal WITH a lock: takes lock, re-reads inside lock, cleans once, second run takes no lock.
  const legacyId = `atk-dirty:resolve:rev2:0:31:${MARKERS.targetUuid}:27:0:open:`;
  const dirtyData = {
    version: 1,
    seq: 1,
    touchSeq: 1,
    entries: {
      [legacyId]: {
        operationId: legacyId,
        revision: 2,
        eventId: legacyId,
        kind: "resolve",
        writer: "gm-1",
        state: OPERATION_STATES.COMPLETE,
        dependencies: [],
        rollEvidence: 31,
        receipts: [],
        createdAt: 100,
        updatedAt: 100
      }
    },
    eventIndex: { [legacyId]: legacyId }
  };
  const { world: dirtyWorld, state: dirtyState } = makeReadyNativeWorld({ initial: dirtyData });
  let readsInsideLock = 0;
  let inLock = false;
  const origGet = dirtyWorld.settings.get;
  dirtyWorld.settings.get = (ns, key) => {
    if (inLock && key === OPERATION_JOURNAL_SETTING) readsInsideLock += 1;
    return origGet(ns, key);
  };
  dirtyWorld.spycraft2.journalLock = async fn => {
    dirtyState.locks += 1;
    inLock = true;
    try {
      return await fn();
    } finally {
      inLock = false;
    }
  };
  const firstClean = await migrateOperationJournal(dirtyWorld);
  assert.equal(firstClean.migrated, true);
  assert.equal(dirtyState.locks, 1);
  assert.equal(readsInsideLock, 1, "must re-read inside the lock");
  assert.equal(dirtyState.writes, 1);
  assert.equal(dirtyState.setting.entries[legacyId], undefined);

  const secondClean = await migrateOperationJournal(dirtyWorld);
  assert.equal(secondClean.migrated, false);
  assert.equal(dirtyState.locks, 1, "second run takes no lock");
  assert.equal(dirtyState.writes, 1, "second run does not write");

  // 3. Dirty journal with NO usable bookkeeping actor: refuses without writing, leaves journal intact,
  //    and retries cleanly once a lock/actor becomes available.
  const { world: noActorDirty, state: noActorState } = makeReadyNativeWorld({ actors: [], initial: dirtyData });
  await withGlobals({ game: noActorDirty }, async () => {
    await assert.rejects(
      () => migrateOperationJournal(noActorDirty),
      err => err instanceof Refusal && /Create a character before running tracked GC operations/i.test(err.message)
    );
    assert.equal(noActorState.writes, 0);
    assert.ok(noActorState.setting.entries[legacyId], "journal must remain unchanged when lock is unavailable");

    // Once a bookkeeping lock is available on a later load, migration succeeds.
    noActorDirty.spycraft2.journalLock = async fn => {
      noActorState.locks += 1;
      return fn();
    };
    const retryRes = await migrateOperationJournal(noActorDirty);
    assert.equal(retryRes.migrated, true);
    assert.equal(noActorState.locks, 1);
    assert.equal(noActorState.writes, 1);
    assert.equal(noActorState.setting.entries[legacyId], undefined);
  });
});

test("#886: assertNoMarkers still catches deliberate leaks including numbers embedded in strings and keys", () => {
  assert.throws(
    () => assertNoMarkers(JSON.stringify({ total: Number(MARKERS.attackTotal) }), "numeric value leak"),
    new RegExp(`must not contain "${MARKERS.attackTotal}"`)
  );
  assert.throws(
    () => assertNoMarkers(JSON.stringify({ summary: `Defense ${MARKERS.defense} sent` }), "number in string leak"),
    new RegExp(`must not contain "${MARKERS.defense}"`)
  );
  assert.throws(
    () => assertNoMarkers(JSON.stringify({ [`op:${MARKERS.damage}`]: true }), "number in key leak"),
    new RegExp(`must not contain "${MARKERS.damage}"`)
  );
  assert.throws(
    () => assertNoMarkers(JSON.stringify({ [`op:${MARKERS.targetUuid}`]: true }), "uuid in key leak"),
    new RegExp(`must not contain "${MARKERS.targetUuid.replace(".", "\\.")}"`)
  );
});

function oldJournalRow(operationId, fields = {}) {
  return {
    version: 1,
    seq: 0,
    touchSeq: 0,
    entries: {
      [operationId]: {
        operationId,
        eventId: operationId,
        kind: "resolve",
        revision: 2,
        state: "applying",
        reason: MARKERS.reason,
        ...fields
      }
    },
    eventIndex: { [operationId]: operationId }
  };
}

test("#874: routine writes preserve active IDs, leases and event lookups", async () => {
  const { world } = makeSharedWorld();
  const store = createWorldJournalStore(world);
  const id = "attack:resolve:future";
  for (const state of ["claimed", "applying", "undoing"]) {
    const data = oldJournalRow(id, { state, claimToken: "token", leaseExpiresAt: 999 });
    const saved = await store.write(data);
    assert.equal(saved.eventIndex[id], id);
    assert.deepEqual(saved.entries[id], sanitizeSharedEntry(data.entries[id]));
  }
});

test("#874: player overlays strip private fields without migrating legacy IDs", async () => {
  const { world } = makeSharedWorld({ isGM: false, userId: "player" });
  const store = createWorldJournalStore(world);
  const id = "attack:resolve:old";
  const saved = await store.write(oldJournalRow(id, { state: "interrupted" }));
  assert.equal(saved.eventIndex[id], id);
  assert.equal(saved.entries[id].reason, undefined);
  assert.equal((await store.read()).entries[id].state, "interrupted");
});

test("#874: an unmatched legacy hit allows another target's Undo and explicit GC resolution", async () => {
  const card = makeMockMessage("oldcard", { checkKind: "damage" });
  const initial = oldJournalRow("old", {
    kind: "burstAutofireApplyHit",
    state: "complete",
    rollEvidence: { damageMessageId: card.id, targetUuid: "Actor.missing", hitIndex: 1 },
    workCompleted: true
  });
  const { world, state } = makeSharedWorld({ initial });
  await migrateOperationJournal(world);
  const journal = new OperationJournal({ store: createWorldJournalStore(world), world: () => world });
  const key = damageApplicationKey(card.flags.spycraft2, card.id);
  const target = {
    uuid: "Actor.other",
    flags: { spycraft2: { damageApplications: { [key]: { state: "undone", messageId: card.id, attempt: "other" } } } }
  };
  const result = await applyJournaledHitBatch([{ card, targetUuid: target.uuid }], {
    journal,
    target,
    attackKey: "another",
    applyHit: async () => {
      target.flags.spycraft2.damageApplications[key] = { state: "complete", attempt: "new", messageId: card.id };
      return true;
    }
  });
  assert.equal(result.status, "complete");
  const old = state.setting.entries.old;
  assert.equal(old.state, "needsReview");
  assert.equal(old.applicationId, undefined);
  assert.equal(old.rollEvidence, undefined);
  assert.equal((await journal.resolveUnmatchedHit(old.operationId, old.revision + 1)).status, "stale");
  world.user.isGM = false;
  assert.equal((await journal.resolveUnmatchedHit(old.operationId, old.revision)).status, "refused");
  world.user.isGM = true;
  assert.equal((await journal.resolveUnmatchedHit(old.operationId, old.revision)).status, "ok");
  assert.equal(state.setting.entries.old.state, "undone");
});

test("#874: only completed damage receipts supply Burst Undo IDs, including during migration", async () => {
  const card = makeMockMessage("damage", { checkKind: "damage" });
  const key = damageApplicationKey(card.flags.spycraft2, card.id);
  const target = {
    uuid: "Actor.other",
    flags: {
      spycraft2: { damageApplications: { [key]: { state: "pending", messageId: card.id, attempt: "pending" } } }
    }
  };
  const initial = oldJournalRow("old", {
    kind: "burstAutofireApplyHit",
    state: "complete",
    rollEvidence: { damageMessageId: card.id, targetUuid: target.uuid, hitIndex: 1 }
  });
  const { world, state } = makeSharedWorld({ initial });
  world.actors.set("other", target);
  world.messages.set(card.id, card);
  await migrateOperationJournal(world);
  const journal = new OperationJournal({ store: createWorldJournalStore(world), world: () => world });
  const result = await applyJournaledHitBatch([{ card, targetUuid: target.uuid, applicationId: "unverified" }], {
    journal,
    target,
    attackKey: "another",
    applyHit: async () => true
  });
  assert.equal(state.setting.entries[result.perHitOperations[0].operationId].applicationId, undefined);
  assert.equal(state.setting.entries.old.applicationId, undefined);
});

test("#874: a thrown state read during cascade Undo reports already restored operations", async () => {
  const journal = new OperationJournal({ store: createMemoryJournalStore() });
  for (const id of ["parent", "child"]) {
    await journal.execute({
      operationId: id,
      eventId: id,
      kind: "damage",
      parentId: id === "child" ? "parent" : null,
      captureAfter: () => 1,
      work: async () => true
    });
  }
  const result = await journal.undo("parent", {
    cascade: true,
    applyRestore: async () => true,
    readCurrentState: entry => {
      if (entry.operationId === "parent") throw new Error("state unavailable");
      return 1;
    }
  });
  assert.equal(result.status, "needsReview");
  assert.equal(result.operationId, "parent");
  assert.deepEqual(
    result.undone.map(e => e.operationId),
    ["child"]
  );
  assert.match(result.reason, /state unavailable/);
});

test("#874: after reload, partial Undo identifies the restored child when parent state is unavailable", async () => {
  const { world } = makeSharedWorld();
  const makeJournal = () => new OperationJournal({ store: createWorldJournalStore(world), world: () => world });
  const first = makeJournal();
  await first.execute({
    operationId: "root",
    eventId: "root",
    kind: "damage",
    captureBefore: () => 1,
    work: async () => true
  });
  await first.execute({ operationId: "hit", eventId: "hit", parentId: "root", kind: "damage", work: async () => true });
  const reload = makeSharedWorld({ initial: await first.readAll() }).world;
  const result = await new OperationJournal({ store: createWorldJournalStore(reload), world: () => reload }).undo(
    "root",
    { cascade: true, applyRestore: async () => true }
  );
  assert.equal(result.status, "needsReview");
  assert.equal(result.partial, true);
  assert.deepEqual(result.undoneOperationIds, ["hit"]);
  assert.equal(result.operationId, "root");
});
