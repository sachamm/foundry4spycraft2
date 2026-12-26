import test from "node:test";
import assert from "node:assert/strict";
import {
  criticalInjuryRollPlan as plan,
  criticalInjuryResult as result,
  validateCriticalInjuryRecord as validate,
  recoveredInjuryRollJSON
} from "../module/rules/critical-injuries.mjs";
import { rollCriticalInjury, reviewCriticalInjury, criticalInjuryReviews } from "../module/apps/critical-injuries.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";
const input = () => ({
  id: "injury",
  damage: 30,
  source: "GC-confirmed failed massive-damage Fortitude save",
  confirmed: true
});
test("Guts substitutes exactly one d10, ordinary injuries use one d20, and all declarations and arithmetic remain bounded", () => {
  for (const guts of [false, true]) {
    const p = plan({ activeFeatNames: guts ? ["Guts"] : [] }, input());
    assert.equal(p.die, guts ? 10 : 20);
    assert.equal(p.formula, guts ? "1d10 + 30" : "1d20 + 30");
    for (let d = 1; d <= p.die; d++) assert.equal(result(p, d).total, 30 + d);
    for (const d of [0, p.die + 1, 1.5, "2", NaN]) assert.throws(() => result(p, d));
  }
  for (const patch of [
    { id: "" },
    { id: "__proto__" },
    { id: "a.b" },
    { damage: -1 },
    { damage: 1.5 },
    { damage: "2" },
    { damage: NaN },
    { damage: Number.MAX_SAFE_INTEGER },
    { source: "" }
  ])
    assert.throws(() => plan({}, { ...input(), ...patch }));
});
test("every printed table boundary resolves its exact injury, surgery DC and healing time, while totals above 70 stay unlisted", () => {
  const expected = [
    [1, "bleeding", 20, "1 scene"],
    [35, "bleeding", 20, "1 scene"],
    [36, "brokenLimb", 20, "1d4 missions"],
    [40, "brokenLimb", 20, "1d4 missions"],
    [41, "internalRupture", 25, "1d4 missions"],
    [45, "internalRupture", 25, "1d4 missions"],
    [46, "maimedLimb", 30, "1d6 missions"],
    [50, "maimedLimb", 30, "1d6 missions"],
    [51, "brainDamage", 35, "1d4 missions"],
    [55, "brainDamage", 35, "1d4 missions"],
    [56, "massiveSystemTrauma", 40, "1d4 missions"],
    [60, "massiveSystemTrauma", 40, "1d4 missions"],
    [61, "nerveDamage", 45, "1d3 missions"],
    [65, "nerveDamage", 45, "1d3 missions"],
    [66, "spinalInjury", 50, "1 mission"],
    [70, "spinalInjury", 50, "1 mission"]
  ];
  for (const [total, id, dc, healing] of expected) {
    const r = result({ die: 20, damage: total - 1 }, 1);
    assert.equal(r.injuryId, id);
    assert.equal(r.surgeryDC, dc);
    assert.equal(r.healingTime, healing);
    assert.equal(r.listed, true);
  }
  for (const total of [71, 80, 1000]) {
    const r = result({ die: 20, damage: total - 1 }, 1);
    assert.equal(r.total, total);
    assert.equal(r.listed, false);
    assert.equal(r.injuryId, null);
    assert.equal(r.surgeryDC, null);
    assert.equal(r.healingTime, null);
    assert.match(r.notes, /ends at 70/);
  }
});
let draws, posts, postFailure, dieResult, response, dialogHook, rollFailure;
globalThis.game = { user: { id: "gc", isGM: true }, settings: { get: () => ({}) }, messages: [] };
globalThis.foundry = {
  utils: { escapeHTML },
  applications: {
    api: {
      DialogV2: {
        input: async () => {
          await dialogHook?.();
          return response;
        }
      }
    }
  }
};
globalThis.ui = { notifications: { warn: () => null } };
globalThis.ChatMessage = { getSpeaker: () => ({}) };
globalThis.Roll = class {
  constructor(formula) {
    this.formula = formula;
    this.die = Number(formula.match(/^1d(\d+)/)[1]);
    this.damage = Number(formula.split("+")[1]);
    this.total = null;
  }
  async evaluate() {
    draws++;
    if (rollFailure) throw Error("RNG failed");
    this.total = this.damage + dieResult;
    return this;
  }
  toJSON() {
    return JSON.parse(
      recoveredInjuryRollJSON({ die: this.die, damage: this.damage, formula: this.formula }, this.total - this.damage)
    );
  }
  static fromData(d) {
    const r = new Roll(d.formula);
    r.total = d.total;
    return r;
  }
  async toMessage(data) {
    if (postFailure === "before") throw Error("post failed");
    const m = { ...structuredClone(data), id: "message", rolls: [this.toJSON()] };
    posts.push(m);
    game.messages.push(m);
    if (postFailure === "after") throw Error("post committed then failed");
    return m;
  }
};
function actor(guts = false) {
  draws = 0;
  posts = [];
  postFailure = null;
  dieResult = 7;
  response = null;
  dialogHook = null;
  rollFailure = false;
  game.messages = [];
  game.user.isGM = true;
  return {
    uuid: "Actor.injury",
    type: "agent",
    isOwner: true,
    flags: {},
    system: {
      activeFeatNames: guts ? ["Guts"] : [],
      vitality: { value: 4 },
      wounds: { value: -2 },
      actionDice: { value: 0 }
    },
    async update(patch) {
      const [path, r] = Object.entries(patch)[0],
        kind = r.state === "rolled" ? "freeze" : "pending";
      if (this.fail === kind + "Before") {
        this.fail = null;
        throw Error(kind + " before write");
      }
      const id = path.split(".").at(-1);
      this.flags.spycraft2 ??= {};
      this.flags.spycraft2.criticalInjuryRolls ??= {};
      this.flags.spycraft2.criticalInjuryRolls[id] = {
        ...this.flags.spycraft2.criticalInjuryRolls[id],
        ...structuredClone(r)
      };
      if (this.fail === kind + "After") {
        this.fail = null;
        throw Error(kind + " committed then failed");
      }
      return this;
    }
  };
}
test("injury workflow freezes the original roll, survives duplicates and concurrent requests, and never changes health or action dice", async () => {
  const a = actor(true);
  const [one, two] = await Promise.all([rollCriticalInjury(a, input()), rollCriticalInjury(a, input())]);
  assert.equal(draws, 1);
  assert.equal(posts.length, 1);
  assert.equal(one, two);
  const record = a.flags.spycraft2.criticalInjuryRolls.injury;
  assert.equal(record.die, 10);
  assert.equal(record.total, undefined);
  assert.equal(record.result.total, 37);
  assert.equal(record.result.injuryId, "brokenLimb");
  assert.equal(one.flags.spycraft2.actionDiceAllowed, false);
  assert.deepEqual([a.system.vitality.value, a.system.wounds.value, a.system.actionDice.value], [4, -2, 0]);
  a.system.activeFeatNames = [];
  assert.equal(await rollCriticalInjury(a, input()), one);
  assert.equal(draws, 1);
  await assert.rejects(rollCriticalInjury(a, { ...input(), damage: 31 }), /different injury/);
  assert.equal(draws, 1);
});
test("a failed or committed chat notice retries only the frozen die, never another injury roll", async () => {
  for (const failure of ["before", "after"]) {
    const a = actor();
    postFailure = failure;
    if (failure === "before") await assert.rejects(rollCriticalInjury(a, input()), /post failed/);
    else await rollCriticalInjury(a, input());
    assert.equal(draws, 1);
    postFailure = null;
    await rollCriticalInjury(a, input());
    assert.equal(draws, 1);
    assert.equal(posts.length, 1);
    assert.equal(a.flags.spycraft2.criticalInjuryRolls.injury.state, "rolled");
  }
});
test("proven committed writes continue safely; an unfrozen or failed RNG event stays held until explicit GC original-result recovery", async () => {
  for (const failure of ["pendingAfter", "freezeAfter"]) {
    const a = actor();
    a.fail = failure;
    await rollCriticalInjury(a, input());
    assert.equal(draws, 1);
    assert.equal(posts.length, 1);
  }
  for (const failure of ["pendingBefore", "freezeBefore", "rng"]) {
    const a = actor();
    if (failure === "rng") rollFailure = true;
    else a.fail = failure;
    await assert.rejects(rollCriticalInjury(a, input()));
    if (failure === "pendingBefore") {
      assert.equal(draws, 0);
      assert.equal(a.flags.spycraft2, undefined);
      continue;
    }
    assert.equal(a.flags.spycraft2.criticalInjuryRolls.injury.state, "awaitingRoll");
    rollFailure = false;
    await assert.rejects(rollCriticalInjury(a, input()), /original injury die/);
    assert.equal(draws, 1);
    await reviewCriticalInjury(a, "injury", {
      dieResult: 7,
      confirmed: true,
      resolution: "Verified original die in the source log / explicit GC adjudication"
    });
    assert.equal(draws, 1);
    assert.equal(posts.length, 1);
    assert.equal(a.flags.spycraft2.criticalInjuryRolls.injury.recovery.userId, "gc");
  }
});
test("record validation rejects edited dice, totals, formulas and rows, while malformed history cannot crash the sheet list", async () => {
  const a = actor();
  await rollCriticalInjury(a, input());
  const record = structuredClone(a.flags.spycraft2.criticalInjuryRolls.injury);
  for (const change of [
    r => (r.dieResult = 1),
    r => r.result.total++,
    r => (r.formula = "1d100"),
    r => {
      const d = JSON.parse(r.rollJSON);
      d.terms[0].results[0].result = 1;
      r.rollJSON = JSON.stringify(d);
    },
    r => (r.rollJSON = "{}")
  ]) {
    const r = structuredClone(record);
    change(r);
    assert.throws(() => validate(r));
  }
  a.flags.spycraft2.criticalInjuryRolls.bad = null;
  assert.equal(criticalInjuryReviews(a).length, 2);
  a.flags.spycraft2.criticalInjuryRolls.injury.source = "Changed";
  await assert.rejects(reviewCriticalInjury(a, "injury"), /disagree/);
  assert.equal(draws, 1);
});
test("GC recovery validates original die range, evidence, role and stale history after its dialog; ordinary roll cancellation creates no event", async () => {
  let a = actor();
  assert.equal(await rollCriticalInjury(a), null);
  assert.equal(draws, 0);
  a = actor();
  a.fail = "freezeBefore";
  await assert.rejects(rollCriticalInjury(a, input()));
  for (const options of [
    { dieResult: 21, confirmed: true, resolution: "Verified" },
    { dieResult: 7, confirmed: false, resolution: "Verified" },
    { dieResult: 7, confirmed: true, resolution: "" }
  ])
    await assert.rejects(reviewCriticalInjury(a, "injury", options));
  game.user.isGM = false;
  await assert.rejects(
    reviewCriticalInjury(a, "injury", { dieResult: 7, confirmed: true, resolution: "Verified" }),
    /GC/
  );
  game.user.isGM = true;
  response = { dieResult: 7, confirmed: true, resolution: "Verified" };
  dialogHook = () => {
    a.flags.spycraft2.criticalInjuryRolls.injury.source = "Changed independently";
  };
  await assert.rejects(reviewCriticalInjury(a, "injury"), /changed/);
  assert.equal(posts.length, 0);
  assert.equal(draws, 1);
});

test("a rolled injury is a sheet row with its name, effect, healing time and Surgery DC; Surgery and Healed leave Undo notes (U6)", async () => {
  const { criticalInjuryRows, recordInjurySurgery, markInjuryHealed, criticalInjuryReviews } =
    await import("../module/apps/critical-injuries.mjs");
  const { applyUndo } = await import("../module/apps/undo.mjs");
  const a = actor();
  dieResult = 12;
  await rollCriticalInjury(a, input());
  // Any write from here on is a plain path update.
  a.update = async function (patch) {
    for (const [path, value] of Object.entries(patch)) {
      const keys = path.split(".");
      let target = this;
      for (const key of keys.slice(0, -1)) target = target[key] ??= {};
      const last = keys.at(-1);
      if (last.startsWith("-=")) delete target[last.slice(2)];
      else target[last.replace(/^==/, "")] = structuredClone(value);
    }
  };
  a.name = "Latch";
  const notes = [];
  ChatMessage.create = async data => (notes.push(data), data);
  game.combats = [];
  globalThis.fromUuid = async () => a;
  const [row] = criticalInjuryRows(a);
  assert.deepEqual(
    [row.name, row.facts, row.canSurgery, row.healed],
    ["Internal rupture", "Total 42 · Surgery DC 25 · healing 1d4 missions", true, false]
  );
  assert.match(row.effect, /Permanent/);
  assert.equal(criticalInjuryReviews(a).length, 1, "the review list still holds every saved record");

  // The healing time is rolled once, the first time it is needed.
  const InjuryRoll = globalThis.Roll,
    healingRolls = [];
  globalThis.Roll = class {
    constructor(formula) {
      healingRolls.push(formula);
    }
    async evaluate() {
      this.total = 4;
      return this;
    }
    async toMessage() {}
  };
  await recordInjurySurgery(a, "injury");
  assert.equal(criticalInjuryRows(a)[0].surgery, "Surgery has taken 2 off the healing time.");
  assert.match(criticalInjuryRows(a)[0].facts, /healing 2 of 4 missions left/);
  const { advanceInjuryHealing } = await import("../module/apps/critical-injuries.mjs");
  a.isOwner = true;
  assert.deepEqual(await advanceInjuryHealing([a]), ["Latch: Internal rupture, 1 mission of healing left."]);
  assert.deepEqual(await advanceInjuryHealing([a]), [
    "Latch: Internal rupture has healed. Remove any effect it left by hand."
  ]);
  assert.equal(criticalInjuryRows(a)[0].healed, true);
  assert.deepEqual(healingRolls, ["1d4"], "rolled once");
  assert.deepEqual(await advanceInjuryHealing([a]), [], "a healed injury is left alone");
  // A Surgery and a mission's start recorded together both count.
  const kept = notes.length;
  await a.update({ "flags.spycraft2.criticalInjuryCare.injury": { healingTotal: 9, missions: 0, surgeries: 0 } });
  await Promise.all([recordInjurySurgery(a, "injury"), advanceInjuryHealing([a])]);
  assert.match(criticalInjuryRows(a)[0].facts, /healing 6 of 9/, "neither change overwrites the other");
  notes.length = kept;
  await a.update({
    "flags.spycraft2.criticalInjuryCare.injury": { healingTotal: 4, missions: 2, surgeries: 1, healed: true }
  });
  for (const note of notes.filter(entry => /mission's start/.test(entry.flags?.spycraft2?.undo?.label ?? "")).reverse())
    await applyUndo({ id: "m", author: game.user, flags: structuredClone(note.flags), update: async () => null });
  assert.match(criticalInjuryRows(a)[0].facts, /healing 2 of 4/, "Undo takes both mission steps back");
  globalThis.Roll = InjuryRoll;
  const undo = notes.find(note => note.flags?.spycraft2?.undo);
  assert.equal(undo.flags.spycraft2.undo.label, "Surgery on Internal rupture: Latch");
  await applyUndo({ id: "u1", author: game.user, flags: structuredClone(undo.flags), update: async () => null });
  assert.equal(criticalInjuryRows(a)[0].surgery, "", "Undo takes the Surgery back");

  await markInjuryHealed(a, "injury");
  assert.deepEqual([criticalInjuryRows(a)[0].healed, criticalInjuryRows(a)[0].canSurgery], [true, false]);
  assert.equal(await recordInjurySurgery(a, "injury"), null, "no Surgery on a healed injury");
  delete ChatMessage.create;
});

test("healing time is in missions, less missions started and 2 for each Surgery (pp.142, 332)", async () => {
  const { injuryHealingDice, injuryHealingLeft } = await import("../module/rules/critical-injuries.mjs");
  assert.deepEqual(injuryHealingDice({ healingTime: "1d4 missions" }), { formula: "1d4", fixed: null });
  assert.deepEqual(injuryHealingDice({ healingTime: "1 mission" }), { formula: null, fixed: 1 });
  assert.equal(injuryHealingDice({ healingTime: "1 scene" }), null);
  assert.equal(injuryHealingDice({ healingTime: null }), null);
  assert.equal(injuryHealingLeft({}), null);
  assert.equal(injuryHealingLeft({ healingTotal: 4 }), 4);
  assert.equal(injuryHealingLeft({ healingTotal: 4, missions: 1, surgeries: 1 }), 1);
  assert.equal(injuryHealingLeft({ healingTotal: 3, surgeries: 2 }), 0);
});
