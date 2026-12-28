import test from "node:test";
import assert from "node:assert/strict";
import { makeFatigueActor } from "./fixtures/fatigue-actor.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";
import { commitHudAttack } from "../module/apps/hud-operations.mjs";
import { combatStamp } from "../module/apps/turn-guard.mjs";
import { applyUndo } from "../module/apps/undo.mjs";
import { spendWeaponShots } from "../module/apps/ammunition-use.mjs";

foundry.utils.escapeHTML = escapeHTML;
const collection = doc => Object.assign([doc], { get: id => (id === doc.id ? doc : undefined) });

function setup() {
  const player = (game.user = { id: "player", isGM: false });
  const actor = makeFatigueActor();
  actor.flags = {};
  actor.getRollData = () => ({});
  actor.rollCheck = async () => ({ id: "roll.1" });
  const receipts = { prior: 2 };
  const gun = {
    id: "gun",
    uuid: actor.uuid + ".Item.gun",
    documentName: "Item",
    parent: actor,
    name: "Pistol",
    type: "weapon",
    isOwner: true,
    system: {
      ammo: "7M2",
      shotsLoaded: 7,
      shotsSpare: 7,
      loadedAmmoId: "round",
      proficiency: "handgun",
      weaponCategory: "backupPistol",
      sizeHands: "D/1h",
      equipped: true,
      carried: true,
      quantity: 1,
      error: 1,
      threat: 20,
      damage: "1d6",
      range: 30,
      fireModes: ["single"],
      fireMode: "single"
    },
    flags: { spycraft2: { mobAmmoReceipts: receipts } },
    async update(patch) {
      for (const [path, value] of Object.entries(patch)) {
        const key = path.split(".").at(-1);
        if (path.startsWith("system.")) this.system[key] = value;
        else if (key.startsWith("-=")) delete receipts[key.slice(2)];
        else receipts[key] = value;
      }
    }
  };
  actor.items = collection(gun);
  const c = {
    id: "c",
    actor,
    isOwner: true,
    flags: { spycraft2: { actions: { round: 1, used: 1, sources: ["Aim"], reservations: [] } } },
    async update(patch) {
      if ("flags.spycraft2.readiedTriggered.hudAttackId" in patch) {
        const fired = this.flags.spycraft2.readiedTriggered;
        if ("flags.spycraft2.readiedTriggered.used" in patch)
          fired.used = patch["flags.spycraft2.readiedTriggered.used"];
        fired.hudAttackId = patch["flags.spycraft2.readiedTriggered.hudAttackId"];
      } else this.flags.spycraft2.actions = Object.values(patch)[0];
    }
  };
  const combat = (c.parent = {
    id: "fight",
    started: true,
    combatant: c,
    combatants: collection(c),
    round: 1,
    turn: 0
  });
  Object.defineProperty(actor, "participatingCombat", { value: combat });
  game.combats = collection(combat);
  for (const doc of [actor, c, gun]) doc.testUserPermission = user => user === player;
  globalThis.fromUuidSync = uuid => [actor, gun].find(doc => doc.uuid === uuid);
  globalThis.fromUuid = async uuid => fromUuidSync(uuid);
  const notes = [];
  globalThis.ChatMessage = {
    create: async data =>
      notes.push({
        ...structuredClone(data),
        author: player,
        async update(p) {
          this.flags.spycraft2.undo.done = p["flags.spycraft2.undo.done"];
        }
      })
  };
  async function attack() {
    const stamp = combatStamp(actor);
    const card = await actor.rollAttack(gun, { attackAction: "standard", aimed: true }, (cost, post) =>
      commitHudAttack(actor, stamp, cost, post, () => {})
    );
    game.user = { id: "gc", isGM: true };
    return card;
  }
  return { actor, gun, c, receipts, notes, attack };
}

test("GC Undo of the player's HUD attack returns only its shot, receipt and pip once", async () => {
  const { gun, c, receipts, notes, attack } = setup();
  assert.ok(await attack());
  assert.equal(notes.length, 1);
  assert.equal(c.flags.spycraft2.actions.used, 2);
  assert.equal(gun.system.shotsLoaded, 6);
  assert.deepEqual(receipts, { prior: 2, "roll~d1": 1 });
  gun.system.errorState = "broken";
  await Promise.all([applyUndo(notes[0]), applyUndo(notes[0])]);
  assert.equal(c.flags.spycraft2.actions.used, 1);
  assert.equal(gun.system.shotsLoaded, 7);
  assert.equal(gun.system.shotsSpare, 7);
  assert.equal(gun.system.errorState, "broken");
  assert.deepEqual(receipts, { prior: 2 });
  await spendWeaponShots(gun, 1, { declarationId: "roll.1" });
  await applyUndo(notes[0]);
  assert.equal(gun.system.shotsLoaded, 6);
});

for (const [name, change] of Object.entries({
  reload: gun => Object.assign(gun.system, { shotsLoaded: 7, shotsSpare: 6 }),
  spend: gun => spendWeaponShots(gun, 1, { declarationId: "later" }),
  replacement: gun => {
    gun.system.loadedAmmoId = "other";
  },
  receipt: (_, receipts) => {
    delete receipts["roll~d1"];
  },
  "later payment with matching counts": (_, receipts) => {
    receipts.later = 1;
  },
  "lost author permission": gun => {
    gun.testUserPermission = () => false;
  }
}))
  test("HUD Undo preserves ammo after " + name, async () => {
    const { gun, c, receipts, notes, attack } = setup();
    await attack();
    await change(gun, receipts);
    const before = structuredClone([gun.system, receipts]);
    await applyUndo(notes[0]);
    assert.deepEqual([gun.system, receipts], before);
    assert.equal(c.flags.spycraft2.actions.used, 1);
  });

test("a failed payment surfaces after posting and leaves only the action to undo", async () => {
  const { gun, c, receipts, notes, attack } = setup();
  gun.update = async () => {
    throw Error("payment failed");
  };
  await assert.rejects(attack(), /payment failed/);
  assert.equal(c.flags.spycraft2.actions.used, 2);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].flags.spycraft2.undo.entries.length, 1);
  game.user = { id: "gc", isGM: true };
  await applyUndo(notes[0]);
  assert.equal(c.flags.spycraft2.actions.used, 1);
  assert.equal(gun.system.shotsLoaded, 7);
  assert.deepEqual(receipts, { prior: 2 });
});

test("cancelled HUD rolls leave no shot payment or Undo", async () => {
  const { actor, gun, c, receipts, notes, attack } = setup();
  actor.rollCheck = async () => null;
  assert.equal(await attack(), null);
  assert.equal(c.flags.spycraft2.actions.used, 1);
  assert.equal(notes.length, 0);
  assert.equal(gun.system.shotsLoaded, 7);
  assert.deepEqual(receipts, { prior: 2 });
});

for (const mode of ["untracked", "already paid"])
  test("HUD Undo leaves " + mode + " ammo alone", async () => {
    const { gun, c, receipts, notes, attack } = setup();
    if (mode === "untracked") gun.system.ammo = "";
    else receipts["roll~d1"] = 1;
    const before = structuredClone([gun.system, receipts]);
    await attack();
    assert.equal(notes[0].flags.spycraft2.undo.entries.length, 1);
    await applyUndo(notes[0]);
    assert.deepEqual([gun.system, receipts], before);
    assert.equal(c.flags.spycraft2.actions.used, 1);
  });

test("HUD payment uses the current weapon after the roll and preserves a concurrent spend", async () => {
  const { actor, gun, receipts, notes, attack } = setup();
  actor.rollCheck = async () => {
    await spendWeaponShots(gun, 2, { declarationId: "other" });
    return { id: "roll.1" };
  };
  await attack();
  assert.equal(gun.system.shotsLoaded, 4);
  await applyUndo(notes[0]);
  assert.equal(gun.system.shotsLoaded, 5);
  assert.deepEqual(receipts, { prior: 2, other: 2 });
});

test("HUD Undo restores untouched supply counters and only prunes its own receipt", async () => {
  const { gun, receipts, notes, attack } = setup();
  gun.system.shotsLoaded = gun.system.shotsSpare = null;
  for (let i = 0; i < 31; i++) receipts["other" + i] = 1;
  await attack();
  assert.equal(Object.keys(receipts).length, 32);
  await applyUndo(notes[0]);
  assert.equal(gun.system.shotsLoaded, null);
  assert.equal(gun.system.shotsSpare, null);
  assert.equal(Object.keys(receipts).length, 31);
  assert.equal(receipts["roll~d1"], undefined);
});

function readyAttack() {
  const fixture = setup(),
    { c } = fixture;
  const fight = c.parent;
  fight.combatant = { id: "patrol", actor: { uuid: "Actor.patrol" } };
  fight.combatants.push(fight.combatant);
  c.flags.spycraft2.readiedTriggered = { round: 1, turn: 0, used: false, lapsed: false, trigger: "test" };
  return { ...fixture, fight };
}

test("GC Undo returns only the triggered HUD Attack and its shot once, preserving normal actions", async () => {
  const { c, gun, receipts, attack, notes } = readyAttack();
  const flags = c.flags.spycraft2;
  const before = structuredClone(flags.actions);
  await attack();
  assert.equal(flags.readiedTriggered.used, true);
  assert.ok(flags.readiedTriggered.hudAttackId);
  assert.deepEqual(flags.actions, before);
  assert.equal(gun.system.shotsLoaded, 6);
  flags.actions = { round: 1, used: 2, sources: ["Aim", "Move"] };
  await Promise.all([applyUndo(notes[0]), applyUndo(notes[0])]);
  assert.deepEqual(flags.readiedTriggered, {
    round: 1,
    turn: 0,
    used: false,
    lapsed: false,
    trigger: "test",
    hudAttackId: null
  });
  assert.deepEqual(flags.actions, { round: 1, used: 2, sources: ["Aim", "Move"] });
  assert.equal(gun.system.shotsLoaded, 7);
  assert.deepEqual(receipts, { prior: 2 });
  flags.readiedTriggered.used = true;
  await applyUndo(notes[0]);
  assert.equal(flags.readiedTriggered.used, true);
});

for (const [name, change] of Object.entries({
  turn: ({ fight }) => fight.turn++,
  round: ({ fight }) => fight.round++,
  stopped: ({ fight }) => (fight.started = false),
  interrupted: ({ fight }) => (fight.combatant = { id: "changed" }),
  lapsed: ({ c }) => (c.flags.spycraft2.readiedTriggered.lapsed = true),
  replaced: ({ c }) => (c.flags.spycraft2.readiedTriggered.hudAttackId = "new"),
  changed: ({ c }) => (c.flags.spycraft2.readiedTriggered.trigger = "different"),
  removed: ({ c }) => delete c.flags.spycraft2.readiedTriggered,
  another: ({ fight }) =>
    (fight.combatant.flags = { spycraft2: { readiedTriggered: { round: 1, turn: 0, used: false } } }),
  untrusted: ({ c }) => (c.testUserPermission = () => false),
  foreign: ({ c }) => (c.actor = { uuid: "Actor.foreign" }),
  forged: ({ notes }) =>
    (notes[0].flags.spycraft2.undo.entries.at(-1).combatants[0].readySpend.fired.hudAttackId = "fake")
})) {
  test("GC Undo never revives a triggered action after " + name, async () => {
    const fixture = readyAttack(),
      { c, attack, notes } = fixture;
    await attack();
    change(fixture);
    const before = structuredClone(c.flags);
    await applyUndo(notes[0]);
    assert.deepEqual(c.flags, before);
  });
}

test("a triggered attack without counted ammunition still posts a usable Undo", async () => {
  const { c, gun, attack, notes } = readyAttack();
  gun.system.ammo = "";
  await attack();
  assert.equal(notes[0].flags.spycraft2.undo.entries.length, 1);
  await applyUndo(notes[0]);
  assert.equal(c.flags.spycraft2.readiedTriggered.used, false);
});

test("a turn change followed by a rewind cannot revive a HUD Ready payment", async t => {
  const { installFluidInitiativeHooks } = await import("../module/apps/gc/combat.mjs");
  const hooks = globalThis.Hooks,
    users = game.users;
  t.after(() => {
    globalThis.Hooks = hooks;
    game.users = users;
  });
  let advance;
  globalThis.Hooks = {
    once() {},
    on(event, fn) {
      if (event === "updateCombat" && fn.name === "noteTurnAdvance") advance = fn;
    }
  };
  installFluidInitiativeHooks();
  for (const options of [{ direction: 1 }, { direction: -1 }, {}]) {
    const { attack, notes, fight, c } = readyAttack();
    await attack();
    game.users = { activeGM: game.user };
    fight.turn = 1;
    advance(fight, { turn: 1 }, options);
    fight.turn = 0;
    assert.equal(c.flags.spycraft2.readiedTriggered.hudAttackId, null);
    await applyUndo(notes[0]);
    assert.equal(c.flags.spycraft2.readiedTriggered.used, true);
  }
});
test("cancelling a triggered attack tolerates reordered trigger fields", async () => {
  const { c, actor, attack, notes } = readyAttack();
  actor.rollCheck = async () => {
    const flags = c.flags.spycraft2;
    flags.readiedTriggered = Object.fromEntries(Object.entries(flags.readiedTriggered).reverse());
    return null;
  };
  await attack();
  assert.equal(c.flags.spycraft2.readiedTriggered.used, false);
  assert.equal(notes.length, 0);
});
