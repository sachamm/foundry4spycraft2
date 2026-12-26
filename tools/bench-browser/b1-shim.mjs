/**
 * Browser-side Foundry v14 global shim for Mode B1 (Offline UI-Lab).
 * Loaded via HTTP ESM from `/tools/bench-browser/b1-shim.mjs` so real repo modules
 * under `/module/` import and execute directly in Chromium.
 */
import { SPYCRAFT } from "../../module/config.mjs";
import { registerSystemHelpers } from "../../module/handlebars-helpers.mjs";
import { escapeHTML } from "../lib/fake-foundry.mjs";

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#x27;" };
const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, ch => ESCAPES[ch]);

let serial = 0;
const nextId = () => `b1${String((serial += 1)).padStart(14, "0")}`;

export class BrowserCollection extends Map {
  constructor(entries = []) {
    super();
    for (const entry of entries) {
      if (Array.isArray(entry) && entry.length === 2) this.set(entry[0], entry[1]);
      else if (entry && typeof entry === "object") {
        const key = entry.id ?? entry._id ?? entry.key ?? entry.collection;
        if (key !== undefined) this.set(key, entry);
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
  BrowserCollection.prototype[m] = function (...args) {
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

const propGet = (obj, path) => walkPath(obj, path)?.node?.[String(path).split(".").at(-1)];
const propHas = (obj, path) => {
  const hit = walkPath(obj, path);
  return Boolean(hit && typeof hit.node === "object" && hit.leaf in hit.node);
};
const propSet = (obj, path, value) => {
  const hit = walkPath(obj, path, true);
  if (!hit) return false;
  hit.node[hit.leaf] = value;
  return true;
};
const propDelete = (obj, path) => {
  const hit = walkPath(obj, path);
  if (!hit || !Object.hasOwn(hit.node, hit.leaf)) return false;
  delete hit.node[hit.leaf];
  return true;
};
const isPlain = v => v !== null && typeof v === "object" && !Array.isArray(v) && v.constructor === Object;

function deepMerge(original = {}, other = {}, options = {}) {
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
    if (recursive && isPlain(value) && isPlain(target[key]) && !rawKey.startsWith("==")) {
      deepMerge(target[key], value, { ...options, inplace: true });
    } else if (overwrite || !exists) target[key] = structuredClone(value);
  }
  return target;
}

function debounceFn(fn, delay) {
  let timer = null;
  return function (...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), delay);
  };
}

let langData = {};
const localizeKey = key => {
  const val = String(key ?? "")
    .split(".")
    .reduce((n, part) => (n && typeof n === "object" ? n[part] : undefined), langData);
  return typeof val === "string" ? val : String(key ?? "");
};
const formatKey = (key, data = {}) => {
  const text = localizeKey(key);
  return text.replace(/\{(\w+)\}/g, (m, k) => (k in data ? String(data[k]) : m));
};

let hbsEnv = null;
const compiledTemplates = new Map();
const rawTemplates = new Map();

function ensureHandlebars() {
  if (hbsEnv) return hbsEnv;
  const hbs = globalThis.Handlebars?.create ? globalThis.Handlebars.create() : globalThis.Handlebars;
  if (!hbs) throw new Error("Handlebars global missing in B1 shell.");
  registerSystemHelpers(hbs);
  const helpers = {
    localize: (key, options) => {
      const hash = options?.hash ?? {};
      return Object.keys(hash).length ? formatKey(key, hash) : localizeKey(key);
    },
    selectOptions: (choices, options) => {
      const hash = options?.hash ?? {};
      const selected = hash.selected;
      const blank = hash.blank;
      const valueAttr = hash.valueAttr ?? "value";
      const labelAttr = hash.labelAttr ?? "label";
      const doLoc = Boolean(hash.localize);
      const selectedSet = new Set(Array.isArray(selected) ? selected.map(String) : [String(selected ?? "")]);
      const parts = [];
      if (blank !== undefined && blank !== null && blank !== false) {
        const blankLabel = typeof blank === "string" ? blank : "";
        parts.push(`<option value="">${escapeHtml(blankLabel)}</option>`);
      }
      const list = Array.isArray(choices)
        ? choices.map(c =>
            c && typeof c === "object" ? [c[valueAttr] ?? c.id ?? "", c[labelAttr] ?? c.name ?? ""] : [c, c]
          )
        : Object.entries(choices ?? {});
      for (const [val, rawLabel] of list) {
        const strVal = String(val ?? "");
        const strLabel = doLoc ? localizeKey(rawLabel) : String(rawLabel ?? "");
        const sel = selectedSet.has(strVal) ? " selected" : "";
        parts.push(`<option value="${escapeHtml(strVal)}"${sel}>${escapeHtml(strLabel)}</option>`);
      }
      return new hbs.SafeString(parts.join(""));
    },
    checked: v => (v ? "checked" : ""),
    disabled: v => (v ? "disabled" : ""),
    numberFormat: v => String(v ?? ""),
    ifThen: (test, a, b) => (test ? a : b),
    concat: (...args) => args.slice(0, -1).map(String).join(""),
    eq: (a, b) => a === b,
    ne: (a, b) => a !== b,
    lt: (a, b) => a < b,
    lte: (a, b) => a <= b,
    gt: (a, b) => a > b,
    gte: (a, b) => a >= b,
    and: (...args) => args.slice(0, -1).every(Boolean),
    or: (...args) => args.slice(0, -1).some(Boolean),
    not: v => !v,
    object: options => options?.hash ?? {},
    json: v => JSON.stringify(v)
  };
  for (const [name, fn] of Object.entries(helpers)) hbs.registerHelper(name, fn);
  hbsEnv = hbs;
  return hbsEnv;
}

const templateFetchUrl = path => {
  if (path.startsWith("systems/spycraft2/")) return `/${path}`;
  if (path.startsWith("/")) return path;
  return `/${path}`;
};

export async function preloadTemplates(paths = []) {
  const hbs = ensureHandlebars();
  await Promise.all(
    paths.map(async path => {
      if (rawTemplates.has(path)) return;
      const res = await fetch(templateFetchUrl(path));
      if (!res.ok) return;
      const text = await res.text();
      rawTemplates.set(path, text);
      hbs.registerPartial(path, text);
    })
  );
}

export async function renderTemplatePath(path, context = {}) {
  const hbs = ensureHandlebars();
  if (!rawTemplates.has(path)) await preloadTemplates([path]);
  if (!compiledTemplates.has(path)) {
    const src = rawTemplates.get(path) ?? "";
    compiledTemplates.set(path, hbs.compile(src));
  }
  return compiledTemplates.get(path)(context, {
    data: { root: context },
    allowProtoPropertiesByDefault: true,
    allowProtoMethodsByDefault: true
  });
}

class BrowserApplicationV2 {
  static DEFAULT_OPTIONS = {};
  static PARTS = {};
  static TABS = {};
  constructor(options = {}) {
    this.options = options;
    this.id = options.id ?? `app-${nextId()}`;
    this.position = {
      width: options.position?.width ?? 900,
      height: options.position?.height ?? 720,
      left: 40,
      top: 40
    };
    this.tabGroups = { primary: this.constructor.TABS?.primary?.initial ?? "play" };
    this.rendered = false;
    this.element = null;
    this.parts = {};
  }
  get title() {
    return this.options?.window?.title ?? this.constructor.name;
  }
  get isEditable() {
    return this._editable ?? this.options?.editable ?? true;
  }
  bringToFront() {}
  setPosition(pos = {}) {
    Object.assign(this.position, pos);
    if (this.element && pos.width) this.element.style.width = `${pos.width}px`;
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
  async _renderHTML(context, options) {
    const partIds = options?.parts ?? Object.keys(this.constructor.PARTS ?? {});
    const out = {};
    for (const partId of partIds) {
      const def = this.constructor.PARTS?.[partId];
      if (!def?.template) continue;
      const partCtx = await this._preparePartContext(partId, context);
      const html = await renderTemplatePath(def.template, partCtx);
      const tpl = document.createElement("template");
      tpl.innerHTML = html.trim();
      const node = tpl.content.firstElementChild ?? document.createElement("div");
      node.dataset.applicationPart = partId;
      out[partId] = node;
    }
    return out;
  }
  _replaceHTML(result, content, options) {
    const requested = options?.parts;
    if (!requested || !this.element) {
      content.replaceChildren();
      this.parts = {};
    }
    for (const [partId, node] of Object.entries(result)) {
      const existing = content.querySelector(`[data-application-part="${partId}"]`);
      if (existing) existing.replaceWith(node);
      else content.append(node);
      this.parts[partId] = node;
    }
  }
  _preRender() {}
  _onRender() {}
  _onClose() {}
  // Once for each frame, as in Foundry: an application adds the listeners of its own window here.
  _attachFrameListeners() {
    this.element.addEventListener("click", ev => {
      const target = ev.target?.closest?.("[data-action]");
      if (!target) return;
      const action = target.dataset.action;
      const fn = this.constructor.DEFAULT_OPTIONS?.actions?.[action];
      if (typeof fn === "function") fn.call(this, ev, target);
    });
  }
  async render(options = {}) {
    const opts = typeof options === "boolean" ? { force: options } : (options ?? {});
    const isFirstRender = !this.rendered;
    const context = await this._prepareContext({ ...opts, isFirstRender });
    if (!isFirstRender) await this._preRender?.(context, opts);
    if (!this.element) {
      const root = document.createElement("div");
      root.id = this.id;
      const cls = [...(this.constructor.DEFAULT_OPTIONS?.classes ?? []), ...(this.options?.classes ?? [])];
      root.className = ["application", "themed", "theme-dark", ...cls].join(" ");
      root.style.width = `${this.position.width}px`;
      const header = document.createElement("header");
      header.className = "window-header";
      header.innerHTML = `<h4 class="window-title">${escapeHtml(this.title)}</h4>`;
      const content = document.createElement("section");
      content.className = "window-content";
      root.append(header, content);
      this.element = root;
      this._attachFrameListeners();
      const mount = document.getElementById("sc2-b1-stage") ?? document.body;
      mount.append(root);
    }
    const result = await this._renderHTML(context, opts);
    const content = this.element.querySelector(".window-content");
    this._replaceHTML(result, content, opts);
    this.rendered = true;
    globalThis.foundry.applications.instances.set(this.id, this);
    this._onRender(context, { ...opts, isFirstRender });
    globalThis.Hooks.callAll("renderApplicationV2", this, this.element, context, { ...opts, isFirstRender });
    return this;
  }
  async close(options = {}) {
    this.rendered = false;
    globalThis.foundry.applications.instances.delete(this.id);
    this._onClose(options);
    this.element?.remove();
    this.element = null;
    globalThis.Hooks.callAll("closeApplicationV2", this);
    return this;
  }
}

const HandlebarsAppMixin = Base => class extends Base {};

export async function installBrowserShim({ langUrl = "/lang/en.json", templatesUrl = "/lab/templates.json" } = {}) {
  Math.clamp ??= (n, low, high) => Math.max(low, Math.min(high, n));

  const [langRes, tplRes] = await Promise.all([fetch(langUrl), fetch(templatesUrl)]);
  if (langRes.ok) langData = await langRes.json();
  if (tplRes.ok) {
    const list = await tplRes.json();
    await preloadTemplates(list);
  }
  ensureHandlebars();

  const hookRegistry = new Map();
  const settingsMap = new Map(
    Object.entries({
      countAmmunition: true,
      lockMode: "items",
      usagePeriods: { scene: "initial", session: "initial", mission: "initial", round: "initial" },
      campaign: { qualities: [] },
      sceneState: { scene: "initial", dramatic: false, source: null, dcBoosts: 0 },
      combatTrackerConfig: { skipDefeated: false },
      linguistics: false,
      ownerApprovals: false,
      tableTrust: false,
      fastPath: false,
      quickResolve: false,
      trustTheTable: false,
      turnNotice: false,
      skipRollDialogs: false,
      usagePeriodReview: {},
      gcActionDice: {},
      mission: {},
      organizations: {},
      conflicts: {},
      missionDrafts: {},
      gcConsoleView: {},
      gcConsoleSections: {},
      gcConsoleWindow: true,
      gcFirstSessionDone: false,
      gcFirstCombatSeen: true,
      gcPeriod: "standard",
      gcCampaignPeriod: "standard"
    })
  );

  const uuidStore = new Map();
  const actors = new BrowserCollection();
  const items = new BrowserCollection();
  const messages = new BrowserCollection();
  const combats = new BrowserCollection();
  const scenes = new BrowserCollection();
  const packs = new BrowserCollection();
  const users = new BrowserCollection([["gm-b1", { id: "gm-b1", name: "GC", isGM: true, isSelf: true, active: true }]]);
  Object.defineProperty(users, "activeGM", {
    configurable: true,
    get: () => users.find(u => u.isGM && u.active) ?? null
  });

  const tooltip = {
    element: null,
    tooltip: null,
    activate(el) {
      this.element = el ?? null;
      const box = document.getElementById("tooltip");
      if (box && el) {
        box.textContent = el.dataset?.tooltip ?? "";
        box.classList.add("active");
        this.tooltip = box;
      }
    },
    deactivate() {
      this.element = null;
      const box = document.getElementById("tooltip");
      if (box) {
        box.classList.remove("active");
        box.textContent = "";
      }
    }
  };

  globalThis.Hooks = {
    on(name, fn) {
      const list = hookRegistry.get(name) ?? [];
      list.push(fn);
      hookRegistry.set(name, list);
      return list.length;
    },
    once(name, fn) {
      const wrapped = (...args) => {
        globalThis.Hooks.off(name, wrapped);
        return fn(...args);
      };
      return globalThis.Hooks.on(name, wrapped);
    },
    off(name, fn) {
      const list = hookRegistry.get(name);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    callAll(name, ...args) {
      for (const fn of [...(hookRegistry.get(name) ?? [])]) fn(...args);
    },
    clearAll() {
      hookRegistry.clear();
    }
  };

  globalThis.foundry = {
    utils: {
      escapeHTML,
      randomID: nextId,
      deepClone: v => structuredClone(v),
      duplicate: v => JSON.parse(JSON.stringify(v)),
      mergeObject: deepMerge,
      getProperty: propGet,
      setProperty: propSet,
      deleteProperty: propDelete,
      hasProperty: propHas,
      debounce: debounceFn,
      Collection: BrowserCollection
    },
    applications: {
      instances: new Map(),
      api: {
        ApplicationV2: BrowserApplicationV2,
        HandlebarsApplicationMixin: HandlebarsAppMixin,
        DialogV2: {
          input: async () => null,
          confirm: async () => false,
          prompt: async () => null,
          wait: async () => null
        }
      },
      sheets: { ActorSheetV2: BrowserApplicationV2, ItemSheetV2: BrowserApplicationV2 },
      sidebar: {
        AbstractSidebarTab: BrowserApplicationV2,
        apps: {
          ChatPopout: class extends BrowserApplicationV2 {
            async _renderHTML() {
              const div = document.createElement("div");
              div.textContent = this.options?.message?.flavor ?? "";
              return { main: div };
            }
          }
        }
      },
      ux: {
        TextEditor: {
          implementation: {
            async enrichHTML(html = "") {
              return String(html ?? "");
            }
          }
        }
      },
      handlebars: {
        renderTemplate: renderTemplatePath,
        getTemplate: async path => ctx => renderTemplatePath(path, ctx)
      }
    },
    documents: {
      collections: {
        Actors: { registerSheet() {} },
        Items: { registerSheet() {} }
      }
    },
    audio: { AudioHelper: { play: async () => null } }
  };

  const resolveUuid = uuid => {
    if (typeof uuid !== "string") return null;
    if (uuidStore.has(uuid)) return uuidStore.get(uuid);
    const dot = uuid.indexOf(".");
    if (dot > 0) {
      const [col, id] = [uuid.slice(0, dot), uuid.slice(dot + 1)];
      if (col === "Actor") return actors.get(id) ?? null;
      if (col === "ChatMessage") return messages.get(id) ?? null;
      if (col === "Scene") return scenes.get(id) ?? null;
    }
    return null;
  };
  globalThis.fromUuidSync = resolveUuid;
  globalThis.fromUuid = async uuid => resolveUuid(uuid);

  globalThis.ui = {
    notifications: { info() {}, warn() {}, error() {} },
    chat: { updateMessage() {}, popout: null },
    sidebar: { expanded: true, changeTab() {}, toggleExpanded() {} }
  };

  globalThis.game = {
    ready: true,
    user: users.get("gm-b1"),
    users,
    system: { id: "spycraft2", version: "0.0.0" },
    actors,
    items,
    messages,
    combats,
    combat: null,
    scenes,
    packs,
    time: { worldTime: 0 },
    tooltip,
    i18n: {
      has: key => localizeKey(key) !== String(key),
      localize: localizeKey,
      format: formatKey
    },
    settings: {
      settings: settingsMap,
      register(_scope, key, cfg = {}) {
        if (!settingsMap.has(key)) settingsMap.set(key, cfg.default);
      },
      get(_scope, key) {
        return settingsMap.get(key);
      },
      async set(_scope, key, val) {
        settingsMap.set(key, val);
        return val;
      }
    },
    keybindings: { register() {}, get: () => [] },
    spycraft2: { gc: { console: { render() {} } } }
  };

  globalThis.canvas ??= { ready: false, tokens: { controlled: [], placeables: [] } };
  globalThis.CONFIG = {
    SPYCRAFT: structuredClone(SPYCRAFT),
    ChatMessage: { batchSize: 100 },
    Token: { movement: { actions: {} } },
    time: { roundTime: 6 },
    statusEffects: [],
    specialStatusEffects: { DEFEATED: "dead" },
    ui: { sidebar: { TABS: { combat: {}, settings: {} } } }
  };
  globalThis.CONST = { TABLE_RESULT_TYPES: { TEXT: "text", DOCUMENT: "document" } };
  globalThis.Actor = class {};
  globalThis.Item = class {};
  globalThis.ChatMessage = {
    create: async data => ({ id: nextId(), ...data }),
    getSpeaker: ({ actor } = {}) => ({ actor: actor?.id ?? null, alias: actor?.name ?? "" })
  };
  globalThis.Roll = class {
    constructor(formula, data = {}) {
      this.formula = formula;
      this.data = data;
      this.total = 10;
    }
    async evaluate() {
      return this;
    }
  };

  return {
    registerUuid(doc) {
      if (doc?.uuid) uuidStore.set(doc.uuid, doc);
    },
    clearUuids() {
      uuidStore.clear();
    },
    clearTemplates() {
      compiledTemplates.clear();
    },
    settingsMap
  };
}
