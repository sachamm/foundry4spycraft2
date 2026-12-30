import test from "node:test";
import assert from "node:assert/strict";
import { enhanceSkillDialog } from "../module/apps/skill-dialog-ux.mjs";
import { bullRushAttackContent } from "../module/apps/bull-rush-attack.mjs";
import { bullRushAttackPlan, bullRushAttackSkillChecks } from "../module/rules/bull-rush-attack.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";

function makeElement(tag, doc, { name = "", type = "", value = "", textContent = "" } = {}) {
  const classes = new Set();
  const attrs = new Map();
  const listeners = new Map();
  const children = [];
  const el = {
    tagName: tag.toUpperCase(),
    name,
    type,
    value,
    checked: false,
    disabled: false,
    hidden: false,
    defaultSelected: false,
    defaultValue: value,
    dataset: {},
    textContent,
    ownerDocument: doc,
    parentElement: null,
    children,
    childNodes: children,
    get className() {
      return [...classes].join(" ");
    },
    set className(v) {
      classes.clear();
      for (const token of String(v ?? "")
        .split(/\s+/)
        .filter(Boolean))
        classes.add(token);
    },
    classList: {
      add(...tokens) {
        for (const t of tokens) classes.add(t);
      },
      remove(...tokens) {
        for (const t of tokens) classes.delete(t);
      },
      contains(t) {
        return classes.has(t);
      },
      toggle(t, force) {
        if (force === undefined) {
          if (classes.has(t)) {
            classes.delete(t);
            return false;
          }
          classes.add(t);
          return true;
        }
        if (force) classes.add(t);
        else classes.delete(t);
        return Boolean(force);
      }
    },
    get options() {
      return children.filter(c => c.tagName === "OPTION");
    },
    get selectedOptions() {
      const opt = this.options.find(o => o.value === this.value) ?? this.options[0];
      return opt ? [opt] : [];
    },
    get nextElementSibling() {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx >= 0 ? (this.parentElement.children[idx + 1] ?? null) : null;
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.get(k) ?? null;
    },
    hasAttribute(k) {
      return attrs.has(k);
    },
    addEventListener(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, []);
      listeners.get(ev).push(fn);
    },
    dispatchEvent(ev) {
      const event = typeof ev === "string" ? { type: ev, target: el } : ev;
      if (!event.target) event.target = el;
      for (const fn of listeners.get(event.type) ?? []) fn(event);
      return true;
    },
    remove() {
      if (this.parentElement) {
        const idx = this.parentElement.children.indexOf(this);
        if (idx >= 0) this.parentElement.children.splice(idx, 1);
        this.parentElement = null;
      }
    },
    append(...nodes) {
      for (const node of nodes) {
        if (!node || typeof node === "string") continue;
        node.remove?.();
        node.parentElement = el;
        children.push(node);
      }
    },
    prepend(...nodes) {
      for (const node of [...nodes].reverse()) {
        if (!node || typeof node === "string") continue;
        node.remove?.();
        node.parentElement = el;
        children.unshift(node);
      }
    },
    insertBefore(node, ref) {
      if (!node || typeof node === "string") return node;
      node.remove?.();
      node.parentElement = el;
      const idx = ref ? children.indexOf(ref) : -1;
      if (idx >= 0) children.splice(idx, 0, node);
      else children.push(node);
      return node;
    },
    after(...nodes) {
      if (!this.parentElement) return;
      const parent = this.parentElement;
      let idx = parent.children.indexOf(this);
      for (const node of nodes) {
        if (!node || typeof node === "string") continue;
        node.remove?.();
        node.parentElement = parent;
        parent.children.splice(++idx, 0, node);
      }
    },
    matches(selector) {
      return selector
        .split(",")
        .map(s => s.trim())
        .some(part => matchesSingle(el, part));
    },
    closest(selector) {
      for (let cur = el; cur; cur = cur.parentElement) {
        if (cur.matches(selector)) return cur;
      }
      return null;
    },
    querySelector(selector) {
      return el.querySelectorAll(selector)[0] ?? null;
    },
    querySelectorAll(selector) {
      const parts = selector.split(",").map(s => s.trim());
      const out = [];
      const walk = (node, directOnly) => {
        for (const child of node.children ?? []) {
          if (typeof child === "string" || child.nodeType === 3) continue;
          if (
            parts.some(part => {
              if (part.startsWith(":scope > ")) {
                return directOnly && matchesSingle(child, part.slice(":scope > ".length));
              }
              return matchesSingle(child, part);
            })
          )
            out.push(child);
          if (!directOnly) walk(child, false);
        }
      };
      if (parts.every(p => p.startsWith(":scope > "))) walk(el, true);
      else walk(el, false);
      return out;
    }
  };
  if (el.tagName === "DETAILS") el.open = false;
  return el;
}

function matchesSingle(el, sel) {
  if (!sel || !el?.tagName) return false;
  let rest = sel;
  const tagMatch = rest.match(/^([a-zA-Z0-9-]+)/);
  if (tagMatch) {
    if (el.tagName !== tagMatch[1].toUpperCase()) return false;
    rest = rest.slice(tagMatch[0].length);
  }
  while (rest.length) {
    if (rest.startsWith(".")) {
      const m = rest.match(/^\.([a-zA-Z0-9_-]+)/);
      if (!m || !el.classList.contains(m[1])) return false;
      rest = rest.slice(m[0].length);
    } else if (rest.startsWith("[")) {
      const m = rest.match(/^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]/);
      if (!m) return false;
      const [, attr, val] = m;
      if (attr === "name") {
        if (val !== undefined ? el.name !== val : !el.name) return false;
      } else if (attr.startsWith("data-")) {
        const key = attr.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        const actual = el.dataset?.[key] ?? el.getAttribute(attr);
        if (val !== undefined ? String(actual ?? "") !== val : actual === undefined || actual === null) return false;
      } else {
        const actual = el.getAttribute(attr);
        if (val !== undefined ? actual !== val : actual === null) return false;
      }
      rest = rest.slice(m[0].length);
    } else if (rest.startsWith(":checked")) {
      if (!el.checked) return false;
      rest = rest.slice(":checked".length);
    } else {
      return false;
    }
  }
  return true;
}

function buildSkillDialogFixture(checkIds, sectionsSpec) {
  const doc = {
    createElement(tag) {
      return makeElement(tag, doc);
    },
    createTextNode(text) {
      return { nodeType: 3, textContent: String(text), remove() {} };
    },
    getElementById() {
      return null;
    }
  };
  const form = doc.createElement("form");
  const root = doc.createElement("div");
  root.className = "spycraft2-roll-options";
  form.append(root);

  const checkLabel = doc.createElement("label");
  const check = doc.createElement("select");
  check.name = "check";
  for (const id of checkIds) {
    const opt = doc.createElement("option");
    opt.value = id;
    opt.textContent = id;
    check.append(opt);
  }
  check.value = checkIds[0];
  checkLabel.append(check);
  root.append(checkLabel);

  const methodLabel = doc.createElement("label");
  const method = doc.createElement("select");
  method.name = "method";
  for (const id of ["roll", "take10", "take20"]) {
    const opt = doc.createElement("option");
    opt.value = id;
    opt.textContent = id;
    method.append(opt);
  }
  method.value = "roll";
  methodLabel.append(method);
  root.append(methodLabel);

  const sections = new Map();
  for (const { fieldName, summaryText } of sectionsSpec) {
    const details = doc.createElement("details");
    const summary = doc.createElement("summary");
    summary.textContent = summaryText;
    const input = doc.createElement("input");
    input.name = fieldName;
    details.append(summary, input);
    root.append(details);
    sections.set(fieldName, details);
  }

  const dialog = { element: form };
  return { dialog, root, check, method, sections };
}

const OPPOSED_MANEUVER_CASES = [
  { fieldName: "tripAttackOpponentName", checks: ["trip", "counter-trip"] },
  { fieldName: "tripOpponentName", checks: ["resist-trip"] },
  { fieldName: "bullRushAttackOpponentName", checks: ["bull-rush"] },
  { fieldName: "bullRushOpponentName", checks: ["resist-bull-rush"] },
  { fieldName: "conveyanceBullRushName", checks: ["conveyance-bull-rush"] },
  { fieldName: "feintOpponentName", checks: ["feint", "resist-feint"] },
  { fieldName: "threatenOpponentName", checks: ["threaten", "resist-threaten"] },
  { fieldName: "tauntOpponentUuid", checks: ["taunt", "resist-taunt"] },
  { fieldName: "diversionOpponentUuid", checks: ["diversion", "resist-diversion"] },
  { fieldName: "tireOpponentUuid", checks: ["tire"] }
];

test("enhanceSkillDialog auto-opens every opposed maneuver fold when its check is chosen and preserves manual close (#906)", () => {
  const allChecks = ["general", "balance", ...OPPOSED_MANEUVER_CASES.flatMap(c => c.checks)];
  const sectionsSpec = [
    { fieldName: "balanceCircumstances", summaryText: "Balance circumstances" },
    ...OPPOSED_MANEUVER_CASES.map(c => ({ fieldName: c.fieldName, summaryText: c.fieldName }))
  ];
  const { dialog, check, method, sections } = buildSkillDialogFixture(allChecks, sectionsSpec);

  enhanceSkillDialog(null, dialog, [], { keepCheck: true });

  // Non-opposed section stays closed when chosen.
  check.value = "balance";
  check.dispatchEvent("change");
  assert.equal(sections.get("balanceCircumstances").hidden, false);
  assert.equal(sections.get("balanceCircumstances").open, false);

  for (const { fieldName, checks } of OPPOSED_MANEUVER_CASES) {
    const fold = sections.get(fieldName);
    for (const checkId of checks) {
      check.value = "general";
      check.dispatchEvent("change");
      assert.equal(fold.hidden, true, `${fieldName} hidden on general`);
      assert.equal(fold.dataset.pickOpened, "", `${fieldName} pickOpened reset when inactive`);

      // Selecting the opposed maneuver opens its fold automatically.
      check.value = checkId;
      check.dispatchEvent("change");
      assert.equal(fold.hidden, false, `${fieldName} visible for ${checkId}`);
      assert.equal(fold.open, true, `${fieldName} auto-opens for ${checkId}`);
      assert.equal(fold.dataset.pickOpened, "1", `${fieldName} marks pickOpened for ${checkId}`);

      // Manually closing the fold is preserved across subsequent updates on the same check.
      fold.open = false;
      method.value = "take10";
      method.dispatchEvent("change");
      assert.equal(fold.open, false, `${fieldName} stays closed after manual close on ${checkId}`);
      method.value = "roll";
      method.dispatchEvent("change");
      assert.equal(fold.open, false, `${fieldName} stays closed across repeated updates on ${checkId}`);
    }
  }
});

test("bullRushAttackContent pre-checks bullRushAttackOnFootConfirmed by default while keeping rules validation strict (#906)", () => {
  const priorFoundry = globalThis.foundry;
  const priorGame = globalThis.game;
  globalThis.foundry = { utils: { escapeHTML } };
  globalThis.game = { user: { isGM: true }, actors: [], combat: null };
  try {
    const html = bullRushAttackContent("athletics");
    const match = html.match(/<input\b[^>]*name="bullRushAttackOnFootConfirmed"[^>]*>/);
    assert.ok(match, "expected bullRushAttackOnFootConfirmed checkbox");
    assert.match(match[0], /\bchecked\b/, "bullRushAttackOnFootConfirmed should render pre-checked by default");
    assert.match(match[0], /data-sc2-required="check=bull-rush"/, "conditional required marker remains intact");
    assert.doesNotMatch(match[0], /\b(?:disabled|readonly)\b/, "checkbox remains editable so user can uncheck it");
  } finally {
    globalThis.foundry = priorFoundry;
    globalThis.game = priorGame;
  }

  // Rules validation must still strictly require bullRushAttackOnFootConfirmed === true.
  const attack = bullRushAttackSkillChecks("athletics", [])[0];
  const system = {
    size: "Medium",
    speed: 30,
    postureMovement: { standardMove: true, bullRush: true }
  };
  const baseInput = {
    bullRushAttackOpponentName: "Guard",
    bullRushAttackSizeDifference: 0,
    bullRushAttackDistanceFeet: 15,
    bullRushAttackCombat: { id: "c1", started: true, round: 1, turn: 0, ownTurnIndex: 0, combatantId: "self" }
  };
  assert.ok(
    bullRushAttackPlan(system, "athletics", attack, { ...baseInput, bullRushAttackOnFootConfirmed: false })
      .blockedReason,
    "explicit false must still block"
  );
  assert.ok(
    bullRushAttackPlan(system, "athletics", attack, baseInput).blockedReason,
    "omitted confirmation must still block"
  );
  assert.equal(
    bullRushAttackPlan(system, "athletics", attack, { ...baseInput, bullRushAttackOnFootConfirmed: true })
      .blockedReason,
    "",
    "explicit true succeeds"
  );
});
