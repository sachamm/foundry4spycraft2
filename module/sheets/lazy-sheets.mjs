/**
 * Lightweight proxy sheet & browser classes registered during `init` so world startup does not download, parse,
 * or evaluate the 5,000+ lines of actor/item/vehicle sheet and compendium browser modules.
 *
 * Once `lazy-ui.mjs` loads (automatically in post-load idle prewarm, or on first `.render()`), `upgradeLazySheets`
 * replaces every registered sheet class and `game.spycraft2.SpycraftBrowser` in-place with the real implementations.
 */

const registeredLazySheets = [];
let lazyLoader = null;
let realModules = null;

function nameClass(cls, name) {
  if (cls.name !== name) Object.defineProperty(cls, "name", { value: name, configurable: true });
  return cls;
}

function makeLazySheetClass(BaseClass, className, docCollection, types, pickReal, extraActions = {}) {
  const ProxySheet = class extends BaseClass {
    static DEFAULT_OPTIONS = {
      actions: extraActions
    };

    constructor(options = {}, ...rest) {
      if (realModules) {
        const Real = pickReal(realModules);
        if (Real) return new Real(options, ...rest);
      }
      super(options, ...rest);
      this._sc2LazyArgs = [options, ...rest];
      this._sc2Real = null;
    }

    get element() {
      return this._sc2Real ? this._sc2Real.element : super.element;
    }

    get rendered() {
      return this._sc2Real ? this._sc2Real.rendered : super.rendered;
    }

    get parts() {
      return this._sc2Real ? this._sc2Real.parts : super.parts;
    }

    get minimized() {
      return this._sc2Real ? this._sc2Real.minimized : super.minimized;
    }

    get window() {
      return this._sc2Real ? this._sc2Real.window : super.window;
    }

    bringToFront(...args) {
      return this._sc2Real ? this._sc2Real.bringToFront?.(...args) : super.bringToFront?.(...args);
    }

    close(...args) {
      return this._sc2Real ? this._sc2Real.close?.(...args) : super.close?.(...args);
    }

    maximize(...args) {
      return this._sc2Real ? this._sc2Real.maximize?.(...args) : super.maximize?.(...args);
    }

    minimize(...args) {
      return this._sc2Real ? this._sc2Real.minimize?.(...args) : super.minimize?.(...args);
    }

    setPosition(...args) {
      return this._sc2Real ? this._sc2Real.setPosition?.(...args) : super.setPosition?.(...args);
    }

    changeTab(...args) {
      return this._sc2Real ? this._sc2Real.changeTab?.(...args) : super.changeTab?.(...args);
    }

    async render(options = {}, _options = {}) {
      const real = await (this._sc2UpgradePromise ??= (async () => {
        const mod = realModules ?? (await lazyLoader());
        const Real = pickReal(mod);
        const doc = this.document ?? this.actor ?? this.item;
        const instance = new Real(...(this._sc2LazyArgs ?? [{ document: doc }]));
        this._sc2Real = instance;
        for (const prop of ["position", "tabGroups"]) {
          Object.defineProperty(this, prop, {
            configurable: true,
            get: () => instance[prop],
            set: value => {
              instance[prop] = value;
            }
          });
        }
        if (doc && "_sheet" in doc) doc._sheet = instance;
        return instance;
      })().catch(error => {
        this._sc2UpgradePromise = null;
        throw error;
      }));
      return real.render(options, _options);
    }
  };
  nameClass(ProxySheet, className);
  registeredLazySheets.push({ docCollection, types, id: `spycraft2.${className}`, pickReal });
  return ProxySheet;
}

function makeLazyBrowserClass(BaseClass) {
  const ProxyBrowser = class extends BaseClass {
    constructor(...args) {
      if (realModules?.browser?.SpycraftBrowser) {
        return new realModules.browser.SpycraftBrowser(...args);
      }
      super();
      this._sc2LazyArgs = args;
      this._sc2Real = null;
    }

    get element() {
      return this._sc2Real ? this._sc2Real.element : super.element;
    }

    get rendered() {
      return this._sc2Real ? this._sc2Real.rendered : super.rendered;
    }

    get parts() {
      return this._sc2Real ? this._sc2Real.parts : super.parts;
    }

    get minimized() {
      return this._sc2Real ? this._sc2Real.minimized : super.minimized;
    }

    get window() {
      return this._sc2Real ? this._sc2Real.window : super.window;
    }

    bringToFront(...args) {
      return this._sc2Real ? this._sc2Real.bringToFront?.(...args) : super.bringToFront?.(...args);
    }

    close(...args) {
      return this._sc2Real ? this._sc2Real.close?.(...args) : super.close?.(...args);
    }

    maximize(...args) {
      return this._sc2Real ? this._sc2Real.maximize?.(...args) : super.maximize?.(...args);
    }

    minimize(...args) {
      return this._sc2Real ? this._sc2Real.minimize?.(...args) : super.minimize?.(...args);
    }

    setPosition(...args) {
      return this._sc2Real ? this._sc2Real.setPosition?.(...args) : super.setPosition?.(...args);
    }

    async render(options = {}, _options = {}) {
      const real = await (this._sc2UpgradePromise ??= (async () => {
        const mod = realModules ?? (await lazyLoader());
        const Real = mod.browser.SpycraftBrowser;
        const instance = new Real(...(this._sc2LazyArgs ?? []));
        if (this._sc2OpenedAt) instance._sc2OpenedAt = this._sc2OpenedAt;
        this._sc2Real = instance;
        Object.defineProperty(this, "position", {
          configurable: true,
          get: () => instance.position,
          set: value => {
            instance.position = value;
          }
        });
        return instance;
      })().catch(error => {
        this._sc2UpgradePromise = null;
        throw error;
      }));
      return real.render(options, _options);
    }
  };
  return nameClass(ProxyBrowser, "SpycraftBrowser");
}

/** Build the lightweight proxy classes registered during `init`. */
export function createLazySheets(loadLazyUI) {
  lazyLoader = loadLazyUI;
  const ActorSheetV2 = globalThis.foundry?.applications?.sheets?.ActorSheetV2 ?? class {};
  const ItemSheetV2 = globalThis.foundry?.applications?.sheets?.ItemSheetV2 ?? class {};
  const ApplicationV2 = globalThis.foundry?.applications?.api?.ApplicationV2 ?? class {};

  const SpycraftAgentSheet = makeLazySheetClass(
    ActorSheetV2,
    "SpycraftAgentSheet",
    "Actor",
    ["agent"],
    mod => mod.actorSheet.SpycraftAgentSheet,
    { openGlossary: () => loadLazyUI().then(mod => mod.sheetActions.openGlossary()) }
  );
  const SpycraftNpcSheet = makeLazySheetClass(
    ActorSheetV2,
    "SpycraftNpcSheet",
    "Actor",
    ["npc"],
    mod => mod.actorSheet.SpycraftNpcSheet
  );
  const SpycraftVehicleSheet = makeLazySheetClass(
    ActorSheetV2,
    "SpycraftVehicleSheet",
    "Actor",
    ["vehicle"],
    mod => mod.vehicleSheet.SpycraftVehicleSheet
  );
  const SpycraftItemSheet = makeLazySheetClass(
    ItemSheetV2,
    "SpycraftItemSheet",
    "Item",
    null,
    mod => mod.itemSheet.SpycraftItemSheet
  );
  const SpycraftBrowser = makeLazyBrowserClass(ApplicationV2);

  return { SpycraftAgentSheet, SpycraftNpcSheet, SpycraftVehicleSheet, SpycraftItemSheet, SpycraftBrowser };
}

/**
 * Upgrade Foundry's registered sheet classes and `game.spycraft2.SpycraftBrowser` in-place once `lazy-ui.mjs`
 * loads, preserving exact constructor names under minification.
 */
export function upgradeLazySheets(mod) {
  realModules = mod;
  const named = [
    [mod.actorSheet?.SpycraftAgentSheet, "SpycraftAgentSheet"],
    [mod.actorSheet?.SpycraftNpcSheet, "SpycraftNpcSheet"],
    [mod.vehicleSheet?.SpycraftVehicleSheet, "SpycraftVehicleSheet"],
    [mod.itemSheet?.SpycraftItemSheet, "SpycraftItemSheet"]
  ];
  for (const [cls, name] of named) {
    if (cls) nameClass(cls, name);
  }
  const cfg = globalThis.CONFIG;
  for (const entry of registeredLazySheets) {
    const Real = entry.pickReal(mod);
    if (!Real) continue;
    const sheetClasses = cfg?.[entry.docCollection]?.sheetClasses;
    if (!sheetClasses) continue;
    const typeKeys = entry.types ?? Object.keys(sheetClasses);
    for (const type of typeKeys) {
      const reg = sheetClasses[type]?.[entry.id];
      if (reg && typeof reg === "object") reg.cls = Real;
    }
  }
  if (globalThis.game?.spycraft2) {
    if (mod.vehiclePlay) globalThis.game.spycraft2.vehicles = mod.vehiclePlay;
    if (mod.browser?.SpycraftBrowser) globalThis.game.spycraft2.SpycraftBrowser = mod.browser.SpycraftBrowser;
  }
}
