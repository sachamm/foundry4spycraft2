import test from "node:test";
import assert from "node:assert/strict";
import { defaultMissionRecord, defaultStoryScene } from "../module/apps/gc/missions/record.mjs";
import { END_OPS, criticalExposure, endPlan } from "../module/apps/gc/missions/plans/end.mjs";
import { filePlan } from "../module/apps/gc/missions/plans/file.mjs";
import { wrapupModel } from "../module/apps/gc/missions/console/wrapup/model.mjs";
import { xpReportContent } from "../module/apps/gc/missions/console/wrapup/report-content.mjs";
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
  assert.equal(stepOf(model, "report").state, "base XP earned");
  assert.equal(stepOf(model, "report").value.shown, "1,325");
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
  assert.equal(stepOf(model, "report").state, "base XP earned; Threat Level 3; posted");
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

test("no team ticked: nobody is listed, and the Settle step says so and opens Mission details at the team (#637)", () => {
  const record = { ...endedRecord(), team: [], reportPosted: true },
    model = wrapupModel({ record, journalId: "j1", setting: "ended", team: [], running: "p7", baseXP: 1325 }),
    settle = stepOf(model, "settle");
  assert.deepEqual(settle.agents, []);
  assert.equal(settle.note.text, "No team ticked: nobody settles XP or is paid standing until you tick one.");
  assert.deepEqual(
    settle.note.buttons.map(button => [button.action, button.label, button.label2, button.key, button.field]),
    [["editDetails", "Edit details…", "Edit details: team", "j1", "team"]]
  );
  assert.equal(stepOf(model, "standing").state, "no agents on the team");
  // File reads the same team: no open step for standing or settling.
  assert.deepEqual(filePlan(record, { journalId: "j1", team: [] }).open, []);
  // A mission from before journals has no Mission details to open: the line stays, without the button.
  const old = wrapupModel({ record, setting: "ended", team: [], running: "p7" });
  assert.deepEqual(stepOf(old, "settle").note.buttons, []);
  // A ticked team has its list and no such line, even when its agents are gone from the world.
  for (const listed of [team, []]) {
    const ticked = wrapupModel({
      record: endedRecord(),
      journalId: "j1",
      setting: "ended",
      team: listed,
      running: "p7"
    });
    assert.equal(stepOf(ticked, "settle").note, null);
  }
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
  const model = wrapupModel({ record, setting: "ended", team }),
    played = model;
  const [objectives, antagonists, complications] = model.sections;
  // Each played story scene, in played order, opens M's All at stake on it.
  assert.deepEqual(
    played.played.map(row => row.name),
    ["Intel Phase", "Docks at night (1)", "Cellar (2)", "Rooftop escape (3)", "Extra: Back alley"]
  );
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
  // An ended mission's base XP follows the change (the time limit's XP halves), unless the GC set their own.
  const ignored = END_OPS.setIgnored.apply(current, { rowId: "timeLimit", label: "Time limit", ignored: true });
  assert.deepEqual(ignored.record.timeLimit, { ignored: true });
  assert.equal(ignored.record.settlementFigures.baseXP, 375);
  assert.equal(ignored.pending, undefined);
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
    ignored: { timeLimit: false },
    done: {}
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
    ignored: { timeLimit: true },
    done: {}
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
  assert.match(fileDialogContent(plan, 2), /Waiting requests: 2.*unanswered/);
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

test("the End dialog's quick path: what happened, a narrated count, the GC's own base XP and the report tick", () => {
  const record = coldLantern(),
    plan = endPlan(record, world),
    html = endDialogContent(plan);
  // Every objective and antagonist has a tick, as the closing list leaves it.
  assert.deepEqual(
    plan.done.map(row => [row.id, row.done]),
    [
      ["objectives:o1", true],
      ["objectives:o2", false],
      ["antagonists:kray", true]
    ]
  );
  assert.ok(
    html.includes("What happened") && html.includes("Find the manifest: done") && html.includes("Dr. Kray: faced")
  );
  assert.ok(html.includes('name="baseXP"') && html.includes('name="postReport" checked'));
  // A played mission counts its story scenes from the plan: no typed count.
  assert.equal(html.includes('name="scenesPlayed"'), false);
  assert.equal(endDialogContent(plan, { reportPosted: true }).includes('name="postReport" checked'), false);
  // Every Done answer shown is sent, so what the GC sees ticked is saved; a blank base XP is the rules' figure.
  const ticks = Object.fromEntries(plan.done.map((row, index) => [`done-${index}`, row.done]));
  const choices = endChoices(plan, { ...ticks, "done-1": true, baseXP: null });
  assert.deepEqual(
    choices.done,
    Object.fromEntries(plan.done.map((row, index) => [row.id, index === 1 ? true : row.done]))
  );
  assert.equal(choices.done["objectives:o2"], true);
  assert.equal("baseXP" in choices, false);
  assert.equal(endChoices(plan, { baseXP: 900 }).baseXP, 900);

  // Narrated: no story scenes beyond the Intel Phase, so the GC types the count.
  const narrated = { ...coldLantern(), storyScenes: {}, scenesPlayed: 2 },
    quick = endPlan(narrated, { ...world, storySceneId: null });
  assert.equal(quick.narrated, true);
  assert.ok(endDialogContent(quick).includes('name="scenesPlayed" min="0" max="1000" step="1" value="2"'));
  assert.equal(endChoices(quick, { scenesPlayed: 4 }).scenesPlayed, 4);
  assert.equal("scenesPlayed" in endChoices(quick, { scenesPlayed: "" }), false);
});

test("Wrap-up rows toggle done and faced, any row takes a count, and step 2's base XP is a value button", () => {
  const record = endedRecord();
  const model = wrapupModel({ record, setting: "ended", team, baseXP: record.settlementFigures.baseXP, rulesXP: 1325 });
  const [objectives, antagonists] = model.sections;
  assert.deepEqual(
    objectives.rows.map(row => [row.mark, row.done, row.toggle, row.canSet]),
    [
      ["done", true, "Mark not done", true],
      ["not done", false, "Mark done", true]
    ]
  );
  assert.equal(antagonists.rows[0].toggle, "Mark not faced");
  const report = stepOf(model, "report");
  // The shared value button (value-button.mjs): the rules' figure in its tooltip, its own Clear while set.
  assert.equal(report.value.name, "baseXp");
  assert.equal(report.value.tooltip, "By the rules: 1,325");
  assert.equal(report.value.set, false);
  assert.deepEqual(buttons(report), ["postXPReport"]);
  const own = { ...record, baseXpOverride: 2000, settlementFigures: { ...record.settlementFigures, baseXP: 2000 } };
  const set = stepOf(wrapupModel({ record: own, setting: "ended", team, baseXP: 2000, rulesXP: 1325 }), "report");
  assert.deepEqual([set.value.shown, set.value.set, set.value.setText], ["2,000", true, "(set by GC)"]);
  assert.deepEqual(buttons(set), ["postXPReport"]);
  // Scoped to the mission it shows, so a late save never lands on another's button.
  assert.equal(
    stepOf(wrapupModel({ record: own, setting: "ended", team, baseXP: 2000, scope: '["j1","p7"]' }), "report").value
      .scope,
    '["j1","p7"]'
  );
  // The base XP can be set before End too.
  assert.equal(stepOf(wrapupModel({ record: coldLantern(), setting: "active", team }), "report").value.name, "baseXp");
});

test("an agent who settled at other figures sees both, with Settle again and Leave it; nobody's XP moves", () => {
  const record = endedRecord(),
    figures = record.settlementFigures,
    at = (baseXP, threatLevel = 3) => ({ p7: { baseXP, threatLevel, totalXP: 900 } });
  const crew = [
    { id: "kestrel", name: "Kestrel", rewards: at(figures.baseXP) },
    { id: "gannet", name: "Gannet", rewards: at(figures.baseXP + 100) },
    { id: "tinker", name: "Tinker", rewards: at(figures.baseXP, 2) }
  ];
  const agents = stepOf(wrapupModel({ record, setting: "ended", team: crew }), "settle").agents;
  const n = value => value.toLocaleString("en-US");
  assert.deepEqual(
    agents.map(agent => [agent.name, agent.state, agent.buttons.map(button => button.action)]),
    [
      ["Kestrel", "settled", []],
      [
        "Gannet",
        `settled at ${n(figures.baseXP + 100)}; the mission now reads ${n(figures.baseXP)}`,
        ["settleAgain", "leaveFigures"]
      ],
      [
        "Tinker",
        `settled at ${n(figures.baseXP)}, Threat Level 2; the mission now reads ${n(figures.baseXP)}, Threat Level 3`,
        ["settleAgain", "leaveFigures"]
      ]
    ]
  );
  // Leave it holds until the figures change again.
  // The row's Leave it carries the figures it showed; the op takes them back as `expect`.
  const gannetRow = stepOf(wrapupModel({ record, setting: "ended", team: crew }), "settle").agents[1];
  const expect = JSON.parse(gannetRow.buttons.find(button => button.action === "leaveFigures").expect);
  const left = END_OPS.leaveFigures.apply({ inPlay: true, record }, { actorId: "gannet", expect }).record;
  const after = stepOf(wrapupModel({ record: { ...record, ...left }, setting: "ended", team: crew }), "settle").agents;
  assert.equal(after[1].state, "settled");
  const moved = { ...record, ...left, settlementFigures: { ...left.settlementFigures, baseXP: figures.baseXP + 7 } };
  assert.notEqual(
    stepOf(wrapupModel({ record: moved, setting: "ended", team: crew }), "settle").agents[1].state,
    "settled"
  );
});

test("End's base XP is a value button with the rules' figure in its tooltip, and File it now is remembered", () => {
  const plan = endPlan(coldLantern({ baseXpOverride: 900 }), world);
  const html = endDialogContent(plan, { fileNow: true });
  assert.ok(html.includes('data-value-for="baseXP"') && html.includes(">900</button>") && html.includes("(set by GC)"));
  assert.ok(html.includes(`data-tooltip="By the rules: ${plan.rulesXPLabel}"`));
  // The figure rides in its hidden field; Clear (shown while set) sends null, which goes back to the rules' figure.
  assert.ok(html.includes('<input type="hidden" name="baseXP" value="900">') && html.includes("data-value-clear"));
  assert.equal(endChoices(plan, { baseXP: "" }).baseXP, null);
  assert.equal(endPlan(coldLantern({ baseXpOverride: 900 }), world, { baseXP: null }).record.baseXpOverride, null);
  assert.equal("baseXP" in endChoices(plan, {}), false);
  assert.equal(endChoices(plan, { baseXP: "900" }).baseXP, 900);
  assert.ok(html.includes('name="fileNow" checked'));
  assert.equal(endDialogContent(plan).includes('name="fileNow" checked'), false);
  // Report, then File it now, come last, after the end date.
  assert.ok(html.indexOf("End date") < html.indexOf('name="postReport"'));
  assert.ok(html.indexOf('name="postReport"') < html.indexOf('name="fileNow"'));
});

test("the XP report card has one Settle button per agent in place of the sheet instructions", () => {
  const html = xpReportContent({
    name: "Cold Lantern",
    threatLevel: 3,
    caliber: 2,
    rows: [{ group: "Objectives", label: "Exfiltrate <b>", xp: 100 }],
    total: 1200,
    setByGC: true,
    rulesTotal: 1325,
    warnings: [],
    characters: ["Kestrel: …"],
    standing: { reputation: 2, netWorth: 500 },
    agents: [
      { id: "kestrel", name: "Kestrel" },
      { id: "gannet", name: "Gannet" }
    ]
  });
  assert.ok(html.includes("Base reward: 1,200 (set by GC; by the rules 1,325)"));
  assert.ok(html.includes('data-sc2-settle="kestrel">Settle Kestrel&#x27;s XP</button>'));
  assert.equal((html.match(/data-sc2-settle=/g) ?? []).length, 2);
  assert.equal(html.includes("Exfiltrate <b>"), false);
  assert.equal(html.includes("Abilities tab"), false);
  const active = xpReportContent({ name: "x", rows: [], total: 0, warnings: [], characters: [], agents: [] });
  assert.equal(active.includes("data-sc2-settle"), false);
  // Negative figures take a true minus (style guide 4.4), the money one included.
  const minus = xpReportContent({
    name: "x",
    rows: [{ group: "Gear", label: "Bundle", xp: -10 }],
    total: 0,
    warnings: [],
    characters: [],
    agents: [],
    standing: { reputation: -2, netWorth: -5000 }
  });
  assert.ok(minus.includes("Bundle: \u221210"));
  assert.ok(minus.includes("Reputation \u22122 or Net Worth \u2212$5,000"));
  assert.equal(/: -\d/.test(minus), false);
});
