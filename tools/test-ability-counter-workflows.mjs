import test from "node:test";
import assert from "node:assert/strict";
import { SPYCRAFT } from "../module/config.mjs";
import { limitedUseAbilities } from "../module/rules/limited-uses.mjs";
import { scopedUseSpec } from "../module/rules/manual-uses.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";
let serial = 0,
  failure = null,
  postCommittedError = false;
const write = (object, patch) => {
  for (const [path, value] of Object.entries(patch)) {
    const keys = path.split(".");
    let target = object;
    for (const key of keys.slice(0, -1)) target = target[key] ??= {};
    const key = keys.at(-1);
    if (key.startsWith("-=")) delete target[key.slice(2)];
    else target[key] = structuredClone(value);
  }
};
globalThis.Actor = class {
  constructor(type = "agent") {
    this.type = type;
    this.uuid = `Actor.${++serial}`;
    this.id = String(serial);
    this.name = "Counter owner";
    this.isOwner = true;
    this.items = [];
    this.effects = [];
    this.flags = { spycraft2: {} };
    this.system = {
      resourceUses: {},
      manualUseDefinitions: [],
      manualUsePeriods: {},
      actionDice: { value: 5, max: 3 },
      classLevels: {},
      abilities: { cha: { mod: 1 } }
    };
    this.refresh();
  }
  refresh() {
    this.system.limitedUses = limitedUseAbilities(this.system, this.items, SPYCRAFT);
  }
  toObject() {
    return structuredClone({ system: this.system, flags: this.flags });
  }
  async update(patch) {
    write(this, patch);
    this.refresh();
    return this;
  }
  getFlag(scope, key) {
    return this.flags[scope]?.[key];
  }
};
globalThis.foundry = {
  utils: { randomID: () => `id${++serial}`, escapeHTML, deepClone: structuredClone },
  applications: { api: { DialogV2: { input: async () => null } } }
};
globalThis.CONFIG = { SPYCRAFT };
const settings = {};
globalThis.game = {
  user: { id: "gm", name: "GC", isGM: true },
  settings: {
    get: (_scope, key) => settings[key],
    set: async (_scope, key, value) => {
      settings[key] = structuredClone(value);
      return value;
    }
  },
  messages: [],
  actors: [],
  combats: [],
  i18n: { localize: String, format: String }
};
globalThis.ui = { notifications: { warn() {}, info() {}, error() {} } };
globalThis.ChatMessage = {
  getSpeaker: () => ({}),
  getWhisperRecipients: () => [{ id: "gm" }],
  async create(data) {
    if (failure) throw Error(failure);
    const message = {
      ...data,
      id: `m${++serial}`,
      uuid: `ChatMessage.${serial}`,
      author: game.user,
      isAuthor: true,
      async update(patch) {
        write(this, patch);
      },
      toObject() {
        return structuredClone(data);
      }
    };
    game.messages.push(message);
    if (postCommittedError && data.flags?.spycraft2?.checkKind === "manualAbility")
      throw Error("committed transport failure");
    return message;
  }
};
const { SpycraftActor } = await import("../module/documents/actor.mjs");
await import("../module/apps/actor-prompts/index.mjs");
const { configureAbilityCounter, resetCustomAbilityPeriod } = await import("../module/apps/ability-counters.mjs");
const { restoreUpdate } = await import("../module/apps/undo.mjs");
function reset() {
  settings.usagePeriods = { scene: "scene", session: "session", mission: "mission" };
  settings.gcActionDice = { session: "session", value: 5 };
  settings.usagePeriodReview = {};
  game.user.isGM = true;
  game.messages = [];
  failure = null;
  postCommittedError = false;
}

test("manual recording is persistent, concurrent presses cannot overspend, and the real Undo journal restores it", async () => {
  reset();
  const actor = new SpycraftActor();
  actor.items = [{ id: "origin", type: "origin", name: "Caustic", system: {} }];
  actor.refresh();
  const id = "originUse_Caustic";
  const results = await Promise.all([actor.useManualLimitedAbility(id), actor.useManualLimitedAbility(id)]);
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(actor.system.resourceUses[id].used, 1);
  const undo = game.messages.find(message => message.flags?.spycraft2?.undo)?.flags.spycraft2.undo;
  assert.ok(undo, "the actual withUndo wrapper posts a resource journal");
  const entry = undo.actors?.[0] ?? undo.entries?.[0];
  assert.ok(entry, JSON.stringify(Object.keys(undo)));
  const copy = new SpycraftActor();
  copy.items = actor.items;
  copy.system.resourceUses = JSON.parse(JSON.stringify(actor.system.resourceUses));
  copy.refresh();
  assert.equal(copy.limitedUseStatus.find(row => row.id === id).remaining, 0);
  await actor.update(restoreUpdate(entry));
  assert.equal(actor.limitedUseStatus.find(row => row.id === id).remaining, 1);
});

test("a failed receipt restores the use; a committed post error keeps exactly one use", async () => {
  reset();
  const actor = new SpycraftActor();
  actor.items = [{ type: "origin", name: "Icon", system: {} }];
  actor.refresh();
  failure = "post failed";
  await assert.rejects(actor.useManualLimitedAbility("originUse_Icon"), /post failed/);
  assert.equal(actor.system.resourceUses.originUse_Icon, undefined);
  failure = null;
  postCommittedError = true;
  await actor.useManualLimitedAbility("originUse_Icon");
  assert.equal(actor.system.resourceUses.originUse_Icon.used, 1);
  assert.equal(game.messages.filter(message => message.flags?.spycraft2?.checkKind === "manualAbility").length, 1);
});

test("scoped manual uses debit only their target and a valid current count can be corrected with an audit receipt", async () => {
  reset();
  const actor = new SpycraftActor();
  actor.system.coreClassIds = ["faceman"];
  actor.refresh();
  await actor.useManualLimitedAbility("manualCore_faceman", { scope: "Actor.target" });
  const spec = scopedUseSpec(
    actor.system.limitedUses.find(row => row.id === "manualCore_faceman"),
    "Actor.target"
  );
  assert.equal(actor.system.resourceUses[spec.id].used, 1);
  assert.equal(actor.system.actionDice.value, 4);
  await actor.reviewLimitedUseCounter(spec.id, { used: 0, confirmed: true, reason: "Wrong opponent was recorded" });
  assert.equal(actor.system.resourceUses[spec.id].used, 0);
  assert.ok(game.messages.some(message => message.flags?.spycraft2?.previousUseRecord?.used === 1));
  actor.isOwner = false;
  assert.equal(await actor.useManualLimitedAbility("manualCore_faceman", { scope: "other" }), null);
});

test("custom configuration, period changes and explicit custom resets preserve spent uses and remain GC-only", async () => {
  reset();
  const actor = new SpycraftActor();
  const definition = await configureAbilityCounter(actor, "", {
    name: "Custom benefit",
    source: "GC ruling",
    period: "custom",
    limit: 2,
    cost: 0
  });
  const id = `customUse_${definition.id}`;
  await actor.useManualLimitedAbility(id);
  await configureAbilityCounter(actor, definition.id, { ...definition, period: "session" });
  assert.equal(actor.limitedUseStatus.find(row => row.id === id).remaining, 1);
  await configureAbilityCounter(actor, definition.id, { ...definition, period: "custom" });
  assert.equal(actor.limitedUseStatus.find(row => row.id === id).remaining, 1);
  const resets = await Promise.allSettled([
    resetCustomAbilityPeriod(actor, definition.id, { reason: "New chapter", confirmed: true }),
    resetCustomAbilityPeriod(actor, definition.id, { reason: "New chapter", confirmed: true })
  ]);
  assert.equal(resets.filter(row => row.status === "fulfilled").length, 1);
  assert.equal(actor.limitedUseStatus.find(row => row.id === id).remaining, 2);
  game.user.isGM = false;
  await assert.rejects(configureAbilityCounter(actor, definition.id, definition), /owning GC/);
  await assert.rejects(
    resetCustomAbilityPeriod(actor, definition.id, { reason: "cheat", confirmed: true }),
    /owning GC/
  );
});

test("NPC table-resolved uses charge shared allowances and GC dice rather than creating a PC balance", async () => {
  reset();
  const npc = new SpycraftActor("npc");
  npc.system.npcProfile = { qualities: [{ id: "feral" }] };
  game.combat = { id: "combat", started: true, round: 1, combatants: [{ actor: npc }] };
  npc.refresh();
  await npc.useManualLimitedAbility("npcFeral");
  assert.equal(npc.system.resourceUses.npcFeral.used, 1);
  const definition = await configureAbilityCounter(npc, "", {
    name: "NPC special benefit",
    source: "GC ruling",
    period: "scene",
    limit: 1,
    cost: 1
  });
  const before = npc.system.actionDice.value;
  await npc.useManualLimitedAbility(`customUse_${definition.id}`, { confirmed: true });
  assert.equal(settings.gcActionDice.value, 4);
  assert.equal(npc.system.actionDice.value, before);
  assert.ok(game.messages.some(message => message.flags?.spycraft2?.undo?.gcDice === 1));
});

test("The Notebook shares its session pool while retaining the level-20 once-per-Task restriction", async () => {
  reset();
  const actor = new SpycraftActor();
  actor.system.classLevels = { explorer: 20 };
  actor.refresh();
  const id = "classUse_explorer_TheNotebook";
  assert.equal(actor.system.limitedUses.find(row => row.id === id).limit, 2);
  assert.ok(await actor.useManualLimitedAbility(id, { scope: "Task.first" }));
  assert.ok(!(await actor.useManualLimitedAbility(id, { scope: "Task.first" })));
  assert.equal(actor.system.resourceUses[id].used, 1);
  assert.ok(await actor.useManualLimitedAbility(id, { scope: "Task.second" }));
  assert.ok(!(await actor.useManualLimitedAbility(id, { scope: "Task.third" })));
  assert.equal(actor.system.resourceUses[id].used, 2);
  settings.usagePeriods.session = "next";
  assert.ok(!(await actor.useManualLimitedAbility(id, { scope: "Task.first" })));
  assert.ok(await actor.useManualLimitedAbility(id, { scope: "Task.third" }));
  assert.equal(actor.system.resourceUses[id].used, 1);
});
