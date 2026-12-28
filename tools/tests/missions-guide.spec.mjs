/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The first mission guide in a browser (docs/design/gc-console.md, 5.3): the real shell, the real guide module,
 * template and stylesheets, over a stand-in for Foundry and a world of mission journals the test sets. Campaign and
 * Prep are stand-ins for the views other workstreams build; Prep's holds the slot the guide moves into. With
 * `SHOT_DIR` set, each state is also written there as a PNG.
 */
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createEnvironment, ROOT } from "../lib/hbs-harness.mjs";
import { systemCss } from "../lib/system-css.mjs";

const ORIGIN = "http://sc2.test";
const SHELL = "systems/spycraft2/templates/apps/gc/missions/shell.hbs";
const VIEWS = {
  "fixture/campaign.hbs": `<details class="gc-section" open><summary><span class="gc-section-title">Missions</span></summary>
    <p class="controls"><button type="button" class="{{#if (eq shell.primary.action 'newMission')}}gc-primary{{/if}}" data-action="newMission">New mission…</button></p></details>`,
  "fixture/prep.hbs": `<p class="controls fixture-header"><button type="button" class="{{#if (eq shell.primary.action 'startMission')}}gc-primary{{/if}}"
    data-action="startMission">Start Paper Moon…</button></p>
  <div data-guide-slot hidden></div>
  <details class="gc-section" open><summary><span class="gc-section-title">Story scenes</span></summary>
    <p><input type="text" data-guide-target="quickAdd" aria-label="New story scene title"></p></details>`,
  "fixture/play.hbs": `<p>Play</p>`
};
const hbs = createEnvironment({ sources: VIEWS });

/** The frame's reader, replaced: missions come from the page's journals, the filled button from the real rule. */
const CONTEXT = `
import { consoleFact } from "./registry.mjs";
import { primaryAction, settingState, shellView, statusStrip } from "./shell-view.mjs";
export function shellContext({ stored = null, missionId = null } = {}) {
  const record = game.settings.get("spycraft2", "mission") ?? {}, setting = settingState(record);
  const missions = [...game.journal].map(j => ({ id: j.id, name: j.name, state: j.flags.spycraft2.mission.state, order: j.flags.spycraft2.mission.order ?? 0 }));
  const state = setting === "filed" ? "none" : setting, view = shellView(state, stored, null);
  const first = missions.find(m => m.state === "planned") ?? null;
  return { view, state, key: null, setting, record: setting === "none" ? null : record, missions, missionId, fight: null,
    strip: statusStrip({ record, nextPlanned: first, missions: missions.length, gcDice: 0, requests: 0 }),
    primary: primaryAction({ view, guide: consoleFact("guide", null, { missionId }), missions: missions.length, setting,
      firstPlannedId: first?.id ?? null, prepMission: missions.find(m => m.id === missionId) ?? null, anyStarted: false }) };
}`;

const SETUP = `
const store = {};
globalThis.__notices = [];
globalThis.__flags = {};
const journals = globalThis.__world.map(entry => ({ id: entry.id, name: entry.name, flags: { spycraft2: { mission: entry.record, ...(entry.flags ?? {}) } } }));
journals.get = id => journals.find(journal => journal.id === id) ?? null;
globalThis.game = {
  user: {
    isGM: true,
    getFlag: (scope, key) => globalThis.__flags[key],
    setFlag: async (scope, key, value) => { await new Promise(resolve => setTimeout(resolve, 5)); globalThis.__flags[key] = value; }
  },
  journal: journals,
  settings: { get: (scope, key) => store[key], set: async (scope, key, value) => (store[key] = value) },
  tooltip: { deactivate() {} }
};
globalThis.ui = { notifications: { warn: text => globalThis.__notices.push(text), info: text => globalThis.__notices.push(text), error: text => globalThis.__notices.push(text) } };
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

const scene = (sort, change = {}) => ({
  sort,
  kind: "standard",
  title: "",
  maps: [],
  objectives: [],
  antagonists: [],
  played: null,
  ...change
});
const paperMoon = (storyScenes = {}, change = {}) => ({
  id: "pm",
  name: "Paper Moon",
  record: { state: "planned", order: 1, storyScenes: { i: scene(0, { kind: "intel" }), ...storyScenes } },
  ...change
});
const twoScenes = { a: scene(1, { title: "Docks at night" }), b: scene(2, { title: "Cellar", kind: "dramatic" }) };
const ready = {
  a: scene(1, { title: "Docks at night", maps: ["Scene.m1"], objectives: ["o1"], antagonists: [{ key: "n1" }] }),
  b: scene(2, { title: "Cellar", kind: "dramatic" })
};

/** Open the console over a world of missions. `view` and `missionId` choose what is on screen. */
async function openGuide(page, world, { view = "campaign", missionId = null, popout = true, height = 752 } = {}) {
  const width = popout ? 480 : 300;
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.route(`${ORIGIN}/**`, route => {
    const path = new URL(route.request().url()).pathname.slice(1);
    if (path === "") return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>guide</title>" });
    const body = path.endsWith("missions/console/context.mjs") ? CONTEXT : readFileSync(join(ROOT, path), "utf8");
    return route.fulfill({ contentType: "text/javascript", body });
  });
  await page.exposeFunction("renderHbs", (path, context) => hbs.render(path, context, { root: context }));
  await page.goto(`${ORIGIN}/`);
  await page.setContent(
    `<style>*{box-sizing:border-box}body{margin:0}
      .application{position:absolute;top:8px;left:100px;width:${width}px;height:${height}px;display:flex;flex-direction:column;overflow:hidden}
      .window-header{flex:0 0 36px}.window-content{flex:1;min-height:0;padding:16px;overflow-y:auto}
      ${systemCss()}
      #host .application{border:0;padding:0;box-shadow:none}</style><div id="host"></div>`
  );
  await page.evaluate(
    async ({ setup, world, popout, origin, view, missionId }) => {
      globalThis.__world = world;
      new Function(setup)();
      const registry = await import(`${origin}/module/apps/gc/missions/console/registry.mjs`);
      globalThis.__ran = [];
      const note = name => (event, target) => {
        const { missionId, key, at, step } = target.dataset;
        globalThis.__ran.push({
          name,
          missionId,
          key,
          at,
          step,
          view: globalThis.__app.element.querySelector(".gc-shell").dataset.view
        });
      };
      registry.registerConsoleView("campaign", {
        template: "fixture/campaign.hbs",
        actions: { newMission: note("newMission") }
      });
      registry.registerConsoleView("prep", {
        template: "fixture/prep.hbs",
        actions: { startMission: note("startMission"), openStoryScene: note("openStoryScene") }
      });
      registry.registerConsoleView("play", { template: "fixture/play.hbs" });
      const { registerMissionGuide } = await import(`${origin}/module/apps/gc/missions/console/guide/guide.mjs`);
      registerMissionGuide();
      const { MissionsConsole } = await import(`${origin}/module/apps/gc/missions/console/shell.mjs`);
      globalThis.__app = new MissionsConsole({ popout });
      globalThis.ui.gc = globalThis.__app;
      await globalThis.__app.render();
      if (view !== "campaign" || missionId) await globalThis.__app.showView(view, { missionId });
    },
    { setup: SETUP, world, popout, origin: ORIGIN, view, missionId }
  );
}

const box = locator => locator.evaluate(el => el.getBoundingClientRect().toJSON());
const shot = async (page, name) => {
  if (process.env.SHOT_DIR)
    await page.locator(".application").screenshot({ path: join(process.env.SHOT_DIR, `${name}.png`) });
};
/** Nothing inside the guide runs past its right edge or is cut where it should not be. */
async function fitsInside(page) {
  const stray = await page.locator(".gc-guide").evaluate(guide => {
    const edge = guide.getBoundingClientRect().right;
    return [...guide.querySelectorAll("button, a, summary, li, p")]
      .filter(el => el.getClientRects().length && el.getBoundingClientRect().right > edge + 0.5)
      .map(el => el.textContent.trim().slice(0, 40));
  });
  expect(stray).toEqual([]);
}

for (const height of [752, 800]) {
  test(`Campaign with no missions: the guide is open above Missions, 310px, with no filled button of its own (${height})`, async ({
    page
  }) => {
    await openGuide(page, [], { height });
    const guide = page.locator(".gc-guide");
    await expect(guide).toBeVisible();
    await expect(guide.locator("details")).toHaveAttribute("open", "");
    await expect(guide.locator("summary")).toHaveText("First mission guide: 0 of 6 done");
    await expect(guide.locator(".gc-guide-step")).toHaveCount(6);
    await expect(guide.locator(".gc-guide-next")).toBeHidden();
    expect((await box(guide)).height).toBe(310);
    expect((await box(guide.locator("summary"))).height).toBe(44);
    for (const row of await guide.locator(".gc-guide-step").all()) expect((await box(row)).height).toBe(36);
    // Above the view, so above Missions; the view's own New mission… keeps the fill.
    const missions = await box(page.locator(".gc-view details.gc-section").first());
    const own = await box(guide);
    expect(own.bottom).toBeLessThanOrEqual(missions.top);
    await expect(guide.locator(".gc-primary")).toHaveCount(0);
    await expect(page.locator(".gc-view .gc-primary")).toHaveText("New mission…");
    // Close sits over the end of the summary's bar, beside the summary and not inside it.
    const bar = await box(guide.locator("summary")),
      close = await box(guide.locator('[data-action="closeGuide"]'));
    expect(close.top).toBeGreaterThanOrEqual(bar.top);
    expect(close.bottom).toBeLessThanOrEqual(bar.bottom);
    expect(close.right).toBeLessThanOrEqual(bar.right);
    await expect(guide.locator("summary button, summary a")).toHaveCount(0);
    await fitsInside(page);
    await shot(page, `guide-campaign-empty-${height}`);
    await guide.locator('.gc-guide-step [data-action="guideStep"][data-step="1"]').click();
    await expect.poll(() => page.evaluate(() => globalThis.__ran.map(entry => entry.name))).toEqual(["newMission"]);
  });

  test(`Prep: folded under the header, 94px, the next step on one line (${height})`, async ({ page }) => {
    await openGuide(page, [paperMoon(twoScenes)], { view: "prep", missionId: "pm", height });
    const guide = page.locator(".gc-view [data-guide-slot] .gc-guide");
    await expect(guide).toBeVisible();
    await expect(page.locator(".gc-panels .gc-guide")).toHaveCount(0);
    expect((await box(guide)).height).toBe(94);
    const header = await box(page.locator(".fixture-header")),
      own = await box(guide),
      scenes = await box(page.locator(".gc-view > details.gc-section"));
    expect(own.top).toBe(header.bottom + 4);
    expect(scenes.top).toBe(own.bottom + 4);
    await expect(guide.locator("summary")).toHaveText("First mission guide: 2 of 6 done");
    await expect(guide.locator(".gc-guide-next")).toContainText("Next: 3. Link a map");
    expect((await box(guide.locator(".gc-guide-next"))).height).toBe(36);
    // Steps 2 to 5 hold the filled button back (plan 8).
    await expect(page.locator(".gc-primary")).toHaveCount(0);
    await fitsInside(page);
    await shot(page, `guide-prep-folded-${height}`);
  });
}

test("the open guide of an empty Campaign folds by itself once a mission exists", async ({ page }) => {
  await openGuide(page, []);
  const details = page.locator(".gc-guide details");
  await expect(details).toHaveAttribute("open", "");
  // Let the toggle event the browser queues for a drawn-open <details> arrive; it is not the GC's choice.
  await page.waitForTimeout(100);
  await page.evaluate(async () => {
    const record = { state: "planned", order: 1, storyScenes: { i: { sort: 0, kind: "intel" } } };
    globalThis.game.journal.push({ id: "pm", name: "Paper Moon", flags: { spycraft2: { mission: record } } });
    await new Promise(resolve => setTimeout(resolve, 10));
    await globalThis.__app.render();
  });
  await expect(page.locator(".gc-guide summary")).toHaveText("First mission guide: 1 of 6 done");
  await expect(details).not.toHaveAttribute("open", "");
  await expect(page.locator(".gc-guide-next")).toBeVisible();
});

test("a step button opens the guide's mission in Prep, then the step's own place", async ({ page }) => {
  await openGuide(page, [paperMoon(twoScenes)]);
  const next = page.locator('.gc-guide-next [data-action="guideStep"]');
  await expect(next).toHaveText("Pick a map…");
  await next.click();
  await expect
    .poll(() => page.evaluate(() => globalThis.__ran))
    .toEqual([{ name: "openStoryScene", missionId: "pm", key: "a", at: "maps", step: "3", view: "prep" }]);
  expect(await page.evaluate(() => globalThis.__app.missionId)).toBe("pm");
});

test("step 2 puts the keyboard in Prep's quick-add field", async ({ page }) => {
  await openGuide(page, [paperMoon()]);
  const before = await page.evaluate(() => globalThis.__renders);
  await page.locator('.gc-guide-next [data-action="guideStep"]').click();
  // Wait for runAction (both showView and the post-action redraw) to settle so focus must survive the second render.
  await expect.poll(() => page.evaluate(n => !globalThis.__app.busy && globalThis.__renders > n, before)).toBe(true);
  await expect(page.locator('[data-guide-target="quickAdd"]')).toBeFocused();
  await page.evaluate(() => globalThis.__app.render());
  await expect(page.locator('[data-guide-target="quickAdd"]')).toBeFocused();
  await expect(page.locator(".gc-shell")).toHaveAttribute("data-view", "prep");
  await expect(page.locator(".gc-guide-hint")).toHaveText(
    "Make dramatic is in a row's menu. Or skip planning: Start works with just a name."
  );
});

test("Skip ticks the map step; a fold lasts through a redraw", async ({ page }) => {
  await openGuide(page, [paperMoon(twoScenes)], { view: "prep", missionId: "pm" });
  const guide = page.locator(".gc-guide");
  await guide.locator("summary").click();
  await expect(guide.locator(".gc-guide-next")).toBeHidden();
  await expect(guide.locator('.gc-guide-step[data-step="3"]')).toHaveAttribute("aria-current", "step");
  await guide.locator('.gc-guide-step [data-action="skipGuideMap"]').click();
  await expect(guide.locator("summary")).toHaveText("First mission guide: 3 of 6 done");
  await expect(guide.locator("details")).toHaveAttribute("open", "");
  await expect(guide.locator('.gc-guide-step[data-step="4"]')).toHaveAttribute("aria-current", "step");
  await expect(guide.locator('[data-action="skipGuideMap"]')).toHaveCount(0);
  expect(await page.evaluate(() => globalThis.__flags.missionGuide)).toEqual({ mapSkipped: true });
  await fitsInside(page);
  await shot(page, "guide-prep-open");
});

test("step 6: Start for the guide's mission, the filled button freed, a long name cut inside the row", async ({
  page
}) => {
  const long = paperMoon(ready, { name: "Operation Extraordinarily Long Winded Paper Moon Rising" });
  await openGuide(page, [long], { view: "prep", missionId: "pm" });
  const guide = page.locator(".gc-guide"),
    start = guide.locator('.gc-guide-next [data-action="guideStep"]');
  await expect(start).toHaveAttribute("data-tooltip", "Start Operation Extraordinarily Long Winded Paper Moon Rising…");
  // The Start button gives way to the step's words; its note is read whole underneath.
  expect((await box(start)).width).toBeLessThanOrEqual((await box(guide)).width * 0.6);
  expect((await box(guide.locator(".gc-guide-next"))).height).toBe(36);
  await expect(guide.locator(".gc-guide-next .gc-guide-label")).toHaveText("Next: 6. Start the mission");
  await expect(guide.locator(".gc-guide-hint")).toContainText("Press Start when your players sit down");
  await fitsInside(page);
  await expect(page.locator(".gc-view .gc-primary")).toHaveCount(1);
  await expect(guide.locator(".gc-primary")).toHaveCount(0);
  await shot(page, "guide-prep-step6");
  await start.click();
  await expect
    .poll(() => page.evaluate(() => globalThis.__ran.map(({ name, missionId }) => ({ name, missionId }))))
    .toEqual([{ name: "startMission", missionId: "pm" }]);
});

test("Close takes the guide away, says how to get it back, and Show brings it back", async ({ page }) => {
  await openGuide(page, [paperMoon(twoScenes)], { view: "prep", missionId: "pm" });
  await page.locator('[data-action="closeGuide"]').click();
  await expect(page.locator(".gc-guide")).toHaveCount(0);
  await expect(page.locator("[data-guide-slot]")).toBeHidden();
  expect(await page.evaluate(() => globalThis.__notices)).toEqual([
    "First mission guide closed. To bring it back, open More mission tools in Prep."
  ]);
  // Closed, it no longer holds the filled button back.
  await expect(page.locator(".gc-view .gc-primary")).toHaveCount(1);
  await page.evaluate(async () => {
    const registry = await import("http://sc2.test/module/apps/gc/missions/console/registry.mjs");
    await globalThis.__app.runAction(registry.consoleAction("showGuide"), null, null);
  });
  await expect(page.locator("[data-guide-slot] .gc-guide")).toBeVisible();
  await expect(page.locator(".gc-guide summary")).toBeFocused();
  await page.evaluate(() => globalThis.__app.render());
  await expect(page.locator(".gc-guide summary")).toBeFocused();
  await expect(page.locator(".gc-primary")).toHaveCount(0);
});

test("Start closes the guide for good, read from the mission in play even when its journal is stale", async ({
  page
}) => {
  await openGuide(page, [paperMoon(twoScenes)], { view: "prep", missionId: "pm" });
  await expect(page.locator(".gc-guide")).toBeVisible();
  // Start writes the setting first; the journal's copy is mirrored later and still reads Planned.
  await page.evaluate(async () => {
    const planned = globalThis.game.journal[0].flags.spycraft2.mission;
    await globalThis.game.settings.set("spycraft2", "mission", {
      ...planned,
      missionId: "pm",
      state: "active",
      active: true
    });
    await new Promise(resolve => setTimeout(resolve, 10));
    await globalThis.__app.showView("prep", { missionId: "pm" });
  });
  expect(await page.evaluate(() => globalThis.game.journal[0].flags.spycraft2.mission.state)).toBe("planned");
  await expect(page.locator(".gc-guide")).toHaveCount(0);
  await page.evaluate(() => globalThis.__app.showView("campaign"));
  await expect(page.locator(".gc-guide")).toHaveCount(0);
});

test("each console draws the guide, and fills its button, for the mission open in its own Prep", async ({ page }) => {
  const saltLine = { id: "sl", name: "Salt Line", record: { state: "planned", order: 0, storyScenes: { ...ready } } };
  await openGuide(page, [saltLine, paperMoon()], { view: "prep", missionId: "sl" });
  // Another console (the sidebar tab behind this window) has Paper Moon open, which is still at step 2.
  await page.evaluate(async () => {
    globalThis.ui.gc = { missionId: "pm" };
    await globalThis.__app.render();
  });
  await expect(page.locator(".gc-guide summary")).toHaveText("First mission guide: 5 of 6 done");
  await expect(page.locator('.gc-guide-next [data-action="guideStep"]')).toHaveAttribute("data-mission-id", "sl");
  // Salt Line is at step 6, so this console's Start is filled; Paper Moon's step 2 does not hold it back.
  await expect(page.locator(".gc-view .gc-primary")).toHaveCount(1);
});

test("a world moved from the old console starts with the guide closed", async ({ page }) => {
  const old = { id: "old", name: "Gannet", record: { state: "filed", legacy: true, order: 0, storyScenes: {} } };
  await openGuide(page, [old, paperMoon()]);
  await expect(page.locator(".gc-guide")).toHaveCount(0);
});

test("the 300px sidebar tab: the guide wraps nothing out of its panel", async ({ page }) => {
  await openGuide(page, [paperMoon(twoScenes)], { view: "prep", missionId: "pm", popout: false });
  await expect(page.locator(".gc-guide")).toBeVisible();
  await fitsInside(page);
  await page.locator(".gc-guide summary").click();
  await fitsInside(page);
  await shot(page, "guide-sidebar-open");
});
