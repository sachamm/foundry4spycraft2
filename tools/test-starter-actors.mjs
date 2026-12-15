import test from "node:test";
import assert from "node:assert/strict";
import { setupActorFolders } from "../module/actor-folders.mjs";
import { buildPacks } from "./lib/pack-docs.mjs";
import { computeNpcProfile } from "../module/rules/npcs.mjs";

const { packs } = buildPacks();
const cast = packs["sample-npcs"];

test("starter cast has one mastermind, three henchmen and eight minion profiles with valid scalable builds", () => {
  assert.equal(cast.docs.length, 12);
  for (const [role, count] of [
    ["mastermind", 1],
    ["henchman", 3],
    ["minion", 8]
  ]) {
    const docs = cast.docs.filter(doc => doc.system.npcProfile.qualities.some(q => q.id === role));
    assert.equal(docs.length, count);
    for (const doc of docs) {
      assert.equal(doc.system.npcType, role === "minion" ? "standard" : "special");
      assert.ok(doc.flags.spycraft2.sampleNpc);
      assert.ok(cast.folders.some(folder => folder._id === doc.folder));
      assert.ok(doc.embedded.items.length);
      for (let tl = 1; tl <= 20; tl++) {
        const result = computeNpcProfile(doc.system.npcProfile, doc.system.npcType, tl, doc.system.abilities);
        assert.deepEqual(result.warnings, [], `${doc.name} TL ${tl}`);
        assert.ok(result.complete);
      }
      if (role !== "minion") {
        const result = computeNpcProfile(doc.system.npcProfile, "special", 1, doc.system.abilities);
        assert.equal(doc.system.vitality.value, result.health[0]);
        assert.equal(doc.system.wounds.value, result.health[1]);
        assert.equal(doc.prototypeToken.actorLink, true);
      }
    }
  }
});

function fixture({
  gm = true,
  leading = true,
  failAt = 0,
  committedFailure = false,
  legacy = false,
  companions = false
} = {}) {
  const settings = new Map([
    ["actorFolderSetup", legacy],
    ["sampleActorSetup", {}]
  ]);
  const folders = [];
  const actors = [];
  let calls = 0;
  const folder = data => ({
    id: `folder-${folders.length}`,
    type: "Actor",
    folder: null,
    sort: 0,
    ...data,
    async update(patch) {
      Object.assign(this, patch);
    }
  });
  if (legacy) folders.push(folder({ name: "Sample Level-1 Agents" }));
  function actor(data) {
    return {
      ...data,
      id: `world-${actors.length}`,
      uuid: `Actor.world-${actors.length}`,
      folder: folders.find(f => f.id === data.folder),
      system: {
        ...data.system,
        activeFeatNames: companions
          ? (data.items ?? []).filter(item => item.type === "feat").map(item => item.name)
          : []
      },
      getFlag(scope, key) {
        return this.flags?.[scope]?.[key];
      },
      async update(patch) {
        if (patch.folder) this.folder = folders.find(f => f.id === patch.folder);
      },
      async setFlag(scope, key, value) {
        this.flags[scope][key] = value;
      }
    };
  }
  globalThis.game = {
    user: { id: "gm", isGM: gm },
    users: { activeGM: { id: leading ? "gm" : "other" } },
    settings: {
      get: (_s, key) => structuredClone(settings.get(key)),
      set: async (_s, key, value) => settings.set(key, structuredClone(value))
    },
    folders,
    actors,
    packs: new Map(
      ["sample-npcs", "sample-agents"].map(name => [
        `spycraft2.${name}`,
        {
          getDocuments: async () =>
            packs[name].docs.map(source => ({
              name: source.name,
              uuid: `Compendium.spycraft2.${name}.Actor.${source._id}`,
              getFlag: (scope, key) => source.flags[scope][key],
              toObject: () => {
                const { embedded, ...data } = structuredClone(source);
                return { ...data, items: embedded.items };
              }
            }))
        }
      ])
    )
  };
  globalThis.Folder = {
    create: async data => {
      const result = folder(data);
      folders.push(result);
      return result;
    }
  };
  globalThis.Actor = {
    create: async data => {
      calls++;
      if (calls === failAt && !committedFailure) throw Error("disconnected before create");
      assert.equal(data._id, undefined);
      const result = actor(data);
      actors.push(result);
      if (calls === failAt && committedFailure) throw Error("disconnected after create");
      return result;
    }
  };
  return {
    actors,
    folders,
    settings,
    actor,
    get calls() {
      return calls;
    }
  };
}

test("new and previously initialized worlds receive all starter actors in the right folders once", async () => {
  for (const legacy of [false, true]) {
    const f = fixture({ legacy });
    await setupActorFolders();
    assert.equal(f.actors.length, 28);
    assert.deepEqual(f.folders.map(f => f.name).sort(), ["Henchmen", "Masterminds", "Minions", "Sample PCs"]);
    for (const [name, count] of [
      ["Masterminds", 1],
      ["Henchmen", 3],
      ["Minions", 8],
      ["Sample PCs", 16]
    ])
      assert.equal(f.actors.filter(actor => actor.folder.name === name).length, count);
    assert.equal(f.settings.get("sampleActorSetup").status, "done");
    f.actors[0].name = "My edited villain";
    f.actors[0].folder = null;
    f.actors.pop();
    await setupActorFolders();
    assert.equal(f.calls, 28);
    assert.equal(f.actors[0].name, "My edited villain");
    assert.equal(f.actors[0].folder, null);
    assert.equal(f.actors.length, 27);
  }
});

test("manual sample imports are adopted without replacing their data or creating duplicates", async () => {
  const f = fixture();
  const source = packs["sample-agents"].docs[0];
  const existing = f.actor({ name: "My renamed PC", flags: source.flags, system: {} });
  f.actors.push(existing);
  await setupActorFolders();
  assert.equal(f.calls, 27);
  assert.equal(existing.name, "My renamed PC");
  assert.equal(existing.folder.name, "Sample PCs");
});

test("interrupted imports resume, including a create committed before disconnect, without duplicates", async () => {
  const log = console.error;
  console.error = () => {};
  try {
    for (const committedFailure of [false, true]) {
      const f = fixture({ failAt: 6, committedFailure });
      await setupActorFolders();
      assert.equal(f.settings.get("sampleActorSetup").status, "pending");
      await setupActorFolders();
      assert.equal(f.actors.length, 28);
      assert.equal(
        new Set(f.actors.map(a => a.getFlag("spycraft2", "sampleNpc") ?? a.getFlag("spycraft2", "sampleAgent"))).size,
        28
      );
      assert.equal(f.settings.get("sampleActorSetup").status, "done");
    }
  } finally {
    console.error = log;
  }
});

test("non-leading clients do nothing, concurrent leading calls share one import, missing packs retry", async () => {
  for (const options of [{ gm: false }, { leading: false }]) {
    const f = fixture(options);
    await setupActorFolders();
    assert.equal(f.calls, 0);
    assert.equal(f.folders.length, 0);
  }
  const f = fixture();
  await Promise.all([setupActorFolders(), setupActorFolders()]);
  assert.equal(f.calls, 28);
  const retry = fixture();
  const pack = game.packs.get("spycraft2.sample-agents");
  game.packs.delete("spycraft2.sample-agents");
  const log = console.error;
  console.error = () => {};
  try {
    await setupActorFolders();
  } finally {
    console.error = log;
  }
  assert.equal(retry.calls, 0);
  assert.equal(retry.settings.get("sampleActorSetup").status, "pending");
  game.packs.set("spycraft2.sample-agents", pack);
  await setupActorFolders();
  assert.equal(retry.calls, 28);
});

test("automatic PC setup includes the real Scout animal partner in Sample PCs, linked once to its world owner", async () => {
  const f = fixture({ companions: true });
  await setupActorFolders();
  const partner = f.actors.find(actor => actor.getFlag("spycraft2", "sampleCompanion"));
  assert.ok(partner);
  const owner = f.actors.find(actor => actor.uuid === partner.system.companionOf.ownerUuid);
  assert.ok(owner?.getFlag("spycraft2", "sampleAgent"));
  assert.equal(partner.folder.name, "Sample PCs");
  assert.equal(f.actors.length, 29);
  await setupActorFolders();
  assert.equal(f.calls, 29);
});

test("starter setup batches folder and actor creation and stamps prepared poolMax when createDocuments exists", async () => {
  const f = fixture();
  let folderBatches = 0,
    actorBatches = 0,
    settingWrites = 0,
    keptPoolMax = false;
  const origSet = game.settings.set;
  game.settings.set = async (s, k, v) => {
    settingWrites++;
    return origSet(s, k, v);
  };
  for (const pack of game.packs.values()) {
    const origGet = pack.getDocuments;
    pack.getDocuments = async () =>
      (await origGet()).map((doc, index) => {
        const origToObject = doc.toObject;
        const uninitializedAgent = index === 0 && origToObject().type === "agent";
        return {
          ...doc,
          type: origToObject().type,
          toObject: () => {
            const obj = origToObject();
            if (uninitializedAgent)
              obj.flags = {
                ...obj.flags,
                spycraft2: { ...obj.flags?.spycraft2, poolMax: { vitality: 10, wounds: 12, actionDice: 3 } }
              };
            return obj;
          },
          system: uninitializedAgent
            ? { vitality: { value: 0, max: 10 }, wounds: { value: 12, max: 12 }, actionDice: { value: 3, max: 3 } }
            : { vitality: { value: 10, max: 10 }, wounds: { value: 12, max: 12 }, actionDice: { value: 3, max: 3 } }
        };
      });
  }
  globalThis.Folder.createDocuments = async list => {
    folderBatches++;
    const out = [];
    for (const data of list) out.push(await globalThis.Folder.create(data));
    return out;
  };
  let unstampedCount = 0;
  globalThis.Actor.createDocuments = async (list, opts) => {
    actorBatches++;
    keptPoolMax = opts?.spycraft2KeepPoolMax === true;
    const out = [];
    for (const data of list) {
      if (data.flags?.spycraft2?.poolMax) {
        assert.deepEqual(
          data.flags.spycraft2.poolMax,
          data.type === "agent" ? { vitality: 10, wounds: 12, actionDice: 3 } : { vitality: 10, wounds: 12 }
        );
      } else {
        unstampedCount++;
      }
      out.push(await globalThis.Actor.create(data));
    }
    return out;
  };
  await setupActorFolders();
  assert.equal(folderBatches, 1);
  assert.equal(actorBatches, 1);
  assert.equal(keptPoolMax, true);
  assert.equal(unstampedCount, 1, "uninitialized positive-max pool stays unstamped for first-time fill");
  assert.equal(f.actors.length, 28);
  assert.equal(settingWrites, 3, "actorFolderSetup + pending + done (not one write per actor)");
});

test("partial Actor.createDocuments batch matches receipts by flag and imports omitted actors on retry", async () => {
  const f = fixture();
  let omitIndex = 5;
  let omittedKey = null;
  globalThis.Folder.createDocuments = async list => {
    const out = [];
    for (const data of list) out.push(await globalThis.Folder.create(data));
    return out;
  };
  globalThis.Actor.createDocuments = async list => {
    const out = [];
    for (let i = 0; i < list.length; i++) {
      if (i === omitIndex) {
        const flags = list[i].flags.spycraft2;
        omittedKey = flags.sampleNpc ? `sampleNpc:${flags.sampleNpc}` : `sampleAgent:${flags.sampleAgent}`;
        continue;
      }
      out.push(await globalThis.Actor.create(list[i]));
    }
    omitIndex = -1;
    return out;
  };
  const log = console.error;
  console.error = () => {};
  try {
    await setupActorFolders();
    const state = f.settings.get("sampleActorSetup");
    assert.equal(state.status, "pending");
    assert.equal(f.actors.length, 27);
    assert.equal(Object.keys(state.imported).length, 27);
    assert.equal(state.imported[omittedKey], undefined, "omitted actor has no receipt");
    for (const [key, id] of Object.entries(state.imported)) {
      const [flag, slug] = key.split(":");
      const actor = f.actors.find(a => a.id === id);
      assert.equal(actor?.getFlag("spycraft2", flag), slug, `receipt ${key} points at matching actor`);
    }
    await setupActorFolders();
    assert.equal(f.actors.length, 28);
    assert.equal(f.settings.get("sampleActorSetup").status, "done");
    assert.ok(f.settings.get("sampleActorSetup").imported[omittedKey]);
  } finally {
    console.error = log;
  }
});

test("starter pack missing a slug imports nothing and stays retryable", async () => {
  const f = fixture();
  const pack = game.packs.get("spycraft2.sample-agents");
  const origGet = pack.getDocuments;
  pack.getDocuments = async () => {
    const docs = await origGet();
    const broken = docs.map((doc, idx) =>
      idx === 0 ? { ...doc, getFlag: (s, k) => (k === "sampleAgent" ? "" : doc.getFlag(s, k)) } : doc
    );
    return broken;
  };
  const log = console.error;
  console.error = () => {};
  try {
    await setupActorFolders();
    assert.equal(f.actors.length, 0);
    assert.equal(f.settings.get("sampleActorSetup").status, "pending");
  } finally {
    console.error = log;
  }
});

test("companion failure partway through a batch preserves earlier receipts so retry respects GM deletes", async () => {
  const f = fixture({ companions: true });
  const origUi = globalThis.ui;
  globalThis.ui = { notifications: { info() {}, warn() {} } };
  let failCompanion = true;
  const origCreate = globalThis.Actor.create;
  globalThis.Folder.createDocuments = async list => {
    const out = [];
    for (const data of list) out.push(await globalThis.Folder.create(data));
    return out;
  };
  globalThis.Actor.createDocuments = async list => {
    const out = [];
    for (const data of list) out.push(await origCreate(data));
    return out;
  };
  globalThis.Actor.create = async data => {
    if (failCompanion && data.flags?.spycraft2?.sampleCompanion) {
      failCompanion = false;
      throw new Error("companion write failed");
    }
    return origCreate(data);
  };
  const log = console.error;
  console.error = () => {};
  try {
    await setupActorFolders();
    const state = f.settings.get("sampleActorSetup");
    assert.equal(state.status, "pending");
    const recordedKeys = Object.keys(state.imported);
    assert.ok(recordedKeys.length > 0, "actors confirmed before the companion failure keep their receipts");
    // Delete the first confirmed actor before retrying; its saved receipt must prevent recreation.
    const [firstKey] = recordedKeys;
    const deletedId = state.imported[firstKey];
    const deleteIdx = f.actors.findIndex(actor => actor.id === deletedId);
    assert.ok(deleteIdx >= 0);
    f.actors.splice(deleteIdx, 1);
    await setupActorFolders();
    assert.equal(f.settings.get("sampleActorSetup").status, "done");
    assert.equal(
      f.actors.some(actor => {
        const [flag, slug] = firstKey.split(":");
        return actor.getFlag("spycraft2", flag) === slug;
      }),
      false,
      "deliberately deleted actor with a persisted receipt is not recreated on retry"
    );
    assert.equal(
      f.actors.filter(actor => actor.getFlag("spycraft2", "sampleCompanion")).length,
      1,
      "failed companion is created on retry"
    );
  } finally {
    console.error = log;
    globalThis.ui = origUi;
  }
});
