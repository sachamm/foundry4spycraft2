import test from "node:test";
import assert from "node:assert/strict";

// Item lists sort by kind then name: a weapon by proficiency and the book's subcategory, everything else by name.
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
const weapon = (name, proficiency, weaponCategory = "other", extra = {}) => ({
  uuid: name,
  _id: name,
  name,
  type: "weapon",
  system: { proficiency, weaponCategory, caliber: 1, ...extra }
});
const index = [
  weapon("Zeta revolver", "handgun", "serviceRevolver"),
  weapon("Alpha revolver", "handgun", "serviceRevolver"),
  weapon("Pocket pistol", "handgun", "holdoutPistol"),
  weapon("Bolt gun", "rifle", "boltActionRifle"),
  weapon("Assault gun", "rifle", "assaultRifle"),
  weapon("Machete", "edged")
];
globalThis.game = {
  packs: { get: () => ({ getIndex: async () => index }) },
  settings: { get: () => undefined },
  i18n: { localize: key => key, format: key => key }
};
const { SPYCRAFT } = await import("../module/config.mjs");
globalThis.CONFIG = { SPYCRAFT };
const { compareByName, compareByLabelThenName, sortedWeapons, weaponKind } =
  await import("../module/rules/item-order.mjs");
const { SpycraftBrowser } = await import("../module/apps/browser.mjs");

test("a weapon's kind is its firearm subcategory, or its proficiency when it has none", () => {
  assert.equal(weaponKind({ proficiency: "rifle", weaponCategory: "assaultRifle" }).label, "Assault rifle");
  assert.equal(weaponKind({ proficiency: "edged", weaponCategory: "other" }).label, "Edged");
  assert.equal(weaponKind({ proficiency: "vehicleWeapon", weaponCategory: "vehicle" }).label, "Vehicle Weapon");
});

test("weapons sort by proficiency, then subcategory in the book's order, then name", () => {
  assert.deepEqual(
    sortedWeapons([{ name: "Note", type: "gear" }, ...index]).map(w => w.name),
    ["Machete", "Pocket pistol", "Alpha revolver", "Zeta revolver", "Assault gun", "Bolt gun"]
  );
});

test("other lists sort by name, ignoring case, and keep the added order for a tie", () => {
  const items = [
    { name: "radio", sort: 3 },
    { name: "Camera", sort: 1 },
    { name: "Radio", sort: 2 }
  ];
  assert.deepEqual(
    items.sort(compareByName).map(i => `${i.name}${i.sort}`),
    ["Camera1", "Radio2", "radio3"]
  );
  const vehicles = [
    { name: "Van", cls: "Standard" },
    { name: "Bike", cls: "Personal" },
    { name: "Coupe", cls: "Standard" }
  ];
  assert.deepEqual(
    vehicles.sort(compareByLabelThenName(v => v.cls)).map(v => v.name),
    ["Bike", "Coupe", "Van"]
  );
});

async function browse(filters = {}) {
  const browser = new SpycraftBrowser({ itemType: "weapon" });
  Object.assign(browser.filters, filters);
  return browser._prepareContext({});
}

test("the weapon browser lists by subcategory and nests subcategories under each proficiency", async () => {
  const context = await browse();
  assert.deepEqual(
    context.rows.map(r => `${r.groupLabel}: ${r.name}`),
    [
      "Edged: Machete",
      "Holdout pistol: Pocket pistol",
      "Service revolver: Alpha revolver",
      "Service revolver: Zeta revolver",
      "Assault rifle: Assault gun",
      "Bolt-action rifle: Bolt gun"
    ]
  );
  assert.deepEqual(
    context.weaponGroups.map(g => [g.label, g.nested, g.options.map(o => o.value)]),
    [
      ["Edged", false, ["edged"]],
      ["Handgun", true, ["handgun", "handgun/holdoutPistol", "handgun/serviceRevolver"]],
      ["Rifle", true, ["rifle", "rifle/assaultRifle", "rifle/boltActionRifle"]]
    ]
  );
  assert.equal(context.weaponGroups[1].options[0].label, "Handgun, any kind");
});

test("picking a proficiency shows all its subcategories; picking a subcategory shows only that one", async () => {
  assert.deepEqual(
    (await browse({ group: "rifle" })).rows.map(r => r.name),
    ["Assault gun", "Bolt gun"]
  );
  const one = await browse({ group: "handgun/serviceRevolver" });
  assert.deepEqual(
    one.rows.map(r => r.name),
    ["Alpha revolver", "Zeta revolver"]
  );
  assert.equal(one.weaponGroups[1].options[2].selected, true);
});

test("searching a proficiency still finds weapons now labelled by subcategory", async () => {
  assert.deepEqual(
    (await browse({ search: "handgun" })).rows.map(r => r.name),
    ["Pocket pistol", "Alpha revolver", "Zeta revolver"]
  );
  assert.deepEqual(
    (await browse({ search: "sniper" })).rows.map(r => r.name),
    ["Assault gun", "Bolt gun"]
  );
});
