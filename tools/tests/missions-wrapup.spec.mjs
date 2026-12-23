/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The new console's Wrap-up view and its End mission and File mission dialogs in a browser
 * (docs/design/gc-console.md, 6.9 and 6.10): the real template, view model, dialog markup and stylesheets, inside
 * stand-ins for the console window (480 x 752 and the 300px sidebar tab) and a 560px dialog. With `SHOT_DIR` set,
 * each case is also written there as a PNG.
 */
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, createEnvironment } from "../lib/hbs-harness.mjs";
import { systemCss } from "../lib/system-css.mjs";
import { defaultMissionRecord, defaultStoryScene } from "../../module/apps/gc/missions/record.mjs";
import { endPlan } from "../../module/apps/gc/missions/plans/end.mjs";
import { filePlan } from "../../module/apps/gc/missions/plans/file.mjs";
import { wrapupModel } from "../../module/apps/gc/missions/console/wrapup/model.mjs";
import { endDialogContent, fileDialogContent } from "../../module/apps/gc/missions/console/wrapup/dialog-content.mjs";

const TEMPLATE = "systems/spycraft2/templates/apps/gc/missions/wrapup/wrapup.hbs";
const hbs = createEnvironment();
const scene = (kind, sort, title, more = {}) => ({ ...defaultStoryScene(kind), sort, title, ...more });
const played = (order, more = {}) => ({
  session: 1,
  at: order,
  order,
  counted: true,
  ranDramatic: false,
  rows: {},
  ...more
});

/** The worst case the plan names for End: three scripted dramatic story scenes not run, six count lines. */
function coldLantern(change = {}) {
  const listed = [
    { key: "kray", place: "", mayTurnUp: false },
    { key: "notary", place: "", mayTurnUp: false }
  ];
  return {
    ...defaultMissionRecord(),
    name: "Cold Lantern",
    state: "active",
    active: true,
    threatLevel: 3,
    periodKey: "p7",
    team: ["kestrel", "gannet", "tinker"],
    objectives: [
      { id: "o1", name: "Exfiltrate the courier", grade: 2, critical: true, complete: true },
      { id: "o2", name: "Find the manifest before the harbor master does", grade: 3, critical: true, complete: false },
      { id: "o3", name: "Leave no trace", grade: 1, critical: false, complete: false },
      { id: "o4", name: "Photograph the ledger", grade: 1, critical: false, complete: true }
    ],
    antagonists: [
      { id: "kray", name: "Dr. Kray", full: true, encountered: true },
      { id: "notary", name: "The Notary", full: true, encountered: false },
      { id: "guard", name: "Dock guard", encountered: true }
    ],
    security: [{ id: "alarm", key: "sec1", name: "Alarm grid", xp: 50 }],
    gearRestrictions: [{ id: "no-weapons", name: "No weapons" }],
    timeLimit: true,
    scenesPlayed: 3,
    storyScenes: {
      a: scene("intel", 0, "", { played: played(1, { closed: true }) }),
      b: scene("dramatic", 1, "Docks at night", {
        objectives: ["o2", "o3"],
        complications: ["sec1"],
        antagonists: listed,
        played: played(2, { closed: true, rows: { kray: "faced", sec1: "bypassed" } })
      }),
      c: scene("dramatic", 2, "Cellar", {
        objectives: ["o3"],
        antagonists: listed,
        played: played(3, { closed: true, rows: { o3: "nothere" } })
      }),
      d: scene("standard", 3, "Rooftop escape", {
        objectives: ["o1", "o2", "o3"],
        complications: ["sec1"],
        antagonists: [...listed, { key: "guard", place: "", mayTurnUp: false }],
        played: played(4, { rows: { o1: "done", o2: "nothere", sec1: "nothere", guard: "faced" } })
      }),
      e: scene("dramatic", 4, "Tram depot", { objectives: ["o4"] }),
      x: scene("standard", 9, "Back alley", { extra: true, played: played(5, { closed: true }) })
    },
    ...change
  };
}
const world = {
  storySceneId: "d",
  seasons: {},
  campaign: { qualities: [] },
  clock: { year: 1962, month: 3, day: 15 },
  team: []
};
const ended = (change = {}) => {
  const record = coldLantern();
  return { ...record, ...endPlan(record, world).record, ...change };
};
const team = [
  { id: "kestrel", name: "Kestrel", rewards: { p7: { totalXP: 900 } } },
  { id: "gannet", name: "Gannet", rewards: {} },
  { id: "tinker", name: "Tinker", rewards: {} }
];

const shot = async (page, name) => {
  if (process.env.SHOT_DIR) await page.screenshot({ path: join(process.env.SHOT_DIR, `${name}.png`) });
};

/** The view inside the console's frame: the strip and tabs take 90px, as in the shell. */
async function openView(page, model, { width = 480, height = 752 } = {}) {
  const html = hbs.render(TEMPLATE, JSON.parse(JSON.stringify(model)));
  await page.setViewportSize({ width: 1366, height: 800 });
  await page.setContent(
    `<style>*{box-sizing:border-box}body{margin:0}
      .application{position:absolute;top:8px;left:100px;width:${width}px;height:${height}px;display:flex;flex-direction:column;overflow:hidden}
      .window-header{flex:0 0 36px}.window-content{flex:1;min-height:0;overflow-y:auto}
      ${systemCss()}
      #host .application{border:0;padding:0;box-shadow:none}</style>
    <div id="host"><div class="application sidebar-tab spycraft2 gc-missions${width > 300 ? " sidebar-popout" : ""}">
      <header class="window-header">GC Console</header>
      <div class="window-content"><section class="spycraft2 gc-console-body gc-shell${width > 300 ? "" : " gc-narrow"}" data-view="wrapup">
        <div class="gc-strip"></div><div class="gc-tabs-row" style="height:36px"></div>
        <div class="gc-view" role="tabpanel" data-view="wrapup">${html}</div></section></div></div></div>`
  );
  return page.locator(".gc-view");
}

/** A 560px dialog as Foundry frames it: the body scrolls, the buttons stay at the foot. */
async function openDialog(page, content, ok) {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.setContent(
    `<style>*{box-sizing:border-box}body{margin:0}
      .application{position:absolute;top:8px;left:100px;width:560px;max-height:752px;display:flex;flex-direction:column;overflow:hidden}
      .window-header{flex:0 0 36px}.window-content{flex:1;min-height:0;display:flex;flex-direction:column;padding:16px}
      .dialog-form{display:flex;flex-direction:column;min-height:0;flex:1}.dialog-content{flex:1;min-height:0;overflow-y:auto}
      ${systemCss()}</style>
    <div class="application dialog spycraft2 sc2-dialog themed theme-dark"><header class="window-header">Dialog</header>
      <div class="window-content"><form class="dialog-form"><div class="dialog-content">${content}</div>
        <footer class="form-footer"><button type="button" data-action="cancel">Cancel</button><button type="submit" data-action="ok">${ok}</button></footer>
      </form></div></div>`
  );
  return page.locator(".application");
}

/** Nothing inside `root` is wider than it or sticks out to the right. */
const overflow = root =>
  root.evaluate(element => {
    const edge = element.getBoundingClientRect().right + 0.5;
    return [...element.querySelectorAll("*")]
      .filter(node => node.getClientRects().length && node.getBoundingClientRect().right > edge)
      .map(node => `${node.tagName}.${node.className}`);
  });

for (const [name, setting, record, primary] of [
  ["active", "active", coldLantern(), "endMission"],
  ["ended", "ended", ended({ reportPosted: true }), "awardStanding"],
  ["filed", "filed", ended({ state: "filed", ended: false, reportPosted: true }), null]
])
  test(`Wrap-up, ${name}: fits the 480 x 752 window with one filled button at most`, async ({ page }) => {
    const model = wrapupModel({
      record,
      setting,
      team,
      running: "p7",
      baseXP: 1325,
      afterAction: true,
      primary: primary ? { action: primary } : null
    });
    const view = await openView(page, model);
    await expect(view.locator(".gc-wrapup-step")).toHaveCount(6);
    await expect(view.locator("button.gc-primary")).toHaveCount(primary ? 1 : 0);
    if (primary) await expect(view.locator("button.gc-primary")).toHaveAttribute("data-action", primary);
    expect(await overflow(view)).toEqual([]);
    // The plan's budget (6.10): strip, tabs, twelve rows and three closed sections fit without scrolling.
    const scrolls = await page
      .locator(".window-content")
      .evaluate(element => element.scrollHeight - element.clientHeight);
    expect(scrolls).toBeLessThanOrEqual(0);
    for (const row of await view.locator(".gc-wrapup-step > .gc-wrapup-row").all())
      expect((await row.boundingBox()).height).toBeGreaterThanOrEqual(36);
    // Every button has a name, and an agent's buttons say whose they are.
    for (const button of await view.locator("button").all())
      expect(((await button.getAttribute("aria-label")) ?? (await button.innerText())).trim()).not.toBe("");
    await shot(page, `wrapup-${name}`);
  });

test("Wrap-up in the 300px sidebar tab wraps its rows instead of scrolling sideways", async ({ page }) => {
  const model = wrapupModel({
    record: ended(),
    setting: "ended",
    team,
    running: "p7",
    baseXP: 1325,
    next: { id: "pm", name: "Paper Moon and the long way round" },
    primary: { action: "postXPReport" }
  });
  const view = await openView(page, model, { width: 300 });
  expect(await overflow(view)).toEqual([]);
  await expect(view.locator('[data-action="forgetNextStart"]')).toBeVisible();
  await expect(view.locator('[data-action="fileMission"]')).toContainText("File and start Paper Moon");
  await shot(page, "wrapup-narrow");
});

for (const width of [480, 300])
  test(`Wrap-up at ${width}px: an agent settled at other figures wraps its long state and keeps both buttons`, async ({
    page
  }) => {
    const model = wrapupModel({
      record: ended({ settlementFigures: { baseXP: 1425, threatLevel: 3, triumph: false, at: 2, seen: {} } }),
      setting: "ended",
      team: [
        { id: "kestrel", name: "Kestrel", rewards: { p7: { totalXP: 900, baseXP: 1325, threatLevel: 2, level: 4 } } },
        ...team.slice(1)
      ],
      running: "p7",
      baseXP: 1425
    });
    const view = await openView(page, model, { width });
    await expect(view.locator(".gc-wrapup-state", { hasText: "the mission now reads" })).toHaveCount(1);
    await expect(view.locator('[data-action="settleAgain"]')).toBeVisible();
    await expect(view.locator('[data-action="leaveFigures"]')).toBeVisible();
    expect(await overflow(view)).toEqual([]);
    await shot(page, `wrapup-settled-other-${width}`);
  });

for (const width of [480, 300])
  test(`Wrap-up at ${width}px with no team ticked: the Settle step says so and offers the team's field`, async ({
    page
  }) => {
    const model = wrapupModel({
      record: ended({ team: [], reportPosted: true }),
      journalId: "j1",
      setting: "ended",
      team: [],
      running: "p7",
      baseXP: 1325
    });
    const view = await openView(page, model, { width });
    const step = view.locator('.gc-wrapup-step[data-step="settle"]');
    await expect(step.locator(".gc-wrapup-agent")).toHaveCount(1);
    await expect(step.locator(".gc-wrapup-state")).toHaveText(
      "No team ticked: nobody settles XP or is paid standing until you tick one."
    );
    const edit = step.locator('button[data-action="editDetails"]');
    await expect(edit).toHaveText("Edit details…");
    await expect(edit).toHaveAttribute("aria-label", "Edit details: team");
    await expect(edit).toHaveAttribute("data-key", "j1");
    await expect(edit).toHaveAttribute("data-field", "team");
    // The whole sentence shows: it wraps, and nothing is cut off or pushed out of the view.
    const text = step.locator(".gc-wrapup-state");
    expect(await text.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    expect(await overflow(view)).toEqual([]);
    await shot(page, `wrapup-no-team-${width}`);
  });

test("Wrap-up's sections open to each row's count, its override and the ignored ticks", async ({ page }) => {
  const record = ended();
  record.objectives[0].scenesOverride = 2;
  const view = await openView(page, wrapupModel({ record, setting: "ended", team, running: "p7" }));
  for (const section of await view.locator("details.gc-section").all()) await section.locator("summary").click();
  expect(await overflow(view)).toEqual([]);
  await expect(view.locator('[data-action="clearScenesOverride"]')).toHaveCount(1);
  await expect(view.locator('[data-action="toggleIgnored"][data-key="timeLimit"]')).toHaveAttribute(
    "aria-pressed",
    "false"
  );
  await expect(view.locator('[data-section="wrapup-complications"] summary')).toContainText("Time limit: counted");
  await shot(page, "wrapup-sections");
});

test("Wrap-up with nothing in the setting offers Campaign", async ({ page }) => {
  const view = await openView(page, wrapupModel());
  await expect(view).toContainText("Nothing to wrap up.");
  await expect(view.locator('button[data-action="shellView"][data-view="campaign"]')).toHaveText("Go to Campaign");
});

test("End mission at its worst case: three dramatic rows and six count lines fit 560px, the body scrolls", async ({
  page
}) => {
  const plan = endPlan(coldLantern(), world);
  expect(plan.dramatic).toHaveLength(3);
  expect(plan.counts.length).toBeGreaterThanOrEqual(6);
  const critical =
    "Record exposure for each agent for the critical objectives not completed: Find the manifest before the harbor master does (−3 / −$150,000)";
  const dialog = await openDialog(page, endDialogContent(plan, { critical }), "End mission");
  expect(await overflow(dialog)).toEqual([]);
  // The buttons stay in view whatever the list's length.
  const box = await dialog.boundingBox(),
    foot = await dialog.locator(".form-footer").boundingBox();
  expect(box.y + box.height).toBeLessThanOrEqual(768);
  expect(foot.y + foot.height).toBeLessThanOrEqual(box.y + box.height + 0.5);
  // Each choice is a full row to aim at, and each radio group is named by its story scene.
  for (const label of await dialog.locator(".gc-wrapup-dialog label").all())
    expect((await label.boundingBox()).height).toBeGreaterThanOrEqual(24);
  await expect(dialog.locator("fieldset legend", { hasText: "did not run dramatic" })).toHaveCount(3);
  await expect(dialog.locator('input[type="radio"]:checked')).toHaveCount(3);
  await shot(page, "end-dialog");
});

test("End's base XP is the shared value button: typed then End mission clicked, End reads the typed figure", async ({
  page
}) => {
  // The dialog's modules load from a stand-in origin, as missions-value-button.spec.mjs does.
  const origin = "http://sc2.test";
  await page.route(`${origin}/**`, route => {
    const path = new URL(route.request().url()).pathname.slice(1);
    if (path === "") return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>end</title>" });
    return route.fulfill({ contentType: "text/javascript", body: readFileSync(join(ROOT, path), "utf8") });
  });
  await page.goto(`${origin}/`);
  const dialog = await openDialog(
    page,
    endDialogContent(endPlan(coldLantern({ baseXpOverride: 900 }), world), { critical: "" }),
    "End mission"
  );
  // Set by the GC: figure, "(set by GC)" and Clear on one line, inside the dialog.
  const line = dialog.locator(".gc-wrapup-value-row");
  await expect(line.locator("button.gc-value")).toHaveText("900");
  await expect(line.locator(".gc-value-set")).toBeVisible();
  const tops = await line.evaluate(row =>
    [...row.querySelectorAll("button.gc-value, .gc-value-set, .gc-value-clear")].map(node =>
      Math.round(node.getBoundingClientRect().top)
    )
  );
  expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(4);
  expect(await overflow(dialog)).toEqual([]);
  // End is a deliberate dialog (dialog.mjs): the confirm waits for the figure's write to its hidden field.
  await page.evaluate(async origin => {
    globalThis.foundry = { applications: { api: { DialogV2: {} } } };
    const { wireConsoleDialog } = await import(`${origin}/module/apps/gc/missions/console/dialog.mjs`);
    const { wireValueButtons } = await import(`${origin}/module/apps/gc/missions/console/value-button.mjs`);
    const root = document.querySelector(".application"),
      form = root.querySelector("form");
    globalThis.__forms = [];
    form.addEventListener("submit", event => {
      event.preventDefault();
      globalThis.__forms.push(new FormData(form).get("baseXP"));
    });
    wireConsoleDialog(root, { hint: "Press Ctrl+Enter, or End mission, to end it." });
    wireValueButtons(root, { max: 1_000_000 });
  }, origin);
  await line.locator("button.gc-value").click();
  await page.keyboard.type("1200");
  // Straight from the field to End mission: the field's write lands first.
  await dialog.locator('button[data-action="ok"]').click();
  await expect.poll(() => page.evaluate(() => globalThis.__forms)).toEqual(["1200"]);
  // Above End's ceiling the figure is not kept, so End never closes on a figure it would refuse.
  await line.locator("button.gc-value").click();
  await page.keyboard.type("2000000");
  await page.keyboard.press("Enter");
  await expect(line.locator("button.gc-value")).toHaveText("1,200");
  // Clear sends the rules' figure back: a blank hidden field, which End reads as "back to the rules".
  await line.locator("button.gc-value-clear").click();
  await expect(line.locator(".gc-value-set")).toHaveCount(0);
  await dialog.locator('button[data-action="ok"]').click();
  await expect.poll(() => page.evaluate(() => globalThis.__forms)).toEqual(["1200", ""]);
});

test("Wrap-up's base XP field survives a redraw while typed, and ends when the GC leaves it", async ({ page }) => {
  const origin = "http://sc2.test";
  await page.route(`${origin}/**`, route => {
    const path = new URL(route.request().url()).pathname.slice(1);
    if (path === "") return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>wrap-up</title>" });
    return route.fulfill({ contentType: "text/javascript", body: readFileSync(join(ROOT, path), "utf8") });
  });
  await page.goto(`${origin}/`);
  await page.evaluate(async origin => {
    globalThis.foundry = { applications: { api: { DialogV2: {} } } };
    const { valueButtonHtml } = await import(`${origin}/module/apps/gc/missions/console/value-button.mjs`);
    const { wireBaseXp } = await import(`${origin}/module/apps/gc/missions/console/wrapup/base-xp.mjs`);
    const app = {};
    globalThis.__saves = [];
    globalThis.__queued = [];
    globalThis.__refuse = false;
    // A drawing of the view: a new view element each time, as the shell's redraw makes.
    globalThis.__draw = (value = 1325) => {
      document.body.innerHTML = `<div class="gc-view"><p>Base XP ${valueButtonHtml({
        name: "baseXp",
        value,
        rule: value,
        label: "Base XP",
        scope: "s1"
      })}</p><button type="button" id="other">Other</button></div>`;
      wireBaseXp(document.querySelector(".gc-view"), app, {
        scope: () => "s1",
        save: async (value, scope) => {
          if (globalThis.__refuse) throw new Error("refused");
          globalThis.__saves.push([value, scope]);
        },
        queue: write =>
          write.then(
            () => globalThis.__queued.push("saved"),
            () => globalThis.__queued.push("failed")
          )
      });
    };
    globalThis.__draw();
  }, origin);
  const field = page.locator("input.gc-value-field");
  // Another GC's write redraws the view half way through "1400" (Chromium blurs a field taken off the page): nothing
  // half typed is saved, and the field comes back with its text, focused.
  await page.locator("button.gc-value").click();
  await page.keyboard.type("14");
  await page.evaluate(() => globalThis.__draw());
  await expect(field).toHaveValue("14");
  await expect(field).toBeFocused();
  // A second redraw well after the first still brings it back (the first removal's expiry is not the new draft's).
  await page.waitForTimeout(2200);
  await page.evaluate(() => globalThis.__draw());
  await expect(field).toHaveValue("14");
  await page.keyboard.type("00");
  // An emptied field is not a Clear either.
  await page.evaluate(() => {
    const open = document.querySelector("input.gc-value-field");
    open.value = "";
    open.dispatchEvent(new Event("input", { bubbles: true }));
    globalThis.__draw();
  });
  await expect(field).toHaveValue("");
  await page.keyboard.type("1400");
  expect(await page.evaluate(() => globalThis.__saves)).toEqual([]);
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => globalThis.__saves)).toEqual([[1400, "s1"]]);
  // Redrawn before the first key, with a new figure (another GC ticked an objective): the field opens on the new
  // figure, selected, so typing replaces it; left untouched, nothing is saved.
  await page.locator("button.gc-value").click();
  await page.evaluate(() => globalThis.__draw(1450));
  await expect(field).toHaveValue("1450");
  await expect(field).toBeFocused();
  await page.keyboard.press("Escape");
  await page.locator("button.gc-value").click();
  await page.evaluate(() => globalThis.__draw(1450));
  await page.keyboard.type("900");
  await expect(field).toHaveValue("900");
  await page.keyboard.press("Escape");
  await page.locator("button.gc-value").click();
  await page.evaluate(() => globalThis.__draw(1450));
  await page.keyboard.press("Tab");
  await page.evaluate(() => globalThis.__draw());
  expect(await page.evaluate(() => globalThis.__saves)).toEqual([[1400, "s1"]]);
  // Left with Tab after typing: kept, and the write handed to the console's queue.
  await page.locator("button.gc-value").click();
  await page.keyboard.type("1350");
  await page.keyboard.press("Tab");
  await expect
    .poll(() => page.evaluate(() => globalThis.__saves))
    .toEqual([
      [1400, "s1"],
      [1350, "s1"]
    ]);
  await expect.poll(() => page.evaluate(() => globalThis.__queued)).toEqual(["saved", "saved"]);
  // Opened and left unchanged: the next drawing does not open it again. Esc ends it too.
  await page.evaluate(() => globalThis.__draw());
  await page.locator("button.gc-value").click();
  await page.keyboard.press("Tab");
  await page.evaluate(() => globalThis.__draw());
  await expect(field).toHaveCount(0);
  await page.locator("button.gc-value").click();
  await page.keyboard.type("9");
  await page.keyboard.press("Escape");
  await page.evaluate(() => globalThis.__draw());
  await expect(field).toHaveCount(0);
  // A save that fails reaches the queue as a failure, so an action waiting on it stops.
  await page.evaluate(() => (globalThis.__refuse = true));
  await page.locator("button.gc-value").click();
  await page.keyboard.type("1500");
  await page.locator("#other").click();
  await expect.poll(() => page.evaluate(() => globalThis.__queued)).toEqual(["saved", "saved", "failed"]);
});

test("File mission: open steps in warning colour with their buttons, the maps row and the hide tick", async ({
  page
}) => {
  const plan = filePlan(ended(), {
    journalId: "cold",
    team: [
      { id: "kestrel", name: "Kestrel", settled: true },
      { id: "gannet", name: "Gannet", settled: false },
      { id: "tinker", name: "Tinker", settled: false }
    ],
    maps: { offered: true, ticked: true, lines: ["Control's office moves to Shared maps: Paper Moon uses it."] },
    shown: [
      { id: "p1", name: "Briefing" },
      { id: "p2", name: "Harbor photograph" }
    ]
  });
  const dialog = await openDialog(page, fileDialogContent(plan), plan.ok);
  expect(await overflow(dialog)).toEqual([]);
  await expect(dialog.locator(".gc-wrapup-open")).toHaveCount(3);
  await expect(dialog.locator("[data-file-step]")).toHaveCount(2);
  await expect(dialog.locator('input[name="moveMaps"]')).toBeChecked();
  await expect(dialog.locator('input[name="hidePages"]')).not.toBeChecked();
  await shot(page, "file-dialog");
});
