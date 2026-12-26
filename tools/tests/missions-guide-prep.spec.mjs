/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The first mission guide inside the real Prep view (docs/design/gc-console.md, 5.3 and 19.2): the real shell, Prep
 * view, guide, templates and stylesheets, over the stand-in for Foundry and the world that missions-prep.spec.mjs
 * uses (its harness is copied here, with the guide registered instead of a fixed guide fact). With `SHOT_DIR` set,
 * the states are also written there as PNGs.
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
    primary: primaryAction({ view, guide: consoleFact("guide", null, { missionId }), missions: missions.length, setting,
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
// Prep's story scene editor is a window of its own.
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

/** Open the console on Prep over a world. `popout` is the Alt+G window; otherwise the 300px sidebar tab. */
async function openPrep(page, world, { popout = true, width = 480, height = 752, screen = [1366, 768] } = {}) {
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
      #host .application{border:0;padding:0;box-shadow:none}</style><div id="host"></div>`
  );
  await page.evaluate(
    async ({ setup, world, popout, origin }) => {
      globalThis.__world = world;
      new Function(setup)();
      foundry.utils.escapeHTML = (await import(`${origin}/tools/lib/fake-foundry.mjs`)).escapeHTML;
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
      // The guide reads mission journals and the user's own choices.
      const journals = Object.entries(world.records).map(([id, record]) => ({
        id,
        name: record.name,
        flags: { spycraft2: { mission: record } }
      }));
      journals.get = id => journals.find(journal => journal.id === id) ?? null;
      globalThis.game.journal = journals;
      globalThis.__flags = {};
      globalThis.game.user.getFlag = (scope, key) => globalThis.__flags[key];
      globalThis.game.user.setFlag = async (scope, key, value) => (globalThis.__flags[key] = value);
      const { registerMissionGuide } = await import(`${origin}/module/apps/gc/missions/console/guide/guide.mjs`);
      registerMissionGuide();
      const { registerPrepView } = await import(`${origin}/module/apps/gc/missions/console/prep/prep.mjs`);
      registerPrepView();
      const { MissionsConsole } = await import(`${origin}/module/apps/gc/missions/console/shell.mjs`);
      globalThis.__app = new MissionsConsole({ popout });
      await globalThis.__app.render();
      globalThis.ui.gc = globalThis.__app;
      await globalThis.__app.showView("prep", { missionId: Object.keys(world.records)[0] });
    },
    { setup: SETUP, world, popout, origin: ORIGIN }
  );
}

const box = locator => locator.evaluate(el => el.getBoundingClientRect().toJSON());
const view = page => page.locator('.gc-view[data-view="prep"]');
const shot = async (page, name) => {
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` });
};

/** Paper Moon with only the story scenes given (and the Intel Phase), nothing listed. */
const planOnly = storyScenes =>
  paperMoon({ objectives: [], antagonists: [], storyScenes: { i: scene(0, "intel", ""), ...storyScenes } });
const twoScenes = { a: scene(1, "standard", "Docks at night"), b: scene(2, "dramatic", "Cellar") };
const guide = page => view(page).locator("[data-guide-slot] .gc-guide");

for (const height of [752, 800]) {
  test(`the guide sits in Prep's slot under the facts, folded, and holds Readiness and the fill (${height})`, async ({
    page
  }) => {
    await openPrep(page, { records: { pm: planOnly(twoScenes) } }, { height });
    await expect(guide(page)).toBeVisible();
    await expect(page.locator(".gc-panels .gc-guide")).toHaveCount(0);
    const facts = await box(view(page).locator(".gc-prep-facts")),
      own = await box(guide(page)),
      readiness = await box(view(page).locator(".gc-prep-readiness"));
    expect(own.top).toBe(facts.bottom + 4);
    expect(own.height).toBe(94);
    expect(readiness.top).toBe(own.bottom + 4);
    await expect(guide(page).locator("summary")).toHaveText("First mission guide: 2 of 6 done");
    await expect(view(page).locator(".gc-prep-readiness")).not.toHaveAttribute("open", "");
    await expect(view(page).locator(".gc-prep-readiness .gc-section-title")).toHaveText(
      /^Readiness: \d+ more notes? after the guide$/
    );
    await expect(page.locator(".gc-primary")).toHaveCount(0);
    await shot(page, `guide-in-prep-${height}`);
  });
}

test("step 2 puts the keyboard in Prep's quick-add line and says planning may be skipped", async ({ page }) => {
  await openPrep(page, { records: { pm: planOnly({}) } });
  await expect(guide(page).locator(".gc-guide-hint")).toHaveText(
    "Make dramatic is in a row's menu. Or skip planning: Start works with just a name."
  );
  await guide(page).locator('.gc-guide-next [data-action="guideStep"]').click();
  await expect(view(page).locator('[data-guide-target="quickAdd"]')).toBeFocused();
});

test("steps 3 to 5 go to Prep's own story-scene action with the story scene and the place", async ({ page }) => {
  await openPrep(page, { records: { pm: planOnly(twoScenes) } });
  const button = guide(page).locator('.gc-guide-next [data-action="guideStep"]');
  await expect(button).toHaveText("Pick a map…");
  await expect(button).toHaveAttribute("data-key", "a");
  await expect(button).toHaveAttribute("data-at", "maps");
  await button.click();
  await expect(view(page)).toBeVisible();
  // The story scene editor opens on that story scene.
  await expect(page.locator(".gc-story-scene-editor .gc-editor")).toHaveAttribute("data-scene", "a");
  expect(await page.evaluate(() => globalThis.__notices)).toEqual([]);
});

test("step 6 carries Prep's Readiness count, and Readiness opens again", async ({ page }) => {
  await openPrep(page, { records: { pm: paperMoon() } });
  await expect(guide(page).locator(".gc-guide-next")).toContainText("Next: 6. Start the mission");
  await expect(guide(page).locator(".gc-guide-hint")).toContainText(/Readiness: \d+ notes?; check/);
  await expect(view(page).locator(".gc-prep-readiness")).toHaveAttribute("open", "");
  // Prep's own Start is the one filled button; the guide's Start is secondary.
  await expect(page.locator(".gc-primary")).toHaveCount(1);
  await expect(view(page).locator(".gc-prep-start")).toHaveClass(/gc-primary/);
  await shot(page, "guide-in-prep-step6");
});

test("the sidebar tab: the guide in Prep's slot stays inside the panel", async ({ page }) => {
  await openPrep(page, { records: { pm: planOnly(twoScenes) } }, { popout: false, width: 300 });
  await expect(guide(page)).toBeVisible();
  await guide(page).locator("summary").click();
  const edge = (await box(view(page))).right;
  const stray = await guide(page).evaluate(
    (element, right) =>
      [...element.querySelectorAll("button, a, summary, li, p")]
        .filter(el => el.getClientRects().length && el.getBoundingClientRect().right > right + 0.5)
        .map(el => el.textContent.trim().slice(0, 40)),
    edge
  );
  expect(stray).toEqual([]);
});
