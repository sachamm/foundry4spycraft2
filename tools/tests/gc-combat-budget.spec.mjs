/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { test, expect } from "@playwright/test";
import { createEnvironment } from "../lib/hbs-harness.mjs";
import { systemCss } from "../lib/system-css.mjs";
import { uiModuleUrl } from "../lib/ui-test-module.mjs";

const css = systemCss();

function makeCombatContext({ connectedPlayer = false, weaponCount = 3, combatantCount = 12 } = {}) {
  const weapons = Array.from({ length: weaponCount }, (_, i) => ({
    id: `w${i}`,
    name: `Weapon ${i + 1}`,
    facts: "+5 · 1d10"
  }));
  return {
    sections: { combat: { open: true } },
    combat: {
      started: true,
      round: 2,
      acting: {
        id: "c0",
        name: connectedPlayer ? "Priya Nair" : "Dock Guard 1",
        connectedPlayer,
        defense: 15,
        health: connectedPlayer ? "Vitality 28/30, wounds 12/12" : "Damage save +4, DC 14",
        halfActions: "2 half actions left",
        conditionTags: [],
        weapons,
        weaponsPrimary: connectedPlayer ? [] : weapons.slice(0, 2),
        weaponsMore: connectedPlayer ? weapons : weapons.slice(2),
        outcomes: [{ step: "settleGrapple", label: "SPYCRAFT.Template.ActorAgentMain.SettleAGrapple", hint: "Settle" }]
      },
      combatants: Array.from({ length: combatantCount }, (_, i) => ({
        id: `c${i}`,
        name: i === 0 ? "Dock Guard 1" : `Combatant ${i + 1}`,
        current: i === 0,
        countValue: 20 - i,
        count: `Count ${20 - i}`,
        tags: []
      })),
      mobs: [{ key: "guard", short: "Mob ×4", label: "Dock Guards", blocked: "" }],
      readied: []
    },
    dice: { current: true, value: 6 },
    tips: {},
    shortcuts: {}
  };
}

function makeShellHtml({ compact = true, combatHtml = "", narrow = false, diceCurrent = true } = {}) {
  return createEnvironment().render("systems/spycraft2/templates/apps/gc/missions/shell.hbs", {
    uid: "gc-test",
    view: "play",
    narrow,
    strip: {
      inPlay: true,
      mission: "Operation Glass Wake",
      state: "active",
      chip: "ACTIVE",
      storyScene: { title: "Pier 4", suffix: " (2)" },
      facts: [{ id: "round", label: "Round", value: "2" }]
    },
    topWidgets: {
      compact,
      dice: {
        current: diceCurrent,
        showSetupOffer: !diceCurrent,
        value: 6,
        canSub: diceCurrent,
        canAdd: diceCurrent,
        canSpend: diceCurrent
      },
      agents: [{ id: "a1", name: "Priya" }],
      clock: { date: "Oct 12", time: "21:15" },
      clockSteps: [{ label: "R>", seconds: 6, tip: "Advance 1 round" }]
    },
    tabs: [
      { id: "campaign", label: "Campaign", selected: false },
      { id: "prep", label: "Prep", selected: false },
      { id: "play", label: "Play", selected: true },
      { id: "wrapup", label: "Wrap-up", selected: false }
    ],
    viewTitle: "Play",
    panelsHtml: combatHtml,
    viewHtml: "",
    search: { open: false, query: "" },
    t: {
      heading: "GC Console",
      views: "Console views",
      findButton: "Find",
      findLabel: "Find",
      findClose: "Close",
      topWidgetsLabel: "Table controls",
      gcDiceLabel: "GC dice",
      spendDice: "Spend",
      awardLabel: "Award die",
      clockGroupLabel: "Game clock",
      timers: "Timers",
      quickActionsLabel: "Quick actions",
      ask: "Ask for a check",
      directed: "Directed check",
      addNpc: "Add NPC to map",
      recordInfraction: "Record exposure infraction",
      setupDiceLabel: "Set up GC dice",
      setupDiceHint: "Set up GC dice",
      tableToolsLabel: "Table tools",
      tableToolsHint: "Table tools",
      roundStepTip: "Advance 1 round"
    }
  });
}

test("W5.1 pinConsoleTurnBar pins from .gc-panels descendant, deduplicates rerenders, and compacts active combat top pane to 36px", async ({
  page
}) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const combatCtx = makeCombatContext({ connectedPlayer: false, weaponCount: 3, combatantCount: 12 });
  const combatHtml = createEnvironment().render("systems/spycraft2/templates/apps/gc-console-combat.hbs", combatCtx, {
    root: combatCtx
  });
  const shellHtml = makeShellHtml({ compact: true, combatHtml, narrow: false });
  await page.setContent(
    `<style>*{box-sizing:border-box} body{margin:0} .application{width:480px;height:752px;display:flex;flex-direction:column} .window-content{flex:1;min-height:0;overflow:hidden;display:flex;flex-direction:column} ${css}</style><div class="application spycraft2 gc-console gc-missions sidebar-popout"><div class="window-content">${shellHtml}</div></div>`
  );
  // Calling pinConsoleTurnBar with `.gc-panels` (exactly as play.mjs does) pins `.gc-turn-bar` into `.gc-console-body`.
  const pinResult = await page.evaluate(async url => {
    const { pinConsoleTurnBar } = await import(url);
    const panels = document.querySelector(".gc-panels");
    pinConsoleTurnBar(panels);
    // Calling again after a simulated rerender never leaves duplicate turn bars.
    const dup = document.querySelector(".gc-turn-bar").cloneNode(true);
    panels.prepend(dup);
    pinConsoleTurnBar(panels);
    const body = document.querySelector(".gc-console-body");
    const bars = body.querySelectorAll(".gc-turn-bar");
    const topBar = document.querySelector(".gc-top-widgets.gc-top-compact").getBoundingClientRect();
    return {
      barCount: bars.length,
      parentIsBody: bars[0]?.parentElement === body,
      compactHeight: Math.round(topBar.height)
    };
  }, uiModuleUrl("module/apps/gc/console-view.mjs"));

  expect(pinResult.barCount).toBe(1);
  expect(pinResult.parentIsBody).toBe(true);
  expect(pinResult.compactHeight).toBeLessThanOrEqual(36);

  // Strictly 1 primary action (Next turn), 2 direct weapon buttons + More weapons disclosure, End combat inside closed Fight tools below order.
  await expect(page.locator(".gc-console-body .gc-primary")).toHaveCount(1);
  await expect(page.locator(".gc-acting > .gc-weapons [data-action='actingAttack']")).toHaveCount(2);
  await expect(page.locator(".gc-more-weapons")).toHaveCount(1);
  await expect(page.locator(".gc-fight-tools")).toHaveCount(1);
  expect(await page.locator(".gc-fight-tools").evaluate(el => el.open)).toBe(false);
  await expect(page.locator(".gc-fight-tools [data-action='fightEnd']")).toHaveCount(1);
});

test("W5.1 connected player turn folds weapons under 1-line disclosure and uninitialized dice shows nonmodal setup control", async ({
  page
}) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const combatCtx = makeCombatContext({ connectedPlayer: true, weaponCount: 2, combatantCount: 6 });
  const combatHtml = createEnvironment().render("systems/spycraft2/templates/apps/gc-console-combat.hbs", combatCtx, {
    root: combatCtx
  });
  const shellHtml = makeShellHtml({ compact: true, combatHtml, narrow: true, diceCurrent: false });
  await page.setContent(
    `<style>*{box-sizing:border-box} body{margin:0} .application{width:300px;height:752px;display:flex;flex-direction:column} .window-content{flex:1;min-height:0;overflow:hidden;display:flex;flex-direction:column} ${css}</style><div class="application spycraft2 gc-console gc-missions sidebar-tab active"><div class="window-content">${shellHtml}</div></div>`
  );
  await expect(page.locator(".gc-acting > .gc-weapons")).toHaveCount(0);
  await expect(page.locator(".gc-more-weapons")).toHaveCount(1);
  await expect(page.locator('[data-action="shellSetUpDice"]')).toBeVisible();
});
