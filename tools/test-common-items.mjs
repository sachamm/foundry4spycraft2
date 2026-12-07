import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildPacks } from "./lib/pack-docs.mjs";
import { commonItemCatalog } from "./lib/common-items.mjs";
import { computeAgent } from "../module/rules/engine.mjs";
import { SPYCRAFT } from "../module/config.mjs";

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
