import { queueRuleState } from "../module/apps/rule-resource-scope.mjs";
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import {
  withLimitedBoost,
  queueCardResources,
  RESOURCE_LOCK_ID,
  RULE_RESOURCE_LOCK_ID,
  GC_RESOURCE_LOCK_ID,
  JOURNAL_RESOURCE_LOCK_ID,
  refreshRuleStateMessage,
  ResourceBusyError,
  isResourceLock,
  queueResources,
  payLockedActionDice,
  runNativeResourceTransaction,
  abandonedLock,
  abandonedBackgroundLock,
  BACKGROUND_LOCK_STALE_MS,
  recoverResourceTransaction,
  periodResourceActors,
  registerLockRecovery,
  CLEAR_LOCK_QUERY,
  HOLDS_LOCK_QUERY,
  LOCK_QUIET_MS,
  LOCK_OFFLINE_QUIET_MS,
  LOCK_FRESH_MS,
  LOCK_BEAT_MS,
  JOURNAL_LOCK_QUIET_MS,
  JOURNAL_LOCK_BEAT_MS,
  JOURNAL_LOCK_FRESH_MS,
  LOCK_WRITE,
  installLockFence,
  lockClock,
  noteLock,
  clearOwnLeftLocks,
  queueResourceScope
} from "../module/services/transactions.mjs";
const records = new Map(),
  warnings = [];
let nonce = 0,
  reads = 0;
globalThis.foundry = { utils: { randomID: () => `token-${++nonce}`, escapeHTML } };
globalThis.game = { user: { id: "owner", isGM: true }, users: { get: () => ({ name: "Owner" }) } };
globalThis.ui = { notifications: { warn: text => warnings.push(text), info: text => text } };
import {
  initializeGCDice,
  adjustGCDice,
  spendGCDice,
  gcDiceStatus,
  gcDiceController,
  recoverGCBookkeeping
} from "../module/services/gc-dice.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";
const copy = structuredClone;
class NativeActor {
  constructor(id, balance = 1, { source = null, uuid = `Actor.${id}`, isToken = false } = {}) {
    this.id = id;
    this.uuid = uuid;
    this.name = id;
    this.documentName = "Actor";
    this.isOwner = true;
    this.isToken = isToken;
    this.updateSource(source ?? { _id: id, system: { actionDice: { value: balance } }, items: [] });
    if (!source) records.set(uuid, copy(this.source));
  }
  updateSource(source) {
    this.source = copy(source);
    this.system = this.source.system;
    this.items = new Map(this.source.items.map(i => [i._id, { ...i, id: i._id }]));
  }
  toObject() {
    return copy(this.source);
  }
  async createEmbeddedDocuments(type, data) {
    const stored = records.get(this.uuid);
    for (const item of data)
      if (stored.items.some(i => i._id === item._id))
        throw Error(`The _id [${item._id}] already exists within the parent collection`);
    stored.items.push(...copy(data));
    this.source.items.push(...copy(data));
    this.items = new Map(this.source.items.map(i => [i._id, { ...i, id: i._id }]));
    return data.map(i => ({ ...copy(i), id: i._id }));
  }
  async deleteEmbeddedDocuments(type, ids) {
    if (this.failCleanup) throw Error("cleanup failed");
    const stored = records.get(this.uuid);
    stored.items = stored.items.filter(i => !ids.includes(i._id));
    this.source.items = this.source.items.filter(i => !ids.includes(i._id));
    this.items = new Map(this.source.items.map(i => [i._id, { ...i, id: i._id }]));
    return ids;
  }
  async updateEmbeddedDocuments(type, updates) {
    const stored = records.get(this.uuid);
    return updates.map(({ _id, ...changes }) => {
      const item = stored.items.find(i => i._id === _id);
      if (!item) throw Error(`Item ${_id} does not exist`);
      const beat = changes["flags.spycraft2.resourceLock.beat"];
      if (beat !== undefined) item.flags.spycraft2.resourceLock.beat = beat;
      return { ...copy(item), id: item._id };
    });
  }
  async update(data) {
    const stored = records.get(this.uuid);
    if (data["system.actionDice.value"] !== undefined) stored.system.actionDice.value = data["system.actionDice.value"];
    this.updateSource(stored);
  }
  static database = {
    get: async (Type, { query }) => {
      reads++;
      const source = records.get(`Actor.${query._id}`);
      return source ? [new NativeActor(query._id, 0, { source })] : [];
    }
  };
}
const lock = token => ({
  _id: RESOURCE_LOCK_ID,
  name: "Resource lock",
  type: "gear",
  system: { quantity: 0, carried: false },
  flags: { spycraft2: { resourceLock: { token, userId: "owner" } } }
});
function reset() {
  records.clear();
  warnings.length = 0;
  reads = 0;
  game.user.isGM = true;
  delete game.spycraft2;
  delete game.settings;
  delete game.actors;
  delete game.scenes;
}
test("network abandoned-lock cleanup requires the querying user's ownership", async () => {
  reset();
  const prior = { CONFIG: globalThis.CONFIG, fromUuid: globalThis.fromUuid, users: game.users };
  try {
    globalThis.CONFIG = { queries: {} };
    game.users = { activeGM: game.user };
    const actor = new NativeActor("cleanup-query");
    actor.testUserPermission = user => user.id === "player";
    globalThis.fromUuid = async uuid => (uuid === actor.uuid ? actor : null);
    const item = lock("abandoned");
    Object.assign(item.flags.spycraft2.resourceLock, {
      background: true,
      started: Date.now() - BACKGROUND_LOCK_STALE_MS - 1
    });
    records.get(actor.uuid).items.push(copy(item));
    actor.updateSource(records.get(actor.uuid));
    registerLockRecovery();
    const handler = CONFIG.queries[CLEAR_LOCK_QUERY];
    const payload = { actorUuid: actor.uuid, scope: RESOURCE_LOCK_ID };
    assert.equal(await handler(payload), false);
    assert.equal(await handler(payload, { user: { id: "outsider" } }), false);
    assert.equal(records.get(actor.uuid).items.length, 1);
    assert.equal(await handler(payload, { user: { id: "player" } }), true);
    assert.equal(records.get(actor.uuid).items.length, 0);
  } finally {
    globalThis.CONFIG = prior.CONFIG;
    globalThis.fromUuid = prior.fromUuid;
    game.users = prior.users;
  }
});

test("two independent clients cannot both spend the same die; server-side embedded uniqueness admits one resource transaction", async () => {
  reset();
  const a = new NativeActor("a"),
    b = new NativeActor("a", 0, { source: copy(records.get("Actor.a")) });
  let performed = 0;
  const run = actor =>
    runNativeResourceTransaction([actor], () => payLockedActionDice(actor, 1, async () => ++performed));
  const results = await Promise.allSettled([run(a), run(b)]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  // The second client waits for the first and asks once more; by then the die is spent, so it is refused.
  assert.ok(results.some(r => r.status === "rejected"));
  assert.equal(performed, 1);
  assert.equal(records.get("Actor.a").system.actionDice.value, 0);
  assert.equal(records.get("Actor.a").items.length, 0);
});
test("a lock another client took a moment earlier is waited out and asked for once more", async () => {
  reset();
  const actor = new NativeActor("a");
  // The other client's lock is on the server but has not reached this client yet; it is released shortly.
  records.get(actor.uuid).items.push(copy(lock("other")));
  setTimeout(() => {
    records.get(actor.uuid).items = [];
  }, 50);
  const result = await runNativeResourceTransaction([actor], async () => "done");
  assert.equal(result, "done");
  assert.equal(records.get(actor.uuid).items.length, 0);
});
test("a bookkeeping lock left by a closed client is cleared by the next transaction", async () => {
  reset();
  const prior = game.users;
  // The client that took these locks is still connected and says it holds them.
  game.users = { get: id => ({ id, name: id, active: true, query: async () => true }) };
  try {
    const actor = new NativeActor("a");
    const leave = (resourceLock, target = actor) => {
      const item = {
        ...lock("old"),
        flags: { spycraft2: { resourceLock: { token: "old", userId: "gone", ...resourceLock } } }
      };
      records.get(target.uuid).items.push(copy(item));
      target.updateSource(records.get(target.uuid));
    };
    // Bookkeeping marks its lock, so a later transaction can tell it apart.
    let seen;
    await runNativeResourceTransaction(
      [actor],
      async () => (seen = records.get(actor.uuid).items[0].flags.spycraft2.resourceLock),
      { background: true }
    );
    assert.equal(seen.background, true);
    await runNativeResourceTransaction(
      [actor],
      async () => (seen = records.get(actor.uuid).items[0].flags.spycraft2.resourceLock)
    );
    assert.equal(seen.background, undefined);
    // Abandoned bookkeeping: the spend goes through and no lock is left.
    leave({ background: true, started: Date.now() - BACKGROUND_LOCK_STALE_MS - 1 });
    assert.equal(
      await runNativeResourceTransaction([actor], () => payLockedActionDice(actor, 1, async () => "paid")),
      "paid"
    );
    assert.equal(records.get(actor.uuid).items.length, 0);
    // Bookkeeping that only just started is still running somewhere: wait for it.
    const fresh = new NativeActor("b");
    leave({ background: true, started: Date.now() }, fresh);
    await assert.rejects(
      runNativeResourceTransaction([fresh], async () => true),
      ResourceBusyError
    );
    assert.equal(abandonedBackgroundLock({ flags: {} }, actor), false);
  } finally {
    game.users = prior;
  }
});
test("an action's lock clears itself once nobody has marked it for a while; never while its client works", async () => {
  reset();
  const prior = game.users,
    clock = lockClock.now;
  let now = 1_000_000;
  lockClock.now = () => now;
  const leave = (target, userId) => {
    const item = {
      ...lock("old"),
      flags: { spycraft2: { resourceLock: { token: "old", userId, started: 5 } } }
    };
    records.get(target.uuid).items.push(copy(item));
    target.updateSource(records.get(target.uuid));
  };
  const busyNow = target =>
    assert.rejects(
      runNativeResourceTransaction([target], async () => true),
      ResourceBusyError
    );
  const users = {
    offline: { id: "offline", active: false },
    reloaded: { id: "reloaded", active: true, query: async () => false },
    working: { id: "working", active: true, query: async () => true },
    silent: {
      id: "silent",
      active: true,
      query: async () => {
        throw Error("timed out");
      }
    },
    owner: { id: "owner", active: true, isSelf: true }
  };
  try {
    game.users = { get: id => users[id] };
    // However old its own timestamp says it is (another machine's clock), a lock first seen now is kept.
    const reloaded = new NativeActor("reloaded");
    leave(reloaded, "reloaded");
    await busyNow(reloaded);
    // Its client reloaded mid-step: nobody marks it, and after the quiet time the next spend goes through.
    now += LOCK_QUIET_MS;
    assert.equal(await runNativeResourceTransaction([reloaded], async () => "paid"), "paid");
    assert.equal(records.get(reloaded.uuid).items.length, 0);
    // The user who took it disconnected: not at once, since their connection may come back.
    const gone = new NativeActor("gone");
    leave(gone, "offline");
    await busyNow(gone);
    now += LOCK_OFFLINE_QUIET_MS;
    assert.equal(await runNativeResourceTransaction([gone], async () => "paid"), "paid");
    // A client still working under it (a dialog open) keeps it: it marks the lock, and says it is still its own.
    const busy = new NativeActor("busy");
    leave(busy, "working");
    await busyNow(busy);
    now += LOCK_QUIET_MS - 1;
    records.get(busy.uuid).items[0].flags.spycraft2.resourceLock.beat = 42;
    busy.updateSource(records.get(busy.uuid));
    await busyNow(busy);
    now += LOCK_QUIET_MS;
    await busyNow(busy);
    assert.equal(records.get(busy.uuid).items.length, 1);
    // A client that does not answer, or this account in another browser, is given up on only after the quiet time.
    for (const [id, userId] of [
      ["quiet", "silent"],
      ["twin", "owner"]
    ]) {
      const target = new NativeActor(id);
      leave(target, userId);
      await busyNow(target);
      now += LOCK_QUIET_MS;
      assert.equal(await runNativeResourceTransaction([target], async () => "paid"), "paid", id);
    }
    // While the clearing client checks it, the holder marks it again: the lock is kept.
    const marked = new NativeActor("marked");
    leave(marked, "reloaded");
    await busyNow(marked);
    now += LOCK_QUIET_MS;
    let asked = 0;
    users.reloaded.query = async () => {
      if (++asked === 2) records.get(marked.uuid).items[0].flags.spycraft2.resourceLock.beat = 99;
      return false;
    };
    await busyNow(marked);
    assert.equal(records.get(marked.uuid).items.length, 1);
  } finally {
    game.users = prior;
    lockClock.now = clock;
  }
});
test("a client answers that it holds a lock while it works under it, and not once it is done", async () => {
  reset();
  const prior = globalThis.CONFIG;
  try {
    globalThis.CONFIG = { queries: {} };
    registerLockRecovery();
    const ask = CONFIG.queries[HOLDS_LOCK_QUERY],
      actor = new NativeActor("holder");
    let during;
    const taken = await runNativeResourceTransaction([actor], async () => {
      const token = records.get(actor.uuid).items[0].flags.spycraft2.resourceLock.token;
      during = [
        await ask({ actorUuid: actor.uuid, scope: RESOURCE_LOCK_ID, token }),
        await ask({ actorUuid: actor.uuid, scope: RESOURCE_LOCK_ID, token: "someone-else" })
      ];
      return token;
    });
    assert.deepEqual(during, [true, false]);
    assert.equal(await ask({ actorUuid: actor.uuid, scope: RESOURCE_LOCK_ID, token: taken }), false);
  } finally {
    globalThis.CONFIG = prior;
  }
});
test("two clients that both still see an abandoned bookkeeping lock cannot both spend the same die", async () => {
  reset();
  const a = new NativeActor("a");
  const old = { ...lock("old") };
  old.flags = {
    spycraft2: {
      resourceLock: {
        token: "old",
        userId: "gone",
        background: true,
        started: Date.now() - BACKGROUND_LOCK_STALE_MS - 1
      }
    }
  };
  records.get(a.uuid).items.push(copy(old));
  a.updateSource(records.get(a.uuid));
  // The second client's copy of the character still shows the old lock throughout.
  const b = new NativeActor("a", 0, { source: copy(records.get("Actor.a")) });
  let performed = 0,
    second;
  const first = await runNativeResourceTransaction([a], () =>
    payLockedActionDice(a, 1, async () => {
      // While the first action runs under its new lock, the second client tries with its cached view.
      second = await runNativeResourceTransaction([b], () => payLockedActionDice(b, 1, async () => ++performed)).catch(
        error => error
      );
      return ++performed;
    })
  );
  assert.equal(first, 1);
  assert.ok(second instanceof ResourceBusyError);
  assert.equal(performed, 1);
  assert.equal(records.get("Actor.a").system.actionDice.value, 0);
  assert.equal(records.get("Actor.a").items.length, 0);
});
test("a client whose lock was given up on while it was away spends nothing when it comes back", async () => {
  reset();
  const actor = new NativeActor("away");
  let performed = false;
  await assert.rejects(
    runNativeResourceTransaction([actor], async () => {
      // While this client was suspended, another cleared its lock and took a new one.
      records.get(actor.uuid).items[0].flags.spycraft2.resourceLock.token = "someone-else";
      return payLockedActionDice(actor, 1, async () => {
        performed = true;
      });
    }),
    ResourceBusyError
  );
  assert.equal(performed, false);
  assert.equal(records.get(actor.uuid).system.actionDice.value, 1);
  // It leaves the other client's lock alone.
  assert.equal(records.get(actor.uuid).items[0].flags.spycraft2.resourceLock.token, "someone-else");
});
test("a client back from a long pause writes nothing under a lock it lost, whatever the step writes", async () => {
  reset();
  // Stands in for Foundry's database backend: every create, update and delete a client sends passes through it.
  const backend = {
    sent: [],
    async update(type, operation) {
      this.sent.push(operation);
      return [];
    }
  };
  installLockFence(backend);
  installLockFence(backend);
  const actor = new NativeActor("paused"),
    clock = lockClock.now;
  let now = 1_000_000;
  lockClock.now = () => now;
  try {
    await assert.rejects(
      runNativeResourceTransaction([actor], async () => {
        // A step that is not an action-die payment (a GC-dice or rule-state write, say) sat suspended past the quiet
        // time, and another client gave the lock up and took its own.
        now += LOCK_QUIET_MS + 1;
        records.get(actor.uuid).items[0].flags.spycraft2.resourceLock.token = "someone-else";
        await backend.update("Actor", { updates: [{ _id: actor.id }] });
      }),
      ResourceBusyError
    );
    assert.deepEqual(backend.sent, []);
    assert.equal(records.get(actor.uuid).items[0].flags.spycraft2.resourceLock.token, "someone-else");
    records.get(actor.uuid).items = [];
    actor.updateSource(records.get(actor.uuid));
    // A lock marked a moment ago writes with no extra read; an older one that is still ours writes after a read.
    await runNativeResourceTransaction([actor], async () => {
      const before = reads;
      await backend.update("Actor", { updates: [] });
      assert.equal(reads, before);
      now += LOCK_FRESH_MS;
      await backend.update("Actor", { updates: [] });
      assert.equal(reads, before + 1);
      // A read is not a mark (other clients' quiet time goes on), so the next write reads again.
      await backend.update("Actor", { updates: [] });
      assert.equal(reads, before + 2);
      // The lock's own writes never wait on the fence.
      await backend.update("Item", { [LOCK_WRITE]: true });
      assert.equal(reads, before + 2);
    });
    assert.equal(backend.sent.length, 4);
    // With no lock held, writes pass straight through.
    const before = reads;
    now += LOCK_QUIET_MS;
    await backend.update("Actor", { updates: [] });
    assert.equal(reads, before);
  } finally {
    lockClock.now = clock;
  }
});
test("a late mark that lands on another client's lock does not count as confirming this client's own", async () => {
  reset();
  const backend = {
    sent: [],
    async update(type, operation) {
      this.sent.push(operation);
      return [];
    }
  };
  installLockFence(backend);
  const actor = new NativeActor("resumed"),
    clock = lockClock.now;
  let now = 2_000_000;
  lockClock.now = () => now;
  mock.timers.enable({ apis: ["setInterval"] });
  try {
    await assert.rejects(
      runNativeResourceTransaction([actor], async () => {
        // Back from a long pause: the lock was given up on and another client holds a new one under the same id.
        now += LOCK_QUIET_MS + 1;
        records.get(actor.uuid).items[0].flags.spycraft2.resourceLock.token = "someone-else";
        // The overdue mark fires first and lands on that other lock.
        mock.timers.tick(LOCK_BEAT_MS);
        for (let i = 0; i < 5; i++) await Promise.resolve();
        await backend.update("Actor", { updates: [] });
      }),
      ResourceBusyError
    );
    assert.deepEqual(backend.sent, []);
  } finally {
    mock.timers.reset();
    lockClock.now = clock;
  }
});
test("a stale client refreshes the committed server balance before validating payment", async () => {
  reset();
  const actor = new NativeActor("a");
  records.get(actor.uuid).system.actionDice.value = 0;
  let performed = false;
  await assert.rejects(
    runNativeResourceTransaction([actor], () =>
      payLockedActionDice(actor, 1, () => {
        performed = true;
      })
    ),
    /Not enough/
  );
  assert.equal(performed, false);
  assert.equal(actor.system.actionDice.value, 0);
  assert.equal(records.get(actor.uuid).items.length, 0);
  assert.ok(reads >= 2);
});
test("an occupied later participant releases every earlier lock without spending any resources", async () => {
  reset();
  const a = new NativeActor("a"),
    b = new NativeActor("b");
  records.get(b.uuid).items.push(lock("other-client"));
  let performed = false;
  await assert.rejects(
    runNativeResourceTransaction([b, a], () => {
      performed = true;
    }),
    ResourceBusyError
  );
  assert.equal(performed, false);
  assert.equal(records.get(a.uuid).items.length, 0);
  assert.equal(records.get(a.uuid).system.actionDice.value, 1);
  assert.equal(records.get(b.uuid).items[0].flags.spycraft2.resourceLock.token, "other-client");
});
test("failed execution refunds the paying actor and removes the transaction lock", async () => {
  reset();
  const actor = new NativeActor("a");
  await assert.rejects(
    runNativeResourceTransaction([actor], () =>
      payLockedActionDice(actor, 1, async () => {
        throw Error("posting failed");
      })
    ),
    /posting failed/
  );
  assert.equal(records.get(actor.uuid).system.actionDice.value, 1);
  assert.equal(records.get(actor.uuid).items.length, 0);
});
test("cleanup failure preserves a committed payment and reports recovery rather than inviting a duplicate retry", async () => {
  reset();
  const actor = new NativeActor("a");
  actor.failCleanup = true;
  const result = await runNativeResourceTransaction([actor], () => payLockedActionDice(actor, 1, async () => true));
  assert.equal(result, true);
  assert.equal(records.get(actor.uuid).system.actionDice.value, 0);
  assert.equal(records.get(actor.uuid).items.length, 1);
  assert.ok(warnings.some(w => /Check the result/.test(w)));
  actor.failCleanup = false;
  await recoverResourceTransaction(actor, { confirmed: true });
  assert.equal(records.get(actor.uuid).items.length, 0);
});
test("cleanup never deletes a replacement lock belonging to a different transaction", async () => {
  reset();
  const actor = new NativeActor("a");
  await runNativeResourceTransaction([actor], async () => {
    records.get(actor.uuid).items = [lock("replacement")];
  });
  assert.equal(records.get(actor.uuid).items[0].flags.spycraft2.resourceLock.token, "replacement");
});
test("at load the GC removes the locks its own previous session left, and no other user's", async () => {
  reset();
  const mine = new NativeActor("m"),
    theirs = new NativeActor("t"),
    working = new NativeActor("w");
  const leave = (target, userId, token) => {
    const item = { ...lock(token), flags: { spycraft2: { resourceLock: { token, userId, started: Date.now() } } } };
    records.get(target.uuid).items.push(copy(item));
    target.updateSource(records.get(target.uuid));
  };
  leave(mine, "owner", "before-reload");
  leave(theirs, "player", "player-token");
  const me = { id: "owner", isGM: true, active: true, isSelf: true };
  const world = {
    user: me,
    users: {
      activeGM: me,
      get: id => (id === "owner" ? me : { id, active: true }),
      [Symbol.iterator]: function* () {}
    },
    actors: [mine, theirs, working]
  };
  await runNativeResourceTransaction([working], async () => {
    // A lock this client holds right now stays.
    assert.equal(await clearOwnLeftLocks(world), 1);
  });
  assert.equal(records.get(mine.uuid).items.length, 0, "the lock left before the reload is gone");
  assert.equal(records.get(theirs.uuid).items.length, 1, "another user's lock waits for its quiet time");
  // Without being the client that clears locks, nothing is removed.
  leave(mine, "owner", "again");
  assert.equal(await clearOwnLeftLocks({ ...world, users: { ...world.users, activeGM: { id: "other" } } }), 0);
  // An unlinked token's actor is not in the world's actors; its left lock goes too.
  const tokenUuid = "Scene.s.Token.u.Actor.u",
    token = new NativeActor("u", 1, { uuid: tokenUuid, isToken: true });
  leave(token, "owner", "token-before-reload");
  class Scene {
    static database = {
      get: async () => [
        {
          tokens: new Map([
            ["u", { actor: new NativeActor("u", 1, { source: records.get(tokenUuid), uuid: tokenUuid }) }]
          ])
        }
      ]
    };
  }
  token.token = { id: "u", parent: Object.assign(new Scene(), { id: "s", documentName: "Scene" }) };
  assert.equal(await clearOwnLeftLocks({ ...world, actors: [], scenes: [{ tokens: [{ actor: token }] }] }), 1);
  assert.equal(records.get(token.uuid).items.length, 0, "the token actor's left lock is gone");
});
test("recovery requires the GC and cannot clear a transaction still running in this client", async () => {
  reset();
  const actor = new NativeActor("a");
  await runNativeResourceTransaction([actor], async () => {
    await assert.rejects(recoverResourceTransaction(actor, { confirmed: true }), /still executing/);
  });
  game.user.isGM = false;
  await assert.rejects(recoverResourceTransaction(actor, { confirmed: true }), /Only the GC/);
  game.user.isGM = true;
});
test("unlinked-token balances refresh from the Scene ActorDelta instead of the base actor", async () => {
  reset();
  const uuid = "Scene.s.Token.t.Actor.base",
    actor = new NativeActor("base", 1, { uuid, isToken: true });
  records.get(uuid).system.actionDice.value = 0;
  class Scene {
    static database = {
      get: async () => [
        { tokens: new Map([["t", { actor: new NativeActor("base", 0, { source: records.get(uuid), uuid }) }]]) }
      ]
    };
  }
  actor.token = { id: "t", parent: Object.assign(new Scene(), { id: "s", documentName: "Scene" }) };
  await assert.rejects(
    runNativeResourceTransaction([actor], () => payLockedActionDice(actor, 1, async () => true)),
    /Not enough/
  );
  assert.equal(actor.system.actionDice.value, 0);
  assert.equal(records.get(uuid).items.length, 0);
});
test("multi-actor local barriers serialize reciprocal payments and ordinary spending without nested-queue deadlocks", async () => {
  reset();
  const a = new NativeActor("a", 3),
    b = new NativeActor("b", 3),
    order = [];
  game.spycraft2 = { resourceLocks: { run: runNativeResourceTransaction } };
  await Promise.all([
    queueResources([a, b], () =>
      payLockedActionDice(a, 1, async () => {
        order.push("first");
      })
    ),
    queueResources([b, a], () =>
      payLockedActionDice(b, 1, async () => {
        order.push("second");
      })
    ),
    queueResources([a], () =>
      payLockedActionDice(a, 1, async () => {
        order.push("third");
      })
    )
  ]);
  assert.deepEqual(order, ["first", "second", "third"]);
  assert.equal(records.get(a.uuid).system.actionDice.value, 1);
  assert.equal(records.get(b.uuid).system.actionDice.value, 2);
});
test("stored message flags refresh with the actor so a previously activated critical cannot be paid twice", async () => {
  reset();
  const actor = new NativeActor("a");
  let performed = false;
  class Message {
    constructor(flags) {
      this.id = "m";
      this.documentName = "ChatMessage";
      this.flags = flags;
    }
    toObject() {
      return { flags: this.flags };
    }
    updateSource(source) {
      this.flags = copy(source.flags);
    }
    static database = { get: async () => [new Message({ spycraft2: { criticalSuccess: true } })] };
  }
  const message = new Message({ spycraft2: { criticalSuccess: false } });
  await runNativeResourceTransaction(
    [actor],
    async () => {
      if (!message.flags.spycraft2.criticalSuccess) {
        performed = true;
        await payLockedActionDice(actor, 1, async () => true);
      }
    },
    { messages: [message] }
  );
  assert.equal(performed, false);
  assert.equal(records.get(actor.uuid).system.actionDice.value, 1);
});
test("transaction metadata is hidden only for its reserved ID and valid lock token, never an ordinary gear item", () => {
  assert.match(RESOURCE_LOCK_ID, /^[a-zA-Z0-9]{16}$/);
  assert.match(GC_RESOURCE_LOCK_ID, /^[a-zA-Z0-9]{16}$/);
  assert.equal(isResourceLock({ ...lock("token"), id: RESOURCE_LOCK_ID }), true);
  assert.equal(isResourceLock({ id: RESOURCE_LOCK_ID, type: "gear" }), false);
  assert.equal(isResourceLock({ ...lock("token"), id: "other" }), false);
});

class Values extends Map {
  [Symbol.iterator]() {
    return this.values();
  }
}
function nativeGC() {
  reset();
  const server = new Map(),
    cache = new Map();
  class Setting {
    constructor(key, value = {}, id = null) {
      this.key = key;
      this.value = copy(value);
      this.id = id;
    }
    toObject() {
      return { _id: this.id, key: this.key, value: copy(this.value) };
    }
    updateSource(data) {
      this.id = data._id;
      this.key = data.key;
      this.value = copy(data.value);
    }
    static database = {
      get: async (_type, { query }) => {
        const row = server.get(query.key);
        return row ? [new Setting(query.key, row.value, row._id)] : [];
      }
    };
  }
  const get = key => {
    if (!cache.has(key)) cache.set(key, new Setting(key));
    return cache.get(key);
  };
  game.settings = {
    get: (ns, key, options = {}) => {
      const doc = get(`${ns}.${key}`);
      return options.document ? doc : doc.value;
    },
    set: async (ns, key, value) => {
      const name = `${ns}.${key}`,
        row = { _id: `setting-${key}`, key: name, value: copy(value) };
      server.set(name, row);
      get(name).updateSource(row);
      return copy(value);
    },
    storage: {
      get: () => ({
        set: (id, doc) => cache.set(doc.key, doc),
        delete: id => {
          for (const [key, doc] of cache) if (doc.id === id) cache.delete(key);
        }
      })
    }
  };
  game.spycraft2 = { resourceLocks: { native: true, run: runNativeResourceTransaction } };
  const a = new NativeActor("a"),
    b = new NativeActor("b");
  a._stats = { createdTime: 1 };
  b._stats = { createdTime: 2 };
  game.actors = new Values([
    [a.id, a],
    [b.id, b]
  ]);
  return { a, b, server, cache };
}
test("native GC transactions bind one existing bookkeeping actor and refresh server currency before each spend", async () => {
  const { a, server } = nativeGC();
  await game.settings.set("spycraft2", "usagePeriods", { session: "s" });
  const initial = await initializeGCDice({ playersPresent: 0, caliber: 1 });
  assert.equal(initial.controllerId, a.id);
  assert.equal(initial.value, 2);
  server.get("spycraft2.gcActionDice").value.value = 1;
  const outcomes = await Promise.allSettled([adjustGCDice(-1, "First spend"), adjustGCDice(-1, "Second spend")]);
  assert.equal(outcomes.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(gcDiceStatus().value, 0);
  assert.equal(records.get(a.uuid).items.length, 0);
});
test("a GC critical already holding the shared controller does not enter a nested queue or deadlock behind an adjustment", async () => {
  const { a, b } = nativeGC();
  await game.settings.set("spycraft2", "usagePeriods", { session: "s" });
  await initializeGCDice({ playersPresent: 0, caliber: 1 });
  await adjustGCDice(-1, "Fixture balance one");
  const critical = queueResources([a, b], () => spendGCDice(1, async () => true));
  const award = adjustGCDice(1, "Later award");
  const result = await Promise.all([critical, award]);
  assert.equal(result[0], true);
  assert.equal(gcDiceStatus().value, 1);
  assert.equal(records.get(a.uuid).items.length, 0);
  assert.equal(records.get(b.uuid).items.length, 0);
});
test("removing the GC bookkeeping actor blocks spending; explicit recovery rebinds it without refilling currency", async () => {
  const { a, b } = nativeGC();
  await game.settings.set("spycraft2", "usagePeriods", { session: "s" });
  await initializeGCDice({ playersPresent: 0, caliber: 1 });
  await adjustGCDice(-1, "Fixture balance one");
  game.actors.delete(a.id);
  records.delete(a.uuid);
  await assert.rejects(adjustGCDice(-1, "Unavailable controller"), /removed/);
  await assert.rejects(recoverGCBookkeeping(), /stopped/);
  await recoverGCBookkeeping({ confirmed: true });
  assert.equal(gcDiceController().id, b.id);
  assert.equal(gcDiceStatus().value, 1);
  assert.equal(gcDiceStatus().session, "s");
});
test("a session change on the server expires a stale client’s GC pool before any further payment", async () => {
  const { server } = nativeGC();
  await game.settings.set("spycraft2", "usagePeriods", { session: "s" });
  await initializeGCDice({ playersPresent: 0, caliber: 1 });
  server.get("spycraft2.usagePeriods").value.session = "next";
  let performed = false;
  await assert.rejects(
    spendGCDice(1, async () => {
      performed = true;
    }),
    /Set up the GC action dice/
  );
  assert.equal(performed, false);
  assert.equal(gcDiceStatus().current, false);
  assert.equal(server.get("spycraft2.gcActionDice").value.value, 2);
});
test("period transitions include distinct unlinked agent tokens and do not reset usage while a resource action is still executing", async () => {
  const { a } = nativeGC();
  await game.settings.set("spycraft2", "usagePeriods", { session: "s" });
  const synthetic = new NativeActor("token", 1, { uuid: "Scene.s.Token.t.Actor.token", isToken: true });
  synthetic.type = "agent";
  game.scenes = [{ tokens: [{ actor: a }, { actor: synthetic }] }];
  const actors = periodResourceActors();
  assert.equal(actors.filter(actor => actor.uuid === a.uuid).length, 1);
  assert.ok(actors.includes(synthetic));
  let release;
  const gate = new Promise(resolve => {
      release = resolve;
    }),
    action = queueResources([a], () => payLockedActionDice(a, 1, () => gate));
  const transition = queueResources([a], () => game.settings.set("spycraft2", "usagePeriods", { session: "next" }));
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(game.settings.get("spycraft2", "usagePeriods").session, "s");
  release(true);
  await Promise.all([action, transition]);
  assert.equal(game.settings.get("spycraft2", "usagePeriods").session, "next");
});

test("a base actor and its unlinked token can participate in one period transaction without conflicting on the inherited mutex", async () => {
  reset();
  const root = new NativeActor("a"),
    uuid = "Scene.s.Token.t.Actor.a",
    token = new NativeActor("a", 1, { uuid, isToken: true });
  class Scene {
    static database = {
      get: async () => {
        const source = copy(records.get(uuid));
        source.items = [...copy(records.get(root.uuid).items), ...source.items];
        return [{ tokens: new Map([["t", { actor: new NativeActor("a", 0, { source, uuid }) }]]) }];
      }
    };
  }
  token.token = { id: "t", actorId: "a", parent: Object.assign(new Scene(), { id: "s", documentName: "Scene" }) };
  let performed = false;
  await runNativeResourceTransaction([token, root], async () => {
    performed = true;
    await assert.rejects(recoverResourceTransaction(token, { confirmed: true }), /still executing/);
  });
  assert.equal(performed, true);
  assert.equal(records.get(root.uuid).items.length, 0);
  assert.equal(records.get(uuid).items.length, 0);
});
test("an unrelated character resource action and GC pool adjustment use independent mutex scopes", async () => {
  const { a } = nativeGC();
  await game.settings.set("spycraft2", "usagePeriods", { session: "s" });
  await initializeGCDice({ playersPresent: 0, caliber: 1 });
  await queueResources([a], async () => {
    const pool = await adjustGCDice(1, "Concurrent independent award");
    assert.equal(pool.value, 3);
  });
  assert.equal(gcDiceStatus().value, 3);
  assert.equal(records.get(a.uuid).items.length, 0);
});

test("a stored roll cannot switch its acting character while a transaction is being prepared", async () => {
  reset();
  const actor = new NativeActor("a");
  let performed = false;
  class Message {
    constructor(actorUuid) {
      this.id = "m";
      this.documentName = "ChatMessage";
      this.flags = { spycraft2: { actorUuid } };
    }
    toObject() {
      return { flags: this.flags };
    }
    updateSource(source) {
      this.flags = copy(source.flags);
    }
    static database = { get: async () => [new Message("Actor.other")] };
  }
  const message = new Message(actor.uuid);
  await assert.rejects(
    runNativeResourceTransaction(
      [actor],
      async () => {
        performed = true;
      },
      { messages: [message] }
    ),
    /acting character changed/
  );
  assert.equal(performed, false);
  assert.equal(records.get(actor.uuid).items.length, 0);
});

test("recovering expired GC bookkeeping preserves its old session and never initializes a zero pool for the new session", async () => {
  const { server } = nativeGC();
  await game.settings.set("spycraft2", "usagePeriods", { session: "old" });
  await initializeGCDice({ playersPresent: 0, caliber: 1 });
  await game.settings.set("spycraft2", "usagePeriods", { session: "new" });
  await recoverGCBookkeeping({ confirmed: true });
  const stored = server.get("spycraft2.gcActionDice").value;
  assert.equal(stored.session, "old");
  assert.equal(stored.value, 2);
  assert.equal(gcDiceStatus().current, false);
  const current = await initializeGCDice({ playersPresent: 1, caliber: 1 });
  assert.equal(current.session, "new");
  assert.equal(current.value, 3);
});

test("GC bookkeeping bootstrap chooses the same parent for tied creation times independently of browser collation", async () => {
  nativeGC();
  const upper = new NativeActor("Aaaaaaaaaaaaaaaa"),
    lower = new NativeActor("aaaaaaaaaaaaaaaa");
  upper._stats = lower._stats = { createdTime: 1 };
  game.actors = new Values([
    [lower.id, lower],
    [upper.id, upper]
  ]);
  await game.settings.set("spycraft2", "usagePeriods", { session: "s" });
  const pool = await initializeGCDice({ playersPresent: 0, caliber: 1 });
  assert.equal(pool.controllerId, upper.id);
});

test("a ready world cannot silently fall back to client-only spending if its transaction service is unavailable", async () => {
  reset();
  game.ready = true;
  const actor = new NativeActor("a");
  let performed = false;
  try {
    await assert.rejects(
      queueResources([actor], async () => {
        performed = true;
      }),
      /service is unavailable/
    );
    await assert.rejects(initializeGCDice({ playersPresent: 1, caliber: 1 }), /service is unavailable/);
    assert.equal(performed, false);
    assert.equal(records.get(actor.uuid).system.actionDice.value, 1);
  } finally {
    delete game.ready;
  }
});
test("the low-level paying gateway rejects Shaken IV and invalid sources without a debit or callback", async () => {
  for (const state of [
    { conditionContext: { shakenGrade: 4 } },
    { shakenState: { sourceKind: "effects", needsReview: true, grade: null } }
  ]) {
    const a = new NativeActor("shaken" + ++nonce, 2);
    Object.assign(a.system, state);
    let called = false;
    await assert.rejects(
      payLockedActionDice(a, 1, async () => {
        called = true;
      }),
      /Shaken/
    );
    assert.equal(called, false);
    assert.equal(a.system.actionDice.value, 2);
  }
});
test("native rule scope refreshes a stale server-side counter reservation before its callback and requires the held rule mutex", async () => {
  reset();
  const a = new NativeActor("rule-message"),
    server = { spycraft2: { actorUuid: a.uuid, tripCounterUse: { id: "other-client", state: "reserved" } } };
  let messageReads = 0;
  class Message {
    constructor(flags) {
      this.id = "rule-card";
      this.documentName = "ChatMessage";
      this.flags = copy(flags);
    }
    toObject() {
      return { flags: this.flags };
    }
    updateSource(s) {
      this.flags = copy(s.flags);
    }
    static database = {
      get: async () => {
        messageReads++;
        return [new Message(server)];
      }
    };
  }
  const m = new Message({ spycraft2: { actorUuid: a.uuid } });
  await assert.rejects(refreshRuleStateMessage(a, m), /rule-state lock/);
  assert.equal(messageReads, 0);
  game.spycraft2 = { resourceLocks: { native: true } };
  let wouldRepeat = false;
  await queueRuleState(
    a,
    () => {
      wouldRepeat = !m.flags.spycraft2.tripCounterUse;
    },
    { messages: [m, m] }
  );
  assert.equal(wouldRepeat, false);
  assert.equal(m.flags.spycraft2.tripCounterUse.id, "other-client");
  assert.equal(messageReads, 1);
  assert.equal(records.get(a.uuid).items.length, 0);
  assert.equal(a.items.has(RULE_RESOURCE_LOCK_ID), false);
});
test("native rule-message refresh rejects changed actor identity and newly secret cards before performing an outcome", async () => {
  for (const kind of ["actor", "secret"]) {
    reset();
    const a = new NativeActor("rule-identity-" + kind);
    class Message {
      constructor(actorUuid, blind = false) {
        this.id = "rule-card";
        this.documentName = "ChatMessage";
        this.flags = { spycraft2: { actorUuid } };
        this.blind = blind;
      }
      toObject() {
        return { flags: this.flags, blind: this.blind };
      }
      updateSource(s) {
        this.flags = copy(s.flags);
        this.blind = s.blind;
      }
      static database = {
        get: async () => [new Message(kind === "actor" ? "Actor.foreign" : a.uuid, kind === "secret")]
      };
    }
    const m = new Message(a.uuid);
    game.spycraft2 = { resourceLocks: { native: true } };
    game.user.isGM = kind !== "secret";
    let performed = false;
    await assert.rejects(
      queueRuleState(
        a,
        () => {
          performed = true;
        },
        { messages: [m] }
      ),
      kind === "actor" ? /acting character changed/ : /GC resolves secret/
    );
    assert.equal(performed, false);
    assert.equal(records.get(a.uuid).items.length, 0);
  }
});

test("a server id collision reads as a plain retry message", async () => {
  const { plainErrorMessage } = await import("../module/error-notices.mjs");
  const text = plainErrorMessage(new Error("The _id [sc2ResourceLock1] already exists within the parent collection"));
  assert.doesNotMatch(text, /sc2ResourceLock1|_id/);
  assert.match(text, /Try again/);
  assert.equal(plainErrorMessage("Roll the save first."), "Roll the save first.");
});

function cardFixture(actor, checkKind, refresh, defaultId) {
  return class Card {
    constructor(id = defaultId, fields = {}) {
      this.id = id;
      this.documentName = "ChatMessage";
      this.flags = { spycraft2: { actorUuid: actor.uuid, checkKind, ...fields } };
    }
    static database = { get: async (_, { query }) => [new Card(query._id, refresh(query._id))] };
    toObject() {
      return { flags: copy(this.flags) };
    }
    updateSource(data) {
      this.flags = copy(data.flags);
    }
  };
}
test("separate damage card scopes refresh another client's spend and leave other hits independent", async () => {
  reset();
  const a = new NativeActor("damage");
  game.spycraft2 = { resourceLocks: { native: true } };
  const first = "aaaa111122223333",
    second = "aaaa111122224444";
  const Message = cardFixture(a, "damage", id => ({ boostSpent: Number(id === first) }));
  const m = new Message(first),
    other = new Message(second);
  await withLimitedBoost(a, m, async () => {
    assert.equal(m.flags.spycraft2.boostSpent, 1);
    assert.equal(a.items.has(RESOURCE_LOCK_ID), false);
    await withLimitedBoost(a, other, async () => {
      assert.equal(other.flags.spycraft2.boostSpent, 0);
      assert.equal(records.get(a.uuid).items.length, 2);
    });
  });
  assert.equal(records.get(a.uuid).items.length, 0);
  reset();
});

test("competing Generous requests refresh the same skill card before another donor pays", async () => {
  reset();
  game.spycraft2 = { resourceLocks: { native: true } };
  const a = new NativeActor("recipient"),
    id = "abcde12345678900";
  const donor = new NativeActor("first", 1);
  globalThis.fromUuidSync = id => (id === donor.uuid ? donor : a);
  records.get(donor.uuid).system.actionDice.value = 0;
  let paid = 0;
  const Message = cardFixture(a, "skill", () => (paid ? { generousBoost: { donorUuid: "Actor.first" } } : {}), id);
  const donate = () =>
    withLimitedBoost(
      a,
      new Message(),
      async () => {
        assert.equal(donor.system.actionDice.value, 0);
        paid++;
        return true;
      },
      { generous: true, donor }
    );
  await Promise.all([donate(), donate()]);
  assert.equal(paid, 1);
  assert.equal(donor.system.actionDice.value, 0);
  game.spycraft2.resourceLocks.run = runNativeResourceTransaction;
  const order = [];
  await Promise.all([
    withLimitedBoost(a, new Message(), async () => {
      await new Promise(r => setTimeout(r, 15));
      order.push("boost");
    }),
    queueCardResources([a], () => order.push("reservation"), { messages: [new Message()] })
  ]);
  assert.deepEqual(order, ["boost", "reservation"]);
  assert.equal(records.get(a.uuid).items.length, 0);
  reset();
});

test("recoverGCBookkeeping clears a stuck journal lock on the previous controller as well as the GC pool lock", async () => {
  const { a } = nativeGC();
  await game.settings.set("spycraft2", "usagePeriods", { session: "s" });
  await initializeGCDice({ playersPresent: 0, caliber: 1 });
  const stuck = { ...lock("other-client"), _id: JOURNAL_RESOURCE_LOCK_ID, id: JOURNAL_RESOURCE_LOCK_ID };
  records.get(a.uuid).items.push(stuck);
  a.items.set(JOURNAL_RESOURCE_LOCK_ID, stuck);
  await recoverGCBookkeeping({ confirmed: true });
  assert.equal(records.get(a.uuid).items.length, 0);
  reset();
});

test("#918: JOURNAL_RESOURCE_LOCK_ID uses shorter quiet/beat/fresh timeouts while other lock scopes keep 30s/10s/15s", async () => {
  reset();
  assert.equal(JOURNAL_LOCK_QUIET_MS, 8_000);
  assert.equal(JOURNAL_LOCK_BEAT_MS, 2_500);
  assert.equal(JOURNAL_LOCK_FRESH_MS, 4_000);
  assert.equal(LOCK_QUIET_MS, 30_000);
  assert.equal(LOCK_BEAT_MS, 10_000);
  assert.equal(LOCK_FRESH_MS, 15_000);

  const priorUsers = game.users;
  const clock = lockClock.now;
  let now = 5_000_000;
  lockClock.now = () => now;
  const users = {
    offline: { id: "offline", active: false },
    reloaded: { id: "reloaded", active: true, query: async () => false }
  };
  try {
    game.users = { get: id => users[id] };
    const seed = (actor, scope, userId) => {
      const item = {
        ...lock("old"),
        _id: scope,
        id: scope,
        parent: actor,
        flags: { spycraft2: { resourceLock: { token: `tok-${scope}-${userId}`, userId, started: now } } }
      };
      records.get(actor.uuid).items.push(copy(item));
      actor.updateSource(records.get(actor.uuid));
      noteLock(item, now);
      return actor.items.get(scope);
    };

    // Journal lock clears at JOURNAL_LOCK_QUIET_MS (8s) for both offline and reloaded holders.
    for (const userId of ["offline", "reloaded"]) {
      const actor = new NativeActor(`journal-quiet-${userId}`);
      seed(actor, JOURNAL_RESOURCE_LOCK_ID, userId);
      now += JOURNAL_LOCK_QUIET_MS - 1;
      await assert.rejects(
        queueResourceScope(actor, JOURNAL_RESOURCE_LOCK_ID, async () => "early", { throwBusy: true }),
        ResourceBusyError
      );
      now += 1;
      const result = await queueResourceScope(actor, JOURNAL_RESOURCE_LOCK_ID, async () => "cleared", {
        throwBusy: true
      });
      assert.equal(result, "cleared");
      assert.equal(records.get(actor.uuid).items.length, 0);
    }

    // Ordinary, GC, rule, and card locks remain protected until LOCK_QUIET_MS (30s).
    const cardScope = "sc2D123456789012";
    for (const scope of [RESOURCE_LOCK_ID, GC_RESOURCE_LOCK_ID, RULE_RESOURCE_LOCK_ID, cardScope]) {
      const actor = new NativeActor(`other-quiet-${scope}`);
      const item = seed(actor, scope, "offline");
      const start = now;
      assert.equal(await abandonedLock(item, actor, scope, start + JOURNAL_LOCK_QUIET_MS), false, `${scope} at 8s`);
      assert.equal(await abandonedLock(item, actor, scope, start + LOCK_QUIET_MS - 1), false, `${scope} at 29.999s`);
      assert.equal(await abandonedLock(item, actor, scope, start + LOCK_QUIET_MS), true, `${scope} at 30s`);
    }
  } finally {
    game.users = priorUsers;
    lockClock.now = clock;
  }
});

test("#918: JOURNAL_RESOURCE_LOCK_ID heartbeats every JOURNAL_LOCK_BEAT_MS and fences at JOURNAL_LOCK_FRESH_MS", async () => {
  reset();
  const backend = {
    sent: [],
    async update(_type, operation) {
      this.sent.push(operation);
      return [];
    }
  };
  installLockFence(backend);
  const actor = new NativeActor("journal-fence");
  const clock = lockClock.now;
  let now = 6_000_000;
  lockClock.now = () => now;
  mock.timers.enable({ apis: ["setInterval"] });
  try {
    await queueResourceScope(
      actor,
      JOURNAL_RESOURCE_LOCK_ID,
      async () => {
        const beforeReads = reads;
        await backend.update("Setting", { updates: [] });
        assert.equal(reads, beforeReads, "fresh journal lock writes without re-reading");

        // Heartbeat fires at JOURNAL_LOCK_BEAT_MS (2.5s), before LOCK_BEAT_MS (10s).
        now += JOURNAL_LOCK_BEAT_MS;
        mock.timers.tick(JOURNAL_LOCK_BEAT_MS);
        for (let i = 0; i < 5; i++) await Promise.resolve();
        assert.equal(
          records.get(actor.uuid).items[0].flags.spycraft2.resourceLock.beat,
          now,
          "journal lock must mark its beat at JOURNAL_LOCK_BEAT_MS"
        );

        // Advancing by JOURNAL_LOCK_FRESH_MS (4s) without another beat triggers a fence read.
        now += JOURNAL_LOCK_FRESH_MS;
        await backend.update("Setting", { updates: [] });
        assert.equal(reads, beforeReads + 1, "journal lock must re-check server at JOURNAL_LOCK_FRESH_MS");
      },
      { throwBusy: true }
    );

    // Ordinary RESOURCE_LOCK_ID does NOT fence at JOURNAL_LOCK_FRESH_MS; it waits until LOCK_FRESH_MS.
    await runNativeResourceTransaction([actor], async () => {
      const beforeReads = reads;
      now += JOURNAL_LOCK_FRESH_MS;
      await backend.update("Actor", { updates: [] });
      assert.equal(reads, beforeReads, "ordinary lock must remain fresh at JOURNAL_LOCK_FRESH_MS");
      now += LOCK_FRESH_MS - JOURNAL_LOCK_FRESH_MS;
      await backend.update("Actor", { updates: [] });
      assert.equal(reads, beforeReads + 1, "ordinary lock must fence at LOCK_FRESH_MS");
    });
  } finally {
    mock.timers.reset();
    lockClock.now = clock;
  }
});
