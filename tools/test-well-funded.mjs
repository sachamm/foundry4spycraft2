import test from "node:test";
import assert from "node:assert/strict";
import { wellFundedPlan, wellFundedCashHistory } from "../module/rules/well-funded.mjs";
import { limitedUseAbilities } from "../module/rules/limited-uses.mjs";
import { SPYCRAFT as cfg } from "../module/config.mjs";
const source = () => ({
    activeFeatNames: ["Silver Spoon", "Well-Funded"],
    wealth: { total: 7, spendingCash: { rank: 3, amount: 900 } },
    wellFundedGrants: {},
    resourceUses: {},
    actionDice: { max: 3, value: 0 },
    abilities: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(k => [k, { value: 12, mod: 1 }]))
  }),
  input = { atHome: true, home: "Synthetic home" };
test("Well-Funded grants exactly $200 times total Wealth, including zero, without substituting Spending Cash or allocation", () => {
  for (let wealth = 0; wealth <= 100; wealth++) {
    const s = source();
    s.wealth.total = wealth;
    const before = structuredClone(s),
      p = wellFundedPlan(s, input);
    assert.equal(p.amount, 200 * wealth);
    assert.deepEqual(s, before);
  }
  for (const wealth of [-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
    const s = source();
    s.wealth.total = wealth;
    assert.throws(() => wellFundedPlan(s, input), /Wealth/);
  }
});
test("home confirmation and active qualification are mandatory; Shaken IV spends no dice for a cash grant", () => {
  for (const patch of [{ atHome: false }, { atHome: "true" }, { home: "" }, { home: "x".repeat(201) }])
    assert.throws(() => wellFundedPlan(source(), { ...input, ...patch }), /home/);
  const s = source();
  s.conditionContext = { shaken: 4 };
  assert.equal(wellFundedPlan(s, input).amount, 1400);
  s.activeFeatNames = [];
  assert.throws(() => wellFundedPlan(s, input), /active/);
});
test("cash history preserves the acquisition amount across later Wealth and mission changes, flags malformed grants and never treats receipts as a cash balance", () => {
  const s = source(),
    record = wellFundedPlan(s, input);
  s.wellFundedGrants.a = record;
  s.wealth.total = 1;
  s.usagePeriods = { mission: "later" };
  const h = wellFundedCashHistory(s);
  assert.equal(h.totalReceived, 1400);
  assert.equal(h.grants[0].wealth, 7);
  assert.equal(h.needsReview, false);
  s.wellFundedGrants.bad = { ...record, amount: 999 };
  assert.equal(wellFundedCashHistory(s).needsReview, true);
  assert.equal(wellFundedCashHistory(s).totalReceived, 1400);
});
let mission = "m",
  serial = 0,
  posts = [],
  writeFailure = "",
  failPost = false,
  failCleanup = false,
  writeHook = null;
globalThis.Actor = class {
  constructor() {
    this.type = "agent";
    this.isOwner = true;
    this.uuid = "Actor.funds";
    this.flags = {};
    this.items = new Map();
    this.system = source();
    this.system.limitedUses = limitedUseAbilities(this.system, [], cfg);
  }
  async update(patch) {
    for (const [path, value] of Object.entries(patch)) {
      const grant = path.startsWith("system.wellFundedGrants."),
        cleanup = path.includes(".-=");
      if (grant && !cleanup && writeFailure === "before") throw Error("write failed");
      if (grant && cleanup && failCleanup) throw Error("cleanup failed");
      const keys = path.split(".");
      let obj = this;
      for (const key of keys.slice(0, -1)) obj = obj[key] ??= {};
      const last = keys.at(-1);
      if (last.startsWith("-=")) delete obj[last.slice(2)];
      else obj[last] = structuredClone(value);
      if (grant && !cleanup) {
        await writeHook?.(this);
        if (writeFailure === "after") throw Error("committed write failed");
      }
    }
  }
};
globalThis.CONFIG = { SPYCRAFT: cfg };
globalThis.foundry = {
  utils: {
    randomID: () => `grant${++serial}`,
    escapeHTML: s => String(s).replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  },
  applications: { api: { DialogV2: { input: async () => null } } }
};
globalThis.game = {
  user: { isGM: true },
  time: { worldTime: 126 },
  settings: { get: () => ({ mission }) },
  messages: { find: fn => posts.find(fn) }
};
globalThis.ui = { notifications: { warn: () => ({ native: true }) } };
globalThis.ChatMessage = {
  getSpeaker: () => ({}),
  create: async d => {
    if (failPost) throw Error("post failed");
    posts.push(d);
    return d;
  }
};
const { SpycraftActor } = await import("../module/documents/actor.mjs");
await import("../module/apps/actor-prompts/index.mjs");
// The entry point adds the app-layer actor methods (module/apps/actor-actions.mjs).
await import("../module/apps/actor-actions.mjs");
function actor() {
  mission = "m";
  posts = [];
  writeFailure = "";
  failPost = false;
  failCleanup = false;
  writeHook = null;
  return new SpycraftActor();
}
test("concurrent grants share one mission allowance, spend no dice or Reserves and do not refresh after feat reacquisition", async () => {
  const a = actor();
  await Promise.all([a.useWellFunded(input), a.useWellFunded(input)]);
  assert.equal(posts.length, 1);
  assert.equal(wellFundedCashHistory(a.system).totalReceived, 1400);
  assert.equal(a.system.resourceUses.wellFunded.used, 1);
  assert.equal(a.system.actionDice.value, 0);
  assert.equal(a.system.missionReserves, undefined);
  a.system.activeFeatNames = [];
  await assert.rejects(a.useWellFunded(input), /active/);
  a.system.activeFeatNames = ["Silver Spoon", "Well-Funded"];
  await a.useWellFunded(input);
  assert.equal(posts.length, 1);
  mission = "next";
  a.system.wealth.total = 8;
  await a.useWellFunded(input);
  assert.equal(posts.length, 2);
  assert.equal(wellFundedCashHistory(a.system).totalReceived, 3000);
  assert.equal(a.system.wealth.spendingCash.amount, 900);
});
test("cancellation, failed and committed-then-rejected saves, failed posting and changing Wealth/source/mission refund unused grants", async () => {
  const cancelled = actor();
  assert.equal(await cancelled.useWellFunded(), null);
  assert.equal(cancelled.system.resourceUses.wellFunded, undefined);
  for (const phase of ["before", "after", "post", "wealth", "source", "mission"]) {
    const a = actor();
    writeFailure = ["before", "after"].includes(phase) ? phase : "";
    failPost = phase === "post";
    if (phase === "wealth")
      writeHook = a => {
        a.system.wealth.total++;
      };
    if (phase === "source")
      writeHook = a => {
        a.system.activeFeatNames = [];
      };
    if (phase === "mission")
      writeHook = () => {
        mission = "later";
      };
    await assert.rejects(a.useWellFunded(input), /failed|changed|active/);
    assert.equal(Object.keys(a.system.wellFundedGrants).length, 0, phase);
    assert.equal(a.system.resourceUses.wellFunded?.used ?? 0, 0, phase);
    assert.equal(posts.length, 0);
  }
});
test("failed cash cleanup keeps the spent use and saved grant for review; receipt text escapes the home label", async () => {
  const a = actor();
  failPost = true;
  failCleanup = true;
  const r = await a.useWellFunded(input);
  assert.equal(r.needsReview, true);
  assert.equal(a.system.resourceUses.wellFunded.used, 1);
  assert.equal(wellFundedCashHistory(a.system).totalReceived, 1400);
  const b = actor();
  await b.useWellFunded({ ...input, home: "<script>home</script>" });
  assert.match(posts[0].content, /&lt;script&gt;/);
});
