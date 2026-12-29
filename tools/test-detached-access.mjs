import test from "node:test";
import assert from "node:assert/strict";

import {
  attachKeybindingDocument,
  openControlledTokenHud,
  openDialog,
  registerKeybindings,
  releaseFocusAfterClick
} from "../module/apps/keybindings.mjs";
import { announce } from "../module/announcements.mjs";
import { describe, installFocusReturn, restore } from "../module/apps/focus-return.mjs";
import { themeColor } from "../module/apps/token-movement.mjs";
import {
  dismissStaleTooltips,
  dismissTooltipOnPress,
  hideDismissedTooltips,
  installTooltipDocument
} from "../module/apps/ui-tooltips.mjs";
import { mountPalette, mountedPaletteCount, refreshPalettes } from "../module/apps/condition-palette.mjs";
import { syncHudToolbar } from "../module/apps/token-hud.mjs";

function makeFakeWindowDoc(name = "win") {
  const listeners = new Map();
  const winListeners = new Map();
  const add = (map, type, fn, opts) => {
    const signal = typeof opts === "object" ? opts?.signal : null;
    if (signal?.aborted) return;
    if (!map.has(type)) map.set(type, new Set());
    const entry = { fn, capture: typeof opts === "boolean" ? opts : Boolean(opts?.capture) };
    map.get(type).add(entry);
    signal?.addEventListener?.("abort", () => map.get(type)?.delete(entry), { once: true });
  };
  const remove = (map, type, fn) => {
    for (const entry of map.get(type) ?? []) if (entry.fn === fn) map.get(type).delete(entry);
  };
  const emit = (map, type, event) => {
    for (const entry of [...(map.get(type) ?? [])]) entry.fn(event);
  };
  const elements = new Map();
  const children = [];
  const doc = {
    _name: name,
    documentElement: { className: "" },
    body: {
      className: "",
      append(el) {
        el.isConnected = true;
        children.push(el);
        if (el.id) elements.set(el.id, el);
      }
    },
    activeElement: null,
    visibilityState: "visible",
    addEventListener: (type, fn, opts) => add(listeners, type, fn, opts),
    removeEventListener: (type, fn) => remove(listeners, type, fn),
    dispatch: (type, event) => emit(listeners, type, event),
    listenerCount: type => listeners.get(type)?.size ?? 0,
    getElementById: id => elements.get(id) ?? null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement(tag) {
      const attrs = new Map();
      return {
        tagName: tag.toUpperCase(),
        id: "",
        className: "",
        textContent: "",
        hidden: false,
        isConnected: false,
        ownerDocument: doc,
        style: {},
        dataset: {},
        setAttribute: (k, v) => attrs.set(k, String(v)),
        getAttribute: k => attrs.get(k) ?? null,
        hasAttribute: k => attrs.has(k),
        remove() {
          this.isConnected = false;
          if (this.id && elements.get(this.id) === this) elements.delete(this.id);
        }
      };
    }
  };
  doc.activeElement = doc.body;
  const timers = new Set();
  const intervals = new Set();
  const win = {
    document: doc,
    AbortController,
    Event,
    addEventListener: (type, fn, opts) => add(winListeners, type, fn, opts),
    removeEventListener: (type, fn) => remove(winListeners, type, fn),
    dispatch: (type, event) => emit(winListeners, type, event),
    listenerCount: type => winListeners.get(type)?.size ?? 0,
    setTimeout(fn, ms) {
      const id = setTimeout(() => {
        timers.delete(id);
        fn();
      }, ms);
      timers.add(id);
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
      clearTimeout(id);
    },
    setInterval(fn, ms) {
      const id = setInterval(fn, ms);
      intervals.add(id);
      return id;
    },
    clearInterval(id) {
      intervals.delete(id);
      clearInterval(id);
    },
    activeIntervals: () => intervals.size,
    dispose() {
      for (const id of timers) clearTimeout(id);
      timers.clear();
      for (const id of intervals) clearInterval(id);
      intervals.clear();
    },
    getComputedStyle: () => ({ getPropertyValue: () => "#2c6440" })
  };
  doc.defaultView = win;
  return { doc, win };
}

test("openTokenHud keybinding is registered, clash-free, and guards invalid selections", () => {
  const registered = new Map();
  const notices = [];
  const bound = [];
  const origGame = globalThis.game;
  const origUi = globalThis.ui;
  const origCanvas = globalThis.canvas;
  const origDoc = globalThis.document;
  try {
    const { doc } = makeFakeWindowDoc("main");
    globalThis.document = doc;
    globalThis.ui = { notifications: { info: msg => notices.push(msg), warn: msg => notices.push(msg) } };
    globalThis.game = {
      user: { isGM: false, id: "p1" },
      settings: { get: (_, key) => (key === "noCanvas" ? false : false) },
      keybindings: {
        register: (ns, id, spec) => registered.set(`${ns}.${id}`, spec),
        get: (ns, id) => registered.get(`${ns}.${id}`)?.editable ?? []
      }
    };
    registerKeybindings({ openConsole: () => {} });
    const spec = registered.get("spycraft2.openTokenHud");
    assert.ok(spec, "openTokenHud keybinding must be registered");
    assert.equal(spec.restricted, false, "openTokenHud must be available to players and GCs");
    assert.ok(Array.isArray(spec.editable) && spec.editable.length === 1, "openTokenHud must have a default key");
    // Check no default key clash with any other spycraft2 binding
    const signatures = new Map();
    for (const [id, entry] of registered) {
      for (const combo of entry.editable ?? []) {
        const sig = `${[...(combo.modifiers ?? [])].sort().join("+")}+${combo.key}`;
        assert.equal(signatures.has(sig), false, `Key clash on ${sig} between ${signatures.get(sig)} and ${id}`);
        signatures.set(sig, id);
      }
    }

    // 0 controlled tokens
    globalThis.canvas = { ready: true, tokens: { controlled: [] }, hud: { token: { bind: t => bound.push(t) } } };
    openControlledTokenHud();
    assert.equal(bound.length, 0);
    assert.match(notices.at(-1), /token/i);

    // 2 controlled tokens
    const ownedActor = { isOwner: true, type: "agent" };
    globalThis.canvas.tokens.controlled = [
      { id: "t1", actor: ownedActor },
      { id: "t2", actor: ownedActor }
    ];
    openControlledTokenHud();
    assert.equal(bound.length, 0);
    assert.match(notices.at(-1), /one token/i);

    // 1 unowned token
    globalThis.canvas.tokens.controlled = [{ id: "t3", actor: { isOwner: false, type: "npc" } }];
    openControlledTokenHud();
    assert.equal(bound.length, 0);
    assert.match(notices.at(-1), /own/i);

    // 1 owned token -> binds HUD
    const ownedToken = { id: "t1", actor: ownedActor };
    globalThis.canvas.tokens.controlled = [ownedToken];
    const ok = openControlledTokenHud();
    assert.equal(ok, true);
    assert.deepEqual(bound, [ownedToken]);
  } finally {
    globalThis.game = origGame;
    globalThis.ui = origUi;
    globalThis.canvas = origCanvas;
    globalThis.document = origDoc;
  }
});

test("keybinding listeners attach once per detached document, never double-fire, and release on close", () => {
  const { doc: detachedDoc, win: detachedWin } = makeFakeWindowDoc("detached");
  const { doc: mainDoc } = makeFakeWindowDoc("main");
  const origGame = globalThis.game;
  const origDoc = globalThis.document;
  let fired = 0;
  try {
    globalThis.document = mainDoc;
    globalThis.game = {
      user: { isGM: false, id: "p1" },
      keybindings: {
        register: () => {},
        get: (_ns, id) => (id === "openTokenHud" ? [{ key: "KeyH", modifiers: ["Alt"] }] : [])
      }
    };
    const handlers = [{ id: "openTokenHud", restricted: false, onDown: () => (++fired, true) }];
    attachKeybindingDocument(detachedDoc, handlers);
    attachKeybindingDocument(detachedDoc, handlers);
    assert.equal(detachedDoc.listenerCount("keydown"), 1, "keydown listener must be installed once per document");
    assert.equal(
      detachedDoc.listenerCount("click"),
      1,
      "click focus-release listener must be installed once per document"
    );

    const target = {
      tagName: "SELECT",
      ownerDocument: detachedDoc,
      closest: () => null
    };
    detachedDoc.dispatch("keydown", {
      code: "KeyH",
      altKey: true,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      repeat: false,
      target,
      preventDefault() {},
      stopPropagation() {}
    });
    assert.equal(fired, 1, "shortcut must fire once, never twice");

    // Closing the detached window releases all listeners
    detachedWin.dispatch("pagehide", {});
    assert.equal(detachedDoc.listenerCount("keydown"), 0, "keydown listener must be released on window close");
    assert.equal(detachedDoc.listenerCount("click"), 0, "click listener must be released on window close");
  } finally {
    globalThis.game = origGame;
    globalThis.document = origDoc;
  }
});

test("releaseFocusAfterClick uses the event target's owning document activeElement", () => {
  const { doc } = makeFakeWindowDoc("detached");
  let blurred = false;
  const btn = {
    ownerDocument: doc,
    closest: sel => (sel.includes(".spycraft2") ? {} : sel.includes("button") ? btn : null),
    blur: () => (blurred = true)
  };
  doc.activeElement = btn;
  const released = releaseFocusAfterClick({ detail: 1, target: btn });
  assert.equal(released, true);
  assert.equal(blurred, true);
});

test("tooltip listeners install once per detached document and release timers/listeners on close", () => {
  const { doc, win } = makeFakeWindowDoc("detached-tips");
  installTooltipDocument(doc);
  installTooltipDocument(doc);
  assert.equal(doc.listenerCount("pointerover"), 1);
  assert.equal(doc.listenerCount("focusin"), 1);
  assert.equal(doc.listenerCount("click"), 2); // dismissTooltipOnPress + tab-click in dismissStaleTooltips
  assert.equal(win.listenerCount("blur"), 1);
  assert.equal(win.activeIntervals(), 1);

  win.dispatch("pagehide", {});
  assert.equal(doc.listenerCount("pointerover"), 0);
  assert.equal(doc.listenerCount("focusin"), 0);
  assert.equal(doc.listenerCount("click"), 0);
  assert.equal(win.listenerCount("blur"), 0);
  assert.equal(win.activeIntervals(), 0);
  // Keep direct exports usable too
  assert.equal(typeof dismissTooltipOnPress, "function");
  assert.equal(typeof dismissStaleTooltips, "function");
});

test("themeColor reads from the owning document and defaultView without clobbering main document cache", () => {
  const { doc: docA, win: winA } = makeFakeWindowDoc("light");
  const { doc: docB, win: winB } = makeFakeWindowDoc("dark");
  winA.getComputedStyle = () => ({ getPropertyValue: name => (name === "--sc2-good" ? "#2c6440" : "#8a6410") });
  winB.getComputedStyle = () => ({ getPropertyValue: name => (name === "--sc2-good" ? "#6fbf8a" : "#d8b25a") });
  docB.body.className = "theme-dark";
  assert.equal(themeColor("--sc2-good", 0, docA), 0x2c6440);
  assert.equal(themeColor("--sc2-good", 0, docB), 0x6fbf8a);
  assert.equal(themeColor("--sc2-good", 0, docA), 0x2c6440);
});

test("announce writes polite status to the owning document and deduplicates per action", async () => {
  const { doc } = makeFakeWindowDoc("detached-announce");
  announce("Shaken I of IV", { key: "detached:shaken:1", doc });
  announce("Shaken I of IV", { key: "detached:shaken:1", doc });
  await new Promise(resolve => setTimeout(resolve, 60));
  const live = doc.getElementById("sc2-announcements");
  assert.ok(live, "live region must be created in the owning document");
  assert.equal(live.getAttribute("role"), "status");
  assert.equal(live.getAttribute("aria-live"), "polite");
  assert.equal(live.textContent, "Shaken I of IV");
});

test("focus-return installs once per detached document, releases on close, and describes token HUD openers", () => {
  const { doc, win } = makeFakeWindowDoc("detached-focus");
  const origHooks = globalThis.Hooks;
  try {
    globalThis.Hooks = { on: () => {} };
    installFocusReturn(doc);
    installFocusReturn(doc);
    assert.equal(doc.listenerCount("focusin"), 1);
    assert.equal(doc.listenerCount("focusout"), 1);

    // Token HUD button description
    const hudRoot = { id: "token-hud", querySelectorAll: () => [] };
    const hudBtn = {
      tagName: "BUTTON",
      ownerDocument: doc,
      dataset: { hudMenu: "weapons" },
      textContent: "Choose a weapon",
      getAttribute: () => null,
      closest: sel => (sel.includes("#token-hud") ? hudRoot : null),
      parentElement: null
    };
    const record = describe(hudBtn);
    assert.ok(record, "Token HUD opener must be describable");
    assert.equal(record.appId, "token-hud");
    assert.equal(record.doc, doc);

    win.dispatch("pagehide", {});
    assert.equal(doc.listenerCount("focusin"), 0);
    assert.equal(doc.listenerCount("focusout"), 0);
    assert.equal(typeof restore, "function");
  } finally {
    globalThis.Hooks = origHooks;
  }
});

test("refreshPalettes ignores closed detached windows whose defaultView is null", () => {
  const origDoc = globalThis.document;
  try {
    let dispatched = 0;
    const closedEl = {
      isConnected: true,
      ownerDocument: { defaultView: null },
      dispatchEvent: () => ++dispatched
    };
    globalThis.document = {
      querySelectorAll: () => [closedEl]
    };
    assert.doesNotThrow(() => refreshPalettes());
    assert.equal(dispatched, 0);
  } finally {
    globalThis.document = origDoc;
  }
});

test("detached keybinding listener skips non-ignored targets so a handler returning false never runs twice", () => {
  const { doc: detachedDoc, win: detachedWin } = makeFakeWindowDoc("detached-false");
  const { doc: mainDoc } = makeFakeWindowDoc("main");
  const origGame = globalThis.game;
  const origDoc = globalThis.document;
  let calls = 0;
  let foundryCalls = 0;
  try {
    globalThis.document = mainDoc;
    globalThis.game = {
      user: { isGM: true, id: "gm" },
      keybindings: {
        register: () => {},
        get: (_ns, id) => (id === "nextTurn" ? [{ key: "KeyN", modifiers: ["Alt"] }] : [])
      }
    };
    const handler = () => {
      calls++;
      return false;
    };
    attachKeybindingDocument(detachedDoc, [{ id: "nextTurn", restricted: true, onDown: handler }]);
    // Simulate Foundry's KeyboardManager#_activateListeners(document) on the detached document:
    // Foundry runs shortcuts when KeyboardManager#hasFocus is false (body, plain button outside a form).
    const foundryHasFocus = target =>
      ["INPUT", "SELECT", "TEXTAREA"].includes(target?.tagName) ||
      Boolean(target?.isContentEditable) ||
      (target?.tagName === "BUTTON" && Boolean(target?.closest?.("form")));
    detachedDoc.addEventListener("keydown", event => {
      if (foundryHasFocus(event.target)) return;
      foundryCalls++;
      handler();
    });

    const plainButton = {
      tagName: "BUTTON",
      ownerDocument: detachedDoc,
      closest: sel => (sel === ".spycraft2" ? {} : null)
    };
    const eventOnPlainButton = {
      code: "KeyN",
      altKey: true,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      repeat: false,
      target: plainButton,
      preventDefault() {},
      stopPropagation() {}
    };
    detachedDoc.dispatch("keydown", eventOnPlainButton);
    assert.equal(calls, 1, "handler returning false on a plain button in a detached window must run once");
    assert.equal(foundryCalls, 1, "Foundry's detached KeyboardManager listener handles the plain button");

    // On a choice control (e.g. SELECT), Foundry ignores it (hasFocus=true) and our listener runs it once.
    calls = 0;
    foundryCalls = 0;
    const select = {
      tagName: "SELECT",
      ownerDocument: detachedDoc,
      closest: () => null
    };
    detachedDoc.dispatch("keydown", {
      code: "KeyN",
      altKey: true,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      repeat: false,
      target: select,
      preventDefault() {},
      stopPropagation() {}
    });
    assert.equal(calls, 1, "handler returning false on a choice control in a detached window must run once");
    assert.equal(foundryCalls, 0, "Foundry's KeyboardManager ignores choice controls");

    detachedWin.dispatch("pagehide", {});
  } finally {
    globalThis.game = origGame;
    globalThis.document = origDoc;
  }
});

test("detached tooltip dismissal hides Foundry's singleton adopted #tooltip element and deactivates on close", () => {
  const { doc: detachedDoc, win: detachedWin } = makeFakeWindowDoc("detached-tip-adopt");
  const origGame = globalThis.game;
  try {
    // Foundry v14 owns one singleton manager.tooltip element and adopts it into element.ownerDocument.body on activate.
    const singletonTooltip = detachedDoc.createElement("aside");
    singletonTooltip.id = "tooltip";
    let deactivated = 0;
    const manager = {
      tooltip: singletonTooltip,
      element: null,
      activate(anchor) {
        this.element = anchor;
        anchor.ownerDocument.body.append(this.tooltip);
      },
      deactivate() {
        deactivated++;
        this.element = null;
      }
    };
    globalThis.game = { tooltip: manager };
    hideDismissedTooltips(manager);
    installTooltipDocument(detachedDoc);

    const anchor = {
      ownerDocument: detachedDoc,
      isConnected: true,
      dataset: { tooltip: "Weapon detail" }
    };
    manager.activate(anchor);
    assert.equal(singletonTooltip.style.visibility, "");
    assert.equal(detachedDoc.getElementById("tooltip"), singletonTooltip);

    manager.deactivate();
    assert.equal(singletonTooltip.style.visibility, "hidden");

    // Closing a detached window while its anchor holds the active tooltip deactivates it immediately.
    manager.activate(anchor);
    const beforeClose = deactivated;
    detachedWin.dispatch("pagehide", {});
    assert.equal(deactivated, beforeClose + 1);
    assert.equal(singletonTooltip.style.visibility, "hidden");
  } finally {
    globalThis.game = origGame;
  }
});

test("mountedPalettes prunes disconnected roots on mount and clears document roots on pagehide", () => {
  const { doc, win } = makeFakeWindowDoc("hud-redraws");
  const origGame = globalThis.game;
  const origConfig = globalThis.CONFIG;
  try {
    globalThis.game = {
      user: { isGM: false, id: "p1" },
      settings: { get: (_, key) => (key === "conditionFavorites" ? [] : false) },
      i18n: { localize: id => id }
    };
    globalThis.CONFIG = {
      statusEffects: ["flat-footed", "vulnerable", "stunned", "bleeding", "dazed"].map(id => ({ id, name: id }))
    };
    const origCreate = doc.createElement;
    const makeEl = tag => {
      const el = origCreate(tag);
      el.children = [];
      el.append = (...nodes) => {
        for (const n of nodes) {
          n.isConnected = true;
          n.parentElement = el;
          el.children.push(n);
        }
      };
      el.replaceChildren = () => {
        for (const child of el.children) child.isConnected = false;
        el.children.length = 0;
      };
      el.querySelector = () => null;
      el.querySelectorAll = () => [];
      el.closest = () => null;
      el.addEventListener = () => {};
      el.remove = () => {
        el.isConnected = false;
      };
      return el;
    };
    doc.createElement = makeEl;
    const actor = { isOwner: true, type: "agent", statuses: new Set(), effects: [] };
    const hosts = [];
    for (let i = 0; i < 12; i++) {
      const host = makeEl("div");
      host.isConnected = true;
      mountPalette(host, actor);
      hosts.push(host);
    }
    assert.equal(mountedPaletteCount(), 12);
    // Simulate 10 HUD redraws discarding old subtrees, then mount one new palette without calling refreshPalettes.
    for (let i = 0; i < 10; i++) {
      for (const child of hosts[i].children) child.isConnected = false;
    }
    const freshHost = makeEl("div");
    freshHost.isConnected = true;
    mountPalette(freshHost, actor);
    assert.equal(mountedPaletteCount(), 3, "only the 3 still-connected palettes should remain tracked");

    win.dispatch("pagehide", {});
    assert.equal(mountedPaletteCount(), 0, "pagehide must clear remaining palettes for that document");
  } finally {
    globalThis.game = origGame;
    globalThis.CONFIG = origConfig;
  }
});

test("openDialog prefers event target, then focused document activeElement, then event document z-index in both directions", () => {
  const { doc: mainDoc } = makeFakeWindowDoc("main-dlg");
  const { doc: detDoc } = makeFakeWindowDoc("det-dlg");
  const origFoundry = globalThis.foundry;
  try {
    class FakeDialogV2 {
      constructor(id, doc, zIndex) {
        this.id = id;
        this.rendered = true;
        this.position = { zIndex };
        this.targetNode = { ownerDocument: doc };
        this.element = {
          ownerDocument: doc,
          classList: { contains: () => false },
          contains: node => node === this.targetNode
        };
      }
    }
    const mainDlg = new FakeDialogV2("main", mainDoc, 100);
    const detDlg = new FakeDialogV2("detached", detDoc, 200);
    // Both documents keep their own activeElement inside their respective dialog.
    mainDoc.activeElement = mainDlg.targetNode;
    detDoc.activeElement = detDlg.targetNode;
    let mainFocused = true;
    let detFocused = false;
    mainDoc.hasFocus = () => mainFocused;
    detDoc.hasFocus = () => detFocused;

    // Direction 1: detached registered FIRST, key pressed in main dialog
    globalThis.foundry = {
      applications: {
        api: { DialogV2: FakeDialogV2 },
        instances: new Map([
          ["detached", detDlg],
          ["main", mainDlg]
        ])
      }
    };
    assert.equal(openDialog({ target: mainDlg.targetNode }), mainDlg);
    assert.equal(openDialog(), mainDlg, "without event, focused main document dialog wins over detached");

    // Direction 2: main registered FIRST, key pressed in detached dialog
    mainFocused = false;
    detFocused = true;
    globalThis.foundry.applications.instances = new Map([
      ["main", mainDlg],
      ["detached", detDlg]
    ]);
    assert.equal(openDialog({ target: detDlg.targetNode }), detDlg);
    assert.equal(openDialog(), detDlg, "without event, focused detached document dialog wins over main");

    // Neither document focused, event originates from mainDoc outside both dialogs -> prefer mainDoc dialog by z-index
    mainFocused = false;
    detFocused = false;
    assert.equal(openDialog({ target: { ownerDocument: mainDoc } }), mainDlg);
  } finally {
    globalThis.foundry = origFoundry;
  }
});

test("main document skips unload and pagehide teardown so listeners survive bfcache restore", () => {
  const { doc: mainDoc, win: mainWin } = makeFakeWindowDoc("main-bfcache");
  const origDoc = globalThis.document;
  const origGame = globalThis.game;
  const origHooks = globalThis.Hooks;
  const origConfig = globalThis.CONFIG;
  let fired = 0;
  try {
    globalThis.document = mainDoc;
    globalThis.Hooks = { on: () => {} };
    globalThis.game = {
      user: { isGM: false, id: "p1" },
      settings: { get: (_, key) => (key === "conditionFavorites" ? [] : false) },
      i18n: { localize: id => id },
      keybindings: {
        register: () => {},
        get: (_ns, id) => (id === "openTokenHud" ? [{ key: "KeyH", modifiers: ["Alt"] }] : [])
      }
    };
    globalThis.CONFIG = {
      statusEffects: ["flat-footed", "vulnerable", "stunned", "bleeding", "dazed"].map(id => ({ id, name: id }))
    };

    attachKeybindingDocument(mainDoc, [{ id: "openTokenHud", restricted: false, onDown: () => (++fired, true) }]);
    installTooltipDocument(mainDoc);
    installFocusReturn(mainDoc);
    announce("Main page announcement", { key: "bfcache:1", doc: mainDoc });

    const origCreate = mainDoc.createElement;
    const makeEl = tag => {
      const el = origCreate(tag);
      el.children = [];
      el.append = (...nodes) => {
        for (const n of nodes) {
          n.isConnected = true;
          n.parentElement = el;
          el.children.push(n);
        }
      };
      el.replaceChildren = () => {
        for (const child of el.children) child.isConnected = false;
        el.children.length = 0;
      };
      el.querySelector = () => null;
      el.querySelectorAll = () => [];
      el.closest = () => null;
      el.addEventListener = () => {};
      el.remove = () => {
        el.isConnected = false;
      };
      return el;
    };
    mainDoc.createElement = makeEl;
    const host = makeEl("div");
    host.isConnected = true;
    mountPalette(host, { isOwner: true, type: "agent", statuses: new Set(), effects: [] });

    // No module may register a blocked `unload` listener or a main-document `pagehide` teardown.
    assert.equal(mainWin.listenerCount("unload"), 0, "must not register unload listeners");
    assert.equal(mainWin.listenerCount("pagehide"), 0, "main document must not register pagehide teardown");

    // Simulating a bfcache round-trip (`pagehide` on the main window) must leave all main listeners intact.
    mainWin.dispatch("pagehide", { persisted: true });
    assert.equal(mainDoc.listenerCount("keydown") >= 1, true, "main keybinding listener must survive pagehide");
    assert.equal(mainDoc.listenerCount("pointerover"), 1, "main tooltip listener must survive pagehide");
    assert.equal(mainDoc.listenerCount("focusin") >= 1, true, "main focus-return listener must survive pagehide");
    assert.equal(mountedPaletteCount(), 1, "main palette must remain tracked after pagehide");

    const select = { tagName: "SELECT", ownerDocument: mainDoc, closest: () => null };
    mainDoc.dispatch("keydown", {
      code: "KeyH",
      altKey: true,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      repeat: false,
      target: select,
      preventDefault() {},
      stopPropagation() {}
    });
    assert.equal(fired, 1, "main shortcut must still fire after bfcache restore");
  } finally {
    mainWin.dispose();
    globalThis.document = origDoc;
    globalThis.game = origGame;
    globalThis.Hooks = origHooks;
    globalThis.CONFIG = origConfig;
  }
});

test("syncHudToolbar skips native disabled buttons when assigning roving tabindex", () => {
  const makeBtn = (disabled = false) => {
    const attrs = new Map();
    return {
      disabled,
      hidden: false,
      closest: () => null,
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: k => attrs.get(k) ?? null
    };
  };
  const b1 = makeBtn(true);
  const b2 = makeBtn(false);
  const b3 = makeBtn(false);
  const box = {
    ownerDocument: { activeElement: null },
    querySelectorAll: () => [b1, b2, b3]
  };
  const active = syncHudToolbar(box);
  assert.equal(active, b2);
  assert.equal(b1.getAttribute("tabindex"), null);
  assert.equal(b2.getAttribute("tabindex"), "0");
  assert.equal(b3.getAttribute("tabindex"), "-1");
});
