import test from "node:test";
import assert from "node:assert/strict";

// The gear browser under Historical (p.407): gear newer than the clock's year is listed as a gadget one Caliber up.
class StubApp {}
globalThis.foundry = {
  utils: {},
  applications: {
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
const index = [
  { uuid: "a", _id: "a", name: "Old pistol", system: { proficiency: "handgun", caliber: 2, year: "1950s" } },
  { uuid: "b", _id: "b", name: "New pistol", system: { proficiency: "handgun", caliber: 2, year: "1970s" } },
  { uuid: "c", _id: "c", name: "New cannon", system: { proficiency: "handgun", caliber: 5, year: "1980s" } }
];
globalThis.game = {
  packs: { get: () => ({ getIndex: async () => index }) },
  settings: { get: (_system, key) => (key === "clock" ? { epoch: 0 } : undefined) },
  time: { worldTime: 0, calendar: { timeToComponents: () => ({ year: 1962 }) } },
  i18n: { localize: key => key, format: key => key }
};
const { SPYCRAFT } = await import("../module/config.mjs");
globalThis.CONFIG = { SPYCRAFT };
const { SpycraftBrowser } = await import("../module/apps/browser.mjs");
// The browser reads the campaign year; the game clock registers itself as its source, as it does when the system loads.
await import("../module/apps/game-clock.mjs");
const { setCampaignRulesSource } = await import("../module/rules/campaign-rules.mjs");

async function rows(effects, filters = {}) {
  setCampaignRulesSource(() => effects);
  try {
    const browser = new SpycraftBrowser({ itemType: "weapon" });
    Object.assign(browser.filters, filters);
    return (await browser._prepareContext({})).rows;
  } finally {
    setCampaignRulesSource(null);
  }
}

test("browser loading retains typed search, Backspace and two deliberate Enter presses, then releases its listener", async () => {
  const previous = globalThis.document;
  try {
    for (const itemType of ["origin", "class", "feat"]) {
      const body = {},
        listeners = new Map();
      globalThis.document = {
        body,
        documentElement: {},
        activeElement: body,
        addEventListener: (key, run) => listeners.set(key, run),
        removeEventListener: key => listeners.delete(key)
      };
      const browser = new SpycraftBrowser({ itemType });
      const key = value => listeners.get("keydown")({ key: value, preventDefault() {}, stopPropagation() {} });
      for (const letter of "scoux") key(letter);
      key("Backspace");
      key("t");
      key("Enter");
      key("Enter");
      const events = [],
        search = { value: "", focus() {}, setSelectionRange() {} };
      browser.element = { querySelector: () => ({ click: () => events.push("add") }) };
      await browser._replayOpeningInput(
        search,
        async () => {
          events.push(`search:${search.value}`);
        },
        async () => {
          await Promise.resolve();
          events.push("choose");
        }
      );
      assert.deepEqual(events, ["search:scout", "choose", "add"], itemType);
      assert.equal(listeners.size, 0);
    }
  } finally {
    globalThis.document = previous;
  }
});

test("Escape during loading cancels queued browser actions and staged text retains later typing", async () => {
  const previous = globalThis.document;
  const body = {},
    listeners = new Map();
  globalThis.document = {
    body,
    activeElement: body,
    addEventListener: (key, run) => listeners.set(key, run),
    removeEventListener: key => listeners.delete(key)
  };
  try {
    const browser = new SpycraftBrowser({ itemType: "origin" });
    const key = value => listeners.get("keydown")({ key: value, preventDefault() {}, stopPropagation() {} });
    key("Enter");
    key("Enter");
    key("Escape");
    let closed = 0;
    browser.close = async () => {
      closed++;
    };
    await browser._replayOpeningInput(
      {},
      () => {
        throw Error("No search after Escape");
      },
      () => {
        throw Error("No add after Escape");
      }
    );
    assert.equal(closed, 1);
    assert.equal(listeners.size, 0);
    const staged = new SpycraftBrowser({ itemType: "class" });
    staged._openingInput = { text: "scout", staged: true, enters: 0 };
    const search = { value: "scouter", focus() {}, setSelectionRange() {} };
    let filtered;
    await staged._replayOpeningInput(
      search,
      async () => {
        filtered = search.value;
      },
      () => {}
    );
    assert.equal(filtered, "scouter", "keys entered after mounting are not replaced by the older buffer");
    assert.equal(listeners.size, 0);
  } finally {
    globalThis.document = previous;
  }
});

test("a class Add runs once and closes only after the sheet's replacement controls have rendered", async () => {
  const previous = { fromUuid: globalThis.fromUuid, ui: globalThis.ui };
  let finishRender,
    additions = 0,
    closed = 0;
  const rendered = new Promise(resolve => {
    finishRender = resolve;
  });
  const actor = {
    name: "Agent",
    items: [],
    addClassLevel: async () => {
      additions++;
      return true;
    },
    sheet: { rendered: true, isEditable: true, _editMode: false, _open: {}, render: () => rendered }
  };
  const browser = new SpycraftBrowser({ actor, itemType: "class" });
  browser.close = async () => {
    closed++;
  };
  globalThis.fromUuid = async () => ({ type: "class", name: "Soldier", system: {} });
  globalThis.ui = { notifications: { info() {} } };
  const target = { closest: () => ({ dataset: { uuid: "soldier" } }) };
  try {
    const first = SpycraftBrowser.DEFAULT_OPTIONS.actions.add.call(browser, {}, target);
    assert.equal(await SpycraftBrowser.DEFAULT_OPTIONS.actions.add.call(browser, {}, target), null);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(additions, 1);
    assert.equal(closed, 0);
    // Turning the sheet to Edit is the level's own handoff now (sheets/advancement-cues.mjs), not the browser's.
    finishRender();
    await first;
    assert.equal(closed, 1);
  } finally {
    finishRender();
    Object.assign(globalThis, previous);
  }
});

test("the class browser lists and previews an owned class first for another level, while searches retain relevance", async () => {
  const previous = { packs: game.packs, fromUuid: globalThis.fromUuid, ux: foundry.applications.ux };
  const entries = ["Assassin", "Soldier", "Explorer"].map(name => ({
    uuid: name,
    _id: name,
    name,
    system: { expert: false, vitalityDie: 10, skillPoints: 6, description: "" }
  }));
  game.packs = { get: () => ({ getIndex: async () => entries }) };
  globalThis.fromUuid = async uuid => entries.find(entry => entry.uuid === uuid);
  foundry.applications.ux = { TextEditor: { implementation: { enrichHTML: async text => text } } };
  const actor = { items: [{ type: "class", name: "Soldier" }], system: { level: 3, classLevels: { soldier: 3 } } };
  try {
    const browser = new SpycraftBrowser({ actor, itemType: "class" });
    const initial = await browser._prepareContext({});
    assert.deepEqual(
      initial.rows.map(row => row.name),
      ["Soldier", "Assassin", "Explorer"]
    );
    assert.equal(initial.preview.name, "Soldier");
    assert.equal(initial.rows[0].selected, true);
    browser.filters.search = "assassin";
    const searched = await browser._prepareContext({});
    assert.deepEqual(
      searched.rows.map(row => row.name),
      ["Assassin"]
    );
    assert.equal(searched.preview.name, "Assassin", "the best search result is previewed without adding it");
    const firstClass = new SpycraftBrowser({ actor: { ...actor, items: [] }, itemType: "class" });
    assert.equal((await firstClass._prepareContext({})).preview.name, "Assassin");
  } finally {
    game.packs = previous.packs;
    globalThis.fromUuid = previous.fromUuid;
    foundry.applications.ux = previous.ux;
  }
});

test("without Historical, gear newer than the clock's year is hidden", async () => {
  assert.deepEqual(
    (await rows({})).map(r => r.name),
    ["Old pistol"]
  );
});

test("under Historical, newer gear is listed as a gadget one Caliber up, and gear that would pass V stays hidden", async () => {
  const list = await rows({ historicalGear: true });
  assert.deepEqual(
    list.map(r => [r.name, r.gadget, r.future]),
    [
      ["New pistol", "Gadget, Caliber III", false],
      ["Old pistol", "", false]
    ]
  );
  assert.deepEqual(
    (await rows({ historicalGear: true }, { caliber: "3" })).map(r => r.name),
    ["New pistol"],
    "the Caliber filter reads the gadget's Caliber"
  );
  const all = await rows({ historicalGear: true }, { showFuture: true });
  assert.equal(all.find(r => r.name === "New cannon").future, true);
});

test("the browser search matches a weapon's group and everyday names for it", async () => {
  const { matchesSearch } = await import("../module/apps/browser.mjs");
  const row = ["Walther PPK", "A compact automatic.", "Handgun", "II · 1d8 · 19-20"];
  assert.equal(matchesSearch("handgun", row), true);
  assert.equal(matchesSearch("pistol", row), true);
  assert.equal(matchesSearch("revolver", row), true);
  assert.equal(matchesSearch("rifle", row), false);
  assert.equal(matchesSearch("ppk", row), true);
});

test("feat catalog hides exhausted picks and explains Qualified only, including feats without prerequisites", async () => {
  const previous = game.packs;
  const actor = {
    name: "Agent",
    items: [],
    system: {
      feats: { any: { remaining: 0 }, trees: { basicCombat: { slots: 1, spent: 1 } } },
      featAcquisitionSources: []
    },
    checkPrerequisites: () => ({ ok: true, unmet: [] })
  };
  game.packs = {
    get: () => ({
      getIndex: async () => [
        { uuid: "f1", _id: "f1", name: "First feat", system: { tree: "basicCombat" } },
        { uuid: "f2", _id: "f2", name: "Second feat", system: { tree: "rangedCombat" } }
      ]
    })
  };
  try {
    const browser = new SpycraftBrowser({ actor, itemType: "feat", featTree: "basicCombat" });
    assert.equal(browser.filters.group, "basicCombat");
    let context = await browser._prepareContext({});
    assert.equal(context.rows.length, 0);
    assert.match(context.emptyReason, /1 matching entry is hidden by Qualified only/);
    browser.filters.qualifiedOnly = false;
    context = await browser._prepareContext({});
    assert.equal(context.rows.length, 1);
    assert.equal(context.rows[0].locked, true);
    assert.match(context.rows[0].lockedReason, /No feat pick remains/);
    actor.system.feats.any.remaining = 1;
    browser.filters.qualifiedOnly = true;
    context = await browser._prepareContext({});
    assert.equal(context.rows[0].locked, false);
  } finally {
    game.packs = previous;
  }
});

test("feat slot checks distinguish an unused bonus source from a spent one", async () => {
  const { featSlotReason } = await import("../module/apps/browser.mjs");
  const actor = {
    system: { feats: { any: { remaining: 0 }, trees: {} }, featAcquisitionSources: [{ id: "bonus" }] },
    items: []
  };
  assert.equal(featSlotReason(actor, "basicCombat", "bonus"), "");
  actor.items.push({ type: "feat", system: { acquisitionSource: "bonus" } });
  assert.match(featSlotReason(actor, "basicCombat", "bonus"), /no longer available/);
  assert.match(featSlotReason(actor, "basicCombat"), /No feat pick/);
});

test("known pistol and revolver kinds do not expand to the whole Handgun category", async () => {
  const { matchesSearch } = await import("../module/apps/browser.mjs");
  const { weaponKind } = await import("../module/rules/item-order.mjs");
  const pistol = weaponKind({ proficiency: "handgun", weaponCategory: "servicePistol" });
  const revolver = weaponKind({ proficiency: "handgun", weaponCategory: "backupRevolver" });
  assert.equal(matchesSearch("pistol", ["Handgun"], pistol), true);
  assert.equal(matchesSearch("pistol", ["Handgun"], revolver), false);
  assert.equal(matchesSearch("revolver", ["Handgun"], pistol), false);
  assert.equal(matchesSearch("revolver", ["Handgun"], revolver), true);
  assert.equal(matchesSearch("handgun", ["Handgun"], revolver), true);
});

test("Common Items filter indexes the actual flag and combines search, category, era and clearing", async () => {
  const previous = game.packs;
  const { buildPacks } = await import("./lib/pack-docs.mjs");
  const light = buildPacks().packs.gear.docs.find(doc => doc.name === "Flashlight");
  const entry = (id, name, system) => ({ uuid: id, _id: id, name, system });
  const entries = [
    entry("light", light.name, light.system),
    entry("future", "Future light", { common: true, caliber: 0, year: "2090" }),
    entry("unclassified", "Unclassified light", { caliber: 0 }),
    entry("standing", "Standing light", { caliber: 0, standingOnly: true }),
    entry("caliber", "Caliber light", { caliber: 1, gearCategory: "E" })
  ];
  game.packs = {
    get: id =>
      id === "spycraft2.gear"
        ? {
            getIndex: async ({ fields }) => {
              assert.ok(fields.includes("system.common"));
              return entries;
            }
          }
        : null
  };
  try {
    const browser = new SpycraftBrowser({ itemType: "gear" });
    browser.filters.caliber = "common";
    let context = await browser._prepareContext({});
    assert.equal(context.calibers.common, "Common Items");
    assert.deepEqual(
      context.rows.map(row => row.name),
      ["Flashlight"]
    );
    browser.filters.search = "flash";
    browser.filters.group = "common";
    assert.equal((await browser._prepareContext({})).rows.length, 1);
    browser.filters.group = "E";
    assert.equal((await browser._prepareContext({})).rows.length, 0);
    browser.filters.group = "";
    browser.filters.search = "";
    browser.filters.showFuture = true;
    assert.equal((await browser._prepareContext({})).rows.length, 2);
    browser.filters.caliber = "1";
    assert.deepEqual(
      (await browser._prepareContext({})).rows.map(row => row.name),
      ["Caliber light"]
    );
    browser.filters.caliber = "";
    assert.equal((await browser._prepareContext({})).rows.length, 5);
  } finally {
    game.packs = previous;
  }
});

test("a filtered Common Item can be acquired through the browser's ordinary Add workflow", async () => {
  const previous = { fromUuid: globalThis.fromUuid, ui: globalThis.ui };
  const { buildPacks } = await import("./lib/pack-docs.mjs");
  const light = buildPacks().packs.gear.docs.find(doc => doc.name === "Flashlight");
  let saved;
  const actor = {
    name: "PC",
    items: [],
    system: { todo: [] },
    createEmbeddedDocuments: async (type, data) => {
      assert.equal(type, "Item");
      saved = data[0];
      return data;
    }
  };
  globalThis.fromUuid = async () => ({
    ...light,
    pack: "spycraft2.gear",
    uuid: "Compendium.spycraft2.gear.Item.light",
    toObject: () => structuredClone(light)
  });
  globalThis.ui = { notifications: { info() {} } };
  try {
    const browser = new SpycraftBrowser({ actor, itemType: "gear" });
    browser.filters.caliber = "common";
    browser.render = async () => {};
    await SpycraftBrowser.DEFAULT_OPTIONS.actions.add.call(
      browser,
      {},
      { closest: () => ({ dataset: { uuid: "light" } }) }
    );
    assert.equal(saved.name, "Flashlight");
    assert.equal(saved.system.common, true);
    assert.equal(saved.system.caliber, 0);
    assert.equal(saved.system.pick, "");
    assert.equal(saved._stats.compendiumSource, "Compendium.spycraft2.gear.Item.light");
    assert.equal(saved._id, undefined);
  } finally {
    Object.assign(globalThis, previous);
  }
});

test("gear browsers default to the character's Caliber and mark higher entries when all are shown", async () => {
  const actor = {
    name: "Agent",
    items: [],
    system: { missionCaliber: 2 },
    checkPrerequisites: () => ({ ok: true, unmet: [] })
  };
  const browser = new SpycraftBrowser({ actor, itemType: "weapon" });
  browser.filters.showFuture = true;
  assert.equal(browser.filters.caliber, "available");
  const filtered = await browser._prepareContext({});
  assert.equal(
    filtered.rows.some(row => row.id === "c"),
    false
  );
  browser.filters.caliber = "";
  const all = await browser._prepareContext({});
  assert.match(all.rows.find(row => row.id === "c").caliberWarning, /Caliber V.*Caliber II/);
});

test("the feat browser stays open for remaining picks and follows the next available tree", async () => {
  const actor = {
    items: [],
    system: {
      feats: { any: { remaining: 0 }, trees: { Melee: { slots: 1, spent: 1 }, Ranged: { slots: 1, spent: 0 } } }
    }
  };
  const browser = new SpycraftBrowser({ actor, itemType: "feat" });
  let closed = 0,
    rendered = 0;
  browser.close = () => closed++;
  browser.render = () => rendered++;
  await browser.closeAfterAdd();
  assert.equal(closed, 0);
  assert.equal(rendered, 1);
  assert.equal(browser.filters.group, "Ranged");
  actor.system.feats.trees.Ranged.spent = 1;
  await browser.closeAfterAdd();
  assert.equal(closed, 1);
});
