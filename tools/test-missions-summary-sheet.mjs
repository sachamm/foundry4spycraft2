/**
 * The Mission summary's Foundry layer, against stand-ins (design 4.9 and 6.12): the create refusals, the document
 * class, the repair hooks, and the templates drawn from the real view model. What only a running Foundry can show
 * (the journal window, a forced show, a second client) is the switch-over's browser test.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createEnvironment } from "./lib/hbs-harness.mjs";
import { states } from "./lib/mission-summary-fixtures.mjs";
import { MISSION_PAGE_ID, MISSION_PAGE_TYPE } from "../module/apps/gc/missions/summary-page/constants.mjs";
import { summaryPageHooks } from "../module/apps/gc/missions/summary-page/hooks.mjs";
import {
  missionPageDataModel,
  missionPageDocumentClass,
  summaryCreateRuling
} from "../module/apps/gc/missions/summary-page/model.mjs";
import { missionPageRepairs } from "../module/apps/gc/missions/summary-page/repairs.mjs";
import { missionReadiness } from "../module/apps/gc/missions/readiness.mjs";
import { SUMMARY_TEMPLATES } from "../module/apps/gc/missions/summary-page/sheet.mjs";
import { summaryFacts } from "../module/apps/gc/missions/summary-page/context.mjs";
import { lineText, missionEmbedView, missionSummaryView } from "../module/apps/gc/missions/summary-page/view.mjs";

const ruling = facts =>
  summaryCreateRuling({
    world: true,
    mission: true,
    hasOne: false,
    id: MISSION_PAGE_ID,
    ensure: false,
    name: "Paper Moon (PM)",
    ...facts
  });

test("create: only the system makes the summary, one per mission journal, under the fixed id", () => {
  assert.deepEqual(ruling({ ensure: true }), { allow: true });
  // `ensure` lifts "the system makes it", never "one per journal".
  assert.equal(ruling({ ensure: true, hasOne: true }).allow, false);
  assert.equal(
    ruling({ hasOne: true }).notice,
    "Paper Moon (PM) already has its Mission summary; to copy the mission, use Duplicate on its Campaign row."
  );
  const stays =
    "A Mission summary stays in its mission's journal; to show a mission here, drag its summary into a page's text.";
  // A journal that is no mission never reads as one, even with a stray summary in it.
  assert.equal(ruling({ mission: false, hasOne: true }).notice, stays);
  assert.deepEqual(ruling({ mission: false }), { allow: false, notice: stays });
  assert.deepEqual(ruling({ mission: false, ensure: true }), { allow: false, notice: stays });
  assert.equal(ruling({}).allow, false, "by hand, even in a mission journal that has none");
  assert.equal(ruling({ ensure: true, id: "anotherIdAnother0" }).allow, false);
  // A compendium journal is left alone.
  assert.deepEqual(ruling({ world: false, mission: false, hasOne: true }), { allow: true });
});

/** A `game` with one world journal, enough for the model and the document class. */
async function withGame(journal, run) {
  const prior = { game: globalThis.game, ui: globalThis.ui };
  const notices = [];
  globalThis.game = {
    user: { id: "ana", isGM: true },
    journal: { get: id => (id === journal.id ? journal : undefined) },
    settings: { get: () => ({}) },
    documentTypes: { JournalEntryPage: ["base", "text", "image", "pdf", "video", MISSION_PAGE_TYPE] }
  };
  globalThis.ui = { notifications: { info: text => notices.push(text) } };
  try {
    return await run(notices);
  } finally {
    globalThis.game = prior.game;
    globalThis.ui = prior.ui;
  }
}
const missionJournal = (pages = [], flags = { spycraft2: { mission: { code: "PM" } } }) => ({
  id: "j1",
  name: "Paper Moon",
  flags,
  pages
});

test("the data model stores nothing and refuses a second summary on the creating client", async () => {
  class Base {
    async _preCreate() {}
  }
  const Model = missionPageDataModel(Base);
  assert.deepEqual(Model.defineSchema(), {});
  const journal = missionJournal([{ id: MISSION_PAGE_ID, type: MISSION_PAGE_TYPE }]);
  await withGame(journal, async notices => {
    const model = new Model();
    model.parent = { id: "copyOfTheSummary", parent: journal };
    assert.equal(await model._preCreate({ _id: "copyOfTheSummary" }, {}, {}), false);
    assert.equal(notices.length, 1);
    assert.match(notices[0], /^Paper Moon \(PM\) already has its Mission summary/);
  });
  const empty = missionJournal([]);
  await withGame(empty, async notices => {
    const model = new Model();
    model.parent = { id: MISSION_PAGE_ID, parent: empty };
    assert.equal(await model._preCreate({ _id: MISSION_PAGE_ID }, { spycraft2: { ensure: true } }, {}), undefined);
    assert.deepEqual(notices, []);
  });
  // A base class that refuses is obeyed first.
  const Refusing = missionPageDataModel(
    class {
      async _preCreate() {
        return false;
      }
    }
  );
  assert.equal(await new Refusing()._preCreate({}, {}, {}), false);
});

test("the world facts: a Threat Level as a number, and a reopened reward is not settled", async () => {
  const actor = (id, reward) => ({
    id,
    name: id,
    system: { level: 5, missionXPRewards: reward ? { p1: reward } : {} }
  });
  const actors = new Map([
    ["a", actor("a", { xp: 100 })],
    ["b", actor("b", { xp: 100, reopened: true })],
    ["c", actor("c")]
  ]);
  const journal = {
    id: "j1",
    name: "Paper Moon",
    ownership: { default: 0 },
    pages: [],
    flags: { spycraft2: { mission: { code: "PM", team: ["a", "b", "c"], periodKey: "p1" } } }
  };
  await withGame(journal, async () => {
    globalThis.game.actors = actors;
    globalThis.game.journal = [journal];
    const { record, world } = summaryFacts({ parent: journal });
    assert.equal(world.threatLevel, 3);
    assert.deepEqual(world.settled, ["a"]);
    assert.equal(missionSummaryView(record, world).tiles[1].value, "3 for now");
    // A compendium copy's team ids are another world's: actors here with the same ids count for nothing.
    const copy = summaryFacts({ parent: { ...journal, pack: "world.missions" } });
    assert.equal(copy.world.threatLevel, null);
    assert.equal(copy.world.settled, undefined);
  });
});

test("a Planned mission's Readiness count and season are read as Prep reads them", async () => {
  const mission = {
    code: "PM",
    caliber: 2,
    seasonId: "s1",
    team: ["a"],
    storyScenes: { i1: { id: "i1", kind: "intel", notesPageId: "b1", order: 0 } }
  };
  const briefing = { id: "b1", type: "text", sort: 1, text: { content: "<p></p>" } };
  const pages = Object.assign([briefing], { get: id => (id === "b1" ? briefing : undefined) });
  const journal = { id: "j1", name: "Paper Moon", ownership: { default: 0 }, pages };
  journal.flags = { spycraft2: { mission } };
  await withGame(journal, async () => {
    globalThis.game.journal = [journal];
    globalThis.game.actors = Object.assign([], { get: () => undefined });
    globalThis.game.settings.get = (scope, key) =>
      key === "seasons" ? { s1: { name: "  Vienna 1962-63 ", qualities: ["historical", "historical"] } } : {};
    const { record, world } = summaryFacts({ parent: journal });
    assert.equal(world.season.name, "Vienna 1962-63");
    assert.deepEqual(world.season.qualities, ["historical"]);
    const expected = missionReadiness(record, world.season, { briefingEmpty: true }).notes;
    assert.ok(expected.some(note => note.id === "briefing"));
    assert.equal(world.readinessNotes, expected.length);
    briefing.text.content = "<p>Meet at dawn.</p>";
    assert.equal(summaryFacts({ parent: journal }).world.readinessNotes, expected.length - 1);
    // The Briefing page deleted, or never made: an empty briefing, as Prep counts it.
    const written = summaryFacts({ parent: journal }).world.readinessNotes;
    pages.get = () => undefined;
    assert.equal(summaryFacts({ parent: journal }).world.readinessNotes, written + 1, "page deleted");
    delete mission.storyScenes.i1.notesPageId;
    assert.equal(summaryFacts({ parent: journal }).world.readinessNotes, written + 1, "no page named");
    mission.storyScenes.i1.notesPageId = "b1";
    pages.get = id => (id === "b1" ? briefing : undefined);
    // A linked map that is gone, an antagonist whose actor no longer resolves, a burned agent on the team.
    const base = summaryFacts({ parent: journal }).world.readinessNotes;
    mission.storyScenes.k1 = { id: "k1", kind: "scene", order: 1, maps: ["m1"], objectives: ["o1"] };
    const withMap = summaryFacts({ parent: journal }).world.readinessNotes;
    globalThis.game.scenes = [{ id: "m1" }];
    assert.equal(summaryFacts({ parent: journal }).world.readinessNotes, withMap - 1, "the map exists again");
    mission.antagonists = [{ id: "n1", name: "The Courier", uuid: "Actor.villain", xp: 10 }];
    const prior = globalThis.fromUuidSync;
    try {
      globalThis.fromUuidSync = () => null;
      const gone = summaryFacts({ parent: journal }).world.readinessNotes;
      globalThis.fromUuidSync = uuid => (uuid === "Actor.villain" ? { id: "villain", name: "The Courier" } : null);
      assert.equal(summaryFacts({ parent: journal }).world.readinessNotes, gone - 1, "the actor resolves again");
    } finally {
      globalThis.fromUuidSync = prior;
    }
    delete mission.antagonists;
    const calm = summaryFacts({ parent: journal }).world.readinessNotes;
    const agent = { id: "a", name: "Kestrel", type: "agent", system: { reputation: -3 } };
    globalThis.game.actors = Object.assign([agent], { get: id => (id === "a" ? agent : undefined) });
    assert.equal(summaryFacts({ parent: journal }).world.readinessNotes, calm + 1, "a burned agent is noted");
    globalThis.game.actors = Object.assign([], { get: () => undefined });
    delete mission.storyScenes.k1;
    assert.equal(summaryFacts({ parent: journal }).world.readinessNotes, base);
    // A season id this world does not hold, by a built-in property's name: no season.
    mission.seasonId = "constructor";
    assert.equal(summaryFacts({ parent: journal }).world.season, null);
    // Not Planned, or a compendium copy: no count.
    mission.seasonId = "s1";
    mission.state = "active";
    assert.equal(summaryFacts({ parent: journal }).world.readinessNotes, undefined);
    mission.state = "planned";
    assert.equal(summaryFacts({ parent: { ...journal, pack: "world.missions" } }).world.readinessNotes, undefined);
  });
});

test("the embed and its attach callback go to the registered handlers", async () => {
  const calls = [];
  const Model = missionPageDataModel(class {}, {
    toEmbed: (page, config) => (calls.push(["toEmbed", page, config]), "card"),
    onEmbed: (page, element, options) => calls.push(["onEmbed", page, element, options])
  });
  const model = new Model();
  model.parent = "page";
  assert.equal(await model.toEmbed("config", "options"), "card");
  model.onEmbed("element", { signal: "s" });
  assert.deepEqual(calls, [
    ["toEmbed", "page", "config"],
    ["onEmbed", "page", "element", { signal: "s" }]
  ]);
  assert.equal(await new (missionPageDataModel(class {}))().toEmbed(), null);
});

test("Add page never offers the type, a caller's list included", async () => {
  const seen = [];
  class Base {
    static async createDialog(data, createOptions, options) {
      seen.push(options.types);
    }
  }
  const Page = missionPageDocumentClass(Base);
  await withGame(missionJournal(), async () => {
    await Page.createDialog({}, { parent: {} });
    await Page.createDialog({}, {}, { types: ["text", MISSION_PAGE_TYPE] });
  });
  assert.deepEqual(seen, [["text", "image", "pdf", "video"], ["text"]]);
});

test("a link dragged into text is labelled with the mission", async () => {
  class Base {
    _createDocumentLink(eventData, options = {}) {
      return `@UUID[x]{${options.label ?? this.name}}`;
    }
  }
  const Page = missionPageDocumentClass(Base);
  const journal = missionJournal();
  await withGame(journal, () => {
    const summary = Object.assign(new Page(), { type: MISSION_PAGE_TYPE, name: "Mission summary", parent: journal });
    assert.equal(summary._createDocumentLink({}), "@UUID[x]{Paper Moon (PM)}");
    assert.equal(summary._createDocumentLink({}, { label: "Tonight" }), "@UUID[x]{Tonight}");
    const text = Object.assign(new Page(), { type: "text", name: "Briefing", parent: journal });
    assert.equal(text._createDocumentLink({}), "@UUID[x]{Briefing}");
    const stray = Object.assign(new Page(), { type: MISSION_PAGE_TYPE, name: "Mission summary", parent: { id: "j2" } });
    assert.equal(stray._createDocumentLink({}), "@UUID[x]{Mission summary}");
  });
});

function hooks(extra = {}) {
  const calls = { ensure: [], notices: [] };
  const handlers = summaryPageHooks({
    enabled: () => true,
    isLead: () => true,
    isWorld: journal => journal?.world !== false,
    recordOf: journal => journal?.record ?? null,
    me: () => "ana",
    // As the pure repairs judge it: a mission with no summary, or a summary with no mission.
    needsRepair: journal =>
      Boolean(journal.record) !== (journal.pages ?? []).some(page => page.type === MISSION_PAGE_TYPE),
    hasSummary: journal =>
      (journal.pages ?? []).some(page => page.id === MISSION_PAGE_ID && page.type === MISSION_PAGE_TYPE),
    ensure: (journal, options) => calls.ensure.push([journal.id, options]),
    notify: text => calls.notices.push(text),
    ...extra
  });
  return { handlers, calls };
}
const mission = (extra = {}) => ({ id: "j1", name: "Paper Moon", record: { code: "PM" }, pages: [], ...extra });
const summaryPage = journal => ({ type: MISSION_PAGE_TYPE, parent: journal });

test("every hook returns at once while the missions code is switched off", () => {
  const { handlers, calls } = hooks({ enabled: () => false });
  handlers.createJournalEntry(mission());
  handlers.updateJournalEntry(mission(), { pages: [] }, {});
  handlers.createJournalEntryPage(summaryPage(mission()), {});
  handlers.deleteJournalEntryPage(summaryPage(mission()), {}, "ana");
  assert.deepEqual(calls, { ensure: [], notices: [] });
});

test("a deleted summary comes back with the name and place it had", () => {
  const { handlers, calls } = hooks();
  const page = { id: MISSION_PAGE_ID, type: MISSION_PAGE_TYPE, name: "Dossier", sort: 250000, parent: mission() };
  handlers.deleteJournalEntryPage(page, {}, "ben");
  assert.deepEqual(calls.ensure, [["j1", { ownership: "ifRepaired", restore: { name: "Dossier", sort: 250000 } }]]);
  const repairs = missionPageRepairs({
    world: true,
    record: { code: "PM" },
    pages: [{ _id: "p1", type: "text", sort: 100000 }],
    restore: { name: "Dossier", sort: 250000 }
  });
  assert.equal(repairs.create[0].name, "Dossier");
  assert.equal(repairs.create[0].sort, 250000);
});

test("a stray second summary deleted by hand brings nothing back and says nothing", () => {
  const { handlers, calls } = hooks();
  const journal = mission({ pages: [{ id: MISSION_PAGE_ID, type: MISSION_PAGE_TYPE }] });
  handlers.deleteJournalEntryPage({ id: "strayStrayStray00", type: MISSION_PAGE_TYPE, parent: journal }, {}, "ana");
  assert.deepEqual(calls, { ensure: [], notices: [] });
});

test("a stray summary deleted from a journal that needs another repair is repaired without the notice", () => {
  const { handlers, calls } = hooks({ needsRepair: () => true });
  const journal = mission({ pages: [{ id: MISSION_PAGE_ID, type: MISSION_PAGE_TYPE }] });
  handlers.deleteJournalEntryPage({ id: "strayStrayStray00", type: MISSION_PAGE_TYPE, parent: journal }, {}, "ana");
  assert.deepEqual(calls, { ensure: [["j1", { ownership: "ifRepaired" }]], notices: [] });
  // The summary itself, deleted from the same journal: said.
  handlers.deleteJournalEntryPage({ id: MISSION_PAGE_ID, type: MISSION_PAGE_TYPE, parent: journal }, {}, "ana");
  assert.equal(calls.notices.length, 1);
});

test("a summary renamed or moved is checked again, and a namespace taken off the journal too", () => {
  const { handlers, calls } = hooks({ needsRepair: () => true });
  const journal = mission();
  handlers.updateJournalEntryPage({ type: "text", parent: journal }, { sort: 5 }, {});
  handlers.updateJournalEntryPage(summaryPage(journal), { name: "Notes" }, {});
  assert.equal(calls.ensure.length, 2);
  // Our own write, a change to a page's text, or a journal outside the world: nothing.
  handlers.updateJournalEntryPage(summaryPage(journal), { name: "Notes" }, { spycraft2: { ensure: true } });
  handlers.updateJournalEntryPage(summaryPage(journal), { text: { content: "x" } }, {});
  handlers.updateJournalEntryPage(summaryPage(mission({ world: false })), { name: "Notes" }, {});
  assert.equal(calls.ensure.length, 2);
  handlers.updateJournalEntry(journal, { flags: { "-=spycraft2": null } }, {});
  assert.equal(calls.ensure.length, 3);
});

test("a deleted summary is put back by the lead, and the user who deleted it is told", () => {
  const { handlers, calls } = hooks();
  handlers.deleteJournalEntryPage(summaryPage(mission()), {}, "ana");
  assert.deepEqual(calls.ensure, [["j1", { ownership: "ifRepaired" }]]);
  assert.deepEqual(calls.notices, [
    "The Mission summary only shows Paper Moon (PM)'s record, so it was put back; to remove the mission, use Delete… on its Campaign row."
  ]);
  // Another GC's delete: the lead repairs, and says nothing here.
  const other = hooks();
  other.handlers.deleteJournalEntryPage(summaryPage(mission()), {}, "ben");
  assert.equal(other.calls.ensure.length, 1);
  assert.deepEqual(other.calls.notices, []);
  // Not the lead: told, but the lead's client writes.
  const second = hooks({ isLead: () => false });
  second.handlers.deleteJournalEntryPage(summaryPage(mission()), {}, "ana");
  assert.equal(second.calls.ensure.length, 0);
  assert.equal(second.calls.notices.length, 1);
});

test("the repair's own writes, other pages, other journals and compendiums start nothing", () => {
  const { handlers, calls } = hooks();
  const ours = { spycraft2: { ensure: true } };
  handlers.deleteJournalEntryPage(summaryPage(mission()), ours, "ana");
  handlers.createJournalEntryPage(summaryPage(mission()), ours);
  handlers.updateJournalEntry(mission(), { pages: [] }, ours);
  // The missions migration's own creates: it applies the ownership rule and makes the summary itself.
  handlers.createJournalEntry(mission(), ours);
  handlers.deleteJournalEntryPage({ type: "text", parent: mission() }, {}, "ana");
  handlers.createJournalEntryPage({ type: "text", parent: mission() }, {});
  handlers.deleteJournalEntryPage(summaryPage(mission({ record: null })), {}, "ana");
  handlers.deleteJournalEntryPage(summaryPage(mission({ world: false })), {}, "ana");
  handlers.createJournalEntry(mission({ world: false }));
  handlers.createJournalEntry({ id: "j5", record: null, pages: [{ type: "text" }] });
  handlers.updateJournalEntry(mission(), { name: "Paper Moon II" }, {});
  // The mirror's flag write to a journal that already has its summary.
  const healthy = mission({ pages: [{ type: MISSION_PAGE_TYPE }] });
  handlers.updateJournalEntry(healthy, { flags: { spycraft2: { mission: { rev: 9 } } } }, {});
  handlers.createJournalEntry(healthy);
  assert.deepEqual(calls, { ensure: [], notices: [] });
});

test("a new or imported journal, replaced pages and a record put on or taken off are repaired", () => {
  const { handlers, calls } = hooks();
  handlers.createJournalEntry(mission());
  // An imported journal that is no mission but carries a summary: the lead takes it out.
  handlers.createJournalEntry({ id: "j6", record: null, pages: [{ type: MISSION_PAGE_TYPE }] });
  handlers.updateJournalEntry(mission({ id: "j7" }), { pages: [{}] }, {});
  handlers.updateJournalEntry(mission({ id: "j8" }), { flags: { spycraft2: { mission: {} } } }, {});
  const unflagged = mission({ id: "j9", record: null, pages: [{ type: MISSION_PAGE_TYPE }] });
  handlers.updateJournalEntry(unflagged, { flags: { spycraft2: { "-=mission": null } } }, {});
  handlers.createJournalEntryPage(summaryPage(mission({ id: "j10" })), {});
  assert.deepEqual(
    calls.ensure.map(([id]) => id),
    ["j1", "j6", "j7", "j8", "j9", "j10"]
  );
});

// ---------------------------------------------------------------------------------------------------------------

const env = createEnvironment();
const labels = { outcome: "Outcome", pages: "Pages", editNote: "The plan is changed in the GC Console." };
const strip = html =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .replace(/ ([.,;)])/g, "$1")
    .trim();

test("the console button finds its mission in the page view and in the Edit window", () => {
  const [, record, world] = states()[0];
  const summary = missionSummaryView(record, world);
  assert.ok(summary.button);
  for (const template of [SUMMARY_TEMPLATES.page, SUMMARY_TEMPLATES.edit]) {
    const html = env.render(template, { journalId: "j1", summary, labels });
    const holder = html.indexOf('data-mission-summary="j1"'),
      button = html.indexOf("data-mission-console=");
    assert.ok(holder >= 0 && button > holder, template);
  }
});

test("the page template prints every line of the view, and nothing a view-only page may not hold", () => {
  for (const [name, record, world] of states()) {
    const summary = missionSummaryView(record, world);
    const html = env.render(SUMMARY_TEMPLATES.page, { journalId: world.journal?.id, summary, labels });
    const text = strip(html);
    assert.doesNotMatch(html, /<(input|select|textarea|form|details|summary)\b/, `${name}: no input, tick or menu`);
    assert.doesNotMatch(html, /\[object Object\]|undefined|NaN/, name);
    if (summary.only) {
      assert.equal(text, summary.only, name);
      assert.doesNotMatch(html, /<(button|a|h2)\b/, `${name}: one line and nothing else`);
      continue;
    }
    const expected = [
      summary.stateLine,
      lineText(summary.status),
      ...summary.facts.map(lineText),
      ...(summary.outcome ?? []).map(lineText),
      ...(summary.plan?.scenes ?? []).map(scene => lineText(scene.line)),
      ...(summary.plan?.loose ?? []).map(lineText)
    ];
    for (const line of expected) assert.ok(text.includes(strip(line)), `${name}: ${line}\n in: ${text}`);
    const buttons = html.match(/<button\b[^>]*>/g) ?? [];
    assert.equal(buttons.length, summary.button ? 1 : 0, `${name}: at most one button`);
    if (summary.button) {
      assert.match(buttons[0], /type="button" class="sc2-action"/, name);
      assert.ok(buttons[0].includes(`data-mission-console="${summary.button.view}"`), name);
      assert.ok(html.includes(`aria-label="${summary.button.name.replace(/'/g, "&#x27;")}"`), name);
    }
    assert.equal((html.match(/class="banner"/g) ?? []).length, summary.banner ? 1 : 0, name);
  }
});

test("links are content links, map names plain text, and a drawn anchor is used when there is one", () => {
  const [, record, world] = states()[0];
  const summary = missionSummaryView(record, world);
  let html = env.render(SUMMARY_TEMPLATES.body, { summary, labels });
  assert.ok(html.includes('<a class="content-link" draggable="true" data-link data-uuid="Actor.kestrel">Kestrel</a>'));
  assert.ok(!html.includes('data-uuid="Scene.'), "a map is never a link");
  assert.ok(html.includes("Control&#x27;s office"));
  summary.facts[0][2] = {
    ...summary.facts[0][2],
    linkHtml: '<a class="content-link" data-uuid="Actor.kestrel"><i></i>Kestrel</a>'
  };
  html = env.render(SUMMARY_TEMPLATES.body, { summary, labels });
  assert.ok(html.includes('<a class="content-link" data-uuid="Actor.kestrel"><i></i>Kestrel</a>'));
});

test("the edit window says where the plan is changed and keeps the same button", () => {
  const [, record, world] = states()[0];
  const html = env.render(SUMMARY_TEMPLATES.edit, { summary: missionSummaryView(record, world), labels });
  assert.ok(strip(html).startsWith("The plan is changed in the GC Console."));
  assert.equal((html.match(/<button\b/g) ?? []).length, 1);
  assert.doesNotMatch(html, /<(input|select|textarea)\b/);
});

test("the embed card: three lines and no button; a player gets the one line", () => {
  for (const [name, record, world] of states()) {
    const card = missionEmbedView(record, world);
    const html = env.render(SUMMARY_TEMPLATES.embed, { journalId: "j1", card });
    assert.doesNotMatch(html, /<(button|input|form)\b/, name);
    if (card.only) assert.equal(strip(html), card.only, name);
    else assert.equal((html.match(/<p>/g) ?? []).length, card.lines.length, name);
  }
});
