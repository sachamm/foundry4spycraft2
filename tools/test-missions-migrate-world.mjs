import test from "node:test";
import assert from "node:assert/strict";
import { journalIndex, migrateMissions } from "../module/apps/gc/missions/migrate-world.mjs";

// The missions migration carried out on the lead GC (docs/design/gc-console.md 11.3; switch-over #491).

const merge = (target, patch) => {
  for (const [key, value] of Object.entries(patch)) {
    if (value && typeof value === "object" && !Array.isArray(value) && target[key] && typeof target[key] === "object")
      merge(target[key], value);
    else target[key] = structuredClone(value);
  }
  return target;
};

/** A stand-in world: settings, journal folders and entries, the document classes the migration calls. */
function installWorld({
  settings = {},
  folders = [],
  entries = [],
  lead = true,
  failCreate = false,
  cancel = null,
  failSet = null,
  cancelSet = null
} = {}) {
  const stored = { missionsMigration: "", missionsNext: true, ...structuredClone(settings) },
    calls = { creates: [], updates: [], folders: [], pages: [], pageUpdates: [], order: [], sets: [], notices: [] };
  const collection = list =>
    Object.assign(list, { get: id => list.find(item => item.id === id), find: list.find.bind(list) });
  const folderDocs = collection(
    folders.map(folder => ({ ...folder, toObject: () => structuredClone({ flags: folder.flags ?? {} }) }))
  );
  const entryDoc = data => {
    const doc = {
      id: data._id ?? data.id,
      name: data.name,
      flags: structuredClone(data.flags ?? {}),
      ownership: structuredClone(data.ownership ?? { default: 0 }),
      createdTime: data.createdTime ?? 0,
      pages: (data.pages ?? []).map(page => ({ ...page, toObject: () => ({ ownership: page.ownership }) })),
      get folder() {
        return folderDocs.get(data.folder ?? null) ?? null;
      },
      toObject() {
        return structuredClone({
          flags: doc.flags,
          ownership: doc.ownership,
          _stats: { createdTime: doc.createdTime }
        });
      },
      async update(change) {
        merge(doc, change);
      },
      async createEmbeddedDocuments(type, pages, options) {
        calls.pages.push({ journal: doc.id, pages, options });
        doc.pages.push(
          ...pages.map(page => ({ ...page, id: page._id, toObject: () => ({ ownership: page.ownership }) }))
        );
      },
      async deleteEmbeddedDocuments() {},
      async updateEmbeddedDocuments(type, changes, options) {
        calls.order.push(["pages", doc.id]);
        calls.pageUpdates.push({ journal: doc.id, changes, options });
        if (world.cancel === "pages") return;
        for (const { _id, ...change } of changes)
          merge(
            doc.pages.find(page => page.id === _id),
            change
          );
      }
    };
    return doc;
  };
  const world = { failSet, cancelSet, cancel };
  const journal = collection(entries.map(entryDoc));
  globalThis.game = {
    user: { isGM: true },
    users: Object.assign(
      [
        { id: "gm", isGM: true },
        { id: "pl", isGM: false }
      ],
      { activeGM: { isSelf: lead } }
    ),
    folders: folderDocs,
    journal,
    settings: {
      get: (scope, key) => structuredClone(stored[key]),
      set: async (scope, key, value) => {
        if (key === world.failSet) throw new Error("the setting was refused");
        if (key === world.cancelSet) return;
        calls.sets.push([key, value]);
        stored[key] = structuredClone(value);
      }
    },
    time: { worldTime: 0 }
  };
  const Folder = {
    implementation: {
      createDocuments: async (data, options) => {
        calls.folders.push({ data, options });
        for (const folder of data)
          if (cancel !== "folder")
            folderDocs.push({
              ...folder,
              id: folder._id,
              folder: null,
              toObject: () => ({ flags: folder.flags })
            });
      }
    }
  };
  const JournalEntry = {
    implementation: {
      createDocuments: async (data, options) => {
        if (failCreate) throw new Error("the server refused");
        calls.creates.push({ data, options });
        // A module's preCreate hook that returns false drops the document without an error.
        for (const entry of data) if (cancel !== "create") journal.push(entryDoc(entry));
      },
      updateDocuments: async (data, options) => {
        calls.updates.push({ data, options });
        calls.order.push(["journals", ...data.map(entry => entry._id)]);
        for (const { _id, ...change } of data) if (cancel !== "update") merge(journal.get(_id), change);
      }
    }
  };
  globalThis.foundry = {
    utils: { randomID: () => `id${(calls.serial = (calls.serial ?? 0) + 1)}` },
    documents: { Folder, JournalEntry }
  };
  globalThis.ui = {
    notifications: {
      info: text => calls.notices.push(["info", text]),
      warn: text => calls.notices.push(["warn", text]),
      error: text => calls.notices.push(["error", text])
    }
  };
  return { stored, calls, journal, world };
}

const recordsFolder = { id: "rec", name: "Mission records", type: "JournalEntry", folder: null };

test("the journal index reads folders and entries in the shape the plan takes", () => {
  installWorld({
    folders: [recordsFolder, { id: "act", name: "Agents", type: "Actor" }],
    entries: [
      {
        _id: "old",
        name: "Night Ferry",
        folder: "rec",
        createdTime: 5,
        pages: [{ id: "p1", name: "Notes", type: "text", ownership: { default: -1 } }]
      }
    ]
  });
  const index = journalIndex();
  assert.deepEqual(index.folders, [
    { id: "rec", name: "Mission records", type: "JournalEntry", folder: null, flags: {} }
  ]);
  assert.deepEqual(index.entries, [
    {
      id: "old",
      name: "Night Ferry",
      folder: "rec",
      flags: {},
      createdTime: 5,
      ownership: { default: 0 },
      pages: [{ id: "p1", name: "Notes", type: "text", ownership: { default: -1 } }]
    }
  ]);
});

test("the lead moves the mission in play, a draft and an old filed record, then finds nothing left to do", async () => {
  const { stored, calls, journal } = installWorld({
    settings: {
      mission: { name: "Cold Lantern", active: true, recordId: "run1", caliber: 2, objectives: [] },
      missionDrafts: { d1: { name: "Paper Moon", savedAt: 1, plan: { caliber: 3 } } },
      campaign: { qualities: [] },
      seasons: {},
      sceneState: {}
    },
    folders: [recordsFolder],
    entries: [{ _id: "old", name: "Night Ferry", folder: "rec", createdTime: 5 }]
  });
  const counts = await migrateMissions();
  assert.deepEqual(counts, { inPlay: 1, planned: 0, drafts: 1, filed: 1 });
  // The Missions folder first, then the journals made with their ids and records kept, then the old record.
  assert.equal(calls.folders[0].data[0].flags.spycraft2.missionsRoot, true);
  assert.deepEqual(calls.folders[0].options, { keepId: true });
  // Marked as the system's own, so the summary and ownership hooks leave them to step 7 (inherit "entry").
  for (const { options } of calls.creates)
    assert.deepEqual(options, { keepId: true, spycraft2: { keepRecord: true, ensure: true } });
  // One journal a request, so a journal another GC client made first refuses only itself (#636).
  const created = calls.creates.flatMap(({ data }) => data);
  assert.ok(calls.creates.every(({ data }) => data.length === 1));
  assert.deepEqual(calls.updates[0].options, { spycraft2: { ensure: true } });
  assert.deepEqual(
    created.map(entry => entry.name),
    ["Cold Lantern", "Paper Moon"]
  );
  assert.equal(journal.get("old").flags.spycraft2.mission.state, "filed");
  assert.equal(stored.mission.missionId, created[0]._id);
  assert.equal(stored.mission.recordId, "run1");
  assert.equal(stored.campaign.seasonId, "s1");
  assert.deepEqual(stored.missionsMigration, "done");
  assert.deepEqual(
    calls.sets.filter(([key]) => key === "missionsMigration").map(([, value]) => value),
    ["running", "done"]
  );
  // Each made or filed journal gets its Mission summary after the ownership step.
  assert.deepEqual(
    calls.pages.map(({ journal: id, pages }) => [id, pages.map(page => page.type)]),
    ["old", ...created.map(entry => entry._id)].map(id => [id, ["mission"]])
  );
  assert.match(calls.notices.at(-1)[1], /Campaign view/);
  // A second run (the next load, or another lead) makes nothing.
  const made = calls.creates.length;
  assert.equal(await migrateMissions(), null);
  assert.equal(calls.creates.length, made);
});

test("a failed write marks the migration failed and throws, so it runs again at the next load", async () => {
  const { stored, calls } = installWorld({
    settings: { mission: { name: "Cold Lantern", active: true }, campaign: { qualities: [] }, seasons: {} },
    failCreate: true
  });
  await assert.rejects(migrateMissions(), /refused/);
  assert.equal(stored.missionsMigration, "failed");
  assert.equal(calls.notices.at(-1)[0], "error");
});

test("only the lead GC migrates", async () => {
  const { calls } = installWorld({ settings: { mission: { name: "Cold Lantern", active: true } }, lead: false });
  assert.equal(await migrateMissions(), null);
  assert.deepEqual(calls.sets, []);
});

for (const cancel of ["folder", "create", "update"])
  test(`a ${cancel} that a module cancels fails the run before the settings change`, async () => {
    const { stored, calls } = installWorld({
      settings: {
        mission: { name: "Cold Lantern", active: true, recordId: "run1" },
        campaign: { qualities: [] },
        seasons: {}
      },
      folders: [recordsFolder],
      entries: [{ _id: "old", name: "Night Ferry", folder: "rec", createdTime: 5 }],
      cancel
    });
    await assert.rejects(migrateMissions(), /not written/);
    assert.equal(stored.missionsMigration, "failed");
    // The mission in play is still where it was, so the next load plans it again.
    assert.equal(stored.mission.missionId, undefined);
    assert.equal(stored.mission.name, "Cold Lantern");
    assert.deepEqual(
      calls.sets.map(([key]) => key),
      ["missionsMigration", "missionsMigration"]
    );
  });

test("pages players read through an old record keep their readers, before the record goes on the journal", async () => {
  const { calls, journal } = installWorld({
    settings: { campaign: { qualities: [] }, seasons: {} },
    folders: [recordsFolder],
    entries: [
      {
        _id: "old",
        name: "Night Ferry",
        folder: "rec",
        createdTime: 5,
        ownership: { default: 2 },
        pages: [{ id: "p1", name: "Debrief", type: "text", ownership: { default: -1 } }]
      }
    ]
  });
  await migrateMissions();
  // The page takes the journal's Observer level as its own, and that is written before the journal's record.
  assert.equal(journal.get("old").pages.find(page => page.id === "p1").ownership.default, 2);
  assert.deepEqual(calls.order.slice(0, 2), [
    ["pages", "old"],
    ["journals", "old"]
  ]);
  assert.deepEqual(calls.pageUpdates[0].options, { spycraft2: { ensure: true } });
});

test("journals an earlier failed run wrote get their summary when the run is repeated", async () => {
  const { stored, calls, world } = installWorld({
    settings: { mission: { name: "Cold Lantern", active: true, recordId: "run1" }, campaign: { qualities: [] } },
    failSet: "campaign"
  });
  await assert.rejects(migrateMissions(), /setting was refused/);
  assert.equal(stored.missionsMigration, "failed");
  const made = calls.creates[0].data[0]._id;
  assert.deepEqual(calls.pages, []);
  world.failSet = null;
  await migrateMissions();
  // The second run makes no journal again, and the one the first run made gets its summary.
  assert.equal(calls.creates.length, 1);
  assert.deepEqual(
    calls.pages.map(({ journal: id }) => id),
    [made]
  );
  assert.equal(stored.missionsMigration, "done");
});

test("a cancelled page ownership update fails the run before the old record becomes a mission", async () => {
  const { stored, calls, journal } = installWorld({
    settings: { campaign: { qualities: [] }, seasons: {} },
    folders: [recordsFolder],
    entries: [
      {
        _id: "old",
        name: "Night Ferry",
        folder: "rec",
        createdTime: 5,
        ownership: { default: 2 },
        pages: [{ id: "p1", name: "Debrief", type: "text", ownership: { default: -1 } }]
      }
    ],
    cancel: "pages"
  });
  await assert.rejects(migrateMissions(), /page ownership not written: old/);
  // The journal is no mission yet, so nothing can hide the inheriting page; the next load tries again.
  assert.equal(journal.get("old").flags.spycraft2, undefined);
  assert.deepEqual(calls.updates, []);
  assert.equal(stored.missionsMigration, "failed");
});

test("a setting change a module cancels fails the run, so the mission in play is handed over at the next load", async () => {
  const { stored } = installWorld({
    settings: { mission: { name: "Cold Lantern", active: true, recordId: "run1" }, campaign: { qualities: [] } },
    cancelSet: "mission"
  });
  await assert.rejects(migrateMissions(), /settings not written: mission/);
  assert.equal(stored.mission.missionId, undefined);
  assert.equal(stored.missionsMigration, "failed");
});

test("a world that stored the former switch as off has it stored as on before anything moves", async () => {
  const { stored, calls } = installWorld({
    settings: { missionsNext: false, mission: { name: "Paper Moon", caliber: 3 }, campaign: { qualities: [] } }
  });
  await migrateMissions();
  assert.equal(stored.missionsNext, true);
  assert.deepEqual(calls.sets[0], ["missionsNext", true]);
  assert.equal(calls.pages.length, 1);
});

test("a cancelled status write fails the run, so the schema version stays and the next load runs it again", async () => {
  installWorld({
    settings: { mission: { name: "Cold Lantern", active: true, recordId: "run1" }, campaign: { qualities: [] } },
    cancelSet: "missionsMigration"
  });
  await assert.rejects(migrateMissions(), /settings not written: missionsMigration/);
});

test("a failure before anything moves still marks the migration failed", async () => {
  const { stored, calls } = installWorld({
    settings: { missionsNext: false, mission: { name: "Paper Moon" } },
    cancelSet: "missionsNext"
  });
  await assert.rejects(migrateMissions(), /settings not written: missionsNext/);
  assert.equal(stored.missionsMigration, "failed");
  assert.deepEqual(calls.creates, []);
  assert.equal(calls.notices.at(-1)[0], "error");
});
