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
