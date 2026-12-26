/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The Campaign view of the new GC Console in a browser (docs/design/gc-console.md 6.1, 6.2, 5.1): the real shell,
 * view module, templates and stylesheets over a stand-in for Foundry's sidebar tab, as missions-shell.spec.mjs does.
 * The world's readers (`console/context.mjs`, `campaign/world.mjs`), the write path (`missions/ops.mjs`) and the Undo
 * notes (`campaign/campaign-undo.mjs`) are replaced, so the test sets the missions and sees which operations were asked for. With `SHOT_DIR` set, each state
 * is also written there as a PNG. All names are invented.
 */
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createEnvironment, ROOT } from "../lib/hbs-harness.mjs";
import { systemCss } from "../lib/system-css.mjs";

const ORIGIN = "http://sc2.test";
const SHELL = "systems/spycraft2/templates/apps/gc/missions/shell.hbs";
const DIALOG = "systems/spycraft2/templates/apps/gc/missions/campaign/new-mission.hbs";
const SEASON = "systems/spycraft2/templates/apps/gc/missions/campaign/season.hbs";
const PLAYED = "systems/spycraft2/templates/apps/gc/missions/campaign/played-order.hbs";
const hbs = createEnvironment({
  sources: { "fixture/prep.hbs": `<p class="gc-note" id="prep-of">Prep of {{shell.missionId}}</p>` }
});

const SWAPS = {
  "missions/console/context.mjs": `
import { primaryAction, settingState, shellView, statusStrip } from "./shell-view.mjs";
export function shellContext({ stored = null, missionId = null } = {}) {
  const w = globalThis.__world, setting = settingState(w.record), state = setting === "filed" ? "none" : setting;
  const missions = w.missions.filter(m => !m.deleted).map(m => ({ id: m.id, name: m.name, state: m.record.state ?? "planned", order: m.record.order ?? 0, code: m.record.code ?? "" }))
    .sort((a, b) => a.order - b.order);
  const view = shellView(state, stored, null), first = missions.find(m => m.state === "planned") ?? null;
  return { view, state, key: null, setting, record: setting === "none" ? null : w.record, missions, missionId, fight: null,
    strip: statusStrip({ record: w.record, nextPlanned: first, missions: missions.length, gcDice: 0 }),
    primary: primaryAction({ view, missions: missions.length, setting, firstPlannedId: first?.id ?? null }) };
}`,
  "console/campaign/world.mjs": `
export const campaignWorld = ({ prepMissionId = null } = {}) => ({ ...globalThis.__world, prepMissionId });
export const deletedMissionsFolder = () => ({ id: "bin" });
export const missionsRootFolder = () => ({ id: "root" });
export const journalUpdateRedraws = () => false;`,
  "missions/copies-world.mjs": `
export const duplicateMission = async (journal, options) => (globalThis.__duplicated = { id: journal?.id, options }, null);`,
  // The Undo notes load the Play view's operations, which this page has no Foundry for.
  "console/campaign/campaign-undo.mjs": `
export const CAMPAIGN_UNDO_OPS = [];
export const postCampaignUndo = async () => null;`,
  "missions/ops.mjs": `
globalThis.__ops = [];
export const registerMissionOp = () => {};
export const missionOp = async (name, args) => (globalThis.__ops.push({ name, args }), { ok: true, status: "done" });`
};

const SETUP = `
const store = {};
globalThis.__notices = [];
globalThis.Hooks = { on() {}, once() {} };
globalThis.game = {
  user: { isGM: true },
  settings: { get: (scope, key) => store[key], set: async (scope, key, value) => (store[key] = value) },
  tooltip: { deactivate() {} }
};
globalThis.ui = { notifications: { warn: text => globalThis.__notices.push(text), info() {}, error: text => globalThis.__notices.push(text) } };
class FakeTab {
  constructor({ popout = false } = {}) {
    this.id = "gc";
    this.isPopout = popout;
    this.options = { actions: this.constructor.DEFAULT_OPTIONS.actions };
  }
  async _prepareContext() { return {}; }
  _canRender() {}
  _preRender() {}
  _onRender() {}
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
  utils: { randomID: () => "id" + Math.random().toString(36).slice(2, 10) },
  applications: {
    api: { HandlebarsApplicationMixin: Base => Base, DialogV2: {} },
    sidebar: { AbstractSidebarTab: FakeTab },
    handlebars: {
      renderTemplate: (path, { shell, ...data }) =>
        renderHbs(path, JSON.parse(JSON.stringify({ ...data, shell: { view: shell?.view, primary: shell?.primary, narrow: shell?.narrow, missionId: shell?.missionId } })))
    }
  }
};
`;

const blank = {
  state: "planned",
  order: 0,
  code: "",
  seasonId: "s1",
  date: null,
  storyScenes: {},
  team: [],
  mapsFolderId: null
};
const scenes = (count, played = 0) =>
  Object.fromEntries([
    ["i", { sort: 0, kind: "intel" }],
    ...Array.from({ length: count }, (_, index) => [
      `s${index}`,
      {
        sort: index + 1,
        kind: "standard",
        title: `Part ${index + 1}`,
        played: index < played ? { order: index + 1 } : null
      }
    ])
  ]);
const mission = (id, name, change = {}, extra = {}) => ({ id, name, record: { ...blank, name, ...change }, ...extra });
const SEASONS = {
  s1: { name: "Season 1", qualities: [], sort: 1 },
  s2: { name: "Vienna 1962-63", qualities: ["historical"], historicalYear: "dates", sort: 2 }
};
const AGENTS = [
  { id: "k", name: "Ruth Ambler", codename: "Kestrel", level: 5, hasPlayer: true },
  { id: "g", name: "Leo Varga", codename: "Gannet", level: 5, hasPlayer: true },
  { id: "t", name: "Sam Oduya", codename: "Tinker", level: 4, hasPlayer: true }
];
const filed = Array.from({ length: 6 }, (_, index) =>
  mission(
    `f${index}`,
    index === 5 ? "Cold Lantern" : `Filed operation ${index + 1}`,
    {
      state: "filed",
      playedOrder: index + 1,
      date: { year: 1955 + index },
      storyScenes: scenes(3, 3)
    },
    index === 5 ? { toSettle: 2 } : {}
  )
);
const campaign = (change = {}) => ({
  record: {},
  seasons: SEASONS,
  campaign: { seasonId: "s1" },
  settingId: null,
  agents: AGENTS,
  missions: [
    mission("pm", "Paper Moon", {
      order: 1,
      code: "PM",
      seasonId: "s2",
      date: { year: 1962, month: 10 },
      storyScenes: scenes(4),
      mapsFolderId: "mf"
    }),
    mission("sl", "Salt Line", { order: 2, code: "SL", date: { year: 1963 } }, { notes: 2 }),
    mission("qo", "Quiet Orchard", { order: 3, code: "QO", date: { year: 1983 } }),
    ...filed
  ],
  ...change
});

async function openCampaign(page, world, { popout = true, width = 480, height = 752, screen = [1366, 768] } = {}) {
  await page.setViewportSize({ width: screen[0], height: screen[1] });
  await page.route(`${ORIGIN}/**`, route => {
    const path = new URL(route.request().url()).pathname.slice(1);
    if (path === "") return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>campaign</title>" });
    const swap = Object.keys(SWAPS).find(end => path.endsWith(end));
    return route.fulfill({
      contentType: "text/javascript",
      body: swap ? SWAPS[swap] : readFileSync(join(ROOT, path), "utf8")
    });
  });
  await page.exposeFunction("renderHbs", (path, context) => hbs.render(path, context, { root: context }));
  await page.goto(`${ORIGIN}/`);
  await page.setContent(
    `<style>*{box-sizing:border-box}body{margin:0}
      .application{position:absolute;top:8px;left:100px;width:${width}px;height:${height}px;display:flex;flex-direction:column;overflow:hidden}
      .window-header{flex:0 0 36px}.window-content{flex:1;min-height:0;padding:16px}
      ${systemCss()}
      #host .application{border:0;padding:0;box-shadow:none}</style><div id="host"></div><button id="outside">Map</button>`
  );
  await page.evaluate(
    async ({ setup, world, popout, origin }) => {
      globalThis.__world = world;
      new Function(setup)();
      foundry.utils.escapeHTML = (await import(`${origin}/tools/lib/fake-foundry.mjs`)).escapeHTML;
      const registry = await import(`${origin}/module/apps/gc/missions/console/registry.mjs`);
      const view = await import(`${origin}/module/apps/gc/missions/console/campaign/campaign.mjs`);
      view.registerCampaignView();
      registry.registerConsoleView("prep", { template: "fixture/prep.hbs" });
      globalThis.__dialog = await import(`${origin}/module/apps/gc/missions/console/campaign/new-mission-dialog.mjs`);
      globalThis.__details = await import(
        `${origin}/module/apps/gc/missions/console/campaign/mission-details-dialog.mjs`
      );
      globalThis.__season = await import(`${origin}/module/apps/gc/missions/console/campaign/season-dialog.mjs`);
      const { MissionsConsole } = await import(`${origin}/module/apps/gc/missions/console/shell.mjs`);
      globalThis.__app = new MissionsConsole({ popout });
      await globalThis.__app.render();
    },
    { setup: SETUP, world, popout, origin: ORIGIN }
  );
}

const box = locator => locator.evaluate(el => el.getBoundingClientRect().toJSON());
const shot = async (page, name) => {
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` });
};

for (const [screen, height] of [
  [[1366, 768], 752],
  [[1920, 1080], 800]
])
  test(`the Missions section's blocks have the plan's heights at 480 x ${height}, with one filled button and no sideways scroll`, async ({
    page
  }) => {
    await openCampaign(page, campaign(), { height, screen });
    const view = page.locator('.gc-view[data-view="campaign"]');
    expect((await box(view.locator(".gc-campaign-missions > summary"))).height).toBe(44);
    expect((await box(view.locator(".gc-campaign-frame-missions .gc-campaign-main"))).height).toBeLessThanOrEqual(44);
    expect((await box(view.locator(".gc-campaign-filters"))).height).toBe(36);
    const rows = view.locator('[data-grid="planned"] .gc-mission-row');
    await expect(rows).toHaveCount(3);
    for (const row of await rows.all()) expect(Math.round((await box(row)).height)).toBe(36);
    expect((await box(view.locator('[data-campaign-group="filed"] > summary'))).height).toBe(44);
    expect((await box(view.locator(".gc-campaign-seasons > summary"))).height).toBe(44);
    await expect(view.locator('[data-campaign-group="filed"] > summary')).toContainText("Filed (6)");
    await expect(view.locator('[data-campaign-group="filed"] > summary')).toContainText("Cold Lantern: 2 to settle");
    // One filled button: the first Planned mission's Start.
    await expect(page.locator(".gc-shell .gc-primary")).toHaveCount(1);
    await expect(page.locator(".gc-shell .gc-primary")).toHaveText("Start Paper Moon…");
    await expect(rows.nth(0)).toContainText("PLANNED");
    await expect(rows.nth(0)).toContainText("Oct 1962");
    await expect(rows.nth(0)).toContainText("4 story scenes");
    await expect(rows.nth(1)).toContainText("2 notes");
    await expect(rows.nth(2)).toContainText("no plan yet");
    const body = page.locator(".gc-console-body");
    expect(await body.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    // The whole view fits the window without scrolling down.
    expect(await page.locator(".window-content").evaluate(el => el.scrollHeight <= el.clientHeight)).toBe(true);
    await shot(page, `campaign-${height}`);
  });

test("Filed rows are drawn when the group is opened, in played order, and stay open across a redraw", async ({
  page
}) => {
  await openCampaign(page, campaign());
  const group = page.locator('[data-campaign-group="filed"]');
  await expect(group.locator(".gc-mission-row")).toHaveCount(0);
  await group.locator("summary").click();
  await expect(group.locator(".gc-mission-row")).toHaveCount(6);
  await expect(group.locator(".gc-mission-row").last()).toContainText("2 to settle");
  await page.evaluate(() => globalThis.__app.render());
  await expect(group.locator(".gc-mission-row")).toHaveCount(6);
  expect(await group.evaluate(el => el.open)).toBe(true);
  await shot(page, "campaign-filed-open");
});

test("a long mission name is cut before its date, its count and its menu, in the row and on Start", async ({
  page
}) => {
  const world = campaign();
  world.missions[0].name = world.missions[0].record.name = "Operation Paper Moon over the Danube at Midnight in Winter";
  await openCampaign(page, world);
  const row = page.locator('[data-grid="planned"] .gc-mission-row').first();
  const rowBox = await box(row),
    menu = await box(row.locator("[data-row-menu]")),
    detail = await box(row.locator(".gc-mission-detail"));
  expect(menu.right).toBeLessThanOrEqual(rowBox.right + 0.5);
  expect(detail.right).toBeLessThanOrEqual(menu.left + 0.5);
  expect(await row.locator(".gc-mission-name").evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
  await expect(row.locator(".gc-mission-open")).toHaveAttribute("data-tooltip", /Midnight in Winter$/);
  const main = await box(page.locator(".gc-campaign-frame-missions .gc-campaign-main"));
  expect(main.height).toBeLessThanOrEqual(44);
  expect((await box(page.locator('[data-action="newMission"]'))).right).toBeLessThanOrEqual(main.right + 0.5);
  expect(await page.locator(".gc-console-body").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("a row's menu opens under its button, takes the arrow keys, and Esc gives the focus back", async ({ page }) => {
  await openCampaign(page, campaign());
  const button = page.locator('[data-row-menu][data-key="sl"]');
  await button.focus();
  await page.keyboard.press("Enter");
  const menu = page.locator('.gc-row-menu-list[role="menu"]');
  await expect(menu).toBeVisible();
  await expect(menu.locator('[role="menuitem"]')).toHaveText([
    "Open in Prep",
    "Edit details…",
    "Start mission…",
    "Duplicate",
    "Export JSON…",
    "Open journal",
    "Move to top",
    "Delete…"
  ]);
  await expect(button).toHaveAttribute("aria-expanded", "true");
  await expect(menu.locator('[role="menuitem"]').first()).toBeFocused();
  const shell = await box(page.locator(".gc-shell")),
    placed = await box(menu);
  expect(placed.left).toBeGreaterThanOrEqual(shell.left);
  expect(placed.right).toBeLessThanOrEqual(shell.right);
  expect(placed.top).toBeGreaterThanOrEqual((await box(button)).bottom);
  for (const item of await menu.locator('[role="menuitem"]').all())
    expect((await box(item)).height).toBeGreaterThanOrEqual(36);
  await shot(page, "campaign-row-menu");
  await page.keyboard.press("ArrowUp");
  await expect(menu.locator('[role="menuitem"]').last()).toBeFocused();
  await page.keyboard.press("m");
  await expect(menu.locator('[role="menuitem"]', { hasText: "Move to top" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(button).toBeFocused();
  await expect(button).not.toHaveAttribute("aria-expanded", "true");
  expect(await page.evaluate(() => globalThis.__ops)).toEqual([]);
});

test("the menu's choices act: Move to top asks for the reorder, Open in Prep opens Prep on that mission", async ({
  page
}) => {
  await openCampaign(page, campaign());
  await page.locator('[data-row-menu][data-key="qo"]').click();
  await page.locator('[role="menuitem"]', { hasText: "Move to top" }).click();
  await expect
    .poll(() => page.evaluate(() => globalThis.__ops))
    .toEqual([{ name: "reorderMissions", args: { id: "qo", to: 0 } }]);
  // The first Planned mission cannot move further up; a press outside closes the menu.
  await page.locator('[data-row-menu][data-key="pm"]').click();
  await expect(page.locator('[role="menuitem"]', { hasText: "Open maps folder" })).toHaveCount(1);
  await expect(page.locator('[role="menuitem"]', { hasText: "Move to top" })).toHaveCount(0);
  await page.locator("#outside").click();
  await expect(page.locator(".gc-row-menu-list")).toHaveCount(0);
  await page.locator('[data-row-menu][data-key="sl"]').click();
  await page.locator('[role="menuitem"]', { hasText: "Open in Prep" }).click();
  await expect(page.locator("#prep-of")).toHaveText("Prep of sl");
});

test("filters narrow the list, say when nothing matches, and the date order is one timeline", async ({ page }) => {
  await openCampaign(page, campaign());
  const view = page.locator('.gc-view[data-view="campaign"]');
  await view.locator('select[data-campaign-choice="season"]').selectOption({ label: "Vienna 1962-63" });
  await expect(view.locator('[data-grid="planned"] .gc-mission-row')).toHaveCount(1);
  await expect(view.locator('[data-grid="planned"]')).not.toHaveAttribute("data-reorder", /./);
  await view.locator('select[data-campaign-choice="decade"]').selectOption({ label: "1980s" });
  await expect(view.locator(".gc-campaign-nomatch")).toContainText("No missions match these filters.");
  await view.locator('[data-action="clearMissionFilters"]').click();
  await expect(view.locator('[data-grid="planned"] .gc-mission-row')).toHaveCount(3);
  await view.locator('select[data-campaign-choice="sort"]').selectOption("date");
  const lines = view.locator('[data-grid="timeline"] > [role="row"]');
  await expect(lines.first()).toContainText("Filed operation 1");
  await expect(view.locator(".gc-mission-gap")).toContainText(["20 years pass"]);
  expect(await page.locator(".gc-console-body").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await shot(page, "campaign-timeline");
  await view.locator('select[data-campaign-choice="sort"]').selectOption("planned");
});

test("with no missions the view explains itself and New mission is the filled button", async ({ page }) => {
  await openCampaign(page, campaign({ missions: [] }));
  await expect(page.locator(".gc-campaign-empty")).toContainText("No missions yet.");
  await expect(page.locator(".gc-shell .gc-primary")).toHaveCount(1);
  await expect(page.locator(".gc-shell .gc-primary")).toHaveText("New mission…");
  await shot(page, "campaign-empty");
});

test("in the 300px sidebar tab rows keep their name and menu, and nothing scrolls sideways", async ({ page }) => {
  const world = campaign({
    missions: [...campaign().missions, mission("old", "Dropped Thread", { order: 9 }, { deleted: true })]
  });
  await openCampaign(page, world, { popout: false, width: 300 });
  const view = page.locator('.gc-view[data-view="campaign"]');
  expect(await page.locator(".gc-console-body").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  const row = view.locator('[data-grid="planned"] .gc-mission-row').first();
  expect((await box(row.locator(".gc-mission-name"))).width).toBeGreaterThan(60);
  await expect(row.locator(".gc-mission-date")).toBeHidden();
  await view.locator('[data-campaign-group="deleted"] > summary').click();
  await expect(view.locator('[data-action="restoreMission"]')).toHaveCount(1);
  await view.locator('[data-action="restoreMission"]').click();
  await expect
    .poll(() => page.evaluate(() => globalThis.__ops))
    .toEqual([{ name: "restoreMission", args: { journalId: "old", folderId: "root" } }]);
  await shot(page, "campaign-sidebar");
});

test("in the 300px sidebar tab a season with many qualities is cut short, not scrolled sideways", async ({ page }) => {
  const seasons = {
    ...SEASONS,
    s3: { name: "Long Winter", qualities: ["big-budget", "black-and-white", "bleak", "bloodbath"], sort: 3 }
  };
  await openCampaign(page, campaign({ seasons }), { popout: false, width: 300 });
  const view = page.locator('.gc-view[data-view="campaign"]');
  await view.locator(".gc-campaign-seasons > summary").click();
  const detail = view.locator('.gc-season-grid [data-key="s3"] .gc-mission-detail');
  await expect(detail).toBeVisible();
  await expect(detail).toHaveAttribute("data-tooltip", /Bleak/);
  expect(await page.locator(".gc-console-body").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await view.locator(".gc-season-grid").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("in the 300px sidebar tab Agents puts the next team first and Organizations fit without sideways scroll", async ({
  page
}) => {
  const base = campaign();
  const world = {
    ...base,
    missions: base.missions.map(entry =>
      entry.id === "pm" ? { ...entry, record: { ...entry.record, team: ["t"] } } : entry
    ),
    agents: [
      ...AGENTS.map(agent => ({ ...agent, standing: { currency: "reputation", value: 12 } })),
      {
        id: "x",
        name: "Alexandria Montgomery-Featherstonehaugh",
        codename: "",
        level: 9,
        hasPlayer: false,
        standing: { currency: "netWorth", value: -2500000, burned: true, liquidation: true },
        openInjuries: 2
      }
    ],
    organizations: [
      {
        id: "o1",
        name: "The Directorate of Long Names and Longer Titles",
        agency: true,
        total: 42,
        status: "complete",
        bad: false,
        npcs: [{ uuid: "Actor.n1", name: "Dock guard" }]
      },
      { id: "o2", name: "Red Lantern", agency: false, total: 12, status: "2 problems", bad: true, npcs: [] }
    ]
  };
  await openCampaign(page, world, { popout: false, width: 300 });
  const view = page.locator('.gc-view[data-view="campaign"]');
  await view.locator(".gc-campaign-agents > summary").click();
  const rows = view.locator('[data-grid="agents"] .gc-mission-row');
  await expect(rows).toHaveCount(4);
  await expect(rows.first()).toContainText("Tinker");
  await expect(view.locator(".gc-campaign-agents > summary")).toContainText("next team first");
  await expect(rows.last().locator(".gc-agent-chip")).toHaveText("targeted");
  await expect(rows.last().locator(".gc-agent-injuries")).toHaveText("2 injuries");
  await view.locator(".gc-campaign-organizations > summary").click();
  await expect(view.locator(".gc-org-list li")).toHaveCount(2);
  // Something dragged over an organization outlines the row a drop would link to. (Opening the group redraws the
  // view once more, so the drag is sent again until it lands on the row as drawn now.)
  const target = view.locator(".gc-org-list li").nth(1);
  const drag = type =>
    target.evaluate((li, type) => {
      const data = new DataTransfer();
      data.setData("text/plain", JSON.stringify({ type: "Actor", uuid: "Actor.n2" }));
      li.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }));
      return li.classList.contains("gc-drop-target");
    }, type);
  await expect(async () => expect(await drag("dragover")).toBe(true)).toPass();
  expect(await drag("dragleave")).toBe(false);
  expect(await page.locator(".gc-console-body").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  for (const grid of await view.locator('[data-grid="agents"], .gc-org-list').all())
    expect(await grid.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await shot(page, "campaign-agents-sidebar");
});

test("the New mission dialog fits 560px, starts in Name, follows the name with a code and the ticks with the Threat Level", async ({
  page
}) => {
  await openCampaign(page, campaign());
  const html = hbs.render(
    DIALOG,
    await page.evaluate(world => globalThis.__dialog.newMissionContext(world, "u1"), campaign())
  );
  await page.evaluate(html => {
    const dialog = document.createElement("div");
    dialog.id = "dialog";
    dialog.className = "application dialog spycraft2 sc2-dialog";
    dialog.style.cssText = "left:620px;top:8px;width:560px;height:auto;max-height:752px";
    dialog.innerHTML = `<header class="window-header">New mission</header><section class="window-content"><form class="dialog-form standard-form"><div class="dialog-content standard-form">${html}</div><footer class="form-footer"><button type="button">Cancel</button><button type="submit">Create</button></footer></form></section>`;
    document.getElementById("host").append(dialog);
    globalThis.__dialog.wireNewMission(dialog);
  }, html);
  const dialog = page.locator("#dialog");
  expect(await dialog.locator(".window-content").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect((await box(dialog)).height).toBeLessThanOrEqual(752);
  await expect(dialog.locator("[data-sc2-first]")).toHaveAttribute("name", "name");
  // Plan 19.2: what is optional waits closed under More details, so the dialog is short and Name, Enter makes one.
  const more = dialog.locator(".gc-mission-more");
  await expect(more).not.toHaveAttribute("open", /.*/);
  await expect(dialog.locator('[name="code"]')).toBeHidden();
  await expect(dialog.locator('[name="seasonId"]')).toBeVisible();
  await expect(dialog.locator('[name="caliber"]')).toBeVisible();
  await shot(page, "new-mission-quick");
  await more.locator(":scope > summary").click();
  await dialog.locator('[name="name"]').fill("Operation Paper Moon");
  await expect(dialog.locator('[name="code"]')).toHaveValue("PM");
  await dialog.locator('[name="code"]').fill("MOON");
  await dialog.locator('[name="name"]').fill("Operation Paper Moons");
  await expect(dialog.locator('[name="code"]')).toHaveValue("MOON");
  const line = dialog.locator(".gc-mission-threat-line");
  await expect(line).toHaveText("3: career levels 5 + 5 + 4 = 14, divided by 5, rounded up (p.423).");
  await dialog.locator('[name="team.t"]').uncheck();
  await expect(line).toHaveText("2: career levels 5 + 5 = 10, divided by 5, rounded up (p.423).");
  // A season that follows each mission's date warns while there is no year; it never makes the year required.
  const warn = dialog.locator(".gc-mission-warn");
  await expect(warn).toBeHidden();
  await dialog.locator('[name="seasonId"]').selectOption({ label: "Vienna 1962-63" });
  await expect(warn).toHaveText(/Vienna 1962-63 takes its prices .* game clock/);
  await expect(dialog.locator('[name="year"]')).not.toHaveAttribute("required", /.*/);
  await dialog.locator('[name="year"]').fill("1962");
  await expect(warn).toBeHidden();
  await dialog.locator('[name="notes"]').fill("Swap the film.");
  const values = await page.evaluate(async origin => {
    const { formValues } = await import(`${origin}/module/apps/hold-until-valid.mjs`);
    return globalThis.__dialog.missionFormOf(formValues(document.querySelector("#dialog form")));
  }, ORIGIN);
  expect(values).toMatchObject({
    name: "Operation Paper Moons",
    code: "MOON",
    seasonId: "s2",
    team: ["k", "g"],
    caliber: 1,
    mapsFolder: true,
    notes: "Swap the film."
  });
  await shot(page, "new-mission");
});

/** A dialog as Foundry frames it: 560px, at most the viewport less 16px, the body scrolling over a fixed footer. */
async function showDialog(page, html, title) {
  await page.evaluate(
    ({ html, title }) => {
      document.getElementById("dialog")?.remove();
      const dialog = document.createElement("div");
      dialog.id = "dialog";
      dialog.className = "application dialog spycraft2 sc2-dialog";
      dialog.style.cssText = "left:620px;top:8px;width:560px;height:auto;max-height:752px";
      dialog.innerHTML = `<header class="window-header">${title}</header><section class="window-content"><form class="dialog-form standard-form"><div class="dialog-content standard-form">${html}</div><footer class="form-footer"><button type="button">Cancel</button><button type="submit">Save</button></footer></form></section>`;
      document.getElementById("host").append(dialog);
    },
    { html, title }
  );
  return page.locator("#dialog");
}

test("Mission details shows a mission in play with its lines, starts at the field asked for and fits 560px", async ({
  page
}) => {
  const world = campaign();
  world.missions[0].record = {
    ...world.missions[0].record,
    state: "active",
    active: true,
    team: ["k", "g", "t"],
    caliber: 3,
    threatLevel: 4
  };
  await openCampaign(page, world);
  const context = await page.evaluate(
    world => globalThis.__details.missionDetailsContext(world, world.missions[0], { field: "caliber", uid: "u2" }),
    world
  );
  const dialog = await showDialog(page, hbs.render(DIALOG, context), "Mission details: Paper Moon");
  await page.evaluate(() => globalThis.__dialog.wireNewMission(document.getElementById("dialog")));
  expect(await dialog.locator(".window-content").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect((await box(dialog)).height).toBeLessThanOrEqual(752);
  await expect(dialog.locator("[data-sc2-first]")).toHaveAttribute("name", "caliber");
  await expect(dialog.locator('[name="name"]')).toHaveValue("Paper Moon");
  await expect(dialog.locator('[name="caliber"]')).toHaveValue("3");
  await expect(dialog.locator('[name="copyFrom"]')).toHaveCount(0);
  await expect(dialog.locator('[name="threatAdjust"]')).toHaveCount(0);
  await expect(dialog.locator(".gc-mission-line")).toHaveText(
    "This mission is in play: changes here change the mission being played."
  );
  await expect(dialog.locator('[name="threatLevel"]')).toHaveValue("4");
  await expect(dialog.locator(".gc-mission-threat-line")).toHaveText("4, fixed at Start.");
  await expect(dialog).toContainText("Fixed at Start from the team.");
  await expect(dialog.locator('[name="state"]')).toHaveCount(0);
  await expect(dialog).toContainText("State: use End or Resume for the mission in play.");
  await expect(dialog).toContainText("The season in force (Season 1) does not change; use Switch… in Prep.");
  // A code the mission has is kept when the name changes.
  await dialog.locator('[name="name"]').fill("Operation Silver Birch");
  await expect(dialog.locator('[name="code"]')).toHaveValue("PM");
  await shot(page, "mission-details");
});

test("the season dialog keeps sixty qualities in a list that scrolls by itself and shows the year choices with Historical", async ({
  page
}) => {
  await openCampaign(page, campaign());
  const qualities = [
    { id: "historical", name: "Historical", page: 407, summary: "Set in a past year." },
    ...Array.from({ length: 59 }, (_, index) => ({
      id: `q${index}`,
      name: `Quality number ${index + 1}`,
      page: 405,
      summary: ""
    }))
  ];
  const context = await page.evaluate(
    qualities => globalThis.__season.seasonContext(null, { qualities, maps: [{ id: "m1", name: "Control's office" }] }),
    qualities
  );
  const dialog = await showDialog(page, hbs.render(SEASON, context), "New season");
  await page.evaluate(() => globalThis.__season.wireSeasonForm(document.getElementById("dialog")));
  expect(await dialog.locator(".window-content").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect((await box(dialog)).height).toBeLessThanOrEqual(752);
  const list = dialog.locator(".gc-season-quality-list");
  expect(await list.evaluate(el => el.scrollHeight > el.clientHeight && el.clientHeight <= 216)).toBe(true);
  await expect(dialog.locator(".gc-season-year")).toBeHidden();
  await dialog.locator('[name="quality.historical"]').check();
  await expect(dialog.locator(".gc-season-year")).toBeVisible();
  await expect(dialog.locator('[name="fixedYear"]')).toBeDisabled();
  await dialog.locator('[name="yearMode"][value="fixed"]').check();
  await expect(dialog.locator('[name="fixedYear"]')).toBeEnabled();
  await expect(dialog.locator('[name="flashback"]')).toBeEnabled();
  await shot(page, "season-dialog");
});

test("the Seasons section lists each season with the one in force marked, and its menu offers what the season allows", async ({
  page
}) => {
  await openCampaign(page, campaign());
  const section = page.locator(".gc-campaign-seasons");
  await section.locator("summary").click();
  const rows = section.locator(".gc-mission-row");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("in force");
  await expect(rows.nth(1)).toContainText("each mission's date");
  // Opening the section redraws the view once; the rows are measured after that.
  await expect.poll(async () => Math.round((await box(rows.nth(0))).height)).toBe(36);
  await expect.poll(async () => Math.round((await box(rows.nth(1))).height)).toBe(36);
  await rows.nth(0).locator("[data-row-menu]").click();
  await expect(page.locator('.gc-row-menu-list [role="menuitem"]')).toHaveText(["Edit season…", "Delete…"]);
  await page.keyboard.press("Escape");
  await rows.nth(1).locator("[data-row-menu]").click();
  await expect(page.locator('.gc-row-menu-list [role="menuitem"]')).toHaveText([
    "Edit season…",
    "Put in force…",
    "Delete…"
  ]);
  await shot(page, "campaign-seasons");
  await page.keyboard.press("Escape");
  expect(await page.locator(".gc-console-body").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("Played order and dates fits its dialog, moves rows with Alt+arrows and sorts by the dates given", async ({
  page
}) => {
  const old = (id, name, playedOrder, change = {}) =>
    mission(id, name, { state: "filed", legacy: true, playedOrder, ...change });
  const world = {
    ...campaign(),
    missions: [
      old("a", "Operation With A Rather Long Old Name From The Sixties", 1, { date: { year: 1962 } }),
      old("b", "Bravo", 2),
      old("c", "Charlie", 3, { date: { year: 1958, month: 4 }, team: ["k"] })
    ]
  };
  await openCampaign(page, world);
  const context = await page.evaluate(
    async ({ origin, world }) => {
      globalThis.__played = await import(`${origin}/module/apps/gc/missions/console/campaign/played-order-dialog.mjs`);
      return globalThis.__played.playedOrderContext(world);
    },
    { origin: ORIGIN, world }
  );
  const dialog = await showDialog(page, hbs.render(PLAYED, context), "Played order and dates");
  await page.evaluate(() => globalThis.__played.wirePlayedOrder(document.getElementById("dialog")));
  expect(await dialog.locator(".window-content").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  const names = () => dialog.locator(".gc-played-name").allTextContents();
  expect(await names()).toEqual(["Operation With A Rather Long Old Name From The Sixties", "Bravo", "Charlie"]);
  await expect(dialog.locator('[name="c.team.k"]')).toBeChecked();
  await dialog.locator('[name="b.year"]').focus();
  await page.keyboard.press("Alt+ArrowUp");
  expect(await names()).toEqual(["Bravo", "Operation With A Rather Long Old Name From The Sixties", "Charlie"]);
  await expect(dialog.locator('[name="b.year"]')).toBeFocused();
  await expect(dialog.locator(".gc-played-place").first()).toHaveText("1");
  // Up on the first row and Down on the last change nothing; Down then Up on a row puts it back.
  const rowsAt = dialog.locator(".gc-played-list > li");
  await rowsAt.first().locator('[data-played-move="-1"]').click();
  await rowsAt.last().locator('[data-played-move="1"]').click();
  expect(await names()).toEqual(["Bravo", "Operation With A Rather Long Old Name From The Sixties", "Charlie"]);
  await rowsAt.first().locator('[data-played-move="1"]').click();
  expect(await names()).toEqual(["Operation With A Rather Long Old Name From The Sixties", "Bravo", "Charlie"]);
  await rowsAt.nth(1).locator('[data-played-move="-1"]').click();
  expect(await names()).toEqual(["Bravo", "Operation With A Rather Long Old Name From The Sixties", "Charlie"]);
  await dialog.locator("[data-played-by-dates]").click();
  // Bravo is undated and keeps the first place; the dated two sort by year.
  expect(await names()).toEqual(["Bravo", "Charlie", "Operation With A Rather Long Old Name From The Sixties"]);
  for (const button of await dialog.locator("[data-played-move]").all())
    expect((await box(button)).height).toBeGreaterThanOrEqual(36);
  const rows = await page.evaluate(() => globalThis.__played.playedOrderForm(document.querySelector("#dialog form")));
  expect(rows.map(row => row.journalId)).toEqual(["b", "c", "a"]);
  expect(rows[1]).toEqual({
    journalId: "c",
    seasonId: "s1",
    date: { year: 1958, month: 4 },
    team: ["k"],
    shown: ["k", "g", "t"]
  });
  await shot(page, "played-order");
});
