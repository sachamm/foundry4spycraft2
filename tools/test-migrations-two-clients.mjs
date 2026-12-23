import test from "node:test";
import assert from "node:assert/strict";
import { SCHEMA_VERSION, runWorldMigrations } from "../module/migrations/index.mjs";
import { migrateMissions } from "../module/apps/gc/missions/migrate-world.mjs";
import { PERIOD_ITEMS } from "../module/data/gear-year-index.mjs";
import { hop, twoClientWorld } from "./lib/two-gc-clients.mjs";
import { CLAIM_STALE_MS, claimedElsewhere, createOnce, stableId } from "../module/migrations/exclusive.mjs";

// Two GC clients that both start the world migration (#636). The model is tools/lib/two-gc-clients.mjs.

const GEAR = PERIOD_ITEMS.filter(entry => entry.pack === "spycraft2.gear");

/**
 * A world last saved at schema 5 that every creating step has work in: it keeps its own copies of the gear
 * compendium (version 6 adds the period entries), a token holds an agent whose character was deleted (version 7
 * rebuilds it) and the settings hold a mission in play and a draft (version 10 makes their journals).
 */
const oldWorld = (options = {}) =>
  twoClientWorld({
    settings: {
      "spycraft2.schemaVersion": 5,
      "spycraft2.mission": { name: "Cold Lantern", active: true, recordId: "run1", caliber: 2, objectives: [] },
      "spycraft2.missionDrafts": { d1: { name: "Paper Moon", savedAt: 1, plan: { caliber: 3 } } },
      "spycraft2.campaign": { qualities: [] }
    },
    items: [
      {
        _id: "worldBinoculars1",
        name: "Binoculars",
        type: "gear",
        folder: null,
        system: { year: "1900s" },
        _stats: { compendiumSource: "Compendium.spycraft2.gear.Item.someOtherEntry00" }
      }
    ],
    tokens: [
      {
        id: "tokenOfArthur001",
        name: "Arthur",
        actorId: "deletedCharacter",
        delta: {
          _id: "delta00000000001",
          name: "Arthur Smithwick",
          type: null,
          img: "arthur.webp",
          system: { codename: "Cognac", progression: [{ classId: "explorer" }] },
          items: [{ _id: "classExplorer001", name: "Explorer", type: "class", system: {} }],
          effects: [],
          ownership: { default: 0 },
          flags: {}
        }
      }
    ],
    ...options
  });

const migrate = client => client.run(() => runWorldMigrations({ missions: migrateMissions, wait: hop }));

/** Console errors and warnings while `work` runs, so a test can require that a clean run logs none. */
async function quietly(work) {
  const original = [console.error, console.warn];
  const logged = [];
  console.error = console.warn = (...args) => logged.push(args.map(String).join(" "));
  try {
    return { result: await work(), logged };
  } finally {
    [console.error, console.warn] = original;
  }
}

/** What the world must hold after the migration, however many clients ran it. */
function assertMigratedOnce(world) {
  const names = type => [...world.db[type].values()].map(doc => doc.name).sort();
  assert.deepEqual(names("Item"), ["Binoculars", ...GEAR.map(entry => entry.name)].sort(), "world items");
  assert.deepEqual(names("Actor"), ["Arthur Smithwick"], "characters rebuilt from tokens");
  assert.deepEqual(names("Folder"), ["Missions"], "journal folders");
  assert.deepEqual(names("JournalEntry"), ["Cold Lantern", "Paper Moon"], "mission journals");
  for (const journal of world.db.JournalEntry.values())
    assert.equal(journal.pages.filter(page => page.type === "mission").length, 1, `${journal.name}: one summary`);
  const [arthur] = world.db.Actor.values();
  assert.equal(world.scene.tokens[0].actorId, arthur.id);
  assert.equal(world.scene.tokens[0].actorLink, true);
  const inPlay = [...world.db.JournalEntry.values()].find(journal => journal.name === "Cold Lantern");
  assert.equal(world.setting("spycraft2.mission").missionId, inPlay.id);
  // The setting mirrors the journal's record: the same story scenes, and the one being played is one of them.
  assert.deepEqual(
    Object.keys(world.setting("spycraft2.mission").storyScenes).sort(),
    Object.keys(inPlay.flags.spycraft2.mission.storyScenes).sort()
  );
  assert.ok(
    Object.hasOwn(inPlay.flags.spycraft2.mission.storyScenes, world.setting("spycraft2.sceneState").storySceneId)
  );
  assert.equal(world.setting("spycraft2.missionsMigration"), "done");
  assert.equal(world.setting("spycraft2.schemaVersion"), SCHEMA_VERSION);
}

test("one client alone migrates the world: every creating step makes its documents once", async () => {
  const world = oldWorld();
  const { result, logged } = await quietly(() => migrate(world.a));
  assert.equal(result.failed, 0);
  assert.deepEqual(logged, []);
  assertMigratedOnce(world);
  assert.deepEqual(world.setting("spycraft2.migrationRun"), {}, "the claim is given up");
});

test("two clients that start together leave one copy of everything, and one of them does the work", async () => {
  const world = oldWorld();
  const { result, logged } = await quietly(() => Promise.all([migrate(world.a), migrate(world.b)]));
  assert.deepEqual(logged, []);
  assertMigratedOnce(world);
  // Every document was made by one client; the other stood back.
  assert.equal(new Set(world.admitted.map(made => made.by)).size, 1);
  assert.equal(result.filter(report => report && !report.yielded).length, 1);
  assert.ok(result.every(report => !report?.failed));
  assert.deepEqual(world.setting("spycraft2.migrationRun"), {});
});

test("two clients that each believe the run is theirs still leave one copy of everything", async () => {
  // Neither sees the other's claim, so both carry out every step at once. The ids are what holds here.
  const world = oldWorld({ sharedClaims: false });
  const { result, logged } = await quietly(() => Promise.all([migrate(world.a), migrate(world.b)]));
  assert.deepEqual(logged, []);
  assertMigratedOnce(world);
  // A create the server refused counted as done, so neither run failed and neither left the old version behind.
  assert.deepEqual(
    result.map(report => report.failed),
    [0, 0]
  );
  assert.ok([world.a, world.b].every(client => !client.notices.some(([level]) => level !== "info")));
});

test("a stable id is a valid document id, the same for the same parts and different for different ones", () => {
  const id = stableId("rescuedFromToken", "Scene.docks.Token.t1");
  assert.match(id, /^[A-Za-z0-9]{16}$/);
  assert.equal(stableId("rescuedFromToken", "Scene.docks.Token.t1"), id);
  // A token id is unique only within its scene: the same token id on another scene is another character.
  assert.notEqual(stableId("rescuedFromToken", "Scene.roof.Token.t1"), id);
  assert.notEqual(stableId("a", "bc"), stableId("ab", "c"));
});

test("a create refused because the id is taken returns the other client's document; other errors still throw", async () => {
  const there = { id: "x" };
  let arrived = false;
  const find = id => (arrived && id === "x" ? there : null);
  const made = await createOnce(
    "x",
    async () => {
      throw new Error("The _id [x] already exists within the Actor collection");
    },
    find,
    { wait: async () => (arrived = true) }
  );
  assert.equal(made, there);
  await assert.rejects(
    createOnce(
      "y",
      async () => Promise.reject(new Error("offline")),
      () => null
    ),
    /offline/
  );
  // A document already in the collection is not asked for again.
  assert.equal(
    await createOnce(
      "x",
      () => assert.fail("not sent"),
      () => there
    ),
    there
  );
});

test("a claim counts while its client is connected and marks it, and a run's own claim never holds it back", () => {
  const self = { token: "mine", now: 100_000, userActive: id => id === "gcB" };
  assert.equal(claimedElsewhere({ token: "theirs", userId: "gcB", at: 99_000 }, self), true);
  assert.equal(claimedElsewhere({ token: "mine", userId: "gcB", at: 99_000 }, self), false);
  assert.equal(claimedElsewhere({ token: "theirs", userId: "gcC", at: 99_000 }, self), false, "user gone");
  assert.equal(claimedElsewhere({ token: "theirs", userId: "gcB", at: 100_000 - CLAIM_STALE_MS }, self), false);
  assert.equal(claimedElsewhere({ token: "theirs", userId: "gcB", at: 100_000 + CLAIM_STALE_MS }, self), false);
  assert.equal(claimedElsewhere({}, self), false);
});

test("a client that stops being the lead mid-run hands over before its next world step, and the new lead finishes", async () => {
  const world = oldWorld();
  // A is alone at first; B connects, outranks A and reaches `ready` while A is updating documents.
  world.b.lead = "gcA";
  const first = migrate(world.a);
  // B connects once A holds the run and has started making documents.
  while (!world.admitted.length) await hop();
  world.a.lead = world.b.lead = "gcB";
  const [handed, finished] = await Promise.all([first, migrate(world.b)]);
  assert.equal(handed.yielded, true);
  assert.equal(handed.failed, 0);
  assert.ok(finished && !finished.yielded && !finished.failed);
  assertMigratedOnce(world);
});

test("a world already at the current schema is left exactly as it is", async () => {
  const world = twoClientWorld({ settings: { "spycraft2.schemaVersion": SCHEMA_VERSION } });
  const before = [...world.stored];
  assert.deepEqual(await Promise.all([migrate(world.a), migrate(world.b)]), [null, null]);
  assert.deepEqual([...world.stored], before);
  assert.deepEqual(world.admitted, []);
});

test("a document of another kind under a planned id fails the missions step instead of counting as made", async () => {
  const world = oldWorld({ settings: { "spycraft2.schemaVersion": 9, "spycraft2.missionDrafts": {} } });
  // Plan the folder's id the way the lead will, then put an unrelated folder there.
  const id = stableId("missionsMigration", "model-world", "folder", "missionsRoot");
  world.db.Folder.set(id, { id, name: "Handouts", type: "JournalEntry", flags: {}, toObject: () => ({ flags: {} }) });
  const { result } = await quietly(() => migrate(world.a));
  assert.equal(result.failed, 1);
  assert.equal(world.setting("spycraft2.schemaVersion"), 9);
});
