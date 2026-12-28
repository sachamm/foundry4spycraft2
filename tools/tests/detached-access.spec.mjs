import { test, expect } from "@playwright/test";
import { buildSync } from "esbuild";
import { systemCss } from "../lib/system-css.mjs";

const bundle = buildSync({
  stdin: {
    contents: `
      export { installTokenHud, focusCanvas, syncHudToolbar } from "./module/apps/token-hud.mjs";
      export { hudActionsFor, aimUnavailable } from "./module/sheets/actor-sheet.mjs";
      export {
        attachKeybindingDocument,
        openControlledTokenHud,
        pressNewestCard,
        registerKeybindings
      } from "./module/apps/keybindings.mjs";
      export { installFocusReturn } from "./module/apps/focus-return.mjs";
      export { installTooltipDocument } from "./module/apps/ui-tooltips.mjs";
      export { announce } from "./module/announcements.mjs";
    `,
    resolveDir: process.cwd()
  },
  bundle: true,
  format: "iife",
  globalName: "W64",
  write: false
}).outputFiles[0].text;

for (const theme of ["light", "dark"]) {
  test(`keyboard-only Token HUD: one Tab stop, arrow keys, staged Escape to canvas (${theme})`, async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 640 });
    await page.setContent(`
      <body class="theme-${theme}">
        <style>${systemCss()}</style>
        <canvas id="board" width="400" height="300"></canvas>
        <div id="interface" class="theme-${theme}">
          <div id="token-hud" style="position:absolute;top:40px;left:40px;width:40px;height:40px"></div>
        </div>
      </body>
    `);
    await page.evaluate(() => {
      const hooks = new Map();
      window.Hooks = {
        on: (ev, fn) => {
          if (!hooks.has(ev)) hooks.set(ev, []);
          hooks.get(ev).push(fn);
        },
        once: () => {},
        off: (ev, fn) => {
          const list = hooks.get(ev);
          if (list)
            hooks.set(
              ev,
              list.filter(f => f !== fn)
            );
        },
        callAll: (ev, ...args) => {
          for (const fn of hooks.get(ev) ?? []) fn(...args);
        }
      };
      window.foundry = {
        utils: { randomID: () => "hudId" },
        applications: {
          api: { ApplicationV2: class {}, HandlebarsApplicationMixin: x => x },
          sheets: { ActorSheetV2: class {} }
        }
      };
      window.notices = [];
      window.ui = {
        notifications: {
          info: m => window.notices.push(m),
          warn: m => window.notices.push(m)
        }
      };
      const bindings = new Map();
      window.game = {
        user: { isGM: false, id: "p1" },
        settings: { get: (_, k) => (k === "conditionFavorites" ? [] : false), register: () => {} },
        i18n: { localize: id => id },
        combats: [],
        keybindings: {
          register: (ns, id, spec) => bindings.set(`${ns}.${id}`, spec),
          get: (ns, id) => bindings.get(`${ns}.${id}`)?.editable ?? []
        }
      };
      window.CONFIG = {
        statusEffects: ["flat-footed", "vulnerable", "stunned", "bleeding", "dazed", "shaken-1"].map(id => ({
          id,
          name: id
        }))
      };
      const weapon = { id: "w1", type: "weapon", name: "Beretta", system: { equipped: true, proficiency: "handgun" } };
      window.actor = {
        isOwner: true,
        type: "agent",
        uuid: "Actor.a",
        system: { skillTotals: { sneak: { name: "Sneak" } } },
        items: [weapon],
        statuses: new Set(),
        effects: [],
        weaponAttack: () => ({ total: 5, trained: true })
      };
      window.actor.items.get = id => (id === "w1" ? weapon : null);
      window.hudClosed = false;
      const hudRoot = document.getElementById("token-hud");
      window.hudApp = {
        document: { actor: window.actor, id: "tok1" },
        element: hudRoot,
        rendered: false,
        object: null,
        bind(token) {
          this.object = token;
          this.rendered = true;
          window.Hooks.callAll("renderTokenHUD", this, hudRoot);
        },
        close() {
          this.rendered = false;
          window.hudClosed = true;
          window.Hooks.callAll("closeTokenHUD", this);
        }
      };
      window.token = { id: "tok1", actor: window.actor };
      window.canvas = {
        ready: true,
        tokens: { controlled: [window.token] },
        hud: { token: window.hudApp },
        app: { canvas: document.getElementById("board") }
      };
    });
    await page.addScriptTag({ content: bundle });
    await page.evaluate(() => {
      window.W64.installTokenHud(window.W64);
      window.W64.registerKeybindings({ openConsole: () => {} });
    });

    // Open HUD via keybinding helper
    await page.evaluate(() => window.W64.openControlledTokenHud());
    const toolbar = page.locator('.sc2-token-actions[role="toolbar"]');
    await expect(toolbar).toBeVisible();

    // Exactly one Tab stop (one tabindex="0", rest tabindex="-1")
    const tabCounts = await toolbar.evaluate(el => {
      const buttons = [...el.querySelectorAll("button")].filter(b => !b.closest(".sc2-drawer"));
      return {
        total: buttons.length,
        zeros: buttons.filter(b => b.getAttribute("tabindex") === "0").length,
        negOnes: buttons.filter(b => b.getAttribute("tabindex") === "-1").length
      };
    });
    expect(tabCounts.total).toBeGreaterThan(3);
    expect(tabCounts.zeros).toBe(1);
    expect(tabCounts.negOnes).toBe(tabCounts.total - 1);

    // ArrowRight moves roving tabindex and focus
    const firstLabel = await page.evaluate(() => document.activeElement?.textContent?.trim());
    await page.keyboard.press("ArrowRight");
    const secondLabel = await page.evaluate(() => document.activeElement?.textContent?.trim());
    expect(secondLabel).not.toBe(firstLabel);
    expect(
      await toolbar.evaluate(
        el => [...el.querySelectorAll("button")].filter(b => b.getAttribute("tabindex") === "0").length
      )
    ).toBe(1);

    // Open Conditions submenu via keyboard, then staged Escape:
    // 1st Escape closes submenu and focuses Conditions button; HUD stays open
    const conditionsBtn = toolbar.getByRole("button", { name: "Conditions…" });
    await conditionsBtn.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".sc2-drawer")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".sc2-drawer")).toHaveCount(0);
    await expect(conditionsBtn).toBeFocused();
    await expect(toolbar).toBeVisible();

    // 2nd Escape closes HUD and returns focus to the canvas
    await page.keyboard.press("Escape");
    await expect.poll(() => page.evaluate(() => window.hudClosed)).toBe(true);
    await expect(page.locator("#board")).toBeFocused();
  });

  test(`detached second document: once-per-doc listeners, chat roots, announcements, dialog focus return across redraw (${theme})`, async ({
    page
  }) => {
    await page.setViewportSize({ width: 960, height: 640 });
    await page.setContent(`
      <body class="theme-${theme}">
        <style>${systemCss()}</style>
        <iframe id="detached-frame" width="600" height="400"></iframe>
      </body>
    `);
    await page.evaluate(() => {
      const hooks = new Map();
      window.Hooks = {
        on: (ev, fn) => {
          if (!hooks.has(ev)) hooks.set(ev, []);
          hooks.get(ev).push(fn);
        },
        once: () => {},
        off: (ev, fn) => {
          const list = hooks.get(ev);
          if (list)
            hooks.set(
              ev,
              list.filter(f => f !== fn)
            );
        },
        callAll: (ev, ...args) => {
          for (const fn of hooks.get(ev) ?? []) fn(...args);
        }
      };
      window.foundry = {
        utils: { randomID: () => "detId" },
        applications: {
          api: { ApplicationV2: class {}, HandlebarsApplicationMixin: x => x },
          sheets: { ActorSheetV2: class {} },
          instances: new Map()
        }
      };
      window.notices = [];
      window.ui = {
        notifications: {
          info: m => window.notices.push(m),
          warn: m => window.notices.push(m)
        }
      };
      window.game = {
        user: { isGM: false, id: "p1" },
        messages: new Map([
          ["m1", { id: "m1", timestamp: Date.now(), author: { id: "p1", isGM: false }, speaker: { alias: "Viper" } }]
        ]),
        keybindings: {
          register: () => {},
          get: (_ns, id) => (id === "testDetached" ? [{ key: "KeyJ", modifiers: ["Alt"] }] : [])
        }
      };
    });
    await page.addScriptTag({ content: bundle });

    const result = await page.evaluate(async () => {
      const frame = document.getElementById("detached-frame");
      const doc = frame.contentDocument;
      const win = frame.contentWindow;
      doc.body.innerHTML = `
        <div id="detached-sheet" class="application spycraft2">
          <div class="window-content">
            <button type="button" class="sc2-action" data-action="rollAttack" data-item-id="w1">Attack</button>
            <select id="detached-select"><option value="a">A</option></select>
          </div>
        </div>
        <div id="chat-popout" class="application">
          <ol class="chat-log">
            <li data-message-id="m1">
              <button type="button" class="sc2-primary-action" data-roll-control="resolve">Resolve</button>
            </li>
          </ol>
        </div>
      `;
      window.ui.chat = { popout: { element: doc.getElementById("chat-popout") } };

      // 1. Detached keybinding listener installed once, fires once, and detached chat root works
      let shortcutFires = 0;
      const handlers = [{ id: "testDetached", restricted: false, onDown: () => (++shortcutFires, true) }];
      window.W64.attachKeybindingDocument(doc, handlers);
      window.W64.attachKeybindingDocument(doc, handlers);
      const select = doc.getElementById("detached-select");
      select.focus();
      select.dispatchEvent(
        new win.KeyboardEvent("keydown", { code: "KeyJ", altKey: true, bubbles: true, cancelable: true })
      );

      let cardPressed = false;
      doc.querySelector('[data-roll-control="resolve"]').addEventListener("click", () => (cardPressed = true));
      const pressed = window.W64.pressNewestCard("button.sc2-primary-action[data-roll-control]");

      // 2. Polite status announcement in detached document
      window.W64.announce("Attack resolved.", { key: "det:1", doc });
      await new Promise(r => win.setTimeout(r, 60));
      const liveText = doc.getElementById("sc2-announcements")?.textContent ?? "";
      const liveRole = doc.getElementById("sc2-announcements")?.getAttribute("role") ?? "";

      // 3. Focus return across a redraw while a dialog is open in the detached document
      window.W64.installFocusReturn(doc);
      window.W64.installTooltipDocument(doc);
      const opener = doc.querySelector('[data-action="rollAttack"]');
      opener.focus();
      opener.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));

      const dialogEl = doc.createElement("div");
      dialogEl.className = "application dialog spycraft2 sc2-dialog";
      const okBtn = doc.createElement("button");
      okBtn.textContent = "OK";
      dialogEl.append(okBtn);
      doc.body.append(dialogEl);
      const dialogApp = { element: dialogEl };
      window.Hooks.callAll("renderDialogV2", dialogApp, dialogEl, {}, { isFirstRender: true });
      okBtn.focus();

      // Redraw the sheet while the dialog is open (replacing the opener button)
      const replacement = doc.createElement("button");
      replacement.type = "button";
      replacement.className = "sc2-action";
      replacement.dataset.action = "rollAttack";
      replacement.dataset.itemId = "w1";
      replacement.textContent = "Attack (redrawn)";
      opener.replaceWith(replacement);

      // Close dialog and wait for focus return
      dialogEl.remove();
      window.Hooks.callAll("closeDialogV2", dialogApp);
      await new Promise(r => win.setTimeout(r, 60));
      const focusedReplacement = doc.activeElement === replacement;

      // 4. Unloading the detached window releases its keybinding listener
      win.dispatchEvent(new win.Event("pagehide"));
      select.dispatchEvent(
        new win.KeyboardEvent("keydown", { code: "KeyJ", altKey: true, bubbles: true, cancelable: true })
      );

      return { shortcutFires, pressed, cardPressed, liveText, liveRole, focusedReplacement };
    });

    expect(result.shortcutFires).toBe(1);
    expect(result.pressed).toBe(true);
    expect(result.cardPressed).toBe(true);
    expect(result.liveRole).toBe("status");
    expect(result.liveText).toBe("Attack resolved.");
    expect(result.focusedReplacement).toBe(true);
  });

  test(`forced-colors and high-contrast distinguish pressed, focused, unknown and disabled states (${theme})`, async ({
    page
  }) => {
    await page.setViewportSize({ width: 800, height: 400 });
    await page.emulateMedia({ forcedColors: "active", contrast: "more" });
    await page.setContent(`
      <body class="theme-${theme}">
        <style>${systemCss()}</style>
        <div class="spycraft2 sc2-hud-tools" style="padding:16px">
          <button type="button" id="resting" class="sc2-action">Resting</button>
          <button type="button" id="pressed" class="sc2-action" aria-pressed="true">Pressed</button>
          <button type="button" id="focused" class="sc2-action">Focused</button>
          <button type="button" id="disabled" class="sc2-action" aria-disabled="true">Disabled</button>
        </div>
        <div class="spycraft2 sc2-modifier-pills" style="padding:16px">
          <button type="button" id="unknown" class="sc2-modifier-pill" data-unknown="true">Unknown</button>
        </div>
      </body>
    `);
    // Trigger :focus-visible via keyboard Tab to #focused
    await page.locator("#pressed").focus();
    await page.keyboard.press("Tab");
    await expect(page.locator("#focused")).toBeFocused();

    const styles = await page.evaluate(() => {
      const read = id => {
        const s = getComputedStyle(document.getElementById(id));
        return {
          color: s.color,
          bg: s.backgroundColor,
          borderStyle: s.borderTopStyle,
          borderWidth: s.borderTopWidth,
          borderColor: s.borderTopColor,
          outlineStyle: s.outlineStyle,
          outlineWidth: s.outlineWidth,
          fontStyle: s.fontStyle,
          fontWeight: s.fontWeight
        };
      };
      return {
        resting: read("resting"),
        pressed: read("pressed"),
        focused: read("focused"),
        unknown: read("unknown"),
        disabled: read("disabled")
      };
    });

    // Each of the 4 states must have a distinct visual signature from resting and from each other
    const sig = s => JSON.stringify(s);
    const states = [styles.resting, styles.pressed, styles.focused, styles.unknown, styles.disabled];
    expect(new Set(states.map(sig)).size).toBe(5);
    // Specific structural checks:
    expect(styles.focused.outlineStyle).toBe("solid");
    expect(parseFloat(styles.focused.outlineWidth)).toBeGreaterThanOrEqual(3);
    expect(styles.unknown.borderStyle).toBe("dotted");
    expect(styles.unknown.fontStyle).toBe("italic");
    expect(styles.disabled.borderStyle).toBe("dashed");
    expect(styles.pressed.bg).not.toBe(styles.resting.bg);
  });
}
