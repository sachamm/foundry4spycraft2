import test from "node:test";
import assert from "node:assert/strict";
import { computeAgent } from "../module/rules/engine.mjs";
import { SPYCRAFT } from "../module/config.mjs";
import { readyRefreshActors } from "../module/services/refresh.mjs";
import { installPendingCardCue } from "../module/apps/pending-card-cue.mjs";

test("P2-5: level-3 Personal Lieutenant has Lifestyle 0 during prerequisite evaluation and cannot qualify for Safe House", () => {
  const sys = {
    abilities: {
      str: { base: 10 },
      dex: { base: 10 },
      con: { base: 10 },
      int: { base: 10 },
      wis: { base: 10 },
      cha: { base: 12 }
    },
    progression: [
      { classId: "soldier", skills: {} },
      { classId: "soldier", skills: {} },
      { classId: "soldier", skills: {} }
    ],
    wealthAllocation: { lifestyle: 3, possessions: 0, spendingCash: 0 },
    companionOf: { feat: "Personal Lieutenant", ownerUuid: "Actor.owner" },
    proficiencies: {},
    misc: {}
  };
  const items = [
    {
      id: "cls1",
      name: "Soldier",
      type: "class",
      system: {
        identifier: "soldier",
        skillPoints: 4,
        vitalityDie: 10,
        classSkills: [],
        table: [
          { level: 1, bab: 1, fort: 2, ref: 1, will: 0, defense: 1, initiative: 1, wealth: 1 },
          { level: 2, bab: 2, fort: 3, ref: 2, will: 0, defense: 2, initiative: 2, wealth: 2 },
          { level: 3, bab: 3, fort: 3, ref: 2, will: 1, defense: 3, initiative: 2, wealth: 3 }
        ],
        bonuses: []
      }
    },
    {
      id: "feat1",
      name: "Safe House",
      type: "feat",
      system: {
        tree: "style",
        featKind: "permanent",
        prerequisites: { lifestyle: 3 },
        bonuses: []
      }
    }
  ];
  computeAgent(sys, items, SPYCRAFT);
  assert.equal(sys.wealth.lifestyle.rank, 0);
  assert.equal(
    sys.activeFeatSelections.some(f => f.id === "feat1"),
    false,
    "Personal Lieutenant must fail Lifestyle 3 prerequisite and not activate Safe House"
  );
  assert.ok(
    sys.warnings.some(w => /Safe House/i.test(w)),
    "Personal Lieutenant must report unmet Safe House prerequisite warning"
  );
});

test("P2-7: pre-ready AgentData preparation flags _sc2NeedsReadyRefresh when undermined.combatId is set", async () => {
  const before = { foundry: globalThis.foundry, game: globalThis.game, CONFIG: globalThis.CONFIG };
  try {
    const Field = class {
      constructor(opts = {}) {
        this.options = opts;
      }
    };
    globalThis.foundry = {
      abstract: { TypeDataModel: class {} },
      data: {
        fields: {
          ArrayField: Field,
          BooleanField: Field,
          HTMLField: Field,
          NumberField: Field,
          ObjectField: Field,
          SchemaField: Field,
          StringField: Field
        }
      },
      utils: { deepClone: v => structuredClone(v) }
    };
    globalThis.CONFIG = { SPYCRAFT };
    globalThis.game = {
      ready: false,
      actors: new Map(),
      combats: new Map(),
      settings: { get: () => ({}) }
    };
    const { AgentData } = await import("../module/data/actor.mjs");
    const data = Object.assign(Object.create(AgentData.prototype), {
      parent: { id: "a1", items: [], effects: [], statuses: new Set(), flags: {} },
      abilities: {
        str: { base: 10 },
        dex: { base: 10 },
        con: { base: 10 },
        int: { base: 10 },
        wis: { base: 10 },
        cha: { base: 10 }
      },
      progression: [],
      proficiencies: {},
      misc: {},
      actionDice: { value: 3 },
      vitality: { value: 10 },
      wounds: { value: 10 },
      undermined: { combatId: "combat-1", round: 1, penalty: 2 }
    });
    data.prepareDerivedData();
    assert.equal(data._sc2NeedsReadyRefresh, true);
    const agentDoc = { id: "a1", uuid: "Actor.a1", type: "agent", system: data };
    const selected = readyRefreshActors({ actors: [agentDoc], combats: [], worldActors: [agentDoc] });
    assert.deepEqual(
      selected.map(a => a.id),
      ["a1"],
      "readyRefreshActors includes undermined agents even outside the combatant list"
    );
  } finally {
    globalThis.foundry = before.foundry;
    globalThis.game = before.game;
    globalThis.CONFIG = before.CONFIG;
  }
});

test("P2-8: startup pending-card catch-up awaits lazy chat controls when Spycraft cards exist", async () => {
  const before = { Hooks: globalThis.Hooks, game: globalThis.game, ui: globalThis.ui };
  try {
    const hooks = {};
    globalThis.Hooks = {
      once: (name, fn) => (hooks[name] = fn),
      on: () => {}
    };
    const infos = [];
    globalThis.ui = { notifications: { info: msg => infos.push(msg) } };
    globalThis.game = {
      user: { id: "u1", isGM: false },
      combat: null,
      messages: [{ id: "m1", visible: true, timestamp: 100, flags: { spycraft2: { checkKind: "attack" } } }]
    };
    let loaded = false;
    let loadCalls = 0;
    installPendingCardCue({
      primaryStep: () => (loaded ? "Roll damage" : null),
      isPrimaryStepReady: () => loaded,
      loadPrimaryStep: async () => {
        loadCalls += 1;
        loaded = true;
      }
    });
    hooks["spycraft2.ready"]();
    await new Promise(r => setTimeout(r, 0));
    assert.equal(loadCalls, 1);
    assert.equal(infos.length, 1);
    assert.ok(infos[0].includes("Roll damage"));

    // Empty startup must NOT defer a late catch-up scan that would announce a post-startup card.
    const lateInfos = [];
    let readyCallback = null;
    globalThis.ui = { notifications: { info: msg => lateInfos.push(msg) } };
    globalThis.game = { user: { id: "u1", isGM: false }, combat: null, messages: [] };
    installPendingCardCue({
      primaryStep: () => "Roll damage",
      isPrimaryStepReady: () => false,
      onPrimaryStepReady: fn => (readyCallback = fn),
      loadPrimaryStep: async () => {}
    });
    hooks["spycraft2.ready"]();
    globalThis.game.messages.push({ id: "m-new", visible: true, timestamp: 200, flags: { spycraft2: {} } });
    readyCallback?.();
    assert.equal(readyCallback, null, "empty startup registers no deferred catch-up listener");
    assert.equal(lateInfos.length, 0);
  } finally {
    globalThis.Hooks = before.Hooks;
    globalThis.game = before.game;
    globalThis.ui = before.ui;
  }
});
