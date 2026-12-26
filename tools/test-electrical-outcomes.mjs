import test from "node:test";
import assert from "node:assert/strict";
import { applyElectricalOutcome } from "../module/apps/electrical-outcomes.mjs";
import { snapshot } from "../module/apps/undo.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";

function set(object, path, value) {
  const keys = path.split(".");
  for (const key of keys.slice(0, -1)) object = object[key] ??= {};
  object[keys.at(-1)] = structuredClone(value);
}
function setup({ count = 20, player = false } = {}) {
  let serial = 0,
    rolls = 0,
    failCount = false;
  const notes = [];
  globalThis.foundry = { utils: { randomID: () => `id${++serial}`, escapeHTML } };
  globalThis.CONFIG = { statusEffects: ["nauseated", "unconscious"].map(id => ({ id, name: id })) };
  globalThis.Roll = class {
    async evaluate() {
      rolls++;
      this.total = 4;
      return this;
    }
  };
  globalThis.ChatMessage = {
    getSpeaker: ({ actor }) => ({ actor: actor.uuid }),
    getWhisperRecipients: () => [{ id: "gc" }],
    create: async data => {
      notes.push(data);
      return data;
    }
  };
  globalThis.ui = { notifications: { info() {}, warn() {} } };
  globalThis.game = {
    user: { id: player ? "player" : "gc", isGM: !player },
    ready: false,
    users: { activeGM: null },
    settings: { get: () => false },
    time: { worldTime: 0 }
  };
  const actor = {
    uuid: "Actor.electrical",
    name: "Electrical target",
    type: "npc",
    isOwner: true,
    system: { npcType: "special", wounds: { value: 10, max: 10 } },
    flags: {},
    effects: [],
    async update(patch) {
      for (const [key, value] of Object.entries(patch)) set(this, key, value);
    },
    async createEmbeddedDocuments(_type, data) {
      for (const row of data)
        this.effects.push({
          ...structuredClone(row),
          id: row._id,
          statuses: new Set(row.statuses),
          toObject: () => structuredClone(row)
        });
      return this.effects.slice(-data.length);
    },
    testUserPermission: () => true
  };
  Object.defineProperty(actor, "statuses", {
    get: () => new Set(actor.effects.flatMap(effect => [...effect.statuses]))
  });
  const combat = { id: "electric", uuid: "Combat.electric", started: true, round: 1, combatants: [] };
  const combatant = {
    id: "target",
    uuid: "Combat.electric.Combatant.target",
    actor,
    parent: combat,
    initiative: count,
    isOwner: true,
    flags: {},
    async update(patch) {
      if (failCount) {
        failCount = false;
        throw Error("Count write failed");
      }
      for (const [key, value] of Object.entries(patch)) set(this, key, value);
    }
  };
  combat.combatants.push(combatant);
  game.combats = [combat];
  const message = {
    id: "electricSave",
    uuid: "ChatMessage.electricSave",
    whisper: ["gc", "player"],
    flags: {
      spycraft2: {
        actorUuid: actor.uuid,
        checkKind: "save",
        checkId: "fort",
        resolved: true,
        successConfirmed: false,
        effectiveTotal: 5,
        hazardSave: {
          kind: "thresholdSave",
          damageKind: "subdual",
          typedDamageType: "electrical",
          electricalDamage: 14
        }
      }
    },
    async update(patch) {
      for (const [key, value] of Object.entries(patch)) set(this, key, value);
    }
  };
  game.messages = [message];
  game.messages.get = id => game.messages.find(row => row.id === id);
  return {
    actor,
    message,
    combatant,
    notes,
    rolls: () => rolls,
    failCount: () => {
      failCount = true;
    }
  };
}

test("electrical failure applies timed nausea and one Count loss, preserves privacy and cannot repeat after conditions are undone", async () => {
  const { actor, message, combatant, notes, rolls } = setup();
  const outcome = await applyElectricalOutcome(actor, message);
  assert.equal(outcome.nauseatedRounds, 4);
  assert.equal(outcome.countLoss, 7);
  assert.equal(actor.effects.length, 1);
  assert.deepEqual(actor.effects[0].duration, { value: 4, units: "rounds", expiry: "turnStart" });
  assert.equal(combatant.flags.spycraft2.fluid.modifiers[0].amount, -7);
  assert.equal(rolls(), 1);
  assert.equal(message.flags.spycraft2.electricalOutcome.state, "complete");
  for (const note of notes.filter(note => !note.flags?.spycraft2?.undo))
    assert.deepEqual(note.whisper, ["gc", "player"]);
  assert.ok(!Object.keys(snapshot(actor).data).some(key => key.includes("electricalOutcomes")));
  actor.effects = [];
  await applyElectricalOutcome(actor, message);
  assert.equal(actor.effects.length, 0);
  assert.equal(rolls(), 1);
  assert.equal(combatant.flags.spycraft2.fluid.modifiers.length, 1);
});

test("an interrupted Count write resumes its original nausea roll and condition identities", async () => {
  const { actor, message, combatant, rolls, failCount } = setup();
  failCount();
  await assert.rejects(applyElectricalOutcome(actor, message), /Count write failed/);
  assert.equal(message.flags.spycraft2.electricalOutcome.state, "review");
  const effectId = actor.effects[0].id;
  await applyElectricalOutcome(actor, message);
  assert.equal(actor.effects.length, 1);
  assert.equal(actor.effects[0].id, effectId);
  assert.equal(rolls(), 1);
  assert.equal(combatant.flags.spycraft2.fluid.modifiers.length, 1);
});

test("a player's electrical Count loss is durably queued while the GC is offline", async () => {
  const { actor, message, rolls } = setup({ player: true });
  await applyElectricalOutcome(actor, message);
  const requests = Object.values(actor.flags.spycraft2.pendingCountShifts);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].state, "waiting");
  assert.equal(requests[0].data.amount, -7);
  assert.equal(requests[0].data.flag, "electricalCount");
  await applyElectricalOutcome(actor, message);
  assert.equal(Object.keys(actor.flags.spycraft2.pendingCountShifts).length, 1);
  assert.equal(rolls(), 1);
});

test("an electrical Count underflow adds its independent minute knockout without replacing another unconscious source", async () => {
  const { actor, message } = setup({ count: 3 });
  actor.effects.push({
    id: "old",
    statuses: new Set(["unconscious"]),
    toObject: () => ({ _id: "old", statuses: ["unconscious"] })
  });
  await applyElectricalOutcome(actor, message);
  assert.equal(actor.effects.length, 3);
  const knockout = actor.effects.find(effect => effect.id !== "old" && effect.statuses.has("unconscious"));
  assert.deepEqual(knockout.duration, { value: 4, units: "minutes", expiry: null });
  assert.ok(actor.effects.some(effect => effect.id === "old"));
});

test("a corrected save or changed electrical amount cannot reuse a partially applied result", async () => {
  const { actor, message, failCount, rolls } = setup();
  failCount();
  await assert.rejects(applyElectricalOutcome(actor, message));
  message.flags.spycraft2.hazardSave.electricalDamage = 20;
  await assert.rejects(applyElectricalOutcome(actor, message), /different result/);
  assert.equal(rolls(), 1);
  message.flags.spycraft2.successConfirmed = true;
  await assert.rejects(applyElectricalOutcome(actor, message), /failed electrical/);
});
