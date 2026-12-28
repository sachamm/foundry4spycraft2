// Dragging from the compendium browser onto an agent sheet captures dataTransfer synchronously in _onDrop
// before Foundry's async drop lookup empties it (#817).
import test from "node:test";
import assert from "node:assert/strict";
import { SPYCRAFT } from "../module/config.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";

class StubSheet {
  async _onDrop(event) {
    // Simulate Foundry's async document lookup during which browsers clear event.dataTransfer.
    await Promise.resolve();
    return this._onDropItem(event, event._resolvedItem);
  }

  async _onDropItem(_event, item) {
    const created = {
      ...structuredClone(item.toObject()),
      id: `dropped-${this.actor.items.length + 1}`,
      async update(changes) {
        if ("system.equipped" in changes) this.system.equipped = changes["system.equipped"];
        return this;
      }
    };
    this.actor.items.push(created);
    return [created];
  }
}

class Field {}
globalThis.foundry = {
  applications: {
    api: { HandlebarsApplicationMixin: Base => Base, ApplicationV2: StubSheet },
    sheets: { ActorSheetV2: StubSheet },
    ux: { TextEditor: { implementation: { enrichHTML: async text => text } } }
  },
  abstract: { TypeDataModel: class {} },
  data: {
    fields: Object.fromEntries(
      ["ArrayField", "BooleanField", "HTMLField", "NumberField", "ObjectField", "SchemaField", "StringField"].map(
        name => [name, Field]
      )
    )
  },
  utils: { escapeHTML, deepClone: value => structuredClone(value) }
};
globalThis.game = {
  user: { id: "u1", isGM: false },
  i18n: { localize: key => key, format: key => key }
};
globalThis.CONFIG = { SPYCRAFT };
const { SpycraftAgentSheet } = await import("../module/sheets/actor-sheet.mjs");

/** Creates a drop event whose dataTransfer empties after the synchronous turn, matching browser behavior. */
function ephemeralDropEvent(rawPayload, resolvedItem) {
  let active = true;
  queueMicrotask(() => {
    active = false;
  });
  return {
    _resolvedItem: resolvedItem,
    dataTransfer: {
      getData(type) {
        if (!active || type !== "text/plain") return "";
        return rawPayload;
      }
    }
  };
}

test("agent sheet drop captures equipOnAdd synchronously before dataTransfer clears", async () => {
  const actor = {
    type: "agent",
    name: "Agent",
    isOwner: true,
    canUserModify: () => true,
    items: [],
    system: { level: 1, todo: [] }
  };
  const sheet = new SpycraftAgentSheet();
  sheet.actor = actor;

  const weapon = {
    type: "weapon",
    name: "Beretta 92",
    system: { equipped: false, carried: true, reserve: false, quantity: 1, possessionSource: "wealth" },
    toObject() {
      return { name: this.name, type: this.type, system: structuredClone(this.system) };
    }
  };
  const event = ephemeralDropEvent(
    JSON.stringify({ type: "Item", uuid: "Compendium.spycraft2.weapons.Item.w1", spycraft2: { equipOnAdd: true } }),
    weapon
  );
  const made = await sheet._onDrop(event);
  assert.equal(event.dataTransfer.getData("text/plain"), "", "dataTransfer is empty after the synchronous turn");
  assert.equal(made[0].system.equipped, true, "dropped weapon is readied from synchronously captured payload");
});

test("agent sheet drop captures feat acquisitionSource synchronously and tolerates malformed JSON", async () => {
  const createdDocs = [];
  const actor = {
    type: "agent",
    name: "Agent",
    isOwner: true,
    canUserModify: () => true,
    items: [],
    system: {
      level: 1,
      todo: [],
      feats: { any: { remaining: 1 }, trees: {} },
      featAcquisitionSources: [{ id: "bonus-1", label: "Class bonus feat" }]
    },
    checkPrerequisites: () => ({ ok: true, unmet: [] }),
    async createEmbeddedDocuments(_type, docs) {
      createdDocs.push(...docs);
      return docs.map((d, idx) => ({ ...d, id: `f-${idx + 1}` }));
    }
  };
  const sheet = new SpycraftAgentSheet();
  sheet.actor = actor;

  const feat = {
    type: "feat",
    name: "Marksman",
    system: { tree: "rangedCombat", repeatable: false },
    toObject() {
      return { name: this.name, type: this.type, system: structuredClone(this.system) };
    }
  };
  const featEvent = ephemeralDropEvent(
    JSON.stringify({
      type: "Item",
      uuid: "Compendium.spycraft2.feats.Item.f1",
      spycraft2: { acquisitionSource: "bonus-1" }
    }),
    feat
  );
  await sheet._onDrop(featEvent);
  assert.equal(featEvent.dataTransfer.getData("text/plain"), "");
  assert.equal(
    createdDocs[0].system.acquisitionSource,
    "bonus-1",
    "feat drop retains bonus-feat source after dataTransfer clears"
  );

  // Malformed JSON never throws and leaves the item unequipped.
  const weapon = {
    type: "weapon",
    name: "Backup Knife",
    system: { equipped: false, carried: true, reserve: false, quantity: 1, possessionSource: "wealth" },
    toObject() {
      return { name: this.name, type: this.type, system: structuredClone(this.system) };
    }
  };
  const badEvent = ephemeralDropEvent("{not-json", weapon);
  const made = await sheet._onDrop(badEvent);
  assert.equal(made[0].system.equipped, false);
});
