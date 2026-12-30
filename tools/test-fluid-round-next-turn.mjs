import test from "node:test";
import assert from "node:assert/strict";
import { escapeHTML } from "./lib/fake-foundry.mjs";

function makeCombatant(id, name, initiative, modifiers = [], onUpdate = null) {
  const combatant = {
    id,
    name,
    initiative,
    isOwner: true,
    isDefeated: false,
    actor: {
      id: `actor-${id}`,
      uuid: `Actor.${id}`,
      name,
      type: "agent",
      statuses: new Set(),
      system: { initiative: { total: 0 } }
    },
    flags: {
      spycraft2: modifiers.length ? { fluid: { round: 1, modifiers, delayed: 0, pressed: false } } : {}
    },
    async update(changes) {
      if (onUpdate) await onUpdate(this, changes);
      for (const [path, value] of Object.entries(changes ?? {})) {
        if (path === "initiative") this.initiative = value;
        else if (path.startsWith("flags.spycraft2.")) {
          const parts = path.split(".").slice(2);
          let target = (this.flags.spycraft2 ??= {});
          for (let i = 0; i < parts.length - 1; i++) target = target[parts[i]] ??= {};
          target[parts.at(-1)] = value;
        }
      }
      return this;
    }
  };
  return combatant;
}

function setupHarness() {
  const hooks = {};
  globalThis.Hooks = { on: (name, fn) => (hooks[name] ??= []).push(fn), once() {} };
  globalThis.foundry = {
    utils: {
      escapeHTML,
      randomID: () => "id",
      deepClone: x => structuredClone(x),
      hasProperty: () => false
    }
  };
  const warnings = [];
  globalThis.ui = { notifications: { warn: msg => warnings.push(msg), info() {} }, combat: { render() {} } };
  const gm = { id: "gm", isGM: true };
  const settings = { fluidInitiative: true, autoFluidEvents: false };
  globalThis.game = {
    ready: true,
    user: gm,
    users: Object.assign([gm], { activeGM: gm }),
    combats: [],
    messages: [],
    spycraft2: { resourceLocks: { run: (_actors, work) => work() } },
    settings: { get: (_scope, key) => settings[key] },
    i18n: { localize: String }
  };
  globalThis.ChatMessage = {
    create: async data => data,
    getSpeaker: () => ({ alias: "Game Control" })
  };
  globalThis.Roll = class {
    async evaluate() {
      return { total: 10 };
    }
  };
  return { hooks, warnings };
}

function withTimeout(promise, warnings) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`settle never started; warnings=${JSON.stringify(warnings)}`)), 1000);
    })
  ]).finally(() => clearTimeout(timer));
}

test("nextTurn waits for an in-flight endOfRoundPass before advancing and is not snapped back to turn 0", async () => {
  const { hooks, warnings } = setupHarness();
  const { fluidCombatClass, installFluidInitiativeHooks } = await import("../module/apps/gc/combat.mjs");
  installFluidInitiativeHooks();

  const events = [];
  let releaseSettle;
  let reachedSettle;
  const settleStarted = new Promise(resolve => (reachedSettle = resolve));
  const settleGate = new Promise(resolve => (releaseSettle = resolve));

  const alpha = makeCombatant(
    "alpha",
    "Alpha",
    20,
    [{ id: "aim", label: "Aim", amount: -10 }],
    async (_combatant, changes) => {
      if (Object.hasOwn(changes, "initiative")) {
        events.push("applyEndOfRound:start");
        reachedSettle();
        await settleGate;
        events.push("applyEndOfRound:done");
      }
    }
  );
  const beta = makeCombatant("beta", "Beta", 15);

  let superNextTurnCalls = 0;
  const canAdvanceSaw = [];
  const Guarded = fluidCombatClass(
    class {
      async nextTurn() {
        superNextTurnCalls++;
        events.push(`super.nextTurn:from-${this.turn}`);
        this.turn += 1;
        return this;
      }
    },
    {
      canAdvance: fight => {
        canAdvanceSaw.push({ turn: fight.turn, combatantId: fight.combatant?.id });
        return true;
      }
    }
  );

  const combat = new Guarded();
  combat.id = "fluid-race-combat";
  combat.started = true;
  combat.round = 2;
  combat.turn = 0;
  combat.previous = { round: 1 };
  const list = [alpha, beta];
  combat.combatants = Object.assign([...list], {
    get: id => list.find(entry => entry.id === id)
  });
  combat.turns = [alpha, beta];
  Object.defineProperty(combat, "combatant", {
    get() {
      return this.turns[this.turn];
    }
  });
  combat.setupTurns = () => {
    combat.turns = [...list].sort((a, b) => combat._sortCombatants(a, b));
  };
  combat.update = async changes => {
    if (Object.hasOwn(changes, "turn")) {
      events.push(`combat.update:turn-${changes.turn}`);
      combat.turn = changes.turn;
    }
    return combat;
  };
  for (const entry of list) entry.parent = combat;

  const hookRuns = hooks.updateCombat.map(fn => fn(combat, { round: 2 }, { direction: 1 }));
  try {
    await withTimeout(settleStarted, warnings);

    // Trigger nextTurn (and a concurrent duplicate) while endOfRoundPass is still settling.
    const firstAdvance = combat.nextTurn();
    const duplicateAdvance = combat.nextTurn();
    await Promise.resolve();

    assert.equal(superNextTurnCalls, 0, "nextTurn must wait for endOfRoundPass before calling super.nextTurn()");
    assert.equal(canAdvanceSaw.length, 0, "canAdvance must wait until round settlement finishes");

    releaseSettle();
    await Promise.all([...hookRuns, firstAdvance, duplicateAdvance]);
  } finally {
    releaseSettle();
    await Promise.allSettled(hookRuns);
  }

  assert.equal(superNextTurnCalls, 1, "concurrent nextTurn while awaiting settlement must be coalesced");
  assert.deepEqual(
    combat.turns.map(c => c.id),
    ["beta", "alpha"],
    "end-of-round pass reorders combatants before the turn advances"
  );
  assert.deepEqual(canAdvanceSaw, [{ turn: 0, combatantId: "beta" }], "canAdvance sees the settled leader");
  assert.equal(combat.turn, 1, "turn advances to 1 after settlement and is not snapped back to 0");
  assert.equal(combat.combatant.id, "alpha");
  assert.ok(
    events.indexOf("applyEndOfRound:done") < events.indexOf("super.nextTurn:from-0"),
    `expected endOfRoundPass to complete before super.nextTurn(), got: ${events.join(", ")}`
  );
});

test("stepBackTurn waits for an in-flight endOfRoundPass before stepping back", async () => {
  const { hooks, warnings } = setupHarness();
  const { fluidCombatClass, installFluidInitiativeHooks, stepBackTurn } = await import("../module/apps/gc/combat.mjs");
  installFluidInitiativeHooks();

  const events = [];
  let releaseSettle;
  let reachedSettle;
  const settleStarted = new Promise(resolve => (reachedSettle = resolve));
  const settleGate = new Promise(resolve => (releaseSettle = resolve));

  const alpha = makeCombatant(
    "alpha",
    "Alpha",
    20,
    [{ id: "aim", label: "Aim", amount: -10 }],
    async (_combatant, changes) => {
      if (Object.hasOwn(changes, "initiative")) {
        reachedSettle();
        await settleGate;
        events.push("applyEndOfRound:done");
      }
    }
  );
  const beta = makeCombatant("beta", "Beta", 15);

  const Guarded = fluidCombatClass(class {});
  const combat = new Guarded();
  combat.id = "fluid-step-back-combat";
  combat.started = true;
  combat.round = 2;
  combat.turn = 0;
  combat.previous = { round: 1 };
  const list = [alpha, beta];
  combat.combatants = Object.assign([...list], {
    get: id => list.find(entry => entry.id === id)
  });
  combat.turns = [alpha, beta];
  Object.defineProperty(combat, "combatant", {
    get() {
      return this.turns[this.turn];
    }
  });
  combat.setupTurns = () => {
    combat.turns = [...list].sort((a, b) => combat._sortCombatants(a, b));
  };
  combat.update = async changes => {
    if (Object.hasOwn(changes, "turn")) {
      events.push(`combat.update:turn-${changes.turn}`);
      combat.turn = changes.turn;
    }
    return combat;
  };
  combat.previousTurn = async () => {
    events.push("previousTurn");
    combat.round = 1;
    combat.turn = 1;
    return combat;
  };
  for (const entry of list) entry.parent = combat;

  const hookRuns = hooks.updateCombat.map(fn => fn(combat, { round: 2 }, { direction: 1 }));
  try {
    await withTimeout(settleStarted, warnings);

    const stepping = stepBackTurn(combat);
    await Promise.resolve();
    assert.equal(events.includes("previousTurn"), false, "stepBackTurn must wait for endOfRoundPass");

    releaseSettle();
    await Promise.all([...hookRuns, stepping]);
  } finally {
    releaseSettle();
    await Promise.allSettled(hookRuns);
  }

  assert.equal(combat.round, 1);
  assert.equal(combat.turn, 1, "endOfRoundPass must not snap turn back to 0 after stepBackTurn");
  assert.ok(
    events.indexOf("applyEndOfRound:done") < events.indexOf("previousTurn"),
    `expected endOfRoundPass to complete before previousTurn, got: ${events.join(", ")}`
  );
});
