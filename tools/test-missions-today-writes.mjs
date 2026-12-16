import test from "node:test";
import assert from "node:assert/strict";
import { TODAY_OPS, appliedToday, rowFor } from "../module/apps/gc/missions/today-writes-core.mjs";
import { registerMissionOp } from "../module/apps/gc/missions/ops-core.mjs";
import { makeServer } from "./lib/missions-ops-world.mjs";

// Today's surviving writers as named operations (docs/design/gc-console.md 11.2 "Writer inventory", #491).

const npc = { uuid: "Scene.s.Token.t.Actor.a", typeKey: "Actor.guard", source: "Compendium.p.Actor.g" };
const row = (id, extra = {}) => ({
  id,
  uuid: npc.uuid,
  typeKey: npc.typeKey,
  name: "Guard",
  xp: 100,
  scenes: 1,
  ...extra
});
const active = (extra = {}) => ({ state: "active", active: true, ended: false, antagonists: [], ...extra });
const run = (name, current, args) => appliedToday(name, current, args);

test("every operation names what it writes and has a pure apply", () => {
  for (const [name, def] of Object.entries(TODAY_OPS)) {
    assert.ok(Array.isArray(def.writes) && def.writes.length, name);
    assert.equal(typeof def.apply, "function", name);
  }
  assert.throws(() => appliedToday("nope", {}, {}), TypeError);
});

test("an antagonist row matches by type, by the actor or token recorded, and by its compendium source", () => {
  assert.ok(rowFor(npc)({ typeKey: npc.typeKey }));
  assert.ok(rowFor(npc)({ typeKey: npc.uuid }));
  assert.ok(rowFor(npc)({ uuid: npc.uuid }));
  assert.ok(rowFor(npc)({ uuid: npc.source }));
  assert.ok(rowFor(npc)({ typeKey: npc.source }));
  assert.ok(!rowFor(npc)({ uuid: npc.typeKey, typeKey: "Actor.other" }));
  assert.ok(!rowFor({ uuid: "Actor.x" })({ typeKey: "Actor.y", uuid: "Actor.z" }));
  assert.ok(!rowFor({})({}));
});

test("recordAntagonist adds the row once, against the list as the lead holds it", () => {
  const first = run("recordAntagonist", { record: active() }, { row: row("r1"), actor: npc });
  assert.deepEqual(first.record.antagonists, [row("r1")]);
  assert.deepEqual(first.result, row("r1"));
  // Two Add NPCs of one type at once: the second finds the first's row and adds none.
  const second = run("recordAntagonist", { record: first.record }, { row: row("r2"), actor: npc });
  assert.equal(second.record, null);
  assert.equal(second.result, null);
  assert.throws(() => run("recordAntagonist", { record: null }, { row: row("r1"), actor: npc }), /no mission/);
});

test("markAntagonistsFaced marks open rows of an active mission and counts them", () => {
  const record = active({ antagonists: [row("r1"), row("r2", { typeKey: "Actor.other", uuid: "Actor.other" })] });
  const done = run("markAntagonistsFaced", { record }, { actors: [npc] });
  assert.equal(done.result, 1);
  assert.deepEqual(
    done.record.antagonists.map(entry => entry.encountered ?? false),
    [true, false]
  );
  assert.equal(run("markAntagonistsFaced", { record: done.record }, { actors: [npc] }).result, 0);
  const ended = { ...record, state: "ended", active: false, ended: true };
  assert.equal(run("markAntagonistsFaced", { record: ended }, { actors: [npc] }).record, null);
  // An old record without `state` reads its state from `active`.
  const old = { active: true, antagonists: [row("r1")] };
  assert.equal(run("markAntagonistsFaced", { record: old }, { actors: [npc] }).result, 1);
});

test("promoteAntagonist adds a missing row and makes it a faced special NPC for at least one scene", () => {
  const added = run("promoteAntagonist", { record: active() }, { row: row("r1", { scenes: 0 }), actor: npc });
  assert.deepEqual(added.record.antagonists, [row("r1", { promoted: true, encountered: true, scenes: 1 })]);
  assert.equal(added.result, "r1");
  const kept = run(
    "promoteAntagonist",
    { record: active({ antagonists: [row("r0", { scenes: 3 })] }) },
    {
      row: row("new"),
      actor: npc
    }
  );
  assert.deepEqual(kept.record.antagonists, [row("r0", { promoted: true, encountered: true, scenes: 3 })]);
});

test("addSpentQuality appends a quality bought in play", () => {
  const done = run("addSpentQuality", { record: active({ qualities: [{ id: "a", scripted: true }] }) }, { id: "b" });
  assert.deepEqual(done.record.qualities, [
    { id: "a", scripted: true },
    { id: "b", scripted: false }
  ]);
});

test("setDramatic changes this scene only, and a stale scene period starts as a standard scene", () => {
  const now = { scene: "7", dramatic: false, source: null, dcBoosts: 2, storySceneId: "abc" };
  assert.deepEqual(
    run("setDramatic", { sceneState: now }, { scene: "7", dramatic: true, source: "spent" }).sceneState,
    {
      ...now,
      dramatic: true,
      source: "spent"
    }
  );
  const stale = {
    scene: "6",
    dramatic: true,
    source: "spent",
    dcBoosts: 3,
    dcBoostsByCheck: { x: 1 },
    storySceneId: "abc"
  };
  assert.deepEqual(
    run("setDramatic", { sceneState: stale }, { scene: "7", dramatic: true, source: "scripted" }).sceneState,
    {
      scene: "7",
      dramatic: true,
      source: "scripted",
      dcBoosts: 0,
      storySceneId: "abc"
    }
  );
  assert.deepEqual(
    run("setDramatic", { sceneState: {} }, { scene: "1", dramatic: false, source: "spent" }).sceneState,
    {
      scene: "1",
      dramatic: false,
      source: null,
      dcBoosts: 0
    }
  );
});

test("setCaliber writes the Caliber, and with expect only while it still reads that", () => {
  assert.deepEqual(run("setCaliber", { record: active({ caliber: 2 }) }, { caliber: 3, expect: 2 }).record.caliber, 3);
  assert.throws(
    () => run("setCaliber", { record: active({ caliber: 3 }) }, { caliber: 3, expect: 2 }),
    /changed since/
  );
  assert.equal(run("setCaliber", { record: active({ caliber: 4 }) }, { caliber: 2 }).record.caliber, 2);
  assert.throws(() => run("setCaliber", { record: active() }, { caliber: "3" }), TypeError);
});

test("setTriumph keeps the team's first Triumph of the mission in play", () => {
  const first = run("setTriumph", { record: active() }, { messageId: "m1" });
  assert.equal(first.record.triumphMessageId, "m1");
  assert.equal(run("setTriumph", { record: first.record }, { messageId: "m2" }).record, null);
  assert.equal(
    run("setTriumph", { record: { ...active(), state: "ended", active: false } }, { messageId: "m1" }).result,
    false
  );
});

test("the Undo operations put back only what the step changed", () => {
  const record = active({
    antagonists: [row("r1", { promoted: true }), row("r2")],
    standingPaid: { a: "p1", b: "p1" },
    infractions: [{ id: "i1" }, { id: "i2" }],
    objectives: [{ id: "o1" }, { id: "o3" }],
    scenesPlayed: 2
  });
  assert.deepEqual(run("restoreAntagonistRow", { record }, { id: "r1", was: row("r1") }).record.antagonists, [
    row("r1"),
    row("r2")
  ]);
  assert.deepEqual(
    run("restoreAntagonistRow", { record }, { id: "r2" }).record.antagonists.map(entry => entry.id),
    ["r1"]
  );
  assert.equal(run("restoreAntagonistRow", { record }, { id: "gone" }).record, null);
  assert.deepEqual(run("restoreStandingPaid", { record }, { marks: { a: null, c: "p0" } }).record.standingPaid, {
    b: "p1",
    c: "p0"
  });
  assert.deepEqual(run("removeInfractions", { record }, { ids: ["i2"] }).record.infractions, [{ id: "i1" }]);
  assert.deepEqual(
    run("restoreMissionRow", { record }, { list: "objectives", key: "o2", index: 1, entry: { id: "o2" } }).record
      .objectives,
    [{ id: "o1" }, { id: "o2" }, { id: "o3" }]
  );
  assert.equal(
    run("restoreMissionRow", { record }, { list: "objectives", key: "o1", index: 0, entry: { id: "o1" } }).record,
    null
  );
  assert.equal(run("undoSceneCount", { record }).record.scenesPlayed, 1);
  assert.equal(run("undoSceneCount", { record: active({ scenesPlayed: 0 }) }).record, null);
});

test("restoreSceneState puts the scene state back whole but keeps the story scene in play", () => {
  const now = { scene: "8", dramatic: true, source: "spent", dcBoosts: 1, storySceneId: "abc", extra: 1 };
  assert.deepEqual(
    run("restoreSceneState", { sceneState: now }, { sceneState: { scene: "7", dramatic: false } }).sceneState,
    {
      scene: "7",
      dramatic: false,
      storySceneId: "abc"
    }
  );
  assert.deepEqual(run("restoreSceneState", { sceneState: {} }, { sceneState: { scene: "7" } }).sceneState, {
    scene: "7"
  });
});

test("undoDcBoost takes one off the check's count in the same scene only", () => {
  const now = { scene: "5", dcBoostsByCheck: { lock: { count: 2, label: "Lock" }, door: { count: 1 } } };
  assert.deepEqual(run("undoDcBoost", { sceneState: now }, { scene: "5", key: "lock" }).sceneState.dcBoostsByCheck, {
    lock: { count: 1, label: "Lock" },
    door: { count: 1 }
  });
  assert.equal(run("undoDcBoost", { sceneState: now }, { scene: "6", key: "lock" }).sceneState, null);
  assert.equal(run("undoDcBoost", { sceneState: now }, { scene: "5", key: "none" }).result, false);
});

test("through the write path, two GCs recording one NPC type at once list it once, and only the lead writes", async () => {
  const ops = new Map();
  for (const [name, def] of Object.entries(TODAY_OPS)) registerMissionOp(name, def, { into: ops });
  const record = { name: "Cold Lantern", state: "active", active: true, objectives: [], antagonists: [], caliber: 2 };
  const server = makeServer({
    users: ["ana", "ben"],
    mission: { ...record, missionId: "cold", rev: 3, pending: null },
    journals: { cold: { name: "Cold Lantern", record: { ...record, mirrorOf: 3 } } }
  });
  const registries = { ops, effects: new Map() },
    ana = server.client("ana", { registries }),
    ben = server.client("ben", { registries });
  const [first, second] = await Promise.all([
    ben.ops.missionOp("recordAntagonist", { row: row("r-ben"), actor: npc }),
    ana.ops.missionOp("recordAntagonist", { row: row("r-ana"), actor: npc })
  ]);
  assert.equal(first.ok && second.ok, true);
  assert.equal(server.settings.mission.antagonists.length, 1);
  assert.equal([first.result, second.result].filter(Boolean).length, 1);
  assert.ok(server.writes.every(write => write.by === "ana"));
  const faced = await ben.ops.missionOp("markAntagonistsFaced", { actors: [npc] });
  assert.equal(faced.result, 1);
  assert.equal(server.settings.mission.antagonists[0].encountered, true);
  const raised = await ben.ops.missionOp("setCaliber", { caliber: 3, expect: 2 });
  assert.equal(raised.ok, true);
  const late = await ana.ops.missionOp("setCaliber", { caliber: 4, expect: 2 });
  assert.equal(late.status, "refused");
  assert.equal(server.settings.mission.caliber, 3);
  await ana.ops.missionOp("setDramatic", { scene: "9", dramatic: true, source: "spent" });
  assert.deepEqual(server.settings.sceneState, { scene: "9", dramatic: true, source: "spent", dcBoosts: 0 });
});

test("an Undo is refused where it is written when another mission run has begun since the note was made", () => {
  const record = active({
    recordId: "runB",
    antagonists: [row("r1")],
    standingPaid: { a: "p1" },
    infractions: [{ id: "i1" }],
    objectives: [],
    scenesPlayed: 2,
    caliber: 3
  });
  const stale = "4:runA",
    fresh = "4:runB";
  for (const [name, args] of [
    ["restoreAntagonistRow", { id: "r1" }],
    ["restoreStandingPaid", { marks: { a: null } }],
    ["removeInfractions", { ids: ["i1"] }],
    ["restoreMissionRow", { list: "objectives", key: "o1", entry: { id: "o1" } }],
    ["undoSceneCount", {}],
    ["setCaliber", { caliber: 2, expect: 3 }]
  ]) {
    assert.throws(() => run(name, { record }, { ...args, period: stale }), /later mission/, name);
    assert.ok(run(name, { record }, { ...args, period: fresh }).record, name);
    // A note made before records had ids carries the usage period alone, and is not checked again here.
    assert.ok(run(name, { record }, { ...args, period: "4" }).record, name);
  }
});

test("restoreMissionRow puts rows back only into the record's row lists, and changeless operations write nothing", () => {
  const record = active({ name: "Cold Lantern", objectives: [{ id: "o1" }], infractions: [{ id: "i1" }] });
  for (const list of ["name", "state", "pending", undefined])
    assert.throws(() => run("restoreMissionRow", { record }, { list, key: "x", entry: { id: "x" } }), TypeError);
  assert.deepEqual(
    run("restoreMissionRow", { record }, { list: "objectives", key: "o0", index: -3, entry: { id: "o0" } }).record
      .objectives,
    [{ id: "o0" }, { id: "o1" }]
  );
  assert.equal(run("removeInfractions", { record }, { ids: ["none"] }).record, null);
  assert.equal(run("promoteAntagonist", { record }, { actor: npc }).record, null);
});

test("setDramatic from a scene that has ended where the write is made changes nothing", () => {
  const now = { scene: "8", dramatic: true, source: "spent", dcBoostsByCheck: { lock: { count: 1 } } };
  assert.throws(
    () => run("setDramatic", { sceneState: now, sceneEpoch: "8" }, { scene: "7", dramatic: true, source: "spent" }),
    /new scene/
  );
  assert.equal(
    run("setDramatic", { sceneState: now, sceneEpoch: "8" }, { scene: "8", dramatic: false }).sceneState.dramatic,
    false
  );
});
