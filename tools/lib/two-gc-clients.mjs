/**
 * A model of one Foundry world with two GC clients connected, for tests of work that both may start (#636).
 *
 * The server holds the world's documents and settings. A request takes one hop to reach it, is applied there in one
 * go, and its answer takes one hop back, so two clients that both read "not there yet" and then both ask to create
 * are answered the way Foundry answers them: a create without `keepId` is given a new id and admitted, and a create
 * with `keepId` is refused when the id is taken.
 *
 * Each client has its own `game` and `ui`, reached through the globals of whichever client's code is running
 * (AsyncLocalStorage follows the awaits), so the system's own modules run unchanged, twice at once.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { applyUpdate } from "../../module/migrations/index.mjs";
import { PERIOD_ITEMS } from "../../module/data/gear-year-index.mjs";

const running = new AsyncLocalStorage();
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const randomID = () => Array.from({ length: 16 }, () => ALPHABET[Math.floor(Math.random() * 62)]).join("");

/** One hop between a client and the server. */
export const hop = () => new Promise(resolve => setImmediate(resolve));

const SETTING_DEFAULTS = {
  "spycraft2.schemaVersion": 0,
  "spycraft2.migrationRun": {},
  "spycraft2.missionsMigration": "",
  "spycraft2.missionsNext": true,
  "spycraft2.mission": {},
  "spycraft2.missionDrafts": {},
  "spycraft2.campaign": {},
  "spycraft2.seasons": {},
  "spycraft2.sceneState": {},
  "spycraft2.usagePeriods": {},
  "core.combatTrackerConfig": {}
};

/**
 * @param {object} [world]
 * @param {object} [world.settings]  stored settings, by "scope.key"
 * @param {object[]} [world.items]  source data of the world's items
 * @param {object[]} [world.tokens]  tokens on the one scene: { id, name, actorId, delta }
 * @param {boolean} [world.sharedClaims]  false keeps each client's `migrationRun` setting to itself: the case of two
 *   clients that each claimed the run before the other's claim reached them
 */
export function twoClientWorld({ settings = {}, items = [], tokens = [], sharedClaims = true } = {}) {
  for (const name of ["game", "ui"])
    Object.defineProperty(globalThis, name, { configurable: true, get: () => running.getStore()?.[name] });

  const db = { Item: new Map(), Actor: new Map(), Folder: new Map(), JournalEntry: new Map() };
  const stored = new Map(Object.entries({ ...SETTING_DEFAULTS, ...structuredClone(settings) }));
  const clock = { now: 5_000_000 };
  /** Every create the server admitted, in order. */
  const admitted = [];
  let serial = 0;
  const serverId = () => `srv${String(++serial).padStart(13, "0")}`;
  const request = async apply => {
    await hop();
    const result = apply();
    await hop();
    return result;
  };
  const refuse = (id, where) => {
    throw new Error(`The _id [${id}] already exists within the ${where}`);
  };

  const page = data => {
    const made = {
      id: data._id,
      name: data.name,
      type: data.type,
      sort: data.sort ?? 0,
      ownership: { ...(data.ownership ?? { default: -1 }) },
      toObject: () => structuredClone({ ownership: made.ownership })
    };
    return made;
  };

  function makeDocument(type, data) {
    const doc = {
      documentName: type,
      source: structuredClone(data),
      items: [],
      pages: [],
      get id() {
        return doc.source._id;
      },
      get name() {
        return doc.source.name;
      },
      get type() {
        return doc.source.type;
      },
      get flags() {
        return doc.source.flags ?? {};
      },
      get system() {
        return doc.source.system ?? {};
      },
      get ownership() {
        return doc.source.ownership ?? { default: 0 };
      },
      get folder() {
        return db.Folder.get(doc.source.folder) ?? null;
      },
      toObject: () => structuredClone(doc.source),
      update: change =>
        request(() => {
          doc.source = applyUpdate(doc.source, change);
          return doc;
        }),
      createEmbeddedDocuments: (kind, rows, options = {}) =>
        request(() => {
          for (const row of rows)
            if (options.keepId && doc.pages.some(made => made.id === row._id))
              refuse(row._id, `parent collection: ${type} [${doc.id}] pages`);
          const made = rows.map(row => page({ ...row, _id: (options.keepId && row._id) || serverId() }));
          doc.pages.push(...made);
          for (const one of made)
            admitted.push({ type: kind, id: one.id, name: one.name, parent: doc.id, by: running.getStore()?.id });
          return made;
        }),
      deleteEmbeddedDocuments: (kind, ids) =>
        request(() => {
          doc.pages = doc.pages.filter(made => !ids.includes(made.id));
        }),
      updateEmbeddedDocuments: (kind, rows) =>
        request(() => {
          for (const { _id, ownership, ...change } of rows) {
            const target = doc.pages.find(made => made.id === _id);
            if (!target) throw new Error(`The ${kind} ${_id} does not exist`);
            Object.assign(target, change);
            if (ownership) target.ownership = { ...target.ownership, ...ownership };
          }
        })
    };
    return doc;
  }

  function create(type, rows, options) {
    const ids = rows.map(row => (options.keepId && row._id) || null);
    for (const id of ids) if (id && db[type].has(id)) refuse(id, `${type} collection`);
    return rows.map((row, index) => {
      const doc = makeDocument(type, { ...row, _id: ids[index] ?? serverId() });
      db[type].set(doc.id, doc);
      admitted.push({ type, id: doc.id, name: doc.name, by: running.getStore()?.id });
      return doc;
    });
  }
  const documentClass = type => ({
    implementation: {
      createDocuments: (rows, options = {}) => request(() => create(type, rows, options)),
      create: async (data, options = {}) => (await request(() => create(type, [data], options)))[0],
      updateDocuments: rows =>
        request(() =>
          rows.map(({ _id, ...change }) => {
            const doc = db[type].get(_id);
            doc.source = applyUpdate(doc.source, change);
            return doc;
          })
        )
    }
  });
  const collection = type => ({
    get: id => db[type].get(id),
    has: id => db[type].has(id),
    find: test => [...db[type].values()].find(test),
    filter: test => [...db[type].values()].filter(test),
    [Symbol.iterator]: () => db[type].values()
  });

  for (const item of items) create("Item", [item], { keepId: true });
  admitted.length = 0;

  const scene = { id: "docks", name: "Docks" };
  scene.tokens = tokens.map(({ delta, ...data }) => {
    const token = {
      actorLink: false,
      flags: {},
      ...data,
      parent: scene,
      uuid: `Scene.${scene.id}.Token.${data.id}`,
      _source: { delta },
      update: change => request(() => Object.assign(token, change))
    };
    return token;
  });
  const scenes = Object.assign([scene], {
    viewed: scene,
    active: scene,
    get: id => (id === scene.id ? scene : undefined)
  });

  const users = [
    { id: "gcA", isGM: true, active: true },
    { id: "gcB", isGM: true, active: true },
    { id: "player", isGM: false, active: true }
  ];

  globalThis.foundry = {
    utils: { randomID, mergeObject: (target, patch) => Object.assign(target, patch) },
    documents: { Folder: documentClass("Folder"), JournalEntry: documentClass("JournalEntry") }
  };
  globalThis.Item = documentClass("Item");
  globalThis.Actor = documentClass("Actor");
  globalThis.fromUuid = async uuid => {
    await hop();
    const entry = PERIOD_ITEMS.find(one => `Compendium.${one.pack}.Item.${one.id}` === uuid);
    if (!entry) return null;
    return {
      uuid,
      pack: entry.pack,
      toObject: () => ({ _id: entry.id, name: entry.name, type: entry.type, system: {} })
    };
  };

  /** One GC's client. `lead` is the user this client takes for the lead GC: itself, unless the test says otherwise. */
  function client(id) {
    const view = { id, lead: id, notices: [] };
    const key = name => (!sharedClaims && name === "spycraft2.migrationRun" ? `${id}:${name}` : name);
    const note = level => (message, options) => {
      view.notices.push([level, String(message?.message ?? message)]);
      return options?.progress ? { update() {} } : null;
    };
    view.ui = { notifications: { info: note("info"), warn: note("warn"), error: note("error") } };
    view.game = {
      user: users.find(user => user.id === id),
      users: {
        get: userId => users.find(user => user.id === userId),
        get activeGM() {
          const lead = users.find(user => user.id === view.lead && user.active);
          return lead ? { ...lead, isSelf: lead.id === id } : null;
        },
        [Symbol.iterator]: () => users[Symbol.iterator]()
      },
      world: { id: "model-world" },
      time: {
        worldTime: 0,
        get serverTime() {
          return clock.now;
        }
      },
      packs: [],
      scenes,
      actors: collection("Actor"),
      folders: collection("Folder"),
      journal: collection("JournalEntry"),
      items: Object.assign(collection("Item"), {
        fromCompendium(entry, { keepId = false } = {}) {
          const data = entry.toObject();
          data._stats = { compendiumSource: entry.uuid };
          if (!keepId) delete data._id;
          return data;
        }
      }),
      settings: {
        get: (scope, name) =>
          structuredClone(stored.get(key(`${scope}.${name}`)) ?? SETTING_DEFAULTS[`${scope}.${name}`]),
        set: (scope, name, value) => request(() => void stored.set(key(`${scope}.${name}`), structuredClone(value)))
      }
    };
    /** Run this client's code: `game` and `ui` are this client's for as long as it runs. */
    view.run = work => running.run(view, work);
    return view;
  }

  return {
    db,
    stored,
    clock,
    admitted,
    users,
    scene,
    setting: name => stored.get(name),
    a: client("gcA"),
    b: client("gcB")
  };
}
