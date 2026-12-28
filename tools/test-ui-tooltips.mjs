import test from "node:test";
import assert from "node:assert/strict";
import {
  enhanceActionAccessibility,
  enhanceTooltips,
  renderedParts,
  tooltipText,
  compactTooltip,
  buttonIconKind,
  dismissTooltipOnPress,
  suppressedAfterPress
} from "../module/apps/ui-tooltips.mjs";
import { BUTTON_ICONS } from "../module/apps/ui-button-catalog.mjs";
import { readFileSync } from "node:fs";

test("tooltips use compact labels and retain meaningful field distinctions", () => {
  assert.equal(tooltipText({ name: "attackAction" }), "Attack action");
  assert.equal(tooltipText({ name: "aimed" }), "Aim already taken");
  assert.equal(tooltipText({ name: "system.shotsLoaded" }), "Loaded ammo");
  assert.equal(tooltipText({ action: "itemDelete" }), "Remove item");
  assert.equal(tooltipText({ label: "Mission budget", type: "number", min: "0", max: "20" }), "Mission budget (0–20)");
  assert.equal(tooltipText({ label: "+1 round", type: "button" }), "+1 rd");
  assert.equal(tooltipText({ tag: "INPUT" }), "");
  assert.equal(compactTooltip("Use -1 round. Follow any prompts to review the details before confirming."), "-1 rd");
  assert.equal(compactTooltip("+8 hours"), "+8 hr");
  assert.equal(compactTooltip("SPYCRAFT.Round.Label"), "SPYCRAFT.Round.Label");
  assert.equal(compactTooltip("Starting action dice"), "Starting action dice");
  assert.equal(compactTooltip("Heal with action dice (outside combat)"), "Heal with action dice (outside combat)");
  assert.equal(tooltipText({ name: "system.actionDice.value" }), "Action dice");
});

test("each registered function has its own artwork cell", () => {
  const cells = Object.values(BUTTON_ICONS).map(([sheet, index]) => `${sheet}:${index}`);
  assert.equal(new Set(cells).size, cells.length);
  const catalog = JSON.parse(readFileSync(new URL("../assets/ui/functions/catalog.json", import.meta.url)));
  for (const entry of catalog) {
    assert.deepEqual(BUTTON_ICONS[entry.action], [entry.sheet, entry.index]);
  }
});

test("clock increments have distinct paired icons and data variants have dedicated artwork", () => {
  const cells = [];
  for (const seconds of [6, 60, 600, 3600, 28800, 86400]) {
    const plus = buttonIconKind("clockStep", "", { seconds });
    const minus = buttonIconKind("step", "", { seconds: -seconds });
    assert.equal(minus.index, plus.index + 1);
    assert.equal(plus.sheet, "time");
    cells.push(plus.index, minus.index);
  }
  assert.equal(new Set(cells).size, 12);
  assert.notDeepEqual(
    buttonIconKind("missionReport", "", { planned: "true" }),
    buttonIconKind("missionReport", "", { planned: "false" })
  );
  assert.notDeepEqual(
    buttonIconKind("entry", "", { change: "remove" }),
    buttonIconKind("entry", "", { change: "complete" })
  );
});

test("a pressed control raises no help again until the pointer or focus leaves it", () => {
  const listeners = {};
  const root = { addEventListener: (type, fn) => (listeners[type] = fn) };
  const node = (parent = null) => {
    const self = {
      isConnected: true,
      parent,
      // As the DOM's closest() does for [data-tooltip]: the control itself, not the part pressed inside it.
      closest: () => parent ?? self,
      contains: other => {
        for (let at = other; at; at = at.parent) if (at === self) return true;
        return false;
      }
    };
    return self;
  };
  const button = node(),
    icon = node(button),
    other = node();
  dismissTooltipOnPress(root);
  listeners.click({ target: icon });
  assert.equal(suppressedAfterPress(button), true);
  assert.equal(suppressedAfterPress(other), false);
  listeners.pointerout({ target: button, relatedTarget: icon });
  assert.equal(suppressedAfterPress(button), true);
  listeners.pointerout({ target: button, relatedTarget: other });
  assert.equal(suppressedAfterPress(button), false);
  listeners.click({ target: button });
  listeners.focusout({ target: button, relatedTarget: null });
  assert.equal(suppressedAfterPress(button), false);
});

test("leaving a pressed control from one of its parts lifts the hold", () => {
  const listeners = {};
  const root = { addEventListener: (type, fn) => (listeners[type] = fn) };
  const button = { isConnected: true, closest: () => button, contains: other => other === button || other === icon },
    icon = { isConnected: true, closest: () => button, contains: other => other === icon },
    outside = { contains: () => false };
  dismissTooltipOnPress(root);
  listeners.click({ target: icon });
  assert.equal(suppressedAfterPress(button), true);
  listeners.pointerout({ target: icon, relatedTarget: outside });
  assert.equal(suppressedAfterPress(button), false);
});

test("pressed-tooltip suppression distinguishes identical controls on different rows", () => {
  const handlers = {},
    app = { id: "catalog" };
  const make = id => {
    const row = { dataset: { uuid: id } };
    const control = {
      isConnected: true,
      dataset: { action: "add", tooltip: "Add" },
      textContent: "+",
      closest: selector => (selector.includes("data-uuid") ? row : app),
      contains: other => other === control
    };
    return control;
  };
  const original = make("one"),
    copy = make("one"),
    other = make("two");
  dismissTooltipOnPress({ addEventListener: (type, fn) => (handlers[type] = fn) });
  handlers.click({ target: { closest: () => original } });
  original.isConnected = false;
  assert.equal(suppressedAfterPress(other), false, "another row does not inherit the hold");
  assert.equal(suppressedAfterPress(copy), true, "the redrawn same row retains it");
  handlers.pointerout({ target: copy, relatedTarget: null });
});

test("a partial redraw walks only the parts it replaced", () => {
  const inScope = { closest: () => ({}) },
    outside = { closest: () => null };
  const app = { parts: { main: inScope, skills: inScope, gear: inScope } };
  assert.deepEqual(renderedParts(app, { parts: ["skills"] }), [inScope]);
  assert.equal(renderedParts(app, { parts: ["skills"], isFirstRender: true }), null, "a first draw walks everything");
  assert.equal(renderedParts(app, { parts: ["main", "skills", "gear"] }), null, "so does a full redraw");
  assert.equal(renderedParts(app, {}), null);
  assert.equal(renderedParts({}, { parts: ["skills"] }), null, "a window without parts is walked whole");
  assert.equal(renderedParts({ parts: { a: outside, b: inScope } }, { parts: ["a"] }), null);
});

test("enhanceTooltips refreshes an already-enhanced control updated in place", () => {
  const attrs = new Map();
  const control = {
    tagName: "INPUT",
    type: "text",
    dataset: {},
    labels: [],
    matches: sel => sel.includes("input"),
    querySelector: () => null,
    querySelectorAll: () => [],
    closest: () => null,
    getAttribute: k => (attrs.has(k) ? attrs.get(k) : null),
    setAttribute: (k, v) => attrs.set(k, String(v)),
    hasAttribute: k => attrs.has(k),
    removeAttribute: k => attrs.delete(k)
  };
  const root = {
    dataset: { sc2Keyboard: "true", sc2TabsSynced: "1" },
    matches: () => false,
    closest: () => root,
    querySelector: () => null,
    querySelectorAll: sel => (sel.includes("input") ? [control] : [])
  };
  enhanceTooltips(root);
  assert.equal(control.dataset.sc2TipDone, "1");
  assert.equal(attrs.get("data-tooltip"), undefined);
  attrs.set("name", "system.shotsLoaded");
  enhanceTooltips(root);
  assert.equal(attrs.get("data-tooltip"), "Loaded ammo");
});

test("keyboard tab navigation syncs tab ARIA even when bound from a child root", () => {
  const makeTab = (tabName, active) => {
    const attrs = new Map([["role", "tab"]]);
    const classes = new Set(active ? ["active"] : []);
    return {
      id: "",
      dataset: { action: "tab", group: "primary", tab: tabName },
      classList: {
        contains: c => classes.has(c),
        add: c => classes.add(c),
        remove: c => classes.delete(c)
      },
      getAttribute: k => (attrs.has(k) ? attrs.get(k) : null),
      setAttribute: (k, v) => attrs.set(k, String(v)),
      closest: () => nav,
      click() {
        for (const t of tabs) t.classList.remove("active");
        this.classList.add("active");
      },
      focus() {}
    };
  };
  const tabs = [makeTab("one", true), makeTab("two", false)];
  const nav = {
    getAttribute: () => null,
    setAttribute: () => {},
    querySelectorAll: () => tabs
  };
  const listeners = {};
  const scope = {
    id: "sheet",
    dataset: {},
    contains: () => true,
    matches: () => false,
    querySelectorAll: sel => (sel === "nav.sheet-tabs" ? [nav] : []),
    addEventListener: (type, fn) => (listeners[type] = fn)
  };
  const child = {
    dataset: {},
    matches: () => false,
    closest: () => scope,
    querySelectorAll: () => []
  };
  enhanceActionAccessibility(child);
  assert.equal(tabs[0].getAttribute("aria-selected"), "true");
  assert.equal(tabs[1].getAttribute("aria-selected"), "false");
  listeners.keydown({
    key: "ArrowRight",
    target: { closest: () => tabs[0] },
    preventDefault() {},
    stopPropagation() {}
  });
  assert.equal(tabs[0].getAttribute("aria-selected"), "false");
  assert.equal(tabs[1].getAttribute("aria-selected"), "true");
  assert.equal(tabs[1].getAttribute("tabindex"), "0");
});
