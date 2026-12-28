import { test, expect } from "@playwright/test";
import { buildSync } from "esbuild";
import { systemCss } from "../lib/system-css.mjs";

const bundle = buildSync({
  stdin: {
    contents: 'export { decorateCombatTracker } from "./module/apps/gc/combat.mjs";',
    resolveDir: process.cwd()
  },
  bundle: true,
  format: "iife",
  globalName: "TrackerParity",
  write: false
}).outputFiles[0].text;

for (const theme of ["light", "dark"]) {
  test(`native Combat Tracker rows, pips, disabled reasons and focus survival in ${theme} theme`, async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 600 });
    await page.setContent(`
      <body class="theme-${theme}">
        <style>
          ${systemCss()}
          #combat { width: 300px; padding: 8px; box-sizing: border-box; }
          .combat-tracker { list-style: none; margin: 0; padding: 0; }
          .combatant {
            display: flex;
            flex-direction: row;
            flex-wrap: nowrap;
            align-items: center;
            height: 48px;
            gap: 6px;
            padding: 4px 0;
            box-sizing: border-box;
          }
          .token-image { flex: 0 0 36px; width: 36px; height: 36px; }
          .token-name { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; }
          .combatant-controls { display: flex; gap: 4px; }
          .token-initiative { flex: 0 0 40px; text-align: center; }
        </style>
        <div id="interface" class="theme-${theme}">
          <section id="combat" class="combat-sidebar sidebar-tab theme-${theme}">
            <ol class="combat-tracker"></ol>
          </section>
        </div>
      </body>
    `);

    await page.evaluate(() => {
      window.notices = [];
      window.ui = {
        notifications: {
          info: m => window.notices.push(["info", m]),
          warn: m => window.notices.push(["warn", m]),
          error: m => window.notices.push(["error", m])
        }
      };
      window.foundry = {
        utils: {
          hasProperty: () => false,
          randomID: () => "id-1"
        }
      };
      window.Hooks = { on: () => {}, once: () => {} };
      window.ChatMessage = {
        getWhisperRecipients: () => [{ id: "gm1" }],
        create: async data => ({ id: "undo-1", flags: data.flags ?? {}, update: async () => {} })
      };

      const applyPatch = (obj, patch) => {
        for (const [k, v] of Object.entries(patch ?? {})) {
          const parts = k.split(".");
          let cur = obj;
          for (let i = 0; i < parts.length - 1; i++) {
            cur[parts[i]] ??= {};
            cur = cur[parts[i]];
          }
          cur[parts.at(-1)] = structuredClone(v);
        }
      };
      const mkActor = (id, name, isOwner) => ({
        id,
        uuid: `Actor.${id}`,
        name,
        type: "agent",
        isOwner,
        hasPlayerOwner: true,
        statuses: new Set(),
        effects: new Map(),
        system: { initiative: { total: 4 }, abilities: { int: { mod: 1 } } },
        flags: { spycraft2: {} },
        getFlag(scope, key) {
          return this.flags?.[scope]?.[key];
        },
        async setFlag(scope, key, val) {
          this.flags[scope][key] = structuredClone(val);
        },
        async update(patch) {
          applyPatch(this, patch);
        },
        toObject() {
          return { system: structuredClone(this.system), flags: structuredClone(this.flags) };
        }
      });

      const a1 = mkActor("a1", "Vector", true);
      const a2 = mkActor("a2", "Latch", true);
      const a3 = mkActor("a3", "Guard", false);
      const mkC = (id, actor, initiative, isOwner, flags = {}) => ({
        id,
        uuid: `Combatant.${id}`,
        name: actor.name,
        actor,
        actorId: actor.id,
        initiative,
        isOwner,
        isDefeated: false,
        defeated: false,
        flags: { spycraft2: flags },
        async update(patch) {
          applyPatch(this, patch);
          window.redrawTracker();
        }
      });

      const c1 = mkC("c1", a1, 18, true, {});
      const c2 = mkC("c2", a2, 12, true, { readied: { round: 1, trigger: "guard steps out" } });
      const c3 = mkC("c3", a3, 10, false, {});
      const list = [c1, c2, c3];
      list.get = id => list.find(x => x.id === id) ?? null;
      const combat = {
        id: "fight-1",
        started: true,
        round: 1,
        turn: 0,
        combatants: list,
        turns: list,
        get combatant() {
          return this.turns[this.turn] ?? null;
        }
      };
      for (const c of list) {
        c.parent = combat;
        c.actor.participatingCombat = combat;
      }
      const combats = [combat];
      combats.get = id => (id === combat.id ? combat : null);
      window.game = {
        ready: true,
        user: { id: "p1", isGM: false },
        settings: { get: () => false },
        combat,
        combats,
        messages: new Map(),
        spycraft2: {
          resourceLocks: {
            async run(_, work) {
              return work();
            }
          }
        }
      };

      // Simulate a full Foundry v14 CombatTracker DOM replacement redraw with native token, controls, and initiative columns.
      window.redrawTracker = () => {
        const listEl = document.querySelector("#combat .combat-tracker");
        const rowHtml = (id, name, init) => `
          <li class="combatant" data-combatant-id="${id}">
            <div class="token-image" aria-hidden="true"></div>
            <div class="token-name">
              <strong class="name">${name}</strong>
              <div class="combatant-controls">
                <button type="button" class="combatant-control" aria-label="Toggle Hidden">H</button>
                <button type="button" class="combatant-control" aria-label="Toggle Defeated">D</button>
              </div>
            </div>
            <div class="token-initiative"><span class="initiative">${init}</span></div>
          </li>`;
        listEl.innerHTML = rowHtml("c1", "Vector", 18) + rowHtml("c2", "Latch", 12) + rowHtml("c3", "Guard", 10);
        window.TrackerParity.decorateCombatTracker(document.querySelector("#combat"), window.game.combat);
      };
    });

    await page.addScriptTag({ content: bundle });
    await page.evaluate(() => window.redrawTracker());

    const row1 = page.locator('[data-combatant-id="c1"]');
    const row2 = page.locator('[data-combatant-id="c2"]');
    const row3 = page.locator('[data-combatant-id="c3"]');

    // Acting owned row has 2 pips ("Half action") + Delay + Ready.
    await expect(row1.locator(".sc2-tracker-pip")).toHaveCount(2);
    await expect(row1.locator(".sc2-tracker-pip").nth(0)).toHaveText("Half action");
    await expect(row1.locator(".sc2-tracker-pip").nth(1)).toHaveText("Half action");
    await expect(row1.getByRole("button", { name: "Delay" })).toBeEnabled();
    await expect(row1.getByRole("button", { name: "Ready" })).toBeEnabled();

    // Readied owned row has Trigger readied.
    await expect(row2.getByRole("button", { name: "Trigger readied" })).toBeEnabled();
    await expect(row2.getByRole("button", { name: "Trigger readied" })).toHaveAttribute(
      "data-tooltip",
      /guard steps out/
    );

    // Unowned enemy row has no controls.
    await expect(row3.locator(".spycraft2-tracker-controls")).toHaveCount(0);

    // Layout & typography checks in 300px sidebar width with native non-wrapping row defaults.
    const metrics = await page.evaluate(() => {
      const tracker = document.querySelector("#combat");
      const row = document.querySelector('[data-combatant-id="c1"]');
      const bar = row.querySelector(".spycraft2-tracker-controls");
      const init = row.querySelector(".token-initiative");
      const pip = bar.querySelector(".sc2-tracker-pip");
      const btn = bar.querySelector(".sc2-tracker-btn");
      const pipStyle = getComputedStyle(pip);
      const btnStyle = getComputedStyle(btn);
      const buttons = [...bar.querySelectorAll("button")];
      const clipped = buttons.some(el => el.scrollWidth > el.clientWidth + 1);
      return {
        overflow: tracker.scrollWidth > tracker.clientWidth + 1,
        clipped,
        wrapsBelowInit: bar.getBoundingClientRect().top >= init.getBoundingClientRect().bottom - 1,
        initVisible: init.getBoundingClientRect().right <= tracker.getBoundingClientRect().right + 1,
        pipHeight: pip.getBoundingClientRect().height,
        btnHeight: btn.getBoundingClientRect().height,
        pipFont: parseFloat(pipStyle.fontSize),
        btnFont: parseFloat(btnStyle.fontSize),
        btnBg: btnStyle.backgroundColor
      };
    });
    expect(metrics.overflow).toBe(false);
    expect(metrics.clipped).toBe(false);
    expect(metrics.wrapsBelowInit).toBe(true);
    expect(metrics.initVisible).toBe(true);
    expect(metrics.pipHeight).toBeGreaterThanOrEqual(28);
    expect(metrics.btnHeight).toBeGreaterThanOrEqual(28);
    expect(metrics.pipFont).toBeGreaterThanOrEqual(13);
    expect(metrics.btnFont).toBeGreaterThanOrEqual(13);
    // Light vs dark surface token must actually switch.
    if (theme === "light") expect(metrics.btnBg).toBe("rgb(251, 249, 243)");
    else expect(metrics.btnBg).toBe("rgb(33, 40, 40)");

    // Three-pip row (after a Press) + Delay + Ready must also fit inside 300px without overflow or clipped labels.
    await page.evaluate(() => {
      window.game.combat.turns[0].flags.spycraft2.fluid = { round: 1, modifiers: [], delayed: 0, pressed: true };
      window.redrawTracker();
    });
    await expect(row1.locator(".sc2-tracker-pip")).toHaveCount(3);
    const threePipMetrics = await page.evaluate(() => {
      const tracker = document.querySelector("#combat");
      const bar = document.querySelector('[data-combatant-id="c1"] .spycraft2-tracker-controls');
      const buttons = [...bar.querySelectorAll("button")];
      return {
        overflow: tracker.scrollWidth > tracker.clientWidth + 1,
        clipped: buttons.some(el => el.scrollWidth > el.clientWidth + 1),
        outOfBounds: buttons.some(el => el.getBoundingClientRect().right > tracker.getBoundingClientRect().right + 1)
      };
    });
    expect(threePipMetrics).toEqual({ overflow: false, clipped: false, outOfBounds: false });
    await page.evaluate(() => {
      window.game.combat.turns[0].flags.spycraft2.fluid = { round: 1, modifiers: [], delayed: 0, pressed: false };
      window.redrawTracker();
    });
    await expect(row1.locator(".sc2-tracker-pip")).toHaveCount(2);

    // Clicking pip index 1 with zero spent marks both pip 0 and pip 1 spent; clicking pip 1 again refunds pip 1.
    const pip1 = row1.locator('.sc2-tracker-pip[data-index="1"]');
    await pip1.click();
    await expect(row1.locator('.sc2-tracker-pip[data-index="0"]')).toHaveAttribute("aria-pressed", "true");
    await expect(row1.locator('.sc2-tracker-pip[data-index="1"]')).toHaveAttribute("aria-pressed", "true");
    await row1.locator('.sc2-tracker-pip[data-index="1"]').click();
    await expect(row1.locator('.sc2-tracker-pip[data-index="0"]')).toHaveAttribute("aria-pressed", "true");
    await expect(row1.locator('.sc2-tracker-pip[data-index="1"]')).toHaveAttribute("aria-pressed", "false");
    // Refund pip 0 back to zero spent before the focus-survival test below.
    await row1.locator('.sc2-tracker-pip[data-index="0"]').click();
    await expect(row1.locator('.sc2-tracker-pip[data-index="0"]')).toHaveAttribute("aria-pressed", "false");

    // Focus pip 0 via keyboard, press Enter -> triggers redraw -> focus survives on pip 0!
    const pip0 = row1.locator('.sc2-tracker-pip[data-index="0"]');
    await pip0.focus();
    await page.keyboard.press("Enter");
    await expect(row1.locator('.sc2-tracker-pip[data-index="0"]')).toHaveAttribute("aria-pressed", "true");
    const focusedAfterPip = await page.evaluate(() => ({
      action: document.activeElement?.dataset?.action ?? "",
      index: document.activeElement?.dataset?.index ?? "",
      combatant: document.activeElement?.dataset?.combatant ?? ""
    }));
    expect(focusedAfterPip).toEqual({ action: "trackerTogglePip", index: "0", combatant: "c1" });

    // After spending 1 half action, Delay and Ready are disabled with reasons.
    await expect(row1.getByRole("button", { name: "Delay" })).toBeDisabled();
    await expect(row1.getByRole("button", { name: "Delay" })).toHaveAttribute("aria-description", /spent an action/i);
    await expect(row1.getByRole("button", { name: "Ready" })).toBeDisabled();
    await expect(row1.getByRole("button", { name: "Ready" })).toHaveAttribute("aria-description", /full action/i);

    // If focus rested on Ready and a redraw disables it, focus moves safely to an enabled control (not document.body).
    await pip0.click(); // refund back to 0 spent so Ready is enabled again
    await expect(row1.getByRole("button", { name: "Ready" })).toBeEnabled();
    await row1.getByRole("button", { name: "Ready" }).focus();
    await page.evaluate(() => {
      window.game.combat.turns[0].flags.spycraft2.actions = { round: 1, used: 1, sources: ["Move"] };
      window.redrawTracker();
    });
    const fallbackFocus = await page.evaluate(() => ({
      tag: document.activeElement?.tagName ?? "",
      action: document.activeElement?.dataset?.action ?? "",
      disabled: document.activeElement?.disabled ?? null
    }));
    expect(fallbackFocus).toEqual({ tag: "BUTTON", action: "trackerTogglePip", disabled: false });

    // Leaving the tracker to document.body (e.g. clicking the canvas) must NOT pull focus back on a later redraw.
    await page.evaluate(() => {
      document.activeElement?.blur?.();
    });
    await page.evaluate(() => window.redrawTracker());
    const afterBlurRedraw = await page.evaluate(() => document.activeElement?.tagName ?? "");
    expect(afterBlurRedraw).toBe("BODY");
  });
}
