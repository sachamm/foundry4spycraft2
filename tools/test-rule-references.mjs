import test from "node:test";
import assert from "node:assert/strict";
import { buildPacks } from "./lib/pack-docs.mjs";
import {
  rulePages,
  pageReference,
  sourcePages,
  itemPages,
  classAbilityPages,
  skillPages,
  controlPages,
  withReference
} from "../module/rules/references.mjs";
import { ruleTip } from "../module/sheets/rule-tips.mjs";
import { skillTip } from "../module/sheets/bonus-tips.mjs";
import { conditionStamps } from "../module/sheets/agent-ux.mjs";
import { referenceTooltip, tooltipText } from "../module/apps/ui-tooltips.mjs";

test("printed references format one page, ranges and separated pages consistently", () => {
  assert.equal(pageReference([123]), "Spycraft 2.0 p.123");
  assert.equal(pageReference([342, 340, 341, 340, 354, NaN, -2]), "Spycraft 2.0 pp.340–342, 354");
  assert.equal(pageReference([]), "");
  assert.deepEqual(sourcePages("Common Item — Spycraft 2.0 pp.212–213"), [212, 213]);
  assert.deepEqual(sourcePages("My campaign 2026 p.123"), []);
  assert.deepEqual(sourcePages("Spycraft 2.0 (summary)"), []);
  assert.equal(withReference("A rule", []), "A rule");
  const text = withReference("A rule", [123]);
  assert.equal(withReference(text, [123]), text);
});

test("all printed picks and class abilities have verified references, while unknown custom picks stay uncited", () => {
  const { packs } = buildPacks();
  for (const group of ["classes", "origins", "feats"])
    for (const item of packs[group].docs) assert.ok(itemPages(item).length, `${group}: ${item.name}`);
  for (const item of packs.classes.docs) {
    for (const row of [...item.system.abilities, item.system.coreAbility].filter(Boolean))
      assert.ok(classAbilityPages(item.system.identifier, row.name).length, `${item.name}: ${row.name}`);
  }
  assert.deepEqual(rulePages("feats", "Armor Basics"), [172]);
  assert.deepEqual(classAbilityPages("advocate", "Absolute certainty"), [30]);
  assert.deepEqual(itemPages({ type: "gear", system: { source: "Spycraft 2.0 p.226" } }), [226]);
  assert.deepEqual(itemPages({ type: "feat", name: "A new custom feat", system: {} }), []);
  assert.deepEqual(classAbilityPages("custom", "Invented ability"), []);
});

test("skill, condition and rule summaries carry their precise source without dropping mechanics or secrets", () => {
  assert.deepEqual(skillPages("cultures"), [123]);
  assert.deepEqual(skillPages("cultures", "linguistics"), [124]);
  const tip = ruleTip({
    kind: "Feat",
    summary: '<p>Original mechanics.</p><section class="secret">Secret!</section>',
    pages: [172]
  });
  assert.match(tip.text, /Original mechanics.*Spycraft 2.0 p\.172/);
  assert.match(tip.html, /Spycraft 2.0 p\.172/);
  assert.doesNotMatch(tip.text, /Secret!/);
  const skill = skillTip({ skillTotals: { cultures: { totals: [{ ability: "int", total: 4 }] } } }, "cultures", [
    "int"
  ]);
  assert.ok(skill.some(row => row[0] === "Total"));
  assert.equal(skill.at(-1)[0], "Spycraft 2.0 p.123");
  const stamps = conditionStamps({ conditionContext: { baffled: true }, shakenState: { label: "Shaken II" } });
  assert.ok(stamps.some(row => row.tip.includes("Spycraft 2.0 p.340")));
  assert.ok(stamps.some(row => row.tip.includes("Spycraft 2.0 p.342")));
});

test("combat tooltips retain authored HTML and citations survive repeated enhancement; UI controls remain uncited", () => {
  assert.deepEqual(controlPages({ action: "takeAim" }), [354]);
  assert.deepEqual(controlPages({ action: "reloadWeapon" }), [359]);
  assert.deepEqual(controlPages({ action: "takeTotalDefense" }), [361]);
  const attrs = new Map([
    ["data-tooltip", "Dodge bonus until your next turn"],
    ["data-tooltip-html", "<b>Dodge bonus</b>"]
  ]);
  const control = {
    dataset: { action: "takeTotalDefense" },
    getAttribute: key => attrs.get(key),
    setAttribute: (key, value) => attrs.set(key, value)
  };
  referenceTooltip(control);
  referenceTooltip(control);
  assert.equal(attrs.get("data-tooltip").match(/Spycraft/g).length, 1);
  assert.equal(attrs.get("data-tooltip-html"), "<b>Dodge bonus</b><br>Spycraft 2.0 p.361");
  for (const action of ["itemEdit", "itemDelete", "tab", "browse", "clockOpen"]) {
    assert.deepEqual(controlPages({ action }), []);
    assert.doesNotMatch(tooltipText({ action, label: "Navigation" }), /Spycraft 2\.0/);
  }
});
