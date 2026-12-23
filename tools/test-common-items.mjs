import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildPacks } from "./lib/pack-docs.mjs";
import { commonItemCatalog } from "./lib/common-items.mjs";
import { computeAgent } from "../module/rules/engine.mjs";
import { SPYCRAFT } from "../module/config.mjs";
import { commonItemBundles, commonItemsUsed, reserveInitialization } from "../module/rules/gear-acquisition.mjs";

const read = name => JSON.parse(readFileSync(new URL(`../src/data/${name}.json`, import.meta.url)));
const sources = [read("npc-common-items").items, read("sample-agents").commonSupplies, read("common-items").items];
const { packs } = buildPacks();
const common = packs.gear.docs.filter(doc => doc.system.common);

test("every reviewed book, NPC and sample Common Item is available to PC gear exactly once", () => {
  const ids = common.map(doc => doc.flags.spycraft2.commonItemId);
  assert.equal(ids.length, new Set(ids).size);
  assert.equal(common.length, 310);
  for (const entry of sources.flat()) {
    const matches = common.filter(doc => doc.flags.spycraft2.commonItemId === entry.id);
    assert.equal(matches.length, 1, entry.name);
    assert.equal(matches[0].system.year, entry.year ?? "");
    assert.match(matches[0].system.source, /Spycraft 2\.0 p\.(211|212|213|214|215)/);
  }
  for (const name of ["Flashlight", "Lighter", "Tactical/headset radio, basic", "Magnifying glass", "Lockpick"])
    assert.ok(
      common.some(doc => doc.name === name),
      name
    );
  assert.equal(common.find(doc => doc.name === "Torch").system.bundleSize, 5);
  assert.equal(common.find(doc => doc.name === "Zip ties").system.bundleSize, 20);
  assert.ok(common.every(doc => doc.system.caliber === 0 && doc.system.pick === ""));
});

test("catalogue merging preserves explicit dates and never classifies unrelated Caliber-zero gear", () => {
  const row = { id: "light", name: "Light", year: "1960s", sourcePage: 212 };
  assert.deepEqual(commonItemCatalog({ items: [row, row] }), [row]);
  assert.throws(() => commonItemCatalog({ items: [row, { ...row, name: "Other" }] }), /Conflicting/);
  assert.ok(packs.gear.docs.some(doc => doc.system.caliber === 0 && !doc.system.common));
});

test("PC acquisition and custom Common Items consume their allowance without mission or Possessions picks", () => {
  const derive = items =>
    computeAgent(
      {
        abilities: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(key => [key, { base: 12 }])),
        progression: [],
        misc: {}
      },
      items,
      SPYCRAFT
    );
  const before = derive([]);
  const light = structuredClone(common.find(doc => doc.name === "Flashlight"));
  light.id = "light";
  const after = derive([light]);
  assert.equal(after.commonItems.used, 1);
  assert.equal(after.commonItems.remaining, before.commonItems.remaining - 1);
  assert.deepEqual(after.gearPicks, before.gearPicks);
  assert.deepEqual(after.wealth.possessions.budget, before.wealth.possessions.budget);
  const custom = {
    id: "custom",
    type: "gear",
    name: "Table's custom object",
    system: { common: true, caliber: 0, quantity: 2, pick: "" }
  };
  assert.equal(derive([light, custom]).commonItems.used, 3);
  const torch = common.find(doc => doc.name === "Torch");
  assert.equal(derive([torch]).commonItems.used, 1);
  assert.equal(derive([{ ...light, system: { ...light.system, reserve: true } }]).commonItems.used, 0);
});

const agent = (items, extra = {}) =>
  computeAgent(
    {
      abilities: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(key => [key, { base: 12 }])),
      progression: [],
      misc: {},
      ...extra
    },
    items,
    SPYCRAFT
  );
const owned = (doc, id) => ({ ...structuredClone(doc), id });
const singles = common.filter(doc => doc.system.bundleSize === 1);

test("reserve setup counts a bundled Common Item once, as the sheet does (#626)", () => {
  const nine = singles.slice(0, 9).map((doc, n) => owned(doc, `single${n}`));
  for (const name of ["Zip ties", "Torch"]) {
    const bundle = owned(
      common.find(doc => doc.name === name),
      "bundle"
    );
    assert.equal(bundle.system.quantity, bundle.system.bundleSize, name);
    const items = [...nine, bundle],
      system = agent(items);
    assert.equal(system.commonItems.used, 10, name);
    assert.equal(system.commonItems.remaining, 2, name);
    assert.equal(commonItemsUsed(system, items), system.commonItems.used, name);
    assert.equal(reserveInitialization(system, items, { common: 1, intelComplete: true }).common, 1, name);
  }
  // A second bundle of the same entry is a second Common Item, and a part-used bundle is still one.
  const ties = common.find(doc => doc.name === "Zip ties");
  const stack = { ...owned(ties, "stack"), system: { ...ties.system, quantity: 40 } };
  const opened = { ...owned(ties, "opened"), system: { ...ties.system, quantity: 3 } };
  assert.equal(commonItemBundles(stack), 2);
  assert.equal(commonItemBundles(opened), 1);
  assert.equal(agent([stack, opened]).commonItems.used, 3);
});

test("reserve setup and the sheet leave the same Common Items out of the allowance (#626)", () => {
  const light = owned(singles[0], "light");
  const withSystem = (id, patch, type = "gear") => ({ ...light, id, type, system: { ...light.system, ...patch } });
  const acquired = withSystem("acquired", { reserveAcquisition: { epoch: "initial", attemptId: "a1" } });
  const sidearm = withSystem("sidearm", {}, "weapon");
  const vest = withSystem("vest", {}, "armor");
  const base = agent([]);
  // Wisdom 12: 12 starting choices and 4 a mission, so 15 held leaves 1 for reserve setup.
  const fifteen = singles.slice(1, 16).map((doc, n) => owned(doc, `held${n}`));
  for (const extra of [acquired, sidearm, vest]) {
    const items = [...fifteen, extra],
      system = agent(items);
    assert.equal(system.commonItems.used, 15, extra.id);
    assert.equal(commonItemsUsed(system, items), 15, extra.id);
    assert.equal(reserveInitialization(system, items, { common: 1, intelComplete: true }).common, 1, extra.id);
  }
  const improvised = withSystem("improvised", {
    classGearGrant: { id: "grant", epoch: "initial", source: "improvisation" }
  });
  const grants = { grant: { epoch: "initial", source: "improvisation", name: light.name, itemId: "improvised" } };
  const granted = agent([...fifteen, improvised], { classGearGrants: grants });
  assert.equal(granted.commonItems.used, 15);
  assert.equal(granted.commonItems.remaining, base.commonItems.remaining - 15);
  assert.equal(reserveInitialization(granted, [...fifteen, improvised], { common: 1, intelComplete: true }).common, 1);
  // The same object without its grant record is an ordinary Common Item in both counts.
  const unrecorded = agent([...fifteen, improvised]);
  assert.equal(unrecorded.commonItems.used, 16);
  assert.throws(
    () => reserveInitialization(unrecorded, [...fifteen, improvised], { common: 1, intelComplete: true }),
    /Common Items/
  );
});

test("a legacy reserved Common Item bundle fills one reserve slot (#626)", () => {
  const torch = common.find(doc => doc.name === "Torch");
  const reserved = { ...owned(torch, "reserved"), system: { ...torch.system, reserve: true } };
  assert.equal(agent([reserved]).reserveUsed, 1);
  assert.equal(agent([reserved]).commonItems.used, 0);
});
