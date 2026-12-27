/**
 * `importMission` itself (console/campaign/create.mjs): the journal a live import is made as, and what becomes of
 * that journal when the lead GC's `adoptImportedMission` does not put it in play. The operation runs on the real
 * write path (ops-core.mjs) over the stand-in world; only Foundry's document classes and settings are stubbed.
 * `prepareMissionImport` and the operation by themselves are in test-missions-export-import.mjs.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { importMission } from "../module/apps/gc/missions/console/campaign/create.mjs";
import { CAMPAIGN_OPS } from "../module/apps/gc/missions/console/campaign/campaign-ops.mjs";
import { MISSION_EXPORT_FORMAT, MISSION_EXPORT_VERSION } from "../module/apps/gc/missions/export-import.mjs";
import { OP_QUERY, PENDING_WAIT_MS, registerMissionOp } from "../module/apps/gc/missions/ops-core.mjs";
import { defaultMissionRecord, stateFields } from "../module/apps/gc/missions/record.mjs";
import { makeServer } from "./lib/missions-ops-world.mjs";

const clone = value => (value === undefined ? undefined : structuredClone(value));

/** An exported mission in `state`, with a story scene already played and one page. */
const exported = (state = "ended") => ({
  format: MISSION_EXPORT_FORMAT,
  version: MISSION_EXPORT_VERSION,
  name: "Cold Lantern",
  record: {
    ...defaultMissionRecord(),
    name: "Cold Lantern",
    ...stateFields(state),
    scenesPlayed: 2,
    storyScenes: { s1: { id: "s1", kind: "standard", title: "Docks", played: { order: 1, at: 1000 } } }
  },
  sceneState: { storySceneId: "s1", dramatic: false },
  pages: [{ _id: "p1", name: "Briefing", type: "text", text: { content: "<p>Go.</p>", format: 1 } }]
});

/** An operation whose one step always fails: after its retry it stops in `failed` and keeps `pending`. */
const STUCK = {
  writes: ["mission"],
  apply: () => ({ pending: {} }),
  steps: [
    {
      id: "jam",
      async run() {
        throw new Error("The safe is jammed.");
      }
    }
  ]
};

/**
 * A stand-in world with the GCs `users` (the first is the lead), Foundry's globals bound to it for the length of
 * `body`, and one write path per GC. `created` lists what was handed to `JournalEntry.create`.
 */
async function inWorld({ users = ["ana"], mission = {} } = {}, body) {
  const server = makeServer({ mission, users });
  const ops = new Map();
  registerMissionOp("adoptImportedMission", CAMPAIGN_OPS.adoptImportedMission, { into: ops });
  registerMissionOp("touch", { writes: ["mission"], apply: () => ({}) }, { into: ops });
  registerMissionOp("stuck", STUCK, { into: ops });
  const registries = { ops, effects: new Map() };
  const gcs = Object.fromEntries(
    users.filter(id => id !== "cy").map(id => [id, server.client(id, { registries }).ops])
  );
  const created = [],
    folders = [];
  let n = 0;
  const saved = { foundry: globalThis.foundry, game: globalThis.game, CONST: globalThis.CONST };
  globalThis.CONST = { DOCUMENT_OWNERSHIP_LEVELS: { NONE: 0 }, JOURNAL_ENTRY_PAGE_FORMATS: { HTML: 1 } };
  globalThis.game = {
    folders,
    actors: [],
    journal: { get: id => clone(server.journals.get(id)) ?? null },
    settings: { get: (scope, key) => (scope === "spycraft2" ? clone(server.settings[key]) : undefined) }
  };
  globalThis.foundry = {
    ...(saved.foundry ?? {}),
    utils: { ...(saved.foundry?.utils ?? {}), randomID: () => `id${(n += 1)}` },
    documents: {
      Folder: {
        implementation: {
          create: async data => {
            const folder = { id: `f${folders.length + 1}`, contents: [], ...data };
            folders.push(folder);
            return folder;
          }
        }
      },
      JournalEntry: {
        implementation: {
          create: async (data, options) => {
            created.push({ data: clone(data), options });
            const id = data._id;
            server.journals.set(id, {
              id,
              name: data.name,
              folderId: data.folder,
              record: clone(data.flags.spycraft2.mission)
            });
            return { id, name: data.name, delete: async () => server.journals.delete(id) };
          }
        }
      }
    }
  };
  try {
    return await body({ server, gcs, created, world: { missions: [] } });
  } finally {
    globalThis.foundry = saved.foundry;
    globalThis.game = saved.game;
    globalThis.CONST = saved.CONST;
  }
}

/** The import's outcome without a throw: `{ journal }` or `{ error }`. */
const outcome = promise =>
  promise.then(
    journal => ({ journal }),
    error => ({ error })
  );

test("a live import is made as Planned, then put in play by the lead GC", async () => {
  await inWorld({}, async ({ server, gcs, created, world }) => {
    const journal = await importMission(exported("ended"), world, { ops: gcs.ana });
    assert.equal(created.length, 1);
    assert.equal(created[0].data.flags.spycraft2.mission.state, "planned");
    assert.deepEqual(created[0].options, { keepId: true, keepEmbeddedIds: true, spycraft2: { keepRecord: true } });
    assert.equal(server.settings.mission.missionId, journal.id);
    assert.equal(server.settings.mission.state, "ended");
    assert.equal(server.settings.mission.scenesPlayed, 2);
    assert.equal(server.settings.mission.pending, null);
    assert.equal(server.settings.sceneState.storySceneId, "s1");
    assert.deepEqual([...server.journals.keys()], [journal.id]);
  });
});

test("an import of a Planned mission runs no operation and keeps its journal", async () => {
  await inWorld({}, async ({ server, created, world }) => {
    const ops = {
      missionOp: async () => assert.fail("a Planned import is not adopted")
    };
    const journal = await importMission(exported("planned"), world, { ops });
    assert.equal(created[0].data.flags.spycraft2.mission.state, "planned");
    assert.deepEqual([...server.journals.keys()], [journal.id]);
    assert.equal(server.settings.mission.missionId ?? null, null);
  });
});

test("an import turned away as busy leaves no journal, and a second try leaves one mission", async () => {
  // Another GC's console (cy) holds an unfinished step and keeps its lease; ben imports through the lead, ana.
  const held = { op: "touch", journalId: null, by: "cy", run: "r-cy", at: 5000, step: 0, then: [], failed: null };
  await inWorld({ users: ["ana", "ben", "cy"], mission: { pending: held } }, async ({ server, gcs, world }) => {
    const renew = () => {
      if (!server.settings.mission.pending) return;
      server.settings.mission.pending.at = server.time;
      server.timers.push({ fn: renew, at: server.time + 3000 });
    };
    renew();
    const importing = outcome(importMission(exported("ended"), world, { ops: gcs.ben }));
    await server.advance(PENDING_WAIT_MS + 5000);
    const { error } = await importing;
    assert.equal(error?.name, "Refusal");
    assert.match(error.message, /still finishing a mission step/);
    assert.equal(server.settings.mission.pending.run, "r-cy", "the other console's step is untouched");
    assert.equal(server.journals.size, 0, "no Planned copy holding the old results is left behind");

    // cy's console finishes; the same file is imported again.
    server.settings.mission.pending = null;
    const { journal } = await outcome(importMission(exported("ended"), world, { ops: gcs.ben }));
    assert.deepEqual([...server.journals.keys()], [journal.id]);
    assert.equal(server.settings.mission.missionId, journal.id);
  });
});

test("an import behind an earlier step that fails again leaves no journal", async () => {
  await inWorld({}, async ({ server, gcs, world }) => {
    const stuck = await gcs.ana.missionOp("stuck", {});
    assert.equal(stuck.status, "failed");
    const { error } = await outcome(importMission(exported("active"), world, { ops: gcs.ana }));
    assert.equal(error?.name, "Refusal");
    assert.match(error.message, /safe is jammed/);
    assert.equal(server.settings.mission.pending.op, "stuck");
    assert.equal(server.journals.size, 0);
  });
});

test("an import whose own step fails keeps its journal for the repair", async () => {
  await inWorld({}, async ({ server, gcs, world }) => {
    const write = server.write;
    server.write = (kind, detail) => {
      if (kind === "setting" && detail.key === "usagePeriods") throw new Error("The period was not saved.");
      return write(kind, detail);
    };
    const { error } = await outcome(importMission(exported("ended"), world, { ops: gcs.ana }));
    assert.match(error.message, /period was not saved/);
    const pending = server.settings.mission.pending;
    assert.equal(pending.op, "adoptImportedMission");
    assert.ok(server.journals.has(pending.journalId), "the operation began: its journal waits for the repair");
    assert.equal(server.journals.size, 1);

    // The repair finishes the adoption on the journal that was kept.
    server.write = write;
    const report = await gcs.ana.reconcileMissions();
    assert.equal(report.repaired, "adoptImportedMission");
    assert.equal(server.settings.mission.missionId, pending.journalId);
    assert.equal(server.settings.mission.state, "ended");
  });
});

test("an import the lead GC never received leaves no journal; one it may have received keeps it", async () => {
  await inWorld({ users: ["ana", "ben"] }, async ({ server, gcs, world }) => {
    // ben has heard from ana's console before, so its "never seen" can be trusted.
    assert.equal((await gcs.ben.missionOp("touch", {})).ok, true);
    server.lostQueries = (name, payload) => name === OP_QUERY && payload.poll !== true;
    const lost = await outcome(importMission(exported("ended"), world, { ops: gcs.ben }));
    assert.match(lost.error.message, /did not answer/);
    assert.equal(server.journals.size, 0);

    // No answer at all: the request may still reach the lead, which would then adopt the journal.
    server.lostQueries = null;
    server.unanswered.add("ana");
    const silent = await outcome(importMission(exported("ended"), world, { ops: gcs.ben }));
    assert.match(silent.error.message, /did not answer/);
    assert.equal(server.journals.size, 1);
  });
});

test("the journal goes for every answer that says the adoption never began, and stays for the others", async () => {
  const gone = [
    { status: "refused" },
    { status: "busy" },
    { status: "moved" },
    { status: "pending" },
    { status: "failed" },
    { status: "noAnswer" },
    { status: "noAnswer", uncertain: false }
  ];
  const kept = [
    { status: "noAnswer", uncertain: true },
    { status: "leadLeft", uncertain: true },
    { status: "lost" },
    { status: "takenOver" }
  ];
  for (const answer of [...gone, ...kept]) {
    const label = JSON.stringify(answer);
    await inWorld({}, async ({ server, world }) => {
      const ops = { missionOp: async () => ({ ok: false, message: "Try again.", ...answer }) };
      const { error } = await outcome(importMission(exported("ended"), world, { ops }));
      assert.equal(error?.name, "Refusal", label);
      assert.equal(error.message, "Try again.", label);
      assert.equal(server.journals.size, gone.includes(answer) ? 0 : 1, label);
    });
  }
  // Whatever the answer says, a journal the setting already names is not deleted.
  for (const begun of [id => ({ missionId: id, pending: null }), id => ({ pending: { journalId: id } })]) {
    for (const answer of gone) {
      await inWorld({}, async ({ server, world }) => {
        const ops = {
          async missionOp(name, { journalId }) {
            server.settings.mission = begun(journalId);
            return { ok: false, message: "Try again.", ...answer };
          }
        };
        await outcome(importMission(exported("ended"), world, { ops }));
        assert.equal(server.journals.size, 1, JSON.stringify(answer));
      });
    }
  }
});

test("an answer without words gets the import's own, and an operation that throws leaves no journal", async () => {
  await inWorld({}, async ({ server, world }) => {
    const wordless = { missionOp: async () => ({ ok: false, status: "busy", message: "" }) };
    const { error } = await outcome(importMission(exported("ended"), world, { ops: wordless }));
    assert.match(error.message, /could not be put in play/);
    assert.equal(server.journals.size, 0);

    const broken = {
      async missionOp() {
        throw new TypeError("broken");
      }
    };
    const thrown = await outcome(importMission(exported("ended"), world, { ops: broken }));
    assert.equal(thrown.error.message, "broken");
    assert.equal(server.journals.size, 0);
  });
});

test("a live file without its state arrives Planned while another mission is in play, which is untouched", async () => {
  const playing = { ...defaultMissionRecord(), name: "Glass", ...stateFields("active"), missionId: "j-now", rev: 3 };
  await inWorld({ mission: { ...playing, pending: null } }, async ({ server, created, world }) => {
    const ops = { missionOp: async () => assert.fail("nothing is put in play") };
    const before = clone(server.settings);
    const refused = await outcome(importMission(exported("active"), world, { ops }));
    assert.match(refused.error.message, /already in play.*without its state/);
    assert.equal(created.length, 0);

    const journal = await importMission(exported("active"), world, { ops, includeState: false });
    const { record } = server.journals.get(journal.id);
    assert.deepEqual([record.state, record.scenesPlayed, record.storyScenes.s1.played], ["planned", 0, null]);
    assert.equal(created[0].data.pages.length, 1);
    assert.deepEqual(server.settings, before);
  });
});
