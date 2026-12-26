import test from "node:test";
import assert from "node:assert/strict";
import { coverPlan, saveCoverPlan } from "../module/rules/cover.mjs";
import { incomingDefensePlan } from "../module/rules/defense.mjs";
import { checkIncomingDefense } from "../module/apps/incoming-defense.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";
const sharp = { activeFeatNames: ["Sharpshooter Basics"], classLevels: {} },
  gun = { proficiency: "handgun" },
  defender = {
    sizeModifier: 1,
    defense: { total: 15, dodgeBonuses: 2, dexterity: 3 },
    abilities: { dex: { value: 16, mod: 3 } },
    classLevels: {}
  },
  options = { attackerSystem: sharp, attackerWeapon: gun, ranged: true, opponentConfirmed: true };
test("every combined partial cover grade loses exactly one quarter; total cover, none and ordinary Reflex retain their separate rules", () => {
  for (let personalCover = 0; personalCover <= 4; personalCover++)
    for (let sceneryCover = 0; sceneryCover <= 4; sceneryCover++) {
      const p = coverPlan({ ...options, personalCover, sceneryCover }),
        base = Math.min(4, personalCover + sceneryCover),
        reduction = Number(base > 0 && base < 4);
      assert.equal(p.sharpshooterReduction, reduction);
      assert.equal(p.defenseBonus, (base - reduction) * 2);
      assert.equal(p.reflexBonus, base);
      assert.equal(p.requiresPenetration, base === 4);
      assert.equal(
        saveCoverPlan("ref", { personalCover, sceneryCover, effectBeyondCover: true, ...options }).bonus,
        base
      );
    }
});
test("positive Size Defense bonuses halve with round down, while negative and zero size modifiers remain unchanged", () => {
  for (const sizeModifier of [-8, -2, -1, 0, 1, 2, 3, 4, 8]) {
    const s = { ...defender, sizeModifier },
      before = structuredClone(s),
      p = incomingDefensePlan(s, { ranged: true, cover: options }),
      reduction = Math.max(0, sizeModifier) - Math.floor(Math.max(0, sizeModifier) / 2);
    assert.equal(p.total, s.defense.total - reduction);
    assert.equal(p.sharpshooter.sizeReduction, reduction);
    assert.deepEqual(s, before);
  }
});
test("Precision Takedown, CQB Supremacy and Sharpshooter combine once without negative cover or altering human-shield/reflex rules", () => {
  const attackerSystem = {
    activeFeatNames: ["CQB Supremacy", "Sharpshooter Basics", "Sharpshooter Basics"],
    classLevels: { counterterrorist: 7 },
    cqbRange: 30
  };
  for (let base = 0; base <= 4; base++) {
    const p = coverPlan({ ...options, attackerSystem, personalCover: base, distanceFeet: 30 });
    assert.equal(p.grade, base === 4 ? 4 : 0);
    assert.equal(p.precisionReduction + p.supremacyReduction + p.sharpshooterReduction, base === 4 ? 0 : base);
    assert.equal(p.reflexBonus, base);
  }
  const p = coverPlan({
    ...options,
    attackerSystem: { ...sharp, classLevels: { counterterrorist: 4 } },
    personalCover: 3,
    humanShieldDefense: 2,
    humanShieldConfirmed: true
  });
  assert.equal(p.grade, 1);
  assert.equal(p.defenseBonus, 1);
  assert.equal(p.reflexBonus, 3);
});
test("unearned feat, nonopponent and melee contexts cannot acquire reductions; missing prepared Size and nonranged source fail explicitly", () => {
  for (const attackerSystem of [{ activeFeatNames: [] }, { activeFeatNames: ["Sharpshooter Mastery"] }])
    assert.equal(incomingDefensePlan(defender, { ranged: true, cover: { ...options, attackerSystem } }).total, 15);
  assert.equal(
    incomingDefensePlan(defender, { ranged: true, cover: { ...options, opponentConfirmed: false } }).total,
    15
  );
  assert.throws(() => incomingDefensePlan(defender, { ranged: false, cover: options }), /ranged/);
  assert.throws(
    () => incomingDefensePlan({ ...defender, sizeModifier: undefined }, { ranged: true, cover: options }),
    /Size/
  );
  for (const proficiency of ["edged", "unarmed", "explosives", "unknown"])
    assert.throws(() => coverPlan({ ...options, attackerWeapon: { proficiency } }), /ranged/);
});
let responses, dialogs, warnings, hook;
let attacker, target, weapon;
const list = xs => {
  const m = new Map(xs.map(x => [x.id, x]));
  m[Symbol.iterator] = function* () {
    yield* this.values();
  };
  return m;
};
function setup() {
  weapon = { id: "gun", type: "weapon", name: "Pistol", system: structuredClone(gun) };
  attacker = {
    id: "sharp",
    uuid: "Actor.sharp",
    name: "Sharpshooter",
    isOwner: true,
    system: structuredClone(sharp),
    items: list([weapon])
  };
  target = { id: "target", uuid: "Actor.target", type: "agent", isOwner: true, system: structuredClone(defender) };
  globalThis.game = { user: { isGM: true }, actors: list([attacker, target]) };
  globalThis.ui = {
    notifications: {
      warn: m => {
        warnings.push(m);
        return null;
      }
    }
  };
  globalThis.foundry = {
    utils: { escapeHTML },
    applications: {
      api: {
        DialogV2: {
          input: async o => {
            dialogs.push(o);
            const n = dialogs.length;
            if (hook) hook(n);
            return responses.shift();
          }
        }
      }
    }
  };
  responses = [
    { ranged: true, coverAttacker: "sharp:gun", coverOpponent: true, personalCover: "2", sceneryCover: "0" },
    null
  ];
  dialogs = [];
  warnings = [];
  hook = null;
}
test("incoming dialog selects the observed qualified attacker/weapon and combines cover and Size without document mutation", async () => {
  setup();
  const before = structuredClone([target.system, attacker.system, weapon.system]),
    p = await checkIncomingDefense(target);
  assert.equal(p.total, 16);
  assert.equal(p.cover.grade, 1);
  assert.equal(p.sharpshooter.sizeReduction, 1);
  assert.match(dialogs[0].content, /Sharpshooter Basics/);
  assert.match(dialogs[1].content, /Size Defense bonus \+1 becomes \+0/);
  assert.deepEqual([target.system, attacker.system, weapon.system], before);
  assert.deepEqual(warnings, []);
});
test("source deletion, weapon loss/destruction, feat changes and target Size changes while result is open invalidate the preview", async () => {
  for (const change of [
    () => game.actors.delete("sharp"),
    () => attacker.items.delete("gun"),
    () => (weapon.system.destroyed = true),
    () => (attacker.system.activeFeatNames = []),
    () => attacker.system.activeFeatNames.push("CQB Supremacy"),
    () => (target.system.sizeModifier = 2)
  ]) {
    setup();
    hook = n => {
      if (n === 2) change();
    };
    assert.equal(await checkIncomingDefense(target), false);
    assert.match(warnings[0], /changed/);
    assert.equal(dialogs.length, 2);
  }
});
test("zero-source gains and source changes during declaration do not inject a fresh benefit into the returned preview", async () => {
  for (const change of [
    () => (attacker.system.activeFeatNames = []),
    () => (weapon.system.proficiency = "edged"),
    () => (weapon.system.destroyed = true),
    () => game.actors.delete("sharp")
  ]) {
    setup();
    hook = n => {
      if (n === 1) change();
    };
    assert.equal(await checkIncomingDefense(target), false);
    assert.equal(dialogs.length, 1);
    assert.match(warnings[0], /changed/);
  }
  setup();
  attacker.system = { activeFeatNames: ["CQB Supremacy"], cqbRange: 30 };
  responses[0].coverDistance = "30";
  hook = n => {
    if (n === 1) attacker.system.activeFeatNames.push("Sharpshooter Basics");
  };
  assert.equal(await checkIncomingDefense(target), false);
  assert.match(warnings[0], /changed/);
});
test("inaccessible/unlisted or nonweapon sources cannot be selected, and cancellation creates no result", async () => {
  setup();
  attacker.isOwner = false;
  game.user.isGM = false;
  assert.equal(await checkIncomingDefense(target), false);
  assert.equal(dialogs.length, 1);
  assert.match(warnings[0], /listed/);
  setup();
  weapon.type = "gear";
  assert.equal(await checkIncomingDefense(target), false);
  assert.equal(dialogs.length, 1);
  setup();
  responses = [null];
  assert.equal(await checkIncomingDefense(target), null);
  assert.equal(dialogs.length, 1);
  assert.deepEqual(warnings, []);
});
