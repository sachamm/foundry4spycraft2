/** Pure Node shim for Spycraft 2.0 sheets, apps, DataModels, and roll dialogs (no DOM). */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import Handlebars from "handlebars";
import { escapeHTML, installFoundry, randomID } from "../lib/fake-foundry.mjs";

const DEFAULT_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const isPlainObject = v => v !== null && typeof v === "object" && !Array.isArray(v) && v.constructor === Object;
const sheetOpts = o => (o && typeof o === "object" && "document" in o ? o : { document: o });

/** Foundry-compatible Collection wrapper over Map. */
export class FoundryCollection extends Map {
  constructor(entries = []) {
    super();
    for (const item of entries) {
      if (Array.isArray(item) && item.length === 2 && typeof item[0] === "string") this.set(item[0], item[1]);
      else if (item && typeof item === "object") {
        const key = item.id ?? item._id ?? item.key;
        if (key !== undefined) this.set(key, item);
      }
    }
  }
  get contents() {
    return [...super.values()];
  }
  [Symbol.iterator]() {
    return super.values();
  }
  getName(name) {
    for (const v of super.values()) if (v?.name === name) return v;
    return undefined;
  }
  forEach(fn) {
    for (const [k, v] of super.entries()) fn(v, k, this);
  }
}
for (const m of ["filter", "find", "some", "every", "map", "reduce"]) {
  FoundryCollection.prototype[m] = function (...args) {
    return this.contents[m](...args);
  };
}

function walkPath(object, path, create = false) {
  if (!object || !path) return null;
  const parts = String(path).split(".");
  let node = object;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i];
    if (node[key] == null || typeof node[key] !== "object") {
      if (!create) return null;
      node[key] = {};
    }
    node = node[key];
  }
  return { node, leaf: parts.at(-1) };
}

const getProperty = (obj, path) => walkPath(obj, path)?.node?.[String(path).split(".").at(-1)];
const hasProperty = (obj, path) => {
  const hit = walkPath(obj, path);
  return Boolean(hit && typeof hit.node === "object" && hit.leaf in hit.node);
};
const setProperty = (obj, path, value) => {
  const hit = walkPath(obj, path, true);
  if (!hit) return false;
  hit.node[hit.leaf] = value;
  return true;
};
const deleteProperty = (obj, path) => {
  const hit = walkPath(obj, path);
  if (!hit || !Object.hasOwn(hit.node, hit.leaf)) return false;
  delete hit.node[hit.leaf];
  return true;
};

function mergeObject(original = {}, other = {}, options = {}) {
  const { inplace = true, insertKeys = true, overwrite = true, recursive = true } = options;
  const target = inplace ? original : structuredClone(original);
  if (!other || typeof other !== "object") return target;
  for (const [rawKey, value] of Object.entries(other)) {
    if (rawKey.startsWith("-=")) {
      delete target[rawKey.slice(2)];
      continue;
    }
    const key = rawKey.startsWith("==") ? rawKey.slice(2) : rawKey;
    const exists = Object.hasOwn(target, key);
    if (!exists && !insertKeys) continue;
    if (recursive && isPlainObject(value) && isPlainObject(target[key]) && !rawKey.startsWith("==")) {
      mergeObject(target[key], value, { ...options, inplace: true });
    } else if (overwrite || !exists) target[key] = structuredClone(value);
  }
  return target;
}

function flattenObject(object, prefix = "") {
  const out = {};
  for (const [k, v] of Object.entries(object ?? {})) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (isPlainObject(v) && Object.keys(v).length > 0) Object.assign(out, flattenObject(v, path));
    else out[path] = v;
  }
  return out;
}

function expandObject(flat) {
  const out = {};
  for (const [k, v] of Object.entries(flat ?? {})) setProperty(out, k, v);
  return out;
}

function debounce(fn, delay) {
  let timer = null;
  return function (...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), delay);
  };
}

class StubField {
  constructor(options = {}, extra = null) {
    this.options = options;
    this.fields = extra;
  }
  getInitialValue(data = {}) {
    return data;
  }
  clean(value) {
    return value;
  }
  validate() {
    return null;
  }
}

class StubTypeDataModel {
  static defineSchema() {
    return {};
  }
  static get schema() {
    if (!this._schema) {
      this._schema = {
        fields: this.defineSchema(),
        getInitialValue: (d = {}) => d,
        clean: d => d,
        validate: () => null
      };
    }
    return this._schema;
  }
  constructor(data = {}, options = {}) {
    Object.assign(this, data);
    if (options.parent !== undefined) this.parent = options.parent;
  }
  toObject() {
    const sf = this.constructor?.schema?.fields;
    const out = {};
    for (const k of sf ? Object.keys(sf) : Object.keys(this)) {
      if (k === "parent" || k.startsWith("_")) continue;
      const v = this[k];
      if (v !== undefined && typeof v !== "function")
        out[k] = typeof v?.toObject === "function" ? v.toObject() : structuredClone(v);
    }
    return out;
  }
  updateSource(changes = {}) {
    Object.assign(this, changes);
    return changes;
  }
}

class StubApplicationV2 {
  static DEFAULT_OPTIONS = {};
  static PARTS = {};
  static TABS = {};
  constructor(options = {}) {
    this.options = options;
    this.id = options.id ?? `app-${randomID()}`;
    this.tabGroups = { primary: this.constructor.TABS?.primary?.initial ?? "play" };
    this.rendered = false;
  }
  get isEditable() {
    return this._editable ?? this.options?.editable ?? true;
  }
  _prepareTabs(group) {
    const active = this.tabGroups?.[group] ?? this.constructor.TABS?.[group]?.initial;
    return Object.fromEntries(
      (this.constructor.TABS?.[group]?.tabs ?? []).map(t => [
        t.id,
        { ...t, active: t.id === active, cssClass: t.id === active ? "active" : "" }
      ])
    );
  }
  async _prepareContext() {
    return {};
  }
  async _preparePartContext(_partId, context) {
    return context;
  }
  render() {
    this.rendered = true;
    return this;
  }
  close() {
    this.rendered = false;
    return Promise.resolve(this);
  }
}

class StubActorSheetV2 extends StubApplicationV2 {
  constructor(options = {}) {
    super(sheetOpts(options));
    this.actor = this.document = this.options.document;
  }
  _prepareSubmitData(_e, _f, formData) {
    return formData.object;
  }
  async _processSubmitData(_e, _f, submitData) {
    return { updated: submitData };
  }
}

class StubItemSheetV2 extends StubApplicationV2 {
  constructor(options = {}) {
    super(sheetOpts(options));
    this.item = this.document = this.options.document;
  }
}

class StubAbstractSidebarTab extends StubApplicationV2 {
  constructor(options = {}) {
    super(options);
    this.isPopout = Boolean(options.isPopout);
  }
  _canRender() {
    return true;
  }
  async _onFirstRender() {}
}

const HandlebarsApplicationMixin = Base => class extends Base {};

class StubDocument {
  constructor(data = {}) {
    Object.assign(this, data);
  }
  getFlag(scope, key) {
    return this.flags?.[scope]?.[key];
  }
  async setFlag(scope, key, value) {
    ((this.flags ??= {})[scope] ??= {})[key] = value;
    return this;
  }
  async unsetFlag(scope, key) {
    if (this.flags?.[scope]) delete this.flags[scope][key];
    return this;
  }
  async update(patch = {}) {
    for (const [k, v] of Object.entries(patch)) setProperty(this, k, structuredClone(v));
    return this;
  }
  updateSource(changes = {}) {
    mergeObject(this, changes, { inplace: true });
    return changes;
  }
  toObject() {
    return {
      _id: this._id ?? this.id,
      id: this.id ?? this._id,
      name: this.name,
      type: this.type,
      system: structuredClone(this.system ?? {}),
      flags: structuredClone(this.flags ?? {})
    };
  }
}

class StubActor extends StubDocument {
  prepareData() {
    this.prepareBaseData();
    this.prepareEmbeddedDocuments();
    this.applyActiveEffects("initial");
    this.prepareDerivedData();
  }
  prepareDerivedData() {
    this.system?.prepareDerivedData?.();
  }
  getRollData() {
    return this.system?.getRollData?.() ?? {};
  }
  reset() {
    this.prepareData();
  }
}
for (const m of ["prepareBaseData", "prepareEmbeddedDocuments", "applyActiveEffects"])
  StubActor.prototype[m] = () => {};

class StubRoll {
  constructor(formula, data = {}) {
    this.formula = formula;
    this.data = data;
    this.total = 10;
    this.dice = [{ total: 10, results: [{ result: 10, active: true }] }];
  }
  async evaluate() {
    return this;
  }
  async toMessage(data = {}) {
    return globalThis.ChatMessage?.create?.({ ...data, rolls: [this] }) ?? data;
  }
}

/** Discover Foundry VTT `resources/app` directory if present (matching tools/check-schemas.mjs). */
export function discoverFoundryAppPath(explicitPath = process.env.FOUNDRY_APP_PATH) {
  return (
    [
      explicitPath,
      "/Applications/Foundry Virtual Tabletop.app/Contents/Resources/app",
      `${process.env.LOCALAPPDATA ?? ""}/Programs/Foundry Virtual Tabletop/resources/app`,
      `${process.env.HOME ?? ""}/foundryvtt/resources/app`
    ]
      .filter(Boolean)
      .find(p => existsSync(join(p, "common", "data", "fields.mjs"))) ?? null
  );
}

function createI18n(langRoot) {
  let strings = null;
  const load = () =>
    (strings ??= existsSync(join(langRoot, "lang", "en.json"))
      ? JSON.parse(readFileSync(join(langRoot, "lang", "en.json"), "utf8"))
      : {});
  const lookup = key =>
    String(key)
      .split(".")
      .reduce((n, part) => (n && typeof n === "object" ? n[part] : undefined), load());
  return {
    has: key => typeof lookup(key) === "string",
    localize: key => (typeof lookup(key) === "string" ? lookup(key) : String(key)),
    format: (key, data = {}) => {
      const text = lookup(key);
      return typeof text === "string"
        ? text.replace(/\{(\w+)\}/g, (m, k) => (k in data ? String(data[k]) : m))
        : String(key);
    }
  };
}

/** Hydrate an actor document + embedded items + DataModel from a serialized fixture. */
export function hydrateActor(
  raw,
  { ActorCtor, models, CollectionCtor = FoundryCollection, prepare = false, extra = {} }
) {
  const actor = new ActorCtor({
    id: raw.id,
    _id: raw.id,
    uuid: raw.uuid,
    name: raw.name,
    type: raw.type,
    img: raw.img,
    flags: structuredClone(raw.flags ?? {}),
    statuses: new Set(raw.statuses ?? []),
    effects: new CollectionCtor(),
    isOwner: true,
    hasPlayerOwner: raw.type === "agent",
    isToken: false,
    _source: { system: structuredClone(raw.system) },
    ...extra
  });
  actor.items = new CollectionCtor(
    raw.items.map(it => [it.id, Object.assign(new globalThis.Item(), structuredClone(it), { parent: actor })])
  );
  const ModelCtor = models?.actor?.[raw.type];
  actor.system = ModelCtor
    ? Object.assign(new ModelCtor(), structuredClone(raw.system), {
        parent: actor,
        _source: structuredClone(raw.system)
      })
    : structuredClone(raw.system);
  if (prepare) actor.prepareData?.();
  return actor;
}

/** Populate game.actors and game.combats from the combat-12 + combat-actors fixtures. */
export function seedCombatWorld(
  fixtures,
  { ActorCtor, models, CollectionCtor = FoundryCollection, prepareActors = true, makeActor = null } = {}
) {
  globalThis.game.actors.clear();
  globalThis.game.combats.clear();
  const actors = new Map();
  for (const [idx, raw] of fixtures["combat-actors"].entries()) {
    const actor = makeActor
      ? makeActor(raw, idx)
      : ActorCtor
        ? hydrateActor(raw, { ActorCtor, models, CollectionCtor, prepare: false })
        : {
            ...structuredClone(raw),
            items: new CollectionCtor(raw.items.map(it => [it.id, structuredClone(it)])),
            statuses: new Set(raw.statuses ?? []),
            effects: new CollectionCtor(),
            isOwner: true,
            hasPlayerOwner: raw.type === "agent",
            isToken: false
          };
    globalThis.game.actors.set(actor.id, actor);
    actors.set(actor.id, actor);
  }
  const c12 = fixtures["combat-12"];
  const turns = c12.combatants.map(c => ({
    id: c.id,
    actor: actors.get(c.actorId) ?? { uuid: c.actorUuid },
    actorId: c.actorId,
    initiative: c.initiative,
    hasPlayerOwner: c.hasPlayerOwner,
    isDefeated: c.isDefeated,
    flags: structuredClone(c.flags ?? {})
  }));
  const combat = {
    id: c12.id,
    _id: c12.id,
    uuid: `Combat.${c12.id}`,
    round: c12.round,
    turn: c12.turn,
    started: c12.started,
    turns,
    combatants: new CollectionCtor(turns.map(t => [t.id, t])),
    combatant: turns[c12.turn]
  };
  for (const t of turns) t.parent = t.combat = combat;
  globalThis.game.combats.set(combat.id, combat);
  globalThis.game.combat = combat;
  if (prepareActors) for (const actor of actors.values()) actor.prepareData?.();
  return { combat, actors };
}

/** Install the full Node sheet/app/DataModel shim on `globalThis` before dynamic module imports. */
export async function installSheetShim({
  targetRoot = DEFAULT_ROOT,
  foundryAppPath = discoverFoundryAppPath(),
  user = { id: "gm-bench", isGM: true },
  settings = {}
} = {}) {
  const world = installFoundry({
    user,
    settings: {
      countAmmunition: true,
      lockMode: "items",
      usagePeriods: { scene: "initial", session: "initial", mission: "initial", round: "initial" },
      campaign: { qualities: [] },
      sceneState: { scene: "initial", dramatic: false, source: null, dcBoosts: 0 },
      combatTrackerConfig: { skipDefeated: false },
      ...Object.fromEntries(
        "linguistics ownerApprovals tableTrust fastPath quickResolve".split(" ").map(k => [k, false])
      ),
      ...Object.fromEntries(
        "usagePeriodReview gcActionDice mission organizations conflicts missionDrafts".split(" ").map(k => [k, {}])
      ),
      ...settings
    }
  });

  const enrichStats = { calls: 0, bytes: 0 };
  const uuidMap = new Map();
  let foundryMode = "fake";
  let realCommon = null;
  if (foundryAppPath && existsSync(join(foundryAppPath, "common", "data", "fields.mjs"))) {
    const loadCommon = file => import(pathToFileURL(join(foundryAppPath, "common", file)).href);
    await loadCommon("primitives/_module.mjs");
    realCommon = {
      fields: await loadCommon("data/fields.mjs"),
      abstract: await loadCommon("abstract/_module.mjs"),
      utils: await loadCommon("utils/_module.mjs"),
      constants: await loadCommon("constants.mjs"),
      operators: await loadCommon("data/operators.mjs"),
      packages: await loadCommon("packages/_module.mjs"),
      documents: await loadCommon("documents/_module.mjs")
    };
    foundryMode = "real";
  } else Math.clamp ??= (n, low, high) => Math.max(low, Math.min(high, n));

  const [actors, items, messages, combats, scenes] = Array.from({ length: 5 }, () => new FoundryCollection());
  const UUID_COLS = { Actor: actors, ChatMessage: messages, Scene: scenes };
  const resolveUuid = uuid => {
    if (typeof uuid !== "string") return null;
    if (uuidMap.has(uuid)) return uuidMap.get(uuid);
    const dot = uuid.indexOf(".");
    return dot > 0 ? (UUID_COLS[uuid.slice(0, dot)]?.get(uuid.slice(dot + 1)) ?? null) : null;
  };
  globalThis.fromUuidSync = resolveUuid;
  globalThis.fromUuid = async uuid => resolveUuid(uuid);

  const utils = {
    ...(realCommon?.utils ?? {
      mergeObject,
      getProperty,
      setProperty,
      deleteProperty,
      hasProperty,
      flattenObject,
      expandObject,
      debounce
    }),
    escapeHTML,
    randomID,
    deepClone: v => structuredClone(v),
    duplicate: v => JSON.parse(JSON.stringify(v)),
    Collection: realCommon?.utils?.Collection ?? FoundryCollection
  };

  const fields = realCommon?.fields ?? {
    ArrayField: class extends StubField {
      constructor(el, opts = {}) {
        super(opts, el);
      }
    },
    SchemaField: class extends StubField {
      constructor(f, opts = {}) {
        super(opts, f);
      }
    },
    ...Object.fromEntries(
      "BooleanField HTMLField NumberField ObjectField StringField".split(" ").map(k => [k, class extends StubField {}])
    )
  };

  globalThis.foundry = {
    abstract: realCommon?.abstract ?? { TypeDataModel: StubTypeDataModel, Document: StubDocument },
    data: { fields, operators: realCommon?.operators ?? {} },
    utils,
    packages: realCommon?.packages ?? {},
    documents: {
      ...(realCommon?.documents ?? {}),
      collections: { Actors: { registerSheet() {} }, Items: { registerSheet() {} } }
    },
    audio: { AudioHelper: { play: async () => null } },
    prosemirror: {},
    applications: {
      instances: new Map(),
      api: {
        ApplicationV2: StubApplicationV2,
        HandlebarsApplicationMixin,
        DialogV2: globalThis.foundry.applications.api.DialogV2
      },
      sheets: {
        ActorSheetV2: StubActorSheetV2,
        ItemSheetV2: StubItemSheetV2,
        journal: {
          JournalEntryPageHandlebarsSheet: class extends StubApplicationV2 {
            static EDIT_PARTS = { header: {}, content: {}, footer: {} };
            static VIEW_PARTS = { content: {} };
          }
        }
      },
      apps: { DocumentSheetConfig: { registerSheet() {} } },
      sidebar: { AbstractSidebarTab: StubAbstractSidebarTab },
      ux: {
        TextEditor: {
          implementation: {
            async enrichHTML(html = "") {
              const text = String(html ?? "");
              enrichStats.calls += 1;
              enrichStats.bytes += Buffer.byteLength(text, "utf8");
              return text;
            }
          }
        }
      },
      handlebars: { getTemplate: async () => () => "", renderTemplate: async () => "" }
    }
  };
  globalThis.CONST = realCommon?.constants ??
    globalThis.CONST ?? { TABLE_RESULT_TYPES: { TEXT: "text", DOCUMENT: "document" } };

  const keybindings = new Map();
  const activeUser = {
    id: user.id ?? "gm-bench",
    name: "GM Bench",
    isGM: user.isGM !== false,
    isSelf: true,
    active: true
  };
  const users = new FoundryCollection([[activeUser.id, activeUser]]);
  Object.defineProperty(users, "activeGM", {
    configurable: true,
    get: () => users.find(u => u.isGM && u.active) ?? null
  });
  globalThis.game = {
    ...globalThis.game,
    user: activeUser,
    users,
    ready: true,
    system: { id: "spycraft2", documentTypes: { Actor: ["npc", "agent", "vehicle"], Item: [] } },
    modules: new Map(),
    model: { Actor: { npc: {}, agent: {}, vehicle: {} }, Item: {} },
    actors,
    items,
    messages,
    combats,
    combat: null,
    scenes,
    playlists: new FoundryCollection(),
    folders: new FoundryCollection(),
    packs: new Map(),
    time: { worldTime: 0 },
    i18n: createI18n(targetRoot),
    keybindings: {
      register: (ns, id, config) => keybindings.set(`${ns}.${id}`, config),
      get: (ns, id) => keybindings.get(`${ns}.${id}`)?.editable ?? []
    },
    tooltip: { deactivate() {}, activate() {} }
  };

  Object.assign(globalThis, {
    Actor: StubActor,
    Item: StubDocument,
    ActiveEffect: StubDocument,
    Combat: StubDocument,
    Combatant: StubDocument,
    RollTable: StubDocument,
    Roll: StubRoll
  });
  globalThis.Handlebars ??= Handlebars.create();
  globalThis.Hooks = {
    on: (name, fn) => (world.hooks[name] ??= []).push(fn),
    once: (name, fn) => {
      const wrapped = (...args) => {
        const list = world.hooks[name] ?? [];
        const idx = list.indexOf(wrapped);
        if (idx >= 0) list.splice(idx, 1);
        return fn(...args);
      };
      (world.hooks[name] ??= []).push(wrapped);
    },
    callAll: (name, ...args) => {
      for (const fn of [...(world.hooks[name] ?? [])]) fn(...args);
    }
  };

  const configMod = await import(pathToFileURL(join(targetRoot, "module", "config.mjs")).href);
  globalThis.CONFIG = {
    SPYCRAFT: structuredClone(configMod.SPYCRAFT),
    statusEffects: [],
    specialStatusEffects: {},
    queries: {},
    time: { roundTime: 6, formatters: {} },
    ChatMessage: { batchSize: 100 },
    Actor: { documentClass: StubActor, dataModels: {} },
    Item: { documentClass: StubDocument, dataModels: {} },
    JournalEntryPage: { documentClass: StubDocument, dataModels: {}, typeIcons: {} },
    ...Object.fromEntries(
      ["ActiveEffect", "Combat", "Combatant", "Folder", "JournalEntry", "RollTable"].map(k => [
        k,
        { documentClass: StubDocument }
      ])
    ),
    Canvas: {},
    ui: { sidebar: { TABS: { chat: {}, combat: {}, actors: {}, items: {} } } },
    debug: {}
  };

  const setupRollDialogsPath = join(targetRoot, "tools", "lib", "setup-roll-dialogs.mjs");
  if (existsSync(setupRollDialogsPath)) await import(pathToFileURL(setupRollDialogsPath).href);

  return {
    world,
    foundryMode,
    foundryAppPath,
    FoundryCollection,
    hydrateActor,
    seedCombatWorld,
    enrichStats,
    resetEnrichStats: () => (enrichStats.calls = enrichStats.bytes = 0),
    getEnrichStats: () => ({ ...enrichStats }),
    registerUuid: doc => doc?.uuid && uuidMap.set(doc.uuid, doc),
    clearUuids: () => uuidMap.clear()
  };
}
