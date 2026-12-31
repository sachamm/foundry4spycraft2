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
        utils: { randomID: () => "hudAttackReceipt" },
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
      window.ChatMessage = { create: async () => {} };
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
          window.createActiveEffect(effect);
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
        return true;
      };
    });
    await page.addScriptTag({ content: bundle });
    await page.evaluate(() => {
      window.Hud.installTokenHud(window.Hud);
      window.replaceHud = async (whole = false) => {
        const old = document.querySelector("#token-hud");
        const root = whole ? old.cloneNode(false) : old;
        if (whole) old.replaceWith(root);
        else old.replaceChildren();
        await new Promise(resolve => requestAnimationFrame(resolve));
        window.renderTokenHUD(window.app, root);
      };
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
    const brace = hud.getByText("Brace", { exact: true });
    await expect(brace).toHaveAttribute("data-sc2-cost", "SPYCRAFT.ActionTime.half");
    await expect(brace).toHaveAttribute("aria-pressed", "false");
    await expect(brace).toHaveAttribute("aria-description", /combat/);
    await expect(hud.getByText(/GC Die|Damage Save|Set posture/)).toHaveCount(0);
    await page.evaluate(() => {
      const a = window.actor,
        other = { id: "other", actor: { uuid: "other" } };
      const c = (window.ready = {
        id: "c",
        tokenId: "t",
        actor: a,
        isOwner: true,
        flags: { spycraft2: { actions: { round: 1, used: 2 } } },
        async update(p) {
          this.flags.spycraft2.readiedTriggered.used = p["flags.spycraft2.readiedTriggered.used"];
          this.flags.spycraft2.readiedTriggered.hudAttackId = p["flags.spycraft2.readiedTriggered.hudAttackId"];
        }
      });
      const fight =
        (c.parent =
        a.participatingCombat =
        window.game.combat =
          { id: "fight", started: true, round: 1, turn: 0, combatant: other, combatants: [c, other] });
      fight.combatants.get = id => fight.combatants.find(x => x.id === id);
      window.game.combats = [fight];
      window.game.combats.get = () => fight;
      window.updateCombat(fight);
    });
    await expect(hud.getByText("Attack +6")).toHaveAttribute("aria-disabled", "true");
    for (const action of ["Attack +6", "Skill…", "Finish readied action"]) {
      await page.evaluate(() => {
        window.ready.flags.spycraft2.readiedTriggered = { round: 1, turn: 0 };
        window.updateCombatant(window.ready);
      });
      await expect(hud.getByText(/Half actions left 1/)).toBeVisible();
      await hud.getByText(action, { exact: true }).click();
      if (action === "Skill…") await hud.getByText("Sneak").click();
      await expect.poll(() => page.evaluate(() => window.ready.flags.spycraft2.readiedTriggered.used)).toBe(true);
      if (action === "Attack +6")
        expect(await page.evaluate(() => window.ready.flags.spycraft2.readiedTriggered.hudAttackId)).toBe(
          "hudAttackReceipt"
        );
      expect(await page.evaluate(() => window.ready.flags.spycraft2.actions.used)).toBe(2);
    }
    await page.evaluate(() => {
      window.CONFIG.Token = {
        movement: { actions: { spycraftStandard: { label: "Standard Move" }, spycraftRun: { label: "Run" } } }
      };
      const fight = window.game.combat;
      fight.combatant = window.ready;
      window.ready.flags.spycraft2.actions.used = 1;
      window.app.document.update = async patch => Object.assign(window.app.document, patch);
      window.game.spycraft2 = {
        resourceLocks: {
          async run(_, work) {
            window.createItem({ documentName: "Item", parent: window.actor });
            if (window.advance) fight.turn++;
            if (window.rebind) {
              window.app.document = { ...window.app.document, id: "other" };
              window.renderTokenHUD(window.app, document.querySelector("#token-hud"));
            }
            return work();
          }
        }
      };
      window.updateCombat(fight);
    });
    const move = hud.getByRole("button", { name: /^Move/ });
    await move.click();
    await hud.getByText("Standard Move").press("Enter");
    await expect.poll(() => page.evaluate(() => window.app.document.movementAction)).toBe("spycraftStandard");
    await expect(hud.getByText("Standard Move")).toHaveCount(0);
    await move.click();
    await hud.getByText("Run", { exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.app.document.movementAction)).toBe("spycraftRun");
    await page.evaluate(() => {
      window.advance = true;
    });
    await move.click();
    await hud.getByText("Standard Move").click();
    await expect.poll(() => page.evaluate(() => window.warning)).toMatch(/turn moved/);
    expect(await page.evaluate(() => window.app.document.movementAction)).toBe("spycraftRun");
    await page.evaluate(() => {
      window.advance = false;
      window.rebind = true;
      window.updateCombat(window.game.combat);
    });
    await move.click();
    await hud.getByText("Standard Move").click();
    await expect.poll(() => page.evaluate(() => window.warning)).toMatch(/Reopen/);
    expect(await page.evaluate(() => window.app.document.movementAction)).toBe("spycraftRun");
    await page.evaluate(() => {
      window.app.document.id = "t";
      delete window.game.spycraft2;
      window.game.combat.turn = 0;
      window.updateCombat(window.game.combat);
    });
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.evaluate(() => {
      window.renderTokenHUD(window.app, document.querySelector("#token-hud"));
      window.savedAttack = window.actor.rollAttack;
      window.actor.rollAttack = () =>
        new Promise(resolve => {
          const dialog = document.createElement("div");
          dialog.className = "application dialog spycraft2 sc2-dialog";
          dialog.style.cssText = "position:fixed;left:516px;top:633px;width:263px;height:40px";
          const cancel = document.createElement("button");
          cancel.textContent = "Cancel";
          cancel.style.cssText = "width:100%;height:100%";
          cancel.onclick = () => {
            dialog.remove();
            resolve(null);
          };
          dialog.append(cancel);
          document.body.append(dialog);
          cancel.focus();
        });
    });
    const cancel = page.getByRole("button", { name: "Cancel", exact: true });
    for (const drawer of [false, true]) {
      if (drawer) await hud.getByLabel("Choose a weapon").click();
      await hud.getByText(drawer ? "Test weapon +6" : "Attack +6", { exact: true }).click();
      await expect(cancel).toBeFocused();
      await expect(hud).toBeHidden();
      if (drawer) await page.evaluate(() => window.replaceHud(true));
      await expect(hud).toBeHidden();
      await cancel.click();
      await expect(hud).toBeVisible();
      expect(await page.evaluate(() => window.ready.flags.spycraft2.actions.used)).toBe(1);
    }
    await page.setViewportSize({ width: 800, height: 600 });
    await page.evaluate(() => {
      window.actor.rollAttack = window.savedAttack;
      window.game.combats = [];
      window.game.combat = window.actor.participatingCombat = null;
    });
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
    await hud.getByText("This token only").press("Enter");
    await expect(hud.getByText("Applying to 2 selected tokens")).toBeFocused();
    await expect(hud.getByText("Applying to 2 selected tokens")).toBeVisible();
    await expect(hud.getByText("Apply bleeding")).toBeVisible();
    await expect(hud.getByText("Remove bleeding")).toBeVisible();
    await page.evaluate(() => {
      window.actor.statuses.add("bleeding");
      window.actor.effects.push({
        id: "bleed",
        statuses: new Set(["bleeding"]),
        toObject: () => ({ _id: "bleed", statuses: ["bleeding"] })
      });
      window.actor.deleteEmbeddedDocuments = async (_, ids) => {
        window.actor.effects = window.actor.effects.filter(e => !ids.includes(e.id));
        if (ids.includes("bleed")) window.actor.statuses.delete("bleeding");
      };
      window.updateActor(window.actor);
    });
    const remove = hud.getByText("Remove bleeding", { exact: true });
    await remove.focus();
    await page.evaluate(() => window.updateActor(window.actor));
    await expect(remove).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(() => page.evaluate(() => window.actor.statuses.has("bleeding"))).toBe(false);
    await page.evaluate(async () => {
      document.activeElement.blur();
      await window.replaceHud(true);
    });
    await expect(hud.getByText("Applying to 2 selected tokens")).toBeVisible();
    await page.evaluate(async () => {
      window.canvas.tokens.controlled[1].id = "different";
      await window.replaceHud();
    });
    await expect(hud.getByText("This token only")).toBeVisible();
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
    await page.evaluate(async () => {
      await window.replaceHud();
      window.updateActiveEffect({ parent: window.actor });
      await window.replaceHud(true);
    });
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("bound");
    await expect(page.locator(".sc2-condition-row")).toHaveCount(1);
    await page.evaluate(() => window.updateActor(window.actor));
    await expect(search).toBeFocused();
    await hud.getByText("Edit favorites").click();
    const favorite = hud.getByLabel("Favorite 1");
    await favorite.selectOption("bound");
    await favorite.focus();
    await page.evaluate(() => window.updateActiveEffect({ parent: window.actor }));
    await page.evaluate(() => window.replaceHud(true));
    await expect(favorite).toHaveValue("bound");
    await expect(favorite).toBeFocused();
    await expect(search).toHaveValue("bound");
    await page.keyboard.press("Escape");
    await expect(open).toBeFocused();
    await hud.getByRole("button", { name: "Increase Shaken" }).press("Enter");
    await page.evaluate(async () => {
      await window.replaceHud();
      window.updateActiveEffect({ parent: window.actor });
      await window.replaceHud(true);
      await window.replaceHud();
    });
    await expect(page.locator("#sc2-announcements")).toHaveText("Shaken I of IV");
    await expect(hud.getByLabel("Increase Shaken")).toBeFocused();
    await page.evaluate(async () => {
      const root = document.querySelector("#token-hud");
      for (const [x, y] of [
        [20, 40],
        [32, 60]
      ]) {
        window.canvasPan();
        window.canvasPan();
        root.style.left = x + "px";
        root.style.top = y + "px";
        await new Promise(resolve => requestAnimationFrame(resolve));
        const rect = root.querySelector(".sc2-token-actions").getBoundingClientRect();
        if (rect.left !== x + 46 || rect.top !== y) throw Error("HUD still anchored to the previous camera position");
      }
    });
    await open.click();
    await search.fill("bound");
    await page.evaluate(async () => {
      const other = document.body.appendChild(document.createElement("input"));
      other.id = "outside";
      other.focus();
      await window.replaceHud();
    });
    await expect(page.locator("#outside")).toBeFocused();
    await expect(search).toHaveCount(0);
    for (const change of ["close", "token"]) {
      await open.click();
      await search.fill("bound");
      await page.evaluate(async change => {
        window.canvasPan();
        if (change === "close") window.closeTokenHUD(window.app);
        else window.app.document = { actor: window.actor, id: "other" };
        await window.replaceHud(true);
      }, change);
      await expect(search).toHaveCount(0);
      await expect(hud.locator(":focus")).toHaveCount(0);
    }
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
    const trackerConditions = page.locator(".token-name").getByRole("button", { name: "Conditions", exact: true });
    await expect(trackerConditions).toBeVisible();
    await trackerConditions.click();
    await expect(
      page.locator(".sc2-drawer .sc2-condition-favorites").getByRole("button", { name: "Remove dazed" })
    ).toBeVisible();
  });
