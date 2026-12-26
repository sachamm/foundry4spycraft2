import test from "node:test";
import assert from "node:assert/strict";
import { littleDetailsSource, littleDetailsSkillPlan } from "../module/rules/little-details.mjs";
import { limitedUseAbilities } from "../module/rules/limited-uses.mjs";
import { resolveSkillCheck } from "../module/rules/skills.mjs";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";
const smash = cfg.skills.athletics.checks.find(c => c.id === "smash"),
  state = (level = 7) => ({
    classLevels: { sleuth: level },
    activeFeatNames: [],
    skillTotals: Object.fromEntries(
      Object.values(cfg.skills).map(skill => [
        skill.key,
        {
          name: skill.name,
          ranks: 5,
          cap: 30,
          threat: 20,
          totals: skill.abilities.map(ability => ({ ability, total: 7 }))
        }
      ])
    )
  });
test("Little Details session limits match every native milestone and borrowed grade uses assumed level three without adding duplicate allowances", () => {
  for (let level = 0; level <= 20; level++) {
    const s = state(level),
      source = littleDetailsSource(s),
      spec = limitedUseAbilities(s, [], cfg).find(s => s.id === "littleDetails");
    assert.equal(source?.limit ?? 0, level < 3 ? 0 : 1 + Math.floor((level - 3) / 4));
    assert.equal(spec?.limit ?? 0, source?.limit ?? 0);
    if (source) {
      const guard = limitedUseAbilities(s, [], cfg).find(s => s.id === "littleDetailsRound");
      assert.equal(guard.limit, 1);
      assert.equal(guard.period, "round");
      assert.equal(guard.hidden, true);
    }
  }
  const borrowed = { classLevels: {}, inheritedClassChoices: [{ name: "Sleuth: Little details (1/session)" }] };
  assert.equal(littleDetailsSource(borrowed).limit, 1);
  borrowed.classLevels.sleuth = 11;
  assert.equal(littleDetailsSource(borrowed).limit, 3);
});
test("only rolled Athletics/Smash receives the free-action skill use; all other named uses and fixed methods are rejected", () => {
  const s = state();
  for (const [key, skill] of Object.entries(cfg.skills))
    for (const check of skill.checks)
      assert.equal(
        !littleDetailsSkillPlan(s, key, check, { littleDetails: true }).blockedReason,
        key === "athletics" && check.id === "smash"
      );
  for (const method of ["take10", "take20"])
    assert.ok(littleDetailsSkillPlan(s, "athletics", smash, { littleDetails: true, method }).blockedReason);
  assert.ok(littleDetailsSkillPlan(state(2), "athletics", smash, { littleDetails: true }).blockedReason);
  const base = resolveSkillCheck(s, "athletics", smash, { synergySkill: "none" }),
    free = resolveSkillCheck(s, "athletics", smash, { littleDetails: true, synergySkill: "none" });
  assert.equal(free.total, base.total);
  assert.equal(free.cap, base.cap);
  assert.equal(free.error, base.error);
  assert.match(free.notes, /1 Free Action/);
  assert.equal(free.blocked, false);
  assert.equal(resolveSkillCheck(s, "athletics", smash, { littleDetails: true, bound: true }).blocked, true);
});
let periods, posts, postFails;
function reset() {
  periods = { session: "s", round: "r" };
  posts = 0;
  postFails = false;
}
globalThis.Actor = class {
  constructor() {
    this.uuid = "Actor.details";
    this.type = "agent";
    this.isOwner = true;
    this.items = [];
    this.statuses = new Set();
    this.system = { ...state(), resourceUses: {}, actionDice: { value: 0 } };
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
globalThis.game = { user: { isGM: true }, settings: { get: () => periods }, i18n: { localize: s => s } };
globalThis.ui = { notifications: { warn: () => null } };
globalThis.foundry = {
  utils: { escapeHTML },
  applications: { api: { DialogV2: { input: async () => null } } }
};
globalThis.ChatMessage = {
  getSpeaker: () => ({}),
  create: async data => {
    if (postFails) throw Error("post failed");
    return { ...data, uuid: "ChatMessage." + ++posts };
  }
};
const { SpycraftActor } = await import("../module/documents/actor.mjs");
await import("../module/apps/actor-prompts/index.mjs");
test("Disarm/Feint/Tire declarations share session and round limits, preserve ordinary dice, and consume no count on invalid or cancelled declarations", async () => {
  reset();
  const a = new SpycraftActor();
  assert.equal(await a.useLittleDetails(), null);
  assert.deepEqual(a.system.resourceUses, {});
  await assert.rejects(a.useLittleDetails({ action: "attack", actionLegalConfirmed: true }), /legal/);
  await assert.rejects(a.useLittleDetails({ action: "feint" }), /legal/);
  assert.deepEqual(a.system.resourceUses, {});
  const first = await a.useLittleDetails({ action: "feint", actionLegalConfirmed: true, target: "Opponent" });
  assert.equal(first.flags.spycraft2.littleDetails.action, "feint");
  assert.equal(a.system.resourceUses.littleDetails.used, 1);
  assert.equal(a.system.resourceUses.littleDetailsRound.used, 1);
  assert.equal(await a.useLittleDetails({ action: "disarm", actionLegalConfirmed: true }), null);
  assert.equal(a.system.resourceUses.littleDetails.used, 1);
  periods.round = "r2";
  await a.useLittleDetails({ action: "disarm", actionLegalConfirmed: true });
  assert.equal(a.system.resourceUses.littleDetails.used, 2);
  periods.round = "r3";
  assert.equal(await a.useLittleDetails({ action: "tire", actionLegalConfirmed: true }), null);
  periods.session = "s2";
  await a.useLittleDetails({ action: "tire", actionLegalConfirmed: true });
  assert.equal(a.system.resourceUses.littleDetails.used, 1);
  assert.equal(a.system.actionDice.value, 0);
});
test("Smash is a real skill roll paid from both guards atomically; failed posting restores both and repeated clicks cannot use it twice in a round", async () => {
  reset();
  const a = new SpycraftActor();
  a.rollCheck = async (formula, data, options) => {
    if (postFails) throw Error("post failed");
    return { formula, data, options };
  };
  postFails = true;
  await assert.rejects(
    a.rollSkill("athletics", "str", { check: "smash", littleDetails: true, synergySkill: "none" }),
    /post failed/
  );
  assert.deepEqual(a.system.resourceUses, {});
  postFails = false;
  const results = await Promise.all([
    a.rollSkill("athletics", "str", { check: "smash", littleDetails: true, synergySkill: "none" }),
    a.rollSkill("athletics", "str", { check: "smash", littleDetails: true, synergySkill: "none" })
  ]);
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(a.system.resourceUses.littleDetails.used, 1);
  assert.equal(results.find(Boolean).options.littleDetails.round, "r");
  assert.equal(results.find(Boolean).data.total, 7);
  assert.equal(a.system.actionDice.value, 0);
  periods.round = "r2";
  await a.useLittleDetails({ action: "smash", actionLegalConfirmed: true, synergySkill: "none" });
  assert.equal(a.system.resourceUses.littleDetails.used, 2);
});
test("failed action-declaration posting restores both counters and source loss or Bound blocks a skill before either allowance is spent", async () => {
  reset();
  const a = new SpycraftActor();
  postFails = true;
  await assert.rejects(a.useLittleDetails({ action: "feint", actionLegalConfirmed: true }), /post failed/);
  assert.deepEqual(a.system.resourceUses, {});
  postFails = false;
  a.statuses.add("bound");
  assert.equal(await a.rollSkill("athletics", "str", { check: "smash", littleDetails: true }), false);
  assert.deepEqual(a.system.resourceUses, {});
  a.statuses.clear();
  a.system.classLevels.sleuth = 2;
  a.system.limitedUses = limitedUseAbilities(a.system, [], cfg);
  assert.equal(await a.useLittleDetails({ action: "smash", actionLegalConfirmed: true }), false);
  assert.deepEqual(a.system.resourceUses, {});
});
