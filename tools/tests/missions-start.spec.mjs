/**
 * The Start mission dialog in a browser (docs/design/gc-console.md, 6.5 and 5.1's Start exception): the real
 * preview rules, markup and stylesheets at their worst case, inside a dialog shaped as Foundry's DialogV2 builds
 * one and wired by the console's own dialog rule.
 */
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "../lib/hbs-harness.mjs";
import { systemCss } from "../lib/system-css.mjs";
import { defaultMissionRecord, defaultStoryScene } from "../../module/apps/gc/missions/record.mjs";
import { startPlan } from "../../module/apps/gc/missions/plans/start.mjs";
import { startDialogHtml, startDialogModel } from "../../module/apps/gc/missions/console/start/start-view.mjs";

const ORIGIN = "http://sc2.test";
const d = (year, month = null, day = null) => ({ year, month, day, hour: null });
const injury = (id, name, care) => ({ id, name, dice: { formula: "1d4", fixed: null }, care });
const agent = (id, name, extra = {}) => ({
  id,
  name,
  level: 3,
  targeted: true,
  liquidationMissions: 1,
  downtimeFrom: d(1962, 3, 20),
  injuries: [],
  ...extra
});

/** Every row, three Check lines, three readiness notes, three targeted agents and three injuries (plan 6.5). */
function worstCase() {
  return startDialogModel(startPlan(...worstCaseInputs()));
}

/** The record and world of the worst case, for a test that redraws the dialog from them. */
function worstCaseInputs() {
  const record = {
    ...defaultMissionRecord(),
    name: "Paper Moon",
    code: "PM",
    caliber: 2,
    seasonId: "vienna",
    date: d(1960, 10, 1),
    threatOverride: 9,
    team: ["kestrel", "gannet", "tinker"],
    storyScenes: { a: { ...defaultStoryScene("dramatic"), sort: 1, title: "Control's briefing", maps: ["m1"] } }
  };
  return [
    record,
    {
      journalId: "pm",
      name: "Paper Moon",
      seasons: {
        s1: { name: "Season 1", qualities: [], sort: 1 },
        vienna: { name: "Vienna 1962-63", qualities: ["historical"], historicalYear: "dates", sort: 2 }
      },
      campaign: { seasonId: "s1", qualities: [] },
      clock: d(1962, 3, 15),
      missions: [
        { id: "sl", name: "Salt Line", state: "planned", order: 1 },
        { id: "pm", name: "Paper Moon", state: "planned", order: 2 }
      ],
      agents: [
        agent("kestrel", "Kestrel", { injuries: [injury("i1", "broken limb", { healingTotal: 8, missions: 6 })] }),
        agent("gannet", "Gannet", { injuries: [injury("i2", "concussion", {})] }),
        agent("tinker", "Tinker", {
          downtimeFrom: d(1963, 1, 1),
          injuries: [injury("i3", "internal rupture", { healingTotal: 9, missions: 2 })]
        })
      ],
      session: { running: true },
      gcDice: { current: true, value: 7, caliber: 3 },
      maps: { m1: "Control's office" },
      timers: 2,
      owed: ["Cold Lantern", "Glass Wake", "Red Ledger", "Night Ferry"].map((name, index) => ({
        id: `f${index}`,
        name,
        agents: [
          { id: "gannet", name: "Gannet" },
          { id: "tinker", name: "Tinker" }
        ]
      })),
      choices: { behind: "back" }
    }
  ];
}

async function openStart(page, { settle = true } = {}) {
  const model = worstCase();
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.route(`${ORIGIN}/**`, route => {
    const path = new URL(route.request().url()).pathname.slice(1);
    if (path === "") return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>start</title>" });
    return route.fulfill({ contentType: "text/javascript", body: readFileSync(join(ROOT, path), "utf8") });
  });
  await page.goto(`${ORIGIN}/`);
  await page.setContent(`<style>*{box-sizing:border-box}body{margin:0}${systemCss()}</style>
    <div class="application spycraft2 sc2-dialog gc-start-dialog" style="position:fixed;top:8px;left:400px;width:560px;display:flex;flex-direction:column;height:auto">
      <header class="window-header">${model.title}</header><div class="window-content"><form>
        <div class="dialog-content"><div data-start-body>${startDialogHtml(model, { settle })}</div></div>
        <footer class="form-footer"><button type="submit" data-action="cancel">Cancel</button><button type="submit" data-action="ok">${model.footer.confirm}</button></footer>
      </form></div></div>`);
  await page.evaluate(
    async ({ origin, hint }) => {
      globalThis.foundry = { applications: { api: { DialogV2: {} } } };
      const { wireConsoleDialog } = await import(`${origin}/module/apps/gc/missions/console/dialog.mjs`);
      const dialog = document.querySelector(".application");
      globalThis.__submits = [];
      dialog.querySelector("form").addEventListener("submit", event => {
        event.preventDefault();
        globalThis.__submits.push(event.submitter?.dataset.action ?? "none");
      });
      wireConsoleDialog(dialog, { hint });
    },
    { origin: ORIGIN, hint: model.footer.hint }
  );
  return model;
}

test("Start at its worst case: the preview scrolls, the warning and the buttons stay in view", async ({ page }) => {
  const model = await openStart(page);
  const dialog = page.locator(".gc-console-dialog");
  expect((await dialog.boundingBox()).height).toBeLessThanOrEqual(768 - 16);
  expect((await dialog.boundingBox()).width).toBe(560);
  await expect(dialog.locator('[data-action="ok"]')).toBeInViewport();
  await expect(dialog.locator('[data-action="ok"]')).toHaveText("Start Paper Moon");
  await expect(dialog.locator(".gc-start-footer")).toBeInViewport();
  // The identity comes first, then the warnings, then the notes.
  const order = await dialog
    .locator(".gc-start > *")
    .evaluateAll(nodes =>
      nodes.map(node => node.className.split(" ").find(name => name.startsWith("gc-start-")) ?? "")
    );
  expect(order.slice(0, 4)).toEqual(["gc-start-identity", "gc-start-check", "gc-start-check", "gc-start-check"]);
  expect(model.warnings.length).toBe(2);
  await expect(dialog.locator(".gc-start-warning")).toHaveCount(2);
  await expect(dialog.locator(".gc-start-owed button[data-start='settle']")).toHaveCount(6);
  await expect(dialog.getByText("+1 more in Campaign")).toBeVisible();
  // No line of the preview is cut off sideways.
  expect(await dialog.locator(".dialog-content").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  if (process.env.SHOT_DIR) await page.screenshot({ path: join(process.env.SHOT_DIR, "start-worst-case.png") });
});

test("Start's focus starts on the first owed Settle…, else on the identity region, never on the Start button", async ({
  page
}) => {
  await openStart(page);
  const first = page.locator("[data-sc2-first]");
  await expect(first).toHaveCount(1);
  await expect(first).toHaveAttribute("data-start", "settle");
  await expect(first).toHaveAccessibleName("Settle Gannet late for Cold Lantern");
  await openStart(page, { settle: false });
  await expect(page.locator("[data-sc2-first]")).toHaveCount(1);
  await expect(page.locator("[data-sc2-first]")).toHaveClass(/gc-start-identity/);
  await expect(page.locator(".gc-start-identity")).toHaveAttribute("tabindex", "0");
});

test("Start's confirm is deliberate: Enter on a tick, a radio or the region only says how to start", async ({
  page
}) => {
  const model = await openStart(page);
  const dialog = page.locator(".gc-console-dialog"),
    status = dialog.locator(".gc-dialog-status");
  for (const control of ['input[name="season"]', 'input[name="behind"][value="back"]', ".gc-start-identity"]) {
    await dialog.locator(control).focus();
    await page.keyboard.press("Enter");
    await expect(status).toHaveText(model.footer.hint);
    await status.evaluate(el => (el.textContent = ""));
  }
  expect(await page.evaluate(() => globalThis.__submits)).toEqual([]);
  await dialog.locator('input[name="season"]').focus();
  await page.keyboard.press("Space");
  await expect(dialog.locator('input[name="season"]')).not.toBeChecked();
  await page.keyboard.press("Control+Enter");
  expect(await page.evaluate(() => globalThis.__submits)).toEqual(["ok"]);
});

test("each Start effect has its own tick and the GC dice figure is a value button; a typed figure keeps its Enter", async ({
  page
}) => {
  await openStart(page);
  const dialog = page.locator(".gc-console-dialog");
  // Liquidation for three agents, healing for three, the session's dice and the GC's dice.
  await expect(dialog.locator('.gc-start-will input[name^="do."]')).toHaveCount(8);
  await expect(dialog.locator('.gc-start-will input[name^="do."]:not(:checked)')).toHaveCount(0);
  const value = dialog.locator('.gc-value[data-name="gcDice"]');
  await expect(value).toHaveText("5");
  await expect(value).toHaveAttribute("data-tooltip", "By the rules: 5");
  // A field that takes its own Enter (the value button's number field) is not held back by the deliberate rule.
  await value.evaluate(button => {
    const field = document.createElement("input");
    Object.assign(field, { type: "number", value: "9" });
    field.dataset.sc2EnterOwn = "true";
    // As the Start dialog's field does: it takes the Enter, so the form is never submitted by it.
    field.addEventListener("keydown", event => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      globalThis.__own = field.value;
    });
    button.replaceWith(field);
    field.focus();
  });
  await page.keyboard.press("Enter");
  expect(await page.evaluate(() => globalThis.__own)).toBe("9");
  await expect(dialog.locator(".gc-dialog-status")).toHaveCount(0);
  expect(await page.evaluate(() => globalThis.__submits)).toEqual([]);
  expect(await dialog.locator(".dialog-content").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("the GC dice figure is the shared value button: typed over, it is in the form and confirmed; Clear gives the rule back", async ({
  page
}) => {
  await openStart(page);
  const inputs = worstCaseInputs();
  await page.evaluate(
    async ({ origin, record, world }) => {
      const { wireValueButtons } = await import(`${origin}/module/apps/gc/missions/console/value-button.mjs`);
      const { valueFieldChanged } = await import(`${origin}/module/apps/gc/missions/console/start/value-change.mjs`);
      const { startPlan } = await import(`${origin}/module/apps/gc/missions/plans/start.mjs`);
      const { startChoices, startDialogHtml, startDialogModel } = await import(
        `${origin}/module/apps/gc/missions/console/start/start-view.mjs`
      );
      const form = document.querySelector("form"),
        body = document.querySelector("[data-start-body]");
      form.addEventListener("submit", () => (globalThis.__gcDice = new FormData(form).get("gcDice")));
      wireValueButtons(body);
      // The dialog's change step as openStartMission runs it: tick, then the whole body drawn again from the choices
      // (as Start's redraw replaces it), then focus on the figure.
      const values = () => {
        const out = {};
        for (const field of form.querySelectorAll("[name]"))
          out[field.name] =
            field.type === "checkbox"
              ? field.checked
              : field.type === "radio"
                ? field.checked
                  ? field.value
                  : out[field.name]
                : field.value;
        return out;
      };
      body.addEventListener("change", event => {
        const figure = valueFieldChanged(body, event.target);
        if (!figure) return;
        const choices = startChoices(values());
        body.innerHTML = startDialogHtml(startDialogModel(startPlan(record, { ...world, choices })), { settle: true });
        globalThis.__redraws = (globalThis.__redraws ?? 0) + 1;
        body.querySelector(figure)?.focus();
      });
    },
    { origin: ORIGIN, record: inputs[0], world: inputs[1] }
  );
  const dialog = page.locator(".gc-console-dialog");
  const value = dialog.locator('button.gc-value[data-name="gcDice"]');
  const tick = dialog.locator('input[name="do.gcDice"]');
  // The line holding the figure is not a label: a click on the figure or around it never toggles the tick.
  await expect(dialog.locator('label:has([data-value-for="gcDice"])')).toHaveCount(0);
  await expect(tick).toHaveAttribute("aria-label", /GC dice/);
  // Unticked, then a figure typed: the GC wants it applied, so the tick comes back.
  await tick.uncheck();
  await value.click();
  await page.keyboard.type("9");
  await page.keyboard.press("Enter");
  await expect(dialog.locator('input[type="hidden"][name="gcDice"]')).toHaveValue("9");
  await expect(value).toHaveText("9");
  await expect(dialog.locator('[data-value-for="gcDice"] .gc-value-set')).toBeVisible();
  await expect(tick).toBeChecked();
  await expect(value).toBeFocused();
  expect(await page.evaluate(() => globalThis.__redraws)).toBe(1);
  await dialog.locator('[data-value-for="gcDice"] .gc-value-set').click();
  await expect(tick).toBeChecked();
  // Two clicks to set the figure (the figure, then Enter; 19.3), and the typed Enter never started the mission.
  expect(await page.evaluate(() => globalThis.__submits)).toEqual([]);
  await dialog.locator('[data-value-for="gcDice"] button.gc-value-clear').click();
  await expect(dialog.locator('input[type="hidden"][name="gcDice"]')).toHaveValue("");
  await expect(value).toHaveText("5");
  await expect(tick).toBeChecked();
  await value.click();
  await page.keyboard.type("11");
  await page.keyboard.press("Control+Enter");
  await expect.poll(() => page.evaluate(() => globalThis.__submits)).toEqual(["ok"]);
  expect(await page.evaluate(() => globalThis.__gcDice)).toBe("11");
});
