import test from "node:test";
import assert from "node:assert/strict";
import { dramaticOutcomeXP, missionBaseXP, setMissionCountsSource } from "../module/rules/gc/mission.mjs";
import {
  dramaticOutcome,
  engineCounts,
  missionCounts,
  rowStartState,
  withMissionCounts
} from "../module/apps/gc/missions/counts.mjs";
import { missionReadiness, storySceneXP } from "../module/apps/gc/missions/readiness.mjs";

setMissionCountsSource(engineCounts);

/** Runs with the hidden setting on, as after the switch-over. */
function gated(run) {
  const before = globalThis.game;
  globalThis.game = { settings: { get: (scope, key) => scope === "spycraft2" && key === "missionsNext" } };
  try {
    return run();
  } finally {
    if (before === undefined) delete globalThis.game;
    else globalThis.game = before;
  }
}
const xp = (record, options) => gated(() => missionBaseXP(record, {}, options));
const row = (result, text) => result.rows.find(entry => entry.label.includes(text));

const scene = (sort, extra = {}) => ({ sort, title: `S${sort}`, kind: "standard", played: null, ...extra });
const played = (order, rows = {}, extra = {}) => ({
  session: "s",
  order,
  counted: true,
  ranDramatic: false,
  rows,
  ...extra
});

/** A plan of an Intel Phase and four story scenes; the second is dramatic. */
function record(extra = {}) {
  return {
    schema: 7,
    state: "active",
    name: "Test mission",
    caliber: 1,
    team: ["a1"],
    objectives: [{ id: "obj", name: "Courier", grade: 2, critical: true, complete: false }],
    antagonists: [
      { id: "kray", name: "Kray", full: true, encountered: false },
      { id: "guard", name: "Dock guard", typeKey: "guard", type: "standard", xp: 20, encountered: false }
    ],
    security: [{ key: "alarm", id: "alarm-catalog", name: "Alarm", xp: 35 }],
    otherComplications: [],
    dramaticScenes: 1,
    storyScenes: {
      i: scene(0, { kind: "intel", title: "Intel Phase" }),
      s1: scene(1),
      s2: scene(2, { kind: "dramatic" }),
      s3: scene(3),
      s4: scene(4)
    },
    ...extra
  };
}
const withScenes = (base, changes) => ({
  ...base,
  storyScenes: Object.fromEntries(
    Object.entries(base.storyScenes).map(([id, entry]) => [id, { ...entry, ...(changes[id] ?? {}) }])
  )
});

test("the engine ignores story scenes while the hidden setting is off", () => {
  const plan = withScenes(
    record({ objectives: [{ id: "obj", name: "A", grade: 2, critical: true, complete: true }] }),
    {
      s1: { objectives: ["obj"], played: played(1, { obj: "done" }) },
      s2: { objectives: ["obj"], played: played(2, { obj: "done" }) }
    }
  );
  assert.equal(row(missionBaseXP(plan), "A").xp, 50);
  assert.equal(row(xp(plan), "A").xp, 100);
});

test("a placed complication pays full where counted or overcome and half where bypassed (p.435)", () => {
  const plan = withScenes(record(), {
    s2: { complications: ["alarm"], played: played(1, { alarm: "overcome" }) },
    s4: { complications: ["alarm"], played: played(2, { alarm: "bypassed" }) }
  });
  const counts = missionCounts(plan).complications.alarm;
  assert.deepEqual([counts.source, counts.full, counts.half, counts.planned], ["played", 1, 1, 2]);
  assert.equal(row(xp(plan), "Alarm").xp, 35 + 18);

  const notHere = withScenes(record(), { s2: { complications: ["alarm"], played: played(1, { alarm: "nothere" }) } });
  assert.equal(row(xp(notHere), "Alarm").xp, 0);
});

test("a complication overcome earlier starts later story scenes at Not here", () => {
  const plan = withScenes(record(), {
    s2: { complications: ["alarm"], played: played(1, { alarm: "overcome" }) },
    s4: { complications: ["alarm"], played: played(2) }
  });
  assert.equal(rowStartState(plan, "s4", "complication", "alarm"), "nothere");
  assert.equal(rowStartState(plan, "s2", "complication", "alarm"), "counted");
  assert.equal(row(xp(plan), "Alarm").xp, 35);
});

test("a full NPC pays for each story scene it was faced in (p.452)", () => {
  const faced = { ...record(), antagonists: [{ id: "kray", name: "Kray", full: true, encountered: true }] };
  const plan = withScenes(faced, {
    s2: { antagonists: [{ key: "kray" }], played: played(1) },
    s4: { antagonists: [{ key: "kray" }], played: played(2, { kray: "faced" }) }
  });
  assert.equal(row(xp(plan), "Kray").xp, 300);
  const both = withScenes(plan, { s2: { played: played(1, { kray: "faced" }) } });
  assert.equal(row(xp(both), "Kray").xp, 600);
  // Listed and never faced: the engine's own gate keeps it out.
  assert.equal(
    row(xp(withScenes(record(), { s2: { antagonists: [{ key: "kray" }], played: played(1) } })), "Kray"),
    undefined
  );
});

test("an objective done in one story scene and listed in a later one counts once", () => {
  const done = { ...record(), objectives: [{ id: "obj", name: "Courier", grade: 2, critical: true, complete: true }] };
  const plan = withScenes(done, {
    s2: { objectives: ["obj"], played: played(1, { obj: "done" }) },
    s4: { objectives: ["obj"], played: played(2) }
  });
  assert.equal(missionCounts(plan).objectives.obj.count, 1);
  assert.equal(row(xp(plan), "Courier").xp, 50);
  // Open in two story scenes and done in the third: three story scenes multiply it.
  const long = withScenes(done, {
    s1: { objectives: ["obj"], played: played(1) },
    s2: { objectives: ["obj"], played: played(2) },
    s3: { objectives: ["obj"], played: played(3, { obj: "done" }) }
  });
  assert.equal(row(xp(long), "Courier").xp, 150);
  // Not done by End: nothing, however many story scenes it was open in.
  assert.equal(row(xp({ ...long, objectives: [{ ...done.objectives[0], complete: false }] }), "Courier"), undefined);
});

test("an ordinary NPC type pays once per mission (p.441)", () => {
  const faced = {
    ...record(),
    antagonists: [{ id: "guard", name: "Dock guard", typeKey: "guard", type: "standard", xp: 20, encountered: true }]
  };
  const plan = withScenes(faced, {
    s2: { antagonists: [{ key: "guard" }], played: played(1, { guard: "faced" }) },
    s3: { antagonists: [{ key: "guard" }], played: played(2) }
  });
  assert.equal(missionCounts(plan).antagonists.guard.source, "once");
  assert.equal(row(xp(plan), "Dock guard").xp, 20);
});

test("the count used follows the plan's table", () => {
  const base = withScenes(record({ state: "planned" }), {
    s1: { objectives: ["obj"], antagonists: [{ key: "kray" }] },
    s3: { objectives: ["obj"], antagonists: [{ key: "kray", mayTurnUp: true }] },
    i: { objectives: ["obj"] }
  });
  const planned = missionCounts(base);
  assert.deepEqual([planned.objectives.obj.source, planned.objectives.obj.count], ["planned", 2]);
  assert.equal(planned.antagonists.kray.count, 1, "a may-turn-up listing is not planned");
  assert.deepEqual([planned.complications.alarm.source, planned.complications.alarm.count], ["typed", 1]);

  const override = { ...base, objectives: [{ ...base.objectives[0], scenesOverride: 3 }] };
  assert.deepEqual(
    [missionCounts(override).objectives.obj.source, missionCounts(override).objectives.obj.count],
    ["override", 3]
  );

  const typed = record({ state: "planned", objectives: [{ id: "obj", name: "A", grade: 1, scenes: 2 }] });
  assert.deepEqual(
    [missionCounts(typed).objectives.obj.source, missionCounts(typed).objectives.obj.count],
    ["typed", 2]
  );

  // In play: the Intel Phase and story scenes not counted are left out; the planned figure is still given.
  const inPlay = withScenes(
    { ...base, state: "active" },
    {
      i: { played: played(0, { obj: "open" }) },
      s1: { played: played(1, {}, { counted: false }) },
      s3: { played: played(2) }
    }
  );
  const counts = missionCounts(inPlay).objectives.obj;
  assert.deepEqual([counts.source, counts.count, counts.planned, counts.countedIn], ["played", 1, 2, ["s3"]]);
  // The planned total of a mission in play still uses the plan.
  assert.equal(row(xp(inPlay, { planned: true }), "Courier").xp, 100);
});

test("Count here pays for a row the story scene does not list", () => {
  const plan = withScenes(record(), {
    s1: { complications: ["alarm"], played: played(1, { alarm: "nothere" }) },
    s3: { played: played(2, { alarm: "counted" }) }
  });
  assert.equal(row(xp(plan), "Alarm").xp, 35);
});

test("a row no story scene lists keeps its typed count in the plan after Count here", () => {
  const typed = record({
    objectives: [{ id: "obj", name: "Courier", grade: 2, critical: true, scenes: 3, complete: true }]
  });
  const plan = withScenes(typed, { s1: { played: played(1, { obj: "done" }) } });
  assert.equal(row(xp(plan, { planned: true }), "Courier").xp, 150);
  assert.equal(row(xp(plan), "Courier").xp, 50);
});

test("scripted dramatic story scenes: ran, bypassed, did not come up (p.435)", () => {
  const table = [
    [{ scripted: 1, ran: 1, bypassed: 0 }, 0],
    [{ scripted: 1, ran: 0, bypassed: 0 }, -50],
    [{ scripted: 1, ran: 0, bypassed: 1 }, 0],
    [{ scripted: 2, ran: 2, bypassed: 0 }, 100],
    [{ scripted: 2, ran: 1, bypassed: 1 }, 50],
    [{ scripted: 3, ran: 0, bypassed: 3 }, 100],
    [{ scripted: 0, ran: 0, bypassed: 0 }, -50]
  ];
  for (const [outcome, expected] of table) assert.equal(dramaticOutcomeXP(outcome), expected, JSON.stringify(outcome));

  const two = withScenes(record(), {
    s2: { played: played(1, {}, { ranDramatic: true }) },
    s3: { kind: "dramatic", dramaticBypassed: true },
    s4: { kind: "dramatic", extra: true, played: played(2, {}, { ranDramatic: true }) }
  });
  assert.deepEqual(dramaticOutcome(two), { scripted: 2, ran: 1, bypassed: 1 });
  const dramaticRows = result => result.rows.filter(entry => /dramatic/i.test(entry.label)).map(entry => entry.xp);
  assert.deepEqual(dramaticRows(xp(two)), [50]);
  assert.deepEqual(dramaticRows(xp(record())), [-50], "scripted but none ran yet");
  assert.deepEqual(dramaticRows(xp(record(), { planned: true })), [], "one scripted is free in the plan");

  // A scene that ran is not also counted as bypassed.
  const ranAndTicked = withScenes(record(), {
    s2: { dramaticBypassed: true, played: played(1, {}, { ranDramatic: true }) }
  });
  assert.deepEqual(dramaticOutcome(ranAndTicked), { scripted: 1, ran: 1, bypassed: 0 });

  // The GC's own count: today's rule on that number.
  assert.equal(dramaticOutcome(record({ dramaticOverride: 3 })), null);
  assert.deepEqual(dramaticRows(xp(record({ dramaticOverride: 3 }))), [200]);
  assert.equal(dramaticOutcome(record({ state: "planned" })), null);
});

test("records without a story-scene plan, and legacy ones, are left as they are", () => {
  const old = { objectives: [{ id: "o", name: "A", grade: 1, scenes: 2, complete: true }], dramaticScenes: 2 };
  assert.equal(withMissionCounts(old), old);
  const legacy = record({ legacy: true });
  assert.equal(withMissionCounts(legacy), legacy);
  assert.equal(xp(old).total, missionBaseXP(old).total);
});

test("XP of a record equals XP of its mirror", () => {
  const plan = withScenes(record(), {
    s2: {
      complications: ["alarm"],
      objectives: ["obj"],
      played: played(1, { alarm: "bypassed" }, { ranDramatic: true })
    }
  });
  const mirror = { ...JSON.parse(JSON.stringify(plan)), mirrorOf: 4 };
  assert.deepEqual(xp(mirror), xp(plan));
});

test("story-scene XP adds up to the planned base XP", () => {
  const plan = withScenes(record({ state: "planned", timeLimit: true }), {
    s1: { objectives: ["obj"], antagonists: [{ key: "guard" }] },
    s2: { objectives: ["obj"], antagonists: [{ key: "kray" }, { key: "guard" }], complications: ["alarm"] },
    s3: { antagonists: [{ key: "kray", mayTurnUp: true }] }
  });
  const result = storySceneXP(plan);
  const sum = result.scenes.reduce((total, entry) => total + entry.xp, 0);
  assert.equal(result.total, 100 + 300 + 20 + 35 + 50);
  assert.equal(Math.round(sum), result.total);
  // An override below the listings is shared over them, so the story scenes still add up.
  const fewer = { ...plan, objectives: [{ ...plan.objectives[0], scenesOverride: 1 }] };
  const shared = storySceneXP(withScenes(fewer, { s1: { objectives: ["obj", "obj"] } }));
  assert.equal(shared.total, result.total - 50);
  assert.equal(Math.round(shared.scenes.reduce((total, entry) => total + entry.xp, 0)), shared.total);
  assert.equal(shared.scenes[0].xp, 25 + 20 + 12.5);
  // Time limit (50) spread over 4 story scenes; the NPC type in its first story scene only.
  assert.deepEqual(
    result.scenes.map(entry => entry.xp),
    [50 + 20 + 12.5, 50 + 300 + 35 + 12.5, 12.5, 12.5]
  );
});

test("readiness: a sound plan has no notes; each rule gives one", () => {
  const season = { name: "Season 1", historicalYear: null };
  const sound = withScenes(
    record({
      state: "planned",
      objectives: [
        { id: "obj", name: "Courier", grade: 2, critical: true },
        { id: "o2", name: "Ledger", grade: 2 }
      ],
      antagonists: [
        { id: "boss", name: "Boss", typeKey: "boss", type: "special", xp: 20, uuid: "Actor.boss" },
        { id: "b2", name: "Aide", typeKey: "aide", type: "special", xp: 20 },
        { id: "b3", name: "Fixer", typeKey: "fixer", type: "special", xp: 20 },
        { id: "b4", name: "Driver", typeKey: "driver", type: "special", xp: 20 },
        { id: "g1", name: "Guard", typeKey: "g1", type: "standard", xp: 20 },
        { id: "g2", name: "Clerk", typeKey: "g2", type: "standard", xp: 20 },
        { id: "g3", name: "Porter", typeKey: "g3", type: "standard", xp: 20 },
        { id: "g4", name: "Sentry", typeKey: "g4", type: "standard", xp: 20 }
      ]
    }),
    {
      s1: { objectives: ["obj"], maps: ["m1"] },
      s2: { objectives: ["o2"] },
      s3: { objectives: ["obj"] },
      s4: { style: "Cut-scene" }
    }
  );
  const world = {
    clock: { year: 1962, month: 3, day: 15 },
    mapIds: ["m1"],
    actorUuids: new Set(["Actor.boss"]),
    briefingEmpty: false
  };
  assert.deepEqual(missionReadiness(sound, season, world).notes, []);

  const ids = (rec, s = season, w = world) => missionReadiness(rec, s, w).notes.map(entry => entry.id);
  assert.deepEqual(ids({ ...sound, name: "", team: [], caliber: null }), ["name", "team", "caliber"]);
  const noIntel = {
    ...sound,
    storyScenes: Object.fromEntries(Object.entries(sound.storyScenes).filter(([id]) => id !== "i"))
  };
  assert.deepEqual(ids(noIntel), ["intel"]);
  assert.equal(missionReadiness(noIntel, season, world).notes[0].text, "No Intel Phase (p.423).");
  assert.deepEqual(ids(sound, season, { ...world, briefingEmpty: true }), ["briefing"]);
  assert.deepEqual(ids(withScenes(sound, { s2: { objectives: [] }, s4: { style: "chase" } })), [
    "objectives:s2",
    "objectives:s4"
  ]);
  assert.deepEqual(ids({ ...sound, objectives: sound.objectives.map(entry => ({ ...entry, critical: false })) }), [
    "critical"
  ]);
  assert.deepEqual(ids(withScenes(sound, { s2: { kind: "standard" } })), ["dramatic"]);
  assert.deepEqual(ids({ ...withScenes(sound, { s2: { kind: "standard" } }), dramaticOverride: 1 }), []);
  // Courier pays in 2 story scenes (100), Ledger in 1 (50): secondary Ledger is a third of objective XP.
  assert.deepEqual(ids({ ...sound, objectives: [sound.objectives[0], { ...sound.objectives[1], secondary: true }] }), [
    "secondary"
  ]);
  const heavy = { ...sound, otherComplications: [{ key: "trap", name: "Trap", xp: 800 }] };
  assert.deepEqual(ids(withScenes(heavy, { s1: { complications: ["trap"] } })), ["sceneXP:s1"]);
  assert.deepEqual(ids({ ...withScenes(heavy, { s1: { complications: ["trap"] } }), published: true }), []);
  assert.deepEqual(ids({ ...sound, antagonists: sound.antagonists.slice(0, 2) }), ["npcTypes"]);
  assert.deepEqual(ids(sound, season, { ...world, actorUuids: [], mapIds: [] }), ["antagonist:boss", "maps:s1"]);
  assert.deepEqual(ids(sound, null), ["season"]);

  // Dates and the year (p.407).
  assert.deepEqual(ids(sound, { name: "Vienna", historicalYear: "dates" }), ["year"]);
  assert.deepEqual(ids({ ...sound, date: { year: 1962, month: 10 } }, { name: "Vienna", historicalYear: "dates" }), []);
  const flashback = missionReadiness({ ...sound, date: { year: 1955, month: null } }, season, {
    ...world,
    clock: { year: 1964, month: 3 }
  });
  assert.equal(flashback.notes[0].text, "Dated 1955, clock Mar 1964. A flashback?");
  assert.deepEqual(
    flashback.notes[0].fixes.map(fix => fix.op),
    ["setOwnYear", "clearDate"]
  );
  assert.deepEqual(
    ids({ ...sound, date: { year: 1963, month: null } }, season, { ...world, clock: { year: 1964, month: 1 } }),
    []
  );
  assert.deepEqual(
    ids({ ...sound, date: { year: 1955 }, ownYear: 1955 }, season, { ...world, clock: { year: 1964, month: 3 } }),
    []
  );
  assert.deepEqual(
    ids(
      { ...sound, date: { year: 1960, month: 5 } },
      { name: "Berlin 1961", historicalYear: 1961 },
      { ...world, clock: { year: 1960, month: 6 } }
    ),
    ["flashback"]
  );
  const berlin = { name: "Berlin 1956", historicalYear: 1956 };
  assert.deepEqual(ids(sound, berlin, { ...world, clock: { year: 1968, month: 1 } }), ["seasonBehind"]);
  assert.deepEqual(
    ids(sound, { ...berlin, playedAsFlashback: true }, { ...world, clock: { year: 1968, month: 1 } }),
    []
  );
  // A dated mission inside a season played as a flashback is not asked about, unless it predates the season.
  const prequel = { ...berlin, playedAsFlashback: true };
  const late = { ...world, clock: { year: 1968, month: 1 } };
  assert.deepEqual(ids({ ...sound, date: { year: 1956, month: 5 } }, prequel, late), []);
  assert.deepEqual(ids({ ...sound, date: { year: 1950, month: 5 } }, prequel, late), ["flashback"]);
  // Full and promoted NPCs count as special types.
  const fullOnes = sound.antagonists.map(npc =>
    npc.type === "special" ? { id: npc.id, name: npc.name, full: true } : npc
  );
  assert.deepEqual(ids({ ...sound, antagonists: fullOnes }), []);
  const ahead = missionReadiness(sound, { name: "Berlin 1968", historicalYear: 1968 }, world);
  assert.equal(ahead.notes[0].text, "Start will set the clock forward to 1968, Berlin 1968's year.");
  assert.equal(ahead.notes[0].info, true);

  const risky = missionReadiness(sound, season, {
    ...world,
    team: [
      { id: "a1", name: "Kestrel", burned: true },
      { id: "zz", name: "Gannet", targeted: true }
    ]
  });
  assert.deepEqual(
    risky.notes.map(entry => [entry.id, entry.info]),
    [["burned", true]]
  );
  assert.match(risky.notes[0].text, /Kestrel/);
  assert.doesNotMatch(risky.notes[0].text, /Gannet/);
});

test("readiness shows three notes and counts the rest", () => {
  const result = missionReadiness({ schema: 7, state: "planned" }, null, {});
  assert.equal(result.shown.length, 3);
  assert.equal(result.more, result.notes.length - 3);
  assert.ok(result.more > 0);
  for (const entry of result.notes) assert.ok(entry.fix || entry.fixes || entry.info, entry.id);
});
