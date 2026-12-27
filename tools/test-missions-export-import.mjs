import test from "node:test";
import assert from "node:assert/strict";
import {
  MISSION_EXPORT_FORMAT,
  MISSION_EXPORT_VERSION,
  buildMissionExport,
  missionExportFilename,
  missionFileSummary,
  prepareMissionImport
} from "../module/apps/gc/missions/export-import.mjs";
import { CAMPAIGN_OPS } from "../module/apps/gc/missions/console/campaign/campaign-ops.mjs";
import { registerMissionOp } from "../module/apps/gc/missions/ops-core.mjs";
import {
  defaultMissionRecord,
  defaultStoryScene,
  missionRecordProblems,
  stateFields
} from "../module/apps/gc/missions/record.mjs";
import { askExportState, askImportState } from "../module/apps/gc/missions/console/campaign/mission-file-dialog.mjs";
import { makeServer } from "./lib/missions-ops-world.mjs";

test("missionExportFilename produces clean slugged filenames", () => {
  assert.equal(missionExportFilename("Cold Lantern"), "cold-lantern-mission.json");
  assert.equal(missionExportFilename("  Op: #42 / Glass Wake! "), "op-42-glass-wake-mission.json");
  assert.equal(missionExportFilename(""), "mission-mission.json");
});

test("buildMissionExport and prepareMissionImport round-trip full mission state and pages", () => {
  const journal = {
    id: "j1",
    name: "Cold Lantern",
    flags: {
      spycraft2: {
        mission: {
          schema: 2,
          name: "Cold Lantern",
          code: "CL",
          order: 1,
          state: "planned",
          caliber: 3,
          storyScenes: {
            intel: {
              id: "intel",
              kind: "intel",
              title: "Intel Phase",
              notesPageId: "p-brief",
              handouts: ["JournalEntry.j1.JournalEntryPage.p-docks"]
            },
            s1: { id: "s1", kind: "standard", title: "Docks", played: { order: 1, at: 1000 }, notesPageId: "p-docks" }
          },
          objectives: [{ key: "o1", name: "Steal ledger", grade: 3, done: true }],
          infractions: [{ id: "inf1", reason: "Spotted by guard" }]
        }
      }
    },
    pages: [
      { _id: "sc2MissionSummry", name: "Mission summary", type: "mission" },
      {
        _id: "p-brief",
        name: "Briefing",
        type: "text",
        text: { content: "<p>See @UUID[JournalEntry.j1.JournalEntryPage.p-docks].</p>", format: 1 }
      },
      { _id: "p-docks", name: "Docks notes", type: "text", text: { content: "<p>Foggy pier.</p>", format: 1 } }
    ]
  };
  const liveActive = {
    ...journal.flags.spycraft2.mission,
    state: "active",
    active: true,
    scenesPlayed: 2,
    pending: null,
    rev: 9
  };
  const exported = buildMissionExport(journal, {
    activeRecord: liveActive,
    sceneState: { storySceneId: "s1", dramatic: true }
  });
  assert.equal(exported.format, MISSION_EXPORT_FORMAT);
  assert.equal(exported.version, MISSION_EXPORT_VERSION);
  assert.equal(exported.sourceJournalId, "j1");
  assert.equal(exported.record.state, "active");
  assert.equal(exported.record.scenesPlayed, 2);
  assert.equal(exported.record.pending, undefined);
  assert.equal(exported.record.rev, undefined);
  assert.deepEqual(exported.sceneState, { storySceneId: "s1", dramatic: true, dcBoosts: 0, source: null });
  assert.equal(exported.pages.length, 2);
  assert.ok(!exported.pages.some(p => p.type === "mission"));

  let seq = 0;
  const imported = prepareMissionImport(JSON.stringify(exported), {
    missions: [{ id: "existing", name: "Existing", record: { code: "CL", order: 4 } }],
    newId: () => `fresh-${++seq}`,
    noneOwnership: 0
  });
  assert.equal(imported.journalId, "fresh-1");
  assert.equal(imported.name, "Cold Lantern");
  assert.equal(imported.record.state, "active");
  assert.equal(imported.record.active, true);
  assert.equal(imported.record.ended, false);
  assert.equal(imported.record.pending, undefined);
  assert.equal(imported.record.rev, undefined);
  assert.equal(imported.record.scenesPlayed, 2);
  assert.equal(imported.record.infractions.length, 1);
  assert.notEqual(imported.record.code, "CL");
  assert.equal(imported.record.order, 5);
  assert.deepEqual(imported.sceneState, { storySceneId: "s1", dramatic: true, dcBoosts: 0, source: null });
  assert.equal(imported.pages.length, 2);
  assert.equal(imported.pages[0]._id, "fresh-2");
  assert.equal(imported.pages[1]._id, "fresh-3");
  assert.equal(imported.record.storyScenes.intel.notesPageId, "fresh-2");
  assert.equal(imported.record.storyScenes.s1.notesPageId, "fresh-3");
  assert.deepEqual(imported.record.storyScenes.intel.handouts, ["JournalEntry.fresh-1.JournalEntryPage.fresh-3"]);
  assert.match(imported.pages[0].text.content, /JournalEntry\.fresh-1\.JournalEntryPage\.fresh-3/);
});

test("prepareMissionImport preserves filed state flags and clears dangling notesPageId", () => {
  const filed = prepareMissionImport(
    {
      format: MISSION_EXPORT_FORMAT,
      version: MISSION_EXPORT_VERSION,
      name: "Filed Op",
      record: {
        schema: 7,
        name: "Filed Op",
        state: "filed",
        storyScenes: { s1: { id: "s1", kind: "standard", title: "Pier", notesPageId: "missing-page" } }
      },
      pages: []
    },
    { missions: [], newId: () => "id1", noneOwnership: 0 }
  );
  assert.equal(filed.record.state, "filed");
  assert.equal(filed.record.active, false);
  assert.equal(filed.record.ended, false);
  assert.equal(filed.record.storyScenes.s1.notesPageId, null);
});

test("prepareMissionImport refuses invalid JSON, wrong version, array record, or invalid page type", () => {
  assert.throws(() => prepareMissionImport("{not json"), /not valid JSON/i);
  assert.throws(() => prepareMissionImport({ format: "other" }), /not an exported Spycraft/i);
  assert.throws(
    () => prepareMissionImport({ format: MISSION_EXPORT_FORMAT, version: 99, record: {} }),
    /unsupported file version/i
  );
  assert.throws(() => prepareMissionImport({ format: MISSION_EXPORT_FORMAT, version: 1 }), /missing its mission data/i);
  assert.throws(
    () => prepareMissionImport({ format: MISSION_EXPORT_FORMAT, version: 1, record: [] }),
    /missing its mission data/i
  );
  assert.throws(
    () =>
      prepareMissionImport({
        format: MISSION_EXPORT_FORMAT,
        version: 1,
        record: { name: "Bad Page" },
        pages: [{ name: "X", type: "bogus" }]
      }),
    /unsupported page type/i
  );
  assert.throws(
    () =>
      prepareMissionImport({
        format: MISSION_EXPORT_FORMAT,
        version: 1,
        record: { name: "Bad Pages" },
        pages: "not-an-array"
      }),
    /pages list is not valid/i
  );
  assert.throws(
    () =>
      prepareMissionImport({
        format: MISSION_EXPORT_FORMAT,
        version: 1,
        record: { name: "Bad Entry" },
        pages: [null]
      }),
    /invalid page entry/i
  );
  assert.throws(
    () =>
      prepareMissionImport({
        format: MISSION_EXPORT_FORMAT,
        version: 1,
        record: { name: "Dup IDs" },
        pages: [
          { _id: "p1", name: "A", type: "text" },
          { _id: "p1", name: "B", type: "text" }
        ]
      }),
    /duplicate page IDs/i
  );
  assert.throws(
    () =>
      prepareMissionImport({
        format: MISSION_EXPORT_FORMAT,
        version: 1,
        record: { name: "Unknown State", state: "archived" }
      }),
    /unknown state/i
  );
  assert.throws(
    () =>
      prepareMissionImport({
        format: MISSION_EXPORT_FORMAT,
        version: 1,
        record: { name: "Bad Dramatic" },
        sceneState: { storySceneId: null, dramatic: "false" }
      }),
    /scene state is not valid/i
  );
  assert.throws(
    () =>
      prepareMissionImport({
        format: MISSION_EXPORT_FORMAT,
        version: 1,
        record: { name: "Bad Page Text" },
        pages: [{ _id: "p1", name: "Briefing", type: "text", text: "Briefing" }]
      }),
    /malformed page data/i
  );
});

test("export/import rewrites markdown, relative page links, and journal self-links", () => {
  const journal = {
    id: "j9",
    name: "Links Op",
    flags: {
      spycraft2: {
        mission: {
          schema: 7,
          name: "Links Op",
          state: "planned",
          storyScenes: { s1: { id: "s1", kind: "standard", title: "Scene 1", notesPageId: "p1" } }
        }
      }
    },
    pages: [
      {
        _id: "p1",
        name: "Briefing",
        type: "text",
        text: {
          content:
            "<p>@UUID[.JournalEntryPage.p2], @UUID[.p2], @UUID[.p2#intro], @UUID[JournalEntry.j9], @UUID[JournalEntry.j9.JournalEntryPage.sc2MissionSummry], and @UUID[Compendium.pkg.pack.JournalEntry.j9]</p>",
          markdown: "See @UUID[.JournalEntryPage.p2], @UUID[.p2#intro] and @UUID[JournalEntry.j9]",
          format: 2
        }
      },
      { _id: "p2", name: "Handout", type: "text", text: { content: "<p>Info</p>", format: 1 } }
    ]
  };
  let seq = 0;
  const imported = prepareMissionImport(buildMissionExport(journal), {
    missions: [],
    newId: () => `id-${++seq}`,
    noneOwnership: 0
  });
  assert.match(imported.pages[0].text.content, /@UUID\[\.JournalEntryPage\.id-3\]/);
  assert.match(imported.pages[0].text.content, /@UUID\[\.id-3\]/);
  assert.match(imported.pages[0].text.content, /@UUID\[\.id-3#intro\]/);
  assert.match(imported.pages[0].text.content, /@UUID\[JournalEntry\.id-1\]/);
  assert.match(imported.pages[0].text.content, /@UUID\[JournalEntry\.id-1\.JournalEntryPage\.sc2MissionSummry\]/);
  assert.match(imported.pages[0].text.content, /@UUID\[Compendium\.pkg\.pack\.JournalEntry\.j9\]/);
  assert.match(imported.pages[0].text.markdown, /@UUID\[\.JournalEntryPage\.id-3\]/);
  assert.match(imported.pages[0].text.markdown, /@UUID\[\.id-3#intro\]/);
  assert.match(imported.pages[0].text.markdown, /@UUID\[JournalEntry\.id-1\]/);
});

test("export/import preserves page metadata and explicit null storySceneId", () => {
  const journal = {
    id: "j2",
    name: "Metadata Op",
    flags: {
      spycraft2: {
        mission: {
          schema: 7,
          name: "Metadata Op",
          state: "active",
          active: true,
          storyScenes: { s1: { id: "s1", kind: "standard", title: "Scene 1" } }
        }
      }
    },
    pages: [
      {
        _id: "img1",
        name: "Map sketch",
        type: "image",
        sort: 200000,
        src: "images/map.webp",
        title: { show: false, level: 2 },
        image: { caption: "North wing" }
      }
    ]
  };
  const exported = buildMissionExport(journal, {
    activeRecord: journal.flags.spycraft2.mission,
    sceneState: { storySceneId: null, dramatic: false }
  });
  const imported = prepareMissionImport(exported, { missions: [], newId: () => "n1", noneOwnership: 0 });
  assert.equal(imported.sceneState.storySceneId, null);
  assert.equal(imported.pages[0].sort, 200000);
  assert.deepEqual(imported.pages[0].title, { show: false, level: 2 });
  assert.deepEqual(imported.pages[0].image, { caption: "North wing" });
});

test("adoptImportedMission adopts via ops-core, executes sceneState write, and refuses when another mission is in play", async t => {
  // The period step looks for a GC payment or start that awaits review; this world has none.
  const game = globalThis.game;
  globalThis.game = { ...game, settings: { get: () => ({}) } };
  t.after(() => void (globalThis.game = game));
  const filed = { ...defaultMissionRecord(), name: "Old Op", ...stateFields("filed") };
  const importedRecord = {
    ...defaultMissionRecord(),
    name: "Imported Live",
    ...stateFields("active"),
    scenesPlayed: 2
  };
  const plannedJournal = { ...importedRecord, ...stateFields("planned") };
  const server = makeServer({
    mission: { ...filed, missionId: "j-old", rev: 3, pending: null },
    settings: {
      usagePeriods: { mission: "old-period", scene: "initial" },
      sceneState: { scene: "initial", dramatic: true, dcBoosts: 2, dcBoostsByCheck: { oldCheck: 2 } }
    },
    journals: {
      "j-old": { name: "Old Op", record: { ...filed, name: "Stale Copy" } },
      "j-new": { name: "Imported Live", record: plannedJournal },
      "j-third": { name: "Third", record: plannedJournal }
    },
    users: ["ana", "ben"]
  });
  const ops = new Map();
  registerMissionOp("adoptImportedMission", CAMPAIGN_OPS.adoptImportedMission, { into: ops });
  const registries = { ops, effects: new Map() };
  const ana = server.client("ana", { registries }).ops;
  const ben = server.client("ben", { registries }).ops;

  const ok = await ana.missionOp("adoptImportedMission", {
    journalId: "j-new",
    record: importedRecord,
    sceneState: { storySceneId: "s1", dramatic: true, dcBoosts: 2, source: "dramatic" }
  });
  assert.equal(ok.ok, true);
  assert.equal(server.settings.mission.missionId, "j-new");
  assert.equal(server.settings.mission.state, "active");
  assert.equal(server.settings.mission.scenesPlayed, 2);
  assert.ok(server.settings.mission.periodKey);
  assert.notEqual(server.settings.mission.periodKey, "old-period");
  assert.equal(server.settings.usagePeriods.mission, server.settings.mission.periodKey);
  assert.equal(server.settings.usagePeriods.missionCareerLevels.mission, server.settings.mission.periodKey);
  assert.ok(server.settings.usagePeriods.scene);
  assert.notEqual(server.settings.usagePeriods.scene, "initial");
  assert.equal(server.settings.sceneState.scene, server.settings.usagePeriods.scene);
  assert.equal(server.settings.sceneState.storySceneId, "s1");
  assert.equal(server.settings.sceneState.dramatic, true);
  assert.equal(server.settings.sceneState.dcBoosts, 2);
  assert.equal(server.settings.sceneState.source, "dramatic");
  assert.equal(server.settings.sceneState.dcBoostsByCheck, undefined);
  // Outgoing Filed mission was mirrored to its journal before adoption.
  assert.equal(server.journals.get("j-old").record.name, "Old Op");

  // Second live import from another GC while active must be refused.
  const refused = await ben.missionOp("adoptImportedMission", {
    journalId: "j-third",
    record: importedRecord,
    sceneState: { storySceneId: null, dramatic: false }
  });
  assert.equal(refused.ok, false);
  assert.match(refused.message, /already in play/i);
  assert.equal(server.settings.mission.missionId, "j-new");
});

test("buildMissionExport reads authoritative filed record from mission setting when not yet mirrored", () => {
  const prevGame = globalThis.game;
  const journal = {
    id: "j-filed",
    name: "Filed Op",
    flags: {
      spycraft2: {
        mission: { ...defaultMissionRecord(), name: "Filed Op", state: "filed", filed: true, scenesPlayed: 1 }
      }
    },
    pages: []
  };
  globalThis.game = {
    journal: { get: id => (id === "j-filed" ? journal : null) },
    settings: {
      get: (ns, key) =>
        ns === "spycraft2" && key === "mission"
          ? {
              ...defaultMissionRecord(),
              missionId: "j-filed",
              name: "Filed Op",
              state: "filed",
              filed: true,
              scenesPlayed: 5
            }
          : null
    }
  };
  try {
    const exported = buildMissionExport(journal);
    assert.equal(exported.record.state, "filed");
    assert.equal(exported.record.scenesPlayed, 5);
  } finally {
    globalThis.game = prevGame;
  }
});

test("export/import preserves authoritative record name and transferable scene modifiers", () => {
  const journal = {
    id: "j-name",
    name: "Stale Journal Name",
    flags: { spycraft2: { mission: { ...defaultMissionRecord(), name: "Stale Journal Name" } } },
    pages: []
  };
  const activeRecord = { ...defaultMissionRecord(), name: "Authoritative Record Name", ...stateFields("active") };
  const exported = buildMissionExport(journal, {
    activeRecord,
    sceneState: { storySceneId: null, dramatic: true, dcBoosts: 3, source: "dramatic" }
  });
  assert.equal(exported.name, "Authoritative Record Name");
  assert.equal(exported.sceneState.dcBoosts, 3);
  assert.equal(exported.sceneState.source, "dramatic");
  const imported = prepareMissionImport(
    { ...exported, name: "Mismatched Wrapper Name" },
    { missions: [], newId: () => "n1", noneOwnership: 0 }
  );
  assert.equal(imported.name, "Authoritative Record Name");
  assert.equal(imported.record.name, "Authoritative Record Name");
  assert.equal(imported.sceneState.dcBoosts, 3);
  assert.equal(imported.sceneState.source, "dramatic");
});

test("buildMissionExport refuses while a mission operation is still pending", () => {
  const journal = {
    id: "j-pend",
    name: "Pending Op",
    flags: { spycraft2: { mission: { ...defaultMissionRecord(), name: "Pending Op" } } },
    pages: []
  };
  assert.throws(
    () =>
      buildMissionExport(journal, {
        activeRecord: {
          ...defaultMissionRecord(),
          name: "Pending Op",
          pending: { op: "adoptImportedMission", step: 1 }
        }
      }),
    /still finishing/i
  );
});

/** A mission that has been played: results on the record, its rows, its story scene and a page of its own. */
const playedJournal = (state = "active") => ({
  id: "j-run",
  name: "Paper Moon",
  flags: {
    spycraft2: {
      mission: {
        ...defaultMissionRecord(),
        name: "Paper Moon",
        code: "PM",
        recordId: "rec-old",
        ...stateFields(state),
        date: { year: 2005, month: 6, day: 9 },
        plannedDate: { year: 2005, month: 5, day: 1 },
        caliber: 3,
        threatLevel: 7,
        scenesPlayed: 2,
        playedOrder: 4,
        infractions: [{ id: "i1" }],
        objectives: [{ key: "o1", name: "Ledger", grade: 3, complete: true, doneIn: "s1" }],
        storyScenes: {
          s1: { ...defaultStoryScene(), title: "Docks", notesPageId: "p-docks", played: { order: 1, at: 1000 } }
        }
      }
    }
  },
  pages: [
    { _id: "p-docks", name: "Docks", type: "text", text: { content: "<p>Fog.</p>", format: 1 } },
    {
      _id: "p-after",
      name: "After-action notes",
      type: "text",
      text: { content: "<p>They won.</p>", format: 1 },
      flags: { spycraft2: { afterActionNotes: true } }
    }
  ]
});
const LIVE_SCENE = { storySceneId: "s1", dramatic: true, dcBoosts: 1, source: "dramatic" };

const assertPlanAlone = record => {
  assert.deepEqual([record.state, record.active, record.ended], ["planned", false, false]);
  assert.deepEqual([record.threatLevel, record.scenesPlayed, record.playedOrder], [null, 0, null]);
  assert.deepEqual(record.infractions, []);
  assert.deepEqual(record.objectives, [{ key: "o1", name: "Ledger", grade: 3 }]);
  assert.equal(record.storyScenes.s1.played, null);
  assert.equal(record.storyScenes.s1.title, "Docks");
  assert.equal(record.caliber, 3);
  assert.deepEqual(record.date, { year: 2005, month: 5, day: 1 });
};

test("an export without the mission state holds the plan alone and imports as a new Planned mission", () => {
  for (const state of ["active", "ended", "filed"]) {
    const exported = buildMissionExport(playedJournal(state), { sceneState: LIVE_SCENE, includeState: false });
    assertPlanAlone(exported.record);
    assert.equal(exported.sceneState, undefined);
    assert.deepEqual(
      exported.pages.map(page => page.name),
      ["Docks"]
    );
    assert.doesNotMatch(JSON.stringify(exported), /They won|rec-old/);
    assert.equal(missionFileSummary(exported).state, "planned");

    let n = 0;
    const imported = prepareMissionImport(JSON.stringify(exported), { newId: () => `n${++n}` });
    assertPlanAlone(imported.record);
    assert.ok(imported.record.recordId, "it has a record id of its own, as a new mission has");
    assert.equal(imported.record.storyScenes.s1.notesPageId, imported.pages[0]._id);
  }
});

test("an import without the mission state takes the plan from a file that has one", () => {
  for (const state of ["active", "ended", "filed"]) {
    const exported = buildMissionExport(playedJournal(state), { sceneState: LIVE_SCENE });
    assert.equal(exported.pages.length, 2);
    assert.deepEqual(missionFileSummary(JSON.stringify(exported)), { name: "Paper Moon", state, legacy: false });
    let n = 0;
    const imported = prepareMissionImport(exported, {
      missions: [{ record: { code: "PM", order: 4 } }],
      newId: () => `n${++n}`,
      includeState: false
    });
    assertPlanAlone(imported.record);
    assert.deepEqual(missionRecordProblems(imported.record), []);
    assert.equal(imported.record.order, 5);
    assert.notEqual(imported.record.code, "PM");
    assert.notEqual(imported.record.recordId, "rec-old");
    assert.equal(imported.sceneState, null);
    assert.deepEqual(
      imported.pages.map(page => page.name),
      ["Docks"]
    );
    assert.equal(imported.record.storyScenes.s1.notesPageId, imported.pages[0]._id);
  }
});

test("a legacy mission without its state keeps its name and team only", () => {
  const journal = playedJournal("filed");
  Object.assign(journal.flags.spycraft2.mission, { legacy: true, team: ["a1"] });
  const plan = buildMissionExport(journal, { includeState: false });
  assert.deepEqual([plan.record.name, plan.record.team, plan.record.legacy], ["Paper Moon", ["a1"], false]);
  assert.deepEqual(plan.pages, []);
  const imported = prepareMissionImport(buildMissionExport(journal), { includeState: false });
  assert.deepEqual([imported.record.name, imported.record.team, imported.record.legacy], ["Paper Moon", ["a1"], false]);
  assert.deepEqual(imported.pages, []);
});

test("the export and import questions: included by default, not asked of a Planned mission, null on Cancel", async () => {
  const asked = [];
  const dialog = answer => async (kind, options) => {
    asked.push(options);
    return answer;
  };
  const refuse = { dialog: async () => assert.fail("a Planned mission has no state to ask about") };
  assert.equal(await askExportState({ name: "A", state: "planned" }, refuse), true);
  assert.equal(await askImportState({ name: "A", state: "planned", inPlay: "B" }, refuse), true);

  for (const ask of [askExportState, askImportState]) {
    const file = { name: "A <b>", state: "filed" };
    assert.equal(await ask(file, { dialog: dialog({ includeState: true }) }), true);
    assert.match(asked.at(-1).content, /name="includeState" checked/);
    assert.equal(await ask(file, { dialog: dialog({ includeState: false }) }), false);
    assert.equal(await ask(file, { dialog: dialog(null) }), null);
  }

  // A live file while another mission is in play can only bring its plan, and the dialog says why.
  const live = { name: "A", state: "active", inPlay: "Glass <i>" };
  assert.equal(await askImportState(live, { dialog: dialog({}) }), false);
  assert.match(asked.at(-1).content, /name="includeState" disabled/);
  assert.match(asked.at(-1).content, /Glass &lt;i&gt; is in play/);
  assert.equal(await askImportState(live, { dialog: dialog(null) }), null);
  // A Filed file does not need the slot.
  assert.equal(await askImportState({ ...live, state: "filed" }, { dialog: dialog({ includeState: true }) }), true);
});
