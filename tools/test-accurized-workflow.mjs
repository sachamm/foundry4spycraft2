import test from "node:test";
import assert from "node:assert/strict";
import { weaponAttack } from "../module/rules/gear.mjs";
import { validateAccurizedWeaponProof as validate } from "../module/rules/accurized-weapon.mjs";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import { rollEvidence, rollEvidenceMatches } from "../module/rules/outcomes.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";
const system = (trained = true) => ({
    size: "Medium",
    bab: 3,
    classLevels: {},
    conditionContext: {},
    abilities: { str: { value: 14, mod: 2 }, dex: { value: 14, mod: 2 } },
    proficiencyTotals: {
      handgun: { proficient: trained },
      rifle: { proficient: true },
      tactical: { proficient: false },
      indirectFire: { proficient: true }
    },
    activeFeatNames: [],
    actionDice: { value: 0 },
    vitality: { value: 4 },
    wounds: { value: 4 }
  }),
  weapon = (qualities = "ACC") => ({
    id: "gun",
    proficiency: "handgun",
    weaponCategory: "backupPistol",
    sizeHands: "D/1h",
    equipped: true,
    carried: true,
    quantity: 1,
    qualities,
    error: 1,
    threat: 20,
    damage: "1d6",
    range: 30,
    recoil: 0,
    fireModes: ["single"],
    fireMode: "single"
  }),
  attack = (s = system(), w = weapon(), opts = {}) =>
    weaponAttack(s, w, cfg, "agent", { attackAction: "standard", ...opts });
test("live threat math uses ACC only with training and valid Aim, retains error/damage/range and adds an explicit note", () => {
  for (const trained of [false, true])
    for (const aimed of [false, true])
      for (const qualities of ["", "ACC"]) {
        const a = attack(system(trained), weapon(qualities), { aimed }),
          b = attack(system(trained), weapon(""), { aimed });
        assert.equal(a.threat, 20 - (trained && aimed && qualities === "ACC" ? 1 : 0));
        for (const k of ["total", "error", "range"]) assert.equal(a[k], b[k]);
        assert.equal(a.accurized.weaponId, "gun");
        assert.equal(a.accurized.operatingProficiency, "handgun");
        if (trained && aimed && qualities === "ACC") assert.match(a.notes, /Accurized/);
      }
  assert.equal(attack(system(), weapon("ACC, INA (-1)"), { aimed: true }).blocked, true);
});
test("ACC stacks once with the existing Sharpshooter threat benefit, respects the minimum and never invents a threat for no-threat weapons", () => {
  const s = system();
  s.activeFeatNames = ["Sharpshooter Supremacy"];
  assert.equal(attack(s, weapon(), { aimed: true }).threat, 17);
  assert.equal(attack(s, weapon(""), { aimed: true }).threat, 18);
  assert.equal(attack(s, { ...weapon(), threat: 1 }, { aimed: true }).threat, 1);
  assert.equal(attack(s, { ...weapon(), threat: 0 }, { aimed: true }).threat, 0);
});
function sourceActor(w = weapon(), s = system()) {
  const item = { id: w.id, name: "Weapon", type: "weapon", system: w },
    items = [item];
  items.get = id => items.find(i => i.id === id);
  return { type: "agent", system: s, items };
}
test("source validation binds the owned Item and derives launcher-mode proficiency rather than trusting a training flag", () => {
  const a = sourceActor(),
    p = attack(a.system, a.items[0].system, { aimed: true }).accurized,
    c = { checkKind: "attack", weaponProficiency: "handgun", attackContext: { aimed: true } };
  validate(a, p, c);
  assert.throws(() => validate(a, p, { ...c, weaponUuid: "Other.Item" }), /changed/);
  a.system.proficiencyTotals.handgun.proficient = false;
  assert.throws(() => validate(a, p, c), /changed/);
  a.system.proficiencyTotals.handgun.proficient = true;
  assert.throws(() => validate(a, p, { ...c, weaponProficiency: "rifle" }), /changed/);
  const gl = sourceActor({ ...weapon(), proficiency: "tactical", weaponCategory: "grenadeLauncher" }),
    r = attack(gl.system, gl.items[0].system, { aimed: true, indirectFire: true }),
    gc = {
      checkKind: "attack",
      weaponProficiency: "indirectFire",
      attackContext: { aimed: true, launcherOperation: r.launcherOperation }
    };
  assert.equal(r.accurized.sourceProficiency, "tactical");
  assert.equal(r.accurized.operatingProficiency, "indirectFire");
  assert.equal(r.accurized.trained, true);
  validate(gl, r.accurized, gc);
  gl.system.proficiencyTotals.indirectFire.proficient = false;
  gl.system.proficiencyTotals.tactical.proficient = true;
  assert.throws(() => validate(gl, r.accurized, gc), /changed/);
  validate(a, null, c);
});
test("optional attack evidence rejects late ACC additions/removals/changes and keeps old absent markers compatible", () => {
  const c = {
      checkKind: "attack",
      attackContext: { accurized: attack(system(), weapon(), { aimed: true }).accurized }
    },
    e = rollEvidence(c);
  assert.equal(rollEvidenceMatches(e, c), true);
  const old = { ...c, attackContext: {} };
  assert.equal(rollEvidenceMatches(rollEvidence(old), old), true);
  assert.equal(rollEvidenceMatches(rollEvidence(old), c), false);
  assert.equal(rollEvidenceMatches(e, old), false);
  for (const k of Object.keys(c.attackContext.accurized)) {
    const n = structuredClone(c);
    n.attackContext.accurized[k] = "changed";
    assert.equal(rollEvidenceMatches(e, n), false, k);
  }
});
const { makeFatigueActor } = await import("./fixtures/fatigue-actor.mjs");
foundry.utils.escapeHTML = escapeHTML;
globalThis.ChatMessage = { getSpeaker: () => ({}) };
let hook = async () => {},
  posts = [],
  rolls = 0;
globalThis.Roll = class {
  constructor(_f, data) {
    this.total = 12 + (data.total ?? 0);
    this.dice = [{ total: 12 }];
  }
  async evaluate() {
    rolls++;
    await hook();
    return this;
  }
  async toMessage(d) {
    posts.push(d);
    return d;
  }
};
function actor(trained = true, qualities = "ACC") {
  const a = makeFatigueActor();
  a.system = system(trained);
  a.flags = {};
  a.uuid = "Actor.accurized";
  a.items = [
    { id: "gun", uuid: "Actor.accurized.Item.gun", name: "Owned gun", type: "weapon", system: weapon(qualities) }
  ];
  a.items.get = id => a.items.find(i => i.id === id);
  a.getRollData = () => ({});
  Object.defineProperty(a, "participatingCombat", { value: null });
  return a;
}
test("Actor stores current weapon identity, training, Aim and the adjusted threat while ignoring fabricated source payloads", async () => {
  const a = actor();
  posts = [];
  hook = async () => {};
  const m = await a.rollAttack(a.items[0], {
    attackAction: "standard",
    aimed: true,
    accurized: { threatIncrease: 99 },
    trained: true
  });
  assert.equal(m.flags.spycraft2.threat, 19);
  assert.equal(m.flags.spycraft2.attackContext.accurized.weaponId, "gun");
  assert.equal(m.flags.spycraft2.attackContext.accurized.threatIncrease, 1);
  assert.equal(m.flags.spycraft2.attackContext.accurized.trained, true);
  assert.equal(m.flags.spycraft2.attackContext.accurized.aimed, true);
});
test("RNG quality/proficiency gains/losses, source proficiency/category and owned-weapon removal reject without posting", async () => {
  for (const change of [
    "qualityGain",
    "qualityLoss",
    "trainingGain",
    "trainingLoss",
    "proficiency",
    "category",
    "removed"
  ]) {
    const a = actor(change !== "trainingGain", change === "qualityGain" ? "" : "ACC");
    posts = [];
    hook = async () => {
      const w = a.items[0];
      if (change === "qualityGain") w.system.qualities = "ACC";
      if (change === "qualityLoss") w.system.qualities = "";
      if (change === "trainingGain") a.system.proficiencyTotals.handgun.proficient = true;
      if (change === "trainingLoss") a.system.proficiencyTotals.handgun.proficient = false;
      if (change === "proficiency") w.system.proficiency = "rifle";
      if (change === "category") w.system.weaponCategory = "assaultRifle";
      if (change === "removed") a.items.splice(0, 1);
    };
    await assert.rejects(
      a.rollAttack(a.items[0], { attackAction: "standard", aimed: true }),
      /changed|no longer exists/
    );
    assert.equal(posts.length, 0, change);
  }
  hook = async () => {};
});
test("replacement and direct pre/post RNG source guards work without controller closures, including a changed Aim declaration", async () => {
  const a = actor(),
    proof = a.weaponAttack(a.items[0], { attackAction: "standard", aimed: true }).accurized,
    c = { checkKind: "attack", weaponProficiency: "handgun", attackContext: { aimed: true, accurized: proof } };
  a.system.proficiencyTotals.handgun.proficient = false;
  rolls = 0;
  await assert.rejects(a.rollCheck("1d20", {}, c), /changed/);
  assert.equal(rolls, 0);
  a.system.proficiencyTotals.handgun.proficient = true;
  const request = structuredClone(c);
  posts = [];
  hook = async () => (request.attackContext.aimed = false);
  await assert.rejects(a.rollCheck("1d20", {}, request), /changed/);
  assert.equal(posts.length, 0);
  hook = async () => {};
  const b = actor();
  b.items.splice(0, 1);
  await assert.rejects(b.rollCheck("1d20", {}, c), /owned.*changed/);
});
