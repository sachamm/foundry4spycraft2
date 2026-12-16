import test from "node:test";
import assert from "node:assert/strict";

/* Maps bound to Foundry (module/apps/gc/missions/maps.mjs, maps-directory.mjs), against a stand-in for the globals. */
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
let inputs = 0;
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
      for (const [key, value] of Object.entries(change))
        if (value instanceof ForcedDeletion && key.startsWith("flags.spycraft2."))
          delete doc.flags.spycraft2?.[key.slice("flags.spycraft2.".length)];
      return doc;
    }
  };
  folders.set(id, doc);
  return doc;
}
function sceneDoc(id, name, folderId = null) {
  const doc = {
    id,
    name,
    folderId,
    get folder() {
      return folders.get(doc.folderId) ?? null;
    }
  };
  scenes.set(id, doc);
  return doc;
}
function journalDoc(id, name, record) {
  const doc = {
    id,
    name,
    folder: null,
    flags: { spycraft2: { mission: record } },
    async update(change, options = {}) {
      hooks.preUpdateJournalEntry?.forEach(fn => fn(doc, change, options, "ana"));
      for (const [key, value] of Object.entries(change)) {
        if (key === "name") doc.name = value;
        else if (key === "flags.spycraft2.==mission") doc.flags.spycraft2.mission = clone(value);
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
class ForcedDeletion {
  static create() {
    return new ForcedDeletion();
  }
}
globalThis.foundry = {
  data: { operators: { ForcedDeletion } },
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
        input: async () => ((inputs += 1), null)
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

const { missionOp, registerMissionOp, registerMissionOps } = await import("../module/apps/gc/missions/ops.mjs");
const { completeMissionRecord, defaultStoryScene } = await import("../module/apps/gc/missions/record.mjs");
const maps = await import("../module/apps/gc/missions/maps.mjs");
const directory = await import("../module/apps/gc/missions/maps-directory.mjs");
const { MAPS_ROOT_FLAG, SHARED_MAPS_FLAG, FILED_MAPS_FLAG } = await import("../module/apps/gc/missions/maps-core.mjs");
registerMissionOps();
maps.registerMissionMaps();
directory.registerMissionMapsDirectory();

const flagOf = (doc, key) => doc?.flags?.spycraft2?.[key] === true;
const flaggedFolder = key => [...folders].find(folder => flagOf(folder, key)) ?? null;
const recordOf = id => journals.get(id).flags.spycraft2.mission;
const planned = (name, more = {}) => ({ ...completeMissionRecord({ name }), ...more });
const { stateFields } = await import("../module/apps/gc/missions/record.mjs");

/** Every test starts from an empty world with the switch on, so each one can run alone. */
function reset() {
  for (const store of [journals, folders, scenes]) store.clear();
  folders._expanded = {};
  Object.assign(settings, {
    missionsNext: true,
    mission: {},
    sceneState: {},
    campaign: {},
    seasons: {},
    usagePeriods: {}
  });
  [confirms.length, confirmAnswer, whileAsking, whileCreating, inputs] = [0, true, null, null, 0];
  blockedScenes.clear();
  blockedFolders.clear();
}
/** Paper Moon, Planned, with a maps folder holding Docks and Old mill, and one story scene, Pier, listing `pierMaps`. */
async function paperMoon(pierMaps = []) {
  reset();
  journalDoc("pm", "Paper Moon", planned("Paper Moon", { code: "PM" }));
  const folderId = await maps.makeMapsFolder("pm");
  await journals.get("pm").update({
    "flags.spycraft2.==mission": {
      ...recordOf("pm"),
      storyScenes: { a: { ...defaultStoryScene(), sort: 1, title: "Pier", maps: pierMaps } }
    }
  });
  sceneDoc("docks", "Docks", folderId);
  sceneDoc("spare", "Old mill", folderId);
  return folderId;
}

test("with the switch off the hooks do nothing and the menus offer nothing", () => {
  reset();
  settings.missionsNext = false;
  journalDoc("pm", "Paper Moon", planned("Paper Moon", { code: "PM" }));
  const entries = [];
  hooks.getSceneContextOptions.forEach(fn => fn(new SceneDirectory(), entries));
  assert.equal(entries.length, 4);
  const target = Object.assign(new HTMLElement(), { closest: () => ({ dataset: { entryId: "docks" } }) });
  assert.deepEqual(
    entries.map(entry => Boolean(entry.condition(target))),
    [false, false, false, false]
  );
  const actorEntries = [];
  hooks.getActorContextOptions.forEach(fn => fn(new ActorDirectory(), actorEntries));
  assert.equal(Boolean(actorEntries[0].condition(target)), false);
  const others = [];
  hooks.getSceneContextOptions.forEach(fn => fn({ navigation: true }, others));
  assert.deepEqual(others, [], "the navigation bar's Scene menu gets no entry");
});

test("a maps folder is made inside Missions, made first, and linked to the mission", async () => {
  reset();
  journalDoc("pm", "Paper Moon", planned("Paper Moon", { code: "PM" }));
  const id = await maps.makeMapsFolder("pm");
  const root = flaggedFolder(MAPS_ROOT_FLAG);
  assert.deepEqual([root.name, root.type, root.parentId], ["Missions", "Scene", null]);
  assert.deepEqual([folders.get(id).name, folders.get(id).parentId], ["Paper Moon", root.id]);
  assert.equal(recordOf("pm").mapsFolderId, id);
  assert.equal(await maps.makeMapsFolder("pm"), id, "a mission that has a folder keeps it");
  assert.equal(folders.size, 2);
  assert.equal(await maps.makeMapsFolder("nobody"), null);
  // Two requests at once make one Missions folder and one maps folder.
  journalDoc("twin", "Twin", planned("Twin"));
  const [first, second] = await Promise.all([maps.makeMapsFolder("twin"), maps.makeMapsFolder("twin")]);
  assert.equal(first, second);
  assert.equal(folders.size, 3);
  // Another GC linked a folder while this client was making its own: theirs stays, ours is taken away again.
  const theirs = folderDoc({ name: "Twin (theirs)", type: "Scene" });
  const kept = await missionOp("setMapsFolder", { journalId: "twin", folderId: theirs.id });
  assert.equal(kept.ok, true);
  const late = await missionOp("setMapsFolder", { journalId: "twin", folderId: "mine", ifNone: true });
  assert.equal(late.ok, true);
  assert.equal(recordOf("twin").mapsFolderId, theirs.id);
  // A folder made for a request that waited is not linked to a mission filed meanwhile; a hand pick still is.
  await journals.get("twin").update({ "flags.spycraft2.==mission": { ...recordOf("twin"), ...stateFields("filed") } });
  const filedLate = await missionOp("setMapsFolder", { journalId: "twin", folderId: first, ifNone: true });
  assert.deepEqual([filedLate.ok, filedLate.message], [false, "Twin has been filed since this folder was asked for."]);
  assert.equal((await missionOp("setMapsFolder", { journalId: "twin", folderId: first })).ok, true);
  journals.delete("twin");
  folders.delete(first);
  folders.delete(theirs.id);
  assert.deepEqual(await maps.createMapInMapsFolder("pm"), { created: { folder: id } });
});

test("linking and unlinking a map are operations that edit one story scene's maps", async () => {
  await paperMoon();
  assert.deepEqual(maps.unlistedMaps("pm"), [
    { id: "docks", name: "Docks" },
    { id: "spare", name: "Old mill" }
  ]);
  assert.equal((await missionOp("linkMap", { journalId: "pm", storySceneId: "a", sceneId: "docks" })).ok, true);
  assert.deepEqual(recordOf("pm").storyScenes.a.maps, ["docks"]);
  assert.deepEqual(maps.unlistedMaps("pm"), [{ id: "spare", name: "Old mill" }]);
  const deleted = await missionOp("linkMap", { journalId: "pm", storySceneId: "a", sceneId: "deleted" });
  assert.deepEqual([deleted.ok, deleted.message], [false, "That map is no longer in the world."]);
  // A mission filed while the menu was open keeps its links.
  const before = recordOf("pm");
  await journals.get("pm").update({ "flags.spycraft2.==mission": { ...before, ...stateFields("filed") } });
  for (const name of ["linkMap", "unlinkMap"]) {
    const refused = await missionOp(name, { journalId: "pm", storySceneId: "a", sceneId: "docks" });
    assert.deepEqual([refused.ok, refused.message], [false, "Paper Moon has been filed since this menu opened."]);
  }
  await journals.get("pm").update({ "flags.spycraft2.==mission": before });
  const gone = await missionOp("linkMap", { journalId: "pm", storySceneId: "zz", sceneId: "docks" });
  assert.deepEqual([gone.ok, gone.message], [false, "That story scene is no longer in the plan."]);
  assert.equal((await missionOp("unlinkMap", { journalId: "pm", storySceneId: "a", sceneId: "docks" })).ok, true);
  assert.deepEqual(recordOf("pm").storyScenes.a.maps, []);
});

test("the directory menu names the one link it would remove, and works from the entry it is handed", async () => {
  await paperMoon(["docks"]);
  const entries = [];
  hooks.getSceneContextOptions.forEach(fn => fn(new SceneDirectory(), entries));
  const target = id => Object.assign(new HTMLElement(), { closest: () => ({ dataset: { entryId: id } }) });
  const shown = id => entries.filter(entry => entry.condition(target(id))).map(entry => entry.name);
  assert.deepEqual(shown("docks"), [
    "Link this map to a story scene…",
    "Unlink from Paper Moon: Pier (1)",
    "Missions using this map…"
  ]);
  assert.deepEqual(shown("spare"), ["Link this map to a story scene…"]);
  // The link the entry named is the one removed, even when another GC changed the links meanwhile.
  entries[1].condition(target("docks"));
  await journals.get("pm").update({
    "flags.spycraft2.==mission": {
      ...recordOf("pm"),
      storyScenes: {
        ...recordOf("pm").storyScenes,
        b: { ...defaultStoryScene(), sort: 2, title: "Quay", maps: ["docks"] }
      }
    }
  });
  entries[1].callback(target("docks"));
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(recordOf("pm").storyScenes.a.maps, [], "the single link is removed without a question");
  assert.deepEqual(recordOf("pm").storyScenes.b.maps, ["docks"], "the link made meanwhile is left alone");
  // An entry that offered a choice between two links still asks when only one is left at the click.
  await missionOp("linkMap", { journalId: "pm", storySceneId: "a", sceneId: "docks" });
  assert.equal(shown("docks")[1], "Unlink from a story scene…");
  await missionOp("unlinkMap", { journalId: "pm", storySceneId: "a", sceneId: "docks" });
  inputs = 0;
  entries[1].callback(target("docks"));
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(inputs, 1, "the question is asked");
  assert.deepEqual(recordOf("pm").storyScenes.b.maps, ["docks"], "and nothing is removed without an answer");
});

test("renaming the mission offers to rename a folder that still has its old name", async () => {
  await paperMoon();
  const folder = folders.get(recordOf("pm").mapsFolderId);
  await journals.get("pm").update({ name: "Paper Sun" });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(confirms.length, 1);
  assert.match(confirms[0], /Rename the folder to "Paper Sun" too\?/);
  assert.equal(folder.name, "Paper Sun");
  // A folder renamed by hand while the question is open keeps the hand's name, whatever the answer.
  whileAsking = () => folder.update({ name: "Renamed meanwhile" });
  await journals.get("pm").update({ name: "Paper Star" });
  await new Promise(resolve => setImmediate(resolve));
  whileAsking = null;
  assert.equal(confirms.length, 2);
  assert.equal(folder.name, "Renamed meanwhile");
  await journals.get("pm").update({ name: "Paper Sun" });
  confirms.length = 1;
  confirmAnswer = false;
  await folder.update({ name: "My maps" });
  await journals.get("pm").update({ name: "Paper Moon" });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(confirms.length, 1, "a folder the GC named by hand is not asked about");
  assert.equal(folder.name, "My maps");
});

test("File's effect moves shared maps to Shared maps, then the folder into Filed, and a second run changes nothing", async () => {
  await paperMoon();
  const folderId = (await maps.makeMapsFolder("cl")) ?? null;
  assert.equal(folderId, null, "no such mission yet");
  journalDoc("cl", "Cold Lantern", planned("Cold Lantern", { code: "CL" }));
  const clFolder = await maps.makeMapsFolder("cl");
  sceneDoc("cellar", "Cellar", clFolder);
  sceneDoc("roof", "Roof", clFolder);
  await journals.get("cl").update({
    "flags.spycraft2.==mission": {
      ...recordOf("cl"),
      storyScenes: { a: { ...defaultStoryScene(), sort: 1, title: "Cellar", maps: ["cellar", "roof"] } }
    }
  });
  await missionOp("linkMap", { journalId: "pm", storySceneId: "a", sceneId: "cellar" });
  const preview = maps.filingMovesFor("cl");
  assert.deepEqual([preview.offered, preview.ticked], [true, true]);
  assert.deepEqual(preview.lines, ["Cellar moves to Shared maps: Paper Moon uses it."]);

  assert.equal(await maps.fileMaps({ journalId: "cl" }), false, "nothing moves before the mission is filed");
  await journals.get("cl").update({ "flags.spycraft2.==mission": { ...recordOf("cl"), ...stateFields("filed") } });
  assert.equal(await maps.fileMaps({ journalId: "cl", folderId: "another" }), false, "not the folder File showed");
  // A map another module will not let go keeps the folder out of Filed; the step fails and can run again.
  blockedScenes.add("cellar");
  await assert.rejects(maps.fileMaps({ journalId: "cl" }), /Cellar could not be moved to Shared maps/);
  assert.equal(flaggedFolder(FILED_MAPS_FLAG), null);
  blockedScenes.clear();

  assert.equal(await maps.fileMaps({ journalId: "cl", folderId: clFolder }), true);
  const root = flaggedFolder(MAPS_ROOT_FLAG),
    shared = flaggedFolder(SHARED_MAPS_FLAG),
    filed = flaggedFolder(FILED_MAPS_FLAG);
  assert.deepEqual(
    [shared.name, shared.parentId, filed.name, filed.parentId],
    ["Shared maps", root.id, "Filed", root.id]
  );
  assert.equal(scenes.get("cellar").folderId, shared.id);
  assert.equal(scenes.get("roof").folderId, clFolder);
  assert.equal(folders.get(clFolder).parentId, filed.id);
  assert.equal(recordOf("cl").mapsFolderId, clFolder, "the link to the folder is unchanged");

  const count = folders.size;
  assert.equal(await maps.fileMaps({ journalId: "cl" }), false);
  assert.equal(folders.size, count);
  assert.equal(maps.filingMovesFor("cl").offered, false);

  const back = maps.unfileMapsFor("cl");
  assert.deepEqual([back.offered, back.ticked], [true, true]);
  assert.equal(await maps.moveMapsFolderOutOfFiled(clFolder), true);
  assert.equal(folders.get(clFolder).parentId, root.id);
  assert.equal(await maps.moveMapsFolderOutOfFiled(clFolder), false);
  // A move another module stops is answered false.
  await folders.get(clFolder).update({ folder: filed.id });
  blockedFolders.add(clFolder);
  assert.equal(await maps.moveMapsFolderOutOfFiled(clFolder), false);
  blockedFolders.clear();
  // A folder the GC sorted deeper inside Filed comes out too.
  const season = folderDoc({ name: "Season 1", type: "Scene", folder: filed.id });
  await folders.get(clFolder).update({ folder: season.id });
  assert.equal(maps.unfileMapsFor("cl").offered, true);
  assert.equal(await maps.moveMapsFolderOutOfFiled(clFolder), true);
  assert.equal(folders.get(clFolder).parentId, root.id);
});

test("File's effect moves only what is still to move after a wait, and a folder link must name a Scene folder", async () => {
  await paperMoon();
  journalDoc("gn", "Gannet", planned("Gannet", { code: "GN" }));
  const gnFolder = await maps.makeMapsFolder("gn");
  sceneDoc("vault", "Vault", gnFolder);
  await journals.get("gn").update({
    "flags.spycraft2.==mission": {
      ...recordOf("gn"),
      ...stateFields("filed"),
      storyScenes: { a: { ...defaultStoryScene(), sort: 1, title: "Vault", maps: ["vault"] } }
    }
  });
  await missionOp("linkMap", { journalId: "pm", storySceneId: "a", sceneId: "vault" });
  assert.equal(maps.filingMovesFor("gn").shared.length, 1);
  // Another GC moves the shared map elsewhere while Shared maps is being made: that move is left alone.
  assert.equal(flaggedFolder(SHARED_MAPS_FLAG), null);
  whileCreating = () => ((scenes.get("vault").folderId = null), (whileCreating = null));
  assert.equal(await maps.fileMaps({ journalId: "gn" }), true);
  assert.equal(scenes.get("vault").folderId, null);
  assert.equal(folders.get(gnFolder).parentId, flaggedFolder(FILED_MAPS_FLAG).id);

  const gone = await missionOp("setMapsFolder", { journalId: "pm", folderId: "nowhere" });
  assert.equal(gone.ok, false);
  assert.match(gone.message, /no longer in the Scenes directory/);
});

test("a flagged folder another GC made in the same moment is the one used, and the merge takes ours away", async () => {
  await paperMoon();
  journalDoc("tw", "Twin", planned("Twin", { code: "TW" }));
  const twFolder = await maps.makeMapsFolder("tw");
  sceneDoc("attic", "Attic", twFolder);
  await journals.get("tw").update({
    "flags.spycraft2.==mission": {
      ...recordOf("tw"),
      ...stateFields("filed"),
      storyScenes: { a: { ...defaultStoryScene(), sort: 1, title: "Attic", maps: ["attic"] } }
    }
  });
  await missionOp("linkMap", { journalId: "pm", storySceneId: "a", sceneId: "attic" });
  let theirs = null;
  whileCreating = data => {
    whileCreating = null;
    theirs = folderDoc({ ...data, name: "Shared maps (theirs)" });
  };
  assert.equal(await maps.fileMaps({ journalId: "tw" }), true);
  assert.equal(scenes.get("attic").folderId, theirs.id);
  assert.equal([...folders.values()].filter(folder => flagOf(folder, SHARED_MAPS_FLAG)).length, 2, "ours waits");
  assert.equal(await maps.mergeDuplicateMapsFolders(), 1);
  assert.equal([...folders.values()].filter(folder => flagOf(folder, SHARED_MAPS_FLAG)).length, 1);
});

test("Go to … here… goes to the story scene the menu named, or says it no longer can", async () => {
  await paperMoon(["docks"]);
  const scene = (sort, title) => ({ ...defaultStoryScene(), sort, title, maps: ["docks"] });
  settings.mission = {
    ...recordOf("pm"),
    ...stateFields("active"),
    missionId: "pm",
    storyScenes: { a: scene(1, "Pier"), b: scene(2, "Quay"), c: scene(3, "Yard") }
  };
  settings.sceneState = { scene: "initial", storySceneId: "c" };
  const went = [];
  directory.setGoToStoryScene(async to => went.push(to));
  const entries = [];
  hooks.getSceneContextOptions.forEach(fn => fn(new SceneDirectory(), entries));
  const target = Object.assign(new HTMLElement(), { closest: () => ({ dataset: { entryId: "docks" } }) });
  const click = async () => {
    entries[2].callback(target);
    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
  };
  // The menu offered two story scenes; another GC unlinks one meanwhile: the question is still asked.
  assert.equal(entries[2].condition(target), true);
  assert.equal(entries[2].name, "Go to a story scene here…");
  settings.mission.storyScenes.b.maps = [];
  inputs = 0;
  await click();
  assert.deepEqual([inputs, went], [1, []]);
  // The menu named Pier; play moves to Pier meanwhile: nothing is opened.
  assert.equal(entries[2].condition(target), true);
  assert.equal(entries[2].name, "Go to Pier (1) here…");
  settings.sceneState = { scene: "initial", storySceneId: "a" };
  await click();
  assert.deepEqual(went, []);
  // Unchanged, the named story scene is the one opened.
  settings.sceneState = { scene: "initial", storySceneId: "c" };
  assert.equal(entries[2].condition(target), true);
  await click();
  assert.deepEqual(went, [{ missionId: "pm", storySceneId: "a", sceneId: "docks" }]);
  // The menu named Pier; another mission whose story scene has the same id and lists this map is put in play
  // meanwhile: that one is not opened.
  went.length = 0;
  assert.equal(entries[2].condition(target), true);
  journalDoc("twin", "Twin", planned("Twin"));
  settings.mission = { ...settings.mission, missionId: "twin" };
  await click();
  assert.deepEqual(went, []);
  // A map deleted while the question was open is not gone to.
  settings.mission = { ...settings.mission, missionId: "pm" };
  assert.equal(entries[2].condition(target), true);
  scenes.delete("docks");
  await click();
  assert.deepEqual(went, []);
  directory.setGoToStoryScene(null);
});

test("a mission row dropped on the hotbar makes one macro that opens Prep on it", async () => {
  reset();
  journalDoc("pm", "Paper Moon", planned("Paper Moon", { code: "PM" }));
  const macros = [];
  const assigned = [];
  foundry.documents.Macro = {
    implementation: {
      create: async data => (macros.push({ ...data, isOwner: true, author: game.user, ownership: {} }), macros.at(-1))
    }
  };
  game.macros = macros;
  game.user.assignHotbarMacro = async (macro, slot) => assigned.push([macro.name, slot]);
  const drop = data => hooks.hotbarDrop.map(fn => fn(null, data, 3));
  assert.deepEqual(drop({ type: "Item", uuid: "x" }), [true]);
  assert.deepEqual(drop({ type: "spycraft2.mission", id: "nobody" }), [true]);
  journalDoc("plain", "Plain notes", planned("x"));
  delete journals.get("plain").flags.spycraft2;
  assert.deepEqual(drop({ type: "spycraft2.mission", id: "plain" }), [true], "a journal that is not a mission");
  // Two drops at once, then a third later: one macro.
  assert.deepEqual(drop({ type: "spycraft2.mission", id: "pm" }), [false]);
  assert.deepEqual(drop({ type: "spycraft2.mission", id: "pm" }), [false]);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(drop({ type: "spycraft2.mission", id: "pm" }), [false]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(macros.length, 1);
  assert.match(
    macros[0].command,
    /const app = await game\.spycraft2\.gc\.open\(\);\nawait app\?\.showView\?\.\("prep", \{ missionId: "pm" \}\)/
  );
  assert.deepEqual(assigned, [
    ["Open Paper Moon in Prep", 3],
    ["Open Paper Moon in Prep", 3],
    ["Open Paper Moon in Prep", 3]
  ]);
  // A matching macro a player can edit is not reused: a new one is made.
  macros[0].ownership = { player1: 3 };
  drop({ type: "spycraft2.mission", id: "pm" });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(macros.length, 2, "a player-editable macro is never run for a GC");
  // A macro a module would not let be made leaves the slot alone.
  macros.length = 0;
  assigned.length = 0;
  foundry.documents.Macro = { implementation: { create: async () => undefined } };
  drop({ type: "spycraft2.mission", id: "pm" });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(assigned, []);
});

test("badges are drawn once per map and a redraw replaces them", () => {
  const made = [];
  const element = (dataset = {}) => {
    const node = {
      dataset,
      children: [],
      attributes: {},
      className: "",
      textContent: "",
      setAttribute: (key, value) => (node.attributes[key] = value),
      append: child => node.children.push(child),
      remove: () => entriesList.forEach(entry => (entry.children = entry.children.filter(child => child !== node)))
    };
    return node;
  };
  const entriesList = [element({ entryId: "cellar" }), element({ entryId: "loose" })];
  const root = {
    ownerDocument: { createElement: () => (made.push(element()), made.at(-1)) },
    querySelectorAll: selector =>
      selector === "[data-entry-id]"
        ? entriesList
        : entriesList.flatMap(entry => entry.children.filter(child => child.className === directory.BADGES_CLASS))
  };
  const badges = {
    cellar: {
      badges: [
        { text: "now", kind: "now" },
        { text: "CL 3", kind: "use" }
      ],
      lines: ["Cold Lantern: Cellar (3)", "a <b>"]
    }
  };
  directory.drawMapBadges(root, badges);
  directory.drawMapBadges(root, badges);
  assert.equal(entriesList[0].children.length, 1);
  assert.equal(entriesList[1].children.length, 0);
  const holder = entriesList[0].children[0];
  assert.deepEqual(
    holder.children.map(child => [child.textContent, child.className]),
    [
      ["now", "sc2-map-badge sc2-map-badge-now"],
      ["CL 3", "sc2-map-badge sc2-map-badge-use"]
    ]
  );
  assert.equal(holder.attributes["aria-label"], "Cold Lantern: Cellar (3); a <b>");
  assert.equal(holder.dataset.tooltip, undefined);
  assert.equal(holder.dataset.tooltipHtml, "Cold Lantern: Cellar (3)<br>a &lt;b&gt;");
});

test("a Missions or Filed folder made twice is merged into the one every client reads", async () => {
  await paperMoon();
  const root = flaggedFolder(MAPS_ROOT_FLAG);
  // Two GCs each made Filed and each kept theirs; the second holds a filed mission's maps folder and a loose map.
  const kept = folderDoc(
    { name: "Filed", type: "Scene", folder: root.id, flags: { spycraft2: { [FILED_MAPS_FLAG]: true } } },
    "a1"
  );
  const extra = folderDoc(
    { name: "Filed", type: "Scene", folder: root.id, flags: { spycraft2: { [FILED_MAPS_FLAG]: true } } },
    "z9"
  );
  const old = folderDoc({ name: "Old job", type: "Scene", folder: extra.id });
  sceneDoc("loose", "Loose map", extra.id);
  sceneDoc("moved", "Moved meanwhile", extra.id);
  // A third Filed that the GC set as Paper Moon's maps folder by hand keeps its maps and its link: it only loses its
  // flag.
  const owned = folderDoc(
    { name: "Filed", type: "Scene", folder: root.id, flags: { spycraft2: { [FILED_MAPS_FLAG]: true } } },
    "z5"
  );
  sceneDoc("own", "Own map", owned.id);
  await missionOp("setMapsFolder", { journalId: "pm", folderId: owned.id });
  // Only the active GM merges.
  game.users.activeGM = { id: "bea" };
  assert.equal(hooks.createFolder.length > 0, true);
  hooks.createFolder.forEach(fn => fn(extra));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(folders.has(extra.id), true, "another GM's client leaves it");
  game.users.activeGM = game.user;
  // Another GC moves a map out while the folders are being moved: that move stands.
  const updateFolders = foundry.documents.Folder.implementation.updateDocuments;
  foundry.documents.Folder.implementation.updateDocuments = async updates => {
    scenes.get("moved").folderId = null;
    return updateFolders(updates);
  };
  assert.equal(await maps.mergeDuplicateMapsFolders(), 2);
  foundry.documents.Folder.implementation.updateDocuments = updateFolders;
  assert.equal(scenes.get("moved").folderId, null);
  assert.deepEqual(
    [recordOf("pm").mapsFolderId, folders.has(owned.id), flagOf(owned, FILED_MAPS_FLAG), scenes.get("own").folderId],
    [owned.id, true, false, owned.id]
  );
  assert.equal(folders.has(extra.id), false);
  assert.equal(old.parentId, kept.id);
  assert.equal(scenes.get("loose").folderId, kept.id);
  assert.equal(await maps.mergeDuplicateMapsFolders(), 0, "a second run changes nothing");
  // A move a module stops leaves the extra folder in place, to be tried again.
  const again = folderDoc(
    { name: "Filed", type: "Scene", folder: root.id, flags: { spycraft2: { [FILED_MAPS_FLAG]: true } } },
    "z8"
  );
  const stuck = folderDoc({ name: "Stuck", type: "Scene", folder: again.id });
  blockedFolders.add(stuck.id);
  assert.equal(await maps.mergeDuplicateMapsFolders(), 0);
  assert.equal(folders.has(again.id), true);
  blockedFolders.clear();
  folders.delete(stuck.id);
  // Another client deletes the extra folder first, so this delete fails: the folder is gone, which is what was
  // wanted. A delete that fails while the folder stays is logged and the next extra folder is still merged.
  const gone = folderDoc(
    { name: "Filed", type: "Scene", folder: root.id, flags: { spycraft2: { [FILED_MAPS_FLAG]: true } } },
    "z7"
  );
  gone.delete = async () => {
    folders.delete(gone.id);
    throw new Error("already deleted");
  };
  const refuses = folderDoc(
    { name: "Filed", type: "Scene", folder: root.id, flags: { spycraft2: { [FILED_MAPS_FLAG]: true } } },
    "z6"
  );
  refuses.delete = async () => {
    throw new Error("refused");
  };
  const logged = console.error;
  console.error = () => {};
  assert.equal(await maps.mergeDuplicateMapsFolders(), 2, "the gone folder and the one left with nothing in it");
  console.error = logged;
  assert.deepEqual([folders.has(gone.id), folders.has(refuses.id), folders.has(again.id)], [false, true, false]);
});

test("making a folder while File's maps effect runs in an operation finishes both", async () => {
  await paperMoon();
  journalDoc("nf", "No folder", planned("No folder"));
  registerMissionOp("testThen", { writes: ["mission"], apply: (_current, { then }) => ({ pending: { then } }) });
  // The folder's making waits; meanwhile an operation runs File's effect, which uses the same folder queue.
  let release;
  const paused = new Promise(resolve => (release = resolve));
  whileCreating = () => ((whileCreating = null), paused);
  const making = maps.makeMapsFolder("nf");
  await new Promise(resolve => setImmediate(resolve));
  const filing = missionOp("testThen", { then: [{ effect: "fileMaps", args: { journalId: "pm" } }] });
  await new Promise(resolve => setImmediate(resolve));
  release();
  let timer;
  const late = new Promise(resolve => (timer = setTimeout(() => resolve("stuck"), 2000)));
  const [made, filed] = await Promise.race([Promise.all([making, filing]), late.then(() => ["stuck", "stuck"])]);
  clearTimeout(timer);
  assert.notEqual(made, "stuck", "neither waits for the other");
  assert.equal(recordOf("nf").mapsFolderId, made);
  assert.equal(filed.ok, true);
});

test("a story scene saved in an earlier scene usage period is not the one being played", () => {
  settings.missionsNext = true;
  settings.sceneState = { scene: "old", storySceneId: "a" };
  settings.usagePeriods = { scene: "new" };
  assert.equal(maps.mapsWorld().storySceneId, null);
  settings.sceneState = { scene: "new", storySceneId: "a" };
  assert.equal(maps.mapsWorld().storySceneId, "a");
});

test("a folder made for a mission filed meanwhile is taken away again, unless something was put in it", async () => {
  reset();
  journalDoc("lt", "Late", planned("Late"));
  const fileIt = () =>
    journals.get("lt").update({ "flags.spycraft2.==mission": { ...recordOf("lt"), ...stateFields("filed") } });
  whileCreating = async () => ((whileCreating = null), await fileIt());
  const logged = ui.notifications.warn;
  ui.notifications.warn = () => {};
  assert.equal(await maps.makeMapsFolder("lt"), null);
  const count = folders.size;
  assert.equal([...folders.values()].filter(entry => entry.name === "Late").length, 0, "refused for certain: removed");
  // Unfiled, then filed again while a map is dropped into the new folder: the folder stays.
  await journals.get("lt").update({ "flags.spycraft2.==mission": { ...recordOf("lt"), ...stateFields("planned") } });
  const create = foundry.documents.Folder.implementation.create;
  foundry.documents.Folder.implementation.create = async data => {
    const made = await create(data);
    sceneDoc("dropped", "Dropped", made.id);
    await fileIt();
    return made;
  };
  assert.equal(await maps.makeMapsFolder("lt"), null);
  foundry.documents.Folder.implementation.create = create;
  ui.notifications.warn = logged;
  assert.equal(folders.size, count + 1, "a folder that holds a map is never removed");
});

test("a merge stops when the kept folder is deleted or the extra one loses its flag meanwhile", async () => {
  await paperMoon();
  const root = flaggedFolder(MAPS_ROOT_FLAG);
  const filedFlag = { spycraft2: { [FILED_MAPS_FLAG]: true } };
  const kept = folderDoc({ name: "Filed", type: "Scene", folder: root.id, flags: filedFlag }, "a2");
  const extra = folderDoc({ name: "Filed", type: "Scene", folder: root.id, flags: structuredClone(filedFlag) }, "z4");
  const job = folderDoc({ name: "Job", type: "Scene", folder: extra.id });
  sceneDoc("kept-map", "Kept map", extra.id);
  // Another GC deletes the kept folder while the child folders move: the maps and the extra folder stay.
  const updateFolders = foundry.documents.Folder.implementation.updateDocuments;
  foundry.documents.Folder.implementation.updateDocuments = async updates => {
    await updateFolders(updates);
    folders.delete(kept.id);
  };
  assert.equal(await maps.mergeDuplicateMapsFolders(), 0);
  foundry.documents.Folder.implementation.updateDocuments = updateFolders;
  assert.deepEqual([folders.has(extra.id), scenes.get("kept-map").folderId], [true, extra.id]);
  job.parentId = extra.id;
  // With one Filed left there is nothing to merge.
  assert.equal(await maps.mergeDuplicateMapsFolders(), 0);
  assert.equal(folders.has(extra.id), true);
});

test("a mission linked to the extra folder during a merge keeps what is still in it", async () => {
  await paperMoon();
  const root = flaggedFolder(MAPS_ROOT_FLAG);
  const flagged = () => ({ spycraft2: { [FILED_MAPS_FLAG]: true } });
  folderDoc({ name: "Filed", type: "Scene", folder: root.id, flags: flagged() }, "a3");
  const extra = folderDoc({ name: "Filed", type: "Scene", folder: root.id, flags: flagged() }, "z3");
  folderDoc({ name: "Job", type: "Scene", folder: extra.id });
  sceneDoc("stay", "Stays", extra.id);
  const updateFolders = foundry.documents.Folder.implementation.updateDocuments;
  foundry.documents.Folder.implementation.updateDocuments = async updates => {
    await updateFolders(updates);
    await missionOp("setMapsFolder", { journalId: "pm", folderId: extra.id });
  };
  assert.equal(await maps.mergeDuplicateMapsFolders(), 0);
  foundry.documents.Folder.implementation.updateDocuments = updateFolders;
  assert.deepEqual([folders.has(extra.id), scenes.get("stay").folderId], [true, extra.id]);
});

test("a merge stops when the extra folder loses its flag meanwhile", async () => {
  await paperMoon();
  const root = flaggedFolder(MAPS_ROOT_FLAG);
  const flagged = () => ({ spycraft2: { [FILED_MAPS_FLAG]: true } });
  folderDoc({ name: "Filed", type: "Scene", folder: root.id, flags: flagged() }, "a4");
  const extra = folderDoc({ name: "Filed", type: "Scene", folder: root.id, flags: flagged() }, "z2");
  folderDoc({ name: "Job", type: "Scene", folder: extra.id });
  sceneDoc("unflagged", "Stays too", extra.id);
  const updateFolders = foundry.documents.Folder.implementation.updateDocuments;
  foundry.documents.Folder.implementation.updateDocuments = async updates => {
    await updateFolders(updates);
    delete extra.flags.spycraft2[FILED_MAPS_FLAG];
  };
  assert.equal(await maps.mergeDuplicateMapsFolders(), 0);
  foundry.documents.Folder.implementation.updateDocuments = updateFolders;
  assert.deepEqual([folders.has(extra.id), scenes.get("unflagged").folderId], [true, extra.id]);
});

test("a merge stops when another GC becomes the active GM or the feature is switched off meanwhile", async () => {
  for (const change of [() => (game.users.activeGM = { id: "bea" }), () => (settings.missionsNext = false)]) {
    await paperMoon();
    const root = flaggedFolder(MAPS_ROOT_FLAG);
    const flagged = () => ({ spycraft2: { [FILED_MAPS_FLAG]: true } });
    folderDoc({ name: "Filed", type: "Scene", folder: root.id, flags: flagged() }, "a5");
    const extra = folderDoc({ name: "Filed", type: "Scene", folder: root.id, flags: flagged() }, "z5");
    folderDoc({ name: "Job", type: "Scene", folder: extra.id });
    sceneDoc("held", "Held", extra.id);
    const updateFolders = foundry.documents.Folder.implementation.updateDocuments;
    foundry.documents.Folder.implementation.updateDocuments = async updates => {
      await updateFolders(updates);
      change();
    };
    try {
      assert.equal(await maps.mergeDuplicateMapsFolders(), 0);
    } finally {
      foundry.documents.Folder.implementation.updateDocuments = updateFolders;
      game.users.activeGM = game.user;
      settings.missionsNext = true;
    }
    assert.deepEqual([folders.has(extra.id), scenes.get("held").folderId], [true, extra.id]);
  }
});

test("File's effect fails when a module redirects the folder's move into Filed", async () => {
  await paperMoon();
  journalDoc("rd", "Red Dune", planned("Red Dune", { code: "RD" }));
  const rdFolder = await maps.makeMapsFolder("rd");
  await journals.get("rd").update({ "flags.spycraft2.==mission": { ...recordOf("rd"), ...stateFields("filed") } });
  const folder = folders.get(rdFolder);
  const update = folder.update.bind(folder);
  folder.update = async () => update({ folder: null });
  await assert.rejects(maps.fileMaps({ journalId: "rd" }), /could not be moved into Filed/);
  folder.update = update;
  assert.equal(await maps.fileMaps({ journalId: "rd" }), true);
  assert.equal(folders.get(rdFolder).parentId, flaggedFolder(FILED_MAPS_FLAG).id);
});

test("a mission already filed when its folder is asked for gets the folder linked", async () => {
  await paperMoon();
  journalDoc("af", "Ash Fall", planned("Ash Fall", { code: "AF" }));
  await journals.get("af").update({ "flags.spycraft2.==mission": { ...recordOf("af"), ...stateFields("filed") } });
  const folderId = await maps.makeMapsFolder("af");
  assert.ok(folderId);
  assert.equal(recordOf("af").mapsFolderId, folderId);
});

test("File's effect fails when a module strips the flag from a folder it makes", async () => {
  await paperMoon();
  journalDoc("sf", "Salt Flat", planned("Salt Flat", { code: "SF" }));
  const sfFolder = await maps.makeMapsFolder("sf");
  await journals.get("sf").update({ "flags.spycraft2.==mission": { ...recordOf("sf"), ...stateFields("filed") } });
  whileCreating = data => {
    whileCreating = null;
    delete data.flags;
  };
  await assert.rejects(maps.fileMaps({ journalId: "sf" }), /Filed folder could not be made/);
  assert.equal(folders.get(sfFolder).parentId, flaggedFolder(MAPS_ROOT_FLAG).id);
  assert.equal(await maps.fileMaps({ journalId: "sf" }), true);
  assert.equal(folders.get(sfFolder).parentId, flaggedFolder(FILED_MAPS_FLAG).id);
});

test("a rename answered after the feature is switched off changes nothing", async () => {
  await paperMoon();
  const folder = folders.get(recordOf("pm").mapsFolderId);
  whileAsking = () => (settings.missionsNext = false);
  await journals.get("pm").update({ name: "Paper Sun" });
  await new Promise(resolve => setImmediate(resolve));
  settings.missionsNext = true;
  assert.equal(confirms.length, 1);
  assert.equal(folder.name, "Paper Moon");
});
