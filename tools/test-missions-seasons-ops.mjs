/**
 * The season operations as the mission write path runs them (docs/design/gc-console.md 4.8, 11.2).
 * Run: node --test tools/test-missions-seasons-ops.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import { missionOpNames, OP_WRITES, patched } from "../module/apps/gc/missions/ops-core.mjs";
import { SEASON_OPS } from "../module/apps/gc/missions/seasons.mjs";

// The write path makes its engine as it loads and reads Foundry's id maker once: stand in for it, then load.
globalThis.foundry = { utils: { randomID: () => "run" } };
const { ensureSeasons, installSeasonOps, SEASON_OP_DEFINITIONS, seasonChanges, seasonOp, seasonWorld, topLevelPatch } =
  await import("../module/apps/gc/missions/seasons-ops.mjs");
delete globalThis.foundry;

const season = (name, extra = {}) => ({ name, qualities: [], historicalYear: null, sort: 0, ...extra });
/** The write path's snapshot, as far as the season operations read it. */
const snapshot = (extra = {}) => ({
  setting: { missionId: "m1", rev: 3, pending: null },
  inPlayRecord: { seasonId: "s1" },
  seasons: {
    s1: season("Season 1"),
    s2: season("Season 2", { qualities: ["historical"], historicalYear: 1962, sort: 1 })
  },
  campaign: { qualities: [], seasonId: "s1", threat: 2 },
  journals: [
    { id: "m1", record: { seasonId: "stale" } },
    { id: "m2", record: { seasonId: "s1" } },
    { id: "m3", record: { seasonId: "s2" } },
    { id: "m4", record: {} }
  ],
  ...extra
});
const run = (name, current, args) => SEASON_OP_DEFINITIONS[name].apply(current, args);
/** The world after an operation's patches, as the write path applies them. */
const after = (current, changes) => ({
  ...current,
  seasons: patched(current.seasons, changes.seasons),
  campaign: patched(current.campaign, changes.campaign)
});

test("every season rule is a registered operation that writes only what the write path knows", () => {
  assert.deepEqual(Object.keys(SEASON_OP_DEFINITIONS).sort(), Object.keys(SEASON_OPS).sort());
  for (const [name, definition] of Object.entries(SEASON_OP_DEFINITIONS)) {
    assert.ok(missionOpNames().includes(name), name);
    assert.ok(definition.writes.length && definition.writes.every(write => OP_WRITES.includes(write)), name);
  }
});

test("a top-level patch holds the changed keys and names the removed ones", () => {
  assert.deepEqual(topLevelPatch({ a: 1, b: { c: 1 }, d: 4 }, { a: 1, b: { c: 2 }, e: 5 }), {
    b: { c: 2 },
    e: 5,
    d: undefined
  });
  assert.ok(Object.hasOwn(topLevelPatch({ d: 4 }, {}), "d"));
  assert.deepEqual(topLevelPatch(undefined, { a: 1 }), { a: 1 });
  assert.deepEqual(topLevelPatch({ a: [1, 2] }, { a: [1, 2] }), {});
});

test("the rules read the mission in play from the setting, not from its journal's copy", () => {
  const world = seasonWorld(snapshot());
  assert.deepEqual(world.missions, [
    { id: "m1", seasonId: "s1" },
    { id: "m2", seasonId: "s1" },
    { id: "m3", seasonId: "s2" },
    { id: "m4", seasonId: null }
  ]);
  assert.equal(world.campaign.threat, 2);
  // The journal of the mission in play is gone: the mission still counts, so its season is in use and it moves too.
  const orphan = snapshot({ inPlayRecord: { seasonId: "s2" }, journals: [{ id: "m2", record: { seasonId: "s1" } }] });
  assert.deepEqual(seasonWorld(orphan).missions, [
    { id: "m1", seasonId: "s2" },
    { id: "m2", seasonId: "s1" }
  ]);
  const onlyInPlay = snapshot({
    campaign: { qualities: [], seasonId: "s1" },
    inPlayRecord: { seasonId: "s2" },
    journals: []
  });
  assert.throws(() => run("deleteSeason", onlyInPlay, { id: "s2" }), { name: "Refusal" });
  assert.deepEqual(run("moveSeasonMissions", onlyInPlay, { from: "s2", to: "s1" }).journals, {
    m1: { record: { seasonId: "s1" } }
  });
  // A deleted journal of another mission holds no mission: it is not moved and keeps no season in use.
  const deleted = snapshot({ journals: [{ id: "m3", deleted: true, record: { seasonId: "s2" } }] });
  assert.deepEqual(seasonWorld(deleted).missions, [{ id: "m1", seasonId: "s1" }]);
  assert.deepEqual(run("deleteSeason", deleted, { id: "s2" }).seasons, { s2: undefined });
  // No mission in play: every journal speaks for itself. An empty world reads as one.
  assert.equal(seasonWorld(snapshot({ setting: { missionId: null } })).missions[0].seasonId, "stale");
  assert.deepEqual(seasonWorld(), { seasons: {}, campaign: { qualities: [] }, missions: [] });
});

test("whole-value changes become patches, mission changes go to their journals", () => {
  const world = seasonWorld(snapshot());
  const changes = seasonChanges(
    world,
    {
      seasons: { s1: world.seasons.s1, s3: season("Season 3") },
      campaign: { ...world.campaign, seasonId: "s3" },
      missions: { m2: { seasonId: "s3" } }
    },
    { label: "x", op: "setSeason", args: {} }
  );
  assert.deepEqual(changes, {
    seasons: { s3: season("Season 3"), s2: undefined },
    campaign: { seasonId: "s3" },
    journals: { m2: { record: { seasonId: "s3" } } },
    result: { undo: { label: "x", op: "setSeason", args: {} } }
  });
  assert.deepEqual(seasonChanges(world, {}), {});
});

test("a world without seasons gets its first one, in force; a second run changes nothing", () => {
  const empty = snapshot({ seasons: {}, campaign: { qualities: ["gritty"] }, journals: [] });
  const changes = run("ensureFirstSeason", empty, { id: "first" });
  assert.deepEqual(Object.keys(changes.seasons), ["first"]);
  assert.equal(changes.campaign.seasonId, "first");
  assert.equal(changes.result, undefined);
  assert.deepEqual(run("ensureFirstSeason", after(empty, changes), { id: "other" }), {});
});

test("creating and deleting a season: the delete's Undo is the create that puts it back", () => {
  const current = snapshot();
  const created = run("createSeason", current, { id: "s3", season: { name: "Season 3" } });
  assert.deepEqual(Object.keys(created), ["seasons"]);
  assert.deepEqual(Object.keys(created.seasons), ["s3"]);
  const withThird = after(current, created);

  const deleted = run("deleteSeason", withThird, { id: "s3" });
  assert.deepEqual(deleted.seasons, { s3: undefined });
  assert.equal(deleted.result.undo.op, "createSeason");
  assert.match(deleted.result.undo.label, /Season 3/);
  const gone = after(withThird, deleted);
  assert.equal(gone.seasons.s3, undefined);
  // The Undo runs as an operation of its own and gives the same season back.
  const back = after(gone, run(deleted.result.undo.op, gone, deleted.result.undo.args));
  assert.deepEqual(back.seasons.s3, withThird.seasons.s3);
  // A refusal reaches the write path as it is thrown: the season in force stays.
  assert.throws(() => run("deleteSeason", current, { id: "s1" }), { name: "Refusal" });
});

test("switching the season writes the campaign only, and its Undo puts the earlier season back", () => {
  const current = snapshot();
  const changes = run("setSeason", current, { id: "s2" });
  assert.deepEqual(changes.campaign, { seasonId: "s2", qualities: ["historical"] });
  assert.equal(changes.seasons, undefined);
  const { undo } = changes.result;
  assert.equal(undo.op, "restoreSeasonInForce");
  assert.match(undo.label, /Season 1 → Season 2/);
  assert.deepEqual(JSON.parse(JSON.stringify(undo)), undo, "the Undo is plain JSON");
  const switched = after(current, changes);
  const restored = after(switched, run(undo.op, switched, undo.args));
  assert.deepEqual(restored.campaign, current.campaign);
  // Choosing the season already in force is no step: nothing written, nothing to undo.
  assert.deepEqual(run("setSeason", current, { id: "s1" }), {});
});

test("editing a season leaves an Undo only when the qualities in force change", () => {
  const current = snapshot();
  const renamed = run("updateSeason", current, { id: "s2", changes: { name: "Berlin" } });
  assert.equal(renamed.seasons.s2.name, "Berlin");
  assert.equal(renamed.campaign, undefined);
  assert.equal(renamed.result, undefined);

  const inForce = run("updateSeason", current, {
    id: "s1",
    changes: { qualities: ["historical"], historicalYear: 1955 }
  });
  assert.deepEqual(inForce.campaign, { qualities: ["historical"] });
  const { undo } = inForce.result;
  assert.equal(undo.op, "restoreSeasonInForce");
  assert.match(undo.label, /Season 1/);
  const edited = after(current, inForce);
  const restored = after(edited, run(undo.op, edited, undo.args));
  assert.deepEqual(restored.seasons, current.seasons);
  assert.deepEqual(restored.campaign, current.campaign);
});

test("moving a season's missions patches each record's season and counts them", () => {
  const changes = run("moveSeasonMissions", snapshot(), { from: "s1", to: "s2" });
  assert.deepEqual(changes.journals, {
    m1: { record: { seasonId: "s2" } },
    m2: { record: { seasonId: "s2" } }
  });
  assert.deepEqual(changes.result, { moved: 2 });
  assert.equal(changes.seasons, undefined);
  assert.equal(changes.campaign, undefined);
});

test("the Undo note is posted only for a finished operation that has one", async () => {
  const posted = [],
    postUndo = (...note) => posted.push(note),
    calls = [],
    undo = { label: "Season in force: A → B", op: "restoreSeasonInForce", args: { seasonId: "a", qualities: [] } };
  const answering = answer => (name, args, options) => (calls.push([name, args, options]), answer);

  const done = { ok: true, status: "done", result: { undo } };
  assert.equal(await seasonOp("setSeason", { id: "b" }, { postUndo, run: answering(done), digest: "d1" }), done);
  assert.deepEqual(posted, [[undo.label, undo.op, undo.args]]);
  // `postUndo` and `run` are ours; the rest goes on to the write path.
  assert.deepEqual(calls, [["setSeason", { id: "b" }, { digest: "d1" }]]);

  // A repair finished it (no result), no Undo in the result, a refusal, a queued step: no note.
  for (const answer of [
    { ok: true, status: "done", result: null, repaired: true },
    { ok: true, status: "done", result: { moved: 2 } },
    { ok: false, status: "refused", message: "no", result: { undo } },
    { ok: false, status: "busy", result: { undo } },
    undefined
  ])
    assert.equal(await seasonOp("setSeason", {}, { postUndo, run: answering(answer) }), answer);
  assert.equal(posted.length, 1);
  // A poster that fails does not undo the write: the answer is still the operation's, and the failure is logged.
  const logged = [],
    error = console.error;
  console.error = (...args) => logged.push(args);
  try {
    const failing = () => Promise.reject(new Error("no chat"));
    assert.equal(await seasonOp("setSeason", {}, { postUndo: failing, run: answering(done) }), done);
  } finally {
    console.error = error;
  }
  assert.equal(logged.length, 1);
  // Without a poster the answer still carries the Undo for the caller.
  assert.equal((await seasonOp("setSeason", {}, { run: answering(done) })).result.undo, undo);
});

function standInGame(t, { missionsNext = true, lead = true, isGM = true, settings = {} } = {}) {
  const stored = { missionsNext, ...settings },
    user = { isGM };
  globalThis.foundry = { utils: { randomID: () => "newSeason" } };
  globalThis.game = {
    user,
    users: { activeGM: lead ? user : { isGM: true } },
    settings: {
      get: (_system, key) => {
        if (!(key in stored)) throw new Error("not registered");
        return stored[key];
      },
      set: async () => assert.fail("the first season is written by the write path only")
    }
  };
  t.after(() => {
    delete globalThis.game;
    delete globalThis.foundry;
  });
}
const recorder = () => {
  const calls = [];
  return { calls, run: async (...call) => (calls.push(call), { ok: true, status: "done" }) };
};

test("the lead GC's client asks for the first season as a named operation", async t => {
  standInGame(t, { settings: { seasons: {}, campaign: { qualities: [] } } });
  const { calls, run: ask } = recorder();
  assert.deepEqual(await ensureSeasons({ run: ask }), { ok: true, status: "done" });
  assert.deepEqual(calls, [["ensureFirstSeason", { id: "newSeason" }]]);
});

test("a season exists but none is in force: the operation is asked for", async t => {
  standInGame(t, { settings: { seasons: { s1: season("Season 1") }, campaign: { qualities: [] } } });
  const { calls, run: ask } = recorder();
  await ensureSeasons({ run: ask });
  assert.equal(calls.length, 1);
});

test("nothing is asked when the world has its season, the switch is off, or another client leads", async t => {
  const { calls, run: ask } = recorder();
  const complete = { seasons: { s1: season("Season 1") }, campaign: { qualities: [], seasonId: "s1" } };
  const empty = { seasons: {}, campaign: { qualities: [] } };
  for (const world of [
    { settings: complete },
    { settings: empty, missionsNext: false },
    { settings: empty, lead: false },
    { settings: empty, isGM: false, lead: false }
  ]) {
    standInGame(t, world);
    assert.equal(await ensureSeasons({ run: ask }), null);
  }
  assert.deepEqual(calls, []);
});

test("the first season is seen to once the world is ready, not before", async t => {
  const hooks = {};
  globalThis.Hooks = { once: (event, fn) => (hooks[event] ??= []).push(fn) };
  t.after(() => delete globalThis.Hooks);
  installSeasonOps();
  assert.deepEqual(Object.keys(hooks), ["spycraft2.ready"]);
  // Switched off: the hook does nothing and does not throw.
  standInGame(t, { missionsNext: false, settings: { seasons: {}, campaign: {} } });
  hooks["spycraft2.ready"][0]();
});
