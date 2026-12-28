import test from "node:test";
import assert from "node:assert/strict";
import { TACTICAL_REGION_TYPE, clearTacticalEnvironmentCache } from "../module/data/region-tactical.mjs";
import { movementRulerClass } from "../module/apps/token-movement.mjs";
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
  setDragPreview,
  setPeekActive,
  setWeaponHover,
  teardownTacticalOverlay,
  warmOverlayPalette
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
    tokens: []
  };

  globalThis.CONST = { GRID_DIAGONALS: { EQUIDISTANT: 0, EXACT: 1, ALTERNATING_1: 4 } };
  globalThis.PIXI = PIXI;
  globalThis.Hooks = hooks;
  globalThis.document = {
    documentElement: { className: "theme-light" },
    body: {
      className: "",
      append() {}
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
        keybindings.set(`${ns}.${id}`, cfg);
      },
      get: (ns, id) => keybindings.get(`${ns}.${id}`)?.editable ?? []
    }
  };

  globalThis.canvas = {
    ready: true,
    scene,
    visibility: { tokenVision },
    grid: { size: 100, distance: 5, diagonals: 4 },
    dimensions: { sceneRect: { x: 0, y: 0, width: 2000, height: 2000 } },
    controls: controlsLayer,
    tokens: {
      placeables: [],
      get controlled() {
        return this.placeables.filter(t => t.controlled);
      }
    }
  };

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
