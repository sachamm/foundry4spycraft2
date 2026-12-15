import test from "node:test";
import assert from "node:assert/strict";
import {
  calendarDate,
  clockDate,
  compareDates,
  currentYearInForce,
  dateDifference,
  dateLabel,
  durationLabel,
  fullMonthsBetween,
  installMissionYear,
  missionDatesLabel,
  missionYear,
  refreshForYear,
  startClockRow,
  startDate,
  startDateChanges,
  yearInForce
} from "../module/apps/gc/missions/dates.mjs";
import { ensureSeasons } from "../module/apps/gc/missions/seasons.mjs";
import { campaignYear, setCampaignYearSource } from "../module/rules/period-money.mjs";

const d = (year, month = null, day = null, hour = null) => ({ year, month, day, hour });
// A season that follows each mission's date, a fixed-year one, and one without Historical.
const DATES = { name: "Vienna 1962-63", qualities: ["historical"], historicalYear: "dates" },
  BERLIN = { name: "Berlin 1968", qualities: ["historical"], historicalYear: 1968 },
  PREQUEL = { name: "Berlin 1956", qualities: ["historical"], historicalYear: 1956, playedAsFlashback: true },
  PLAIN = { name: "Season 1", qualities: [] };
const CLOCK = d(1964, 3, 15, 9);

test("weekdays and leap years are the real calendar's", () => {
  assert.equal(dateLabel(d(1962, 3, 15)), "Thu 15 Mar 1962");
  assert.equal(dateLabel(d(1964, 3, 15)), "Sun 15 Mar 1964");
  assert.equal(dateLabel(d(1968, 1, 1)), "Mon 1 Jan 1968");
  assert.equal(calendarDate(d(1964, 2, 31)).day, 29);
  assert.equal(calendarDate(d(1963, 2, 31)).day, 28);
  assert.equal(calendarDate(d(1900, 2, 29)).day, 28);
  assert.equal(calendarDate(d(50, 1, 1)).year, 50);
});

test("a date is tidied from the right and keeps its precision", () => {
  assert.equal(calendarDate(null).precision, "none");
  assert.equal(calendarDate({ month: 10, day: 1 }).precision, "none");
  assert.deepEqual(calendarDate({ year: 1962, month: null, day: 4 }), {
    year: 1962,
    month: null,
    day: null,
    hour: null,
    precision: "year",
    weekday: null
  });
  assert.equal(calendarDate({ year: "1962", month: "10" }).precision, "month");
  assert.equal(dateLabel(d(1962, 10)), "Oct 1962");
  assert.equal(dateLabel(d(1962)), "1962");
  assert.equal(dateLabel(d(1962, 10, 1), { precision: "month" }), "Oct 1962");
  assert.equal(dateLabel(null), "");
});

test("dates compare at the precision both have", () => {
  assert.equal(compareDates(d(1963), d(1963, 11, 20)), 0);
  assert.equal(compareDates(d(1963, 10), d(1964, 1, 9)), -1);
  assert.equal(compareDates(d(1964, 3, 16), d(1964, 3, 15)), 1);
  assert.equal(compareDates(null, d(1964)), null);
});

test("durations are exact, leave out zeros and follow the shared precision", () => {
  assert.equal(durationLabel(dateDifference(d(1964, 3, 15), d(1968, 1, 1))), "3 years 9 months 17 days");
  assert.equal(durationLabel(dateDifference(d(1963, 10), d(1964, 1, 20))), "3 months");
  assert.equal(durationLabel(dateDifference(d(1962, 1, 15), d(1962, 7, 31))), "6 months 16 days");
  assert.equal(durationLabel(dateDifference(d(1962, 1, 31), d(1962, 3, 1))), "1 month 1 day");
  assert.equal(durationLabel(dateDifference(d(1962), d(1963, 6))), "1 year");
  assert.equal(durationLabel(dateDifference(d(1964, 2, 29), d(1964, 2, 29))), "");
  assert.equal(dateDifference(d(1964, 1), d(1963, 10)).sign, -1);
  assert.equal(durationLabel(dateDifference(d(1964, 1), d(1963, 10))), "3 months");
});

test("healing counts full months only", () => {
  assert.equal(fullMonthsBetween(d(1962, 1, 15), d(1962, 7, 14)), 5);
  assert.equal(fullMonthsBetween(d(1962, 1, 15), d(1962, 7, 15)), 6);
  assert.equal(fullMonthsBetween(d(1962, 1, 15), d(1963, 7, 31)), 18);
  assert.equal(fullMonthsBetween(d(1962, 7, 15), d(1962, 1, 15)), 0);
  assert.equal(fullMonthsBetween(null, d(1962)), 0);
});

test("rows show when a mission is set", () => {
  assert.equal(missionDatesLabel({ date: d(1962, 10, 1) }), "Oct 1962");
  assert.equal(missionDatesLabel({ date: d(1962, 10, 1), endDate: d(1962, 11, 3) }), "Oct–Nov 1962");
  assert.equal(missionDatesLabel({ date: d(1962, 12), endDate: d(1963, 1, 5) }), "Dec 1962–Jan 1963");
  assert.equal(missionDatesLabel({ date: d(1962, 10, 1), endDate: d(1962, 10, 30) }), "Oct 1962");
  assert.equal(missionDatesLabel({ date: d(1962), endDate: d(1963, 2) }), "1962–1963");
  assert.equal(missionDatesLabel({ ownYear: 1955, playedAt: d(1964, 3, 15) }), "1955 (played Mar 1964)");
  assert.equal(missionDatesLabel({ playedAt: d(1964, 3, 15) }, PREQUEL), "1956 (played Mar 1964)");
  assert.equal(missionDatesLabel({ ownYear: 1955 }), "1955");
  assert.equal(missionDatesLabel({}), "");
});

test("the year rule: own year, else the season's fixed year, else the mission's date", () => {
  assert.equal(missionYear({ ownYear: 1955, date: d(1962, 10) }, BERLIN), 1955);
  assert.equal(missionYear({ date: d(1962, 10) }, BERLIN), 1968);
  assert.equal(missionYear({ date: d(1962, 10) }, DATES), 1962);
  assert.equal(missionYear({ date: d(1962, 10) }, PLAIN), 1962);
  assert.equal(missionYear({ date: d(1962, 10) }, null), 1962);
  assert.equal(missionYear({}, DATES), null);
  // A fixed year without the Historical quality is not kept.
  assert.equal(missionYear({ date: d(1962) }, { qualities: [], historicalYear: 1968 }), 1962);
});

test("the year in force: flashback story scene, mission in play, season in force, clock, none", () => {
  const seasons = { s1: PLAIN, v: DATES, b: BERLIN },
    mission = {
      state: "active",
      seasonId: "v",
      date: d(1962, 10, 1),
      storyScenes: { k1: { ownYear: null }, k2: { ownYear: 1944 } }
    };
  const world = { mission, seasons, campaign: { seasonId: "b" }, clockYear: 1970 };
  assert.equal(yearInForce({ ...world, storySceneId: "k2" }), 1944);
  assert.equal(yearInForce({ ...world, storySceneId: "k1" }), 1962);
  assert.equal(yearInForce({ ...world, mission: { ...mission, state: "ended" } }), 1962);
  // It does not move at New Year: the mission's date decides, not the clock.
  assert.equal(yearInForce({ ...world, clockYear: 1963 }), 1962);
  // A filed or planned record in the setting is not in play.
  assert.equal(yearInForce({ ...world, mission: { ...mission, state: "filed" }, storySceneId: "k2" }), 1968);
  assert.equal(yearInForce({ ...world, mission: { ...mission, state: "planned" } }), 1968);
  // An undated mission in play falls through to the season in force, then the clock.
  assert.equal(yearInForce({ ...world, mission: { state: "active", seasonId: "v" } }), 1968);
  assert.equal(yearInForce({ mission: null, seasons, campaign: { seasonId: "v" }, clockYear: 1970 }), 1970);
  assert.equal(yearInForce({ mission: null, seasons, campaign: { seasonId: "s1" }, clockYear: null }), null);
  assert.equal(yearInForce(), null);
  // Records from before `state` read their booleans.
  assert.equal(yearInForce({ mission: { active: true, date: d(1959) }, clockYear: 1970 }), 1959);
  assert.equal(yearInForce({ mission: { active: false, ended: false, date: d(1959) }, clockYear: 1970 }), 1970);
});

test("the date a mission starts on", () => {
  assert.deepEqual(startDate({ date: d(1962, 10) }, BERLIN, CLOCK), d(1962, 10));
  assert.deepEqual(startDate({}, BERLIN, CLOCK), d(1968, 1, 1));
  assert.deepEqual(startDate({}, BERLIN, null), d(1968, 1, 1));
  assert.deepEqual(startDate({}, BERLIN, d(1968, 5, 2, 14)), d(1968, 5, 2));
  assert.deepEqual(startDate({}, BERLIN, d(1971, 5, 2)), d(1971, 5, 2));
  assert.deepEqual(startDate({}, DATES, CLOCK), d(1964, 3, 15));
  assert.equal(startDate({}, DATES, null), null);
  assert.equal(startDate({}, PLAIN, null), null);
});

/* One test per row of the Start dialog's clock table, for a "dates" season and a fixed-year season. */

for (const [label, season] of [
  ["dates season", DATES],
  ["fixed-year season", BERLIN]
]) {
  test(`Start row, ${label}: own year keeps the clock`, () => {
    const record = { name: "Cold Lantern", ownYear: 1955, date: d(1955, 6) },
      row = startClockRow(record, season, CLOCK);
    assert.equal(row.kind, "flashback");
    assert.equal(row.text, "A flashback mission: the clock stays at Sun 15 Mar 1964; prices and gear 1955.");
    assert.deepEqual(startDateChanges(record, season, CLOCK), { record: { playedAt: CLOCK }, clockTo: null });
  });

  test(`Start row, ${label}: the clock has no date yet, the mission is dated`, () => {
    const record = { name: "Paper Moon", date: d(1962, 10, 1) },
      row = startClockRow(record, season, null);
    assert.equal(row.kind, "set");
    assert.equal(row.text, "Set the clock to Mon 1 Oct 1962, the mission's date");
    assert.deepEqual(startDateChanges(record, season, null), { record: {}, clockTo: d(1962, 10, 1) });
    assert.deepEqual(startDateChanges(record, season, null, { setClock: false }), { record: {}, clockTo: null });
  });

  test(`Start row, ${label}: dated ahead of the clock`, () => {
    const record = { name: "Paper Moon", date: d(1964, 9) },
      row = startClockRow(record, season, CLOCK);
    assert.equal(row.kind, "forward");
    assert.equal(row.text, "Set the clock forward: Mar 1964 → Sep 1964, 6 months");
    assert.deepEqual(startDateChanges(record, season, CLOCK), { record: {}, clockTo: d(1964, 9, 1) });
    assert.deepEqual(startDateChanges(record, season, CLOCK, { setClock: false }), { record: {}, clockTo: null });
  });

  test(`Start row, ${label}: dated behind the clock`, () => {
    const record = { name: "Salt Line", date: d(1963, 10) },
      clock = d(1964, 1, 9),
      row = startClockRow(record, season, clock);
    assert.equal(row.kind, "behind");
    assert.deepEqual(
      row.options.map(option => [option.value, option.default, option.text]),
      [
        ["redate", true, "Re-date Salt Line to the clock: Oct 1963 → Jan 1964, 3 months later"],
        ["back", false, "Set the clock back: Jan 1964 → Oct 1963, 3 months"]
      ]
    );
    assert.equal(row.hint, null);
    assert.deepEqual(startDateChanges(record, season, clock), {
      record: { date: d(1964, 1, 9), plannedDate: d(1963, 10) },
      clockTo: null
    });
    assert.deepEqual(startDateChanges(record, season, clock, { behind: "back" }), {
      record: {},
      clockTo: d(1963, 10, 1)
    });
  });

  test(`Start row, ${label}: a year or more behind suggests an own year`, () => {
    const row = startClockRow({ name: "Salt Line", date: d(1955, 6) }, season, CLOCK);
    assert.equal(row.kind, "behind");
    assert.equal(row.hint, "If it is set in the past, give it its own year in Mission details.");
  });

  test(`Start row, ${label}: the same at the precision given`, () => {
    const record = { name: "Paper Moon", date: d(1963) },
      clock = d(1963, 11, 20);
    assert.deepEqual(startClockRow(record, season, clock), { kind: "same", text: null });
    assert.deepEqual(startDateChanges(record, season, clock), { record: {}, clockTo: null });
  });
}

test("Start row, dates season: no date anywhere and the clock has none", () => {
  const row = startClockRow({ name: "Paper Moon" }, DATES, null);
  assert.equal(row.kind, "noDate");
  assert.equal(row.text, "No date: the clock stays unset; gear is not held back by year.");
  assert.deepEqual(startDateChanges({}, DATES, null), { record: {}, clockTo: null });
});

test("Start row, dates season: an undated mission is dated from the clock", () => {
  const row = startClockRow({ name: "Paper Moon" }, DATES, CLOCK);
  assert.deepEqual(row, { kind: "fromClock", text: "Dated from the clock: Mar 1964" });
  assert.deepEqual(startDateChanges({}, DATES, CLOCK), { record: { date: d(1964, 3, 15) }, clockTo: null });
});

test("Start row, fixed-year season: the clock has no date yet, the mission is undated", () => {
  const row = startClockRow({ name: "Checkpoint" }, BERLIN, null);
  assert.equal(row.kind, "set");
  assert.equal(row.text, "Set the clock to Mon 1 Jan 1968, Berlin 1968's year");
  assert.deepEqual(startDateChanges({}, BERLIN, null), { record: { date: d(1968, 1, 1) }, clockTo: d(1968, 1, 1) });
  // Unticked with no clock: the clock and the mission both stay undated.
  assert.deepEqual(startDateChanges({}, BERLIN, null, { setClock: false }), { record: {}, clockTo: null });
});

test("Start row, fixed-year season: undated, the season's year is ahead of the clock", () => {
  const row = startClockRow({ name: "Checkpoint" }, BERLIN, CLOCK);
  assert.equal(row.kind, "forward");
  assert.equal(row.text, "Set the clock forward: Sun 15 Mar 1964 → Mon 1 Jan 1968, 3 years 9 months 17 days");
  assert.deepEqual(startDateChanges({}, BERLIN, CLOCK), { record: { date: d(1968, 1, 1) }, clockTo: d(1968, 1, 1) });
  // Unticked: the clock stays and dates the mission.
  assert.deepEqual(startDateChanges({}, BERLIN, CLOCK, { setClock: false }), {
    record: { date: d(1964, 3, 15) },
    clockTo: null
  });
});

test("Start row, fixed-year season: undated, the season's year is not ahead", () => {
  for (const clock of [d(1968, 5, 2, 14), d(1971, 5, 2)]) {
    const row = startClockRow({ name: "Checkpoint" }, BERLIN, clock);
    assert.equal(row.kind, "fromClock");
    assert.deepEqual(startDateChanges({}, BERLIN, clock).record.date, d(clock.year, 5, 2));
  }
});

test("Start row, fixed-year season played as a flashback keeps the clock", () => {
  const record = { name: "Airlift", date: d(1956, 4) },
    row = startClockRow(record, PREQUEL, CLOCK);
  assert.equal(row.kind, "flashback");
  assert.equal(row.text, "A flashback mission: the clock stays at Sun 15 Mar 1964; prices and gear 1956.");
  assert.deepEqual(startDateChanges(record, PREQUEL, CLOCK), { record: { playedAt: CLOCK }, clockTo: null });
  assert.equal(
    startClockRow(record, PREQUEL, null).text,
    "A flashback mission: the clock stays unset; prices and gear 1956."
  );
});

test("refreshForYear acts only when the year changed", t => {
  const calls = [];
  globalThis.game = {
    actors: [
      {
        type: "agent",
        reset: () => calls.push("agent"),
        sheet: { rendered: true, render: force => calls.push(`sheet ${force}`) }
      },
      {
        type: "agent",
        reset: () => calls.push("closed"),
        sheet: { rendered: false, render: () => calls.push("never") }
      },
      { type: "npc", reset: () => calls.push("npc") }
    ]
  };
  globalThis.foundry = {
    applications: {
      instances: new Map([
        ["browser", { rendered: true, refreshForClock: () => calls.push("browser") }],
        ["hidden", { rendered: false, refreshForClock: () => calls.push("never") }],
        ["other", { rendered: true }]
      ])
    }
  };
  t.after(() => {
    delete globalThis.game;
    delete globalThis.foundry;
  });
  assert.equal(refreshForYear(1962), false);
  assert.equal(refreshForYear(1962), false);
  assert.equal(refreshForYear(1968), true);
  assert.deepEqual(calls, ["agent", "sheet false", "closed", "browser"]);
  assert.equal(refreshForYear(null), true);
  assert.equal(refreshForYear(null), false);
  // A story scene id that is only a built-in property name is not a story scene.
  assert.equal(
    yearInForce({ mission: { state: "active", storyScenes: {} }, storySceneId: "constructor", clockYear: 1970 }),
    1970
  );
});

/* The Foundry layer, against a stand-in world. */

function standInWorld(t, { missionsNext = true, settings = {}, clock = 1970 } = {}) {
  const stored = { missionsNext, clock: { epoch: 0 }, usagePeriods: { scene: "p1" }, ...settings },
    hooks = {},
    registered = {};
  globalThis.Hooks = {
    on: (event, fn) => (hooks[event] ??= []).push(fn),
    once: (event, fn) => (hooks[event] ??= []).push(fn)
  };
  globalThis.foundry = { utils: { randomID: () => "newSeason" } };
  const user = { isGM: true };
  globalThis.game = {
    user,
    users: { activeGM: user },
    actors: [],
    time: {
      worldTime: 0,
      calendar: { timeToComponents: () => ({ year: clock, month: 2, dayOfMonth: 14, hour: 9 }) }
    },
    settings: {
      register: (_system, key, config) => (registered[key] = config),
      get: (_system, key) => {
        if (!(key in stored)) throw new Error("not registered");
        return stored[key];
      },
      set: async (_system, key, value) => {
        stored[key] = value;
        for (const fn of hooks.updateSetting ?? []) fn({ key: `spycraft2.${key}` });
      }
    }
  };
  t.after(() => {
    delete globalThis.game;
    delete globalThis.Hooks;
    delete globalThis.foundry;
    setCampaignYearSource(null);
  });
  return { stored, hooks, registered, fire: event => Promise.all((hooks[event] ?? []).map(fn => fn())) };
}
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

test("the clock's date reads as a plain date", t => {
  standInWorld(t, { clock: 1964 });
  assert.deepEqual(clockDate(), d(1964, 3, 15, 9));
  // A calendar that gives only a year reads as a year, not as 1 January.
  game.time.calendar.timeToComponents = () => ({ year: 1964 });
  assert.deepEqual(clockDate(), d(1964));
  game.settings.get = () => ({ epoch: null });
  assert.equal(clockDate(), null);
});

test("with the missions switch off, the campaign year stays the clock's and nothing is written", async t => {
  const world = standInWorld(t, {
    missionsNext: false,
    settings: { mission: { state: "active", date: d(1962, 10) }, campaign: { qualities: [] }, seasons: {} }
  });
  installMissionYear();
  assert.equal(world.registered.seasons.config, false);
  assert.equal(campaignYear(), 1970);
  await world.fire("ready");
  await settle();
  assert.deepEqual(world.stored.seasons, {});
  assert.deepEqual(world.stored.campaign, { qualities: [] });
});

test("with the switch on, the campaign year is the year in force and follows the settings", async t => {
  const resets = [];
  const world = standInWorld(t, {
    settings: {
      mission: { state: "active", seasonId: "v", date: d(1962, 10), storyScenes: { k2: { ownYear: 1944 } } },
      campaign: { qualities: ["historical"], seasonId: "v" },
      seasons: { v: { name: "Vienna", qualities: ["historical"], historicalYear: "dates" } },
      sceneState: { scene: "p1", storySceneId: null }
    }
  });
  game.actors = [{ type: "agent", reset: () => resets.push("agent") }];
  installMissionYear();
  await world.fire("ready");
  assert.equal(campaignYear(), 1962);
  assert.equal(currentYearInForce(), 1962);
  // A flashback story scene changes the year, and the agents are recomputed once.
  resets.length = 0;
  await game.settings.set("spycraft2", "sceneState", { scene: "p1", storySceneId: "k2" });
  assert.equal(campaignYear(), 1944);
  assert.deepEqual(resets, ["agent"]);
  // A story scene id left from an earlier scene period is not read.
  await game.settings.set("spycraft2", "sceneState", { scene: "p0", storySceneId: "k2" });
  assert.equal(campaignYear(), 1962);
  // Leaving the flashback by a new scene period (no sceneState write) is seen too, and unlinked agent tokens follow.
  await game.settings.set("spycraft2", "sceneState", { scene: "p1", storySceneId: "k2" });
  const tokenAgent = { type: "agent", isToken: true, reset: () => resets.push("token") };
  game.scenes = [{ tokens: [{ actor: tokenAgent }, { actor: tokenAgent }, { actor: { type: "npc", isToken: true } }] }];
  resets.length = 0;
  await game.settings.set("spycraft2", "usagePeriods", { scene: "p2" });
  assert.equal(campaignYear(), 1962);
  assert.deepEqual(resets, ["agent", "token"]);
  await game.settings.set("spycraft2", "sceneState", { scene: "p2", storySceneId: null });
  // A write that leaves the year alone recomputes nothing.
  resets.length = 0;
  await game.settings.set("spycraft2", "campaign", { qualities: [], seasonId: "v" });
  assert.deepEqual(resets, []);
  // Filed: the mission is no longer in play, so the clock's year returns.
  await game.settings.set("spycraft2", "mission", { ...world.stored.mission, state: "filed" });
  assert.equal(campaignYear(), 1970);
});

test("the lead GC's client gives a world without seasons its Season 1", async t => {
  const world = standInWorld(t, { settings: { campaign: { qualities: ["historical"] }, seasons: {} } });
  installMissionYear();
  await world.fire("ready");
  await settle();
  assert.deepEqual(world.stored.campaign, { qualities: ["historical"], seasonId: "newSeason" });
  assert.equal(world.stored.seasons.newSeason.name, "Season 1");
  assert.equal(world.stored.seasons.newSeason.historicalYear, "dates");
  // Another GC's client, or a second run, writes nothing.
  assert.equal(await ensureSeasons(), null);
  game.users.activeGM = { isGM: true };
  world.stored.seasons = {};
  assert.equal(await ensureSeasons(), null);
});
