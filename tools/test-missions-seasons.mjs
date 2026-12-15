import test from "node:test";
import assert from "node:assert/strict";
import {
  EACH_MISSION_DATE,
  SEASON_OPS,
  createSeason,
  deleteSeason,
  ensureFirstSeason,
  moveSeasonMissions,
  newMissionSeasonId,
  normalSeason,
  restoreSeasonInForce,
  seasonFixedYear,
  seasonInForce,
  seasonIsFlashback,
  seasonMissionCounts,
  seasonSwitchPreview,
  seasonUsesMissionDates,
  setSeason,
  sortedSeasons,
  updateSeason
} from "../module/apps/gc/missions/seasons.mjs";
import { Refusal } from "../module/error-notices.mjs";

const SEASONS = {
  s1: { name: "Season 1", qualities: ["gritty"], sort: 1 },
  v: { name: "Vienna 1962-63", qualities: ["historical", "fast-feats"], historicalYear: "dates", sort: 2 },
  b: { name: "Berlin 1968", qualities: ["historical"], historicalYear: 1968, playedAsFlashback: true, sort: 3 }
};
const CAMPAIGN = { qualities: ["gritty"], seasonId: "s1" };

test("a season keeps a Historical year only with Historical, and a flashback only with a fixed year", () => {
  assert.deepEqual(
    normalSeason({ name: "  Season 1 ", qualities: ["gritty", "gritty", "nope"], historicalYear: 1962 }),
    {
      name: "Season 1",
      qualities: ["gritty"],
      historicalYear: null,
      playedAsFlashback: false,
      introMapId: null,
      notes: "",
      sort: 0
    }
  );
  assert.equal(normalSeason({ qualities: ["historical"] }).historicalYear, EACH_MISSION_DATE);
  assert.equal(normalSeason({ qualities: ["historical"], historicalYear: "1962" }).historicalYear, 1962);
  assert.equal(
    normalSeason({ qualities: ["historical"], historicalYear: "dates", playedAsFlashback: true }).playedAsFlashback,
    false
  );
  assert.equal(seasonFixedYear(SEASONS.b), 1968);
  assert.equal(seasonFixedYear(SEASONS.v), null);
  assert.equal(seasonFixedYear(null), null);
  assert.equal(seasonUsesMissionDates(SEASONS.v), true);
  assert.equal(seasonUsesMissionDates(SEASONS.s1), false);
  assert.equal(seasonIsFlashback(SEASONS.b), true);
  assert.equal(seasonIsFlashback(SEASONS.v), false);
});

test("seasons list in the GC's order; the season in force and a new mission's season", () => {
  assert.deepEqual(
    sortedSeasons({ ...SEASONS, s1: { ...SEASONS.s1, sort: 9 } }).map(season => season.id),
    ["v", "b", "s1"]
  );
  assert.equal(seasonInForce(SEASONS, CAMPAIGN).name, "Season 1");
  assert.equal(seasonInForce(SEASONS, { qualities: [] }), null);
  assert.equal(seasonInForce(SEASONS, { seasonId: "gone" }), null);
  assert.equal(newMissionSeasonId({ prepRecord: { seasonId: "v" }, seasons: SEASONS, campaign: CAMPAIGN }), "v");
  assert.equal(newMissionSeasonId({ prepRecord: { seasonId: "gone" }, seasons: SEASONS, campaign: CAMPAIGN }), "s1");
  assert.equal(newMissionSeasonId({ seasons: SEASONS, campaign: {} }), "s1");
  assert.equal(newMissionSeasonId({ seasons: {}, campaign: {} }), null);
});

test("a world with no season gets Season 1 from the qualities in force", () => {
  const made = ensureFirstSeason({ seasons: {}, campaign: { qualities: ["historical", "gritty"] } }, { id: "s1" });
  assert.deepEqual(made.seasons.s1, {
    name: "Season 1",
    qualities: ["historical", "gritty"],
    historicalYear: EACH_MISSION_DATE,
    playedAsFlashback: false,
    introMapId: null,
    notes: "",
    sort: 1
  });
  assert.deepEqual(made.campaign, { qualities: ["historical", "gritty"], seasonId: "s1" });
  assert.equal(ensureFirstSeason({ seasons: {}, campaign: {} }, { id: "s1" }).seasons.s1.historicalYear, null);
  // Seasons but none in force: the first takes over and the qualities in force stay.
  assert.deepEqual(ensureFirstSeason({ seasons: SEASONS, campaign: { qualities: ["bleak"] } }, { id: "x" }), {
    campaign: { qualities: ["bleak"], seasonId: "s1" }
  });
  assert.deepEqual(ensureFirstSeason({ seasons: SEASONS, campaign: CAMPAIGN }, { id: "x" }), {});
});

test("creating and editing a season", () => {
  const made = createSeason(
    { seasons: SEASONS },
    { id: "n", season: { name: "Cairo", qualities: ["historical"], historicalYear: 1957 } }
  );
  assert.equal(made.seasons.n.sort, 4);
  assert.equal(made.seasons.n.historicalYear, 1957);
  assert.equal(made.seasons.s1, SEASONS.s1);
  assert.throws(() => createSeason({ seasons: SEASONS }, { id: "s1", season: { name: "Again" } }), Refusal);
  assert.throws(() => createSeason({ seasons: SEASONS }, { id: "n", season: { name: " " } }), /name/);
  assert.throws(
    () => createSeason({ seasons: SEASONS }, { id: "n", season: { name: "X", qualities: ["nope"] } }),
    Refusal
  );
  assert.throws(
    () => createSeason({ seasons: SEASONS }, { id: "n", season: { name: "X", qualities: ["faction", "freelance"] } }),
    Refusal
  );
  assert.throws(
    () =>
      createSeason(
        { seasons: SEASONS },
        { id: "n", season: { name: "X", qualities: ["historical"], historicalYear: "soon" } }
      ),
    /whole year/
  );

  // A season not in force: the qualities in force stay.
  const other = updateSeason({ seasons: SEASONS, campaign: CAMPAIGN }, { id: "v", changes: { historicalYear: 1962 } });
  assert.equal(other.seasons.v.historicalYear, 1962);
  assert.equal(other.campaign, undefined);
  // The season in force: the qualities in force follow, with an undo.
  const live = updateSeason(
    { seasons: SEASONS, campaign: CAMPAIGN },
    { id: "s1", changes: { qualities: ["gritty", "bleak"] } }
  );
  assert.deepEqual(live.campaign, { qualities: ["gritty", "bleak"], seasonId: "s1" });
  assert.deepEqual(live.undo, { seasonId: "s1", qualities: ["gritty"], season: SEASONS.s1 });
  // A rename of the season in force writes only the season.
  assert.equal(
    updateSeason({ seasons: SEASONS, campaign: CAMPAIGN }, { id: "s1", changes: { name: "Pilot" } }).campaign,
    undefined
  );
  assert.throws(() => updateSeason({ seasons: SEASONS, campaign: CAMPAIGN }, { id: "gone", changes: {} }), Refusal);
});

test("undoing an edit to the season in force puts the season and the qualities in force back together", () => {
  const current = { seasons: SEASONS, campaign: { qualities: ["historical"], seasonId: "b" } },
    edited = updateSeason(current, { id: "b", changes: { qualities: [] } });
  assert.equal(edited.seasons.b.historicalYear, null);
  assert.deepEqual(edited.campaign.qualities, []);
  const undone = restoreSeasonInForce({ seasons: edited.seasons, campaign: edited.campaign }, edited.undo);
  assert.deepEqual(undone.campaign, current.campaign);
  assert.deepEqual(undone.seasons.b, SEASONS.b);
  assert.equal(seasonFixedYear(undone.seasons.b), 1968);
  // A later rename no longer brings the undone change back.
  const renamed = updateSeason(
    { seasons: undone.seasons, campaign: undone.campaign },
    { id: "b", changes: { name: "Berlin" } }
  );
  assert.equal(renamed.campaign, undefined);
});

test("ids match stored seasons only, and loose input is tidied", () => {
  assert.equal(seasonInForce(SEASONS, { seasonId: "constructor" }), null);
  // A stored value that is not a season record is no season; stored qualities that are no list read as none.
  assert.equal(seasonInForce({ bad: "text", worse: [1] }, { seasonId: "bad" }), null);
  assert.equal(seasonInForce({ bad: "text", worse: [1] }, { seasonId: "worse" }), null);
  assert.deepEqual(
    restoreSeasonInForce({ seasons: SEASONS, campaign: CAMPAIGN }, { seasonId: null, qualities: "x" }).campaign
      .qualities,
    []
  );
  assert.equal(
    newMissionSeasonId({ prepRecord: { seasonId: "toString" }, seasons: SEASONS, campaign: CAMPAIGN }),
    "s1"
  );
  assert.throws(() => setSeason({ seasons: SEASONS, campaign: CAMPAIGN }, { id: "constructor" }), Refusal);
  assert.equal(
    createSeason({ seasons: SEASONS }, { id: "constructor", season: { name: "X" } }).seasons.constructor.name,
    "X"
  );
  const blank = createSeason(
    { seasons: SEASONS },
    { id: "n", season: { name: "X", qualities: ["historical"], historicalYear: "  " } }
  );
  assert.equal(blank.seasons.n.historicalYear, EACH_MISSION_DATE);
  assert.deepEqual(
    moveSeasonMissions({ seasons: SEASONS, missions: [{ id: "m", seasonId: undefined }] }, { to: "b" }),
    {}
  );
  // A season whose id is a built-in property name counts and deletes like any other.
  const odd = { ...SEASONS, constructor: { name: "Odd", qualities: [], sort: 9 } };
  assert.equal(seasonMissionCounts([{ id: "m", seasonId: "constructor" }]).constructor, 1);
  assert.deepEqual(
    Object.keys(deleteSeason({ seasons: odd, campaign: CAMPAIGN, missions: [] }, { id: "constructor" }).seasons),
    ["s1", "v", "b"]
  );
});

test("a season is deleted only when no mission uses it and it is not in force", () => {
  const missions = [
    { id: "m1", seasonId: "v" },
    { id: "m2", seasonId: "v" },
    { id: "m3", seasonId: "s1" }
  ];
  const current = { seasons: SEASONS, campaign: CAMPAIGN, missions };
  assert.throws(() => deleteSeason(current, { id: "s1" }), /season in force/);
  assert.throws(() => deleteSeason(current, { id: "v" }), /has 2 missions\. Move them to another season first/);
  const gone = deleteSeason(current, { id: "b" });
  assert.deepEqual(Object.keys(gone.seasons), ["s1", "v"]);
  assert.deepEqual(gone.undo, { id: "b", season: SEASONS.b });
  assert.throws(
    () => deleteSeason({ seasons: { b: SEASONS.b }, campaign: {}, missions: [] }, { id: "b" }),
    /at least one/
  );

  const moved = moveSeasonMissions(current, { from: "v", to: "b" });
  assert.deepEqual(moved.missions, { m1: { seasonId: "b" }, m2: { seasonId: "b" } });
  assert.deepEqual(moved.undo.missions, { m1: { seasonId: "v" }, m2: { seasonId: "v" } });
  assert.deepEqual(moveSeasonMissions(current, { from: "b", to: "v" }), {});
  assert.throws(() => moveSeasonMissions(current, { from: "v", to: "gone" }), Refusal);
});

test("switching the season in force copies its qualities and keeps an undo", () => {
  const current = { seasons: SEASONS, campaign: { ...CAMPAIGN, other: true } },
    changes = setSeason(current, { id: "v" });
  assert.deepEqual(changes.campaign, { qualities: ["historical", "fast-feats"], seasonId: "v", other: true });
  assert.deepEqual(changes.undo, { seasonId: "s1", qualities: ["gritty"] });
  assert.deepEqual(setSeason(current, { id: "s1" }), {});
  assert.throws(() => setSeason(current, { id: "gone" }), Refusal);
  assert.deepEqual(
    restoreSeasonInForce({ seasons: SEASONS, campaign: changes.campaign }, changes.undo).campaign,
    current.campaign
  );
  // The earlier season was edited since: it returns with the qualities it has now.
  const edited = { ...SEASONS, s1: { ...SEASONS.s1, qualities: ["bleak"] } };
  assert.deepEqual(
    restoreSeasonInForce({ seasons: edited, campaign: changes.campaign }, changes.undo).campaign.qualities,
    ["bleak"]
  );
  // It was deleted since: refused, so no season id is left pointing at nothing.
  const rest = { v: SEASONS.v, b: SEASONS.b };
  assert.throws(() => restoreSeasonInForce({ seasons: rest, campaign: changes.campaign }, changes.undo), Refusal);
  assert.throws(
    () => restoreSeasonInForce({ seasons: rest, campaign: changes.campaign }, { ...changes.undo, season: SEASONS.s1 }),
    Refusal
  );
  assert.deepEqual(
    restoreSeasonInForce(
      { seasons: SEASONS, campaign: { seasonId: "v", qualities: [] } },
      { seasonId: null, qualities: ["bleak"] }
    ),
    { campaign: { qualities: ["bleak"] } }
  );
});

test("the switch preview names what is added and removed", () => {
  const preview = seasonSwitchPreview(SEASONS.s1, SEASONS.v);
  assert.equal(preview.title, "Switch the season in force: Season 1 → Vienna 1962-63");
  assert.deepEqual(
    preview.added.map(row => row.id),
    ["historical", "fast-feats"]
  );
  assert.deepEqual(
    preview.removed.map(row => row.id),
    ["gritty"]
  );
  assert.deepEqual(preview.lines, [
    "Adds Historical, Fast Feats.",
    "Removes Gritty.",
    "XP from now uses Vienna 1962-63's qualities.",
    "Starting action dice follow at the next Apply starting-dice adjustments.",
    "The game clock does not move."
  ]);
  assert.equal(seasonSwitchPreview(SEASONS.b, SEASONS.b).lines[0], "The qualities in force stay the same.");
});

test("every operation is a function with the documents it writes", () => {
  for (const [name, op] of Object.entries(SEASON_OPS)) {
    assert.equal(typeof op.apply, "function", name);
    assert.ok(Array.isArray(op.writes) && op.writes.length, name);
  }
});
