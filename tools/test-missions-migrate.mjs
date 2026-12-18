import test from "node:test";
import assert from "node:assert/strict";
import {
  legacyInsertPlan,
  legacyRecord,
  missionsMigrationNotice,
  missionsMigrationPlan,
  planHasContent
} from "../module/apps/gc/missions/migrate.mjs";
import { defaultMission, missionBaseXP, missionPlan } from "../module/rules/gc/mission.mjs";
import { missionCatalog } from "../module/rules/gc/mission-catalog.mjs";
import { currentSceneState } from "../module/apps/gc/missions/ops-core.mjs";
import {
  ENVELOPE_KEYS,
  MISSION_SCHEMA,
  RECORD_KEYS,
  STORY_SCENE_KEYS,
  missionRecordProblems
} from "../module/apps/gc/missions/record.mjs";

/** Ids that are unique, 16 characters and the same on every run. */
const ids = () => {
  let next = 0;
  return () => `${String(++next).padStart(4, "0")}testid000000`;
};
const recordsFolder = { id: "recs", name: "Mission records", type: "JournalEntry", folder: null, flags: {} };
const filedEntry = (id, name, createdTime, folder = "recs") => ({
  id,
  name,
  folder,
  createdTime,
  flags: {},
  ownership: { default: 0 },
  pages: [{ id: `${id}p`, name, type: "text", ownership: { default: -1 } }]
});
const runningMission = (extra = {}) => ({
  ...defaultMission(),
  name: "Paper Moon",
  active: true,
  recordId: "rec1",
  startedAt: 1000,
  caliber: 3,
  threatLevel: 6,
  threatBase: 5,
  teamLevels: [5, 5],
  team: ["a1", "a2"],
  dramaticScenes: 2,
  scenesPlayed: 2,
  objectives: [
    { id: "o1", name: "Find the manifest", grade: 3, scenes: 2, complete: true, critical: true },
    { id: "o2", name: "Leave no trace", grade: 2, complete: false }
  ],
  antagonists: [{ id: "n1", name: "Kray", kind: "full", scenes: 2, encountered: true }],
  standingPaid: { a1: true },
  ...extra
});
const mirror = plan => plan.journals.create[0].flags.spycraft2.mission;

/** The world's settings and journal index after a plan (or its first `steps` parts) has been carried out. */
function carryOut(settings, index, plan, { journals = true, updates = true, settingWrites = true } = {}) {
  const folders = [...(index.folders ?? []), ...plan.folders.map(({ _id, ...rest }) => ({ id: _id, ...rest }))];
  let entries = [...(index.entries ?? [])];
  if (journals) {
    entries = entries.map(entry => {
      const update = updates && plan.journals.update.find(change => change._id === entry.id);
      return update
        ? {
            ...entry,
            flags: {
              ...entry.flags,
              spycraft2: {
                ...entry.flags.spycraft2,
                ...update.flags.spycraft2,
                mission: { ...entry.flags.spycraft2?.mission, ...update.flags.spycraft2.mission }
              }
            }
          }
        : entry;
    });
    entries.push(...plan.journals.create.map(({ _id, ...rest }) => ({ id: _id, createdTime: 9e12, ...rest })));
  }
  return {
    settings: settingWrites ? { ...settings, ...structuredClone(plan.settings) } : settings,
    index: { folders, entries }
  };
}

test("an empty world gets the Missions folder and Season 1, and a second run finds nothing to do", () => {
  const settings = { mission: defaultMission(), campaign: { qualities: ["historical"] }, missionDrafts: {} };
  const plan = missionsMigrationPlan(settings, {}, { newId: ids() });
  assert.equal(plan.folders.length, 1);
  assert.equal(plan.folders[0].flags.spycraft2.missionsRoot, true);
  assert.equal(plan.folders[0].type, "JournalEntry");
  assert.deepEqual(plan.settings.seasons.s1.qualities, ["historical"]);
  assert.equal(plan.settings.seasons.s1.historicalYear, "dates");
  assert.deepEqual(plan.settings.campaign, { qualities: ["historical"], seasonId: "s1" });
  assert.deepEqual(plan.journals, { create: [], update: [] });
  assert.equal("mission" in plan.settings, false, "a blank planning record is left alone");
  assert.equal(missionsMigrationNotice(plan.counts), "");

  const after = carryOut(settings, {}, plan);
  const again = missionsMigrationPlan(after.settings, after.index, { newId: ids() });
  assert.equal(again.nothing, true);
  assert.deepEqual(again.settings, {});
});

test("a season that exists is used, and one in force is not replaced", () => {
  const seasons = { late: { name: "Late", sort: 2 }, early: { name: "Early", sort: 1 } };
  const first = missionsMigrationPlan({ seasons, campaign: { qualities: [] } }, {}, { newId: ids() });
  assert.equal(first.settings.campaign.seasonId, "early");
  assert.equal("seasons" in first.settings, false);
  const set = missionsMigrationPlan({ seasons, campaign: { qualities: [], seasonId: "late" } }, {}, { newId: ids() });
  assert.equal("campaign" in set.settings, false);
});

test("an active mission becomes a journal that mirrors the setting, which keeps every key", () => {
  const stored = runningMission();
  const settings = {
    mission: stored,
    campaign: { qualities: [] },
    sceneState: { scene: "7", dramatic: true, source: "gc", dcBoosts: 1 }
  };
  const index = { folders: [recordsFolder], entries: [filedEntry("f1", "Cold Lantern", 10)] };
  const plan = missionsMigrationPlan(settings, index, {
    newId: ids(),
    clockDate: { year: 1962, month: 10, day: 4 },
    sceneEpoch: "7"
  });

  assert.equal(plan.journals.create.length, 1);
  const entry = plan.journals.create[0],
    record = mirror(plan),
    setting = plan.settings.mission;
  assert.equal(entry.name, "Paper Moon");
  assert.equal(entry.folder, plan.folders[0]._id);
  assert.deepEqual(entry.flags.spycraft2.missionSource, { kind: "setting", key: "rec1" });
  assert.equal(record.schema, MISSION_SCHEMA);
  assert.equal(record.state, "active");
  assert.equal(record.mirrorOf, 1);
  assert.equal(record.playedOrder, 2, "one after the highest old record");
  assert.deepEqual(record.date, { year: 1962, month: 10, day: 4, hour: null });
  assert.equal(record.playedAt, null);
  assert.equal(record.plannedDate, null);
  assert.equal(record.copiedFrom, null);
  assert.equal(record.qualitiesAtEnd, null);
  assert.equal(record.dramaticOverride, 2);

  for (const [key, value] of Object.entries(stored)) assert.deepEqual(setting[key], value, `the setting keeps ${key}`);
  assert.equal(setting.missionId, entry._id);
  assert.equal(setting.rev, 1);
  assert.equal(setting.mirrorOf, 0);
  const { mirrorOf: _mirrorOf, ...mirrored } = record,
    { missionId: _missionId, rev: _rev, mirrorOf: _zero, ...authority } = setting;
  assert.deepEqual(mirrored, authority, "the journal holds what the setting holds");

  const scenes = Object.entries(record.storyScenes).sort(([, a], [, b]) => a.sort - b.sort);
  assert.deepEqual(
    scenes.map(([, scene]) => [scene.kind, scene.extra, scene.played.counted]),
    [
      ["intel", false, false],
      ["standard", true, true]
    ]
  );
  assert.deepEqual(plan.settings.sceneState, { ...settings.sceneState, storySceneId: scenes[1][0] });
  assert.deepEqual(plan.counts, { inPlay: 1, planned: 0, drafts: 0, filed: 1 });
});

test("the story scene in play is stamped with the scene period running, so it is read after the migration", () => {
  // A world whose scene state names no period (or an older one) and whose scene period never started.
  for (const sceneState of [
    undefined,
    {},
    { scene: null },
    { scene: "3", dramatic: true, dcBoosts: 2 },
    { scene: null, storySceneId: "d" },
    { scene: "3", storySceneId: "old" }
  ]) {
    const plan = missionsMigrationPlan(
      { mission: runningMission(), campaign: { qualities: [] }, sceneState },
      { folders: [], entries: [] },
      { newId: ids() }
    );
    const playing = Object.entries(mirror(plan).storyScenes).find(([, scene]) => scene.extra)[0];
    assert.deepEqual(plan.settings.sceneState, { scene: "initial", storySceneId: playing });
    assert.deepEqual(currentSceneState(plan.settings.sceneState, undefined), plan.settings.sceneState);
  }
});

test("the mission in play settles under the mission period running, so its report card can settle it", () => {
  const settings = { mission: runningMission(), campaign: { qualities: [] } };
  const plan = missionsMigrationPlan(settings, {}, { newId: ids(), missionPeriod: "m7" });
  assert.equal(mirror(plan).periodKey, "m7");
  assert.equal(plan.settings.mission.periodKey, "m7");
  assert.equal(missionsMigrationPlan(settings, {}, { newId: ids() }).settings.mission.periodKey, null);
  assert.equal(missionsMigrationPlan(settings, {}, { newId: ids(), missionPeriod: 0 }).settings.mission.periodKey, "0");
});

test("mission XP is the same before and after, running and as planned", () => {
  for (const stored of [runningMission(), runningMission({ dramaticScenes: 0, timeLimit: true })]) {
    const plan = missionsMigrationPlan({ mission: stored, campaign: { qualities: [] } }, {}, { newId: ids() });
    for (const planned of [false, true])
      for (const migrated of [mirror(plan), plan.settings.mission])
        assert.deepEqual(
          missionBaseXP(migrated, missionCatalog, { planned }),
          missionBaseXP(stored, missionCatalog, { planned })
        );
  }
  const drafted = missionPlan(runningMission());
  const plan = missionsMigrationPlan(
    { missionDrafts: { d1: { name: "Paper Moon", savedAt: 1, plan: drafted } } },
    {},
    { newId: ids() }
  );
  assert.deepEqual(
    missionBaseXP(mirror(plan), missionCatalog, { planned: true }),
    missionBaseXP(drafted, missionCatalog, { planned: true })
  );
});

test("an ended mission keeps the qualities of the day and leaves the scene state alone", () => {
  // A record ended before the "ended" flag existed: inactive, with its Threat Level still fixed.
  const { ended: _ended, recordId: _recordId, ...old } = runningMission({ active: false });
  const plan = missionsMigrationPlan(
    { mission: old, campaign: { qualities: ["bleak"] }, sceneState: { scene: "7" } },
    {},
    { newId: ids() }
  );
  const record = mirror(plan);
  assert.equal(record.state, "ended");
  assert.equal(record.ended, true);
  assert.deepEqual(record.qualitiesAtEnd, ["bleak"]);
  assert.equal(record.date, null, "no clock date, no date");
  assert.equal("sceneState" in plan.settings, false);
  assert.equal(plan.settings.mission.recordId, null, "no new record id: the settlement key must still match");
  assert.deepEqual(plan.journals.create[0].flags.spycraft2.missionSource, { kind: "setting", key: "mission" });
});

test("a plan not yet started becomes a Planned journal and the setting is emptied", () => {
  const stored = { ...defaultMission(), team: ["a1"], caliber: 2, objectives: [{ id: "o", name: "Tail", grade: 1 }] };
  assert.equal(planHasContent(stored), true);
  assert.equal(planHasContent({ ...defaultMission(), team: ["a1"], caliber: 4, recordId: "r" }), false);
  const plan = missionsMigrationPlan({ mission: stored, campaign: { qualities: [] } }, {}, { newId: ids() });
  const record = mirror(plan);
  assert.equal(plan.journals.create[0].name, "Unnamed mission");
  assert.equal(record.state, "planned");
  assert.equal(record.order, 1);
  assert.equal(record.playedOrder, null);
  assert.equal(record.recordId.length, 16);
  assert.deepEqual(record.team, ["a1"]);
  assert.deepEqual(
    Object.values(record.storyScenes).map(scene => [scene.kind, scene.played]),
    [["intel", null]]
  );
  assert.deepEqual(plan.settings.mission, {});
  assert.equal(missionsMigrationNotice(plan.counts), "Your mission is now in the Campaign view.");
});

test("each draft becomes a Planned journal, oldest first, after the plan in the setting", () => {
  const plan = missionsMigrationPlan(
    {
      mission: { ...defaultMission(), name: "Salt Line", notes: "x" },
      campaign: { qualities: [] },
      missionDrafts: {
        zz: { name: "Quiet Orchard", savedAt: 50, plan: missionPlan(runningMission()) },
        aa: { name: "Glass Harbor", savedAt: 90, plan: { ...defaultMission(), dramaticScenes: 0 } },
        bad: null
      }
    },
    {},
    { newId: ids() }
  );
  const made = plan.journals.create.map(entry => [
    entry.name,
    entry.flags.spycraft2.mission.order,
    entry.flags.spycraft2.missionSource.kind
  ]);
  assert.deepEqual(made, [
    ["Salt Line", 1, "setting"],
    ["Quiet Orchard", 2, "draft"],
    ["Glass Harbor", 3, "draft"]
  ]);
  const orchard = plan.journals.create[1].flags.spycraft2.mission;
  assert.equal(orchard.name, "Quiet Orchard", "the record's name is the journal's");
  assert.equal(orchard.state, "planned");
  assert.equal(orchard.active, false);
  assert.equal(orchard.dramaticOverride, 2);
  assert.equal(plan.journals.create[2].flags.spycraft2.mission.dramaticOverride, 0);
  assert.equal(new Set(plan.journals.create.map(entry => entry.flags.spycraft2.mission.recordId)).size, 3);
  assert.equal(new Set(plan.journals.create.map(entry => entry._id)).size, 3);
  assert.equal(
    missionsMigrationNotice(plan.counts),
    "Your mission is now in the Campaign view. 2 drafts are now planned missions in the Campaign view."
  );
});

test("old filed records are numbered by when they were made, then by name, wherever under the folder", () => {
  const index = {
    folders: [
      recordsFolder,
      { id: "sub", name: "1962", type: "JournalEntry", folder: "recs", flags: {} },
      { id: "deep", name: "Autumn", type: "JournalEntry", folder: "sub", flags: {} },
      { id: "other", name: "Handouts", type: "JournalEntry", folder: null, flags: {} },
      { id: "actors", name: "Mission records", type: "Actor", folder: null, flags: {} }
    ],
    entries: [
      filedEntry("c", "Alpha", 300),
      filedEntry("a", "Zulu", 100, "deep"),
      filedEntry("b", "Mike", 200, "sub"),
      filedEntry("t2", "Bravo", 400),
      filedEntry("t1", "Able", 400),
      filedEntry("x", "A handout", 50, "other"),
      filedEntry("y", "Loose", 60, null),
      filedEntry("z", "In an Actor folder's namesake", 70, "actors")
    ]
  };
  const seen = [];
  const plan = missionsMigrationPlan({ campaign: { qualities: [] } }, index, {
    newId: ids(),
    ownershipRepairs: entry => (
      seen.push(entry.id),
      { entry: null, pages: entry.id === "a" ? [{ _id: "ap", ownership: { default: 0 } }] : [], notices: [] }
    )
  });
  const numbered = plan.journals.update.map(update => [update._id, update.flags.spycraft2.mission.playedOrder]);
  assert.deepEqual(numbered, [
    ["a", 1],
    ["b", 2],
    ["c", 3],
    ["t1", 4],
    ["t2", 5]
  ]);
  const zulu = plan.journals.update[0].flags.spycraft2.mission;
  assert.deepEqual([zulu.state, zulu.legacy, zulu.seasonId, zulu.name, zulu.date], ["filed", true, "s1", "Zulu", null]);
  assert.equal(new Set(plan.journals.update.map(update => update.flags.spycraft2.mission.recordId)).size, 5);
  assert.deepEqual(seen.sort(), ["a", "b", "c", "t1", "t2"]);
  assert.equal(plan.ownership.find(row => row.id === "a").repairs.pages[0]._id, "ap");
  assert.equal(plan.ownership.length, 5);
  assert.equal(missionsMigrationNotice(plan.counts), "5 filed records are now filed missions in the Campaign view.");

  const after = carryOut({ campaign: { qualities: [] } }, index, plan);
  const again = missionsMigrationPlan(after.settings, after.index, {
    newId: ids(),
    ownershipRepairs: () => ({ entry: null, pages: [], notices: [] })
  });
  assert.equal(again.nothing, true);
});

test("a run that stopped half-way is finished by the next one, with nothing made twice", () => {
  const settings = {
    mission: runningMission(),
    campaign: { qualities: [] },
    missionDrafts: { d1: { name: "Quiet Orchard", savedAt: 1, plan: defaultMission() } }
  };
  const index = { folders: [recordsFolder], entries: [filedEntry("f1", "Cold Lantern", 10)] };
  const first = missionsMigrationPlan(settings, index, { newId: ids() });
  // The journals were written; the settings were not.
  const stopped = carryOut(settings, index, first, { settingWrites: false });
  const second = missionsMigrationPlan(stopped.settings, stopped.index, { newId: ids() });
  assert.deepEqual(second.folders, []);
  assert.deepEqual(second.journals, { create: [], update: [] });
  assert.equal(second.settings.mission.missionId, first.journals.create[0]._id);
  assert.deepEqual(second.settings.mission, first.settings.mission);
  assert.deepEqual(second.settings.sceneState, first.settings.sceneState);
  assert.equal(second.settings.campaign.seasonId, "s1");

  const done = carryOut(stopped.settings, stopped.index, second);
  assert.equal(missionsMigrationPlan(done.settings, done.index, { newId: ids() }).nothing, true);
  assert.equal(done.index.entries.filter(entry => entry.flags.spycraft2?.mission).length, 3);
});

test("old records still come before the mission in play when a run stopped between the two journal writes", () => {
  const settings = { mission: runningMission(), campaign: { qualities: [] } };
  const index = {
    folders: [recordsFolder],
    entries: [filedEntry("f1", "Cold Lantern", 10), filedEntry("f2", "Glass Harbor", 20)]
  };
  const first = missionsMigrationPlan(settings, index, { newId: ids() });
  assert.equal(mirror(first).playedOrder, 3);
  // The mission's journal was created; the old entries were not flagged and the settings were not written.
  const stopped = carryOut(settings, index, first, { updates: false, settingWrites: false });
  const second = missionsMigrationPlan(stopped.settings, stopped.index, { newId: ids() });
  assert.deepEqual(
    second.journals.update.map(update => [update._id, update.flags.spycraft2.mission.playedOrder]),
    [
      ["f1", 1],
      ["f2", 2]
    ]
  );
  assert.deepEqual(second.journals.create, []);
  assert.equal(second.settings.mission.playedOrder, 3);

  // And when the first run had numbered only some of them, the mission's journal is renumbered after the rest.
  const one = { ...first, journals: { create: first.journals.create, update: first.journals.update.slice(0, 1) } };
  const partly = carryOut(settings, index, one, { settingWrites: false });
  const third = missionsMigrationPlan(partly.settings, partly.index, { newId: ids() });
  const done = carryOut(partly.settings, partly.index, third);
  const numbers = Object.fromEntries(
    done.index.entries.map(entry => [entry.name, entry.flags.spycraft2.mission.playedOrder])
  );
  assert.deepEqual(numbers, { "Cold Lantern": 1, "Glass Harbor": 2, "Paper Moon": 3 });
  assert.equal(done.settings.mission.playedOrder, 3);
  assert.equal(missionsMigrationPlan(done.settings, done.index, { newId: ids() }).nothing, true);
});

test("the scene state is still linked when a run stopped between the two setting writes", () => {
  const settings = { mission: runningMission(), campaign: { qualities: [] }, sceneState: { scene: "7" } };
  const first = missionsMigrationPlan(settings, {}, { newId: ids() });
  const { sceneState: _sceneState, ...written } = first.settings;
  const stopped = carryOut(settings, {}, { ...first, settings: written });
  assert.deepEqual(stopped.settings.sceneState, { scene: "7" });
  const second = missionsMigrationPlan(stopped.settings, stopped.index, { newId: ids() });
  assert.equal(second.nothing, false);
  assert.deepEqual(second.settings, { sceneState: first.settings.sceneState });
  const done = carryOut(stopped.settings, stopped.index, second);
  assert.equal(missionsMigrationPlan(done.settings, done.index, { newId: ids() }).nothing, true);
});

test("every migrated record holds exactly the record model's keys and passes its check", () => {
  const settings = {
    mission: runningMission(),
    campaign: { qualities: ["bleak"] },
    missionDrafts: { d1: { name: "Quiet Orchard", savedAt: 1, plan: missionPlan(runningMission()) } }
  };
  const index = { folders: [recordsFolder], entries: [filedEntry("f1", "Cold Lantern", 10)] };
  const running = missionsMigrationPlan(settings, index, {
    newId: ids(),
    clockDate: { year: 1962, month: 10, day: 4 }
  });
  const ended = missionsMigrationPlan(
    { ...settings, mission: runningMission({ active: false, ended: true }), missionDrafts: {} },
    {},
    { newId: ids() }
  );
  const planning = missionsMigrationPlan(
    { mission: { ...defaultMission(), name: "Salt Line", notes: "x", recordId: "" }, campaign: { qualities: [] } },
    {},
    { newId: ids() }
  );
  assert.equal(mirror(planning).recordId.length, 16, "an empty record id is replaced");
  const records = [running, ended, planning].flatMap(plan => [
    ...plan.journals.create.map(entry => entry.flags.spycraft2.mission),
    ...plan.journals.update.map(update => update.flags.spycraft2.mission)
  ]);
  assert.equal(records.length, 5);
  const known = Object.keys(RECORD_KEYS).sort();
  for (const record of records) {
    assert.deepEqual(Object.keys(record).sort(), known, record.name);
    assert.deepEqual(missionRecordProblems(record), [], record.name);
    for (const scene of Object.values(record.storyScenes))
      assert.deepEqual(Object.keys(scene).sort(), Object.keys(STORY_SCENE_KEYS).sort());
  }
  for (const plan of [running, ended]) {
    const setting = plan.settings.mission;
    assert.deepEqual(missionRecordProblems(setting), []);
    assert.deepEqual(Object.keys(setting).sort(), [...known, ...ENVELOPE_KEYS.filter(key => key !== "pending")].sort());
  }
});

test("a journal left by an interrupted run with a stale number is renumbered after the old records", () => {
  const settings = { mission: runningMission(), campaign: { qualities: [] } };
  // The first run saw no old records, so the mission took number 1; they were found on the retry.
  const first = missionsMigrationPlan(settings, {}, { newId: ids() });
  assert.equal(mirror(first).playedOrder, 1);
  const stopped = carryOut(settings, {}, first, { settingWrites: false });
  const index = {
    folders: [...stopped.index.folders, recordsFolder],
    entries: [...stopped.index.entries, filedEntry("f1", "Cold Lantern", 10), filedEntry("f2", "Glass Harbor", 20)]
  };
  const second = missionsMigrationPlan(settings, index, { newId: ids() });
  const madeId = first.journals.create[0]._id;
  assert.deepEqual(
    second.journals.update.find(update => update._id === madeId),
    { _id: madeId, flags: { spycraft2: { mission: { playedOrder: 3 } } } }
  );
  assert.equal(second.settings.mission.playedOrder, 3);
  const done = carryOut(settings, index, second);
  assert.equal(done.index.entries.find(entry => entry.id === madeId).flags.spycraft2.mission.playedOrder, 3);
  assert.equal(missionsMigrationPlan(done.settings, done.index, { newId: ids() }).nothing, true);
});

test("the notice counts everything that moved", () => {
  assert.equal(
    missionsMigrationNotice({ inPlay: 1, planned: 0, drafts: 3, filed: 31 }),
    "Your mission is now in the Campaign view. 3 drafts are now planned missions in the Campaign view. 31 filed records are now filed missions in the Campaign view."
  );
  assert.equal(missionsMigrationNotice({ drafts: 1 }), "1 draft is now a planned mission in the Campaign view.");
  assert.equal(missionsMigrationNotice({ filed: 1 }), "1 filed record is now a filed mission in the Campaign view.");
});

/** Carry out an insert and return the ids in played order. */
function inserted(records, entry) {
  const plan = legacyInsertPlan(records, entry);
  const played = records.filter(record => record.playedOrder != null);
  const next = played.map(record => ({
    ...record,
    playedOrder: plan.shifts.find(shift => shift.id === record.id)?.playedOrder ?? record.playedOrder
  }));
  next.push({ id: entry.id, legacy: true, date: entry.date ?? null, createdTime: entry.createdTime, ...plan });
  const numbers = next.map(record => record.playedOrder);
  assert.equal(new Set(numbers).size, numbers.length, "played numbers stay unique");
  assert.deepEqual(
    [...numbers].sort((a, b) => a - b),
    numbers.map((_, i) => i + 1),
    "and leave no gap"
  );
  return next.sort((a, b) => a.playedOrder - b.playedOrder).map(record => record.id);
}
const old = (id, playedOrder, createdTime, date = null) => ({ id, playedOrder, createdTime, date, legacy: true });

test("a late dated record goes after the last old record dated no later, and the rest keep their order", () => {
  // Put in this order by hand: the undated one sits between two dated ones.
  const records = [
    old("jan62", 1, 500, { year: 1962, month: 1 }),
    old("undated", 2, 100),
    old("y1963", 3, 300, { year: 1963 }),
    old("mar64", 4, 200, { year: 1964, month: 3 }),
    { id: "inPlay", playedOrder: 5, legacy: false, date: { year: 1964, month: 6 } },
    { id: "planned", playedOrder: null, legacy: false }
  ];
  assert.deepEqual(inserted(records, { id: "new", date: { year: 1963, month: 7 }, createdTime: 1 }), [
    "jan62",
    "undated",
    "y1963",
    "new",
    "mar64",
    "inPlay"
  ]);
  assert.deepEqual(inserted(records, { id: "new", date: { year: 1970 }, createdTime: 1 })[4], "new");
  assert.deepEqual(inserted(records, { id: "new", date: { year: 1950 }, createdTime: 1 })[0], "new");
  const plan = legacyInsertPlan(records, { id: "new", date: { year: 1963, month: 7 } });
  assert.deepEqual(plan, {
    playedOrder: 4,
    shifts: [
      { id: "mar64", playedOrder: 5 },
      { id: "inPlay", playedOrder: 6 }
    ]
  });
});

test("a late undated record goes after the last undated one made no later, else first among the undated", () => {
  // The undated block was reordered by hand: "late" (made last) was dragged above "early".
  const records = [
    old("y1961", 1, 900, { year: 1961 }),
    old("late", 2, 300),
    old("early", 3, 100),
    old("y1965", 4, 50, { year: 1965 }),
    { id: "inPlay", playedOrder: 5, legacy: false }
  ];
  assert.deepEqual(inserted(records, { id: "new", createdTime: 200 }), [
    "y1961",
    "late",
    "early",
    "new",
    "y1965",
    "inPlay"
  ]);
  assert.deepEqual(inserted(records, { id: "new", createdTime: 50 }), [
    "y1961",
    "new",
    "late",
    "early",
    "y1965",
    "inPlay"
  ]);
  const allDated = records.filter(record => record.id !== "late" && record.id !== "early");
  const renumbered = allDated.map((record, i) => ({ ...record, playedOrder: i + 1 }));
  assert.deepEqual(inserted(renumbered, { id: "new", createdTime: 50 }), ["y1961", "y1965", "new", "inPlay"]);
});

test("the first old record of a world takes number 1 and moves the mission in play up", () => {
  const plan = legacyInsertPlan([{ id: "inPlay", playedOrder: 1, legacy: false }], { id: "new", createdTime: 5 });
  assert.deepEqual(plan, { playedOrder: 1, shifts: [{ id: "inPlay", playedOrder: 2 }] });
  assert.deepEqual(legacyInsertPlan([], { id: "new" }), { playedOrder: 1, shifts: [] });
  const record = legacyRecord({ name: "Cold Lantern", seasonId: "s1", playedOrder: 1, recordId: "r" });
  assert.deepEqual([record.state, record.legacy, record.active, record.ended], ["filed", true, false, false]);
  assert.deepEqual(missionRecordProblems(record), []);
});
