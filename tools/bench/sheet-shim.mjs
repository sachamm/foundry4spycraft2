/**
 * Pure Node shim for Spycraft 2.0 sheets, apps, DataModels, and roll dialogs.
 * Extends tools/lib/fake-foundry.mjs without any DOM implementation (no happy-dom/jsdom).
 * Must be installed BEFORE dynamically importing system modules.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import Handlebars from "handlebars";
import { escapeHTML, installFoundry, randomID } from "../lib/fake-foundry.mjs";

const DEFAULT_ROOT = fileURLToPath(new URL("../..", import.meta.url));

/** Foundry-compatible Collection wrapper (iterates values, exposes .contents, .filter, .some, .map, .find, .get). */
export class FoundryCollection extends Map {
  constructor(entries = []) {
    super();
    for (const item of entries) {
      if (Array.isArray(item) && item.length === 2 && typeof item[0] === "string") {
        this.set(item[0], item[1]);
      } else if (item && typeof item === "object") {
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
    for (const value of super.values()) {
      if (value?.name === name) return value;
    }
    return undefined;
  }

  filter(predicate) {
    const out = [];
    for (const value of super.values()) {
      if (predicate(value)) out.push(value);
    }
    return out;
  }

  find(predicate) {
    for (const value of super.values()) {
      if (predicate(value)) return value;
    }
    return undefined;
  }

  some(predicate) {
    for (const value of super.values()) {
      if (predicate(value)) return true;
    }
    return false;
  }

  every(predicate) {
    for (const value of super.values()) {
      if (!predicate(value)) return false;
    }
    return true;
  }

  map(fn) {
    const out = [];
    let index = 0;
    for (const value of super.values()) {
      out.push(fn(value, index++));
    }
    return out;
  }

  reduce(fn, initial) {
    let acc = initial;
    let index = 0;
    for (const value of super.values()) {
      acc = fn(acc, value, index++);
    }
    return acc;
  }

  forEach(fn) {
    for (const [key, value] of super.entries()) {
      fn(value, key, this);
    }
  }
}

function getProperty(object, path) {
  if (!object || !path) return undefined;
  const parts = String(path).split(".");
  let node = object;
  for (const part of parts) {
    if (node == null || typeof node !== "object") return undefined;
    node = node[part];
  }
  return node;
}

function hasProperty(object, path) {
  if (!object || !path) return false;
  const parts = String(path).split(".");
  let node = object;
  for (const part of parts) {
    if (node == null || typeof node !== "object" || !(part in node)) return false;
    node = node[part];
  }
  return true;
}

function setProperty(object, path, value) {
  if (!object || !path) return false;
  const parts = String(path).split(".");
  let node = object;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i];
    if (node[key] == null || typeof node[key] !== "object") node[key] = {};
    node = node[key];
  }
  node[parts.at(-1)] = value;
  return true;
}

function deleteProperty(object, path) {
  if (!object || !path) return false;
  const parts = String(path).split(".");
  let node = object;
  for (let i = 0; i < parts.length - 1; i++) {
    node = node?.[parts[i]];
    if (node == null || typeof node !== "object") return false;
  }
  const leaf = parts.at(-1);
  if (Object.hasOwn(node, leaf)) {
    delete node[leaf];
    return true;
  }
  return false;
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) && value.constructor === Object;
}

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
    } else if (overwrite || !exists) {
      target[key] = structuredClone(value);
    }
  }
  return target;
}

function flattenObject(object, prefix = "") {
  const out = {};
  for (const [key, value] of Object.entries(object ?? {})) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (isPlainObject(value) && Object.keys(value).length > 0) {
      Object.assign(out, flattenObject(value, path));
    } else {
      out[path] = value;
    }
  }
  return out;
}

function expandObject(flat) {
  const out = {};
  for (const [key, value] of Object.entries(flat ?? {})) setProperty(out, key, value);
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
      const fields = this.defineSchema();
      this._schema = {
        fields,
        getInitialValue: (data = {}) => data,
        clean: data => data,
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
    const schemaFields = this.constructor?.schema?.fields;
    const keys = schemaFields ? Object.keys(schemaFields) : Object.keys(this);
    const out = {};
    for (const key of keys) {
      if (key === "parent" || key.startsWith("_")) continue;
      const value = this[key];
      if (value === undefined || typeof value === "function") continue;
      out[key] = typeof value?.toObject === "function" ? value.toObject() : structuredClone(value);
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
    const tabs = this.constructor.TABS?.[group]?.tabs ?? [];
    const active = this.tabGroups?.[group] ?? this.constructor.TABS?.[group]?.initial;
    return Object.fromEntries(
      tabs.map(t => [t.id, { ...t, active: t.id === active, cssClass: t.id === active ? "active" : "" }])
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
    const isOptionsWrapper = options && typeof options === "object" && "document" in options;
    super(isOptionsWrapper ? options : { document: options });
    this.actor = isOptionsWrapper ? options.document : options;
    this.document = this.actor;
  }

  _prepareSubmitData(_event, _form, formData) {
    return formData.object;
  }

  async _processSubmitData(_event, _form, submitData) {
    return { updated: submitData };
  }
}

class StubItemSheetV2 extends StubApplicationV2 {
  constructor(options = {}) {
    const isOptionsWrapper = options && typeof options === "object" && "document" in options;
    super(isOptionsWrapper ? options : { document: options });
    this.item = isOptionsWrapper ? options.document : options;
    this.document = this.item;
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

class StubActor {
  constructor(data = {}) {
    Object.assign(this, data);
  }
  getFlag(scope, key) {
    return this.flags?.[scope]?.[key];
  }
  async setFlag(scope, key, value) {
    this.flags ??= {};
    this.flags[scope] ??= {};
    this.flags[scope][key] = value;
    return this;
  }
  async unsetFlag(scope, key) {
    if (this.flags?.[scope]) delete this.flags[scope][key];
    return this;
  }
  updateSource(changes = {}) {
    mergeObject(this, changes, { inplace: true });
    return changes;
  }
  prepareData() {
    this.prepareBaseData?.();
    this.prepareEmbeddedDocuments?.();
    this.applyActiveEffects?.("initial");
    this.prepareDerivedData?.();
  }
  prepareBaseData() {}
  prepareEmbeddedDocuments() {}
  applyActiveEffects() {}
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

class StubDocument {
  constructor(data = {}) {
    Object.assign(this, data);
  }
  getFlag(scope, key) {
    return this.flags?.[scope]?.[key];
  }
  async setFlag(scope, key, value) {
    this.flags ??= {};
    this.flags[scope] ??= {};
    this.flags[scope][key] = value;
    return this;
  }
  async update(patch = {}) {
    for (const [k, v] of Object.entries(patch)) {
      setProperty(this, k, structuredClone(v));
    }
    return this;
  }
  updateSource(changes = {}) {
    mergeObject(this, changes, { inplace: true });
    return changes;
  }
}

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
  const candidates = [
    explicitPath,
    "/Applications/Foundry Virtual Tabletop.app/Contents/Resources/app",
    `${process.env.LOCALAPPDATA ?? ""}/Programs/Foundry Virtual Tabletop/resources/app`,
    `${process.env.HOME ?? ""}/foundryvtt/resources/app`
  ].filter(Boolean);
  return candidates.find(path => existsSync(join(path, "common", "data", "fields.mjs"))) ?? null;
}

function createI18n(langRoot) {
  let strings = null;
  const loadStrings = () => {
    if (!strings) {
      const langPath = join(langRoot, "lang", "en.json");
      strings = existsSync(langPath) ? JSON.parse(readFileSync(langPath, "utf8")) : {};
    }
    return strings;
  };
  const lookup = key =>
    String(key)
      .split(".")
      .reduce((node, part) => (node && typeof node === "object" ? node[part] : undefined), loadStrings());
  return {
    has: key => typeof lookup(key) === "string",
    localize: key => {
      const text = lookup(key);
      return typeof text === "string" ? text : String(key);
    },
    format: (key, data = {}) => {
      const text = lookup(key);
      if (typeof text !== "string") return String(key);
      return text.replace(/\{(\w+)\}/g, (m, name) => (name in data ? String(data[name]) : m));
    }
  };
}

/**
 * Install the full Node sheet/app/DataModel shim on `globalThis` before dynamic module imports.
 * @param {object} [options]
 * @param {string} [options.targetRoot]
 * @param {string|null} [options.foundryAppPath]
 * @param {object} [options.user]
 * @param {object} [options.settings]
 */
export async function installSheetShim({
  targetRoot = DEFAULT_ROOT,
  foundryAppPath = discoverFoundryAppPath(),
  user = { id: "gm-bench", isGM: true },
  settings = {}
} = {}) {
  const world = installFoundry({
    user,
    settings: {
      linguistics: false,
      countAmmunition: true,
      usagePeriods: { scene: "initial", session: "initial", mission: "initial", round: "initial" },
      usagePeriodReview: {},
      gcActionDice: {},
      mission: {},
      campaign: { qualities: [] },
      organizations: {},
      sceneState: { scene: "initial", dramatic: false, source: null, dcBoosts: 0 },
      conflicts: {},
      missionDrafts: {},
      lockMode: "items",
      ownerApprovals: false,
      tableTrust: false,
      fastPath: false,
      quickResolve: false,
      combatTrackerConfig: { skipDefeated: false },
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
  } else {
    Math.clamp ??= (n, low, high) => Math.max(low, Math.min(high, n));
  }

  const actors = new FoundryCollection();
  const items = new FoundryCollection();
  const messages = new FoundryCollection();
  const combats = new FoundryCollection();
  const scenes = new FoundryCollection();

  const resolveUuid = uuid => {
    if (typeof uuid !== "string") return null;
    if (uuidMap.has(uuid)) return uuidMap.get(uuid);
    if (uuid.startsWith("Actor.")) return actors.get(uuid.slice("Actor.".length)) ?? null;
    if (uuid.startsWith("ChatMessage.")) return messages.get(uuid.slice("ChatMessage.".length)) ?? null;
    if (uuid.startsWith("Scene.")) return scenes.get(uuid.slice("Scene.".length)) ?? null;
    return null;
  };

  globalThis.fromUuidSync = resolveUuid;
  globalThis.fromUuid = async uuid => resolveUuid(uuid);

  const utils = realCommon
    ? {
        ...realCommon.utils,
        escapeHTML,
        randomID,
        deepClone: v => structuredClone(v),
        duplicate: v => JSON.parse(JSON.stringify(v)),
        Collection: realCommon.utils.Collection ?? FoundryCollection
      }
    : {
        escapeHTML,
        randomID,
        deepClone: v => structuredClone(v),
        duplicate: v => JSON.parse(JSON.stringify(v)),
        mergeObject,
        getProperty,
        setProperty,
        deleteProperty,
        hasProperty,
        flattenObject,
        expandObject,
        debounce,
        Collection: FoundryCollection
      };

  const fields = realCommon
    ? realCommon.fields
    : {
        ArrayField: class extends StubField {
          constructor(element, opts = {}) {
            super(opts, element);
          }
        },
        BooleanField: class extends StubField {},
        HTMLField: class extends StubField {},
        NumberField: class extends StubField {},
        ObjectField: class extends StubField {},
        SchemaField: class extends StubField {
          constructor(fieldsObj, opts = {}) {
            super(opts, fieldsObj);
          }
        },
        StringField: class extends StubField {}
      };

  const abstract = realCommon
    ? realCommon.abstract
    : {
        TypeDataModel: StubTypeDataModel,
        Document: StubDocument
      };

  globalThis.foundry = {
    abstract,
    data: {
      fields,
      operators: realCommon?.operators ?? {}
    },
    utils,
    packages: realCommon?.packages ?? {},
    documents: {
      ...(realCommon?.documents ?? {}),
      collections: {
        Actors: { registerSheet() {} },
        Items: { registerSheet() {} }
      }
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
        ItemSheetV2: StubItemSheetV2
      },
      sidebar: {
        AbstractSidebarTab: StubAbstractSidebarTab
      },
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
      handlebars: {
        getTemplate: async () => () => "",
        renderTemplate: async () => ""
      }
    }
  };

  if (realCommon?.constants) {
    globalThis.CONST = realCommon.constants;
  } else {
    globalThis.CONST ??= { TABLE_RESULT_TYPES: { TEXT: "text", DOCUMENT: "document" } };
  }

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

  globalThis.Actor = StubActor;
  globalThis.Item = StubDocument;
  globalThis.ActiveEffect = StubDocument;
  globalThis.Combat = StubDocument;
  globalThis.Combatant = StubDocument;
  globalThis.RollTable = StubDocument;
  globalThis.Roll = StubRoll;
  globalThis.Handlebars ??= Handlebars.create();
  globalThis.Hooks = {
    on: (name, handler) => (world.hooks[name] ??= []).push(handler),
    once: (name, handler) => {
      const wrapped = (...args) => {
        const list = world.hooks[name] ?? [];
        const idx = list.indexOf(wrapped);
        if (idx >= 0) list.splice(idx, 1);
        return handler(...args);
      };
      (world.hooks[name] ??= []).push(wrapped);
    },
    callAll: (name, ...args) => {
      for (const handler of [...(world.hooks[name] ?? [])]) handler(...args);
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
    ActiveEffect: { documentClass: StubDocument },
    Combat: { documentClass: StubDocument },
    Combatant: { documentClass: StubDocument },
    Folder: { documentClass: StubDocument },
    JournalEntry: { documentClass: StubDocument },
    RollTable: { documentClass: StubDocument },
    Canvas: {},
    ui: { sidebar: { TABS: { chat: {}, combat: {}, actors: {}, items: {} } } },
    debug: {}
  };

  // Load roll dialog templates against targetRoot if present.
  const setupRollDialogsPath = join(targetRoot, "tools", "lib", "setup-roll-dialogs.mjs");
  if (existsSync(setupRollDialogsPath)) {
    await import(pathToFileURL(setupRollDialogsPath).href);
  }

  return {
    world,
    foundryMode,
    foundryAppPath,
    FoundryCollection,
    enrichStats,
    resetEnrichStats() {
      enrichStats.calls = 0;
      enrichStats.bytes = 0;
    },
    getEnrichStats() {
      return { ...enrichStats };
    },
    registerUuid(doc) {
      if (doc?.uuid) uuidMap.set(doc.uuid, doc);
    },
    clearUuids() {
      uuidMap.clear();
    }
  };
}
