import { test, expect } from "@playwright/test";
import { createEnvironment } from "../lib/hbs-harness.mjs";
import { states } from "../lib/mission-summary-fixtures.mjs";
import { systemCss } from "../lib/system-css.mjs";
import { uiModuleUrl } from "../lib/ui-test-module.mjs";
import { missionEmbedView, missionSummaryView } from "../../module/apps/gc/missions/summary-page/view.mjs";

/*
 * The Mission summary page (design 6.12) in the journal's page column: about 600px, dark theme. Core strips the
 * page sheet's classes and puts the view in an element classed `journal-entry-page mission`, so the fixture builds
 * that element and nothing of the system's around it.
 */
const env = createEnvironment();
const labels = { outcome: "Outcome", pages: "Pages", editNote: "The plan is changed in the GC Console." };
const TEMPLATES = "systems/spycraft2/templates/apps/gc/missions/";
const pageHtml = (record, world) =>
  env.render(`${TEMPLATES}summary-page.hbs`, {
    journalId: world.journal?.id,
    summary: missionSummaryView(record, world),
    labels
  });
const article = html => `<article class="journal-entry-page mission level1 page">${html}</article>`;
const text = `<article class="journal-entry-page text level1 page"><h1>Briefing</h1><p>${"Control wants the book photographed. ".repeat(12)}</p></article>`;
/** A journal window's page column, as wide as `column`, in the dark theme. */
const journal = (pages, column = 600) =>
  `<style>*{box-sizing:border-box}body{margin:0;font:14px/1.4 sans-serif}body.theme-dark{background:#1b1d24;color:#e7e7e7}.journal-entry-content{width:${column}px;height:720px;overflow:hidden auto;padding:0 16px}${systemCss()}</style><div class="application journal-sheet journal-entry theme-dark"><section class="journal-entry-content"><div class="journal-entry-pages">${pages}</div></section></div>`;

async function open(page, html, column) {
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.setContent(journal(html, column));
  await page.evaluate(() => document.body.classList.add("theme-dark"));
}
const overflow = page =>
  page.locator(".journal-entry-content").evaluate(el => {
    const wide = [...el.querySelectorAll(".sc2-mission-page *")].filter(
      node => node.getBoundingClientRect().right > el.getBoundingClientRect().right - 15
    );
    return { scroll: el.scrollWidth - el.clientWidth, wide: wide.map(node => node.className || node.tagName) };
  });

for (const [name, record, world] of states())
  for (const mode of ["single-page", "multi-page"])
    test(`Mission summary, ${name}, ${mode}: nothing scrolls sideways or is cut at 600px`, async ({ page }) => {
      const summary = article(pageHtml(record, world));
      await open(page, mode === "single-page" ? summary : summary + text + text);
      expect(await overflow(page)).toEqual({ scroll: 0, wide: [] });
      // Everything wraps, nothing truncates.
      const clipped = await page
        .locator(".sc2-mission-page *")
        .evaluateAll(
          nodes =>
            nodes.filter(
              node => node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).overflow !== "visible"
            ).length
        );
      expect(clipped).toBe(0);
      const button = page.locator(".sc2-mission-page button");
      const view = missionSummaryView(record, world);
      await expect(button).toHaveCount(view.button ? 1 : 0);
      if (view.button) {
        await expect(button).toHaveAccessibleName(view.button.name);
        const box = await button.boundingBox();
        expect(box.height).toBeGreaterThanOrEqual(36);
        // The text beside it stays readable: the button never squeezes the status sentence under 24 characters.
        const sentence = await page.locator(".sc2-mission-page .status p").boundingBox();
        expect(sentence.width).toBeGreaterThan(150);
      }
    });

test("Mission summary wraps in a narrow column: tiles reflow and the button drops below its sentence", async ({
  page
}) => {
  const [, record, world] = states()[2];
  await open(page, article(pageHtml(record, world)), 300);
  expect(await overflow(page)).toEqual({ scroll: 0, wide: [] });
  const sentence = await page.locator(".sc2-mission-page .status p").boundingBox(),
    button = await page.locator(".sc2-mission-page button").boundingBox();
  expect(button.y).toBeGreaterThanOrEqual(sentence.y + sentence.height - 1);
  const tiles = await page
    .locator(".sc2-mission-page .facts .sc2-field")
    .evaluateAll(nodes => nodes.map(node => Math.round(node.getBoundingClientRect().top)));
  expect(new Set(tiles).size).toBeGreaterThan(1);
});

test("Mission summary uses the dark tokens and readable sizes in a dark journal", async ({ page }) => {
  const [, record, world] = states()[0];
  await open(page, article(pageHtml(record, world)));
  const root = page.locator(".sc2-mission-page");
  const colours = await root.evaluate(el => {
    const style = getComputedStyle(el);
    return { ink: style.getPropertyValue("--sc2-ink").trim(), colour: style.color };
  });
  expect(colours.ink).toBe("#e8e4d8");
  expect(colours.colour).toBe("rgb(232, 228, 216)");
  const small = await root
    .locator("*")
    .evaluateAll(
      nodes => nodes.filter(node => node.textContent.trim() && parseFloat(getComputedStyle(node).fontSize) < 13).length
    );
  expect(small).toBe(0);
  // A light window inside a dark client keeps the light tokens.
  await page.evaluate(() => document.querySelector(".application").classList.replace("theme-dark", "theme-light"));
  expect(await root.evaluate(el => getComputedStyle(el).getPropertyValue("--sc2-ink").trim())).toBe("#1b2323");
});

test("Tab reaches the summary's button, and a click or Enter opens the console on the mission and view", async ({
  page
}) => {
  const [, record, world] = states()[2];
  await open(page, article(pageHtml(record, world)) + text);
  await page.evaluate(async url => {
    const { bindConsoleButton } = await import(url);
    window.opened = [];
    window.game = { spycraft2: { gc: { missions: { openConsole: request => window.opened.push(request) } } } };
    const root = document.querySelector(".journal-entry-page.mission > section");
    bindConsoleButton(root);
    bindConsoleButton(root);
  }, uiModuleUrl("module/apps/gc/missions/summary-page/console-button.mjs"));
  const button = page.locator(".sc2-mission-page button");
  for (let presses = 0; presses < 30; presses += 1) {
    await page.keyboard.press("Tab");
    if (await button.evaluate(el => el === document.activeElement)) break;
  }
  await expect(button).toBeFocused();
  await page.keyboard.press("Enter");
  await button.click();
  // Bound twice, it still opens once per press.
  expect(await page.evaluate(() => window.opened)).toEqual([
    { missionId: "j1", view: "play" },
    { missionId: "j1", view: "play" }
  ]);
});

test("Mission summary prints black on white with no button", async ({ page }) => {
  const [, record, world] = states()[4];
  await open(page, article(pageHtml(record, world)));
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".sc2-mission-page button")).toBeHidden();
  const printed = await page.locator(".sc2-mission-page").evaluate(el => {
    const style = getComputedStyle(el);
    return [style.color, style.backgroundColor];
  });
  expect(printed).toEqual(["rgb(0, 0, 0)", "rgb(255, 255, 255)"]);
});

test("the embed card is three wrapped lines with no button", async ({ page }) => {
  for (const [, record, world] of states().slice(0, 6)) {
    const card = env.render(`${TEMPLATES}summary-embed.hbs`, {
      journalId: "j1",
      card: missionEmbedView(record, world)
    });
    await open(
      page,
      `<article class="journal-entry-page text level1 page"><document-embed>${card}</document-embed></article>`,
      420
    );
    await expect(page.locator(".sc2-mission-embed p")).toHaveCount(3);
    await expect(page.locator(".sc2-mission-embed button")).toHaveCount(0);
    expect((await overflow(page)).scroll).toBe(0);
  }
});

test("a redraw writes the new page in place, keeps focus on the button and waits for a selection", async ({ page }) => {
  const [, record, world] = states()[2];
  const body = (r, w) => env.render(`${TEMPLATES}summary-body.hbs`, { summary: missionSummaryView(r, w), labels });
  await open(page, article(pageHtml(record, world)));
  const later = body(record, { ...world, storySceneId: "k3" });
  await page.evaluate(
    async ([url, first, next]) => {
      const { createRedrawRegistry, selectionInside, writeSummary } = await import(url);
      const element = document.querySelector("[data-mission-summary]");
      window.html = first;
      window.writes = 0;
      window.registry = createRedrawRegistry({
        render: async () => window.html,
        apply: (view, html) => ((window.writes += 1), writeSummary(view.element, html)),
        connected: view => view.element.isConnected,
        selecting: view => selectionInside(view.element),
        onSelectionChange: fn => document.addEventListener("selectionchange", fn, { once: true }),
        delay: 20
      });
      window.registry.add({ kind: "view", element, html: first });
      window.next = next;
      window.redraw = async () => {
        window.registry.request();
        await new Promise(resolve => setTimeout(resolve, 80));
        await window.registry.settled();
      };
    },
    [uiModuleUrl("module/apps/gc/missions/summary-page/redraw.mjs"), body(record, world), later]
  );
  const status = page.locator(".sc2-mission-page .status p");
  const button = page.locator(".sc2-mission-page button");
  // Unchanged HTML touches nothing: the same nodes stay.
  await button.evaluate(el => (el.dataset.mark = "kept"));
  await page.evaluate(() => window.redraw());
  expect(await page.evaluate(() => window.writes)).toBe(0);
  await expect(button).toHaveAttribute("data-mark", "kept");

  // A changed page waits while text is selected inside it.
  await page.evaluate(() => {
    window.html = window.next;
    const range = document.createRange();
    range.selectNodeContents(document.querySelector(".sc2-mission-page .status p"));
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  await page.evaluate(() => window.redraw());
  expect(await page.evaluate(() => window.writes)).toBe(0);
  await expect(status).toContainText("The cipher room (2)");

  // Focus on the button, then the selection goes: the page is redrawn and focus is back on the new button.
  await button.focus();
  await page.evaluate(() => getSelection().removeAllRanges());
  await expect(status).toContainText("Train to Linz (3)");
  expect(await page.evaluate(() => window.writes)).toBe(1);
  await expect(button).toBeFocused();
  await expect(button).not.toHaveAttribute("data-mark", "kept");
  expect(await overflow(page)).toEqual({ scroll: 0, wide: [] });
});

test("what a view is noted as showing is what its element really shows", async ({ page }) => {
  const [, record, world] = states()[2];
  const body = w => env.render(`${TEMPLATES}summary-body.hbs`, { summary: missionSummaryView(record, w), labels });
  await open(page, article(pageHtml(record, world)));
  const [same, newer] = await page.evaluate(
    async ([url, shown, later]) => {
      const { showsSummary } = await import(url);
      const element = document.querySelector("[data-mission-summary]");
      return [showsSummary(element, shown), showsSummary(element, later)];
    },
    [
      uiModuleUrl("module/apps/gc/missions/summary-page/redraw.mjs"),
      body(world),
      body({ ...world, storySceneId: "k3" })
    ]
  );
  // The world moved on between the draw and the registration: the newer HTML is not taken for what is on screen.
  expect(same).toBe(true);
  expect(newer).toBe(false);
});

test("an embed card is redrawn inside its own element", async ({ page }) => {
  const [, record, world] = states()[2];
  const card = w => env.render(`${TEMPLATES}summary-embed.hbs`, { journalId: "j1", card: missionEmbedView(record, w) });
  await open(
    page,
    `<article class="journal-entry-page text level1 page"><document-embed>${card(world)}</document-embed></article>`
  );
  await page.evaluate(
    async ([url, next]) => {
      const { writeSummary } = await import(url);
      writeSummary(document.querySelector("[data-mission-summary]"), next, { unwrap: true });
    },
    [uiModuleUrl("module/apps/gc/missions/summary-page/redraw.mjs"), card({ ...world, storySceneId: "k3" })]
  );
  await expect(page.locator("document-embed > .sc2-mission-embed")).toHaveCount(1);
  await expect(page.locator(".sc2-mission-embed .sc2-mission-embed")).toHaveCount(0);
  await expect(page.locator(".sc2-mission-embed p")).toHaveCount(3);
  await expect(page.locator(".sc2-mission-embed")).toContainText("Train to Linz (3)");
});
