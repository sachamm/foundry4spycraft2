import test from "node:test";
import assert from "node:assert/strict";
import { digestOf, registerMissionEffect, registerMissionOp } from "../module/apps/gc/missions/ops-core.mjs";
import {
  checkedMissionRecord,
  completeMissionRecord,
  defaultMissionRecord,
  defaultStoryScene,
  uuidKey
} from "../module/apps/gc/missions/record.mjs";
import {
  DOWNTIME_PATH,
  END_OPS,
  endPlan,
  figuresDiffer,
  ignoredPatch,
  missionWideRows,
  recordBaseXP,
  resumePlan,
  wholeOrNull
} from "../module/apps/gc/missions/plans/end.mjs";
import { FILE_OPS, filePlan, namedUuids, openSteps, undoFilePlan } from "../module/apps/gc/missions/plans/file.mjs";
import { SETTLE_OPS, rewardKey, settledUnder, settlementStanding } from "../module/apps/gc/missions/plans/settle.mjs";
import { makeServer } from "./lib/missions-ops-world.mjs";

const day = (year, month, d) => ({ year, month, day: d });
const scene = (kind, sort, title, more = {}) => ({ ...defaultStoryScene(kind), sort, title, ...more });
const played = (order, more = {}) => ({
  session: 1,
  at: order,
  order,
  counted: true,
  ranDramatic: false,
  rows: {},
  ...more
});

/** Cold Lantern, Active: Intel and two story scenes played, the dramatic Cellar not run dramatic, Rooftop in play. */
function coldLantern(change = {}) {
  return {
    ...defaultMissionRecord(),
    name: "Cold Lantern",
    state: "active",
    active: true,
    caliber: 2,
    threatLevel: 3,
    periodKey: "p7",
    seasonId: "s1",
    date: { year: 1962, month: 3, day: 10, hour: null },
    team: ["kestrel", "gannet", "tinker"],
    objectives: [
      { id: "o1", name: "Exfiltrate the courier", grade: 2, critical: true, complete: true },
      { id: "o2", name: "Find the manifest", grade: 1, critical: false, complete: false }
    ],
    antagonists: [{ id: "kray", name: "Dr. Kray", full: true, encountered: true, uuid: "Actor.kray" }],
    timeLimit: true,
    scenesPlayed: 2,
    storyScenes: {
      a: scene("intel", 0, "", { played: played(1, { closed: true }) }),
      b: scene("standard", 1, "Docks at night", {
        objectives: ["o2"],
        antagonists: [{ key: "kray", place: "", mayTurnUp: false }],
        maps: ["docks"],
        played: played(2, { closed: true, rows: { kray: "faced" } })
      }),
      c: scene("dramatic", 2, "Cellar", {
        played: played(3, { closed: true }),
        handouts: ["JournalEntry.cold.JournalEntryPage.h1"]
      }),
      d: scene("standard", 3, "Rooftop escape", {
        objectives: ["o1"],
        antagonists: [{ key: "kray", place: "", mayTurnUp: false }],
        notesPageId: "n4",
        played: played(4, { rows: { o1: "done" } })
      }),
      e: scene("standard", 4, "Tram depot")
    },
    ...change
  };
}
const world = (change = {}) => ({
  storySceneId: "d",
  seasons: { s1: { name: "Season 1", qualities: [] } },
  campaign: { seasonId: "s1", qualities: [] },
  clock: { year: 1962, month: 3, day: 15, hour: 22 },
  team: [
    { id: "kestrel", name: "Kestrel", downtimeFrom: day(1962, 3, 10) },
    { id: "gannet", name: "Gannet", downtimeFrom: day(1962, 3, 12) },
    { id: "tinker", name: "Tinker" }
  ],
  triumph: true,
  at: 99,
  ...change
});

test("End refuses a mission that is not active", () => {
  assert.ok(endPlan(coldLantern({ state: "ended", active: false, ended: true }), world()).refuse);
  assert.ok(endPlan(null, world()).refuse);
});

test("End closes the story scene being played, counts it once and fixes the settlement's figures", () => {
  const record = coldLantern(),
    plan = endPlan(record, world());
  assert.equal(plan.counted, true);
  assert.equal(plan.record.state, "ended");
  assert.equal(plan.record.active, false);
  assert.equal(plan.record.ended, true);
  assert.equal(plan.record.scenesPlayed, 3);
  assert.equal(plan.record.storyScenes.d.played.closed, true);
  assert.deepEqual(plan.record.endDate, { year: 1962, month: 3, day: 15, hour: null });
  assert.match(plan.endDateLabel, /15 Mar 1962 \(the clock\)/);
  assert.deepEqual(plan.record.qualitiesAtEnd, []);
  const after = { ...record, ...plan.record };
  assert.deepEqual(plan.record.settlementFigures, {
    baseXP: recordBaseXP(after, []),
    threatLevel: 3,
    triumph: true,
    at: 99
  });
  assert.equal(plan.openObjectives, 1);
  // Unticking "Count it" leaves the count where it was.
  assert.equal(endPlan(record, world(), { counted: false }).record.scenesPlayed, undefined);
  assert.equal(endPlan(record, world(), { counted: false }).record.storyScenes.d.played.counted, false);
});

test("ending in the Intel Phase never raises the count, and ending twice counts once", () => {
  const intel = coldLantern({ scenesPlayed: 0 });
  for (const id of ["b", "c", "d"]) intel.storyScenes[id].played = null;
  intel.storyScenes.a.played.closed = false;
  const plan = endPlan(intel, world({ storySceneId: "a" }));
  assert.equal(plan.counted, false);
  assert.equal(plan.record.scenesPlayed, undefined);

  // End, Resume, End again on the same story scene.
  const record = coldLantern(),
    first = { ...record, ...endPlan(record, world()).record },
    resumed = { ...first, ...resumePlan(first).record },
    second = { ...resumed, ...endPlan(resumed, world()).record };
  assert.equal(second.scenesPlayed, 3);
  assert.equal({ ...resumed, ...endPlan(resumed, world(), { counted: false }).record }.scenesPlayed, 2);
});

test("a scripted dramatic story scene that did not run is did not come up or bypassed, with each choice's base XP", () => {
  const record = coldLantern(),
    plan = endPlan(record, world());
  assert.deepEqual(
    plan.dramatic.map(row => [row.id, row.name, row.choice]),
    [["c", "Cellar (2)", "none"]]
  );
  // One scripted: none ran or was bypassed is -50; bypassed is 0 (plan 4.3's table).
  assert.equal(plan.dramatic[0].xp.bypassed - plan.dramatic[0].xp.none, 50);
  assert.equal(plan.baseXP, plan.dramatic[0].xp.none);
  const bypassed = endPlan(record, world(), { dramatic: { c: "bypassed" } });
  assert.equal(bypassed.record.storyScenes.c.dramaticBypassed, true);
  assert.equal(bypassed.baseXP, plan.dramatic[0].xp.bypassed);
  assert.equal(bypassed.record.settlementFigures.baseXP, bypassed.baseXP);
  // One that ran dramatic has no row.
  const ran = coldLantern();
  ran.storyScenes.c.played.ranDramatic = true;
  assert.deepEqual(endPlan(ran, world()).dramatic, []);
  // Resume clears the mark.
  const ended = { ...record, ...bypassed.record };
  assert.equal(resumePlan(ended).record.storyScenes.c.dramaticBypassed, false);
});

test("counts against the plan name a row counted in fewer story scenes than list it, and a planned one never played", () => {
  const plan = endPlan(coldLantern(), world());
  assert.deepEqual(plan.counts, ["Dr. Kray: faced in 1 of 2 listed story scenes", "Tram depot (4) was not played"]);
});

test("a mission-wide complication's ignored tick halves it", () => {
  const record = coldLantern({ gearRestrictions: [{ id: "no-weapons" }] });
  const rows = missionWideRows(record);
  assert.deepEqual(
    rows.map(row => row.id),
    ["gearRestrictions:0", "timeLimit"]
  );
  assert.deepEqual(ignoredPatch(record, { timeLimit: true }), { timeLimit: { ignored: true } });
  assert.deepEqual(ignoredPatch(record, { "gearRestrictions:0": true }).gearRestrictions, [
    { id: "no-weapons", ignored: true }
  ]);
  assert.deepEqual(ignoredPatch(record, { timeLimit: false }), {});
  const plain = endPlan(record, world()),
    ignored = endPlan(record, world(), { ignored: { timeLimit: true } });
  assert.deepEqual(ignored.record.timeLimit, { ignored: true });
  assert.ok(ignored.baseXP < plain.baseXP);
});

test("End moves only the team anchors that still read Start's day, forward, and Resume puts them back", () => {
  const record = coldLantern(),
    plan = endPlan(record, world());
  // Gannet's anchor was put back by a note (12 Mar), Tinker has none: both are left alone.
  assert.deepEqual(plan.anchors, { kestrel: { before: day(1962, 3, 10), after: day(1962, 3, 15) } });
  assert.deepEqual(plan.record.endAnchors, plan.anchors);
  assert.deepEqual(plan.then, [
    { field: { uuid: "Actor.kestrel", path: DOWNTIME_PATH, value: day(1962, 3, 15), expect: day(1962, 3, 10) } }
  ]);
  // A clock behind Start's day, or with no date, moves nothing.
  assert.equal(endPlan(record, world({ clock: day(1962, 3, 9) })).record.endAnchors, null);
  const undated = endPlan(record, world({ clock: null }));
  assert.equal(undated.record.endAnchors, null);
  assert.equal(undated.record.endDate, null);

  const ended = { ...record, ...plan.record },
    resume = resumePlan(ended, { settled: ["Actor.gannet"] });
  assert.equal(resume.record.state, "active");
  assert.equal(resume.record.endAnchors, null);
  assert.equal(resume.record.endDate, null);
  assert.equal(resume.record.settlementFigures, null);
  assert.equal(resume.record.qualitiesAtEnd, null);
  assert.deepEqual(resume.then, [
    { field: { uuid: "Actor.kestrel", path: DOWNTIME_PATH, value: day(1962, 3, 10), expect: day(1962, 3, 15) } },
    { effect: "reopenSettlements", args: { periodKey: "p7", uuids: ["Actor.gannet"] } }
  ]);
  assert.ok(resumePlan(record).refuse);
});

test("an anchor is compared with what Start left on that agent, when Start recorded it", () => {
  // Start left Gannet's anchor on 12 Mar (it was already later than the clock): End moves it; Kestrel's entry no
  // longer matches his anchor, so his stays.
  const record = coldLantern({ startAnchors: { gannet: day(1962, 3, 12), kestrel: day(1962, 3, 9) } });
  assert.deepEqual(endPlan(record, world()).anchors, {
    gannet: { before: day(1962, 3, 12), after: day(1962, 3, 15) }
  });
});

test("a mission with its own year has no end date, and its anchors follow the clock from the day it was played", () => {
  const record = coldLantern({
    ownYear: 1955,
    date: { year: 1955, month: 6, day: null, hour: null },
    playedAt: day(1962, 3, 10)
  });
  const plan = endPlan(record, world());
  assert.equal(plan.record.endDate, null);
  assert.equal(plan.endDateLabel, "");
  assert.deepEqual(Object.keys(plan.anchors), ["kestrel"]);
});

test("the season's qualities in force are kept at End", () => {
  const plan = endPlan(
    coldLantern(),
    world({ campaign: { seasonId: "s1", qualities: ["historical", { id: "gritty" }] } })
  );
  assert.deepEqual(plan.record.qualitiesAtEnd, ["historical", "gritty"]);
});

// ------------------------------------------------------------------------------------------------------- File

const ended = (change = {}) => {
  const record = coldLantern();
  return { ...record, ...endPlan(record, world()).record, ...change };
};
const fileWorld = (change = {}) => ({
  journalId: "cold",
  team: [
    { id: "kestrel", name: "Kestrel", settled: true },
    { id: "gannet", name: "Gannet", settled: false },
    { id: "tinker", name: "Tinker", settled: false }
  ],
  names: [
    { uuid: "Actor.kestrel", text: "Kestrel (Ana), level 3" },
    { uuid: "Scene.docks", text: "Docks" }
  ],
  ...change
});

test("the summary's documents are the team, antagonists, maps, handouts and notes pages", () => {
  assert.deepEqual(namedUuids(coldLantern(), "cold"), [
    "Actor.kestrel",
    "Actor.gannet",
    "Actor.tinker",
    "Actor.kray",
    "Scene.docks",
    "JournalEntry.cold.JournalEntryPage.h1",
    "JournalEntry.cold.JournalEntryPage.n4"
  ]);
});

test("File lists the open steps, none of which blocks, and stores the names", () => {
  assert.ok(filePlan(coldLantern(), fileWorld()).refuse);
  const record = ended({
    standingPaid: { kestrel: { currency: "reputation", amount: 2 } },
    names: { "Actor|old": "Rook" }
  });
  const plan = filePlan(record, fileWorld());
  assert.deepEqual(
    plan.open.map(step => [step.id, step.text]),
    [
      ["report", "XP report not posted."],
      ["standing", "Standing paid to 1 of 3."],
      [
        "settle",
        "Gannet and Tinker have not settled; they can settle here, or late with its figures after the next Start."
      ]
    ]
  );
  assert.equal(plan.record.state, "filed");
  assert.equal(plan.record.ended, false);
  assert.deepEqual(plan.record.names, {
    "Actor|old": "Rook",
    [uuidKey("Actor.kestrel")]: "Kestrel (Ana), level 3",
    "Scene|docks": "Docks"
  });
  assert.deepEqual(plan.then, [{ effect: "afterActionPage", args: { journalId: "cold" } }]);
  assert.equal(plan.ok, "File mission");
  assert.equal(plan.maps, null);
  assert.equal(plan.hide, null);
  // A waived agent and a settled one are not open steps; everything done leaves none.
  const done = ended({
    reportPosted: true,
    standingPaid: { kestrel: {}, gannet: {}, tinker: {} },
    settleWaived: { tinker: true }
  });
  assert.deepEqual(
    openSteps(done, fileWorld()).map(step => step.text),
    ["Gannet has not settled; they can settle here, or late with its figures after the next Start."]
  );
  assert.equal(filePlan(done, fileWorld({ next: { name: "Paper Moon" } })).ok, "File and start Paper Moon");
});

test("File's ticks choose the maps move and hiding shown pages", () => {
  const maps = {
      offered: true,
      ticked: true,
      reason: "",
      lines: ["Control's office moves to Shared maps: Paper Moon uses it."]
    },
    shown = [
      { id: "p1", name: "Briefing" },
      { id: "p2", name: "Harbor photo" }
    ];
  const plan = filePlan(ended(), fileWorld({ maps, shown }));
  assert.deepEqual(plan.maps, { ticked: true, locked: false, reason: "", lines: maps.lines });
  assert.deepEqual(plan.hide, {
    ticked: false,
    label: "Hide its shown pages from players (Briefing and Harbor photo)"
  });
  assert.deepEqual(
    plan.then.map(entry => entry.effect),
    ["afterActionPage", "fileMaps"]
  );
  // The folder the dialog showed goes to the effect, so a folder changed since is left alone.
  const withFolder = filePlan(ended(), fileWorld({ maps: { ...maps, folderId: "f9" }, shown }));
  assert.equal(withFolder.then[1].args.folderId, "f9");
  assert.equal("folderId" in plan.then[1].args, "folderId" in maps && !!maps.folderId);
  const both = filePlan(ended(), fileWorld({ maps, shown }), { moveMaps: false, hidePages: true });
  assert.deepEqual(
    both.then.map(entry => entry.effect),
    ["afterActionPage", "hideShownPages"]
  );
  // Only the pages the dialog named are hidden; one shown while it was open is left alone.
  assert.deepEqual(
    both.then[1].args.pageIds,
    shown.map(page => page.id)
  );
  // A move that cannot be made is shown unticked with its reason and is never done.
  const locked = filePlan(ended(), fileWorld({ maps: { ...maps, ticked: false, reason: "Too deep." } }), {
    moveMaps: true
  });
  assert.deepEqual(locked.maps, { ticked: false, locked: true, reason: "Too deep.", lines: maps.lines });
  assert.deepEqual(
    locked.then.map(entry => entry.effect),
    ["afterActionPage"]
  );
  assert.equal(filePlan(ended(), fileWorld({ maps: { offered: false } })).maps, null);
  assert.notEqual(plan.digest, filePlan(ended({ reportPosted: true }), fileWorld({ maps, shown })).digest);
});

test("Undo file makes a filed mission Ended again", () => {
  assert.ok(undoFilePlan(ended()).refuse);
  assert.deepEqual(undoFilePlan(ended({ state: "filed", ended: false })).record, {
    state: "ended",
    active: false,
    ended: true
  });
});

// ------------------------------------------------------------------------------------------------- Settlement

test("who owes: a team agent with no reward under the mission's period, not waived; a deleted agent never owes", () => {
  assert.equal(rewardKey("a.b c"), "a%2Eb%20c");
  assert.equal(settledUnder({ p7: { totalXP: 900 } }, "p7"), true);
  assert.equal(settledUnder({ p7: { totalXP: 900, reopened: true } }, "p7"), false);
  assert.equal(settledUnder({ p8: { totalXP: 900 } }, "p7"), false);
  const record = ended({ settleWaived: { tinker: true }, team: ["kestrel", "gannet", "tinker", "gone"] });
  const standing = settlementStanding(
    record,
    [
      { id: "kestrel", name: "Kestrel", rewards: { p7: { totalXP: 900 } } },
      { id: "gannet", name: "Gannet", rewards: { p8: { totalXP: 100 } } },
      { id: "tinker", name: "Tinker", rewards: {} }
    ],
    "p8"
  );
  assert.equal(standing.period, "p7");
  assert.deepEqual(standing.settled, [{ id: "kestrel", name: "Kestrel" }]);
  assert.deepEqual(standing.owed, [{ id: "gannet", name: "Gannet" }]);
  assert.deepEqual(standing.waived, [{ id: "tinker", name: "Tinker" }]);
  // A record from before period keys settles under the period running.
  assert.equal(settlementStanding({ ...record, periodKey: null }, [], "p8").period, "p8");
});

// ------------------------------------------------------------------------------------------- Through the engine

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
function registries(pages) {
  const ops = new Map(),
    effects = new Map();
  for (const [name, def] of Object.entries({ ...END_OPS, ...FILE_OPS, ...SETTLE_OPS }))
    registerMissionOp(name, def, { into: ops });
  registerMissionEffect(
    "afterActionPage",
    async ({ journalId }, tools) => {
      if (pages[journalId]?.includes("after-action")) return;
      tools.world.note("page");
      (pages[journalId] ??= []).push("after-action");
    },
    { into: effects }
  );
  for (const name of ["fileMaps", "hideShownPages", "reopenSettlements"])
    registerMissionEffect(
      name,
      async (args, tools) => {
        if (pages[name]) return;
        tools.world.note(name);
        pages[name] = args;
      },
      { into: effects }
    );
  return { ops, effects };
}
function table({ mission = coldLantern(), journals = {} } = {}) {
  const server = makeServer({
    mission: { ...mission, missionId: "cold", rev: 1 },
    journals: { cold: { name: "Cold Lantern", record: mission }, ...journals }
  });
  server.settings.sceneState = { scene: "initial", storySceneId: "d" };
  server.settings.seasons = world().seasons;
  server.settings.campaign = world().campaign;
  server.flags[`Actor.kestrel:${DOWNTIME_PATH}`] = day(1962, 3, 10);
  server.flags[`Actor.gannet:${DOWNTIME_PATH}`] = day(1962, 3, 12);
  const pages = {};
  const ana = server.client("ana", {
    registries: registries(pages),
    world: {
      defaultRecord: defaultMissionRecord,
      check: record => checkedMissionRecord(completeMissionRecord(record)).record,
      note: kind => server.write(kind, {}),
      async writeField({ uuid, path, value, expect }) {
        const key = `${uuid}:${path}`;
        if (expect !== undefined && !same(server.flags[key], expect)) return false;
        if (same(server.flags[key], value)) return true;
        server.write("flag", { key });
        server.flags[key] = value;
        return true;
      }
    }
  });
  return { server, ana, pages };
}
const endArgs = (choices = {}) => {
  const { clock, team, triumph, at } = world();
  return { clock, team, triumph, at, choices };
};
const endDigest = (record, choices) => endPlan(record, world(), choices).digest;
const state = server => ({
  mission: server.settings.mission,
  journal: server.journals.get("cold").record,
  flags: server.flags
});

test("a scene state of another scene period is no story scene for End's lead, as for its dialog", async () => {
  const { server, ana } = table();
  // As a migration before the fix left it: the story scene saved without the scene period running.
  server.settings.sceneState = { scene: null, storySceneId: "d" };
  const done = await ana.ops.missionOp("end", endArgs(), {
    digest: endPlan(coldLantern(), world({ storySceneId: null }), {}).digest
  });
  assert.equal(done.status, "done", done.message);
  assert.equal(server.settings.mission.state, "ended");
});

test("the end operation needs the dialog's digest, ends the mission and moves the anchors by compare-and-set", async () => {
  const { server, ana } = table();
  const stale = await ana.ops.missionOp("end", endArgs(), { digest: digestOf(["something else"]) });
  assert.equal(stale.status, "changed");
  assert.equal(server.settings.mission.state, "active");
  const done = await ana.ops.missionOp("end", endArgs({ dramatic: { c: "bypassed" } }), {
    digest: endDigest(coldLantern(), { dramatic: { c: "bypassed" } })
  });
  assert.equal(done.status, "done", done.message);
  const mission = server.settings.mission;
  assert.equal(mission.state, "ended");
  assert.equal(mission.pending, null);
  assert.equal(mission.scenesPlayed, 3);
  assert.equal(mission.storyScenes.c.dramaticBypassed, true);
  assert.equal(mission.settlementFigures.baseXP, done.result.baseXP);
  assert.equal(mission.damaged, false);
  assert.deepEqual(server.flags[`Actor.kestrel:${DOWNTIME_PATH}`], day(1962, 3, 15));
  assert.deepEqual(server.flags[`Actor.gannet:${DOWNTIME_PATH}`], day(1962, 3, 12));
  assert.equal(server.journals.get("cold").record.state, "ended");

  // A note put Kestrel's anchor back before Resume: Resume leaves it alone, and reopens the settled agent.
  server.flags[`Actor.kestrel:${DOWNTIME_PATH}`] = day(1962, 3, 11);
  const resumed = await ana.ops.missionOp("resume", { settled: ["Actor.gannet"] });
  assert.equal(resumed.status, "done", resumed.message);
  assert.equal(server.settings.mission.state, "active");
  assert.equal(server.settings.mission.endAnchors, null);
  assert.equal(server.settings.mission.storyScenes.c.dramaticBypassed, false);
  assert.deepEqual(server.flags[`Actor.kestrel:${DOWNTIME_PATH}`], day(1962, 3, 11));
  assert.equal((await ana.ops.missionOp("resume", {})).status, "refused");
});

test("file, undo file and file again make one After-action notes page; won't settle has its way back", async () => {
  const { server, ana, pages } = table({ mission: ended() });
  const args = { ...fileWorld(), choices: {} },
    plan = filePlan(ended(), fileWorld());
  assert.equal((await ana.ops.missionOp("file", { ...args, digest: "old" })).status, "refused");
  const filed = await ana.ops.missionOp("file", { ...args, digest: plan.digest });
  assert.equal(filed.status, "done", filed.message);
  assert.equal(server.settings.mission.state, "filed");
  assert.equal(server.settings.mission.names["Scene|docks"], "Docks");
  assert.equal(server.journals.get("cold").record.state, "filed");
  assert.deepEqual(pages.cold, ["after-action"]);
  assert.equal((await ana.ops.missionOp("file", args)).status, "refused");

  assert.equal((await ana.ops.missionOp("wontSettle", { actorId: "tinker" })).result.changed, true);
  assert.equal((await ana.ops.missionOp("wontSettle", { actorId: "tinker" })).result.changed, false);
  assert.deepEqual(server.settings.mission.settleWaived, { tinker: true });
  assert.equal((await ana.ops.missionOp("undoWontSettle", { actorId: "tinker" })).result.changed, true);
  assert.deepEqual(server.settings.mission.settleWaived, {});

  assert.equal((await ana.ops.missionOp("undoFile")).status, "done");
  assert.equal(server.settings.mission.state, "ended");
  assert.equal((await ana.ops.missionOp("undoFile")).status, "refused");
  assert.equal((await ana.ops.missionOp("file", args)).status, "done");
  assert.deepEqual(pages.cold, ["after-action"]);
});

test("a journal that only says it is in play is filed as it stands; one not in the setting cannot be un-filed", async () => {
  const stray = coldLantern({ name: "Salt Line" });
  const { server, ana, pages } = table({ journals: { salt: { name: "Salt Line", record: stray } } });
  const filed = await ana.ops.missionOp("file", { journalId: "salt" });
  assert.equal(filed.status, "done", filed.message);
  assert.equal(server.journals.get("salt").record.state, "filed");
  assert.equal(server.settings.mission.state, "active");
  assert.equal(server.settings.mission.pending, null);
  assert.deepEqual(pages.salt, ["after-action"]);
  assert.equal((await ana.ops.missionOp("undoFile", { journalId: "salt" })).status, "refused");
  assert.equal((await ana.ops.missionOp("wontSettle", { journalId: "salt", actorId: "gannet" })).status, "done");
  assert.deepEqual(server.journals.get("salt").record.settleWaived, { gannet: true });
  // The mission in the setting is not filed while Active.
  assert.equal((await ana.ops.missionOp("file", {})).status, "refused");
});

test("a failure after each write of End, Resume and File, then reconciliation, equals an uninterrupted run", async () => {
  const runs = {
    end: {
      start: () => coldLantern(),
      run: ana => ana.ops.missionOp("end", endArgs(), { digest: endDigest(coldLantern()) })
    },
    resume: { start: () => ended(), run: ana => ana.ops.missionOp("resume", { settled: ["Actor.gannet"] }) },
    file: {
      start: () => ended(),
      run: ana =>
        ana.ops.missionOp("file", {
          ...fileWorld({ maps: { offered: true, ticked: true, lines: [] }, shown: [{ id: "p1", name: "Briefing" }] }),
          choices: { hidePages: true }
        })
    }
  };
  for (const [name, { start, run }] of Object.entries(runs)) {
    const prepare = () => {
      const made = table({ mission: start() });
      if (name === "resume") made.server.flags[`Actor.kestrel:${DOWNTIME_PATH}`] = day(1962, 3, 15);
      return made;
    };
    const clean = prepare();
    assert.equal((await run(clean.ana)).status, "done", name);
    const writes = clean.server.writes.length,
      want = state(clean.server);
    assert.ok(writes >= 3, `${name}: ${writes} writes`);
    for (let n = 1; n <= writes; n += 1) {
      const broken = prepare();
      broken.server.failAt = n;
      await run(broken.ana).catch(() => null);
      broken.server.failAt = 0;
      await broken.ana.ops.reconcileMissions();
      await broken.server.advance(3000);
      const got = state(broken.server);
      assert.equal(got.mission.pending ?? null, null, `${name}, write ${n}: pending`);
      const { rev: _a, ...a } = got.mission,
        { rev: _b, ...b } = want.mission;
      // A write that failed before the setting was written leaves the mission as it was: the GC presses again.
      if (a.state !== b.state) assert.equal(a.state, start().state, `${name}, write ${n}: untouched`);
      else {
        assert.deepEqual(a, b, `${name}, write ${n}: setting`);
        assert.deepEqual(got.flags, want.flags, `${name}, write ${n}: flags`);
        assert.deepEqual(broken.pages, clean.pages, `${name}, write ${n}: effects`);
      }
    }
  }
});

test("the settlement defaults name the period a mission settles under, and a filed mission keeps its figures", async () => {
  const { missionSettlementDefaults } = await import("../module/apps/gc/mission-defaults.mjs");
  const before = globalThis.game;
  const withMission = mission => {
    globalThis.game = { settings: { get: (_scope, key) => (key === "mission" ? mission : { qualities: [] }) } };
    return missionSettlementDefaults();
  };
  try {
    const filed = ended({ state: "filed", ended: false });
    assert.deepEqual(withMission(filed), {
      baseXP: filed.settlementFigures.baseXP,
      threatLevel: 3,
      triumph: true,
      periodKey: "p7"
    });
    assert.equal(withMission(coldLantern()).periodKey, "p7");
    // A record from before period keys settles under the period running, as before.
    assert.equal("periodKey" in withMission({ active: true, threatLevel: 2 }), false);
    assert.deepEqual(withMission({ active: false, ended: false }), {
      baseXP: 0,
      threatLevel: null,
      triumph: false
    });
  } finally {
    globalThis.game = before;
  }
});

test("End takes the GC's own base XP, done ticks and a narrated count, and keeps the rest by the rules", () => {
  const record = coldLantern();
  const own = endPlan(record, world(), { baseXP: 5000, done: { "objectives:o2": true } });
  assert.equal(own.record.baseXpOverride, 5000);
  assert.equal(own.record.settlementFigures.baseXP, 5000);
  assert.equal(own.baseXPSet, true);
  assert.equal(own.record.objectives[1].complete, true);
  assert.ok(own.rulesXP > endPlan(record, world()).rulesXP, "a done objective adds its XP to the rules' figure");
  assert.equal("baseXpOverride" in endPlan(record, world()).record, false);
  // A figure set before End stands; a blank field keeps it.
  const kept = endPlan(coldLantern({ baseXpOverride: 700 }), world());
  assert.deepEqual([kept.baseXP, kept.baseXPSet, kept.record.settlementFigures.baseXP], [700, true, 700]);
  // Unticking a faced antagonist takes its XP off, off the plan's own reading.
  const unfaced = endPlan(record, world(), { done: { "antagonists:kray": false } });
  assert.equal(unfaced.record.antagonists[0].encountered, false);
  assert.ok(unfaced.baseXP < endPlan(record, world()).baseXP);
  // Narrated: the typed count is kept; on a played mission it is ignored.
  const narrated = coldLantern({ storyScenes: {}, scenesPlayed: 1 });
  assert.equal(endPlan(narrated, world({ storySceneId: null }), { scenesPlayed: 4 }).record.scenesPlayed, 4);
  assert.equal(endPlan(record, world(), { scenesPlayed: 9 }).record.scenesPlayed, 3);
  // The digest names the rows the dialog showed.
  assert.ok(JSON.stringify(endPlan(record, world()).lines).includes("objectives:o2"));
});

test("Wrap-up's changes after End refresh the figures in one place, and the GC's own base XP holds", () => {
  const ended = { ...coldLantern(), ...endPlan(coldLantern(), world()).record },
    current = { inPlay: true, record: ended };
  const done = END_OPS.setDone.apply(current, { list: "objectives", key: "o2", done: true });
  assert.equal(done.record.objectives[1].complete, true);
  assert.ok(done.record.settlementFigures.baseXP > ended.settlementFigures.baseXP);
  assert.equal(done.pending, undefined, "nobody's XP is touched");
  assert.throws(() => END_OPS.setDone.apply(current, { list: "objectives", key: "gone", done: true }), /gone/);
  // A Threat Level changed elsewhere is picked up by the next Wrap-up write.
  const tl = END_OPS.setDone.apply(
    { inPlay: true, record: { ...ended, threatLevel: 5 } },
    { list: "objectives", key: "o1", done: true }
  );
  assert.equal(tl.record.settlementFigures.threatLevel, 5);
  // A narrated mission's count is the one typed on the row.
  const narrated = { inPlay: true, record: { ...ended, storyScenes: {} } };
  const typed = END_OPS.setScenesOverride.apply(narrated, { list: "objectives", key: "o1", value: 3 });
  assert.equal(typed.record.objectives[0].scenes, 3);
  assert.equal("scenesOverride" in typed.record.objectives[0], false);

  // The GC's own base XP: kept through later changes; null goes back to the rules.
  const set = END_OPS.setBaseXp.apply(current, { value: 4000 });
  assert.deepEqual(
    [set.record.baseXpOverride, set.record.settlementFigures.baseXP, set.result.changed],
    [4000, 4000, true]
  );
  const own = { inPlay: true, record: { ...ended, ...set.record } };
  assert.equal(END_OPS.setBaseXp.apply(own, { value: 4000 }).result.changed, false);
  const later = END_OPS.setDone.apply(own, { list: "objectives", key: "o2", done: true });
  assert.equal(later.record.settlementFigures, undefined, "the GC's own base XP does not follow the rows");
  const cleared = END_OPS.setBaseXp.apply(own, { value: null });
  assert.equal(cleared.record.baseXpOverride, null);
  assert.equal(cleared.record.settlementFigures.baseXP, ended.settlementFigures.baseXP);
  assert.throws(() => END_OPS.setBaseXp.apply(current, { value: -5 }), /whole number/);
  // Before End there are no figures: the record alone changes.
  assert.deepEqual(END_OPS.setBaseXp.apply({ inPlay: true, record: coldLantern() }, { value: 10 }).record, {
    baseXpOverride: 10
  });
});

test("End's digest moves with another GC's done, ignored or base XP edit; File refreshes the figures", () => {
  const record = coldLantern(),
    digest = change => endPlan({ ...record, ...change }, world()).digest;
  const done = record.objectives.map((entry, index) => (index === 1 ? { ...entry, complete: true } : entry));
  assert.notEqual(digest({ objectives: done }), digest({}), "a done mark set elsewhere");
  assert.notEqual(digest({ baseXpOverride: 900 }), digest({}), "the GC's own base XP set elsewhere");
  assert.notEqual(digest({ threatLevel: 7 }), digest({}), "a Threat Level edited elsewhere");
  // A numeric string from a form field is stored as the number missionBaseXP reads.
  const set = END_OPS.setBaseXp.apply({ inPlay: true, record: ended() }, { value: "250" });
  assert.equal(set.record.baseXpOverride, 250);
  // End, then a Threat Level edit, then File: the filed figures read the new Threat Level.
  const filed = filePlan(ended({ threatLevel: 6 }), fileWorld());
  assert.equal(filed.record.settlementFigures.threatLevel, 6);
});

test("every Wrap-up write refreshes the figures, new figures drop Leave it, and a moved complication refuses", () => {
  const base = ended(),
    at = record => ({ inPlay: true, record });
  // A Threat Level edited elsewhere is read by the next write, whichever it is.
  const tl = { ...base, threatLevel: 5 };
  assert.equal(END_OPS.markReportPosted.apply(at(tl)).record.settlementFigures.threatLevel, 5);
  assert.equal(SETTLE_OPS.wontSettle.apply(at(tl), { actorId: "a1" }).record.settlementFigures.threatLevel, 5);
  assert.equal(
    END_OPS.leaveFigures.apply(at(tl), {
      actorId: "a1",
      expect: { baseXP: tl.settlementFigures.baseXP, threatLevel: 5 }
    }).record.settlementFigures.threatLevel,
    5
  );
  assert.throws(
    () => END_OPS.leaveFigures.apply(at(tl), { actorId: "a1", expect: base.settlementFigures }),
    /changed since/,
    "Leave it refuses figures the GC was not shown"
  );
  // Leave it at 200, then 300, a settlement at 300, then back to 200: the new difference shows.
  let record = { ...base, ...END_OPS.setBaseXp.apply(at(base), { value: 200 }).record };
  const reward = { baseXP: 100, threatLevel: record.settlementFigures.threatLevel };
  record = {
    ...record,
    ...END_OPS.leaveFigures.apply(at(record), { actorId: "a1", expect: record.settlementFigures }).record
  };
  assert.equal(figuresDiffer(record, "a1", reward), null, "left as it is");
  record = { ...record, ...END_OPS.setBaseXp.apply(at(record), { value: 300 }).record };
  assert.deepEqual(record.settlementFigures.seen, {}, "new figures drop the Leave it");
  record = { ...record, ...END_OPS.setBaseXp.apply(at(record), { value: 200 }).record };
  assert.ok(figuresDiffer(record, "a1", { ...reward, baseXP: 300 }), "the 300 settlement now differs");
  // Row ids are positions: the label pressed must still be there.
  const rows = missionWideRows(base);
  if (rows.length) {
    const [row] = rows;
    assert.ok(END_OPS.setIgnored.apply(at(base), { rowId: row.id, label: row.label, ignored: true }).record);
    assert.throws(
      () => END_OPS.setIgnored.apply(at(base), { rowId: row.id, label: "Something else", ignored: true }),
      /gone/
    );
  }
});

test("blank or non-numeric fields are not 0, and End returns the ticks and count it was given", () => {
  assert.deepEqual(
    ["  ", false, [], "-0", " 12 ", null].map(value => wholeOrNull(value)),
    [null, null, null, 0, 12, null]
  );
  assert.ok(Object.is(wholeOrNull(-0), 0));
  assert.throws(() => END_OPS.setBaseXp.apply({ inPlay: true, record: ended() }, { value: " " }), /whole number/);
  const record = coldLantern();
  assert.equal("baseXpOverride" in endPlan(record, world(), { baseXP: "   " }).record, false);
  const plan = endPlan(record, world(), { done: { "objectives:o2": true } });
  assert.equal(plan.done.find(row => row.id === "objectives:o2").done, true);
  const narrated = coldLantern({ storyScenes: {}, scenesPlayed: 1 });
  assert.equal(endPlan(narrated, world({ storySceneId: null }), { scenesPlayed: 4 }).scenesPlayed, 4);
  assert.notEqual(
    endPlan(narrated, world({ storySceneId: null })).digest,
    endPlan({ ...narrated, scenesPlayed: 2 }, world({ storySceneId: null })).digest,
    "a count typed elsewhere moves the digest"
  );
  assert.throws(() => END_OPS.setDone.apply({ inPlay: true, record: ended() }, { list: "toString", key: "x" }), /gone/);
});

test("End reads the record's roster: an agent removed while End was open keeps its anchor, and the digest moves", () => {
  const record = coldLantern(),
    full = endPlan(record, world()),
    fewer = { ...record, team: record.team.slice(1) };
  assert.notEqual(endPlan(fewer, world()).digest, full.digest);
  const removed = record.team[0];
  assert.equal(removed in endPlan(fewer, world()).anchors, false);
  // Undo file refreshes the figures too.
  const filed = ended({ threatLevel: 8, state: "filed" });
  const undone = undoFilePlan(filed);
  assert.equal(undone.record.settlementFigures.threatLevel, 8);
});

test("File reads waivers from the record and its digest moves with the roster; Resume dates its reopening", () => {
  const record = ended(),
    waived = { ...record, settleWaived: { gannet: true } },
    staleWorld = fileWorld({ team: fileWorld().team.map(agent => ({ ...agent, waived: agent.id === "gannet" })) });
  // The caller's snapshot says waived; the record no longer does, so Gannet still owes.
  const owes = filePlan(record, staleWorld).open.find(step => step.id === "settle");
  assert.ok(owes?.agents.includes("gannet"));
  assert.equal(
    filePlan(waived, fileWorld())
      .open.find(step => step.id === "settle")
      ?.agents.includes("gannet") ?? false,
    false
  );
  assert.notEqual(filePlan(record, fileWorld()).digest, filePlan({ ...record, team: ["kestrel"] }, fileWorld()).digest);
  // Resume names each reward it saw, so a replay never reopens a newer one.
  const resumed = END_OPS.resume.apply(
    { inPlay: true, record },
    { settled: [{ uuid: "Actor.gannet", settlementId: "s1" }] }
  );
  assert.deepEqual(resumed.pending.then.find(entry => entry.effect === "reopenSettlements").args, {
    periodKey: record.periodKey ?? null,
    uuids: ["Actor.gannet"],
    ids: { "Actor.gannet": "s1" }
  });
});

test("a cleared Threat Level compares with the agent's level, and End refuses a typed figure that is not a number", () => {
  const record = ended(),
    figures = { ...record.settlementFigures, threatLevel: null },
    cleared = { ...record, threatLevel: null, settlementFigures: figures },
    reward = { baseXP: figures.baseXP, threatLevel: 2, level: 5 };
  const differ = figuresDiffer(cleared, "a1", reward);
  assert.equal(differ.now.threatLevel, 5);
  // Leave it takes back what was shown, the record's own figures, and does not refuse.
  assert.ok(
    END_OPS.leaveFigures.apply({ inPlay: true, record: cleared }, { actorId: "a1", expect: differ.shown }).record
  );
  assert.equal(figuresDiffer(cleared, "a1", { ...reward, threatLevel: 5 }), null);
  assert.match(endPlan(coldLantern(), world(), { baseXP: "lots" }).refuse, /whole number of base XP/);
});

test("a failed critical objective is charged to an agent once, however many GCs confirm it", () => {
  const record = ended({
      objectives: [{ id: "o1", name: "Exfiltrate the courier", grade: 2, critical: true, complete: false }]
    }),
    row = { actor: "kestrel", criticalObjectives: ["o1"], infraction: "x" };
  const first = END_OPS.addInfractions.apply({ inPlay: true, record }, { rows: [row] });
  assert.equal(first.record.infractions.length, (record.infractions ?? []).length + 1);
  const again = END_OPS.addInfractions.apply({ inPlay: true, record: { ...record, ...first.record } }, { rows: [row] });
  assert.deepEqual(again.result, { changed: false, accepted: [] });
  // The first names the rows it kept, so the caller takes back a deduction the op turned away.
  assert.deepEqual(first.result.accepted, [row.id]);
});
