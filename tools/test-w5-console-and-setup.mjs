/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import test from "node:test";
import assert from "node:assert/strict";
import { installFoundry } from "./lib/fake-foundry.mjs";
import {
  blockingUIVisible,
  gcDiceAttendanceProposal,
  gcDiceStatus,
  hasPendingGCDiceOffer,
  offerSessionGCDiceSetup,
  resetGCDiceOfferState,
  setUpGCDice
} from "../module/services/gc-dice.mjs";
import { clearPinnedTurnBar, pinConsoleTurnBar, revealActingRow } from "../module/apps/gc/console-view.mjs";
import { hoverCombatant, openCombatant } from "../module/apps/gc/console-turn.mjs";

test("W5.2 gcDiceAttendanceProposal separates mission roster from connected PCs, flags discrepancies, and never fabricates 1/1", () => {
  const a1 = { id: "a1", name: "Priya", type: "agent", isToken: false, hasPlayerOwner: true, system: {} };
  const a2 = { id: "a2", name: "Skylark", type: "agent", isToken: false, hasPlayerOwner: true, system: {} };
  const a3 = { id: "a3", name: "Guest", type: "agent", isToken: false, hasPlayerOwner: true, system: {} };
  const actors = [a1, a2, a3];
  const u1 = { id: "u1", active: true, isGM: false, character: a1 };
  const u1Dup = { id: "u2", active: true, isGM: false, character: a1 }; // same character assigned twice -> counted once
  const u2 = { id: "u3", active: true, isGM: false, character: a2 };
  const gm = { id: "gm", active: true, isGM: true, character: a3 };

  // Empty roster + no connected players + no active mission -> unknown inputs stay null (never silent 1/1).
  const unknown = gcDiceAttendanceProposal({
    mission: { active: false, team: [], caliber: null },
    actors,
    users: [gm]
  });
  assert.equal(unknown.rosterCount, 0);
  assert.equal(unknown.connectedCount, 0);
  assert.equal(unknown.suggestedPlayers, null);
  assert.equal(unknown.suggestedCaliber, null);
  assert.equal(unknown.needsExplicitEntry, true);

  // Active mission roster agrees with connected assigned PCs (duplicate assignment deduplicated).
  const match = gcDiceAttendanceProposal({
    mission: { active: true, team: ["a1", "a2"], caliber: 3 },
    actors,
    users: [u1, u1Dup, u2, gm]
  });
  assert.equal(match.rosterCount, 2);
  assert.equal(match.connectedCount, 2);
  assert.equal(match.suggestedPlayers, 2);
  assert.equal(match.suggestedCaliber, 3);
  assert.equal(match.discrepancy, "");

  // Roster lists 3, only 2 connected -> discrepancy explicitly reported for GC confirmation.
  const mismatch = gcDiceAttendanceProposal({
    mission: { active: true, team: ["a1", "a2", "a3"], caliber: 2 },
    actors,
    users: [u1, u2]
  });
  assert.equal(mismatch.rosterCount, 3);
  assert.equal(mismatch.connectedCount, 2);
  assert.match(mismatch.discrepancy, /3/);
  assert.match(mismatch.discrepancy, /2/);
});

test("W5.2 offerSessionGCDiceSetup runs once per session period for lead GC only and yields cleanly during Welcome Tour", async t => {
  resetGCDiceOfferState();
  const world = installFoundry({
    user: { id: "gm1", isGM: true },
    settings: { usagePeriods: { session: "sess-w5" }, gcActionDice: {} }
  });
  t.after(() => {
    resetGCDiceOfferState();
    world.restore();
  });
  let renders = 0;
  const fakeDocWithTour = {
    querySelector: sel => (sel.includes("#tour") ? { id: "tour" } : null)
  };
  assert.equal(blockingUIVisible(fakeDocWithTour), true);

  // Non-lead GC never queues an offer.
  const nonLead = await offerSessionGCDiceSetup({
    isLead: () => false,
    doc: fakeDocWithTour
  });
  assert.equal(nonLead, null);
  assert.equal(hasPendingGCDiceOffer(), false);

  // Lead GC with Welcome Tour visible defers cleanly and exposes the nonmodal offer flag without throwing.
  const deferred = await offerSessionGCDiceSetup({
    isLead: () => true,
    doc: fakeDocWithTour,
    renderConsole: () => renders++
  });
  assert.deepEqual(deferred, { deferred: true, session: "sess-w5" });
  assert.equal(hasPendingGCDiceOffer(), true);
  assert.ok(renders >= 1);

  // A second combat in the same session period does NOT queue a duplicate offer.
  const second = await offerSessionGCDiceSetup({
    isLead: () => true,
    doc: fakeDocWithTour
  });
  assert.equal(second, null);
  assert.equal(gcDiceStatus().current, false);

  // Opening setUpGCDice manually and cancelling it clears the pending offer and stops the watcher from reopening.
  const prevDialog = globalThis.foundry?.applications?.api?.DialogV2;
  if (globalThis.foundry?.applications?.api) {
    globalThis.foundry.applications.api.DialogV2 = { input: async () => null };
  }
  try {
    const cancelled = await setUpGCDice({ playersPresent: 2, caliber: 2 });
    assert.equal(cancelled, null);
    assert.equal(hasPendingGCDiceOffer(), false);
  } finally {
    if (globalThis.foundry?.applications?.api) globalThis.foundry.applications.api.DialogV2 = prevDialog;
  }
});

test("W5.1 pinConsoleTurnBar removes stale pinned bars when a fight ends or rerenders without a turn bar", () => {
  const makeEl = (cls, children = []) => {
    const el = {
      classList: { contains: name => cls.split(" ").includes(name) },
      dataset: {},
      parentElement: null,
      children: [],
      matches: sel => sel === `.${cls.split(" ")[0]}`,
      closest: sel =>
        sel === ".gc-console-body" ? (el.matches(sel) ? el : (el.parentElement?.closest?.(sel) ?? null)) : null,
      querySelector: sel => {
        if (sel === ":scope > .gc-panels") return el.children.find(c => c.classList.contains("gc-panels")) ?? null;
        if (sel === ".gc-turn-bar") {
          for (const c of el.children) {
            if (c.classList.contains("gc-turn-bar")) return c;
            const nested = c.querySelector?.(sel);
            if (nested) return nested;
          }
          return null;
        }
        return null;
      },
      insertBefore(node, ref) {
        node.remove();
        node.parentElement = el;
        const idx = el.children.indexOf(ref);
        if (idx >= 0) el.children.splice(idx, 0, node);
        else el.children.unshift(node);
      },
      prepend(node) {
        node.remove();
        node.parentElement = el;
        el.children.unshift(node);
      },
      remove() {
        if (!el.parentElement) return;
        const i = el.parentElement.children.indexOf(el);
        if (i >= 0) el.parentElement.children.splice(i, 1);
        el.parentElement = null;
      }
    };
    for (const c of children) {
      c.parentElement = el;
      el.children.push(c);
    }
    return el;
  };
  const bar1 = makeEl("gc-turn-bar");
  const panels = makeEl("gc-panels", [bar1]);
  const body = makeEl("gc-console-body", [panels]);
  pinConsoleTurnBar(panels);
  assert.equal(body.children.filter(c => c.classList.contains("gc-turn-bar")).length, 1);
  assert.equal(bar1.dataset.pinned, "true");

  // Rerender panels WITHOUT a turn bar (fight ended): stale pinned bar must be removed.
  pinConsoleTurnBar(panels);
  assert.equal(body.children.filter(c => c.classList.contains("gc-turn-bar")).length, 0);

  // Pin again and clear via clearPinnedTurnBar.
  const bar2 = makeEl("gc-turn-bar");
  bar2.parentElement = panels;
  panels.children.push(bar2);
  pinConsoleTurnBar(panels);
  assert.equal(body.children.filter(c => c.classList.contains("gc-turn-bar")).length, 1);
  clearPinnedTurnBar(body);
  assert.equal(body.children.filter(c => c.classList.contains("gc-turn-bar")).length, 0);

  // revealActingRow keys on persistent console host so recreating .gc-console-body on the same turn does not re-scroll.
  let scrolls = 0;
  const host = { id: "persistent-host" };
  const makeRender = () => {
    const freshBody = { id: `body-${scrolls}` };
    const current = { scrollIntoView: () => scrolls++ };
    return {
      closest: sel => {
        if (sel === ".gc-console-body") return freshBody;
        if (sel.includes(".application") || sel.includes(".sidebar-tab")) return host;
        return null;
      },
      querySelector: sel => (sel.includes(".gc-current-turn") ? current : null)
    };
  };
  assert.equal(revealActingRow(makeRender(), "1:0"), true);
  assert.equal(scrolls, 1);
  assert.equal(revealActingRow(makeRender(), "1:0"), false, "same turn after body recreation must not re-scroll");
  assert.equal(scrolls, 1);
  assert.equal(revealActingRow(makeRender(), "1:1"), true, "new turn reveals acting row");
  assert.equal(scrolls, 2);
});

test("W5.2 openCombatant and hoverCombatant are safe under noCanvas worlds", async () => {
  const prevCanvas = globalThis.canvas;
  let renderedSheet = 0;
  const combatant = {
    id: "c1",
    actor: { sheet: { render: () => renderedSheet++ } },
    token: {
      object: {
        visible: true,
        center: null,
        control: () => {
          throw new Error("no canvas");
        }
      }
    }
  };
  const combat = { combatants: new Map([["c1", combatant]]) };
  try {
    globalThis.canvas = { ready: false, scene: null };
    assert.doesNotThrow(() => hoverCombatant(combat, "c1", true));
    await openCombatant(combat, "c1");
    assert.equal(renderedSheet, 1);
  } finally {
    globalThis.canvas = prevCanvas;
  }
});

test("W5.1 shellTableTools dispatches on the real button element with tool-specific exclusivity", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../module/apps/gc/missions/console/shell.mjs", import.meta.url), "utf8");
  const fnIdx = src.indexOf("async shellTableTools(");
  assert.ok(fnIdx > 0);
  const body = src.slice(fnIdx, fnIdx + 1600);
  assert.doesNotMatch(body, /Object\.create\(/, "must pass real DOM element, never a fabricated wrapper");
  assert.match(
    body,
    /this\.runAction\(handler,\s*event,\s*target,\s*\{[\s\S]*exclusive:\s*!NON_BLOCKING_ACTIONS\.has\(picked\)/
  );
});
