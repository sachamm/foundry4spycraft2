/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** The Campaign view of the new GC Console: its list rules, New mission, its operations and its templates
 * (docs/design/gc-console.md 6.1, 6.2, 4.2 "Delete…"). All names are invented. */
import test from "node:test";
import assert from "node:assert/strict";
import { createEnvironment, sourceOf } from "./lib/hbs-harness.mjs";
import { defaultMissionRecord, missionRecordProblems } from "../module/apps/gc/missions/record.mjs";
import { SUMMARY_PAGE_ID } from "../module/apps/gc/missions/copies.mjs";
import {
  PLANNED_FOLD,
  TIMELINE_PAGE,
  campaignChoices,
  campaignMissions,
  deleteRefusal,
  journalOpenPage,
  yearsBetween,
  missionSetYear,
  timelineDate,
  missionMenu,
  plannedOrderAfterMove,
  seasonRows,
  shownStartRow,
  teamToSettle
} from "../module/apps/gc/missions/console/campaign/campaign-view.mjs";
import {
  lastTeam,
  newMissionModel,
  newMissionCollides,
  newMissionRecord,
  newMissionRefusal,
  placingWarning,
  newMissionWarning,
  NOTES_MAX,
  lastCaliber,
  notesHTML,
  suggestCode,
  threatLine,
  tidyMissionForm
} from "../module/apps/gc/missions/console/campaign/new-mission.mjs";
import {
  CAMPAIGN_OPS,
  deleteMission,
  placeNewMission,
  reorderMissions,
  restoreMission
} from "../module/apps/gc/missions/console/campaign/campaign-ops.mjs";
import { menuPlace } from "../module/apps/gc/missions/console/campaign/row-menu.mjs";
import {
  detailsChanges,
  detailsNotes,
  detailsSteps,
  detailsValues,
  setStateByHand,
  tidyDetailsForm,
  updateMissionDetails
} from "../module/apps/gc/missions/console/campaign/mission-details.mjs";
import {
  seasonDeletion,
  seasonFormModel,
  seasonFormRefusal,
  seasonEdits,
  seasonFormValues,
  seasonMenu,
  seasonOfForm
} from "../module/apps/gc/missions/console/campaign/season-form.mjs";
import { missionFormOf, newMissionContext } from "../module/apps/gc/missions/console/campaign/new-mission-dialog.mjs";

const record = (change = {}) => ({ ...defaultMissionRecord(), ...change });
const scenes = (count, played = 0) =>
  Object.fromEntries([
    ["i", { sort: 0, kind: "intel", played: played ? { order: 1 } : null }],
    ...Array.from({ length: count }, (_, index) => [
      `s${index}`,
      {
        sort: index + 1,
        kind: "standard",
        title: `Part ${index + 1}`,
        played: index < played ? { order: index + 2 } : null
      }
    ])
  ]);
const SEASONS = {
  s1: { name: "Season 1", qualities: [], sort: 1 },
  s2: { name: "Vienna 1962-63", qualities: ["historical"], historicalYear: "dates", sort: 2 },
  s3: { name: "Berlin 1968", qualities: ["historical"], historicalYear: 1968, sort: 3 }
};
const mission = (id, name, change = {}, extra = {}) => ({ id, name, record: record({ name, ...change }), ...extra });
const WORLD = [
  mission("pm", "Paper Moon", {
    order: 1,
    code: "PM",
    seasonId: "s2",
    date: { year: 1962, month: 10 },
    storyScenes: scenes(4)
  }),
  mission("sl", "Salt Line", { order: 2, code: "SL", seasonId: "s2", date: { year: 1963 } }, { notes: 2 }),
  mission("qo", "Quiet Orchard", { order: 3, code: "QO", seasonId: "s1", date: { year: 1983 } }),
  mission(
    "cl",
    "Cold Lantern",
    {
      state: "filed",
      playedOrder: 2,
      code: "CL",
      seasonId: "s2",
      date: { year: 1962, month: 3 },
      storyScenes: scenes(4, 2)
    },
    { toSettle: 2 }
  ),
  mission("gw", "Glass Wake", { state: "filed", playedOrder: 1, code: "GW", seasonId: "s1", legacy: true }),
  mission("old", "Dropped Thread", { order: 9 }, { deleted: true })
];

test("the list groups missions by state, in planned and played order, with what each row says", () => {
  const list = campaignMissions({ missions: WORLD, seasons: SEASONS, settingId: "cl" });
  assert.equal(list.total, 5);
  assert.equal(list.empty, false);
  assert.deepEqual(
    list.planned.map(row => [row.label, row.chip, row.date, row.detail]),
    [
      ["Paper Moon", "PLANNED", "Oct 1962", "4 story scenes"],
      ["Salt Line", "PLANNED", "1963", "2 notes"],
      ["Quiet Orchard", "PLANNED", "1983", "no plan yet"]
    ]
  );
  assert.equal(list.more, 0);
  assert.deepEqual(list.inPlay, []);
  // Filed and Deleted rows are drawn only once their group is opened.
  assert.deepEqual([list.filed.count, list.filed.rows.length, list.filed.note], [2, 0, "Cold Lantern: 2 to settle"]);
  assert.deepEqual([list.deleted.count, list.deleted.rows.length], [1, 0]);
  const open = campaignMissions({
    missions: WORLD,
    seasons: SEASONS,
    settingId: "cl",
    choices: { filed: true, deleted: true }
  });
  assert.deepEqual(
    open.filed.rows.map(row => [row.name, row.detail, row.undated]),
    [
      ["Glass Wake", "", true],
      ["Cold Lantern", "2 to settle", false]
    ]
  );
  assert.deepEqual(
    open.deleted.rows.map(row => [row.name, row.menu.map(item => item.id)]),
    [["Dropped Thread", ["restore"]]]
  );
  assert.ok(!("record" in open.filed.rows[0]), "rows carry no record into the template");
  assert.equal(open.index.cl.isSetting, true);
});

test("a mission in play shows how far it is, and two missions with one name show their codes", () => {
  const list = campaignMissions({
    missions: [
      mission("a", "Salt Line", { order: 1, code: "SL" }),
      mission("b", "Salt Line", { order: 2, code: "SL2" }),
      mission("c", "Cold Lantern", { state: "active", active: true, storyScenes: scenes(4, 2) })
    ],
    settingId: "c"
  });
  assert.deepEqual(
    list.planned.map(row => row.label),
    ["Salt Line (SL)", "Salt Line (SL2)"]
  );
  assert.deepEqual([list.inPlay[0].chip, list.inPlay[0].detail], ["ACTIVE", "2 of 4 played"]);
});

test("the planned list folds at 7 rows, at 6 beside an in-play row or a Deleted group, at 4 under the guide", () => {
  const many = Array.from({ length: 10 }, (_, index) => mission(`m${index}`, `Mission ${index}`, { order: index + 1 }));
  const plain = campaignMissions({ missions: many });
  assert.deepEqual([plain.planned.length, plain.more, plain.moreLabel], [PLANNED_FOLD.plain, 3, "+3 more"]);
  assert.equal(campaignMissions({ missions: [...many, WORLD[5]] }).planned.length, PLANNED_FOLD.beside);
  assert.equal(campaignMissions({ missions: many, guide: true }).planned.length, PLANNED_FOLD.guide);
  const all = campaignMissions({ missions: many, choices: { allPlanned: true } });
  assert.deepEqual([all.planned.length, all.more], [10, 0]);
});

test("filters by season and decade, and says when nothing matches", () => {
  const list = campaignMissions({ missions: WORLD, seasons: SEASONS, choices: { season: "s2" } });
  assert.deepEqual(
    list.planned.map(row => row.name),
    ["Paper Moon", "Salt Line"]
  );
  assert.deepEqual(
    list.seasonOptions.map(option => [option.label, option.selected]),
    [
      ["All seasons", false],
      ["Season 1", false],
      ["Vienna 1962-63", true]
    ]
  );
  assert.deepEqual(
    list.decadeOptions.map(option => option.label),
    ["All decades", "1960s", "1980s"]
  );
  assert.equal(list.reorder, false, "a filtered list cannot be reordered by hand");
  const eighties = campaignMissions({ missions: WORLD, seasons: SEASONS, choices: { decade: "1980" } });
  assert.deepEqual(
    eighties.planned.map(row => row.name),
    ["Quiet Orchard"]
  );
  const none = campaignMissions({ missions: WORLD, seasons: SEASONS, choices: { season: "s3" } });
  assert.deepEqual([none.noMatch, none.planned.length, none.empty], [true, 0, false]);
  assert.equal(campaignMissions({ missions: [] }).empty, true);
});

test("in-world date order is one timeline with gaps over a year marked, undated last, 25 a page", () => {
  const list = campaignMissions({ missions: WORLD, seasons: SEASONS, choices: { sort: "date" } });
  assert.deepEqual(
    list.timeline.lines.map(line => line.gap ?? line.name),
    ["Cold Lantern", "Paper Moon", "Salt Line", "20 years pass", "Quiet Orchard", "No in-world date", "Glass Wake"]
  );
  assert.equal(list.timeline.paged, false);
  assert.equal(list.planned, undefined);
  const many = Array.from({ length: 60 }, (_, index) =>
    mission(`m${index}`, `Mission ${String(index).padStart(2, "0")}`, { date: { year: 1950 + (index % 30) } })
  );
  const second = campaignMissions({ missions: many, choices: { sort: "date", page: 1 } }).timeline;
  assert.deepEqual(
    [second.lines.filter(line => !line.gap).length, second.pages, second.pageLabel, second.hasPrevious, second.hasNext],
    [TIMELINE_PAGE, 3, "Page 2 of 3", true, true]
  );
  // A stored page past the end (missions were deleted) is shown as the last page, and the buttons count from there.
  const past = campaignMissions({ missions: many, choices: { sort: "date", page: 9 } }).timeline;
  assert.deepEqual([past.page, past.previousPage, past.nextPage, past.hasNext], [2, 1, 2, false]);
  // A chosen decade with no mission left stays in the list, selected, so the filter can be seen and cleared.
  const emptied = campaignMissions({ missions: many, choices: { decade: 1990 } });
  assert.deepEqual(
    emptied.decadeOptions.filter(option => option.selected),
    [{ value: "1990", label: "1990s", selected: true }]
  );
  assert.equal(emptied.noMatch, true);
  assert.equal(campaignChoices({ sort: "nonsense", page: -3 }).sort, "planned");
});

test("a row's menu follows its state", () => {
  const ids = (row, options) => missionMenu(row, options).map(item => item.id);
  assert.deepEqual(ids({ state: "planned", hasMapsFolder: true }, { reorder: true }), [
    "open",
    "details",
    "start",
    "duplicate",
    "export",
    "journal",
    "maps",
    "top",
    "delete"
  ]);
  assert.deepEqual(ids({ state: "planned" }, { reorder: true, first: true }), [
    "open",
    "details",
    "start",
    "duplicate",
    "export",
    "journal",
    "delete"
  ]);
  assert.deepEqual(ids({ state: "filed", isSetting: true }, { canUndoFile: true }), [
    "open",
    "details",
    "duplicate",
    "export",
    "journal",
    "undoFile",
    "delete"
  ]);
  assert.deepEqual(ids({ state: "filed", isSetting: true }), [
    "open",
    "details",
    "duplicate",
    "export",
    "journal",
    "delete"
  ]);
  assert.deepEqual(ids({ state: "active", isSetting: true }), [
    "open",
    "details",
    "duplicate",
    "export",
    "journal",
    "delete"
  ]);
  assert.equal(deleteRefusal({ name: "Paper Moon", state: "planned" }), "");
  assert.match(deleteRefusal({ name: "Cold Lantern", state: "filed", isSetting: true }), /still holds its Undo file/);
  assert.match(deleteRefusal({ name: "Cold Lantern", state: "active", isSetting: true }), /is in play/);
});

test("moving a Planned mission renumbers only what changes", () => {
  const planned = [
    { id: "a", order: 1 },
    { id: "b", order: 2 },
    { id: "c", order: 3 },
    { id: "d", order: 7 }
  ];
  assert.deepEqual(plannedOrderAfterMove(planned, "c", 0), { changes: { c: 1, a: 2, b: 3, d: 4 }, place: 1, of: 4 });
  assert.deepEqual(plannedOrderAfterMove(planned, "a", 1), { changes: { b: 1, a: 2, d: 4 }, place: 2, of: 4 });
  assert.deepEqual(plannedOrderAfterMove(planned, "b", 1).changes, {});
  assert.deepEqual(plannedOrderAfterMove(planned, "a", 99).place, 4);
  assert.deepEqual(plannedOrderAfterMove(planned, "zz", 0), { changes: {}, place: 0, of: 4 });
});

const current = (journals, setting = {}) => ({
  journals,
  setting: { missionId: null, rev: 0, pending: null, ...setting },
  inPlayRecord: {},
  record: null
});
const JOURNALS = [
  { id: "pm", name: "Paper Moon", folderId: "root", record: record({ order: 1 }) },
  { id: "sl", name: "Salt Line", folderId: "root", record: record({ order: 2 }) },
  { id: "qo", name: "Quiet Orchard", folderId: "root", record: record({ order: 3 }) },
  { id: "old", name: "Dropped Thread", folderId: "bin-child", deleted: true, record: record({ order: 4 }) },
  { id: "cl", name: "Cold Lantern", folderId: "root", record: record({ state: "filed", order: 0 }) }
];

test("a Filed mission's team owes until each has a reward that is not reopened, is waived, or is gone", () => {
  const filed = record({
      state: "filed",
      periodKey: "m.1",
      team: ["paid", "owes", "reopened", "waived", "gone"],
      settleWaived: { waived: true }
    }),
    rewards = { paid: { "m%2E1": { xp: 1 } }, owes: {}, reopened: { "m%2E1": { reopened: true } }, waived: {} },
    of = id => rewards[id] ?? null;
  assert.equal(teamToSettle(filed, of), 2);
  assert.equal(teamToSettle(record({ ...filed, state: "planned" }), of), 0);
  assert.equal(teamToSettle(record({ ...filed, periodKey: null }), of), 0);
});

test("a gap is more than a year by the parts both dates have", () => {
  const d = (year, month = null, day = null) => ({ year, month, day });
  assert.deepEqual(yearsBetween(d(1962, 1), d(1963, 12)), { whole: 1 });
  assert.deepEqual(yearsBetween(d(1962, 12, 31), d(1964, 1, 1)), { whole: 1 });
  assert.equal(yearsBetween(d(1962, 6), d(1963, 6)), null);
  assert.equal(yearsBetween(d(1962), d(1963, 12)), null, "a bare year next to the following year");
  assert.deepEqual(yearsBetween(d(1950), d(1970, 3)), { whole: 20 });
  assert.deepEqual(yearsBetween(d(1962, 12), d(1965, 1)), { whole: 2 });
});

test("two missions made at once: the lead gives the newer one a code and a planned place of its own", () => {
  const twins = [
    { id: "a", name: "Ash", record: record({ order: 4, code: "AS" }) },
    { id: "b", name: "Ashes", record: record({ order: 4, code: "AS" }) },
    { id: "f", name: "Filed", record: record({ state: "filed", order: 4, code: "FI" }) }
  ];
  assert.equal(newMissionCollides({ id: "b" }, twins), true);
  assert.equal(newMissionCollides({ id: "f" }, twins), false);
  const placed = placeNewMission(current(twins), { journalId: "b" });
  assert.deepEqual(placed.journals.b.record, { code: "AS2", order: 5 });
  assert.deepEqual(placeNewMission(current(twins), { journalId: "f" }), { result: {} });
});

test("a restored Planned mission does not come back onto a taken place", () => {
  // Delete the first of three, renumber the other two, restore the first.
  const after = [
    { id: "a", name: "A", folderId: "bin", deleted: true, record: record({ order: 1 }) },
    { id: "b", name: "B", folderId: "root", record: record({ order: 1 }) },
    { id: "c", name: "C", folderId: "root", record: record({ order: 2 }) }
  ];
  assert.deepEqual(restoreMission(current(after), { journalId: "a", folderId: "root" }).journals.a, {
    folderId: "root",
    record: { order: 3 }
  });
  // Its code was given away while it was deleted (a collision repair skips deleted missions): it gets another.
  const taken = [
    { id: "a", name: "Ash", folderId: "bin", deleted: true, record: record({ order: 9, code: "AS2" }) },
    { id: "b", name: "Ash", folderId: "root", record: record({ order: 1, code: "AS" }) },
    { id: "c", name: "Ashes", folderId: "root", record: record({ order: 2, code: "AS2" }) }
  ];
  assert.deepEqual(restoreMission(current(taken), { journalId: "a", folderId: "root" }).journals.a, {
    folderId: "root",
    record: { code: "AS3" }
  });
  // A stale Restore (another GC restored or moved it meanwhile) changes nothing.
  const moved = [{ id: "a", name: "A", folderId: "elsewhere", record: record({ order: 1 }) }];
  assert.deepEqual(restoreMission(current(moved), { journalId: "a", folderId: "root" }), {
    result: { from: "elsewhere", already: true }
  });
});

test("a copy whose Intel Phase lost its Briefing page gets a new one; decade 0 is a decade", () => {
  const base = record({ storyScenes: { i: { sort: 0, kind: "intel", notesPageId: "lost" } } }),
    world = { missions: WORLD, seasons: SEASONS, newId: () => "b9" },
    form = { name: "Again", caliber: 1 };
  const mended = newMissionRecord(form, world, base, { pageIds: ["other"] });
  assert.deepEqual([mended.intelId, mended.briefingId, mended.record.storyScenes.i.notesPageId], ["i", "b9", "b9"]);
  assert.equal(newMissionRecord(form, world, base, { pageIds: ["lost"] }).briefingId, null);
  assert.equal(campaignChoices({ decade: "0" }).decade, 0);
  assert.equal(campaignChoices({ decade: "" }).decade, null);
});

test("a season deleted while the dialog was open is refused", () => {
  assert.match(newMissionRefusal({ name: "X", seasonId: "gone" }, { seasons: SEASONS }), /no longer in this world/);
});

test("a mission sits on the timeline at its own date, not at its season's pricing year", () => {
  const fixed = { name: "Sixties", qualities: ["historical"], historicalYear: 1968 },
    flashback = { ...fixed, playedAsFlashback: true },
    dated = record({ date: { year: 1971, month: 5 } });
  assert.deepEqual(timelineDate(dated, fixed), { year: 1971, month: 5, day: null });
  assert.equal(missionSetYear(record({}), fixed), 1968, "undated: the season's year is all there is");
  assert.deepEqual(timelineDate(dated, flashback), { year: 1968, month: null, day: null });
  assert.equal(missionSetYear(record({ ownYear: 1944, date: { year: 1971 } }), fixed), 1944);
});

test("reorderMissions writes each moved mission's planned order and leaves deleted and filed ones alone", () => {
  const changes = reorderMissions(current(JOURNALS), { id: "qo", to: 0 });
  assert.deepEqual(changes.journals, {
    qo: { record: { order: 1 } },
    pm: { record: { order: 2 } },
    sl: { record: { order: 3 } }
  });
  assert.deepEqual(changes.result, { place: 1, of: 3 });
  assert.throws(() => reorderMissions(current(JOURNALS), { id: "cl", to: 0 }), /Only a Planned mission/);
});

test("deleteMission moves the journal to Deleted missions, restoreMission moves it back, the setting's mission is refused", () => {
  assert.deepEqual(deleteMission(current(JOURNALS), { journalId: "pm", folderId: "bin" }), {
    journals: { pm: { folderId: "bin" } },
    result: {
      from: "root",
      undo: { label: "Deleted Paper Moon", op: "restoreMission", args: { journalId: "pm", folderId: "root" } }
    }
  });
  assert.deepEqual(deleteMission(current(JOURNALS), { journalId: "old", folderId: "bin" }), {
    result: { from: "bin-child" }
  });
  assert.throws(
    () =>
      deleteMission(
        { ...current(JOURNALS, { missionId: "cl" }), inPlayRecord: record({ state: "filed" }) },
        { journalId: "cl", folderId: "bin" }
      ),
    /Cold Lantern still holds its Undo file/
  );
  assert.throws(
    () =>
      deleteMission(
        { ...current(JOURNALS, { missionId: "pm" }), inPlayRecord: record({ state: "active", active: true }) },
        { journalId: "pm", folderId: "bin" }
      ),
    /Paper Moon is in play/
  );
  assert.throws(() => deleteMission(current(JOURNALS), { journalId: "gone", folderId: "bin" }), /journal is gone/);
  assert.deepEqual(restoreMission(current(JOURNALS), { journalId: "old", folderId: "root" }), {
    journals: { old: { folderId: "root" } },
    result: { from: "bin-child" }
  });
  for (const name of ["reorderMissions", "deleteMission", "restoreMission"])
    assert.deepEqual(CAMPAIGN_OPS[name].writes, ["journal"]);
  assert.deepEqual(CAMPAIGN_OPS.updateMissionDetails.writes, ["mission", "journal"]);
});

const AGENTS = [
  { id: "k", name: "Ruth Ambler", codename: "Kestrel", level: 5, hasPlayer: true },
  { id: "g", name: "Leo Varga", codename: "Gannet", level: 5, hasPlayer: true },
  { id: "t", name: "Sam Oduya", codename: "Tinker", level: 4, hasPlayer: true },
  { id: "x", name: "Spare", codename: "", level: 3, hasPlayer: false }
];

test("a code is suggested from the name", () => {
  assert.equal(suggestCode("Operation Paper Moon"), "PM");
  assert.equal(suggestCode("Salt Line"), "SL");
  assert.equal(suggestCode("Glasshouse"), "GL");
  assert.equal(suggestCode("The Long Cold Quiet Night"), "TLC");
  assert.equal(suggestCode("  "), "");
});

test("the team defaults to the last mission's, else to every agent a player owns", () => {
  assert.deepEqual(lastTeam({ agents: AGENTS, missions: [] }), ["k", "g", "t"]);
  const missions = [
    mission("a", "First", { state: "filed", playedOrder: 1, team: ["k"] }),
    mission("b", "Second", { state: "filed", playedOrder: 2, team: ["g", "t", "gone"] }),
    mission("c", "Planned", { team: ["x"] })
  ];
  assert.deepEqual(lastTeam({ agents: AGENTS, missions }), ["g", "t"]);
  assert.deepEqual(lastTeam({ agents: AGENTS, missions, settingId: "a" }), ["k"]);
  const later = mission("d", "Deleted later", { state: "filed", playedOrder: 3, team: ["k"] }, { deleted: true });
  assert.deepEqual(lastTeam({ agents: AGENTS, missions: [...missions, later] }), ["g", "t"], "deleted: not asked");
});

test("the Threat Level line shows the sum (p.423) and any adjustment", () => {
  assert.equal(threatLine([5, 5, 4]), "3: career levels 5 + 5 + 4 = 14, divided by 5, rounded up (p.423).");
  assert.equal(
    threatLine([5, 5, 4], 2),
    "5: career levels 5 + 5 + 4 = 14, divided by 5, rounded up (p.423) gives 3, raised by 2."
  );
  assert.equal(
    threatLine([3], -2),
    "1: career levels 3, divided by 5, rounded up (p.423).",
    "held at 1: nothing was lowered"
  );
  assert.match(threatLine([]), /Set at Start/);
});

test("the dialog opens on the season of the mission in Prep, the last team ticked and unowned agents unticked", () => {
  const world = {
    missions: WORLD,
    seasons: SEASONS,
    campaign: { seasonId: "s1" },
    prepMissionId: "pm",
    agents: AGENTS
  };
  const model = newMissionModel(world);
  assert.equal(model.seasonId, "s2");
  assert.equal(newMissionModel({ ...world, prepMissionId: null }).seasonId, "s1");
  assert.deepEqual(
    model.agents.map(agent => [agent.label, agent.ticked, agent.note]),
    [
      ["Kestrel (Ruth Ambler) L5", true, ""],
      ["Gannet (Leo Varga) L5", true, ""],
      ["Tinker (Sam Oduya) L4", true, ""],
      ["Spare L3", false, "(no player; tick to include)"]
    ]
  );
  assert.equal(model.threat, "3: career levels 5 + 5 + 4 = 14, divided by 5, rounded up (p.423).");
  assert.deepEqual(model.copies.map(option => option.label).slice(0, 3), [
    "Blank mission",
    "Cold Lantern (CL)",
    "Dropped Thread"
  ]);
  assert.deepEqual(
    [model.calibers.length, model.months.length, model.adjusts.map(entry => entry.label).join(" ")],
    [5, 13, "-2 -1 0 +1 +2"]
  );
  assert.equal(newMissionModel({ agents: [] }).noAgents, true);
});

test("a form is tidied, refused only without a name, and only warned without a year its season wants", () => {
  const form = missionFormOf({
    name: "  Operation Paper Moon ",
    code: "",
    copyFrom: "",
    seasonId: "s2",
    year: "1962",
    month: "10",
    day: "",
    caliber: "2",
    "team.k": true,
    "team.g": true,
    "team.x": false,
    threatAdjust: "1",
    mapsFolder: true
  });
  assert.deepEqual(form, {
    name: "Operation Paper Moon",
    code: "",
    copyFrom: null,
    seasonId: "s2",
    date: { year: 1962, month: 10, day: null, hour: null },
    caliber: 2,
    team: ["k", "g"],
    threatAdjust: 1,
    mapsFolder: true,
    notes: ""
  });
  assert.equal(newMissionRefusal(form, { seasons: SEASONS }), "");
  assert.equal(newMissionRefusal({ ...form, name: " " }, { seasons: SEASONS }), "A mission needs a name.");
  // Sacha, 2026-12-16: the GC's value stands; the rule only warns.
  assert.equal(newMissionRefusal({ ...form, date: null }, { seasons: SEASONS }), "");
  assert.match(newMissionWarning({ ...form, date: null }, { seasons: SEASONS }), /Vienna 1962-63 takes .* game clock/);
  assert.equal(newMissionWarning({ ...form, date: null }, { seasons: SEASONS }, { ownYear: 1955 }), "");
  assert.equal(newMissionWarning(form, { seasons: SEASONS }), "");
  assert.equal(
    newMissionWarning({ ...form, date: null, seasonId: "s3" }, { seasons: SEASONS }),
    "",
    "a fixed-year season needs no date"
  );
  assert.equal(tidyMissionForm({ caliber: 9, threatAdjust: 7 }).caliber, 1);
  assert.equal(tidyMissionForm({ threatAdjust: 7 }).threatAdjust, 0);
});

test("New mission makes a Planned record that passes the model, last in planned order, with its Intel Phase and Briefing", () => {
  let n = 0;
  const world = {
    missions: WORLD,
    seasons: { ...SEASONS, s2: { ...SEASONS.s2, introMapId: "office" } },
    newId: () => `id${++n}`
  };
  const form = {
    name: "Operation Paper Moon",
    seasonId: "s2",
    date: { year: 1962, month: 10 },
    caliber: 2,
    team: ["k", "g", "t"],
    threatAdjust: 1
  };
  const { record: made, intelId, briefingId } = newMissionRecord(form, world);
  assert.deepEqual(missionRecordProblems(made), []);
  assert.deepEqual(
    [made.state, made.name, made.code, made.seasonId, made.caliber, made.threatAdjust, made.order, made.recordId],
    ["planned", "Operation Paper Moon", "PM2", "s2", 2, 1, 10, "id3"]
  );
  assert.deepEqual(made.date, { year: 1962, month: 10, day: null, hour: null });
  assert.deepEqual(made.team, ["k", "g", "t"]);
  assert.deepEqual(Object.keys(made.storyScenes), [intelId]);
  const intel = made.storyScenes[intelId];
  assert.deepEqual([intel.kind, intel.sort, intel.notesPageId, intel.maps], ["intel", 0, briefingId, ["office"]]);
  assert.equal(newMissionRecord({ ...form, code: "zz" }, world).record.code, "zz");
});

test("Copy from keeps the copied plan and lays the dialog's fields over it", () => {
  const base = record({
    order: 12,
    code: "SL2",
    recordId: "r9",
    copiedFrom: "sl",
    storyScenes: scenes(3),
    caliber: 4,
    team: ["x"]
  });
  const { record: made, intelId } = newMissionRecord(
    { name: "Salt Line again", seasonId: "s1", caliber: 1, team: ["k"] },
    { missions: WORLD, seasons: SEASONS, newId: () => "never" },
    base
  );
  assert.equal(intelId, null);
  // No code typed: it is made from the new name, as the dialog's hint says, not kept from the copy.
  assert.deepEqual(
    [made.name, made.code, made.order, made.recordId, made.copiedFrom, made.caliber, made.seasonId],
    ["Salt Line again", "SLA", 12, "r9", "sl", 1, "s1"]
  );
  assert.deepEqual(made.team, ["k"]);
  assert.equal(Object.keys(made.storyScenes).length, 4);
});

test("Copy from drops a copied fixed Threat Level, and a copy without an Intel Phase gets one", () => {
  const ids = ["i1", "b1"],
    world = { missions: WORLD, seasons: SEASONS, newId: () => ids.shift() },
    form = { name: "Glass Wake again", seasonId: "s1", caliber: 1, team: ["k"] };
  const kept = newMissionRecord(form, world, record({ storyScenes: scenes(3), threatOverride: 20, ownYear: 1955 }));
  assert.deepEqual([kept.record.threatOverride, kept.intelId, kept.briefingId], [null, null, null]);
  assert.equal(kept.record.ownYear, null, "a copied own year would outrank the date typed in the dialog");
  // A legacy source's plan is its page, so its copy arrives with no story scenes at all.
  const bare = newMissionRecord(form, world, record({ order: 7, recordId: "r7", storyScenes: {} })),
    intel = bare.record.storyScenes.i1;
  assert.deepEqual([bare.intelId, bare.briefingId], ["i1", "b1"]);
  assert.deepEqual([intel.kind, intel.notesPageId], ["intel", "b1"]);
  assert.deepEqual([bare.record.order, bare.record.recordId], [7, "r7"], "the copy's own order and id stay");
});

test("season rows say the Historical year, the qualities, the missions and which is in force", () => {
  const rows = seasonRows({
    seasons: SEASONS,
    campaign: { seasonId: "s2" },
    missions: WORLD,
    qualityName: id => (id === "historical" ? "Historical" : id)
  });
  assert.deepEqual(
    rows.map(row => [row.name, row.year, row.qualities, row.missions, row.inForceLabel]),
    [
      ["Season 1", "", "no qualities", "2 missions", ""],
      ["Vienna 1962-63", "each mission's date", "Historical", "3 missions", "in force"],
      ["Berlin 1968", "1968", "Historical", "0 missions", ""]
    ]
  );
});

test("a journal opens at the GC notes, else the Briefing, else the summary; a Filed one at its summary", () => {
  const pages = [{ id: SUMMARY_PAGE_ID }, { id: "brief" }, { id: "notes", flags: { spycraft2: { gcNotes: true } } }];
  const planned = record({ storyScenes: { i: { kind: "intel", notesPageId: "brief" } } });
  assert.equal(journalOpenPage(planned, pages), "notes");
  assert.equal(journalOpenPage(planned, pages.slice(0, 2)), "brief");
  assert.equal(journalOpenPage(planned, pages.slice(0, 1)), SUMMARY_PAGE_ID);
  assert.equal(journalOpenPage({ ...planned, state: "filed" }, pages), SUMMARY_PAGE_ID);
  assert.equal(journalOpenPage(planned, []), null);
});

test("a row's menu opens under its button and stays inside the console", () => {
  const host = { left: 100, top: 0, right: 580, bottom: 752 },
    size = { width: 180, height: 220 };
  assert.deepEqual(menuPlace({ left: 540, right: 576, top: 300, bottom: 336 }, host, size), { left: 296, top: 338 });
  assert.deepEqual(menuPlace({ left: 540, right: 576, top: 700, bottom: 736 }, host, size), { left: 296, top: 478 });
  assert.equal(menuPlace({ left: 100, right: 136, top: 10, bottom: 46 }, host, size).left, 4);
});

/* ---------------------------------------- Mission details ---------------------------------------- */

const PAPER_MOON = record({
  name: "Paper Moon",
  code: "PM",
  seasonId: "s2",
  date: { year: 1962, month: 10 },
  caliber: 2,
  team: ["k", "g", "x"],
  threatAdjust: 1
});
const detailsCurrent = (rec = PAPER_MOON) => ({
  journalId: "pm",
  record: rec,
  seasons: SEASONS,
  journals: [
    { id: "pm", name: "Paper Moon", record: rec },
    { id: "sl", name: "Salt Line", record: record({ code: "SL" }) }
  ]
});

test("Mission details opens on the mission's own values, an unowned team member still ticked", () => {
  const model = newMissionModel(
    { missions: WORLD, seasons: SEASONS, agents: AGENTS },
    detailsValues(PAPER_MOON, "Paper Moon")
  );
  assert.deepEqual(
    [model.name, model.code, model.seasonId, model.year, model.day],
    ["Paper Moon", "PM", "s2", 1962, ""]
  );
  assert.equal(model.months.find(month => month.selected).value, "10");
  assert.equal(model.calibers.find(caliber => caliber.selected).label, "II");
  assert.deepEqual(
    model.agents.map(agent => agent.ticked),
    [true, true, false, true]
  );
  assert.deepEqual([model.adjusted, model.adjusts.find(entry => entry.selected).label], [true, "+1"]);
  assert.match(model.threat, /^4: career levels 5 \+ 5 \+ 3 = 13/);
  const lost = newMissionModel({ seasons: SEASONS, agents: [] }, { seasonId: "gone" });
  assert.deepEqual([lost.seasons[0].label, lost.seasons[0].selected], ["Unknown season", true]);
});

test("the lines of Mission details follow the mission's state and lock nothing", () => {
  assert.deepEqual(detailsNotes(PAPER_MOON), {
    state: "planned",
    lines: [],
    seasonLine: "",
    playLine: "",
    threatFixed: "",
    threatLevel: "",
    stateOptions: [
      { value: "planned", label: "Planned", selected: true },
      { value: "filed", label: "Filed", selected: false }
    ],
    stateLine: ""
  });
  // The mission in play moves by Start, End, Resume and File only.
  const held = detailsNotes(PAPER_MOON, { isSetting: true });
  assert.deepEqual([held.stateOptions, held.stateLine], [null, "State: use End or Resume for the mission in play."]);
  const active = detailsNotes(
    { ...PAPER_MOON, state: "active", active: true, threatLevel: 4 },
    { seasonInForce: "Season 1" }
  );
  assert.equal(active.lines.length, 1);
  assert.equal(active.seasonLine, "The season in force (Season 1) does not change; use Switch… in Prep.");
  assert.match(active.playLine, /GC dice at the next Begin session and who settles/);
  assert.match(active.threatFixed, /^Fixed at Start from the team. Type another/);
  assert.equal(active.threatLevel, 4);
  assert.equal(active.stateOptions, null);
  assert.deepEqual(detailsNotes({ ...PAPER_MOON, state: "filed" }).lines, [
    "Filed. Changes here do not change XP or standing already paid."
  ]);
});

test("a saved form changes only what differs, and a mission in play keeps the Threat Level fixed at Start", () => {
  const form = { ...detailsValues(PAPER_MOON, "Paper Moon"), published: false };
  assert.deepEqual(detailsChanges(PAPER_MOON, "Paper Moon", form), {});
  const edited = {
    ...form,
    name: "Paper Moons",
    caliber: 3,
    team: ["k"],
    ownYear: "1955",
    threatOverride: "6",
    published: true
  };
  assert.deepEqual(detailsChanges(PAPER_MOON, "Paper Moon", edited), {
    name: "Paper Moons",
    ownYear: 1955,
    caliber: 3,
    team: ["k"],
    threatOverride: 6,
    published: true
  });
  const playing = { ...PAPER_MOON, state: "active", active: true };
  assert.deepEqual(Object.keys(detailsChanges(playing, "Paper Moon", { ...edited, threatAdjust: 0 })), [
    "name",
    "ownYear",
    "caliber",
    "team",
    "published"
  ]);
  assert.deepEqual(tidyDetailsForm({ name: "A", ownYear: "", threatOverride: "44" }).threatOverride, null);
});

test("updateMissionDetails writes the name to the journal and the rest to the record, checked", () => {
  const changes = updateMissionDetails(detailsCurrent(), {
    journalId: "pm",
    changes: { name: " Paper Moons ", code: "SL", caliber: 3, team: ["k", "k", ""], threatOverride: 6, published: true }
  });
  assert.equal(changes.name, "Paper Moons");
  assert.deepEqual(changes.record, { code: "SL2", caliber: 3, team: ["k"], published: true, threatOverride: 6 });
  assert.deepEqual(updateMissionDetails(detailsCurrent(), { journalId: "pm", changes: { code: "PM" } }).record, {
    code: "PM"
  });
  assert.throws(
    () => updateMissionDetails(detailsCurrent(), { journalId: "pm", changes: { name: " " } }),
    /needs a name/
  );
  assert.throws(
    () => updateMissionDetails(detailsCurrent(), { journalId: "pm", changes: { caliber: 9 } }),
    /Caliber runs/
  );
  assert.throws(() => updateMissionDetails(detailsCurrent(), { journalId: "pm", changes: { order: 1 } }), TypeError);
  assert.throws(
    () => updateMissionDetails({ ...detailsCurrent(), record: null }, { journalId: "pm" }),
    /journal is gone/
  );
  // A season that follows each mission's date wants one; without it the GC's choice stands (the dialog warns).
  assert.deepEqual(updateMissionDetails(detailsCurrent(), { journalId: "pm", changes: { date: null } }).record, {
    date: null
  });
  assert.deepEqual(
    updateMissionDetails(detailsCurrent(), { journalId: "pm", changes: { date: null, ownYear: 1955 } }).record,
    {
      date: null,
      ownYear: 1955
    }
  );
  // In play: the adjustment and override stay as Start fixed them.
  const playing = detailsCurrent({ ...PAPER_MOON, state: "active", active: true });
  assert.deepEqual(
    updateMissionDetails(playing, { journalId: "pm", changes: { threatAdjust: 2, caliber: 1 } }).record,
    {
      caliber: 1
    }
  );
  const made = { ...PAPER_MOON, ...changes.record };
  assert.deepEqual(missionRecordProblems(made), []);
});

/* ---------------------------------------- seasons ---------------------------------------- */

const QUALITIES = [
  { id: "historical", name: "Historical", page: 407, summary: "Set in a past year." },
  { id: "bleak", name: "Bleak", page: 406, summary: "A harsher campaign." }
];

test("the season form shows the Historical choices of the stored season", () => {
  const fresh = seasonFormModel(null, { qualities: QUALITIES, maps: [{ id: "m1", name: "Control's office" }] });
  assert.deepEqual(
    [fresh.isNew, fresh.name, fresh.historical, fresh.yearDates, fresh.fixedYear],
    [true, "", false, true, ""]
  );
  assert.deepEqual(
    fresh.qualities.map(quality => [quality.label, quality.ticked, quality.historical]),
    [
      ["Bleak (p.406)", false, false],
      ["Historical (p.407)", false, true]
    ]
  );
  assert.deepEqual(
    fresh.maps.map(map => [map.label, map.selected]),
    [
      ["None", true],
      ["Control's office", false]
    ]
  );
  const berlin = seasonFormModel(
    { ...SEASONS.s3, playedAsFlashback: true, introMapId: "m1" },
    { qualities: QUALITIES, maps: [{ id: "m1", name: "Control's office" }] }
  );
  assert.deepEqual(
    [berlin.historical, berlin.yearFixed, berlin.fixedYear, berlin.flashback, berlin.maps[1].selected],
    [true, true, 1968, true, true]
  );
  assert.equal(seasonFormModel(SEASONS.s2, { qualities: QUALITIES }).yearDates, true);
});

test("a season form becomes a season: the year only with Historical, the flashback only with a fixed year", () => {
  const typed = {
    name: " Berlin 1968 ",
    "quality.historical": true,
    "quality.bleak": false,
    yearMode: "fixed",
    fixedYear: "1968",
    flashback: true,
    introMapId: "m1",
    notes: " cold "
  };
  assert.deepEqual(seasonOfForm(typed), {
    name: "Berlin 1968",
    qualities: ["historical"],
    historicalYear: 1968,
    playedAsFlashback: true,
    introMapId: "m1",
    notes: "cold"
  });
  assert.deepEqual(
    [
      seasonOfForm({ ...typed, yearMode: "dates" }).historicalYear,
      seasonOfForm({ ...typed, yearMode: "dates" }).playedAsFlashback
    ],
    ["dates", false]
  );
  const plain = seasonOfForm({ ...typed, "quality.historical": false, "quality.bleak": true });
  assert.deepEqual([plain.qualities, plain.historicalYear, plain.playedAsFlashback], [["bleak"], null, false]);
  assert.equal(seasonFormRefusal(typed), "");
  assert.equal(seasonFormRefusal({ ...typed, name: "" }), "Give the season a name.");
  assert.match(seasonFormRefusal({ ...typed, fixedYear: "sixty" }), /whole year/);
  assert.equal(seasonFormRefusal({ ...typed, fixedYear: "", yearMode: "dates" }), "");
});

test("a season in force or the last one is not deleted, and one in use moves its missions first", () => {
  const world = { seasons: SEASONS, campaign: { seasonId: "s1" }, missions: WORLD };
  assert.match(seasonDeletion("s1", world).refusal, /Season 1 is the season in force/);
  const vienna = seasonDeletion("s2", world);
  assert.deepEqual([vienna.refusal, vienna.missions, vienna.moveLine], ["", 3, "Move its 3 missions to"]);
  assert.deepEqual(
    vienna.moveTo.map(entry => entry.label),
    ["Season 1", "Berlin 1968"]
  );
  assert.deepEqual([seasonDeletion("s3", world).missions, seasonDeletion("s3", world).moveLine], [0, ""]);
  assert.match(seasonDeletion("s1", { seasons: { s1: SEASONS.s1 }, campaign: {} }).refusal, /only season/);
  assert.match(seasonDeletion("gone", world).refusal, /no longer in this world/);
  assert.deepEqual(
    seasonMenu({ inForce: false }).map(item => item.id),
    ["edit", "switch", "delete"]
  );
  assert.deepEqual(
    seasonMenu({ inForce: true }).map(item => item.id),
    ["edit", "delete"]
  );
});

/* ---------------------------------------- templates ---------------------------------------- */

const VIEW = "systems/spycraft2/templates/apps/gc/missions/campaign/campaign.hbs";
const DIALOG = "systems/spycraft2/templates/apps/gc/missions/campaign/new-mission.hbs";
const SEASON = "systems/spycraft2/templates/apps/gc/missions/campaign/season.hbs";
/** Every `t.<key>` the view's template prints, as "[key]", so a test can see where each string lands. */
const T = Object.fromEntries([...sourceOf(VIEW).matchAll(/\bt\.(\w+)/g)].map(([, key]) => [key, `[${key}]`]));
const draw = (path, context) => createEnvironment().render(path, context, { root: context });

test("the view draws one filled button, each group once and a menu per row", () => {
  const list = campaignMissions({
    missions: WORLD,
    seasons: SEASONS,
    settingId: "cl",
    choices: { filed: true, deleted: true }
  });
  const html = draw(VIEW, {
    list,
    seasonList: seasonRows({ seasons: SEASONS, campaign: { seasonId: "s1" }, missions: WORLD }),
    start: { id: "pm", label: "Start Paper Moon…", filled: true },
    newFilled: false,
    open: { missions: true, seasons: true },
    t: T
  });
  assert.equal(html.match(/gc-primary/g)?.length, 1);
  assert.match(
    html,
    /class="gc-campaign-start gc-primary"\s+data-action="startMission" data-key="pm" data-mission-id="pm"/
  );
  assert.equal(html.match(/data-action="missionMenu"/g)?.length, 5);
  assert.equal(html.match(/data-action="restoreMission"/g)?.length, 1);
  assert.match(html, /data-grid="planned"\s+data-reorder="reorderMission"/);
  assert.equal(html.match(/role="grid"/g)?.length, 4);
  assert.equal(html.match(/data-action="seasonMenu"/g)?.length, 3);
  assert.equal(html.match(/data-action="newSeason"/g)?.length, 1);
  // A summary holds text only (plan 5.1): no control sits inside one.
  for (const summary of html.match(/<summary>[\s\S]*?<\/summary>/g))
    assert.doesNotMatch(summary, /<button|<select|<input/);
});

test("the empty view says what a mission is and fills New mission", () => {
  const html = draw(VIEW, {
    list: campaignMissions({ missions: [] }),
    seasonList: [],
    start: null,
    newFilled: true,
    t: T
  });
  assert.match(html, /\[empty\]/);
  assert.match(html, /class="gc-primary" data-action="newMission"/);
  assert.doesNotMatch(html, /data-campaign-choice/);
});

test("with only deleted missions the empty view still offers Deleted and its Restore", () => {
  const list = campaignMissions({
    missions: [mission("gone", "Gone Dark", { state: "planned" }, { deleted: true })],
    choices: { deleted: true }
  });
  assert.equal(list.empty, true);
  const html = draw(VIEW, { list, seasonList: [], start: null, newFilled: true, t: T });
  assert.match(html, /\[empty\]/);
  assert.match(html, /data-campaign-group="deleted"/);
  assert.match(html, /data-action="restoreMission"\s+data-key="gone"/);
  assert.doesNotMatch(html, /data-campaign-choice=/);
});

test("the date order draws its gaps and page buttons", () => {
  const many = Array.from({ length: 30 }, (_, index) =>
    mission(`m${index}`, `Mission ${index}`, { date: { year: 1950 + index * 3 } })
  );
  const html = draw(VIEW, {
    list: campaignMissions({ missions: many, choices: { sort: "date" } }),
    seasonList: [],
    start: null,
    newFilled: false,
    open: { missions: true, seasons: true },
    t: T
  });
  assert.match(html, /data-grid="timeline"/);
  assert.ok(html.includes("3 years pass"));
  assert.match(html, /data-action="missionsPage" data-page="0"\s+disabled/);
  assert.match(html, /data-action="missionsPage" data-page="1"\s*>/);
});

test("a deleted row's name is not a button, and with only Filed missions New mission is the filled button", () => {
  const list = campaignMissions({
    missions: [
      mission("cl", "Cold Lantern", { state: "filed", playedOrder: 1 }),
      mission("gone", "Gone Dark", {}, { deleted: true })
    ],
    choices: { filed: true, deleted: true }
  });
  const html = draw(VIEW, { list, seasonList: [], start: null, newFilled: true, t: T });
  assert.match(html, /class="gc-primary"\s+data-action="newMission"/);
  assert.match(html, /data-action="openMission" data-key="cl"/);
  assert.doesNotMatch(html, /data-action="openMission" data-key="gone"/);
  assert.match(html, /data-key="gone"[^>]*data-deleted/);
});

test("the New mission dialog draws every field once, with Name first", () => {
  const context = newMissionContext(
    { missions: WORLD, seasons: SEASONS, campaign: { seasonId: "s2" }, agents: AGENTS },
    "u1"
  );
  const html = draw(DIALOG, context);
  for (const name of [
    "name",
    "code",
    "copyFrom",
    "seasonId",
    "year",
    "month",
    "day",
    "caliber",
    "threatAdjust",
    "mapsFolder"
  ])
    assert.equal(html.match(new RegExp(`name="${name}"`, "g"))?.length, 1, name);
  assert.equal(html.match(/name="team\./g)?.length, 4);
  assert.equal(html.match(/data-sc2-first/g)?.length, 1);
  assert.match(html, /name="name"[^>]*data-sc2-first/);
  assert.match(html, /value="s2" selected\s+data-needs-year="true"/);
  assert.match(html, /name="team\.x" data-level="3">/);
  assert.match(html, /name="team\.k" data-level="5" checked>/);
});

test("the timeline puts a year before its months and a month before its days, whatever the names", () => {
  const rows = [
    mission("a", "Alpha", { date: { year: 1962, month: 10, day: 20 } }),
    mission("b", "Beta", { date: { year: 1962, month: 10 } }),
    mission("c", "Gamma", { date: { year: 1962, month: 10, day: 5 } }),
    mission("d", "Delta", { date: { year: 1962 } })
  ];
  const list = campaignMissions({ missions: rows, choices: { sort: "date" } });
  assert.deepEqual(
    list.timeline.lines.map(line => line.name),
    ["Delta", "Beta", "Gamma", "Alpha"]
  );
});

test("a season filter whose season was deleted is no filter", () => {
  const list = campaignMissions({ missions: WORLD, seasons: SEASONS, choices: { season: "gone" } });
  assert.equal(list.noMatch, false);
  assert.equal(list.seasonOptions[0].selected, true);
  assert.deepEqual(
    list.planned.map(row => row.name),
    ["Paper Moon", "Salt Line", "Quiet Orchard"]
  );
});

test("New mission end to end: the dialog's answer, cancel, the journal made, its Briefing page and Intel Phase", async () => {
  const { askNewMission } = await import("../module/apps/gc/missions/console/campaign/new-mission-dialog.mjs");
  const { createMission } = await import("../module/apps/gc/missions/console/campaign/create.mjs");
  let n = 0;
  const made = { folders: [], journals: [] };
  const saved = { foundry: globalThis.foundry, game: globalThis.game, CONST: globalThis.CONST, ui: globalThis.ui };
  globalThis.CONST = { DOCUMENT_OWNERSHIP_LEVELS: { NONE: 0 }, JOURNAL_ENTRY_PAGE_FORMATS: { HTML: 1 } };
  globalThis.game = { folders: made.folders, journal: { get: () => null } };
  globalThis.foundry = {
    ...(saved.foundry ?? {}),
    utils: { ...(saved.foundry?.utils ?? {}), randomID: () => `id${++n}` },
    applications: { handlebars: { renderTemplate: async (path, context) => draw(path, context) } },
    documents: {
      Folder: {
        implementation: {
          create: async data => {
            const folder = { id: `f${made.folders.length + 1}`, contents: [], ...data };
            made.folders.push(folder);
            return folder;
          }
        }
      },
      JournalEntry: {
        implementation: {
          create: async (data, options) => {
            const journal = { id: `j${made.journals.length + 1}`, ...data, options };
            made.journals.push(journal);
            return journal;
          }
        }
      }
    }
  };
  try {
    const world = { missions: WORLD, seasons: SEASONS, campaign: { seasonId: "s1" }, agents: AGENTS };
    // Cancel: no answer, nothing made.
    const cancelled = await askNewMission(world, { mapsNote: null, dialog: async () => null });
    assert.equal(cancelled, null);
    // The maps workstream's note on where the folder goes is printed under the tick.
    await askNewMission(world, {
      mapsNote: "Made at the top level.",
      dialog: async options => (assert.match(options.content, /<p class="hint">Made at the top level\.<\/p>/), null)
    });
    // Submit: the dialog's OK callback reads the form as the browser hands it over.
    const form = await askNewMission(world, {
      mapsNote: null,
      dialog: async options => {
        assert.match(options.content, /name="name"[^>]*data-sc2-first/);
        const values = { name: " Paper Moon ", code: "", copyFrom: "", seasonId: "s1", caliber: "2", "team.k": true };
        assert.equal(options.validate(values), null);
        assert.equal(options.validate({ ...values, name: "" }), "A mission needs a name.");
        const elements = Object.entries(values).map(([name, value]) =>
          typeof value === "boolean" ? { name, type: "checkbox", checked: value } : { name, type: "text", value }
        );
        return options.ok.callback({}, { form: { elements } });
      }
    });
    assert.deepEqual([form.name, form.caliber, form.team, form.mapsFolder], ["Paper Moon", 2, ["k"], false]);
    const journal = await createMission(form, { ...world, missions: WORLD });
    assert.equal(made.journals.length, 1);
    assert.equal(journal.name, "Paper Moon");
    assert.equal(journal.folder, made.folders[0].id, "made in the Missions folder, made on first use");
    assert.equal(made.folders[0].flags.spycraft2.missionsRoot, true);
    assert.deepEqual(journal.options, { keepEmbeddedIds: true, spycraft2: { keepRecord: true } });
    assert.equal(made.folders.length, 1, "no maps folder: the tick was off");
    const mission = journal.flags.spycraft2.mission,
      [intelId, intel] = Object.entries(mission.storyScenes).find(([, scene]) => scene.kind === "intel");
    assert.ok(intelId);
    assert.deepEqual(
      journal.pages.map(page => [page._id, page.name, page.ownership.default]),
      [[intel.notesPageId, "Briefing", 0]]
    );
    assert.deepEqual([mission.code, mission.caliber, mission.team, mission.state], ["PM2", 2, ["k"], "planned"]);
    assert.equal(mission.mapsFolderId ?? null, null);
    // With the tick on, the maps workstream makes the folder once the journal exists; a failure only warns.
    const asked = [],
      warned = [];
    globalThis.ui = { notifications: { warn: text => warned.push(text) } };
    const withMaps = await createMission({ ...form, name: "Glass Road", mapsFolder: true }, world, {
      maps: { makeMapsFolder: async (journalId, options) => (asked.push([journalId, options.name]), "f9") }
    });
    assert.deepEqual(asked, [[withMaps.id, "Glass Road"]]);
    assert.equal(warned.length, 0);
    const consoleError = console.error;
    console.error = () => {};
    try {
      const noFolder = await createMission({ ...form, name: "Cold Iron", mapsFolder: true }, world, {
        maps: { makeMapsFolder: async () => null }
      });
      assert.equal(noFolder.name, "Cold Iron");
      assert.match(warned[0], /Cold Iron was made, but its maps folder was not/);
    } finally {
      console.error = consoleError;
    }
    // A form the rules refuse never reaches Foundry.
    const journalsBefore = made.journals.length;
    await assert.rejects(() => createMission({ name: "" }, world), /needs a name/);
    assert.equal(made.journals.length, journalsBefore);
    // Notes typed under More details go to a GC notes page nobody else sees; the Briefing stays empty.
    const noted = await createMission({ ...form, name: "Salt Run", notes: "Safe house <b>&</b>" }, world);
    const gcPage = noted.pages.find(page => page.flags?.spycraft2?.gcNotes);
    assert.equal(gcPage.ownership.default, 0);
    assert.match(gcPage.text.content, /Safe house &lt;b&gt;&amp;&lt;\/b&gt;/);
    assert.equal(noted.pages.find(page => page.name === "Briefing").text?.content ?? "", "");
    // A copy source moved to Deleted missions while the dialog was open is refused before any folder is made.
    const folders = made.folders.length;
    globalThis.game.journal.get = id => (id === "pm" ? { id, flags: { spycraft2: { mission: PAPER_MOON } } } : null);
    await assert.rejects(
      () => createMission({ ...form, copyFrom: "pm" }, { ...world, missions: [{ id: "pm", deleted: true }] }),
      /copy from is gone/
    );
    assert.equal(made.folders.length, folders);
  } finally {
    Object.assign(globalThis, saved);
  }
});

test("Mission details lists the Scene folders by path, keeps an unknown one, and reads the pick", async () => {
  const saved = globalThis.foundry;
  globalThis.foundry = { ...(saved ?? {}), utils: saved?.utils ?? { randomID: () => "id" } };
  try {
    const { mapsFolderOptions, detailsFormOf } =
      await import("../module/apps/gc/missions/console/campaign/mission-details-dialog.mjs");
    const folders = [
      { id: "m", name: "Missions", parentId: null },
      { id: "pm", name: "Paper Moon", parentId: "m" },
      { id: "x", name: "Atlas", parentId: null }
    ];
    assert.deepEqual(
      mapsFolderOptions(folders, "pm").map(option => [option.value, option.label, option.selected]),
      [
        ["", "No maps folder", false],
        ["x", "Atlas", false],
        ["m", "Missions", false],
        ["pm", "Missions › Paper Moon", true]
      ]
    );
    const lost = mapsFolderOptions(folders, "gone");
    assert.deepEqual(
      lost.find(option => option.selected),
      { value: "gone", label: "Unknown folder", selected: true }
    );
    assert.equal(mapsFolderOptions(folders, null)[0].selected, true);
    assert.equal(detailsFormOf({ name: "A", mapsFolderId: "" }).mapsFolderId, "");
    assert.equal(detailsFormOf({ name: "A" }).mapsFolderId, null);
  } finally {
    globalThis.foundry = saved;
  }
});

test("Duplicate brings a filed mission's maps folder along only while the offer stands", async () => {
  const { unfileForCopy } = await import("../module/apps/gc/missions/console/campaign/copy-maps.mjs");
  const copy = { id: "c", name: "Paper Moon 2" };
  const calls = [];
  const maps = (offer, moved = true) => ({
    unfileMapsFor: () => offer,
    moveMapsFolderOutOfFiled: async folderId => (calls.push(["move", folderId]), moved)
  });
  const run = async (name, args) => (calls.push([name, args.journalId, args.folderId]), { ok: true });
  const offered = { offered: true, ticked: true, folderId: "f1" };
  assert.equal(await unfileForCopy(maps(offered), run, { sourceId: "pm", folderId: "f1", copy }), null);
  assert.deepEqual(calls, [
    ["move", "f1"],
    ["setMapsFolder", "c", "f1"]
  ]);
  // Another GC changed the source's folder while the dialog was open: nothing moves.
  calls.length = 0;
  const changed = await unfileForCopy(maps({ ...offered, folderId: "f2" }), run, {
    sourceId: "pm",
    folderId: "f1",
    copy
  });
  assert.match(changed, /changed meanwhile/);
  assert.deepEqual(calls, []);
  assert.match(await unfileForCopy(maps({ offered: false }), run, { sourceId: "pm", folderId: "f1", copy }), /changed/);
  // The move did not happen: no link, a warning.
  assert.match(
    await unfileForCopy(maps(offered, false), run, { sourceId: "pm", folderId: "f1", copy }),
    /stayed in Filed/
  );
  assert.deepEqual(calls, [["move", "f1"]]);
  // The folder moved but the link was called off: the GC is told to check it.
  const cancelled = async () => ({ cancelled: true });
  assert.match(
    await unfileForCopy(maps(offered), cancelled, { sourceId: "pm", folderId: "f1", copy }),
    /left Filed, but Paper Moon 2 may not link it yet/
  );
  const refused = async () => ({ ok: false, message: "Refused." });
  assert.equal(await unfileForCopy(maps(offered), refused, { sourceId: "pm", folderId: "f1", copy }), "Refused.");
});

test("Mission details sends a maps folder only when the GC changed it, never over another GC's change", async () => {
  const { sendMapsFolder } = await import("../module/apps/gc/missions/console/campaign/copy-maps.mjs");
  const sent = [];
  const run = async (name, args) => (sent.push([name, args.folderId]), { ok: true });
  const base = { journalId: "pm", name: "Paper Moon", before: "f1" };
  assert.equal(await sendMapsFolder(run, () => "f1", { ...base, picked: null }), "unchanged");
  assert.equal(await sendMapsFolder(run, () => "f1", { ...base, picked: "f1" }), "unchanged");
  assert.equal(await sendMapsFolder(run, () => "f1", { ...base, picked: "f2" }), "saved");
  assert.equal(await sendMapsFolder(run, () => "f1", { ...base, picked: "" }), "saved");
  assert.deepEqual(sent, [
    ["setMapsFolder", "f2"],
    ["setMapsFolder", null]
  ]);
  const stale = await sendMapsFolder(run, () => "f9", { ...base, picked: "f2" });
  assert.match(stale.refused, /Paper Moon's maps folder was changed while the dialog was open/);
  assert.equal(sent.length, 2);
  assert.equal(
    await sendMapsFolder(
      async () => ({ cancelled: true }),
      () => "f1",
      { ...base, picked: "f2" }
    ),
    "cancelled"
  );
  assert.deepEqual(
    await sendMapsFolder(
      async () => ({ ok: false, message: "No." }),
      () => "f1",
      { ...base, picked: "f2" }
    ),
    {
      refused: "No."
    }
  );
});

test("Agents show open critical injuries; an NPC dragged onto an organization is read from Foundry's drag data", async () => {
  const { agentRows, injuriesLabel } = await import("../module/apps/gc/missions/console/campaign/agents-view.mjs");
  const { droppedActorUuid } = await import("../module/apps/gc/missions/console/campaign/campaign-view.mjs");
  assert.deepEqual([0, 1, 2, null, -1, 1.5].map(injuriesLabel), ["", "1 injury", "2 injuries", "", "", ""]);
  const { rows } = agentRows({
    agents: [
      { id: "k", name: "Kestrel", openInjuries: 2 },
      { id: "g", name: "Gannet", openInjuries: 0 }
    ]
  });
  assert.deepEqual(
    rows.map(row => [row.id, row.injuries]),
    [
      ["g", ""],
      ["k", "2 injuries"]
    ]
  );
  assert.equal(droppedActorUuid(JSON.stringify({ type: "Actor", uuid: "Actor.abc" })), "Actor.abc");
  assert.equal(droppedActorUuid(JSON.stringify({ type: "Item", uuid: "Item.x" })), null);
  assert.equal(droppedActorUuid(JSON.stringify({ type: "spycraft2.mission", id: "pm" })), null);
  assert.equal(droppedActorUuid("not json"), null);
  assert.equal(droppedActorUuid(""), null);
});

test("Campaign redraws when a journal's mission flag is cleared, not for other journals", async () => {
  const { journalUpdateRedraws } = await import("../module/apps/gc/missions/console/campaign/world.mjs");
  const plain = { id: "j", flags: {} };
  assert.equal(journalUpdateRedraws(plain, { flags: { spycraft2: { "-=mission": null } } }), true);
  assert.equal(journalUpdateRedraws(plain, { flags: { "-=spycraft2": null } }), true);
  assert.equal(journalUpdateRedraws(plain, { name: "Lore" }), false);
  assert.equal(journalUpdateRedraws({ ...plain, pack: "world.x" }, { flags: { spycraft2: {} } }), false);
  assert.equal(journalUpdateRedraws({ id: "m", flags: { spycraft2: { mission: {} } } }, { name: "x" }), true);
});

test("Start names the first Planned mission only while the filters show it, by the row's label", () => {
  const twins = campaignMissions({
    missions: [
      mission("a", "Salt Line", { order: 1, code: "SL" }),
      mission("b", "Salt Line", { order: 2, code: "SL2" })
    ]
  });
  assert.equal(shownStartRow(twins, "a").label, "Salt Line (SL)");
  const filtered = campaignMissions({ missions: WORLD, seasons: SEASONS, choices: { season: "s2" } });
  const hidden = WORLD.find(row => !filtered.planned.some(shown => shown.id === row.id) && row.record?.order);
  assert.ok(hidden, "the fixture hides a Planned mission under the season filter");
  assert.equal(shownStartRow(filtered, hidden.id), null);
  assert.equal(shownStartRow(filtered, filtered.planned[0].id).id, filtered.planned[0].id);
  assert.equal(shownStartRow(filtered, null), null);
});

test("a just-made mission the lead did not place is still made, and the GC is told how to put it right", () => {
  assert.match(placingWarning("Salt Line", null), /^Salt Line was made, but it may share a code/);
  assert.match(placingWarning("Salt Line", { error: new Error("lost") }), /drag its row into place/);
  assert.equal(placingWarning("Salt Line", { ok: true }), "");
});

test("first-use folders are made once on a client when two creates ask together", async () => {
  const { folderOnce } = await import("../module/apps/gc/missions/console/campaign/create.mjs");
  let made = 0,
    folder = null;
  const make = async () => {
    await new Promise(resolve => setTimeout(resolve, 5));
    folder = { id: `f${++made}` };
    return folder;
  };
  const [a, b] = await Promise.all([folderOnce("t", () => folder, make), folderOnce("t", () => folder, make)]);
  assert.equal(made, 1);
  assert.equal(a, b);
  assert.equal(await folderOnce("t", () => folder, make), a, "a later ask finds the folder");
  assert.equal(made, 1);
});

test("Mission details draws the same form with its own fields, no Copy from, and starts at the field asked for", () => {
  const world = { missions: WORLD, seasons: SEASONS, campaign: { seasonId: "s1" }, agents: AGENTS };
  const context = {
    ...newMissionContext(world, "u2", detailsValues(PAPER_MOON, "Paper Moon")),
    first: { caliber: true },
    details: { ...detailsNotes({ ...PAPER_MOON, state: "filed" }), ownYear: 1955, threatOverride: "", published: true }
  };
  const html = draw(DIALOG, context);
  for (const name of [
    "name",
    "code",
    "seasonId",
    "year",
    "caliber",
    "ownYear",
    "threatAdjust",
    "threatOverride",
    "published"
  ])
    assert.equal(html.match(new RegExp(`name="${name}"`, "g"))?.length, 1, name);
  assert.doesNotMatch(html, /name="copyFrom"|name="mapsFolder"/);
  assert.equal(html.match(/data-sc2-first/g)?.length, 1);
  assert.match(html, /name="caliber"[^>]*data-sc2-first/);
  assert.match(html, /name="name" value="Paper Moon"/);
  assert.match(html, /name="ownYear" value="1955"/);
  assert.match(html, /name="published" checked/);
  assert.ok(html.includes("Filed. Changes here do not change XP or standing already paid."));
  // In play the Threat Level Start fixed is a field the GC may type over, with no adjustment to make.
  const playing = draw(DIALOG, {
    ...context,
    details: {
      ...detailsNotes({ ...PAPER_MOON, state: "active", active: true, threatLevel: 4 }),
      ownYear: "",
      published: false
    }
  });
  assert.doesNotMatch(playing, /name="threatAdjust"|name="threatOverride"/);
  assert.match(playing, /name="threatLevel" value="4"/);
  assert.ok(playing.includes("Fixed at Start from the team."));
});

test("the season dialog draws each quality once and hides the Historical block until Historical is ticked", () => {
  const T2 = Object.fromEntries([...sourceOf(SEASON).matchAll(/\bt\.(\w+)/g)].map(([, key]) => [key, `[${key}]`]));
  const fresh = draw(SEASON, { ...seasonFormModel(null, { qualities: QUALITIES }), t: T2 });
  assert.equal(fresh.match(/name="quality\./g)?.length, 2);
  assert.match(fresh, /class="gc-season-year" hidden/);
  assert.match(fresh, /name="quality\.historical"\s+data-historical="true"/);
  const berlin = draw(SEASON, { ...seasonFormModel(SEASONS.s3, { qualities: QUALITIES }), t: T2 });
  assert.doesNotMatch(berlin, /class="gc-season-year" hidden/);
  assert.match(berlin, /name="yearMode" value="fixed" checked/);
  assert.match(berlin, /name="fixedYear" value="1968"/);
});

test("New mission starts from the last mission's Caliber and team, and its notes go on the GC notes page", () => {
  const world = { missions: WORLD, seasons: SEASONS, campaign: { seasonId: "s1" }, agents: AGENTS };
  assert.equal(lastCaliber({ missions: WORLD }), 1);
  const calibrated = WORLD.map(entry =>
    entry.id === "cl" ? { ...entry, record: { ...entry.record, caliber: 3 } } : entry
  );
  assert.equal(lastCaliber({ missions: calibrated }), 3);
  assert.deepEqual(
    newMissionModel({ ...world, missions: calibrated }).calibers.filter(option => option.selected),
    [{ value: "3", label: "III", selected: true }]
  );
  // Name and Enter: nothing else is needed.
  const quick = missionFormOf({ name: "Paper Moon", notes: "Swap the film.\r\n\r\nThe courier <b>lies</b>.\nAlways." });
  assert.equal(newMissionRefusal(quick, world), "");
  assert.equal(quick.notes, "Swap the film.\n\nThe courier <b>lies</b>.\nAlways.");
  assert.equal(notesHTML(quick.notes), "<p>Swap the film.</p><p>The courier &lt;b&gt;lies&lt;/b&gt;.<br>Always.</p>");
  assert.equal(notesHTML("  "), "");
  assert.equal(tidyMissionForm({ notes: "x".repeat(NOTES_MAX + 10) }).notes.length, NOTES_MAX);
  assert.equal("notes" in tidyDetailsForm({ name: "A", notes: "x" }), false);
});

test("the New mission form folds what is optional under More details; Mission details shows it all", () => {
  const world = { missions: WORLD, seasons: SEASONS, campaign: { seasonId: "s1" }, agents: AGENTS };
  const html = draw(DIALOG, newMissionContext(world, "u1"));
  const more = html.slice(html.indexOf('<details class="gc-mission-more"'));
  for (const name of ["code", "copyFrom", "year", "notes", "mapsFolder"])
    assert.match(more, new RegExp(`name="${name}"`), name);
  const top = html.slice(0, html.indexOf('<details class="gc-mission-more"'));
  for (const name of ["name", "seasonId", "caliber", "team.k"])
    assert.match(top, new RegExp(`name="${name.replace(".", "\\.")}"`), name);
  assert.match(top, /name="name"[^>]*data-sc2-first/);
  // A season that wants each mission's date carries its warning for the live line.
  assert.match(html, /data-needs-year="true" data-year-warning="Vienna 1962-63 takes/);
  assert.doesNotMatch(html, /required(?! data-sc2-first)[^>]*name="year"|name="year"[^>]*required/);
  // Closed unless this client last left it open.
  assert.match(html, /<details class="gc-mission-more"><summary>/);
  const open = draw(DIALOG, { ...newMissionContext(world, "u1"), moreOpen: true });
  assert.match(open, /<details class="gc-mission-more" open><summary>/);
});

test("setStateByHand marks a mission filed or Planned again, never the mission in play, with an Undo that restores", () => {
  const filed = record({
    name: "Cold Lantern",
    state: "filed",
    playedOrder: 4,
    code: "CL",
    order: 2,
    recordId: "r-cl",
    mapsFolderId: "maps",
    storySceneXP: { a: 300 },
    storyScenes: scenes(2, 2)
  });
  const world = (rec, extra = {}) => ({
    journalId: "cl",
    record: rec,
    setting: { missionId: "pm" },
    journals: [
      { id: "cl", record: rec },
      { id: "sl", record: record({ code: "SL", order: 5 }) },
      { id: "gw", record: record({ state: "filed", playedOrder: 7 }) }
    ],
    ...extra
  });
  const back = setStateByHand(world(filed), { journalId: "cl", state: "planned" });
  const next = { ...filed, ...back.record };
  for (const [key, value] of Object.entries(back.record)) if (value === undefined) delete next[key];
  assert.equal(next.state, "planned");
  assert.deepEqual([next.code, next.mapsFolderId, next.recordId, next.order], ["CL", "maps", "r-cl", 6]);
  assert.equal(next.playedOrder, null);
  assert.deepEqual(back.result.undo.args, { journalId: "cl", state: "filed", restore: filed });
  // Undo puts the record back as it was.
  const undone = setStateByHand(world(next), back.result.undo.args);
  const restored = { ...next, ...undone.record };
  for (const [key, value] of Object.entries(undone.record)) if (value === undefined) delete restored[key];
  assert.deepEqual(restored, filed);
  assert.equal(back.result.undo.label, "Cold Lantern made Planned again");
  // Another mission took its played place meanwhile: it comes back last (gw holds 7, so 8), never sharing 4.
  const taken = world(next, {
    journals: [
      { id: "cl", record: next },
      { id: "sl", record: record({ state: "filed", playedOrder: 4 }) },
      { id: "gw", record: record({ state: "filed", playedOrder: 7 }) }
    ]
  });
  assert.equal(setStateByHand(taken, back.result.undo.args).record.playedOrder, 8);
  // A mission in play holds its played place from Start: 4 is taken by pm, and the next free is after its 9.
  const inPlay = world(next, {
    inPlayRecord: record({ state: "active", active: true, playedOrder: 9 }),
    journals: [
      { id: "cl", record: next },
      { id: "pm", record: record({ state: "active", active: true, playedOrder: 4 }) },
      { id: "gw", record: record({ state: "filed", playedOrder: 7 }) }
    ]
  });
  assert.equal(setStateByHand(inPlay, back.result.undo.args).record.playedOrder, 10);
  // Pressed twice, or after another GC filed it by hand again: refused, so their step is not overwritten.
  assert.throws(() => setStateByHand(world(filed), back.result.undo.args), /Cold Lantern is already Filed/);

  const planned = record({ name: "Salt Line", code: "SL" });
  const marked = setStateByHand(world(planned), { journalId: "cl", state: "filed" });
  assert.deepEqual(marked.record, { state: "filed", active: false, ended: false, playedOrder: 8, periodKey: null });
  assert.equal(marked.result.undo.label, "Salt Line marked as filed by hand");
  // Filed by hand, made Planned again, then played and filed: the first Undo would wipe that play, so it is refused.
  const playedSince = record({ name: "Salt Line", state: "filed", playedOrder: 9, periodKey: "p9" });
  assert.throws(() => setStateByHand(world(playedSince), marked.result.undo.args), /played and filed since/);
  // Still filed by hand (no periodKey): the Undo goes through.
  const byHand = { ...planned, ...marked.record };
  assert.equal(setStateByHand(world(byHand), marked.result.undo.args).record.state, "planned");
  // Its planned place was taken meanwhile (sl holds 5): it comes back last in planned order.
  const placed = record({ name: "Salt Line", code: "SL", order: 5 });
  const markedPlaced = setStateByHand(world(placed), { journalId: "cl", state: "filed" });
  assert.equal(
    setStateByHand(world({ ...placed, ...markedPlaced.record }), markedPlaced.result.undo.args).record.order,
    6
  );
  assert.throws(
    () => setStateByHand(world(planned, { setting: { missionId: "cl" } }), { journalId: "cl", state: "filed" }),
    /use End or Resume/
  );
  assert.throws(
    () => setStateByHand(world(record({ state: "active", active: true })), { journalId: "cl", state: "filed" }),
    /Only a Planned or Filed/
  );
  assert.deepEqual(setStateByHand(world(planned), { journalId: "cl", state: "planned" }).result, {
    state: "planned",
    unchanged: true
  });
});

test("Mission details refuses a season deleted while open, keeps an imported one and team members it could not show", () => {
  assert.throws(
    () => updateMissionDetails(detailsCurrent(), { journalId: "pm", changes: { seasonId: "gone" } }),
    /deleted while the dialog was open/
  );
  const imported = record({ ...PAPER_MOON, seasonId: "old" });
  assert.equal(
    updateMissionDetails(detailsCurrent(imported), { journalId: "pm", changes: { seasonId: "old" } }).record.seasonId,
    "old"
  );
  // The form drew boxes only for k and g: x (deleted, or not in this world) stays on the team.
  const form = { ...detailsValues(PAPER_MOON, "Paper Moon"), team: ["k", "g"], name: "Paper Moons" };
  assert.deepEqual(detailsChanges(PAPER_MOON, "Paper Moon", form, { shownAgents: new Set(["k", "g"]) }), {
    name: "Paper Moons"
  });
  assert.deepEqual(
    detailsChanges(PAPER_MOON, "Paper Moon", { ...form, team: ["k"] }, { shownAgents: new Set(["k", "g"]) }).team,
    ["k", "x"]
  );
});

test("Mission details opens on a fixed Threat Level as fixed, and a mission with no season keeps none", () => {
  const world = { missions: WORLD, seasons: SEASONS, campaign: { seasonId: "s1" }, agents: AGENTS };
  const fixed = newMissionModel(world, { ...detailsValues(PAPER_MOON, "Paper Moon"), threatOverride: 7 });
  assert.equal(fixed.threat, "7, fixed.");
  const none = newMissionModel(world, { ...detailsValues(PAPER_MOON, "Paper Moon"), seasonId: null });
  assert.deepEqual(
    none.seasons.filter(row => row.selected).map(row => [row.value, row.label]),
    [["", "No season"]]
  );
  assert.equal(newMissionModel(world).seasons[0].value !== "", true, "New mission offers no empty season");
});

test("an edited season sends only the fields the GC changed", () => {
  const season = { name: "Vienna", notes: "old", qualities: ["bleak"], historicalYear: null, playedAsFlashback: false };
  const before = seasonOfForm(seasonFormValues(season));
  assert.deepEqual(seasonEdits(before, before), {});
  assert.deepEqual(seasonEdits(before, { ...before, name: "Vienna 62" }), { name: "Vienna 62" });
  assert.deepEqual(seasonEdits(before, { ...before, qualities: [...before.qualities] }), {});
});

test("the missing-year warning sits beside the season, outside the folded More details", () => {
  const world = { missions: WORLD, seasons: SEASONS, campaign: { seasonId: "s1" }, agents: AGENTS };
  const html = draw(DIALOG, newMissionContext(world, "u1"));
  assert.ok(html.indexOf("gc-mission-warn") < html.indexOf('<details class="gc-mission-more"'));
});

test("the season dialog stays open on a pair of qualities that cannot be in force together", () => {
  const refusal = seasonFormRefusal({ name: "Split", "quality.faction": true, "quality.freelance": true });
  assert.match(refusal, /cannot be in force together/);
  assert.equal(seasonFormRefusal({ name: "Split", "quality.faction": true }), "");
});

test("Mission details keeps a stored hour the form has no field for", () => {
  const timed = record({ ...PAPER_MOON, date: { year: 1962, month: 10, day: 3, hour: 21 } });
  const form = detailsValues(timed, "Paper Moon");
  assert.deepEqual(detailsChanges(timed, "Paper Moon", { ...form, date: { year: 1962, month: 10, day: 3 } }), {});
  assert.deepEqual(detailsChanges(timed, "Paper Moon", { ...form, date: { year: 1962, month: 10, day: 4 } }).date, {
    year: 1962,
    month: 10,
    day: 4,
    hour: 21
  });
});

test("a team in another order is no change, even with a member the form could not show in the middle", () => {
  const form = { ...detailsValues(PAPER_MOON, "Paper Moon"), team: ["g", "k"] };
  assert.deepEqual(detailsChanges(PAPER_MOON, "Paper Moon", form, { shownAgents: new Set(["k", "g"]) }), {});
});

test("a Filed mission someone owes for offers no Planned again, and names who owes", () => {
  const filed = record({ ...PAPER_MOON, state: "filed", periodKey: "p1" });
  const notes = detailsNotes(filed, { owing: ["Gannet"] });
  assert.equal(notes.stateOptions, null);
  assert.equal(notes.stateLine, "Gannet has not settled Paper Moon: settle or answer Won't settle first.");
  assert.ok(detailsNotes(filed, { owing: [] }).stateOptions);
});

test("a season's intro map this world no longer lists stays chosen", () => {
  const model = seasonFormModel({ name: "S", introMapId: "gone" }, { maps: [{ id: "a", name: "Alpha" }] });
  assert.deepEqual(
    model.maps.filter(map => map.selected).map(map => [map.value, map.label]),
    [["gone", "Unknown map"]]
  );
});

test("notes on a copy go first on its GC notes page, which is made private whatever the copied page allowed", async () => {
  const saved = { CONST: globalThis.CONST, foundry: globalThis.foundry };
  globalThis.CONST = { DOCUMENT_OWNERSHIP_LEVELS: { NONE: 0 }, JOURNAL_ENTRY_PAGE_FORMATS: { HTML: 1 } };
  try {
    const { withGcNotes } = await import("../module/apps/gc/missions/console/campaign/create.mjs");
    const briefing = { _id: "b", name: "Briefing", type: "text", text: { content: "" } };
    const copied = [
      briefing,
      {
        _id: "n",
        type: "text",
        ownership: { default: 2 },
        flags: { spycraft2: { gcNotes: true } },
        text: { content: "<p>old</p>" }
      }
    ];
    const pages = withGcNotes(copied, "<p>new</p>");
    assert.equal(pages[0], briefing, "the Briefing is untouched");
    assert.deepEqual([pages[1].ownership, pages[1].text.content], [{ default: 0 }, "<p>new</p><p>old</p>"]);
    assert.equal(withGcNotes(copied, ""), copied, "no notes, no change");
  } finally {
    Object.assign(globalThis, saved);
  }
});

test("Planned again is refused when an agent comes to owe while the GC is answering the confirm", async () => {
  // The dialog's module loads the write path, which reads Foundry's id maker at load.
  const saved = globalThis.foundry;
  globalThis.foundry = { ...(saved ?? {}), utils: saved?.utils ?? { randomID: () => "id" } };
  try {
    const { setStateByHandAsked } =
      await import("../module/apps/gc/missions/console/campaign/mission-details-dialog.mjs");
    let owing = [],
      sent = 0;
    const world = () => ({
      missions: [{ id: "cl", name: "Cold Lantern", owing }],
      agents: [{ id: "g", name: "Gannet" }]
    });
    const confirm = async () => {
      owing = ["g"];
      return true;
    };
    const run = async () => (sent++, { ok: true });
    await assert.rejects(
      () => setStateByHandAsked("cl", { name: "Cold Lantern" }, "planned", { world, confirm, run }),
      /Gannet has not settled Cold Lantern/
    );
    assert.equal(sent, 0);
    owing = [];
    assert.equal(
      await setStateByHandAsked("cl", { name: "Cold Lantern" }, "planned", { world, confirm: async () => true, run }),
      true
    );
    assert.equal(sent, 1);
  } finally {
    globalThis.foundry = saved;
  }
});

test("Campaign Undo notes post only the Campaign's own operations; a note that fails to post leaves the step standing", async () => {
  const saved = globalThis.foundry;
  globalThis.foundry = { ...(saved ?? {}), utils: saved?.utils ?? { randomID: () => "id" } };
  try {
    const { CAMPAIGN_UNDO_OPS, postCampaignUndo } =
      await import("../module/apps/gc/missions/console/campaign/campaign-undo.mjs");
    const { setStateByHandAsked } =
      await import("../module/apps/gc/missions/console/campaign/mission-details-dialog.mjs");
    assert.deepEqual(
      [...CAMPAIGN_UNDO_OPS],
      ["restoreMission", "setStateByHand", "createSeason", "restoreSeasonInForce"]
    );
    const posted = [];
    const post = async (...note) => (posted.push(note), "note");
    const undo = { label: "Deleted Paper Moon", op: "restoreMission", args: { journalId: "pm", folderId: "root" } };
    assert.equal(await postCampaignUndo(undo, post), "note");
    assert.deepEqual(posted, [["Deleted Paper Moon", "restoreMission", { journalId: "pm", folderId: "root" }]]);
    assert.equal(await postCampaignUndo(null, post), null);
    assert.equal(await postCampaignUndo({ ...undo, op: "deleteMission" }, post), null);
    assert.equal(posted.length, 1);
    const logged = console.error;
    console.error = () => {};
    try {
      const fails = async () => {
        throw new Error("chat down");
      };
      assert.equal(await postCampaignUndo(undo, fails), null);
    } finally {
      console.error = logged;
    }
    // Mission details posts what the operation answered.
    const notes = [];
    const stateUndo = {
      label: "Cold Lantern marked as filed by hand",
      op: "setStateByHand",
      args: { journalId: "cl" }
    };
    assert.equal(
      await setStateByHandAsked("cl", { name: "Cold Lantern" }, "filed", {
        world: () => ({ missions: [{ id: "cl", name: "Cold Lantern", owing: [] }], agents: [] }),
        run: async () => ({ ok: true, result: { state: "filed", undo: stateUndo } }),
        postUndo: async note => notes.push(note)
      }),
      true
    );
    assert.deepEqual(notes, [stateUndo]);
  } finally {
    globalThis.foundry = saved;
  }
});

test("Planned again goes before the edited fields; Mark as filed after them", () => {
  assert.deepEqual(detailsSteps({ team: ["k", "n"] }, "filed", "planned"), ["state", "details"]);
  assert.deepEqual(detailsSteps({ name: "x" }, "planned", "filed"), ["details", "state"]);
  assert.deepEqual(detailsSteps({ name: "x" }, "filed", "filed"), ["details"]);
  assert.deepEqual(detailsSteps({}, "filed", "planned"), ["state"]);
  assert.deepEqual(detailsSteps({}, "filed", undefined), []);
});

test("rewards that could not be read keep a Filed mission filed; the reset refuses a gone mission", async () => {
  const filed = record({ ...PAPER_MOON, state: "filed", periodKey: "p1" });
  const notes = detailsNotes(filed, { owing: null });
  assert.equal(notes.stateOptions, null);
  assert.match(notes.stateLine, /could not be read/);
  const saved = globalThis.foundry;
  globalThis.foundry = { ...(saved ?? {}), utils: saved?.utils ?? { randomID: () => "id" } };
  try {
    const { setStateByHandAsked } =
      await import("../module/apps/gc/missions/console/campaign/mission-details-dialog.mjs");
    const go = world =>
      setStateByHandAsked("cl", { name: "Cold Lantern" }, "planned", {
        world: () => world,
        confirm: async () => true,
        run: async () => assert.fail("nothing is sent")
      });
    await assert.rejects(() => go({ missions: [], agents: [] }), /journal is gone/);
    await assert.rejects(
      () => go({ missions: [{ id: "cl", name: "Cold Lantern", owing: null }], agents: [] }),
      /could not be read/
    );
    await assert.rejects(
      () => go({ missions: [{ id: "cl", name: "Cold Lantern", owing: [], deleted: true }], agents: [] }),
      /journal is gone/
    );
  } finally {
    globalThis.foundry = saved;
  }
});

test("Agents lists the next team first, with standing, a burned or targeted chip and missions played", async () => {
  const { agentRows, nextTeam, standingLabel } =
    await import("../module/apps/gc/missions/console/campaign/agents-view.mjs");
  const agents = [
    {
      id: "k",
      name: "Ruth Ambler",
      codename: "Kestrel",
      level: 5,
      hasPlayer: true,
      standing: { currency: "reputation", value: 12 }
    },
    {
      id: "g",
      name: "Leo Varga",
      codename: "",
      level: 4,
      hasPlayer: true,
      standing: { currency: "netWorth", value: -5000, burned: true }
    },
    {
      id: "t",
      name: "Sam Oduya",
      codename: "Tinker",
      level: 3,
      hasPlayer: true,
      standing: { currency: "reputation", value: -25, burned: true, liquidation: true }
    },
    { id: "s", name: "Spare", level: 2, hasPlayer: false, standing: null }
  ];
  const missions = [
    mission("pm", "Paper Moon", { order: 1, team: ["t", "g"] }),
    mission("cl", "Cold Lantern", { state: "filed", playedOrder: 1, team: ["k", "g"] }),
    mission("gw", "Glass Wake", { state: "filed", playedOrder: 2, team: ["k"] }),
    mission("old", "Dropped", { state: "filed", team: ["k"] }, { deleted: true })
  ];
  assert.deepEqual(nextTeam({ missions }), ["t", "g"]);
  const list = agentRows({ agents, missions });
  assert.deepEqual(
    list.rows.map(row => [row.label, row.fullName, row.level, row.standing, row.chip, row.played, row.next]),
    [
      ["Leo Varga", "", "L4", "-$5,000", "burned", "1 mission", true],
      ["Tinker", "Sam Oduya", "L3", "Rep -25", "targeted", "0 missions", true],
      ["Kestrel", "Ruth Ambler", "L5", "Rep 12", "", "2 missions", false],
      ["Spare", "", "L2", "", "", "0 missions", false]
    ]
  );
  assert.deepEqual([list.total, list.nextCount], [4, 2]);
  assert.equal(standingLabel(null), "");
});

test("Raise the Caliber: the mission in play raises with dice, another only changes, V is the top", async () => {
  const { raisePlan, caliberRoseNow, playedCount } =
    await import("../module/apps/gc/missions/console/campaign/caliber.mjs");
  const active = mission("pm", "Paper Moon", { state: "active", active: true, caliber: 2, storyScenes: scenes(3, 1) });
  const plan = raisePlan(active, { settingId: "pm" });
  assert.deepEqual([plan.to, plan.inPlay, plan.label], [3, true, "Raise to III"]);
  assert.match(plan.lines[0], /While GC dice are in play the GC gains 2/);
  assert.equal(plan.lines.length, 1);
  const last = raisePlan(mission("pm", "Paper Moon", { state: "active", caliber: 2, storyScenes: scenes(2, 2) }), {
    settingId: "pm"
  });
  assert.match(last.lines[1], /any story scene but the last/);
  const planned = raisePlan(mission("sl", "Salt Line", { caliber: 1 }), { settingId: "pm" });
  assert.deepEqual([planned.to, planned.inPlay], [2, false]);
  assert.match(raisePlan(mission("x", "Top", { caliber: 5 })).refusal, /already at Caliber V/);
  // The fact holds while the same story scene is being played at the raised Caliber, and is gone after the next
  // one or once an Undo puts the Caliber back.
  const raised = mission("pm", "Paper Moon", { state: "active", active: true, caliber: 3, storyScenes: scenes(3, 1) });
  const world = { missions: [raised], settingId: "pm" };
  const memory = { missionId: "pm", played: playedCount(active.record), caliber: 3 };
  assert.equal(caliberRoseNow(world, memory), "III");
  assert.equal(caliberRoseNow({ missions: [active], settingId: "pm" }, memory), null, "undone: back at II");
  const moved = mission("pm", "Paper Moon", { state: "active", active: true, caliber: 3, storyScenes: scenes(3, 2) });
  assert.equal(caliberRoseNow({ missions: [moved], settingId: "pm" }, memory), null);
  assert.equal(caliberRoseNow(world, null), null);
});

test("Make it Planned again waits while an agent still owes for the mission", () => {
  const filed = record({ name: "Cold Lantern", state: "filed" });
  const owed = detailsNotes(filed, { owing: ["Gannet"] });
  assert.equal(owed.stateOptions, null);
  assert.equal(owed.stateLine, "Gannet has not settled Cold Lantern: settle or answer Won't settle first.");
  assert.match(detailsNotes(filed, { owing: ["Gannet", "Tinker"] }).stateLine, /^Gannet, Tinker have not settled/);
  assert.equal(detailsNotes(filed).stateOptions.length, 2);
});

test("a fixed Threat Level opens the adjust fold, once; the owing line names the mission as renamed", () => {
  const world = { missions: WORLD, seasons: SEASONS, campaign: { seasonId: "s1" }, agents: AGENTS };
  const html = draw(
    DIALOG,
    newMissionContext(world, "u1", { ...detailsValues(PAPER_MOON, "Paper Moon"), threatAdjust: 1, threatOverride: 7 })
  );
  assert.equal((html.match(/<details open><summary>/g) ?? []).length, 1);
  const fixedOnly = draw(
    DIALOG,
    newMissionContext(world, "u1", { ...detailsValues(PAPER_MOON, "Paper Moon"), threatAdjust: 0, threatOverride: 7 })
  );
  assert.equal((fixedOnly.match(/<details open><summary>/g) ?? []).length, 1);
  const filed = record({ ...PAPER_MOON, state: "filed", periodKey: "p1", name: "Old name" });
  assert.match(detailsNotes(filed, { owing: ["Gannet"], name: "New name" }).stateLine, /not settled New name/);
});

test("a Threat Level typed for a mission in play is saved; an emptied one keeps Start's", () => {
  const playing = record({ ...PAPER_MOON, state: "active", threatLevel: 5 });
  const form = detailsValues(playing, "Paper Moon");
  assert.deepEqual(detailsChanges(playing, "Paper Moon", { ...form, threatLevel: "9" }), { threatLevel: 9 });
  assert.deepEqual(detailsChanges(playing, "Paper Moon", { ...form, threatLevel: "" }), {});
  assert.equal(
    updateMissionDetails(detailsCurrent(playing), { journalId: "pm", changes: { threatLevel: 9 } }).record.threatLevel,
    9
  );
});

test("Raise the Caliber raises nothing when the mission in play changed while the GC answered", async () => {
  const saved = globalThis.foundry;
  globalThis.foundry = { ...(saved ?? {}), utils: saved?.utils ?? { randomID: () => "id" } };
  try {
    const { raiseCaliber } = await import("../module/apps/gc/missions/console/campaign/caliber-dialog.mjs");
    const pm = mission("pm", "Paper Moon", { state: "active", active: true, caliber: 2, storyScenes: scenes(3, 1) });
    const sl = mission("sl", "Salt Line", { state: "active", active: true, caliber: 2, storyScenes: scenes(3, 1) });
    let raised = 0;
    const options = world => ({
      confirm: async () => true,
      reread: () => world,
      raise: async () => (raised++, [{}]),
      run: async () => assert.fail("nothing is set")
    });
    await assert.rejects(
      () =>
        raiseCaliber("pm", { missions: [pm, sl], settingId: "pm" }, options({ missions: [pm, sl], settingId: "sl" })),
      /changed while you were answering/
    );
    const higher = mission("pm", "Paper Moon", {
      state: "active",
      active: true,
      caliber: 3,
      storyScenes: scenes(3, 1)
    });
    await assert.rejects(
      () => raiseCaliber("pm", { missions: [pm], settingId: "pm" }, options({ missions: [higher], settingId: "pm" })),
      /changed while you were answering/
    );
    // A scene moved on, a Planned one filed, a mission deleted: each stops the raise.
    const onward = mission("pm", "Paper Moon", {
      state: "active",
      active: true,
      caliber: 2,
      storyScenes: scenes(3, 2)
    });
    await assert.rejects(
      () => raiseCaliber("pm", { missions: [pm], settingId: "pm" }, options({ missions: [onward], settingId: "pm" })),
      /changed while you were answering/
    );
    const planned = mission("sl", "Salt Line", { caliber: 1 }),
      filed = mission("sl", "Salt Line", { state: "filed", caliber: 1 });
    await assert.rejects(
      () => raiseCaliber("sl", { missions: [planned] }, options({ missions: [filed] })),
      /changed while you were answering/
    );
    await assert.rejects(
      () => raiseCaliber("sl", { missions: [planned] }, options({ missions: [{ ...planned, deleted: true }] })),
      /journal is gone/
    );
    await assert.rejects(
      () => raiseCaliber("sl", { missions: [{ ...planned, deleted: true }] }, options({ missions: [] })),
      /journal is gone/
    );
    assert.equal(raised, 0);
    assert.equal(
      await raiseCaliber("pm", { missions: [pm], settingId: "pm" }, options({ missions: [pm], settingId: "pm" })),
      true
    );
    assert.equal(raised, 1);
    // Another mission starting while a Planned mission's raise is asked does not stop it.
    const set = [];
    const planning = {
      ...options({ missions: [planned, pm], settingId: "pm" }),
      run: async (name, args) => (set.push([name, args.changes.caliber]), { ok: true })
    };
    assert.equal(await raiseCaliber("sl", { missions: [planned, pm] }, planning), true);
    assert.deepEqual(set, [["updateMissionDetails", 2]]);
    // A writer that raised nothing (an empty step list) reports nothing raised.
    const none = { ...options({ missions: [pm], settingId: "pm" }), raise: async () => [] };
    assert.equal(await raiseCaliber("pm", { missions: [pm], settingId: "pm" }, none), false);
  } finally {
    const { rememberRise } = await import("../module/apps/gc/missions/console/campaign/caliber.mjs");
    rememberRise(null);
    globalThis.foundry = saved;
  }
});

test("Played order and dates: old missions in played order, sorted by dates in place, saved 1..N before the rest", async () => {
  const { legacyRows, orderByDates, setPlayedOrder } =
    await import("../module/apps/gc/missions/console/campaign/played-order.mjs");
  const old = (id, name, playedOrder, change = {}) =>
    mission(id, name, { state: "filed", legacy: true, playedOrder, ...change });
  const missions = [
    old("a", "Alpha", 1, { date: { year: 1962 } }),
    old("b", "Bravo", 2),
    old("c", "Charlie", 3, { date: { year: 1958, month: 4 } }),
    mission("n", "New one", { state: "filed", playedOrder: 4 }),
    mission("p", "Planned", { order: 1 }),
    old("d", "Deleted", 5)
  ];
  missions[5] = { ...missions[5], deleted: true };
  const rows = legacyRows(missions);
  assert.deepEqual(
    rows.map(row => [row.id, row.year, row.month]),
    [
      ["a", 1962, null],
      ["b", null, null],
      ["c", 1958, 4]
    ]
  );
  // Dated rows sort among the places dated rows held; Bravo (undated) stays second.
  assert.deepEqual(
    orderByDates(rows).map(row => row.id),
    ["c", "b", "a"]
  );
  const journals = missions.map(entry => ({
    id: entry.id,
    name: entry.name,
    record: entry.record,
    deleted: entry.deleted
  }));
  const seasons = { s2: { name: "Second" } };
  const saved = setPlayedOrder(
    { journals, seasons },
    {
      rows: [
        { journalId: "c", seasonId: "s2", date: { year: 1958, month: 4 }, team: ["k"] },
        { journalId: "b", seasonId: null, date: { year: 1960 }, team: [] },
        { journalId: "a", seasonId: null, date: { year: 1962 }, team: [] }
      ]
    }
  );
  assert.deepEqual(saved.journals, {
    c: { record: { playedOrder: 1, seasonId: "s2", team: ["k"] } },
    b: { record: { date: { year: 1960, month: null, day: null, hour: null } } },
    a: { record: { playedOrder: 3 } }
  });
  assert.throws(() => setPlayedOrder({ journals }, { rows: [{ journalId: "n" }] }), /changed meanwhile/);
  assert.throws(() => setPlayedOrder({ journals }, { rows: [{ journalId: "a" }, { journalId: "a" }] }), TypeError);
  // An old mission missing from the list (filed by another GC meanwhile) keeps its place after it, before the rest.
  const partial = setPlayedOrder(
    { journals },
    { rows: [{ journalId: "c", seasonId: null, date: { year: 1958, month: 4 } }] }
  );
  assert.deepEqual(
    Object.fromEntries(Object.entries(partial.journals).map(([id, change]) => [id, change.record.playedOrder])),
    { c: 1, a: 2, b: 3 }
  );
  // A season deleted while the dialog was open is never written back.
  assert.throws(
    () => setPlayedOrder({ journals, seasons: {} }, { rows: [{ journalId: "c", seasonId: "s2" }] }),
    /season in the list was deleted/
  );
  // Deleted missions keep their played order among the rest, so restoring one never shares a number.
  const renumbered = setPlayedOrder(
    {
      journals: journals.map(entry =>
        entry.id === "n" ? { ...entry, record: { ...entry.record, playedOrder: 9 } } : entry
      )
    },
    {
      rows: ["a", "b", "c"].map(journalId => ({ journalId, date: missions.find(m => m.id === journalId).record.date }))
    }
  );
  assert.deepEqual(
    Object.fromEntries(Object.entries(renumbered.journals).map(([id, change]) => [id, change.record.playedOrder])),
    { d: 4, n: 5 }
  );
  const withDeletedSecond = journals.map(entry => (entry.id === "b" ? { ...entry, deleted: true } : entry));
  const compacted = setPlayedOrder(
    { journals: withDeletedSecond },
    { rows: ["a", "c"].map(journalId => ({ journalId, date: missions.find(m => m.id === journalId).record.date })) }
  );
  assert.deepEqual(
    Object.fromEntries(Object.entries(compacted.journals).map(([id, change]) => [id, change.record.playedOrder])),
    { c: 2, b: 3 }
  );
  // A stored member the row had no box for (a deleted agent, a companion) stays; reordering members is no change.
  const team = setPlayedOrder(
    {
      journals: journals.map(entry =>
        entry.id === "a" ? { ...entry, record: { ...entry.record, team: ["gone", "k"] } } : entry
      )
    },
    { rows: [{ journalId: "a", date: { year: 1962 }, team: ["k", "j"], shown: ["k", "j"] }] }
  );
  assert.deepEqual(team.journals.a.record.team, ["k", "j", "gone"]);
  const same = setPlayedOrder(
    {
      journals: journals.map(entry =>
        entry.id === "a" ? { ...entry, record: { ...entry.record, team: ["j", "k"] } } : entry
      )
    },
    { rows: [{ journalId: "a", date: { year: 1962 }, team: ["k", "j"], shown: ["k", "j"] }] }
  );
  assert.equal(same.journals.a, undefined);
  // The dialog edits year and month only: a stored day and hour survive a save that leaves them.
  const timed = journals.map(entry =>
    entry.id === "a"
      ? { ...entry, record: { ...entry.record, date: { year: 1962, month: 5, day: 9, hour: 14 } } }
      : entry
  );
  const kept = setPlayedOrder({ journals: timed }, { rows: [{ journalId: "a", date: { year: 1962, month: 5 } }] });
  assert.equal(kept.journals.a?.record?.date, undefined);
  const moved = setPlayedOrder({ journals: timed }, { rows: [{ journalId: "a", date: { year: 1962, month: 6 } }] });
  assert.deepEqual(moved.journals.a.record.date, { year: 1962, month: 6, day: null, hour: null });
  // Another GC's edit made while the dialog was open stands when the GC left that field; both changing it is refused.
  const opened = { seasonId: null, date: { year: 1962, month: null }, team: [] };
  const edited = journals.map(entry =>
    entry.id === "a" ? { ...entry, record: { ...entry.record, team: ["k"], seasonId: "s2" } } : entry
  );
  const reordered = setPlayedOrder(
    { journals: edited, seasons },
    { rows: [{ journalId: "a", seasonId: null, date: { year: 1962 }, team: [], shown: ["k"], was: opened }] }
  );
  assert.equal(reordered.journals.a, undefined);
  const redated = setPlayedOrder(
    { journals: edited, seasons },
    { rows: [{ journalId: "a", seasonId: null, date: { year: 1963 }, team: [], shown: ["k"], was: opened }] }
  );
  assert.deepEqual(redated.journals.a.record, { date: { year: 1963, month: null, day: null, hour: null } });
  assert.throws(
    () =>
      setPlayedOrder(
        { journals: edited, seasons },
        {
          rows: [{ journalId: "a", seasonId: null, date: { year: 1962 }, team: ["j"], shown: ["k", "j"], was: opened }]
        }
      ),
    /Alpha was changed while the dialog was open/
  );
  // Another GC reordered meanwhile: kept when this GC only dated a row, refused when both reordered.
  const swapped = journals.map(entry =>
    entry.id === "a"
      ? { ...entry, record: { ...entry.record, playedOrder: 2 } }
      : entry.id === "b"
        ? { ...entry, record: { ...entry.record, playedOrder: 1 } }
        : entry
  );
  const row = (journalId, year) => ({ journalId, date: { year } });
  const kept2 = setPlayedOrder(
    { journals: swapped },
    { rows: [row("a", 1961), row("b", null), row("c", 1958)], opened: ["a", "b", "c"] }
  );
  assert.equal(kept2.journals.a.record.playedOrder, undefined);
  assert.equal(kept2.journals.a.record.date.year, 1961);
  assert.equal(kept2.journals.b, undefined);
  assert.throws(
    () =>
      setPlayedOrder(
        { journals: swapped },
        { rows: [row("c", 1958), row("a", 1962), row("b", null)], opened: ["a", "b", "c"] }
      ),
    /changed the played order while the dialog was open/
  );
  // An old mission restored or filed meanwhile keeps the place it was given when this GC only dated a row.
  const inserted = swapped.map(entry =>
    entry.id === "c" ? { ...entry, record: { ...entry.record, playedOrder: 2 } } : entry
  );
  const placed = setPlayedOrder(
    {
      journals: inserted.map(entry =>
        entry.id === "a" ? { ...entry, record: { ...entry.record, playedOrder: 3 } } : entry
      )
    },
    { rows: [row("b", null), row("a", 1961)], opened: ["b", "a"] }
  );
  assert.equal(placed.journals.c, undefined);
  assert.deepEqual(placed.journals.a.record, { date: { year: 1961, month: null, day: null, hour: null } });
  assert.throws(
    () => setPlayedOrder({ journals: inserted }, { rows: [row("a", 1962), row("b", null)], opened: ["b", "a"] }),
    /changed the played order/
  );
  // Another GC's day or hour, changed meanwhile, is not cleared by this GC's month change.
  const opening = { seasonId: null, date: { year: 1962, month: 5 }, team: [] };
  const dayed = journals.map(entry =>
    entry.id === "a" ? { ...entry, record: { ...entry.record, date: { year: 1962, month: 5, day: 3 } } } : entry
  );
  assert.throws(
    () =>
      setPlayedOrder({ journals: dayed }, { rows: [{ journalId: "a", date: { year: 1962, month: 6 }, was: opening }] }),
    /Alpha was changed while the dialog was open/
  );
});

test("Played order and dates keeps a season it no longer lists as it is stored", async () => {
  const saved = globalThis.foundry;
  globalThis.foundry = { ...(saved ?? {}), utils: saved?.utils ?? { randomID: () => "id" } };
  try {
    const { playedOrderContext } = await import("../module/apps/gc/missions/console/campaign/played-order-dialog.mjs");
    const lost = mission("a", "Alpha", { state: "filed", legacy: true, playedOrder: 1, seasonId: "gone" });
    const context = playedOrderContext({ missions: [lost], seasons: SEASONS, agents: [] });
    assert.equal(context.rows[0].seasons.find(option => option.selected).value, "gone");
  } finally {
    globalThis.foundry = saved;
  }
});
