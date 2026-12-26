import test from "node:test";
import assert from "node:assert/strict";
import { hasFinalDeduction, finalDeductionStudy, finalDeductionPlan } from "../module/rules/final-deduction.mjs";
import { limitedUseAbilities } from "../module/rules/limited-uses.mjs";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";
const state = (level = 14) => ({
    classLevels: { sleuth: level },
    activeFeatNames: [],
    resourceUses: {},
    actionDice: { value: 0, max: 4 }
  }),
  input = (round = 0, extra = {}) => ({
    target: "Observed special",
    expectedEpoch: "s",
    expectedRound: round,
    specialCharacterConfirmed: true,
    observedRoundConfirmed: true,
    fullRoundConfirmed: true,
    ...extra
  });
test("Final Deduction unlocks exactly at Sleuth 14 and its first four full rounds request the exact ordered information", () => {
  for (let level = 0; level <= 20; level++) {
    const system = state(level),
      spec = limitedUseAbilities(system, [], cfg).find(s => s.id === "finalDeduction");
    assert.equal(hasFinalDeduction(system), level >= 14);
    if (level < 14) {
      assert.equal(spec, undefined);
      assert.throws(() => finalDeductionPlan(system, null, "s", input()), /level 14/);
      continue;
    }
    assert.equal(spec.limit, 1);
    assert.equal(spec.period, "session");
    assert.equal(spec.cost, 0);
  }
  let study;
  for (const [i, stage] of ["attributes", "specialty", "talent", "classes"].entries()) {
    study = finalDeductionPlan(state(), study, "s", input(i));
    assert.equal(study.stage, stage);
    assert.equal(study.rounds, i + 1);
    assert.equal(study.starting, i === 0);
    if (i === 2) assert.match(study.revelation, /one Subplot.*if any/);
    if (i === 3) assert.match(study.revelation, /Highest-level.*GC decides ties/);
  }
});
test("subsequent rounds preserve class/skill rank order, require explicit completed lists and leave GC tie/final ordering intact", () => {
  let study = { epoch: "s", target: "Observed special", rounds: 4, stage: "classes" };
  study = finalDeductionPlan(state(), study, "s", input(4, { stage: "classes" }));
  assert.match(study.revelation, /Next highest-level class/);
  assert.throws(() => finalDeductionPlan(state(), study, "s", input(5, { stage: "skills" })), /all class/);
  study = finalDeductionPlan(state(), study, "s", input(5, { stage: "skills", allClassesKnownConfirmed: true }));
  assert.match(study.revelation, /Next highest-ranked skill.*GC decides ties/);
  assert.throws(() => finalDeductionPlan(state(), study, "s", input(6, { stage: "classes" })), /continues/);
  assert.throws(
    () => finalDeductionPlan(state(), study, "s", input(6, { stage: "remaining", allClassesKnownConfirmed: true })),
    /all skill/
  );
  study = finalDeductionPlan(
    state(),
    study,
    "s",
    input(6, { stage: "remaining", allClassesKnownConfirmed: true, allSkillsKnownConfirmed: true })
  );
  assert.match(study.revelation, /Subplots and proficiencies.*GC/);
  assert.throws(
    () => finalDeductionPlan(state(), study, "s", input(7, { stage: "skills", allClassesKnownConfirmed: true })),
    /continues/
  );
});
test("study cannot change targets, skip full observation/study rounds, accept stale forms or silently repair malformed current history", () => {
  for (const patch of [
    { target: "" },
    { target: true },
    { specialCharacterConfirmed: false },
    { observedRoundConfirmed: 1 },
    { fullRoundConfirmed: false },
    { expectedEpoch: "old" },
    { expectedRound: "0" },
    { expectedRound: -1 }
  ])
    assert.throws(() => finalDeductionPlan(state(), null, "s", input(0, patch)));
  const study = finalDeductionPlan(state(), null, "s", input());
  assert.throws(() => finalDeductionPlan(state(), study, "s", input(1, { target: "Someone else" })), /one special/);
  assert.throws(() => finalDeductionPlan(state(), study, "s", input()), /changed/);
  for (const saved of [
    true,
    [],
    {},
    { epoch: "s", rounds: 0, target: "x", stage: "attributes" },
    { epoch: "s", rounds: 2, target: "x", stage: "attributes" },
    { epoch: "s", rounds: 4, target: "x", stage: "talent" }
  ])
    assert.throws(() => finalDeductionStudy(saved, "s"), /review/);
  assert.equal(finalDeductionStudy(study, "new"), null);
  assert.equal(finalDeductionPlan(state(), study, "new", input(0, { expectedEpoch: "new" })).rounds, 1);
});
let periods, postFails, posts;
function reset() {
  periods = { session: "s", scene: "scene", mission: "mission" };
  postFails = false;
  posts = 0;
}
globalThis.Actor = class {
  constructor() {
    this.type = "agent";
    this.uuid = "Actor.deduction";
    this.isOwner = true;
    this.items = [];
    this.flags = {};
    this.system = state();
    this.system.limitedUses = limitedUseAbilities(this.system, [], cfg);
  }
  async update(data) {
    for (const [path, value] of Object.entries(data)) {
      const keys = path.split(".");
      let target = this;
      for (const key of keys.slice(0, -1)) target = target[key] ??= {};
      const key = keys.at(-1);
      if (key.startsWith("-=")) delete target[key.slice(2)];
      else target[key] = value;
    }
  }
};
globalThis.CONFIG = { SPYCRAFT: cfg };
globalThis.game = { user: { isGM: true }, settings: { get: () => periods } };
Object.defineProperty(game, "actors", {
  get() {
    throw Error("Hidden target documents must not be read");
  }
});
globalThis.ui = { notifications: { warn: () => null } };
globalThis.foundry = {
  utils: { escapeHTML },
  applications: { api: { DialogV2: { input: async () => null } } }
};
globalThis.ChatMessage = {
  getSpeaker: () => ({}),
  create: async data => {
    if (postFails) throw Error("post failed");
    posts++;
    return { ...data, uuid: "ChatMessage." + posts };
  }
};
const { SpycraftActor } = await import("../module/documents/actor.mjs");
await import("../module/apps/actor-prompts/index.mjs");
test("actor study resumes through interruptions, spends once per session, blocks another target and restarts next session without spending dice", async () => {
  reset();
  const a = new SpycraftActor();
  const first = await a.useFinalDeduction(input());
  assert.equal(first.flags.spycraft2.checkKind, "informationRequest");
  assert.equal(first.flags.spycraft2.actionDiceAllowed, false);
  assert.equal(a.system.resourceUses.finalDeduction.used, 1);
  periods.scene = "later";
  periods.mission = "later";
  await a.useFinalDeduction(input(1));
  assert.equal(a.flags.spycraft2.finalDeduction.rounds, 2);
  assert.equal(a.system.resourceUses.finalDeduction.used, 1);
  await assert.rejects(a.useFinalDeduction(input(2, { target: "Other" })), /one special/);
  periods.session = "next";
  await assert.rejects(a.useFinalDeduction(input(2)), /changed/);
  const next = await a.useFinalDeduction(input(0, { expectedEpoch: "next", target: "New target" }));
  assert.equal(next.flags.spycraft2.finalDeduction.rounds, 1);
  assert.equal(a.system.resourceUses.finalDeduction.used, 1);
  assert.equal(a.system.resourceUses.finalDeduction.epoch, "next");
  assert.equal(a.system.actionDice.value, 0);
});
test("failed posting rolls back both first-use cost and continued study; stale concurrent submissions cannot record the same round twice", async () => {
  reset();
  const a = new SpycraftActor();
  postFails = true;
  await assert.rejects(a.useFinalDeduction(input()), /post failed/);
  assert.deepEqual(a.system.resourceUses, {});
  assert.equal(a.flags.spycraft2?.finalDeduction, undefined);
  postFails = false;
  const results = await Promise.allSettled([a.useFinalDeduction(input()), a.useFinalDeduction(input())]);
  assert.equal(results.filter(s => s.status === "fulfilled" && s.value).length, 1);
  assert.equal(results.filter(s => s.status === "rejected").length, 1);
  assert.equal(a.flags.spycraft2.finalDeduction.rounds, 1);
  postFails = true;
  await assert.rejects(a.useFinalDeduction(input(1)), /post failed/);
  assert.equal(a.flags.spycraft2.finalDeduction.rounds, 1);
  assert.equal(a.system.resourceUses.finalDeduction.used, 1);
  postFails = false;
  await a.useFinalDeduction(input(1));
  assert.equal(a.flags.spycraft2.finalDeduction.rounds, 2);
});
test("cancellation, source loss, exhausted counters and inconsistent continued-use history do not grant study progress", async () => {
  reset();
  const a = new SpycraftActor();
  assert.equal(await a.useFinalDeduction(), null);
  assert.deepEqual(a.system.resourceUses, {});
  a.system.resourceUses.finalDeduction = { epoch: "s", used: 1 };
  assert.equal(await a.useFinalDeduction(input()), null);
  assert.equal(a.flags.spycraft2?.finalDeduction, undefined);
  delete a.system.resourceUses.finalDeduction;
  await a.useFinalDeduction(input());
  a.system.resourceUses.finalDeduction.used = 0;
  await assert.rejects(a.useFinalDeduction(input(1)), /review/);
  a.system.classLevels.sleuth = 13;
  assert.equal(await a.useFinalDeduction(input(1)), false);
  assert.equal(a.flags.spycraft2.finalDeduction.rounds, 1);
});
