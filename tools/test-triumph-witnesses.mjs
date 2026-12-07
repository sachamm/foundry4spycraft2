import test from "node:test";
import assert from "node:assert/strict";

test("an attack Triumph: 2d10 stress for standard witnesses, 1d10 once a session for special ones (p.331)", async () => {
  const { triumphWitnessPlan } = await import("../module/apps/gc/triumph-witnesses.mjs");
  const npc = (uuid, special, flags = {}) => ({
    uuid,
    type: "npc",
    name: uuid,
    system: { npcType: special ? "special" : "standard", vitality: { max: special ? 30 : 0 } },
    flags: { spycraft2: flags }
  });
  const plan = triumphWitnessPlan(
    [
      npc("a", false),
      npc("b", true),
      npc("c", true, { triumphStressSession: "s1" }),
      npc("a", false),
      npc("me", false)
    ],
    "me",
    "s1"
  );
  assert.deepEqual(
    plan.map(row => [row.actor.uuid, row.formula]),
    [
      ["a", "2d10"],
      ["b", "1d10"],
      ["c", null]
    ]
  );
});
