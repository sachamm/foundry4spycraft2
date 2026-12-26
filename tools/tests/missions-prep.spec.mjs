/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The Prep view in a browser (docs/design/gc-console.md, 6.3): the real shell, view, template, stylesheets and plan
 * operations, over a stand-in for Foundry's sidebar tab and a world the test sets (as missions-shell.spec.mjs does).
 * The world's reader (`prep/world.mjs`) and the write path (`missions/ops.mjs`) are replaced: operations are applied
 * to the test's records at once. With `SHOT_DIR` set, the states are also written there as PNGs.
 */
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createEnvironment, ROOT } from "../lib/hbs-harness.mjs";
import { systemCss } from "../lib/system-css.mjs";

const ORIGIN = "http://sc2.test";
const SHELL = "systems/spycraft2/templates/apps/gc/missions/shell.hbs";
const hbs = createEnvironment();

const REPLACED = {
  "missions/console/context.mjs": `
import { prepMissionOf, primaryAction, settingState, shellView, statusStrip } from "./shell-view.mjs";
import { consoleFact } from "./registry.mjs";
export function shellContext({ stored = null, missionId = null } = {}) {
  const w = globalThis.__world, playing = w.inPlay ? w.records[w.inPlay] : null;
  const setting = settingState(playing), state = setting === "filed" ? "none" : setting;
  const missions = Object.entries(w.records).map(([id, r]) => ({ id, name: r.name, state: r.state, order: r.order, code: r.code }))
    .sort((a, b) => a.order - b.order);
  const view = shellView(state, stored, null), first = missions.find(m => m.state === "planned") ?? null;
  const prepMission = prepMissionOf(missions, missionId, playing ? w.inPlay : null);
  return { view, state, key: null, setting, record: playing ? { ...playing, missionId: w.inPlay } : null, missions,
    missionId: prepMission?.id ?? null, fight: null,
    strip: statusStrip({ record: playing, nextPlanned: first, missions: missions.length }),
    primary: primaryAction({ view, guide: consoleFact("guide", null), missions: missions.length, setting,
      firstPlannedId: first?.id ?? null, prepMission, anyStarted: true }) };
}`,
  "missions/console/prep/world.mjs": `
import { missionReadiness, storySceneXP } from "../../readiness.mjs";
export const seasonOf = () => null;
export const missionXPRows = () => ({ rows: [], rawTotal: 0 });
export function prepWorld(missionId) {
  const w = globalThis.__world, record = w.records[missionId];
  if (!record) return null;
  const playing = w.inPlay ? { id: w.inPlay, name: w.records[w.inPlay].name } : null;
  return { missionId, record, name: record.name, season: { name: "Season 1" },
    readiness: missionReadiness(record, { name: "Season 1" }, {}), xp: storySceneXP(record, {}),
    world: { inPlay: playing, inSetting: w.inPlay === missionId, threatLevel: 3, unlistedMaps: w.unlistedMaps ?? [],
      nowId: w.inPlay === missionId ? (w.storySceneId ?? null) : null } };
}`,
  "missions/ops.mjs": `
const ops = new Map();
export const registerMissionOp = (name, definition) => ops.set(name, definition);
export async function missionOp(name, args) {
  const w = globalThis.__world, record = w.records[args.journalId];
  // A test can hold the write, as a slow lead GC would.
  if (w.hold) await w.hold;
  // A test can have the lead GC refuse a write.
  if (w.refuse) return { ok: false, status: "refused", message: w.refuse };
  try {
    const changes = ops.get(name).apply({ journalId: args.journalId, inPlay: w.inPlay === args.journalId, record,
      sceneState: { storySceneId: w.storySceneId ?? null } }, args);
    Object.assign(record, changes.record ?? {});
    globalThis.__ops.push(name);
    return { ok: true, status: "done", result: changes.result };
  } catch (error) {
    return { ok: false, status: "refused", message: error.message };
  }
}`,
  "missions/console/dialog.mjs": `export const consoleDialog = async () => null, confirmKeyLabel = () => "", refocusConsoleDialog = () => {};`
};

/** Foundry's part of the frame: a tab that draws one template, keeps its root element and routes `data-action`. */
const SETUP = `
const store = {};
globalThis.__notices = [];
globalThis.__ops = [];
globalThis.__pressed = [];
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
    return this;
  }
}
/** Foundry's part of a window: it draws its one part, keeps the keyboard where it was and routes \`data-action\`. */
class FakeApp {
  constructor(options = {}) {
    this.id = options.id;
    this.options = { actions: this.constructor.DEFAULT_OPTIONS.actions };
    this.rendered = false;
  }
  async _prepareContext() { return {}; }
  async _preRender() {}
  _onRender() {}
  bringToFront() {}
  async minimize() { this.minimized = true; }
  async maximize() { this.minimized = false; }
  async render() {
    const context = await this._prepareContext({});
    if (!this.element) {
      this.element = document.createElement("div");
      this.element.id = this.id;
      this.element.className = "application " + this.constructor.DEFAULT_OPTIONS.classes.join(" ");
      this.element.innerHTML = '<header class="window-header"><h1 class="window-title"></h1></header><div class="window-content"></div>';
      document.getElementById("host").append(this.element);
      this.element.addEventListener("click", event => {
        const target = event.target.closest("[data-action]");
        if (target) this.options.actions[target.dataset.action]?.call(this, event, target);
      });
    }
    await this._preRender(context, {});
    const focus = this.element.querySelector(":focus"),
      again = focus?.id ? "#" + CSS.escape(focus.id) : focus?.name ? '[name="' + CSS.escape(focus.name) + '"]' : null;
    this.element.querySelector(".window-content").innerHTML = await renderHbs(this.constructor.PARTS.body.template, JSON.parse(JSON.stringify(context)));
    if (again) this.element.querySelector(again)?.focus();
    this.rendered = true;
    this._onRender(context, {});
    return this;
  }
  async close() {
    this.element?.remove();
    this.element = null;
    this.rendered = false;
  }
}
globalThis.foundry = {
  utils: { randomID: () => "id" + Math.random().toString(36).slice(2, 10) },
  applications: {
    api: { HandlebarsApplicationMixin: Base => Base, ApplicationV2: FakeApp },
    sidebar: { AbstractSidebarTab: FakeTab },
    handlebars: {
      renderTemplate: (path, { shell, ...data }) => renderHbs(path, JSON.parse(JSON.stringify(data)))
    }
  }
};
`;

const scene = (sort, kind, title, change = {}) => ({
  sort,
  kind,
  title,
  style: null,
  maps: [],
  objectives: [],
  antagonists: [],
  complications: [],
  events: [],
  leadsTo: [],
  handouts: [],
  played: null,
  extra: false,
  ...change
});
/** The plan's wireframe mission (6.3): an Intel Phase and four story scenes, the last one without an objective. */
const paperMoon = (change = {}) => ({
  name: "Paper Moon",
  state: "planned",
  order: 1,
  code: "PM",
  caliber: 2,
  team: ["a1"],
  date: { year: 1962, month: 10, day: null, hour: null },
  objectives: [
    { id: "o1", name: "Photograph the ledger", grade: 3 },
    { id: "o2", name: "Leave unseen", grade: 2 }
  ],
  antagonists: [{ id: "n1", name: "Dr. Kray", type: "special", full: true }],
  storyScenes: {
    i: scene(0, "intel", "Control's office", { maps: ["m0"], handouts: ["h1", "h2"] }),
    a: scene(1, "standard", "Embassy reception", {
      maps: ["m1"],
      objectives: ["o1", "o2"],
      antagonists: [{ key: "n1", place: 1, mayTurnUp: false }]
    }),
    b: scene(2, "dramatic", "The cipher room", { maps: ["m2"], objectives: ["o1"] }),
    c: scene(3, "standard", "Train to Linz", { objectives: ["o2"] }),
    d: scene(4, "standard", "Border crossing", { maps: ["m3"], antagonists: [{ key: "n1", place: 1 }] })
  },
  ...change
});
const saltLine = () => paperMoon({ name: "Salt Line", order: 2, code: "SL", storyScenes: {} });
const coldLantern = () => paperMoon({ name: "Cold Lantern", state: "active", order: 0, code: "CL", active: true });

/** Open the console on Prep over a world. `popout` is the Alt+G window; otherwise the 300px sidebar tab. */
async function openPrep(
  page,
  world,
  { popout = true, width = 480, height = 752, screen = [1366, 768], guide = null } = {}
) {
  await page.setViewportSize({ width: screen[0], height: screen[1] });
  await page.route(`${ORIGIN}/**`, route => {
    const path = new URL(route.request().url()).pathname.slice(1);
    if (path === "") return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>prep</title>" });
    const replaced = Object.keys(REPLACED).find(end => path.endsWith(end));
    return route.fulfill({
      contentType: "text/javascript",
      body: replaced ? REPLACED[replaced] : readFileSync(join(ROOT, path), "utf8")
    });
  });
  await page.exposeFunction("renderHbs", (path, context) => hbs.render(path, context, { root: context }));
  await page.goto(`${ORIGIN}/`);
  await page.setContent(
    `<style>*{box-sizing:border-box}body{margin:0}
      .application{position:absolute;top:8px;left:100px;width:${width}px;height:${height}px;display:flex;flex-direction:column;overflow:hidden}
      .window-header{flex:0 0 36px}.window-content{flex:1;min-height:0;padding:16px}
      ${systemCss()}
      #host .application{border:0;padding:0;box-shadow:none}
      #host .gc-story-scene-editor{left:620px;width:560px;height:auto}
      #host .gc-story-scene-editor .window-content{flex:0 1 auto}
      .window-title{margin:0;font-size:16px}</style><div id="host"></div>`
  );
  await page.evaluate(
    async ({ setup, world, popout, origin, guide }) => {
      globalThis.__world = world;
      new Function(setup)();
      foundry.utils.escapeHTML = (await import(`${origin}/tools/lib/fake-foundry.mjs`)).escapeHTML;
      // The maps of the world and the mission journals' pages, for the story scene editor.
      const maps = (world.maps ?? [["m1", "Embassy basement"]]).map(([id, name]) => ({
        id,
        name,
        view: async () => globalThis.__pressed.push(["viewMap", { key: id }])
      }));
      maps.get = id => maps.find(map => map.id === id);
      game.scenes = maps;
      game.journal = { get: id => (world.records[id] ? { id, pages: [] } : null) };
      const registry = await import(`${origin}/module/apps/gc/missions/console/registry.mjs`);
      const note = name => (event, target) => globalThis.__pressed.push([name, { ...target.dataset }]);
      // The actions other workstreams own, standing in for their views.
      registry.registerConsoleView("campaign", {
        template: "systems/spycraft2/templates/apps/gc/missions/prep/prep.hbs",
        prepare: () => ({ none: true, t: {} }),
        actions: {
          missionMenu: note("missionMenu"),
          editDetails: note("editDetails"),
          startMission: note("startMission"),
          newMission: note("newMission")
        }
      });
      if (guide) registry.registerConsoleFact("guide", () => guide);
      const { registerPrepView } = await import(`${origin}/module/apps/gc/missions/console/prep/prep.mjs`);
      registerPrepView();
      const { MissionsConsole } = await import(`${origin}/module/apps/gc/missions/console/shell.mjs`);
      globalThis.__app = new MissionsConsole({ popout });
      await globalThis.__app.render();
      await globalThis.__app.showView("prep");
    },
    { setup: SETUP, world, popout, origin: ORIGIN, guide }
  );
}

const box = locator => locator.evaluate(el => el.getBoundingClientRect().toJSON());
const view = page => page.locator('.gc-view[data-view="prep"]');
const rows = page => view(page).locator('[role="row"]');
const fits = locator => locator.evaluate(el => el.scrollWidth <= el.clientWidth);
const ops = page => page.evaluate(() => globalThis.__ops);
const shot = async (page, name) => {
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` });
};

for (const [screen, height] of [
  [[1366, 768], 752],
  [[1920, 1080], 800]
])
  test(`Prep's blocks have the plan's heights at 480 x ${height}: header 36, facts 52, summaries 44, rows 36`, async ({
    page
  }) => {
    await openPrep(page, { records: { pm: paperMoon(), sl: saltLine() } }, { height, screen });
    const top = (await box(view(page))).top,
      header = await box(view(page).locator(".gc-prep-header")),
      facts = await box(view(page).locator(".gc-prep-facts")),
      readiness = view(page).locator(".gc-prep-readiness"),
      scenes = view(page).locator(".gc-prep-scenes");
    expect(header.height).toBe(36);
    expect(header.top).toBe(top);
    expect(facts.height).toBe(52);
    expect(facts.top - header.bottom).toBe(4);
    expect((await box(readiness.locator("summary"))).height).toBe(44);
    expect((await box(scenes.locator("summary"))).height).toBe(44);
    await expect(rows(page)).toHaveCount(5);
    for (const row of await rows(page).all()) expect((await box(row)).height).toBe(36);
    // A note is one 36px row; a long one wraps rather than being cut.
    expect((await box(readiness.locator("li").first())).height).toBe(36);
    for (const note of await readiness.locator("li").all()) expect(await fits(note)).toBe(true);
    // The story-scene list with its quick-add row ends where the plan says it does, give or take a note (6.3).
    const notes = await readiness.locator("li").count(),
      add = await box(view(page).locator(".gc-prep-add")),
      widgets = await box(page.locator(".gc-top-widgets"));
    expect(add.height).toBe(36);
    expect(add.bottom - (await box(page.locator(".gc-console-body"))).top).toBeLessThanOrEqual(
      606 + (notes - 2) * 36 + 8 + widgets.height + 4
    );
    expect(await fits(page.locator(".gc-console-body"))).toBe(true);
    // One filled button: the first Planned mission's Start, which names it.
    await expect(page.locator(".gc-primary")).toHaveCount(1);
    await expect(page.locator(".gc-primary")).toHaveAttribute("aria-label", "Start Paper Moon…");
    await expect(view(page).locator(".gc-prep-date")).toHaveText("Oct 1962");
    await expect(view(page).locator(".gc-prep-facts .sc2-caption")).toHaveText([
      "Caliber",
      "Threat Level",
      "Base XP",
      "Per story scene"
    ]);
    await expect(rows(page).nth(2)).toContainText("2The cipher roomdramatic1 map1 objective");
    await expect(rows(page).nth(4).locator(".gc-prep-lacking")).toHaveText("no objective");
    await shot(page, `prep-${height}`);
  });

test("a long mission name is cut inside the Start button and the picker; 'Start', the dots and every row stay whole", async ({
  page
}) => {
  const record = paperMoon({ name: "The Long Night of the Paper Lanterns over the Harbour" });
  record.storyScenes.a.title = "A reception at the embassy that runs very late into the night";
  await openPrep(page, { records: { pm: record } });
  const start = view(page).locator(".gc-prep-start"),
    header = await box(view(page).locator(".gc-prep-header"));
  expect((await box(start)).right).toBeLessThanOrEqual(header.right);
  expect(await start.locator(".gc-prep-start-name").evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
  for (const part of await start.locator("span:not(.gc-prep-start-name)").all()) expect(await fits(part)).toBe(true);
  expect((await box(view(page).locator(".gc-prep-menu"))).right).toBeLessThanOrEqual(header.right + 0.5);
  // The title is cut first; the row's facts and its menu stay in view.
  const row = rows(page).nth(1);
  expect(await row.locator(".gc-prep-title").evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
  const rowBox = await box(row);
  for (const fact of await row.locator(".gc-prep-fact").all())
    expect((await box(fact)).right).toBeLessThanOrEqual(rowBox.right);
  expect((await box(row.locator("[data-row-menu]"))).right).toBeLessThanOrEqual(rowBox.right + 0.5);
  expect(await fits(page.locator(".gc-console-body"))).toBe(true);
  await expect(row.locator(".gc-prep-open")).toHaveAttribute("data-tooltip", /runs very late into the night · 1 map/);
});

test("the sidebar tab at 300 x 752: nothing runs past the edge, the picker and Start share the header", async ({
  page
}) => {
  await openPrep(page, { records: { pm: paperMoon(), sl: saltLine() } }, { popout: false, width: 300 });
  expect(await fits(page.locator(".gc-console-body"))).toBe(true);
  const body = await box(page.locator(".gc-console-body"));
  for (const control of await view(page).locator("button, select, input").all()) {
    const size = await box(control);
    if (!size.width) continue;
    expect(size.right, await control.evaluate(el => el.outerHTML.slice(0, 80))).toBeLessThanOrEqual(body.right);
    expect(size.height).toBeGreaterThanOrEqual(28);
  }
  await expect(view(page).locator(".gc-prep-date")).toBeHidden();
  // The header takes two lines here: state, picker and menu, then the Start button across the width.
  expect((await box(view(page).locator(".gc-prep-picker"))).width).toBeGreaterThan(120);
  const start = await box(view(page).locator(".gc-prep-start"));
  expect(start.top).toBeGreaterThan((await box(view(page).locator(".gc-prep-picker"))).bottom);
  expect(await fits(view(page).locator(".gc-prep-start-name"))).toBe(true);
  for (const row of await rows(page).all()) expect((await box(row)).height).toBe(36);
  // The four facts keep their names whole in two rows of two.
  for (const caption of await view(page).locator(".gc-prep-facts .sc2-caption").all())
    expect(await fits(caption)).toBe(true);
  await shot(page, "prep-sidebar");
});

test("past 720px the header and facts span both columns", async ({ page }) => {
  await openPrep(page, { records: { pm: paperMoon() } }, { width: 760 });
  const header = await box(view(page).locator(".gc-prep-header")),
    readiness = await box(view(page).locator(".gc-prep-readiness")),
    second = await box(view(page).locator(".gc-section").last());
  expect(header.width).toBeGreaterThan(700);
  // The shell balances the sections over two columns: the last one sits in the second.
  expect(second.left).toBeGreaterThan(readiness.right);
});

test("Base XP is the GC's to type: Enter keeps it with Clear beside it; Clear gives the rules' figure back", async ({
  page
}) => {
  await openPrep(page, { records: { pm: paperMoon() } });
  const fact = view(page).locator('[data-fact="baseXP"]'),
    rule = await fact.locator("[data-value-button]").textContent();
  await fact.locator("[data-value-button]").click();
  await page.keyboard.type("1200");
  await page.keyboard.press("Enter");
  await expect(fact.locator(".sc2-caption")).toHaveText("GC's base XP");
  await expect(fact.locator("[data-value-button]")).toHaveText("1,200");
  // The keyboard stays on the figure through the redraw.
  await expect(fact.locator("[data-value-button]")).toBeFocused();
  await expect(fact.locator("[data-value-button]")).toHaveAttribute("data-tooltip", `By the rules: ${rule}`);
  expect(await page.evaluate(() => globalThis.__world.records.pm.baseXpOverride)).toBe(1200);
  // The figure and Clear fit the 52px fact.
  expect((await box(fact)).height).toBe(52);
  expect(await fits(fact.locator(".sc2-value"))).toBe(true);
  expect(await fits(fact.locator(".sc2-caption"))).toBe(true);
  await fact.locator("[data-value-clear]").click();
  await expect(fact.locator(".sc2-caption")).toHaveText("Base XP");
  await expect(fact.locator("[data-value-button]")).toHaveText(rule);
  expect(await ops(page)).toEqual(["setBaseXpOverride", "setBaseXpOverride"]);
});

for (const width of [null, 300]) {
  test(`Base XP: a figure of 999,999 or more still fits with Clear${width ? " at 300px" : ""}`, async ({ page }) => {
    await openPrep(page, { records: { pm: paperMoon() } }, width ? { popout: false, width } : {});
    const fact = view(page).locator('[data-fact="baseXP"]');
    for (const typed of ["999999", "12345678"]) {
      await fact.locator("[data-value-button]").click();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type(typed);
      await page.keyboard.press("Enter");
      await expect(fact.locator("[data-value-button]")).toHaveText(Number(typed).toLocaleString("en"));
      const button = await box(fact.locator("[data-value-button]")),
        clear = await box(fact.locator("[data-value-clear]")),
        whole = await box(fact);
      // A figure past 999,999 is cut short rather than pushing Clear out of the fact; its name reads it whole.
      expect(await fits(fact.locator(".sc2-value"))).toBe(true);
      // Up to 999,999 the figure itself shows whole.
      if (typed.length <= 6) expect(await fits(fact.locator("[data-value-button]"))).toBe(true);
      expect(button.x).toBeGreaterThanOrEqual(whole.x);
      expect(clear.x + clear.width).toBeLessThanOrEqual(whole.x + whole.width);
      await expect(fact.locator("[data-value-button]")).toHaveAttribute(
        "aria-label",
        new RegExp(Number(typed).toLocaleString("en"))
      );
    }
  });
}

test("while a Base XP save runs, the figure takes no second edit, so a slow save never meets a newer one", async ({
  page
}) => {
  await openPrep(page, { records: { pm: paperMoon() } });
  await page.evaluate(() => {
    globalThis.__world.hold = new Promise(resolve => (globalThis.__release = resolve));
  });
  const fact = view(page).locator('[data-fact="baseXP"]');
  await fact.locator("[data-value-button]").click();
  await page.keyboard.type("1200");
  await page.keyboard.press("Enter");
  // Clicking the figure (or Clear) again during the save opens nothing.
  await fact.locator("[data-value-button]").click();
  await expect(fact.locator("input.gc-value-field")).toHaveCount(0);
  await page.evaluate(() => {
    delete globalThis.__world.hold;
    globalThis.__release();
  });
  await expect(fact.locator(".sc2-caption")).toHaveText("GC's base XP");
  await expect(fact.locator("[data-value-button]")).toHaveText("1,200");
  expect(await ops(page)).toEqual(["setBaseXpOverride"]);
});

test("a slow Base XP save that lands after the GC opened another mission leaves that mission's edit alone", async ({
  page
}) => {
  await openPrep(page, { records: { pm: paperMoon(), sl: saltLine() } });
  await page.evaluate(() => {
    globalThis.__world.hold = new Promise(resolve => (globalThis.__release = resolve));
  });
  const fact = () => view(page).locator('[data-fact="baseXP"]');
  await fact().locator("[data-value-button]").click();
  await page.keyboard.type("1200");
  await page.keyboard.press("Enter");
  await view(page).locator('select[name="prepMission"]').selectOption("sl");
  await expect(view(page).locator(".gc-prep-start")).toHaveAttribute("aria-label", "Start Salt Line…");
  // The GC starts typing Salt Line's own figure while Paper Moon's save is still out.
  await fact().locator("[data-value-button]").click();
  await page.keyboard.type("75");
  const field = fact().locator("input.gc-value-field");
  await expect(field).toHaveValue("75");
  await page.evaluate(() => {
    delete globalThis.__world.hold;
    globalThis.__release();
  });
  await expect.poll(() => page.evaluate(() => globalThis.__world.records.pm.baseXpOverride)).toBe(1200);
  // Salt Line is not redrawn under the GC: the half-typed figure and the keyboard stay where they were.
  await page.waitForTimeout(200);
  await expect(field).toHaveValue("75");
  await expect(field).toBeFocused();
  await expect(fact().locator(".sc2-caption")).toHaveText("Base XP");
  expect(await page.evaluate(() => globalThis.__world.records.sl.baseXpOverride ?? null)).toBe(null);
});

test("a slow Base XP save that lands after the GC went to another mission and back leaves the newer edit alone", async ({
  page
}) => {
  await openPrep(page, { records: { pm: paperMoon(), sl: saltLine() } });
  await page.evaluate(() => {
    globalThis.__world.hold = new Promise(resolve => (globalThis.__release = resolve));
  });
  const fact = () => view(page).locator('[data-fact="baseXP"]'),
    picker = () => view(page).locator('select[name="prepMission"]');
  await fact().locator("[data-value-button]").click();
  await page.keyboard.type("1200");
  await page.keyboard.press("Enter");
  await picker().selectOption("sl");
  await expect(view(page).locator(".gc-prep-start")).toHaveAttribute("aria-label", "Start Salt Line…");
  await picker().selectOption("pm");
  await expect(view(page).locator(".gc-prep-start")).not.toHaveAttribute("aria-label", "Start Salt Line…");
  // Back on Paper Moon, the GC begins a newer figure before the first save lands.
  await fact().locator("[data-value-button]").click();
  const field = fact().locator("input.gc-value-field");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("90");
  await expect(field).toHaveValue("90");
  await page.evaluate(() => {
    delete globalThis.__world.hold;
    globalThis.__release();
  });
  await expect.poll(() => page.evaluate(() => globalThis.__world.records.pm.baseXpOverride)).toBe(1200);
  await page.waitForTimeout(200);
  await expect(field).toHaveValue("90");
  await expect(field).toBeFocused();
});

test("quick-add: Enter adds a story scene at the end and the field keeps the keyboard", async ({ page }) => {
  await openPrep(page, { records: { pm: paperMoon() } });
  const field = view(page).locator('input[name="prepNewStoryScene"]');
  await field.fill("Safe house");
  await field.press("Enter");
  await expect(rows(page)).toHaveCount(6);
  await expect(rows(page).nth(5)).toContainText("5Safe house");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("");
  await page.keyboard.type("Airfield");
  await page.keyboard.press("Enter");
  await expect(rows(page)).toHaveCount(7);
  await expect(field).toBeFocused();
  expect(await ops(page)).toEqual(["addStoryScene", "addStoryScene"]);
  await expect(view(page).locator(".gc-prep-scenes .gc-section-title")).toHaveText("Story scenes (6) and Intel Phase");
  // The section's own button goes to the field; an empty field adds nothing.
  await view(page).locator(".gc-prep-frame-actions button").click();
  await expect(field).toBeFocused();
  // With a title half typed it still only goes to the field: the draft stays and no story scene is made.
  await field.fill("Half a ti");
  await view(page).locator(".gc-prep-frame-actions button").click();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("Half a ti");
  await expect(rows(page)).toHaveCount(7);
  await field.fill("");
  expect((await ops(page)).length).toBe(2);
  await expect(page.locator(".gc-live")).toHaveText("Added Airfield.");
});

test("quick-add: a title typed while the lead GC is slow to answer stays, and a second Enter adds nothing", async ({
  page
}) => {
  await openPrep(page, { records: { pm: paperMoon() } });
  await page.evaluate(() => {
    globalThis.__world.hold = new Promise(resolve => (globalThis.__release = resolve));
  });
  const field = view(page).locator('input[name="prepNewStoryScene"]');
  await field.fill("Safe house");
  await field.press("Enter");
  await field.press("Enter");
  await field.fill("Cellar");
  await page.evaluate(() => {
    delete globalThis.__world.hold;
    globalThis.__release();
  });
  await expect(rows(page)).toHaveCount(6);
  await expect(page.locator(".gc-live")).toHaveText("Added Safe house.");
  await expect(field).toHaveValue("Cellar");
  expect(await ops(page)).toEqual(["addStoryScene"]);
});

test("a row's menu makes it dramatic, moves it to the top and removes it; Undo puts it back", async ({ page }) => {
  await openPrep(page, { records: { pm: paperMoon() } });
  const menu = key => view(page).locator(`[data-row-menu][data-key="${key}"]`),
    popup = page.locator('.gc-row-menu-list[role="menu"]'),
    choices = popup.locator('[role="menuitem"]');
  await menu("c").focus();
  await page.keyboard.press("Enter");
  await expect(menu("c")).toHaveAttribute("aria-expanded", "true");
  await expect(popup).toBeVisible();
  await expect(choices.first()).toBeFocused();
  await expect(choices).toHaveText(["Open", "Make dramatic", "Move to top", "Remove"]);
  for (const choice of await choices.all()) expect(await fits(choice)).toBe(true);
  await choices.nth(1).click();
  await expect(rows(page).nth(3).locator('[data-tag="dramatic"]')).toHaveText("dramatic");
  await expect(popup).toHaveCount(0);
  await menu("c").click();
  await popup.locator('[data-menu-id="moveTop"]').click();
  await expect(rows(page).nth(1)).toContainText("1Train to Linz");
  await expect(rows(page).nth(2)).toContainText("2Embassy reception");
  // The first numbered row has no "Move to top"; a dramatic one offers "Make standard".
  await menu("c").click();
  await expect(choices).toHaveText(["Open", "Make standard", "Remove"]);
  await popup.locator('[data-menu-id="remove"]').click();
  await expect(rows(page)).toHaveCount(4);
  const removed = view(page).locator(".gc-prep-removed");
  await expect(removed).toContainText("Removed Train to Linz.");
  await removed.locator("button").click();
  await expect(rows(page)).toHaveCount(5);
  await expect(rows(page).nth(1)).toContainText("1Train to Linz");
  await expect(removed).toHaveCount(0);
  expect(await ops(page)).toEqual(["updateStoryScene", "moveStoryScene", "removeStoryScene", "restoreStoryScene"]);
});

test("dragging a story scene onto another changes the planned order", async ({ page }) => {
  await openPrep(page, { records: { pm: paperMoon() } });
  await rows(page).nth(4).dragTo(rows(page).nth(1));
  await expect(rows(page).nth(1)).toContainText("1Border crossing");
  await expect(rows(page).nth(2)).toContainText("2Embassy reception");
  expect(await ops(page)).toEqual(["moveStoryScene"]);
});

test("a story scene dropped on the Intel Phase becomes the first numbered one", async ({ page }) => {
  await openPrep(page, { records: { pm: paperMoon() } });
  await rows(page).nth(4).dragTo(rows(page).nth(0));
  await expect(rows(page).nth(0)).toContainText("IntelControl's office");
  await expect(rows(page).nth(1)).toContainText("1Border crossing");
  expect(await ops(page)).toEqual(["moveStoryScene"]);
});

test("Alt+Up and Alt+Down move a story scene among the numbered ones; the Intel Phase stays first", async ({
  page
}) => {
  await openPrep(page, { records: { pm: paperMoon() } });
  const open = key => view(page).locator(`.gc-prep-open[data-key="${key}"]`);
  await open("c").focus();
  await page.keyboard.press("Alt+ArrowUp");
  await expect(rows(page).nth(2)).toContainText("2Train to Linz");
  await expect(open("c")).toBeFocused();
  await page.keyboard.press("Alt+ArrowUp");
  await expect(rows(page).nth(1)).toContainText("1Train to Linz");
  // First of the numbered ones: it does not pass the Intel Phase, and the GC is told.
  await page.keyboard.press("Alt+ArrowUp");
  await expect(rows(page).first()).toContainText("IntelControl's office");
  await expect(rows(page).nth(1)).toContainText("1Train to Linz");
  expect(await page.evaluate(() => globalThis.__notices)).toEqual(["Already the first story scene."]);
  await page.keyboard.press("Alt+ArrowDown");
  await expect(rows(page).nth(2)).toContainText("2Train to Linz");
  expect(await ops(page)).toEqual(["moveStoryScene", "moveStoryScene", "moveStoryScene"]);
  // The list is one Tab stop; Enter on a row opens it, Shift+F10 its floating menu.
  await page.keyboard.press("Shift+F10");
  await expect(page.locator('.gc-row-menu-list[role="menu"] [role="menuitem"]')).toHaveText([
    "Open",
    "Make dramatic",
    "Move to top",
    "Remove"
  ]);
});

test("the picker opens another mission; a Planned mission behind the first has a plain Start that says why", async ({
  page
}) => {
  await openPrep(page, { records: { pm: paperMoon(), sl: saltLine() } });
  const picker = view(page).locator('select[name="prepMission"]');
  await picker.selectOption("sl");
  await expect(view(page).locator(".gc-prep-start")).toHaveAttribute("aria-label", "Start Salt Line…");
  await expect(view(page).locator(".gc-prep-start")).toHaveAttribute(
    "data-tooltip",
    "Paper Moon is next in planned order"
  );
  await expect(page.locator(".gc-primary")).toHaveCount(0);
  await expect(picker).toBeFocused();
  await expect(rows(page)).toHaveCount(0);
  await expect(view(page).locator(".gc-prep-scenes")).toContainText("No story scenes yet.");
  // With no Intel Phase, Readiness's fix adds one.
  await view(page).locator('[data-action="addIntelPhase"]').click();
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText("IntelIntel Phase");
  // The header's menu and the facts press the actions their owners registered, with the mission's id.
  await view(page).locator(".gc-prep-menu").click();
  await view(page).locator('[data-fact="caliber"]').click();
  await view(page).locator(".gc-prep-start").click();
  expect(
    await page.evaluate(() =>
      globalThis.__pressed.map(([name, data]) => [name, data.key ?? data.missionId, data.field ?? data.from ?? ""])
    )
  ).toEqual([
    ["missionMenu", "sl", "prep"],
    ["editDetails", "sl", "caliber"],
    ["startMission", "sl", ""]
  ]);
});

test("the sidebar tab: a long banner and a dramatic story scene with nothing listed stay inside the panel", async ({
  page
}) => {
  const playing = coldLantern();
  playing.name = "The long night of the cold lantern over the harbour at Trieste";
  const planned = paperMoon();
  planned.storyScenes.e = scene(5, "dramatic", "Rooftop");
  await openPrep(page, { records: { cl: playing, pm: planned }, inPlay: "cl" }, { popout: false, width: 300 });
  await view(page).locator('select[name="prepMission"]').selectOption("pm");
  const banner = view(page).locator(".gc-prep-banner");
  await expect(banner).toContainText("is in play.");
  const body = await box(page.locator(".gc-console-body"));
  // The words keep a line of their own; the button goes under them and is cut short, never past the edge.
  const words = await box(banner.locator(".gc-prep-banner-text")),
    back = await box(banner.locator("button"));
  expect(words.width).toBeGreaterThan(150);
  expect(back.top).toBeGreaterThanOrEqual(words.bottom - 1);
  expect(back.right).toBeLessThanOrEqual(body.right);
  expect(back.height).toBeGreaterThanOrEqual(28);
  // Mark, title, "dramatic", "no map", "no objective": more than the row holds. Nothing lies over the row menu.
  const row = rows(page).filter({ hasText: "Rooftop" }),
    open = await box(row.locator(".gc-prep-open")),
    menu = await box(row.locator("[data-row-menu]"));
  expect(open.right).toBeLessThanOrEqual(menu.left);
  expect(await row.locator(".gc-prep-open").evaluate(el => getComputedStyle(el).overflow)).toBe("hidden");
  expect((await box(row)).height).toBe(36);
  expect(await fits(page.locator(".gc-console-body"))).toBe(true);
});

test("with a mission in play: its own Prep says so, and a Planned one gets the banner line back to it", async ({
  page
}) => {
  await openPrep(page, { records: { cl: coldLantern(), pm: paperMoon() }, inPlay: "cl", storySceneId: "b" });
  const banner = view(page).locator(".gc-prep-banner");
  await expect(banner).toHaveText("Being played: changes here also change At stake.");
  expect((await box(banner)).height).toBe(36);
  await expect(view(page).locator(".gc-prep-start")).toHaveCount(0);
  await expect(rows(page).nth(2).locator('[data-tag="now"]')).toHaveText("now");
  await expect(page.locator(".gc-primary")).toHaveCount(0);
  await view(page).locator('select[name="prepMission"]').selectOption("pm");
  await expect(banner).toContainText("Cold Lantern is in play.");
  await expect(view(page).locator(".gc-prep-start")).toHaveAttribute(
    "data-tooltip",
    "Cold Lantern is still in play: wrap it up first"
  );
  await expect(page.locator(".gc-primary")).toHaveCount(0);
  expect(await fits(page.locator(".gc-console-body"))).toBe(true);
  await shot(page, "prep-banner");
  await banner.locator("button").click();
  await expect(banner).toHaveText("Being played: changes here also change At stake.");
});

test("while the first mission guide holds it, Readiness is closed, says so, and nothing is filled", async ({
  page
}) => {
  await openPrep(page, { records: { pm: paperMoon() } }, { guide: { shown: true, nextStep: 3, holdsReadiness: true } });
  const readiness = view(page).locator(".gc-prep-readiness");
  await expect(readiness.locator(".gc-section-title")).toHaveText(/^Readiness: \d more notes? after the guide$/);
  expect(await readiness.evaluate(el => el.open)).toBe(false);
  await expect(page.locator(".gc-primary")).toHaveCount(0);
  await expect(view(page).locator("[data-guide-slot]")).toHaveCount(1);
  await expect(view(page).locator('[data-guide-target="quickAdd"]')).toHaveCount(1);
});

test("a section the GC closed stays closed over a redraw; with no mission Prep offers Campaign and New mission", async ({
  page
}) => {
  await openPrep(page, { records: { pm: paperMoon() } });
  const readiness = view(page).locator(".gc-prep-readiness");
  expect(await readiness.evaluate(el => el.open)).toBe(true);
  await readiness.locator("summary").click();
  await view(page).locator('[data-row-menu][data-key="a"]').click();
  expect(await readiness.evaluate(el => el.open)).toBe(false);
  await page.evaluate(() => {
    globalThis.__world.records = {};
    return globalThis.__app.render();
  });
  await expect(view(page)).toContainText("No mission chosen.");
  await expect(view(page).locator("button")).toHaveText(["Go to Campaign", "New mission…"]);
});

/* ------------------------------ The story scene editor (6.4) ------------------------------ */

const editor = page => page.locator("#host .gc-story-scene-editor");
const openEditor = async (page, key) => {
  await rows(page)
    .filter({ has: page.locator(`[data-action="openStoryScene"][data-key="${key}"]`) })
    .locator(".gc-prep-open")
    .click();
  await expect(editor(page)).toBeVisible();
};
const longName =
  "Photograph every page of the cipher ledger kept in the second sub-basement strongroom without leaving a trace";

test("the story scene editor is 560px wide, opens on Title, and nothing in it is cut or under 36px", async ({
  page
}) => {
  const record = paperMoon();
  record.objectives[0].name = longName;
  record.scriptedEvents = [{ key: "e1", name: "Phone line cut", dice: 2 }];
  record.storyScenes.a.events = ["e1"];
  record.storyScenes.a.leadsTo = ["c"];
  await openPrep(page, { records: { pm: record } });
  await openEditor(page, "a");
  const frame = await box(editor(page));
  expect(frame.width).toBe(560);
  expect(frame.bottom).toBeLessThanOrEqual(768);
  await expect(editor(page).locator(".window-title")).toHaveText("Story scene 1: Embassy reception");
  await expect(editor(page).locator('input[name="title"]')).toBeFocused();
  expect(await fits(editor(page).locator(".gc-editor"))).toBe(true);
  for (const control of await editor(page)
    .locator("button:visible, input[type=text], input[type=number], select")
    .all()) {
    const size = await box(control);
    expect(size.height, await control.evaluate(el => el.outerHTML.slice(0, 90))).toBeGreaterThanOrEqual(36);
    expect(size.right).toBeLessThanOrEqual(frame.right);
  }
  // A long objective wraps inside its row; its tick stays with it.
  const long = editor(page).locator("li", { hasText: longName });
  expect((await box(long)).height).toBeGreaterThan(36);
  expect(await fits(long)).toBe(true);
  // An NPC row with no actor, or no map to place it on, says why Place on map… is off.
  await expect(editor(page).locator('[data-action="editorPlace"]')).toBeDisabled();
  await expect(editor(page).locator(".gc-editor-place .gc-note")).toHaveText(
    "Link an NPC first: Edit in Prep's Antagonists"
  );
  // Close sits at the foot, right-aligned.
  const close = await box(editor(page).locator('[data-action="editorClose"]'));
  expect(frame.bottom - close.bottom).toBeLessThanOrEqual(12);
  expect(frame.right - close.right).toBeLessThanOrEqual(16);
  await shot(page, "editor");
  await editor(page).locator('[data-action="editorClose"]').click();
  await expect(editor(page)).toHaveCount(0);
});

test("a long plan scrolls inside the editor; the title bar and Close stay in view", async ({ page }) => {
  const record = paperMoon();
  record.objectives = Array.from({ length: 30 }, (unused, index) => ({
    id: `o${index}`,
    name: `Objective ${index}`,
    grade: 1
  }));
  await openPrep(page, { records: { pm: record } });
  await openEditor(page, "a");
  const frame = await box(editor(page));
  expect(frame.bottom).toBeLessThanOrEqual(768);
  expect(
    await editor(page)
      .locator(".gc-editor")
      .evaluate(el => el.scrollHeight > el.clientHeight)
  ).toBe(true);
  expect((await box(editor(page).locator('[data-action="editorClose"]'))).bottom).toBeLessThanOrEqual(frame.bottom);
});

test("the editor is a live form: a title on blur, a tick, a typed objective and a removal each write at once", async ({
  page
}) => {
  await openPrep(page, { records: { pm: paperMoon() } });
  await openEditor(page, "a");
  const title = editor(page).locator('input[name="title"]');
  await title.fill("The long gallery");
  await title.press("Tab");
  await expect(editor(page).locator(".window-title")).toHaveText("Story scene 1: The long gallery");
  await editor(page).locator('input[data-list="objectives"][data-key="o2"]').uncheck();
  await expect.poll(() => page.evaluate(() => globalThis.__world.records.pm.storyScenes.a.objectives)).toEqual(["o1"]);
  // A typed line adds an objective to the mission and ticks it here; the field keeps the keyboard.
  const line = editor(page).locator('input[name="objectiveLine"]');
  await line.fill("3 Steal the plans !");
  await line.press("Enter");
  await expect(editor(page).locator('input[data-list="objectives"]')).toHaveCount(3);
  await expect(line).toBeFocused();
  await expect(line).toHaveValue("");
  const added = await page.evaluate(() => globalThis.__world.records.pm.objectives.at(-1));
  expect([added.name, added.grade, added.critical]).toEqual(["Steal the plans", 3, true]);
  // A removal a tick cannot put back leaves a line with Undo, which takes the keyboard.
  await editor(page).locator('[data-action="editorUnlist"][data-list="maps"]').click();
  await expect(editor(page).locator(".gc-editor-removed span")).toHaveText("Removed Embassy basement.");
  await expect(editor(page).locator('[data-action="editorUndo"]')).toBeFocused();
  // A redraw the editor did not ask for (the write's own journal hook) leaves the keyboard on Undo.
  await page.evaluate(async origin => {
    const { refreshStorySceneEditors } = await import(`${origin}/module/apps/gc/missions/console/prep/editor.mjs`);
    refreshStorySceneEditors("pm");
  }, ORIGIN);
  await expect(editor(page).locator('[data-action="editorUndo"]')).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(editor(page).locator(".gc-editor-removed")).toHaveCount(0);
  // Undo gives the keyboard to the row put back.
  await expect(editor(page).locator('[data-action="editorUnlist"][data-list="maps"][data-key="m1"]')).toBeFocused();
  expect(await page.evaluate(() => globalThis.__world.records.pm.storyScenes.a.maps)).toEqual(["m1"]);
  expect(await ops(page)).toEqual([
    "updateStoryScene",
    "listInStoryScene",
    "addObjective",
    "listInStoryScene",
    "listInStoryScene"
  ]);
  // Kind and Style are one press each.
  await editor(page).locator('input[name="kind"][value="dramatic"]').check();
  await editor(page).locator('select[name="style"]').selectOption("flashback");
  await expect(editor(page).locator('input[name="ownYear"]')).toBeVisible();
  const scene = await page.evaluate(() => globalThis.__world.records.pm.storyScenes.a);
  expect([scene.kind, scene.style]).toEqual(["dramatic", "flashback"]);
});

test("a change made elsewhere does not overwrite the field being typed in: the other value is offered", async ({
  page
}) => {
  await openPrep(page, { records: { pm: paperMoon() } });
  await openEditor(page, "a");
  const title = editor(page).locator('input[name="title"]');
  await title.fill("My draft");
  await page.evaluate(async origin => {
    globalThis.__world.records.pm.storyScenes.a.title = "The cipher vault";
    const { refreshStorySceneEditors } = await import(`${origin}/module/apps/gc/missions/console/prep/editor.mjs`);
    refreshStorySceneEditors("pm");
  }, ORIGIN);
  const line = editor(page).locator(".gc-editor-remote");
  await expect(line).toBeVisible();
  await expect(line.locator("span")).toHaveText("Changed elsewhere: The cipher vault");
  await expect(title).toHaveValue("My draft");
  await expect(title).toBeFocused();
  await line.locator("button").click();
  await expect(title).toHaveValue("The cipher vault");
  await expect(line).toBeHidden();
  expect(await ops(page)).toEqual([]);
});

test("by keyboard too: reaching Use it does not write the draft first; leaving it another way does", async ({
  page
}) => {
  await openPrep(page, { records: { pm: paperMoon() } });
  await openEditor(page, "a");
  const title = editor(page).locator('input[name="title"]'),
    useIt = editor(page).locator(".gc-editor-remote button");
  const elsewhere = async value =>
    page.evaluate(
      async ({ origin, value }) => {
        globalThis.__world.records.pm.storyScenes.a.title = value;
        const { refreshStorySceneEditors } = await import(`${origin}/module/apps/gc/missions/console/prep/editor.mjs`);
        refreshStorySceneEditors("pm");
      },
      { origin: ORIGIN, value }
    );
  await title.fill("My draft");
  await elsewhere("The cipher vault");
  await useIt.focus();
  await page.keyboard.press("Enter");
  await expect(title).toHaveValue("The cipher vault");
  expect(await ops(page)).toEqual([]);
  // Typed again, the other value offered again, the keyboard on Use it and then gone elsewhere: the draft is written.
  await title.fill("Second draft");
  await elsewhere("The strong room");
  await useIt.focus();
  await editor(page).locator('input[name="kind"]').first().focus();
  await expect.poll(() => ops(page)).toEqual(["updateStoryScene"]);
  expect(await page.evaluate(() => globalThis.__world.records.pm.storyScenes.a.title)).toBe("Second draft");
});

test("a second change elsewhere while the keyboard is on Use it keeps the draft and offers the newest value", async ({
  page
}) => {
  await openPrep(page, { records: { pm: paperMoon() } });
  await openEditor(page, "a");
  const title = editor(page).locator('input[name="title"]'),
    useIt = editor(page).locator(".gc-editor-remote button");
  const elsewhere = async value =>
    page.evaluate(
      async ({ origin, value }) => {
        globalThis.__world.records.pm.storyScenes.a.title = value;
        const { refreshStorySceneEditors } = await import(`${origin}/module/apps/gc/missions/console/prep/editor.mjs`);
        refreshStorySceneEditors("pm");
      },
      { origin: ORIGIN, value }
    );
  await title.fill("My draft");
  await elsewhere("The cipher vault");
  await useIt.focus();
  await elsewhere("The strong room");
  await expect(title).toHaveValue("My draft");
  await expect(editor(page).locator(".gc-editor-remote span")).toHaveText("Changed elsewhere: The strong room");
  await expect(useIt).toBeFocused();
  expect(await ops(page)).toEqual([]);
  // Leaving Use it another way writes the draft, not the value drawn in the field.
  await editor(page).locator('input[name="kind"]').first().focus();
  await expect.poll(() => ops(page)).toEqual(["updateStoryScene"]);
  expect(await page.evaluate(() => globalThis.__world.records.pm.storyScenes.a.title)).toBe("My draft");
});

test("a new objective typed but not added is left alone when the GC moves on or closes", async ({ page }) => {
  await openPrep(page, { records: { pm: paperMoon() } });
  await openEditor(page, "a");
  const line = editor(page).locator('input[name="objectiveLine"]');
  await line.fill("Steal the plans");
  await editor(page).locator('input[name="title"]').focus();
  await expect(line).toHaveValue("Steal the plans");
  await line.focus();
  await page.evaluate(async origin => {
    const { openEditors } = await import(`${origin}/module/apps/gc/missions/console/prep/editor.mjs`);
    await openEditors()[0].close();
  }, ORIGIN);
  expect(await ops(page)).toEqual([]);
  expect(await page.evaluate(() => globalThis.__notices ?? [])).toEqual([]);
});

test("Use it sits right after its field: Tab from the field reaches it before anything else", async ({ page }) => {
  await openPrep(page, { records: { pm: paperMoon() } });
  await openEditor(page, "a");
  const count = editor(page).locator('input[name="place-n1"]');
  await count.fill("3");
  await page.evaluate(async origin => {
    globalThis.__world.records.pm.storyScenes.a.antagonists[0].place = 5;
    const { refreshStorySceneEditors } = await import(`${origin}/module/apps/gc/missions/console/prep/editor.mjs`);
    refreshStorySceneEditors("pm");
  }, ORIGIN);
  await expect(editor(page).locator(".gc-editor-remote span")).toHaveText("Changed elsewhere: 5");
  await count.focus();
  await page.keyboard.press("Tab");
  await expect(editor(page).locator(".gc-editor-remote button")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(count).toHaveValue("5");
  expect(await ops(page)).toEqual([]);
});

test("Tab from a count just typed moves on: the write does not pull the keyboard back", async ({ page }) => {
  await openPrep(page, { records: { pm: paperMoon() } });
  await openEditor(page, "a");
  const count = editor(page).locator('input[name="place-n1"]');
  await count.fill("3");
  await page.keyboard.press("Tab");
  await expect.poll(() => ops(page)).toEqual(["listInStoryScene"]);
  await expect(count).not.toBeFocused();
  await expect(editor(page).locator('[data-action="editorAddAntagonist"]')).toBeFocused();
});

test("Add objective… beside a typed line adds that line, as Enter does", async ({ page }) => {
  await openPrep(page, { records: { pm: paperMoon() } });
  await openEditor(page, "a");
  const line = editor(page).locator('input[name="objectiveLine"]');
  await line.fill("3 Steal the plans");
  await editor(page).locator('[data-action="editorAddObjective"]').click();
  await expect.poll(() => ops(page)).toEqual(["addObjective"]);
  await expect(line).toHaveValue("");
});

test("an older offer goes when another change elsewhere saves what is being typed", async ({ page }) => {
  await openPrep(page, { records: { pm: paperMoon() } });
  await openEditor(page, "a");
  const title = editor(page).locator('input[name="title"]');
  const elsewhere = async value =>
    page.evaluate(
      async ({ origin, value }) => {
        globalThis.__world.records.pm.storyScenes.a.title = value;
        const { refreshStorySceneEditors } = await import(`${origin}/module/apps/gc/missions/console/prep/editor.mjs`);
        refreshStorySceneEditors("pm");
      },
      { origin: ORIGIN, value }
    );
  await title.fill("My draft");
  await elsewhere("The cipher vault");
  await expect(editor(page).locator(".gc-editor-remote")).toBeVisible();
  await elsewhere("My draft");
  await expect(editor(page).locator(".gc-editor-remote")).toBeHidden();
  await expect(title).toHaveValue("My draft");
});

test("listing the last event left in the choice gives the keyboard to that event's Remove", async ({ page }) => {
  const record = paperMoon();
  record.scriptedEvents = [{ key: "e1", name: "Phone line cut", dice: 2 }];
  await openPrep(page, { records: { pm: record } });
  await openEditor(page, "a");
  const last = "e1";
  await editor(page).locator('select[name="addEvent"]').selectOption(last);
  await expect(editor(page).locator('select[name="addEvent"]')).toHaveCount(0);
  await expect(
    editor(page).locator(`[data-action="editorUnlist"][data-list="events"][data-key="${last}"]`)
  ).toBeFocused();
});

test("a new objective typed but not added survives a redraw from a tick elsewhere", async ({ page }) => {
  await openPrep(page, { records: { pm: paperMoon() } });
  await openEditor(page, "a");
  const line = editor(page).locator('input[name="objectiveLine"]');
  await line.fill("Steal the plans");
  await editor(page).locator('input[name="kind"]').last().check();
  await expect.poll(() => ops(page)).toEqual(["updateStoryScene"]);
  await expect(line).toHaveValue("Steal the plans");
});

test("Close right after typing over a value changed elsewhere still writes the draft first", async ({ page }) => {
  await openPrep(page, { records: { pm: paperMoon() } });
  await openEditor(page, "a");
  const title = editor(page).locator('input[name="title"]');
  await title.fill("My draft");
  await page.evaluate(async origin => {
    globalThis.__world.records.pm.storyScenes.a.title = "The cipher vault";
    const { refreshStorySceneEditors } = await import(`${origin}/module/apps/gc/missions/console/prep/editor.mjs`);
    refreshStorySceneEditors("pm");
  }, ORIGIN);
  await editor(page).locator('[data-action="editorClose"]').click();
  await expect(editor(page)).toHaveCount(0);
  expect(await page.evaluate(() => globalThis.__world.records.pm.storyScenes.a.title)).toBe("My draft");
});

test("a field left while a redraw is being prepared keeps its draft over a value changed elsewhere, and writes it", async ({
  page
}) => {
  await openPrep(page, { records: { pm: paperMoon() } });
  await openEditor(page, "a");
  const title = editor(page).locator('input[name="title"]');
  await title.fill("My draft");
  await page.evaluate(async origin => {
    globalThis.__world.records.pm.storyScenes.a.title = "The cipher vault";
    const { refreshStorySceneEditors } = await import(`${origin}/module/apps/gc/missions/console/prep/editor.mjs`);
    refreshStorySceneEditors("pm");
  }, ORIGIN);
  await expect(editor(page).locator(".gc-editor-remote")).toBeVisible();
  // A second redraw is slow to prepare; the GC leaves the field before it is drawn, and it is drawn before the
  // field's own blur is acted on (an earlier write is still settling).
  await page.evaluate(async origin => {
    const { openEditors } = await import(`${origin}/module/apps/gc/missions/console/prep/editor.mjs`);
    const app = openEditors()[0],
      prepare = app._prepareContext.bind(app);
    let release, settle;
    const held = new Promise(resolve => (release = resolve)),
      busy = new Promise(resolve => (settle = resolve));
    app.run(() => busy);
    app._prepareContext = async options => {
      await held;
      return prepare(options);
    };
    const drawn = app.render();
    app.element.querySelector('input[name="kind"]').focus();
    release();
    await drawn;
    app._prepareContext = prepare;
    settle();
  }, ORIGIN);
  await expect.poll(() => ops(page)).toEqual(["updateStoryScene"]);
  expect(await page.evaluate(() => globalThis.__world.records.pm.storyScenes.a.title)).toBe("My draft");
});

test("a refused write keeps the draft in its field; Close stays open once, then writes it when allowed", async ({
  page
}) => {
  await openPrep(page, { records: { pm: paperMoon() } });
  await openEditor(page, "a");
  const title = editor(page).locator('input[name="title"]');
  await page.evaluate(() => (globalThis.__world.refuse = "Not now."));
  await title.fill("My draft");
  await editor(page).locator('input[name="kind"]').first().focus();
  await expect.poll(() => page.evaluate(() => globalThis.__notices)).toEqual(["Not now."]);
  await expect(title).toHaveValue("My draft");
  // Close tries again, is refused again, and keeps the editor open with the draft.
  await editor(page).locator('[data-action="editorClose"]').click();
  await expect.poll(() => page.evaluate(() => globalThis.__notices.length)).toBe(2);
  await expect(editor(page)).toHaveCount(1);
  await expect(title).toHaveValue("My draft");
  // Allowed now: Close writes the draft and closes.
  await page.evaluate(() => (globalThis.__world.refuse = null));
  await editor(page).locator('[data-action="editorClose"]').click();
  await expect(editor(page)).toHaveCount(0);
  expect(await page.evaluate(() => globalThis.__world.records.pm.storyScenes.a.title)).toBe("My draft");
});

test("a count being typed survives a change made elsewhere, and is written when left", async ({ page }) => {
  await openPrep(page, { records: { pm: paperMoon() } });
  await openEditor(page, "a");
  const count = editor(page).locator('input[name="place-n1"]');
  await count.fill("3");
  await page.evaluate(async origin => {
    globalThis.__world.records.pm.storyScenes.a.title = "The cipher vault";
    const { refreshStorySceneEditors } = await import(`${origin}/module/apps/gc/missions/console/prep/editor.mjs`);
    refreshStorySceneEditors("pm");
  }, ORIGIN);
  await expect(count).toHaveValue("3");
  expect(await ops(page)).toEqual([]);
  await editor(page).locator('input[name="title"]').focus();
  await expect.poll(() => ops(page)).toEqual(["listInStoryScene"]);
  const listing = await page.evaluate(() => globalThis.__world.records.pm.storyScenes.a.antagonists[0]);
  expect(listing.place).toBe(3);
});

test("Close writes the field being typed in first; opening the same story scene again uses the one editor", async ({
  page
}) => {
  await openPrep(page, { records: { pm: paperMoon() } });
  await openEditor(page, "b");
  await openEditor(page, "b");
  await expect(editor(page)).toHaveCount(1);
  await editor(page).locator('input[name="title"]').fill("The vault");
  await page.evaluate(async origin => {
    const { openEditors } = await import(`${origin}/module/apps/gc/missions/console/prep/editor.mjs`);
    await openEditors()[0].close();
  }, ORIGIN);
  await expect(editor(page)).toHaveCount(0);
  expect(await page.evaluate(() => globalThis.__world.records.pm.storyScenes.b.title)).toBe("The vault");
});

test("in the story scene being played, unticking a row that still counts asks before it writes", async ({ page }) => {
  const record = coldLantern();
  record.storyScenes.a.played = { rows: { o1: "done" } };
  await openPrep(page, { records: { cl: record }, inPlay: "cl", storySceneId: "a" });
  await openEditor(page, "a");
  await expect(editor(page).locator(".gc-editor-live")).toHaveText("Being played: changes here also change At stake.");
  // A click, not uncheck(): the editor puts the tick back while it asks, and uncheck() fails when it sees that.
  await editor(page).locator('input[data-list="objectives"][data-key="o1"]').click();
  const ask = editor(page).locator(".gc-editor-ask");
  await expect(ask.locator("span")).toHaveText(
    "Photograph the ledger still counts in this story scene. Also stop counting it here?"
  );
  await expect(ask.locator("button").first()).toBeFocused();
  // A redraw from elsewhere leaves the keyboard on the same answer.
  await ask.locator('button[data-answer="keep"]').focus();
  await page.evaluate(async origin => {
    const { refreshStorySceneEditors } = await import(`${origin}/module/apps/gc/missions/console/prep/editor.mjs`);
    refreshStorySceneEditors("cl");
  }, ORIGIN);
  await expect(ask.locator('button[data-answer="keep"]')).toBeFocused();
  // Nothing is written until the answer; the tick is back meanwhile.
  expect(await ops(page)).toEqual([]);
  await expect(editor(page).locator('input[data-list="objectives"][data-key="o1"]')).toBeChecked();
  await ask.locator('button[data-answer="keep"]').click();
  await expect(ask).toHaveCount(0);
  const scene = await page.evaluate(() => globalThis.__world.records.cl.storyScenes.a);
  expect(scene.objectives).toEqual(["o2"]);
  expect(scene.played.rows.o1).toBe("done");
});

test("the Intel Phase's editor has no Kind or Objectives and lists the handouts", async ({ page }) => {
  await openPrep(page, { records: { pm: paperMoon() } });
  await openEditor(page, "i");
  await expect(editor(page).locator(".window-title")).toHaveText("Intel Phase: Control's office");
  await expect(editor(page).locator('input[name="kind"], input[name="objectiveLine"]')).toHaveCount(0);
  await expect(editor(page).locator('[data-action="editorUnlist"][data-list="handouts"]')).toHaveCount(2);
  await expect(editor(page).locator('[data-action="editorOpenNotes"]')).toHaveText("Open Briefing page");
  expect(await fits(editor(page).locator(".gc-editor"))).toBe(true);
});

/* ------------------------------ Objectives, Antagonists, Complications, More (6.3) ------------------------------ */

const section = (page, id) => view(page).locator(`details[data-section="${id}"]`);
const rich = () => {
  const record = paperMoon();
  record.objectives[0].name = longName;
  record.objectives[0].critical = true;
  record.objectives.push({ id: "o3", name: "Plant the bug", grade: 1, secondary: true });
  record.security = [{ key: "s1", id: "alarm", name: "Alarm grid (PR 3)", pr: 3, xp: 50, count: 2 }];
  record.otherComplications = [{ key: "c1", name: "The buyer is early", xp: 25 }];
  record.storyScenes.b.complications = ["s1"];
  return record;
};

test("the lower sections are closed 44px summaries with a count; open, each row is at least 36px and wraps", async ({
  page
}) => {
  await openPrep(page, { records: { pm: rich() } });
  for (const [id, text] of [
    ["objectives", "Objectives (3)"],
    ["antagonists", "Antagonists (1)"],
    ["complications", "Complications (2)"],
    ["more", "Notes and More mission tools"]
  ]) {
    await expect(section(page, id).locator(".gc-section-title")).toHaveText(text);
    expect((await box(section(page, id).locator("summary"))).height).toBe(44);
    await expect(section(page, id)).not.toHaveAttribute("open", "");
  }
  await section(page, "objectives").locator("summary").click();
  await section(page, "complications").locator("summary").click();
  const frame = await box(view(page));
  for (const row of await view(page).locator(".gc-prep-rows li").all()) {
    const size = await box(row);
    expect(size.height).toBeGreaterThanOrEqual(36);
    expect(size.right).toBeLessThanOrEqual(frame.right);
    expect(await fits(row)).toBe(true);
  }
  const long = section(page, "objectives").locator("li").first();
  expect((await box(long)).height).toBeGreaterThan(36);
  await expect(long.locator(".gc-note")).toHaveText("grade 3, critical · In: 1, 2");
  await expect(section(page, "objectives").locator("li").nth(2).locator(".gc-note")).toHaveText(
    "grade 1, secondary · In no story scene"
  );
  await expect(section(page, "complications").locator("li").first().locator(".gc-row-text")).toContainText(
    "Alarm grid (PR 3) × 2"
  );
  for (const button of await view(page).locator(".gc-prep-rows button").all())
    expect((await box(button)).height).toBeGreaterThanOrEqual(28);
  await shot(page, "sections");
});

test("removing a row leaves an Undo line in its section; Undo puts it back where it was listed", async ({ page }) => {
  await openPrep(page, { records: { pm: rich() } });
  await section(page, "objectives").locator("summary").click();
  await section(page, "objectives").locator('[data-action="prepRemoveRow"][data-key="o2"]').click();
  await expect(section(page, "objectives").locator(".gc-section-title")).toHaveText("Objectives (2)");
  await expect(section(page, "objectives").locator(".gc-prep-removed span")).toHaveText("Removed Leave unseen.");
  expect(await page.evaluate(() => globalThis.__world.records.pm.storyScenes.a.objectives)).toEqual(["o1"]);
  await section(page, "objectives").locator('[data-action="prepUndoRow"]').click();
  await expect(section(page, "objectives").locator(".gc-prep-removed")).toHaveCount(0);
  const record = await page.evaluate(() => globalThis.__world.records.pm);
  expect(record.objectives.map(row => row.id)).toEqual(["o1", "o2", "o3"]);
  expect(record.storyScenes.a.objectives).toEqual(["o1", "o2"]);
  expect(record.storyScenes.c.objectives).toEqual(["o2"]);
  expect(await ops(page)).toEqual(["removeRow", "restoreRow"]);
});

test("quick-add lines: a typed objective, antagonist and complication each take one Enter, and the field keeps the keyboard", async ({
  page
}) => {
  await openPrep(page, { records: { pm: rich() } });
  const line = list => section(page, list).locator('input[name="prepQuickRow"]');
  await section(page, "objectives").locator("summary").click();
  await line("objectives").fill("4 Steal the plans !");
  await line("objectives").press("Enter");
  await expect(section(page, "objectives").locator(".gc-section-title")).toHaveText("Objectives (4)");
  await expect(line("objectives")).toBeFocused();
  await expect(line("objectives")).toHaveValue("");
  await section(page, "antagonists").locator("summary").click();
  await line("antagonists").fill("Dock guard 120");
  await line("antagonists").press("Enter");
  await expect(line("antagonists")).toBeFocused();
  await expect(page.locator(".gc-live")).toHaveText("Added Dock guard.");
  await section(page, "complications").locator("summary").click();
  await line("complications").fill("Rain all night");
  await line("complications").press("Enter");
  await expect(page.locator(".gc-live")).toHaveText("Added Rain all night, 0 XP: Edit sets its XP.");
  const record = await page.evaluate(() => globalThis.__world.records.pm);
  expect(record.objectives.at(-1)).toMatchObject({ name: "Steal the plans", grade: 4, critical: true });
  expect(record.antagonists.at(-1)).toMatchObject({ name: "Dock guard", xp: 120, type: "standard", uuid: null });
  expect(record.otherComplications.at(-1)).toMatchObject({ name: "Rain all night", xp: 0 });
  expect(await ops(page)).toEqual(["addObjective", "addAntagonist", "addComplication"]);
  // An empty line adds nothing.
  await line("antagonists").press("Enter");
  expect((await ops(page)).length).toBe(3);
});

test("a quick-add line clears on Enter, so the next line typed during a slow write starts empty; a refused one comes back", async ({
  page
}) => {
  await openPrep(page, { records: { pm: rich() } });
  const line = section(page, "antagonists").locator('input[name="prepQuickRow"]');
  await section(page, "antagonists").locator("summary").click();
  await page.evaluate(() => {
    globalThis.__world.hold = new Promise(resolve => (globalThis.__release = resolve));
  });
  await line.fill("Dock guard 120");
  await line.press("Enter");
  await expect(line).toHaveValue("");
  await line.pressSequentially("Scout 50");
  await page.evaluate(() => {
    delete globalThis.__world.hold;
    globalThis.__release();
  });
  await expect(page.locator(".gc-live")).toHaveText("Added Dock guard.");
  await expect(line).toHaveValue("Scout 50");
  // Refused: the line typed is given back to the empty field.
  await page.evaluate(() => (globalThis.__world.refuse = "Not now."));
  await line.press("Enter");
  await expect(line).toHaveValue("Scout 50");
  await page.evaluate(() => (globalThis.__world.refuse = null));
  const record = await page.evaluate(() => globalThis.__world.records.pm);
  expect(record.antagonists.filter(row => row.name === "Scout")).toHaveLength(0);
});

test("an empty section takes two quick-add lines in a row without a click: it stays open and keeps the keyboard", async ({
  page
}) => {
  const record = paperMoon();
  record.antagonists = [];
  for (const scene of Object.values(record.storyScenes)) scene.antagonists = [];
  await openPrep(page, { records: { pm: record } });
  const line = section(page, "antagonists").locator('input[name="prepQuickRow"]');
  await expect(line).toBeVisible();
  await line.fill("Dock guard 120");
  await line.press("Enter");
  await expect(page.locator(".gc-live")).toHaveText("Added Dock guard.");
  await expect(line).toBeVisible();
  await expect(line).toBeFocused();
  await line.fill("Lookout 80");
  await line.press("Enter");
  await expect(page.locator(".gc-live")).toHaveText("Added Lookout.");
  await expect(line).toBeFocused();
  const names = await page.evaluate(() => globalThis.__world.records.pm.antagonists.map(row => row.name));
  expect(names).toEqual(["Dock guard", "Lookout"]);
});

test("a grade above the rules' 5 is kept and its row says so", async ({ page }) => {
  const record = rich();
  record.objectives[0].grade = 7;
  await openPrep(page, { records: { pm: record } });
  await section(page, "objectives").locator("summary").click();
  await expect(section(page, "objectives").locator("li").first().locator(".gc-note")).toContainText(
    "grade 7, above the rules' 5"
  );
});

test("the sidebar tab at 300px: the lower sections fit, and their rows wrap under the name", async ({ page }) => {
  await openPrep(page, { records: { pm: rich() } }, { popout: false, width: 300 });
  for (const id of ["objectives", "antagonists", "complications", "more"])
    await section(page, id).locator("summary").click();
  const frame = await box(view(page));
  // The quick-add field keeps a usable width; Add and the dialog's button go under it.
  for (const id of ["objectives", "antagonists", "complications"])
    expect((await box(section(page, id).locator('input[name="prepQuickRow"]'))).width).toBeGreaterThan(150);
  for (const part of await view(page)
    .locator(".gc-prep-rows li, .gc-prep-rows summary, .gc-prep-quick-row > *, .gc-prep-tools button")
    .all())
    expect((await box(part)).right).toBeLessThanOrEqual(frame.right + 0.5);
  expect(await fits(view(page))).toBe(true);
  await shot(page, "sections-narrow");
});
