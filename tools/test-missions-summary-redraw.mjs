/**
 * The Mission summary's redraw list (design 6.12, "Redraw: one list"): what asks for a redraw, the 250 ms
 * throttle, "unchanged HTML touches nothing", and a selection holding a redraw back. The DOM half (writing the
 * HTML, focus) is in the layout tests.
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  actorChangeCounts,
  createRedrawRegistry,
  currentPage,
  flagsChanged,
  redrawHooks,
  REDRAW_DELAY
} from "../module/apps/gc/missions/summary-page/redraw.mjs";

/** A registry with a hand-run clock and a selection the test controls. */
function bench() {
  const state = {
    timers: [],
    applied: [],
    rendered: 0,
    html: {},
    gone: new Set(),
    selected: new Set(),
    onSelection: []
  };
  const registry = createRedrawRegistry({
    render: async view => ((state.rendered += 1), state.html[view.id] ?? ""),
    apply: (view, html) => state.applied.push([view.id, html]),
    connected: view => !state.gone.has(view.id),
    selecting: view => state.selected.has(view.id),
    onSelectionChange: fn => state.onSelection.push(fn),
    setTimer: (fn, ms) => state.timers.push({ fn, ms })
  });
  const tick = async () => {
    for (const timer of state.timers.splice(0)) timer.fn();
    await registry.settled();
  };
  return { state, registry, tick };
}
const view = (id, extra = {}) => ({ id, kind: "view", journalId: "j1", team: [], html: "old", ...extra });

test("requests within the delay are one redraw, written only where the HTML changed", async () => {
  const { state, registry, tick } = bench();
  registry.add(view("a"));
  registry.add(view("b"));
  state.html = { a: "new", b: "old" };
  registry.request();
  registry.request();
  registry.request();
  assert.equal(state.timers.length, 1);
  assert.equal(state.timers[0].ms, REDRAW_DELAY);
  assert.equal(REDRAW_DELAY, 250);
  await tick();
  assert.deepEqual(state.applied, [["a", "new"]], "b's HTML is unchanged, so it is not touched");
  assert.equal(state.rendered, 2);
  // Nothing asked, nothing rendered.
  await tick();
  assert.equal(state.rendered, 2);
  // The same HTML again touches nothing.
  registry.request();
  await tick();
  assert.deepEqual(state.applied, [["a", "new"]]);
});

test("a request names the views it is for", async () => {
  const { state, registry, tick } = bench();
  registry.add(view("a", { team: ["kestrel"] }));
  registry.add(view("b", { team: ["gannet"] }));
  state.html = { a: "new", b: "new" };
  registry.request(entry => entry.team.includes("gannet"));
  await tick();
  assert.deepEqual(state.applied, [["b", "new"]]);
  registry.request(() => false);
  assert.equal(state.timers.length, 0, "no match, no timer");
});

test("a selection inside a view holds its redraw until the selection changes", async () => {
  const { state, registry, tick } = bench();
  registry.add(view("a"));
  registry.add(view("b"));
  state.html = { a: "new", b: "new" };
  state.selected.add("a");
  registry.request();
  await tick();
  assert.deepEqual(state.applied, [["b", "new"]], "the reader keeps the older page");
  assert.equal(state.onSelection.length, 1);
  // More changes while it waits add no second listener.
  state.html.a = "newer";
  registry.request();
  await tick();
  assert.equal(state.onSelection.length, 1);
  assert.equal(state.applied.length, 1);
  state.selected.delete("a");
  state.onSelection.shift()();
  await tick();
  assert.deepEqual(state.applied.at(-1), ["a", "newer"]);
});

test("a view that left the document, or was taken off the list, is dropped", async () => {
  const { state, registry, tick } = bench();
  const remove = registry.add(view("a"));
  registry.add(view("b"));
  state.html = { a: "new", b: "new" };
  state.gone.add("b");
  remove();
  registry.request();
  await tick();
  assert.deepEqual(state.applied, []);
  assert.equal(registry.size, 0);
});

test("a failing render is reported and the next redraw still runs", async () => {
  const errors = [],
    timers = [],
    applied = [];
  let fail = true;
  const registry = createRedrawRegistry({
    render: async () => {
      if (fail) throw new RangeError("template");
      return "new";
    },
    apply: (entry, html) => applied.push(html),
    setTimer: fn => timers.push(fn),
    report: error => errors.push(error.message)
  });
  registry.add(view("a"));
  registry.request();
  timers.shift()();
  await registry.settled();
  assert.deepEqual(errors, ["template"]);
  fail = false;
  registry.request();
  timers.shift()();
  await registry.settled();
  assert.deepEqual(applied, ["new"]);
});

test("of an agent's changes only a name and the reward ledger count", () => {
  assert.ok(actorChangeCounts({ name: "Kestrel" }));
  assert.ok(actorChangeCounts({ system: { codename: "Kite" } }));
  assert.ok(actorChangeCounts({ system: { missionXPRewards: { p1: {} } } }));
  assert.ok(actorChangeCounts({ system: { "-=missionXPRewards": null } }));
  for (const changes of [
    { system: { wounds: { value: 3 } } },
    { system: { vitality: { value: 0 } } },
    { system: { actionDice: { value: 2 } } },
    { flags: { spycraft2: { downtimeFrom: {} } } },
    { img: "x.webp" },
    {},
    null
  ])
    assert.equal(actorChangeCounts(changes), false, JSON.stringify(changes));
});

function hooked({ on = true } = {}) {
  const requests = [];
  const views = [
    { kind: "view", team: ["kestrel", "gannet"] },
    { kind: "view", team: ["tinker"] },
    { kind: "embed", team: [] }
  ];
  const handlers = redrawHooks({
    registry: { request: (matches = () => true) => requests.push(views.filter(matches).length) },
    enabled: () => on,
    isMission: entry => entry?.mission === true,
    wasMission: entry => entry?.mission === true
  });
  return { handlers, requests };
}
const mission = { mission: true };

test("what redraws every summary: a mission journal's flag, name or folder, one made or deleted, four settings", () => {
  const { handlers, requests } = hooked();
  handlers.updateJournalEntry(mission, { flags: { spycraft2: { mission: { rev: 4 } } } });
  handlers.updateJournalEntry(mission, { name: "Paper Moon II" });
  handlers.updateJournalEntry(mission, { folder: "deletedFolder" });
  handlers.createJournalEntry(mission);
  handlers.deleteJournalEntry(mission);
  for (const key of ["mission", "sceneState", "campaign", "seasons"])
    handlers.updateSetting({ key: `spycraft2.${key}` });
  handlers.createSetting({ key: "spycraft2.seasons" });
  // A journal that has just lost its record.
  handlers.updateJournalEntry({ mission: false }, { flags: { spycraft2: { "-=mission": null } } });
  assert.deepEqual(requests, Array(11).fill(3));
});

test("what redraws nothing: other journals, other settings, core time, fights, chat", () => {
  const { handlers, requests } = hooked();
  handlers.updateJournalEntry({ mission: false }, { name: "Handouts" });
  handlers.updateJournalEntry(mission, { ownership: { default: 2 } });
  handlers.updateJournalEntry(mission, { sort: 5 });
  handlers.createJournalEntry({ mission: false });
  handlers.deleteJournalEntry({ mission: false });
  handlers.updateSetting({ key: "spycraft2.usagePeriods" });
  handlers.updateSetting({ key: "spycraft2.gcActionDice" });
  handlers.updateSetting({ key: "core.time" });
  handlers.updateActor({ id: "kestrel" }, { system: { wounds: { value: 2 } } });
  handlers.updateItem({ type: "weapon", parent: { documentName: "Actor", id: "kestrel" } });
  assert.deepEqual(requests, []);
  assert.deepEqual(Object.keys(handlers).sort(), [
    "createActor",
    "createItem",
    "createJournalEntry",
    "createJournalEntryPage",
    "createScene",
    "createSetting",
    "deleteActor",
    "deleteItem",
    "deleteJournalEntry",
    "deleteJournalEntryPage",
    "deleteScene",
    "updateActor",
    "updateItem",
    "updateJournalEntry",
    "updateJournalEntryPage",
    "updateSetting",
    "updateWorldTime"
  ]);
});

test("an agent's name, level or reward redraws the full views of that team only, never a card", () => {
  const { handlers, requests } = hooked();
  handlers.updateActor({ id: "kestrel" }, { name: "Kestrel II" });
  handlers.updateActor({ id: "tinker" }, { system: { missionXPRewards: {} } });
  handlers.deleteActor({ id: "gannet" });
  handlers.updateItem({ type: "class", parent: { documentName: "Actor", id: "kestrel" } });
  handlers.updateActor({ id: "stranger" }, { name: "Nobody" });
  // A deleted actor may also be an antagonist row's: every full view, and still no card.
  assert.deepEqual(requests, [1, 1, 2, 1, 0]);
});

test("every trigger returns at once while the missions code is switched off", () => {
  const { handlers, requests } = hooked({ on: false });
  handlers.updateJournalEntry(mission, { name: "x" });
  handlers.createJournalEntry(mission);
  handlers.deleteJournalEntry(mission);
  handlers.updateSetting({ key: "spycraft2.mission" });
  handlers.updateActor({ id: "kestrel" }, { name: "x" });
  handlers.deleteActor({ id: "kestrel" });
  handlers.deleteItem({ type: "class", parent: { documentName: "Actor", id: "kestrel" } });
  handlers.createActor({ id: "kestrel" });
  handlers.createScene({ id: "s1" });
  handlers.updateWorldTime();
  handlers.updateJournalEntryPage({ parent: mission }, {});
  assert.deepEqual(requests, []);
});

test("a request made while a view's template renders is not lost", async () => {
  const state = { timers: [], applied: [], pending: [] };
  const registry = createRedrawRegistry({
    render: () => new Promise(resolve => state.pending.push(resolve)),
    apply: (view, html) => state.applied.push(html),
    setTimer: fn => state.timers.push(fn)
  });
  registry.add({ id: "a", kind: "view", journalId: "j1", team: [], html: "old" });
  registry.request();
  state.timers.splice(0).forEach(fn => fn());
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(state.pending.length, 1, "the first render is under way");
  // A second change arrives before the first render is back.
  registry.request();
  state.pending.shift()("first");
  state.timers.splice(0).forEach(fn => fn());
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(state.pending.length, 1, "the second flush renders again");
  state.pending.shift()("second");
  await registry.settled();
  assert.deepEqual(state.applied, ["first", "second"]);
});

test("a team agent added while the page is open is followed", () => {
  const record = { team: ["kestrel"] };
  const asked = [];
  const open = {
    kind: "view",
    get team() {
      return [...record.team];
    }
  };
  const handlers = redrawHooks({ registry: { request: matches => asked.push(matches(open)) }, enabled: () => true });
  handlers.updateActor({ id: "gannet" }, { name: "Gannet" });
  record.team.push("gannet");
  handlers.updateActor({ id: "gannet" }, { name: "Gannet" });
  assert.deepEqual(asked, [false, true]);
});

test("a view that cannot be drawn does not hold up the others, and is tried again", async () => {
  const state = { timers: [], applied: [], fail: true, errors: 0 };
  const priorError = console.error;
  console.error = () => (state.errors += 1);
  try {
    const registry = createRedrawRegistry({
      render: async entry => `${entry.id} new`,
      apply: (entry, html) => {
        if (entry.id === "a" && state.fail) throw new Error("write failed");
        state.applied.push(html);
      },
      setTimer: fn => state.timers.push(fn)
    });
    const a = { id: "a", kind: "view", journalId: "j1", team: [], html: "old" };
    registry.add(a);
    registry.add({ id: "b", kind: "view", journalId: "j1", team: [], html: "old" });
    registry.request();
    state.timers.splice(0).forEach(fn => fn());
    await registry.settled();
    assert.deepEqual(state.applied, ["b new"]);
    assert.equal(a.html, "old", "what was not written is not remembered as shown");
    assert.equal(state.errors, 1);
    state.fail = false;
    registry.request();
    state.timers.splice(0).forEach(fn => fn());
    await registry.settled();
    assert.deepEqual(state.applied, ["b new", "a new"]);
  } finally {
    console.error = priorError;
  }
});

test("a view that left the document while its template rendered is dropped", async () => {
  const state = { timers: [], applied: [], gone: false };
  const registry = createRedrawRegistry({
    render: async () => ((state.gone = true), "new"),
    apply: (entry, html) => state.applied.push(html),
    connected: () => !state.gone,
    setTimer: fn => state.timers.push(fn)
  });
  registry.add({ id: "a", kind: "view", journalId: "j1", team: [], html: "old" });
  registry.request();
  state.timers.splice(0).forEach(fn => fn());
  await registry.settled();
  assert.deepEqual(state.applied, []);
  assert.equal(registry.size, 0);
});

test("a journal's flags count as changed when a whole namespace goes or is replaced", () => {
  for (const changes of [
    { flags: { spycraft2: { mission: {} } } },
    { flags: { "-=spycraft2": null } },
    { flags: { "==spycraft2": {} } },
    { "-=flags": null },
    { "==flags": {} }
  ])
    assert.equal(flagsChanged(changes), true, JSON.stringify(changes));
  for (const changes of [null, {}, { name: "x" }, { flags: { other: {} } }, { flags: null }])
    assert.equal(flagsChanged(changes), false, JSON.stringify(changes));
  // A journal that has just stopped being a mission still redraws its open summary.
  const asked = [];
  const handlers = redrawHooks({
    registry: { request: () => asked.push(true) },
    enabled: () => true,
    isMission: () => false
  });
  handlers.updateJournalEntry({ id: "j1" }, { flags: { "-=spycraft2": null } });
  handlers.updateJournalEntry({ id: "j1" }, { name: "Notes" });
  assert.equal(asked.length, 1);
});

test("a selection is waited on in each view's own document", async () => {
  const state = { timers: [], applied: [], selected: new Set(["a", "b"]), listeners: [] };
  const registry = createRedrawRegistry({
    render: async () => "new",
    apply: entry => state.applied.push(entry.id),
    selecting: entry => state.selected.has(entry.id),
    scope: entry => entry.doc,
    onSelectionChange: (fn, entry) => state.listeners.push({ fn, doc: entry.doc }),
    setTimer: fn => state.timers.push(fn)
  });
  const run = async () => {
    state.timers.splice(0).forEach(fn => fn());
    await registry.settled();
  };
  registry.add({ id: "a", doc: "main", kind: "view", team: [], html: "old" });
  registry.add({ id: "b", doc: "popout", kind: "view", team: [], html: "old" });
  registry.add({ id: "c", doc: "popout", kind: "view", team: [], html: "old" });
  registry.request();
  await run();
  assert.deepEqual(state.applied, ["c"]);
  assert.deepEqual(
    state.listeners.map(entry => entry.doc),
    ["main", "popout"],
    "one listener per document"
  );
  // The selection in the popped-out window goes: its view is redrawn, the other still waits.
  state.selected.delete("b");
  state.listeners.find(entry => entry.doc === "popout").fn();
  await run();
  assert.deepEqual(state.applied, ["c", "b"]);
});

test("a level gained in a class the agent already has redraws its mission's page", () => {
  assert.equal(actorChangeCounts({ system: { progression: [{ classId: "soldier" }] } }), true);
  assert.equal(actorChangeCounts({ system: { wounds: { value: 3 } } }), false);
});

test("a view whose team cannot be read does not keep the others from being asked", async () => {
  const state = { timers: [], applied: [], errors: 0 };
  const priorError = console.error;
  console.error = () => (state.errors += 1);
  try {
    const registry = createRedrawRegistry({
      render: async () => "new",
      apply: entry => state.applied.push(entry.id),
      setTimer: fn => state.timers.push(fn)
    });
    registry.add({ id: "bad", kind: "view", team: null, html: "old" });
    registry.add({ id: "good", kind: "view", team: ["gannet"], html: "old" });
    registry.request(entry => entry.team.includes("gannet"));
    state.timers.splice(0).forEach(fn => fn());
    await registry.settled();
    assert.deepEqual(state.applied, ["good"]);
    assert.equal(state.errors, 1);
  } finally {
    console.error = priorError;
  }
});

test("closed views leave the list when another view joins", () => {
  const gone = new Set();
  const registry = createRedrawRegistry({
    render: async () => "",
    apply() {},
    connected: entry => !gone.has(entry.id)
  });
  registry.add({ id: "a" });
  registry.add({ id: "b" });
  gone.add("a");
  registry.add({ id: "c" });
  assert.equal(registry.size, 2);
});

test("an actor restored under its id redraws the full pages: a team agent's name or an antagonist is back", () => {
  const asked = [];
  const open = { kind: "view", team: ["kestrel"] };
  const handlers = redrawHooks({ registry: { request: matches => asked.push(matches(open)) }, enabled: () => true });
  handlers.createActor({ id: "kestrel" });
  handlers.createActor({ id: "stranger" });
  assert.deepEqual(asked, [true, true]);
  const off = redrawHooks({ registry: { request: () => asked.push("off") }, enabled: () => false });
  off.createActor({ id: "kestrel" });
  assert.equal(asked.length, 2);
});

test("a view of a world journal draws from the journal the world holds now, and from nothing once it is gone", () => {
  const journal = flags => {
    const entry = { id: "j1", flags };
    entry.pages = new Map([["p1", { id: "p1", type: "mission", parent: entry }]]);
    return entry;
  };
  const first = journal({ rev: 1 });
  const journals = new Map([["j1", first]]);
  const view = { page: first.pages.get("p1"), journalId: "j1", pageId: "p1", world: true };
  assert.equal(currentPage(view, journals, "mission").parent.flags.rev, 1);
  // Deleted: the document the view held still reads its old flags, and is not used.
  journals.delete("j1");
  assert.equal(currentPage(view, journals, "mission"), null);
  // Made again under the same id (an import that keeps ids, an undo): the new document is read.
  journals.set("j1", journal({ rev: 2 }));
  assert.equal(currentPage(view, journals, "mission").parent.flags.rev, 2);
  // The page under that id is no summary any more.
  journals.get("j1").pages.get("p1").type = "text";
  assert.equal(currentPage(view, journals, "mission"), null);
  // A copy in a compendium keeps the document it holds.
  const copy = { page: first.pages.get("p1"), journalId: "j1", pageId: "p1", world: false };
  journals.delete("j1");
  assert.equal(currentPage(copy, journals, "mission"), first.pages.get("p1"));
});

test("a page made, changed or deleted redraws the views of its own mission journal, and a map every full view", () => {
  const asked = [];
  const views = [
    { kind: "view", journalId: "j1" },
    { kind: "embed", journalId: "j1" },
    { kind: "view", journalId: "j2" }
  ];
  const handlers = redrawHooks({
    registry: { request: matches => asked.push(views.map(view => matches(view))) },
    enabled: () => true,
    isMission: entry => entry?.mission === true
  });
  const journal = { id: "j1", mission: true };
  handlers.createJournalEntryPage({ parent: journal });
  handlers.updateJournalEntryPage({ parent: journal }, { text: { content: "<p>Meet at dawn.</p>" } });
  handlers.deleteJournalEntryPage({ parent: journal });
  assert.deepEqual(asked, [
    [true, true, false],
    [true, true, false],
    [true, true, false]
  ]);
  // A page of a journal that is no mission, or of none.
  handlers.updateJournalEntryPage({ parent: { id: "j9" } }, {});
  handlers.updateJournalEntryPage({}, {});
  assert.equal(asked.length, 3);
  handlers.createScene({ id: "s1" });
  handlers.deleteScene({ id: "s1" });
  assert.deepEqual(asked.slice(3), [
    [true, false, true],
    [true, false, true]
  ]);
});

test("the standing Readiness reads counts among an agent's changes", () => {
  for (const key of ["reputation", "netWorth", "affiliationType"])
    assert.equal(actorChangeCounts({ system: { [key]: 1 } }), true, key);
});

test("the clock redraws full views when its month changes, or its date is set, and not for each round", () => {
  const asked = [];
  const views = [{ kind: "view" }, { kind: "embed" }];
  let month = "1962-3";
  const handlers = redrawHooks({
    registry: { request: matches => asked.push(matches ? views.map(view => matches(view)) : "all") },
    enabled: () => true,
    isMission: () => false,
    clockMonth: () => month
  });
  handlers.updateWorldTime();
  assert.deepEqual(asked, [[true, false]], "the first reading");
  // Rounds of a fight, a day's travel inside the month.
  handlers.updateWorldTime();
  handlers.updateWorldTime();
  assert.equal(asked.length, 1);
  month = "1962-4";
  handlers.updateWorldTime();
  assert.deepEqual(asked[1], [true, false]);
  // The date set outright, or taken off.
  handlers.updateSetting({ key: "spycraft2.clock" });
  assert.equal(asked[2], "all");
  month = null;
  handlers.updateWorldTime();
  assert.equal(asked.length, 4);
});

test("an actor of any kind made or deleted redraws full views: it may be an antagonist row's", () => {
  const asked = [];
  const views = [
    { kind: "view", team: ["kestrel"] },
    { kind: "embed", team: [] }
  ];
  const handlers = redrawHooks({
    registry: { request: matches => asked.push(views.map(view => matches(view))) },
    enabled: () => true,
    isMission: () => false
  });
  handlers.deleteActor({ id: "villain", type: "npc" });
  handlers.createActor({ id: "villain", type: "npc" });
  assert.deepEqual(asked, [
    [true, false],
    [true, false]
  ]);
});

test("a clock set back and then run forward into the month it showed before is still a new month", () => {
  const asked = [];
  let month = "1962-4";
  const handlers = redrawHooks({
    registry: { request: () => asked.push(month) },
    enabled: () => true,
    isMission: () => false,
    clockMonth: () => month
  });
  handlers.updateWorldTime();
  month = "1962-3";
  handlers.updateSetting({ key: "spycraft2.clock" });
  month = "1962-4";
  handlers.updateWorldTime();
  assert.deepEqual(asked, ["1962-4", "1962-3", "1962-4"]);
});
