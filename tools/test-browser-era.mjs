import test from "node:test";
import assert from "node:assert/strict";

// The gear browser under Historical (p.407): gear newer than the clock's year is listed as a gadget one Caliber up.
class StubApp {}
globalThis.foundry = {
  utils: {},
  applications: { api: { HandlebarsApplicationMixin: Base => Base, ApplicationV2: StubApp } }
};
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
    assert.equal(searched.preview, null, "typing a search does not select a different class without a press");
    const firstClass = new SpycraftBrowser({ actor: { ...actor, items: [] }, itemType: "class" });
    assert.equal((await firstClass._prepareContext({})).preview, null);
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
