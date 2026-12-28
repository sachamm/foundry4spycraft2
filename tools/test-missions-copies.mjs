/** Mission copies, duplicates and imports (GC Console plan v17, 4.1 and 4.7): the pure rules of copies.mjs. */
import test from "node:test";
import assert from "node:assert/strict";
import { installFoundry } from "./lib/fake-foundry.mjs";
import { RECORD_KEYS, defaultMissionRecord, keyUuid, uuidKey } from "../module/apps/gc/missions/record.mjs";
import {
  AFTER_ACTION_FLAG,
  ROW_RESULT_KEYS,
  SUMMARY_PAGE_ID,
  adventureImportPlan,
  copyLinkUpdates,
  copyPages,
  copyReset,
  copySourceId,
  copyLinksChanges,
  duplicateChanges,
  duplicatePlan,
  exactCopyPlace,
  incomingMission,
  lastOrder,
  placeReturned,
  placeReturnedChanges,
  rewriteOwnLinks,
  uniqueCode
} from "../module/apps/gc/missions/copies.mjs";

// The hooks and the operations' registration need Foundry to load (the write path binds to it as it is imported).
const loading = installFoundry({ user: { isGM: true } });
const { duplicateMission, forgetCopyReservations, registerMissionCopyHooks } =
  await import("../module/apps/gc/missions/copies-world.mjs");
loading.restore();

let serial = 0;
const newId = () => `new${String((serial += 1)).padStart(13, "0")}`;
const id = label => label.padEnd(16, "0").slice(0, 16);
const SOURCE = id("source"),
  BRIEF = id("pageBrief"),
  PHOTO = id("pagePhoto"),
  NOTES = id("pageNotes"),
  AFTER = id("pageAfter"),
  OTHER = id("otherJournal"),
  AGENT = id("agentGannet");
const link = (journal, page) => `JournalEntry.${journal}.JournalEntryPage.${page}`;

/** A mission that was planned, re-dated at Start, played with a marked agent, ended and filed. */
function filedRecord(extra = {}) {
  return {
    ...defaultMissionRecord(),
    name: "Salt Line",
    code: "SL",
    recordId: "rec-salt-line",
    state: "filed",
    order: 2,
    playedOrder: 4,
    seasonId: "s1",
    date: { year: 1964, month: 1, day: null, hour: null },
    plannedDate: { year: 1963, month: 10, day: null, hour: null },
    endDate: { year: 1964, month: 2, day: 3, hour: null },
    ownYear: 1955,
    playedAt: { year: 1964, month: 1 },
    periodKey: "mission-7",
    endAnchors: { [AGENT]: { before: 1, after: 2 } },
    settleWaived: { [AGENT]: true },
    names: { [uuidKey(link(SOURCE, PHOTO))]: "Station photo", [uuidKey(`Actor.${AGENT}`)]: "Gannet" },
    published: true,
    mapsFolderId: id("mapsFolder"),
    caliber: 3,
    threatAdjust: 1,
    threatOverride: 6,
    threatLevel: 6,
    threatBase: 5,
    teamLevels: [4, 5],
    team: [AGENT],
    dramaticOverride: 2,
    qualitiesAtEnd: ["gritty"],
    mirrorOf: 12,
    bundle: [{ id: "kit" }],
    notes: "Plan notes",
    objectives: [{ key: "o1", name: "Find the manifest", grade: "B", complete: true, doneIn: "k2" }],
    antagonists: [{ key: "a1", name: "The broker", mayTurnUp: true, encountered: true, promoted: true, scenes: 2 }],
    security: [{ key: "s1", id: "vault", overcomeIn: "k2" }],
    otherComplications: [{ key: "c1", name: "Storm", xp: 100, overcomeIn: "k1", overcome: true, ignored: true }],
    gearRestrictions: [{ id: "no-guns", ignored: true }],
    exposure: [{ id: "press", ignored: true }],
    timeLimit: { hours: 12, ignored: true },
    qualities: [
      { id: "bloodbath", scripted: true, ignored: true },
      { id: "paid-in-play", scripted: false }
    ],
    scriptedEvents: [
      { id: "ambush", name: "Ambush at the pier" },
      { id: "marked", actor: AGENT, source: "liquidation" }
    ],
    infractions: [{ actor: AGENT, name: "Seen" }],
    scenesPlayed: 2,
    standingPaid: { [AGENT]: true },
    startedAt: 1_700_000_000_000,
    settlementFigures: { baseXP: 400, threatLevel: 6, triumph: false },
    triumphMessageId: "msg1",
    reportPosted: true,
    active: false,
    ended: true,
    storyScenes: {
      k1: {
        sort: 1,
        title: "Intel Phase",
        kind: "intel",
        maps: [],
        objectives: [],
        antagonists: [],
        handouts: [link(SOURCE, BRIEF)],
        notesPageId: NOTES,
        played: { session: 1, at: 5, order: 1, counted: false, ranDramatic: false, rows: {} },
        extra: false
      },
      k2: {
        sort: 2,
        title: "The pier",
        kind: "dramatic",
        maps: [id("scenePier")],
        objectives: ["o1"],
        antagonists: [{ key: "a1", place: "pier", mayTurnUp: true }],
        handouts: [link(SOURCE, PHOTO), link(OTHER, PHOTO), link(OTHER, SUMMARY_PAGE_ID)],
        notesPageId: NOTES,
        played: { session: 2, at: 9, order: 2, counted: true, ranDramatic: true, rows: { o1: "done", a1: "faced" } },
        dramaticBypassed: true,
        extra: false
      }
    },
    ...extra
  };
}

function journal(record, { _id = SOURCE, name = record.name, stats } = {}) {
  const page = (pageId, pageName, content, flags) => ({
    _id: pageId,
    name: pageName,
    type: "text",
    text: { content },
    ownership: { default: 2, user1: 3 },
    ...(flags ? { flags } : {})
  });
  return {
    _id,
    name,
    ownership: { default: 2, user1: 3 },
    flags: { spycraft2: { mission: record, missionSource: { kind: "draft", key: "d1" } }, other: { kept: true } },
    ...(stats ? { _stats: stats } : {}),
    pages: [
      { _id: SUMMARY_PAGE_ID, name: "Mission summary", type: "mission", ownership: { default: 0 } },
      page(BRIEF, "Briefing", `<p>See @UUID[${link(SOURCE, PHOTO)}]{the photo}.</p>`),
      page(PHOTO, "Station photo", "<p>Photo.</p>"),
      page(NOTES, "Scene notes", `<p>@UUID[${link(SOURCE, BRIEF)}] and @UUID[${link(OTHER, PHOTO)}]</p>`),
      page(AFTER, "After-action notes", "<p>What happened.</p>", { spycraft2: { [AFTER_ACTION_FLAG]: true } })
    ]
  };
}

const worldOf = (...entries) => ({
  newId,
  missions: entries.map(entry => ({
    id: entry._id,
    pageIds: entry.pages.map(page => page._id).filter(pageId => pageId !== SUMMARY_PAGE_ID),
    record: entry.flags.spycraft2.mission
  }))
});

/** Every own link of a journal (handouts, names keys, page text) points at a page the journal holds. */
function assertLinksResolve(entry, { foreign = [] } = {}) {
  const pages = new Set(entry.pages.map(page => page._id)),
    record = entry.flags.spycraft2.mission,
    texts = [
      ...Object.values(record.storyScenes).flatMap(scene => scene.handouts),
      ...Object.keys(record.names ?? {}).map(keyUuid),
      ...entry.pages.map(page => page.text?.content ?? "")
    ];
  let seen = 0;
  for (const text of texts)
    for (const [, journalId, pageId] of text.matchAll(/JournalEntry\.(\w{16})\.JournalEntryPage\.(\w{16})/g)) {
      if (foreign.includes(journalId)) continue;
      seen += 1;
      assert.equal(journalId, entry._id, `${text} names another journal`);
      assert.ok(pages.has(pageId), `${text} names a page the copy lacks`);
    }
  for (const scene of Object.values(record.storyScenes))
    if (scene.notesPageId) assert.ok(pages.has(scene.notesPageId), "a notes page id is in the copy");
  return seen;
}

/** Apply `copyLinkUpdates` the way the lead does, on plain data. */
function applyLinks(entry, toId, opts) {
  const links = copyLinkUpdates(entry, toId, opts);
  if (links.record) entry.flags.spycraft2.mission = links.record;
  for (const change of links.pages)
    entry.pages.find(page => page._id === change._id).text.content = change["text.content"];
  return entry;
}

test("every MissionRecord key is classed plan or result", () => {
  const classed = new Set(Object.keys(RECORD_KEYS));
  for (const key of Object.keys(defaultMissionRecord()))
    assert.ok(classed.has(key), `${key} is not classed in RECORD_KEYS, so copyReset would silently drop it`);
  for (const [key, kind] of Object.entries(RECORD_KEYS))
    assert.ok(kind === "plan" || kind === "result", `${key} is classed "${kind}"`);
});

test("copyReset keeps the plan and rebuilds every result from the defaults", () => {
  const source = filedRecord(),
    before = structuredClone(source),
    copy = copyReset(source, { codes: ["SL"], order: 9, copiedFrom: SOURCE, recordId: "rec-new" }),
    defaults = defaultMissionRecord();
  assert.deepEqual(source, before, "the source is not changed");
  // Plan fields.
  for (const key of ["name", "seasonId", "ownYear", "published", "caliber", "threatAdjust", "threatOverride", "team"])
    assert.deepEqual(copy[key], source[key], key);
  for (const key of ["dramaticOverride", "bundle", "notes", "date"]) assert.deepEqual(copy[key], source[key], key);
  // Every result key is the default's, save the ones a copy sets itself.
  const set = new Set(["state", "order", "copiedFrom", "recordId", "mapsFolderId", "keepFolder", "plannedDate"]);
  for (const [key, kind] of Object.entries(RECORD_KEYS))
    if (kind === "result" && !set.has(key)) assert.deepEqual(copy[key], defaults[key], `${key} is a result`);
  assert.equal(copy.state, "planned");
  assert.equal(copy.active, false);
  assert.equal(copy.ended, false);
  assert.equal(copy.order, 9);
  assert.equal(copy.code, "SL2");
  assert.equal(copy.copiedFrom, SOURCE);
  assert.equal(copy.recordId, "rec-new");
  assert.equal(copy.plannedDate, null);
  assert.equal(copy.mapsFolderId, null);
  // Results nested in plan keys.
  for (const scene of Object.values(copy.storyScenes)) {
    assert.equal(scene.played, null);
    assert.equal(scene.dramaticBypassed, false);
  }
  assert.deepEqual(copy.storyScenes.k2.antagonists, source.storyScenes.k2.antagonists);
  for (const list of [copy.objectives, copy.antagonists, copy.security, copy.otherComplications])
    for (const row of list) for (const key of ROW_RESULT_KEYS) assert.ok(!(key in row), `${key} left on a row`);
  // A complication ignored in play (half XP, pp.435-439) is whole again in a copy.
  assert.deepEqual(copy.otherComplications, [{ key: "c1", name: "Storm", xp: 100 }]);
  assert.deepEqual(copy.gearRestrictions, [{ id: "no-guns" }]);
  assert.deepEqual(copy.exposure, [{ id: "press" }]);
  assert.deepEqual(copy.timeLimit, { hours: 12 });
  assert.equal(copyReset({ ...source, timeLimit: false }).timeLimit, false);
  assert.equal(copy.antagonists[0].mayTurnUp, true);
  assert.equal(copy.antagonists[0].scenes, 2);
  assert.deepEqual(copy.qualities, [{ id: "bloodbath", scripted: true }]);
  assert.deepEqual(copy.scriptedEvents, [{ id: "ambush", name: "Ambush at the pier" }]);
});

test("a mission filed with a marked agent leaves no liquidation event in its copy", () => {
  const copy = copyReset(filedRecord());
  assert.ok(!copy.scriptedEvents.some(entry => entry.source === "liquidation"));
  assert.ok(!JSON.stringify(copy).includes("liquidation"));
});

test("copyReset drops a key nobody classed, and keeps the maps folder only when told", () => {
  const copy = copyReset({ ...filedRecord(), surprise: "left by a later build", schema: 3 });
  assert.ok(!("surprise" in copy));
  assert.equal(copy.schema, defaultMissionRecord().schema, "a copy has this build's schema");
  assert.equal(copyReset(filedRecord(), { keepFolder: true }).mapsFolderId, id("mapsFolder"));
  const marked = copyReset(filedRecord({ keepFolder: true }));
  assert.equal(marked.mapsFolderId, id("mapsFolder"));
  assert.equal(marked.keepFolder, false);
  assert.equal(copyReset(filedRecord(), { recordId: null }).recordId, null, "never its source's record id");
});

test("a legacy record copies its name and team only", () => {
  const copy = copyReset(filedRecord({ legacy: true }), { order: 3 }),
    plain = { ...defaultMissionRecord(), name: "Salt Line", team: [AGENT], order: 3 };
  assert.deepEqual(copy, plain);
  assert.deepEqual(copyPages(journal(filedRecord()).pages, { legacy: true }), []);
});

test("uniqueCode and lastOrder", () => {
  assert.equal(uniqueCode("SL", []), "SL");
  assert.equal(uniqueCode("SL", ["SL"]), "SL2");
  assert.equal(uniqueCode("SL2", ["SL", "SL2"]), "SL3");
  assert.equal(uniqueCode("SL", ["SL", "SL2", "SL3"]), "SL4");
  assert.equal(uniqueCode("", ["", "SL"]), "");
  assert.equal(lastOrder([{ order: 2 }, { order: 7 }, {}]), 8);
  assert.equal(lastOrder([]), 1);
});

test("a Filed own-year source: Run it again now, and Exact copy", () => {
  const source = journal(filedRecord()),
    planned = [1, 3, 4].map(order =>
      journal(
        { ...defaultMissionRecord(), name: `P${order}`, order, code: `P${order}` },
        { _id: id(`planned${order}`) }
      )
    ),
    world = { ...worldOf(source, ...planned), seasonId: "s2", lastTeam: ["a", "b"] };

  const again = duplicatePlan({ id: SOURCE, entry: source }, world, { mode: "runAgain" }),
    record = again.data.flags.spycraft2.mission;
  assert.equal(record.seasonId, "s2", "the season in force");
  assert.equal(record.date, null, "undated");
  assert.equal(record.ownYear, null, "no own year");
  assert.deepEqual(record.team, ["a", "b"], "the last mission's team");
  assert.equal(record.order, 5, "goes last");
  assert.deepEqual(again.shifts, []);
  assert.match(again.toast, /^Salt Line \(SL2\): planned again, 4th planned$/);

  const exact = duplicatePlan({ id: SOURCE, entry: source }, world, { mode: "exact" }),
    kept = exact.data.flags.spycraft2.mission;
  assert.equal(kept.seasonId, "s1");
  assert.equal(kept.ownYear, 1955);
  assert.deepEqual(kept.team, [AGENT]);
  assert.deepEqual(kept.date, { year: 1963, month: 10, day: null, hour: null }, "a re-dated source: its planned date");
  assert.equal(kept.plannedDate, null);
  assert.equal(kept.order, 3, "its source's place: before the first Planned mission with a higher order");
  assert.deepEqual(exact.shifts, [
    { id: id("planned3"), order: 4 },
    { id: id("planned4"), order: 5 }
  ]);
  assert.equal(exact.toast, "Salt Line (SL2): exact copy, 2nd planned");
  assert.deepEqual(exact.options, { keepId: true, keepEmbeddedIds: true, spycraft2: { keepRecord: true } });

  const never = filedRecord({ plannedDate: null }),
    plain = duplicatePlan({ id: SOURCE, entry: journal(never) }, world, { mode: "exact" });
  assert.deepEqual(plain.data.flags.spycraft2.mission.date, never.date, "never re-dated: its date");
});

test("exactCopyPlace moves only as many as it must", () => {
  assert.deepEqual(exactCopyPlace(2, []), { order: 1, place: 1, shifts: [] });
  assert.deepEqual(exactCopyPlace(9, [{ id: "a", order: 1 }]), { order: 2, place: 2, shifts: [] });
  assert.deepEqual(
    exactCopyPlace(2, [
      { id: "a", order: 1 },
      { id: "b", order: 5 },
      { id: "c", order: 6 },
      { id: "d", order: 9 }
    ]),
    {
      order: 5,
      place: 2,
      shifts: [
        { id: "b", order: 6 },
        { id: "c", order: 7 }
      ]
    }
  );
});

test("console Duplicate: one create, pages kept by id, nothing shown, every own link inside the copy", () => {
  const source = journal(filedRecord({ state: "planned", playedOrder: null })),
    plan = duplicatePlan({ id: SOURCE, entry: source }, worldOf(source)),
    copy = plan.data;
  assert.notEqual(copy._id, SOURCE);
  assert.equal(copy.flags.spycraft2.mission.copiedFrom, SOURCE);
  assert.deepEqual(copy.flags.other, { kept: true });
  assert.ok(!("missionSource" in copy.flags.spycraft2), "the migration's mark stays with the journal it made");
  assert.deepEqual(
    copy.pages.map(page => page._id),
    [SUMMARY_PAGE_ID, BRIEF, PHOTO, NOTES],
    "its source's pages with their ids, without the After-action notes"
  );
  assert.deepEqual(copy.ownership, { default: 0, user1: 0 });
  for (const page of copy.pages) for (const level of Object.values(page.ownership)) assert.equal(level, 0);
  assert.ok(assertLinksResolve(copy, { foreign: [OTHER] }) >= 4);
  assert.deepEqual(copy.flags.spycraft2.mission.storyScenes.k2.handouts.slice(1), [
    link(OTHER, PHOTO),
    link(OTHER, SUMMARY_PAGE_ID)
  ]);
  assert.match(plan.toast, /^Salt Line \(SL2\): copy, 2nd planned$/);
  assert.equal(source.flags.spycraft2.mission.state, "planned", "the source is untouched");
  // A record on its way in (no journal yet) is counted for codes and order, and never asked to move.
  const filedSource = journal(filedRecord()),
    pending = { id: null, pageIds: [], record: { ...defaultMissionRecord(), order: 7, code: "X" } },
    crowded = duplicatePlan(
      { id: SOURCE, entry: filedSource },
      { newId, missions: [...worldOf(filedSource).missions, pending] },
      { mode: "exact" }
    );
  assert.ok(crowded.shifts.every(shift => shift.id));
  // The mission in play is copied from the authority's record, not its journal mirror.
  const live = duplicatePlan(
    { id: SOURCE, entry: source, record: { ...filedRecord(), state: "active", caliber: 5 } },
    worldOf(source)
  );
  assert.equal(live.data.flags.spycraft2.mission.caliber, 5);
  assert.equal(live.data.flags.spycraft2.mission.state, "planned");
});

test("a Foundry Duplicate is a copy, and the lead points its links at it", () => {
  const source = journal(filedRecord()),
    data = {
      ...structuredClone(source),
      name: "Salt Line (Copy)",
      _stats: { duplicateSource: `JournalEntry.${SOURCE}` }
    };
  delete data._id;
  const incoming = incomingMission(data, {}, worldOf(source));
  assert.equal(incoming.kind, "copy");
  assert.equal(incoming.sourceId, SOURCE);
  assert.equal(incoming.record.state, "planned");
  assert.equal(incoming.record.name, "Salt Line (Copy)");
  assert.equal(incoming.record.code, "SL2");
  assert.equal(incoming.record.order, 3);
  assert.equal(incoming.record.copiedFrom, SOURCE);
  assert.notEqual(incoming.record.recordId, "rec-salt-line");
  assert.ok(!incoming.pages.some(page => page._id === AFTER));
  // The lead, once the copy has its id.
  const COPY = id("theCopy"),
    made = { ...data, _id: COPY, pages: incoming.pages, flags: { spycraft2: { mission: incoming.record } } };
  applyLinks(made, COPY, { fromId: SOURCE, known: () => true });
  assert.ok(assertLinksResolve(made, { foreign: [OTHER] }) >= 4);

  // No duplicateSource in the hook: the world mission sharing the copy's ordinary page ids.
  delete data._stats;
  assert.equal(copySourceId(data, worldOf(source)), SOURCE);
  // A mission and its copy share page ids: the source is the one the arriving journal's links name.
  const B = id("copyB"),
    second = applyLinks({ ...structuredClone(source), _id: B }, B, { fromId: SOURCE }),
    fromB = { ...structuredClone(second), _id: undefined };
  assert.equal(copySourceId(fromB, worldOf(source, second)), B);
  assert.equal(copySourceId(fromB, worldOf(second, source)), B);
  assert.equal(copySourceId(data, worldOf(second, source)), SOURCE);
  // The shared Mission summary id alone names no source.
  const bare = { pages: [{ _id: SUMMARY_PAGE_ID }] };
  assert.equal(copySourceId(bare, worldOf(source)), null);
});

test("who keeps a record: New mission and the like, and a create into a pack", () => {
  const source = journal(filedRecord());
  assert.equal(incomingMission(source, { spycraft2: { keepRecord: true } }, worldOf()).kind, "keep");
  assert.equal(incomingMission(source, { pack: "world.archive" }, worldOf()).kind, "keep");
  assert.equal(incomingMission({ ...source, pack: "world.archive" }, {}, worldOf()).kind, "keep");
  assert.equal(incomingMission({ name: "Plain journal", pages: [] }, {}, worldOf()).kind, "none");
});

test("a Filed record back from a pack, twice: Filed, then a Planned copy", () => {
  const archived = journal(filedRecord()),
    others = [1, 2, 3, 4, 5].map(n =>
      journal(
        {
          ...defaultMissionRecord(),
          state: "filed",
          name: `F${n}`,
          recordId: `rec-${n}`,
          playedOrder: n,
          date: { year: 1960 + n, month: 1, day: null, hour: null }
        },
        { _id: id(`filed${n}`) }
      )
    );
  // First: nobody holds its record id. Its played order (4) is taken, so it is placed by its date (Jan 1964).
  const first = incomingMission(structuredClone(archived), { fromCompendium: true }, worldOf(...others));
  assert.equal(first.kind, "returned");
  assert.equal(first.record.state, "filed");
  assert.equal(first.record.recordId, "rec-salt-line");
  assert.equal(first.record.playedOrder, 5, "after F4 (Jan 1964), before F5 (1965)");
  assert.deepEqual(first.shifts, [{ id: id("filed5"), playedOrder: 6 }]);
  assert.deepEqual(first.record.settlementFigures, archived.flags.spycraft2.mission.settlementFigures);

  // A free played order is kept.
  const free = incomingMission(structuredClone(archived), { fromCompendium: true }, worldOf(others[0], others[1]));
  assert.equal(free.record.playedOrder, 4);
  assert.deepEqual(free.shifts, []);

  // Second: the world now holds that record id, so the import is a Planned copy.
  const back = { ...structuredClone(archived), _id: id("returned"), flags: { spycraft2: { mission: first.record } } },
    second = incomingMission(structuredClone(archived), { fromCompendium: true }, worldOf(...others, back));
  assert.equal(second.kind, "copy");
  assert.equal(second.record.state, "planned");
  assert.equal(second.record.playedOrder, null);
  assert.notEqual(second.record.recordId, "rec-salt-line");

  // Without the option in the hook, or not Filed, every import is a copy.
  assert.equal(incomingMission(structuredClone(archived), {}, worldOf(...others)).kind, "copy");
  const planned = journal(filedRecord({ state: "planned" }));
  assert.equal(incomingMission(planned, { fromCompendium: true }, worldOf(...others)).kind, "copy");
});

test("a journal back under a new id with its source gone still links to its own pages", () => {
  const archived = journal(filedRecord()),
    BACK = id("backAgain"),
    back = applyLinks({ ...structuredClone(archived), _id: BACK }, BACK, { known: journalId => journalId === OTHER });
  // OTHER is a journal of this world, so links to it stand, even to a page id the copy shares.
  assert.ok(assertLinksResolve(back, { foreign: [OTHER] }) >= 5);
  assert.ok(uuidKey(link(BACK, PHOTO)) in back.flags.spycraft2.mission.names, "names keys follow");
  assert.equal(back.flags.spycraft2.mission.names[uuidKey(`Actor.${AGENT}`)], "Gannet");
  assert.ok(back.pages.find(page => page._id === NOTES).text.content.includes(link(OTHER, PHOTO)));
  // The operation replaces `names` whole, so a renamed key leaves nothing behind.
  const { storyScenes, names } = back.flags.spycraft2.mission,
    change = copyLinksChanges({ record: archived.flags.spycraft2.mission }, { storyScenes, names });
  assert.deepEqual(change.record.names, {
    [uuidKey(link(BACK, PHOTO))]: "Station photo",
    [uuidKey(`Actor.${AGENT}`)]: "Gannet"
  });
  assert.deepEqual(change.record.storyScenes.k1.handouts, [link(BACK, BRIEF)]);
  assert.throws(() => copyLinksChanges({ record: null }, { storyScenes, names }), /journal is gone/);
  // Nothing to do: no update at all.
  assert.deepEqual(copyLinkUpdates(back, BACK, { known: journalId => journalId === OTHER }), {
    record: null,
    pages: []
  });
});

test("rewriteOwnLinks leaves the shared summary page and other journals alone", () => {
  const own = [BRIEF],
    text = `${link(SOURCE, BRIEF)} ${link(SOURCE, SUMMARY_PAGE_ID)} ${link(SOURCE, PHOTO)} JournalEntry.${SOURCE}`,
    COPY = id("theCopy");
  assert.equal(
    rewriteOwnLinks(text, own, COPY, { fromId: SOURCE }),
    `${link(COPY, BRIEF)} ${link(SOURCE, SUMMARY_PAGE_ID)} ${link(SOURCE, PHOTO)} JournalEntry.${SOURCE}`
  );
  assert.equal(rewriteOwnLinks(text, own, COPY, { fromId: OTHER }), text);
  // A copy that was itself made from a copy: `copiedFrom` names an ancestor, yet a link to the journal it was
  // archived from, gone from this world, still follows it.
  assert.equal(
    rewriteOwnLinks(link(SOURCE, BRIEF), own, COPY, { fromId: OTHER, known: journalId => journalId === OTHER }),
    link(COPY, BRIEF)
  );
  assert.equal(rewriteOwnLinks(undefined, own, COPY), undefined);
  // A compendium UUID ends in the same words and is not a world link.
  const packed = `Compendium.world.archive.${link(SOURCE, BRIEF)}`;
  assert.equal(rewriteOwnLinks(packed, own, COPY, { fromId: SOURCE, known: () => false }), packed);
});

test("placeReturned: undated records follow the undated", () => {
  const filed = [
    { id: "a", playedOrder: 1, date: null },
    { id: "b", playedOrder: 2, date: null },
    { id: "c", playedOrder: 3, date: { year: 1960, month: 5 } }
  ];
  assert.deepEqual(placeReturned({ playedOrder: 2, date: null }, filed), {
    playedOrder: 3,
    shifts: [{ id: "c", playedOrder: 4 }]
  });
  assert.equal(placeReturned({ playedOrder: null, date: { year: 1950, month: 1 } }, filed).playedOrder, 1);
  assert.equal(placeReturned({ playedOrder: null, date: null }, [filed[2]]).playedOrder, 4);
  assert.deepEqual(placeReturned({ playedOrder: 7, date: null }, filed), { playedOrder: 7, shifts: [] });
});

test("an Adventure import never replaces a mission record", () => {
  const FOLDER = id("mapsFolder"),
    incoming = journal(filedRecord()),
    fresh = journal(filedRecord({ name: "Cold Lantern", mapsFolderId: id("notComing") }), { _id: id("fresh") }),
    lists = {
      toCreate: {
        JournalEntry: [fresh],
        Folder: [
          { _id: FOLDER, name: "Salt Line", type: "Scene", flags: {} },
          { _id: id("root"), name: "Missions", type: "JournalEntry", flags: { spycraft2: { missionsRoot: true } } }
        ]
      },
      toUpdate: {
        JournalEntry: [incoming, { _id: id("plain"), name: "Plain", pages: [] }],
        Folder: [{ _id: id("shared"), name: "Shared maps", type: "Scene", flags: { spycraft2: { sharedMaps: true } } }],
        Scene: [
          { _id: id("scenePier"), name: "The pier" },
          { _id: id("sceneElse"), name: "Elsewhere" }
        ],
        Actor: [{ _id: AGENT, name: "Gannet" }]
      }
    },
    before = structuredClone(lists),
    plan = adventureImportPlan(lists, {
      newId,
      folderFlags: { missionsRoot: true, sharedMaps: false },
      inPlay: { name: "Paper Moon", sceneIds: [id("scenePier")], actorIds: [AGENT] }
    });
  assert.deepEqual(lists, before, "the lists given are not changed");
  assert.deepEqual(
    plan.toUpdate.JournalEntry.map(entry => entry.name),
    ["Plain"]
  );
  const [first, moved] = plan.toCreate.JournalEntry;
  assert.equal(first.name, "Cold Lantern");
  assert.equal(first.flags.spycraft2.mission.keepFolder, false, "its maps folder is not in the import");
  assert.equal(moved.name, "Salt Line");
  assert.notEqual(moved._id, SOURCE, "a new id");
  assert.equal(moved.flags.spycraft2.mission.keepFolder, true, "its maps folder comes along");
  // A maps folder the import only updates is a world mission's already: the copy does not share it.
  const shared = adventureImportPlan(
    { toCreate: {}, toUpdate: { JournalEntry: [journal(filedRecord())], Folder: [{ _id: FOLDER, flags: {} }] } },
    { newId }
  );
  assert.equal(shared.toCreate.JournalEntry[0].flags.spycraft2.mission.keepFolder, false);
  assert.ok(assertLinksResolve(moved, { foreign: [OTHER] }) >= 5);
  assert.deepEqual(plan.moved, ["Salt Line"]);
  assert.deepEqual(plan.inPlayLinks, { mission: "Paper Moon", scenes: ["The pier"], actors: ["Gannet"] });
  // The world has a Missions folder, so the incoming flag goes; it has no Shared maps folder, so that one stays.
  assert.deepEqual(plan.toCreate.Folder[1].flags.spycraft2, {});
  assert.deepEqual(plan.toUpdate.Folder[0].flags.spycraft2, { sharedMaps: true });

  // The create hook then resets each as a copy, keeping the folder that came along.
  const made = incomingMission(moved, { keepId: true }, { newId, missions: worldOf(incoming).missions });
  assert.equal(made.kind, "copy");
  assert.equal(made.record.state, "planned");
  assert.equal(made.record.mapsFolderId, FOLDER);
  assert.equal(made.record.keepFolder, false);
  assert.equal(made.sourceId, SOURCE);

  // The world's own Missions folder, updated by the import, keeps its flag; a rival folder does not.
  const own = adventureImportPlan(
    {
      toCreate: { Folder: [{ _id: id("rival"), flags: { spycraft2: { missionsRoot: true } } }] },
      toUpdate: { Folder: [{ _id: id("root"), flags: { spycraft2: { missionsRoot: true } } }] }
    },
    { newId, folderFlags: { missionsRoot: id("root"), sharedMaps: null } }
  );
  assert.deepEqual(own.toUpdate.Folder[0].flags.spycraft2, { missionsRoot: true });
  assert.deepEqual(own.toCreate.Folder[0].flags.spycraft2, {});
  // The Filed maps folder is kept the same way: an imported one does not rival the world's.
  const filed = adventureImportPlan(
    { toCreate: { Folder: [{ _id: id("rival"), type: "Scene", flags: { spycraft2: { filedMaps: true } } }] } },
    { newId, folderFlags: { filedMaps: id("filed") } }
  );
  assert.deepEqual(filed.toCreate.Folder[0].flags.spycraft2, {});

  // Nothing about missions in the import: lists come back equal.
  const none = adventureImportPlan({ toCreate: { Actor: [{ _id: "x" }] }, toUpdate: {} }, { newId });
  assert.deepEqual(none.toCreate, { Actor: [{ _id: "x" }] });
  assert.deepEqual(none.moved, []);
});

test("adventureImportPlan remaps scene links, map pins and sibling journal links when a mission moves to a new id", () => {
  const incoming = journal(filedRecord()),
    briefingPage = id("briefingPage"),
    otherJournal = id("otherJournal"),
    guide = {
      _id: id("startHere"),
      name: "Start Here",
      pages: [
        {
          _id: id("guidePage"),
          text: {
            content: `<p>@UUID[JournalEntry.${SOURCE}]{Mission} and @UUID[JournalEntry.${SOURCE}.JournalEntryPage.${briefingPage}]{Briefing} and @UUID[JournalEntry.${otherJournal}]{Other} and JournalEntry.${SOURCE}Extra</p>`
          }
        }
      ]
    },
    lists = {
      toCreate: {
        Scene: [
          {
            _id: id("newScene"),
            name: "New Map",
            journal: SOURCE,
            journalEntryPage: briefingPage,
            notes: [
              { _id: "n1", entryId: SOURCE, pageId: briefingPage },
              { _id: "n2", entryId: otherJournal, pageId: "pOther" }
            ]
          }
        ]
      },
      toUpdate: {
        JournalEntry: [incoming, guide],
        Scene: [
          {
            _id: id("oldScene"),
            name: "Existing Map",
            journal: SOURCE,
            journalEntryPage: briefingPage,
            notes: [{ _id: "n3", entryId: SOURCE, pageId: briefingPage }]
          },
          {
            _id: id("unrelatedScene"),
            name: "Unrelated Map",
            journal: otherJournal,
            notes: [{ _id: "n4", entryId: otherJournal, pageId: "pOther" }]
          }
        ]
      }
    };
  const plan = adventureImportPlan(lists, { newId });
  const movedId = plan.toCreate.JournalEntry[0]._id;
  assert.notEqual(movedId, SOURCE);
  assert.equal(plan.toCreate.Scene[0].journal, movedId);
  assert.equal(plan.toCreate.Scene[0].notes[0].entryId, movedId);
  assert.equal(plan.toCreate.Scene[0].notes[1].entryId, otherJournal);
  assert.equal(plan.toUpdate.Scene[0].journal, movedId);
  assert.equal(plan.toUpdate.Scene[0].notes[0].entryId, movedId);
  assert.equal(plan.toUpdate.Scene[1].journal, otherJournal);
  assert.equal(plan.toUpdate.Scene[1].notes[0].entryId, otherJournal);
  const guideHtml = plan.toUpdate.JournalEntry[0].pages[0].text.content;
  assert.ok(guideHtml.includes(`@UUID[JournalEntry.${movedId}]{Mission}`));
  assert.ok(guideHtml.includes(`@UUID[JournalEntry.${movedId}.JournalEntryPage.${briefingPage}]{Briefing}`));
  assert.ok(guideHtml.includes(`@UUID[JournalEntry.${otherJournal}]{Other}`));
  assert.ok(guideHtml.includes(`JournalEntry.${SOURCE}Extra`));
});

/* ---- The hooks, over a stand-in world ---- */

/** A stand-in journal document: `toObject`, `updateSource` as core merges (or replaces, `recursive: false`). */
function fakeDoc(data, world) {
  const doc = {
    get id() {
      return data._id;
    },
    get name() {
      return data.name;
    },
    get flags() {
      return data.flags;
    },
    pack: null,
    folder: null,
    pages: { contents: data.pages },
    toObject: () => structuredClone(data),
    updateSource: (changes, { recursive = true } = {}) => {
      world.sourceUpdates.push({ changes, recursive });
      for (const [key, value] of Object.entries(changes))
        data[key] = recursive && key === "flags" ? { ...data.flags, ...value } : value;
    },
    // The write path replaces a journal's record whole.
    update: async (changes, options) => {
      await new Promise(resolve => setImmediate(resolve));
      world.updates.push({ id: data._id, changes, options });
      if ("flags.spycraft2.==mission" in changes) data.flags.spycraft2.mission = changes["flags.spycraft2.==mission"];
      return doc;
    },
    updateEmbeddedDocuments: async (type, changes, options) =>
      world.pageUpdates.push({ id: data._id, type, changes, options })
  };
  return doc;
}

function hookWorld({ journals = [] } = {}) {
  const world = installFoundry({ user: { isGM: true }, settings: { mission: {} } });
  Object.assign(world, { sourceUpdates: [], updates: [], pageUpdates: [], created: [] });
  const docs = journals.map(data => fakeDoc(data, world));
  globalThis.game.journal = Object.assign(docs, {
    has: journalId => docs.some(doc => doc.id === journalId),
    get: journalId => docs.find(doc => doc.id === journalId)
  });
  globalThis.game.folders = [];
  globalThis.game.time = { serverTime: 1000 };
  globalThis.CONFIG = {
    JournalEntry: {
      documentClass: {
        create: async (data, options) => {
          world.created.push({ data, options });
          const doc = fakeDoc(data, world);
          docs.push(doc);
          return doc;
        }
      }
    }
  };
  forgetCopyReservations();
  registerMissionCopyHooks();
  return world;
}
/** Let the lead's queue and the write path run dry. */
const settle = async () => {
  for (let i = 0; i < 60; i += 1) await new Promise(resolve => setImmediate(resolve));
};

test("the create hooks reset a Foundry Duplicate and the lead rewrites its links", async () => {
  const source = journal(filedRecord()),
    world = hookWorld({ journals: [source] });
  try {
    const data = { ...structuredClone(source), _id: id("theCopy"), name: "Salt Line (Copy)" };
    data._stats = { duplicateSource: `JournalEntry.${SOURCE}` };
    const doc = fakeDoc(data, world);
    Hooks.callAll("preCreateJournalEntry", doc, data, {}, "user1");
    assert.equal(world.sourceUpdates.length, 1);
    assert.equal(world.sourceUpdates[0].recursive, false, "the record is replaced, not merged");
    assert.equal(data.flags.spycraft2.mission.state, "planned");
    assert.equal(data.flags.spycraft2.mission.copiedFrom, SOURCE);
    assert.deepEqual(data.flags.spycraft2.mission.names, {});
    assert.deepEqual(data.flags.other, { kept: true });
    assert.ok(!("missionSource" in data.flags.spycraft2));
    assert.deepEqual(data.ownership, { default: 0, user1: 0 });
    assert.ok(!data.pages.some(page => page._id === AFTER));

    globalThis.game.journal.push(doc);
    Hooks.callAll("createJournalEntry", doc, {}, "user1");
    await settle();
    assert.equal(world.updates.length, 1, "handouts go in one write of the record, by the write path");
    assert.equal(world.updates[0].options.spycraft2.missionOp, true);
    assert.equal(world.pageUpdates.length, 1, "page text in one batch");
    assert.equal(world.pageUpdates[0].options.spycraft2.ensure, true, "a repair the ownership hooks pass over");
    for (const change of world.pageUpdates[0].changes)
      data.pages.find(page => page._id === change._id).text.content = change["text.content"];
    assert.ok(assertLinksResolve(data, { foreign: [OTHER] }) >= 4);
    assert.equal(source.flags.spycraft2.mission.state, "filed", "the source is untouched");

    // A journal its maker vouches for is left as it is.
    const kept = journal(filedRecord()),
      keptDoc = fakeDoc(kept, world);
    world.sourceUpdates.length = 0;
    Hooks.callAll("preCreateJournalEntry", keptDoc, kept, { spycraft2: { keepRecord: true } }, "user1");
    assert.deepEqual(world.sourceUpdates, []);
  } finally {
    world.restore();
  }
});

test("journals created in one batch get different codes, places and no shared record", () => {
  const source = journal(filedRecord({ state: "planned", order: 1 })),
    world = hookWorld({ journals: [source] });
  try {
    const made = ["A", "B"].map(letter => {
      const data = { ...structuredClone(source), _id: id(`batch${letter}`), name: `Salt Line ${letter}` };
      Hooks.callAll("preCreateJournalEntry", fakeDoc(data, world), data, { keepId: true }, "user1");
      return data.flags.spycraft2.mission;
    });
    assert.deepEqual(
      made.map(record => record.code),
      ["SL2", "SL3"]
    );
    assert.deepEqual(
      made.map(record => record.order),
      [2, 3]
    );
    assert.notEqual(made[0].recordId, made[1].recordId);
  } finally {
    world.restore();
  }
});

test("a batch of dated records around the filed missions ends in date order", async () => {
  const filed = (name, year, playedOrder) =>
      journal(
        {
          ...defaultMissionRecord(),
          state: "filed",
          name,
          recordId: `rec-${name}`,
          playedOrder,
          date: { year, month: 1, day: null, hour: null }
        },
        { _id: id(`y${year}`) }
      ),
    settled = [filed("F1", 1965, 1), filed("F2", 1966, 2)],
    world = hookWorld({ journals: settled });
  try {
    // The last Filed mission sits in the setting; that is not a mission in play.
    world.settings.mission = { ...settled[1].flags.spycraft2.mission, missionId: settled[1]._id, ended: true };
    Hooks.callAll("preImportAdventure", {}, {}, {}, { Scene: [{ _id: id("scenePier"), name: "The pier" }] });
    assert.deepEqual(world.notices, []);

    const back = [filed("R1", 1962, 1), filed("R2", 1967, 2)],
      docs = back.map(data => fakeDoc(data, world));
    for (const [i, doc] of docs.entries())
      Hooks.callAll("preCreateJournalEntry", doc, back[i], { fromCompendium: true });
    globalThis.game.journal.push(...docs);
    for (const doc of docs) Hooks.callAll("createJournalEntry", doc, { fromCompendium: true }, "user1");
    await settle();
    const order = [...settled, ...back]
      .sort((a, b) => a.flags.spycraft2.mission.playedOrder - b.flags.spycraft2.mission.playedOrder)
      .map(data => `${data.name} ${data.flags.spycraft2.mission.playedOrder}`);
    assert.deepEqual(order, ["R1 1", "F1 2", "F2 3", "R2 4"]);
    assert.equal(world.settings.mission.playedOrder, 3);
  } finally {
    world.restore();
  }
});

test("the Adventure warning finds an antagonist's NPC by its UUID", () => {
  const world = hookWorld();
  try {
    world.settings.mission = {
      active: true,
      name: "Paper Moon",
      team: [],
      antagonists: [
        { name: "The broker", uuid: `Actor.${id("npcBroker")}`, typeKey: `Actor.${id("npcBroker")}` },
        {
          name: "Guard",
          uuid: `Scene.${id("scenePier")}.Token.${id("tokenGuard")}`,
          typeKey: `Actor.${id("npcGuard")}`
        },
        { name: "Unnamed", uuid: null, typeKey: null }
      ]
    };
    const toUpdate = {
      Actor: [
        { _id: id("npcBroker"), name: "The broker" },
        { _id: id("npcGuard"), name: "Dock guard" },
        { _id: id("npcOther"), name: "Bystander" }
      ]
    };
    Hooks.callAll("preImportAdventure", {}, {}, {}, toUpdate);
    assert.match(world.notices[0].message, /Paper Moon uses in play: The broker, Dock guard\.$/);
  } finally {
    world.restore();
  }
});

test("a Filed record back from a pack keeps its record and makes room in played order", async () => {
  const taken = journal(
      { ...defaultMissionRecord(), state: "filed", name: "Cold Lantern", recordId: "rec-cl", playedOrder: 4 },
      { _id: id("coldLantern") }
    ),
    world = hookWorld({ journals: [taken] });
  try {
    const data = { ...journal(filedRecord({ date: null })), _id: id("backAgain") },
      doc = fakeDoc(data, world);
    Hooks.callAll("preCreateJournalEntry", doc, data, { fromCompendium: true }, "user1");
    const record = data.flags.spycraft2.mission;
    assert.equal(record.state, "filed");
    assert.equal(record.playedOrder, 5);
    assert.equal(record.settlementFigures.baseXP, 400);
    assert.ok(
      data.pages.some(page => page._id === AFTER),
      "its After-action notes come back with it"
    );
    assert.match(world.notices.at(-1).message, /Salt Line is back as a filed record, 5th played\./);

    // The lead settles it again: with its number held by a filed mission, an undated record goes after the
    // last undated one, and nothing else moves.
    record.playedOrder = 4;
    globalThis.game.journal.push(doc);
    Hooks.callAll("createJournalEntry", doc, { fromCompendium: true }, "user1");
    await settle();
    assert.deepEqual(
      world.updates.slice(-1).map(update => [update.id, update.changes["flags.spycraft2.==mission"].playedOrder]),
      [[id("backAgain"), 5]],
      "the last write gives it its place"
    );
    assert.ok(world.updates.every(update => update.id === id("backAgain") && update.options.spycraft2.missionOp));
    assert.equal(taken.flags.spycraft2.mission.playedOrder, 4);
  } finally {
    world.restore();
  }
});

test("two Filed records back in one batch end with different played orders", async () => {
  const filed = (name, playedOrder, journalId) =>
      journal(
        { ...defaultMissionRecord(), state: "filed", name, recordId: `rec-${name}`, playedOrder },
        { _id: journalId }
      ),
    existing = filed("Cold Lantern", 1, id("coldLantern")),
    world = hookWorld({ journals: [existing] });
  try {
    const back = [filed("Back one", 1, id("backOne")), filed("Back two", 1, id("backTwo"))],
      docs = back.map(data => fakeDoc(data, world));
    // Both arrive holding the number a filed mission has, as two hooks reading one world would leave them.
    globalThis.game.journal.push(...docs);
    for (const doc of docs) Hooks.callAll("createJournalEntry", doc, { fromCompendium: true }, "user1");
    await settle();
    const orders = [existing, ...back].map(data => data.flags.spycraft2.mission.playedOrder);
    assert.equal(new Set(orders).size, 3, `played orders ${orders} are all different`);
    assert.deepEqual([...orders].sort(), [1, 2, 3]);

    // The last Filed mission is still in the setting: its authority moves with its mirror.
    existing.flags.spycraft2.mission.date = { year: 1970, month: 1, day: null, hour: null };
    world.settings.mission = { ...existing.flags.spycraft2.mission, missionId: existing._id, rev: 4 };
    const held = world.settings.mission.playedOrder,
      third = filed("Back three", held, id("backThree"));
    third.flags.spycraft2.mission.date = { year: 1950, month: 1, day: null, hour: null };
    const thirdDoc = fakeDoc(third, world);
    globalThis.game.journal.push(thirdDoc);
    Hooks.callAll("createJournalEntry", thirdDoc, { fromCompendium: true }, "user1");
    await settle();
    assert.ok(third.flags.spycraft2.mission.playedOrder < world.settings.mission.playedOrder);
    assert.equal(world.settings.mission.playedOrder, existing.flags.spycraft2.mission.playedOrder);
    assert.notEqual(world.settings.mission.playedOrder, held);
    assert.equal(world.settings.mission.missionId, existing._id, "the envelope is kept");
    assert.equal(world.settings.mission.rev, 5, "one change of the record in the setting");
    assert.equal(world.settings.mission.pending, null);
  } finally {
    world.restore();
  }
});

test("two dated records back in one batch keep the order their dates give", async () => {
  const filed = (name, year, playedOrder, journalId) =>
      journal(
        {
          ...defaultMissionRecord(),
          state: "filed",
          name,
          recordId: `rec-${name}`,
          playedOrder,
          date: { year, month: 1, day: null, hour: null }
        },
        { _id: journalId }
      ),
    existing = filed("Sixty-five", 1965, 1, id("y1965")),
    world = hookWorld({ journals: [existing] });
  try {
    const back = [filed("Sixty", 1960, 1, id("y1960")), filed("Sixty-one", 1961, 1, id("y1961"))],
      docs = back.map(data => fakeDoc(data, world));
    for (const [i, doc] of docs.entries())
      Hooks.callAll("preCreateJournalEntry", doc, back[i], { fromCompendium: true });
    assert.deepEqual(
      back.map(data => data.flags.spycraft2.mission.playedOrder),
      [1, 2]
    );
    globalThis.game.journal.push(...docs);
    for (const doc of docs) Hooks.callAll("createJournalEntry", doc, { fromCompendium: true }, "user1");
    await settle();
    const order = [...back, existing]
      .sort((a, b) => a.flags.spycraft2.mission.playedOrder - b.flags.spycraft2.mission.playedOrder)
      .map(data => data.name);
    assert.deepEqual(order, ["Sixty", "Sixty-one", "Sixty-five"]);
    assert.deepEqual(
      [...back, existing].map(data => data.flags.spycraft2.mission.playedOrder),
      [1, 2, 3]
    );
  } finally {
    world.restore();
  }
});

test("the Adventure hook changes core's own lists in place and names what the mission in play uses", () => {
  const world = hookWorld();
  try {
    world.settings.mission = {
      active: true,
      name: "Paper Moon",
      team: [AGENT],
      storyScenes: { k1: { maps: [id("scenePier")] } }
    };
    const toCreate = {},
      toUpdate = { JournalEntry: [journal(filedRecord())], Scene: [{ _id: id("scenePier"), name: "The pier" }] };
    Hooks.callAll("preImportAdventure", {}, {}, toCreate, toUpdate);
    assert.deepEqual(toUpdate.JournalEntry, []);
    assert.equal(toCreate.JournalEntry.length, 1);
    assert.notEqual(toCreate.JournalEntry[0]._id, SOURCE);
    assert.deepEqual(
      world.notices.map(notice => notice.level),
      ["warn", "info"]
    );
    assert.match(world.notices[0].message, /Paper Moon uses in play: The pier/);
    assert.match(world.notices[1].message, /never replaces a mission: Salt Line/);
  } finally {
    world.restore();
  }
});

test("duplicateMission makes one create call, moves the planned missions below and says where", async () => {
  const source = journal(filedRecord()),
    below = journal({ ...defaultMissionRecord(), name: "Next up", order: 3, code: "NU" }, { _id: id("nextUp") }),
    world = hookWorld({ journals: [source, below] });
  try {
    // The setting is the authority for the last Filed mission: its record is the one copied.
    world.settings.mission = { ...source.flags.spycraft2.mission, missionId: SOURCE, caliber: 4 };
    const copy = await duplicateMission(globalThis.game.journal[0], { mode: "exact" });
    assert.equal(world.created.length, 1);
    const { data, options } = world.created[0];
    assert.equal(copy.id, data._id);
    assert.deepEqual(options, {
      keepId: true,
      keepEmbeddedIds: true,
      spycraft2: { keepRecord: true, missionOp: true }
    });
    assert.equal(data.flags.spycraft2.mission.caliber, 4);
    assert.equal(data.flags.spycraft2.mission.order, 3);
    assert.equal(data.flags.spycraft2.mission.copiedFrom, SOURCE);
    assert.ok(assertLinksResolve(data, { foreign: [OTHER] }) >= 4);
    assert.deepEqual(
      world.updates.map(update => [update.id, update.changes["flags.spycraft2.==mission"].order]),
      [
        [id("nextUp"), 4],
        // The operation ends by mirroring the setting's mission to its journal.
        [SOURCE, 2]
      ],
      "the write path moves the mission below, before the copy is made"
    );
    assert.equal(world.settings.mission.pending, null, "nothing is left unfinished");
    assert.match(world.notices.at(-1).message, /^Salt Line \(SL2\): exact copy, 1st planned$/);
    // The hooks leave a journal the operation made as it is.
    Hooks.callAll("preCreateJournalEntry", copy, data, options, "user1");
    Hooks.callAll("createJournalEntry", copy, options, "user1");
    await settle();
    assert.deepEqual([world.sourceUpdates.length, world.updates.length, world.pageUpdates.length], [0, 2, 0]);

    // A source that is gone is refused, and the reason is shown.
    const lost = fakeDoc(journal(filedRecord(), { _id: id("neverThere") }), world);
    assert.equal(await duplicateMission(lost), null);
    assert.equal(world.created.length, 1);
    assert.deepEqual(world.notices.at(-1), { level: "warn", message: "That mission's journal is gone." });
  } finally {
    world.restore();
  }
});

/* ---- The operations, as the write path applies them ---- */

const view = data => ({
  id: data._id,
  name: data.name,
  folderId: null,
  deleted: false,
  record: data.flags.spycraft2.mission
});
const current = (target, journals, setting = {}) => ({
  journalId: target._id,
  record: setting.missionId === target._id ? setting.record : target.flags.spycraft2.mission,
  name: target.name,
  inPlayRecord: setting.record ?? {},
  setting: { missionId: setting.missionId ?? null, rev: 0, pending: null },
  journals: journals.map(view)
});

test("the placeReturned operation moves the filed missions after it, the setting's by its own record", () => {
  const filed = (name, year, playedOrder) =>
      journal(
        {
          ...defaultMissionRecord(),
          state: "filed",
          name,
          playedOrder,
          date: { year, month: 1, day: null, hour: null }
        },
        { _id: id(name) }
      ),
    first = filed("first", 1960, 1),
    last = filed("last", 1970, 5),
    back = filed("back", 1965, 2),
    waiting = filed("waiting", 1950, 1),
    all = [first, last, back, waiting],
    // The setting holds the last Filed mission, and its number there is not the one its mirror shows.
    setting = { missionId: last._id, record: { ...last.flags.spycraft2.mission, playedOrder: 2 } };
  const changes = placeReturnedChanges(current(back, all, setting), { waiting: [waiting._id] });
  assert.deepEqual(changes, {
    journals: { [last._id]: { record: { playedOrder: 3 } } },
    result: { playedOrder: 2 }
  });
  assert.equal(changes.record, undefined, "its own number stands when it is already right");
  const planned = journal({ ...defaultMissionRecord(), name: "planned" }, { _id: id("planned") });
  assert.deepEqual(placeReturnedChanges(current(planned, [planned, first])), {}, "only a Filed record has a place");
  assert.throws(() => placeReturnedChanges({ record: null, journals: [] }), /journal is gone/);
});

test("the duplicate operation: order shifts, then the copy by an effect that may run twice", () => {
  const source = journal(filedRecord()),
    below = journal({ ...defaultMissionRecord(), name: "Next up", order: 3, code: "NU" }, { _id: id("nextUp") }),
    args = { id: id("theCopy"), recordId: id("theRecord"), mode: "exact" },
    changes = duplicateChanges(current(source, [source, below]), args, [
      { record: { ...defaultMissionRecord(), code: "SL2", order: 9 } }
    ]);
  assert.deepEqual(changes.journals, { [below._id]: { record: { order: 4 } } });
  assert.equal(changes.pending.then.length, 1);
  const { effect, args: made } = changes.pending.then[0];
  assert.equal(effect, "copyJournal");
  assert.deepEqual([made.sourceId, made.id, made.legacy], [SOURCE, args.id, false]);
  assert.equal(made.record.recordId, args.recordId);
  assert.equal(made.record.state, "planned");
  assert.equal(made.record.code, "SL3", "a record still on its way in holds its code");
  assert.deepEqual(JSON.parse(JSON.stringify(made)), made, "what the setting stores for the repair is plain data");
  assert.match(changes.result.toast, /exact copy, 1st planned$/);
  // Sent again after a lost answer: the copy is there, nothing more is written.
  const copy = journal(made.record, { _id: args.id });
  assert.deepEqual(duplicateChanges(current(source, [source, below, copy]), args), {
    result: { id: args.id, toast: null }
  });
  assert.throws(() => duplicateChanges(current(source, [source]), { id: "short" }), /ids chosen first/);
  assert.throws(() => duplicateChanges({ record: null, journals: [] }, args), /journal is gone/);
});

test("incomingMission binds defaultSeasonId only for seasonless non-legacy missions", () => {
  const seasonless = journal(filedRecord({ state: "planned", seasonId: null }));
  const bound = incomingMission(seasonless, { fromCompendium: true }, { ...worldOf(), defaultSeasonId: "season-1" });
  assert.equal(bound.kind, "copy");
  assert.equal(bound.record.seasonId, "season-1");

  const foreign = journal(filedRecord({ state: "planned", seasonId: "foreign-season" }));
  const kept = incomingMission(foreign, { fromCompendium: true }, { ...worldOf(), defaultSeasonId: "season-1" });
  assert.equal(kept.kind, "copy");
  assert.equal(kept.record.seasonId, "foreign-season");

  const legacy = journal(filedRecord({ legacy: true, seasonId: null }));
  const legacyCopy = incomingMission(legacy, {}, { ...worldOf(), defaultSeasonId: "season-1" });
  assert.equal(legacyCopy.kind, "copy");
  assert.equal(legacyCopy.record.seasonId, null);
});

test("preCreateJournalEntry binds seasonless imports to the world's default season", () => {
  const world = hookWorld();
  try {
    world.settings.seasons = {
      s1: { name: "Season 1", sort: 1 },
      s2: { name: "Season 2", sort: 2 }
    };
    world.settings.campaign = { seasonId: "s2" };

    const seasonless = journal(filedRecord({ state: "planned", seasonId: null }), { _id: id("impSeasonless") });
    Hooks.callAll("preCreateJournalEntry", fakeDoc(seasonless, world), seasonless, { fromCompendium: true }, "user1");
    assert.equal(seasonless.flags.spycraft2.mission.seasonId, "s2");

    const foreign = journal(filedRecord({ state: "planned", seasonId: "other-world" }), { _id: id("impForeign") });
    Hooks.callAll("preCreateJournalEntry", fakeDoc(foreign, world), foreign, { fromCompendium: true }, "user1");
    assert.equal(foreign.flags.spycraft2.mission.seasonId, "other-world");

    const legacy = journal(filedRecord({ legacy: true, seasonId: null }), { _id: id("impLegacy") });
    Hooks.callAll("preCreateJournalEntry", fakeDoc(legacy, world), legacy, {}, "user1");
    assert.equal(legacy.flags.spycraft2.mission.seasonId, null);
  } finally {
    world.restore();
  }
});
