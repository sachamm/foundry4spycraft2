import test from "node:test";
import assert from "node:assert/strict";
import { createEnvironment } from "./lib/hbs-harness.mjs";
import {
  VALUE_BUTTON_TEMPLATE,
  typedValue,
  valueButtonHtml,
  valueButtonModel
} from "../module/apps/gc/missions/console/value-button.mjs";

const hbs = createEnvironment();

test("a figure set by the GC reads '(set by GC) [Clear]' and keeps the rule's figure in the tooltip", () => {
  const model = valueButtonModel({ name: "baseXp", value: 1200, rule: 1325, set: true, label: "Base XP" });
  assert.equal(model.shown, "1,200");
  assert.equal(model.tooltip, "By the rules: 1,325");
  assert.equal(model.aria, "Base XP: 1,200. Type another figure.");
  assert.equal(model.clearAria, "Clear Base XP: back to 1,325");
  assert.equal(model.setText, "(set by GC)");
  const html = valueButtonHtml(model);
  assert.match(html, /<button type="button" class="gc-value" data-value-button data-name="baseXp" data-value="1200"/);
  assert.match(
    html,
    /<span class="gc-value-set">\(set by GC\)<\/span> <button type="button" class="gc-value-clear" data-value-clear/
  );
});

test("the rule's figure has no Clear; with a field, the hidden input is blank until the GC sets one", () => {
  const rule = valueButtonHtml({ name: "gcDice", value: 5, rule: 5, field: true });
  assert.match(rule, /<input type="hidden" name="gcDice" value="">/);
  assert.doesNotMatch(rule, /data-value-clear/);
  assert.match(
    valueButtonHtml({ name: "gcDice", value: 9, rule: 5, set: true, field: true }),
    /name="gcDice" value="9"/
  );
  assert.doesNotMatch(valueButtonHtml({ name: "x", value: 1, rule: 1 }), /type="hidden"/);
});

test("the partial and the string markup are the same, every case", () => {
  for (const input of [
    { name: "baseXp", value: 1200, rule: 1325, set: true, label: "Base XP" },
    { name: "gcDice", value: 5, rule: 5, field: true },
    { name: "gcDice", value: 9, rule: 5, set: true, field: true, label: "GC dice" },
    { name: "gcDice", value: 4, rule: 5, set: true, scope: "m1" },
    { name: 'a"b', value: null, rule: 3 }
  ]) {
    const model = valueButtonModel(input);
    // The partial breaks its long tags over lines: the same markup once runs of white space are one space.
    const flat = html =>
      html
        .replace(/\{\{!--[\s\S]*?--\}\}/g, "")
        .replace(/\s+/g, " ")
        .trim();
    assert.equal(flat(hbs.render(VALUE_BUTTON_TEMPLATE, model)), flat(valueButtonHtml(model)), JSON.stringify(input));
  }
});

test("a typed figure: a whole number kept, a blank gives the rule's back, anything else keeps the old one", () => {
  assert.equal(typedValue("12"), 12);
  assert.equal(typedValue(" 1,200 "), 1200);
  assert.equal(typedValue("0"), 0);
  assert.equal(typedValue(""), null);
  assert.equal(typedValue("   "), null);
  assert.equal(typedValue("-1"), undefined);
  assert.equal(typedValue("-1", { min: -5 }), -1);
  // A ceiling: a figure above `max` is not a figure (End's base XP stops at 1,000,000).
  assert.equal(typedValue("1,000,000", { max: 1_000_000 }), 1_000_000);
  assert.equal(typedValue("1000001", { max: 1_000_000 }), undefined);
  assert.equal(typedValue("2.5"), undefined);
  assert.equal(typedValue("ten"), undefined);
  // Separators only where they belong; no hexadecimal or exponent notation.
  assert.equal(typedValue("12,345,678"), 12345678);
  assert.equal(typedValue("2,5"), undefined);
  assert.equal(typedValue(","), undefined);
  assert.equal(typedValue("1,20"), undefined);
  assert.equal(typedValue(",120"), undefined);
  assert.equal(typedValue("1200,"), undefined);
  assert.equal(typedValue("1,2000"), undefined);
  assert.equal(typedValue("0x10"), undefined);
  assert.equal(typedValue("1e3"), undefined);
  assert.equal(typedValue("+5"), undefined);
  assert.ok(Object.is(typedValue("-0"), 0), '"-0" is 0');
});

test("a partial that fails to load is tried again on the next draw", async () => {
  const { loadValueButtonPartial } = await import("../module/apps/gc/missions/console/value-button.mjs");
  let calls = 0;
  globalThis.foundry = {
    applications: {
      handlebars: {
        loadTemplates: async paths => {
          calls += 1;
          if (calls === 1) throw new Error("network");
          return paths;
        }
      }
    }
  };
  try {
    await assert.rejects(loadValueButtonPartial(), /network/);
    assert.deepEqual(await loadValueButtonPartial(), [VALUE_BUTTON_TEMPLATE]);
    await loadValueButtonPartial();
    assert.equal(calls, 2, "loaded once it worked, and not again");
  } finally {
    delete globalThis.foundry;
  }
});
