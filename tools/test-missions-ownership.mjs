import test from "node:test";
import assert from "node:assert/strict";
import {
  ensureOptions,
  ensureOwnership,
  hidePlan,
  hideShownPages,
  ownershipNotices,
  ownershipRepairs,
  showPlan,
  shownPages,
  showToPlayers
} from "../module/apps/gc/missions/ownership.mjs";
import { ownershipHooks } from "../module/apps/gc/missions/ownership-hooks.mjs";

const INHERIT = -1,
  NONE = 0,
  LIMITED = 1,
  OBSERVER = 2,
  OWNER = 3;
const players = ["mara", "joss"];
const ENSURE_MARK = { spycraft2: { ensure: true } };
const page = (id, ownership, type = "text") => ({ id, name: id, type, ownership });
const journal = (ownership, pages, extra = {}) => ({ id: "j1", name: "Paper Moon", ownership, pages, ...extra });
const summary = (ownership = { default: NONE }) => page("sc2MissionSummry", ownership, "mission");

/** Apply repairs to a plain journal, as the Foundry layer would. */
function applied(entry, repairs) {
  const out = structuredClone(entry);
  for (const change of repairs.pages)
    Object.assign(out.pages.find(p => p.id === change._id).ownership, change.ownership);
  if (repairs.entry) Object.assign(out.ownership, repairs.entry.ownership);
  return out;
}

test("plan 4.1: a journal at the rule needs no write and a second pass after any repair finds nothing", () => {
  const steady = journal({ default: OBSERVER, gm: OWNER }, [
    summary(),
    page("Briefing", { default: OBSERVER }),
    page("Notes", { default: NONE })
  ]);
  assert.deepEqual(ownershipRepairs(steady, { players }), { entry: null, pages: [], notices: [] });
  const messy = journal({ default: LIMITED, mara: OWNER }, [
    summary({ default: OBSERVER }),
    page("Briefing", { default: INHERIT, joss: OBSERVER }),
    page("Dossier", { default: NONE, mara: INHERIT })
  ]);
  const once = applied(messy, ownershipRepairs(messy, { players }));
  assert.deepEqual(ownershipRepairs(once, { players }), { entry: null, pages: [], notices: [] });
});

test("plan 4.1: showing a page to all raises the journal's default; hiding the last shown page lowers it", () => {
  const entry = journal({ default: NONE }, [
    summary(),
    page("Briefing", { default: OBSERVER }),
    page("Notes", { default: NONE })
  ]);
  const shown = ownershipRepairs(entry, { players, cause: "page" });
  assert.deepEqual(shown.entry, { ownership: { default: OBSERVER } });
  assert.deepEqual(shown.pages, []);
  assert.deepEqual(shown.notices, []);
  const after = applied(entry, shown);
  after.pages[1].ownership.default = NONE;
  assert.deepEqual(ownershipRepairs(after, { players, cause: "page" }).entry, { ownership: { default: NONE } });
});

test("plan 4.1: a page given to one player by hand gives the journal that player's key, and only that one", () => {
  const entry = journal({ default: NONE }, [summary(), page("Dossier", { default: NONE, mara: OBSERVER })]);
  const repairs = ownershipRepairs(entry, { players, cause: "page" });
  assert.deepEqual(repairs.entry, { ownership: { mara: OBSERVER } });
  const after = applied(entry, repairs);
  after.pages[1].ownership.mara = NONE;
  assert.deepEqual(ownershipRepairs(after, { players }).entry, { ownership: { mara: NONE } });
});

test("plan 4.1: a player's own key wins over a page's default, for and against", () => {
  const entry = journal({ default: NONE }, [
    page("Briefing", { default: OBSERVER, joss: NONE }),
    page("Notes", { default: NONE, mara: OWNER })
  ]);
  const repairs = ownershipRepairs(entry, { players });
  assert.deepEqual(repairs.entry, { ownership: { default: OBSERVER, mara: OBSERVER, joss: NONE } });
  assert.deepEqual(repairs.pages, [], "an ordinary page's level is never lowered");
});

test("plan 4.1: a hand change of the journal's own ownership is set back with one warning", () => {
  const entry = journal({ default: OBSERVER, mara: OWNER }, [summary(), page("Notes", { default: NONE })]);
  const repairs = ownershipRepairs(entry, { players, cause: "entry" });
  assert.deepEqual(repairs.entry, { ownership: { default: NONE, mara: NONE } });
  assert.deepEqual(repairs.notices, [{ kind: "entry", level: "warn" }]);
  assert.deepEqual(ownershipRepairs(entry, { players, cause: "page" }).notices, [], "no notice when a page caused it");
  const limited = journal({ default: LIMITED }, [page("Briefing", { default: OBSERVER })]);
  assert.deepEqual(ownershipRepairs(limited, { players, cause: "entry" }).entry, { ownership: { default: OBSERVER } });
});

test("round 17: keys of GCs and deleted users are neither read nor written", () => {
  const entry = journal({ default: NONE, gm: OWNER, gone: OBSERVER }, [
    summary({ default: NONE, gm: OWNER }),
    page("Notes", { default: NONE, gm: OWNER, gone: INHERIT })
  ]);
  assert.deepEqual(ownershipRepairs(entry, { players, cause: "entry" }), { entry: null, pages: [], notices: [] });
  assert.deepEqual(shownPages(entry, { players }), []);
});

test("round 17: an inheriting key becomes GC only, with a notice only where players could read the page", () => {
  const quiet = journal({ default: NONE }, [page("Added", { default: INHERIT })]);
  const repairs = ownershipRepairs(quiet, { players });
  assert.deepEqual(repairs.pages, [{ _id: "Added", ownership: { default: NONE } }]);
  assert.deepEqual(repairs.notices, []);
  const imported = journal({ default: OBSERVER }, [
    page("Handout", { default: OBSERVER }),
    page("GC notes", { default: INHERIT }),
    page("Cast", {})
  ]);
  const leak = ownershipRepairs(imported, { players, cause: "page" });
  assert.deepEqual(leak.pages, [
    { _id: "GC notes", ownership: { default: NONE } },
    { _id: "Cast", ownership: { default: NONE } }
  ]);
  assert.deepEqual(leak.entry, null);
  assert.deepEqual(leak.notices, [{ kind: "inherit", level: "info", pages: ["GC notes", "Cast"] }]);
  const onePlayer = journal({ default: NONE, mara: OBSERVER }, [page("Dossier", { default: INHERIT })]);
  const lost = ownershipRepairs(onePlayer, { players });
  assert.deepEqual(lost.notices, [{ kind: "inherit", level: "info", pages: ["Dossier"] }]);
  assert.deepEqual(lost.entry, { ownership: { mara: NONE } });
});

test("plan 11.3 step 7: with inherit 'entry' every player reads what they read before", () => {
  // The levels core resolves: a player's own key, else the default; INHERIT defers to the journal the same way.
  const reads = (entry, p, id) => {
    const own = p.ownership[id] ?? p.ownership.default ?? INHERIT;
    return (own === INHERIT ? (entry.ownership[id] ?? entry.ownership.default ?? NONE) : own) >= OBSERVER;
  };
  const legacy = journal({ default: NONE, mara: OBSERVER, joss: LIMITED }, [
    page("Report", { default: INHERIT }),
    page("Annex", { default: INHERIT, joss: OBSERVER }),
    page("Private", { default: NONE, mara: INHERIT }),
    page("Open", { default: OBSERVER, mara: NONE })
  ]);
  const repairs = ownershipRepairs(legacy, { players, inherit: "entry" });
  const after = applied(legacy, repairs);
  for (const p of legacy.pages)
    for (const id of players)
      assert.equal(
        reads(
          after,
          after.pages.find(x => x.id === p.id),
          id
        ),
        reads(legacy, p, id),
        `${p.id} for ${id}`
      );
  for (const p of after.pages)
    for (const value of Object.values(p.ownership)) assert.notEqual(value, INHERIT, `${p.id} still inherits`);
  assert.deepEqual(repairs.notices, []);
  assert.deepEqual(after.ownership, { default: OBSERVER, mara: OBSERVER, joss: OBSERVER });
  assert.deepEqual(ownershipRepairs(after, { players }), { entry: null, pages: [], notices: [] });
  // A journal shared with everyone at the entry: every inheriting page stays readable.
  const shared = journal({ default: OBSERVER }, [page("Report", { default: INHERIT })]);
  assert.deepEqual(ownershipRepairs(shared, { players, inherit: "entry" }).pages, [
    { _id: "Report", ownership: { default: OBSERVER } }
  ]);
});

test("plan 4.9: the Mission summary goes back to GC only and never counts as shown", () => {
  const entry = journal({ default: NONE }, [
    summary({ default: OBSERVER, mara: OWNER, joss: NONE }),
    page("Notes", { default: NONE })
  ]);
  const repairs = ownershipRepairs(entry, { players, cause: "page" });
  assert.deepEqual(repairs.pages, [{ _id: "sc2MissionSummry", ownership: { default: NONE, mara: NONE } }]);
  assert.deepEqual(repairs.entry, null);
  assert.deepEqual(repairs.notices, [{ kind: "summary", level: "warn" }]);
  const stray = journal({ default: NONE }, [summary({ default: INHERIT })]);
  const quiet = ownershipRepairs(stray, { players });
  assert.deepEqual(quiet.pages, [{ _id: "sc2MissionSummry", ownership: { default: NONE } }]);
  assert.deepEqual(quiet.notices, []);
  assert.equal(showPlan(summary()), null);
});

test("round 17: a journal in Deleted missions is shown to nobody and its pages keep their levels", () => {
  const entry = journal(
    { default: OBSERVER, mara: OBSERVER },
    [page("Briefing", { default: OBSERVER }), page("Dossier", { default: NONE, mara: OBSERVER })],
    {
      deleted: true
    }
  );
  const repairs = ownershipRepairs(entry, { players, cause: "page" });
  assert.deepEqual(repairs.pages, []);
  assert.deepEqual(repairs.entry, { ownership: { default: NONE, mara: NONE } });
  const restored = { ...applied(entry, repairs), deleted: false };
  assert.deepEqual(ownershipRepairs(restored, { players }).entry, { ownership: { default: OBSERVER, mara: OBSERVER } });
});

test("shownPages, showPlan and hidePlan (plan 6.10's hide tick lowers defaults only)", () => {
  const entry = journal({ default: OBSERVER, mara: OBSERVER }, [
    summary(),
    page("Briefing", { default: OBSERVER, joss: NONE }),
    page("Dossier", { default: NONE, mara: OBSERVER }),
    page("Map key", { default: LIMITED }),
    page("Notes", { default: NONE })
  ]);
  assert.deepEqual(shownPages(entry, { players }), [
    { id: "Briefing", name: "Briefing", all: true, users: [], except: ["joss"] },
    { id: "Dossier", name: "Dossier", all: false, users: ["mara"], except: [] }
  ]);
  assert.deepEqual(hidePlan(entry), [{ _id: "Briefing", ownership: { default: NONE } }]);
  const hidden = applied(entry, { pages: hidePlan(entry), entry: null });
  assert.deepEqual(ownershipRepairs(hidden, { players }).entry, { ownership: { default: NONE, joss: NONE } });
  assert.deepEqual(shownPages(hidden, { players }), [
    { id: "Dossier", name: "Dossier", all: false, users: ["mara"], except: [] }
  ]);
  assert.deepEqual(showPlan(entry.pages[4]), { ownership: { default: OBSERVER } });
  assert.deepEqual(showPlan(entry.pages[4], ["mara", "joss"]), { ownership: { mara: OBSERVER, joss: OBSERVER } });
  assert.equal(showPlan(entry.pages[1]), null, "already shown");
  assert.equal(showPlan(page("Own", { default: OWNER })), null, "never lowers");
  assert.deepEqual(showPlan(entry.pages[1], ["joss"]), { ownership: { joss: OBSERVER } });
});

test("notices: one sentence each, naming what was set back and where Show to players is", () => {
  const texts = ownershipNotices(
    [
      { kind: "entry", level: "warn" },
      { kind: "summary", level: "warn" },
      { kind: "inherit", level: "info", pages: ["GC notes", "Cast"] }
    ],
    { name: "Paper Moon" }
  );
  assert.deepEqual(
    texts.map(t => t.level),
    ["warn", "warn", "info"]
  );
  assert.match(texts[0].text, /^Paper Moon's journal ownership was set back/);
  assert.match(texts[0].text, /Intel Phase/);
  assert.match(texts[1].text, /stays GC only/);
  assert.match(texts[2].text, /GC notes, Cast/);
});

/* ---------------- Foundry layer, against small fakes ---------------- */

function world({ gm = true, lead = true } = {}) {
  const log = [];
  const notes = [];
  const shows = [];
  class Journal extends Map {
    // A Foundry collection iterates its documents.
    [Symbol.iterator]() {
      return this.values();
    }
    static async show(doc, options) {
      shows.push({ id: doc.id, options });
    }
  }
  const journalCollection = new Journal();
  const users = [
    { id: "gm", isGM: true },
    { id: "gm2", isGM: true },
    { id: "mara", isGM: false },
    { id: "joss", isGM: false }
  ];
  users.activeGM = users[lead ? 0 : 1];
  globalThis.game = { user: gm ? users[0] : users[2], users, journal: journalCollection };
  globalThis.ui = {
    notifications: { warn: text => notes.push(["warn", text]), info: text => notes.push(["info", text]) }
  };
  const make = (id, name, ownership, pages) => {
    const entry = { id, name, ownership, inCompendium: false, pack: null };
    entry.pages = pages.map(p => ({
      ...p,
      parent: entry,
      async update(change, options) {
        log.push(["page", p.id, change, options]);
        Object.assign(this.ownership, change.ownership);
      },
      updateSource(change) {
        Object.assign(this.ownership, change.ownership);
      }
    }));
    entry.updateEmbeddedDocuments = async (type, updates, options) => {
      log.push(["pages", structuredClone(updates), options]);
      await Promise.resolve();
      for (const u of updates) Object.assign(entry.pages.find(p => p.id === u._id).ownership, u.ownership);
    };
    entry.update = async (change, options) => {
      log.push(["entry", structuredClone(change), options]);
      await Promise.resolve();
      Object.assign(entry.ownership, change.ownership);
    };
    journalCollection.set(id, entry);
    return entry;
  };
  return { log, notes, shows, make };
}

test("ensureOwnership writes pages then the journal, marked as its own, once for two calls at the same time", async () => {
  const w = world();
  const entry = w.make("j1", "Paper Moon", { default: NONE }, [
    summary({ default: OBSERVER }),
    page("Briefing", { default: OBSERVER })
  ]);
  const [first, second] = await Promise.all([ensureOwnership(entry, { notify: true }), ensureOwnership(entry)]);
  assert.equal(first.pages.length, 1);
  assert.deepEqual(second, { entry: null, pages: [], notices: [] });
  assert.deepEqual(
    w.log.map(l => l[0]),
    ["pages", "entry"]
  );
  assert.deepEqual(w.log[0][2], { spycraft2: { ensure: true } });
  assert.deepEqual(w.log[1][2], { spycraft2: { ensure: true } });
  assert.notEqual(w.log[0][2], w.log[1][2], "Foundry writes into its options: a new object for each write");
  assert.ok(!Object.isFrozen(ensureOptions()) && !Object.isFrozen(ensureOptions().spycraft2));
  assert.deepEqual(entry.ownership, { default: OBSERVER });
  assert.equal(w.notes.length, 1);
  assert.equal(w.notes[0][0], "warn");
});

test("plan 4.9: nothing is repaired in a compendium journal, outside game.journal, or on a player's client", async () => {
  const w = world();
  const entry = w.make("j1", "Paper Moon", { default: OBSERVER }, [page("Notes", { default: INHERIT })]);
  entry.inCompendium = true;
  assert.equal(await ensureOwnership(entry), null);
  entry.inCompendium = false;
  globalThis.game.journal.delete("j1");
  assert.equal(await ensureOwnership(entry), null);
  assert.equal(await showToPlayers(entry.pages[0]), false);
  assert.equal(await hideShownPages(entry), 0);
  const asPlayer = world({ gm: false });
  const theirs = asPlayer.make("j1", "Paper Moon", { default: OBSERVER }, [page("Notes", { default: INHERIT })]);
  assert.equal(await ensureOwnership(theirs), null);
  assert.deepEqual([...w.log, ...asPlayer.log], []);
});

test("showToPlayers sets the level, lets the journal follow, then opens the page for those players", async () => {
  const w = world();
  const entry = w.make("j1", "Paper Moon", { default: NONE }, [
    summary(),
    page("Briefing", { default: NONE }),
    page("Dossier", { default: NONE })
  ]);
  assert.equal(await showToPlayers(entry.pages[1]), true);
  assert.deepEqual(entry.pages[1].ownership, { default: OBSERVER });
  assert.deepEqual(entry.ownership, { default: OBSERVER });
  assert.deepEqual(w.shows, [{ id: "Briefing", options: { force: false, users: [] } }]);
  assert.equal(await showToPlayers(entry.pages[2], [{ id: "mara" }]), true);
  assert.deepEqual(entry.pages[2].ownership, { default: NONE, mara: OBSERVER });
  assert.deepEqual(entry.ownership, { default: OBSERVER, mara: OBSERVER });
  assert.deepEqual(w.shows[1], { id: "Dossier", options: { force: false, users: ["mara"] } });
  const before = w.log.length;
  assert.equal(await showToPlayers(entry.pages[1]), true, "showing again writes nothing and still opens it");
  assert.equal(w.log.length, before);
  assert.equal(w.shows.length, 3);
  assert.equal(await showToPlayers(entry.pages[0]), false);
  assert.equal(w.notes.at(-1)[0], "warn");
  assert.equal(w.shows.length, 3);
  assert.equal(await hideShownPages(entry, { pageIds: ["Dossier"] }), 0, "a page the dialog did not name stays shown");
  assert.equal(await hideShownPages(entry), 1);
  assert.deepEqual(entry.ownership, { default: NONE, mara: OBSERVER });
});

test("hooks: dark while the gate is off, skip the system's own writes, and only run for mission journals", () => {
  const w = world();
  const entry = w.make("j1", "Paper Moon", { default: NONE }, [page("Briefing", { default: OBSERVER })]);
  const calls = [];
  let on = false;
  let mission = true;
  const hooks = ownershipHooks({ enabled: () => on, isMission: () => mission, ensure: (e, o) => calls.push(o) });
  const fresh = {
    type: "text",
    parent: entry,
    ownership: {},
    updateSource: c => Object.assign(fresh.ownership, c.ownership)
  };
  const all = () => {
    hooks.preCreateJournalEntryPage(fresh, {}, {}, "gm");
    hooks.createJournalEntryPage(entry.pages[0], {}, "gm");
    hooks.deleteJournalEntryPage(entry.pages[0], {}, "gm");
    hooks.updateJournalEntryPage(entry.pages[0], { ownership: {} }, {}, "gm");
    hooks.createJournalEntry(entry, {}, "gm");
    hooks.updateJournalEntry(entry, { ownership: {} }, {}, "gm");
  };
  all();
  assert.deepEqual([calls, fresh.ownership], [[], {}], "gate off");
  on = true;
  mission = false;
  all();
  assert.deepEqual([calls, fresh.ownership], [[], {}], "not a mission");
  mission = true;
  hooks.updateJournalEntry(entry, { ownership: {} }, ensureOptions(), "gm");
  hooks.updateJournalEntryPage(entry.pages[0], { ownership: {} }, ensureOptions(), "gm");
  hooks.updateJournalEntryPage(entry.pages[0], { name: "x" }, {}, "gm");
  hooks.updateJournalEntry(entry, { name: "x" }, {}, "gm");
  assert.deepEqual(calls, [], "own writes and unrelated changes");
  all();
  assert.deepEqual(fresh.ownership, { default: NONE }, "a hand-added page starts GC only");
  assert.deepEqual(
    calls.map(c => c.cause),
    ["page", "page", "page", "page", "entry"]
  );
  assert.ok(calls.every(c => c.notify === true));
  hooks.updateJournalEntry(entry, { folder: "f" }, {}, "mara");
  hooks.updateJournalEntry(entry, { pages: [] }, {}, "gm2");
  assert.deepEqual(
    calls.slice(-2).map(c => [c.cause, c.notify]),
    [
      ["page", false],
      ["page", false]
    ]
  );
  const kept = {
    type: "text",
    parent: entry,
    ownership: { default: OBSERVER },
    updateSource: () => assert.fail("kept")
  };
  hooks.preCreateJournalEntryPage(kept, { ownership: { default: OBSERVER } }, {}, "gm");
  const own = {
    type: "mission",
    parent: entry,
    ownership: {},
    updateSource: c => Object.assign(own.ownership, c.ownership)
  };
  hooks.preCreateJournalEntryPage(own, {}, {}, "gm");
  assert.deepEqual(own.ownership, { default: NONE }, "a summary made without a level never inherits");
  const marked = { type: "mission", parent: entry, updateSource: () => assert.fail("the system's own write") };
  hooks.preCreateJournalEntryPage(marked, {}, ENSURE_MARK, "gm");
});

test("hooks: a GC who does not lead writes nothing and is told what the lead sets back", () => {
  const w = world({ lead: false });
  const entry = w.make("j1", "Paper Moon", { default: OBSERVER }, [page("Notes", { default: NONE })]);
  const calls = [];
  const hooks = ownershipHooks({
    enabled: () => true,
    isMission: () => true,
    ensure: () => calls.push(1)
  });
  hooks.updateJournalEntry(entry, { ownership: { default: OBSERVER } }, {}, "gm");
  assert.deepEqual(calls, []);
  assert.equal(w.notes.length, 1);
  assert.match(w.notes[0][1], /set back/);
  hooks.updateJournalEntry(entry, { ownership: { default: OBSERVER } }, {}, "gm2");
  assert.equal(w.notes.length, 1, "someone else's change: no notice here");
  assert.deepEqual(w.log, []);
});

test("round 17: the Foundry layer reads Deleted missions from the journal's folder, at any depth", async () => {
  const w = world();
  const entry = w.make("j1", "Paper Moon", { default: OBSERVER }, [page("Briefing", { default: OBSERVER })]);
  entry.folder = { flags: {}, folder: { flags: { spycraft2: { deletedMissions: true } } } };
  await ensureOwnership(entry);
  assert.deepEqual(entry.ownership, { default: NONE });
  assert.deepEqual(entry.pages[0].ownership, { default: OBSERVER });
  entry.folder = null;
  await ensureOwnership(entry);
  assert.deepEqual(entry.ownership, { default: OBSERVER });
});

test("review: a journal's own inheriting user key defers to its default, as core reads it", () => {
  const legacy = journal({ default: OBSERVER, mara: INHERIT }, [page("Report", { default: INHERIT })]);
  const repairs = ownershipRepairs(legacy, { players, inherit: "entry" });
  assert.deepEqual(repairs.pages, [{ _id: "Report", ownership: { default: OBSERVER, mara: OBSERVER } }]);
  assert.deepEqual(applied(legacy, repairs).ownership, { default: OBSERVER, mara: OBSERVER });
});

test("review: Show to players refuses a journal in Deleted missions and changes nothing", async () => {
  const w = world();
  const entry = w.make("j1", "Paper Moon", { default: NONE }, [page("Briefing", { default: NONE })]);
  entry.folder = { flags: { spycraft2: { deletedMissions: true } } };
  assert.equal(await showToPlayers(entry.pages[0]), false);
  assert.deepEqual([w.log, w.shows, entry.pages[0].ownership], [[], [], { default: NONE }]);
});

test("review: moving or flagging a journal folder applies the rule to every mission journal inside it", () => {
  const w = world();
  const bin = { type: "JournalEntry", flags: { spycraft2: { deletedMissions: true } }, folder: null };
  const arc = { type: "JournalEntry", flags: {}, folder: bin };
  const inside = w.make("j1", "Paper Moon", { default: OBSERVER }, [page("Briefing", { default: OBSERVER })]);
  const deep = w.make("j2", "Salt Line", { default: NONE }, []);
  const outside = w.make("j3", "Cold Lantern", { default: NONE }, []);
  inside.folder = arc;
  deep.folder = { type: "JournalEntry", flags: {}, folder: arc };
  outside.folder = null;
  const calls = [];
  let on = true;
  const hooks = ownershipHooks({ enabled: () => on, isMission: e => e !== deep, ensure: e => calls.push(e.id) });
  hooks.updateFolder(arc, { folder: "bin" }, {}, "gm");
  assert.deepEqual(calls, ["j1"], "mission journals inside only");
  hooks.updateFolder(arc, { flags: { spycraft2: { deletedMissions: true } } }, {}, "gm");
  assert.deepEqual(calls, ["j1", "j1"]);
  hooks.updateFolder(arc, { name: "Arc" }, {}, "gm");
  hooks.updateFolder({ ...arc, type: "Actor" }, { folder: "bin" }, {}, "gm");
  on = false;
  hooks.updateFolder(arc, { folder: "bin" }, {}, "gm");
  assert.deepEqual(calls, ["j1", "j1"], "a rename, another folder type and a closed gate do nothing");
});

test("review: a journal deleted while its pages are written gets no second write and no notice", async () => {
  const w = world();
  const entry = w.make("j1", "Paper Moon", { default: OBSERVER }, [summary({ default: OBSERVER })]);
  const write = entry.updateEmbeddedDocuments;
  entry.updateEmbeddedDocuments = async (...args) => {
    await write(...args);
    globalThis.game.journal.delete("j1");
  };
  assert.equal(await ensureOwnership(entry, { cause: "entry", notify: true }), null);
  assert.deepEqual(
    w.log.map(l => l[0]),
    ["pages"]
  );
  assert.deepEqual(w.notes, []);
});
