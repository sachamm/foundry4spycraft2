import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TACTICAL_REGION_TYPE, clearTacticalEnvironmentCache } from "../module/data/region-tactical.mjs";
import { movementRulerClass } from "../module/apps/token-movement.mjs";
import { registerKeybindings } from "../module/apps/keybindings.mjs";
import {
  TACTICAL_OVERLAY_SETTING,
  TACTICAL_PEEK_KEYBINDING,
  bindWeaponHover,
  canViewTokenTelemetry,
  clearTacticalOverlay,
  computeTacticalSnapshot,
  getTacticalOverlayState,
  installCanvasTelemetry,
  isTacticalOverlayEnabled,
  overlayLabelScale,
  setDragPreview,
  setPeekActive,
  setWeaponHover,
  teardownTacticalOverlay,
  warmOverlayPalette,
  weaponTelemetryProfile
} from "../module/apps/canvas-telemetry.mjs";

function makeFakePixi() {
  const created = { containers: 0, graphics: 0, texts: 0 };

  class Container {
    constructor() {
      if (new.target === Container) created.containers += 1;
      this.children = [];
      this.parent = null;
      this.visible = true;
      this.destroyed = false;
      this.eventMode = "auto";
      this.interactiveChildren = true;
    }
    addChild(child) {
      child.parent = this;
      this.children.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) this.children.splice(idx, 1);
      if (child) child.parent = null;
      return child;
    }
    destroy({ children = false } = {}) {
      this.destroyed = true;
      if (children) {
        for (const c of [...this.children]) c.destroy?.({ children: true });
      }
      this.children.length = 0;
    }
  }

  class Graphics extends Container {
    constructor() {
      super();
      created.graphics += 1;
      this.ops = [];
    }
    clear() {
      this.ops.length = 0;
      return this;
    }
    lineStyle(width, color, alpha = 1) {
      this.ops.push(["lineStyle", width, color, alpha]);
      return this;
    }
    beginFill(color, alpha = 1) {
      this.ops.push(["beginFill", color, alpha]);
      return this;
    }
    endFill() {
      this.ops.push(["endFill"]);
      return this;
    }
    drawCircle(x, y, r) {
      this.ops.push(["drawCircle", Math.round(x), Math.round(y), Math.round(r)]);
      return this;
    }
    drawRect(x, y, w, h) {
      this.ops.push(["drawRect", Math.round(x), Math.round(y), Math.round(w), Math.round(h)]);
      return this;
    }
    moveTo(x, y) {
      this.ops.push(["moveTo", Math.round(x), Math.round(y)]);
      return this;
    }
    lineTo(x, y) {
      this.ops.push(["lineTo", Math.round(x), Math.round(y)]);
      return this;
    }
  }

  class TextStyle {
    constructor(opts = {}) {
      Object.assign(this, opts);
    }
  }

  class Text extends Container {
    constructor(text, style = {}) {
      super();
      created.texts += 1;
      this.text = String(text ?? "");
      this.style = style;
      this.position = {
        x: 0,
        y: 0,
        set(x, y) {
          this.x = x;
          this.y = y;
        }
      };
      this.anchor = {
        x: 0,
        y: 0,
        set(x, y) {
          this.x = x;
          this.y = y;
        }
      };
      this.scale = {
        x: 1,
        y: 1,
        set(x, y) {
          this.x = x;
          this.y = y;
        }
      };
    }
  }

  return { PIXI: { Container, Graphics, Text, TextStyle }, created };
}

function makeHookBus() {
  const map = new Map();
  let seq = 1;
  return {
    on(name, fn) {
      const id = seq++;
      if (!map.has(name)) map.set(name, []);
      map.get(name).push({ id, fn });
      return id;
    },
    off(name, id) {
      const list = map.get(name);
      if (!list) return;
      const idx = list.findIndex(e => e.id === id);
      if (idx >= 0) list.splice(idx, 1);
    },
    callAll(name, ...args) {
      for (const entry of [...(map.get(name) ?? [])]) entry.fn(...args);
    }
  };
}

function makeCollection(items = []) {
  const map = new Map(items.map(i => [i.id, i]));
  map[Symbol.iterator] = () => map.values();
  map.filter = fn => [...map.values()].filter(fn);
  map.find = fn => [...map.values()].find(fn);
  return map;
}

function makeWeapon(id, name, system = {}) {
  return {
    id,
    name,
    type: "weapon",
    system: {
      carried: true,
      equipped: true,
      proficiency: "handgun",
      weaponCategory: "handgun",
      range: 25,
      maxRangeIncrements: 10,
      qualities: "",
      ...system
    }
  };
}

function makeToken({
  id,
  name,
  col,
  row,
  elevation = 0,
  level = null,
  disposition = 1,
  hidden = false,
  visible = true,
  controlled = false,
  isOwner = true,
  actorType = "agent",
  cqbRange = 30,
  reach = 1,
  weapons = [],
  statuses = [],
  activeFeatNames = [],
  classLevels = {},
  combatStance = null,
  levelNum = 5,
  immunityRevealed = false
} = {}) {
  const actor = {
    id: `actor-${id}`,
    uuid: `Actor.actor-${id}`,
    name,
    type: actorType,
    isOwner,
    statuses: new Set(statuses),
    items: makeCollection(weapons),
    system: {
      cqbRange,
      reach,
      level: levelNum,
      threatLevel: levelNum,
      effectiveThreatLevel: levelNum,
      activeFeatNames,
      classLevels,
      ...(combatStance ? { combatStance } : {}),
      abilities: { str: { mod: 1 }, dex: { mod: 2 }, wis: { value: 12, mod: 1 } },
      conditionContext: {}
    },
    testUserPermission(user, perm) {
      if (user?.isGM) return true;
      if (perm === "OWNER") return this.isOwner === true;
      if (perm === "OBSERVER") return this.isOwner === true || this._observer === true;
      return false;
    },
    getActiveTokens() {
      return [tok];
    }
  };
  const doc = {
    id,
    uuid: `Scene.s1.Token.${id}`,
    name,
    x: col * 100,
    y: row * 100,
    width: 1,
    height: 1,
    elevation,
    level,
    disposition,
    hidden,
    isOwner,
    parent: null,
    flags: {
      spycraft2: {
        ...(immunityRevealed ? { flankingImmunityRevealed: true } : {})
      }
    },
    combatant: null
  };
  const tok = {
    id,
    uuid: doc.uuid,
    name,
    actor,
    document: doc,
    visible,
    controlled,
    isOwner,
    destroyed: false
  };
  doc.object = tok;
  return tok;
}

function createHarness({ isGM = false, overlayEnabled = false, tokenVision = true } = {}) {
  const prev = {
    game: globalThis.game,
    canvas: globalThis.canvas,
    CONFIG: globalThis.CONFIG,
    CONST: globalThis.CONST,
    Hooks: globalThis.Hooks,
    PIXI: globalThis.PIXI,
    document: globalThis.document,
    getComputedStyle: globalThis.getComputedStyle
  };
  clearTacticalEnvironmentCache();
  const { PIXI, created } = makeFakePixi();
  const hooks = makeHookBus();
  const settings = new Map([
    ["mapMeasure", true],
    [TACTICAL_OVERLAY_SETTING, overlayEnabled]
  ]);
  const settingConfigs = new Map();
  const keybindings = new Map();
  const controlsLayer = new PIXI.Container();
  const walls = [];
  let collisionCalls = 0;
  let collisionThrows = false;
  let collisionBackendMissing = false;
  let computedStyleCalls = 0;
  let boundingRectCalls = 0;

  const scene = {
    id: "s1",
    uuid: "Scene.s1",
    tokenVision,
    grid: { distance: 5, diagonals: 4 },
    regions: [],
    walls: [],
    tokens: []
  };

  globalThis.CONST = { GRID_DIAGONALS: { EQUIDISTANT: 0, EXACT: 1, ALTERNATING_1: 4 } };
  globalThis.PIXI = PIXI;
  globalThis.Hooks = hooks;
  const docListeners = new Map();
  globalThis.document = {
    documentElement: { className: "theme-light" },
    body: {
      className: "",
      append() {}
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    querySelector: () => null,
    createElement: () => ({
      className: "",
      hidden: false,
      remove() {},
      getBoundingClientRect() {
        boundingRectCalls += 1;
        return { left: 0, top: 0, width: 100, height: 100 };
      }
    })
  };
  globalThis.getComputedStyle = () => {
    computedStyleCalls += 1;
    return {
      getPropertyValue(name) {
        const map = {
          "--sc2-action": "#1d5c5e",
          "--sc2-good": "#2c6440",
          "--sc2-warn": "#8a6410",
          "--sc2-danger": "#a3262f",
          "--sc2-ink": "#1b2323",
          "--sc2-ink-muted": "#56605c",
          "--sc2-bar": "#1b2323",
          "--sc2-on-bar": "#f6f2e7"
        };
        return map[name] ?? "";
      }
    };
  };

  const testCollision = (a, b, opts) => {
    collisionCalls += 1;
    if (collisionThrows) throw new Error("collision backend failure");
    return walls.some(fn => fn(a, b, opts));
  };
  globalThis.CONFIG = {
    Canvas: {
      polygonBackends: {
        get sight() {
          return collisionBackendMissing ? null : { testCollision };
        },
        get move() {
          return collisionBackendMissing ? null : { testCollision };
        }
      }
    }
  };

  globalThis.game = {
    user: { id: isGM ? "gm1" : "p1", isGM, targets: new Set(), character: null },
    settings: {
      register(ns, key, cfg) {
        settingConfigs.set(`${ns}.${key}`, cfg);
        if (!settings.has(key)) settings.set(key, cfg.default);
      },
      get(_ns, key) {
        return settings.get(key);
      },
      set(_ns, key, val) {
        settings.set(key, val);
        settingConfigs.get(`spycraft2.${key}`)?.onChange?.(val);
        hooks.callAll("updateSetting", { key: `spycraft2.${key}`, value: val });
      }
    },
    keybindings: {
      register(ns, id, cfg) {
        const key = `${ns}.${id}`;
        if (keybindings.has(key)) throw new Error(`Duplicate keybinding registration: ${key}`);
        keybindings.set(key, cfg);
      },
      get(ns, id) {
        const key = `${ns}.${id}`;
        if (!keybindings.has(key)) throw new Error(`Unregistered keybinding action: ${key}`);
        return keybindings.get(key).editable ?? [];
      }
    }
  };

  globalThis.canvas = {
    ready: true,
    scene,
    visibility: { tokenVision },
    grid: { size: 100, distance: 5, diagonals: 4 },
    dimensions: { sceneRect: { x: 0, y: 0, width: 2000, height: 2000 } },
    stage: { scale: { x: 1, y: 1 } },
    controls: controlsLayer,
    tokens: {
      placeables: [],
      get controlled() {
        return this.placeables.filter(t => t.controlled);
      }
    }
  };

  // Strict registration order: registerKeybindings owns peek keybinding (no duplicate registration, no unregistered get).
  registerKeybindings({ openConsole() {} });
  const cleanupInstall = installCanvasTelemetry();

  const setTokens = list => {
    for (const t of list) t.document.parent = scene;
    globalThis.canvas.tokens.placeables = list;
    scene.tokens = list.map(t => t.document);
  };

  const visibleTexts = () => {
    const st = getTacticalOverlayState();
    if (!st.container || st.container.destroyed || !st.container.visible) return [];
    return st.container.children
      .filter(c => c !== st.graphics && c.visible)
      .map(c => ({ text: c.text, x: Math.round(c.position.x), y: Math.round(c.position.y) }));
  };

  const renderedOps = () => {
    const st = getTacticalOverlayState();
    if (!st.graphics || st.graphics.destroyed || !st.container?.visible) return [];
    return structuredClone(st.graphics.ops);
  };

  return {
    hooks,
    scene,
    walls,
    controlsLayer,
    created,
    settingConfigs,
    keybindings,
    docListeners,
    setTokens,
    visibleTexts,
    renderedOps,
    get collisionCalls() {
      return collisionCalls;
    },
    resetCounters() {
      collisionCalls = 0;
      computedStyleCalls = 0;
      boundingRectCalls = 0;
    },
    get computedStyleCalls() {
      return computedStyleCalls;
    },
    get boundingRectCalls() {
      return boundingRectCalls;
    },
    setCollisionThrows(val) {
      collisionThrows = val;
    },
    setCollisionBackendMissing(val) {
      collisionBackendMissing = val;
    },
    restore() {
      cleanupInstall();
      teardownTacticalOverlay();
      Object.assign(globalThis, prev);
    }
  };
}

test("overlay is client-local, off by default, and performs zero work when off", () => {
  const h = createHarness({ overlayEnabled: false });
  try {
    const setting = h.settingConfigs.get(`spycraft2.${TACTICAL_OVERLAY_SETTING}`);
    assert.ok(setting, "setting registered");
    assert.equal(setting.scope, "client");
    assert.equal(setting.default, false);
    assert.equal(isTacticalOverlayEnabled(), false);

    const key = h.keybindings.get(`spycraft2.${TACTICAL_PEEK_KEYBINDING}`);
    assert.ok(key, "peek keybinding registered");
    assert.equal(key.restricted, false);
    assert.deepEqual(key.editable, [{ key: "KeyT", modifiers: ["Alt"] }]);

    const pistol = makeWeapon("w1", "Pistol");
    const hero = makeToken({ id: "h", name: "Hero", col: 2, row: 2, controlled: true, weapons: [pistol] });
    const guard = makeToken({ id: "g", name: "Guard", col: 5, row: 2, disposition: -1, isOwner: false });
    h.setTokens([hero, guard]);
    h.resetCounters();

    // Hover, peek, drag, and invalidation hooks must all do zero work when off.
    setWeaponHover(hero.actor, pistol, { token: hero });
    assert.equal(key.onDown({}), false);
    setDragPreview(hero, { x: 300, y: 200, elevation: 0 });
    h.hooks.callAll("sightRefresh");
    h.hooks.callAll("updateToken", guard.document, { x: 400 });

    const st = getTacticalOverlayState();
    assert.equal(st.active, false);
    assert.equal(st.hasContainer, false);
    assert.equal(h.created.containers, 1, "only controlsLayer exists, no overlay container");
    assert.equal(h.created.graphics, 0);
    assert.equal(h.created.texts, 0);
    assert.equal(h.controlsLayer.children.length, 0);
    assert.equal(h.collisionCalls, 0);
    assert.equal(h.computedStyleCalls, 0);
    assert.equal(h.boundingRectCalls, 0);
  } finally {
    h.restore();
  }
});

test("triggers: weapon hover, hold-to-peek key, movement drag destination preview, and clearing rules", () => {
  const h = createHarness({ overlayEnabled: true });
  try {
    const rifle = makeWeapon("w1", "Carbine", {
      proficiency: "rifle",
      weaponCategory: "rifle",
      range: 50,
      maxRangeIncrements: 10
    });
    const knife = makeWeapon("w2", "Knife", {
      proficiency: "edged",
      weaponCategory: "",
      range: 0,
      qualities: "RCH (+5 ft.)"
    });
    const hero = makeToken({ id: "h", name: "Hero", col: 2, row: 2, controlled: true, weapons: [rifle, knife] });
    const guard = makeToken({ id: "g", name: "Guard", col: 6, row: 2, elevation: 10, disposition: -1, isOwner: false });
    h.setTokens([hero, guard]);
    game.user.targets = new Set([guard]);

    // Warm palette once, then verify hover and drag loops perform zero getComputedStyle / getBoundingClientRect calls.
    warmOverlayPalette();
    h.resetCounters();

    // 1. Weapon hover via bindWeaponHover DOM delegation.
    const listeners = new Map();
    const weaponRow = {
      dataset: { itemId: rifle.id },
      closest: sel => (sel.includes(".sc2-weapon") ? weaponRow : null)
    };
    const root = {
      dataset: {},
      addEventListener(type, fn) {
        listeners.set(type, fn);
      }
    };
    bindWeaponHover(root, hero.actor, { token: hero });
    listeners.get("pointerover")({ target: weaponRow });

    let st = getTacticalOverlayState();
    assert.equal(st.active, true);
    assert.equal(st.mode, "weaponHover");
    assert.equal(st.snapshot.profile.rangeIncrement, 50);
    assert.equal(st.snapshot.profile.maximumRange, 500);
    // 4 horizontal squares (20 ft) + 2 vertical squares (10 ft) with 5/10 alternating diagonals = 25 ft.
    assert.equal(st.snapshot.targets[0].distanceFeet, 25);
    assert.equal(st.snapshot.targets[0].elevationDelta, 10);
    assert.match(st.snapshot.targets[0].label, /Elevation \+10 ft\./);
    assert.equal(h.computedStyleCalls, 0, "no getComputedStyle in hover loop");
    assert.equal(h.boundingRectCalls, 0, "no getBoundingClientRect in hover loop");

    // Leaving weapon hover clears.
    listeners.get("pointerout")({ target: weaponRow, relatedTarget: null });
    assert.equal(getTacticalOverlayState().active, false);

    // 2. Peek key hold and release.
    const peek = h.keybindings.get(`spycraft2.${TACTICAL_PEEK_KEYBINDING}`);
    assert.equal(peek.onDown({}), true);
    assert.equal(getTacticalOverlayState().active, true);
    assert.equal(getTacticalOverlayState().mode, "peek");
    assert.equal(peek.onUp({}), true);
    assert.equal(getTacticalOverlayState().active, false);

    // Changing selection clears active overlay.
    peek.onDown({});
    assert.equal(getTacticalOverlayState().active, true);
    h.hooks.callAll("controlToken", hero, false);
    assert.equal(getTacticalOverlayState().active, false);

    // 3. Movement drag previews from the destination cell via real movementRulerClass.
    class BaseRuler {
      _preparePath() {}
      clear() {}
    }
    const Ruler = movementRulerClass(BaseRuler);
    const ruler = new Ruler();
    ruler.token = hero;
    const startPt = { x: 200, y: 200, elevation: 0, center: { x: 250, y: 250 }, cost: 0, action: "walk" };
    // Drag hero from col 2 to col 5 (adjacent to guard at col 6, same elevation 10).
    const destPt = { x: 500, y: 200, elevation: 10, center: { x: 550, y: 250 }, cost: 15, action: "walk" };
    ruler._preparePath([startPt, destPt]);

    st = getTacticalOverlayState();
    assert.equal(st.active, true);
    assert.equal(st.mode, "drag");
    assert.equal(st.snapshot.isDragPreview, true);
    assert.equal(st.snapshot.originBox.x, 25); // col 5 * 5 ft
    assert.equal(st.snapshot.targets[0].distanceFeet, 5, "measured from drag destination cell");
    assert.equal(st.snapshot.targets[0].elevationDelta, 0, "elevation measured from drag destination");
    assert.equal(h.computedStyleCalls, 0, "no getComputedStyle in drag loop");
    assert.equal(h.boundingRectCalls, 0, "no getBoundingClientRect in drag loop");

    // Cancelling the drag clears the overlay.
    ruler.clear();
    assert.equal(getTacticalOverlayState().active, false);

    // Non-controlled token ruler refresh must not hijack or clear a local drag preview.
    ruler._preparePath([startPt, destPt]);
    assert.equal(getTacticalOverlayState().snapshot.tokenId, hero.id);
    const otherRuler = new Ruler();
    otherRuler.token = guard; // controlled: false
    otherRuler._preparePath([
      { x: 600, y: 200, elevation: 10 },
      { x: 700, y: 200, elevation: 10 }
    ]);
    assert.equal(getTacticalOverlayState().snapshot.tokenId, hero.id, "other token ruler does not hijack local drag");
    otherRuler.clear();
    assert.equal(getTacticalOverlayState().active, true, "other token clear does not drop local drag");
    ruler.clear();
    assert.equal(getTacticalOverlayState().active, false);
  } finally {
    h.restore();
  }
});

test("permissions, keyup modifier release, close hooks, mapMeasure toggle, and actorless GC token", () => {
  const windowListeners = new Map();
  const prevAdd = globalThis.addEventListener;
  const prevRemove = globalThis.removeEventListener;
  globalThis.addEventListener = (type, fn) => {
    if (!windowListeners.has(type)) windowListeners.set(type, new Set());
    windowListeners.get(type).add(fn);
  };
  globalThis.removeEventListener = (type, fn) => windowListeners.get(type)?.delete(fn);

  const h = createHarness({ overlayEnabled: true, isGM: false });
  try {
    const pistol = makeWeapon("w1", "Pistol");
    const hero = makeToken({ id: "h", name: "Hero", col: 2, row: 2, controlled: true, weapons: [pistol] });
    const observed = makeToken({ id: "o", name: "Ally", col: 3, row: 2, isOwner: false });
    observed.actor._observer = true;
    const limited = makeToken({ id: "l", name: "Stranger", col: 4, row: 2, isOwner: false });
    h.setTokens([hero, observed, limited]);

    // OBSERVER permission allowed; LIMITED/NONE denied for non-GM.
    assert.equal(canViewTokenTelemetry(observed, { viewerIsGM: false }), true);
    assert.equal(canViewTokenTelemetry(limited, { viewerIsGM: false }), false);

    // Releasing Alt before T clears peek via keyup handler.
    setPeekActive(true);
    assert.equal(getTacticalOverlayState().active, true);
    for (const fn of windowListeners.get("keyup") ?? []) fn({ code: "AltLeft" });
    assert.equal(getTacticalOverlayState().active, false);

    // Window blur clears peek.
    setPeekActive(true);
    for (const fn of windowListeners.get("blur") ?? []) fn();
    assert.equal(getTacticalOverlayState().active, false);

    // closeTokenHUD and closeApplicationV2 clear active weapon hover.
    setWeaponHover(hero.actor, pistol, { token: hero });
    assert.equal(getTacticalOverlayState().active, true);
    h.hooks.callAll("closeTokenHUD");
    assert.equal(getTacticalOverlayState().active, false);

    setWeaponHover(hero.actor, pistol, { token: hero });
    assert.equal(getTacticalOverlayState().active, true);
    h.hooks.callAll("closeApplicationV2", { document: hero.actor });
    assert.equal(getTacticalOverlayState().active, false);

    // Disabling mapMeasure clears active overlay immediately.
    setPeekActive(true);
    assert.equal(getTacticalOverlayState().active, true);
    game.settings.set("spycraft2", "mapMeasure", false);
    assert.equal(getTacticalOverlayState().active, false);
    game.settings.set("spycraft2", "mapMeasure", true);

    // GM inspecting a token with no actor does not throw.
    const propToken = makeToken({ id: "p", name: "Crate", col: 5, row: 2, isOwner: false });
    propToken.actor = null;
    h.setTokens([hero, propToken]);
    const gmSnap = computeTacticalSnapshot({ token: propToken, viewerIsGM: true });
    assert.ok(gmSnap);
    assert.equal(gmSnap.profile.cqbRange, 30);
    assert.equal(gmSnap.profile.reachFeet, 5);
  } finally {
    h.restore();
    globalThis.addEventListener = prevAdd;
    globalThis.removeEventListener = prevRemove;
  }
});

test("uses the actor's own system.cqbRange rather than a fixed 30 ft.", () => {
  const h = createHarness({ overlayEnabled: true });
  try {
    const pistol = makeWeapon("w1", "Pistol", { range: 25 });
    const hero = makeToken({
      id: "h",
      name: "CQB Specialist",
      col: 0,
      row: 5,
      controlled: true,
      cqbRange: 45,
      weapons: [pistol]
    });
    const guard = makeToken({ id: "g", name: "Guard", col: 8, row: 5, disposition: -1, isOwner: false });
    const ally = makeToken({ id: "a", name: "Ally", col: 9, row: 5, disposition: 1, isOwner: false });
    h.setTokens([hero, guard, ally]);
    game.user.targets = new Set([guard]);

    setWeaponHover(hero.actor, pistol, { token: hero });
    const st = getTacticalOverlayState();
    assert.equal(st.active, true);
    assert.equal(st.snapshot.profile.cqbRange, 45);
    // Distance is 40 ft: within actor's 45 ft CQB range (would NOT be within a hardcoded 30 ft!).
    assert.equal(st.snapshot.targets[0].distanceFeet, 40);
    assert.equal(st.snapshot.targets[0].withinCqb, true);
    assert.equal(st.snapshot.targets[0].flanked, true, "ranged flanking uses actor's 45 ft cqbRange");
    assert.ok(
      h.visibleTexts().some(t => t.text === "CQB 45 ft."),
      "CQB label displays actor's 45 ft. cqbRange"
    );
  } finally {
    h.restore();
  }
});

test("stationary pointer: recomputes or clears immediately on visibility, permission, wall, Region, elevation, equipment and participant changes", () => {
  const h = createHarness({ overlayEnabled: true, isGM: false });
  try {
    const pistol = makeWeapon("w1", "Pistol", { range: 25 });
    const hero = makeToken({ id: "h", name: "Hero", col: 2, row: 2, controlled: true, weapons: [pistol] });
    const guard = makeToken({ id: "g", name: "Guard", col: 6, row: 2, disposition: -1, isOwner: false });
    h.setTokens([hero, guard]);
    game.user.targets = new Set([guard]);

    setWeaponHover(hero.actor, pistol, { token: hero });
    assert.equal(getTacticalOverlayState().snapshot.targets[0].coverGrade, 0);

    // 1. Wall added while pointer stays still -> cover recomputes to total (blocked).
    h.walls.push(() => true);
    h.hooks.callAll("createWall");
    let target = getTacticalOverlayState().snapshot.targets[0];
    assert.equal(target.coverGrade, 4);
    assert.equal(target.blocked, true);
    assert.equal(target.lineStyle, "heavy-dashed");
    assert.match(target.label, /Total cover \(blocked\)/);

    // Remove wall -> clear again.
    h.walls.length = 0;
    h.hooks.callAll("deleteWall");
    assert.equal(getTacticalOverlayState().snapshot.targets[0].coverGrade, 0);

    // 2. Tactical Scene Region added while pointer stays still -> half cover appears.
    h.scene.regions.push({
      id: "r1",
      name: "Barricade",
      shapes: [{ type: "rectangle", x: 350, y: 150, width: 100, height: 150 }],
      behaviors: [
        {
          id: "b1",
          type: TACTICAL_REGION_TYPE,
          disabled: false,
          system: { cover: "half", coverMode: "barrier", concealed: false, tags: [] }
        }
      ]
    });
    h.hooks.callAll("createRegion");
    target = getTacticalOverlayState().snapshot.targets[0];
    assert.equal(target.coverGrade, 2);
    assert.equal(target.lineStyle, "dashed");
    assert.match(target.label, /1\/2 cover \(\+4 Defense\)/);

    // 3. Elevation & level change on target while pointer stays still.
    guard.document.elevation = -15;
    guard.document.level = "floor-2";
    hero.document.level = "floor-1";
    h.hooks.callAll("updateToken", guard.document, { elevation: -15, level: "floor-2" });
    target = getTacticalOverlayState().snapshot.targets[0];
    assert.equal(target.elevationDelta, -15);
    assert.equal(target.levelMismatch, true);
    assert.match(target.label, /Elevation −15 ft\./);

    // 4. Equipment change (weapon range updated) while pointer stays still.
    pistol.system.range = 40;
    h.hooks.callAll("updateItem", pistol);
    assert.equal(getTacticalOverlayState().snapshot.profile.rangeIncrement, 40);

    // 5. Visibility change: target leaves sight -> target disappears from overlay immediately.
    guard.visible = false;
    h.hooks.callAll("sightRefresh");
    assert.equal(getTacticalOverlayState().snapshot.targets.length, 0);

    // 6. Permission revoked on subject actor while pointer stays still -> entire overlay clears at once.
    hero.isOwner = false;
    hero.document.isOwner = false;
    hero.actor.isOwner = false;
    h.hooks.callAll("updateActor", hero.actor, { ownership: {} });
    assert.equal(getTacticalOverlayState().active, false, "unauthorized overlay clears at once");
  } finally {
    h.restore();
  }
});

test("unknown geometry is shown as unknown with dotted line style, never guessed as clear", () => {
  const h = createHarness({ overlayEnabled: true });
  try {
    const pistol = makeWeapon("w1", "Pistol");
    const hero = makeToken({ id: "h", name: "Hero", col: 2, row: 2, controlled: true, weapons: [pistol] });
    const guard = makeToken({ id: "g", name: "Guard", col: 5, row: 2, disposition: -1, isOwner: false });
    h.setTokens([hero, guard]);
    game.user.targets = new Set([guard]);

    h.setCollisionThrows(true);
    setWeaponHover(hero.actor, pistol, { token: hero });
    const t = getTacticalOverlayState().snapshot.targets[0];
    assert.equal(t.geometryUnknown, true);
    assert.equal(t.coverStatus, "unknown");
    assert.equal(t.coverGrade, null);
    assert.equal(t.lineStyle, "dotted");
    assert.match(t.label, /Geometry unknown/);
  } finally {
    h.restore();
  }
});

test("reusable PIXI container, pooled labels, canvasTearDown destruction, and clean rebuild", () => {
  const h = createHarness({ overlayEnabled: true });
  try {
    const pistol = makeWeapon("w1", "Pistol");
    const hero = makeToken({ id: "h", name: "Hero", col: 2, row: 2, controlled: true, weapons: [pistol] });
    const guard = makeToken({ id: "g", name: "Guard", col: 5, row: 2, disposition: -1, isOwner: false });
    h.setTokens([hero, guard]);
    game.user.targets = new Set([guard]);

    setWeaponHover(hero.actor, pistol, { token: hero });
    const first = getTacticalOverlayState();
    assert.equal(first.hasContainer, true);
    assert.equal(first.hasGraphics, true);
    const containerRef = first.container;
    const graphicsRef = first.graphics;
    const initialPoolSize = first.labelPoolSize;
    assert.ok(initialPoolSize > 0);
    const textsCreatedFirst = h.created.texts;

    // Repeated redraws reuse the exact same container, graphics, and pooled Text objects.
    guard.document.x = 600;
    h.hooks.callAll("updateToken", guard.document, { x: 600 });
    guard.document.x = 700;
    h.hooks.callAll("updateToken", guard.document, { x: 700 });
    const second = getTacticalOverlayState();
    assert.equal(second.container, containerRef);
    assert.equal(second.graphics, graphicsRef);
    assert.equal(h.created.containers, 2, "controlsLayer + 1 overlay container");
    assert.equal(h.created.graphics, 1, "single reusable Graphics");
    assert.equal(h.created.texts, textsCreatedFirst, "no new Text objects allocated on redraw");

    // canvasTearDown destroys the container and clears state.
    h.hooks.callAll("canvasTearDown");
    assert.equal(containerRef.destroyed, true);
    assert.equal(graphicsRef.destroyed, true);
    assert.equal(getTacticalOverlayState().hasContainer, false);
    assert.equal(getTacticalOverlayState().active, false);

    // Rebuild cleanly after canvasReady.
    h.hooks.callAll("canvasReady");
    setPeekActive(true);
    const rebuilt = getTacticalOverlayState();
    assert.equal(rebuilt.active, true);
    assert.equal(rebuilt.hasContainer, true);
    assert.notEqual(rebuilt.container, containerRef);
  } finally {
    h.restore();
  }
});

test("privacy: hidden enemy produces identical labels and geometry to when it does not exist", () => {
  const h = createHarness({ overlayEnabled: true, isGM: false, tokenVision: true });
  try {
    const knife = makeWeapon("w1", "Knife", { proficiency: "edged", weaponCategory: "", range: 0 });
    const hero = makeToken({ id: "h", name: "Hero", col: 4, row: 4, controlled: true, weapons: [knife] });
    const visibleGuard = makeToken({ id: "g1", name: "Guard", col: 5, row: 4, disposition: -1, isOwner: false });
    const hiddenEnemy = makeToken({
      id: "g2",
      name: "Assassin",
      col: 3,
      row: 4,
      disposition: -1,
      hidden: true,
      visible: false,
      isOwner: false
    });
    const unseenEnemy = makeToken({
      id: "g3",
      name: "Sniper",
      col: 7,
      row: 4,
      disposition: -1,
      hidden: false,
      visible: false,
      isOwner: false
    });

    // Baseline: only hero + visibleGuard exist.
    h.setTokens([hero, visibleGuard]);
    setWeaponHover(hero.actor, knife, { token: hero });
    const baseSnapshot = structuredClone(getTacticalOverlayState().snapshot);
    const baseTexts = h.visibleTexts();
    const baseOps = h.renderedOps();

    // With hidden + unseen enemies added: player output must be 100% identical.
    h.setTokens([hero, visibleGuard, hiddenEnemy, unseenEnemy]);
    h.hooks.callAll("createToken");
    assert.deepEqual(getTacticalOverlayState().snapshot, baseSnapshot);
    assert.deepEqual(h.visibleTexts(), baseTexts);
    assert.deepEqual(h.renderedOps(), baseOps);

    // GC client sees the unseen (non-GM-hidden) enemy.
    game.user.isGM = true;
    const gmSnap = computeTacticalSnapshot({ token: hero, weapon: knife, viewerIsGM: true });
    assert.ok(
      gmSnap.targets.some(t => t.tokenId === "g3"),
      "GC sees non-hidden unseen enemy"
    );
  } finally {
    h.restore();
  }
});

test("privacy: hidden flank contributor produces identical labels and geometry to when it does not exist", () => {
  const h = createHarness({ overlayEnabled: true, isGM: false, tokenVision: true });
  try {
    const knife = makeWeapon("w1", "Knife", { proficiency: "edged", weaponCategory: "", range: 0 });
    const hero = makeToken({ id: "h", name: "Hero", col: 4, row: 5, controlled: true, weapons: [knife] });
    const guard = makeToken({ id: "g", name: "Guard", col: 5, row: 5, disposition: -1, isOwner: false });
    const unseenAlly = makeToken({
      id: "a1",
      name: "Hidden Ally",
      col: 6,
      row: 5,
      disposition: 1,
      visible: false,
      isOwner: false,
      weapons: [makeWeapon("ak", "Blade", { proficiency: "edged", weaponCategory: "", range: 0 })]
    });
    const invisibleAlly = makeToken({
      id: "a2",
      name: "Stealthed Ally",
      col: 6,
      row: 5,
      disposition: 1,
      visible: true,
      statuses: ["hidden"],
      isOwner: false,
      weapons: [makeWeapon("ak2", "Blade", { proficiency: "edged", weaponCategory: "", range: 0 })]
    });

    // Baseline: no ally exists.
    h.setTokens([hero, guard]);
    setWeaponHover(hero.actor, knife, { token: hero });
    const baseSnapshot = structuredClone(getTacticalOverlayState().snapshot);
    const baseTexts = h.visibleTexts();
    const baseOps = h.renderedOps();
    assert.equal(baseSnapshot.targets[0].flanked, false);
    assert.equal(baseSnapshot.flankingSquares.length, 0);

    // With unseen ally opposite guard: identical to baseline!
    h.setTokens([hero, guard, unseenAlly]);
    h.hooks.callAll("createToken");
    assert.deepEqual(getTacticalOverlayState().snapshot, baseSnapshot);
    assert.deepEqual(h.visibleTexts(), baseTexts);
    assert.deepEqual(h.renderedOps(), baseOps);

    // With in-fiction "hidden" ally opposite guard: identical to baseline!
    h.setTokens([hero, guard, invisibleAlly]);
    h.hooks.callAll("updateActor", invisibleAlly.actor, {});
    assert.deepEqual(getTacticalOverlayState().snapshot, baseSnapshot);
    assert.deepEqual(h.visibleTexts(), baseTexts);
    assert.deepEqual(h.renderedOps(), baseOps);
  } finally {
    h.restore();
  }
});

test("privacy: hidden NPC flanking immunity produces identical labels and geometry to a non-immune NPC for players, while GC sees immunity", () => {
  const h = createHarness({ overlayEnabled: true, isGM: false, tokenVision: true });
  try {
    const knife = makeWeapon("w1", "Knife", { proficiency: "edged", weaponCategory: "", range: 0 });
    const hero = makeToken({ id: "h", name: "Hero", col: 4, row: 5, controlled: true, weapons: [knife] });
    const ally = makeToken({
      id: "a",
      name: "Ally",
      col: 6,
      row: 5,
      disposition: 1,
      isOwner: false,
      weapons: [makeWeapon("ak", "Blade", { proficiency: "edged", weaponCategory: "", range: 0 })]
    });

    // Baseline: ordinary NPC without flanking immunity.
    const normalNpc = makeToken({
      id: "n1",
      name: "Guard",
      col: 5,
      row: 5,
      disposition: -1,
      isOwner: false,
      actorType: "npc"
    });
    h.setTokens([hero, ally, normalNpc]);
    setWeaponHover(hero.actor, knife, { token: hero });
    const baseSnapshot = structuredClone(getTacticalOverlayState().snapshot);
    const baseTexts = h.visibleTexts();
    const baseOps = h.renderedOps();
    assert.equal(baseSnapshot.targets[0].flanked, true);
    assert.ok(baseSnapshot.flankingSquares.length > 0);

    // Same NPC with unrevealed Uncanny Dodge II (cannotBeFlanked via real uncannyDodgePlan):
    // Player view MUST be 100% identical to baseline!
    const immuneNpc = makeToken({
      id: "n1",
      name: "Guard",
      col: 5,
      row: 5,
      disposition: -1,
      isOwner: false,
      actorType: "npc",
      classLevels: { explorer: 8 },
      immunityRevealed: false
    });
    h.setTokens([hero, ally, immuneNpc]);
    h.hooks.callAll("updateActor", immuneNpc.actor, {});
    assert.deepEqual(getTacticalOverlayState().snapshot, baseSnapshot);
    assert.deepEqual(h.visibleTexts(), baseTexts);
    assert.deepEqual(h.renderedOps(), baseOps);

    // GC client sees the true flanking immunity (not flanked, no flanking squares, "Immune to flanking" label).
    const gmSnap = computeTacticalSnapshot({ token: hero, weapon: knife, viewerIsGM: true });
    assert.equal(gmSnap.targets[0].flanked, false);
    assert.equal(gmSnap.targets[0].immunityBlocked, true);
    assert.match(gmSnap.targets[0].label, /Immune to flanking/);
    assert.equal(gmSnap.flankingSquares.length, 0);

    clearTacticalOverlay();
  } finally {
    h.restore();
  }
});

test("zoom counter-scaling keeps labels readable via canvasPan without recomputing snapshot and avoids label overlaps", () => {
  const h = createHarness({ overlayEnabled: true, isGM: false });
  try {
    assert.equal(overlayLabelScale(1), 1);
    assert.ok(Math.abs(overlayLabelScale(0.64) - 1 / 0.64) < 1e-6);
    assert.equal(overlayLabelScale(0.1), 3.0, "clamped at max scale");
    assert.equal(overlayLabelScale(4.0), 0.5, "clamped at min scale");

    const knife = makeWeapon("w1", "Knife", { proficiency: "edged", weaponCategory: "", range: 0 });
    const hero = makeToken({ id: "h", name: "Hero", col: 2, row: 5, controlled: true, weapons: [knife] });
    const guard = makeToken({ id: "g", name: "Guard", col: 4, row: 5, disposition: -1, isOwner: false });
    const ally = makeToken({
      id: "a",
      name: "Ally",
      col: 5,
      row: 5,
      disposition: 1,
      isOwner: false,
      weapons: [makeWeapon("ak", "Blade", { proficiency: "edged", weaponCategory: "", range: 0 })]
    });
    h.setTokens([hero, guard, ally]);

    // At 0.64 zoom, "10 ft." target midpoint and unoccupied "Flank" square both sit in col 3, row 5.
    canvas.stage.scale.x = 0.64;
    canvas.stage.scale.y = 0.64;
    setDragPreview(hero, { x: 200, y: 500, elevation: 0 });
    const st = getTacticalOverlayState();
    assert.equal(st.active, true);
    const visibleLabels = st.container.children.filter(c => c !== st.graphics && c.visible);
    assert.ok(visibleLabels.length >= 3);
    for (const lbl of visibleLabels) {
      assert.ok(Math.abs(lbl.scale.x - 1 / 0.64) < 1e-4, "label counter-scaled to 1 / 0.64");
    }
    const targetLbl = visibleLabels.find(l => l.text.includes("10 ft."));
    const flankLbl = visibleLabels.find(l => l.text === "Flank");
    assert.ok(targetLbl && flankLbl);
    assert.ok(
      Math.abs(targetLbl.position.y - flankLbl.position.y) >= 20 * (1 / 0.64),
      "Flank and 10 ft. labels are nudged apart so they do not overlap at low zoom"
    );

    // Zooming via canvasPan rescales labels WITHOUT recomputing the snapshot (zero collision checks).
    const snapshotBefore = st.snapshot;
    h.resetCounters();
    canvas.stage.scale.x = 0.5;
    canvas.stage.scale.y = 0.5;
    h.hooks.callAll("canvasPan");
    assert.equal(h.collisionCalls, 0, "canvasPan zoom does not recompute snapshot");
    assert.equal(getTacticalOverlayState().snapshot, snapshotBefore);
    for (const lbl of visibleLabels) {
      assert.equal(lbl.scale.x, 2.0, "label rescaled to 2.0 on zoom to 0.5");
    }

    // Dragging into the flanking square itself omits the redundant "Flank" label since target line says "Flanking".
    setDragPreview(hero, { x: 300, y: 500, elevation: 0 });
    const occupiedLabels = getTacticalOverlayState().container.children.filter(c => c !== st.graphics && c.visible);
    assert.ok(occupiedLabels.some(l => l.text.includes("Flanking")));
    assert.equal(
      occupiedLabels.some(l => l.text === "Flank"),
      false,
      "occupied flanking square merges into target Flanking label"
    );
  } finally {
    h.restore();
  }
});

test("privacy: invisible move-only walls match no wall, closed secret doors match plain walls, and open secret doors match open doors", () => {
  const h = createHarness({ overlayEnabled: true, isGM: false, tokenVision: true });
  try {
    const knife = makeWeapon("w1", "Knife", { proficiency: "edged", weaponCategory: "", range: 0 });
    const hero = makeToken({ id: "h", name: "Hero", col: 3, row: 5, controlled: true, weapons: [knife] });
    const guard = makeToken({ id: "g", name: "Guard", col: 5, row: 5, disposition: -1, isOwner: false });
    const ally = makeToken({
      id: "a",
      name: "Ally",
      col: 6,
      row: 5,
      disposition: 1,
      isOwner: false,
      weapons: [makeWeapon("ak", "Blade", { proficiency: "edged", weaponCategory: "", range: 0 })]
    });
    h.setTokens([hero, guard, ally]);
    setWeaponHover(hero.actor, knife, { token: hero });

    // Baseline: no walls.
    const baseSnap = structuredClone(getTacticalOverlayState().snapshot);
    const baseTexts = h.visibleTexts();
    const baseOps = h.renderedOps();
    assert.ok(baseSnap.flankingSquares.length > 0);

    // Case 1: Invisible move-only wall (blocks move, does not block sight) between col 4 and col 5 -> matches no wall.
    h.walls.push((a, b, opts) => opts?.type === "move" && Math.min(a.x, b.x) < 500 && Math.max(a.x, b.x) > 500);
    h.hooks.callAll("createWall");
    assert.deepEqual(getTacticalOverlayState().snapshot, baseSnap);
    assert.deepEqual(h.visibleTexts(), baseTexts);
    assert.deepEqual(h.renderedOps(), baseOps);
    const gmMoveWall = computeTacticalSnapshot({ token: hero, weapon: knife, viewerIsGM: true });
    assert.equal(gmMoveWall.flankingSquares.length, 0);

    // Case 2: Plain solid wall (door: 0, sight: 20, move: 20) baseline between col 4 and col 5.
    h.walls.length = 0;
    h.walls.push((a, b) => Math.min(a.x, b.x) < 500 && Math.max(a.x, b.x) > 500);
    h.scene.walls = [{ c: [500, 400, 500, 700], move: 20, sight: 20, door: 0, ds: 0 }];
    h.hooks.callAll("createWall");
    const plainWallSnap = structuredClone(getTacticalOverlayState().snapshot);
    const plainWallTexts = h.visibleTexts();
    const plainWallOps = h.renderedOps();
    assert.equal(plainWallSnap.flankingSquares.length, 0);

    // Closed secret door (door: 2, ds: 0) with the same sight and move settings MUST equal the plain wall exactly.
    h.scene.walls = [{ c: [500, 400, 500, 700], move: 20, sight: 20, door: 2, ds: 0 }];
    h.hooks.callAll("updateWall");
    assert.deepEqual(
      getTacticalOverlayState().snapshot,
      plainWallSnap,
      "closed secret door matches plain wall snapshot"
    );
    assert.deepEqual(h.visibleTexts(), plainWallTexts, "closed secret door matches plain wall labels");
    assert.deepEqual(h.renderedOps(), plainWallOps, "closed secret door matches plain wall drawing");

    // Case 3: Open secret door (door: 2, ds: 1, no collision) matches an open ordinary door (door: 1, ds: 1).
    h.walls.length = 0;
    h.scene.walls = [{ c: [500, 400, 500, 700], move: 20, sight: 20, door: 1, ds: 1 }];
    h.hooks.callAll("updateWall");
    const openDoorSnap = structuredClone(getTacticalOverlayState().snapshot);
    const openDoorTexts = h.visibleTexts();
    const openDoorOps = h.renderedOps();

    h.scene.walls = [{ c: [500, 400, 500, 700], move: 20, sight: 20, door: 2, ds: 1 }];
    h.hooks.callAll("updateWall");
    assert.deepEqual(getTacticalOverlayState().snapshot, openDoorSnap, "open secret door matches open door snapshot");
    assert.deepEqual(h.visibleTexts(), openDoorTexts, "open secret door matches open door labels");
    assert.deepEqual(h.renderedOps(), openDoorOps, "open secret door matches open door drawing");
    assert.deepEqual(openDoorSnap, baseSnap);

    // Case 4: Sight-only wall (curtain) + separate invisible move-only wall on the same segment must match the sight-only wall alone.
    h.walls.length = 0;
    h.walls.push((a, b, opts) => opts?.type === "sight" && Math.min(a.x, b.x) < 500 && Math.max(a.x, b.x) > 500);
    h.scene.walls = [{ c: [500, 400, 500, 700], move: 0, sight: 20, door: 0, ds: 0 }];
    h.hooks.callAll("updateWall");
    const curtainOnlySnap = structuredClone(getTacticalOverlayState().snapshot);
    const curtainOnlyTexts = h.visibleTexts();
    const curtainOnlyOps = h.renderedOps();
    assert.ok(curtainOnlySnap.flankingSquares.length > 0, "sight-only curtain does not block flanking");

    h.walls.push((a, b, opts) => opts?.type === "move" && Math.min(a.x, b.x) < 505 && Math.max(a.x, b.x) > 505);
    h.scene.walls = [
      { c: [500, 400, 500, 700], move: 0, sight: 20, door: 0, ds: 0 },
      { c: [505, 400, 505, 700], move: 20, sight: 0, door: 0, ds: 0 }
    ];
    h.hooks.callAll("createWall");
    assert.deepEqual(
      getTacticalOverlayState().snapshot,
      curtainOnlySnap,
      "invisible move-only wall behind sight-only wall does not leak"
    );
    assert.deepEqual(h.visibleTexts(), curtainOnlyTexts);
    assert.deepEqual(h.renderedOps(), curtainOnlyOps);
  } finally {
    h.restore();
  }
});

test("privacy: auto-target filter does not leak private downed state before tracker defeat or visible status", () => {
  const h = createHarness({ overlayEnabled: true, isGM: false });
  try {
    const pistol = makeWeapon("w1", "Pistol");
    const hero = makeToken({ id: "h", name: "Hero", col: 2, row: 2, controlled: true, weapons: [pistol] });
    const guard = makeToken({
      id: "g",
      name: "Guard",
      col: 5,
      row: 2,
      disposition: -1,
      isOwner: false,
      actorType: "npc"
    });
    h.setTokens([hero, guard]);

    // Healthy baseline.
    const healthy = computeTacticalSnapshot({ token: hero, weapon: pistol, viewerIsGM: false });
    assert.equal(healthy.targets.length, 1);

    // Privately downed (conditionContext.dying = true, wounds = 0, but NOT defeated in tracker and NO public status).
    guard.actor.system.conditionContext = { dying: true };
    guard.actor.system.wounds = { value: 0, max: 10 };
    const privateDown = computeTacticalSnapshot({ token: hero, weapon: pistol, viewerIsGM: false });
    assert.deepEqual(privateDown, healthy, "private downed state does not drop target for player");

    // Once publicly defeated in combat tracker, player auto-target excludes it.
    guard.document.combatant = { isDefeated: true };
    const defeated = computeTacticalSnapshot({ token: hero, weapon: pistol, viewerIsGM: false });
    assert.equal(defeated.targets.length, 0);

    // Visible status icon ("dead") also excludes it.
    guard.document.combatant = { isDefeated: false };
    guard.actor.statuses.add("dead");
    const visibleDead = computeTacticalSnapshot({ token: hero, weapon: pistol, viewerIsGM: false });
    assert.equal(visibleDead.targets.length, 0);
  } finally {
    h.restore();
  }
});

test("ranged flanking squares are non-adjacent within cqbRange, and Grenade Basics keeps weapon identity", () => {
  const h = createHarness({ overlayEnabled: true, isGM: false });
  try {
    const handgun = makeWeapon("w1", "Handgun", {
      proficiency: "handgun",
      weaponCategory: "handgun",
      range: 25,
      maxRangeIncrements: 10
    });
    const hero = makeToken({
      id: "h",
      name: "Agent",
      col: 2,
      row: 5,
      controlled: true,
      cqbRange: 30,
      weapons: [handgun]
    });
    const guard = makeToken({ id: "g", name: "Guard", col: 6, row: 5, disposition: -1, isOwner: false });
    const ally = makeToken({
      id: "a",
      name: "Ally",
      col: 7,
      row: 5,
      disposition: 1,
      isOwner: false,
      weapons: [makeWeapon("ak", "Knife", { proficiency: "edged", weaponCategory: "", range: 0 })]
    });
    h.setTokens([hero, guard, ally]);

    const snap = computeTacticalSnapshot({ token: hero, weapon: handgun, viewerIsGM: false });
    // Adjacent square (col 5, row 5 => x: 25, y: 25) MUST NOT be highlighted for a handgun!
    assert.equal(
      snap.flankingSquares.some(sq => sq.box.x === 25 && sq.box.y === 25),
      false,
      "adjacent square is not a ranged flanking square"
    );
    // Non-adjacent square (col 4, row 5 => x: 20, y: 25, 10 ft. from guard) IS highlighted.
    const rangedFlank = snap.flankingSquares.find(sq => sq.box.x === 20 && sq.box.y === 25);
    assert.ok(rangedFlank, "non-adjacent opposite square within cqbRange is highlighted");
    // Moving into that highlighted square reports flanked: true!
    const movedSnap = computeTacticalSnapshot({
      token: hero,
      weapon: handgun,
      destination: { x: 400, y: 500, elevation: 0 },
      viewerIsGM: false
    });
    assert.equal(movedSnap.targets[0].flanked, true, "moving into highlighted ranged flank square reports Flanking");

    // Codex P2 #2: Grenade Basics (+5 ft. range increment) preserves weapon name/rule identity.
    const grenade = makeWeapon("g1", "Frag Grenade", {
      proficiency: "hurled",
      weaponCategory: "hurled",
      range: 10,
      maxRangeIncrements: 5
    });
    const grenadier = makeToken({
      id: "gr",
      name: "Demo",
      col: 1,
      row: 1,
      activeFeatNames: ["Grenade Basics"],
      weapons: [grenade]
    });
    const profile = weaponTelemetryProfile(grenadier.actor, grenade);
    assert.equal(profile.rangeIncrement, 15, "Grenade Basics adds +5 ft. to grenade range increment");
  } finally {
    h.restore();
  }
});

test("registerKeybindings wires Alt+T peek through choice-control shortcuts, plus HUD actor refresh, cover 1/4 & 3/4, null elevation, multi-token drag, and ambiguous NPC hover", () => {
  const h = createHarness({ overlayEnabled: true, isGM: false });
  try {
    const pistol = makeWeapon("w1", "Pistol");
    const rifle = makeWeapon("w2", "Rifle", { proficiency: "rifle", weaponCategory: "rifle", range: 50 });
    const hero = makeToken({
      id: "h",
      name: "Hero",
      col: 2,
      row: 2,
      elevation: 15,
      controlled: true,
      weapons: [pistol]
    });
    const hero2 = makeToken({ id: "h2", name: "Hero 2", col: 2, row: 4, controlled: false, weapons: [rifle] });
    const guard = makeToken({ id: "g", name: "Guard", col: 6, row: 2, elevation: 15, disposition: -1, isOwner: false });
    h.setTokens([hero, hero2, guard]);
    game.user.targets = new Set([guard]);

    // 1. registerKeybindings wires tacticalOverlayPeek (once, no duplicate) so Alt+T works while a HUD button has focus!
    const keydownHandlers = h.docListeners.get("keydown") ?? [];
    const hudButton = {
      tagName: "BUTTON",
      closest: sel => (sel === ".spycraft2" ? {} : null)
    };
    let prevented = false;
    for (const fn of keydownHandlers) {
      fn({
        target: hudButton,
        code: "KeyT",
        altKey: true,
        ctrlKey: false,
        shiftKey: false,
        metaKey: false,
        repeat: false,
        preventDefault() {
          prevented = true;
        },
        stopPropagation() {}
      });
    }
    assert.equal(prevented, true, "Alt+T handled while HUD button holds focus");
    assert.equal(getTacticalOverlayState().active, true, "peek activates while button holds focus");
    setPeekActive(false);

    // 2. HUD root reused for a second actor/token updates hover target to the new actor.
    const rootListeners = new Map();
    const sharedRoot = {
      dataset: {},
      popover: "manual",
      addEventListener(type, fn) {
        rootListeners.set(type, fn);
      }
    };
    bindWeaponHover(sharedRoot, hero.actor, { token: hero });
    bindWeaponHover(sharedRoot, hero2.actor, { token: hero2 });
    const rifleBtn = { dataset: { itemId: rifle.id }, closest: () => rifleBtn };
    rootListeners.get("pointerover")({ target: rifleBtn });
    assert.equal(getTacticalOverlayState().snapshot.tokenId, hero2.id, "reused root tracks updated actor/token");
    rootListeners.get("toggle")({ newState: "closed" });
    assert.equal(getTacticalOverlayState().active, false, "popover toggle closed clears weapon hover");

    // 3. Container re-attachment if detached without destruction, and uiConfig theme switch.
    setPeekActive(true);
    const cont = getTacticalOverlayState().container;
    h.controlsLayer.removeChild(cont);
    assert.equal(cont.parent, null);
    globalThis.document.documentElement.className = "theme-light";
    h.hooks.callAll("updateSetting", { key: "core.uiConfig" });
    assert.equal(cont.parent, h.controlsLayer, "detached container re-attached on theme refresh");
    setPeekActive(false);

    // 4. 1/4 cover (+2 Defense) and 3/4 cover (+6 Defense) labels.
    h.walls.push((_a, b) => b.y < 230 && b.x < 630);
    setWeaponHover(hero.actor, pistol, { token: hero });
    assert.match(getTacticalOverlayState().snapshot.targets[0].label, /1\/4 cover \(\+2 Defense\)/);
    h.walls.length = 0;
    h.walls.push((_a, b) => !(b.y > 230 && b.x > 630));
    h.hooks.callAll("updateWall");
    assert.match(getTacticalOverlayState().snapshot.targets[0].label, /3\/4 cover \(\+6 Defense\)/);
    h.walls.length = 0;
    clearTacticalOverlay();

    // 5. setDragPreview with elevation: null preserves token's elevation (15), not 0.
    setDragPreview(hero, { x: 300, y: 200, elevation: null });
    assert.equal(getTacticalOverlayState().snapshot.originBox.elevation, 15);
    assert.equal(getTacticalOverlayState().snapshot.targets[0].elevationDelta, 0);

    // 6. Multi-token drag skips/clears drag preview.
    hero2.controlled = true;
    setDragPreview(hero, { x: 400, y: 200, elevation: 15 });
    assert.equal(getTacticalOverlayState().active, false, "multi-token drag clears preview");
    hero2.controlled = false;

    // 7. Ambiguous base NPC actor with 2 unlinked tokens (neither controlled) skips sheet hover overlay.
    const npcA = makeToken({ id: "na", name: "Thug 1", col: 8, row: 2, controlled: false, actorType: "npc" });
    const npcB = makeToken({ id: "nb", name: "Thug 2", col: 9, row: 2, controlled: false, actorType: "npc" });
    npcB.actor = npcA.actor;
    npcA.actor.getActiveTokens = () => [npcA, npcB];
    npcA.actor.items.set(pistol.id, pistol);
    h.setTokens([hero, guard, npcA, npcB]);
    setWeaponHover(npcA.actor, pistol);
    assert.equal(getTacticalOverlayState().active, false, "ambiguous unlinked NPC skips sheet hover overlay");
  } finally {
    h.restore();
  }
});

test("#828 item 1: drag preview clears on drop and is not re-armed by post-drop animation or remote client ruler refreshes", () => {
  const h = createHarness({ overlayEnabled: true, isGM: true });
  try {
    const knife = makeWeapon("w1", "Knife", { proficiency: "edged", weaponCategory: "", range: 0 });
    const hero = makeToken({ id: "h", name: "Hero", col: 2, row: 2, controlled: true, weapons: [knife] });
    const guard = makeToken({ id: "g", name: "Guard", col: 6, row: 2, disposition: -1, isOwner: false });
    h.setTokens([hero, guard]);

    class BaseRuler {
      _preparePath() {}
      clear() {}
    }
    const Ruler = movementRulerClass(BaseRuler);
    const ruler = new Ruler();
    ruler.token = hero;

    // 1. Local drag: planned waypoint shows preview.
    const startPt = { x: 200, y: 200, elevation: 0, stage: "passed", movementId: "m1", cost: 0, action: "walk" };
    const plannedPt = { x: 500, y: 200, elevation: 0, stage: "planned", movementId: "m1", cost: 15, action: "walk" };
    ruler._preparePath([startPt, plannedPt]);
    assert.equal(getTacticalOverlayState().active, true);
    assert.equal(getTacticalOverlayState().mode, "drag");

    // 2. Drop: moveToken clears preview, then Foundry refreshes the ruler during movement animation (stage: "pending").
    h.hooks.callAll("moveToken", hero.document, { id: "m1" });
    assert.equal(getTacticalOverlayState().active, false, "moveToken clears drag preview on drop");
    const pendingPt = { x: 500, y: 200, elevation: 0, stage: "pending", movementId: "m1", cost: 15, action: "walk" };
    ruler._preparePath([startPt, pendingPt]);
    assert.equal(
      getTacticalOverlayState().active,
      false,
      "post-drop pending animation ruler refresh must not re-arm drag preview"
    );

    // 3. Another client's drag on a token the GM also controls must not show a drag preview.
    const remoteRuler = new Ruler();
    remoteRuler.token = hero;
    remoteRuler.user = { id: "other-player", isGM: false };
    remoteRuler._preparePath([
      startPt,
      { x: 400, y: 200, elevation: 0, stage: "planned", userId: "other-player", cost: 10, action: "walk" }
    ]);
    assert.equal(getTacticalOverlayState().active, false, "remote client drag must not arm local drag preview");
  } finally {
    h.restore();
  }
});

test("#828 item 2: focused non-form .spycraft2 button only dispatches peek, never mySheet", () => {
  const h = createHarness({ overlayEnabled: true, isGM: false });
  const prevUi = globalThis.ui;
  const notices = [];
  globalThis.ui = { notifications: { info: msg => notices.push(msg), warn() {}, error() {} } };
  try {
    const hudButton = {
      tagName: "BUTTON",
      closest: sel => (sel === ".spycraft2" ? {} : null)
    };
    let prevented = false;
    for (const fn of h.docListeners.get("keydown") ?? []) {
      fn({
        target: hudButton,
        code: "KeyC",
        altKey: true,
        ctrlKey: false,
        shiftKey: false,
        metaKey: false,
        repeat: false,
        preventDefault() {
          prevented = true;
        },
        stopPropagation() {}
      });
    }
    assert.equal(prevented, false, "Alt+C (mySheet) must not be intercepted on a non-form .spycraft2 button");
    assert.equal(notices.length, 0, "mySheet handler must not run from the focused HUD button path");
  } finally {
    globalThis.ui = prevUi;
    h.restore();
  }
});

test("#828 item 3: crowded 20-token scene filters partners to subject side, reads walls once, and skips flank squares on hex/gridless", () => {
  const h = createHarness({ overlayEnabled: true, isGM: false });
  try {
    const knife = makeWeapon("w1", "Knife", { proficiency: "edged", weaponCategory: "", range: 0 });
    const hero = makeToken({ id: "h", name: "Hero", col: 4, row: 5, controlled: true, weapons: [knife] });
    const ally = makeToken({
      id: "a1",
      name: "Ally",
      col: 6,
      row: 5,
      disposition: 1,
      isOwner: false,
      weapons: [makeWeapon("ak", "Blade", { proficiency: "edged", weaponCategory: "", range: 0 })]
    });
    const tokens = [hero, ally];
    for (let i = 0; i < 18; i++) {
      tokens.push(
        makeToken({
          id: `e${i}`,
          name: `Enemy ${i}`,
          col: 5 + (i % 5),
          row: 5 + Math.floor(i / 5),
          disposition: -1,
          isOwner: false,
          actorType: "npc"
        })
      );
    }
    h.setTokens(tokens);
    let wallReads = 0;
    const wallDocs = [{ c: [500, 100, 500, 200], move: 20, sight: 20, door: 0, ds: 0 }];
    Object.defineProperty(h.scene, "walls", {
      get() {
        wallReads += 1;
        return wallDocs;
      },
      configurable: true
    });
    h.walls.push(() => true);
    const snap = computeTacticalSnapshot({ token: hero, weapon: knife, viewerIsGM: false });
    assert.ok(snap);
    assert.ok(wallReads <= 1, `scene.walls should be read at most once per snapshot, got ${wallReads}`);

    // Hex and gridless scenes skip square-grid flank squares.
    h.walls.length = 0;
    globalThis.CONST.GRID_TYPES = { GRIDLESS: 0, SQUARE: 1, HEXODDR: 2, HEXEVENR: 3 };
    canvas.grid.type = 2; // HEXODDR
    const hexSnap = computeTacticalSnapshot({ token: hero, weapon: knife, viewerIsGM: false });
    assert.deepEqual(hexSnap.flankingSquares, [], "hex scenes skip flank squares");
    canvas.grid.type = 0; // GRIDLESS
    const gridlessSnap = computeTacticalSnapshot({ token: hero, weapon: knife, viewerIsGM: false });
    assert.deepEqual(gridlessSnap.flankingSquares, [], "gridless scenes skip flank squares");
  } finally {
    h.restore();
  }
});

test("#828 item 4: occupied flank square detected when attacker and target are at different elevations", () => {
  const h = createHarness({ overlayEnabled: true, isGM: false });
  try {
    const knife = makeWeapon("w1", "Knife", { proficiency: "edged", weaponCategory: "", range: 0 });
    // Hero at elevation 5 (within 5 ft. Reach of guard at elevation 0), occupying the flanking square (4, 5).
    const hero = makeToken({ id: "h", name: "Hero", col: 4, row: 5, elevation: 5, controlled: true, weapons: [knife] });
    const guard = makeToken({ id: "g", name: "Guard", col: 5, row: 5, elevation: 0, disposition: -1, isOwner: false });
    const ally = makeToken({
      id: "a",
      name: "Ally",
      col: 6,
      row: 5,
      elevation: 0,
      disposition: 1,
      isOwner: false,
      weapons: [makeWeapon("ak", "Blade", { proficiency: "edged", weaponCategory: "", range: 0 })]
    });
    h.setTokens([hero, guard, ally]);
    setWeaponHover(hero.actor, knife, { token: hero });

    const st = getTacticalOverlayState();
    assert.equal(st.snapshot.targets[0].flanked, true);
    const occupiedSq = st.snapshot.flankingSquares.find(sq => sq.box.x === 20 && sq.box.y === 25);
    assert.ok(occupiedSq, "flanking square exists at (4, 5)");
    assert.equal(occupiedSq.occupied, true, "flanking square is marked occupied despite 5 ft. elevation difference");
    assert.equal(
      h.visibleTexts().some(t => t.text === "Flank"),
      false,
      "no duplicate Flank label on occupied square at different elevation"
    );
  } finally {
    h.restore();
  }
});

test("#828 item 5 & 6: setting hint explains invisible move-only walls, and body class colour-scheme change redraws open overlay", () => {
  const observers = [];
  const prevMO = globalThis.MutationObserver;
  globalThis.MutationObserver = class FakeMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.observed = [];
      observers.push(this);
    }
    observe(target, opts) {
      this.observed.push({ target, opts });
    }
    disconnect() {
      this.disconnected = true;
    }
  };
  const h = createHarness({ overlayEnabled: true, isGM: false });
  try {
    // Item 5: setting hint states that player flank squares ignore move-only invisible walls.
    const setting = h.settingConfigs.get(`spycraft2.${TACTICAL_OVERLAY_SETTING}`);
    const en = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
    const hintKey = String(setting.hint).replace(/^SPYCRAFT\.Text\./, "");
    const hintText = en.SPYCRAFT?.Text?.[hintKey] ?? String(setting.hint);
    assert.match(hintText, /invisible|move-only|sight/i);

    // Item 6: toggling body.className (how Foundry v14 switches client uiConfig scheme without firing updateSetting)
    // redraws an open overlay immediately in the new theme's colors.
    const pistol = makeWeapon("w1", "Pistol");
    const hero = makeToken({ id: "h", name: "Hero", col: 2, row: 2, controlled: true, weapons: [pistol] });
    const guard = makeToken({ id: "g", name: "Guard", col: 5, row: 2, disposition: -1, isOwner: false });
    h.setTokens([hero, guard]);

    setPeekActive(true);
    assert.equal(getTacticalOverlayState().active, true);
    h.resetCounters();
    // Switch theme class directly on document.body (no updateSetting hook fired).
    globalThis.document.body.className = "theme-dark";
    for (const obs of observers) obs.cb([{ type: "attributes", attributeName: "class" }]);
    assert.ok(
      h.computedStyleCalls > 0,
      "colour scheme class mutation refreshed cached theme palette and redrew overlay"
    );
  } finally {
    h.restore();
    globalThis.MutationObserver = prevMO;
  }
});
