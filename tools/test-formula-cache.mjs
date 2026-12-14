import test from "node:test";
import assert from "node:assert/strict";
import { evaluate } from "../module/rules/formula.mjs";

test("compiled formulas reject internal slots and increment or decrement expressions", () => {
  for (const formula of ["@x + (v[0])", "++@x", "--@x", "@x++", "@x--"])
    assert.equal(evaluate(formula, { x: 5 }), 0, formula);
});

test("cached paths and arithmetic use current values", () => {
  for (const x of [4, -6, 12]) {
    assert.equal(evaluate("@x", { x }), x);
    assert.equal(evaluate("max(1, @x + 2)", { x }), Math.max(1, x + 2));
    assert.equal(evaluate("-3.5"), -3.5);
  }
});
