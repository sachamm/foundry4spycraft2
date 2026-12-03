import test from "node:test";
import assert from "node:assert/strict";
import { criticalWeaponFailure, weaponFailureState } from "../module/rules/weapon-failures.mjs";
import { recordReplacementPatch } from "../module/rules/record-patch.mjs";

globalThis.game = {
  user: { id: "gc", isGM: true },
  combats: [],
  settings: { get: () => false },
  i18n: { localize: String }
};
globalThis.foundry = { utils: { escapeHTML: String } };
globalThis.ui = { notifications: { warn() {} } };
const notes = [];
globalThis.ChatMessage = {
  create: async data => {
    notes.push(data);
    return data;
  }
};
const { ActorOutcomes } = await import("../module/documents/actor/outcomes.mjs");
const { ActorAttackRolls } = await import("../module/documents/actor/attack-rolls.mjs");
const { recoverWeaponFailure } = await import("../module/apps/weapon-failures.mjs");
const { restoreUpdate } = await import("../module/apps/undo.mjs");

function apply(target, patch) {
  for (const [path, value] of Object.entries(patch)) {
    const keys = path.split(".");
    let at = target;
    for (const key of keys.slice(0, -1)) at = at[key] ??= {};
    const key = keys.at(-1);
    if (key.startsWith("-=")) delete at[key.slice(2)];
    else if (key.startsWith("==")) at[key.slice(2)] = structuredClone(value);
    else at[key] = structuredClone(value);
  }
}
function setup() {
  class Base {
    actorRecordValue(path) {
      return path.split(".").reduce((value, key) => value?.[key], this);
    }
    actorRecordRestorePatch(path, value) {
      return recordReplacementPatch(path, value, this.actorRecordValue(path));
    }
    async update(patch) {
      apply(this, patch);
      if (this.loseResponse) {
        this.loseResponse = false;
        throw Error("lost response");
      }
    }
  }
  const C = ActorAttackRolls(ActorOutcomes(Base)),
    actor = Object.assign(new C(), {
      uuid: "Actor.weapon-failure",
      type: "agent",
      name: "Agent",
      isOwner: true,
      system: {},
      flags: { spycraft2: { aim: { targetUuid: "Actor.target" } } },
      effects: []
    });
  const item = {
    id: "weapon",
    uuid: "Actor.weapon-failure.Item.weapon",
    name: "Pistol",
    type: "weapon",
    parent: actor,
    system: { equipped: true },
    update: async patch => apply(item, patch)
  };
  globalThis.fromUuidSync = uuid => (uuid === item.uuid ? item : uuid === actor.uuid ? actor : null);
  const fight = { id: "failure-fight", started: true, round: 1, turn: 0, combatants: [] };
  const row = { id: "pc", parent: fight, actor, isOwner: true, flags: {}, update: async patch => apply(row, patch) };
  fight.combatant = row;
  fight.combatants.push(row);
  actor.participatingCombat = fight;
  game.combats = [fight];
  game.user.isGM = false;
  notes.length = 0;
  return { actor, item, fight, row };
}
const error = (item, effect = "jam") => ({
  checkKind: "attack",
  weaponUuid: item.uuid,
  criticalFailure: true,
  criticalActivation: { preset: `miss.firearm.${effect}` }
});

test("weapon restrictions come only from an activated ready-made weapon error", () => {
  assert.equal(
    criticalWeaponFailure({ checkKind: "attack", criticalActivation: { preset: "miss.firearm.jam" } }, "m"),
    null
  );
  assert.equal(
    criticalWeaponFailure(
      { checkKind: "skill", criticalFailure: true, criticalActivation: { preset: "miss.firearm.jam" } },
      "m"
    ),
    null
  );
  assert.equal(
    criticalWeaponFailure(
      { checkKind: "attack", criticalFailure: true, criticalActivation: { effect: "custom jam story" } },
      "m"
    ),
    null
  );
});

test("jam survives reload, ends Aim, refuses both attack entry points and recovers for a full action with Undo", async () => {
  const { actor, item, row } = setup();
  await actor.syncRollErrorEffect(error(item), "ChatMessage.error");
  assert.equal(actor.flags.spycraft2.aim, undefined);
  assert.equal(weaponFailureState(actor, item).kind, "jam");
  const reloaded = { flags: structuredClone(actor.flags) };
  assert.equal(weaponFailureState(reloaded, item).cost, "full");
  assert.equal(await actor.rollAttack(item, { askContext: true }), false);
  assert.equal(await actor.rollRangedAttack(item), false);
  assert.equal(await recoverWeaponFailure(actor, item), true);
  assert.equal(weaponFailureState(actor, item), null);
  assert.equal(row.flags.spycraft2.actions.used, 2);
  const entry = notes.at(-1).flags.spycraft2.undo.entries[0];
  apply(actor, restoreUpdate(entry));
  assert.equal(weaponFailureState(actor, item).kind, "jam", "Undo restores the weapon restriction");
  assert.ok(entry.combatants.length, "Undo includes the time spent recovering the weapon");
});

test("independent weapon errors remain separate and a failed critical activation can restore its own effect", async () => {
  const { actor, item } = setup();
  const beforeAim = structuredClone(actor.flags.spycraft2.aim);
  actor.loseResponse = true;
  const restore = await actor.syncRollErrorEffect(error(item), "ChatMessage.jam");
  assert.equal(weaponFailureState(actor, item).kind, "jam", "a committed lost response is recovered");
  await restore();
  assert.equal(weaponFailureState(actor, item), null);
  assert.deepEqual(actor.flags.spycraft2.aim, beforeAim);
  await actor.syncRollErrorEffect(error(item, "broken"), "ChatMessage.broken");
  await actor.syncRollErrorEffect(error(item, "jam"), "ChatMessage.jam");
  assert.equal(weaponFailureState(actor, item).kind, "broken");
  await actor.syncRollErrorEffect({ checkKind: "attack", weaponUuid: item.uuid }, "ChatMessage.jam");
  assert.equal(
    weaponFailureState(actor, item).kind,
    "broken",
    "settling another error cannot clear an independent break"
  );
  assert.equal(await recoverWeaponFailure(actor, item), false, "a player cannot mark a broken weapon repaired");
});

test("weapon recovery refuses insufficient time and off-turn use, and a dropped weapon takes a half action", async () => {
  const { actor, item, fight, row } = setup();
  await actor.syncRollErrorEffect(
    { ...error(item), criticalActivation: { preset: "miss.melee.drop" } },
    "ChatMessage.drop"
  );
  row.flags = { spycraft2: { actions: { round: 1, used: 2 } } };
  assert.equal(await recoverWeaponFailure(actor, item), false);
  assert.equal(weaponFailureState(actor, item).kind, "drop");
  row.flags.spycraft2.actions.used = 0;
  fight.combatant = { actor: { uuid: "Actor.other" } };
  assert.equal(await recoverWeaponFailure(actor, item), false);
  fight.combatant = row;
  assert.equal(await recoverWeaponFailure(actor, item), true);
  assert.equal(row.flags.spycraft2.actions.used, 1);
});
