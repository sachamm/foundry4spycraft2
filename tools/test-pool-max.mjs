import test from "node:test";
import assert from "node:assert/strict";
import { poolMaxPlan, newAgentPoolMax, followedValue, poolRules } from "../module/rules/pool-max.mjs";

const pools = (vitality, wounds, actionDice) => ({
  vitality: { value: vitality[0], max: vitality[1] },
  wounds: { value: wounds[0], max: wounds[1] },
  actionDice: { value: actionDice[0], max: actionDice[1] }
});

test("a new blank agent records empty maximums and then starts every pool at the Career Level 0 maximum", () => {
  const seen = newAgentPoolMax(pools([0, 0], [0, 0], [0, 0]));
  assert.deepEqual(seen, { vitality: 0, wounds: 0, actionDice: 0 });
  // Level 0: flat 6 vitality, wounds equal to Constitution, 2 action dice.
  assert.deepEqual(poolMaxPlan(pools([0, 6], [0, 10], [0, 2]), seen), {
    "system.vitality.value": 6,
    "system.wounds.value": 10,
    "system.actionDice.value": 2,
    "flags.spycraft2.poolMax": { vitality: 6, wounds: 10, actionDice: 2 }
  });
});

test("a copy of a played character keeps the values it already holds", () => {
  const seen = newAgentPoolMax(pools([12, 0], [7, 0], [3, 0]));
  assert.deepEqual(seen, {});
  assert.deepEqual(poolMaxPlan(pools([12, 30], [7, 14], [3, 4]), seen), {
    "flags.spycraft2.poolMax": { vitality: 30, wounds: 14, actionDice: 4 }
  });
});

test("an existing agent with no record keeps its values and only records its maximums", () => {
  for (const seen of [undefined, null, {}])
    assert.deepEqual(poolMaxPlan(pools([3, 30], [2, 14], [0, 4]), seen), {
      "flags.spycraft2.poolMax": { vitality: 30, wounds: 14, actionDice: 4 }
    });
});

test("nothing is written while the maximums are unchanged", () => {
  assert.deepEqual(poolMaxPlan(pools([3, 30], [2, 14], [9, 4]), { vitality: 30, wounds: 14, actionDice: 4 }), {});
});

test("each build choice that raises a maximum raises the current value by the same amount", () => {
  let system = pools([6, 6], [10, 10], [2, 2]),
    seen = { vitality: 6, wounds: 10, actionDice: 2 };
  const step = (vitalityMax, woundsMax, diceMax) => {
    system.vitality.max = vitalityMax;
    system.wounds.max = woundsMax;
    system.actionDice.max = diceMax;
    const patch = poolMaxPlan(system, seen);
    for (const key of ["vitality", "wounds", "actionDice"])
      if (Object.hasOwn(patch, `system.${key}.value`)) system[key].value = patch[`system.${key}.value`];
    seen = patch["flags.spycraft2.poolMax"] ?? seen;
  };
  step(12, 10, 3); // first class level
  step(13, 12, 3); // Constitution raised in the point buy
  step(16, 12, 4); // a feat adds vitality and a starting die
  assert.deepEqual([system.vitality.value, system.wounds.value, system.actionDice.value], [16, 12, 4]);
  step(13, 12, 3); // the feat is taken back
  assert.deepEqual([system.vitality.value, system.wounds.value, system.actionDice.value], [13, 12, 3]);
});

test("a hurt character who gains maximum keeps the damage taken instead of healing to full", () => {
  assert.equal(followedValue("vitality", 10, 8, 38), 18);
  assert.equal(followedValue("wounds", 4, 2, 16), 6);
  // A value never rises past its maximum, and one already above it is not pulled down by a rise.
  assert.equal(followedValue("vitality", 30, 8, 32), 32);
  assert.equal(followedValue("vitality", 40, 2, 32), 40);
  // Action dice can be held past the starting count (awards), so their rise is not capped.
  assert.equal(followedValue("actionDice", 5, 1, 4), 6);
});

test("a falling maximum takes the same amount away but never empties a pool or knocks a character out", () => {
  assert.equal(followedValue("vitality", 20, -8, 22), 12);
  assert.equal(followedValue("vitality", 5, -8, 22), 0);
  assert.equal(followedValue("wounds", 5, -8, 6), 1);
  assert.equal(followedValue("wounds", 0, -2, 8), 0);
  assert.equal(followedValue("wounds", -3, -2, 8), -3);
  assert.equal(followedValue("actionDice", 1, -2, 2), 0);
});

test("a pool without a usable value or maximum is skipped and keeps what was recorded for it", () => {
  const system = pools([3, 30], [2, 14], [1, 4]);
  system.wounds.max = undefined;
  assert.deepEqual(poolMaxPlan(system, { vitality: 20, wounds: 12, actionDice: 4 }), {
    "system.vitality.value": 13,
    "flags.spycraft2.poolMax": { vitality: 30, wounds: 12, actionDice: 4 }
  });
});

let actorSequence = 0;
globalThis.Actor = class {
  constructor() {
    this.id = `actor${++actorSequence}`;
    this.uuid = `Actor.${this.id}`;
    game.actors.set(this.id, this);
    this.type = "agent";
    this.isOwner = true;
    this.flags = { other: { keep: true } };
    this.system = pools([0, 6], [0, 10], [0, 2]);
    this.items = [];
    this.updates = [];
  }
  async _preCreate() {}
  updateSource(patch) {
    this.source = structuredClone(patch);
    if (patch.flags) this.flags = structuredClone(patch.flags);
  }
  async update(patch) {
    for (const [path, value] of Object.entries(patch)) {
      const keys = path.split(".");
      let target = this;
      for (const key of keys.slice(0, -1)) target = target[key] ??= {};
      target[keys.at(-1)] = structuredClone(value);
    }
    this.updates.push(patch);
    return this;
  }
};
globalThis.game = {
  actors: new Map(),
  user: { isGM: true },
  settings: { get: () => undefined },
  time: { worldTime: 0 }
};
globalThis.foundry = { utils: { randomID: () => "id" } };
globalThis.ui = { notifications: { warn: () => null } };
const { SpycraftActor } = await import("../module/documents/actor.mjs");
await import("../module/apps/actor-prompts/index.mjs");
const { followPoolMax, schedulePoolMax } = await import("../module/apps/pool-max.mjs");

test("preparing an unlinked actor defers pool writes without re-entering the token actor getter", async t => {
  const actor = new SpycraftActor();
  actor.isToken = true;
  const scene = { id: "scene", tokens: new Map() };
  const users = game.users;
  game.users = { activeGM: game.user };
  t.after(() => (game.users = users));
  let materialized = false;
  let preparing = false;
  const token = {
    id: "token",
    parent: scene,
    actorLink: false,
    get actor() {
      assert.ok(!preparing, "re-entered token.actor during materialization");
      if (!materialized) {
        preparing = true;
        schedulePoolMax(actor);
        preparing = false;
        materialized = true;
      }
      return actor;
    }
  };
  actor.token = token;
  scene.tokens.set(token.id, token);
  game.scenes = new Map([[scene.id, scene]]);
  assert.equal(token.actor, actor);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(actor.updates.length, 1);
});

test("pool bookkeeping ignores unsaved previews, detached database copies and removed actors, but follows a live synthetic token", async () => {
  const a = new SpycraftActor();
  const detached = Object.assign(Object.create(Object.getPrototypeOf(a)), a, { updates: [] });
  assert.equal(followPoolMax(detached), null);
  const preview = Object.assign(Object.create(Object.getPrototypeOf(a)), a, { id: null, uuid: null, updates: [] });
  assert.equal(followPoolMax(preview), null);
  game.actors.delete(a.id);
  assert.equal(followPoolMax(a), null);
  const tokenActor = new SpycraftActor();
  tokenActor.isToken = true;
  const scene = { id: "scene", tokens: new Map() };
  const token = { id: "token", parent: scene, actor: tokenActor };
  tokenActor.token = token;
  scene.tokens.set(token.id, token);
  game.scenes = new Map([[scene.id, scene]]);
  token.actor = detached;
  assert.equal(followPoolMax(tokenActor), null, "the live token now has a different actor");
  token.actor = tokenActor;
  assert.ok(await followPoolMax(tokenActor));
  scene.tokens.delete(token.id);
  assert.equal(followPoolMax(tokenActor), null);
  assert.equal(detached.updates.length, 0);
  assert.equal(preview.updates.length, 0);
});

test("blank agents capture original campaign creation rules while imports, played characters and supplied history are preserved", async () => {
  const settings = game.settings;
  game.settings = { get: (_id, key) => (key === "campaign" ? { qualities: ["small-screen", "big-budget"] } : {}) };
  try {
    const a = new SpycraftActor();
    await a._preCreate({ type: "agent", system: { progression: [] } }, {}, { id: "creator" });
    assert.deepEqual(a.source.flags.spycraft2.creationPolicy.effects, {
      creationPointBuy: 32,
      startingAttributeCap: 18,
      startingWealth: 4
    });
    assert.equal(a.source.flags.spycraft2.creationPolicy.reviewedBy, "creator");
    for (const data of [{ system: { progression: [{}] } }, { _stats: { compendiumSource: "Compendium.old.Agent" } }]) {
      const imported = new SpycraftActor();
      await imported._preCreate({ type: "agent", ...data }, {}, {});
      assert.equal(imported.source.flags.spycraft2.creationPolicy, undefined);
    }
    const copy = new SpycraftActor();
    await copy._preCreate({ type: "agent", flags: { spycraft2: { creationPolicy: { keep: 1 } } } }, {}, {});
    assert.deepEqual(copy.source.flags.spycraft2.creationPolicy, { keep: 1 });
  } finally {
    game.settings = settings;
  }
});

test("new/imported agent creation records empty pools, preserves other flags and strips copied resource locks in the same source update", async () => {
  const a = new SpycraftActor(),
    data = {
      type: "agent",
      flags: { other: { keep: 2 }, spycraft2: { qa: { proof: 1 }, poolMax: { vitality: 40 } } },
      items: [
        { _id: "sc2ResourceLock1", flags: { spycraft2: { resourceLock: { token: "old" } } } },
        { _id: "gear", name: "Gear" }
      ]
    };
  await a._preCreate(data, {}, {});
  assert.deepEqual(data.flags.spycraft2.poolMax, { vitality: 0, wounds: 0, actionDice: 0 });
  assert.equal(data.flags.spycraft2.startingDiceCreation, undefined);
  assert.deepEqual(data.flags.spycraft2.qa, { proof: 1 });
  assert.deepEqual(data.flags.other, { keep: 2 });
  assert.deepEqual(a.source.items, [{ _id: "gear", name: "Gear" }]);
  assert.deepEqual(a.source.flags, data.flags);
});

test("a duplicate of an NPC spent to 0 vitality keeps its recorded maximums instead of filling", async () => {
  const a = new SpycraftActor(),
    data = {
      type: "npc",
      _stats: { duplicateSource: "Actor.original" },
      system: { vitality: { value: 0 }, wounds: { value: 12 } },
      flags: { spycraft2: { poolMax: { vitality: 30, wounds: 12 } } }
    };
  await a._preCreate(data, {}, {});
  assert.deepEqual(data.flags.spycraft2.poolMax, { vitality: 30, wounds: 12 });
});

test("a new or imported agent starts with a zero stress and subdual ledger, and keeps one it already has", async () => {
  const a = new SpycraftActor();
  a.system.accumulatedDamage = null;
  a._source = { system: { keep: 1, accumulatedDamage: null } };
  await a._preCreate({ type: "agent" }, {}, {});
  assert.equal(a.source.system.keep, 1);
  assert.deepEqual(a.source.system.accumulatedDamage, {
    version: 1,
    revision: 1,
    stress: 0,
    subdual: 0,
    pending: [],
    lastReview: null
  });
  const b = new SpycraftActor(),
    ledger = { version: 1, revision: 4, stress: 3, subdual: 9, pending: [] };
  b.system.accumulatedDamage = ledger;
  await b._preCreate({ type: "agent", system: { accumulatedDamage: ledger } }, {}, {});
  assert.equal(b.source.system, undefined);
});

test("a created agent fills to its maximums once, then follows a new class level by the same amount", async () => {
  const a = new SpycraftActor();
  await a._preCreate({ type: "agent" }, {}, {});
  await followPoolMax(a);
  assert.deepEqual([a.system.vitality.value, a.system.wounds.value, a.system.actionDice.value], [6, 10, 2]);
  assert.equal(await followPoolMax(a), null);
  a.system.vitality.value = 2; // hurt in play
  a.system.vitality.max = 15;
  a.system.actionDice.max = 3;
  await followPoolMax(a);
  assert.deepEqual([a.system.vitality.value, a.system.actionDice.value], [11, 3]);
  assert.equal(a.updates.length, 2);
  // Non-owners never write.
  const b = new SpycraftActor();
  b.isOwner = false;
  assert.equal(followPoolMax(b), null);
});

test("any re-preparation after the world is ready (a combat round, a teammate's bonus) makes the writer follow a moved maximum", async () => {
  globalThis.Actor.prototype.prepareData = function () {};
  const listeners = new Map();
  globalThis.Hooks = {
    once: () => null,
    on: (event, fn) => listeners.set(event, [...(listeners.get(event) ?? []), fn]),
    callAll: (event, ...args) => (listeners.get(event) ?? []).forEach(fn => fn(...args))
  };
  const { installPoolMaxHooks } = await import("../module/apps/pool-max.mjs");
  installPoolMaxHooks();
  const a = new SpycraftActor();
  a.flags.spycraft2 = { poolMax: { vitality: 6, wounds: 10, actionDice: 2 } };
  a.system.vitality.value = 6;
  a.system.wounds.value = 10;
  a.system.actionDice.value = 2;
  a.system.wounds.max = 14; // a Berserker rage raised Constitution
  game.users = { activeGM: { id: "gm" } };
  game.spycraft2 = { resourceLocks: { run: (_actors, work) => work() } };
  game.user.id = "gm";
  a.prepareData(); // before ready: nothing is scheduled
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(a.updates.length, 0);
  game.ready = true;
  try {
    Hooks.callAll("createActor", a);
    a.prepareData();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(a.system.wounds.value, 14);
    a.system.wounds.max = 10; // the rage ended as the round advanced
    a.prepareData();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(a.system.wounds.value, 10);
    // Another client is the writer, so this one leaves it alone.
    game.user.id = "player";
    a.system.wounds.max = 12;
    a.prepareData();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(a.system.wounds.value, 10);
  } finally {
    game.ready = false;
  }
});

test("an NPC follows vitality and wounds only: a new special NPC starts full, and one that stops being special empties", () => {
  const rules = poolRules("npc");
  assert.deepEqual(rules.pools, ["vitality", "wounds"]);
  const blank = { vitality: { value: 0, max: 0 }, wounds: { value: 0, max: 0 }, actionDice: { value: 0, max: 3 } };
  const seen = newAgentPoolMax(blank, rules.pools);
  assert.deepEqual(seen, { vitality: 0, wounds: 0 });
  // The type changes to special: both maximums rise from 0 and the current values follow.
  const special = { ...blank, vitality: { value: 0, max: 40 }, wounds: { value: 0, max: 12 } };
  assert.deepEqual(poolMaxPlan(special, seen, rules), {
    "system.vitality.value": 40,
    "system.wounds.value": 12,
    "flags.spycraft2.poolMax": { vitality: 40, wounds: 12 }
  });
  // A Threat Level change moves a hurt NPC by the same amount.
  const hurt = { vitality: { value: 10, max: 50 }, wounds: { value: 12, max: 14 } };
  assert.deepEqual(poolMaxPlan(hurt, { vitality: 40, wounds: 12 }, rules), {
    "system.vitality.value": 20,
    "system.wounds.value": 14,
    "flags.spycraft2.poolMax": { vitality: 50, wounds: 14 }
  });
  // Back to a standard NPC: nothing is left in either pool.
  const standard = { vitality: { value: 20, max: 0 }, wounds: { value: 14, max: 0 } };
  assert.deepEqual(poolMaxPlan(standard, { vitality: 50, wounds: 14 }, rules), {
    "system.vitality.value": 0,
    "system.wounds.value": 0,
    "flags.spycraft2.poolMax": { vitality: 0, wounds: 0, kept: { vitality: { value: 20, max: 50, after: 0 } } }
  });
  // An NPC made before this was added records its maximums and keeps its values.
  assert.deepEqual(poolMaxPlan(hurt, undefined, rules), { "flags.spycraft2.poolMax": { vitality: 50, wounds: 14 } });
});

test("a maximum that falls and comes back restores the damage taken instead of healing it", () => {
  const rules = poolRules("npc");
  // Special, hurt at 5 of 40 and 2 of 12; switched to standard by mistake, then back.
  const gone = poolMaxPlan(
    { vitality: { value: 5, max: 0 }, wounds: { value: 2, max: 0 } },
    { vitality: 40, wounds: 12 },
    rules
  );
  assert.equal(gone["system.vitality.value"], 0);
  const back = poolMaxPlan(
    { vitality: { value: 0, max: 40 }, wounds: { value: 0, max: 12 } },
    gone["flags.spycraft2.poolMax"],
    rules
  );
  assert.equal(back["system.vitality.value"], 5);
  assert.equal(back["system.wounds.value"], 2);
  assert.deepEqual(back["flags.spycraft2.poolMax"].kept, { vitality: null, wounds: null }, "the memory is spent");
  // A Threat Level that drops and returns (mission ended, then resumed): 5 of 40 stays 5 of 40.
  const lower = poolMaxPlan(
    { vitality: { value: 5, max: 30 }, wounds: { value: 2, max: 10 } },
    { vitality: 40, wounds: 12 },
    rules
  );
  assert.equal(lower["system.vitality.value"], 0);
  assert.equal(lower["system.wounds.value"], 1);
  const again = poolMaxPlan(
    { vitality: { value: 0, max: 40 }, wounds: { value: 1, max: 12 } },
    lower["flags.spycraft2.poolMax"],
    rules
  );
  assert.equal(again["system.vitality.value"], 5);
  assert.equal(again["system.wounds.value"], 2);
  // Healing in between makes the memory stale: the rise is followed from where the pool now stands.
  const healed = poolMaxPlan(
    { vitality: { value: 8, max: 40 }, wounds: { value: 1, max: 12 } },
    lower["flags.spycraft2.poolMax"],
    rules
  );
  assert.equal(healed["system.vitality.value"], 18);
});

test("an unlinked token gets its own copy of the recorded maximums, once", async () => {
  const { ownPoolRecord } = await import("../module/apps/pool-max.mjs");
  globalThis.foundry ??= {};
  globalThis.foundry.utils ??= {};
  globalThis.foundry.utils.deepClone ??= value => structuredClone(value);
  const actor = {
    id: "npc",
    type: "npc",
    isToken: true,
    flags: { spycraft2: { poolMax: { vitality: 20, wounds: 10 } } }
  };
  const scene = { id: "scene", tokens: new Map() },
    liveToken = { id: "token", actor, parent: scene };
  actor.token = liveToken;
  scene.tokens.set(liveToken.id, liveToken);
  globalThis.game.scenes = new Map([[scene.id, scene]]);
  assert.deepEqual(ownPoolRecord({ actorLink: false, actor, delta: { _source: { flags: {} } } }), {
    "flags.spycraft2.poolMax": { vitality: 20, wounds: 10 }
  });
  assert.equal(ownPoolRecord({ actorLink: true, actor }), null, "a linked token is the actor itself");
  assert.equal(
    ownPoolRecord({
      actorLink: false,
      actor,
      delta: { _source: { flags: { spycraft2: { poolMax: { vitality: 5 } } } } }
    }),
    null,
    "already has its own"
  );
});

test("a stored record with a memory settles whatever order its keys were stored in", () => {
  // A wounds maximum fell from 11 to 10 while wounds stood at 0: the fall is remembered.
  const before = { vitality: 12, wounds: 11, actionDice: 3 },
    system = pools([12, 12], [0, 10], [3, 3]),
    first = poolMaxPlan(system, before);
  assert.deepEqual(first["flags.spycraft2.poolMax"].kept, { wounds: { value: 0, max: 11, after: 0 } });
  // A document update merges into the stored record, so keys already there keep their place and "kept" goes last.
  const stored = { ...before, ...first["flags.spycraft2.poolMax"] };
  assert.deepEqual(Object.keys(stored), ["vitality", "wounds", "actionDice", "kept"]);
  assert.deepEqual(poolMaxPlan(system, stored), {}, "nothing more to write once the record is stored");
  // The same for a spent memory, which is stored as null.
  const spent = { vitality: 12, wounds: 10, actionDice: 3, kept: { wounds: null } };
  assert.deepEqual(poolMaxPlan(system, spent), {});
});

test("a plan that a write leaves unchanged is written once, however often the actor is prepared again", async () => {
  const a = new SpycraftActor();
  // A recorded pool this actor no longer follows cannot be removed by a merging update, so the plan never empties.
  a.flags.spycraft2 = { poolMax: { vitality: 6, wounds: 10, actionDice: 2, stale: 1 } };
  a.system = pools([6, 6], [10, 10], [2, 2]);
  const writes = [];
  a.update = async patch => {
    patch._id = a.id;
    writes.push(patch);
    return a;
  };
  const users = game.users,
    locks = game.spycraft2,
    warn = console.warn,
    warnings = [];
  let passes = 0;
  game.spycraft2 = {
    resourceLocks: {
      run: async (_actors, work) => {
        passes++;
        return work();
      }
    }
  };
  console.warn = (...args) => warnings.push(args);
  try {
    await followPoolMax(a);
    // Taking and releasing the lock prepare the actor, and each preparation asks for the next check.
    for (let again = 0; again < 3; again++) assert.equal(followPoolMax(a), null);
    assert.equal(writes.length, 1, "the unchanged plan is not written again");
    assert.equal(passes, 1, "and no further transaction is started for it");
    assert.equal(warnings.length, 1);
    // A different plan (a maximum really moved) is followed again.
    a.system.vitality.max = 9;
    await followPoolMax(a);
    assert.equal(writes.length, 2);
    assert.equal(writes[1]["system.vitality.value"], 9);
  } finally {
    console.warn = warn;
    game.users = users;
    game.spycraft2 = locks;
  }
});

test("starter setup preserves stamped poolMax through _preCreate (including zero NPC maxima) while ordinary imports reset", async () => {
  const agent = new SpycraftActor();
  agent.system.vitality = { value: 6, max: 6 };
  agent.system.wounds = { value: 10, max: 10 };
  agent.system.actionDice = { value: 2, max: 2 };
  const agentData = {
    type: "agent",
    system: structuredClone(agent.system),
    flags: { spycraft2: { poolMax: { vitality: 6, wounds: 10, actionDice: 2 } } }
  };
  await agent._preCreate(agentData, { spycraft2KeepPoolMax: true }, {});
  assert.deepEqual(agent.flags.spycraft2.poolMax, { vitality: 6, wounds: 10, actionDice: 2 });
  assert.equal(await followPoolMax(agent), null, "settled starter agent triggers zero poolMax writes");

  // Standard NPC starter with zero maxima also preserves its stamped poolMax.
  const npc = new SpycraftActor();
  npc.type = "npc";
  npc.system = { vitality: { value: 0, max: 0 }, wounds: { value: 0, max: 0 }, abilities: {} };
  const npcData = {
    type: "npc",
    system: structuredClone(npc.system),
    flags: { spycraft2: { poolMax: { vitality: 0, wounds: 0 } } }
  };
  await npc._preCreate(npcData, { spycraft2KeepPoolMax: true }, {});
  assert.deepEqual(npc.flags.spycraft2.poolMax, { vitality: 0, wounds: 0 });
  assert.equal(await followPoolMax(npc), null, "standard starter NPC triggers zero poolMax writes");

  // Ordinary non-duplicate import without spycraft2KeepPoolMax keeps the existing fresh-import behavior.
  const imported = new SpycraftActor();
  imported.system.vitality = { value: 0, max: 6 };
  imported.system.wounds = { value: 0, max: 10 };
  imported.system.actionDice = { value: 0, max: 2 };
  const importData = {
    type: "agent",
    system: structuredClone(imported.system),
    flags: { spycraft2: { poolMax: { vitality: 6, wounds: 10, actionDice: 2 } } }
  };
  await imported._preCreate(importData, {}, {});
  assert.deepEqual(imported.flags.spycraft2.poolMax, { vitality: 0, wounds: 0, actionDice: 0 });
});
