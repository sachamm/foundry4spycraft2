import test from "node:test";
import assert from "node:assert/strict";
import {
  safeHouseSource,
  safeHouseDeclarationPlan,
  safeHouseGrant,
  safeHouseState,
  safeHousePlacementPlan,
  safeHouseRows
} from "../module/rules/safe-house.mjs";
import { limitedUseAbilities } from "../module/rules/limited-uses.mjs";
import { SPYCRAFT as cfg } from "../module/config.mjs";
let mission = "m",
  scene = "s",
  serial = 0,
  posts = [],
  mode = "",
  postFails = false,
  commitPost = false,
  writeHook = null,
  dialogHook = null;
const source = (rank = 3, count = 2) => ({
    activeFeatNames: ["Safe House", "Career Agent"],
    activeFeatSelections: Array.from({ length: count }, (_, i) => ({
      name: i === 0 ? "Safe House" : "Career Agent",
      tree: "tradecraft"
    })),
    wealth: { lifestyle: { rank } },
    safeHouses: {},
    resourceUses: {},
    actionDice: { value: 0, max: 3 },
    usagePeriods: { mission, scene }
  }),
  input = { atSceneStartConfirmed: true, locationConfirmed: true, currentLocation: "QA City", population: 10000 },
  placement = {
    city: "QA City",
    cityPopulation: 10000,
    address: "QA house address",
    description: "A tier-one apartment",
    gcConfirmed: true,
    natureConfirmed: true,
    currentCityConfirmed: true,
    withinTenMilesConfirmed: true
  },
  grant = s =>
    safeHouseGrant(safeHouseDeclarationPlan(s, input), {
      id: "house_test",
      missionUse: { epoch: mission, used: 1 },
      sceneUse: { epoch: scene, used: 1 },
      at: 126
    });
test("all eight eligible Lifestyle tiers produce exactly Lifestyle minus two and only active Tradecraft selections count toward mission declarations", () => {
  for (let rank = 3; rank <= 10; rank++)
    for (let count = 1; count <= 10; count++) {
      const s = source(rank, count);
      s.activeFeatSelections.push({ name: "Gear feat", tree: "gear" });
      const p = safeHouseDeclarationPlan(s, input),
        r = grant(s),
        v = safeHouseState(s, r, cfg);
      assert.equal(p.source.limit, count);
      assert.equal(p.record.houseRank, rank - 2);
      assert.equal(v.home, cfg.tables.lifestyle[rank - 3].home);
      assert.equal(v.active, true);
      assert.equal(s.wealth.lifestyle.rank, rank);
    }
  for (const rank of [0, 1, 2, 11, 3.5]) assert.equal(safeHouseSource(source(rank)), null);
  assert.equal(safeHouseSource(source(3, 0)), null);
  const s = source();
  s.activeFeatNames = [];
  assert.equal(safeHouseSource(s), null);
});
test("city threshold is exactly10000 and strict scene-opening/location declarations are required without inventing a nearby house outside qualifying cities", () => {
  for (const population of [0, 1, 9999, 10000, 10001]) {
    const p = safeHouseDeclarationPlan(source(), { ...input, population });
    assert.equal(p.record.route, population >= 10000 ? "withinTenMiles" : "nearestCity");
  }
  for (const patch of [
    { atSceneStartConfirmed: false },
    { atSceneStartConfirmed: "true" },
    { locationConfirmed: 1 },
    { currentLocation: "" },
    { population: -1 },
    { population: 1.5 },
    { population: "10000" }
  ])
    assert.throws(() => safeHouseDeclarationPlan(source(), { ...input, ...patch }));
  const s = source(),
    r = grant(s);
  s.safeHouses[r.id] = r;
  assert.throws(() => safeHouseDeclarationPlan(s, input), /already declared/);
  s.usagePeriods.scene = "another";
  s.activeFeatSelections = [s.activeFeatSelections[0]];
  assert.throws(() => safeHouseDeclarationPlan(s, input), /All Safe House/);
});
test("reserved use receipts and immutable home tier remain required, physical houses survive feat loss and expire only at mission end", () => {
  const s = source(),
    r = grant(s),
    before = structuredClone(r);
  s.activeFeatNames = [];
  s.wealth.lifestyle.rank = 10;
  assert.equal(safeHouseState(s, r, cfg).home, cfg.tables.lifestyle[0].home);
  assert.equal(safeHouseState(s, r, cfg).active, true);
  for (const patch of [
    { houseRank: 2 },
    { lifestyle: 2 },
    { sceneUse: { epoch: scene, used: 2 } },
    { missionUse: { epoch: "other", used: 1 } },
    { limitAtGrant: 0 }
  ])
    assert.equal(safeHouseState(s, { ...r, ...patch }, cfg).valid, false);
  s.usagePeriods.mission = "next";
  assert.equal(safeHouseState(s, r, cfg).expired, true);
  assert.equal(safeHouseState(s, r, cfg).active, false);
  assert.deepEqual(r, before);
  assert.throws(() => safeHousePlacementPlan(s, r, placement), /lost/);
});
test("GC placement distinguishes current-city ten-mile limits from the nearest qualifying city and never permits a city below10000", () => {
  const s = source(),
    near = grant(s),
    remote = safeHouseGrant(safeHouseDeclarationPlan(s, { ...input, population: 9999 }), {
      id: "house_remote",
      missionUse: { epoch: mission, used: 1 },
      sceneUse: { epoch: scene, used: 1 }
    });
  assert.equal(safeHousePlacementPlan(s, near, placement).withinTenMilesConfirmed, true);
  for (const patch of [
    { cityPopulation: 9999 },
    { gcConfirmed: false },
    { natureConfirmed: false },
    { currentCityConfirmed: false },
    { withinTenMilesConfirmed: false },
    { address: "" },
    { description: "" }
  ])
    assert.throws(() => safeHousePlacementPlan(s, near, { ...placement, ...patch }));
  assert.throws(() => safeHousePlacementPlan(s, remote, placement), /nearest city/);
  const p = safeHousePlacementPlan(s, remote, {
    ...placement,
    nearestCityConfirmed: true,
    currentCityConfirmed: false,
    withinTenMilesConfirmed: false
  });
  assert.equal(p.nearestCityConfirmed, true);
  assert.equal(p.withinTenMilesConfirmed, false);
});
function apply(a, p) {
  for (const [path, value] of Object.entries(p)) {
    const keys = path.split(".");
    let o = a;
    for (const k of keys.slice(0, -1)) o = o[k] ??= {};
    const last = keys.at(-1);
    if (last.startsWith("-=")) delete o[last.slice(2)];
    else o[last] = structuredClone(value);
  }
}
globalThis.Actor = class {
  constructor() {
    this.uuid = "Actor.house" + ++serial;
    this.type = "agent";
    this.isOwner = true;
    this.items = new Map();
    this.flags = {};
    this.system = source();
    this.system.limitedUses = limitedUseAbilities(this.system, [], cfg);
  }
  async update(p) {
    const claim = Object.keys(p).some(k => k.startsWith("system.safeHouses.house_") && !k.endsWith(".placement"));
    if (claim && mode === "write") throw Error("write failed");
    if (Object.keys(p).some(k => k.startsWith("system.safeHouses.-=")) && mode === "delete")
      throw Error("delete failed");
    apply(this, p);
    if (claim) {
      await writeHook?.(this);
      if (mode === "commit") throw Error("committed write failed");
    }
    return this;
  }
};
globalThis.CONFIG = { SPYCRAFT: cfg };
globalThis.game = {
  user: { isGM: true, id: "gc" },
  time: { worldTime: 126 },
  settings: { get: () => ({ mission, scene }) },
  messages: { find: fn => posts.find(fn) }
};
globalThis.foundry = {
  utils: { randomID: () => String(++serial), escapeHTML: String },
  applications: { api: { DialogV2: { input: async () => dialogHook?.() ?? null } } }
};
globalThis.ui = { notifications: { warn: () => ({ native: true }) } };
globalThis.ChatMessage = {
  getSpeaker: () => ({}),
  create: async d => {
    if (commitPost) {
      posts.push(d);
      throw Error("committed post");
    }
    if (postFails) throw Error("post failed");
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
  scene = "s";
  posts = [];
  mode = "";
  postFails = false;
  commitPost = false;
  writeHook = null;
  dialogHook = null;
  game.user.isGM = true;
  return new SpycraftActor();
}
test("concurrent declarations reserve both counters once, require a new scene for each use and preserve the mission limit across feat reacquisition", async () => {
  const a = actor();
  await Promise.allSettled([a.useSafeHouse(input), a.useSafeHouse(input), a.useSafeHouse(input)]);
  assert.equal(posts.length, 1);
  assert.equal(Object.keys(a.system.safeHouses).length, 1);
  assert.equal(a.system.resourceUses.safeHouseMission.used, 1);
  assert.equal(a.system.resourceUses.safeHouseScene.used, 1);
  scene = "next";
  await a.useSafeHouse(input);
  assert.equal(posts.length, 2);
  assert.equal(a.system.resourceUses.safeHouseMission.used, 2);
  a.system.activeFeatNames = [];
  await assert.rejects(a.useSafeHouse(input), /active/);
  a.system.activeFeatNames = ["Safe House", "Career Agent"];
  scene = "third";
  await assert.rejects(a.useSafeHouse(input), /All Safe House/);
  mission = "nextMission";
  await a.useSafeHouse(input);
  assert.equal(posts.length, 3);
  assert.equal(a.system.resourceUses.safeHouseMission.used, 1);
  assert.equal(a.system.actionDice.value, 0);
});
test("cancelled, failed and committed-then-rejected saves/posts refund both counters and remove partial declarations", async () => {
  const cancelled = actor();
  assert.equal(await cancelled.useSafeHouse(), null);
  assert.deepEqual(cancelled.system.resourceUses, {});
  for (const failure of ["write", "commit", "post", "source", "tier", "scene", "mission"]) {
    const a = actor();
    mode = ["write", "commit"].includes(failure) ? failure : "";
    postFails = failure === "post";
    if (failure === "source")
      writeHook = a => {
        a.system.activeFeatNames = [];
      };
    if (failure === "tier")
      writeHook = a => {
        a.system.wealth.lifestyle.rank = 4;
      };
    if (failure === "scene")
      writeHook = () => {
        scene = "later";
      };
    if (failure === "mission")
      writeHook = () => {
        mission = "later";
      };
    await assert.rejects(a.useSafeHouse(input), /failed|changed/);
    assert.equal(Object.keys(a.system.safeHouses).length, 0, failure);
    assert.equal(a.system.resourceUses.safeHouseMission?.used ?? 0, 0);
    assert.equal(a.system.resourceUses.safeHouseScene?.used ?? 0, 0);
  }
});
test("committed chat errors retain one declaration, while failed cleanup retains both spent counters and prevents another house", async () => {
  const a = actor();
  commitPost = true;
  const r = await a.useSafeHouse(input);
  assert.equal(a.system.safeHouses[r.id].id, r.id);
  assert.equal(posts.length, 1);
  assert.equal(a.system.resourceUses.safeHouseMission.used, 1);
  const b = actor();
  postFails = true;
  mode = "delete";
  const held = await b.useSafeHouse(input);
  assert.ok(held.id);
  assert.equal(b.system.resourceUses.safeHouseMission.used, 1);
  assert.equal(b.system.resourceUses.safeHouseScene.used, 1);
  await assert.rejects(b.useSafeHouse(input), /already declared/);
});
test("only the owning GC places houses; acquired houses can be placed after feat loss and invalid placement history can be corrected without changing uses", async () => {
  const a = actor(),
    r = await a.useSafeHouse(input);
  game.user.isGM = false;
  await assert.rejects(a.placeSafeHouse(r.id, placement), /owning GC/);
  game.user.isGM = true;
  a.system.activeFeatNames = [];
  await a.placeSafeHouse(r.id, placement);
  assert.equal(a.system.safeHouses[r.id].placement.reviewedBy, "gc");
  assert.equal(a.system.resourceUses.safeHouseMission.used, 1);
  a.system.safeHouses[r.id].placement.cityPopulation = 9999;
  assert.equal(
    safeHouseState({ ...a.system, usagePeriods: a.usagePeriods }, a.system.safeHouses[r.id], cfg).valid,
    false
  );
  await a.placeSafeHouse(r.id, placement);
  assert.equal(
    safeHouseState({ ...a.system, usagePeriods: a.usagePeriods }, a.system.safeHouses[r.id], cfg).active,
    true
  );
});
test("stale placement or ownership changes are rejected and an erroneous declaration is archived with counters unchanged", async () => {
  const a = actor(),
    r = await a.useSafeHouse(input);
  dialogHook = () => {
    a.system.safeHouses[r.id].currentLocation = "Changed location";
    return placement;
  };
  await assert.rejects(a.placeSafeHouse(r.id), /changed/);
  dialogHook = null;
  await assert.rejects(a.correctSafeHouseRecord(r.id, { confirmed: false, reason: "Wrong location" }), /Confirm/);
  await a.correctSafeHouseRecord(r.id, { confirmed: true, reason: "Synthetic erroneous declaration reviewed" });
  assert.equal(Object.keys(a.system.safeHouses).length, 0);
  assert.equal(a.flags.spycraft2.safeHouseCorrections.length, 1);
  assert.equal(a.system.resourceUses.safeHouseMission.used, 1);
  assert.equal(a.system.resourceUses.safeHouseScene.used, 1);
  const bad = source();
  bad.safeHouses.bad_key = { ...r, id: "house_other" };
  assert.equal(safeHouseRows(bad, cfg)[0].state.valid, false);
});
