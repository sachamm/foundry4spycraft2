import test from "node:test";
import assert from "node:assert/strict";
import { actor, controls, opts } from "./fixtures/side-stance.mjs";
import { limitedUseAbilities } from "../module/rules/limited-uses.mjs";
import { SPYCRAFT } from "../module/config.mjs";
import { scopedUseSpec } from "../module/rules/manual-uses.mjs";
import { attackActionCost } from "../module/rules/combat-actions.mjs";

function make(feats) {
  const a = actor();
  Object.assign(a.items[0].system, {
    proficiency: "unarmed",
    meleeFamily: "",
    isMelee: true,
    qualities: "",
    sizeHands: "T/1h",
    useHands: 1
  });
  a.system.activeFeatNames = feats;
  a.system.combatStance = null;
  a.system.resourceUses = {};
  a.system.limitedUses = limitedUseAbilities(a.system, a.items, SPYCRAFT);
  a.flags = { spycraft2: {} };
  game.combat.round = a.clock.round;
  game.settings.get = (_scope, key) => (key === "usagePeriods" ? { scene: "first", session: "session" } : {});
  a.update = async patch => {
    for (const [path, value] of Object.entries(patch)) {
      const keys = path.split(".");
      let target = a;
      for (const key of keys.slice(0, -1)) target = target[key] ??= {};
      const key = keys.at(-1);
      if (key.startsWith("-=")) delete target[key.slice(2)];
      else target[key] = structuredClone(value);
    }
    return a;
  };
  return a;
}
const attack = (a, options) => a.rollAttack(a.items[0], { ...opts(), ...options });

test("Vitalize automatically spends one use per selected teammate and scene, including failed attacks", async () => {
  const a = make(["Spirit Moves"]);
  const first = await attack(a, { unarmedTrick: "vitalize", vitalizeTeammateConfirmed: true });
  assert.ok(first);
  const source = scopedUseSpec(
    a.system.limitedUses.find(row => row.id === "vitalize"),
    "Actor.target"
  );
  assert.equal(a.system.resourceUses[source.id].used, 1);
  assert.equal(first.flags.spycraft2.limitedTrickUse.targetActorUuid, "Actor.target");
  assert.ok(!(await attack(a, { unarmedTrick: "vitalize", vitalizeTeammateConfirmed: true })));
  assert.ok(await attack(a, { ...opts("Actor.other"), unarmedTrick: "vitalize", vitalizeTeammateConfirmed: true }));
  game.settings.get = (_scope, key) => (key === "usagePeriods" ? { scene: "second", session: "session" } : {});
  assert.ok(await attack(a, { unarmedTrick: "vitalize", vitalizeTeammateConfirmed: true }));
});

test("Hurricane Kick records one full-action declaration and at most five attacks in the round", async () => {
  const a = make(["Kicking Supremacy"]),
    cards = [];
  for (let i = 0; i < 5; i++) cards.push(await attack(a, { unarmedTrick: "hurricaneKick", kick: true }));
  assert.ok(cards.every(Boolean));
  assert.equal(a.system.resourceUses.hurricaneKick.used, 1);
  assert.equal(a.system.resourceUses.hurricaneKickAttacks.used, 5);
  assert.deepEqual(cards.map(attackActionCost), ["full", null, null, null, null]);
  await assert.rejects(attack(a, { unarmedTrick: "hurricaneKick", kick: true }), /five Hurricane/);
  a.clock.round++;
  game.combat.round++;
  assert.ok(await attack(a, { unarmedTrick: "hurricaneKick", kick: true }));
  assert.equal(a.system.resourceUses.hurricaneKickAttacks.used, 1);
});

test("combined attack abilities reserve each source once without a nested transaction; failed posts refund and committed posts remain spent", async () => {
  const a = make(["Kicking Supremacy", "All or Nothing"]);
  const first = await attack(a, { unarmedTrick: "hurricaneKick", kick: true, allOrNothing: true });
  assert.ok(first);
  assert.equal(a.system.resourceUses.allOrNothing.used, 1);
  assert.equal(a.system.resourceUses.hurricaneKick.used, 1);
  assert.equal(a.system.resourceUses.hurricaneKickAttacks.used, 1);
  controls.mode = "before";
  await assert.rejects(attack(a, { unarmedTrick: "hurricaneKick", kick: true }), /posting failed/);
  assert.equal(a.system.resourceUses.hurricaneKickAttacks.used, 1);
  controls.mode = "after";
  const posted = await attack(a, { unarmedTrick: "hurricaneKick", kick: true });
  assert.ok(posted);
  assert.equal(a.system.resourceUses.hurricaneKickAttacks.used, 2);
  assert.equal(posted.flags.spycraft2.limitedTrickUse.attack, 2);
  controls.mode = "normal";
});

test("source, target and epoch changes during the dice throw stop the result and retain no spent use", async () => {
  for (const change of [
    a => {
      a.system.limitedUses = [];
    },
    a => {
      game.combat.round++;
    }
  ]) {
    const a = make(["Kicking Supremacy"]);
    controls.draw = async () => change(a);
    await assert.rejects(
      attack(a, { unarmedTrick: "hurricaneKick", kick: true }),
      /changed|current round|reserved use/
    );
    assert.equal(a.system.resourceUses.hurricaneKickAttacks, undefined);
    assert.equal(game.messages.length, 0);
  }
});
