import test from "node:test";
import assert from "node:assert/strict";
import { defaultMissionRecord, defaultStoryScene } from "../module/apps/gc/missions/record.mjs";
import { END_OPS, criticalExposure, endPlan } from "../module/apps/gc/missions/plans/end.mjs";
import { filePlan } from "../module/apps/gc/missions/plans/file.mjs";
import { wrapupModel } from "../module/apps/gc/missions/console/wrapup/model.mjs";
import {
  endChoices,
  endDialogContent,
  fileDialogContent
} from "../module/apps/gc/missions/console/wrapup/dialog-content.mjs";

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
function coldLantern(change = {}) {
  return {
    ...defaultMissionRecord(),
    name: "Cold Lantern",
    state: "active",
    active: true,
    threatLevel: 3,
    periodKey: "p7",
    team: ["kestrel", "gannet", "tinker"],
    objectives: [
      { id: "o1", name: "Exfiltrate the courier", grade: 2, critical: true, complete: true },
      { id: "o2", name: "Find the manifest", grade: 3, critical: true, complete: false }
    ],
    antagonists: [{ id: "kray", name: "Dr. Kray", full: true, encountered: true }],
    security: [{ id: "alarm", key: "sec1", name: "Alarm grid", xp: 50 }],
    timeLimit: true,
    scenesPlayed: 2,
    storyScenes: {
      a: scene("intel", 0, "", { played: played(1, { closed: true }) }),
      b: scene("standard", 1, "Docks at night", {
        objectives: ["o2"],
        complications: ["sec1"],
        antagonists: [{ key: "kray", place: "", mayTurnUp: false }],
        played: played(2, { closed: true, rows: { kray: "faced", sec1: "bypassed" } })
      }),
      c: scene("dramatic", 2, "Cellar", { played: played(3, { closed: true }) }),
      d: scene("standard", 3, "Rooftop escape", {
        objectives: ["o1"],
        antagonists: [{ key: "kray", place: "", mayTurnUp: false }],
        played: played(4, { rows: { o1: "done" } })
      }),
      x: scene("standard", 9, "Back alley", { extra: true, played: played(5, { closed: true }) })
    },
    ...change
  };
}
const team = [
  { id: "kestrel", name: "Kestrel", rewards: { p7: { totalXP: 900 } } },
  { id: "gannet", name: "Gannet", rewards: {} },
  { id: "tinker", name: "Tinker", rewards: {} }
];
const world = {
  storySceneId: "d",
  seasons: {},
  campaign: { qualities: [] },
  clock: { year: 1962, month: 3, day: 15 },
  team: []
};
const endedRecord = () => {
  const record = coldLantern();
  return { ...record, ...endPlan(record, world).record };
};
const buttons = step => [...step.buttons, ...step.after].map(button => button.action);
const stepOf = (model, id) => model.steps.find(step => step.id === id);

test("Wrap-up with nothing in the setting says so and offers Campaign", () => {
  assert.deepEqual(wrapupModel(), { empty: true, text: "Nothing to wrap up.", campaign: "Go to Campaign" });
  assert.equal(wrapupModel({ record: coldLantern(), setting: "none" }).empty, true);
});

test("Active: End mission is the filled button, agents cannot settle yet and File waits for End", () => {
  const model = wrapupModel({
    record: coldLantern(),
    setting: "active",
    team,
    running: "p7",
    baseXP: 1325,
    primary: { action: "endMission" }
  });
  assert.equal(model.header, "Wrap up Cold Lantern");
  assert.deepEqual(model.facts, [
    "Story scenes: 3 of 3 played, +1 extra",
    "Objectives: 1 of 2 done; 1 critical not done"
  ]);
  assert.deepEqual(
    model.steps.map(step => step.number),
    [1, 2, 3, 4, 5, 6]
  );
  assert.deepEqual(stepOf(model, "end").buttons, [{ action: "endMission", label: "End mission…", cls: "gc-primary" }]);
  assert.equal(stepOf(model, "report").state, "1,325 base XP earned");
  assert.deepEqual(
    stepOf(model, "settle").agents.map(agent => [agent.name, agent.state, agent.buttons.length]),
    [
      ["Kestrel", "settled", 0],
      ["Gannet", "not yet", 0],
      ["Tinker", "not yet", 0]
    ]
  );
  assert.deepEqual(buttons(stepOf(model, "file")), []);
  assert.equal(stepOf(model, "file").state, "after End mission");
  // One filled button in the whole view.
  const filled = model.steps.flatMap(step => [...step.buttons, ...step.after]).filter(button => button.cls);
  assert.equal(filled.length, 1);
});

test("Ended: Resume, the steps' states, Settle and Won't settle, and File", () => {
  const record = {
    ...endedRecord(),
    reportPosted: true,
    standingPaid: { kestrel: {} },
    settleWaived: { tinker: true }
  };
  record.infractions = [{ id: "i1" }];
  const model = wrapupModel({
    record,
    setting: "ended",
    team,
    running: "p9",
    baseXP: 1325,
    primary: { action: "awardStanding" }
  });
  assert.deepEqual(buttons(stepOf(model, "end")), ["resumeMission"]);
  assert.equal(stepOf(model, "end").state, "done");
  assert.equal(stepOf(model, "report").state, "1,325 base XP earned; posted");
  assert.equal(stepOf(model, "exposure").state, "1 infraction so far");
  assert.equal(stepOf(model, "standing").state, "paid to 1 of 3");
  assert.equal(stepOf(model, "standing").buttons[0].cls, "gc-primary");
  // Settled is judged under the mission's own period (p7), not the one running now (p9).
  assert.deepEqual(
    stepOf(model, "settle").agents.map(agent => [agent.name, agent.state, agent.buttons.map(button => button.action)]),
    [
      ["Kestrel", "settled", []],
      ["Gannet", "not yet", ["settleAgent", "wontSettle"]],
      ["Tinker", "won't settle", ["undoWontSettle"]]
    ]
  );
  assert.deepEqual(stepOf(model, "file").buttons, [{ action: "fileMission", label: "File mission…", cls: "" }]);
  const waiting = wrapupModel({ record, setting: "ended", team, next: { id: "pm", name: "Paper Moon" } });
  assert.deepEqual(waiting.next, { text: "then Paper Moon", forget: "Forget" });
  assert.equal(stepOf(waiting, "file").buttons[0].label, "File and start Paper Moon");
});

test("Filed, still in the setting: the header says so, open steps keep their buttons, step 6 offers Undo file", () => {
  const record = { ...endedRecord(), state: "filed", ended: false };
  const model = wrapupModel({ record, setting: "filed", team, running: "p7", afterAction: true });
  assert.equal(model.header, "Cold Lantern, filed");
  assert.deepEqual(buttons(stepOf(model, "end")), []);
  assert.deepEqual(buttons(stepOf(model, "report")), ["postXPReport"]);
  assert.deepEqual(buttons(stepOf(model, "file")), ["undoFile", "afterActionNotes"]);
  assert.equal(stepOf(model, "file").label, "Filed");
  assert.deepEqual(buttons(stepOf(wrapupModel({ record, setting: "filed", team }), "file")), ["undoFile"]);
});

test("the three sections hold each row's count, its override and the mission-wide ignored ticks", () => {
  const record = endedRecord();
  record.objectives[0].scenesOverride = 2;
  record.timeLimit = { ignored: true };
  const [objectives, antagonists, complications] = wrapupModel({ record, setting: "ended", team }).sections;
  assert.equal(objectives.title, "Objectives (2)");
  assert.deepEqual(
    objectives.rows.map(row => [row.name, row.mark, row.count, row.overridden]),
    [
      ["Exfiltrate the courier", "done", "2 story scenes (set by GC)", true],
      ["Find the manifest", "not done", "1 story scene", false]
    ]
  );
  assert.deepEqual(
    antagonists.rows.map(row => [row.name, row.mark, row.count]),
    [["Dr. Kray", "faced", "1 story scene (2 planned)"]]
  );
  assert.equal(complications.title, "Complications (2)");
  assert.equal(complications.fact, "Time limit: ignored (half)");
  assert.deepEqual(complications.placed, [{ name: "Alarm grid", count: "0 story scenes, 1 bypassed (half)" }]);
  assert.deepEqual(
    complications.wide.map(row => [row.id, row.state, row.toggle]),
    [["timeLimit", "ignored (half)", "Count in full"]]
  );
});

test("the override and ignored operations change one row and refuse a row that is gone", () => {
  const current = { inPlay: true, record: endedRecord() };
  const set = END_OPS.setScenesOverride.apply(current, { list: "objectives", key: "o2", value: 3 });
  assert.equal(set.record.objectives[1].scenesOverride, 3);
  assert.equal("scenesOverride" in set.record.objectives[0], false);
  current.record.objectives[1].scenesOverride = 3;
  const cleared = END_OPS.setScenesOverride.apply(current, { list: "objectives", key: "o2", value: null });
  assert.equal("scenesOverride" in cleared.record.objectives[1], false);
  assert.throws(() => END_OPS.setScenesOverride.apply(current, { list: "objectives", key: "nope", value: 1 }), /gone/);
  assert.throws(
    () => END_OPS.setScenesOverride.apply(current, { list: "objectives", key: "o2", value: -1 }),
    /whole number/
  );
  assert.throws(() => END_OPS.setScenesOverride.apply(current, { list: "security", key: "sec1", value: 1 }), /gone/);
  assert.deepEqual(END_OPS.setIgnored.apply(current, { rowId: "timeLimit", ignored: true }).record, {
    timeLimit: { ignored: true }
  });
  assert.throws(() => END_OPS.setIgnored.apply(current, { rowId: "exposure:4", ignored: true }), /gone/);
  assert.throws(() => END_OPS.setIgnored.apply({ inPlay: false, record: null }, { rowId: "timeLimit" }), /in play/);
  const added = END_OPS.addInfractions.apply(current, { rows: [{ id: "x" }] });
  assert.deepEqual(added.record.infractions, [{ id: "x" }]);
});

test("critical objectives not completed are exposure, once per agent", () => {
  const record = coldLantern();
  const exposure = criticalExposure(record);
  assert.deepEqual(
    exposure.failed.map(entry => entry.objective.id),
    ["o2"]
  );
  assert.ok(exposure.failed[0].penalty.reputation < 0);
  assert.equal(exposure.dueFor("gannet").length, 1);
  record.infractions = [{ actor: "gannet", criticalObjectives: ["o2"] }];
  assert.equal(criticalExposure(record).dueFor("gannet").length, 0);
  assert.equal(criticalExposure(record).dueFor("tinker").length, 1);
});

test("the End dialog lays out the plan in the design's order, and its answers come back as choices", () => {
  const record = coldLantern(),
    plan = endPlan(record, world),
    html = endDialogContent(plan, { critical: "Record exposure for each agent" });
  const order = [
    "Resume mission reopens it",
    'name="recordCritical"',
    "Ending: Story scene 3: Rooftop escape",
    'name="counted"',
    'name="row-0"',
    "Scripted dramatic story scenes",
    "Cellar (2) did not run dramatic:",
    'name="dram-0" value="none" checked',
    "Base XP: did not come up",
    "Counts against the plan",
    "Mission-wide complications",
    "Time limit ignored (half, p.435)",
    "End date: Thu 15 Mar 1962 (the clock)"
  ].map(text => html.indexOf(text));
  assert.ok(
    order.every(at => at >= 0),
    JSON.stringify(order)
  );
  assert.deepEqual(
    [...order].sort((a, b) => a - b),
    order
  );
  assert.equal(html.includes("<script"), false);
  // Nothing changed: no row ticks are sent.
  const rows = Object.fromEntries(plan.closing.rows.map((row, index) => [`row-${index}`, row.ticked]));
  assert.deepEqual(endChoices(plan, { counted: true, ...rows, "dram-0": "none", "ign-0": false }), {
    counted: true,
    rows: {},
    dramatic: { c: "none" },
    ignored: { timeLimit: false }
  });
  const first = plan.closing.rows[0];
  const changed = endChoices(plan, {
    counted: false,
    ...rows,
    "row-0": !first.ticked,
    "dram-0": "bypassed",
    "ign-0": true
  });
  assert.deepEqual(changed, {
    counted: false,
    rows: { [first.id]: !first.ticked },
    dramatic: { c: "bypassed" },
    ignored: { timeLimit: true }
  });
  // An own-year mission has no end date line; the Intel Phase has no Count it line.
  assert.equal(endDialogContent(endPlan({ ...record, ownYear: 1955 }, world)).includes("End date"), false);
  assert.equal(endDialogContent(endPlan(record, { ...world, storySceneId: "a" })).includes('name="counted"'), false);
  // A name is escaped.
  const odd = coldLantern();
  odd.objectives[0].name = "<b>Courier</b>";
  assert.equal(endDialogContent(endPlan(odd, world)).includes("<b>Courier</b>"), false);
});

test("the File dialog shows open steps with their buttons, the maps row and the hide tick", () => {
  const plan = filePlan(endedRecord(), {
    journalId: "cold",
    team: [
      { id: "kestrel", name: "Kestrel", settled: true },
      { id: "gannet", name: "Gannet", settled: false }
    ],
    maps: { offered: true, ticked: true, lines: ["Control's office moves to Shared maps: Paper Moon uses it."] },
    shown: [{ id: "p1", name: "Briefing" }]
  });
  const html = fileDialogContent(plan);
  for (const text of [
    "Filing keeps the record",
    "Still open; Wrap-up keeps them until the next Start:",
    'data-file-step="postXPReport"',
    'data-file-step="awardStanding"',
    "Gannet has not settled",
    'name="moveMaps" checked',
    "Control&#x27;s office moves to Shared maps",
    'name="hidePages"',
    "Hide its shown pages from players (Briefing)"
  ])
    assert.ok(
      html.includes(text) ||
        html.includes(text.replace("&#x27;", "&#39;")) ||
        html.includes(text.replace("&#x27;", "'")),
      text
    );
  const locked = fileDialogContent(
    filePlan(endedRecord(), {
      journalId: "cold",
      maps: { offered: true, ticked: false, reason: "Too deep.", lines: [] }
    })
  );
  assert.ok(locked.includes('name="moveMaps" disabled'));
  assert.ok(locked.includes("Too deep."));
});

test("End starts the count tick from the stored count of the story scene being played", () => {
  const uncounted = coldLantern();
  uncounted.storyScenes.d.played.counted = false;
  assert.equal(endPlan(uncounted, world).counted, false);
  assert.equal(endDialogContent(endPlan(uncounted, world)).includes("data-counted-list hidden"), true);
  assert.equal(endPlan(uncounted, world, { counted: true }).counted, true);
  assert.equal(endPlan(coldLantern(), world).counted, true);
  assert.equal(endPlan(coldLantern(), world, { counted: false }).counted, false);
});
