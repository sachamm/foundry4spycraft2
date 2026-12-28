/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";

const manifest = JSON.parse(readFileSync(new URL("../../system.json", import.meta.url), "utf8"));
const css = manifest.styles
  .map(path => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8").replace(/@import[^;]+;/g, ""))
  .join("\n");
const LIGHT_INK = "#1b2323",
  DARK_INK = "#e8e4d8",
  LIGHT_SURFACE = "#f2eee3",
  DARK_SURFACE = "#171c1c";

// Simulate Foundry v14's built-in parchment default on .chat-message inside <ol class="chat-log themed theme-light">.
const foundryV14Base = `
  .chat-message {
    --chat-message-background: #f5f2e6;
    --chat-message-border-color: #6f6c66;
    background: var(--chat-message-background);
    border: 2px solid var(--chat-message-border-color);
  }
`;

// A flagged card, an unflagged note whose content root is a system element, a card with a nested system root, and a
// button row added after the content (target responses and card-placed controls go there).
const messages = `
  <li class="chat-message message sc2-card" data-sc2-tooltip-scope data-testid="card"><header class="message-header">Roll</header>
    <div class="message-content"><div class="spycraft2 roll-controls" data-testid="nested"><button type="button">Next</button></div></div></li>
  <li class="chat-message message" data-testid="plain"><header class="message-header">Note</header>
    <div class="message-content"><div class="spycraft2 chat-note" data-testid="note">Ammunition spent.</div></div>
    <div class="spycraft2 roll-controls" data-testid="outside"><button type="button">Apply</button></div></li>`;

const rgb = value =>
  value
    .match(/\d+(\.\d+)?/g)
    .slice(0, 3)
    .map(Number);
const luminance = ([r, g, b]) =>
  [r, g, b]
    .map(v => v / 255)
    .map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => {
  const [hi, lo] = [luminance(rgb(a)), luminance(rgb(b))].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const token = (page, id, name) =>
  page.getByTestId(id).evaluate((el, prop) => getComputedStyle(el).getPropertyValue(prop).trim().toLowerCase(), name);

test("the light and dark tokens in this test match tokens.css", () => {
  expect(css.match(/--sc2-ink:\s*(#[0-9a-f]+)/i)[1].toLowerCase()).toBe(LIGHT_INK);
  expect(css).toContain(`--sc2-ink: ${DARK_INK}`);
  expect(css).toContain(`--sc2-surface: ${LIGHT_SURFACE}`);
  expect(css).toContain(`--sc2-surface: ${DARK_SURFACE}`);
});

for (const [app, ui] of [
  ["light", "light"],
  ["light", "dark"],
  ["dark", "light"],
  ["dark", "dark"]
])
  test(`Foundry v14 sidebar, notifications, HUD, Dock and popout keep theme parity and contrast (app ${app}, interface ${ui})`, async ({
    page
  }) => {
    // Mirrors Foundry v14's real DOM: <ol class="chat-log themed theme-light"> sits inside both #interface and popouts.
    await page.setContent(
      `<style>${foundryV14Base}${css}</style><body class="theme-${app}">` +
        `<div id="interface" class="themed theme-${ui}">` +
        `<section id="chat" class="chat-sidebar"><ol class="chat-log themed theme-light">${messages}</ol>` +
        `<div class="sc2-chat-dice" data-testid="dice">1d4</div></section>` +
        `<div id="chat-notifications"><ol class="chat-log themed theme-light">${messages.replaceAll('data-testid="', 'data-testid="notif-')}</ol></div>` +
        `<div id="token-hud"><div class="spycraft2" data-testid="hud" style="background:var(--sc2-surface);color:var(--sc2-ink);border:1px solid var(--sc2-rule-strong)">HUD</div></div>` +
        `<div class="sc2-token-dock" data-testid="dock" style="background:var(--sc2-surface);color:var(--sc2-ink);border:1px solid var(--sc2-rule-strong)">Dock</div>` +
        `</div>` +
        `<div class="application chat-popout"><ol class="chat-log themed theme-light">${messages.replaceAll('data-testid="', 'data-testid="pop-')}</ol>` +
        `<div class="sc2-chat-dice" data-testid="pop-dice">1d4</div></div>` +
        `</body>`
    );
    const sidebarInk = ui === "dark" ? DARK_INK : LIGHT_INK,
      sidebarSurface = ui === "dark" ? DARK_SURFACE : LIGHT_SURFACE,
      popoutInk = app === "dark" ? DARK_INK : LIGHT_INK,
      popoutSurface = app === "dark" ? DARK_SURFACE : LIGHT_SURFACE;

    for (const id of ["card", "nested", "note", "outside", "dice", "notif-card", "notif-nested", "hud", "dock"]) {
      expect(await token(page, id, "--sc2-ink"), `sidebar ${id} ink`).toBe(sidebarInk);
      expect(await token(page, id, "--sc2-surface"), `sidebar ${id} surface`).toBe(sidebarSurface);
    }
    for (const id of ["pop-card", "pop-nested", "pop-note", "pop-outside", "pop-dice"]) {
      expect(await token(page, id, "--sc2-ink"), `popout ${id} ink`).toBe(popoutInk);
      expect(await token(page, id, "--sc2-surface"), `popout ${id} surface`).toBe(popoutSurface);
    }

    // Verify computed contrast on real rendered surfaces (>= 4.5:1 text, >= 3:1 border) and dark --sc2-danger on raised.
    for (const id of ["card", "notif-card", "pop-card", "hud", "dock"]) {
      const style = await page.getByTestId(id).evaluate(el => {
        const cs = getComputedStyle(el);
        const probe = document.createElement("span");
        probe.style.color = "var(--sc2-danger)";
        probe.style.backgroundColor = "var(--sc2-surface-raised)";
        el.append(probe);
        const pcs = getComputedStyle(probe);
        const out = {
          color: cs.color,
          bg: cs.backgroundColor,
          border: cs.borderTopColor,
          danger: pcs.color,
          raised: pcs.backgroundColor
        };
        probe.remove();
        return out;
      });
      expect(contrast(style.color, style.bg), `${id} text contrast`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(style.border, style.bg), `${id} border contrast`).toBeGreaterThanOrEqual(3);
      expect(contrast(style.danger, style.raised), `${id} danger on raised`).toBeGreaterThanOrEqual(4.5);
    }
  });

test("a popped-out log with its own theme overrides the application theme even with v14 chat-log.theme-light", async ({
  page
}) => {
  for (const [app, own, expected] of [
    ["dark", "light", LIGHT_INK],
    ["light", "dark", DARK_INK]
  ]) {
    await page.setContent(
      `<style>${foundryV14Base}${css}</style><body class="theme-${app}"><div class="application theme-${own}"><ol class="chat-log themed theme-light">${messages}</ol></div></body>`
    );
    for (const id of ["card", "nested", "note", "outside"])
      expect(await token(page, id, "--sc2-ink"), `${app}/${own} ${id}`).toBe(expected);
  }
});

test("sidebar chat inherits body.theme-dark when #interface has no theme class", async ({ page }) => {
  await page.setContent(
    `<style>${foundryV14Base}${css}</style><body class="theme-dark"><div id="interface"><section id="chat"><ol class="chat-log themed theme-light">${messages}</ol><div class="sc2-chat-dice" data-testid="dice">1d4</div></section></div></body>`
  );
  for (const id of ["card", "nested", "note", "outside", "dice"]) {
    expect(await token(page, id, "--sc2-ink"), `unthemed interface ${id} ink`).toBe(DARK_INK);
    expect(await token(page, id, "--sc2-surface"), `unthemed interface ${id} surface`).toBe(DARK_SURFACE);
  }
});

test("system sheets still follow the application theme, not the interface theme", async ({ page }) => {
  await page.setContent(
    `<style>${css}</style><body class="theme-dark"><div id="interface" class="themed theme-light"></div><div class="spycraft2 application" data-testid="sheet"><div class="spycraft2-roll-options" data-testid="inner"></div></div></body>`
  );
  expect(await token(page, "sheet", "--sc2-ink")).toBe(DARK_INK);
  expect(await token(page, "inner", "--sc2-ink")).toBe(DARK_INK);
});

test("a card's primary action takes a full row and its secondary actions share a wrapping row", async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 700 });
  await page.setContent(
    `<style>${css}</style><ol id="chat-log" style="width:300px;list-style:none;padding:0"><li class="chat-message sc2-card"><div class="message-content"><div class="spycraft2 roll-controls"><p id="next">The GC rolls damage next.</p><button type="button" class="sc2-primary-action" id="primary">Roll damage</button><button type="button" id="a">Spend die</button><button type="button" id="b">Reroll</button><button type="button" class="sc2-quiet-action" id="c">Close</button></div></div></li></ol>`
  );
  const box = async id => page.locator(`#${id}`).boundingBox();
  const [row, next, primary, a, b, c] = await Promise.all(
    ["next", "next", "primary", "a", "b", "c"].map((id, i) =>
      i === 0 ? page.locator(".roll-controls").boundingBox() : box(id)
    )
  );
  // The sentence and the primary button each fill the row.
  expect(next.width).toBeGreaterThan(row.width - 2);
  expect(primary.width).toBeGreaterThan(row.width - 2);
  // The secondaries sit side by side below it, each as wide as its label needs and at least 28px tall.
  expect(a.y).toBeGreaterThanOrEqual(primary.y + primary.height);
  expect(b.y).toBe(a.y);
  expect(c.y).toBe(a.y);
  expect(a.x + a.width).toBeLessThanOrEqual(b.x);
  expect(a.width).toBeLessThan(row.width / 2);
  for (const button of [a, b, c]) expect(button.height).toBeGreaterThanOrEqual(28);
  // Nothing spills out of the card.
  expect(c.x + c.width).toBeLessThanOrEqual(row.x + row.width + 0.5);
});

test("Foundry v14 chat, notifications, popout and HUD meet contrast targets under prefers-contrast: more and forced-colors: active", async ({
  page
}) => {
  for (const theme of ["light", "dark"]) {
    await page.emulateMedia({ contrast: "more", forcedColors: "none" });
    await page.setContent(
      `<style>${foundryV14Base}${css}</style><body class="theme-${theme}">` +
        `<div id="interface" class="themed theme-${theme}">` +
        `<section id="chat" class="chat-sidebar"><ol class="chat-log themed theme-light">${messages}</ol></section>` +
        `<div id="chat-notifications"><ol class="chat-log themed theme-light">${messages.replaceAll('data-testid="', 'data-testid="notif-')}</ol></div>` +
        `<div id="token-hud"><div class="spycraft2" data-testid="hud" style="background:var(--sc2-surface);color:var(--sc2-ink);border:1px solid var(--sc2-rule-strong)">HUD</div></div>` +
        `</div>` +
        `<div class="application chat-popout"><ol class="chat-log themed theme-light">${messages.replaceAll('data-testid="', 'data-testid="pop-')}</ol></div>` +
        `</body>`
    );
    const expectedMuted = theme === "dark" ? "#d5dcd7" : "#343d3a";
    const expectedRuleStrong = theme === "dark" ? "#c8d2cf" : "#3b372e";
    for (const id of ["card", "notif-card", "pop-card", "hud"]) {
      expect(await token(page, id, "--sc2-ink-muted"), `${theme} high-contrast ${id} muted`).toBe(expectedMuted);
      expect(await token(page, id, "--sc2-rule-strong"), `${theme} high-contrast ${id} rule-strong`).toBe(
        expectedRuleStrong
      );
      const style = await page.getByTestId(id).evaluate(el => {
        const cs = getComputedStyle(el);
        const probe = document.createElement("span");
        probe.style.color = "var(--sc2-ink-muted)";
        el.append(probe);
        const muted = getComputedStyle(probe).color;
        probe.remove();
        return { color: cs.color, muted, bg: cs.backgroundColor, border: cs.borderTopColor };
      });
      expect(contrast(style.color, style.bg), `${theme} high-contrast ${id} text`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(style.muted, style.bg), `${theme} high-contrast ${id} muted`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(style.border, style.bg), `${theme} high-contrast ${id} border`).toBeGreaterThanOrEqual(3);
    }

    await page.emulateMedia({ contrast: "no-preference", forcedColors: "active" });
    for (const id of ["card", "notif-card", "pop-card", "hud"]) {
      const fc = await page.getByTestId(id).evaluate(el => {
        const cs = getComputedStyle(el);
        return {
          adjust: cs.forcedColorAdjust,
          color: cs.color,
          bg: cs.backgroundColor,
          border: cs.borderTopColor
        };
      });
      expect(fc.adjust, `${theme} forced-colors ${id} adjust`).toBe("auto");
      expect(fc.color, `${theme} forced-colors ${id} fg vs bg`).not.toBe(fc.bg);
      expect(fc.border, `${theme} forced-colors ${id} border`).not.toBe("rgba(0, 0, 0, 0)");
    }
  }
});

test("chat search switches between the log and results without exposing collapsed filters", async ({ page }) => {
  await page.setContent(`<style>#chat .chat-scroll { display:flex; }${css}</style>
 <div id="chat"><div class="sc2-chat-filters" hidden>Filters</div>
 <div class="chat-scroll">Messages</div><div class="sc2-chat-search-results" hidden>Results</div></div>`);
  const log = page.locator(".chat-scroll"),
    results = page.locator(".sc2-chat-search-results");
  await expect(page.locator(".sc2-chat-filters")).toBeHidden();
  await expect(log).toBeVisible();
  await expect(results).toBeHidden();
  await log.evaluate(el => {
    el.hidden = true;
    el.classList.add("sc2-chat-search-hidden");
  });
  await results.evaluate(el => (el.hidden = false));
  await expect(log).toBeHidden();
  await expect(results).toBeVisible();
});
