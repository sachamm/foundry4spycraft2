/**
 * The Mission summary's upkeep against a stubbed Foundry: the order and marks of the repair's writes, the
 * per-journal queue, the ownership modes, and the sheet's small helpers (the console button, the template context).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { MISSION_PAGE_ID, MISSION_PAGE_TYPE } from "../module/apps/gc/missions/summary-page/constants.mjs";
import { ensureMissionPage, ensureMissionPages } from "../module/apps/gc/missions/summary-page/ensure.mjs";
import { registerSummaryReconcile } from "../module/apps/gc/missions/summary-page/hooks.mjs";
import {
  bindConsoleButton,
  openMissionConsole,
  summaryContext
} from "../module/apps/gc/missions/summary-page/sheet.mjs";
import { withAnchors } from "../module/apps/gc/missions/summary-page/context.mjs";

/** A journal that records every embedded write and carries it out on its own page list. */
function journalOf(id, pages, { record = { code: "PM" }, slow = false } = {}) {
  const writes = [];
  const wait = () => (slow ? new Promise(resolve => setTimeout(resolve, 5)) : Promise.resolve());
  const journal = {
    id,
    name: "Paper Moon",
    ownership: { default: 0 },
    flags: record ? { spycraft2: { mission: record } } : {},
    pages: pages.map(page => ({ ownership: { default: 0 }, ...page })),
    writes,
    async deleteEmbeddedDocuments(type, ids, options) {
      writes.push(["delete", ids, options]);
      await wait();
      journal.pages = journal.pages.filter(page => !ids.includes(page.id));
    },
    async createEmbeddedDocuments(type, data, options) {
      writes.push(["create", data, options]);
      await wait();
      journal.pages.push(...data.map(entry => ({ ...entry, id: entry._id })));
    },
    async updateEmbeddedDocuments(type, updates, options) {
      writes.push(["update", updates, options]);
      await wait();
      for (const change of updates) Object.assign(journal.pages.find(page => page.id === change._id) ?? {}, change);
    },
    async update(change, options) {
      writes.push(["entry", change, options]);
    }
  };
  return journal;
}

async function withWorld(journals, run, { on = true, lead = true } = {}) {
  const prior = globalThis.game;
  const user = { id: "ana", isGM: true };
  const list = [...journals];
  list.get = id => journals.find(journal => journal.id === id);
  globalThis.game = {
    user,
    users: Object.assign([user], { activeGM: lead ? user : { id: "ben" } }),
    journal: list,
    settings: { get: (scope, key) => (key === "missionsNext" ? on : {}) }
  };
  try {
    return await run();
  } finally {
    globalThis.game = prior;
  }
}

const kinds = journal => journal.writes.map(([kind]) => kind);
const marked = journal => journal.writes.every(([, , options]) => options?.spycraft2?.ensure === true);

test("the repair deletes, creates under the fixed id, then updates, each write marked as the system's own", async () => {
  // A page of another type sits under the summary's id, and a stray summary beside it.
  const journal = journalOf("j1", [
    { id: MISSION_PAGE_ID, type: "text", name: "Notes", sort: 100000 },
    { id: "strayStrayStray00", type: MISSION_PAGE_TYPE, name: "Dossier", sort: 300000 }
  ]);
  await withWorld([journal], async () => {
    const repairs = await ensureMissionPage(journal, { ownership: "never" });
    assert.deepEqual(kinds(journal), ["delete", "create"]);
    assert.deepEqual(journal.writes[0][1].sort(), [MISSION_PAGE_ID, "strayStrayStray00"].sort());
    assert.equal(journal.writes[1][2].keepId, true);
    assert.equal(journal.writes[1][1][0]._id, MISSION_PAGE_ID);
    assert.equal(journal.writes[1][1][0].name, "Dossier");
    assert.ok(marked(journal));
    // Each write has an options object of its own: Foundry writes into it.
    assert.notEqual(journal.writes[0][2], journal.writes[1][2]);
    assert.equal(repairs.create.length, 1);
    // A second run finds nothing.
    journal.writes.length = 0;
    await ensureMissionPage(journal, { ownership: "never" });
    assert.deepEqual(journal.writes, []);
  });
});

test("a summary a player can read is set back to GC only by an update", async () => {
  const journal = journalOf("j1", [
    { id: MISSION_PAGE_ID, type: MISSION_PAGE_TYPE, name: "Mission summary", ownership: { default: 0, ben: 2 } }
  ]);
  await withWorld([journal], async () => {
    await ensureMissionPage(journal, { ownership: "never" });
    assert.deepEqual(kinds(journal), ["update"]);
    assert.deepEqual(journal.writes[0][1], [{ _id: MISSION_PAGE_ID, ownership: { default: 0, ben: 0 } }]);
  });
});

test("two calls for one journal run one after the other, so the second finds nothing left", async () => {
  const journal = journalOf("j1", [], { slow: true });
  await withWorld([journal], async () => {
    const [first, second] = await Promise.all([
      ensureMissionPage(journal, { ownership: "never" }),
      ensureMissionPage(journal, { ownership: "never" })
    ]);
    assert.equal(first.create.length, 1);
    assert.equal(second.create.length, 0);
    assert.deepEqual(kinds(journal), ["create"]);
  });
});

test("only the lead GC repairs, only with the missions code on, only world journals", async () => {
  const journal = journalOf("j1", []);
  assert.equal(await withWorld([journal], () => ensureMissionPage(journal), { lead: false }), null);
  assert.equal(await withWorld([journal], () => ensureMissionPage(journal), { on: false }), null);
  assert.equal(await withWorld([], () => ensureMissionPage(journal)), null);
  assert.equal(await withWorld([journal], () => ensureMissionPages(), { on: false }), 0);
  assert.deepEqual(journal.writes, []);
});

test("the ownership rule follows a repair, or every run, or never, as asked", async () => {
  // A journal a player may read: the ownership rule has something to write, on top of the summary's creation.
  const fresh = () => Object.assign(journalOf("j1", []), { ownership: { default: 2 } });
  const after = async (options, repairFirst) => {
    const journal = fresh();
    return withWorld([journal], async () => {
      if (repairFirst) await ensureMissionPage(journal, { ownership: "never" });
      journal.writes.length = 0;
      await ensureMissionPage(journal, options);
      return kinds(journal);
    });
  };
  const always = await after({}, true),
    ifRepairedClean = await after({ ownership: "ifRepaired" }, true),
    ifRepairedDirty = await after({ ownership: "ifRepaired" }, false),
    never = await after({ ownership: "never" }, false);
  assert.deepEqual(never, ["create"]);
  assert.deepEqual(ifRepairedClean, []);
  assert.equal(ifRepairedDirty[0], "create");
  assert.ok(ifRepairedDirty.length > 1, "the ownership rule wrote after the repair");
  assert.ok(always.length > 0, "the ownership rule runs on a journal that needed no repair");
});

test("every mission journal and every journal holding a summary is repaired, and counted", async () => {
  const mission = journalOf("j1", []),
    fine = journalOf("j2", [{ id: MISSION_PAGE_ID, type: MISSION_PAGE_TYPE, name: "Mission summary" }]),
    notes = journalOf("j3", [{ id: "p1", type: "text", name: "Notes" }], { record: null }),
    orphan = journalOf("j4", [{ id: MISSION_PAGE_ID, type: MISSION_PAGE_TYPE, name: "Mission summary" }], {
      record: null
    });
  await withWorld([mission, fine, notes, orphan], async () => {
    assert.equal(await ensureMissionPages(), 2);
    assert.equal(kinds(mission)[0], "create");
    assert.deepEqual(kinds(notes), []);
    // A summary in a journal that is no mission goes.
    assert.deepEqual(kinds(orphan), ["delete"]);
    assert.ok(!kinds(fine).includes("create") && !kinds(fine).includes("delete"));
  });
});

// ---------------------------------------------------------------------------------------------------------------

/** The least of an element that `bindConsoleButton` uses. */
function element({ dataset = {}, parent = null } = {}) {
  const listeners = [];
  const node = {
    dataset,
    parent,
    addEventListener: (name, handler) => listeners.push(handler),
    contains: other => {
      for (let at = other; at; at = at.parent) if (at === node) return true;
      return false;
    },
    closest(selector) {
      const wanted = selector.includes("data-mission-console") ? "missionConsole" : "missionSummary";
      for (let at = node; at; at = at.parent) if (wanted in at.dataset) return at;
      return null;
    },
    click: target => listeners.forEach(handler => handler({ target, preventDefault() {} }))
  };
  return node;
}

async function withConsole(run) {
  const prior = globalThis.game;
  const calls = [];
  const gc = { open: () => calls.push(["open"]), missions: {} };
  globalThis.game = { spycraft2: { gc } };
  try {
    return await run(calls, gc);
  } finally {
    globalThis.game = prior;
  }
}

test("the console button opens the new console on its mission and view, and today's console until then", async () => {
  await withConsole((calls, gc) => {
    openMissionConsole({ missionId: "j1", view: "prep" });
    assert.deepEqual(calls, [["open"]]);
    gc.missions.openConsole = target => calls.push(["openConsole", target]);
    openMissionConsole({ missionId: "j1", view: "prep" });
    assert.deepEqual(calls[1], ["openConsole", { missionId: "j1", view: "prep" }]);
  });
});

test("one listener per root finds the mission from the button's holder, or from the root", async () => {
  await withConsole((calls, gc) => {
    gc.missions.openConsole = target => calls.push(target);
    const root = element({ dataset: { missionSummary: "rootId" } }),
      holder = element({ dataset: { missionSummary: "j1" }, parent: root }),
      inHolder = element({ dataset: { missionConsole: "play" }, parent: holder }),
      loose = element({ dataset: { missionConsole: "prep" }, parent: root }),
      text = element({ parent: holder });
    bindConsoleButton(root);
    // Binding again adds no second listener.
    bindConsoleButton(root);
    root.click(inHolder);
    root.click(loose);
    root.click(text);
    // A button outside the root is not ours.
    root.click(element({ dataset: { missionConsole: "prep" } }));
    assert.deepEqual(calls, [
      { missionId: "j1", view: "play" },
      { missionId: "rootId", view: "prep" }
    ]);
    assert.doesNotThrow(() => bindConsoleButton(null));
  });
});

test("the template context: a core content link where Foundry draws one, and the journal's id", async () => {
  const prior = { game: globalThis.game, find: globalThis.fromUuidSync };
  globalThis.fromUuidSync = uuid =>
    uuid === "Actor.kray" ? { toAnchor: ({ name }) => ({ outerHTML: `<a class="content-link">${name}</a>` }) } : null;
  try {
    const parts = withAnchors({
      line: [
        { uuid: "Actor.kray", text: "Dr. Kray" },
        { uuid: "Actor.gone", text: "X" }
      ]
    });
    assert.equal(parts.line[0].linkHtml, '<a class="content-link">Dr. Kray</a>');
    assert.equal(parts.line[1].linkHtml, undefined);
    // A page whose journal is no mission still gets a context: one line, and its journal's id.
    globalThis.game = { user: { isGM: true }, settings: { get: () => ({}) } };
    const context = summaryContext({ parent: { id: "j9", name: "Notes", flags: {}, pages: [] } });
    assert.equal(context.journalId, "j9");
    assert.equal(context.summary.only, "This journal is not a mission.");
    assert.equal(summaryContext(null).journalId, "");
  } finally {
    globalThis.game = prior.game;
    globalThis.fromUuidSync = prior.find;
  }
});

test("after each full repair of the missions the summaries are checked, and a failure there is only reported", async () => {
  const listeners = new Set();
  const on = fn => (listeners.add(fn), () => listeners.delete(fn));
  let runs = 0;
  const off = registerSummaryReconcile(on, { ensure: async () => (runs += 1) });
  assert.equal(listeners.size, 1);
  for (const listener of listeners) await listener({ status: "done" });
  assert.equal(runs, 1);
  off();
  assert.equal(listeners.size, 0);

  const errors = [];
  const prior = console.error;
  console.error = (...args) => errors.push(args);
  try {
    registerSummaryReconcile(on, {
      ensure: () => {
        throw new Error("no journals");
      }
    });

    // The write path does not wait on a listener, and nothing it gets back may reject.
    for (const listener of listeners) await listener({ status: "done" });
    assert.equal(errors.length, 1);
  } finally {
    console.error = prior;
  }
});
