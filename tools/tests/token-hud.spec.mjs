import { test, expect } from "@playwright/test";
import { buildSync } from "esbuild";
import { systemCss } from "../lib/system-css.mjs";

const bundle = buildSync({
  stdin: {
    contents:
      'export {installTokenHud} from "./module/apps/token-hud.mjs"; export {hudActionsFor, aimUnavailable} from "./module/sheets/actor-sheet.mjs";',
    resolveDir: process.cwd()
  },
  bundle: true,
  format: "iife",
  globalName: "Hud",
  write: false
}).outputFiles[0].text;
for (const theme of ["light", "dark"])
  test("native HUD, tracker and keyboard palette in " + theme, async ({ page }) => {
    await page.setViewportSize({ width: 800, height: 600 });
    await page.setContent(
      `<body class="theme-${theme}"><style>${systemCss()}</style><div id="interface" class="theme-${theme}"><div id="token-hud" style="position:absolute;bottom:2px;right:2px;width:40px;height:40px"></div></div><div class="combatant" data-combatant-id="c"><div class="token-name"></div></div>`
    );
    await page.evaluate(() => {
      window.foundry = {
        applications: {
          api: { ApplicationV2: class {}, HandlebarsApplicationMixin: x => x },
          sheets: { ActorSheetV2: class {} }
        }
      };
      window.Hooks = { on: (event, fn) => (window[event] = fn) };
      window.ui = { notifications: { warn: message => (window.warning = message) } };
      window.game = {
        user: { isGM: false, id: "player" },
        settings: { get: (_, key) => (key === "conditionFavorites" ? [] : false), register: () => {} },
        i18n: { localize: id => id },
        combats: []
      };
      window.CONFIG = {
        statusEffects: [
          "flat-footed",
          "vulnerable",
          "stunned",
          "bleeding",
          "dazed",
          "bound",
          "baffled",
          "shaken-1",
          "shaken-2"
        ].map(id => ({ id, name: id }))
      };
      window.ChatMessage = { create: () => {} };
      const w = { id: "w", type: "weapon", name: "Test weapon", system: { equipped: true, proficiency: "handgun" } };
      window.actor = {
        isOwner: true,
        type: "agent",
        uuid: "Actor.a",
        system: {},
        items: [w],
        statuses: new Set(),
        effects: [],
        weaponAttack: () => ({ total: 6, trained: false }),
        async createEmbeddedDocuments(_, rows) {
          const effect = { ...rows[0], id: "e", statuses: new Set(rows[0].statuses) };
          this.effects.push(effect);
          this.statuses.add(rows[0].statuses[0]);
          return [effect];
        }
      };
      window.app = { document: { actor: window.actor, id: "t" } };
      window.actor.items.get = id => (id === w.id ? w : null);
      window.actor.rollAttack = async (weapon, options, commit) =>
        commit("half", async () => {
          window.attack = [window.actor.type, weapon.id, options.askContext];
          return { id: "attack" };
        });
      window.actor.system.skillTotals = { sneak: { name: "Sneak" } };
      window.actor.rollSkill = async (key, ability, options) => {
        window.skill = [key, options.quick];
      };
    });
    await page.addScriptTag({ content: bundle });
    await page.evaluate(() => {
      window.Hud.installTokenHud(window.Hud);
      window.renderTokenHUD(window.app, document.querySelector("#token-hud"));
    });
    const hud = page.locator(".sc2-token-actions");
    await expect(hud.getByText("Attack +6")).toBeVisible();
    await hud.getByText("Attack +6").click();
    await expect.poll(() => page.evaluate(() => window.attack)).toEqual(["agent", "w", true]);
    await hud.getByText("Skill…").click();
    await hud.getByText("Sneak").click({ modifiers: ["Shift"] });
    await expect.poll(() => page.evaluate(() => window.skill)).toEqual(["sneak", true]);
    await page.keyboard.press("Escape");
    await expect(hud.getByText("Aim", { exact: true })).toHaveAttribute("data-sc2-cost", "SPYCRAFT.ActionTime.full");
    await expect(hud.getByText("Aim", { exact: true })).toHaveAttribute("aria-description", /fight/);
    await expect(hud.getByText(/GC Die|Damage Save|Set posture/)).toHaveCount(0);
    await page.evaluate(() => {
      window.actor.type = "npc";
      window.actor.weaponAttack = () => ({ total: 6, trained: true });
      window.game.user.isGM = true;
      window.renderTokenHUD(window.app, document.querySelector("#token-hud"));
    });
    await expect(hud.getByText("Aim", { exact: true })).toHaveAttribute("data-sc2-cost", "SPYCRAFT.ActionTime.half");
    await expect(hud.getByText(/Damage Save \(DC 10\)/)).toBeVisible();
    await hud.getByText("Attack +6").click();
    await expect.poll(() => page.evaluate(() => window.attack)).toEqual(["npc", "w", true]);
    await expect(hud.getByText("Spend GC Die")).toHaveCount(0);
    await page.evaluate(() => {
      window.game.user.isGM = false;
    });
    await hud.getByText(/Damage Save/).click();
    expect(await page.evaluate(() => window.warning)).toContain("permission");
    await page.evaluate(() => {
      window.game.user.isGM = true;
      window.actor.system.npcType = "special";
      window.renderTokenHUD(window.app, document.querySelector("#token-hud"));
    });
    await expect(hud.getByText("Spend GC Die")).toBeVisible();
    await expect(hud.getByText(/Damage Save/)).toHaveCount(0);
    await page.evaluate(() => {
      window.canvas = {
        tokens: {
          controlled: [
            { id: "a", actor: window.actor },
            { id: "b", actor: window.actor }
          ]
        }
      };
      window.controlToken();
    });
    await hud.getByText("This token only").click();
    await expect(hud.getByText("Applying to 2 selected tokens")).toBeVisible();
    await expect(hud.getByText("Apply bleeding")).toBeVisible();
    await expect(hud.getByText("Remove bleeding")).toBeVisible();
    const expanded = await hud.boundingBox();
    expect(expanded.y + expanded.height).toBeLessThanOrEqual(600);
    await page.evaluate(() => {
      window.canvas.tokens.controlled = [];
      window.controlToken();
    });
    const open = hud.getByRole("button", { name: "Conditions…" });
    await open.focus();
    await page.keyboard.press("Enter");
    const search = page.getByRole("searchbox");
    await expect(search).toBeFocused();
    await expect(page.locator(".sc2-drawer section")).toHaveCount(4);
    for (const selector of [".sc2-token-actions", ".sc2-drawer"]) {
      const rect = await page.locator(selector).boundingBox();
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.y).toBeGreaterThanOrEqual(0);
      expect(rect.x + rect.width).toBeLessThanOrEqual(800);
      expect(rect.y + rect.height).toBeLessThanOrEqual(600);
    }
    expect(
      await hud
        .locator("button")
        .evaluateAll(bs =>
          bs.every(b => parseFloat(getComputedStyle(b).fontSize) >= 13 && b.offsetHeight >= 28 && b.offsetWidth >= 28)
        )
    ).toBe(true);
    await search.fill("bound");
    await page.evaluate(async () => {
      window.renderChatMessageHTML({ id: "unrelated" });
      await new Promise(resolve => requestAnimationFrame(resolve));
    });
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("bound");
    await expect(page.locator(".sc2-condition-row")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(open).toBeFocused();
    await hud.getByRole("button", { name: "Increase Shaken" }).click();
    await expect(page.locator("#sc2-announcements")).toHaveText("Shaken I of IV");
    await open.click();
    await page.getByRole("button", { name: "Apply dazed for a duration" }).click();
    await page.getByText("3 rounds", { exact: true }).click();
    expect(await page.evaluate(() => window.actor.effects.at(-1).duration.value)).toBe(3);
    await page.evaluate(() => {
      window.game.settings.get = (_, key) => (key === "noCanvas" ? true : []);
      window.renderTokenHUD(window.app, document.querySelector("#token-hud"));
      window.renderCombatTracker({ viewed: { combatants: new Map([["c", { actor: window.actor }]]) } }, document.body);
    });
    await expect(hud).toHaveCount(0);
    await expect(page.locator(".token-name").getByRole("button", { name: "Remove dazed" })).toBeVisible();
  });
