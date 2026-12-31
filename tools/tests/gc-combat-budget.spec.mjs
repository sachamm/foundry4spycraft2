/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { readFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import { buildSync } from "esbuild";
import { createEnvironment } from "../lib/hbs-harness.mjs";
import { systemCss } from "../lib/system-css.mjs";
import { uiModuleUrl } from "../lib/ui-test-module.mjs";
import { combatRows } from "../../module/apps/gc/console-turn.mjs";

const css = systemCss();
test("#854 narrow console rules use the gc-narrow class", () => {
  const styles = readFileSync("styles/gc-console.css", "utf8");
  expect(styles.match(/@container\s*\(max-width:\s*380px\)/g)).toBeNull();
  for (const selector of [".gc-label-short", ".gc-fact-short", ".gc-row-tags"])
    expect(styles.includes(`.gc-console-body.gc-narrow ${selector}`)).toBe(true);
});

const paletteBundle = buildSync({
  stdin: {
    contents: `import { openActingConditionsDrawer } from "./module/apps/condition-palette.mjs";
      export { mountOrderPalettes } from "./module/apps/condition-palette.mjs";
      // Stand in for Foundry's delegated console action.
      window.actingClicks = 0;
      document.addEventListener("click", event => {
        const target = event.target.closest('[data-action="actingConditions"]');
        if (!target) return;
        window.actingClicks++;
        openActingConditionsDrawer(target, target.dataset.combatant);
      });`,
    resolveDir: process.cwd()
  },
  bundle: true,
  format: "iife",
  globalName: "SC2ConsolePalette",
  write: false
}).outputFiles[0].text;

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

for (const theme of ["light", "dark"]) {
  for (const width of [480, 300]) {
    for (const fontMode of ["normal", "wide"]) {
      if (theme === "dark" && fontMode === "wide") continue;
      test(`#839 GC Console combat order rows stay single-line and within budget at ${width}px (${theme} theme, ${fontMode} font)`, async ({
        page
      }) => {
        const narrow = width <= 300;
        const budget = narrow ? 692 : 626;
        const fontCss =
          fontMode === "wide"
            ? "--font-primary:Verdana,sans-serif;font-family:Verdana,sans-serif;letter-spacing:0.05em;"
            : '--font-primary:"DejaVu Sans","Liberation Sans",Arial,sans-serif;font-family:var(--font-primary);';
        await page.setViewportSize({ width: 1366, height: 1100 });

        const longName = "Maximilian Bartholomew Montgomery-Vance III — Senior Field Operative";
        const longNext = `${longName} · count 27`;
        const htmlName = '<img src=x onerror="alert(1)">';
        const avatar =
          "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='20' height='20'><rect width='20' height='20' fill='%23666'/></svg>";

        const combatCtx = makeCombatContext({ connectedPlayer: false, weaponCount: 3, combatantCount: 12 });
        combatCtx.combat.mobs = [];
        combatCtx.combat.scene = "Accept Tactical Courtyard";
        combatCtx.combat.acting.id = "c2";
        combatCtx.combat.acting.name = "Bracken — Animal Partner";
        combatCtx.combat.acting.actingTip = "Bracken — Animal Partner. Opens the sheet";
        combatCtx.combat.acting.health = "Damage save +6, DC 10 before a new hit";
        combatCtx.combat.acting.healthShort = "Save +6, DC 10";
        combatCtx.combat.acting.healthTip = "Damage save +6, DC 10 before a new hit";
        combatCtx.combat.acting.halfActionsShort = "2 half";
        combatCtx.combat.acting.next = longNext;
        combatCtx.combat.acting.nextTip = `Next: ${longNext}`;
        combatCtx.combat.acting.conditionTags = [
          { id: "shaken-1", name: "Shaken I", left: "", remove: "Remove Shaken I" },
          { id: "flat-footed", name: "Flat-footed", left: "", remove: "Remove Flat-footed" }
        ];
        combatCtx.combat.acting.conditionsMoreCount = 1;
        combatCtx.combat.acting.conditionsMoreLabel = "1 more condition: Flat-footed. Open conditions picker";
        combatCtx.combat.acting.conditionsMoreTip = "1 more condition: Flat-footed. Open conditions picker";
        const sampleTurns = Array.from({ length: 12 }, (_, i) => {
          const name =
            i === 0
              ? "Luka Petrov"
              : i === 1
                ? longName
                : i === 2
                  ? "Bracken — Animal Partner"
                  : i === 3
                    ? "Hidden Sniper"
                    : i === 4
                      ? "Defeated Guard"
                      : i === 7
                        ? htmlName
                        : `Combatant ${i + 1}`;
          return {
            id: `c${i}`,
            name,
            img: avatar,
            hidden: i === 3,
            isDefeated: i === 4,
            initiative: 30 - i,
            flags: { spycraft2: {} },
            actor: { id: `a${i}`, name, type: "agent", statuses: new Set(), effects: [], system: {} }
          };
        });
        const builtRows = combatRows({
          started: true,
          round: 1,
          turn: 2,
          combatant: sampleTurns[2],
          turns: sampleTurns
        });
        combatCtx.combat.combatants = builtRows.map((row, i) => {
          if (i === 4) {
            const tags = [
              { text: "defeated", tone: "bad" },
              { text: "Shaken I", tone: "warn" }
            ];
            return { ...row, tags, tagsOverflowCount: 1, tagsOverflowTip: "Shaken I" };
          }
          if (i === 6) {
            const tags = [
              { text: "flat-footed", tone: "warn" },
              { text: "Shaken II", tone: "warn" },
              { text: "readied", tone: "muted" }
            ];
            return { ...row, tags, tagsOverflowCount: 2, tagsOverflowTip: "Shaken II, readied" };
          }
          return row;
        });

        const combatHtml = createEnvironment().render(
          "systems/spycraft2/templates/apps/gc-console-combat.hbs",
          combatCtx,
          { root: combatCtx }
        );
        const shellHtml = makeShellHtml({ compact: true, combatHtml, narrow });

        await page.setContent(
          `<body class="theme-${theme}"><style>*{box-sizing:border-box} body{margin:0;${fontCss}} img{display:block} li{margin:0 0 4px} .application{width:${width}px;height:1000px;display:flex;flex-direction:column} .window-content{flex:1;min-height:0;overflow:hidden;display:flex;flex-direction:column} ${css}</style><div id="interface" class="theme-${theme}"><div id="gc-console-budget" class="application spycraft2 gc-console gc-missions ${narrow ? "sidebar-tab active" : "sidebar-popout"} theme-${theme}"><div class="window-content">${shellHtml}</div></div></div></body>`
        );
        await page.addScriptTag({ content: paletteBundle });

        const metrics = await page.evaluate(
          async ({ pinUrl, count }) => {
            window.CONFIG = {
              statusEffects: ["flat-footed", "vulnerable", "stunned", "bleeding", "dazed"].map(id => ({ id, name: id }))
            };
            window.__warns = [];
            window.foundry = { utils: { hasProperty: () => false, randomID: () => "id-1" } };
            window.ui = {
              notifications: {
                info() {},
                warn(m) {
                  window.__warns.push(String(m));
                },
                error(m) {
                  window.__warns.push(String(m));
                }
              }
            };
            const list = Array.from({ length: count }, (_, i) => ({
              id: `c${i}`,
              name: `Combatant ${i + 1}`,
              hidden: i === 3,
              actor: {
                id: `a${i}`,
                uuid: `Actor.a${i}`,
                name: `Combatant ${i + 1}`,
                type: "agent",
                isOwner: true,
                statuses: new Set(),
                effects: [],
                system: {},
                flags: { spycraft2: {} },
                getFlag: () => null
              }
            }));
            list.get = id => list.find(x => x.id === id) ?? null;
            const combat = { id: "fight-839", combatants: list, turns: list };
            const combats = [combat];
            combats.get = id => (id === combat.id ? combat : null);
            window.game = {
              user: { isGM: true },
              settings: { get: (_, key) => (key === "conditionFavorites" ? [] : false) },
              i18n: { localize: k => k },
              combat,
              combats
            };

            const root = document.getElementById("gc-console-budget");
            window.SC2ConsolePalette.mountOrderPalettes(root, combat);
            const { pinConsoleTurnBar } = await import(pinUrl);
            pinConsoleTurnBar(document.querySelector(".gc-panels"));

            const body = document.querySelector(".gc-console-body");
            const bodyTop = body.getBoundingClientRect().top;
            const rel = sel => {
              const el = document.querySelector(sel);
              if (!el) return null;
              const r = el.getBoundingClientRect();
              return { top: Math.round(r.top - bodyTop), height: Math.round(r.height) };
            };
            const turnBar = document.querySelector(".gc-turn-bar");
            const turnBtns = [...turnBar.querySelectorAll("button")];
            const rows = [...document.querySelectorAll(".gc-combat-rows > li:not(.gc-combat-head)")];
            const sixth = rows[5].getBoundingClientRect();
            const actingH3 = document.querySelector(".gc-acting h3");
            const actingNext = document.querySelector(".gc-acting .gc-next-up");
            const rowMetrics = rows.slice(0, 6).map(li => {
              const btn = li.querySelector(".gc-row-button");
              const img = li.querySelector(".gc-row-img");
              const nameText = li.querySelector(".gc-row-name-text");
              const cond = li.querySelector('button[data-action="openConditions"]');
              const countEl = li.querySelector(".gc-row-count");
              const liRect = li.getBoundingClientRect();
              const imgRect = img.getBoundingClientRect();
              const nameRect = nameText.getBoundingClientRect();
              const condRect = cond.getBoundingClientRect();
              const countRect = countEl.getBoundingClientRect();
              return {
                height: Math.round(liRect.height),
                btnHeight: Math.round(btn.getBoundingClientRect().height),
                condHeight: Math.round(condRect.height),
                condFont: parseFloat(getComputedStyle(cond).fontSize),
                condClipped: cond.scrollWidth > cond.clientWidth + 1,
                sameLine:
                  Math.abs(imgRect.top + imgRect.height / 2 - (nameRect.top + nameRect.height / 2)) <= 6 &&
                  Math.abs(nameRect.top + nameRect.height / 2 - (condRect.top + condRect.height / 2)) <= 6 &&
                  Math.abs(condRect.top + condRect.height / 2 - (countRect.top + countRect.height / 2)) <= 6,
                orderOk:
                  imgRect.left < nameRect.left &&
                  nameRect.right <= condRect.left + 2 &&
                  condRect.right <= countRect.left + 2
              };
            });
            const longRow = rows[1];
            const longBtn = longRow.querySelector(".gc-row-button");
            const longText = longRow.querySelector(".gc-row-name-text");
            const defeatedRow = rows[4];
            const defeatedNameText = defeatedRow.querySelector(".gc-row-name-text");
            const defeatedMore = defeatedRow.querySelector(".gc-row-tag-more");
            const multiTagRow = rows[6];
            const multiTags = [...multiTagRow.querySelectorAll(".gc-row-tags .tag:not(.gc-row-tag-more)")];
            const bodyRect = body.getBoundingClientRect();
            const htmlRowBtn = rows[7].querySelector(".gc-row-button");
            const currentBg = getComputedStyle(rows[2]).backgroundColor;

            const cardBtn = document.querySelector('[data-action="cardNextStep"]').getBoundingClientRect();
            const delayBtn = document.querySelector('[data-action="actingDelay"]').getBoundingClientRect();
            const readyBtn = document.querySelector('[data-action="actingReady"]').getBoundingClientRect();
            const actionBtns = [...document.querySelectorAll(".gc-acting-actions > button")];
            const factDefense = document.querySelector(".gc-fact-defense");
            const factTurn = document.querySelector(".gc-fact-turn");
            const factHealth = document.querySelector(".gc-fact-health");
            const factsDl = document.querySelector("dl.gc-acting-facts");
            const dlChildrenValid = [...factsDl.children].every(
              el =>
                el.tagName === "DIV" &&
                [...el.children].every(child => child.tagName === "DT" || child.tagName === "DD")
            );
            const accessibleText = el => {
              const parts = [];
              const walk = node => {
                if (node.nodeType === 3) {
                  parts.push(node.textContent);
                  return;
                }
                if (node.nodeType !== 1) return;
                if (node.getAttribute("aria-hidden") === "true") return;
                if (getComputedStyle(node).display === "none") return;
                for (const child of node.childNodes) walk(child);
              };
              walk(el);
              return parts.join("").replace(/\s+/g, " ").trim();
            };
            const condMore = document.querySelector('button[data-action="actingConditions"]');

            return {
              overflow: body.scrollWidth > body.clientWidth + 1,
              throughSixHeight: Math.round(sixth.bottom - bodyTop),
              offsets: {
                strip: rel(".gc-strip"),
                compactTop: rel(".gc-top-widgets"),
                tabs: rel(".gc-tabs-row"),
                turnBar: rel(".gc-turn-bar"),
                combatSummary: rel('details[data-section="combat"] > summary'),
                acting: rel(".gc-acting"),
                actingH3: rel(".gc-acting h3"),
                actingFacts: rel(".gc-acting-facts"),
                actingWeapons: rel(".gc-acting > .gc-weapons"),
                actingActions: rel(".gc-acting-actions"),
                actingDisclosures: rel(".gc-acting-disclosures"),
                orderList: rel(".gc-combat-rows"),
                sixthBottom: Math.round(sixth.bottom - bodyTop)
              },
              dlChildrenValid,
              turnAccessible: accessibleText(factTurn),
              healthAccessible: accessibleText(factHealth),
              defenseClipped: factDefense.scrollWidth > factDefense.clientWidth + 1,
              turnClipped: factTurn.scrollWidth > factTurn.clientWidth + 1,
              healthClipped: factHealth.scrollWidth > factHealth.clientWidth + 1,
              healthTooltip: factHealth.dataset.tooltip,
              condMoreTag: condMore?.tagName ?? "",
              condMoreHeight: condMore ? Math.round(condMore.getBoundingClientRect().height) : 0,
              condMoreLabel: condMore?.getAttribute("aria-label") ?? "",
              condMoreTip: condMore?.dataset?.tooltip ?? "",
              turnBarSingleRow: turnBtns.every(
                b => Math.abs(b.getBoundingClientRect().top - turnBtns[0].getBoundingClientRect().top) <= 2
              ),
              turnBtnsClipped: turnBtns.some(b => b.scrollWidth > b.clientWidth + 1),
              turnBtnsMinHeight: Math.min(...turnBtns.map(b => Math.round(b.getBoundingClientRect().height))),
              actingHeadingSingleLine: Math.round(actingH3.getBoundingClientRect().height) <= 32,
              nextTruncated: actingNext.scrollWidth > actingNext.clientWidth,
              nextTooltip: actingNext.dataset.tooltip,
              rowMetrics,
              longNameTruncated: longText.scrollWidth > longText.clientWidth,
              longNameFullText: longText.textContent,
              longNameTooltip: longBtn.dataset.tooltip,
              defeatedRowHeight: Math.round(defeatedRow.getBoundingClientRect().height),
              defeatedNameWidth: Math.round(defeatedNameText.getBoundingClientRect().width),
              defeatedAccessibleText: defeatedRow
                .querySelector(".gc-row-button")
                .textContent.replace(/\s+/g, " ")
                .trim(),
              defeatedMoreVisible: getComputedStyle(defeatedMore).display !== "none",
              defeatedMoreTooltip: defeatedMore.dataset.tooltip,
              htmlTooltip: htmlRowBtn.dataset.tooltip,
              multiTagCount: multiTags.length,
              multiTagsClipped: multiTags.some(
                t => t.scrollWidth > t.clientWidth + 1 || t.getBoundingClientRect().right > bodyRect.right + 1
              ),
              currentBg,
              actionRowSameLine:
                Math.abs(cardBtn.top - delayBtn.top) <= 2 && Math.abs(delayBtn.top - readyBtn.top) <= 2,
              actionBtnsClipped: actionBtns.some(b => b.scrollWidth > b.clientWidth + 1),
              actionBtnsMinHeight: Math.min(...actionBtns.map(b => Math.round(b.getBoundingClientRect().height)))
            };
          },
          { pinUrl: uiModuleUrl("module/apps/gc/console-view.mjs"), count: 12 }
        );

        expect(metrics.overflow).toBe(false);
        expect(metrics.turnBarSingleRow).toBe(true);
        expect(metrics.turnBtnsClipped).toBe(false);
        expect(metrics.turnBtnsMinHeight).toBeGreaterThanOrEqual(28);
        expect(metrics.actingHeadingSingleLine).toBe(true);
        expect(metrics.nextTruncated).toBe(true);
        expect(metrics.nextTooltip).toContain(longNext);
        expect(metrics.dlChildrenValid).toBe(true);
        expect(metrics.turnAccessible).toBe("This turn2 half actions left");
        expect(metrics.healthAccessible).toBe("HealthDamage save +6, DC 10 before a new hit");
        expect(metrics.defenseClipped).toBe(false);
        expect(metrics.turnClipped).toBe(false);
        expect(metrics.healthTooltip).toBe("Damage save +6, DC 10 before a new hit");
        if (narrow) expect(metrics.healthClipped).toBe(false);
        expect(metrics.condMoreTag).toBe("BUTTON");
        expect(metrics.condMoreHeight).toBeGreaterThanOrEqual(28);
        expect(metrics.condMoreLabel).toBe("1 more condition: Flat-footed. Open conditions picker");
        expect(metrics.condMoreTip).toBe("1 more condition: Flat-footed. Open conditions picker");
        expect(metrics.throughSixHeight, JSON.stringify(metrics.offsets)).toBeLessThanOrEqual(budget);
        for (const r of metrics.rowMetrics) {
          expect(r.height).toBeGreaterThanOrEqual(34);
          expect(r.height).toBeLessThanOrEqual(42);
          expect(r.btnHeight).toBeGreaterThanOrEqual(28);
          expect(r.condHeight).toBeGreaterThanOrEqual(28);
          expect(r.condFont).toBeGreaterThanOrEqual(13);
          expect(r.condClipped).toBe(false);
          expect(r.sameLine).toBe(true);
          expect(r.orderOk).toBe(true);
        }

        // Long name truncates visually while keeping the full name in DOM text and hover tooltip.
        expect(metrics.longNameTruncated).toBe(true);
        expect(metrics.longNameFullText).toBe(longName);
        expect(metrics.longNameTooltip).toContain(longName);

        // HTML-special characters in a player-controlled combatant name are escaped in data-tooltip.
        expect(metrics.htmlTooltip).toContain("&lt;img");
        expect(metrics.htmlTooltip).not.toContain("<img");

        // Defeated combatant with a condition keeps a readable name and 36px row even at 300px.
        expect(metrics.defeatedRowHeight).toBeLessThanOrEqual(42);
        expect(metrics.defeatedNameWidth).toBeGreaterThanOrEqual(24);
        expect(metrics.defeatedAccessibleText).toContain("Defeated Guard");
        expect(metrics.defeatedAccessibleText).toContain("defeated");
        expect(metrics.defeatedAccessibleText).toContain("Shaken I");
        expect(metrics.defeatedMoreTooltip).toBe("Shaken I");
        if (narrow) expect(metrics.defeatedMoreVisible).toBe(true);

        // Multi-tag rows keep every state tag unclipped at 480px (and collapsed with +N tooltip at 300px).
        expect(metrics.multiTagCount).toBe(3);
        if (!narrow) expect(metrics.multiTagsClipped).toBe(false);

        // Active-turn row highlight follows light and dark theme tokens.
        expect(metrics.currentBg).not.toBe("rgba(0, 0, 0, 0)");

        // Hidden and defeated states remain rendered and marked.
        await expect(page.locator('.gc-combat-rows li[data-hidden="true"] .fa-eye-slash')).toHaveCount(1);
        await expect(page.locator('.gc-combat-rows li[data-defeated="true"] .gc-tag-bad')).toHaveText("defeated");
        await expect(page.locator(".gc-combat-rows li.gc-current-turn")).toHaveAttribute("aria-current", "true");

        // Card step, Delay and Ready share one row at both 480px and 300px without clipping.
        expect(metrics.actionBtnsClipped).toBe(false);
        expect(metrics.actionBtnsMinHeight).toBeGreaterThanOrEqual(28);
        expect(metrics.actionRowSameLine).toBe(true);

        // Keyboard: open Conditions drawer from a console row and return focus on Escape.
        const condBtn = page.locator('.gc-combat-rows button[data-action="openConditions"][data-combatant="c2"]');
        await condBtn.focus();
        await page.keyboard.press("Enter");
        expect(await page.evaluate(() => window.__warns)).toEqual([]);
        const drawer = page.locator(".sc2-drawer");
        await expect(drawer).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(drawer).toHaveCount(0);
        await expect(condBtn).toBeFocused();

        // Acting "+N" button opens the same conditions picker by mouse and keyboard and returns focus on Escape.
        const actingMoreBtn = page.locator('button[data-action="actingConditions"][data-combatant="c2"]');
        await actingMoreBtn.click();
        expect(await page.evaluate(() => window.__warns)).toEqual([]);
        await expect(drawer).toBeVisible();
        await expect(actingMoreBtn).toHaveAttribute("aria-expanded", "true");
        await page.keyboard.press("Escape");
        await expect(drawer).toHaveCount(0);
        await expect(actingMoreBtn).toHaveAttribute("aria-expanded", "false");
        await expect(actingMoreBtn).toBeFocused();

        await page.keyboard.press("Enter");
        expect(await page.evaluate(() => window.__warns)).toEqual([]);
        await expect(drawer).toBeVisible();
        await expect(actingMoreBtn).toHaveAttribute("aria-expanded", "true");
        await page.keyboard.press("Escape");
        await expect(drawer).toHaveCount(0);
        await expect(actingMoreBtn).toBeFocused();
      });
    }
  }
}

test("#839 60-combatant order keeps single-line rows and reveals the acting row cleanly", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  const combatCtx = makeCombatContext({ connectedPlayer: false, weaponCount: 1, combatantCount: 60 });
  combatCtx.combat.mobs = [];
  combatCtx.combat.acting.id = "c45";
  combatCtx.combat.combatants = combatCtx.combat.combatants.map((c, i) => ({
    ...c,
    current: i === 45,
    countValue: String(60 - i),
    count: `Count ${60 - i}`
  }));
  const combatHtml = createEnvironment().render("systems/spycraft2/templates/apps/gc-console-combat.hbs", combatCtx, {
    root: combatCtx
  });
  const shellHtml = makeShellHtml({ compact: true, combatHtml, narrow: false });
  await page.setContent(
    `<body class="theme-dark"><style>*{box-sizing:border-box} body{margin:0} img{display:block} .application{width:480px;height:752px;display:flex;flex-direction:column} .window-content{flex:1;min-height:0;overflow:hidden;display:flex;flex-direction:column} ${css}</style><div id="interface" class="theme-dark"><div id="gc-console-60" class="application spycraft2 gc-console gc-missions sidebar-popout theme-dark"><div class="window-content">${shellHtml}</div></div></div></body>`
  );
  await page.addScriptTag({ content: paletteBundle });
  const result = await page.evaluate(
    async ({ pinUrl }) => {
      window.CONFIG = {
        statusEffects: ["flat-footed", "vulnerable", "stunned", "bleeding", "dazed"].map(id => ({ id, name: id }))
      };
      window.ui = { notifications: { info() {}, warn() {}, error() {} } };
      const list = Array.from({ length: 60 }, (_, i) => ({
        id: `c${i}`,
        hidden: false,
        actor: { id: `a${i}`, type: "agent", isOwner: true, statuses: new Set(), getFlag: () => null }
      }));
      list.get = id => list.find(x => x.id === id) ?? null;
      const combat = { id: "fight-60", combatants: list };
      window.game = {
        user: { isGM: true },
        settings: { get: () => [] },
        i18n: { localize: k => k },
        combat,
        combats: { get: id => (id === combat.id ? combat : null) }
      };
      const root = document.getElementById("gc-console-60");
      window.SC2ConsolePalette.mountOrderPalettes(root, combat);
      const { pinConsoleTurnBar, revealActingRow } = await import(pinUrl);
      pinConsoleTurnBar(document.querySelector(".gc-panels"));
      const revealed = revealActingRow(root, "fight-60:1:45:c45");
      const rows = [...document.querySelectorAll(".gc-combat-rows > li:not(.gc-combat-head)")];
      const maxRowHeight = Math.max(...rows.map(r => Math.round(r.getBoundingClientRect().height)));
      const actingRect = rows[45].getBoundingClientRect();
      const bodyRect = document.querySelector(".gc-console-body").getBoundingClientRect();
      return {
        rowCount: rows.length,
        condCount: document.querySelectorAll('.gc-combat-rows button[data-action="openConditions"]').length,
        maxRowHeight,
        revealed,
        actingInView: actingRect.top >= bodyRect.top - 2 && actingRect.bottom <= bodyRect.bottom + 2
      };
    },
    { pinUrl: uiModuleUrl("module/apps/gc/console-view.mjs") }
  );
  expect(result.rowCount).toBe(60);
  expect(result.condCount).toBe(60);
  expect(result.maxRowHeight).toBeLessThanOrEqual(42);
  expect(result.revealed).toBe(true);
  expect(result.actingInView).toBe(true);
});

async function setupActivePicker(page) {
  await page.setViewportSize({ width: 1366, height: 900 });
  const env = createEnvironment();
  const renderConsole = (statuses, timedLabel = "2 rounds") => {
    const names = {
      prone: "Prone",
      sprawled: "Sprawled",
      "shaken-1": "Shaken I",
      blind: "Blind"
    };
    const tags = statuses.map(id => ({
      id,
      name: names[id] ?? id,
      left: id === "blind" ? timedLabel : "",
      remove: `Remove ${names[id] ?? id}`
    }));
    const extraCount = tags.length > 1 ? tags.length - 1 : 0;
    const extraList = tags
      .slice(1)
      .map(t => (t.left ? `${t.name} · ${t.left}` : t.name))
      .join(", ");
    const combatCtx = makeCombatContext({ connectedPlayer: false, weaponCount: 1, combatantCount: 6 });
    combatCtx.combat.mobs = [];
    combatCtx.combat.acting.id = "c0";
    combatCtx.combat.acting.name = "Bracken — Animal Partner";
    combatCtx.combat.acting.conditionTags = tags;
    combatCtx.combat.acting.conditionsMoreCount = extraCount;
    combatCtx.combat.acting.conditionsMoreLabel = extraCount
      ? `${extraCount} more conditions: ${extraList}. Open conditions picker`
      : "";
    combatCtx.combat.acting.conditionsMoreTip = combatCtx.combat.acting.conditionsMoreLabel;
    const combatHtml = env.render("systems/spycraft2/templates/apps/gc-console-combat.hbs", combatCtx, {
      root: combatCtx
    });
    return makeShellHtml({ compact: true, combatHtml, narrow: false });
  };

  const initialHtml = renderConsole(["prone", "sprawled", "shaken-1", "blind"]);
  await page.setContent(
    `<body class="theme-dark"><style>*{box-sizing:border-box} body{margin:0} img{display:block} li{margin:0 0 4px} .application{width:480px;height:752px;display:flex;flex-direction:column} .window-content{flex:1;min-height:0;overflow:hidden;display:flex;flex-direction:column} ${css}</style><div id="interface" class="theme-dark"><div id="gc-console-active" class="application spycraft2 gc-console gc-missions sidebar-popout theme-dark"><div class="window-content">${initialHtml}</div></div></div></body>`
  );
  await page.addScriptTag({ content: paletteBundle });
  await page.exposeFunction("renderUpdatedConsole", statuses => renderConsole(statuses));

  await page.evaluate(async () => {
    window.__undoPosts = [];
    window.__warns = [];
    window.CONFIG = {
      statusEffects: [
        { id: "flat-footed", name: "Flat-footed" },
        { id: "vulnerable", name: "Vulnerable" },
        { id: "stunned", name: "Stunned" },
        { id: "bleeding", name: "Bleeding" },
        { id: "dazed", name: "Dazed" },
        { id: "prone", name: "Prone" },
        { id: "sprawled", name: "Sprawled" },
        { id: "shaken-1", name: "Shaken I" },
        { id: "blind", name: "Blind" }
      ],
      specialStatusEffects: { DEFEATED: "dead" }
    };
    window.foundry = { utils: { hasProperty: () => false, randomID: () => "id-1" } };
    window.ui = {
      notifications: {
        info() {},
        warn(m) {
          window.__warns.push(String(m));
        },
        error(m) {
          window.__warns.push(String(m));
        }
      }
    };
    window.ChatMessage = {
      getWhisperRecipients: () => [{ id: "gm1" }],
      create: async data => {
        window.__undoPosts.push(data);
        return { id: `undo-${window.__undoPosts.length}`, flags: data.flags ?? {}, update: async () => {} };
      }
    };
    const makeEffect = (id, status, duration = null) => ({
      id,
      name: status,
      active: true,
      disabled: false,
      isSuppressed: false,
      statuses: new Set([status]),
      changes: [],
      ...(duration ? { duration } : {}),
      toObject() {
        return {
          _id: this.id,
          name: this.name,
          statuses: [...this.statuses],
          changes: [],
          ...(this.duration ? { duration: structuredClone(this.duration) } : {})
        };
      }
    });
    const actor = {
      id: "a0",
      uuid: "Actor.a0",
      name: "Bracken — Animal Partner",
      type: "agent",
      isOwner: true,
      statuses: new Set(["prone", "sprawled", "shaken-1", "blind"]),
      effects: [
        makeEffect("eff-prone", "prone"),
        makeEffect("eff-sprawled", "sprawled"),
        makeEffect("eff-shaken", "shaken-1"),
        makeEffect("eff-blind", "blind", { value: 2, label: "2 rounds", expired: false })
      ],
      system: {},
      flags: { spycraft2: {} },
      getFlag: () => null,
      toObject() {
        return {
          system: structuredClone(this.system),
          flags: structuredClone(this.flags),
          effects: this.effects.map(e => e.toObject())
        };
      },
      async deleteEmbeddedDocuments(_, ids) {
        for (const eid of ids) {
          const idx = this.effects.findIndex(e => e.id === eid);
          if (idx >= 0) {
            for (const s of this.effects[idx].statuses) this.statuses.delete(s);
            this.effects.splice(idx, 1);
          }
        }
        const html = await window.renderUpdatedConsole([...this.statuses]);
        document.querySelector("#gc-console-active .window-content").innerHTML = html;
        window.SC2ConsolePalette.mountOrderPalettes(document.getElementById("gc-console-active"), window.game.combat);
      }
    };
    const list = [
      {
        id: "c0",
        name: "Bracken — Animal Partner",
        hidden: false,
        actor
      }
    ];
    list.get = id => list.find(x => x.id === id) ?? null;
    const combat = { id: "fight-active", combatants: list, turns: list };
    const combats = [combat];
    combats.get = id => (id === combat.id ? combat : null);
    window.game = {
      user: { id: "gm1", isGM: true },
      settings: { get: (_, k) => (k === "conditionFavorites" ? [] : false) },
      i18n: { localize: k => k },
      combat,
      combats
    };
    window.SC2ConsolePalette.mountOrderPalettes(document.getElementById("gc-console-active"), combat);
  });
}

test("#854 stale active condition explains why removal did nothing", async ({ page }) => {
  await setupActivePicker(page);
  const more = page.locator('[data-action="actingConditions"]');
  await more.click();
  await page.evaluate(() => window.game.combat.combatants[0].actor.statuses.delete("prone"));
  await page.locator('[data-active-condition-id="prone"]').click();
  expect(await page.evaluate(() => window.__warns)).toEqual(["Prone is no longer active."]);
  await expect(page.locator('[data-active-condition-id="prone"]')).toHaveCount(0);
  expect(await page.evaluate(() => window.__undoPosts)).toEqual([]);
});

test("#854 +N delegates each click once and toggles the picker", async ({ page }) => {
  await setupActivePicker(page);
  const more = page.locator('[data-action="actingConditions"]');
  await more.click();
  await expect(page.locator(".sc2-drawer")).toBeVisible();
  await more.click();
  await expect(page.locator(".sc2-drawer")).toHaveCount(0);
  expect(await page.evaluate(() => window.actingClicks)).toBe(2);
});

test("#839 acting +N picker preserves Undo and keyboard focus through the final removal", async ({ page }) => {
  await setupActivePicker(page);
  // 1) Row's own Conditions button does NOT show "Active now" or Prone/Sprawled in general groups.
  const rowCondBtn = page.locator('.gc-combat-rows button[data-action="openConditions"][data-combatant="c0"]');
  await rowCondBtn.click();
  const drawer = page.locator(".sc2-drawer");
  await expect(drawer).toBeVisible();
  await expect(drawer.locator(".sc2-condition-active")).toHaveCount(0);
  await expect(drawer.locator('.sc2-condition-list button[data-condition-id="prone"]')).toHaveCount(0);
  await expect(drawer.locator('.sc2-condition-list button[data-condition-id="sprawled"]')).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);

  // 2) Acting "+N" button opens the picker with "Active now" first, containing Prone, Sprawled, Shaken I, and timed Blind.
  const actingMoreBtn = page.locator('button[data-action="actingConditions"][data-combatant="c0"]');
  await actingMoreBtn.click();
  await expect(drawer).toBeVisible();
  const activeGroup = drawer.locator(".sc2-condition-active");
  await expect(activeGroup).toBeVisible();
  await expect(activeGroup.getByRole("button", { name: "Remove Prone" })).toHaveText("Prone");
  await expect(activeGroup.getByRole("button", { name: "Remove Sprawled" })).toHaveText("Sprawled");
  await expect(activeGroup.getByRole("button", { name: "Remove Shaken I" })).toHaveText("Shaken I");
  await expect(activeGroup.getByRole("button", { name: "Remove Blind" })).toHaveText("Blind · 2 rounds");

  // 3) Remove Prone by mouse -> picker stays open, Undo posted, focus moves to next button (Sprawled).
  await activeGroup.getByRole("button", { name: "Remove Prone" }).click();
  await expect(drawer).toBeVisible();
  await expect(activeGroup.getByRole("button", { name: "Remove Prone" })).toHaveCount(0);
  await expect(activeGroup.getByRole("button", { name: "Remove Sprawled" })).toBeFocused();

  // 4) Remove Sprawled by keyboard (Enter) -> picker stays open, Undo posted, focus moves to Shaken I.
  await page.keyboard.press("Enter");
  await expect(drawer).toBeVisible();
  await expect(activeGroup.getByRole("button", { name: "Remove Sprawled" })).toHaveCount(0);
  await expect(activeGroup.getByRole("button", { name: "Remove Shaken I" })).toBeFocused();

  // 5) Remove Shaken I by keyboard -> only Blind remains so "+N" disappears from acting block; picker stays open, focus moves to Blind.
  await page.keyboard.press("Enter");
  await expect(drawer).toBeVisible();
  await expect(page.locator('button[data-action="actingConditions"]')).toHaveCount(0);
  await expect(activeGroup.getByRole("button", { name: "Remove Blind" })).toBeFocused();

  // 6) The last removal keeps Escape inside the picker until it returns focus to the live row.
  await page.keyboard.press("Enter");
  await expect(drawer).toBeVisible();
  await expect(drawer.locator(".sc2-condition-active")).toHaveCount(0);
  await expect(drawer.getByRole("searchbox")).toBeFocused();
  await page.evaluate(() => {
    window.menuOpened = false;
    window.addEventListener("keydown", event => {
      if (event.key === "Escape") window.menuOpened = true;
    });
  });

  // Verify Undo messages were created with the actingClearCondition wording for every removal.
  const undoLabels = await page.evaluate(() => window.__undoPosts.map(p => p.flags?.spycraft2?.undo?.label ?? ""));
  expect(undoLabels).toEqual([
    "Remove Prone: Bracken — Animal Partner",
    "Remove Sprawled: Bracken — Animal Partner",
    "Remove Shaken I: Bracken — Animal Partner",
    "Remove Blind: Bracken — Animal Partner"
  ]);
  expect(await page.evaluate(() => window.__warns)).toEqual([]);

  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  await expect(rowCondBtn).toBeFocused();
  expect(await page.evaluate(() => window.menuOpened)).toBe(false);
});
