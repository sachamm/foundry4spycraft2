import test from "node:test";
import assert from "node:assert/strict";

/* "Treat as a filed mission…" bound to Foundry (module/apps/gc/missions/treat-as-filed.mjs), against a stand-in. */
const clone = value => (value === undefined ? undefined : structuredClone(value));
const hooks = {};
const settings = { missionsNext: false, mission: {}, sceneState: {}, campaign: {}, seasons: {}, usagePeriods: {} };
const collection = () => {
  const map = new Map();
  return Object.assign(map, { [Symbol.iterator]: () => map.values() });
};
const journals = collection();
const folders = Object.assign(collection(), { _expanded: {} });
const scenes = collection();
const users = new Map([["ana", { id: "ana", active: true, isGM: true, name: "Ana" }]]);
let ids = 0;
const confirms = [];
let confirmAnswer = true;
let whileAsking = null;
let whileCreating = null;
const blockedScenes = new Set();
const blockedFolders = new Set();

function folderDoc({ name, type, folder = null, flags = {} }, id = `f${(ids += 1)}`) {
  const doc = {
    id,
    uuid: `Folder.${id}`,
    name,
    type,
    flags,
    parentId: folder,
    get folder() {
      return folders.get(doc.parentId) ?? null;
    },
    async delete() {
      folders.delete(id);
    },
    async update(change) {
      if (blockedFolders.has(id)) return undefined;
      if ("folder" in change) doc.parentId = change.folder;
      if ("name" in change) doc.name = change.name;
      return doc;
    }
  };
  folders.set(id, doc);
  return doc;
}
function journalDoc(id, name, record, createdTime = 0) {
  const doc = {
    id,
    name,
    folder: null,
    pages: [],
    ownership: { default: 0 },
    _stats: { createdTime },
    flags: record ? { spycraft2: { mission: record } } : {},
    async createEmbeddedDocuments(_name, data) {
      doc.pages.push(...data.map(page => ({ ownership: {}, ...clone(page), id: page._id ?? `p${(ids += 1)}` })));
    },
    async updateEmbeddedDocuments(_name, updates) {
      for (const { _id, ...change } of updates)
        Object.assign(doc.pages.find(page => page.id === _id) ?? {}, clone(change));
    },
    async deleteEmbeddedDocuments(_name, ids) {
      doc.pages = doc.pages.filter(page => !ids.includes(page.id));
    },
    async update(change, options = {}) {
      hooks.preUpdateJournalEntry?.forEach(fn => fn(doc, change, options, "ana"));
      for (const [key, value] of Object.entries(change)) {
        if (key === "name") doc.name = value;
        else if (key === "flags.spycraft2.==mission") (doc.flags.spycraft2 ??= {}).mission = clone(value);
        else if (key === "ownership") doc.ownership = value;
        else throw new RangeError(`unexpected update key ${key}`);
      }
      hooks.updateJournalEntry?.forEach(fn => fn(doc, change, options, "ana"));
      return doc;
    }
  };
  journals.set(id, doc);
  return doc;
}

class SceneDirectory {}
class ActorDirectory {}
globalThis.HTMLElement = class {};
globalThis.CONST = { FOLDER_MAX_DEPTH: 4 };
globalThis.foundry = {
  utils: {
    deepClone: clone,
    randomID: () => `r${(ids += 1)}`,
    escapeHTML: text => text.replaceAll("<", "&lt;").replaceAll(">", "&gt;")
  },
  applications: {
    sidebar: { tabs: { SceneDirectory, ActorDirectory } },
    api: {
      DialogV2: {
        confirm: async options => (confirms.push(options.content), await whileAsking?.(), confirmAnswer),
        prompt: async () => true,
        input: async () => null
      }
    }
  },
  documents: {
    Folder: {
      implementation: {
        create: async data => (await whileCreating?.(data), folderDoc(data)),
        async updateDocuments(updates) {
          for (const { _id, folder } of updates) await folders.get(_id).update({ folder });
        }
      }
    },
    Scene: {
      implementation: {
        async updateDocuments(updates) {
          for (const { _id, folder } of updates) if (!blockedScenes.has(_id)) scenes.get(_id).folderId = folder;
        },
        createDialog: async data => ({ created: data })
      }
    }
  }
};
globalThis.CONFIG = { queries: {} };
globalThis.Hooks = {
  on: (name, fn) => (hooks[name] ??= []).push(fn),
  once: (name, fn) => (hooks[name] ??= []).push(fn),
  callAll: (name, ...args) => hooks[name]?.forEach(fn => fn(...args))
};
globalThis.ui = { notifications: { warn() {}, error() {}, info() {} } };
globalThis.game = {
  user: users.get("ana"),
  users: Object.assign(users, { activeGM: users.get("ana") }),
  time: { serverTime: 5000 },
  journal: journals,
  folders,
  scenes,
  actors: new Map([["guard", { id: "guard", uuid: "Actor.guard", name: "Dock guard", type: "npc" }]]),
  i18n: { has: () => false, localize: key => key, format: key => key },
  settings: {
    get(scope, key) {
      if (!(key in settings)) throw new RangeError(`"${key}" is not a registered setting`);
      return settings[key];
    },
    async set(scope, key, value) {
      settings[key] = clone(value);
      hooks.updateSetting?.forEach(fn => fn({ key: `${scope}.${key}` }));
    }
  }
};

const { registerMissionOps } = await import("../module/apps/gc/missions/ops.mjs");
const { completeMissionRecord } = await import("../module/apps/gc/missions/record.mjs");
const filed = await import("../module/apps/gc/missions/treat-as-filed.mjs");
registerMissionOps();
filed.registerTreatAsFiled();
class JournalDirectory {}
foundry.applications.sidebar.tabs.JournalDirectory = JournalDirectory;
const recordOf = id => journals.get(id).flags.spycraft2?.mission ?? null;
const target = id => Object.assign(new HTMLElement(), { closest: () => ({ dataset: { entryId: id } }) });
const menu = () => {
  const entries = [];
  hooks.getJournalEntryContextOptions.forEach(fn => fn(new JournalDirectory(), entries));
  return entries;
};

/** Each test starts from the same world: a plain note and Paper Moon played first, with the switch off. */
function fixtures() {
  journals.clear();
  [settings.missionsNext, settings.mission, confirmAnswer, whileAsking] = [false, {}, true, null];
  journalDoc("note", "Cold Lantern", null, 20);
  journalDoc("pm", "Paper Moon", { ...completeMissionRecord({ name: "Paper Moon" }), playedOrder: 1 });
}

test("the Journal menu offers the entry for a plain world journal only, and only with the switch on", () => {
  fixtures();
  const others = [];
  hooks.getJournalEntryContextOptions.forEach(fn => fn({}, others));
  assert.deepEqual(others, [], "only the Journal directory gets the entry");
  const [entry] = menu();
  assert.equal(entry.name, "Treat as a filed mission…");
  assert.equal(Boolean(entry.condition(target("note"))), false, "switch off");
  settings.missionsNext = true;
  assert.equal(Boolean(entry.condition(target("note"))), true);
  assert.equal(Boolean(entry.condition(target("pm"))), false, "already a mission");
  assert.equal(Boolean(entry.condition(target("gone"))), false);
});

test("treating an entry as filed asks once, then gives it a filed record placed in the played order", async () => {
  fixtures();
  settings.missionsNext = true;
  confirmAnswer = false;
  assert.equal(await filed.treatAsFiled("note"), false);
  assert.equal(recordOf("note"), null, "Cancel changes nothing");
  assert.match(confirms.at(-1), /Cold Lantern becomes a filed mission, the first one played\./);
  confirmAnswer = true;
  assert.equal(await filed.treatAsFiled("note"), true);
  const record = recordOf("note");
  assert.deepEqual([record.state, record.legacy, record.playedOrder, record.name], ["filed", true, 1, "Cold Lantern"]);
  assert.equal(typeof record.recordId, "string");
  assert.equal(recordOf("pm").playedOrder, 2, "an old record goes before the missions played with the console");
  assert.deepEqual(
    journals.get("note").pages.map(page => page.type),
    ["mission"],
    "it gets its Mission summary"
  );
  assert.equal(await filed.treatAsFiled("note"), false, "a mission is not offered again");
});

test("pages players could read through the entry stay readable when the summary's repair runs first", async () => {
  const { summaryPageHooks } = await import("../module/apps/gc/missions/summary-page/hooks.mjs");
  const repair = summaryPageHooks({
    enabled: () => true,
    isLead: () => true,
    isWorld: () => true,
    needsRepair: journal => !journal.pages.some(page => page.type === "mission")
  }).updateJournalEntry;
  // Foundry hands the hook the change expanded, so a flag write arrives under `flags`.
  const spy = (journal, change, options) =>
    repair(journal, Object.keys(change).some(key => key.startsWith("flags.")) ? { flags: {} } : change, options);
  (hooks.updateJournalEntry ??= []).push(spy);
  users.set("pia", { id: "pia", active: true, isGM: false, name: "Pia" });
  try {
    fixtures();
    settings.missionsNext = true;
    const entry = journalDoc("brief", "Old briefing", null, 30);
    entry.ownership = { default: 2 };
    entry.pages.push({ id: "text1", type: "text", name: "Briefing", ownership: { default: -1 } });
    assert.equal(await filed.treatAsFiled("brief"), true);
    await new Promise(resolve => setTimeout(resolve, 10));
    const text = entry.pages.find(page => page.id === "text1");
    assert.equal(text.ownership.default, 2, "the page keeps what players could read");
    assert.equal(entry.pages.find(page => page.type === "mission").ownership.default ?? 0, 0, "the summary is GC only");
  } finally {
    hooks.updateJournalEntry.splice(hooks.updateJournalEntry.indexOf(spy), 1);
    users.delete("pia");
  }
});

test("a refused filing gives inheriting pages back their inheritance, unless they were changed meanwhile", async () => {
  fixtures();
  settings.missionsNext = true;
  const entry = journalDoc("brief", "Old briefing", null, 30);
  entry.ownership = { default: 2 };
  entry.pages.push(
    { id: "keep", type: "text", name: "Briefing", ownership: { default: -1 } },
    { id: "changed", type: "text", name: "Map notes", ownership: { default: -1 } },
    { id: "added", type: "text", name: "Contacts", ownership: { default: -1 } }
  );
  // Right after the pages are settled another GC changes two of them and the feature is switched off, so the
  // operation is refused before it runs.
  const updatePages = entry.updateEmbeddedDocuments.bind(entry);
  entry.updateEmbeddedDocuments = async (name, updates, options) => {
    await updatePages(name, updates, options);
    if (options?.recursive === false) return;
    entry.pages.find(page => page.id === "changed").ownership = { default: 0 };
    entry.pages.find(page => page.id === "added").ownership.pia = 0;
    settings.missionsNext = false;
  };
  try {
    assert.equal(await filed.treatAsFiled("brief"), false);
  } finally {
    entry.updateEmbeddedDocuments = updatePages;
  }
  assert.equal(recordOf("brief"), null);
  assert.deepEqual(entry.pages.find(page => page.id === "keep").ownership, { default: -1 }, "inherits again");
  assert.deepEqual(entry.pages.find(page => page.id === "changed").ownership, { default: 0 }, "the GC's change stays");
  assert.deepEqual(
    entry.pages.find(page => page.id === "added").ownership,
    { default: 2, pia: 0 },
    "a level another GC added stays"
  );
});

test("a filing whose write failed keeps the settled pages, as the repair may still finish it", async () => {
  fixtures();
  settings.missionsNext = true;
  const entry = journalDoc("brief", "Old briefing", null, 30);
  entry.ownership = { default: 2 };
  entry.pages.push({ id: "keep", type: "text", name: "Briefing", ownership: { default: -1 } });
  const update = entry.update.bind(entry);
  entry.update = async (change, options) => {
    if (Object.keys(change).some(key => key.startsWith("flags."))) throw new Error("blocked by a module");
    return update(change, options);
  };
  try {
    assert.equal(await filed.treatAsFiled("brief"), false);
  } finally {
    entry.update = update;
  }
  assert.deepEqual(entry.pages.find(page => page.id === "keep").ownership, { default: 2 });
});

test("the entry's own ownership is not changed before the record is written", async () => {
  fixtures();
  settings.missionsNext = true;
  const entry = journalDoc("gc", "GC notes", null, 30);
  entry.ownership = { default: 0 };
  entry.pages.push(
    { id: "shown", type: "text", name: "Handout", ownership: { default: 2 } },
    { id: "notes", type: "text", name: "Notes", ownership: { default: -1 } }
  );
  const updatePages = entry.updateEmbeddedDocuments.bind(entry);
  entry.updateEmbeddedDocuments = async (name, updates, options) => {
    await updatePages(name, updates, options);
    if (options?.recursive !== false) settings.missionsNext = false;
  };
  try {
    assert.equal(await filed.treatAsFiled("gc"), false);
  } finally {
    entry.updateEmbeddedDocuments = updatePages;
  }
  assert.deepEqual(entry.ownership, { default: 0 }, "still GC only");
  assert.deepEqual(entry.pages.find(page => page.id === "notes").ownership, { default: -1 });
});

test("a switch turned off while the question is open writes nothing", async () => {
  fixtures();
  settings.missionsNext = true;
  const entry = journalDoc("late", "Late note", null, 30);
  entry.ownership = { default: 2 };
  entry.pages.push({ id: "p", type: "text", name: "Page", ownership: { default: -1 } });
  whileAsking = () => (settings.missionsNext = false);
  assert.equal(await filed.treatAsFiled("late"), false);
  assert.deepEqual(entry.pages[0].ownership, { default: -1 });
  assert.equal(recordOf("late"), null);
});

test("a lone record write that throws leaves nothing pending, so the pages inherit again", async () => {
  let reached = false;
  fixtures();
  journals.delete("pm");
  settings.missionsNext = true;
  const entry = journalDoc("solo", "Solo note", null, 30);
  entry.ownership = { default: 2 };
  entry.pages.push({ id: "p", type: "text", name: "Page", ownership: { default: -1 } });
  const update = entry.update.bind(entry);
  entry.update = async (change, options) => {
    if (Object.keys(change).some(key => key.startsWith("flags."))) {
      reached = true;
      throw new Error("blocked by a module");
    }
    return update(change, options);
  };
  try {
    assert.equal(await filed.treatAsFiled("solo"), false);
  } finally {
    entry.update = update;
  }
  assert.equal(reached, true, "the record write was tried");
  assert.equal(recordOf("solo"), null);
  assert.deepEqual(entry.pages[0].ownership, { default: -1 });
});

test("nothing is filed when a module stops the pages' ownership from being settled", async () => {
  fixtures();
  settings.missionsNext = true;
  const entry = journalDoc("stuck", "Stuck note", null, 30);
  entry.ownership = { default: 2 };
  entry.pages.push({ id: "p", type: "text", name: "Page", ownership: { default: -1 } });
  const updatePages = entry.updateEmbeddedDocuments.bind(entry);
  entry.updateEmbeddedDocuments = async () => undefined;
  try {
    assert.equal(await filed.treatAsFiled("stuck"), false);
  } finally {
    entry.updateEmbeddedDocuments = updatePages;
  }
  assert.equal(recordOf("stuck"), null);
  assert.deepEqual(entry.pages[0].ownership, { default: -1 });
});

test("a refused filing leaves the pages settled while a filing of the same entry is pending", async () => {
  fixtures();
  settings.missionsNext = true;
  const entry = journalDoc("twice", "Twice filed", null, 30);
  entry.ownership = { default: 2 };
  entry.pages.push({ id: "p", type: "text", name: "Page", ownership: { default: -1 } });
  const updatePages = entry.updateEmbeddedDocuments.bind(entry);
  entry.updateEmbeddedDocuments = async (name, updates, options) => {
    await updatePages(name, updates, options);
    // Another GC's filing of this entry is under way, and this one is then refused.
    settings.mission = { pending: { op: "treatAsFiled", journalId: "twice" } };
    settings.missionsNext = false;
  };
  try {
    assert.equal(await filed.treatAsFiled("twice"), false);
  } finally {
    entry.updateEmbeddedDocuments = updatePages;
  }
  assert.deepEqual(entry.pages[0].ownership, { default: 2 });
});

test("nothing is filed when the entry's own levels change while its pages are settled", async () => {
  fixtures();
  settings.missionsNext = true;
  const entry = journalDoc("revoked", "Revoked note", null, 30);
  entry.ownership = { default: 2 };
  entry.pages.push({ id: "p", type: "text", name: "Page", ownership: { default: -1 } });
  const updatePages = entry.updateEmbeddedDocuments.bind(entry);
  entry.updateEmbeddedDocuments = async (name, updates, options) => {
    await updatePages(name, updates, options);
    if (options?.recursive !== false) entry.ownership = { default: 0 };
  };
  try {
    assert.equal(await filed.treatAsFiled("revoked"), false);
  } finally {
    entry.updateEmbeddedDocuments = updatePages;
  }
  assert.equal(recordOf("revoked"), null);
  assert.deepEqual(entry.pages[0].ownership, { default: -1 }, "inherits the GC-only level again");
});

test("a page update that throws part way gives the changed pages back their inheritance and warns", async () => {
  fixtures();
  settings.missionsNext = true;
  const warnings = [];
  const warn = ui.notifications.warn;
  ui.notifications.warn = text => warnings.push(text);
  const entry = journalDoc("half", "Half note", null, 30);
  entry.ownership = { default: 2 };
  entry.pages.push(
    { id: "a", type: "text", name: "First", ownership: { default: -1 } },
    { id: "b", type: "text", name: "Second", ownership: { default: -1 } }
  );
  const updatePages = entry.updateEmbeddedDocuments.bind(entry);
  entry.updateEmbeddedDocuments = async (name, updates, options) => {
    if (options?.recursive === false) return updatePages(name, updates, options);
    await updatePages(name, updates.slice(0, 1), options);
    throw new Error("the server dropped the rest");
  };
  try {
    assert.equal(await filed.treatAsFiled("half"), false);
  } finally {
    entry.updateEmbeddedDocuments = updatePages;
    ui.notifications.warn = warn;
  }
  assert.equal(recordOf("half"), null);
  assert.deepEqual(
    entry.pages.map(page => page.ownership),
    [{ default: -1 }, { default: -1 }]
  );
  assert.deepEqual(warnings, ["the server dropped the rest"]);
});

test("the question is not asked while the switch is off", async () => {
  fixtures();
  const asked = confirms.length;
  assert.equal(await filed.treatAsFiled("note"), false);
  assert.equal(confirms.length, asked);
});
