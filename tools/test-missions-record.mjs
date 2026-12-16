/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** The mission record, its readers and the switch (docs/design/gc-console.md, 3, 4.1 and 11.1). */
import test from "node:test";
import assert from "node:assert/strict";
import { installFoundry } from "./lib/fake-foundry.mjs";
import { defaultMission } from "../module/rules/gc/mission.mjs";
import { missionsNextEnabled, registerMissionsGate } from "../module/apps/gc/missions/gate.mjs";
import {
  ENVELOPE_KEYS,
  MISSION_SCHEMA,
  MISSION_STATES,
  MissionRecord,
  RECORD_KEYS,
  STORY_SCENE_KEYS,
  checkedMissionRecord,
  completeMissionRecord,
  defaultMissionRecord,
  defaultStoryScene,
  keyUuid,
  missionRecordProblems,
  missionState,
  stateFields,
  uuidKey
} from "../module/apps/gc/missions/record.mjs";
import {
  missionForDefaults,
  missionInPlay,
  missionJournals,
  missionRecordOf,
  missionsRootFolder
} from "../module/apps/gc/missions/access.mjs";

/** A collection as Foundry's: iterable, with get by id. */
const collection = documents =>
  Object.assign([...documents], { get: id => documents.find(document => document.id === id) });
const journal = (id, name, record, extra = {}) => ({
  id,
  name,
  flags: record === undefined ? {} : { spycraft2: { mission: record } },
  folder: null,
  ...extra
});
const world = ({ mission, journals = [], folders = [] } = {}) => {
  const installed = installFoundry({ user: { isGM: true }, settings: mission === undefined ? {} : { mission } });
  globalThis.game.journal = collection(journals);
  globalThis.game.folders = collection(folders);
  return installed;
};

test("the switch reads the hidden setting, which is on unless a world stored it off (switch-over, #491)", () => {
  assert.equal(missionsNextEnabled(), false, "no game at all");
  const installed = installFoundry();
  try {
    assert.equal(missionsNextEnabled(), false, "setting not registered yet");
    registerMissionsGate();
    assert.deepEqual(
      { ...installed.registered.missionsNext },
      { scope: "world", config: false, type: Boolean, default: true }
    );
    assert.equal(missionsNextEnabled(), true);
    installed.settings.missionsNext = false;
    assert.equal(missionsNextEnabled(), false);
  } finally {
    installed.restore();
  }
});

test("every key of the record is classed plan or result, today's keys included", () => {
  const record = defaultMissionRecord();
  assert.deepEqual(Object.keys(RECORD_KEYS), Object.keys(record));
  for (const [key, kind] of Object.entries(RECORD_KEYS))
    assert.ok(kind === "plan" || kind === "result", `${key} is classed ${kind}`);
  for (const key of Object.keys(defaultMission())) assert.ok(key in RECORD_KEYS, `today's key ${key} is not classed`);
  for (const key of ENVELOPE_KEYS) assert.ok(!(key in RECORD_KEYS), `${key} belongs to the envelope`);
  assert.equal(RECORD_KEYS.startAnchors, "result");
  assert.deepEqual(record.startAnchors, {});
  // The keys 11.1 adds, so that dropping one from the table fails here.
  const added =
    "schema state damaged order playedOrder code seasonId date endDate ownYear playedAt periodKey endAnchors " +
    "startAnchors " +
    "plannedDate copiedFrom settleWaived names published mapsFolderId keepFolder storyScenes dramaticOverride " +
    "qualitiesAtEnd legacy mirrorOf dramaticOutcome threatBase teamLevels threatAdjustApplied recordId startedAt " +
    "settlementFigures triumphMessageId reportPosted";
  for (const key of added.split(" ")) assert.ok(key in RECORD_KEYS, `${key} is not classed`);
  assert.deepEqual(Object.keys(STORY_SCENE_KEYS), Object.keys(defaultStoryScene()));
  assert.deepEqual(
    Object.keys(STORY_SCENE_KEYS).filter(key => STORY_SCENE_KEYS[key] === "result"),
    ["played", "dramaticBypassed"]
  );
  assert.equal(defaultStoryScene().dramaticBypassed, false);
});

test("a record of defaults is Planned, passes its own check and keeps today's defaults", () => {
  const record = defaultMissionRecord();
  assert.equal(record.schema, MISSION_SCHEMA);
  assert.equal(record.state, "planned");
  assert.deepEqual(missionRecordProblems(record), []);
  for (const [key, value] of Object.entries(defaultMission())) assert.deepEqual(record[key], value, key);
  assert.notEqual(defaultMissionRecord().team, record.team, "each default record has its own arrays");
  assert.deepEqual(missionRecordProblems({ ...record, missionId: "j1", rev: 3, pending: null }), [], "envelope");
});

test("the data model's schema is built from the same table", () => {
  const made = [];
  const field = kind =>
    class {
      constructor(...args) {
        made.push({ kind, args });
        this.kind = kind;
      }
    };
  const prior = globalThis.foundry;
  globalThis.foundry = {
    data: {
      fields: Object.fromEntries(
        ["StringField", "NumberField", "BooleanField", "ArrayField", "ObjectField", "AnyField"].map(kind => [
          kind,
          field(kind)
        ])
      )
    }
  };
  try {
    const schema = MissionRecord.defineSchema();
    assert.deepEqual(Object.keys(schema), Object.keys(RECORD_KEYS));
    assert.equal(schema.state.kind, "StringField");
    const strings = made.filter(field => field.kind === "StringField").map(field => field.args[0]);
    assert.deepEqual(
      strings.filter(options => !options.blank).map(options => options.choices),
      [MISSION_STATES],
      "only a field with choices refuses an empty string"
    );
    assert.equal(schema.storyScenes.kind, "ObjectField");
    assert.equal(schema.team.kind, "ArrayField");
    assert.throws(() => MissionRecord.validateJoint({ ...defaultMissionRecord(), active: true }), /flags disagree/);
    MissionRecord.validateJoint(defaultMissionRecord());
  } finally {
    globalThis.foundry = prior;
  }
});

test("state reads from a record of any age, and the three state fields agree", () => {
  assert.equal(missionState({}), "planned");
  assert.equal(missionState(defaultMission()), "planned");
  assert.equal(missionState({ active: true, ended: false }), "active");
  assert.equal(missionState({ active: false, ended: true }), "ended");
  assert.equal(missionState({ active: false, threatLevel: 4 }), "ended", "ended before the flag existed");
  assert.equal(missionState({ state: "filed", active: false, ended: false }), "filed");
  for (const state of MISSION_STATES) {
    const record = { ...defaultMissionRecord(), ...stateFields(state) };
    assert.equal(missionState(record), state);
    assert.deepEqual(missionRecordProblems(record), []);
  }
  assert.throws(() => stateFields("paused"));
});

test("a UUID key survives a document update's dotted-key expansion", () => {
  const uuid = "Actor.abc123.Item.def456";
  assert.ok(!uuidKey(uuid).includes("."));
  assert.equal(keyUuid(uuidKey(uuid)), uuid);
});

test("a failing record is written with defaults in the failing places and marked damaged", () => {
  const good = { ...defaultMissionRecord(), name: "Paper Moon", caliber: 3 };
  assert.equal(checkedMissionRecord(good).record, good, "a passing record is returned as it is");

  const scene = { ...defaultStoryScene("dramatic"), title: "Docks at night" };
  const broken = {
    ...good,
    team: "everyone",
    state: "paused",
    stray: 1,
    rev: 4,
    storyScenes: {
      k1: scene,
      k3: { ...scene, maps: "harbour", dramaticBypassed: 1 },
      k2: { ...scene, kind: "chase", played: { ranDramatic: "yes", rows: { o1: "won" } } }
    }
  };
  delete broken.objectives;
  const { record, problems } = checkedMissionRecord(broken);
  assert.deepEqual(problems, [
    "state: unknown value",
    "team: not array",
    "objectives: missing",
    "stray: unknown key",
    "storyScenes.k3.maps: not array",
    "storyScenes.k3.dramaticBypassed: not boolean",
    "storyScenes.k2.kind: unknown value",
    "storyScenes.k2.played.ranDramatic: not boolean",
    "storyScenes.k2.played.rows.o1: unknown value"
  ]);
  assert.equal(record.damaged, true);
  assert.deepEqual([record.team, record.objectives, record.state], [[], [], "planned"]);
  assert.equal(record.name, "Paper Moon");
  assert.equal(record.caliber, 3);
  assert.equal(record.rev, 4, "the envelope is left alone");
  assert.ok(!("stray" in record));
  assert.equal(record.storyScenes.k1, scene);
  assert.deepEqual([record.storyScenes.k2.kind, record.storyScenes.k2.played], ["standard", null]);
  assert.equal(record.storyScenes.k2.title, "Docks at night");
  assert.deepEqual(
    [record.storyScenes.k3.maps, record.storyScenes.k3.dramaticBypassed, record.storyScenes.k3.kind],
    [[], false, "dramatic"],
    "only the failing fields of a story scene go back to their defaults"
  );
  assert.deepEqual(missionRecordProblems({ ...record, damaged: false }), []);
  assert.equal(checkedMissionRecord(null).record.damaged, true);
  const rows = { ...good, storyScenes: { k1: { ...scene, played: { ranDramatic: true, rows: ["done"] } } } };
  assert.deepEqual(missionRecordProblems(rows), ["storyScenes.k1.played.rows: not object"]);
  assert.equal(checkedMissionRecord(rows).record.storyScenes.k1.played, null);
  assert.deepEqual(missionRecordProblems({ ...good, toString: 1 }), ["toString: unknown key"]);
  assert.equal(missionState("planned"), "planned", "a value that is not a record reads as planned");
});

test("reading completes a stored record and never judges it", () => {
  const record = completeMissionRecord({ name: "Cold Lantern", active: true, team: "everyone", later: 1 });
  assert.equal(record.state, "active");
  assert.equal(record.schema, MISSION_SCHEMA);
  assert.equal(record.team, "everyone");
  assert.equal(record.later, 1);
  assert.equal(record.damaged, false);
  assert.deepEqual(completeMissionRecord(undefined), defaultMissionRecord());
  assert.equal(
    completeMissionRecord({ schema: MISSION_SCHEMA + 1 }).schema,
    MISSION_SCHEMA + 1,
    "a newer build's model version is kept"
  );
  assert.equal(completeMissionRecord({ schema: MISSION_SCHEMA - 1 }).schema, MISSION_SCHEMA);
});

test("a journal's record is the setting when the setting points at it, else its flag", () => {
  const paper = journal("j1", "Paper Moon", { name: "Old name", caliber: 2, order: 2 });
  const cold = journal("j2", "Cold Lantern", { caliber: 1, order: 1 });
  const notes = journal("j3", "Session notes");
  const installed = world({
    mission: { ...defaultMission(), missionId: "j1", rev: 5, active: true, caliber: 4, name: "Paper Moon" },
    journals: [paper, cold, notes]
  });
  try {
    assert.equal(missionRecordOf(paper).caliber, 4, "the setting is the authority for its mission");
    assert.equal(missionRecordOf(paper).state, "active");
    assert.equal(missionRecordOf(cold).caliber, 1);
    assert.equal(missionRecordOf(cold).name, "Cold Lantern", "the name is the journal's");
    assert.equal(missionRecordOf(notes), null);
    assert.equal(missionRecordOf(null), null);
    const packed = journal("j1", "Paper Moon", { caliber: 2 }, { inCompendium: true });
    assert.equal(missionRecordOf(packed).caliber, 2, "a compendium copy reads its flag, never the setting");
    assert.deepEqual(
      missionJournals().map(entry => entry.id),
      ["j1", "j2"]
    );
    const play = missionInPlay();
    assert.deepEqual([play.id, play.journal, play.record.state, play.record.caliber], ["j1", paper, "active", 4]);
    assert.equal(missionForDefaults().caliber, 4);
    paper.name = "Paper Moon II";
    assert.equal(missionForDefaults().name, "Paper Moon II", "the name is the journal's here too");
  } finally {
    installed.restore();
  }
});

test("before the first Start, defaults come from the first Planned mission", () => {
  const root = { id: "f1", type: "JournalEntry", flags: { spycraft2: { missionsRoot: true } }, folder: null };
  const bin = { id: "f2", type: "JournalEntry", flags: { spycraft2: { deletedMissions: true } }, folder: null };
  const inner = { id: "f3", type: "JournalEntry", flags: {}, folder: bin };
  const scenes = { id: "f4", type: "Scene", flags: { spycraft2: { missionsRoot: true } }, folder: null };
  const journals = [
    journal("j1", "Salt Line", { caliber: 2, order: 2 }, { folder: root }),
    journal("j2", "Quiet Orchard", { caliber: 3, order: 1 }),
    journal("j5", "Amber Signal", { caliber: 1, order: "first" }),
    journal("j3", "Glass Harbour", { caliber: 5, order: 0 }, { folder: inner }),
    journal("j4", "Iron Vespers", { caliber: 4, order: 0, state: "filed", active: false, ended: false })
  ];
  const installed = world({ mission: defaultMission(), journals, folders: [scenes, bin, root] });
  try {
    assert.equal(missionInPlay(), null);
    assert.equal(missionForDefaults().name, "Quiet Orchard");
    assert.equal(missionForDefaults().caliber, 3);
    assert.deepEqual(
      missionJournals().map(entry => entry.id),
      ["j1", "j2", "j5", "j4"],
      "a mission in the Deleted missions folder is left out"
    );
    assert.equal(missionJournals({ deleted: true }).length, 5);
    assert.equal(missionsRootFolder(), root);
  } finally {
    installed.restore();
  }
  const empty = world({ journals: [] });
  try {
    assert.equal(missionInPlay(), null);
    assert.deepEqual(missionForDefaults(), defaultMissionRecord());
    assert.equal(missionsRootFolder(), null);
    assert.deepEqual(missionJournals(), []);
  } finally {
    empty.restore();
  }
});

test("a mission in play from an older build has no pointer and still reads", () => {
  const installed = world({
    mission: { ...defaultMission(), name: "Glass Wake", active: false, ended: true, missionId: "" }
  });
  try {
    const play = missionInPlay();
    assert.deepEqual([play.id, play.journal, play.record.state, play.record.name], [null, null, "ended", "Glass Wake"]);
  } finally {
    installed.restore();
  }
});
