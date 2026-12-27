/**
 * The Mission summary page's pure half (design: docs/design/gc-console.md, 4.9 and 6.12): the repairs that leave a
 * journal with exactly one summary, and what the summary says in each state. All names here are invented.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { installFoundry } from "./lib/fake-foundry.mjs";
import { summaryFacts } from "../module/apps/gc/missions/summary-page/context.mjs";
import {
  MISSION_PAGE_ID,
  MISSION_PAGE_NAME,
  MISSION_PAGE_TYPE
} from "../module/apps/gc/missions/summary-page/constants.mjs";
import { missionPageRepairs, repairsEmpty } from "../module/apps/gc/missions/summary-page/repairs.mjs";
import {
  lineText,
  missionDay,
  missionEmbedView,
  missionSpan,
  missionSummaryView,
  pageAudience,
  storyScenesOf
} from "../module/apps/gc/missions/summary-page/view.mjs";

const summary = (extra = {}) => ({
  _id: MISSION_PAGE_ID,
  type: MISSION_PAGE_TYPE,
  name: MISSION_PAGE_NAME,
  sort: 0,
  ownership: { default: 0 },
  ...extra
});
const text = (id, sort, extra = {}) => ({ _id: id, type: "text", name: id, sort, ownership: { default: 0 }, ...extra });
const world = (record, pages) => ({ world: true, record, pages });

/**
 * Carry repairs out on plain pages as Foundry does: deletes, creates, then updates, an update's `ownership` merged
 * key by key into the page's (a key the update does not name is kept).
 */
function apply(journal, repairs) {
  const pages = [...journal.pages.filter(page => !repairs.delete.includes(page._id)), ...repairs.create].map(page => {
    const change = repairs.update.find(entry => entry._id === page._id);
    if (!change) return page;
    return { ...page, ...change, ownership: { ...page.ownership, ...change.ownership } };
  });
  return { ...journal, pages };
}

test("the fixed id is a valid Foundry document id", () => {
  assert.match(MISSION_PAGE_ID, /^[a-zA-Z0-9]{16}$/);
});

test("a healthy mission journal needs no repair", () => {
  assert.ok(repairsEmpty(missionPageRepairs(world({}, [summary(), text("briefing", 100000)]))));
});

test("no repair in a compendium journal or outside the world", () => {
  const pages = [text("briefing", 100000), summary({ _id: "strayStrayStray00" })];
  assert.ok(repairsEmpty(missionPageRepairs({ world: true, inCompendium: true, record: {}, pages })));
  assert.ok(repairsEmpty(missionPageRepairs({ world: false, record: {}, pages })));
  assert.ok(repairsEmpty(missionPageRepairs(null)));
});

test("a missing summary is put back first, with its default name, at NONE", () => {
  const repairs = missionPageRepairs(world({}, [text("briefing", 100000), text("notes", 200000)]));
  assert.deepEqual(repairs.delete, []);
  assert.deepEqual(repairs.update, []);
  assert.equal(repairs.create.length, 1);
  const [page] = repairs.create;
  assert.equal(page._id, MISSION_PAGE_ID);
  assert.equal(page.type, MISSION_PAGE_TYPE);
  assert.equal(page.name, "Mission summary");
  assert.deepEqual(page.ownership, { default: 0 });
  assert.ok(page.sort < 100000, "before every other page");
});

test("an older record's summary goes last, after its written page", () => {
  const [page] = missionPageRepairs(world({ legacy: true }, [text("record", 100000)])).create;
  assert.ok(page.sort > 100000);
});

test("a stray summary goes, and the fixed one takes its name and place when missing", () => {
  const stray = summary({ _id: "strayStrayStray00", name: "Paper Moon at a glance", sort: 250000 });
  const repairs = missionPageRepairs(world({}, [text("briefing", 100000), stray]));
  assert.deepEqual(repairs.delete, ["strayStrayStray00"]);
  assert.equal(repairs.create[0].name, "Paper Moon at a glance");
  assert.equal(repairs.create[0].sort, 250000);
  // With the fixed one present the stray just goes.
  const both = missionPageRepairs(world({}, [summary({ name: "Kept name" }), stray]));
  assert.deepEqual(both, { create: [], update: [], delete: ["strayStrayStray00"] });
});

test("a summary whose ownership changed is set back to NONE, its name and place kept", () => {
  for (const ownership of [{ default: 2 }, { default: -1 }, {}, undefined]) {
    const repairs = missionPageRepairs(world({}, [summary({ ownership, name: "Renamed", sort: 900000 })]));
    assert.deepEqual(repairs, {
      create: [],
      update: [{ _id: MISSION_PAGE_ID, ownership: { default: 0 } }],
      delete: []
    });
  }
  assert.ok(repairsEmpty(missionPageRepairs(world({}, [summary({ ownership: { default: 0, mara: 0 } })]))));
});

test("a player's own key on the summary is named and set to NONE, since an update merges ownership", () => {
  const journal = world({}, [summary({ ownership: { default: 0, mara: 2, joss: -1, ana: 0 } })]);
  const repairs = missionPageRepairs(journal);
  assert.deepEqual(repairs.update, [{ _id: MISSION_PAGE_ID, ownership: { default: 0, mara: 0, joss: 0 } }]);
  const after = apply(journal, repairs);
  assert.deepEqual(after.pages[0].ownership, { default: 0, mara: 0, joss: 0, ana: 0 });
  assert.ok(repairsEmpty(missionPageRepairs(after)), "the repair converges under a merging update");
});

test("a journal with no record keeps no summary", () => {
  const repairs = missionPageRepairs(world(null, [summary(), text("notes", 100000)]));
  assert.deepEqual(repairs, { create: [], update: [], delete: [MISSION_PAGE_ID] });
});

test("repairs are idempotent, and two leads leave one summary", () => {
  const cases = [
    world({}, []),
    world({}, [text("briefing", 100000), summary({ _id: "strayStrayStray00" }), summary({ _id: "strayStrayStray01" })]),
    world({}, [summary({ ownership: { default: 3, mara: 2 } }), summary({ _id: "strayStrayStray00" })]),
    world(null, [summary(), summary({ _id: "strayStrayStray00" })]),
    world({}, [text(MISSION_PAGE_ID, 0)])
  ];
  for (const journal of cases) {
    const first = missionPageRepairs(journal),
      after = apply(journal, first);
    assert.ok(repairsEmpty(missionPageRepairs(after)), "a second run finds nothing");
    const summaries = after.pages.filter(page => page.type === MISSION_PAGE_TYPE);
    assert.equal(summaries.length, journal.record ? 1 : 0);
    // A second lead working from the same stale pages asks for the same page under the same id, which the
    // server refuses: there is never a second id to make.
    assert.deepEqual(
      missionPageRepairs(journal).create.map(page => page._id),
      first.create.map(page => page._id)
    );
    for (const page of first.create) assert.equal(page._id, MISSION_PAGE_ID);
  }
});

// ---------------------------------------------------------------------------------------------------------------

const paperMoon = (extra = {}) => ({
  schema: 7,
  state: "planned",
  code: "PM",
  name: "Paper Moon",
  caliber: 2,
  date: { year: 1962, month: 10, day: null, hour: null },
  team: ["kestrel", "gannet", "tinker"],
  objectives: [
    { id: "o1", name: "Photograph the cipher book", grade: 3, critical: true },
    { id: "o2", name: "Leave no trace", grade: 2, secondary: true }
  ],
  antagonists: [
    { id: "a1", name: "Dr. Anselm Kray", uuid: "Actor.kray", full: true },
    { id: "a2", name: "Embassy guard", xp: 40 },
    { id: "a3", name: "Night porter", xp: 20 }
  ],
  security: [{ id: "s1", name: "Alarm grid", xp: 200 }],
  otherComplications: [{ id: "c1", name: "Flooded cellar", xp: 100 }],
  qualities: [{ id: "bleak" }, { id: "unscripted", scripted: false }],
  timeLimit: true,
  storyScenes: {
    k0: {
      sort: 0,
      kind: "intel",
      maps: ["office"],
      notesPageId: "briefing",
      handouts: ["JournalEntry.j1.JournalEntryPage.photo"]
    },
    k1: {
      sort: 1,
      kind: "standard",
      title: "Embassy reception",
      maps: [],
      objectives: [],
      antagonists: [{ key: "a2" }]
    },
    k2: {
      sort: 2,
      kind: "dramatic",
      title: "The cipher room",
      maps: ["basement"],
      notesPageId: "cipher",
      objectives: ["o1"],
      antagonists: [{ key: "a1" }, { key: "a2", mayTurnUp: true }],
      complications: ["s1"]
    }
  },
  ...extra
});
const pages = [
  {
    id: "briefing",
    uuid: "JournalEntry.j1.JournalEntryPage.briefing",
    name: "Briefing",
    type: "text",
    ownership: { default: 0 }
  },
  {
    id: "cipher",
    uuid: "JournalEntry.j1.JournalEntryPage.cipher",
    name: "The cipher room",
    type: "text",
    ownership: { default: 0 }
  },
  {
    id: "photo",
    uuid: "JournalEntry.j1.JournalEntryPage.photo",
    name: "Station photo",
    type: "image",
    ownership: { default: 2 }
  },
  {
    id: "dossier",
    uuid: "JournalEntry.j1.JournalEntryPage.dossier",
    name: "Dossier",
    type: "text",
    ownership: { default: 0, mara: 2 }
  },
  { id: MISSION_PAGE_ID, uuid: "x", name: "Mission summary", type: MISSION_PAGE_TYPE, ownership: { default: 0 } }
];
const NAMES = {
  "Actor.kestrel": "Kestrel",
  "Actor.gannet": "Gannet",
  "Actor.tinker": "Tinker",
  "Actor.kray": "Dr. Anselm Kray",
  "Scene.office": "Control's office",
  "Scene.basement": "Embassy basement",
  "JournalEntry.j1.JournalEntryPage.photo": "Station photo"
};
const facts = (extra = {}) => ({
  isGM: true,
  journal: { id: "j1", name: "Paper Moon", pages },
  users: [
    { id: "mara", name: "Mara" },
    { id: "ana", name: "Ana", isGM: true }
  ],
  resolve: uuid => (NAMES[uuid] ? { name: NAMES[uuid] } : null),
  label: (kind, id) => (kind === "quality" && id === "bleak" ? "Bleak" : null),
  season: { name: "Vienna 1962-63" },
  planned: { position: 1, of: 3 },
  threatLevel: 3,
  figures: {
    baseXP: 1375,
    perStoryScene: 344,
    record: 1375,
    objectives: { xp: 375 },
    antagonists: { xp: 600 },
    complications: { count: 2, xp: 400 }
  },
  readinessNotes: 2,
  ...extra
});
const lines = view => [
  `${view.chip} ${view.stateLine}${view.mark ? ` ${view.mark}` : ""}`,
  ...(view.banner ? [lineText(view.banner)] : []),
  lineText(view.status),
  ...view.facts.map(lineText),
  ...(view.outcome ?? []).map(lineText),
  ...(view.plan ? view.plan.scenes.flatMap(scene => [scene.heading, lineText(scene.line)]) : []),
  ...(view.plan ? [view.plan.sums, ...view.plan.loose.map(lineText)] : []),
  ...(view.pages ? [lineText(view.pages)] : [])
];

test("dates: a span, a day with its weekday, and no date", () => {
  const span = (date, endDate) => missionSpan({ date, endDate });
  assert.equal(span({ year: 1962, month: 10 }), "Oct 1962");
  assert.equal(span({ year: 1962, month: 10 }, { year: 1962, month: 11, day: 3 }), "Oct–Nov 1962");
  assert.equal(span({ year: 1962, month: 12 }, { year: 1963, month: 1 }), "Dec 1962–Jan 1963");
  assert.equal(span({ year: 1962, month: 3 }, { year: 1962, month: 3, day: 15 }), "Mar 1962");
  assert.equal(span({ year: 1983 }), "1983");
  assert.equal(span(null), "undated");
  // A mission with its own year, and one in a season played as a flashback, say when they were played.
  assert.equal(missionSpan({ ownYear: 1955, playedAt: { year: 1964, month: 3 } }), "1955 (played Mar 1964)");
  const flashback = { qualities: ["historical"], historicalYear: 1955, playedAsFlashback: true };
  assert.equal(missionSpan({ playedAt: { year: 1964, month: 3 } }, flashback), "1955 (played Mar 1964)");
  assert.equal(missionDay({ year: 1962, month: 3, day: 15 }), "Thu 15 Mar 1962");
  assert.equal(missionDay({ year: 1962, month: 3 }), "Mar 1962");
  assert.equal(missionDay(null), null);
  assert.equal(missionDay({ year: 1962, month: 2, day: 31 }), "Wed 28 Feb 1962", "a day past the month's end");
});

test("story scenes: plan numbers skip the Intel Phase and extra ones", () => {
  const scenes = storyScenesOf({
    storyScenes: {
      b: { sort: 2, kind: "standard", title: "Docks at night" },
      a: { sort: 1, kind: "intel" },
      x: { sort: 3, kind: "standard", title: "Back alley", extra: true },
      c: { sort: 4, kind: "dramatic", title: "Cellar" }
    }
  });
  assert.deepEqual(
    scenes.map(scene => [scene.long, scene.short]),
    [
      ["Intel Phase", "Intel Phase"],
      ["Story scene 1: Docks at night", "Docks at night (1)"],
      ["Extra: Back alley", "Extra: Back alley"],
      ["Story scene 2: Cellar", "Cellar (2)"]
    ]
  );
});

test("who a page is shown to", () => {
  const users = [
    { id: "mara", name: "Mara" },
    { id: "ana", name: "Ana", isGM: true }
  ];
  assert.equal(pageAudience({ default: 0 }, users), "GC only");
  assert.equal(pageAudience({ default: 2 }, users), "shown to players");
  assert.equal(pageAudience({ default: 0, mara: 3, ana: 3 }, users), "shown to Mara");
  assert.equal(pageAudience({ default: 1 }, users), "GC only", "a LIMITED page is hidden too");
  // A key that inherits reads the journal's, for that user first.
  assert.equal(pageAudience({ default: -1 }, users), "GC only");
  assert.equal(pageAudience({ default: -1 }, users, { default: 2 }), "shown to players");
  assert.equal(pageAudience({ default: -1 }, users, { default: 0, mara: 2 }), "shown to Mara");
  assert.equal(pageAudience({ default: 0, mara: -1 }, users, { default: 0, mara: 2 }), "shown to Mara");
  assert.equal(pageAudience({ default: 0 }, users, { default: 2 }), "GC only", "an explicit level ignores the journal");
});

test("a player, and a journal that is no mission, get one line and nothing else", () => {
  assert.deepEqual(missionSummaryView(paperMoon(), facts({ isGM: false })), { only: "This page is for the GC." });
  assert.deepEqual(missionSummaryView(null, facts()), { only: "This journal is not a mission." });
  assert.deepEqual(missionEmbedView(paperMoon(), facts({ isGM: false })), { only: "This page is for the GC." });
});

test("Planned: Prep's words in Prep's order", () => {
  const view = missionSummaryView(paperMoon(), facts());
  assert.deepEqual(lines(view), [
    "PLANNED Paper Moon (PM) · Oct 1962 · Vienna 1962-63",
    "Next to start (1st of 3 planned). Change the plan in the GC Console.",
    "Team: Kestrel, Gannet, Tinker",
    "Readiness: 2 notes",
    "Intel Phase",
    "Map: Control's office. Briefing (GC only). Handouts: Station photo.",
    "Story scene 1: Embassy reception",
    "No map. No objective. Antagonists: Embassy guard.",
    "Story scene 2: The cipher room",
    "Map: Embassy basement. Notes: The cipher room. Objectives: Photograph the cipher book (grade III, critical). " +
      "Antagonists: Dr. Anselm Kray, full special; Embassy guard, may turn up. Complications: Alarm grid (security).",
    "Objectives (2) 375 XP · Antagonists (3) 600 XP · Complications (2) 400 XP.",
    "Objectives not in a story scene: Leave no trace (grade II, secondary).",
    "Antagonists not in a story scene: Night porter.",
    "Complications not in a story scene: Flooded cellar.",
    "Mission-wide: Bleak; Time limit.",
    "Briefing, GC only · The cipher room, GC only · Station photo, shown to players · Dossier, shown to Mara. " +
      "Players never see this summary."
  ]);
  assert.equal(lineText(view.plan.heading), "Story scenes (2) and Intel Phase");
  assert.deepEqual(view.plan.scenes[2].tags, ["dramatic"]);
  assert.deepEqual(
    view.tiles.map(tile => [tile.label, tile.value]),
    [
      ["Caliber", "II"],
      ["Threat Level", "3 for now"],
      ["Base XP", "1,375"],
      ["Per story scene", "344"]
    ]
  );
  assert.deepEqual(view.button, { view: "prep", label: "Open in Prep", name: "Open Paper Moon (PM) in Prep" });
  // Agents and pages are links; maps are plain text.
  assert.deepEqual(view.facts[0][2], { uuid: "Actor.kestrel", text: "Kestrel" });
  assert.equal(view.plan.scenes[0].line[2], "Control's office");
});

test("a later Planned mission, and one with no story scene but the Intel Phase", () => {
  const record = paperMoon({ storyScenes: { k0: { sort: 0, kind: "intel" } } });
  const view = missionSummaryView(record, facts({ planned: { position: 2, of: 3 }, readinessNotes: 0 }));
  assert.equal(lineText(view.status), "2nd of 3 planned. Change the plan in the GC Console.");
  assert.equal(lineText(view.facts[1]), "Readiness: no notes");
  assert.equal(view.plan.empty, "No story scenes yet. Add them in Prep.");
  assert.equal(lineText(view.plan.scenes[0].line), "No map. No briefing page.");
  assert.equal(
    lineText(view.plan.loose[0]),
    "Objectives not in a story scene: Photograph the cipher book (grade III, critical); Leave no trace (grade II, secondary)."
  );
});

const played = (record, ids, extra = {}) => ({
  ...record,
  storyScenes: Object.fromEntries(
    Object.entries(record.storyScenes).map(([id, scene]) => [
      id,
      ids.includes(id) ? { ...scene, played: { order: ids.indexOf(id), rows: {}, ...(extra[id] ?? {}) } } : scene
    ])
  )
});

test("Active and Ended: what is being played, tags, results on loose rows, no Readiness", () => {
  const active = played(paperMoon({ state: "active", threatLevel: 4 }), ["k0", "k1"]);
  let view = missionSummaryView(active, facts({ storySceneId: "k2" }));
  assert.equal(view.chip, "ACTIVE");
  assert.equal(lineText(view.status), "Being played: The cipher room (2), 1 of 2 played. The plan is changed in Prep.");
  assert.deepEqual(view.button, { view: "play", label: "Open Play", name: "Open Paper Moon (PM) in Play" });
  assert.equal(view.tiles[1].value, "4", "a fixed Threat Level is not 'for now'");
  assert.equal(view.facts.length, 1, "no Readiness line once in play");
  assert.deepEqual(
    view.plan.scenes.map(scene => scene.tags),
    [["played"], ["played"], ["dramatic", "now"]]
  );
  assert.equal(
    lineText(view.plan.loose[0]),
    "Objectives not in a story scene: Leave no trace (grade II, secondary, not done)."
  );
  // Row states stay in Play: a listed row carries none here.
  assert.ok(!lineText(view.plan.scenes[1].line).includes("faced"));

  const ended = played(paperMoon({ state: "ended", endDate: { year: 1962, month: 11, day: 3 } }), ["k0", "k1", "k2"]);
  view = missionSummaryView(ended, facts());
  assert.equal(view.stateLine, "Paper Moon (PM) · Oct–Nov 1962 · Vienna 1962-63");
  assert.equal(lineText(view.status), "Ended: wrap-up in progress. 2 of 2 played.");
  assert.equal(view.button.view, "wrapup");
  assert.equal(view.outcome, null);
});

const filedRecord = (extra = {}) => {
  const record = played(
    paperMoon({
      state: "filed",
      endDate: { year: 1962, month: 3, day: 15 },
      date: { year: 1962, month: 3 },
      objectives: [
        { id: "o1", name: "Photograph the cipher book", grade: 3, critical: true, complete: false },
        { id: "o2", name: "Leave no trace", grade: 2, complete: true }
      ],
      infractions: [{ id: "i1", actor: "gannet", name: "seen on camera", currency: "reputation", penalty: 2 }],
      settlementFigures: { baseXP: 1325 },
      settleWaived: { tinker: true },
      standingPaid: { kestrel: { reputation: 2 } },
      // Keyed as the record keys them: the UUID with "|" for each dot.
      names: { "Actor|tinker": "Tinker (level 4)", "Scene|basement": "Embassy basement" },
      ...extra
    }),
    ["k0", "k1"],
    { k1: { rows: { a2: "faced" } } }
  );
  return record;
};
const afterAction = {
  id: "aar",
  uuid: "JournalEntry.j1.JournalEntryPage.aar",
  name: "After-action notes",
  type: "text",
  ownership: { default: 0 },
  afterAction: true,
  empty: true
};

test("Filed, with no rewards to read (a compendium copy): nobody is named as settled or owed", () => {
  const world = facts({ journal: { id: "j1", name: "Paper Moon", pages } });
  delete world.settled;
  const view = missionSummaryView(filedRecord(), world);
  const text = view.outcome.map(lineText).join(" ");
  assert.ok(!/Settled:|To settle:|Won't settle:/.test(text), text);
  assert.ok(text.includes("Standing paid to 1 of 3."), text);
});

test("Filed: the outcome leads, from the record alone", () => {
  const world = facts({
    settled: ["kestrel"],
    journal: { id: "j1", name: "Paper Moon", pages: [...pages, afterAction] }
  });
  const view = missionSummaryView(filedRecord(), world);
  assert.equal(lineText(view.status), "Filed. Changes in Prep do not change XP or standing already paid.");
  assert.deepEqual(view.button, { view: "prep", label: "Open in Prep", name: "Open Paper Moon (PM) in Prep" });
  assert.deepEqual(view.outcome.map(lineText), [
    "1 of 2 played. Ended Thu 15 Mar 1962.",
    "Objectives: 1 of 2 done; 1 critical not done. Dramatic: The cipher room (2) did not come up.",
    "Exposure: Gannet, seen on camera (2 Reputation).",
    "Base XP earned: 1,325, fixed when the mission ended. (1,375 as the mission reads now)",
    "Settled: Kestrel. To settle: Gannet. Won't settle: Tinker. Standing paid to 1 of 3.",
    "After-action notes (empty)"
  ]);
  // Each listed row's result once Filed.
  assert.equal(lineText(view.plan.scenes[1].line), "No map. No objective. Antagonists: Embassy guard, faced.");
});

test("Filed: a bypassed dramatic story scene, equal figures, and an older build's record", () => {
  const record = filedRecord({ settlementFigures: { baseXP: 1375 } });
  record.storyScenes.k2.dramaticBypassed = true;
  let view = missionSummaryView(record, facts());
  assert.ok(lineText(view.outcome[1]).endsWith("Dramatic: The cipher room (2) was bypassed."));
  assert.equal(lineText(view.outcome[3]), "Base XP earned: 1,375, fixed when the mission ended.");
  record.storyScenes.k2.played = { ranDramatic: true, rows: {} };
  view = missionSummaryView(record, facts());
  assert.equal(lineText(view.outcome[1]), "Objectives: 1 of 2 done; 1 critical not done.");
  view = missionSummaryView(filedRecord({ settlementFigures: null }), facts());
  assert.equal(lineText(view.outcome[3]), "Base XP earned: 1,375, as the mission reads now.");
});

test("Filed, after a deleted agent and a season switch: names and base XP stand", () => {
  const gone = uuid => (uuid === "Actor.tinker" || uuid === "Scene.basement" ? null : facts().resolve(uuid));
  const world = facts({
    resolve: gone,
    settled: ["kestrel"],
    season: { name: "Season 2" },
    figures: { ...facts().figures, record: 1100 }
  });
  const view = missionSummaryView(filedRecord(), world);
  assert.equal(lineText(view.facts[0]), "Team: Kestrel, Gannet, Tinker (level 4) (deleted)");
  assert.deepEqual(view.facts[0].at(-1), { muted: "Tinker (level 4) (deleted)" });
  assert.equal(
    lineText(view.outcome[3]),
    "Base XP earned: 1,325, fixed when the mission ended. (1,100 as the mission reads now)"
  );
  // A deleted agent stays under Team and is in no settlement list.
  assert.equal(lineText(view.outcome[4]), "Settled: Kestrel. To settle: Gannet. Standing paid to 1 of 3.");
  assert.ok(lineText(view.plan.scenes[2].line).startsWith("Map: Embassy basement (deleted)."));
});

test("a missing document with no stored name reads in the console's words", () => {
  const view = missionSummaryView(paperMoon(), facts({ resolve: () => null }));
  assert.equal(lineText(view.facts[0]), "Team: agent deleted, agent deleted, agent deleted");
  assert.ok(lineText(view.plan.scenes[0].line).startsWith("Map: map deleted."));
  assert.ok(lineText(view.plan.scenes[0].line).includes("Handouts: page deleted."));
  // An antagonist keeps the name its row recorded.
  assert.ok(lineText(view.plan.scenes[2].line).includes("Dr. Anselm Kray (deleted), full special"));
  const noPage = paperMoon();
  noPage.storyScenes.k2.notesPageId = "gone";
  assert.ok(lineText(missionSummaryView(noPage, facts()).plan.scenes[2].line).includes("Notes: page deleted."));
  // A notes page gone since File keeps the name File stored for it.
  noPage.names = { "JournalEntry|j1|JournalEntryPage|gone": "Cipher room notes" };
  assert.ok(
    lineText(missionSummaryView(noPage, facts()).plan.scenes[2].line).includes("Notes: Cipher room notes (deleted).")
  );
  // A deleted NPC whose row kept no name still reads as something.
  const nameless = paperMoon({ antagonists: [{ id: "a1", uuid: "Actor.gone", full: true }] });
  assert.ok(
    lineText(missionSummaryView(nameless, facts()).plan.scenes[2].line).includes(
      "Antagonists: NPC deleted, full special."
    )
  );
});

test("an antagonist's link keeps the name the GC gave its row", () => {
  const scene = (row, name) => {
    const record = paperMoon({ antagonists: [{ id: "a1", uuid: "Actor.n1", full: true, ...row }] });
    const view = missionSummaryView(record, facts({ resolve: uuid => (uuid === "Actor.n1" ? { name } : null) }));
    return lineText(view.plan.scenes[2].line);
  };
  assert.ok(
    scene({ name: "Captain Orlov", actorName: "Commando" }, "Commando").includes("Antagonists: Captain Orlov,")
  );
  // Renamed since the row was recorded: the new name leads.
  assert.ok(
    scene({ name: "Captain Orlov", actorName: "Commando" }, "Spetsnaz").includes(
      "Antagonists: Spetsnaz (Captain Orlov),"
    )
  );
  // No name on the row: the actor's.
  assert.ok(scene({}, "Commando").includes("Antagonists: Commando,"));
});

test("Filed: a listed row with nothing recorded reads in its start state", () => {
  const record = played({ ...paperMoon(), state: "filed" }, ["k1", "k2"], {
    k1: { rows: {} },
    k2: { rows: { o1: "done" } }
  });
  const scenes = missionSummaryView(record, facts()).plan.scenes.map(scene => lineText(scene.line));
  assert.ok(scenes[1].includes("Embassy guard, not faced"), scenes[1]);
  assert.ok(scenes[2].includes("critical, done)"), scenes[2]);
  assert.ok(scenes[2].includes("Alarm grid (security, counted)"), scenes[2]);
  // A story scene never played states nothing, and a gone actor leaves the row its own name.
  const early = played({ ...paperMoon(), state: "filed", names: { "Actor|kray": "Scientist" } }, ["k1"]);
  const unplayed = lineText(missionSummaryView(early, facts({ resolve: () => null })).plan.scenes[2].line);
  assert.ok(unplayed.includes("Dr. Anselm Kray (deleted), full special;"), unplayed);
  assert.ok(!/not faced|counted|open/.test(unplayed), unplayed);
});

test("a record that lost its Caliber, grade or fixed Threat Level says so", () => {
  let view = missionSummaryView(
    paperMoon({ caliber: 0, objectives: [{ id: "o1", name: "Tail the courier" }] }),
    facts()
  );
  assert.equal(view.tiles[0].value, "not set");
  assert.ok(lineText(view.plan.scenes[2].line).includes("Tail the courier (grade not set)"));
  assert.ok(lineText(missionEmbedView(paperMoon({ caliber: 0 }), facts()).lines[1]).includes("Caliber not set"));
  // Only a Planned mission has a level "for now": a started one never borrows today's team.
  for (const state of ["active", "ended", "filed"]) {
    view = missionSummaryView(paperMoon({ state }), facts());
    assert.equal(view.tiles[1].value, "not set", state);
    view = missionSummaryView(paperMoon({ state, threatOverride: 7 }), facts());
    assert.equal(view.tiles[1].value, "7", state);
  }
  assert.equal(missionSummaryView(paperMoon({ threatOverride: 7 }), facts()).tiles[1].value, "7 for now");
});

test("an older record and a damaged one", () => {
  const legacy = { state: "filed", legacy: true, name: "Glass Harbor", team: ["kestrel"], date: null };
  const world = facts({
    journal: { id: "j2", name: "Glass Harbor", pages: [] },
    season: { name: "Season 1" },
    legacyPage: { uuid: "JournalEntry.j2.JournalEntryPage.rec", name: "Glass Harbor" }
  });
  let view = missionSummaryView(legacy, world);
  assert.deepEqual(lines(view), [
    "FILED Glass Harbor · undated · Season 1 (older record)",
    "Name and team only. Its written record: Glass Harbor.",
    "Team: Kestrel"
  ]);
  assert.equal(view.plan, null);
  assert.equal(view.button.view, "prep");
  view = missionSummaryView(legacy, { ...world, legacyPage: null });
  assert.equal(lineText(view.status), "Name and team only. No written record.");

  view = missionSummaryView(
    { state: "planned", damaged: true, code: "QO", date: { year: 1983 } },
    {
      isGM: true,
      journal: { name: "Quiet Orchard", pages: [] },
      season: { name: "Season 1" }
    }
  );
  assert.equal(`${view.chip} ${view.stateLine} ${view.mark}`, "PLANNED Quiet Orchard (QO) · 1983 · Season 1 (damaged)");
  assert.equal(
    lineText(view.status),
    "This mission has missing parts; Prep can fill them in. What can be read follows."
  );
  assert.equal(lineText(view.facts[0]), "No team yet.");
  assert.equal(view.plan.empty, "No story scenes yet. Add them in Prep.");
  assert.equal(lineText(view.pages), "No other page. Players never see this summary.");
});

test("banners: at most one, the first that applies; none of them a button", () => {
  const copy = { uuid: "JournalEntry.j9", name: "Paper Moon (PM2)" },
    source = { uuid: "JournalEntry.j0", name: "Cold Lantern (CL)" };
  let view = missionSummaryView(
    paperMoon(),
    facts({ copy, source, journal: { name: "Paper Moon", deleted: true, pages } })
  );
  assert.equal(lineText(view.banner), "In Deleted missions. Open in Prep to move it back.");
  view = missionSummaryView(paperMoon(), facts({ copy, source }));
  assert.equal(lineText(view.banner), "Planned again as Paper Moon (PM2).");
  assert.deepEqual(view.banner[1], { uuid: "JournalEntry.j9", text: "Paper Moon (PM2)" });
  view = missionSummaryView(paperMoon(), facts({ source }));
  assert.equal(lineText(view.banner), "Copied from Cold Lantern (CL).");
  assert.equal(missionSummaryView(paperMoon(), facts()).banner, null);
});

test("a compendium copy has no button and says how to plan it", () => {
  const view = missionSummaryView(paperMoon(), facts({ journal: { name: "Paper Moon", inCompendium: true, pages } }));
  assert.equal(view.button, null);
  assert.equal(view.note, "A compendium copy. Import this journal to plan it.");
});

test("the embed card: three lines per state", () => {
  const card = (record, world = facts()) => missionEmbedView(record, world).lines.map(lineText);
  assert.deepEqual(card(paperMoon()), [
    "[PLANNED] Paper Moon (PM) · Oct 1962 · Vienna 1962-63",
    "Team: Kestrel, Gannet, Tinker · Caliber II · Threat Level 3 for now",
    "2 story scenes and Intel Phase · 1,375 base XP planned"
  ]);
  const active = played(paperMoon({ state: "active", threatLevel: 3 }), ["k0", "k1"]);
  assert.deepEqual(card(active, facts({ storySceneId: "k2" })).slice(1), [
    "Team: Kestrel, Gannet, Tinker · Caliber II · Threat Level 3",
    "Being played: The cipher room (2), 1 of 2 played."
  ]);
  assert.equal(card(filedRecord()).at(-1), "1 of 2 played · 1 of 2 objectives done · 1,325 base XP");
  assert.equal(missionEmbedView(paperMoon(), facts()).title, "Paper Moon (PM)");
});

test("Mission-wide lists bundle picks with Roman-numeral Caliber and Common Items, and figures reconcile", () => {
  const record = paperMoon({
    bundle: [
      { key: "b1", name: "Cover identity", caliber: 1, count: 3 },
      { key: "b2", name: "Night glasses", caliber: 2, count: 1 }
    ],
    bundleCommonItems: 5
  });
  const view = missionSummaryView(record, facts());
  const wideLine = view.plan.loose.map(lineText).find(line => line.startsWith("Mission-wide:"));
  assert.equal(
    wideLine,
    "Mission-wide: Bleak; Cover identity (Caliber I × 3) (mission bundle); Night glasses (Caliber II) (mission bundle); 5 Common Items (mission bundle); Time limit."
  );

  const singleItemView = missionSummaryView(paperMoon({ bundleCommonItems: 1 }), facts());
  assert.ok(
    singleItemView.plan.loose.map(lineText).some(line => line.includes("1 Common Item (mission bundle)")),
    "singular Common Item"
  );

  const world = installFoundry({ user: { isGM: true }, settings: { mission: {}, seasons: {} } });
  try {
    const journal = {
      id: "j1",
      name: "Paper Moon",
      pack: null,
      ownership: { default: 0 },
      flags: { spycraft2: { mission: record } },
      pages: []
    };
    globalThis.game.journal = [journal];
    globalThis.game.users = [];
    globalThis.game.scenes = [];
    globalThis.game.actors = Object.assign([], { get: () => null });
    const { world: computed } = summaryFacts({ parent: journal });
    const { baseXP, objectives, antagonists, complications } = computed.figures;
    assert.equal(objectives.xp + antagonists.xp + complications.xp, baseXP);
    assert.ok(complications.count >= 5, "includes Mission bundle rows alongside Complications");
  } finally {
    world.restore();
  }
});
