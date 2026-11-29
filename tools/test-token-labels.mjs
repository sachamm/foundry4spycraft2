import test from "node:test";
import assert from "node:assert/strict";
import { tokenNumber, numberedName, tokenNumberUpdates } from "../module/apps/token-labels.mjs";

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

test("a token placed later takes the next number and never renumbers the earlier ones", () => {
  const scene = { tokens: [] };
  const token = (id, name, createdTime) => ({
    documentName: "Token",
    id,
    name,
    parent: scene,
    _stats: { createdTime }
  });
  const first = token("zzz", "Guard", 100),
    second = token("mmm", "Guard", 200);
  scene.tokens.push(first, second);
  assert.equal(tokenNumber(first), "#1");
  const third = token("aaa", "Guard", 300);
  scene.tokens.push(third);
  assert.equal(tokenNumber(first), "#1");
  assert.equal(tokenNumber(second), "#2");
  assert.equal(tokenNumber(third), "#3");
});

test("a stored token number holds when another of the name leaves, and new tokens number on from the highest", () => {
  const scene = { tokens: [] };
  const token = (id, createdTime, n) => ({
    documentName: "Token",
    id,
    name: "Guard",
    parent: scene,
    _stats: { createdTime },
    flags: n ? { spycraft2: { tokenNumber: n } } : {}
  });
  const one = token("a", 1, 1),
    two = token("b", 2, 2),
    three = token("c", 3, 3);
  scene.tokens.push(one, two, three);
  scene.tokens.splice(0, 1);
  assert.equal(tokenNumber(two), "#2");
  assert.equal(tokenNumber(three), "#3");
  const fresh = token("d", 4);
  scene.tokens.push(fresh);
  assert.equal(tokenNumber(fresh), "#4");
  assert.deepEqual(tokenNumberUpdates(fresh), [{ _id: "d", "flags.spycraft2.tokenNumber": 4 }]);
});
