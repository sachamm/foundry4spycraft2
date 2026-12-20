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
    data-action="nextStoryScene">Next story scene</button><button type="button" data-action="refuseMe">Standalone refusal test</button></p>
  <details class="gc-section" data-section="dice"><summary><span class="gc-section-title">GC action dice</span></summary>
    <p class="controls"><button type="button" data-action="spendDice" data-search-terms="buy boost">Spend dice</button></p></details>
  <details class="gc-section" data-section="clock" open><summary><span class="gc-section-title">Game clock</span></summary>
    <p class="controls"><button type="button" data-action="clockAdvance">Advance time</button></p></details>
  <details class="gc-section" data-section="combat"><summary><span class="gc-section-title">Combat</span></summary>
  <section class="gc-open-rolls"><details class="gc-section" data-section="openRolls"><summary><span
    class="gc-section-title">Open rolls (3)</span></summary><p>Kestrel: Bluff check</p></details></section></details>`,
  "fixture/wrapup.hbs": `<p class="controls"><button type="button" class="gc-primary" data-action="postXPReport">Post XP report</button></p>`,
  "fixture/campaign.hbs": `<details class="gc-section" open><summary><span class="gc-section-title">Missions</span></summary><p>Paper Moon</p></details>
  <details class="gc-section"><summary><span class="gc-section-title">Seasons</span></summary><p>Season 1</p></details>`,
  "fixture/prep.hbs": `<div role="grid" aria-label="Story scenes" data-grid="scenes" data-reorder="reorderScene">{{#each rows}}
    <div role="row" data-key="{{key}}" data-name="{{name}}"><div role="gridcell"><button type="button" data-action="openScene" data-key="{{key}}">{{name}}</button></div>
      <div role="gridcell"><button type="button" data-row-menu data-action="sceneMenu" data-key="{{key}}" aria-label="Menu for {{name}}">:</button></div></div>{{/each}}</div>
  <div role="radiogroup" aria-label="Alarm grid" data-key="sec1" data-choice="setRowState">{{#each states}}
    <button type="button" role="radio" aria-checked="{{on}}" data-value="{{value}}">{{label}}</button>{{/each}}</div>
  <p class="controls">{{#unless add.gone}}<button type="button" data-action="afterList"{{#if add.off}} disabled{{/if}}>Add story scene</button>{{/unless}}</p>`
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
      missions: w.missions.length, gcDice: w.gcDice ?? 0, round: fight?.round ?? null, requests: w.requests ?? 0,
      openRolls: w.openRolls ?? 0, session: w.session }),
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
        // Held open by a test's own gate when it sets one; else a short wait.
        await (globalThis.__gate ?? new Promise(resolve => setTimeout(resolve, 60)));
        globalThis.__ran.push(`${name}:end`);
      };
      registry.registerConsoleView("play", {
        template: "fixture/play.hbs",
        actions: {
          nextStoryScene: slow("nextStoryScene"),
          // As a tool that opens a dialog does: the keyboard leaves the console while it works.
          async spendDice() {
            document.activeElement?.blur();
            await slow("spendDice")();
          },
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
      const scenes = ["Rooftop meet", "Docks at night", "Cellar", "Airfield", "Depot"].map((name, index) => ({
        key: `k${index}`,
        name
      }));
      let alarm = "counted";
      globalThis.__scenes = scenes;
      registry.registerConsoleView("prep", {
        template: "fixture/prep.hbs",
        prepare: () => ({
          rows: scenes,
          add: { gone: globalThis.__add === "gone", off: globalThis.__add === "off" },
          states: ["counted", "overcome", "bypassed"].map(value => ({
            value,
            label: value[0].toUpperCase() + value.slice(1),
            on: value === alarm
          }))
        }),
        actions: {
          openScene: (event, target) => void globalThis.__ran.push(`open:${target.dataset.key}`),
          sceneMenu: (event, target) => void globalThis.__ran.push(`menu:${target.dataset.key}`),
          afterList: slow("afterList"),
          reorderScene(event, row, app, { key, to }) {
            if (globalThis.__reorder === "refuse") throw new RangeError("Not that one.");
            const at = scenes.findIndex(scene => scene.key === key);
            scenes.splice(to, 0, ...scenes.splice(at, 1));
            if (globalThis.__reorder === "own") return { to: 0, of: 4 };
          },
          async setRowState(event, group, app, { key, value }) {
            if (globalThis.__state === "refuse") throw new RangeError("Not saved.");
            if (globalThis.__state === "no") return false;
            if (globalThis.__state === "slow") await new Promise(resolve => setTimeout(resolve, 300));
            // Saving this choice takes the Add button away, or switches it off.
            if (globalThis.__state === "gone" || globalThis.__state === "off") globalThis.__add = globalThis.__state;
            globalThis.__ran.push(`state:${key}:${value}`);
            alarm = value;
          }
        }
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
      widgets = await box(page.locator(".gc-top-widgets")),
      tabs = await box(page.locator(".gc-tabs-row")),
      view = await box(page.locator(".gc-view"));
    expect(strip.height).toBe(46);
    expect(tabs.height).toBe(36);
    // 6px of body padding, then strip + 4 + top widgets + 4 + tabs + 4.
    expect(strip.top - body.top).toBe(6);
    expect(Math.round(view.top - strip.top)).toBe(Math.round(strip.height + 4 + widgets.height + 4 + tabs.height + 4));
    // The body fills the window under its 36px title bar: 716px at 752, with 12px of padding (704 usable).
    expect(body.height).toBe(height - 36);
    expect(await page.locator(".gc-console-body").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect(page.locator(".gc-strip-now")).toHaveText(
      "Cold LanternACTIVEDocks at night (2)DRAMATIC· 1 of 4 played"
    );
    await expect(page.locator(".gc-strip-facts")).toHaveText("Requests 1");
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
  await expect(page.locator('.gc-view [role="grid"]')).toBeVisible();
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

for (const [name, change] of [
  ["a fight's round and requests", { fight: { started: true, round: 12, npcUnrolled: 0 }, gcDice: 14, requests: 12 }],
  ["the last session and requests", { session: { newDay: true, daysAgo: 128 }, requests: 12 }],
  ["requests and open rolls", { gcDice: 14, requests: 12, openRolls: 12 }]
])
  test(`the sidebar tab at 300px keeps Find and the window button in view with ${name}`, async ({ page }) => {
    await openShell(page, playing(change), { popout: false, width: 300, height: 752 });
    const strip = await box(page.locator(".gc-strip"));
    for (const tool of [".gc-strip .gc-find-toggle", '[data-action="consoleWindow"]']) {
      const place = await box(page.locator(tool));
      expect(place.width).toBeGreaterThanOrEqual(24);
      expect(place.left).toBeGreaterThanOrEqual(strip.left);
      expect(place.right).toBeLessThanOrEqual(strip.right + 0.5);
    }
    await expect(page.locator('.gc-strip-fact[data-fact="requests"]')).toBeVisible();
    if (change.openRolls) await expect(page.locator('.gc-strip-fact[data-fact="openRolls"]')).toBeVisible();
  });

test("the strip's Open rolls count opens the Open rolls summary in one click, from another view too", async ({
  page
}) => {
  // (None open: no count on the strip, like Requests; test-missions-console.mjs checks that.)
  await openShell(page, playing({ openRolls: 3 }), { popout: false, width: 300, height: 752 });
  const count = page.locator('.gc-strip-fact[data-fact="openRolls"]');
  await expect(count).toHaveText("Open rolls 3");
  await page.locator('[role="tab"][data-view="campaign"]').click();
  await expect(page.locator('details[data-section="openRolls"]')).toHaveCount(0);
  await count.click();
  await expect(page.locator('[role="tab"][aria-selected="true"]')).toHaveText("Play");
  // In a fight the list sits inside a folded Combat section: that opens too.
  await expect(page.locator('details[data-section="combat"]')).toHaveAttribute("open", "");
  await expect(page.locator('details[data-section="openRolls"]')).toHaveAttribute("open", "");
  await expect(page.locator('details[data-section="openRolls"] > summary')).toBeFocused();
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

test("a view's action runs once at a time, saves a waiting write first, and a keyboard press gets its focus back", async ({
  page
}) => {
  await openShell(page, playing());
  await page.evaluate(() => globalThis.__writes.deferWrite("row", async () => globalThis.__ran.push("write"), 10000));
  const next = page.locator('[data-action="nextStoryScene"]');
  await expect(next).toHaveClass(/gc-primary/);
  await next.focus();
  const before = await page.evaluate(() => {
    // The first action stays open until the test lets it go.
    globalThis.__gate = new Promise(resolve => (globalThis.__open = resolve));
    return globalThis.__renders;
  });
  await page.keyboard.press("Enter");
  await expect(next).toHaveAttribute("aria-busy", "true");
  // A second press, and another tool, are dropped while the first is still working.
  await page.locator('[data-action="clockAdvance"]').click();
  await page.evaluate(() => {
    globalThis.__open();
    globalThis.__gate = null;
  });
  await expect.poll(() => page.evaluate(() => globalThis.__renders)).toBe(before + 1);
  expect(await page.evaluate(() => globalThis.__ran)).toEqual(["write", "nextStoryScene:start", "nextStoryScene:end"]);
  await expect(next).not.toHaveAttribute("aria-busy", "true");
  // The GC clicked on meanwhile: the redraw leaves the keyboard where they put it.
  await expect(page.locator('[data-action="clockAdvance"]')).toBeFocused();
  // A keyboard press whose tool took the keyboard away (a dialog) gets it back when the tool is done.
  await page.locator('details[data-section="dice"] > summary').click();
  const spend = page.locator('[data-action="spendDice"]');
  await spend.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => globalThis.__ran.at(-1))).toBe("spendDice:end");
  await expect(spend).toBeFocused();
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

const openPrep = async page => {
  await openShell(page, playing());
  await page.getByRole("tab", { name: "Prep" }).click();
  await expect(selected(page)).toHaveText("Prep");
};
const live = page => page.locator(".gc-live");

test("a list is one Tab stop: arrows move by row and to the menu cell, Shift+F10 opens the menu, a letter jumps", async ({
  page
}) => {
  await openPrep(page);
  expect(await page.locator('[role="grid"] [tabindex="0"]').count()).toBe(1);
  await page.locator("#gc-tab-prep").focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  const open = key => page.locator(`[data-action="openScene"][data-key="${key}"]`);
  await expect(open("k0")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(open("k2")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator('[data-row-menu][data-key="k2"]')).toBeFocused();
  // The column is kept from row to row, and the list is still one stop.
  await page.keyboard.press("ArrowUp");
  await expect(page.locator('[data-row-menu][data-key="k1"]')).toBeFocused();
  expect(await page.locator('[role="grid"] [tabindex="0"]').count()).toBe(1);
  await page.keyboard.press("ArrowLeft");
  const drawn = await open("k1").elementHandle();
  await page.keyboard.press("Shift+F10");
  // The menu's action redraws the view; the next key waits for that, as the focus is kept across the redraw.
  await page.waitForFunction(element => !element.isConnected, drawn);
  await expect(open("k1")).toBeFocused();
  await page.keyboard.press("End");
  await expect(open("k4")).toBeFocused();
  await page.keyboard.press("Home");
  await expect(open("k0")).toBeFocused();
  await page.keyboard.press("d");
  await expect(open("k1")).toBeFocused();
  await page.keyboard.press("d");
  await expect(open("k4")).toBeFocused();
  // Enter opens the row; Tab leaves the list in one step, and Shift+Tab comes back to the row left.
  const last = await open("k4").elementHandle();
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => globalThis.__ran)).toEqual(["menu:k1", "open:k4"]);
  // The action's redraw is done before the next key: it puts the focus back on the row.
  await page.waitForFunction(element => !element.isConnected, last);
  await expect(open("k4")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator('[role="radio"][aria-checked="true"]')).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(open("k4")).toBeFocused();
});

test("Alt+Up and Alt+Down reorder a list row, keep the focus on it and announce the move", async ({ page }) => {
  await openPrep(page);
  const cellar = page.locator('[data-action="openScene"][data-key="k2"]');
  await cellar.focus();
  await page.keyboard.press("Alt+ArrowUp");
  await expect(live(page)).toHaveText("Cellar moved to 2 of 5.");
  await expect(page.locator('[data-action="openScene"]')).toHaveText([
    "Rooftop meet",
    "Cellar",
    "Docks at night",
    "Airfield",
    "Depot"
  ]);
  await expect(cellar).toBeFocused();
  await page.keyboard.press("Alt+ArrowUp");
  await expect(live(page)).toHaveText("Cellar moved to 1 of 5.");
  await page.keyboard.press("Alt+ArrowUp");
  await expect(live(page)).toHaveText("Cellar is already first.");
  await expect(cellar).toBeFocused();
  expect(await page.evaluate(() => globalThis.__scenes.map(scene => scene.key))).toEqual([
    "k2",
    "k0",
    "k1",
    "k3",
    "k4"
  ]);
  await page.keyboard.press("Alt+ArrowDown");
  await expect(live(page)).toHaveText("Cellar moved to 2 of 5.");
  await expect(cellar).toBeFocused();
  expect(await page.evaluate(() => globalThis.__scenes.map(scene => scene.key))).toEqual([
    "k0",
    "k2",
    "k1",
    "k3",
    "k4"
  ]);
});

test("a row Find has hidden is not shown, is skipped by the arrows and never holds the list's Tab stop", async ({
  page
}) => {
  await openPrep(page);
  const open = key => page.locator(`[data-action="openScene"][data-key="${key}"]`);
  await page.evaluate(async origin => {
    const { roveTabStops } = await import(`${origin}/module/apps/gc/missions/console/keys.mjs`);
    for (const key of ["k0", "k2"])
      document.querySelector(`[role="row"][data-key="${key}"]`).toggleAttribute("data-find-hidden", true);
    roveTabStops(globalThis.__app.element, {});
  }, ORIGIN);
  await expect(page.locator('[role="row"][data-key="k0"]')).toBeHidden();
  await expect(open("k1")).toHaveAttribute("tabindex", "0");
  expect(await page.locator('[role="grid"] [tabindex="0"]').count()).toBe(1);
  await open("k1").focus();
  await page.keyboard.press("ArrowDown");
  await expect(open("k3")).toBeFocused();
  await page.keyboard.press("Home");
  await expect(open("k1")).toBeFocused();
});

test("a reorder that is refused says nothing, and the action may name the place itself", async ({ page }) => {
  await openPrep(page);
  const cellar = page.locator('[data-action="openScene"][data-key="k2"]');
  await cellar.focus();
  const order = () => page.locator('[data-action="openScene"]').allTextContents();
  const [before, renders] = [await order(), await page.evaluate(() => globalThis.__renders)];
  await page.evaluate(() => void (globalThis.__reorder = "refuse"));
  await page.keyboard.press("Alt+ArrowUp");
  // Once the refused action and its redraw are done: nothing moved, and nothing was said.
  await expect.poll(() => page.evaluate(() => globalThis.__renders)).toBe(renders + 1);
  expect(await order()).toEqual(before);
  await expect(cellar).toBeFocused();
  await expect(live(page)).toHaveCount(0);
  await page.evaluate(() => void (globalThis.__reorder = "own"));
  await page.keyboard.press("Alt+ArrowUp");
  await expect(live(page)).toHaveText("Cellar moved to 1 of 4.");
});

test("a state choice is one Tab stop: Left and Right select and announce at once, and the write waits for a pause or blur", async ({
  page
}) => {
  await openPrep(page);
  const option = value => page.locator(`[role="radio"][data-value="${value}"]`);
  await option("counted").focus();
  await page.keyboard.press("ArrowRight");
  await expect(option("overcome")).toBeFocused();
  await expect(option("overcome")).toHaveAttribute("aria-checked", "true");
  await expect(option("counted")).toHaveAttribute("tabindex", "-1");
  await expect(live(page)).toHaveText("Alarm grid: Overcome");
  await page.keyboard.press("ArrowRight");
  await expect(live(page)).toHaveText("Alarm grid: Bypassed");
  // Two quick choices, one write, and none while the keyboard stays in the row. Tab lands on a console button,
  // which saves through its own action when pressed; left alone, the pause saves it.
  expect(await page.evaluate(() => globalThis.__ran)).toEqual([]);
  await page.keyboard.press("Tab");
  await expect.poll(() => page.evaluate(() => globalThis.__ran)).toEqual(["state:sec1:bypassed"]);
  await expect(option("bypassed")).toHaveAttribute("aria-checked", "true");
  await expect(page.locator('[data-action="afterList"]')).toBeFocused();
  // Left alone, the choice saves itself after the pause and the focus stays on it through the redraw.
  await option("bypassed").focus();
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => page.evaluate(() => globalThis.__ran.at(-1))).toBe("state:sec1:overcome");
  await expect(option("overcome")).toBeFocused();
  // A click selects too, and another action saves a waiting choice before it runs.
  await option("counted").click();
  await page.locator('[data-action="afterList"]').click();
  await expect
    .poll(() => page.evaluate(() => globalThis.__ran.slice(-3)))
    .toEqual(["state:sec1:counted", "afterList:start", "afterList:end"]);
});

test("a state choice left for somewhere outside the console is saved at once, not after the pause", async ({
  page
}) => {
  await openPrep(page);
  await page.locator('[role="radio"][data-value="counted"]').focus();
  await page.keyboard.press("ArrowRight");
  await page.locator("#outside").focus();
  await expect.poll(() => page.evaluate(() => globalThis.__ran), { timeout: 250 }).toEqual(["state:sec1:overcome"]);
});

test("a click in a list moves its Tab stop, so Shift+Tab leaves the list", async ({ page }) => {
  await openPrep(page);
  const open = key => page.locator(`[data-action="openScene"][data-key="${key}"]`);
  // A press that redraws nothing: the focus alone lands on the row.
  await open("k3").focus();
  await expect(open("k3")).toHaveAttribute("tabindex", "0");
  expect(await page.locator('[role="grid"] [tabindex="0"]').count()).toBe(1);
  await page.keyboard.press("Shift+Tab");
  expect(await page.evaluate(() => !!document.activeElement.closest('[role="grid"]'))).toBe(false);
});

test("a mission ended from a dialog: a redraw while the dialog has the keyboard leaves the move to the filled button for the action's own redraw", async ({
  page
}) => {
  await openShell(page, playing());
  await page.evaluate(async () => {
    const app = globalThis.__app,
      dialog = document.querySelector("#outside");
    await app.runAction(
      async () => {
        dialog.focus();
        globalThis.__world.record.state = "ended";
        // The world's own update redraws the console before the dialog has closed.
        await app.render();
        dialog.blur();
      },
      new MouseEvent("click", { detail: 1 }),
      null
    );
  });
  await expect(page.locator(".gc-primary")).toBeFocused();
});

for (const how of ["gone", "off"])
  test(`a button pressed over a waiting save does nothing when that save's redraw leaves it ${how}`, async ({
    page
  }) => {
    await openPrep(page);
    await page.evaluate(state => void (globalThis.__state = state), how);
    await page.locator('[role="radio"][data-value="overcome"]').click();
    await page.locator('[data-action="afterList"]').click();
    await expect.poll(() => page.evaluate(() => globalThis.__ran)).toEqual(["state:sec1:overcome"]);
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => globalThis.__ran)).toEqual(["state:sec1:overcome"]);
    if (how === "gone") await expect(page.locator('[data-action="afterList"]')).toHaveCount(0);
    else await expect(page.locator('[data-action="afterList"]')).toBeDisabled();
  });

test("a choice made while an older one is being saved stays shown across a redraw, and is the one kept", async ({
  page
}) => {
  await openPrep(page);
  const option = value => page.locator(`[role="radio"][data-value="${value}"]`);
  await page.evaluate(() => void (globalThis.__state = "slow"));
  await option("overcome").click();
  await page.locator("#outside").focus();
  // The save of "overcome" is under way; the GC picks again and the world redraws the console meanwhile.
  await option("bypassed").click();
  await page.evaluate(() => globalThis.__app.render());
  await expect(option("bypassed")).toHaveAttribute("aria-checked", "true");
  // Back to the option that was stored at the start: it is a new choice, not "already chosen".
  await option("counted").click();
  await expect(option("counted")).toHaveAttribute("aria-checked", "true");
  await page.locator("#outside").focus();
  // Each save waits for the one before it; the last choice is the last one written.
  await expect.poll(() => page.evaluate(() => globalThis.__ran.at(-1)), { timeout: 3000 }).toBe("state:sec1:counted");
  expect(await page.evaluate(() => globalThis.__ran[0])).toBe("state:sec1:overcome");
  await expect(option("counted")).toHaveAttribute("aria-checked", "true");
});

test("a button marked aria-disabled does nothing when pressed", async ({ page }) => {
  await openPrep(page);
  const add = page.locator('[data-action="afterList"]');
  await add.evaluate(button => button.setAttribute("aria-disabled", "true"));
  await add.click({ force: true });
  await add.focus();
  await page.keyboard.press("Enter");
  await page.waitForTimeout(150);
  expect(await page.evaluate(() => globalThis.__ran)).toEqual([]);
});

test("Find reaches a button that stands outside any section", async ({ page }) => {
  await openShell(page, playing());
  await page.locator('[data-action="clockAdvance"]').focus();
  await page.keyboard.press("Control+f");
  await page.keyboard.type("standalone refusal");
  const ask = page.locator('[data-action="refuseMe"]');
  await expect(ask).toHaveClass(/sc2-search-hit/);
  await expect(page.locator(".gc-find-status")).toHaveText("1 match");
  await page.keyboard.press("Enter");
  await expect(ask).toBeFocused();
});

test("a redraw while the keyboard is on a state choice leaves it there", async ({ page }) => {
  await openPrep(page);
  const option = page.locator('[role="radio"][data-value="counted"]');
  await option.focus();
  const drawn = await option.elementHandle();
  await page.evaluate(() => globalThis.__app.render());
  await page.waitForFunction(element => !element.isConnected, drawn);
  await expect(option).toBeFocused();
});

test("a state choice that cannot be saved stops the action that waited on it, and is told once", async ({ page }) => {
  await openPrep(page);
  const option = value => page.locator(`[role="radio"][data-value="${value}"]`);
  await page.evaluate(() => void (globalThis.__state = "refuse"));
  await option("overcome").click();
  await page.locator('[data-action="afterList"]').click();
  await expect.poll(() => page.evaluate(() => globalThis.__notices)).toEqual(["Not saved."]);
  // The row shows what is really stored, and the action did not run on it.
  await expect(option("counted")).toHaveAttribute("aria-checked", "true");
  expect(await page.evaluate(() => globalThis.__ran)).toEqual([]);
  // Left alone, the failed save tells it itself.
  await option("overcome").click();
  await expect.poll(() => page.evaluate(() => globalThis.__notices)).toEqual(["Not saved.", "Not saved."]);
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => globalThis.__notices.length)).toBe(2);
});

/** A dialog as Foundry's DialogV2 builds it: a form holding the content and a footer of buttons. */
async function openDialog(page, deliberate) {
  await openShell(page, playing());
  await page.evaluate(
    async ({ origin, deliberate }) => {
      const { wireConsoleDialog } = await import(`${origin}/module/apps/gc/missions/console/dialog.mjs`);
      const dialog = document.createElement("div");
      dialog.className = "application spycraft2 sc2-dialog";
      dialog.style.cssText =
        "position:fixed;top:8px;left:600px;width:560px;display:flex;flex-direction:column;height:auto";
      dialog.innerHTML = `<header class="window-header">Start Paper Moon</header><div class="window-content"><form>
        <div class="dialog-content"><div id="identity" tabindex="0" data-sc2-first>Paper Moon, Caliber II</div>
          <label><input type="checkbox" name="heal"> Roll healing</label><select name="scene"><option>Intel Phase</option><option>Rooftop meet</option></select>
          <textarea name="notes"></textarea>${"<p>Check line</p>".repeat(60)}</div>
        <footer class="form-footer"><button type="submit" data-action="cancel">Cancel</button><button type="submit" data-action="ok">Start Paper Moon</button></footer>
      </form></div>`;
      document.body.append(dialog);
      globalThis.__submits = [];
      dialog.querySelector("form").addEventListener("submit", event => {
        event.preventDefault();
        globalThis.__submits.push(event.submitter?.dataset.action ?? "none");
      });
      wireConsoleDialog(dialog, deliberate);
    },
    { origin: ORIGIN, deliberate }
  );
}
const submits = page => page.evaluate(() => globalThis.__submits);

test("a console dialog is at most the viewport less 16px tall: its body scrolls and its buttons stay in view", async ({
  page
}) => {
  await openDialog(page, null);
  const dialog = page.locator(".gc-console-dialog");
  expect((await box(dialog)).height).toBeLessThanOrEqual(768 - 16);
  expect(await dialog.locator(".dialog-content").evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
  await expect(dialog.locator('[data-action="ok"]')).toBeInViewport();
  // An ordinary dialog keeps the house rule: Enter in a field submits.
  await dialog.locator('input[name="heal"]').focus();
  await page.keyboard.press("Enter");
  expect((await submits(page)).length).toBe(1);
});

test("a step that is not undone: a plain Enter never confirms, Ctrl+Enter, a click or Enter on the button do", async ({
  page
}) => {
  const hint = "Press Ctrl+Enter, or Start Paper Moon, to start.";
  await openDialog(page, { hint });
  const dialog = page.locator(".gc-console-dialog"),
    status = dialog.locator(".gc-dialog-status");
  for (const control of ["#identity", 'input[name="heal"]', 'select[name="scene"]']) {
    await dialog.locator(control).focus();
    await page.keyboard.press("Enter");
    await expect(status).toHaveText(hint);
    await status.evaluate(el => (el.textContent = ""));
  }
  expect(await submits(page)).toEqual([]);
  // Space still toggles a tick, and Enter in a textarea is a new line.
  await dialog.locator('input[name="heal"]').focus();
  await page.keyboard.press("Space");
  await expect(dialog.locator('input[name="heal"]')).toBeChecked();
  await dialog.locator("textarea").focus();
  await page.keyboard.press("Enter");
  await expect(dialog.locator("textarea")).toHaveValue("\n");
  await expect(status).toHaveText("");
  expect(await submits(page)).toEqual([]);
  await page.keyboard.press("Control+Enter");
  expect(await submits(page)).toEqual(["ok"]);
  await dialog.locator('[data-action="ok"]').focus();
  await page.keyboard.press("Enter");
  await dialog.locator('[data-action="ok"]').click();
  await dialog.locator('[data-action="cancel"]').click();
  expect(await submits(page)).toEqual(["ok", "ok", "ok", "cancel"]);
  await expect(status).toHaveAttribute("role", "status");
});

test("a state option that is switched off is passed over by the arrows and cannot be chosen by a click", async ({
  page
}) => {
  await openPrep(page);
  const option = value => page.locator(`[role="radio"][data-value="${value}"]`);
  await option("overcome").evaluate(el => el.setAttribute("aria-disabled", "true"));
  await option("overcome").click({ force: true });
  await expect(option("counted")).toHaveAttribute("aria-checked", "true");
  await option("counted").focus();
  await page.keyboard.press("ArrowRight");
  await expect(option("bypassed")).toBeFocused();
  await expect(option("overcome")).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("Tab");
  await expect.poll(() => page.evaluate(() => globalThis.__ran)).toEqual(["state:sec1:bypassed"]);
});

test("the sidebar tab and its pop-out run one action at a time between them", async ({ page }) => {
  await openPrep(page);
  const ran = await page.evaluate(async () => {
    const app = globalThis.__app,
      other = new app.constructor({ popout: false }),
      order = [];
    let release, begun;
    const started = new Promise(resolve => (begun = resolve));
    const first = app.runAction(async () => {
      order.push("first:start");
      begun();
      await new Promise(resolve => (release = resolve));
      order.push("first:end");
    });
    await started;
    const second = await other.runAction(async () => void order.push("second"));
    release();
    await first;
    return { order, second };
  });
  expect(ran).toEqual({ order: ["first:start", "first:end"], second: false });
});

test("a click from one row's state choice straight to another row's does not save and redraw under the click", async ({
  page
}) => {
  await openPrep(page);
  const option = (key, value) =>
    page.locator(`[role="radiogroup"][data-key="${key}"] [role="radio"][data-value="${value}"]`);
  // A second row, as a view with two state rows would draw it.
  await page.locator('[role="radiogroup"][data-key="sec1"]').evaluate(group => {
    const second = group.cloneNode(true);
    second.dataset.key = "sec2";
    group.after(second);
  });
  await option("sec1", "overcome").click();
  await option("sec2", "bypassed").click();
  expect(await page.evaluate(() => globalThis.__ran)).toEqual([]);
  await expect(option("sec2", "bypassed")).toHaveAttribute("aria-checked", "true");
  await expect
    .poll(() => page.evaluate(() => [...globalThis.__ran].sort()))
    .toEqual(["state:sec1:overcome", "state:sec2:bypassed"]);
});

test("after a dialog's content is drawn again the focus returns by step, filled button, action, then heading", async ({
  page
}) => {
  await openDialog(page, null);
  const where = await page.evaluate(async origin => {
    const { refocusConsoleDialog, confirmKeyLabel } = await import(
      `${origin}/module/apps/gc/missions/console/dialog.mjs`
    );
    const dialog = document.querySelector(".gc-console-dialog"),
      ok = dialog.querySelector('[data-action="ok"]'),
      name = el => el?.dataset.action ?? el?.getAttribute("name") ?? el?.tagName ?? null,
      out = [];
    dialog.querySelector('[name="scene"]').dataset.step = "2";
    ok.classList.add("default");
    out.push(name(refocusConsoleDialog(dialog, { step: "2" })), name(document.activeElement));
    out.push(name(refocusConsoleDialog(dialog, { step: "9", action: "cancel" })));
    ok.disabled = true;
    out.push(name(refocusConsoleDialog(dialog, { action: "cancel" })));
    // A deliberate dialog never hands the focus to its confirm button.
    ok.disabled = false;
    dialog.dataset.sc2Deliberate = "true";
    const first = dialog.querySelector("[data-sc2-first]");
    out.push(refocusConsoleDialog(dialog, { action: "ok" }) === first);
    first.removeAttribute("data-sc2-first");
    out.push(name(refocusConsoleDialog(dialog, { action: "ok" })) === "ok");
    out.push(refocusConsoleDialog(null), confirmKeyLabel("MacIntel"), confirmKeyLabel("Win32"));
    return out;
  }, ORIGIN);
  expect(where).toEqual(["scene", "scene", "ok", "cancel", true, false, null, "⌘+Enter", "Ctrl+Enter"]);
});

test("Ctrl+Enter presses the confirming button, not a default Cancel that stands before it", async ({ page }) => {
  await openDialog(page, { hint: "Press Ctrl+Enter to start." });
  const dialog = page.locator(".gc-console-dialog");
  await dialog.locator('[data-action="cancel"]').evaluate(el => el.classList.add("default"));
  await dialog.locator('input[name="heal"]').focus();
  await page.keyboard.press("Control+Enter");
  expect(await submits(page)).toEqual(["ok"]);
  // The affirmative button first in the row, and named "yes" as a confirm dialog names it.
  await dialog.locator('[data-action="ok"]').evaluate(el => {
    el.dataset.action = "yes";
    el.parentElement.prepend(el);
  });
  await page.keyboard.press("Control+Enter");
  expect(await submits(page)).toEqual(["ok", "yes"]);
});

test("a change of state the GC did not ask for leaves the keyboard in the Find field", async ({ page }) => {
  await openShell(page, playing({ fight: { started: true, round: 2, npcUnrolled: 0 } }));
  await page.locator('[role="tab"][aria-selected="true"]').focus();
  await page.keyboard.press("Control+f");
  const input = page.locator(".gc-find input");
  await input.fill("dice");
  await page.evaluate(async () => {
    globalThis.__world.fight = null;
    await globalThis.__app.render();
  });
  await expect(input).toBeFocused();
});

test("a state choice is not taken while an action runs", async ({ page }) => {
  await openPrep(page);
  const option = value => page.locator(`[role="radio"][data-value="${value}"]`);
  await page.evaluate(() => {
    globalThis.__hold = globalThis.__app.runAction(() => new Promise(resolve => (globalThis.__release = resolve)));
  });
  await option("overcome").click();
  await option("counted").focus();
  await page.keyboard.press("ArrowRight");
  await expect(option("counted")).toHaveAttribute("aria-checked", "true");
  await page.evaluate(async () => {
    globalThis.__release();
    await globalThis.__hold;
  });
  expect(await page.evaluate(() => globalThis.__ran)).toEqual([]);
  await option("overcome").click();
  await expect(option("overcome")).toHaveAttribute("aria-checked", "true");
});

test("Esc in a row's field moves to the control beside it, where the arrows move by cell again", async ({ page }) => {
  await openPrep(page);
  const row = page.locator('[role="grid"] [role="row"]').first();
  await row.evaluate(el => {
    const field = document.createElement("input");
    field.type = "number";
    field.dataset.focusKey = "row-field";
    el.querySelector("button").before(field);
  });
  const field = row.locator("input");
  await field.focus();
  await field.fill("12");
  await page.keyboard.press("ArrowLeft");
  await expect(field).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(row.locator("button").first()).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(field).toBeFocused();
});

test("a redraw that leaves the focused button switched off moves the keyboard on instead of dropping it", async ({
  page
}) => {
  await openPrep(page);
  await page.locator('[data-action="afterList"]').focus();
  await page.evaluate(async () => {
    globalThis.__add = "off";
    await globalThis.__app.render();
  });
  await expect(page.locator('[data-action="afterList"]')).toBeDisabled();
  expect(await page.evaluate(() => globalThis.__app.element.contains(document.activeElement))).toBe(true);
  expect(await page.evaluate(() => document.activeElement.disabled === true)).toBe(false);
});

test("Find shows a section that holds others only for one of them or for its own heading", async ({ page }) => {
  await openShell(page, playing());
  await page.locator(".gc-view").evaluate(view => {
    view.insertAdjacentHTML(
      "beforeend",
      `<details class="gc-section" data-section="outer"><summary><span class="gc-section-title">Opposition</span></summary>
        <div data-find-block>Harbour watch</div><div data-find-block>Night clerk</div></details>`
    );
  });
  await page.locator('[role="tab"][aria-selected="true"]').focus();
  await page.keyboard.press("Control+f");
  const outer = page.locator('[data-section="outer"]'),
    input = page.locator(".gc-find input");
  // Words spread over two inner blocks find neither, so the section is not shown empty.
  await input.fill("harbour clerk");
  await expect(outer).toHaveAttribute("data-find-hidden", "");
  await input.fill("clerk");
  await expect(outer).not.toHaveAttribute("data-find-hidden", "");
  await expect(outer.locator("[data-find-block]").first()).toHaveAttribute("data-find-hidden", "");
  await input.fill("opposition");
  await expect(outer.locator("[data-find-hidden]")).toHaveCount(0);
  await expect(outer).not.toHaveAttribute("data-find-hidden", "");
});

test("a state choice whose handler answers false is not saved, and the action that waited on it does not run", async ({
  page
}) => {
  await openPrep(page);
  const option = value => page.locator(`[role="radio"][data-value="${value}"]`);
  await page.evaluate(() => void (globalThis.__state = "no"));
  await option("overcome").click();
  await page.locator('[data-action="afterList"]').click();
  await expect.poll(() => page.evaluate(() => globalThis.__notices)).toEqual(["That choice was not saved."]);
  await expect(option("counted")).toHaveAttribute("aria-checked", "true");
  expect(await page.evaluate(() => globalThis.__ran)).toEqual([]);
});

test("Find reaches a field by its label, alone in the view or inside a section", async ({ page }) => {
  await openShell(page, playing());
  await page.locator(".gc-view").evaluate(view => {
    view.insertAdjacentHTML(
      "afterbegin",
      `<p><label for="fx-alone">Travel days</label><input id="fx-alone" type="number"></p>`
    );
    view
      .querySelector('[data-section="clock"]')
      .insertAdjacentHTML(
        "beforeend",
        `<p><label for="fx-in">Watch length</label><input id="fx-in" type="number"></p>`
      );
  });
  await page.locator('[role="tab"][aria-selected="true"]').focus();
  await page.keyboard.press("Control+f");
  const input = page.locator(".gc-find input");
  await input.fill("travel");
  await page.keyboard.press("Enter");
  await expect(page.locator("#fx-alone")).toBeFocused();
  await input.fill("watch length");
  await input.press("Enter");
  await expect(page.locator("#fx-in")).toBeFocused();
});

test("a hidden field in a row never holds the list's Tab stop", async ({ page }) => {
  await openPrep(page);
  const grid = page.locator('[role="grid"]');
  await grid.evaluate(async (el, origin) => {
    const { roveTabStops } = await import(`${origin}/module/apps/gc/missions/console/keys.mjs`);
    for (const row of el.querySelectorAll('[role="row"]'))
      row.insertAdjacentHTML("afterbegin", '<input type="hidden" name="id" value="x">');
    roveTabStops(globalThis.__app.element, {});
  }, ORIGIN);
  await expect(grid.locator('input[type="hidden"]').first()).toBeAttached();
  expect(await grid.locator('[tabindex="0"]').evaluateAll(all => all.map(el => el.type))).not.toContain("hidden");
  await expect(grid.locator('[tabindex="0"]')).toHaveCount(1);
});

for (const [width, popout] of [
  [300, false],
  [380, true],
  [415, true],
  [446, true],
  [480, true],
  [616, true],
  [640, true]
])
  test(`top pane fits cleanly at ${width}px with zero shell or button overflow`, async ({ page }) => {
    await openShell(page, playing(), { popout, width, height: 752 });
    const widgets = page.locator(".gc-top-widgets");
    await expect(widgets).toBeVisible();
    for (const action of ["requestCheck", "directedCheck", "addNpcToScene", "recordInfraction"])
      await expect(widgets.locator(`[data-action="${action}"]`)).toHaveCount(1);
    expect(await page.locator(".gc-console-body").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    const clipped = await widgets
      .locator("button")
      .evaluateAll(buttons =>
        buttons
          .filter(btn => btn.scrollWidth > btn.clientWidth + 0.5)
          .map(btn => `${btn.dataset.action}:${btn.scrollWidth}>${btn.clientWidth}`)
      );
    expect(clipped).toEqual([]);
  });

test("Find reaches and focuses the 4 moved table actions in the top pane", async ({ page }) => {
  await openShell(page, playing());
  await page.locator('[role="tab"][aria-selected="true"]').focus();
  await page.keyboard.press("Control+f");
  const input = page.locator(".gc-find input");
  for (const [query, action] of [
    ["ask for", "requestCheck"],
    ["directed", "directedCheck"],
    ["npc", "addNpcToScene"],
    ["exposure", "recordInfraction"]
  ]) {
    await input.fill(query);
    const btn = page.locator(`.gc-top-widgets [data-action="${action}"]`);
    await expect(btn).toHaveClass(/sc2-search-hit/);
    await input.press("Enter");
    await expect(btn).toBeFocused();
    await input.focus();
  }
});

test("clicking an unavailable top-pane GC dice button explains why instead of doing nothing", async ({ page }) => {
  await openShell(page, playing());
  await page.evaluate(() => {
    globalThis.__infoNotices = [];
    globalThis.ui.notifications.info = text => globalThis.__infoNotices.push(text);
  });
  const sub = page.locator('.gc-top-widgets [data-action="shellDiceStep"][data-delta="-1"]');
  await expect(sub).toHaveAttribute("aria-disabled", "true");
  await sub.click({ force: true });
  expect(await page.evaluate(() => globalThis.__infoNotices)).toEqual([
    "Begin a session before changing GC action dice"
  ]);
});

test("leaving a non-blocking dialog action open does not lock out other GC Console buttons", async ({ page }) => {
  await openShell(page, playing());
  await page.evaluate(async origin => {
    const { registerConsoleActions } = await import(`${origin}/module/apps/gc/missions/console/registry.mjs`);
    let releaseGlossary;
    globalThis.__releaseGlossary = () => releaseGlossary();
    registerConsoleActions("nonBlockingTest", {
      openGlossary: () =>
        new Promise(resolve => {
          globalThis.__ran.push("openGlossary:open");
          releaseGlossary = () => {
            globalThis.__ran.push("openGlossary:close");
            resolve(true);
          };
        }),
      requestCheck: () => {
        globalThis.__ran.push("requestCheck:ran");
        return true;
      }
    });
  }, ORIGIN);
  await page.locator('.gc-top-widgets [data-action="requestCheck"]').evaluate(el => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.dataset.action = "openGlossary";
    btn.textContent = "Game terms";
    el.after(btn);
  });
  await page.locator('[data-action="openGlossary"]').click();
  await expect.poll(() => page.evaluate(() => globalThis.__ran)).toEqual(["openGlossary:open"]);
  expect(await page.evaluate(() => globalThis.__app.busy)).toBe(false);
  // Clicking another button while Game terms is open runs immediately instead of being dropped.
  await page.locator('.gc-top-widgets [data-action="requestCheck"]').click();
  await expect.poll(() => page.evaluate(() => globalThis.__ran)).toEqual(["openGlossary:open", "requestCheck:ran"]);
  await page.evaluate(() => globalThis.__releaseGlossary());
  await expect
    .poll(() => page.evaluate(() => globalThis.__ran))
    .toEqual(["openGlossary:open", "requestCheck:ran", "openGlossary:close"]);

  // Conversely, while an exclusive operation is in flight, even a non-blocking action is dropped.
  await page.evaluate(() => {
    globalThis.__ran.length = 0;
    globalThis.__gate = new Promise(resolve => (globalThis.__open = resolve));
  });
  await page.locator('[data-action="nextStoryScene"]').click();
  await expect(page.locator('[data-action="nextStoryScene"]')).toHaveAttribute("aria-busy", "true");
  await page.locator('.gc-top-widgets [data-action="requestCheck"]').click();
  await page.evaluate(() => {
    globalThis.__open();
    globalThis.__gate = null;
  });
  await expect(page.locator('[data-action="nextStoryScene"]')).not.toHaveAttribute("aria-busy", "true");
  expect(await page.evaluate(() => globalThis.__ran)).toEqual(["nextStoryScene:start", "nextStoryScene:end"]);
});

test("dismissing a row menu by clicking another button runs that button; choosing a mutating item locks #busy", async ({
  page
}) => {
  await openShell(page, playing());
  await page.evaluate(async origin => {
    const { NO_REDRAW, registerConsoleActions } = await import(
      `${origin}/module/apps/gc/missions/console/registry.mjs`
    );
    const { openRowMenu } = await import(`${origin}/module/apps/gc/missions/console/campaign/row-menu.mjs`);
    registerConsoleActions("rowMenuTest", {
      async seasonMenu(event, target, app) {
        const choice = await openRowMenu(target, [{ id: "delete", label: "Delete" }], { label: "Season menu" });
        if (!choice) return NO_REDRAW;
        await app.runAction(
          async () => {
            globalThis.__ran.push("menuChoice:start");
            if (globalThis.__gate) await globalThis.__gate;
            globalThis.__ran.push("menuChoice:end");
          },
          event,
          target,
          { detached: true, exclusive: true }
        );
        return NO_REDRAW;
      },
      requestCheck: () => {
        globalThis.__ran.push("requestCheck:ran");
        return true;
      }
    });
  }, ORIGIN);
  const addMenuButton = () =>
    page.locator('.gc-top-widgets [data-action="requestCheck"]').evaluate(el => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.dataset.action = "seasonMenu";
      btn.textContent = "Menu";
      el.after(btn);
    });

  // 1. Open row menu, then click another button to dismiss it: no teardown redraw swallows the click.
  await addMenuButton();
  await page.locator('[data-action="seasonMenu"]').click();
  await expect(page.locator('[role="menu"]')).toBeVisible();
  await page.locator('.gc-top-widgets [data-action="requestCheck"]').click();
  await expect.poll(() => page.evaluate(() => globalThis.__ran)).toEqual(["requestCheck:ran"]);

  // 2. Open row menu and pick a mutating item: it acquires #busy and blocks concurrent actions.
  await addMenuButton();
  await page.evaluate(() => {
    globalThis.__ran.length = 0;
    globalThis.__gate = new Promise(resolve => (globalThis.__open = resolve));
  });
  await page.locator('[data-action="seasonMenu"]').click();
  await page.locator('[role="menuitem"][data-menu-id="delete"]').click();
  await expect.poll(() => page.evaluate(() => globalThis.__app.busy)).toBe(true);
  await page.locator('.gc-top-widgets [data-action="requestCheck"]').click();
  await page.evaluate(() => {
    globalThis.__open();
    globalThis.__gate = null;
  });
  await expect.poll(() => page.evaluate(() => globalThis.__app.busy)).toBe(false);
  expect(await page.evaluate(() => globalThis.__ran)).toEqual(["menuChoice:start", "menuChoice:end"]);
});

test("clicking top-pane GC dice and clock buttons updates the top pane immediately without switching tabs", async ({
  page
}) => {
  await openShell(page, playing());
  await page.evaluate(async () => {
    // Seed an active session pool and a working game clock without any external setting/worldTime hooks.
    await globalThis.game.settings.set("spycraft2", "usagePeriods", { session: "s1" });
    await globalThis.game.settings.set("spycraft2", "gcActionDice", { value: 5, session: "s1" });
    globalThis.game.users = { activeGM: { id: "gm1", isSelf: true } };
    globalThis.game.user = { id: "gm1", isGM: true };
    const agent = {
      id: "agent1",
      type: "agent",
      name: "Kestrel",
      isToken: false,
      system: {},
      async awardActionDice() {
        const current = globalThis.game.settings.get("spycraft2", "gcActionDice") ?? { value: 0, session: "s1" };
        await globalThis.game.settings.set("spycraft2", "gcActionDice", { ...current, value: current.value + 1 });
        return true;
      }
    };
    const actors = [agent];
    actors.get = id => actors.find(a => a.id === id) ?? null;
    globalThis.game.actors = actors;
    globalThis.game.time = {
      worldTime: 0,
      async advance(seconds) {
        this.worldTime += seconds;
        return this.worldTime;
      }
    };
    await globalThis.__app.render();
  });

  const diceCount = page.locator(".gc-top-widgets .gc-dice-count");
  const clockTime = page.locator(".gc-top-widgets .gc-clock-time");
  await expect(diceCount).toHaveText("5");
  await expect(clockTime).toHaveText("00:00");

  // Stepping GC dice up and down updates the displayed count right away.
  await page.locator('.gc-top-widgets [data-action="shellDiceStep"][data-delta="1"]').click();
  await expect(diceCount).toHaveText("6");
  await page.locator('.gc-top-widgets [data-action="shellDiceStep"][data-delta="-1"]').click();
  await expect(diceCount).toHaveText("5");

  // Awarding a die from the top-pane menu also updates the GC dice count right away.
  await page.locator('.gc-top-widgets [data-action="shellAwardDie"]').click();
  await page.locator('[role="menuitem"][data-menu-id="agent1"]').click();
  await expect(diceCount).toHaveText("6");

  // Stepping the clock forward updates the displayed time right away.
  await page.locator('.gc-top-widgets [data-action="shellClockStep"][data-seconds="60"]').click();
  await expect(clockTime).toHaveText("00:01");
  await page.locator('.gc-top-widgets [data-action="shellClockStep"][data-seconds="3600"]').click();
  await expect(clockTime).toHaveText("01:01");
});
