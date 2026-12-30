import test from "node:test";
import assert from "node:assert/strict";
import {
  queueCardResources,
  RESOURCE_LOCK_ID,
  runNativeResourceTransaction,
  LOCK_QUIET_MS,
  lockClock,
  noteLock
} from "../module/services/transactions.mjs";
import { getOperationJournal, OPERATION_STATES } from "../module/services/operation-journal.mjs";
import { settleAttackResolution } from "../module/apps/damage-application.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";

const copy = structuredClone;

function makeLockItem(scope, { token, userId, started }) {
  return {
    _id: scope,
    name: "Resource lock",
    type: "gear",
    system: { quantity: 0, carried: false },
    flags: { spycraft2: { resourceLock: { token, userId, started } } }
  };
}

function setupWorld({ startTime = 1_000_000 } = {}) {
  let now = startTime;
  let nonce = 0;
  const warnings = [];
  const actorRecords = new Map();
  const messageRecords = new Map();
  const actors = new Map();
  const messages = new Map();

  class NativeActor {
    constructor(id, { name = id, type = "npc", source = null } = {}) {
      this.id = id;
      this.uuid = `Actor.${id}`;
      this.name = name;
      this.type = type;
      this.documentName = "Actor";
      this.isOwner = true;
      this.isToken = false;
      this.statuses = new Set();
      this.updateSource(source ?? { _id: id, name, type, system: { actionDice: { value: 2 } }, items: [] });
      if (!source) actorRecords.set(this.uuid, copy(this.source));
    }
    updateSource(source) {
      this.source = copy(source);
      this.system = this.source.system;
      this.items = new Map(this.source.items.map(i => [i._id, { ...i, id: i._id, parent: this }]));
    }
    toObject() {
      return copy(this.source);
    }
    async createEmbeddedDocuments(_type, data) {
      const stored = actorRecords.get(this.uuid);
      for (const item of data) {
        if (stored.items.some(i => i._id === item._id)) {
          throw new Error(`The _id [${item._id}] already exists within the parent collection`);
        }
      }
      stored.items.push(...copy(data));
      this.updateSource(stored);
      return data.map(i => ({ ...copy(i), id: i._id, parent: this }));
    }
    async deleteEmbeddedDocuments(_type, ids) {
      const stored = actorRecords.get(this.uuid);
      stored.items = stored.items.filter(i => !ids.includes(i._id));
      this.updateSource(stored);
      return ids;
    }
    async updateEmbeddedDocuments(_type, updates) {
      const stored = actorRecords.get(this.uuid);
      const out = updates.map(({ _id, ...changes }) => {
        const item = stored.items.find(i => i._id === _id);
        if (!item) throw new Error(`Item ${_id} does not exist`);
        const beat = changes["flags.spycraft2.resourceLock.beat"];
        if (beat !== undefined) item.flags.spycraft2.resourceLock.beat = beat;
        return { ...copy(item), id: item._id, parent: this };
      });
      this.updateSource(stored);
      return out;
    }
    async confirmCheckOutcome(message, { succeeded, throwBusy = false } = {}) {
      return queueCardResources(
        [this],
        async () => {
          await message.update({ "flags.spycraft2.successConfirmed": Boolean(succeeded) });
          return true;
        },
        { messages: [message], throwBusy }
      );
    }
    static database = {
      get: async (_Type, { query }) => {
        const source = actorRecords.get(`Actor.${query._id}`);
        return source ? [new NativeActor(query._id, { name: source.name, type: source.type, source })] : [];
      }
    };
  }

  function applyPatch(obj, patch) {
    for (const [path, value] of Object.entries(patch)) {
      const parts = path.split(".");
      let cur = obj;
      for (let i = 0; i < parts.length - 1; i++) {
        cur[parts[i]] ??= {};
        cur = cur[parts[i]];
      }
      const last = parts.at(-1);
      if (last.startsWith("-=")) delete cur[last.slice(2)];
      else cur[last] = copy(value);
    }
  }

  class NativeMessage {
    constructor(id, flags = {}, { source = null } = {}) {
      this.id = id;
      this.uuid = `ChatMessage.${id}`;
      this.documentName = "ChatMessage";
      this.blind = false;
      this.updateSource(source ?? { _id: id, flags: { spycraft2: copy(flags) } });
      if (!source) messageRecords.set(this.uuid, copy(this.source));
    }
    updateSource(source) {
      this.source = copy(source);
      this.flags = this.source.flags;
    }
    toObject() {
      return copy(this.source);
    }
    async update(patch) {
      const stored = messageRecords.get(this.uuid);
      applyPatch(stored, patch);
      this.updateSource(stored);
      return this;
    }
    static database = {
      get: async (_Type, { query }) => {
        const source = messageRecords.get(`ChatMessage.${query._id}`);
        return source ? [new NativeMessage(query._id, {}, { source })] : [];
      }
    };
  }

  const users = [
    { id: "gm-1", name: "GC 1", isGM: true, active: false },
    { id: "gm-2", name: "GC 2", isGM: true, active: true }
  ];

  const userCollection = {
    activeGM: users[1],
    get: id => users.find(u => u.id === id) ?? null,
    filter: fn => users.filter(fn),
    find: fn => users.find(fn),
    [Symbol.iterator]: () => users[Symbol.iterator]()
  };

  const journalData = { version: 1, seq: 0, order: 0, entries: {}, eventIndex: {} };
  const journal = getOperationJournal();
  const prior = {
    foundry: globalThis.foundry,
    game: globalThis.game,
    ui: globalThis.ui,
    fromUuid: globalThis.fromUuid,
    fromUuidSync: globalThis.fromUuidSync,
    lockClockNow: lockClock.now,
    journalClock: journal._clock
  };

  lockClock.now = () => now;
  journal._clock = () => now;
  globalThis.foundry = {
    utils: {
      randomID: () => `tok-${++nonce}`,
      escapeHTML
    }
  };
  globalThis.ui = {
    notifications: {
      warn: msg => warnings.push(String(msg)),
      info: () => {}
    }
  };
  globalThis.game = {
    ready: true,
    user: users[1],
    users: userCollection,
    actors: { get: id => actors.get(id) ?? null },
    messages: { get: id => messages.get(id) ?? null },
    settings: {
      settings: new Set(["spycraft2.operationJournal"]),
      get: (ns, key) => (ns === "spycraft2" && key === "operationJournal" ? copy(journalData) : null),
      set: async (ns, key, val) => {
        if (ns === "spycraft2" && key === "operationJournal") {
          journalData.seq = val.seq;
          journalData.order = val.order;
          journalData.entries = copy(val.entries);
          journalData.eventIndex = copy(val.eventIndex);
        }
        return val;
      }
    },
    spycraft2: {
      journalLock: async fn => fn(),
      resourceLocks: { native: true, run: runNativeResourceTransaction }
    }
  };
  globalThis.fromUuid = async uuid => {
    const id = String(uuid).replace(/^Actor\./, "");
    return actors.get(id) ?? null;
  };
  globalThis.fromUuidSync = uuid => {
    const id = String(uuid).replace(/^Actor\./, "");
    return actors.get(id) ?? null;
  };

  const addActor = (id, opts) => {
    const actor = new NativeActor(id, opts);
    actors.set(id, actor);
    return actor;
  };
  const addMessage = (id, flags) => {
    const msg = new NativeMessage(id, flags);
    messages.set(id, msg);
    return msg;
  };
  const seedLock = (actor, scope, { token = "held-by-gm1", userId = "gm-1", observe = false } = {}) => {
    const stored = actorRecords.get(actor.uuid);
    const item = makeLockItem(scope, { token, userId, started: now });
    stored.items.push(item);
    actor.updateSource(stored);
    if (observe) noteLock(actor.items.get(scope), now);
  };

  return {
    journal,
    journalData,
    warnings,
    actorRecords,
    addActor,
    addMessage,
    seedLock,
    getNow: () => now,
    advance: ms => {
      now += ms;
    },
    cleanup: () => {
      journal._clock = prior.journalClock;
      lockClock.now = prior.lockClockNow;
      globalThis.foundry = prior.foundry;
      globalThis.game = prior.game;
      globalThis.ui = prior.ui;
      globalThis.fromUuid = prior.fromUuid;
      globalThis.fromUuidSync = prior.fromUuidSync;
    }
  };
}

for (const lockMode of ["card-only", "ordinary-only", "both"]) {
  test(`#900 real transactions (${lockMode}): 16s takeover stays interrupted with 1 warning, +30s quiet clears abandoned lock and finishes same entry`, async () => {
    const env = setupWorld({ startTime: 1_000_000 });
    try {
      const attacker = env.addActor(`npc-${lockMode}`, { name: "Mercenary", type: "npc" });
      const target = env.addActor("agent-1", { name: "Agent", type: "agent" });
      const resolution = { targetUuid: target.uuid, defense: 14, hit: true, hits: 1, total: 19 };
      const msgId = `atk900${lockMode.replaceAll("-", "")}`.padEnd(16, "0");
      const cardScope = `sc2D${msgId.slice(-12)}`;
      const msg = env.addMessage(msgId, {
        checkKind: "attack",
        actorUuid: attacker.uuid,
        rawTotal: 19,
        effectiveTotal: 19,
        attackContext: { ranged: true },
        attackResolution: resolution,
        operationRevision: 2
      });

      // Seed the abandoned lock(s) left behind by offline gm-1.
      if (lockMode === "card-only" || lockMode === "both") {
        env.seedLock(attacker, cardScope, { token: "gm1-card-lock", userId: "gm-1" });
      }
      if (lockMode === "ordinary-only" || lockMode === "both") {
        env.seedLock(attacker, RESOURCE_LOCK_ID, { token: "gm1-ord-lock", userId: "gm-1" });
      }

      // Seed gm-1's half-settled journal entry (lease expires at t + 15_000).
      const opId = `ChatMessage.${msgId}:resolve:rev2:r0`;
      env.journalData.entries[opId] = {
        operationId: opId,
        revision: 2,
        eventId: opId,
        claimToken: "claim-gm1",
        claimOwner: "gm-1-client",
        leaseExpiresAt: env.getNow() + 15_000,
        parentId: null,
        kind: "resolve",
        writer: "gm-1",
        state: OPERATION_STATES.APPLYING,
        dependencies: [],
        receipts: [{ stepId: "write-attack-resolution", status: "complete", at: env.getNow() }],
        workStarted: true,
        workCompleted: false,
        commitOrder: null,
        journalOrder: 1,
        createdAt: env.getNow(),
        updatedAt: env.getNow()
      };
      env.journalData.eventIndex[opId] = opId;

      // Press at 16 s: lease expired, gm-2 sees the abandoned lock for the first time (quiet = 0).
      env.advance(16_000);
      const at16s = await settleAttackResolution(msg, attacker, target, resolution);
      assert.equal(at16s, false, `${lockMode}: press at 16s must be refused while abandoned lock is not yet quiet`);
      assert.equal(
        env.warnings.length,
        1,
        `${lockMode}: expected exactly one warning at 16s, got: ${JSON.stringify(env.warnings)}`
      );
      assert.match(env.warnings[0], /in progress|try again/i);
      assert.equal(
        env.journalData.entries[opId].state,
        OPERATION_STATES.INTERRUPTED,
        `${lockMode}: entry must stay interrupted (finishable), not needsReview`
      );
      assert.equal(
        (env.journalData.entries[opId].receipts ?? []).some(r => r.stepId === "confirm-outcome"),
        false,
        `${lockMode}: must not record confirm-outcome receipt while lock is held`
      );
      assert.deepEqual(msg.flags.spycraft2.attackResolution, resolution, `${lockMode}: must not roll back resolution`);
      assert.equal(msg.flags.spycraft2.successConfirmed, undefined);

      // For "both", gm-2 only observed the outer card lock at 16s; advance LOCK_QUIET_MS + 1s so card lock clears.
      // When card lock clears, gm-2 observes the inner ordinary lock for the first time (if mode === "both"),
      // so in "both" mode a press at +31s clears the card lock and hits the ordinary lock (1 warning, still interrupted),
      // and after another LOCK_QUIET_MS + 1s the ordinary lock clears and completes the same entry!
      env.warnings.length = 0;
      env.advance(LOCK_QUIET_MS + 1_000);
      if (lockMode === "both") {
        const afterCardQuiet = await settleAttackResolution(msg, attacker, target, resolution);
        assert.equal(afterCardQuiet, false, "both: inner ordinary lock still needs its own quiet window once observed");
        assert.equal(
          env.warnings.length,
          1,
          `both: expected exactly one warning when inner ordinary lock is first observed, got: ${JSON.stringify(env.warnings)}`
        );
        assert.equal(env.journalData.entries[opId].state, OPERATION_STATES.INTERRUPTED);
        assert.equal(
          env.actorRecords.get(attacker.uuid).items.some(i => i._id === cardScope),
          false,
          "both: abandoned card lock must have been cleared after 30s quiet"
        );
        env.warnings.length = 0;
        env.advance(LOCK_QUIET_MS + 1_000);
      }

      const afterQuiet = await settleAttackResolution(msg, attacker, target, resolution);
      assert.deepEqual(afterQuiet, resolution, `${lockMode}: press after quiet window must finish settlement`);
      assert.equal(
        env.warnings.length,
        0,
        `${lockMode}: expected zero warnings on completion, got: ${JSON.stringify(env.warnings)}`
      );
      assert.deepEqual(
        Object.keys(env.journalData.entries),
        [opId],
        `${lockMode}: must complete the original entry without creating a second entry`
      );
      assert.equal(env.journalData.entries[opId].state, OPERATION_STATES.COMPLETE);
      assert.equal(msg.flags.spycraft2.successConfirmed, true);
      assert.equal(env.actorRecords.get(attacker.uuid).items.length, 0, `${lockMode}: all locks released`);
    } finally {
      env.cleanup();
    }
  });
}

test("#900 real transactions (both locks observed at creation via noteLock): press at 16s refused, press at 31s clears both and finishes same entry", async () => {
  const env = setupWorld({ startTime: 3_000_000 });
  try {
    const attacker = env.addActor("npc-both-obs", { name: "Mercenary", type: "npc" });
    const target = env.addActor("agent-both-obs", { name: "Agent", type: "agent" });
    const resolution = { targetUuid: target.uuid, defense: 14, hit: true, hits: 1, total: 19 };
    const msgId = "atk900bothobs1";
    const cardScope = `sc2D${msgId.slice(-12)}`;
    const msg = env.addMessage(msgId, {
      checkKind: "attack",
      actorUuid: attacker.uuid,
      rawTotal: 19,
      effectiveTotal: 19,
      attackContext: { ranged: true },
      attackResolution: resolution,
      operationRevision: 2
    });

    // Connected GC2 observed both locks as GC1 created them at t = 0.
    env.seedLock(attacker, cardScope, { token: "gm1-card-obs", userId: "gm-1", observe: true });
    env.seedLock(attacker, RESOURCE_LOCK_ID, { token: "gm1-ord-obs", userId: "gm-1", observe: true });

    const opId = `ChatMessage.${msgId}:resolve:rev2:r0`;
    env.journalData.entries[opId] = {
      operationId: opId,
      revision: 2,
      eventId: opId,
      claimToken: "claim-gm1-obs",
      claimOwner: "gm-1-client",
      leaseExpiresAt: env.getNow() + 15_000,
      parentId: null,
      kind: "resolve",
      writer: "gm-1",
      state: OPERATION_STATES.APPLYING,
      dependencies: [],
      receipts: [{ stepId: "write-attack-resolution", status: "complete", at: env.getNow() }],
      workStarted: true,
      workCompleted: false,
      commitOrder: null,
      journalOrder: 1,
      createdAt: env.getNow(),
      updatedAt: env.getNow()
    };
    env.journalData.eventIndex[opId] = opId;

    // At 16s: lease expired, but locks have only been quiet for 16s (< LOCK_QUIET_MS = 30s).
    env.advance(16_000);
    const at16s = await settleAttackResolution(msg, attacker, target, resolution);
    assert.equal(at16s, false);
    assert.equal(env.warnings.length, 1, `expected 1 warning at 16s, got: ${JSON.stringify(env.warnings)}`);
    assert.match(env.warnings[0], /in progress|try again/i);
    assert.equal(env.journalData.entries[opId].state, OPERATION_STATES.INTERRUPTED);

    // At 31s total (+15s more): both observed locks have been quiet for 31s (> 30s), so ONE press finishes!
    env.warnings.length = 0;
    env.advance(15_000);
    const at31s = await settleAttackResolution(msg, attacker, target, resolution);
    assert.deepEqual(at31s, resolution);
    assert.equal(env.warnings.length, 0);
    assert.deepEqual(Object.keys(env.journalData.entries), [opId]);
    assert.equal(env.journalData.entries[opId].state, OPERATION_STATES.COMPLETE);
    assert.equal(msg.flags.spycraft2.successConfirmed, true);
    assert.equal(env.actorRecords.get(attacker.uuid).items.length, 0);
  } finally {
    env.cleanup();
  }
});

test("#900: plain Resolve refusal on a needsReview entry names 'Correct the result…'", async () => {
  const env = setupWorld({ startTime: 2_000_000 });
  try {
    const attacker = env.addActor("npc-nr", { name: "Mercenary", type: "npc" });
    const target = env.addActor("agent-nr", { name: "Agent", type: "agent" });
    const resolution = { targetUuid: target.uuid, defense: 14, hit: true, hits: 1, total: 19 };
    const msgId = "atk900needsrev";
    const msg = env.addMessage(msgId, {
      checkKind: "attack",
      actorUuid: attacker.uuid,
      rawTotal: 19,
      effectiveTotal: 19,
      attackContext: { ranged: true },
      attackResolution: resolution,
      operationRevision: 2
    });
    const opId = `ChatMessage.${msgId}:resolve:rev2:r0`;
    env.journalData.entries[opId] = {
      operationId: opId,
      revision: 3,
      eventId: opId,
      claimToken: "claim-nr",
      claimOwner: "gm-1-client",
      leaseExpiresAt: 0,
      parentId: null,
      kind: "resolve",
      writer: "gm-1",
      state: OPERATION_STATES.NEEDS_REVIEW,
      dependencies: [],
      receipts: [{ stepId: "write-attack-resolution", status: "complete", at: env.getNow() }],
      workStarted: true,
      workCompleted: false,
      commitOrder: null,
      journalOrder: 1,
      createdAt: env.getNow(),
      updatedAt: env.getNow()
    };
    env.journalData.eventIndex[opId] = opId;

    const refused = await settleAttackResolution(msg, attacker, target, resolution);
    assert.equal(refused, false);
    assert.equal(env.warnings.length, 1, `expected one warning, got: ${JSON.stringify(env.warnings)}`);
    assert.match(env.warnings[0], /Correct the result…/);
  } finally {
    env.cleanup();
  }
});
