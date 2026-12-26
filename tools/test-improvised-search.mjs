import test from "node:test";
import assert from "node:assert/strict";
import {
  improvisedSearchPlan,
  improvisedWeaponOptions,
  IMPROVISED_WEAPON_ROWS
} from "../module/rules/improvised-weapons.mjs";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import { weaponAttack, weaponDamage } from "../module/rules/gear.mjs";
import { rollEvidence, rollEvidenceMatches } from "../module/rules/outcomes.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";
const state = () => ({
  level: 4,
  gearCheck: 7,
  activeFeatNames: ["Improvised Weapon Basics"],
  abilities: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(k => [k, { value: 14, mod: 2 }])),
  conditionContext: {},
  actionDice: { value: 5, max: 3, die: 4, explodeAt: 4, bonus: 0 },
  bonusActionDice: {},
  resourceUses: {},
  classLevels: {},
  coreClassIds: []
});
test("Table5.12 exposes every weapon at its exact threshold and permits every lower row, without inventing a weapon for results below one", () => {
  for (let result = -20; result <= 100; result++) {
    assert.deepEqual(
      improvisedWeaponOptions(result),
      IMPROVISED_WEAPON_ROWS.filter(r => r.minimum <= result).flatMap(r => r.weapons)
    );
  }
  assert.equal(improvisedWeaponOptions(17).length, 10);
  for (const result of ["17", 1.5, NaN, Infinity, null])
    assert.throws(() => improvisedWeaponOptions(result), /whole-number/);
});
test("search adds only the active Basics bonus and requires a nonbarren location without requiring mission Reserves", () => {
  const s = state(),
    before = structuredClone(s);
  assert.equal(improvisedSearchPlan(s, { nonBarrenConfirmed: true }).bonus, 10);
  assert.deepEqual(s, before);
  s.activeFeatNames = [];
  assert.equal(improvisedSearchPlan(s, { nonBarrenConfirmed: true }).bonus, 7);
  for (const nonBarrenConfirmed of [false, "true", 1, undefined])
    assert.throws(() => improvisedSearchPlan(s, { nonBarrenConfirmed }), /not barren/);
  for (const gearCheck of [NaN, Infinity, 1.5, "7"])
    assert.throws(() => improvisedSearchPlan({ ...s, gearCheck }, { nonBarrenConfirmed: true }), /Gear check bonus/);
  for (const condition of ["sleeping", "stunned", "unconscious", "held", "pinned"])
    assert.throws(() =>
      improvisedSearchPlan({ ...state(), conditionContext: { [condition]: true } }, { nonBarrenConfirmed: true })
    );
});
test("Basics removes both improvised gear penalties without removing the increased error or adding a Strength bonus to damage", () => {
  for (const proficiency of ["blunt", "edged", "hurled"]) {
    const s = state();
    s.bab = 4;
    s.proficiencyTotals = Object.fromEntries(Object.keys(cfg.proficiencies).map(k => [k, { proficient: true }]));
    s.unarmed = { die: 3, damageBonus: 2 };
    const w = { proficiency, improvised: true, sizeHands: "S/1h", damage: "1d6", errorThreat: "1/20", range: 20 },
      withFeat = weaponAttack(s, w, cfg),
      damage = weaponDamage(s, w);
    s.activeFeatNames = [];
    assert.equal(withFeat.total - weaponAttack(s, w, cfg).total, 2);
    assert.equal(damage.bonus - weaponDamage(s, w).bonus, 2);
    assert.equal(withFeat.error, 2);
    assert.equal(damage.bonus, 0);
  }
});
let serial = 0,
  posts = [],
  failPost = false,
  evaluateHook = null;
globalThis.Actor = class {
  constructor() {
    this.type = "agent";
    this.isOwner = true;
    this.id = "improvised";
    this.uuid = "Actor.improvised";
    this.flags = {};
    this.items = new Map();
    this.system = state();
  }
  async update(patch) {
    for (const [path, value] of Object.entries(patch)) {
      const keys = path.split(".");
      let o = this;
      for (const key of keys.slice(0, -1)) o = o[key] ??= {};
      const key = keys.at(-1);
      if (key.startsWith("-=")) delete o[key.slice(2)];
      else o[key] = structuredClone(value);
    }
  }
};
globalThis.game = {
  ready: false,
  user: { id: "gc", isGM: true },
  combats: [],
  time: { worldTime: 0 },
  settings: { get: () => ({ session: "s", scene: "scene", mission: "mission" }) },
  i18n: { localize: String, format: String }
};
globalThis.CONFIG = { SPYCRAFT: cfg };
globalThis.ui = { notifications: { warn: () => null } };
globalThis.foundry = {
  utils: { escapeHTML, randomID: () => `receipt${++serial}`, deepClone: structuredClone },
  applications: { api: { DialogV2: { input: async () => null } } }
};
globalThis.ChatMessage = { getSpeaker: () => ({}) };
globalThis.Roll = class {
  constructor(_formula, data) {
    this.total = 7 + data.total;
    this.dice = [{ total: 7 }];
  }
  async evaluate() {
    await evaluateHook?.();
    return this;
  }
  async toMessage(data) {
    if (failPost) throw Error("post failed");
    const m = { ...data, id: "message" + ++serial };
    posts.push(m);
    return m;
  }
};
const { SpycraftActor } = await import("../module/documents/actor.mjs");
await import("../module/apps/actor-prompts/index.mjs");
const declare = { nonBarrenConfirmed: true };
function actor() {
  posts = [];
  failPost = false;
  evaluateHook = null;
  return new SpycraftActor();
}
test("the paid Gear search spends exactly one die, adds Basics once and has neither an error/threat range nor a Reserve cost", async () => {
  const a = actor(),
    m = await a.findImprovisedWeapon(declare),
    c = m.flags.spycraft2;
  assert.equal(a.system.actionDice.value, 4);
  assert.equal(c.rawTotal, 17);
  assert.equal(c.rollData.total, 10);
  assert.equal(c.improvisedSearch.featBonus, 3);
  assert.equal(c.checkKind, "gear");
  assert.equal(c.threat, 0);
  assert.equal(c.error, 0);
  assert.equal(a.system.missionReserves, undefined);
  assert.equal(posts.length, 1);
  const e = rollEvidence(c),
    changed = structuredClone(c);
  changed.improvisedSearch.maximumSquares = 1;
  assert.equal(rollEvidenceMatches(e, changed), false);
});
test("cancellation and unavailable surroundings spend nothing, while failed posting or source loss during RNG refunds the reserved payment", async () => {
  let a = actor();
  assert.equal(await a.findImprovisedWeapon(), null);
  assert.equal(a.system.actionDice.value, 5);
  await assert.rejects(a.findImprovisedWeapon({ nonBarrenConfirmed: false }), /not barren/);
  assert.equal(a.system.actionDice.value, 5);
  failPost = true;
  await assert.rejects(a.findImprovisedWeapon(declare), /post failed/);
  assert.equal(a.system.actionDice.value, 5);
  a = actor();
  evaluateHook = () => {
    a.system.activeFeatNames = [];
  };
  await assert.rejects(a.findImprovisedWeapon(declare), /changed/);
  assert.equal(a.system.actionDice.value, 5);
  assert.equal(posts.length, 0);
});
test("Shaken pays the unrolled surcharge once for this search and gradeIV cannot pay or roll", async () => {
  for (const [grade, cost] of [
    [2, 2],
    [3, 3],
    [4, 0]
  ]) {
    const a = actor();
    a.system.conditionContext.shakenGrade = grade;
    await a.findImprovisedWeapon(declare);
    assert.equal(a.system.actionDice.value, 5 - cost);
    assert.equal(posts.length, grade === 4 ? 0 : 1);
  }
});

const { limitedUseAbilities } = await import("../module/rules/limited-uses.mjs");
const combat = id => ({ id, started: true, round: 1, combatants: [{ actor: { uuid: "Actor.improvised" } }] });
function masteryActor({ dice = 0, grade = 0 } = {}) {
  const a = actor();
  a.system.activeFeatNames.push("Improvised Weapon Mastery");
  a.system.actionDice.value = dice;
  a.system.conditionContext.shakenGrade = grade;
  a.system.limitedUses = limitedUseAbilities(a.system, [], cfg);
  game.combat = combat("c1");
  return a;
}
const mastery = { ...declare, useMastery: true };
const key = id => "improvisedWeaponMastery_" + id;
test("Mastery makes every found object adjacent but waives only a deliberately selected search payment during a participating combat", () => {
  const s = state();
  s.activeFeatNames.push("Improvised Weapon Mastery");
  const paid = improvisedSearchPlan(s, declare);
  assert.equal(paid.maximumSquares, 1);
  assert.equal(paid.baseCost, 1);
  assert.equal(paid.useMastery, false);
  const free = improvisedSearchPlan(s, { ...mastery, combatId: "c1" });
  assert.equal(free.baseCost, 0);
  assert.equal(free.combatId, "c1");
  for (const combatId of ["", null, 0])
    assert.throws(() => improvisedSearchPlan(s, { ...mastery, combatId }), /participating combat/);
  s.activeFeatNames.pop();
  assert.throws(() => improvisedSearchPlan(s, { ...mastery, combatId: "c1" }), /active feat/);
});
test("Mastery performs one zero-die search per combat, retains spent history across source reacquisition and refreshes only in a new combat", async () => {
  const a = masteryActor(),
    m = await a.findImprovisedWeapon(mastery);
  assert.equal(a.system.actionDice.value, 0);
  assert.deepEqual(a.system.resourceUses[key(game.combat?.id ?? "c1")], { epoch: "c1", used: 1 });
  assert.equal(m.flags.spycraft2.improvisedSearch.maximumSquares, 1);
  assert.deepEqual(m.flags.spycraft2.improvisedSearch.waiverReceipt, { epoch: "c1", used: 1 });
  assert.equal(await a.findImprovisedWeapon(mastery), null);
  assert.equal(posts.length, 1);
  a.system.activeFeatNames.pop();
  a.system.limitedUses = limitedUseAbilities(a.system, [], cfg);
  a.system.activeFeatNames.push("Improvised Weapon Mastery");
  a.system.limitedUses = limitedUseAbilities(a.system, [], cfg);
  assert.equal(await a.findImprovisedWeapon(mastery), null);
  assert.equal(posts.length, 1);
  game.combat = combat("c2");
  await a.findImprovisedWeapon(mastery);
  assert.deepEqual(a.system.resourceUses[key(game.combat?.id ?? "c1")], { epoch: "c2", used: 1 });
  assert.equal(posts.length, 2);
  game.combat = combat("c1");
  assert.equal(await a.findImprovisedWeapon(mastery), null);
  assert.equal(posts.length, 2);
  assert.equal(a.system.resourceUses[key("c1")].used, 1);
  assert.equal(a.system.resourceUses[key("c2")].used, 1);
  game.combat = null;
});
test("concurrent Mastery requests reserve the combat allowance only once", async () => {
  const a = masteryActor();
  await Promise.all([a.findImprovisedWeapon(mastery), a.findImprovisedWeapon(mastery)]);
  assert.equal(posts.length, 1);
  assert.equal(a.system.resourceUses[key(game.combat?.id ?? "c1")].used, 1);
  game.combat = null;
});
test("Shaken surcharges apply after Mastery’s waiver, while an unfunded or forbidden payment leaves its allowance unspent", async () => {
  for (const [grade, cost] of [
    [2, 1],
    [3, 2],
    [4, 0]
  ]) {
    const a = masteryActor({ dice: 5, grade });
    await a.findImprovisedWeapon(mastery);
    assert.equal(a.system.actionDice.value, 5 - cost);
    assert.equal(posts.length, grade === 4 ? 0 : 1);
    assert.equal(a.system.resourceUses[key(game.combat?.id ?? "c1")]?.used ?? 0, grade === 4 ? 0 : 1);
    if (grade !== 4) {
      assert.equal(posts[0].flags.spycraft2.preRollFunding.baseCost, 0);
      assert.equal(posts[0].flags.spycraft2.preRollFunding.surcharge, cost);
    }
  }
  const a = masteryActor({ grade: 2 });
  assert.equal(await a.findImprovisedWeapon(mastery), null);
  assert.equal(a.system.resourceUses[key(game.combat?.id ?? "c1")]?.used ?? 0, 0);
  game.combat = null;
});
test("failed posts, source loss and a combat ending during RNG restore both the Mastery allowance and any paid surcharge", async () => {
  for (const reason of ["post", "source", "combat"]) {
    const a = masteryActor({ dice: 3, grade: 2 });
    failPost = reason === "post";
    evaluateHook =
      reason === "source"
        ? () => a.system.activeFeatNames.pop()
        : reason === "combat"
          ? () => {
              game.combat = null;
            }
          : null;
    await assert.rejects(a.findImprovisedWeapon(mastery), /post failed|active feat|participating combat|changed/);
    assert.equal(posts.length, 0);
    assert.equal(a.system.actionDice.value, 3);
    assert.equal(a.system.resourceUses[key(game.combat?.id ?? "c1")]?.used ?? 0, 0);
  }
  game.combat = null;
});
test("a normal paid Mastery search does not consume the waiver; malformed current combat counts require review", async () => {
  const a = masteryActor({ dice: 2 });
  await a.findImprovisedWeapon(declare);
  assert.equal(a.system.actionDice.value, 1);
  assert.equal(a.system.resourceUses[key(game.combat?.id ?? "c1")], undefined);
  assert.equal(posts[0].flags.spycraft2.improvisedSearch.maximumSquares, 1);
  a.system.resourceUses[key(game.combat?.id ?? "c1")] = { epoch: "c1", used: "bad" };
  assert.equal(await a.findImprovisedWeapon(mastery), null);
  assert.equal(posts.length, 1);
  assert.deepEqual(a.system.resourceUses[key(game.combat?.id ?? "c1")], { epoch: "c1", used: "bad" });
  game.combat = null;
});
test("a Shaken cost change while the search dialog is open requires a fresh confirmation before spending", async () => {
  const a = actor(),
    original = foundry.applications.api.DialogV2.input;
  foundry.applications.api.DialogV2.input = async () => {
    a.system.conditionContext.shakenGrade = 2;
    return declare;
  };
  try {
    await assert.rejects(a.findImprovisedWeapon(), /Shaken condition changed/);
    assert.equal(a.system.actionDice.value, 5);
    assert.equal(posts.length, 0);
  } finally {
    foundry.applications.api.DialogV2.input = original;
  }
});
test("native-style truthy notification returns cannot spend a Mastery allowance when its surcharge was unfunded", async () => {
  const a = masteryActor({ grade: 2 }),
    original = ui.notifications.warn;
  ui.notifications.warn = () => ({ id: "native-notification" });
  try {
    assert.equal(await a.findImprovisedWeapon(mastery), null);
    assert.equal(posts.length, 0);
    assert.equal(a.system.resourceUses[key("c1")]?.used ?? 0, 0);
  } finally {
    ui.notifications.warn = original;
    game.combat = null;
  }
});
