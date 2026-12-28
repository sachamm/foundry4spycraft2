/**
 * Deterministic unit tests for W2.3:
 *  - Stale unseen target recovery (`tokenSeen()`, `role="status"` announcement, zero secret disclosure,
 *    intentional confirmation on `soleOpponent()`, focus on ambiguous target, live hook & pre-submit revalidation,
 *    and no silent Shift-click substitution).
 *  - Unified 9-action opposed picker (`Diversion`, `Feint`, `Trip`, `Bull Rush`, `Threaten`, `Taunt`, `Grapple`,
 *    `Tire`, `Disarm`) enforcing identical per-action eligibility in both picker and `soleOpposedOpponent()`,
 *    opponents-first sorting with allies folded, editable map prefill, and "Someone not on the map" fallback.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { escapeHTML } from "./lib/fake-foundry.mjs";

globalThis.foundry = { utils: { escapeHTML }, applications: { api: { DialogV2: {} } } };
globalThis.CONST = { GRID_DIAGONALS: { EQUIDISTANT: 0, EXACT: 1, ALTERNATING_1: 4 } };

let sightBlockedBetween = () => false;
globalThis.CONFIG = {
  Canvas: {
    polygonBackends: {
      sight: {
        testCollision: (a, b) => sightBlockedBetween(a, b)
      },
      move: {
        testCollision: () => false
      }
    }
  }
};

const { hasStaleUnseenTarget, measureInto, soleOpponent, staleTargetNoticeText, visibleTargetedTokens } =
  await import("../module/apps/map.mjs");
const { characterTargetContent, observedAttackTargetContent } = await import("../module/apps/character-target.mjs");
const { quickAttackHasTarget, quickAttackOptions, rememberChoices, choiceKey } =
  await import("../module/apps/remembered-choices.mjs");
const {
  OPPOSED_ACTIONS,
  applyOpposedOptionPrefill,
  evaluateOpposedEligibility,
  opposedPickerMarkup,
  opposedTargetChoices,
  refreshOpposedPicker,
  soleOpposedOpponent,
  wireOpposedPickers
} = await import("../module/apps/opposed-picker.mjs");
const { diversionContent } = await import("../module/apps/diversion.mjs");
const { feintContent, feintTargetInput } = await import("../module/apps/feint.mjs");
const { tripAttackContent, tripAttackTargetInput } = await import("../module/apps/trip-attack.mjs");
const { tripDefenseContent } = await import("../module/apps/trip.mjs");
const { bullRushAttackContent } = await import("../module/apps/bull-rush-attack.mjs");
const { bullRushDefenseContent } = await import("../module/apps/bull-rush.mjs");
const { tauntContent, tauntInput } = await import("../module/apps/taunt.mjs");

function makePiece(
  id,
  col,
  {
    row = 0,
    seen = true,
    hidden = false,
    disposition = -1,
    size = "Medium",
    cqbRange = 30,
    activeFeatNames = [],
    items = [],
    feintHistory = [],
    diversionHistory = [],
    statuses = [],
    flags = {},
    name = id
  } = {}
) {
  const actor = {
    id,
    uuid: `Actor.${id}`,
    name,
    type: id === "hero" || disposition === 1 ? "agent" : "npc",
    system: {
      size,
      cqbRange,
      activeFeatNames,
      feintHistory,
      diversionHistory,
      readiedRangedWeapons: items
        .filter(i => i.type === "weapon" && i.system?.equipped && Number(i.system?.range) > 0)
        .map(i => ({ id: i.id, name: i.name }))
    },
    items,
    flags,
    statuses: new Set(statuses),
    isOwner: id === "hero",
    testUserPermission: () => true
  };
  const document = {
    id: `t-${id}`,
    uuid: `Scene.s1.Token.t-${id}`,
    actorId: id,
    name,
    x: col * 100,
    y: row * 100,
    width: 1,
    height: 1,
    elevation: 0,
    disposition,
    hidden,
    actor
  };
  const object = { id: document.id, name, document, actor, visible: seen && !hidden, controlled: id === "hero" };
  document.object = object;
  actor.getActiveTokens = () => [object];
  return { actor, document, object };
}

function setupScene(pieces, { gm = false, tokenVision = true, combat = null, targets = [], messages = [] } = {}) {
  const scene = { id: "s1", uuid: "Scene.s1", tokenVision, grid: { distance: 5 }, tokens: pieces.map(p => p.document) };
  for (const p of pieces) p.document.parent = scene;
  const byUuid = new Map(pieces.map(p => [p.actor.uuid, p.actor]));
  globalThis.fromUuidSync = uuid => byUuid.get(uuid) ?? null;
  globalThis.canvas = {
    ready: true,
    scene,
    visibility: { tokenVision },
    grid: { size: 100, distance: 5, diagonals: 4 },
    tokens: { placeables: pieces.map(p => p.object) }
  };
  globalThis.game = {
    settings: { get: () => true },
    user: { isGM: gm, targets: new Set(targets.map(p => p.object)) },
    actors: pieces.map(p => p.actor),
    combat,
    combats: combat ? [combat] : [],
    messages
  };
}

test("mapped Trip and Grapple bind reciprocal participants and refuse stale posture or gear", async () => {
  const { maneuverFacts, maneuverPair, verifyManeuver } = await import("../module/apps/maneuver.mjs");
  const a = makePiece("hero", 0, { disposition: 1 }),
    b = makePiece("target", 1, { size: "Large" });
  setupScene([a, b]);
  const trip = maneuverFacts(a.actor, { tripAttackOpponentUuid: b.actor.uuid }, { id: "trip" });
  assert.equal(trip.patch.tripAttackAdjacent, true);
  assert.equal(trip.patch.tripAttackSizeDifference, -1);
  const grapple = maneuverFacts(a.actor, { grappleOpponentUuid: b.actor.uuid }, { id: "grapple" });
  assert.equal(grapple.patch.grappleSizeDifference, -1);
  const response = maneuverFacts(b.actor, { tripOpponentUuid: a.actor.uuid }, { id: "resist-trip" });
  const card = proof => ({
    uuid: proof.checkId,
    flags: {
      spycraft2: { actorUuid: proof.own.actorUuid, checkId: proof.checkId, maneuver: proof, effectiveTotal: 15 }
    }
  });
  const escape = maneuverFacts(b.actor, { grappleOpponentUuid: a.actor.uuid }, { id: "restraint-escape" });
  assert.deepEqual(escape.patch, {});
  assert.equal(maneuverPair(card(grapple.proof), card(escape.proof)).action, "grapple");
  assert.equal(maneuverPair(card(escape.proof), card(grapple.proof)).action, "grapple");
  assert.throws(() => maneuverPair(card(escape.proof), card(response.proof)));
  assert.equal(maneuverPair(card(trip.proof), card(response.proof)).rolls.length, 2);
  assert.throws(() => maneuverPair(card(grapple.proof), card(response.proof)));
  const { compareOpposed } = await import("../module/apps/opposed-checks.mjs");
  const { systemDialog } = await import("../module/apps/dialog-theme.mjs");
  const old = systemDialog.input;
  try {
    for (const index of [0, 1]) {
      game.messages = [card(trip.proof), card(response.proof)];
      systemDialog.input = async () => {
        game.messages[index].flags.spycraft2.effectiveTotal++;
        return { otherUuid: game.messages[1].uuid };
      };
      await assert.rejects(compareOpposed(game.messages[0]), /totals changed/);
    }
  } finally {
    systemDialog.input = old;
  }
  b.actor.items.push({ type: "weapon", system: { equipped: true, useHands: 2 } });
  assert.throws(() => verifyManeuver(grapple.proof));
  b.actor.items.pop();
  a.actor.statuses.add("prone");
  assert.throws(() => verifyManeuver(trip.proof));
  a.actor.statuses.clear();
  b.document.x = 400;
  assert.throws(() => verifyManeuver(grapple.proof));
});
function makeCombat(pieces, { id = "c1", round = 1, started = true } = {}) {
  const turns = pieces.map(p => ({
    actor: p.actor,
    token: p.document,
    name: p.document.name,
    hidden: p.document.hidden,
    defeated: false,
    isDefeated: false
  }));
  return {
    id,
    round,
    started,
    turns,
    get combatants() {
      return this.turns;
    }
  };
}

/** Minimal DOM mock for testing `measureInto()` and `wireOpposedPickers()` without a browser. */
function makeFakeNode(tag, { name = "", type = "", value = "", checked = false, className = "", dataset = {} } = {}) {
  const listeners = new Map();
  const attrs = new Map();
  const children = [];
  const node = {
    tagName: tag.toUpperCase(),
    name,
    type,
    value,
    checked,
    className,
    dataset: { ...dataset },
    hidden: false,
    isConnected: true,
    textContent: "",
    focused: false,
    children,
    get options() {
      return children.filter(c => c.tagName === "OPTION");
    },
    parentElement: null,
    ownerDocument: null,
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.get(k) ?? null;
    },
    addEventListener(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, []);
      listeners.get(ev).push(fn);
    },
    dispatchEvent(ev) {
      const list = listeners.get(ev.type) ?? [];
      for (const fn of list) fn(ev);
      return !ev.defaultPrevented;
    },
    append(...items) {
      for (const item of items) {
        if (typeof item === "string") continue;
        item.parentElement = node;
        children.push(item);
      }
    },
    prepend(...items) {
      for (const item of items.reverse()) {
        if (typeof item === "string") continue;
        item.parentElement = node;
        children.unshift(item);
      }
    },
    after(other) {
      other.parentElement = node.parentElement ?? node;
      (node.parentElement ?? node).children.push(other);
    },
    replaceChildren(...items) {
      children.length = 0;
      node.append(...items);
    },
    remove() {
      if (node.parentElement) {
        const idx = node.parentElement.children.indexOf(node);
        if (idx >= 0) node.parentElement.children.splice(idx, 1);
      }
      node.isConnected = false;
    },
    focus() {
      node.focused = true;
    },
    closest(sel) {
      if (sel === "form" && node.tagName === "FORM") return node;
      if (sel === "label" && node.tagName === "LABEL") return node;
      return node.parentElement?.closest?.(sel) ?? null;
    },
    querySelector(sel) {
      return node.querySelectorAll(sel)[0] ?? null;
    },
    querySelectorAll(sel) {
      const out = [];
      const match = el => {
        if (sel.startsWith(".")) return (el.className || "").split(/\s+/).includes(sel.slice(1));
        const nameMatch = sel.match(/^\[name="([^"]+)"\]$/);
        if (nameMatch) return el.name === nameMatch[1];
        if (sel === "[data-sc2-measured]") return Boolean(el.dataset?.sc2Measured);
        if (sel === "select") return el.tagName === "SELECT";
        return el.tagName === sel.toUpperCase();
      };
      const walk = el => {
        for (const c of el.children ?? []) {
          if (match(c)) out.push(c);
          walk(c);
        }
      };
      walk(node);
      return out;
    }
  };
  return node;
}

function makeFakeDocument() {
  const doc = {
    createElement(tag) {
      const el = makeFakeNode(tag);
      el.ownerDocument = doc;
      return el;
    }
  };
  return doc;
}

/* -------------------------------------------------------------------------- */
/*  W2.3(a): Stale Unseen Target Recovery & Shift-Click Safety                */
/* -------------------------------------------------------------------------- */

test("W2.3(a): stale unseen target recovery announces via role=status without leaking secrets", () => {
  sightBlockedBetween = () => false;
  const hero = makePiece("hero", 0, { disposition: 1, name: "Hero" });
  const guard = makePiece("guard", 2, { disposition: -1, name: "Guard" });
  const ghost = makePiece("ghost", 5, { disposition: -1, seen: false, name: "Secret Sniper" });
  const combat = makeCombat([hero, guard, ghost]);
  setupScene([hero, guard, ghost], { combat, targets: [ghost] });

  assert.equal(visibleTargetedTokens().length, 0);
  assert.equal(hasStaleUnseenTarget(), true);

  const attackHtml = observedAttackTargetContent(hero.actor);
  assert.match(attackHtml, /role="status"/);
  assert.ok(attackHtml.includes(escapeHTML(staleTargetNoticeText())));
  assert.doesNotMatch(attackHtml, /Secret Sniper/, "never discloses the unseen target's identity");
  assert.doesNotMatch(attackHtml, /selected/, "never preselects an unseen target");

  hero.actor.system.activeFeatNames = ["Cleave Mastery"];
  const cleaveHtml = characterTargetContent(hero.actor);
  assert.match(cleaveHtml, /role="status"/);
  assert.doesNotMatch(cleaveHtml, /Secret Sniper/);
});

test("W2.3(a): measureInto requires intentional confirmation for soleOpponent, focuses when ambiguous, and revalidates on hooks and submit", () => {
  sightBlockedBetween = () => false;
  const hooks = new Map();
  let seq = 1;
  globalThis.Hooks = {
    on(name, fn) {
      const id = seq++;
      if (!hooks.has(name)) hooks.set(name, new Map());
      hooks.get(name).set(id, fn);
      return id;
    },
    off(name, id) {
      hooks.get(name)?.delete(id);
    },
    callAll(name) {
      for (const fn of hooks.get(name)?.values() ?? []) fn();
    }
  };

  const hero = makePiece("hero", 0, { disposition: 1, name: "Hero" });
  const guard = makePiece("guard", 2, { disposition: -1, name: "Guard" });
  const ghost = makePiece("ghost", 5, { disposition: -1, seen: false, name: "Hidden Foe" });
  const combat = makeCombat([hero, guard, ghost]);
  setupScene([hero, guard, ghost], { combat, targets: [ghost] });

  const doc = makeFakeDocument();
  globalThis.document = doc;
  const form = doc.createElement("form");
  const holder = doc.createElement("div");
  holder.className = "spycraft2-roll-options";
  const select = doc.createElement("select");
  select.name = "targetActorUuid";
  const blankOpt = doc.createElement("option");
  blankOpt.value = "";
  blankOpt.textContent = "No target on the map";
  const guardOpt = doc.createElement("option");
  guardOpt.value = "Actor.guard";
  guardOpt.textContent = "Guard";
  select.append(blankOpt, guardOpt);
  select.value = "";
  holder.append(select);
  form.append(holder);

  const dialogListeners = new Map();
  const dialog = {
    element: form,
    addEventListener(ev, fn) {
      dialogListeners.set(ev, fn);
    }
  };

  measureInto(hero.actor)(null, dialog);

  // Stale unseen target announced via role="status"; soleOpponent offered as suggestion button, NOT auto-selected.
  const statusEl = form.querySelector(".sc2-target-status");
  assert.ok(statusEl);
  assert.equal(statusEl.getAttribute("role"), "status");
  assert.equal(statusEl.hidden, false);
  assert.equal(statusEl.textContent, staleTargetNoticeText());
  assert.doesNotMatch(statusEl.textContent, /Hidden Foe/);
  assert.equal(select.value, "", "never auto-selects soleOpponent silently");

  const confirmBtn = form.querySelector(".sc2-confirm-suggestion");
  assert.ok(confirmBtn, "soleOpponent is offered as an intentional confirmation button");
  assert.equal(confirmBtn.dataset.sc2SuggestTarget, "Actor.guard");

  // Intentional click confirms Guard.
  confirmBtn.dispatchEvent({ type: "click" });
  assert.equal(select.value, "Actor.guard");
  assert.equal(statusEl.hidden, true);

  // Now Guard leaves sight while dialog is open -> live sightRefresh hook clears selection & announces.
  guard.object.visible = false;
  globalThis.Hooks.callAll("sightRefresh");
  assert.equal(select.value, "", "clears selection when target leaves sight");
  assert.equal(statusEl.hidden, false);
  assert.equal(statusEl.textContent, staleTargetNoticeText());
  assert.equal(
    select.options.some(o => o.value === "Actor.guard"),
    false,
    "unseen option is detached"
  );

  // Guard returns to sight -> option is restored cleanly with selectedness cleared so it stays unselected.
  guardOpt.selected = true;
  guardOpt.defaultSelected = true;
  guard.object.visible = true;
  globalThis.Hooks.callAll("sightRefresh");
  assert.equal(
    select.options.some(o => o.value === "Actor.guard"),
    true,
    "restores option when visibility returns"
  );
  assert.equal(guardOpt.selected, false, "clears selectedness before re-appending");
  assert.equal(guardOpt.defaultSelected, false, "clears defaultSelected before re-appending");
  assert.equal(select.value, "", "recovered option remains unselected until chosen");

  // Ghost was unseen at dialog open; when Ghost enters sight, syncOptionVisibility adds it (unselected).
  ghost.object.visible = true;
  globalThis.Hooks.callAll("sightRefresh");
  assert.equal(
    select.options.some(o => o.value === "Actor.ghost"),
    true,
    "newly visible target absent at open is added on live refresh"
  );
  assert.equal(select.value, "", "newly added target stays unselected");
  ghost.object.visible = false;
  globalThis.Hooks.callAll("sightRefresh");

  // Revalidate immediately before submit blocks submission if a selected target just went unseen.
  select.value = "Actor.guard";
  guard.object.visible = false;
  let prevented = false;
  form.dispatchEvent({
    type: "submit",
    preventDefault() {
      prevented = true;
    },
    stopImmediatePropagation() {}
  });
  assert.equal(prevented, true, "pre-submit revalidation blocks attacking a newly unseen target");
  assert.equal(select.value, "");
  assert.equal(select.focused, true, "focuses Target control when ambiguous / no suggestion remains");

  // Cleanup removes all hook listeners on dialog close.
  dialogListeners.get("close")?.();
  for (const map of hooks.values()) assert.equal(map.size, 0);
  delete globalThis.Hooks;
});

test("W2.3(a): Shift-click never silently substitutes soleOpponent or a remembered target when map target is unseen", () => {
  sightBlockedBetween = () => false;
  const hero = makePiece("hero", 0, { disposition: 1, name: "Hero" });
  const guard = makePiece("guard", 2, { disposition: -1, name: "Guard" });
  const ghost = makePiece("ghost", 5, { disposition: -1, seen: false, name: "Ghost" });
  const combat = makeCombat([hero, guard, ghost]);
  const weapon = { id: "pistol", system: { range: 20 } };

  // Remember a prior attack against Guard.
  rememberChoices(choiceKey("attack", hero.actor, weapon.id), { targetActorUuid: "Actor.guard" });

  // Target Ghost (who has now left sight): Shift-click must NOT silently substitute Guard!
  setupScene([hero, guard, ghost], { combat, targets: [ghost] });
  assert.equal(soleOpponent(hero.actor, combat), "Actor.guard");
  assert.equal(quickAttackHasTarget(hero.actor), false);
  const opts = quickAttackOptions(hero.actor, weapon);
  assert.equal(opts.quickEntered.targetActorUuid, undefined, "remembered target is stripped on stale unseen target");
  assert.equal(opts.askContext, true, "quickAttackOptions forces dialog open when target is missing or unseen");
});

/* -------------------------------------------------------------------------- */
/*  W2.3(b): All 9 Opposed Actions Eligibility (Picker + soleOpponent)        */
/* -------------------------------------------------------------------------- */

test("W2.3(b): Diversion enforces mutual LoS and one successful Diversion per target per round", () => {
  const hero = makePiece("hero", 0, { disposition: 1, name: "Hero" });
  const openFoe = makePiece("open", 3, { disposition: -1, name: "Open Foe" });
  const walledFoe = makePiece("walled", 2, { disposition: -1, name: "Walled Foe" });
  const blindFoe = makePiece("blind", 1, { disposition: -1, statuses: ["blinded"], name: "Blinded Foe" });
  const combat = makeCombat([hero, openFoe, walledFoe, blindFoe]);

  // Wall blocks sight to column 2 (x = 250).
  sightBlockedBetween = (a, b) => Math.round(a.x) === 250 || Math.round(b.x) === 250;
  setupScene([hero, openFoe, walledFoe, blindFoe], { combat });

  const choices = opposedTargetChoices(hero.actor, "diversion", { combat });
  assert.deepEqual(
    choices.allEligible.map(e => e.uuid),
    ["Actor.open"]
  );
  assert.equal(soleOpposedOpponent(hero.actor, "diversion", { combat }), "Actor.open");

  // Once Open Foe has already been successfully Diverted this round, both picker & soleOpponent exclude it.
  game.messages = [
    {
      flags: {
        spycraft2: {
          diversion: { role: "attacker", opponentUuid: "Actor.open", combat: { id: "c1", round: 1 } },
          diversionOutcome: { attackerWon: true }
        }
      }
    }
  ];
  assert.equal(opposedTargetChoices(hero.actor, "diversion", { combat }).allEligible.length, 0);
  assert.equal(soleOpposedOpponent(hero.actor, "diversion", { combat }), null);
  sightBlockedBetween = () => false;
});

test("W2.3(b): Feint enforces adjacency and one successful Feint per target per round", () => {
  sightBlockedBetween = () => false;
  const hero = makePiece("hero", 0, { disposition: 1, name: "Hero" });
  const nearFoe = makePiece("near", 1, { disposition: -1, name: "Near Foe" });
  const farFoe = makePiece("far", 3, { disposition: -1, name: "Far Foe" });
  const alreadyFeinted = makePiece("done", 1, {
    row: 1,
    disposition: -1,
    name: "Feinted Foe",
    feintHistory: [{ version: 1, sourceMessage: "m1", combatId: "c1", round: 1 }]
  });
  const combat = makeCombat([hero, nearFoe, farFoe, alreadyFeinted]);
  setupScene([hero, nearFoe, farFoe, alreadyFeinted], { combat });

  const choices = opposedTargetChoices(hero.actor, "feint", { combat });
  assert.deepEqual(
    choices.allEligible.map(e => e.uuid),
    ["Actor.near"]
  );
  assert.equal(soleOpposedOpponent(hero.actor, "feint", { combat }), "Actor.near");
});

test("W2.3(b): Trip, Grapple, and Bull Rush enforce Size limits (and adjacency for Trip/Grapple)", () => {
  sightBlockedBetween = () => false;
  const hero = makePiece("hero", 0, { disposition: 1, size: "Medium", name: "Hero" });
  const largeAdj = makePiece("large", 1, { disposition: -1, size: "Large", name: "Large Guard" });
  const hugeAdj = makePiece("huge", 1, { row: 1, disposition: -1, size: "Huge", name: "Huge Mech" });
  const medFar = makePiece("far", 4, { disposition: -1, size: "Medium", name: "Far Guard" });
  const combat = makeCombat([hero, largeAdj, hugeAdj, medFar]);
  setupScene([hero, largeAdj, hugeAdj, medFar], { combat });

  // Trip & Grapple: adjacent AND at most 1 Size larger -> only Large Guard.
  for (const action of ["trip", "grapple"]) {
    const c = opposedTargetChoices(hero.actor, action, { combat });
    assert.deepEqual(
      c.allEligible.map(e => e.uuid),
      ["Actor.large"],
      `${action} enforces adjacency and <= 1 Size larger`
    );
    assert.equal(soleOpposedOpponent(hero.actor, action, { combat }), "Actor.large");
  }

  // Grapple restraint-escape omits the opening Size limit so a Small character can pick a Large grappler.
  const escapeEval = evaluateOpposedEligibility(hero.actor, hugeAdj.actor, "grapple", {
    combat,
    checkId: "restraint-escape"
  });
  assert.equal(escapeEval.eligible, true, "restraint-escape allows escaping a grappler > 1 Size larger");

  // Bull Rush: does not require adjacency, but still excludes Huge (> 1 Size larger).
  const br = opposedTargetChoices(hero.actor, "bull-rush", { combat });
  assert.deepEqual(
    br.allEligible.map(e => e.uuid),
    ["Actor.large", "Actor.far"]
  );
  assert.equal(soleOpposedOpponent(hero.actor, "bull-rush", { combat }), "Actor.large");

  // Tire: adjacency only (no Size limit) -> both Large Guard and Huge Mech qualify.
  const tire = opposedTargetChoices(hero.actor, "tire", { combat });
  assert.deepEqual(tire.allEligible.map(e => e.uuid).sort(), ["Actor.huge", "Actor.large"]);
  assert.equal(soleOpposedOpponent(hero.actor, "tire", { combat }), null, "ambiguous with 2 adjacent foes");
});

test("W2.3(b): Taunt enforces CQB Range; Threaten enforces CQB Range and production damageAppliedBy/damageApplied prior damage unless waived", () => {
  sightBlockedBetween = () => false;
  const hero = makePiece("hero", 0, { disposition: 1, cqbRange: 20, name: "Hero" });
  const injured = makePiece("injured", 3, { disposition: -1, name: "Injured Guard" });
  const legacyInjured = makePiece("legacy", 2, { row: 1, disposition: -1, name: "Legacy Guard" });
  const uninjured = makePiece("fresh", 2, { disposition: -1, name: "Fresh Guard" });
  const farInjured = makePiece("far", 6, { disposition: -1, name: "Far Guard" });
  const combat = makeCombat([hero, injured, legacyInjured, uninjured, farInjured]);
  const messages = [
    {
      flags: {
        spycraft2: {
          actorUuid: "Actor.hero",
          damageAppliedBy: {
            e1: {
              targetUuid: "Actor.injured",
              damage: 6,
              kind: "lethal",
              summary: "6 lethal damage applied to Injured Guard",
              report: ["Injured Guard: vitality 15 → 9"]
            },
            e2: { targetUuid: "Actor.far", damage: 10, kind: "lethal" },
            e3: {
              targetUuid: "Actor.fresh",
              damage: 6,
              kind: "lethal",
              summary: "6 lethal damage stopped by DR, and no subdual got through, for Fresh Guard"
            }
          }
        }
      }
    },
    {
      flags: {
        spycraft2: {
          actorUuid: "Actor.hero",
          damageApplied: [{ targetUuid: "Actor.legacy", damage: 1, kind: "lethal", report: ["Wounds –1, now 9."] }]
        }
      }
    }
  ];
  setupScene([hero, injured, legacyInjured, uninjured, farInjured], { combat, messages });

  // Taunt: within 20 ft. CQB Range -> Fresh Guard (10 ft.), Legacy Guard (10 ft.), Injured Guard (15 ft.).
  const taunt = opposedTargetChoices(hero.actor, "taunt", { combat });
  assert.deepEqual(
    taunt.allEligible.map(e => e.uuid),
    ["Actor.fresh", "Actor.legacy", "Actor.injured"]
  );

  // Threaten without waiver: Injured Guard (damageAppliedBy) & Legacy Guard (legacy damageApplied), excluding Fresh & Far.
  const threaten = opposedTargetChoices(hero.actor, "threaten", { combat });
  assert.deepEqual(
    threaten.allEligible.map(e => e.uuid),
    ["Actor.legacy", "Actor.injured"]
  );
  assert.equal(soleOpposedOpponent(hero.actor, "threaten", { combat }), "Actor.legacy");

  // Threaten with Spirit Moves One Warning waiver: Fresh Guard also qualifies.
  hero.actor.system.activeFeatNames = ["Spirit Moves"];
  const oneWarn = opposedTargetChoices(hero.actor, "threaten", { combat, oneWarning: true });
  assert.ok(oneWarn.allEligible.some(e => e.uuid === "Actor.fresh"));

  // Threaten with Glint of Madness waiver: Fresh Guard also qualifies without One Warning.
  hero.actor.system.activeFeatNames = ["Glint of Madness"];
  const waived = opposedTargetChoices(hero.actor, "threaten", { combat });
  assert.deepEqual(
    waived.allEligible.map(e => e.uuid),
    ["Actor.fresh", "Actor.legacy", "Actor.injured"]
  );
});

test("W2.3(b): Disarm enforces LoS, armed target, and Reach (melee/unarmed) vs CQB Range (ranged)", () => {
  const armedItem = [{ id: "w1", type: "weapon", name: "Pistol", system: { equipped: true, proficiency: "handgun" } }];
  const unarmedOnly = [
    { id: "u1", type: "weapon", name: "Unarmed", system: { equipped: true, proficiency: "unarmed" } }
  ];
  const hero = makePiece("hero", 0, { disposition: 1, cqbRange: 25, name: "Hero" });
  const armedNear = makePiece("near", 1, { disposition: -1, items: armedItem, name: "Armed Near" });
  const unarmedNear = makePiece("unarmed", 1, { row: 1, disposition: -1, items: unarmedOnly, name: "Unarmed Near" });
  const armedMid = makePiece("mid", 3, { disposition: -1, items: armedItem, name: "Armed Mid" });
  const armedWalled = makePiece("walled", 1, { row: -1, disposition: -1, items: armedItem, name: "Armed Walled" });
  const armedFar = makePiece("far", 7, { disposition: -1, items: armedItem, name: "Armed Far" });
  const combat = makeCombat([hero, armedNear, unarmedNear, armedMid, armedWalled, armedFar]);

  // Wall blocks sight to row -1 (y = -50).
  sightBlockedBetween = (_a, b) => Math.round(b.y) === -50;
  setupScene([hero, armedNear, unarmedNear, armedMid, armedWalled, armedFar], { combat });

  // Melee/unarmed Disarm (Reach 5 ft.): only Armed Near (Unarmed Near is unarmed, Armed Walled has no LoS, Mid is 15 ft.).
  const meleeChoices = opposedTargetChoices(hero.actor, "disarm", { combat, ranged: false, reachFeet: 5 });
  assert.deepEqual(
    meleeChoices.allEligible.map(e => e.uuid),
    ["Actor.near"]
  );
  assert.equal(soleOpposedOpponent(hero.actor, "disarm", { combat, ranged: false, reachFeet: 5 }), "Actor.near");

  // Ranged Disarm (CQB Range 25 ft.): Armed Near (5 ft.) and Armed Mid (15 ft.), excluding Unarmed, Walled, and Far (35 ft.).
  const rangedChoices = opposedTargetChoices(hero.actor, "disarm", { combat, ranged: true });
  assert.deepEqual(
    rangedChoices.allEligible.map(e => e.uuid),
    ["Actor.near", "Actor.mid"]
  );
  // When collision backend is unavailable, los stays null (unknown) rather than auto-confirming sight.
  const savedSight = globalThis.CONFIG.Canvas.polygonBackends.sight;
  globalThis.CONFIG.Canvas.polygonBackends.sight = null;
  const unknownLos = evaluateOpposedEligibility(hero.actor, armedNear.actor, "disarm", {
    combat,
    ranged: false,
    reachFeet: 5
  });
  assert.equal(unknownLos.map.los, null, "unavailable collision backend keeps map.los null");
  assert.equal(unknownLos.map.inRange, true);
  globalThis.CONFIG.Canvas.polygonBackends.sight = savedSight;
  sightBlockedBetween = () => false;
});

/* -------------------------------------------------------------------------- */
/*  Opponents-First Sorting, Allies Folded, Map Prefill & Off-Map Fallback    */
/* -------------------------------------------------------------------------- */

test("W2.3(b): opponents are listed first, allies are folded in closed details, and Someone not on the map is the sole text entry", () => {
  sightBlockedBetween = () => false;
  const hero = makePiece("hero", 0, { disposition: 1, size: "Medium", name: "Hero" });
  const ally = makePiece("ally", 1, { disposition: 1, size: "Medium", name: "Ally" });
  const foeClose = makePiece("close", 1, { row: 1, disposition: -1, size: "Large", name: "Close Guard" });
  const foeFar = makePiece("far", 3, { disposition: -1, size: "Small", name: "Far Guard" });
  const combat = makeCombat([hero, ally, foeClose, foeFar]);
  setupScene([hero, ally, foeClose, foeFar], { combat });

  const html = opposedPickerMarkup({
    actor: hero.actor,
    action: "bull-rush",
    selectName: "bullRushAttackOpponentUuid",
    nameField: "bullRushAttackOpponentName"
  });
  const selectHtml = html.slice(html.indexOf("<select"), html.indexOf("</select>"));
  const closePos = selectHtml.indexOf('<option value="Actor.close">');
  const farPos = selectHtml.indexOf('<option value="Actor.far">');
  assert.ok(closePos > 0 && farPos > closePos, "opponents sorted nearest first");
  assert.equal(selectHtml.includes("Actor.ally"), false, "allies are not expanded in the main select");
  assert.match(html, /<details class="sc2-opposed-allies"><summary>Allies \(1\)<\/summary>/, "allies folded closed");
  assert.match(html, /data-sc2-ally-uuid="Actor\.ally"/);
  assert.match(html, /<option value="">Someone not on the map<\/option>/);
  assert.match(html, /name="bullRushAttackOpponentName"/);

  // Off-map Taunt text entry produces a usable off-map opponent.
  assert.deepEqual(tauntInput({ tauntOpponentUuid: "", tauntOpponentName: "Henchman" }, hero.actor), {
    tauntOpponentUuid: "off-map",
    tauntOpponentName: "Henchman"
  });
  assert.deepEqual(tauntInput({ tauntOpponentUuid: "", tauntOpponentName: "" }, hero.actor), {});

  // Feint & Trip accept visible NPCs without Observer sheet permission and keep their token name.
  foeClose.actor.testUserPermission = () => false;
  foeClose.actor.name = "Guard (sheet)";
  foeClose.document.name = "Close Guard";
  foeClose.object.name = "Close Guard";
  assert.deepEqual(feintTargetInput({ feintOpponentUuid: "Actor.close" }, hero.actor), {
    feintOpponentUuid: "Actor.close",
    feintOpponentName: "Close Guard"
  });
  assert.deepEqual(
    tripAttackTargetInput({ tripAttackOpponentUuid: "Actor.close" }, hero.actor, {
      key: "acrobatics",
      check: { id: "trip" }
    }),
    {
      tripAttackOpponentUuid: "Actor.close",
      tripAttackOpponentName: "Close Guard",
      tripAttackOpponentSize: "Large"
    }
  );

  // All 9 opposed actions are defined in OPPOSED_ACTIONS and wired in their dialogs.
  assert.equal(OPPOSED_ACTIONS.length, 9);
  for (const snippet of [
    diversionContent("bluff", hero.actor),
    feintContent("sleightOfHand", hero.actor),
    tripAttackContent("acrobatics", hero.actor),
    tripDefenseContent("acrobatics", hero.actor),
    bullRushAttackContent("athletics", hero.actor),
    bullRushDefenseContent("athletics", hero.actor),
    tauntContent("manipulate", hero.actor)
  ]) {
    assert.match(snippet, /data-sc2-opposed-picker=/);
    assert.match(snippet, /Someone not on the map/);
  }
});

test("W2.3(b): wireOpposedPickers supports folded ally selection, live visibility revalidation, and pre-submit blocking", () => {
  sightBlockedBetween = () => false;
  const hooks = new Map();
  let seq = 1;
  globalThis.Hooks = {
    on(name, fn) {
      const id = seq++;
      if (!hooks.has(name)) hooks.set(name, new Map());
      hooks.get(name).set(id, fn);
      return id;
    },
    off(name, id) {
      hooks.get(name)?.delete(id);
    },
    callAll(name) {
      for (const fn of hooks.get(name)?.values() ?? []) fn();
    }
  };
  const hero = makePiece("hero", 0, { disposition: 1, name: "Hero" });
  const ally = makePiece("ally", 1, { disposition: 1, name: "Ally" });
  const foe = makePiece("foe", 1, { row: 1, disposition: -1, name: "Guard" });
  const combat = makeCombat([hero, ally, foe]);
  setupScene([hero, ally, foe], { combat });

  const doc = makeFakeDocument();
  globalThis.document = doc;
  const form = doc.createElement("form");
  const wrapper = doc.createElement("div");
  wrapper.className = "sc2-opposed-picker";
  wrapper.dataset.sc2OpposedPicker = "feint";
  wrapper.dataset.sc2OpposedRole = "attacker";
  wrapper.dataset.sc2MapPrefill = JSON.stringify({});
  const select = doc.createElement("select");
  select.name = "feintOpponentUuid";
  const blankOpt = doc.createElement("option");
  blankOpt.value = "";
  blankOpt.textContent = "Someone not on the map";
  const foeOpt = doc.createElement("option");
  foeOpt.value = "Actor.foe";
  foeOpt.textContent = "Guard";
  select.append(blankOpt, foeOpt);
  select.value = "Actor.foe";
  const statusEl = doc.createElement("p");
  statusEl.className = "sc2-target-status";
  statusEl.hidden = true;
  const alliesFold = doc.createElement("details");
  alliesFold.className = "sc2-opposed-allies";
  const allyBtn = doc.createElement("button");
  allyBtn.className = "sc2-pick-ally";
  allyBtn.dataset.sc2AllyUuid = "Actor.ally";
  allyBtn.dataset.sc2AllyLabel = "Ally";
  alliesFold.append(allyBtn);
  wrapper.append(select, alliesFold, statusEl);
  form.append(wrapper);

  const dialogListeners = new Map();
  const dialog = {
    element: form,
    addEventListener(ev, fn) {
      dialogListeners.set(ev, fn);
    }
  };
  wireOpposedPickers(form, { actor: hero.actor, dialog });

  // Clicking a folded ally button adds and selects that ally.
  allyBtn.dispatchEvent({ type: "click" });
  assert.equal(select.value, "Actor.ally");

  // Select Guard, then Guard and Ally leave sight -> live hook clears selection, removes unseen ally fold, & announces.
  select.value = "Actor.foe";
  foe.object.visible = false;
  ally.object.visible = false;
  globalThis.Hooks.callAll("sightRefresh");
  assert.equal(select.value, "");
  assert.equal(statusEl.hidden, false);
  assert.equal(statusEl.textContent, staleTargetNoticeText());
  assert.equal(wrapper.querySelector(".sc2-opposed-allies"), null, "unseen allies are removed from folded disclosure");

  // Re-selecting Guard while visible, then losing sight before submit is blocked by pre-submit revalidation.
  foe.object.visible = true;
  globalThis.Hooks.callAll("sightRefresh");
  select.value = "Actor.foe";
  foe.object.visible = false;
  let prevented = false;
  form.dispatchEvent({
    type: "submit",
    preventDefault() {
      prevented = true;
    },
    stopImmediatePropagation() {}
  });
  assert.equal(prevented, true);
  assert.equal(select.value, "");

  // Refresh also updates Disarm options when switching from melee to ranged.
  foe.object.visible = true;
  wrapper.dataset.sc2OpposedPicker = "disarm";
  refreshOpposedPicker(wrapper, hero.actor, { eligibilityOptions: { ranged: true } });

  dialogListeners.get("close")?.();
  for (const map of hooks.values()) assert.equal(map.size, 0);

  // GM GC-override <optgroup> target becoming eligible on live refresh rebuilds out of the optgroup into top-level opps.
  const farFoe = makePiece("far", 3, { disposition: -1, name: "Far Guard" });
  setupScene([hero, farFoe], { gm: true, combat: makeCombat([hero, farFoe]) });
  const gmForm = doc.createElement("form");
  const gmWrap = doc.createElement("div");
  gmWrap.className = "sc2-opposed-picker";
  gmWrap.dataset.sc2OpposedPicker = "feint";
  gmWrap.dataset.sc2OpposedRole = "attacker";
  const gmSelect = doc.createElement("select");
  gmSelect.name = "feintOpponentUuid";
  const gmBlank = doc.createElement("option");
  gmBlank.value = "";
  const gmGroup = doc.createElement("optgroup");
  const gmFarOpt = doc.createElement("option");
  gmFarOpt.value = "Actor.far";
  gmFarOpt.textContent = "Far Guard";
  gmGroup.append(gmFarOpt);
  gmSelect.append(gmBlank, gmGroup);
  gmWrap.append(gmSelect);
  gmForm.append(gmWrap);
  wireOpposedPickers(gmForm, { actor: hero.actor, dialog });
  assert.deepEqual(JSON.parse(gmWrap.dataset.sc2OptionSig), { opps: [], ally: "", gm: ["Actor.far"] });
  // Move Far Guard adjacent -> now eligible -> refresh moves it from optgroup into top-level options.
  farFoe.document.x = 100;
  refreshOpposedPicker(gmWrap, hero.actor);
  assert.deepEqual(JSON.parse(gmWrap.dataset.sc2OptionSig), { opps: ["Actor.far"], ally: "", gm: [] });
  assert.equal(
    gmSelect.children.some(c => c.tagName === "OPTGROUP"),
    false,
    "GC override optgroup removed once target is eligible"
  );
  assert.equal(
    gmSelect.children.some(c => c.tagName === "OPTION" && c.value === "Actor.far"),
    true,
    "newly eligible target promoted to top-level option"
  );

  dialogListeners.get("close")?.();
  for (const map of hooks.values()) assert.equal(map.size, 0);
  delete globalThis.Hooks;
});

test("W2.3(b): map prefill populates editable size difference, distance, adjacency, and name from selected target", () => {
  sightBlockedBetween = () => false;
  const hero = makePiece("hero", 0, { disposition: 1, size: "Medium", name: "Hero" });
  const largeAdj = makePiece("large", 1, { disposition: -1, size: "Large", name: "Large Guard" });
  setupScene([hero, largeAdj], { combat: makeCombat([hero, largeAdj]) });

  const evalRes = evaluateOpposedEligibility(hero.actor, largeAdj.actor, "trip");
  assert.equal(evalRes.eligible, true);
  assert.equal(evalRes.map.sizeDifference, -1);
  assert.equal(evalRes.map.distanceFeet, 5);
  assert.equal(evalRes.map.adjacent, true);

  const doc = makeFakeDocument();
  const form = doc.createElement("form");
  const wrapper = doc.createElement("div");
  wrapper.className = "sc2-opposed-picker";
  wrapper.dataset.sc2MapPrefill = JSON.stringify({
    "Actor.large": { name: "Large Guard", sizeDiff: -1, distance: 5, adjacent: true }
  });
  const select = doc.createElement("select");
  select.name = "tripAttackOpponentUuid";
  select.value = "Actor.large";
  const nameInput = doc.createElement("input");
  nameInput.name = "tripAttackOpponentName";
  const sizeInput = doc.createElement("input");
  sizeInput.name = "tripAttackSizeDifference";
  sizeInput.value = "0";
  const adjInput = doc.createElement("input");
  adjInput.name = "tripAttackAdjacent";
  adjInput.type = "checkbox";
  const distInput = doc.createElement("input");
  distInput.name = "bullRushAttackDistanceFeet";
  wrapper.append(select, nameInput);
  form.append(wrapper, sizeInput, adjInput, distInput);

  applyOpposedOptionPrefill(wrapper, select, {
    nameField: "tripAttackOpponentName",
    sizeDiffField: "tripAttackSizeDifference",
    adjacentField: "tripAttackAdjacent",
    distanceField: "bullRushAttackDistanceFeet"
  });
  assert.equal(nameInput.value, "Large Guard");
  assert.equal(sizeInput.value, "-1");
  assert.equal(adjInput.checked, true);
  assert.equal(distInput.value, "5");

  // Manual edits remain editable and are not clobbered by refresh or pre-submit revalidation, while untouched
  // measurements (such as distance when the selected token moves) update live on refresh.
  wrapper.dataset.sc2OpposedPicker = "bull-rush";
  wrapper.dataset.sc2OpposedRole = "attacker";
  select.name = "bullRushAttackOpponentUuid";
  distInput.name = "bullRushAttackDistanceFeet";
  sizeInput.name = "bullRushAttackSizeDifference";
  sizeInput.value = "0";
  sizeInput.dispatchEvent({ type: "input", isTrusted: true });
  adjInput.checked = false;
  adjInput.dispatchEvent({ type: "change", isTrusted: true });
  largeAdj.document.x = 400; // moves from 5 ft. to 20 ft.
  refreshOpposedPicker(wrapper, hero.actor);
  assert.equal(sizeInput.value, "0", "manual size edit of 0 is preserved on refresh");
  assert.equal(adjInput.checked, false, "manual unchecked adjacent box is preserved on refresh");
  assert.equal(distInput.value, "20", "untouched distance refreshes when the selected token moves");

  // Switching to off-map ("") resets untouched map-derived fields (distance, name, etc.) to neutral defaults.
  select.value = "";
  applyOpposedOptionPrefill(wrapper, select, {
    nameField: "tripAttackOpponentName",
    sizeDiffField: "bullRushAttackSizeDifference",
    adjacentField: "tripAttackAdjacent",
    distanceField: "bullRushAttackDistanceFeet"
  });
  assert.equal(distInput.value, "", "untouched distance clears when switching to off-map");
  assert.equal(nameInput.value, "", "prefilled name clears when switching to off-map");

  // Multi-check skill dialog: ordinary check ("") ignores inactive opposed pickers on submit; switching to an
  // opposed check prefills its auto-selected target; preserveRestored keeps restored off-map draft text intact.
  const multiForm = doc.createElement("form");
  const checkSel = doc.createElement("select");
  checkSel.name = "check";
  checkSel.value = "";
  const brWrap = doc.createElement("div");
  brWrap.className = "sc2-opposed-picker";
  brWrap.dataset.sc2OpposedPicker = "bull-rush";
  brWrap.dataset.sc2OpposedRole = "attacker";
  brWrap.dataset.sc2MapPrefill = JSON.stringify({
    "Actor.large": { name: "Large Guard", sizeDiff: -1, distance: 20, adjacent: false }
  });
  const brSel = doc.createElement("select");
  brSel.name = "bullRushAttackOpponentUuid";
  const brBlank = doc.createElement("option");
  brBlank.value = "";
  const brOpt = doc.createElement("option");
  brOpt.value = "Actor.large";
  brSel.append(brBlank, brOpt);
  brSel.value = "Actor.large";
  const brDist = doc.createElement("input");
  brDist.name = "bullRushAttackDistanceFeet";
  brWrap.append(brSel);
  multiForm.append(checkSel, brWrap, brDist);
  wireOpposedPickers(multiForm, { actor: hero.actor });
  assert.equal(brDist.value, "", "inactive opposed picker does not prefill during ordinary check");
  largeAdj.object.visible = false;
  let blockedOrdinary = false;
  multiForm.dispatchEvent({
    type: "submit",
    preventDefault() {
      blockedOrdinary = true;
    },
    stopImmediatePropagation() {}
  });
  assert.equal(blockedOrdinary, false, "ordinary check with check='' is not blocked by inactive opposed picker");
  largeAdj.object.visible = true;
  checkSel.value = "bull-rush";
  checkSel.dispatchEvent({ type: "change" });
  assert.equal(brDist.value, "20", "switching check to bull-rush prefills auto-selected target distance");

  const draftForm = doc.createElement("form");
  const draftWrap = doc.createElement("div");
  draftWrap.className = "sc2-opposed-picker";
  draftWrap.dataset.sc2OpposedPicker = "bull-rush";
  draftWrap.dataset.sc2OpposedRole = "attacker";
  draftWrap.dataset.sc2MapPrefill = JSON.stringify({
    "Actor.large": { name: "Large Guard", sizeDiff: -1, distance: 20, adjacent: false }
  });
  const draftSel = doc.createElement("select");
  draftSel.name = "bullRushAttackOpponentUuid";
  draftSel.value = "";
  const draftName = doc.createElement("input");
  draftName.name = "bullRushAttackOpponentName";
  draftName.value = "Off-map foe";
  draftWrap.append(draftSel, draftName);
  draftForm.append(draftWrap);
  wireOpposedPickers(draftForm, { actor: hero.actor, preserveRestored: true });
  refreshOpposedPicker(draftWrap, hero.actor);
  assert.equal(draftName.value, "Off-map foe", "preserveRestored keeps restored off-map draft name intact");

  // Wire picker also handles suggestion confirmation button.
  const suggestBtn = doc.createElement("button");
  suggestBtn.className = "sc2-confirm-suggestion";
  suggestBtn.dataset.sc2SuggestTarget = "Actor.large";
  const emptyOpt = doc.createElement("option");
  emptyOpt.value = "";
  const largeOpt = doc.createElement("option");
  largeOpt.value = "Actor.large";
  select.replaceChildren(emptyOpt, largeOpt);
  select.value = "";
  wrapper.append(suggestBtn);
  wireOpposedPickers(form);
  suggestBtn.dispatchEvent({ type: "click" });
  assert.equal(select.value, "Actor.large");
});
