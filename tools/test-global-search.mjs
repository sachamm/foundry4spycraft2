import test from "node:test";
import assert from "node:assert/strict";
import { globalSearchSource, globalSearchPlan } from "../module/rules/global-search.mjs";
import { limitedUseAbilities } from "../module/rules/limited-uses.mjs";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";
const state = (level = 20) => ({
    classLevels: { sleuth: level },
    activeFeatNames: [],
    resourceUses: {},
    actionDice: { value: 0, max: 4 }
  }),
  input = {
    target: "Special character",
    targetLevel: 3,
    hoursCompleted: 12,
    specialCharacterConfirmed: true,
    onlyFreeActionsConfirmed: true
  };
test("every Sleuth level and target level uses the exact Global Search mission allowance and eight/four-hour coefficient", () => {
  for (let level = 0; level <= 20; level++) {
    const s = state(level),
      source = globalSearchSource(s),
      spec = limitedUseAbilities(s, [], cfg).find(s => s.id === "globalSearch");
    if (level < 10) {
      assert.equal(source, null);
      assert.equal(spec, undefined);
      continue;
    }
    assert.equal(spec.period, "mission");
    assert.equal(spec.cost, 0);
    assert.equal(spec.limit, level === 20 ? 2 : 1);
    for (let targetLevel = 1; targetLevel <= 20; targetLevel++) {
      const hours = targetLevel * (level === 20 ? 4 : 8),
        p = globalSearchPlan(s, { ...input, targetLevel, hoursCompleted: hours });
      assert.equal(p.requiredHours, hours);
      assert.equal(p.locationScope, "City or 20-mile × 20-mile area");
      assert.throws(() => globalSearchPlan(s, { ...input, targetLevel, hoursCompleted: hours - 0.01 }), /hours/);
    }
  }
});
test("Global Search rejects invalid targets, non-special characters, incomplete effort and other non-free actions, without inventing a location", () => {
  const s = state();
  for (const targetLevel of [0, -1, 1.5, NaN, Infinity, true, "", Number.MAX_SAFE_INTEGER])
    assert.throws(() => globalSearchPlan(s, { ...input, targetLevel }));
  for (const patch of [
    { target: "" },
    { specialCharacterConfirmed: false },
    { onlyFreeActionsConfirmed: false },
    { hoursCompleted: 11.9 },
    { hoursCompleted: NaN },
    { hoursCompleted: true }
  ])
    assert.throws(() => globalSearchPlan(s, { ...input, ...patch }));
  assert.throws(() => globalSearchPlan(state(9), input), /level 10/);
  const p = globalSearchPlan(s, { ...input, hoursCompleted: 13.5 });
  assert.equal(p.hoursCompleted, 13.5);
  assert.equal(p.location, undefined);
});
let periods, posts, postFails;
function reset() {
  periods = { mission: "m", session: "s" };
  posts = 0;
  postFails = false;
}
globalThis.Actor = class {
  constructor() {
    this.type = "agent";
    this.uuid = "Actor.search";
    this.isOwner = true;
    this.items = [];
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
    throw Error("Target document access is not part of this workflow");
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
test("recorded completion pays one mission use, keeps ordinary dice, preserves the receipt and refunds failed posting; session changes do not refill it", async () => {
  reset();
  const a = new SpycraftActor();
  postFails = true;
  await assert.rejects(a.useGlobalSearch(input), /post failed/);
  assert.deepEqual(a.system.resourceUses, {});
  postFails = false;
  const m = await a.useGlobalSearch(input);
  assert.equal(m.flags.spycraft2.globalSearch.requiredHours, 12);
  assert.equal(m.flags.spycraft2.checkKind, "informationRequest");
  assert.equal(m.flags.spycraft2.actionDiceAllowed, false);
  assert.equal(a.system.resourceUses.globalSearch.used, 1);
  await a.useGlobalSearch(input);
  assert.equal(a.system.resourceUses.globalSearch.used, 2);
  assert.equal(await a.useGlobalSearch(input), null);
  periods.session = "s2";
  assert.equal(await a.useGlobalSearch(input), null);
  periods.mission = "m2";
  await a.useGlobalSearch(input);
  assert.equal(a.system.resourceUses.globalSearch.used, 1);
  assert.equal(a.system.actionDice.value, 0);
});
test("cancellation and invalid completion spend nothing, while concurrent completion cannot exceed the level-ten mission limit", async () => {
  reset();
  const a = new SpycraftActor();
  assert.equal(await a.useGlobalSearch(), null);
  await assert.rejects(a.useGlobalSearch({ ...input, hoursCompleted: 0 }), /hours/);
  assert.deepEqual(a.system.resourceUses, {});
  a.system.classLevels.sleuth = 10;
  a.system.limitedUses = limitedUseAbilities(a.system, [], cfg);
  const results = await Promise.all([
    a.useGlobalSearch({ ...input, hoursCompleted: 24 }),
    a.useGlobalSearch({ ...input, hoursCompleted: 24 })
  ]);
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(a.system.resourceUses.globalSearch.used, 1);
  a.system.classLevels.sleuth = 9;
  a.system.limitedUses = limitedUseAbilities(a.system, [], cfg);
  assert.equal(await a.useGlobalSearch({ ...input, hoursCompleted: 24 }), false);
  assert.equal(a.system.actionDice.value, 0);
});
