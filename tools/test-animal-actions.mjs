import test from "node:test";
import assert from "node:assert/strict";
import { animalAttackActionRefusal } from "../module/rules/animal-grapple.mjs";

test("an animal needs Intelligence 5 or more for a Burst or a Pummel (p.445)", () => {
  const animal = int => ({ npcType: "animal", abilities: { int: { value: int } } });
  assert.match(animalAttackActionRefusal(animal(2), { fireAction: "burst" }), /Burst/);
  assert.match(animalAttackActionRefusal(animal(4), { pummel: true }), /Pummel/);
  assert.equal(animalAttackActionRefusal(animal(5), { fireAction: "burst", pummel: true }), "");
  assert.equal(animalAttackActionRefusal(animal(2), { fireAction: "autofire" }), "");
  assert.equal(animalAttackActionRefusal(animal(2)), "");
  assert.equal(animalAttackActionRefusal({ npcType: "standard" }, { pummel: true }), "");
});
