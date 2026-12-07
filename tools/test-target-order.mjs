import test from "node:test";
import assert from "node:assert/strict";
import { opponentsFirst } from "../module/apps/target-order.mjs";

test("known opponents precede allies while unknown sides stay stable and the original list stays intact", () => {
  const actor = (uuid, disposition) => ({ uuid, token: { disposition } });
  const attacker = actor("attacker", 1),
    ally = actor("ally", 1),
    foe = actor("foe", -1),
    unknown = actor("unknown", 0);
  const rows = [ally, unknown, foe, attacker];
  assert.deepEqual(
    opponentsFirst(rows, attacker).map(row => row.uuid),
    ["foe", "unknown", "ally", "attacker"]
  );
  assert.equal(rows[0], ally);
  assert.equal(opponentsFirst(rows, actor("neutral", 0)), rows);
});

test("known opponents are nearest first without moving an ally ahead of them", () => {
  const actor = (uuid, disposition, x, y) => ({ uuid, token: { disposition, x, y } });
  const attacker = actor("source", 1, 0, 0);
  const far = actor("far", -1, 100, 0),
    near = actor("near", -1, 10, 0),
    ally = actor("ally", 1, 1, 0);
  assert.deepEqual(
    opponentsFirst([far, ally, near], attacker).map(row => row.uuid),
    ["near", "far", "ally"]
  );
});
