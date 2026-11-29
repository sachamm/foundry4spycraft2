import test from "node:test";
import assert from "node:assert/strict";
import { tokenNumber, numberedName } from "../module/apps/token-labels.mjs";

test("tokens sharing a name keep one number by token id, whatever order a list uses", () => {
  const scene = { tokens: [] };
  const token = (id, name) => ({ documentName: "Token", id, name, parent: scene });
  const b = token("bbb", "Mercenary"),
    a = token("aaa", "Mercenary"),
    lone = token("ccc", "Guard");
  scene.tokens.push(b, lone, a);
  assert.equal(tokenNumber(a), "#1");
  assert.equal(tokenNumber(b), "#2");
  assert.equal(tokenNumber({ token: b }), "#2");
  assert.equal(tokenNumber(lone), "");
  assert.equal(numberedName("Mercenary", a), "Mercenary #1");
  assert.equal(numberedName("Guard", lone), "Guard");
  assert.equal(tokenNumber(null), "");
});
