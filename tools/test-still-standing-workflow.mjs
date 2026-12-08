import test from "node:test";
import assert from "node:assert/strict";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import { resolveSkillCheck } from "../module/rules/skills.mjs";
import { tripDefenseSkillChecks } from "../module/rules/trip.mjs";
import { stillStandingTakedownPlan } from "../module/rules/still-standing.mjs";
import { rollEvidence, rollEvidenceMatches } from "../module/rules/outcomes.mjs";
const state = (feats = []) => ({
  classLevels: { brawler: 3 },
  classOptionSelections: [{ classId: "brawler", name: "Still Standing", level: 3 }],
  saves: { fort: { total: 6 }, ref: { total: 5 }, will: { total: 4 } },
  activeFeatNames: feats,
  activeFeatSelections: feats.map(name => ({ name, tree: "covert" })),
  speed: 30,
  conditionContext: {},
  postureMovement: { standardMove: true },
  abilities: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(k => [k, { value: 12, mod: 1 }])),
  skillTotals: Object.fromEntries(
    Object.entries(cfg.skills).map(([key, s]) => [
      key,
      {
        name: s.name,
        ranks: 4,
        cap: 50,
        threat: 20,
        totals: s.abilities.map(ability => ({ ability, total: 10 })),
        bonusEntries: []
      }
    ])
  ),
  focusTotals: {},
  knowledge: 3
});
const trip = tripDefenseSkillChecks("acrobatics", [])[0],
  ordinary = { gearStatus: "available", synergySkill: "none" },
  input = (patch = {}) => ({
    ...ordinary,
    tripOpponentName: "Opponent",
    tripAdjacent: true,
    tripSizeDifference: 0,
    tripIncomingConfirmed: true,
    ...patch
  }),
  saveInput = { resistingTakedown: true, takedownAttackConfirmed: true };
test("earned Still Standing adds four to only the ordinary Trip response, stacks with Mastery and remains while vulnerable", () => {
  for (const conditionContext of [{}, { vulnerable: true }, { baffled: true }, { incompetent: true }]) {
    const s = state(["Equilibrium Mastery", "Equilibrium Basics", "Faceless"]);
    s.conditionContext = conditionContext;
    const r = resolveSkillCheck(s, "acrobatics", trip, input({ tripSizeDifference: 1 }));
    assert.equal(r.tripDefense.stillStanding.bonus, 4);
    assert.equal(r.tripDefense.dodgeBonus, conditionContext.vulnerable ? 0 : 3);
    assert.equal(
      r.total,
      conditionContext.incompetent ? 4 : conditionContext.baffled ? 13 : conditionContext.vulnerable ? 18 : 21
    );
    assert.equal(r.error, 2);
  }
  for (const [key, skill] of Object.entries(cfg.skills))
    for (const check of skill.checks) {
      const a = state(),
        b = state();
      b.classOptionSelections = [];
      assert.equal(
        resolveSkillCheck(a, key, check, ordinary).total,
        resolveSkillCheck(b, key, check, ordinary).total,
        key + "/" + check.id
      );
    }
});
test("Trip proofs omit the Still Standing component when its source is absent and acquiring it changes the current proof", () => {
  const s = state();
  s.classOptionSelections = [];
  const normal = resolveSkillCheck(s, "acrobatics", trip, input()).tripDefense;
  assert.equal(Object.hasOwn(normal, "stillStanding"), false);
  s.classOptionSelections = [{ classId: "brawler", name: "Still Standing", level: 3 }];
  const actual = resolveSkillCheck(s, "acrobatics", trip, input()).tripDefense;
  assert.ok(actual.stillStanding.source);
  assert.equal(rollEvidenceMatches(rollEvidence({ tripDefense: normal }), { tripDefense: actual }), false);
});
test("save evidence prevents late additions, removals and source/purpose edits while ordinary legacy saves stay compatible", () => {
  const proof = stillStandingTakedownPlan(state(), saveInput),
    c = { checkKind: "save", checkId: "fort", stillStandingSave: proof },
    e = rollEvidence(c);
  assert.equal(rollEvidenceMatches(e, c), true);
  assert.equal(rollEvidenceMatches(rollEvidence({ ...c, stillStandingSave: null }), c), false);
  assert.equal(rollEvidenceMatches(e, { ...c, stillStandingSave: null }), false);
  for (const k of Object.keys(proof)) {
    const n = structuredClone(c);
    n.stillStandingSave[k] = "changed";
    assert.equal(rollEvidenceMatches(e, n), false, k);
  }
});
globalThis.Actor = class {
  constructor() {
    this.type = "agent";
    this.isOwner = true;
    this.uuid = "Actor.still";
    this.items = [];
    this.flags = {};
    this.system = state();
  }
};
globalThis.CONFIG = { SPYCRAFT: cfg };
globalThis.game = {
  user: { id: "GC", isGM: true },
  settings: { get: () => false },
  time: { worldTime: 126 },
  combats: [],
  actors: [],
  i18n: { localize: String }
};
globalThis.foundry = { utils: { escapeHTML: String } };
globalThis.ui = { notifications: { warn: () => null } };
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
const { SpycraftActor } = await import("../module/documents/actor.mjs");
await import("../module/apps/actor-prompts/index.mjs");
test("Fortitude adds eight once only to a confirmed attack-takedown save; plain/disabled/other saves remain ordinary", async () => {
  const a = new SpycraftActor();
  hook = async () => {};
  posts = [];
  const m = await a.rollSave("fort", { ...saveInput, bonus: 999 }),
    c = m.flags.spycraft2;
  assert.equal(c.rollData.total, 14);
  assert.equal(c.stillStandingSave.bonus, 8);
  assert.equal(c.stillStandingSave.source.selectionLevel, 3);
  assert.equal(c.checkKind, "save");
  assert.equal(c.checkId, "fort");
  for (const [key, opts, base] of [
    ["fort", {}, 6],
    ["fort", { resistingTakedown: false, takedownAttackConfirmed: true }, 6],
    ["will", {}, 4],
    ["ref", {}, 5]
  ]) {
    const r = await a.rollSave(key, opts);
    assert.equal(r.flags.spycraft2.rollData.total, base);
    assert.equal(r.flags.spycraft2.stillStandingSave, null);
  }
  for (const [key, patch] of [
    ["will", saveInput],
    ["ref", saveInput],
    ["fort", { resistingTakedown: true, takedownAttackConfirmed: false }],
    ["fort", { resistingTakedown: "true", takedownAttackConfirmed: true }]
  ]) {
    const n = posts.length;
    await a.rollSave(key, patch);
    assert.equal(posts.length, n);
  }
  a.system.classOptionSelections = [];
  const zero = await a.rollSave("fort", saveInput);
  assert.equal(zero.flags.spycraft2.rollData.total, 6);
  assert.equal(zero.flags.spycraft2.stillStandingSave.bonus, 0);
});
test("Trip source gain/loss during RNG rejects a stale response without changing ordinary proof compatibility", async () => {
  for (const gain of [false, true]) {
    const a = new SpycraftActor();
    if (gain) a.system.classOptionSelections = [];
    posts = [];
    hook = async () => {
      a.system.classOptionSelections = gain ? [{ classId: "brawler", name: "Still Standing", level: 3 }] : [];
    };
    await assert.rejects(a.rollSkill("acrobatics", null, { check: "resist-trip", ...input() }), /changed/);
    assert.equal(posts.length, 0);
  }
  hook = async () => {};
});
test("Fortitude source gain/loss, current slot/level or purpose drift during RNG rejects without posting", async () => {
  for (const change of ["gain", "loss", "slot", "level", "purpose"]) {
    const a = new SpycraftActor(),
      request = { ...saveInput };
    if (change === "gain") a.system.classOptionSelections = [];
    posts = [];
    hook = async () => {
      if (change === "gain")
        a.system.classOptionSelections = [{ classId: "brawler", name: "Still Standing", level: 3 }];
      if (change === "loss") a.system.classOptionSelections = [];
      if (change === "slot") a.system.classOptionSelections[0].level = 5;
      if (change === "level") a.system.classLevels.brawler = 4;
      if (change === "purpose") request.takedownAttackConfirmed = false;
    };
    await assert.rejects(a.rollSave("fort", request), /changed|Ploy|GC/);
    assert.equal(posts.length, 0, change);
  }
  hook = async () => {};
});
test("replacement validates the save scope and current class selection before RNG", async () => {
  const a = new SpycraftActor(),
    proof = stillStandingTakedownPlan(a.system, saveInput),
    scope = { checkKind: "save", checkId: "fort", stillStandingSave: proof };
  rolls = 0;
  for (const patch of [{ checkId: "will" }, { checkId: "ref" }, { checkKind: "skill" }])
    await assert.rejects(a.rollCheck("1d20", {}, { ...scope, ...patch }), /changed/);
  a.system.classOptionSelections = [];
  await assert.rejects(a.rollCheck("1d20", {}, scope), /changed/);
  assert.equal(rolls, 0);
});
