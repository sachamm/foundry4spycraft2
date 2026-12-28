import test from "node:test";
import assert from "node:assert/strict";

class StubApp {
  _onRender() {}
  _onClose() {}
}
const instances = new Map();
globalThis.foundry = {
  utils: { debounce: fn => fn },
  applications: {
    instances,
    api: { HandlebarsApplicationMixin: Base => Base, ApplicationV2: StubApp },
    ux: { TextEditor: { implementation: { enrichHTML: async text => text } } }
  }
};
globalThis.fromUuid = async () => null;
globalThis.DOMParser = class {
  parseFromString(text) {
    return { body: { textContent: String(text).replace(/<[^>]*>/g, "") } };
  }
};

function createHookBus() {
  const listeners = new Map();
  return {
    on(name, fn) {
      if (!listeners.has(name)) listeners.set(name, []);
      listeners.get(name).push(fn);
    },
    off(name, fn) {
      const list = listeners.get(name);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    callAll(name, ...args) {
      for (const fn of [...(listeners.get(name) ?? [])]) fn(...args);
    }
  };
}

const settingsStore = new Map();
const registeredSettings = new Map();
globalThis.game = {
  user: { id: "u1", isGM: false },
  packs: new Map(),
  settings: {
    settings: registeredSettings,
    register(ns, key, config) {
      const full = `${ns}.${key}`;
      registeredSettings.set(full, config);
      if (!settingsStore.has(full)) settingsStore.set(full, config.default);
    },
    get(ns, key) {
      const full = `${ns}.${key}`;
      if (key === "clock") return { epoch: 0 };
      return settingsStore.get(full);
    },
    async set(ns, key, value) {
      settingsStore.set(`${ns}.${key}`, value);
    }
  },
  time: { worldTime: 0, calendar: { timeToComponents: () => ({ year: 2020 }) } },
  i18n: { localize: key => key, format: key => key }
};

const { SPYCRAFT } = await import("../module/config.mjs");
globalThis.CONFIG = { SPYCRAFT };
const {
  SpycraftBrowser,
  BROWSER_EQUIP_ON_ADD_SETTING,
  registerBrowserSettings,
  readEquipOnAdd,
  writeEquipOnAdd,
  canEquipForActor,
  conflictingEquippedArmorIds,
  equipAddedItem,
  getCachedPackIndex,
  invalidateBrowserIndexCache,
  registerBrowserIndexHooks
} = await import("../module/apps/browser.mjs");

test("pack index cache reuses entries per pack revision and invalidates on pack/document hooks", async () => {
  const prevHooks = globalThis.Hooks;
  const hooks = createHookBus();
  globalThis.Hooks = hooks;
  try {
    registerBrowserIndexHooks();
    let readsA = 0;
    let readsB = 0;
    let docsA = [{ uuid: "a1", _id: "a1", name: "First", system: { tree: "basicCombat", description: "<p>Old</p>" } }];
    const docsB = [{ uuid: "b1", _id: "b1", name: "Other", system: { caliber: 1 } }];
    const packA = {
      collection: "spycraft2.feats",
      index: new Map([["a1", docsA[0]]]),
      async getIndex() {
        readsA++;
        return docsA;
      }
    };
    const packB = {
      collection: "spycraft2.gear",
      index: new Map([["b1", docsB[0]]]),
      async getIndex() {
        readsB++;
        return docsB;
      }
    };

    const first = await getCachedPackIndex(packA, ["system.tree", "system.description"]);
    const second = await getCachedPackIndex(packA, ["system.description", "system.tree"]);
    assert.equal(readsA, 1, "reuses cached index for identical field set regardless of order");
    assert.equal(first[0].name, "First");
    assert.equal(second[0].name, "First");

    await getCachedPackIndex(packB, ["system.caliber"]);
    assert.equal(readsB, 1);

    // Updating a document in packA invalidates packA only.
    docsA = [{ uuid: "a1", _id: "a1", name: "Renamed", system: { tree: "basicCombat", description: "<p>New</p>" } }];
    hooks.callAll("updateItem", { pack: "spycraft2.feats" }, {}, {});
    const third = await getCachedPackIndex(packA, ["system.tree", "system.description"]);
    assert.equal(readsA, 2, "invalidates packA after updateItem");
    assert.equal(third[0].name, "Renamed");
    await getCachedPackIndex(packB, ["system.caliber"]);
    assert.equal(readsB, 1, "unrelated packB remains cached");

    // updateCompendium invalidates packB.
    hooks.callAll("updateCompendium", packB, [], {});
    await getCachedPackIndex(packB, ["system.caliber"]);
    assert.equal(readsB, 2, "invalidates packB after updateCompendium");

    // External index size mutation invalidates even without hooks.
    packA.index.set("a2", { uuid: "a2", _id: "a2", name: "Added" });
    await getCachedPackIndex(packA, ["system.tree", "system.description"]);
    assert.equal(readsA, 3, "detects pack.index size change");

    // Explicit global invalidation clears all packs and open browser summaries.
    const browser = new SpycraftBrowser({ itemType: "feat" });
    browser.summaries.set("a1", "Old");
    instances.set("browser-1", browser);
    invalidateBrowserIndexCache();
    assert.equal(browser.summaries.size, 0, "clears cached description summaries on open browsers");
    await getCachedPackIndex(packA, ["system.tree", "system.description"]);
    assert.equal(readsA, 4);
  } finally {
    instances.clear();
    globalThis.Hooks = prevHooks;
  }
});

test("pack index cache does not cache rejected fetches or results invalidated while in flight", async () => {
  let attempts = 0;
  let resolveSlow;
  const pack = {
    collection: "spycraft2.weapons",
    async getIndex() {
      attempts++;
      if (attempts === 1) throw new Error("transient failure");
      if (attempts === 2) {
        return new Promise(resolve => {
          resolveSlow = resolve;
        });
      }
      return [{ uuid: "w2", _id: "w2", name: "Fresh pistol", system: {} }];
    }
  };

  await assert.rejects(() => getCachedPackIndex(pack, ["system.damage"]), /transient failure/);
  const inflight = getCachedPackIndex(pack, ["system.damage"]);
  invalidateBrowserIndexCache("spycraft2.weapons");
  resolveSlow([{ uuid: "w1", _id: "w1", name: "Stale pistol", system: {} }]);
  const staleResult = await inflight;
  assert.equal(staleResult[0].name, "Stale pistol");

  const fresh = await getCachedPackIndex(pack, ["system.damage"]);
  assert.equal(attempts, 3, "in-flight result invalidated before completion is not retained");
  assert.equal(fresh[0].name, "Fresh pistol");
});

test("pack index cache ignores an older overlapping fetch that resolves after a newer one", async () => {
  let resolveFirst;
  let resolveSecond;
  let calls = 0;
  const pack = {
    collection: "spycraft2.armor",
    revision: 1,
    getIndex() {
      calls++;
      if (calls === 1) {
        return new Promise(resolve => {
          resolveFirst = resolve;
        });
      }
      if (calls === 2) {
        return new Promise(resolve => {
          resolveSecond = resolve;
        });
      }
      throw new Error("Unexpected third getIndex call");
    }
  };

  const firstPromise = getCachedPackIndex(pack, ["system.caliber"]);
  // Bump revision so a second fetch starts before the first resolves.
  pack.revision = 2;
  const secondPromise = getCachedPackIndex(pack, ["system.caliber"]);
  // Newer fetch finishes first, then older slow fetch finishes later.
  resolveSecond([{ uuid: "a2", _id: "a2", name: "Newer vest", system: { caliber: 2 } }]);
  const second = await secondPromise;
  assert.equal(second[0].name, "Newer vest");

  resolveFirst([{ uuid: "a1", _id: "a1", name: "Older vest", system: { caliber: 1 } }]);
  await firstPromise;

  const cached = await getCachedPackIndex(pack, ["system.caliber"]);
  assert.equal(calls, 2, "retains the newer cached entry without refetching");
  assert.equal(cached[0].name, "Newer vest", "older slow fetch does not overwrite newer cache entry");
});

test("browser attaches one container ResizeObserver with zero per-row observations", () => {
  const prevRO = globalThis.ResizeObserver;
  const observed = [];
  let created = 0;
  let disconnected = 0;
  globalThis.ResizeObserver = class {
    constructor(cb) {
      created++;
      this.cb = cb;
    }
    observe(target) {
      observed.push(target);
    }
    disconnect() {
      disconnected++;
    }
  };
  try {
    const rows = Array.from({ length: 50 }, (_, i) => ({
      dataset: { uuid: `row-${i}` },
      draggable: false
    }));
    const list = {
      querySelectorAll: () => rows
    };
    const element = {
      isConnected: true,
      querySelector: sel => (sel === ".browser-list" ? list : null),
      querySelectorAll: sel => (sel === ".browser-list [data-uuid]" ? rows : [])
    };
    const browser = new SpycraftBrowser({ itemType: "feat" });
    browser.element = element;
    browser._onRender({ rows: [] }, { parts: ["results"] });
    assert.equal(created, 1);
    assert.deepEqual(observed, [list], "observes only the list container, never individual rows");
    assert.equal(
      rows.every(r => r.draggable === true),
      true,
      "marks rows draggable"
    );

    // Preview-only render with the same list node does not tear down or recreate the observer.
    browser._onRender({ rows: [] }, { parts: ["preview"] });
    assert.equal(created, 1);
    assert.equal(disconnected, 0);

    // When .browser-list is absent, disconnect and clear both observer references.
    browser.element = {
      isConnected: true,
      querySelector: () => null,
      querySelectorAll: () => []
    };
    browser._onRender({ rows: [] }, { parts: ["results"] });
    assert.equal(disconnected, 1);
    assert.equal(browser._sc2ListObserver, null);
    assert.equal(browser._sc2ObservedList, null);
  } finally {
    globalThis.ResizeObserver = prevRO;
  }
});

test("Equip / Ready on add is client-remembered, gated by permissions and item type, and respects armor slots", async () => {
  const prevFromUuid = globalThis.fromUuid;
  const prevUi = globalThis.ui;
  try {
    registerBrowserSettings();
    assert.equal(registeredSettings.get(`spycraft2.${BROWSER_EQUIP_ON_ADD_SETTING}`)?.scope, "client");
    assert.equal(readEquipOnAdd(), false);
    await writeEquipOnAdd(true);
    assert.equal(readEquipOnAdd(), true);

    const ownedActor = {
      name: "Agent",
      isOwner: true,
      canUserModify: () => true,
      items: [
        { id: "w0", type: "weapon", name: "Existing Pistol", system: { equipped: true } },
        { id: "a-body", type: "armor", name: "Kevlar Vest", system: { equipped: true, sealed: false } },
        { id: "a-helmet", type: "armor", name: "Tactical Helmet", system: { equipped: true, sealed: false } },
        { id: "a-shield", type: "armor", name: "Ballistic Shield", system: { equipped: true, sealed: false } }
      ],
      system: { todo: [] },
      created: [],
      updated: [],
      async createEmbeddedDocuments(_type, docs) {
        const made = docs.map((d, idx) => ({ ...d, id: `new-${this.created.length + idx}` }));
        this.created.push(...made);
        this.items.push(...made);
        return made;
      },
      async updateEmbeddedDocuments(_type, updates) {
        this.updated.push(...updates);
        for (const u of updates) {
          const item = this.items.find(i => i.id === u._id);
          if (item && "system.equipped" in u) item.system.equipped = u["system.equipped"];
        }
        return updates;
      }
    };

    const readOnlyActor = { name: "NPC", isOwner: false, canUserModify: () => false, items: [] };
    assert.equal(canEquipForActor(ownedActor), true);
    assert.equal(canEquipForActor(readOnlyActor), false);
    assert.equal(canEquipForActor(null), false);

    // Non-equippable types and read-only actors never enable equipOnAdd.
    assert.equal(new SpycraftBrowser({ actor: ownedActor, itemType: "feat" }).filters.equipOnAdd, false);
    assert.equal(new SpycraftBrowser({ actor: readOnlyActor, itemType: "weapon" }).filters.equipOnAdd, false);

    const weaponBrowser = new SpycraftBrowser({ actor: ownedActor, itemType: "weapon" });
    assert.equal(weaponBrowser.filters.equipOnAdd, true, "remembers client preference on weapon browser");

    globalThis.ui = { notifications: { info() {}, warn() {} } };
    weaponBrowser.closeAfterAdd = async () => {};
    globalThis.fromUuid = async () => ({
      type: "weapon",
      name: "Backup Knife",
      pack: "spycraft2.weapons",
      uuid: "Compendium.spycraft2.weapons.Item.knife",
      system: { equipped: false, carried: true, reserve: false, quantity: 1 },
      toObject: () => ({
        name: "Backup Knife",
        type: "weapon",
        system: { equipped: false, carried: true, reserve: false, quantity: 1 }
      })
    });
    await SpycraftBrowser.DEFAULT_OPTIONS.actions.add.call(
      weaponBrowser,
      {},
      { closest: () => ({ dataset: { uuid: "Compendium.spycraft2.weapons.Item.knife" } }) }
    );
    assert.equal(ownedActor.created[0].system.equipped, true, "readies added weapon when toggle is on");

    // Sealed armor conflicts with both existing body armor and helmet, but leaves shield equipped.
    const sealedSuit = {
      type: "armor",
      name: "Sealed Hazmat Suit",
      system: { equipped: false, sealed: true, carried: true, reserve: false, quantity: 1 }
    };
    assert.deepEqual(conflictingEquippedArmorIds(ownedActor, sealedSuit), ["a-body", "a-helmet"]);

    const armorBrowser = new SpycraftBrowser({ actor: ownedActor, itemType: "armor" });
    armorBrowser.render = async () => {};
    globalThis.fromUuid = async () => ({
      ...sealedSuit,
      pack: "spycraft2.armor",
      uuid: "Compendium.spycraft2.armor.Item.sealed",
      toObject: () => structuredClone(sealedSuit)
    });
    await SpycraftBrowser.DEFAULT_OPTIONS.actions.add.call(
      armorBrowser,
      {},
      { closest: () => ({ dataset: { uuid: "Compendium.spycraft2.armor.Item.sealed" } }) }
    );
    const createdArmor = ownedActor.created.find(i => i.name === "Sealed Hazmat Suit");
    assert.equal(createdArmor.system.equipped, true, "new sealed armor is equipped");
    assert.deepEqual(
      ownedActor.updated,
      [
        { _id: "a-body", "system.equipped": false },
        { _id: "a-helmet", "system.equipped": false },
        { _id: createdArmor.id, "system.equipped": true }
      ],
      "unequips conflicting armor and equips the new armor in one atomic update"
    );
    assert.equal(
      ownedActor.items.find(i => i.id === "a-body").system.equipped,
      false,
      "unequips conflicting body armor"
    );
    assert.equal(
      ownedActor.items.find(i => i.id === "a-helmet").system.equipped,
      false,
      "unequips helmet when sealed suit is equipped"
    );
    assert.equal(
      ownedActor.items.find(i => i.id === "a-shield").system.equipped,
      true,
      "keeps non-conflicting shield equipped"
    );

    // Reserve or non-carried items cannot be equipped even when toggle is on.
    assert.equal(
      await equipAddedItem(ownedActor, { id: "r1", type: "weapon", system: { reserve: true, equipped: false } }),
      false
    );
    assert.equal(
      await equipAddedItem(readOnlyActor, { id: "w1", type: "weapon", system: { carried: true, equipped: false } }),
      false
    );

    // Conflicting armor without an item.id returns false before touching existing equipped armor.
    const updatesBefore = ownedActor.updated.length;
    const idlessArmor = { type: "armor", name: "Unnamed Vest", system: { equipped: false, carried: true } };
    assert.equal(await equipAddedItem(ownedActor, idlessArmor), false);
    assert.equal(ownedActor.updated.length, updatesBefore, "does not unequip existing armor when new armor has no id");
    assert.equal(createdArmor.system.equipped, true, "existing equipped armor remains equipped");
  } finally {
    await writeEquipOnAdd(false);
    globalThis.fromUuid = prevFromUuid;
    globalThis.ui = prevUi;
  }
});
