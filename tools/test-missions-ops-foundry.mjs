import test from "node:test";
import assert from "node:assert/strict";

/* The write path bound to Foundry (module/apps/gc/missions/ops.mjs), against a small stand-in for the globals. */
const clone = value => (value === undefined ? undefined : structuredClone(value));
const hooks = {};
const settings = { missionsNext: false, mission: {}, sceneState: {}, campaign: {} };
const updates = [];
const prevented = new Set();
function journalDoc(id, name, record) {
  const doc = {
    id,
    name,
    folder: null,
    flags: { spycraft2: { mission: record } },
    async update(change, options) {
      // A module's preUpdate hook that returns false: Foundry resolves with nothing and writes nothing.
      if (prevented.has(id)) return undefined;
      // An update that changes nothing: Foundry writes nothing and resolves with nothing as well.
      const unchanged = Object.entries(change).every(([key, value]) =>
        key === "name" ? doc.name === value : JSON.stringify(doc.flags.spycraft2.mission) === JSON.stringify(value)
      );
      if (unchanged) return undefined;
      updates.push({ id, change: clone(change), options: clone(options) });
      for (const [key, value] of Object.entries(change)) {
        if (key === "name") doc.name = value;
        else if (key === "flags.spycraft2.==mission") doc.flags.spycraft2.mission = clone(value);
        else throw new Error(`unexpected update key ${key}`);
      }
      hooks.updateJournalEntry?.forEach(fn => fn(doc, change, options ?? {}, "ana"));
      return doc;
    }
  };
  return doc;
}
const journals = new Map();
const users = new Map([["ana", { id: "ana", active: true, isGM: true, name: "Ana" }]]);
globalThis.foundry = {
  utils: { deepClone: clone, randomID: () => "rid", getProperty: (o, p) => p.split(".").reduce((v, k) => v?.[k], o) }
};
globalThis.CONFIG = { queries: {} };
globalThis.Hooks = {
  on: (name, fn) => (hooks[name] ??= []).push(fn),
  once: (name, fn) => (hooks[name] ??= []).push(fn),
  callAll: (name, ...args) => hooks[name]?.forEach(fn => fn(...args))
};
globalThis.ui = { notifications: { warn() {}, error() {} } };
globalThis.game = {
  user: users.get("ana"),
  users: Object.assign(users, { activeGM: users.get("ana") }),
  time: { serverTime: 5000 },
  journal: Object.assign(journals, { [Symbol.iterator]: () => journals.values() }),
  folders: [],
  i18n: { has: () => false, localize: key => key, format: key => key },
  settings: {
    get(scope, key) {
      if (!(key in settings)) throw new Error(`"${key}" is not a registered setting`);
      return settings[key];
    },
    async set(scope, key, value) {
      // A module that vetoes the change: Foundry resolves and stores nothing.
      if (prevented.has(key)) return;
      settings[key] = clone(value);
      hooks.updateSetting?.forEach(fn => fn({ key: `${scope}.${key}` }));
    }
  }
};

const { missionOp, mirrorMission, reconcileMissions, registerMissionOps, OP_QUERY, OP_RESULT_QUERY } =
  await import("../module/apps/gc/missions/ops.mjs");
const { completeMissionRecord } = await import("../module/apps/gc/missions/record.mjs");
registerMissionOps();

test("with the switch off nothing runs: no operation, no repair, and the hooks return at once", async () => {
  assert.equal(typeof CONFIG.queries[OP_QUERY], "function");
  assert.equal(typeof CONFIG.queries[OP_RESULT_QUERY], "function");
  assert.deepEqual(await missionOp("rename", { name: "x" }), { ok: false, status: "off", message: "" });
  assert.deepEqual(await reconcileMissions(), { status: "off" });
  assert.equal(await mirrorMission(), false);
  assert.deepEqual(CONFIG.queries[OP_QUERY]({ id: "q", name: "rename" }, { user: { id: "ana" } }), { status: "off" });
  hooks["spycraft2.ready"].forEach(fn => fn());
  hooks.userConnected.forEach(fn => fn());
  assert.deepEqual(updates, []);
});

test("rename on the mission in play writes the setting and the journal's name; the mirror replaces the flag whole", async () => {
  settings.missionsNext = true;
  const record = { ...completeMissionRecord({ name: "Cold Lantern", active: true }), storyScenes: {} };
  settings.mission = { ...record, missionId: "cold", rev: 2, pending: null };
  journals.set("cold", journalDoc("cold", "Cold Lantern", { ...record, mirrorOf: 2, gone: "a key the setting lost" }));
  const result = await missionOp("rename", { name: "  Cold Lamp " });
  assert.deepEqual([result.ok, result.rev], [true, 3]);
  assert.equal(settings.mission.name, "Cold Lamp");
  assert.equal(settings.mission.damaged, false);
  assert.equal(journals.get("cold").name, "Cold Lamp");
  // Two writes (the setting and the journal's name) make it a transition, which ends with the mirror.
  assert.deepEqual(updates[0].change, { name: "Cold Lamp" });
  assert.equal(updates[0].options.spycraft2.missionOp, true);
  assert.equal(updates.length, 2, "its own rename does not run the operation a second time");
  assert.equal(settings.mission.pending, null);
  const mirror = updates.at(-1);
  assert.deepEqual(Object.keys(mirror.change), ["flags.spycraft2.==mission"]);
  assert.equal(mirror.options.render, false);
  const flag = journals.get("cold").flags.spycraft2.mission;
  assert.deepEqual([flag.mirrorOf, flag.name, "gone" in flag], [3, "Cold Lamp", false]);
  assert.equal(await mirrorMission(), false, "nothing is left to mirror");
  assert.equal((await missionOp("rename", { name: " " })).message, "A mission needs a name.");
});

test("Foundry's own Rename of a mission journal runs the rename operation on the lead", async () => {
  await journals.get("cold").update({ name: "Cold Lantern II" }, {});
  await new Promise(resolve => setImmediate(resolve));
  await mirrorMission();
  assert.equal(settings.mission.name, "Cold Lantern II");
  assert.equal(journals.get("cold").flags.spycraft2.mission.name, "Cold Lantern II");
});

test("a record written with a bad shape is stored repaired and marked damaged", async () => {
  const { registerMissionOp } = await import("../module/apps/gc/missions/ops.mjs");
  registerMissionOp("testBreak", { writes: ["mission"], apply: () => ({ record: { team: "not a list" } }) });
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.equal((await missionOp("testBreak")).ok, true);
  } finally {
    console.warn = warn;
  }
  assert.deepEqual([settings.mission.damaged, settings.mission.team], [true, []]);
});

test("a field write compares lists and objects by content, whatever the order of keys", async () => {
  const { registerMissionOp } = await import("../module/apps/gc/missions/ops.mjs");
  const written = [];
  const actor = {
    system: { tags: ["a", "b"], pool: { max: 3, value: 1 } },
    async update(change) {
      written.push(clone(change));
      for (const [path, value] of Object.entries(change))
        actor.system[path.split(".")[1].replace("==", "")] = clone(value);
      return actor;
    }
  };
  globalThis.fromUuid = async uuid => (uuid === "Actor.rook" ? actor : null);
  const field = (path, value, expect) => ({ field: { uuid: "Actor.rook", path, value, expect } });
  registerMissionOp("testFields", {
    writes: ["mission"],
    apply: (current, { then }) => ({ pending: { then } })
  });
  const run = then => missionOp("testFields", { then });
  // The same values again: nothing is written.
  assert.equal((await run([field("system.tags", ["a", "b"]), field("system.pool", { value: 1, max: 3 })])).ok, true);
  assert.deepEqual(written, []);
  // The expected value matches by content, so the new one is written; a stale expectation leaves the field alone.
  const second = await run([
    field("system.tags", ["c"], ["a", "b"]),
    field("system.pool", { max: 4, value: 4 }, { value: 9, max: 3 })
  ]);
  assert.equal(second.status, "done");
  assert.deepEqual(written, [{ "system.tags": ["c"] }]);
  assert.deepEqual(actor.system.pool, { max: 3, value: 1 });
  assert.equal(settings.mission.pending, null);
  // An object with fewer keys replaces the old one whole.
  assert.equal((await run([field("system.pool", { max: 5 })])).status, "done");
  assert.equal(written.length, 2, "each write was made once");
  assert.deepEqual(written.at(-1), { "system.==pool": { max: 5 } });
});

test("a journal update a module prevented counts as a failed write, and is finished once it goes through", async () => {
  prevented.add("cold");
  const stopped = await missionOp("rename", { name: "Cold Lantern III" });
  assert.equal(stopped.status, "failed");
  assert.equal(settings.mission.pending.op, "rename");
  assert.equal(journals.get("cold").name, "Cold Lantern II");
  prevented.clear();
  assert.equal((await reconcileMissions()).status, "done");
  assert.equal(settings.mission.pending, null);
  assert.equal(journals.get("cold").name, "Cold Lantern III");
});

test("a setting write a module prevented counts as a failed write too", async () => {
  const { registerMissionOp } = await import("../module/apps/gc/missions/ops.mjs");
  registerMissionOp("testScene", {
    writes: ["mission", "sceneState"],
    apply: () => ({ record: { caliber: 3 }, sceneState: { storySceneId: "s2" } })
  });
  prevented.add("sceneState");
  const stopped = await missionOp("testScene");
  assert.equal(stopped.status, "failed");
  assert.equal(settings.mission.pending.op, "testScene");
  prevented.clear();
  assert.equal((await reconcileMissions()).status, "done");
  assert.equal(settings.sceneState.storySceneId, "s2");
  assert.equal(settings.mission.pending, null);
});

test("a repair that repeats a journal write already made goes on to the writes after it", async () => {
  const planned = { ...completeMissionRecord({}), name: "Paper Trail", order: 4 };
  journals.set("plan", journalDoc("plan", "Paper Trail", planned));
  const before = updates.length;
  settings.mission = {
    ...settings.mission,
    pending: {
      op: "rename",
      journalId: "cold",
      by: "ana",
      at: 5000,
      step: 0,
      then: [
        { journal: { id: "plan", record: planned, name: "Paper Trail" } },
        { setting: "campaign", patch: { reordered: true } }
      ]
    }
  };
  assert.equal((await reconcileMissions()).status, "done");
  assert.equal(settings.mission.pending, null);
  assert.equal(settings.campaign.reordered, true);
  assert.deepEqual(
    updates.slice(before).filter(update => update.id === "plan"),
    []
  );
});

test("a stray mission is handed to the presenter and Make it Planned changes only its state", async () => {
  const { setMissionOpPresenter } = await import("../module/apps/gc/missions/ops.mjs");
  const stray = { ...completeMissionRecord({ name: "Glass Wake", active: true }), caliber: 4 };
  journals.set("glass", journalDoc("glass", "Glass Wake", stray));
  const seen = [];
  setMissionOpPresenter({ stray: ids => seen.push(ids) });
  try {
    assert.equal((await reconcileMissions()).status, "done");
    assert.deepEqual(seen, [["glass"]]);
    assert.equal((await missionOp("makePlanned", { journalId: "cold" })).status, "refused");
    assert.equal((await missionOp("makePlanned", { journalId: "glass" })).ok, true);
    const now = journals.get("glass").flags.spycraft2.mission;
    assert.deepEqual([now.state, now.active, now.ended, now.caliber], ["planned", false, false, 4]);
    assert.equal((await missionOp("makePlanned", { journalId: "glass" })).status, "refused");
    assert.deepEqual((await reconcileMissions()).stray, []);
  } finally {
    setMissionOpPresenter(null);
  }
});

test("an operation sees a plain world journal as its target and can give it a whole record", async () => {
  const { registerMissionOp } = await import("../module/apps/gc/missions/ops.mjs");
  const plain = journalDoc("notes", "Old notes", undefined);
  plain._stats = { createdTime: 1234 };
  journals.set("notes", plain);
  const record = { ...completeMissionRecord({ name: "Old notes" }), state: "filed", active: false, ended: false };
  let target;
  registerMissionOp("testGive", {
    writes: ["journal"],
    apply(current, { journalId }) {
      target = current.target;
      assert.equal(current.journals.find(journal => journal.id === "cold").createdTime, null);
      return { journals: { [journalId]: { record, give: true } } };
    }
  });
  assert.equal((await missionOp("testGive", { journalId: "notes" })).ok, true);
  assert.deepEqual(target, { id: "notes", name: "Old notes", folderId: null, createdTime: 1234 });
  assert.equal(journals.get("notes").flags.spycraft2.mission.state, "filed");
  assert.equal((await missionOp("testGive", { journalId: "notes" })).status, "refused");
});

test("a lead that does not acknowledge is handed to the presenter, unless the caller asks for the bare answer", async t => {
  const { setMissionOpPresenter } = await import("../module/apps/gc/missions/ops.mjs");
  const ben = { id: "ben", active: true, isGM: true, name: "Ben" };
  // Foundry's own timeout: a query nobody answers is rejected when its time is up.
  ben.query = (name, payload, { timeout }) =>
    new Promise((resolve, reject) => setTimeout(() => reject(new Error("timed out")), timeout));
  const wait = async sent => {
    for (let round = 0; round < 2; round += 1) {
      await new Promise(resolve => setImmediate(resolve));
      t.mock.timers.tick(5000);
    }
    return sent;
  };
  users.set("ben", ben);
  users.activeGM = ben;
  const asked = [];
  setMissionOpPresenter({
    silentLead: (name, args, opts, result) => asked.push([name, result.status]) && { ...result, cancelled: true }
  });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    assert.equal((await wait(missionOp("rename", { name: "Cold Lantern IV" }))).cancelled, true);
    assert.deepEqual(asked, [["rename", "noAnswer"]]);
    assert.equal((await wait(missionOp("rename", { name: "Cold Lantern IV" }, { ask: false }))).status, "noAnswer");
    assert.equal(asked.length, 1);
  } finally {
    t.mock.timers.reset();
    setMissionOpPresenter(null);
    users.delete("ben");
    users.activeGM = users.get("ana");
  }
});
