import test from "node:test";
import assert from "node:assert/strict";
import { Worker } from "node:worker_threads";

import { OPERATION_STATES } from "../module/services/operation-journal.mjs";
import { coverInterceptionBasis, coverInterceptionPlan } from "../module/rules/cover-interception.mjs";

const WORKER_URL = new URL("./lib/two-client-worker.mjs", import.meta.url);

class SharedWorldHost {
  constructor() {
    this.now = 200_000;
    this.setting = { version: 1, seq: 0, touchSeq: 0, entries: {}, eventIndex: {} };
    this.users = [
      { id: "gm-1", isGM: true, active: true },
      { id: "gm-2", isGM: true, active: true }
    ];
    this.messages = new Map();
    this.actors = new Map();
    this.stats = {
      messageUpdates: 0,
      confirmCalls: 0,
      flatFootedClears: 0,
      settingWrites: 0
    };
    this.hooks = {
      onMessageUpdate: null,
      onConfirm: null,
      onSettingSet: null
    };
    this.workers = [];
  }

  addActor({ uuid, name = "Actor", type = "npc", statuses = [] }) {
    this.actors.set(uuid, {
      id: uuid.split(".")[1] || uuid,
      uuid,
      name,
      type,
      statuses: [...statuses],
      system: { activeFeatNames: [] }
    });
  }

  addMessage(id, spycraft2Flags) {
    this.messages.set(id, {
      id,
      uuid: `ChatMessage.${id}`,
      flavor: "Attack",
      flags: { spycraft2: structuredClone(spycraft2Flags) }
    });
  }

  applyPatch(id, patch) {
    const msg = this.messages.get(id);
    if (!msg) throw new Error(`Missing message ${id}`);
    for (const [k, v] of Object.entries(patch)) {
      if (k.startsWith("flags.spycraft2.-=")) {
        const prop = k.slice("flags.spycraft2.-=".length);
        delete msg.flags.spycraft2[prop];
      } else if (k.startsWith("flags.spycraft2.")) {
        const prop = k.slice("flags.spycraft2.".length);
        if (prop.includes(".-=")) continue;
        const parts = prop.split(".");
        let cursor = msg.flags.spycraft2;
        for (let i = 0; i < parts.length - 1; i++) {
          if (!cursor[parts[i]] || typeof cursor[parts[i]] !== "object") cursor[parts[i]] = {};
          cursor = cursor[parts[i]];
        }
        cursor[parts[parts.length - 1]] = structuredClone(v);
      }
    }
    return msg;
  }

  async spawnClient(userId) {
    const worker = new Worker(WORKER_URL, { workerData: { userId } });
    this.workers.push(worker);
    let nextCmdId = 1;
    const pendingCmds = new Map();

    await new Promise((resolve, reject) => {
      const onError = err => reject(err);
      worker.once("error", onError);
      worker.on("message", async msg => {
        if (msg?.type === "ready") {
          worker.off("error", onError);
          resolve();
          return;
        }
        if (msg?.type === "cmd-res") {
          const waiter = pendingCmds.get(msg.id);
          if (!waiter) return;
          pendingCmds.delete(msg.id);
          if (msg.error) waiter.reject(new Error(msg.error));
          else waiter.resolve(msg);
          return;
        }
        if (msg?.type === "rpc-req") {
          try {
            const result = await this.handleRpc(userId, msg.op, msg.payload);
            worker.postMessage({ type: "rpc-res", id: msg.id, result });
          } catch (error) {
            worker.postMessage({ type: "rpc-res", id: msg.id, error: error?.message ?? String(error) });
          }
        }
      });
    });

    return {
      userId,
      call: (cmd, args = {}) =>
        new Promise((resolve, reject) => {
          const id = nextCmdId++;
          pendingCmds.set(id, { resolve, reject });
          worker.postMessage({ type: "cmd", id, cmd, args });
        }),
      terminate: () => worker.terminate()
    };
  }

  async handleRpc(userId, op, payload) {
    if (op === "sync") {
      return {
        now: this.now,
        setting: structuredClone(this.setting),
        users: structuredClone(this.users),
        messages: Object.fromEntries([...this.messages.entries()].map(([k, v]) => [k, structuredClone(v)])),
        actors: Object.fromEntries([...this.actors.entries()].map(([k, v]) => [k, structuredClone(v)]))
      };
    }
    if (op === "setting.set") {
      this.stats.settingWrites += 1;
      if (typeof this.hooks.onSettingSet === "function") {
        await this.hooks.onSettingSet({ userId, value: payload.value });
      }
      this.setting = structuredClone(payload.value);
      return { setting: structuredClone(this.setting) };
    }
    if (op === "message.update") {
      this.stats.messageUpdates += 1;
      if (typeof this.hooks.onMessageUpdate === "function") {
        await this.hooks.onMessageUpdate({ userId, id: payload.id, patch: payload.patch });
      }
      const updated = this.applyPatch(payload.id, payload.patch);
      return structuredClone(updated);
    }
    if (op === "actor.confirmCheckOutcome") {
      this.stats.confirmCalls += 1;
      if (typeof this.hooks.onConfirm === "function") {
        const hookRes = await this.hooks.onConfirm({ userId, ...payload });
        if (hookRes?.refused || hookRes?.busy) return hookRes;
      }
      const updated = this.applyPatch(payload.messageId, {
        "flags.spycraft2.successConfirmed": payload.opts.succeeded,
        "flags.spycraft2.errorConfirmed": false,
        "flags.spycraft2.threatConfirmed": false
      });
      return structuredClone(updated);
    }
    if (op === "actor.toggleStatusEffect") {
      const actor = this.actors.get(payload.actorUuid);
      if (actor && payload.statusId === "flat-footed" && payload.active === false) {
        const idx = actor.statuses.indexOf("flat-footed");
        if (idx !== -1) {
          actor.statuses.splice(idx, 1);
          this.stats.flatFootedClears += 1;
        }
      }
      return { statuses: [...(actor?.statuses ?? [])] };
    }
    if (op === "chatMessage.create") {
      return { id: `undo-${Date.now()}` };
    }
    throw new Error(`Unknown rpc: ${op}`);
  }

  async close() {
    await Promise.all(this.workers.map(w => w.terminate()));
  }
}

test("#898: two separate client module instances produce the same settlement journal ID without attackContext.operationId", async () => {
  const host = new SharedWorldHost();
  try {
    host.addActor({ uuid: "Actor.npc-1", name: "Mercenary", type: "npc" });
    host.addActor({ uuid: "Actor.agent-1", name: "Agent", type: "agent" });

    const clientA = await host.spawnClient("gm-1");
    const clientB = await host.spawnClient("gm-2");

    // Client A settles an unrelated card first so any client-local counter diverges between A and B.
    host.addMessage("atk-warmup", {
      checkKind: "attack",
      actorUuid: "Actor.npc-1",
      effectiveTotal: 15,
      attackContext: { ranged: false }
    });
    await clientA.call("settleAttackResolution", {
      messageId: "atk-warmup",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution: { targetUuid: "Actor.agent-1", defense: 20, hit: false, hits: 0, total: 15 }
    });

    // Now Client A settles the real NPC attack card (NO attackContext.operationId).
    host.addMessage("atk-shared-1", {
      checkKind: "attack",
      actorUuid: "Actor.npc-1",
      effectiveTotal: 18,
      attackContext: { ranged: true }
    });
    const resolution = { targetUuid: "Actor.agent-1", defense: 14, hit: true, hits: 1, total: 18 };
    await clientA.call("settleAttackResolution", {
      messageId: "atk-shared-1",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution
    });

    const entriesAfterA = Object.keys(host.setting.entries).filter(k => k.includes("atk-shared-1"));
    assert.deepEqual(
      entriesAfterA,
      ["ChatMessage.atk-shared-1:resolve:rev2:r0"],
      "settlement ID must be deterministic and free of client-local counters"
    );

    // Client B (gm-2 takes over as lead GC) invokes with a stale pre-update card view on the same revision.
    host.users[0].active = false;
    const updatesBeforeB = host.stats.messageUpdates;
    const confirmsBeforeB = host.stats.confirmCalls;
    const resB = await clientB.call("settleAttackResolution", {
      messageId: "atk-shared-1",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution,
      messageFlagsOverride: {
        checkKind: "attack",
        actorUuid: "Actor.npc-1",
        effectiveTotal: 18,
        attackContext: { ranged: true }
      }
    });
    assert.deepEqual(resB.result, resolution, "duplicate settlement on already-recorded revision deduplicates cleanly");
    const entriesAfterB = Object.keys(host.setting.entries).filter(k => k.includes("atk-shared-1"));
    assert.deepEqual(entriesAfterB, entriesAfterA, "Client B must reuse the exact same journal entry ID");
    assert.equal(host.stats.messageUpdates, updatesBeforeB, "must not repeat message.update");
    assert.equal(host.stats.confirmCalls, confirmsBeforeB, "must not repeat confirmCheckOutcome");
  } finally {
    await host.close();
  }
});

test("#898: disconnect BEFORE message.update — blocked while active, then new lead finishes same entry cleanly", async () => {
  const host = new SharedWorldHost();
  try {
    host.addActor({ uuid: "Actor.npc-1", name: "Mercenary", type: "npc" });
    host.addActor({ uuid: "Actor.agent-1", name: "Agent", type: "agent", statuses: ["flat-footed"] });

    const clientB = await host.spawnClient("gm-2");
    host.addMessage("atk-p1", {
      checkKind: "attack",
      actorUuid: "Actor.npc-1",
      effectiveTotal: 19,
      attackContext: { ranged: true }
    });
    const resolution = { targetUuid: "Actor.agent-1", defense: 14, hit: true, hits: 1, total: 19 };
    const opId = "ChatMessage.atk-p1:resolve:rev2:r0";

    // Seed GC1's APPLYING entry before message.update (no receipts, card untouched).
    host.setting.entries[opId] = {
      operationId: opId,
      revision: 2,
      eventId: opId,
      claimToken: "claim-gc1-p1",
      claimOwner: "client-gc1-foreign",
      leaseExpiresAt: host.now + 15_000,
      parentId: null,
      kind: "resolve",
      writer: "gm-1",
      state: OPERATION_STATES.APPLYING,
      dependencies: [],
      receipts: [],
      workStarted: true,
      workCompleted: false,
      commitOrder: null,
      journalOrder: 1,
      createdAt: host.now,
      updatedAt: host.now
    };
    host.setting.eventIndex[opId] = opId;

    // 1. While gm-1 is STILL online and lease has NOT expired (even if gm-2 becomes activeGM), gm-2 must be blocked.
    host.users.reverse();
    const blocked = await clientB.call("settleAttackResolution", {
      messageId: "atk-p1",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution
    });
    assert.equal(blocked.result, false, "must refuse while GC1 is online and lease is unexpired");
    assert.equal(host.stats.messageUpdates, 0);
    assert.equal(Object.keys(host.setting.entries).filter(k => k.includes("atk-p1")).length, 1);
    assert.equal(host.setting.entries[opId].state, OPERATION_STATES.APPLYING);

    // 2. Even if gm-1 briefly appears offline (socket blip), unexpired lease still blocks takeover.
    host.users.find(u => u.id === "gm-1").active = false;
    const blipBlocked = await clientB.call("settleAttackResolution", {
      messageId: "atk-p1",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution
    });
    assert.equal(blipBlocked.result, false, "must not steal an unexpired lease during a brief socket blip");
    assert.equal(host.stats.messageUpdates, 0);

    // 3. Once the lease expires while gm-1 is disconnected, gm-2 finishes the SAME entry cleanly.
    host.now += 16_000;
    const finished = await clientB.call("settleAttackResolution", {
      messageId: "atk-p1",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution
    });
    assert.deepEqual(finished.result, resolution);
    assert.deepEqual(
      Object.keys(host.setting.entries).filter(k => k.includes("atk-p1")),
      [opId],
      "must finish original entry without creating a second entry"
    );
    assert.equal(host.setting.entries[opId].state, OPERATION_STATES.COMPLETE);
    assert.equal(host.messages.get("atk-p1").flags.spycraft2.operationRevision, 2);
    assert.equal(host.messages.get("atk-p1").flags.spycraft2.successConfirmed, true);
    assert.equal(host.stats.confirmCalls, 1);
    assert.equal(host.stats.flatFootedClears, 1);
  } finally {
    await host.close();
  }
});

test("#898: disconnect BETWEEN message.update and confirmCheckOutcome — new lead finishes confirmCheckOutcome without repeating message.update", async () => {
  const host = new SharedWorldHost();
  try {
    host.users[0].active = false; // gm-1 disconnected
    host.addActor({ uuid: "Actor.npc-1", name: "Mercenary", type: "npc" });
    host.addActor({ uuid: "Actor.agent-1", name: "Agent", type: "agent", statuses: ["flat-footed"] });

    const clientB = await host.spawnClient("gm-2");
    const resolution = { targetUuid: "Actor.agent-1", defense: 14, hit: true, hits: 1, total: 19 };
    host.addMessage("atk-p2", {
      checkKind: "attack",
      actorUuid: "Actor.npc-1",
      effectiveTotal: 19,
      attackContext: { ranged: true },
      attackResolution: resolution,
      operationRevision: 2
    });
    const opId = "ChatMessage.atk-p2:resolve:rev2:r0";
    host.setting.entries[opId] = {
      operationId: opId,
      revision: 2,
      eventId: opId,
      claimToken: "claim-gc1-p2",
      claimOwner: "client-gc1-foreign",
      leaseExpiresAt: host.now + 15_000,
      parentId: null,
      kind: "resolve",
      writer: "gm-1",
      state: OPERATION_STATES.APPLYING,
      dependencies: [],
      receipts: [{ stepId: "write-attack-resolution", status: "complete", at: host.now }],
      workStarted: true,
      workCompleted: false,
      commitOrder: null,
      journalOrder: 1,
      createdAt: host.now,
      updatedAt: host.now
    };
    host.setting.eventIndex[opId] = opId;
    host.now += 16_000;

    const finished = await clientB.call("settleAttackResolution", {
      messageId: "atk-p2",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution
    });
    assert.deepEqual(finished.result, resolution);
    assert.deepEqual(
      Object.keys(host.setting.entries).filter(k => k.includes("atk-p2")),
      [opId],
      "must complete rev2 entry instead of creating rev3"
    );
    assert.equal(host.setting.entries[opId].state, OPERATION_STATES.COMPLETE);
    assert.equal(host.stats.messageUpdates, 0, "must not repeat attackResolution message.update");
    assert.equal(host.stats.confirmCalls, 1, "confirmCheckOutcome runs exactly once");
    assert.equal(host.messages.get("atk-p2").flags.spycraft2.successConfirmed, true);
    assert.equal(host.stats.flatFootedClears, 1);
  } finally {
    await host.close();
  }
});

test("#898: disconnect BEFORE final journal COMPLETE write — new lead reconciles entry to COMPLETE without repeating card writes", async () => {
  const host = new SharedWorldHost();
  try {
    host.users[0].active = false; // gm-1 disconnected
    host.addActor({ uuid: "Actor.npc-1", name: "Mercenary", type: "npc" });
    host.addActor({ uuid: "Actor.agent-1", name: "Agent", type: "agent", statuses: ["flat-footed"] });

    const clientB = await host.spawnClient("gm-2");
    const resolution = { targetUuid: "Actor.agent-1", defense: 14, hit: true, hits: 1, total: 19 };
    host.addMessage("atk-p3", {
      checkKind: "attack",
      actorUuid: "Actor.npc-1",
      effectiveTotal: 19,
      attackContext: { ranged: true },
      attackResolution: resolution,
      operationRevision: 2,
      successConfirmed: true
    });
    const opId = "ChatMessage.atk-p3:resolve:rev2:r0";
    host.setting.entries[opId] = {
      operationId: opId,
      revision: 2,
      eventId: opId,
      claimToken: "claim-gc1-p3",
      claimOwner: "client-gc1-foreign",
      leaseExpiresAt: host.now + 15_000,
      parentId: null,
      kind: "resolve",
      writer: "gm-1",
      state: OPERATION_STATES.APPLYING,
      dependencies: [],
      receipts: [
        { stepId: "write-attack-resolution", status: "complete", at: host.now },
        { stepId: "confirm-outcome", status: "complete", at: host.now }
      ],
      workStarted: true,
      workCompleted: false,
      commitOrder: null,
      journalOrder: 1,
      createdAt: host.now,
      updatedAt: host.now
    };
    host.setting.eventIndex[opId] = opId;
    host.now += 16_000;

    const finished = await clientB.call("settleAttackResolution", {
      messageId: "atk-p3",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution
    });
    assert.deepEqual(finished.result, resolution);
    assert.deepEqual(
      Object.keys(host.setting.entries).filter(k => k.includes("atk-p3")),
      [opId],
      "must reconcile rev2 to COMPLETE without creating rev3"
    );
    assert.equal(host.setting.entries[opId].state, OPERATION_STATES.COMPLETE);
    assert.equal(host.stats.messageUpdates, 0);
    assert.equal(host.stats.confirmCalls, 0);
    assert.equal(host.stats.flatFootedClears, 1);
  } finally {
    await host.close();
  }
});

test("#898: expired lease with hung GC1 tab (still online) — moves to needsReview instead of auto-replaying side effects", async () => {
  const host = new SharedWorldHost();
  try {
    host.users.reverse(); // gm-2 activeGM while gm-1 is still marked active
    host.addActor({ uuid: "Actor.npc-1", name: "Mercenary", type: "npc" });
    host.addActor({ uuid: "Actor.agent-1", name: "Agent", type: "agent" });

    const clientB = await host.spawnClient("gm-2");
    const resolution = { targetUuid: "Actor.agent-1", defense: 15, hit: true, hits: 1, total: 18 };
    host.addMessage("atk-exp", {
      checkKind: "attack",
      actorUuid: "Actor.npc-1",
      effectiveTotal: 18,
      attackContext: { ranged: true }
    });
    const opId = "ChatMessage.atk-exp:resolve:rev2:r0";
    host.setting.entries[opId] = {
      operationId: opId,
      revision: 2,
      eventId: opId,
      claimToken: "claim-hung-gc1",
      claimOwner: "client-hung-gc1",
      leaseExpiresAt: host.now + 15_000,
      parentId: null,
      kind: "resolve",
      writer: "gm-1",
      state: OPERATION_STATES.APPLYING,
      dependencies: [],
      receipts: [],
      workStarted: true,
      workCompleted: false,
      commitOrder: null,
      journalOrder: 1,
      createdAt: host.now,
      updatedAt: host.now
    };
    host.setting.eventIndex[opId] = opId;

    host.now += 16_000;
    const res = await clientB.call("settleAttackResolution", {
      messageId: "atk-exp",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution
    });
    assert.equal(res.result, false, "must not auto-replay side effects while previous writer is still online");
    assert.equal(host.setting.entries[opId].state, OPERATION_STATES.NEEDS_REVIEW);
    assert.equal(host.stats.messageUpdates, 0);
    assert.equal(host.stats.confirmCalls, 0);
    assert.ok(res.warnings.length > 0, "GC must receive a clear review notice");

    // Once the GC has reviewed the untouched card, pressing Resolve again is not permanently stuck:
    // it advances cleanly to :attempt:2 and settles the card.
    const retried = await clientB.call("settleAttackResolution", {
      messageId: "atk-exp",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution
    });
    assert.deepEqual(retried.result, resolution);
    assert.equal(
      host.setting.entries["ChatMessage.atk-exp:resolve:rev2:r0:attempt:2"]?.state,
      OPERATION_STATES.COMPLETE
    );
  } finally {
    await host.close();
  }
});

test("#898: conflicting partial write between message.update and confirmCheckOutcome marks needsReview and refuses clearly", async () => {
  const host = new SharedWorldHost();
  try {
    host.users[0].active = false;
    host.addActor({ uuid: "Actor.npc-1", name: "Mercenary", type: "npc" });
    host.addActor({ uuid: "Actor.agent-1", name: "Agent", type: "agent" });

    const clientB = await host.spawnClient("gm-2");
    const gc1Resolution = { targetUuid: "Actor.agent-1", defense: 14, hit: true, hits: 1, total: 19 };
    const gc2Resolution = { targetUuid: "Actor.agent-1", defense: 22, hit: false, hits: 0, total: 19 };
    host.addMessage("atk-conf", {
      checkKind: "attack",
      actorUuid: "Actor.npc-1",
      effectiveTotal: 19,
      attackContext: { ranged: true },
      attackResolution: gc1Resolution,
      operationRevision: 2
    });
    const opId = "ChatMessage.atk-conf:resolve:rev2:r0";
    host.setting.entries[opId] = {
      operationId: opId,
      revision: 2,
      eventId: opId,
      claimToken: "claim-gc1-conf",
      claimOwner: "client-gc1-foreign",
      leaseExpiresAt: host.now + 15_000,
      parentId: null,
      kind: "resolve",
      writer: "gm-1",
      state: OPERATION_STATES.APPLYING,
      dependencies: [],
      receipts: [{ stepId: "write-attack-resolution", status: "complete", at: host.now }],
      workStarted: true,
      workCompleted: false,
      commitOrder: null,
      journalOrder: 1,
      createdAt: host.now,
      updatedAt: host.now
    };
    host.setting.eventIndex[opId] = opId;
    host.now += 16_000;

    const res = await clientB.call("settleAttackResolution", {
      messageId: "atk-conf",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution: gc2Resolution
    });
    assert.equal(res.result, false, "must refuse when partial card write disagrees with new resolution");
    assert.equal(host.setting.entries[opId].state, OPERATION_STATES.NEEDS_REVIEW);
    assert.equal(host.stats.confirmCalls, 0);
    assert.ok(res.warnings.length > 0, "GC must be notified to review the card");
  } finally {
    await host.close();
  }
});

test("#898: two GCs pressing Resolve concurrently on two separate client instances produce one entry and one set of effects", async () => {
  const host = new SharedWorldHost();
  try {
    host.addActor({ uuid: "Actor.npc-1", name: "Mercenary", type: "npc" });
    host.addActor({ uuid: "Actor.agent-1", name: "Agent", type: "agent", statuses: ["flat-footed"] });

    const clientA = await host.spawnClient("gm-1");
    const clientB = await host.spawnClient("gm-2");

    // Warm up Client A so any client-local counter diverges from Client B.
    host.addMessage("atk-race-warmup", {
      checkKind: "attack",
      actorUuid: "Actor.npc-1",
      effectiveTotal: 15,
      attackContext: { ranged: false }
    });
    await clientA.call("settleAttackResolution", {
      messageId: "atk-race-warmup",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution: { targetUuid: "Actor.agent-1", defense: 20, hit: false, hits: 0, total: 15 }
    });
    host.stats.confirmCalls = 0;
    host.stats.flatFootedClears = 0;

    host.addMessage("atk-race", {
      checkKind: "attack",
      actorUuid: "Actor.npc-1",
      effectiveTotal: 20,
      attackContext: { ranged: true }
    });
    const resolution = { targetUuid: "Actor.agent-1", defense: 14, hit: true, hits: 1, total: 20 };

    let enteredUpdate;
    let releaseUpdate;
    const updateStarted = new Promise(resolve => {
      enteredUpdate = resolve;
    });
    const holdUpdate = new Promise(resolve => {
      releaseUpdate = resolve;
    });
    let pausedOnce = false;
    host.hooks.onMessageUpdate = async ({ id }) => {
      if (id === "atk-race" && !pausedOnce) {
        pausedOnce = true;
        enteredUpdate();
        await holdUpdate;
      }
    };

    const pA = clientA.call("settleAttackResolution", {
      messageId: "atk-race",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution
    });
    await updateStarted;
    // Simulate gm-2 also attempting Resolve while gm-1 is paused mid-write (e.g., split-brain / concurrent click).
    host.users.reverse();
    const resB = await clientB.call("settleAttackResolution", {
      messageId: "atk-race",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution
    });
    host.users.reverse();
    releaseUpdate();
    const resA = await pA;

    assert.deepEqual(resA.result, resolution);
    assert.equal(resB.result, false, "concurrent second GC must be refused while first GC is applying");
    const atkEntries = Object.keys(host.setting.entries).filter(k => k.startsWith("ChatMessage.atk-race:"));
    assert.equal(atkEntries.length, 1, "concurrent GCs must produce exactly one journal entry");
    assert.equal(host.setting.entries[atkEntries[0]].state, OPERATION_STATES.COMPLETE);
    assert.equal(host.stats.confirmCalls, 1, "confirmCheckOutcome must run exactly once");
    assert.equal(host.stats.flatFootedClears, 1, "flat-footed must be cleared exactly once");
  } finally {
    await host.close();
  }
});

test("#898: disconnect BETWEEN message.update and confirmCheckOutcome with zero receipts still finishes without repeating message.update", async () => {
  const host = new SharedWorldHost();
  try {
    host.users[0].active = false;
    host.addActor({ uuid: "Actor.npc-1", name: "Mercenary", type: "npc" });
    host.addActor({ uuid: "Actor.agent-1", name: "Agent", type: "agent" });

    const clientB = await host.spawnClient("gm-2");
    const resolution = { targetUuid: "Actor.agent-1", defense: 14, hit: true, hits: 1, total: 19 };
    host.addMessage("atk-p2-norec", {
      checkKind: "attack",
      actorUuid: "Actor.npc-1",
      effectiveTotal: 19,
      attackContext: { ranged: true },
      attackResolution: resolution,
      operationRevision: 2
    });
    const opId = "ChatMessage.atk-p2-norec:resolve:rev2:r0";
    host.setting.entries[opId] = {
      operationId: opId,
      revision: 2,
      eventId: opId,
      claimToken: "claim-gc1-p2-norec",
      claimOwner: "client-gc1-foreign",
      leaseExpiresAt: host.now + 15_000,
      parentId: null,
      kind: "resolve",
      writer: "gm-1",
      state: OPERATION_STATES.APPLYING,
      dependencies: [],
      receipts: [],
      workStarted: true,
      workCompleted: false,
      commitOrder: null,
      journalOrder: 1,
      createdAt: host.now,
      updatedAt: host.now
    };
    host.setting.eventIndex[opId] = opId;
    host.now += 16_000;

    const finished = await clientB.call("settleAttackResolution", {
      messageId: "atk-p2-norec",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution
    });
    assert.deepEqual(finished.result, resolution);
    assert.deepEqual(
      Object.keys(host.setting.entries).filter(k => k.startsWith("ChatMessage.atk-p2-norec:")),
      [opId]
    );
    assert.equal(host.setting.entries[opId].state, OPERATION_STATES.COMPLETE);
    assert.equal(host.stats.messageUpdates, 0);
    assert.equal(host.stats.confirmCalls, 1);
  } finally {
    await host.close();
  }
});

test("#898: re-settling after reopened Defense review or cleared card state gets its own entry", async () => {
  const host = new SharedWorldHost();
  try {
    host.addActor({ uuid: "Actor.npc-1", name: "Mercenary", type: "npc" });
    host.addActor({ uuid: "Actor.agent-1", name: "Agent", type: "agent" });

    const clientA = await host.spawnClient("gm-1");
    host.addMessage("atk-reopen", {
      checkKind: "attack",
      actorUuid: "Actor.npc-1",
      effectiveTotal: 19,
      attackContext: { ranged: true }
    });
    const res1 = { targetUuid: "Actor.agent-1", defense: 14, hit: true, hits: 1, total: 19 };
    await clientA.call("settleAttackResolution", {
      messageId: "atk-reopen",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution: res1
    });
    assert.equal(host.setting.entries["ChatMessage.atk-reopen:resolve:rev2:r0"]?.state, OPERATION_STATES.COMPLETE);

    // Simulate reopened NPC Defense review (reopenHistory length 1, operationRevision restored).
    const msg = host.messages.get("atk-reopen");
    msg.flags.spycraft2.npcDefenseReopenHistory = [{ reopenedAt: host.now }];
    delete msg.flags.spycraft2.operationRevision;
    delete msg.flags.spycraft2.attackResolution;
    delete msg.flags.spycraft2.successConfirmed;
    const res2 = { targetUuid: "Actor.agent-1", defense: 21, hit: false, hits: 0, total: 19 };
    await clientA.call("settleAttackResolution", {
      messageId: "atk-reopen",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution: res2
    });
    assert.equal(host.setting.entries["ChatMessage.atk-reopen:resolve:rev2:r1"]?.state, OPERATION_STATES.COMPLETE);

    // Simulate Undo clearing operationRevision on the same reopen count -> advances to :attempt:2.
    delete msg.flags.spycraft2.operationRevision;
    delete msg.flags.spycraft2.attackResolution;
    delete msg.flags.spycraft2.successConfirmed;
    await clientA.call("settleAttackResolution", {
      messageId: "atk-reopen",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution: res1
    });
    assert.equal(
      host.setting.entries["ChatMessage.atk-reopen:resolve:rev2:r1:attempt:2"]?.state,
      OPERATION_STATES.COMPLETE
    );
  } finally {
    await host.close();
  }
});

test("#898: reportIncomingDefense uses deterministic shared ID across two clients and recovers on lead disconnect", async () => {
  const host = new SharedWorldHost();
  try {
    host.addActor({ uuid: "Actor.agent-1", name: "Agent", type: "agent" });
    const clientB = await host.spawnClient("gm-2");

    host.addMessage("atk-def-1", {
      checkKind: "attack",
      actorUuid: "Actor.npc-1",
      effectiveTotal: 18,
      attackContext: { ranged: true }
    });
    const opId = "atk-def-1:defense:seq1";
    host.setting.entries[opId] = {
      operationId: opId,
      revision: 2,
      eventId: opId,
      claimToken: "claim-gc1-def",
      claimOwner: "client-gc1-foreign",
      leaseExpiresAt: host.now + 15_000,
      parentId: null,
      kind: "defense",
      writer: "gm-1",
      state: OPERATION_STATES.APPLYING,
      dependencies: [],
      receipts: [],
      workStarted: true,
      workCompleted: false,
      commitOrder: null,
      journalOrder: 1,
      createdAt: host.now,
      updatedAt: host.now
    };
    host.setting.eventIndex[opId] = opId;

    // gm-1 disconnects and lease expires -> gm-2 finishes the abandoned defense entry cleanly on the same ID.
    host.users[0].active = false;
    host.now += 16_000;
    const plan = await clientB.call("reportIncomingDefense", {
      messageId: "atk-def-1",
      targetUuid: "Actor.agent-1",
      plan: { total: 17, cover: { grade: 0 } }
    });
    assert.equal(plan.result.cardStatusBad, undefined);
    assert.deepEqual(
      Object.keys(host.setting.entries).filter(k => k.startsWith("atk-def-1:")),
      [opId]
    );
    assert.equal(host.setting.entries[opId].state, OPERATION_STATES.COMPLETE);
    assert.equal(host.messages.get("atk-def-1").flags.spycraft2.incomingDefense?.total, 17);
  } finally {
    await host.close();
  }
});

test("#898: reportIncomingDefense marks needsReview when send-defense receipt exists but card was not updated", async () => {
  const host = new SharedWorldHost();
  try {
    host.users[0].active = false;
    host.addActor({ uuid: "Actor.agent-1", name: "Agent", type: "agent" });
    const clientB = await host.spawnClient("gm-2");

    host.addMessage("atk-def-mismatch", {
      checkKind: "attack",
      actorUuid: "Actor.npc-1",
      effectiveTotal: 18,
      attackContext: { ranged: true }
    });
    const opId = "atk-def-mismatch:defense:seq1";
    host.setting.entries[opId] = {
      operationId: opId,
      revision: 2,
      eventId: opId,
      claimToken: "claim-gc1-def-m",
      claimOwner: "client-gc1-foreign",
      leaseExpiresAt: host.now + 15_000,
      parentId: null,
      kind: "defense",
      writer: "gm-1",
      state: OPERATION_STATES.APPLYING,
      dependencies: [],
      receipts: [{ stepId: "send-defense", status: "complete", at: host.now }],
      workStarted: true,
      workCompleted: false,
      commitOrder: null,
      journalOrder: 1,
      createdAt: host.now,
      updatedAt: host.now
    };
    host.setting.eventIndex[opId] = opId;
    host.now += 16_000;

    const plan = await clientB.call("reportIncomingDefense", {
      messageId: "atk-def-mismatch",
      targetUuid: "Actor.agent-1",
      plan: { total: 17, cover: { grade: 0 } }
    });
    assert.equal(plan.result.cardStatusBad, true);
    assert.equal(host.setting.entries[opId].state, OPERATION_STATES.NEEDS_REVIEW);
    assert.equal(host.messages.get("atk-def-mismatch").flags.spycraft2.incomingDefense, undefined);
  } finally {
    await host.close();
  }
});

test("#898: interrupted cover-completion settlement before card write retries and completes cleanly on failover", async () => {
  const host = new SharedWorldHost();
  try {
    host.users[0].active = false;
    host.addActor({ uuid: "Actor.npc-1", name: "Mercenary", type: "npc" });
    host.addActor({ uuid: "Actor.agent-1", name: "Agent", type: "agent" });

    const clientB = await host.spawnClient("gm-2");
    const coverReviewId = "cov-rev-1";
    const attackCheck = {
      checkKind: "attack",
      actorUuid: "Actor.npc-1",
      weaponUuid: "Item.rifle-1",
      rawTotal: 15,
      effectiveTotal: 15,
      naturalDie: 10,
      threat: 20,
      error: 1,
      attackContext: { ranged: true }
    };
    const basis = coverInterceptionBasis(attackCheck, {
      attackUuid: "ChatMessage.atk-cov-1",
      targetUuid: "Actor.agent-1",
      baseDefense: 14,
      grade: 2
    });
    const coverRecord = coverInterceptionPlan(
      basis,
      [
        {
          damageUuid: "ChatMessage.dmg-cov-1",
          originalDamage: 10,
          result: "penetrated",
          remainingDamage: 4,
          note: "Cover penetrated"
        }
      ],
      { id: coverReviewId, confirmed: true }
    );
    host.addMessage("atk-cov-1", {
      ...attackCheck,
      coverAwaiting: { id: coverReviewId, basis },
      coverInterception: { state: "reviewed", record: coverRecord }
    });
    const resolution = {
      targetUuid: "Actor.agent-1",
      defense: 14,
      hit: true,
      hits: 1,
      total: 15,
      cover: null,
      hitsCover: true
    };
    const opId = `ChatMessage.atk-cov-1:resolve:rev2:r0:cover:${coverReviewId}`;
    host.setting.entries[opId] = {
      operationId: opId,
      revision: 2,
      eventId: opId,
      claimToken: "claim-gc1-cov",
      claimOwner: "client-gc1-foreign",
      leaseExpiresAt: host.now + 15_000,
      parentId: null,
      kind: "resolve",
      writer: "gm-1",
      state: OPERATION_STATES.APPLYING,
      dependencies: [],
      receipts: [],
      workStarted: true,
      workCompleted: false,
      commitOrder: null,
      journalOrder: 1,
      createdAt: host.now,
      updatedAt: host.now
    };
    host.setting.eventIndex[opId] = opId;
    host.now += 16_000;

    const finished = await clientB.call("settleAttackResolution", {
      messageId: "atk-cov-1",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution,
      options: { coverReviewId }
    });
    assert.deepEqual(finished.result, resolution);
    assert.equal(host.setting.entries[opId].state, OPERATION_STATES.COMPLETE);
    assert.equal(host.messages.get("atk-cov-1").flags.spycraft2.operationRevision, 2);
    assert.equal(host.messages.get("atk-cov-1").flags.spycraft2.coverInterception?.state, "complete");
    assert.equal(host.stats.confirmCalls, 0, "cover completion does not re-run confirmCheckOutcome");
  } finally {
    await host.close();
  }
});

test("#898: confirmCheckOutcome refusal rolls back message.update, marks DECLINED, and allows clean retry on :attempt:2", async () => {
  const host = new SharedWorldHost();
  try {
    host.addActor({ uuid: "Actor.npc-1", name: "Mercenary", type: "npc" });
    host.addActor({ uuid: "Actor.agent-1", name: "Agent", type: "agent" });

    const clientA = await host.spawnClient("gm-1");
    host.addMessage("atk-rollback", {
      checkKind: "attack",
      actorUuid: "Actor.npc-1",
      effectiveTotal: 19,
      attackContext: { ranged: true }
    });
    const resolution = { targetUuid: "Actor.agent-1", defense: 14, hit: true, hits: 1, total: 19 };

    let failOnce = true;
    host.hooks.onConfirm = async () => {
      if (failOnce) {
        failOnce = false;
        throw new Error("Simulated confirm refusal");
      }
    };

    const first = await clientA.call("settleAttackResolution", {
      messageId: "atk-rollback",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution
    });
    assert.equal(first.result, false);
    const firstOpId = "ChatMessage.atk-rollback:resolve:rev2:r0";
    assert.equal(host.setting.entries[firstOpId]?.state, OPERATION_STATES.DECLINED);
    assert.equal(host.messages.get("atk-rollback").flags.spycraft2.operationRevision, undefined);

    const second = await clientA.call("settleAttackResolution", {
      messageId: "atk-rollback",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution
    });
    assert.deepEqual(second.result, resolution);
    assert.equal(
      host.setting.entries["ChatMessage.atk-rollback:resolve:rev2:r0:attempt:2"]?.state,
      OPERATION_STATES.COMPLETE
    );
  } finally {
    await host.close();
  }
});

test("#898: same GC user reloads BEFORE message.update — one press after lease expiry finishes the same entry", async () => {
  const host = new SharedWorldHost();
  try {
    host.users = [{ id: "gm-1", isGM: true, active: true }];
    host.addActor({ uuid: "Actor.npc-1", name: "Mercenary", type: "npc" });
    host.addActor({ uuid: "Actor.agent-1", name: "Agent", type: "agent" });

    // New browser instance for the SAME user (gm-1) after reload.
    const reloaded = await host.spawnClient("gm-1");
    const resolution = { targetUuid: "Actor.agent-1", defense: 14, hit: true, hits: 1, total: 19 };
    host.addMessage("atk-same-p1", {
      checkKind: "attack",
      actorUuid: "Actor.npc-1",
      effectiveTotal: 19,
      attackContext: { ranged: true }
    });
    const opId = "ChatMessage.atk-same-p1:resolve:rev2:r0";
    host.setting.entries[opId] = {
      operationId: opId,
      revision: 2,
      eventId: opId,
      claimToken: "claim-old-tab",
      claimOwner: "client-old-tab",
      leaseExpiresAt: host.now + 15_000,
      parentId: null,
      kind: "resolve",
      writer: "gm-1",
      state: OPERATION_STATES.APPLYING,
      dependencies: [],
      receipts: [],
      workStarted: true,
      workCompleted: false,
      commitOrder: null,
      journalOrder: 1,
      createdAt: host.now,
      updatedAt: host.now
    };
    host.setting.eventIndex[opId] = opId;

    host.now += 16_000;
    const res = await reloaded.call("settleAttackResolution", {
      messageId: "atk-same-p1",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution
    });
    assert.deepEqual(res.result, resolution, "single Resolve after reload must finish the original entry");
    assert.deepEqual(
      Object.keys(host.setting.entries).filter(k => k.startsWith("ChatMessage.atk-same-p1:")),
      [opId],
      "must complete original entry without creating :attempt:2 or leaving needsReview"
    );
    assert.equal(host.setting.entries[opId].state, OPERATION_STATES.COMPLETE);
    assert.equal(host.stats.confirmCalls, 1);
  } finally {
    await host.close();
  }
});

test("#898: same GC user reloads BETWEEN message.update and confirmCheckOutcome — one press finishes same entry without repeating message.update", async () => {
  const host = new SharedWorldHost();
  try {
    host.users = [{ id: "gm-1", isGM: true, active: true }];
    host.addActor({ uuid: "Actor.npc-1", name: "Mercenary", type: "npc" });
    host.addActor({ uuid: "Actor.agent-1", name: "Agent", type: "agent", statuses: ["flat-footed"] });

    const reloaded = await host.spawnClient("gm-1");
    const resolution = { targetUuid: "Actor.agent-1", defense: 14, hit: true, hits: 1, total: 19 };
    host.addMessage("atk-same-p2", {
      checkKind: "attack",
      actorUuid: "Actor.npc-1",
      effectiveTotal: 19,
      attackContext: { ranged: true },
      attackResolution: resolution,
      operationRevision: 2
    });
    const opId = "ChatMessage.atk-same-p2:resolve:rev2:r0";
    host.setting.entries[opId] = {
      operationId: opId,
      revision: 2,
      eventId: opId,
      claimToken: "claim-old-tab-p2",
      claimOwner: "client-old-tab",
      leaseExpiresAt: host.now + 15_000,
      parentId: null,
      kind: "resolve",
      writer: "gm-1",
      state: OPERATION_STATES.APPLYING,
      dependencies: [],
      receipts: [{ stepId: "write-attack-resolution", status: "complete", at: host.now }],
      workStarted: true,
      workCompleted: false,
      commitOrder: null,
      journalOrder: 1,
      createdAt: host.now,
      updatedAt: host.now
    };
    host.setting.eventIndex[opId] = opId;

    host.now += 16_000;
    const res = await reloaded.call("settleAttackResolution", {
      messageId: "atk-same-p2",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution
    });
    assert.deepEqual(
      res.result,
      resolution,
      "returning same user must finish half-settled entry without permanent dead end"
    );
    assert.deepEqual(
      Object.keys(host.setting.entries).filter(k => k.startsWith("ChatMessage.atk-same-p2:")),
      [opId]
    );
    assert.equal(host.setting.entries[opId].state, OPERATION_STATES.COMPLETE);
    assert.equal(host.stats.messageUpdates, 0, "must not repeat message.update");
    assert.equal(host.stats.confirmCalls, 1, "confirmCheckOutcome runs once");
    assert.equal(host.stats.flatFootedClears, 1);
  } finally {
    await host.close();
  }
});

test("#898: same GC user second open tab — old tab waking up after lease takeover is fenced by claimToken before confirmCheckOutcome", async () => {
  const host = new SharedWorldHost();
  try {
    host.users = [{ id: "gm-1", isGM: true, active: true }];
    host.addActor({ uuid: "Actor.npc-1", name: "Mercenary", type: "npc" });
    host.addActor({ uuid: "Actor.agent-1", name: "Agent", type: "agent" });

    const tab1 = await host.spawnClient("gm-1");
    const tab2 = await host.spawnClient("gm-1");
    const resolution = { targetUuid: "Actor.agent-1", defense: 14, hit: true, hits: 1, total: 19 };
    host.addMessage("atk-same-2tab", {
      checkKind: "attack",
      actorUuid: "Actor.npc-1",
      effectiveTotal: 19,
      attackContext: { ranged: true }
    });

    // Pause tab1 right after message.update (before confirmCheckOutcome).
    let tab1Updated;
    let releaseTab1;
    const afterUpdate = new Promise(resolve => {
      tab1Updated = resolve;
    });
    const holdTab1 = new Promise(resolve => {
      releaseTab1 = resolve;
    });
    let paused = false;
    host.hooks.onMessageUpdate = async ({ id }) => {
      if (id === "atk-same-2tab" && !paused) {
        paused = true;
        // Let the update apply, then hold before returning so tab1 suspends before confirmCheckOutcome.
        setTimeout(() => tab1Updated(), 0);
        await holdTab1;
      }
    };

    const pTab1 = tab1.call("settleAttackResolution", {
      messageId: "atk-same-2tab",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution
    });
    await afterUpdate;
    // Apply the card update on the host as if message.update landed right before tab1 froze.
    host.applyPatch("atk-same-2tab", {
      "flags.spycraft2.attackResolution": resolution,
      "flags.spycraft2.operationRevision": 2
    });

    // Lease expires; tab2 takes over and finishes confirmCheckOutcome.
    host.now += 16_000;
    const resTab2 = await tab2.call("settleAttackResolution", {
      messageId: "atk-same-2tab",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution
    });
    assert.deepEqual(resTab2.result, resolution, "tab2 must finish after lease expiry");
    assert.equal(host.stats.confirmCalls, 1);

    // Now tab1 wakes up: its claimToken no longer matches, so it must fail before confirmCheckOutcome and must NOT roll back tab2's card!
    releaseTab1();
    const resTab1 = await pTab1;
    assert.equal(resTab1.result, false, "resumed stale tab1 must be fenced");
    assert.equal(host.stats.confirmCalls, 1, "stale tab1 must not run confirmCheckOutcome a second time");
    assert.equal(
      host.messages.get("atk-same-2tab").flags.spycraft2.successConfirmed,
      true,
      "stale tab1 must not roll back card"
    );
    assert.equal(host.setting.entries["ChatMessage.atk-same-2tab:resolve:rev2:r0"]?.state, OPERATION_STATES.COMPLETE);
  } finally {
    await host.close();
  }
});

test("#898: hung-online different GC moves to needsReview, and explicit reviewRecovery finishes the same entry cleanly", async () => {
  const host = new SharedWorldHost();
  try {
    host.users.reverse(); // gm-2 activeGM while gm-1 is still marked active
    host.addActor({ uuid: "Actor.npc-1", name: "Mercenary", type: "npc" });
    host.addActor({ uuid: "Actor.agent-1", name: "Agent", type: "agent" });

    const clientB = await host.spawnClient("gm-2");
    const resolution = { targetUuid: "Actor.agent-1", defense: 14, hit: true, hits: 1, total: 19 };
    host.addMessage("atk-hung-out", {
      checkKind: "attack",
      actorUuid: "Actor.npc-1",
      effectiveTotal: 19,
      attackContext: { ranged: true },
      attackResolution: resolution,
      operationRevision: 2
    });
    const opId = "ChatMessage.atk-hung-out:resolve:rev2:r0";
    host.setting.entries[opId] = {
      operationId: opId,
      revision: 2,
      eventId: opId,
      claimToken: "claim-hung-p2",
      claimOwner: "client-hung-gc1",
      leaseExpiresAt: host.now + 15_000,
      parentId: null,
      kind: "resolve",
      writer: "gm-1",
      state: OPERATION_STATES.APPLYING,
      dependencies: [],
      receipts: [{ stepId: "write-attack-resolution", status: "complete", at: host.now }],
      workStarted: true,
      workCompleted: false,
      commitOrder: null,
      journalOrder: 1,
      createdAt: host.now,
      updatedAt: host.now
    };
    host.setting.eventIndex[opId] = opId;

    host.now += 16_000;
    // First normal Resolve moves to needsReview (hung online writer).
    const first = await clientB.call("settleAttackResolution", {
      messageId: "atk-hung-out",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution
    });
    assert.equal(first.result, false);
    assert.equal(host.setting.entries[opId].state, OPERATION_STATES.NEEDS_REVIEW);

    // Explicit GC review ("Correct the result..." -> Resolve, passing reviewRecovery: true) recovers the same entry!
    const reviewed = await clientB.call("settleAttackResolution", {
      messageId: "atk-hung-out",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution,
      options: { reviewRecovery: true }
    });
    assert.deepEqual(reviewed.result, resolution, "explicit GC review must recover the needsReview entry");
    assert.deepEqual(
      Object.keys(host.setting.entries).filter(k => k.startsWith("ChatMessage.atk-hung-out:")),
      [opId]
    );
    assert.equal(host.setting.entries[opId].state, OPERATION_STATES.COMPLETE);
    assert.equal(host.stats.messageUpdates, 0);
    assert.equal(host.stats.confirmCalls, 1);
  } finally {
    await host.close();
  }
});

test("#898: card between message.update and confirmCheckOutcome renders primary Resolve control for lead GC", async () => {
  const host = new SharedWorldHost();
  try {
    host.users[0].active = false; // gm-2 is lead GC
    host.addActor({ uuid: "Actor.npc-1", name: "Mercenary", type: "npc" });
    host.addActor({ uuid: "Actor.agent-1", name: "Agent", type: "agent" });

    const clientB = await host.spawnClient("gm-2");
    const resolution = { targetUuid: "Actor.agent-1", defense: 14, hit: true, hits: 1, total: 19 };
    host.addMessage("atk-half-ui", {
      checkKind: "attack",
      actorUuid: "Actor.npc-1",
      rawTotal: 19,
      effectiveTotal: 19,
      attackContext: { ranged: true },
      attackResolution: resolution,
      operationRevision: 2
    });
    const opId = "ChatMessage.atk-half-ui:resolve:rev2:r0";
    host.setting.entries[opId] = {
      operationId: opId,
      revision: 2,
      eventId: opId,
      claimToken: "claim-gc1-ui",
      claimOwner: "client-gc1-foreign",
      leaseExpiresAt: host.now + 15_000,
      parentId: null,
      kind: "resolve",
      writer: "gm-1",
      state: OPERATION_STATES.APPLYING,
      dependencies: [],
      receipts: [{ stepId: "write-attack-resolution", status: "complete", at: host.now }],
      workStarted: true,
      workCompleted: false,
      commitOrder: null,
      journalOrder: 1,
      createdAt: host.now,
      updatedAt: host.now
    };
    host.setting.eventIndex[opId] = opId;

    const controls = await clientB.call("cardControls", { messageId: "atk-half-ui" });
    const primaryResolve = controls.result.find(c => c.label === "Resolve" && c.emphasis === "primary");
    assert.ok(primaryResolve, "half-settled card must render a primary Resolve control for the lead GC");

    // While lease is active, clicking Resolve refuses with "already running".
    const whileActive = await clientB.call("runCardControl", { messageId: "atk-half-ui", label: "Resolve" });
    assert.equal(whileActive.result, false, "must refuse while original lease is active");

    // After lease expires, clicking the card's primary Resolve finishes the settlement cleanly.
    host.now += 16_000;
    const afterExpiry = await clientB.call("runCardControl", { messageId: "atk-half-ui", label: "Resolve" });
    assert.deepEqual(afterExpiry.result, resolution);
    assert.equal(host.setting.entries[opId].state, OPERATION_STATES.COMPLETE);
    assert.equal(host.messages.get("atk-half-ui").flags.spycraft2.successConfirmed, true);
  } finally {
    await host.close();
  }
});

test("#898: leftover applying entry after confirmCheckOutcome is reconciled by reconcileSettledAttackEntry (same-user or failover)", async () => {
  const host = new SharedWorldHost();
  try {
    host.users = [{ id: "gm-1", isGM: true, active: true }];
    host.addActor({ uuid: "Actor.npc-1", name: "Mercenary", type: "npc" });
    host.addActor({ uuid: "Actor.agent-1", name: "Agent", type: "agent" });

    const reloaded = await host.spawnClient("gm-1");
    const resolution = { targetUuid: "Actor.agent-1", defense: 14, hit: true, hits: 1, total: 19 };
    host.addMessage("atk-p3-leftover", {
      checkKind: "attack",
      actorUuid: "Actor.npc-1",
      effectiveTotal: 19,
      attackContext: { ranged: true },
      attackResolution: resolution,
      operationRevision: 2,
      successConfirmed: true
    });
    const opId = "ChatMessage.atk-p3-leftover:resolve:rev2:r0";
    host.setting.entries[opId] = {
      operationId: opId,
      revision: 2,
      eventId: opId,
      claimToken: "claim-old-p3",
      claimOwner: "client-old-tab",
      leaseExpiresAt: host.now + 15_000,
      parentId: null,
      kind: "resolve",
      writer: "gm-1",
      state: OPERATION_STATES.APPLYING,
      dependencies: [],
      receipts: [
        { stepId: "write-attack-resolution", status: "complete", at: host.now },
        { stepId: "confirm-outcome", status: "complete", at: host.now }
      ],
      workStarted: true,
      workCompleted: false,
      commitOrder: null,
      journalOrder: 1,
      createdAt: host.now,
      updatedAt: host.now
    };
    host.setting.eventIndex[opId] = opId;

    host.now += 16_000;
    const reconciled = await reloaded.call("reconcileSettledAttackEntry", { messageId: "atk-p3-leftover" });
    assert.equal(reconciled.result, true, "leftover applying entry on already-settled card must reconcile to COMPLETE");
    assert.equal(host.setting.entries[opId].state, OPERATION_STATES.COMPLETE);
    assert.equal(host.stats.messageUpdates, 0);
    assert.equal(host.stats.confirmCalls, 0);
  } finally {
    await host.close();
  }
});

test("#898: standby non-lead GC sees primary Resolve on half-settled card, refuses with zero writes while non-lead, then finishes on SAME rendered control after failover", async () => {
  const host = new SharedWorldHost();
  try {
    // gm-1 is active lead GC; gm-2 is connected standby (non-lead) GC.
    host.addActor({ uuid: "Actor.npc-1", name: "Mercenary", type: "npc" });
    host.addActor({ uuid: "Actor.agent-1", name: "Agent", type: "agent", statuses: ["flat-footed"] });

    const standby = await host.spawnClient("gm-2");
    const resolution = { targetUuid: "Actor.agent-1", defense: 14, hit: true, hits: 1, total: 19 };
    host.addMessage("atk-standby-ui", {
      checkKind: "attack",
      actorUuid: "Actor.npc-1",
      rawTotal: 19,
      effectiveTotal: 19,
      attackContext: { ranged: true },
      attackResolution: resolution,
      operationRevision: 2
    });
    const opId = "ChatMessage.atk-standby-ui:resolve:rev2:r0";
    host.setting.entries[opId] = {
      operationId: opId,
      revision: 2,
      eventId: opId,
      claimToken: "claim-gc1-standby",
      claimOwner: "client-gc1-foreign",
      leaseExpiresAt: host.now + 15_000,
      parentId: null,
      kind: "resolve",
      writer: "gm-1",
      state: OPERATION_STATES.APPLYING,
      dependencies: [],
      receipts: [{ stepId: "write-attack-resolution", status: "complete", at: host.now }],
      workStarted: true,
      workCompleted: false,
      commitOrder: null,
      journalOrder: 1,
      createdAt: host.now,
      updatedAt: host.now
    };
    host.setting.eventIndex[opId] = opId;

    // 1. Render the card while gm-2 is NOT lead GC: primary Resolve must still appear.
    const rendered = await standby.call("renderCardControl", { messageId: "atk-standby-ui", label: "Resolve" });
    assert.ok(rendered.result, "standby non-lead GC must see the primary Resolve control at render time");
    assert.equal(rendered.result.emphasis, "primary");

    // 2. Pressing the control while still non-lead refuses with zero writes.
    const nonLeadPress = await standby.call("invokeRenderedControl", { handleId: rendered.result.handleId });
    assert.equal(nonLeadPress.result, false, "non-lead press must be refused");
    assert.ok(
      nonLeadPress.warnings.some(w => /lead GC/i.test(w)),
      `expected lead-GC refusal warning, got: ${JSON.stringify(nonLeadPress.warnings)}`
    );
    assert.equal(host.stats.messageUpdates, 0, "non-lead press must not update card");
    assert.equal(host.stats.confirmCalls, 0, "non-lead press must not confirm outcome");
    assert.equal(host.stats.settingWrites, 0, "non-lead press must not write journal");

    // 3. Lead GC disconnects and lease expires; press the SAME rendered control WITHOUT re-rendering the card.
    host.users[0].active = false;
    host.now += 16_000;
    const takeoverPress = await standby.call("invokeRenderedControl", { handleId: rendered.result.handleId });
    assert.deepEqual(takeoverPress.result, resolution, "same rendered control must finish settlement after failover");
    assert.equal(host.setting.entries[opId].state, OPERATION_STATES.COMPLETE);
    assert.equal(host.messages.get("atk-standby-ui").flags.spycraft2.successConfirmed, true);
    assert.equal(host.stats.messageUpdates, 0, "must not repeat attackResolution message.update");
    assert.equal(host.stats.confirmCalls, 1);
    assert.equal(host.stats.flatFootedClears, 1);
  } finally {
    await host.close();
  }
});

test("#898: P2 reviewRecovery with different resolution and completed write receipt overwrites card (hit->miss, miss->hit, changed target)", async () => {
  const cases = [
    {
      name: "hit-to-miss",
      id: "atk-p2-h2m",
      resA: { targetUuid: "Actor.agent-1", defense: 14, hit: true, hits: 1, total: 19 },
      resB: { targetUuid: "Actor.agent-1", defense: 22, hit: false, hits: 0, total: 19 }
    },
    {
      name: "miss-to-hit",
      id: "atk-p2-m2h",
      resA: { targetUuid: "Actor.agent-1", defense: 22, hit: false, hits: 0, total: 19 },
      resB: { targetUuid: "Actor.agent-1", defense: 14, hit: true, hits: 1, total: 19 }
    },
    {
      name: "changed-target",
      id: "atk-p2-tgt",
      resA: { targetUuid: "Actor.agent-1", defense: 14, hit: true, hits: 1, total: 19 },
      resB: { targetUuid: "Actor.agent-2", defense: 16, hit: true, hits: 1, total: 19 }
    }
  ];
  for (const tc of cases) {
    const host = new SharedWorldHost();
    try {
      host.users[0].active = false;
      host.addActor({ uuid: "Actor.npc-1", name: "Mercenary", type: "npc" });
      host.addActor({ uuid: "Actor.agent-1", name: "Agent 1", type: "agent" });
      host.addActor({ uuid: "Actor.agent-2", name: "Agent 2", type: "agent" });

      const clientB = await host.spawnClient("gm-2");
      host.addMessage(tc.id, {
        checkKind: "attack",
        actorUuid: "Actor.npc-1",
        rawTotal: 19,
        effectiveTotal: 19,
        attackContext: { ranged: true },
        attackResolution: tc.resA,
        operationRevision: 2
      });
      const opId = `ChatMessage.${tc.id}:resolve:rev2:r0`;
      host.setting.entries[opId] = {
        operationId: opId,
        revision: 2,
        eventId: opId,
        claimToken: "claim-gc1-ovw",
        claimOwner: "client-gc1-foreign",
        leaseExpiresAt: host.now + 15_000,
        parentId: null,
        kind: "resolve",
        writer: "gm-1",
        state: OPERATION_STATES.NEEDS_REVIEW,
        dependencies: [],
        receipts: [{ stepId: "write-attack-resolution", status: "complete", at: host.now }],
        workStarted: true,
        workCompleted: false,
        commitOrder: null,
        journalOrder: 1,
        createdAt: host.now,
        updatedAt: host.now
      };
      host.setting.eventIndex[opId] = opId;

      host.now += 16_000;
      const res = await clientB.call("settleAttackResolution", {
        messageId: tc.id,
        attackerUuid: "Actor.npc-1",
        targetUuid: tc.resB.targetUuid,
        resolution: tc.resB,
        options: { reviewRecovery: true }
      });
      assert.deepEqual(res.result, tc.resB, `${tc.name}: reviewRecovery must return resolution B`);
      const cardFlags = host.messages.get(tc.id).flags.spycraft2;
      assert.deepEqual(
        cardFlags.attackResolution,
        tc.resB,
        `${tc.name}: card attackResolution must be overwritten with B, not left as A`
      );
      assert.equal(cardFlags.successConfirmed, tc.resB.hit, `${tc.name}: card successConfirmed must agree with B.hit`);
      assert.equal(host.setting.entries[opId].state, OPERATION_STATES.COMPLETE);
    } finally {
      await host.close();
    }
  }
});

test("#898: interrupted correction flipping hit->miss (old successConfirmed still on card) is recognized and finishable for both same GC and other GC", async () => {
  for (const mode of ["same-gc", "other-gc"]) {
    const host = new SharedWorldHost();
    try {
      if (mode === "same-gc") {
        host.users = [{ id: "gm-1", isGM: true, active: true }];
      } else {
        host.users[0].active = false;
      }
      host.addActor({ uuid: "Actor.npc-1", name: "Mercenary", type: "npc" });
      host.addActor({ uuid: "Actor.agent-1", name: "Agent", type: "agent" });

      const actorUser = mode === "same-gc" ? "gm-1" : "gm-2";
      const client = await host.spawnClient(actorUser);
      const correctedMiss = { targetUuid: "Actor.agent-1", defense: 22, hit: false, hits: 0, total: 19 };
      // Card has the NEW correction (hit: false, rev3) written, but OLD successConfirmed: true from rev2!
      host.addMessage(`atk-corr-${mode}`, {
        checkKind: "attack",
        actorUuid: "Actor.npc-1",
        rawTotal: 19,
        effectiveTotal: 19,
        attackContext: { ranged: true },
        attackResolution: correctedMiss,
        operationRevision: 3,
        successConfirmed: true
      });
      const opId = `ChatMessage.atk-corr-${mode}:resolve:rev3:r0`;
      host.setting.entries[opId] = {
        operationId: opId,
        revision: 2,
        eventId: opId,
        claimToken: "claim-corr-old",
        claimOwner: "client-corr-old",
        leaseExpiresAt: host.now + 15_000,
        parentId: null,
        kind: "resolve",
        writer: "gm-1",
        state: OPERATION_STATES.APPLYING,
        dependencies: [],
        receipts: [{ stepId: "write-attack-resolution", status: "complete", at: host.now }],
        workStarted: true,
        workCompleted: false,
        commitOrder: null,
        journalOrder: 1,
        createdAt: host.now,
        updatedAt: host.now
      };
      host.setting.eventIndex[opId] = opId;

      host.now += 16_000;
      // 1. reconcileSettledAttackEntry must NOT mark it complete when successConfirmed disagrees with attackResolution.hit.
      const premature = await client.call("reconcileSettledAttackEntry", { messageId: `atk-corr-${mode}` });
      assert.equal(premature.result, false, `${mode}: must not falsely reconcile mismatched outcome as complete`);
      assert.equal(host.setting.entries[opId].state, OPERATION_STATES.APPLYING);

      // 2. Primary Resolve control MUST appear on the card because outcome disagrees with resolution.
      const controls = await client.call("cardControls", { messageId: `atk-corr-${mode}` });
      const primaryResolve = controls.result.find(c => c.label === "Resolve" && c.emphasis === "primary");
      assert.ok(primaryResolve, `${mode}: interrupted correction must render primary Resolve control`);

      // 3. Pressing Resolve finishes confirmCheckOutcome (flipping successConfirmed to false) without repeating message.update.
      const finished = await client.call("runCardControl", { messageId: `atk-corr-${mode}`, label: "Resolve" });
      assert.deepEqual(finished.result, correctedMiss);
      assert.equal(host.setting.entries[opId].state, OPERATION_STATES.COMPLETE);
      assert.equal(host.messages.get(`atk-corr-${mode}`).flags.spycraft2.successConfirmed, false);
      assert.equal(host.stats.messageUpdates, 0, `${mode}: must not repeat message.update`);
      assert.equal(host.stats.confirmCalls, 1, `${mode}: must run confirmCheckOutcome once with miss`);
    } finally {
      await host.close();
    }
  }
});

test("#898: player's unjournaled settlement window does not render a transient primary Resolve control for GCs", async () => {
  const host = new SharedWorldHost();
  try {
    host.addActor({ uuid: "Actor.agent-1", name: "Agent", type: "agent" });
    host.addActor({ uuid: "Actor.npc-1", name: "Target", type: "npc" });

    const lead = await host.spawnClient("gm-1");
    // Card has attackResolution written by a non-GM player mid-settlement (no successConfirmed yet, NO journal entry).
    host.addMessage("atk-player-transient", {
      checkKind: "attack",
      actorUuid: "Actor.agent-1",
      rawTotal: 19,
      effectiveTotal: 19,
      attackContext: { ranged: true },
      attackResolution: { targetUuid: "Actor.npc-1", defense: 14, hit: true, hits: 1, total: 19 },
      operationRevision: 2
    });

    const controls = await lead.call("cardControls", { messageId: "atk-player-transient" });
    const primaryResolve = controls.result.find(c => c.label === "Resolve" && c.emphasis === "primary");
    assert.equal(
      primaryResolve,
      undefined,
      "must not show transient primary Resolve when no unfinished journal entry exists for the card"
    );
  } finally {
    await host.close();
  }
});

test("#898: Item 7 three-client failover — A offline, B recovers and hangs online, C must get needsReview rather than auto-replay", async () => {
  const host = new SharedWorldHost();
  try {
    host.users = [
      { id: "gm-1", isGM: true, active: false },
      { id: "gm-2", isGM: true, active: true },
      { id: "gm-3", isGM: true, active: true }
    ];
    host.addActor({ uuid: "Actor.npc-1", name: "Mercenary", type: "npc" });
    host.addActor({ uuid: "Actor.agent-1", name: "Agent", type: "agent" });

    const clientB = await host.spawnClient("gm-2");
    const clientC = await host.spawnClient("gm-3");
    const resolution = { targetUuid: "Actor.agent-1", defense: 14, hit: true, hits: 1, total: 19 };
    host.addMessage("atk-3gc", {
      checkKind: "attack",
      actorUuid: "Actor.npc-1",
      rawTotal: 19,
      effectiveTotal: 19,
      attackContext: { ranged: true }
    });
    const opId = "ChatMessage.atk-3gc:resolve:rev2:r0";
    // GC A (gm-1) started applying and went offline before message.update.
    host.setting.entries[opId] = {
      operationId: opId,
      revision: 2,
      eventId: opId,
      claimToken: "claim-gc-a",
      claimOwner: "client-gc-a",
      leaseExpiresAt: host.now + 15_000,
      parentId: null,
      kind: "resolve",
      writer: "gm-1",
      state: OPERATION_STATES.APPLYING,
      dependencies: [],
      receipts: [],
      workStarted: true,
      workCompleted: false,
      commitOrder: null,
      journalOrder: 1,
      createdAt: host.now,
      updatedAt: host.now
    };
    host.setting.eventIndex[opId] = opId;

    // Lease expires; GC B takes over recovery and hangs online inside message.update.
    host.now += 16_000;
    let bEnteredUpdate;
    let releaseB;
    const bPaused = new Promise(resolve => {
      bEnteredUpdate = resolve;
    });
    const holdB = new Promise(resolve => {
      releaseB = resolve;
    });
    let pausedOnce = false;
    host.hooks.onMessageUpdate = async ({ id }) => {
      if (id === "atk-3gc" && !pausedOnce) {
        pausedOnce = true;
        bEnteredUpdate();
        await holdB;
      }
    };

    const pB = clientB.call("settleAttackResolution", {
      messageId: "atk-3gc",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution
    });
    await bPaused;

    // GC B's recovery lease expires while GC B is STILL ONLINE; GC C becomes activeGM and presses Resolve.
    host.now += 16_000;
    host.users = [
      { id: "gm-3", isGM: true, active: true },
      { id: "gm-2", isGM: true, active: true },
      { id: "gm-1", isGM: true, active: false }
    ];
    const resC = await clientC.call("settleAttackResolution", {
      messageId: "atk-3gc",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution
    });
    releaseB();
    await pB;

    assert.equal(resC.result, false, "GC C must refuse and require review while recovering GC B is still online");
    assert.equal(
      host.setting.entries[opId].state,
      OPERATION_STATES.NEEDS_REVIEW,
      "entry must move to needsReview instead of auto-replaying while GC B is online"
    );
    assert.equal(host.stats.confirmCalls, 0, "must not auto-replay confirmCheckOutcome while GC B is hung online");
  } finally {
    await host.close();
  }
});

test("#898: correction rev2->rev3 interrupted BEFORE message.update recovers cleanly via reviewRecovery without dead-ending on rev2 successConfirmed", async () => {
  const host = new SharedWorldHost();
  try {
    host.users = [{ id: "gm-1", isGM: true, active: true }];
    host.addActor({ uuid: "Actor.npc-1", name: "Mercenary", type: "npc" });
    host.addActor({ uuid: "Actor.agent-1", name: "Agent", type: "agent" });

    const reloaded = await host.spawnClient("gm-1");
    const rev2Hit = { targetUuid: "Actor.agent-1", defense: 14, hit: true, hits: 1, total: 19 };
    const rev3Miss = { targetUuid: "Actor.agent-1", defense: 22, hit: false, hits: 0, total: 19 };
    // Card is still at rev2 (hit, successConfirmed: true); rev3 correction was interrupted BEFORE message.update.
    host.addMessage("atk-corr-p1", {
      checkKind: "attack",
      actorUuid: "Actor.npc-1",
      rawTotal: 19,
      effectiveTotal: 19,
      attackContext: { ranged: true },
      attackResolution: rev2Hit,
      operationRevision: 2,
      successConfirmed: true
    });
    const opId = "ChatMessage.atk-corr-p1:resolve:rev3:r0";
    host.setting.entries[opId] = {
      operationId: opId,
      revision: 2,
      eventId: opId,
      claimToken: "claim-corr-p1",
      claimOwner: "client-old-corr",
      leaseExpiresAt: host.now + 15_000,
      parentId: null,
      kind: "resolve",
      writer: "gm-1",
      state: OPERATION_STATES.APPLYING,
      dependencies: [],
      receipts: [],
      workStarted: true,
      workCompleted: false,
      commitOrder: null,
      journalOrder: 1,
      createdAt: host.now,
      updatedAt: host.now
    };
    host.setting.eventIndex[opId] = opId;

    host.now += 16_000;
    const finished = await reloaded.call("settleAttackResolution", {
      messageId: "atk-corr-p1",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution: rev3Miss,
      options: { reviewRecovery: true }
    });
    assert.deepEqual(
      finished.result,
      rev3Miss,
      "interrupted rev3 correction before message.update must recover cleanly"
    );
    assert.equal(host.setting.entries[opId].state, OPERATION_STATES.COMPLETE);
    assert.deepEqual(host.messages.get("atk-corr-p1").flags.spycraft2.attackResolution, rev3Miss);
    assert.equal(host.messages.get("atk-corr-p1").flags.spycraft2.operationRevision, 3);
    assert.equal(host.messages.get("atk-corr-p1").flags.spycraft2.successConfirmed, false);
  } finally {
    await host.close();
  }
});

test("#900: held resource lock returning null on first settlement rolls back cleanly, warns once, and succeeds once lock clears", async () => {
  const host = new SharedWorldHost();
  try {
    host.addActor({ uuid: "Actor.npc-1", name: "Mercenary", type: "npc" });
    host.addActor({ uuid: "Actor.agent-1", name: "Agent", type: "agent" });

    const clientA = await host.spawnClient("gm-1");
    const resolution = { targetUuid: "Actor.agent-1", defense: 14, hit: true, hits: 1, total: 19 };
    host.addMessage("atk-900-lock", {
      checkKind: "attack",
      actorUuid: "Actor.npc-1",
      rawTotal: 19,
      effectiveTotal: 19,
      attackContext: { ranged: true }
    });

    let locked = true;
    host.hooks.onConfirm = async () => {
      if (locked) {
        return { busy: true, message: "Mercenary is busy with another action. Try again." };
      }
      return null;
    };

    const first = await clientA.call("settleAttackResolution", {
      messageId: "atk-900-lock",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution
    });
    assert.equal(first.result, false, "must not succeed when confirmCheckOutcome returns null due to held lock");
    assert.equal(first.warnings.length, 1, `expected exactly one warning, got: ${JSON.stringify(first.warnings)}`);
    assert.match(first.warnings[0], /Mercenary is busy/);

    const opId = "ChatMessage.atk-900-lock:resolve:rev2:r0";
    assert.equal(host.setting.entries[opId]?.state, OPERATION_STATES.DECLINED);
    assert.equal(
      (host.setting.entries[opId]?.receipts ?? []).some(r => r.stepId === "confirm-outcome"),
      false,
      "must not record confirm-outcome receipt"
    );
    assert.equal(host.messages.get("atk-900-lock").flags.spycraft2.attackResolution, undefined);
    assert.equal(host.messages.get("atk-900-lock").flags.spycraft2.operationRevision, undefined);

    // Lock clears -> Resolve settles cleanly.
    locked = false;
    const second = await clientA.call("settleAttackResolution", {
      messageId: "atk-900-lock",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution
    });
    assert.deepEqual(second.result, resolution);
    assert.equal(host.messages.get("atk-900-lock").flags.spycraft2.successConfirmed, true);
    assert.equal(
      host.setting.entries["ChatMessage.atk-900-lock:resolve:rev2:r0:attempt:2"]?.state,
      OPERATION_STATES.COMPLETE
    );
  } finally {
    await host.close();
  }
});

test("#900: clean refusal returning null on first settlement rolls back cleanly with one message", async () => {
  const host = new SharedWorldHost();
  try {
    host.addActor({ uuid: "Actor.npc-1", name: "Mercenary", type: "npc" });
    host.addActor({ uuid: "Actor.agent-1", name: "Agent", type: "agent" });

    const clientA = await host.spawnClient("gm-1");
    const resolution = { targetUuid: "Actor.agent-1", defense: 14, hit: true, hits: 1, total: 19 };
    host.addMessage("atk-900-refuse", {
      checkKind: "attack",
      actorUuid: "Actor.npc-1",
      rawTotal: 19,
      effectiveTotal: 19,
      attackContext: { ranged: true }
    });

    host.hooks.onConfirm = async () => ({
      refused: true,
      message: "This roll changed while its outcome was being confirmed. Review the current result."
    });

    const first = await clientA.call("settleAttackResolution", {
      messageId: "atk-900-refuse",
      attackerUuid: "Actor.npc-1",
      targetUuid: "Actor.agent-1",
      resolution
    });
    assert.equal(first.result, false);
    assert.equal(first.warnings.length, 1, `expected one clear refusal notice, got: ${JSON.stringify(first.warnings)}`);
    assert.match(first.warnings[0], /This roll changed/);

    const opId = "ChatMessage.atk-900-refuse:resolve:rev2:r0";
    assert.equal(host.setting.entries[opId]?.state, OPERATION_STATES.DECLINED);
    assert.equal(host.messages.get("atk-900-refuse").flags.spycraft2.attackResolution, undefined);
    assert.equal(host.messages.get("atk-900-refuse").flags.spycraft2.operationRevision, undefined);
  } finally {
    await host.close();
  }
});

test("#900: recovery of another GC's half-settled entry with held lock keeps resolution, avoids needsReview dead end, and finishes same entry once lock clears", async () => {
  const host = new SharedWorldHost();
  try {
    host.users[0].active = false; // gm-1 disconnected holding the attacker's resource lock
    host.addActor({ uuid: "Actor.npc-1", name: "Mercenary", type: "npc" });
    host.addActor({ uuid: "Actor.agent-1", name: "Agent", type: "agent", statuses: ["flat-footed"] });

    const clientB = await host.spawnClient("gm-2");
    const resolution = { targetUuid: "Actor.agent-1", defense: 14, hit: true, hits: 1, total: 19 };
    host.addMessage("atk-900-rec-lock", {
      checkKind: "attack",
      actorUuid: "Actor.npc-1",
      rawTotal: 19,
      effectiveTotal: 19,
      attackContext: { ranged: true },
      attackResolution: resolution,
      operationRevision: 2
    });
    const opId = "ChatMessage.atk-900-rec-lock:resolve:rev2:r0";
    host.setting.entries[opId] = {
      operationId: opId,
      revision: 2,
      eventId: opId,
      claimToken: "claim-gc1-900",
      claimOwner: "client-gc1-900",
      leaseExpiresAt: host.now + 15_000,
      parentId: null,
      kind: "resolve",
      writer: "gm-1",
      state: OPERATION_STATES.APPLYING,
      dependencies: [],
      receipts: [{ stepId: "write-attack-resolution", status: "complete", at: host.now }],
      workStarted: true,
      workCompleted: false,
      commitOrder: null,
      journalOrder: 1,
      createdAt: host.now,
      updatedAt: host.now
    };
    host.setting.eventIndex[opId] = opId;

    host.now += 16_000;
    let locked = true;
    host.hooks.onConfirm = async () => {
      if (locked) {
        return { busy: true, message: "Mercenary is busy with another action. Try again." };
      }
      return null;
    };

    // 1. GC2 presses Resolve while attacker's lock is still held.
    const whileLocked = await clientB.call("runCardControl", { messageId: "atk-900-rec-lock", label: "Resolve" });
    assert.equal(whileLocked.result, false, "must refuse when confirmCheckOutcome returns null under held lock");
    assert.equal(
      whileLocked.warnings.length,
      1,
      `expected exactly one warning, got: ${JSON.stringify(whileLocked.warnings)}`
    );
    assert.match(whileLocked.warnings[0], /Mercenary is busy/);

    const entryWhileLocked = host.setting.entries[opId];
    assert.equal(
      entryWhileLocked.state,
      OPERATION_STATES.INTERRUPTED,
      "must stay interrupted (finishable), not complete or needsReview"
    );
    assert.equal(
      (entryWhileLocked.receipts ?? []).some(r => r.stepId === "confirm-outcome"),
      false,
      "must not record confirm-outcome receipt"
    );
    // GC1's already-written attackResolution must NOT be rolled back!
    assert.deepEqual(
      host.messages.get("atk-900-rec-lock").flags.spycraft2.attackResolution,
      resolution,
      "must not roll back another writer's already-written resolution during recovery"
    );
    assert.equal(host.messages.get("atk-900-rec-lock").flags.spycraft2.operationRevision, 2);
    assert.equal(host.messages.get("atk-900-rec-lock").flags.spycraft2.successConfirmed, undefined);

    // Primary Resolve control must STILL be rendered on the card!
    const controls = await clientB.call("cardControls", { messageId: "atk-900-rec-lock" });
    assert.ok(
      controls.result.find(c => c.label === "Resolve" && c.emphasis === "primary"),
      "primary Resolve control must remain available while waiting for lock to clear"
    );

    // 2. Lock clears -> pressing Resolve on the same card finishes the EXACT SAME entry!
    locked = false;
    const finished = await clientB.call("runCardControl", { messageId: "atk-900-rec-lock", label: "Resolve" });
    assert.deepEqual(finished.result, resolution);
    assert.deepEqual(
      Object.keys(host.setting.entries).filter(k => k.startsWith("ChatMessage.atk-900-rec-lock:")),
      [opId],
      "must complete the original entry without creating a second entry"
    );
    assert.equal(host.setting.entries[opId].state, OPERATION_STATES.COMPLETE);
    assert.equal(host.messages.get("atk-900-rec-lock").flags.spycraft2.successConfirmed, true);
    assert.equal(host.stats.messageUpdates, 0, "must not repeat message.update");
    assert.equal(host.stats.flatFootedClears, 1);
  } finally {
    await host.close();
  }
});

test("#900: lasting refusal returning null during recovery of another GC's entry moves to needsReview without rolling back their resolution", async () => {
  const host = new SharedWorldHost();
  try {
    host.users[0].active = false;
    host.addActor({ uuid: "Actor.npc-1", name: "Mercenary", type: "npc" });
    host.addActor({ uuid: "Actor.agent-1", name: "Agent", type: "agent" });

    const clientB = await host.spawnClient("gm-2");
    const resolution = { targetUuid: "Actor.agent-1", defense: 14, hit: true, hits: 1, total: 19 };
    host.addMessage("atk-900-rec-refuse", {
      checkKind: "attack",
      actorUuid: "Actor.npc-1",
      rawTotal: 19,
      effectiveTotal: 19,
      attackContext: { ranged: true },
      attackResolution: resolution,
      operationRevision: 2
    });
    const opId = "ChatMessage.atk-900-rec-refuse:resolve:rev2:r0";
    host.setting.entries[opId] = {
      operationId: opId,
      revision: 2,
      eventId: opId,
      claimToken: "claim-gc1-900-ref",
      claimOwner: "client-gc1-900-ref",
      leaseExpiresAt: host.now + 15_000,
      parentId: null,
      kind: "resolve",
      writer: "gm-1",
      state: OPERATION_STATES.APPLYING,
      dependencies: [],
      receipts: [{ stepId: "write-attack-resolution", status: "complete", at: host.now }],
      workStarted: true,
      workCompleted: false,
      commitOrder: null,
      journalOrder: 1,
      createdAt: host.now,
      updatedAt: host.now
    };
    host.setting.eventIndex[opId] = opId;

    host.now += 16_000;
    host.hooks.onConfirm = async () => ({
      refused: true,
      message: "This roll changed while its outcome was being confirmed. Review the current result."
    });

    const res = await clientB.call("runCardControl", { messageId: "atk-900-rec-refuse", label: "Resolve" });
    assert.equal(res.result, false);
    assert.equal(res.warnings.length, 1, `expected one warning, got: ${JSON.stringify(res.warnings)}`);
    assert.match(res.warnings[0], /This roll changed/);
    assert.equal(
      host.setting.entries[opId].state,
      OPERATION_STATES.NEEDS_REVIEW,
      "lasting refusal during recovery must escalate to needsReview rather than looping in interrupted"
    );
    assert.deepEqual(
      host.messages.get("atk-900-rec-refuse").flags.spycraft2.attackResolution,
      resolution,
      "must not roll back another writer's already-written resolution"
    );
  } finally {
    await host.close();
  }
});
