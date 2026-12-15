/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The new GC Console's frame in a browser (docs/design/gc-console.md, 5.1, 5.2, 6.11 and 9): the real shell class,
 * template and stylesheets, over a stand-in for Foundry's sidebar tab and a world the test sets. The system's
 * modules are served from the repository, so the shell runs as it does in Foundry. With `SHOT_DIR` set, the window
 * and the sidebar tab are also written there as PNGs, for a review without Foundry.
 */
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createEnvironment, ROOT } from "../lib/hbs-harness.mjs";
import { systemCss } from "../lib/system-css.mjs";

const ORIGIN = "http://sc2.test";
const SHELL = "systems/spycraft2/templates/apps/gc/missions/shell.hbs";
/** Two views stand in for the ones other workstreams build: sections with tools, a filled button, a list. */
const VIEWS = {
  "fixture/play.hbs": `<p class="controls"><button type="button" class="{{#if (eq shell.primary.action 'nextStoryScene')}}gc-primary{{/if}}"
    data-action="nextStoryScene">Next story scene</button><button type="button" data-action="refuseMe">Ask for a check</button></p>
  <details class="gc-section" data-section="dice"><summary><span class="gc-section-title">GC action dice</span></summary>
    <p class="controls"><button type="button" data-action="spendDice" data-search-terms="buy boost">Spend dice</button></p></details>
  <details class="gc-section" data-section="clock" open><summary><span class="gc-section-title">Game clock</span></summary>
    <p class="controls"><button type="button" data-action="clockAdvance">Advance time</button></p></details>`,
  "fixture/wrapup.hbs": `<p class="controls"><button type="button" class="gc-primary" data-action="postXPReport">Post XP report</button></p>`,
  "fixture/campaign.hbs": `<details class="gc-section" open><summary><span class="gc-section-title">Missions</span></summary><p>Paper Moon</p></details>
  <details class="gc-section"><summary><span class="gc-section-title">Seasons</span></summary><p>Season 1</p></details>`
};
const hbs = createEnvironment({ sources: VIEWS });

/** The world's reader, replaced: the test sets `globalThis.__world` and the frame's own rules work the rest out. */
const CONTEXT = `
import { primaryAction, settingState, shellView, statusStrip } from "./shell-view.mjs";
export function shellContext({ stored = null, missionId = null } = {}) {
  const w = globalThis.__world, setting = settingState(w.record), fight = w.fight ?? null;
  const state = fight ? "combat" : setting === "filed" ? "none" : setting, key = w.key ?? null;
  const view = shellView(state, stored, key), first = w.missions.find(m => m.state === "planned") ?? null;
  return { view, state, key, setting, record: setting === "none" ? null : w.record, missions: w.missions, missionId, fight,
    strip: statusStrip({ record: w.record, storySceneId: w.storySceneId, dramatic: w.dramatic, nextPlanned: first,
      missions: w.missions.length, gcDice: w.gcDice ?? 0, round: fight?.round ?? null, requests: w.requests ?? 0 }),
    primary: primaryAction({ view, fight, missions: w.missions.length, setting, firstPlannedId: first?.id ?? null,
      prepMission: w.missions.find(m => m.id === missionId) ?? null, anyStarted: true,
      reportPosted: !!w.record?.reportPosted }) };
}`;

/** Foundry's part of the frame: a tab that draws one template, keeps its root element and routes `data-action`. */
const SETUP = `
const store = {};
globalThis.__notices = [];
globalThis.game = {
  user: { isGM: true },
  settings: { get: (scope, key) => store[key], set: async (scope, key, value) => (store[key] = value) },
  tooltip: { deactivate() {} }
};
globalThis.ui = { notifications: { warn: text => globalThis.__notices.push(text), info() {}, error: text => globalThis.__notices.push(text) } };
class FakeTab {
  constructor({ id = "gc", popout = false } = {}) {
    this.id = id;
    this.isPopout = popout;
    this.position = {};
    this.options = { actions: this.constructor.DEFAULT_OPTIONS.actions };
  }
  async _prepareContext() { return {}; }
  _canRender() {}
  _preRender() {}
  _onRender() {}
  _onPosition() {}
  _onClickAction() {}
  async render() {
    const context = await this._prepareContext({});
    if (!this.element) {
      this.element = document.createElement("div");
      this.element.className = "application sidebar-tab " + this.constructor.DEFAULT_OPTIONS.classes.join(" ") + (this.isPopout ? " sidebar-popout" : "");
      this.element.innerHTML = '<header class="window-header">GC Console</header><div class="window-content"></div>';
      document.getElementById("host").append(this.element);
      this.element.addEventListener("click", event => {
        const target = event.target.closest("[data-action]");
        if (!target) return;
        const own = this.options.actions[target.dataset.action];
        return own ? own.call(this, event, target) : this._onClickAction(event, target);
      });
    }
    await this._preRender(context, {});
    this.element.querySelector(".window-content").innerHTML = await renderHbs(${JSON.stringify(SHELL)}, JSON.parse(JSON.stringify(context)));
    this._onRender(context, {});
    globalThis.__renders = (globalThis.__renders ?? 0) + 1;
    return this;
  }
}
globalThis.foundry = {
  applications: {
    api: { HandlebarsApplicationMixin: Base => Base },
    sidebar: { AbstractSidebarTab: FakeTab },
    handlebars: {
      renderTemplate: (path, { shell, ...data }) =>
        renderHbs(path, JSON.parse(JSON.stringify({ ...data, shell: { view: shell.view, primary: shell.primary, narrow: shell.narrow } })))
    }
  }
};
`;

const paperMoon = { id: "pm", name: "Paper Moon", state: "planned", order: 1, code: "PM" };
const coldLantern = (change = {}) => ({
  missionId: "cl",
  name: "Cold Lantern",
  state: "active",
  storyScenes: {
    i: { sort: 0, kind: "intel", played: { order: 1 } },
    a: { sort: 1, kind: "standard", title: "Rooftop meet", played: { order: 2 } },
    b: { sort: 2, kind: "dramatic", title: "Docks at night" },
    c: { sort: 3, kind: "standard", title: "Cellar" },
    d: { sort: 4, kind: "standard", title: "Airfield" }
  },
  ...change
});
const playing = (change = {}) => ({
  record: coldLantern(),
  storySceneId: "b",
  dramatic: true,
  gcDice: 7,
  requests: 1,
  key: "cl",
  missions: [{ id: "cl", name: "Cold Lantern", state: "active", order: 0, code: "CL" }, paperMoon],
  ...change
});

/**
 * Open the frame over a world. `popout` is the Alt+G window at the given size; otherwise the 300px sidebar tab.
 */
async function openShell(page, world, { popout = true, width = 480, height = 752, screen = [1366, 768] } = {}) {
  await page.setViewportSize({ width: screen[0], height: screen[1] });
  await page.route(`${ORIGIN}/**`, route => {
    const path = new URL(route.request().url()).pathname.slice(1);
    if (path === "") return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>shell</title>" });
    const body = path.endsWith("missions/console/context.mjs") ? CONTEXT : readFileSync(join(ROOT, path), "utf8");
    return route.fulfill({ contentType: "text/javascript", body });
  });
  await page.exposeFunction("renderHbs", (path, context) => hbs.render(path, context, { root: context }));
  await page.goto(`${ORIGIN}/`);
  // The window as Foundry frames it: a 36px title bar over the content, which the console body fills and scrolls.
  await page.setContent(
    `<style>*{box-sizing:border-box}body{margin:0}
      .application{position:absolute;top:8px;left:100px;width:${width}px;height:${height}px;display:flex;flex-direction:column;overflow:hidden}
      .window-header{flex:0 0 36px}.window-content{flex:1;min-height:0;padding:16px}
      ${systemCss()}
      /* The sizes under test are the content's: the stand-in window has no frame of its own. */
      #host .application{border:0;padding:0;box-shadow:none}</style><div id="host"></div><button id="outside">Map</button>`
  );
  await page.evaluate(
    async ({ setup, world, popout, origin }) => {
      globalThis.__world = world;
      new Function(setup)();
      const registry = await import(`${origin}/module/apps/gc/missions/console/registry.mjs`);
      const writes = await import(`${origin}/module/apps/gc/missions/console/writes.mjs`);
      globalThis.__ran = [];
      globalThis.__writes = writes;
      const slow = name => async () => {
        globalThis.__ran.push(`${name}:start`);
        await new Promise(resolve => setTimeout(resolve, 60));
        globalThis.__ran.push(`${name}:end`);
      };
      registry.registerConsoleView("play", {
        template: "fixture/play.hbs",
        actions: {
          nextStoryScene: slow("nextStoryScene"),
          spendDice: slow("spendDice"),
          clockAdvance: slow("clockAdvance"),
          refuseMe() {
            throw new RangeError("Cold Lantern has ended.");
          }
        },
        find: () => [{ label: "Spend GC dice", words: "boost buy", action: "spendDice" }]
      });
      registry.registerConsoleView("wrapup", {
        template: "fixture/wrapup.hbs",
        actions: { postXPReport: slow("post") }
      });
      registry.registerConsoleView("campaign", {
        template: "fixture/campaign.hbs",
        find: () => [{ label: "Seasons", words: "season qualities" }]
      });
      const { MissionsConsole } = await import(`${origin}/module/apps/gc/missions/console/shell.mjs`);
      globalThis.__app = new MissionsConsole({ popout });
      await globalThis.__app.render();
    },
    { setup: SETUP, world, popout, origin: ORIGIN }
  );
}

const box = locator => locator.evaluate(el => el.getBoundingClientRect().toJSON());
const selected = page => page.locator('[role="tab"][aria-selected="true"]');
const focused = page =>
  page.evaluate(
    () => document.activeElement?.id || document.activeElement?.dataset?.action || document.activeElement?.tagName
  );

for (const [screen, height] of [
  [[1366, 768], 752],
  [[1920, 1080], 800]
])
  test(`the frame's blocks have the plan's heights at 480 x ${height}: strip 46, tabs 36, 90 before the view`, async ({
    page
  }) => {
    await openShell(page, playing(), { height, screen });
    const body = await box(page.locator(".gc-console-body")),
      strip = await box(page.locator(".gc-strip")),
      tabs = await box(page.locator(".gc-tabs-row")),
      view = await box(page.locator(".gc-view"));
    expect(strip.height).toBe(46);
    expect(tabs.height).toBe(36);
    // 6px of body padding, then strip + 4 + tabs + 4.
    expect(strip.top - body.top).toBe(6);
    expect(view.top - strip.top).toBe(90);
    // The body fills the window under its 36px title bar: 716px at 752, with 12px of padding (704 usable).
    expect(body.height).toBe(height - 36);
    expect(await page.locator(".gc-console-body").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect(page.locator(".gc-strip-now")).toHaveText(
      "Cold LanternACTIVEDocks at night (2)DRAMATIC· 1 of 4 played"
    );
    await expect(page.locator(".gc-strip-facts")).toHaveText("GC dice 7Requests 1");
    await expect(page.locator(".gc-tabs-row .gc-find-toggle")).toBeVisible();
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/window-${height}.png` });
  });

test("a long mission and story scene are cut on the strip; the number, the chips and the count stay, the tooltip has all", async ({
  page
}) => {
  const record = coldLantern({ name: "The Long Night of the Paper Lanterns over the Harbour" });
  record.storyScenes.b.title = "A very long walk along the docks at night in the rain";
  await openShell(page, playing({ record }));
  const line = page.locator(".gc-strip-now");
  expect(await line.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  for (const part of [".gc-strip-number", ".gc-strip-played", '[data-state="active"]', '[data-state="dramatic"]']) {
    const inner = await box(line.locator(part)),
      outer = await box(line);
    expect(inner.right, part).toBeLessThanOrEqual(outer.right + 0.5);
    expect(inner.width, part).toBeGreaterThan(10);
  }
  expect(await line.locator(".gc-strip-title").evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
  await expect(line).toHaveAttribute(
    "data-tooltip",
    /Paper Lanterns over the Harbour ACTIVE · A very long walk .* \(2\) · DRAMATIC/
  );
});

test("the sidebar tab at 300 x 752: four full tab names in 66px each, Find on the strip's second line", async ({
  page
}) => {
  await openShell(page, playing(), { popout: false, width: 300, height: 752 });
  const tabs = page.locator('[role="tab"]');
  await expect(tabs).toHaveText(["Campaign", "Prep", "Play", "Wrap-up"]);
  for (const tab of await tabs.all()) {
    const size = await box(tab);
    expect(Math.round(size.width)).toBe(66);
    expect(size.height).toBe(36);
    expect(await tab.evaluate(el => el.scrollWidth <= el.clientWidth && getComputedStyle(el).fontSize)).toBe("13px");
  }
  const list = await box(page.locator('[role="tablist"]'));
  expect(Math.round(list.width)).toBe(280);
  const find = await box(page.locator(".gc-strip .gc-find-toggle")),
    strip = await box(page.locator(".gc-strip"));
  expect(find.top).toBeGreaterThan(strip.top + 22);
  expect(find.bottom).toBeLessThanOrEqual(strip.bottom);
  await expect(page.locator(".gc-tabs-row .gc-find-toggle")).toHaveCount(0);
  await expect(page.locator('[data-action="consoleWindow"]')).toBeVisible();
  // The mission's name keeps room beside the chips; the played count is in the tooltip at this width.
  await expect(page.locator(".gc-strip-played")).toBeHidden();
  expect((await box(page.locator(".gc-strip-mission"))).width).toBeGreaterThan(60);
  await expect(page.locator(".gc-strip-now")).toHaveAttribute("data-tooltip", /1 of 4 played/);
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/sidebar.png` });
  expect(await page.locator(".gc-console-body").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("past 720px Campaign sets its blocks in two columns; Play stays in one", async ({ page }) => {
  await openShell(page, { record: null, missions: [paperMoon] }, { width: 760 });
  await expect(selected(page)).toHaveText("Campaign");
  const [first, second] = await page.locator(".gc-view > details").all();
  expect((await box(second)).left).toBeGreaterThan((await box(first)).right);
  await page.getByRole("tab", { name: "Play" }).click();
  await expect(selected(page)).toHaveText("Play");
  const [dice, clock] = await page.locator(".gc-view > details").all();
  expect((await box(clock)).top).toBeGreaterThan((await box(dice)).top);
});

test("the console opens in the view its state calls for; the strip's mission opens Prep and its story scene Play", async ({
  page
}) => {
  await openShell(page, playing());
  await expect(selected(page)).toHaveText("Play");
  await expect(page.locator(".gc-view")).toHaveAttribute("aria-labelledby", "gc-tab-play");
  await page.locator(".gc-strip-mission").click();
  await expect(selected(page)).toHaveText("Prep");
  expect(await page.evaluate(() => globalThis.__app.missionId)).toBe("cl");
  await expect(page.locator(".gc-view-empty")).toHaveText("Nothing here yet.");
  await page.locator(".gc-strip-scene").click();
  await expect(selected(page)).toHaveText("Play");
  // The choice holds for this state only: once the mission has ended the console is in Wrap-up, on its filled button.
  await page.getByRole("tab", { name: "Campaign" }).click();
  await expect(selected(page)).toHaveText("Campaign");
  await page.evaluate(async () => {
    globalThis.__world.record = { ...globalThis.__world.record, state: "ended" };
    await globalThis.__app.render();
  });
  await expect(selected(page)).toHaveText("Wrap-up");
  await expect(page.locator(".gc-view .gc-primary")).toBeFocused();
});

test("the tablist is one Tab stop: arrows, Home and End move and select, and Tab goes on into the view", async ({
  page
}) => {
  await openShell(page, playing());
  await page.locator("#gc-tab-play").focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#gc-tab-wrapup")).toBeFocused();
  await expect(selected(page)).toHaveText("Wrap-up");
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#gc-tab-campaign")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator("#gc-tab-wrapup")).toBeFocused();
  await page.keyboard.press("Home");
  await expect(selected(page)).toHaveText("Campaign");
  await page.keyboard.press("End");
  await expect(page.locator("#gc-tab-wrapup")).toBeFocused();
  expect(await page.locator('[role="tab"][tabindex="0"]').count()).toBe(1);
  await page.keyboard.press("Tab");
  await expect(page.locator(".gc-find-toggle")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator('[data-action="postXPReport"]')).toBeFocused();
});

test("Find: Ctrl+F opens it, typing narrows the view and lists matches elsewhere, Esc closes it and gives the focus back", async ({
  page
}) => {
  await openShell(page, playing());
  const input = page.locator("#gc-find-input"),
    advance = page.locator('[data-action="clockAdvance"]');
  await advance.focus();
  await page.keyboard.press("Control+f");
  await expect(input).toBeFocused();
  await expect(page.locator(".gc-find-toggle")).toHaveAttribute("aria-expanded", "true");
  // A hidden synonym finds the tool, opens its closed section and hides the sections without a match.
  await page.keyboard.type("boost");
  await expect(page.locator('details[data-section="dice"]')).toHaveAttribute("open", "");
  await expect(page.locator('details[data-section="clock"]')).toBeHidden();
  await expect(page.locator('[data-action="spendDice"]')).toHaveClass(/sc2-search-hit/);
  await expect(page.locator(".gc-find-status")).toHaveText("1 match");
  // A redraw while typing keeps the search and the caret's field.
  await page.evaluate(() => globalThis.__app.render());
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("boost");
  await expect(page.locator('details[data-section="clock"]')).toBeHidden();
  // Enter moves to the tool found; nothing is pressed from the field.
  await page.keyboard.press("Enter");
  await expect(page.locator('[data-action="spendDice"]')).toBeFocused();
  expect(await page.evaluate(() => globalThis.__ran.length)).toBe(0);
  // Esc from the tool found still ends the search and gives the focus back to where it was opened from.
  await page.keyboard.press("Escape");
  await expect(page.locator(".gc-find")).toBeHidden();
  await expect(page.locator('details[data-section="clock"]')).toBeVisible();
  await expect(advance).toBeFocused();
  await page.keyboard.press("Control+f");
  // Missions are found by name, and another view's tools by their words.
  await input.fill("paper");
  await expect(page.locator(".gc-find-results button")).toHaveText(["Paper Moon (PLANNED)"]);
  await input.fill("season");
  await expect(page.locator(".gc-find-results button")).toHaveText(["Seasons (in Campaign)"]);
  await input.fill("zzz");
  await expect(page.locator(".gc-find-status")).toHaveText("Nothing in the console matches. Try another word.");
  // Esc ends the search: everything shows again, the section the search opened closes, the focus goes back.
  await page.keyboard.press("Escape");
  await expect(page.locator(".gc-find")).toBeHidden();
  await expect(page.locator('details[data-section="clock"]')).toBeVisible();
  await expect(page.locator('details[data-section="dice"]')).not.toHaveAttribute("open", "");
  await expect(advance).toBeFocused();
  await expect(page.locator(".gc-find-toggle")).toHaveAttribute("aria-expanded", "false");
});

test("a mission chosen in Find opens in Prep, with the focus in the view", async ({ page }) => {
  await openShell(page, playing());
  await page.locator(".gc-find-toggle").click();
  await page.keyboard.type("paper moon");
  await page.locator(".gc-find-results button").click();
  await expect(selected(page)).toHaveText("Prep");
  expect(await page.evaluate(() => globalThis.__app.missionId)).toBe("pm");
  await expect(page.locator(".gc-find")).toBeHidden();
  await expect(page.locator("#gc-panel")).toBeFocused();
});

test("a tool found in another view takes the focus there, so a second Enter presses it", async ({ page }) => {
  await openShell(page, playing({ record: coldLantern({ state: "ended" }) }));
  await expect(selected(page)).toHaveText("Wrap-up");
  await page.keyboard.press("Tab");
  await page.locator(".gc-view .gc-primary").focus();
  await page.keyboard.press("Control+f");
  await page.keyboard.type("buy");
  await page.keyboard.press("Enter");
  await expect(page.locator(".gc-find-results button")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(selected(page)).toHaveText("Play");
  await expect(page.locator('[data-action="spendDice"]')).toBeFocused();
});

test("a view's action runs once at a time, saves a waiting write first, and gives a keyboard press its focus back", async ({
  page
}) => {
  await openShell(page, playing());
  await page.evaluate(() => globalThis.__writes.deferWrite("row", async () => globalThis.__ran.push("write"), 10000));
  const next = page.locator('[data-action="nextStoryScene"]');
  await expect(next).toHaveClass(/gc-primary/);
  await next.focus();
  const before = await page.evaluate(() => globalThis.__renders);
  await page.keyboard.press("Enter");
  await expect(next).toHaveAttribute("aria-busy", "true");
  // A second press, and another tool, are dropped while the first is still working.
  await page.locator('[data-action="clockAdvance"]').click();
  await expect.poll(() => page.evaluate(() => globalThis.__renders)).toBe(before + 1);
  expect(await page.evaluate(() => globalThis.__ran)).toEqual(["write", "nextStoryScene:start", "nextStoryScene:end"]);
  await expect(next).toBeFocused();
  await expect(next).not.toHaveAttribute("aria-busy", "true");
});

test("a refusal thrown by an action is shown as a notice, and the console still redraws", async ({ page }) => {
  await openShell(page, playing());
  const before = await page.evaluate(() => globalThis.__renders);
  await page.locator('[data-action="refuseMe"]').click();
  await expect.poll(() => page.evaluate(() => globalThis.__renders)).toBe(before + 1);
  expect(await page.evaluate(() => globalThis.__notices)).toEqual(["Cold Lantern has ended."]);
});

test("a redraw does not take the keyboard from the map, and a view that fails says so without taking the frame down", async ({
  page
}) => {
  await openShell(page, playing());
  await page.locator("#outside").focus();
  await page.evaluate(async () => {
    const registry = await import("http://sc2.test/module/apps/gc/missions/console/registry.mjs");
    registry.registerConsoleView("play", {
      template: "fixture/play.hbs",
      prepare() {
        throw new RangeError("the record has missing parts");
      }
    });
    await globalThis.__app.render();
  });
  await expect(page.locator("#outside")).toBeFocused();
  await expect(page.locator(".gc-view .bad")).toHaveText(
    "This part of the console could not be drawn: the record has missing parts"
  );
  await expect(page.locator('[role="tab"]')).toHaveCount(4);
  expect(await focused(page)).toBe("outside");
});
