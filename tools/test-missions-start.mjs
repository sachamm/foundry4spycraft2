import test from "node:test";
import assert from "node:assert/strict";
import { defaultMissionRecord, defaultStoryScene } from "../module/apps/gc/missions/record.mjs";
import { digestOf } from "../module/apps/gc/missions/ops-core.mjs";
import { sizeGCDice } from "../module/apps/gc/missions/plans/start-dice.mjs";
import {
  agentWrite,
  dayOf,
  healedCare,
  healingPlan,
  monthsOn
} from "../module/apps/gc/missions/plans/start-healing.mjs";
import {
  startChecks,
  startDigestLines,
  startPlan,
  startRecord,
  startSkips
} from "../module/apps/gc/missions/plans/start.mjs";
import {
  beginSessionPlan,
  gcDiceTotal,
  presentOf,
  timeOfDay
} from "../module/apps/gc/missions/plans/start-session.mjs";
import {
  confirmedChoices,
  startChoices,
  startDialogHtml,
  startDialogModel
} from "../module/apps/gc/missions/console/start/start-view.mjs";

const d = (year, month = null, day = null, hour = null) => ({ year, month, day, hour });
const SEASONS = {
  s1: { name: "Season 1", qualities: [], sort: 1 },
  vienna: { name: "Vienna 1962-63", qualities: ["historical"], historicalYear: 1962, sort: 2 },
  dates: { name: "By date", qualities: ["historical"], historicalYear: "dates", sort: 3 },
  prequel: { name: "Berlin 1956", qualities: ["historical"], historicalYear: 1956, playedAsFlashback: true, sort: 0 }
};
const agent = (id, name, extra = {}) => ({
  id,
  name,
  level: 3,
  targeted: false,
  liquidationMissions: 0,
  downtimeFrom: null,
  injuries: [],
  ...extra
});
const injury = (id, name, care = {}, dice = { formula: "1d4", fixed: null }) => ({ id, name, dice, care });
const mission = (extra = {}) => ({
  ...defaultMissionRecord(),
  name: "Paper Moon",
  code: "PM",
  caliber: 2,
  seasonId: "s1",
  team: ["kestrel", "gannet", "tinker"],
  ...extra
});
const world = (extra = {}) => ({
  journalId: "pm",
  name: "Paper Moon",
  seasons: SEASONS,
  campaign: { seasonId: "s1", qualities: [] },
  clock: d(1962, 3, 15, 9),
  missions: [{ id: "pm", name: "Paper Moon", state: "planned", order: 1 }],
  inPlay: null,
  agents: [agent("kestrel", "Kestrel"), agent("gannet", "Gannet"), agent("tinker", "Tinker")],
  session: { running: false },
  gcDice: { current: false },
  maps: {},
  timers: 0,
  owed: [],
  ...extra
});
const willText = plan => plan.will.map(line => line.text);

/* ------------------------------------------------ GC dice ------------------------------------------------ */

test("the GC's dice move 2 per Caliber step and a repeat changes nothing", () => {
  const down = sizeGCDice({ value: 7, caliber: 3 }, 2);
  assert.deepEqual(down, { value: 5, caliber: 2, caliberShortfall: 0, change: -2, from: 3 });
  assert.deepEqual(sizeGCDice(down, 2), { value: 5, caliber: 2, caliberShortfall: 0, change: 0, from: 2 });
  assert.equal(sizeGCDice({ value: 5, caliber: 2 }, 4).value, 9);
});

test("the GC's dice never drop below 0, and the loss cut short comes off the next rise", () => {
  const down = sizeGCDice({ value: 1, caliber: 4 }, 2);
  assert.deepEqual(down, { value: 0, caliber: 2, caliberShortfall: 3, change: -1, from: 4 });
  const up = sizeGCDice(down, 4);
  assert.deepEqual(up, { value: 1, caliber: 4, caliberShortfall: 0, change: 1, from: 2 });
  // A smaller rise pays off part of what is owed and gives nothing.
  assert.deepEqual(sizeGCDice(down, 3), { value: 0, caliber: 3, caliberShortfall: 1, change: 0, from: 2 });
});

test("a pool that names no Caliber is only stamped", () => {
  assert.deepEqual(sizeGCDice({ value: 6 }, 3), { value: 6, caliber: 3, caliberShortfall: 0, change: 0, from: null });
  assert.throws(() => sizeGCDice({ value: 6, caliber: 2 }, 0), RangeError);
});

/* ------------------------------------------------ Healing ------------------------------------------------ */

test("the team heals one step for the mission and one for each full month of downtime", () => {
  const [tinker] = healingPlan(
    [
      agent("tinker", "Tinker", {
        downtimeFrom: d(1962, 3, 20),
        injuries: [injury("i1", "broken limb", { healingTotal: 8, missions: 1 })]
      })
    ],
    { team: ["tinker"], clock: d(1962, 10, 1) }
  );
  assert.equal(tinker.months, 6);
  assert.equal(tinker.steps, 7);
  assert.deepEqual(tinker.anchorTo, { year: 1962, month: 10, day: 1 });
  assert.deepEqual(tinker.injuries[0], {
    id: "i1",
    name: "broken limb",
    formula: null,
    steps: 7,
    missionsBefore: 1,
    total: 8,
    leftBefore: 7,
    leftAfter: 0,
    healed: true
  });
});

test("an agent off the team heals by full months only, and the anchor moves on by those months", () => {
  const rook = agent("rook", "Rook", {
    downtimeFrom: d(1962, 3, 20),
    injuries: [injury("i2", "internal rupture", { healingTotal: 9, missions: 2 })]
  });
  const [entry] = healingPlan([rook], { team: [], clock: d(1962, 10, 1) });
  assert.equal(entry.steps, 6);
  assert.equal(entry.injuries[0].leftAfter, 1);
  assert.deepEqual(entry.anchorTo, { year: 1962, month: 9, day: 20 });
  // Less than a month: nothing to heal and nothing to show.
  assert.deepEqual(healingPlan([rook], { team: [], clock: d(1962, 4, 19) }), []);
  // An uninjured agent off the team is left alone.
  assert.deepEqual(healingPlan([agent("ana", "Ana", { downtimeFrom: d(1960, 1, 1) })], { clock: d(1962, 1, 1) }), []);
});

test("an anchor never moves backwards; one ahead of the clock is shown and counts nothing until ticked", () => {
  const tinker = agent("tinker", "Tinker", {
    downtimeFrom: d(1963, 1, 1),
    injuries: [injury("i1", "broken limb", { healingTotal: 4, missions: 0 })]
  });
  const [ahead] = healingPlan([tinker], { team: ["tinker"], clock: d(1962, 10, 1) });
  assert.equal(ahead.anchorState, "ahead");
  assert.equal(ahead.months, 0);
  assert.equal(ahead.steps, 1);
  assert.equal(ahead.anchorTo, null);
  const [ticked] = healingPlan([tinker], { team: ["tinker"], clock: d(1962, 10, 1), fromClock: { tinker: true } });
  assert.equal(ticked.anchorState, "fromClock");
  assert.deepEqual(ticked.anchorTo, { year: 1962, month: 10, day: 1 });
  // The same day: nothing to write.
  const [same] = healingPlan([{ ...tinker, downtimeFrom: d(1962, 10, 1) }], {
    team: ["tinker"],
    clock: d(1962, 10, 1)
  });
  assert.equal(same.anchorTo, null);
});

test("no anchor yet: the team gets one from the clock, and the mission's step still counts", () => {
  const [rookOnTeam] = healingPlan([agent("rook", "Rook", { injuries: [injury("i", "concussion", {})] })], {
    team: ["rook"],
    clock: d(1962, 10, 1)
  });
  assert.equal(rookOnTeam.anchorState, "none");
  assert.equal(rookOnTeam.steps, 1);
  assert.deepEqual(rookOnTeam.anchorTo, { year: 1962, month: 10, day: 1 });
  assert.deepEqual(rookOnTeam.injuries[0], {
    id: "i",
    name: "concussion",
    formula: "1d4",
    steps: 1,
    missionsBefore: 0,
    total: null,
    leftBefore: null,
    leftAfter: null,
    healed: null
  });
  // Without a clock date nothing is anchored; the team still heals its step.
  const [noClock] = healingPlan([agent("rook", "Rook", { injuries: [injury("i", "concussion", {})] })], {
    team: ["rook"],
    clock: null
  });
  assert.equal(noClock.anchorState, "noClock");
  assert.equal(noClock.anchorTo, null);
  assert.equal(noClock.steps, 1);
  // A healthy team agent with no anchor only gets the anchor.
  const [kestrel] = healingPlan([agent("kestrel", "Kestrel")], { team: ["kestrel"], clock: d(1962, 10, 1) });
  assert.deepEqual(kestrel.injuries, []);
  assert.deepEqual(kestrel.anchorTo, { year: 1962, month: 10, day: 1 });
});

test("healed and untimed injuries are passed over", () => {
  const plan = healingPlan(
    [
      agent("gannet", "Gannet", {
        downtimeFrom: d(1962, 10, 1),
        injuries: [
          injury("a", "healed one", { healingTotal: 2, missions: 2, healed: true }),
          injury("b", "lasting", {}, null)
        ]
      })
    ],
    { team: ["gannet"], clock: d(1962, 10, 1) }
  );
  assert.deepEqual(plan, []);
});

test("a rolled healing time stands: after its note is pressed the next start rolls nothing and heals one step", () => {
  // Start rolls 4 and counts one mission.
  const first = healedCare({ surgeries: 0 }, 4, 1);
  assert.deepEqual(first.care, { surgeries: 0, healingTotal: 4, missions: 1 });
  // The Undo note puts back every field Start wrote except the healing time.
  const afterNote = { surgeries: 0, healingTotal: first.care.healingTotal };
  const [again] = healingPlan([agent("tinker", "Tinker", { injuries: [injury("i", "broken limb", afterNote)] })], {
    team: ["tinker"],
    clock: null
  });
  assert.equal(again.injuries[0].formula, null);
  assert.equal(again.injuries[0].total, 4);
  assert.equal(again.injuries[0].leftBefore, 4);
  assert.equal(again.injuries[0].leftAfter, 3);
  // Surgery already recorded keeps its place.
  assert.deepEqual(healedCare({ surgeries: 1, missions: 1 }, 4, 1), {
    care: { surgeries: 1, missions: 2, healingTotal: 4, healed: true },
    left: 0,
    healed: true
  });
});

test("days and months", () => {
  assert.equal(dayOf(d(1962, 10)), null);
  assert.deepEqual(dayOf(d(1962, 10, 1, 9)), { year: 1962, month: 10, day: 1 });
  assert.deepEqual(monthsOn({ year: 1962, month: 11, day: 30 }, 3), { year: 1963, month: 2, day: 28 });
});

/* ------------------------------------------------ The preview ------------------------------------------------ */

test("a mission that is not Planned is refused, and another mission in play holds the start", () => {
  assert.equal(startPlan(mission({ state: "active", active: true }), world()).status, "refused");
  const hold = startPlan(mission(), world({ inPlay: { id: "sl", name: "Salt Line" } }));
  assert.equal(hold.status, "hold");
  assert.equal(hold.message, "Salt Line is still in play. Wrap it up first, then Start Paper Moon.");
  assert.deepEqual(startChecks(hold), []);
});

test("the identity lines, one per kind of date", () => {
  const first = (record, extra) => startPlan(record, world(extra)).identity.first;
  assert.equal(first(mission({ date: d(1962, 10, 1) })), "Paper Moon (PM): Mon 1 Oct 1962, Caliber II");
  assert.equal(
    first(mission({ name: "Cold Lantern", code: "CL2" }), { name: "Cold Lantern", clock: d(1964, 3, 15) }),
    "Cold Lantern (CL2): undated, takes the clock's date, Mar 1964, Caliber II"
  );
  assert.equal(
    first(mission({ name: "Berlin 1956", code: "B56", ownYear: 1956 }), { name: "Berlin 1956", clock: d(1964, 3, 15) }),
    "Berlin 1956 (B56): 1956, a flashback; the clock stays at Sun 15 Mar 1964, Caliber II"
  );
  assert.equal(first(mission({ seasonId: "prequel" }), { clock: d(1964, 3, 15) }).includes("a flashback"), true);
  assert.equal(first(mission(), { clock: null }), "Paper Moon (PM): no date, Caliber II");
  assert.equal(
    first(mission({ seasonId: "vienna" }), { clock: d(1960, 1, 1) }),
    "Paper Moon (PM): undated, takes Vienna 1962-63's year, 1962, Caliber II"
  );
  const plan = startPlan(mission({ date: d(1962, 10, 1) }), world());
  assert.equal(plan.identity.season, "Season Season 1. Threat Level 2, fixed now.");
  assert.equal(plan.identity.team, "Team: Kestrel, Gannet, Tinker");
  assert.equal(plan.confirm, "Start Paper Moon");
  assert.equal(plan.title, "Start mission: Paper Moon");
  const empty = startPlan(mission({ team: [] }), world());
  assert.equal(empty.identity.team, "Team: none ticked: Threat Level 1, GC dice for 0 agents");
  assert.equal(empty.threat.value, 1);
  // A Threat Level the GC set stands with nobody ticked, and the team line agrees with the season line.
  const set = startPlan(mission({ team: [], threatOverride: 7 }), world());
  assert.equal(set.identity.team, "Team: none ticked: Threat Level 7, GC dice for 0 agents");
});

test("Check: not the next planned mission", () => {
  const plan = startPlan(
    mission(),
    world({
      missions: [
        { id: "pm", name: "Paper Moon", state: "planned", order: 5 },
        { id: "cl", name: "Cold Lantern", state: "filed", order: 1 },
        { id: "sl", name: "Salt Line", state: "planned", order: 2 }
      ]
    })
  );
  assert.deepEqual(startChecks(plan), [
    {
      id: "notNext",
      weight: "warning",
      text: "Check: not the next planned mission; Salt Line is next.",
      action: { startInstead: "sl", label: "Start Salt Line instead" }
    }
  ]);
  assert.deepEqual(startChecks(startPlan(mission(), world())), []);
});

test("Check: the clock goes back, only when the GC chooses it", () => {
  const record = mission({ date: d(1963, 10) }),
    at = { clock: d(1964, 1, 20) };
  const redate = startPlan(record, world(at));
  assert.equal(redate.clockRow.kind, "behind");
  assert.equal(redate.clockRow.chosen, "redate");
  assert.deepEqual(startChecks(redate), []);
  assert.deepEqual(redate.record.date, d(1964, 1, 20));
  assert.deepEqual(redate.record.plannedDate, d(1963, 10));
  assert.equal(redate.clockTo, null);
  const back = startPlan(record, world({ ...at, choices: { behind: "back" } }));
  assert.deepEqual(
    startChecks(back).map(check => [check.weight, check.text]),
    [["warning", "Check: the clock goes back 3 months."]]
  );
  assert.deepEqual(back.clockTo, d(1963, 10, 1));
  assert.equal("date" in back.record, false);
});

test("Note: the season changes; a switch to an earlier season starts unticked", () => {
  const later = startPlan(mission({ seasonId: "vienna", date: d(1962, 10, 1) }), world());
  assert.equal(later.seasonRow.ticked, true);
  assert.equal(later.seasonRow.text, "Season: switch to Vienna 1962-63 (Historical 1962; adds Historical)");
  assert.deepEqual(
    startChecks(later).map(check => [check.weight, check.text]),
    [["note", "Note: the season changes, Season 1 → Vienna 1962-63."]]
  );
  assert.deepEqual(later.campaign, { seasonId: "vienna", qualities: ["historical"] });
  const earlier = startPlan(
    mission({ date: d(1962, 10, 1) }),
    world({ campaign: { seasonId: "vienna", qualities: ["historical"] } })
  );
  assert.equal(earlier.seasonRow.ticked, false);
  assert.match(earlier.seasonRow.text, /goes back to an earlier season/);
  assert.equal(earlier.campaign, null);
  assert.deepEqual(startChecks(earlier), []);
  const chosen = startPlan(
    mission({ date: d(1962, 10, 1) }),
    world({ campaign: { seasonId: "vienna", qualities: ["historical"] }, choices: { season: true } })
  );
  assert.deepEqual(chosen.campaign, { seasonId: "s1", qualities: [] });
  assert.equal(startPlan(mission(), world()).seasonRow, null);
});

test("Note: the clock jumps a year or more; unticking leaves the clock", () => {
  const record = mission({ date: d(1968, 1, 1) }),
    at = { clock: d(1964, 3, 15), timers: 2 };
  const plan = startPlan(record, world(at));
  assert.equal(
    plan.clockRow.text,
    "Set the clock forward: Sun 15 Mar 1964 → Mon 1 Jan 1968, 3 years 9 months 17 days. 2 timers still running."
  );
  assert.deepEqual(
    startChecks(plan).map(check => check.text),
    ["Note: the clock jumps 3 years 9 months 17 days."]
  );
  assert.deepEqual(plan.clockTo, d(1968, 1, 1));
  const unticked = startPlan(record, world({ ...at, choices: { setClock: false } }));
  assert.equal(unticked.clockTo, null);
  assert.deepEqual(startChecks(unticked), []);
  // Under a year: no note.
  assert.deepEqual(startChecks(startPlan(mission({ date: d(1964, 10, 1) }), world(at))), []);
});

test("prices and gear follow the year rule", () => {
  assert.equal(
    startPlan(mission({ seasonId: "vienna" }), world()).prices.text,
    "Prices and gear: 1962, the season's year (p.407)"
  );
  assert.equal(
    startPlan(mission({ ownYear: 1955 }), world()).prices.text,
    "Prices and gear: 1955, its own year (p.407)"
  );
  assert.equal(
    startPlan(mission({ seasonId: "dates" }), world({ clock: d(1964, 3, 15) })).prices.text,
    "Prices and gear: 1964, the mission's date (p.407)"
  );
  assert.equal(startPlan(mission(), world({ clock: null })).prices, null);
});

test("a flashback mission leaves the clock and records when it was played", () => {
  const plan = startPlan(mission({ ownYear: 1955 }), world({ clock: d(1964, 3, 15, 9) }));
  assert.equal(plan.clockRow.kind, "flashback");
  assert.equal(plan.clockTo, null);
  assert.deepEqual(plan.record.playedAt, d(1964, 3, 15, 9));
  assert.equal(startPlan(mission({ date: d(1962, 10, 1) }), world()).record.playedAt, null);
});

test("the first story scene is put in play with its map", () => {
  const storyScenes = {
    b: { ...defaultStoryScene("dramatic"), sort: 2, title: "Docks at night", maps: ["m2"] },
    a: { ...defaultStoryScene("intel"), sort: 1, maps: ["m1"] }
  };
  const plan = startPlan(mission({ storyScenes }), world({ maps: { m1: "Control's office", m2: "Docks" } }));
  assert.equal(plan.mapRow.text, "Activate the first map: Control's office (Intel Phase)");
  assert.equal(plan.mapId, "m1");
  assert.equal(plan.dramaticRow, null);
  assert.deepEqual(plan.sceneState, { storySceneId: "a", dramatic: false });
  assert.equal(startPlan(mission({ storyScenes }), world({ maps: { m1: "X" }, choices: { map: false } })).mapId, null);
  // A map that is gone reads as no map.
  const none = startPlan(mission({ storyScenes }), world({ viewedMap: "Harbor warehouse" }));
  assert.equal(none.mapRow.text, "Intel Phase has no map; players keep seeing Harbor warehouse.");
  assert.equal(none.mapId, null);
  // A dramatic first story scene.
  const dramatic = { b: storyScenes.b };
  const ticked = startPlan(mission({ storyScenes: dramatic }), world({ maps: { m2: "Docks" } }));
  assert.equal(ticked.dramaticRow.text, "Run it dramatic, as planned (p.435)");
  assert.equal(ticked.sceneState.dramatic, true);
  const plain = startPlan(mission({ storyScenes: dramatic }), world({ choices: { dramatic: false } }));
  assert.equal(plain.sceneState.dramatic, false);
  // No story scenes: nothing to put in play.
  const bare = startPlan(mission(), world());
  assert.equal(bare.mapRow, null);
  assert.deepEqual(bare.sceneState, { storySceneId: null, dramatic: false });
});

test("owed settlements: at most three missions, then a count", () => {
  const owed = ["Cold Lantern", "Salt Line", "Glass Wake", "Red Ledger"].map((name, index) => ({
    id: `m${index}`,
    name,
    agents: index
      ? [{ id: "gannet", name: "Gannet" }]
      : [
          { id: "gannet", name: "Gannet" },
          { id: "tinker", name: "Tinker" }
        ]
  }));
  const plan = startPlan(mission(), world({ owed: [...owed, { id: "x", name: "Nobody", agents: [] }] }));
  assert.equal(plan.owed.missions.length, 3);
  assert.equal(
    plan.owed.missions[0].text,
    "Cold Lantern (filed): Gannet and Tinker have not settled; they can settle late with its figures."
  );
  assert.equal(
    plan.owed.missions[1].text,
    "Salt Line (filed): Gannet has not settled; they can settle late with its figures."
  );
  assert.equal(plan.owed.more, "+1 more in Campaign");
});

test("readiness shows three notes and counts the rest", () => {
  const plan = startPlan(mission({ team: [] }), world({ agents: [] }));
  assert.ok(plan.readiness.count >= 1);
  assert.ok(plan.readiness.lines.length <= 3);
  assert.match(plan.readiness.title, /^Readiness: \d+ notes?$/);
});

test("Start will: every effect in its order, each with its arithmetic", () => {
  const plan = startPlan(
    mission({ date: d(1962, 10, 1), threatOverride: 9 }),
    world({
      agents: [
        agent("kestrel", "Kestrel", { liquidationMissions: 2 }),
        agent("gannet", "Gannet", { targeted: true, liquidationMissions: 1 }),
        agent("tinker", "Tinker", {
          downtimeFrom: d(1962, 3, 20),
          injuries: [injury("i1", "broken limb", { healingTotal: 8, missions: 6 })]
        }),
        agent("rook", "Rook", {
          downtimeFrom: d(1962, 3, 20),
          injuries: [injury("i2", "internal rupture", { healingTotal: 9, missions: 6 }), injury("i3", "concussion", {})]
        }),
        agent("wren", "Wren", { injuries: [injury("i4", "burn", { healingTotal: 3 })] })
      ],
      session: { running: true },
      gcDice: { current: true, value: 7, caliber: 3 }
    })
  );
  assert.deepEqual(willText(plan), [
    "begin a new mission usage period (once-per-mission uses come back);",
    "reset Kestrel's liquidation count: no longer targeted (p.440);",
    "roll for Gannet, targeted: 1d20, 6 or less (mission 2 in a row, p.440);",
    "count Kestrel's downtime from 1 Oct 1962;",
    "count Gannet's downtime from 1 Oct 1962;",
    "heal Tinker's broken limb: 2 missions left → healed (1 for the mission, 6 full months of downtime since 20 Mar 1962, p.332);",
    "heal Rook's internal rupture (off the team): 3 missions left → healed (6 full months of downtime since 20 Mar 1962, p.332);",
    "roll the healing time of Rook's concussion (off the team) (1d4 missions), then count 6 missions toward it (6 full months of downtime since 20 Mar 1962, p.332);",
    "Wren: downtime not counted, no earlier mission end.",
    "Threat Level 9, team average 3: 3 more action dice each (p.61);",
    "GC dice 7, sized for Caliber III; Paper Moon is II: 7 → 5 (p.397)."
  ]);
  assert.deepEqual(plan.liquidation, [
    { id: "kestrel", name: "Kestrel", before: 2, missions: 0, target: null },
    { id: "gannet", name: "Gannet", before: 1, missions: 2, target: 6 }
  ]);
  assert.deepEqual(plan.gcDice, { value: 5, caliber: 2, caliberShortfall: 0, change: -2, from: 3 });
  // The day left on each team agent's anchor: the clock's for all three here.
  const day = { year: 1962, month: 10, day: 1 };
  assert.deepEqual(plan.startAnchors, { kestrel: day, gannet: day, tinker: day });
  // Start writes them on the record, where End reads them.
  assert.deepEqual(plan.record.startAnchors, plan.startAnchors);
  // The clock moved to the mission's date before the months were counted.
  assert.deepEqual(plan.clockAfter, d(1962, 10, 1));
});

test("an anchor ahead of the clock is a line with its tick", () => {
  const agents = [
    agent("kestrel", "Kestrel"),
    agent("gannet", "Gannet"),
    agent("tinker", "Tinker", {
      downtimeFrom: d(1963, 1, 1),
      injuries: [injury("i1", "broken limb", { healingTotal: 4 })]
    })
  ];
  const record = mission({ date: d(1962, 10, 1) }),
    at = { agents, clock: d(1962, 10, 1) };
  const line = startPlan(record, world(at)).will.find(entry => entry.id === "anchor:tinker");
  assert.equal(line.text, "Tinker: downtime counted to 1 Jan 1963, after the clock (Oct 1962).");
  // An anchor ahead of the clock is kept, so that is the day End compares with.
  assert.deepEqual(startPlan(record, world(at)).startAnchors.tinker, { year: 1963, month: 1, day: 1 });
  assert.deepEqual(startPlan(record, world({ ...at, clock: null, choices: { setClock: false } })).startAnchors, {
    tinker: { year: 1963, month: 1, day: 1 }
  });
  assert.deepEqual(line.tick, { key: "tinker", label: "Count from the clock instead", ticked: false });
  const ticked = startPlan(record, world({ ...at, choices: { fromClock: { tinker: true } } }));
  assert.equal(ticked.will.find(entry => entry.id === "anchor:tinker").tick.ticked, true);
  assert.deepEqual(ticked.healing.find(entry => entry.id === "tinker").anchorTo, { year: 1962, month: 10, day: 1 });
});

test("without a session the action dice wait for Begin session; a pool of the same Caliber is left", () => {
  const plan = startPlan(mission({ threatOverride: 9 }), world({ gcDice: { current: true, value: 7, caliber: 2 } }));
  assert.equal(plan.sessionDice, null);
  assert.equal(
    plan.will.some(line => line.id === "sessionDice" || line.id === "gcDice"),
    false
  );
  assert.equal(plan.gcDice.change, 0);
  assert.equal(startPlan(mission(), world()).gcDice, null);
});

test("the digest ignores the GC's ticks and follows what the world holds", () => {
  const record = mission({ date: d(1963, 10), seasonId: "vienna" }),
    at = world({ clock: d(1964, 1, 20) });
  const lines = startDigestLines(record, at);
  assert.deepEqual(
    startDigestLines(record, { ...at, choices: { behind: "back", season: false, fromClock: { tinker: true } } }),
    lines
  );
  assert.notEqual(digestOf(startDigestLines({ ...record, caliber: 3 }, at)), digestOf(lines));
  assert.notEqual(digestOf(startDigestLines({ ...record, team: ["kestrel"] }, at)), digestOf(lines));
  assert.notEqual(
    digestOf(
      startDigestLines(record, {
        ...at,
        agents: at.agents.map(entry => (entry.id === "gannet" ? { ...entry, targeted: true } : entry))
      })
    ),
    digestOf(lines)
  );
  assert.deepEqual(startDigestLines(record, { ...at, inPlay: { id: "sl", name: "Salt Line" } }), [
    "hold",
    "Salt Line is still in play. Wrap it up first, then Start Paper Moon."
  ]);
});

test("the record a start writes", () => {
  const storyScenes = {
    a: { ...defaultStoryScene("intel"), sort: 1 },
    b: { ...defaultStoryScene("standard"), sort: 2, title: "Docks" }
  };
  const record = mission({
    date: d(1962, 10, 1),
    storyScenes,
    scriptedEvents: [
      { key: "k1", id: "marked-for-death", source: "liquidation", actor: "gannet" },
      { key: "k2", id: "phone-line-cut" }
    ]
  });
  const plan = startPlan(record, world());
  const patch = startRecord(plan, record, { startedAt: 1000, periodKey: "p7", playedOrder: 4, session: "s3" });
  assert.equal(patch.state, "active");
  assert.equal(patch.active, true);
  assert.equal(patch.ended, false);
  assert.equal(patch.threatLevel, 2);
  assert.equal(patch.threatBase, 2);
  assert.deepEqual(patch.teamLevels, [3, 3, 3]);
  assert.equal(patch.startedAt, 1000);
  assert.equal(patch.periodKey, "p7");
  assert.equal(patch.playedOrder, 4);
  assert.deepEqual(patch.scriptedEvents, [{ key: "k2", id: "phone-line-cut" }]);
  assert.deepEqual(patch.storyScenes.a.played, {
    session: "s3",
    at: 1000,
    order: 1,
    counted: false,
    ranDramatic: false,
    rows: {}
  });
  assert.equal(patch.storyScenes.b.played, null);
  assert.equal("storyScenes" in startRecord(startPlan(mission(), world()), mission(), {}), false);
});

/* ------------------------------------------------ The dialog and Begin session ------------------------------------------------ */

test("the dialog's content follows the plan, and its form gives the choices back", () => {
  const plan = startPlan(
    mission({ date: d(1963, 10), seasonId: "vienna" }),
    world({ clock: d(1964, 1, 20), owed: [{ id: "cl", name: "Cold Lantern", agents: [{ id: "g", name: "Gannet" }] }] })
  );
  const model = startDialogModel(plan, { confirmKey: "⌘+Enter" });
  assert.equal(model.firstFocus, "owed");
  assert.equal(model.footer.warning, "Start cannot be undone. ⌘+Enter starts Paper Moon.");
  assert.equal(model.footer.hint, "Press ⌘+Enter, or Start Paper Moon, to start.");
  assert.deepEqual(
    model.clockOptions.map(option => [option.value, option.chosen]),
    [
      ["redate", true],
      ["back", false]
    ]
  );
  assert.equal(model.seasonRow.name, "season");
  assert.deepEqual(
    model.notes.map(check => check.id),
    ["season"]
  );
  assert.equal(startDialogModel(startPlan(mission(), world())).firstFocus, "identity");
  const hold = startDialogModel(startPlan(mission(), world({ inPlay: { id: "sl", name: "Salt Line" } })));
  assert.equal(hold.status, "hold");
  assert.equal(hold.inPlayId, "sl");
  assert.match(hold.help, /^A wrong start still counts as a start/);
  assert.deepEqual(
    startChoices({ season: false, behind: "back", map: true, "fromClock.tinker": true, "fromClock.rook": false }),
    { season: false, map: true, behind: "back", fromClock: { tinker: true } }
  );
  assert.deepEqual(startChoices({}), {});
});

test("Begin session: the lines, the Caliber and a session already begun today", () => {
  const HOUR = 3600000,
    now = Date.UTC(2026, 11, 15, 20, 0),
    active = { ...mission({ caliber: 2 }), state: "active", active: true, threatLevel: 9, startedAt: now - HOUR };
  const first = beginSessionPlan({
    mission: active,
    missionName: "Paper Moon",
    team: 3,
    levels: [3, 3, 3],
    pool: { startedAt: now - 30 * HOUR, startedOffset: 0, playersPresent: 3 },
    now,
    storyScene: "Intel Phase"
  });
  assert.deepEqual(first.lines, [
    "Start a new session: abilities usable once per session come back and each agent's action dice reset.",
    "Paper Moon's first session. Story scene in play: Intel Phase.",
    "Threat Level 9 gives each agent 3 more starting action dice (p.61); campaign qualities may add more."
  ]);
  assert.deepEqual(first.caliber, { value: 2, choose: false, note: "Paper Moon" });
  assert.equal(first.present, 3);
  assert.equal(first.again, false);
  // A second sitting the same session day, in the offset stored with the first.
  const again = beginSessionPlan({
    mission: { ...active, startedAt: now - 10 * HOUR },
    missionName: "Paper Moon",
    team: 3,
    levels: [9, 9, 9],
    pool: { startedAt: now - 6 * HOUR + 2 * 60000, startedOffset: 0, playersPresent: 4 },
    now,
    fights: "Docks, round 2",
    storyScene: "Intel Phase"
  });
  assert.equal(again.again, true);
  assert.equal(
    again.lines[0],
    "A session began today at 14:02 with 4 agents present. If this is a new sitting, begin another."
  );
  assert.equal(again.lines[1], "A fight is running (Docks, round 2).");
  assert.equal(
    again.lines.some(line => line.includes("first session")),
    false
  );
  assert.match(again.lines.at(-1), /^Threat Level 9 is not far enough/);
  // No mission in play: the GC chooses the Caliber, offered from the next planned mission.
  const none = beginSessionPlan({ next: { name: "Paper Moon", caliber: 3 }, now });
  assert.deepEqual(none.caliber, { value: 3, choose: true, note: "Paper Moon, next" });
  assert.equal(none.present, 1);
  assert.deepEqual(beginSessionPlan({ now }).caliber, { value: 1, choose: true, note: "no mission planned" });
  assert.equal(gcDiceTotal(3, 2, 3), "GC dice: 3 present + 2 × Caliber II = 7.");
  assert.equal(
    gcDiceTotal(4, 2, 3),
    "GC dice: 4 present + 2 × Caliber II = 8. That is more than the team's 3 agents: count guests only."
  );
  assert.equal(timeOfDay(Date.UTC(2026, 0, 1, 1, 5), -480), "17:05");
});

test("the dialog's markup escapes names and marks one place for the focus", () => {
  const plan = startPlan(mission({ name: "<b>Moon</b>" }), world({ name: "<b>Moon</b>" }));
  const html = startDialogHtml(startDialogModel(plan));
  assert.equal(html.includes("<b>Moon</b>"), false);
  assert.match(html, /&lt;b&gt;Moon&lt;\/b&gt; \(PM\)/);
  assert.equal(html.split("data-sc2-first").length - 1, 1);
  assert.match(html, /data-start="details" data-field="caliber" aria-label="Edit details: Caliber"/);
  const hold = startDialogHtml(
    startDialogModel(startPlan(mission(), world({ inPlay: { id: "sl", name: "Salt Line" } })))
  );
  assert.match(hold, /Salt Line is still in play/);
});

test("a mission with no team adjusts nobody's action dice, session or not", () => {
  const plan = startPlan(mission({ team: [], threatOverride: 9 }), world({ session: { running: true } }));
  assert.equal(plan.sessionDice, null);
  assert.equal(
    plan.will.some(line => line.id === "sessionDice"),
    false
  );
});

test("the session's action dice line shows the net change, losses included", () => {
  const given = change => ({ sessionDice: { change }, startingDice: 4 });
  // The last mission gave +2 this session; this one has no bonus: the dice come back off.
  const lower = startPlan(
    mission({ threatOverride: 1 }),
    world({
      session: { running: true },
      agents: [
        agent("kestrel", "Kestrel", given(2)),
        agent("gannet", "Gannet", given(2)),
        agent("tinker", "Tinker", given(0))
      ]
    })
  );
  assert.equal(
    lower.will.find(line => line.id === "sessionDice").text,
    "this session's action dice: Kestrel −2, Gannet −2 (Threat Level 1, team average 3, bonus 0; campaign qualities included; p.61);"
  );
  // Already given exactly this: no line, though the adjustment still runs (and changes nothing).
  const same = startPlan(
    mission({ threatOverride: 1 }),
    world({ session: { running: true }, agents: ["kestrel", "gannet", "tinker"].map(id => agent(id, id, given(0))) })
  );
  assert.equal(
    same.will.some(line => line.id === "sessionDice"),
    false
  );
  assert.notEqual(same.sessionDice, null);
});

test("a healthy team agent whose anchor is ahead of the clock still gets the line and its tick", () => {
  const agents = [
    agent("kestrel", "Kestrel"),
    agent("gannet", "Gannet"),
    agent("tinker", "Tinker", { downtimeFrom: d(1963, 1, 1) })
  ];
  const plan = startPlan(mission({ date: d(1962, 10, 1) }), world({ agents, clock: d(1962, 10, 1) }));
  const line = plan.will.find(entry => entry.id === "anchor:tinker");
  assert.equal(line.tick.ticked, false);
  assert.deepEqual(plan.startAnchors.tinker, { year: 1963, month: 1, day: 1 });
});

test("the digest changes with a stored downtime day even when the default lines read the same", () => {
  const record = mission({ date: d(1962, 3, 30) });
  const at = day =>
    world({
      clock: d(1962, 3, 15),
      agents: [
        agent("kestrel", "Kestrel"),
        agent("gannet", "Gannet"),
        agent("tinker", "Tinker", {
          downtimeFrom: d(1962, 3, day),
          injuries: [injury("i1", "broken limb", { healingTotal: 4 })]
        })
      ]
    });
  const plain = world => startPlan(record, { ...world, choices: {} }).lines;
  assert.deepEqual(plain(at(20)), plain(at(29)), "the lines alone cannot tell the two days apart");
  assert.notDeepEqual(startDigestLines(record, at(20)), startDigestLines(record, at(29)));
});

test("a resumed write keeps what was recorded since the rolls: a healing time, a moved downtime day, a count", () => {
  const before = { downtimeFrom: d(1962, 3, 20), care: { i1: { missions: 1 } } },
    change = { downtimeFrom: d(1962, 10, 1), care: { i1: { healingTotal: 4, missions: 2, steps: 1 } } };
  // Nothing changed since: this Start's values go on.
  assert.deepEqual(agentWrite(before, change, before), {
    downtimeFrom: d(1962, 10, 1),
    care: { i1: { healingTotal: 4, missions: 2, healed: false } }
  });
  // A healing time recorded meanwhile stands, and this Start's count is worked out with it.
  const timed = { downtimeFrom: d(1962, 3, 20), care: { i1: { healingTotal: 2, missions: 1 } } };
  assert.deepEqual(agentWrite(timed, change, before), {
    downtimeFrom: d(1962, 10, 1),
    care: { i1: { healingTotal: 2, missions: 2, healed: true } }
  });
  // A downtime day someone moved meanwhile is not taken back, and the healing counted from the old day is not applied.
  const moved = { downtimeFrom: d(1962, 11, 5), care: { i1: { missions: 1 } } };
  assert.deepEqual(agentWrite(moved, change, before), { care: {} });
  // An injury whose count changed meanwhile is left as it is, so a write made again never counts twice.
  const counted = { downtimeFrom: d(1962, 3, 20), care: { i1: { missions: 3 } } };
  assert.deepEqual(agentWrite(counted, change, before).care, {});
  // The same write made again changes nothing and still reports itself; an injury healed otherwise is left.
  const landed = { downtimeFrom: d(1962, 10, 1), care: { i1: { healingTotal: 2, missions: 2, healed: true } } };
  assert.deepEqual(agentWrite(landed, change, before).care.i1, { healingTotal: 2, missions: 2, healed: true });
  const elsewhere = { downtimeFrom: d(1962, 3, 20), care: { i1: { healingTotal: 4, missions: 1, healed: true } } };
  assert.deepEqual(agentWrite(elsewhere, change, before).care, {});
});

test("a liquidation count changed since the rolls is left as it is; the same write made again is not", () => {
  const before = { liquidationMissions: 1, care: {} },
    change = { liquidationMissions: 2, care: {} };
  assert.equal(agentWrite({ liquidationMissions: 1 }, change, before).liquidationMissions, 2);
  assert.equal(agentWrite({ liquidationMissions: 2 }, change, before).liquidationMissions, 2);
  assert.equal("liquidationMissions" in agentWrite({ liquidationMissions: 0 }, change, before), false);
});

/* ------------------------------------ Owner's principles of 2026-12-16 ------------------------------------ */

test("every Start effect but the period is a tick; what the GC unticks is left out of the plan", () => {
  const agents = [
    agent("kestrel", "Kestrel", { liquidationMissions: 2 }),
    agent("gannet", "Gannet", { targeted: true, liquidationMissions: 1 }),
    agent("tinker", "Tinker", {
      downtimeFrom: d(1962, 3, 20),
      injuries: [injury("i1", "broken limb", { healingTotal: 8, missions: 6 })]
    })
  ];
  const base = { agents, session: { running: true }, gcDice: { current: true, value: 7, caliber: 3 } };
  const all = startPlan(mission({ threatOverride: 9 }), world(base));
  const ticks = all.will.filter(line => line.apply).map(line => [line.id, line.apply.name, line.apply.ticked]);
  assert.deepEqual(ticks, [
    ["liquidation:kestrel", "do.liquidation.kestrel", true],
    ["liquidation:gannet", "do.liquidation.gannet", true],
    ["anchor:kestrel", "do.healing.kestrel", true],
    ["anchor:gannet", "do.healing.gannet", true],
    ["anchor:tinker", "do.healing.tinker", true],
    ["sessionDice", "do.sessionDice", true],
    ["gcDice", "do.gcDice", true]
  ]);
  assert.equal(all.will.find(line => line.id === "period").apply, undefined, "the period always begins");
  const skip = { liquidation: ["gannet"], healing: ["tinker", "kestrel"], sessionDice: true, gcDice: true };
  const some = startPlan(mission({ threatOverride: 9 }), world({ ...base, choices: { skip } }));
  assert.deepEqual(
    some.liquidation.map(entry => entry.id),
    ["kestrel"]
  );
  // Tinker's healing and Kestrel's downtime day are left out; a healthy agent's day has a tick of its own.
  assert.deepEqual(
    some.healing.map(entry => entry.id),
    ["gannet"]
  );
  assert.equal(some.sessionDice, null);
  assert.equal(some.gcDiceSet, "keep");
  // The lines stay, unticked, so the GC can tick them again; Tinker's anchor stays where it was.
  assert.equal(some.will.find(line => line.id === "liquidation:gannet").apply.ticked, false);
  assert.deepEqual(some.startAnchors.tinker, { year: 1962, month: 3, day: 20 });
  assert.equal(some.will.find(line => line.id === "anchor:kestrel").apply.ticked, false);
  assert.deepEqual(all.startAnchors.kestrel, { year: 1962, month: 3, day: 15 });
  assert.equal(some.startAnchors.kestrel, undefined, "Kestrel had no downtime day, and Start leaves none");
  // The default digest does not depend on the ticks.
  assert.deepEqual(
    startDigestLines(mission({ threatOverride: 9 }), world({ ...base, choices: { skip } })),
    startDigestLines(mission({ threatOverride: 9 }), world(base))
  );
});

test("the GC's dice can be typed over the rule's figure, and the dialog sends the ticks back", () => {
  const plan = startPlan(
    mission(),
    world({ gcDice: { current: true, value: 7, caliber: 3 }, choices: { gcDice: 12 } })
  );
  const line = plan.will.find(entry => entry.id === "gcDice");
  assert.equal(line.text, "GC dice 7, sized for Caliber III; Paper Moon is II: 7 → 12 (set by GC; by the rules 5).");
  assert.deepEqual(line.value, { name: "gcDice", shown: 12, rule: 5, set: true });
  assert.equal(plan.gcDiceSet, 12);
  // A pool already sized for the Caliber shows its line only once the GC has typed a figure.
  const same = startPlan(mission(), world({ gcDice: { current: true, value: 5, caliber: 2 }, choices: { gcDice: 3 } }));
  assert.equal(
    same.will.find(entry => entry.id === "gcDice").text,
    "GC dice 5, already sized for Caliber II: 5 → 3 (set by GC; by the rules 5)."
  );
  assert.deepEqual(
    startChoices({
      "do.liquidation.gannet": false,
      "do.healing.tinker": false,
      "do.gcDice": true,
      gcDice: "9",
      briefing: false
    }),
    {
      briefing: false,
      skip: { liquidation: ["gannet"], healing: ["tinker"], sessionDice: false, gcDice: false },
      gcDice: 9
    }
  );
  assert.deepEqual(startChoices({ gcDice: "", "do.sessionDice": true }), {});
});

test("Show the Briefing to players: ticked when it has text, unticked when empty, absent with no Briefing", () => {
  const written = startPlan(mission(), world({ briefing: { pageId: "b1", hasText: true } }));
  assert.deepEqual(written.briefingRow, { ticked: true, text: "Show the Briefing to players" });
  assert.equal(written.briefingPageId, "b1");
  const empty = startPlan(mission(), world({ briefing: { pageId: "b1", hasText: false } }));
  assert.equal(empty.briefingRow.ticked, false);
  assert.equal(empty.briefingPageId, null);
  assert.equal(
    startPlan(mission(), world({ briefing: { pageId: "b1", hasText: false }, choices: { briefing: true } }))
      .briefingPageId,
    "b1"
  );
  assert.equal(startPlan(mission(), world()).briefingRow, null);
});

test("Begin session takes nobody present with a warning instead of refusing", () => {
  assert.equal(gcDiceTotal(0, 2, 3), "GC dice: 0 present + 2 × Caliber II = 4. Check: nobody present.");
});

test("only a number or digits are a typed GC dice figure; true, [] or blanks keep the rule", () => {
  for (const gcDice of [true, false, [], [7], "   ", "", null, undefined, -1, 2.5, "x", "1e2", "0x10", "-3"])
    assert.equal(startSkips({ gcDice }).gcDiceValue, null, JSON.stringify(gcDice));
  assert.equal(startSkips({ gcDice: 0 }).gcDiceValue, 0);
  assert.equal(startSkips({ gcDice: " 9 " }).gcDiceValue, 9);
  for (const gcDice of [[7], "1e2", "0x10", true]) assert.equal("gcDice" in startChoices({ gcDice }), false);
  assert.equal(startChoices({ gcDice: "12" }).gcDice, 12);
});

test("Begin session reads the count present one way for the live total and the save: a blank keeps the suggestion", () => {
  assert.equal(presentOf("", 4), 4);
  assert.equal(presentOf("  ", 4), 4);
  assert.equal(presentOf(undefined, 4), 4);
  assert.equal(presentOf("0", 4), 0);
  assert.equal(presentOf("3", 4), 3);
  assert.equal(presentOf("-2", 4), 0);
  assert.equal(gcDiceTotal(presentOf("", 4), 2, 4), gcDiceTotal(4, 2, 4));
});

test("startChoices keeps a whole id after do.<kind>., and the do.* ticks win over a stray skip object", () => {
  assert.deepEqual(startChoices({ "do.healing.a.b": false }).skip.healing, ["a.b"]);
  assert.deepEqual(startChoices({ "do.sessionDice": false, skip: { gcDice: true } }).skip.sessionDice, true);
});

test("a tick sent back on wins over a stray skip object", () => {
  assert.equal(startChoices({ "do.gcDice": true, skip: { gcDice: true } }).skip, undefined);
  assert.deepEqual(startChoices({ skip: { gcDice: true } }).skip, { gcDice: true });
});

test("the confirm carries the Briefing as the GC saw it: its page when ticked, else briefing: false", () => {
  const values = { "do.gcDice": true };
  assert.deepEqual(confirmedChoices(values, { briefingPageId: "brief" }), { briefingPageId: "brief" });
  assert.deepEqual(confirmedChoices(values, { briefingPageId: null }), { briefing: false });
  // An explicit untick is never paired with a page.
  assert.deepEqual(confirmedChoices({ briefing: false }, { briefingPageId: "brief" }), { briefing: false });
  // The dialog's own choices (kept for a stale confirm that reopens it) carry neither.
  assert.deepEqual(startChoices(values), {});
  // A populated Briefing that appears after a confirm with none is not ticked by a repair.
  const plan = startPlan(
    mission(),
    world({ briefing: { pageId: "late", hasText: true }, choices: confirmedChoices(values, { briefingPageId: null }) })
  );
  assert.equal(plan.briefingPageId, null);
});
