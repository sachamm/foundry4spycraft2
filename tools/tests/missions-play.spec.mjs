/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The Play view between fights and its two dialogs in a browser (docs/design/gc-console.md 6.6 and 6.7): the real
 * templates and stylesheets around the view's own model, inside the frame's markup. With `SHOT_DIR` set each state
 * is also written there as a PNG.
 */
import { test, expect } from "@playwright/test";
import { createEnvironment } from "../lib/hbs-harness.mjs";
import { systemCss } from "../lib/system-css.mjs";
import { begun, mission } from "../lib/missions-story-fixture.mjs";
import { allAtStake, playPanel } from "../../module/apps/gc/missions/console/play/play-view.mjs";
import { nextStoryScenePlan } from "../../module/apps/gc/missions/plans/next-story-scene.mjs";

const TEMPLATES = "systems/spycraft2/templates/apps/gc/missions/play";
const hbs = createEnvironment();
const T = {
  panel: "Story scene",
  goToCampaign: "Go to Campaign",
  notes: "Notes",
  viewMap: "View",
  activate: "Activate for players",
  onMap: "On the map:",
  open: "Open",
  openJournal: "Open journal",
  show: "Show to players",
  place: "Place on map…",
  choose: "Choose what is at stake…",
  spend: "Spend…",
  endMission: "End mission…",
  goToWrapup: "Go to Wrap-up",
  resume: "Resume mission",
  beginSession: "Begin session…",
  ask: "Ask for a check",
  directed: "Directed check",
  addNpc: "Add NPC to map",
  add: "Add",
  addHappened: "Add what happened here",
  addHappenedKind: "Kind of row to add",
  dramaticOn: "Make this scene dramatic…",
  dramaticOff: "Return to a standard scene",
  conflicts: "Dramatic Conflicts",
  startConflict: "Start",
  ending: "Ending:",
  countedIn: "Counted in it",
  next: "Next:",
  title: "Its title",
  clock: "Move the clock on",
  changes: "What changes:",
  chooseNext: "Choose…",
  chooseHint: "Choose the next story scene, what counted, the map and the clock",
  happened: "What happened",
  happenedHint: "Optional: a line for the record"
};
const rowsHtml = (rows, readOnly = false) =>
  hbs.render(`${TEMPLATES}/stake-rows.hbs`, { rows, readOnly, countHere: "Count here" });
const COMBAT = `<details class="gc-section" data-section="combat"><summary><span class="gc-section-title">Combat</span><span class="gc-note">none</span></summary></details>`;

function playHtml(record, world, extra = {}) {
  const panel = playPanel(record, world);
  const context = {
    ...panel,
    lastLine: panel.last ?? null,
    nextPrimary: panel.primary === "nextStoryScene",
    stakeHtml: panel.stake ? rowsHtml(panel.stake.rows, !!panel.readOnly) : "",
    t: T,
    combatHtml: COMBAT,
    conflicts: [],
    conflictsNote: "none",
    clock: { now: "14 Oct 1962, 21:40", steps: [] },
    clockTitle: "Game clock and Reference",
    open: {},
    ...extra
  };
  return hbs.render(`${TEMPLATES}/play.hbs`, context, { root: context });
}

const docks = (change = {}) => ({
  sceneState: { storySceneId: "a2" },
  primary: { action: "nextStoryScene" },
  map: { id: "m2", name: "Harbor warehouse", viewing: true, active: false },
  onMap: { agents: 3, groups: [{ name: "Dock guard", count: 4, hidden: 2 }] },
  notPlaced: ["The Notary"],
  ...change
});

/** The view inside the frame's own markup: a 480px window (468px of body) or the 300px sidebar tab. */
async function openView(page, html, { width = 480, narrow = false } = {}) {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.setContent(
    `<style>*{box-sizing:border-box}body{margin:0}
      .application{position:absolute;top:8px;left:100px;width:${width}px;height:752px;display:flex;flex-direction:column;overflow:hidden}
      .window-content{flex:1;min-height:0;overflow-y:auto}
      ${systemCss()}
      #host .application{border:0;padding:0;box-shadow:none}</style>
    <div id="host"><div class="application sidebar-tab spycraft2 gc-console gc-missions"><div class="window-content">
      <section class="spycraft2 gc-console-body gc-shell${narrow ? " gc-narrow" : ""}" data-view="play">
        <div class="gc-view" role="tabpanel" data-view="play">${html}</div></section></div></div></div>`
  );
}
const box = locator => locator.evaluate(el => el.getBoundingClientRect().toJSON());
const fits = locator => locator.evaluate(el => el.scrollWidth <= el.clientWidth);
const shot = (page, name) =>
  process.env.SHOT_DIR ? page.screenshot({ path: `${process.env.SHOT_DIR}/play-${name}.png` }) : null;

test("Play at 480px: panel lines are 36px, the At stake heading 28px, and nothing runs off the side", async ({
  page
}) => {
  await openView(page, playHtml(mission(), docks()));
  expect(await fits(page.locator(".gc-console-body"))).toBe(true);
  for (const line of await page.locator(".gc-play-panel > .gc-play-line:not(.gc-stake-head)").all())
    expect((await box(line)).height).toBe(36);
  expect((await box(page.locator(".gc-stake-head"))).height).toBe(28);
  for (const row of await page.locator(".gc-stake-row").all()) expect((await box(row)).height).toBe(36);
  // A state choice stays on one line of 28px segments; its row's name gives way instead.
  for (const choice of await page.locator(".gc-choice").all()) expect((await box(choice)).height).toBe(30);
  for (const segment of await page.locator(".gc-choice > button").all()) expect((await box(segment)).height).toBe(28);
  // The plan's budget for the panel: eight 36px lines, the 28px heading and 14px of frame.
  expect((await box(page.locator(".gc-play-panel"))).height).toBeLessThanOrEqual(330);
  await expect(page.locator(".gc-primary")).toHaveCount(1);
  await expect(page.locator(".gc-primary")).toHaveText("Next story scene: Cellar (3)");
  expect((await box(page.locator(".gc-primary"))).height).toBe(36);
  // The 4 quick table-action buttons moved to the persistent top pane (not copied in Play).
  await expect(page.locator(".gc-play-checks")).toHaveCount(0);
  await expect(page.locator('[data-action="requestCheck"]')).toHaveCount(0);
  await expect(page.locator('[data-action="directedCheck"]')).toHaveCount(0);
  await expect(page.locator('[data-action="recordInfraction"]')).toHaveCount(0);
  await expect(page.locator('details[data-section="dice"]')).toHaveCount(0);
  const conflictsBar = await box(page.locator('.gc-play-frame-conflicts details[data-section="conflicts"] > summary'));
  const conflictsNote = await box(page.locator(".gc-play-frame-conflicts summary .gc-note"));
  const dramaticBtn = await box(
    page.locator('.gc-play-frame-conflicts .gc-section-banner-actions [data-action="dramaticOn"]')
  );
  const startBtn = await box(
    page.locator('.gc-play-frame-conflicts .gc-section-banner-actions [data-action="startConflict"]')
  );
  expect(conflictsNote.right).toBeLessThanOrEqual(dramaticBtn.left + 0.5);
  expect(dramaticBtn.right).toBeLessThanOrEqual(startBtn.left + 0.5);
  expect(startBtn.right).toBeLessThanOrEqual(conflictsBar.right + 0.5);
  expect(dramaticBtn.top).toBeGreaterThanOrEqual(conflictsBar.top - 0.5);
  expect(dramaticBtn.bottom).toBeLessThanOrEqual(conflictsBar.bottom + 0.5);
  await shot(page, "480");
  // Dramatic state with a long note: Return to a standard scene + Start fit cleanly and the note truncates without overlap.
  await openView(
    page,
    playHtml(mission(), docks(), { dramatic: true, conflictsNote: "3 running · Rooftop pursuit, Vault infiltration" })
  );
  expect(await fits(page.locator(".gc-console-body"))).toBe(true);
  const dramaticBar = await box(page.locator('.gc-play-frame-conflicts details[data-section="conflicts"] > summary'));
  const dramaticNote = await box(page.locator(".gc-play-frame-conflicts summary .gc-note"));
  const dramaticOffBtn = await box(
    page.locator('.gc-play-frame-conflicts .gc-section-banner-actions [data-action="dramaticOff"]')
  );
  const dramaticStartBtn = await box(
    page.locator('.gc-play-frame-conflicts .gc-section-banner-actions [data-action="startConflict"]')
  );
  expect(dramaticNote.right).toBeLessThanOrEqual(dramaticOffBtn.left + 0.5);
  expect(dramaticOffBtn.right).toBeLessThanOrEqual(dramaticStartBtn.left + 0.5);
  expect(dramaticStartBtn.right).toBeLessThanOrEqual(dramaticBar.right + 0.5);
  expect(dramaticOffBtn.top).toBeGreaterThanOrEqual(dramaticBar.top - 0.5);
  expect(dramaticOffBtn.bottom).toBeLessThanOrEqual(dramaticBar.bottom + 0.5);
});

test("a long story scene, map and row name are cut; their buttons and choices stay whole", async ({ page }) => {
  const record = mission();
  record.storyScenes.a2.title = "A very long walk along the docks at night in the rain with nobody about";
  record.security[0].name = "The harbour master's pressure-plate alarm grid on the east quay";
  record.storyScenes.a2.objectives = [];
  record.storyScenes.a2.antagonists = [];
  await openView(
    page,
    playHtml(
      record,
      docks({
        map: {
          id: "m2",
          name: "Harbor warehouse, east quay, lower level by the cranes",
          viewing: false,
          active: false
        },
        notPlaced: []
      })
    )
  );
  expect(await fits(page.locator(".gc-console-body"))).toBe(true);
  const row = page.locator(".gc-stake-row");
  const group = await box(row.locator(".gc-choice")),
    line = await box(row);
  expect(group.right).toBeLessThanOrEqual(line.right);
  expect(group.height).toBe(30);
  const name = row.locator(".gc-stake-name");
  expect(await name.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
  await expect(name).toHaveAttribute("data-tooltip", /pressure-plate alarm grid/);
  for (const button of await page.locator(".gc-play-map button").all())
    expect((await box(button)).width).toBeGreaterThan(30);
  await shot(page, "long");
});

test("Play in the 300px sidebar tab: a row's choice sits under its name and still fits", async ({ page }) => {
  await openView(page, playHtml(mission(), docks()), { width: 300, narrow: true });
  expect(await fits(page.locator(".gc-console-body"))).toBe(true);
  for (const row of await page.locator(".gc-stake-row").all()) {
    const line = await box(row),
      group = await box(row.locator(".gc-choice"));
    expect(group.right).toBeLessThanOrEqual(line.right + 0.5);
    expect(group.left).toBeGreaterThanOrEqual(line.left - 0.5);
  }
  await expect(page.locator('details[data-section="dice"]')).toHaveCount(0);
  const narrowFrame = await box(page.locator(".gc-play-frame-conflicts"));
  const narrowDramaticOn = await box(
    page.locator('.gc-play-frame-conflicts .gc-section-banner-actions [data-action="dramaticOn"]')
  );
  const narrowStart = await box(
    page.locator('.gc-play-frame-conflicts .gc-section-banner-actions [data-action="startConflict"]')
  );
  expect(narrowDramaticOn.left).toBeGreaterThanOrEqual(narrowFrame.left - 0.5);
  expect(narrowDramaticOn.right).toBeLessThanOrEqual(narrowStart.left + 0.5);
  expect(narrowStart.right).toBeLessThanOrEqual(narrowFrame.right + 0.5);
  await shot(page, "300");
  await openView(page, playHtml(mission(), docks(), { dramatic: true }), { width: 300, narrow: true });
  expect(await fits(page.locator(".gc-console-body"))).toBe(true);
  const narrowDramaticFrame = await box(page.locator(".gc-play-frame-conflicts"));
  const narrowDramaticOff = await box(
    page.locator('.gc-play-frame-conflicts .gc-section-banner-actions [data-action="dramaticOff"]')
  );
  const narrowDramaticStart = await box(
    page.locator('.gc-play-frame-conflicts .gc-section-banner-actions [data-action="startConflict"]')
  );
  expect(narrowDramaticOff.left).toBeGreaterThanOrEqual(narrowDramaticFrame.left - 0.5);
  expect(narrowDramaticOff.right).toBeLessThanOrEqual(narrowDramaticStart.left + 0.5);
  expect(narrowDramaticStart.right).toBeLessThanOrEqual(narrowDramaticFrame.right + 0.5);
});

test("open rolls kept from the old console: a closed summary after Combat, its action beside it, at 300px", async ({
  page
}) => {
  const rolls = {
    title: "Open rolls",
    total: 3,
    ready: 1,
    rows: [
      { id: "m1", name: "Kestrel", what: "Bluff check with a long focus name that has to wrap", happy: true },
      { id: "m2", name: "Ada", what: "Notice check", blind: true, waiting: true },
      { id: "m3", name: "Tinker", what: "Attack", critical: true }
    ]
  };
  const openRollsHtml = hbs.render(`${TEMPLATES}/open-rolls.hbs`, rolls, { root: rolls });
  await openView(page, playHtml(mission(), docks(), { openRollsHtml }), { width: 300, narrow: true });
  expect(await fits(page.locator(".gc-console-body"))).toBe(true);
  // Closed: one 44px bar that names the count; no row takes room in Play's main column (plan 6.6).
  const summary = page.locator(".gc-open-rolls summary");
  await expect(summary).toHaveText("Open rolls (3)");
  await expect(page.locator(".gc-open-rolls details")).not.toHaveAttribute("open", /.*/);
  await expect(page.locator('.gc-open-rolls [data-action="showOpenRoll"]')).toHaveCount(3);
  await expect(page.locator('.gc-open-rolls [data-action="showOpenRoll"]').first()).toBeHidden();
  const bar = await box(summary);
  expect(bar.height).toBeLessThanOrEqual(45);
  // After Combat, as the lead section after it.
  const combat = await box(page.locator('details[data-section="combat"]'));
  expect(bar.top).toBeGreaterThanOrEqual(combat.bottom - 0.5);
  // Narrate done rolls sits beside the summary, over the end of its bar, and outside it (style guide 6.9).
  const narrate = page.locator('.gc-open-rolls-actions [data-action="narrateDoneRolls"]');
  await expect(narrate).toBeVisible();
  await expect(page.locator(".gc-open-rolls summary [data-action]")).toHaveCount(0);
  const action = await box(narrate);
  expect(action.top).toBeGreaterThanOrEqual(bar.top - 0.5);
  expect(action.bottom).toBeLessThanOrEqual(bar.bottom + 0.5);
  expect(action.right).toBeLessThanOrEqual(bar.right + 0.5);
  const title = await box(page.locator(".gc-open-rolls summary .gc-section-title"));
  expect(title.right).toBeLessThanOrEqual(action.left + 0.5);
  await shot(page, "open-rolls-closed");
  // Opened, each name is a button to its card and the rows fit the tab.
  await summary.click();
  await expect(page.locator('.gc-open-rolls [data-action="showOpenRoll"]').first()).toBeVisible();
  expect(await fits(page.locator(".gc-console-body"))).toBe(true);
  await shot(page, "open-rolls");
});

test("Ended and nothing in play", async ({ page }) => {
  const ended = mission({ state: "ended", active: false, ended: true });
  await openView(page, playHtml(ended, docks({ primary: { action: "goToWrapup" } })));
  expect(await fits(page.locator(".gc-console-body"))).toBe(true);
  await expect(page.locator(".gc-primary")).toHaveText("Go to Wrap-up");
  await expect(page.locator(".gc-play-ended")).toHaveText("Cold Lantern has ended.");
  await expect(page.locator(".gc-choice > button:not([disabled])")).toHaveCount(0);
  await shot(page, "ended");
  await openView(page, playHtml(null, { primary: null }));
  expect((await box(page.locator(".gc-play-none"))).height).toBe(40);
  await expect(page.locator(".gc-primary")).toHaveCount(0);
  await shot(page, "none");
});

test("the Intel Phase fits its seven rows", async ({ page }) => {
  const record = mission({ caliber: 2 });
  for (const id of ["a1", "a2"]) record.storyScenes[id].played = null;
  record.storyScenes.a0.played = begun(1, { counted: false });
  const handouts = [
    { id: "p1", name: "Briefing", empty: true },
    { id: "p2", name: "Harbor photo", shown: "shown to all" }
  ];
  await openView(page, playHtml(record, docks({ sceneState: { storySceneId: "a0" }, handouts, notPlaced: [] })));
  expect(await fits(page.locator(".gc-console-body"))).toBe(true);
  await expect(page.locator(".gc-play-panel > .gc-play-line")).toHaveCount(7);
  expect((await box(page.locator(".gc-play-panel"))).height).toBeLessThanOrEqual(266);
  await expect(page.locator('[data-action="showHandout"]')).toHaveCount(1);
  await expect(page.locator('[data-action="openHandout"]')).toHaveCount(1);
  await shot(page, "intel");
});

test("the Next story scene and All at stake dialogs fit 560px", async ({ page }) => {
  const record = mission();
  const plan = nextStoryScenePlan(record, { sceneState: { storySceneId: "a2" }, mapNames: { m3: "Cellar" } });
  const context = {
    ...plan,
    choices: plan.choices.map((choice, index) => ({ ...choice, chosen: index === 0 })),
    clockSteps: [{ seconds: 3600, label: "1 hour", chosen: true }],
    t: T
  };
  const next = hbs.render(`${TEMPLATES}/next-story-scene.hbs`, context, { root: context });
  const all = hbs.render(`${TEMPLATES}/all-at-stake.hbs`, {
    intro: "Every objective, complication and NPC of the mission.",
    rowsHtml: rowsHtml(allAtStake(record, "a2"))
  });
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.setContent(
    `<style>*{box-sizing:border-box}body{margin:0}${systemCss()}
      .dialog{width:560px;padding:8px 16px}</style>
    <div class="application dialog spycraft2 sc2-dialog gc-console-dialog" id="next">${next}</div>
    <div class="application dialog spycraft2 sc2-dialog gc-console-dialog" id="all">${all}</div>`
  );
  for (const id of ["#next", "#all"]) expect(await fits(page.locator(id))).toBe(true);
  await expect(page.locator("#next .gc-tick input[name=row]")).toHaveCount(6);
  for (const row of await page.locator("#all .gc-stake-row").all()) {
    expect((await box(row)).height).toBe(36);
  }
  await expect(page.locator("#all .gc-choice")).toHaveCount(6);
  await shot(page, "dialogs");
});

test("prepared NPC rows with Place ×N, At center, and Options fit 480px and 300px cleanly", async ({ page }) => {
  const prepared = [
    {
      key: "guard",
      name: "Harbor security patrol guard",
      uuid: "Compendium.spycraft2.npcs.Actor.guard1",
      count: 4,
      mapId: "m2",
      disposition: "hostile",
      hidden: true
    }
  ];
  for (const [width, narrow] of [
    [480, false],
    [300, true]
  ]) {
    await openView(page, playHtml(mission(), docks({ notPlaced: prepared, canvasReady: true })), { width, narrow });
    expect(await fits(page.locator(".gc-console-body"))).toBe(true);
    const row = page.locator(".gc-play-prepared-npc");
    await expect(row).toHaveCount(1);
    expect((await box(row)).height).toBe(36);
    await expect(row.locator('[data-action="placePreparedNpc"]')).toHaveText("Place ×4");
    await expect(row.locator('[data-action="placePreparedNpcCenter"]')).toHaveText("At center");
    await expect(row.locator('[data-action="placePreparedNpcOptions"]')).toHaveText("Options…");
  }
});
