import { test, expect } from "@playwright/test";
import { uiModuleUrl } from "../lib/ui-test-module.mjs";
import { systemCss } from "../lib/system-css.mjs";

const choices = [
  {
    id: "safe",
    name: "Follow",
    modifier: 0,
    skill: "Drive",
    duration: "1 round",
    advantages: ["Lead"],
    available: true,
    reasons: [],
    confirm: ""
  },
  {
    id: "risky",
    name: "Break away",
    modifier: -2,
    skill: "Drive",
    duration: "1 round",
    advantages: ["Lead", "*"],
    available: true,
    reasons: [],
    confirm: "The vehicle will crash at round end"
  },
  {
    id: "closed",
    name: "Long approach",
    modifier: -4,
    skill: "Drive",
    duration: "1 round",
    advantages: ["Lead"],
    available: false,
    reasons: ["Lead 6+"],
    confirm: ""
  }
];

async function mount(page, rows = choices) {
  await page.setContent(
    `<style>${systemCss()}</style><main class="spycraft2-roll-options" style="width:520px"></main>`
  );
  await page.evaluate(
    async ({ url, rows }) => {
      const { strategyChoiceContent, installStrategyChoice, validateStrategyChoice } = await import(url);
      const root = document.querySelector("main");
      root.innerHTML = `<form>${strategyChoiceContent(rows)}<button type="button" data-action="ok">Lock in this Strategy</button></form>`;
      window.validateStrategy = values => validateStrategyChoice(rows, values);
      installStrategyChoice(root, rows);
    },
    { url: uiModuleUrl("module/apps/conflict-choice.mjs"), rows }
  );
}

test("Strategy options stay short while requirements and consequences gate the named commit", async ({ page }) => {
  await mount(page);
  const select = page.getByRole("combobox", { name: "Strategy" });
  expect(await select.locator("option").allTextContents()).toEqual(["Follow", "Break away", "Long approach"]);
  await expect(page.locator("[data-strategy-modifier]")).toHaveText("+0");
  await expect(page.getByRole("button", { name: "Lock in Follow" })).toBeEnabled();
  await select.selectOption("risky");
  await expect(page.locator("[data-strategy-modifier]")).toHaveText("−2");
  await expect(page.locator("[data-strategy-advantages]")).toHaveText("Lead, Any except Victory");
  const confirm = page.getByRole("checkbox", { name: /vehicle will crash/ });
  await expect(confirm).toBeVisible();
  await expect(confirm).not.toBeChecked();
  await expect(page.getByRole("button", { name: "Lock in Break away" })).toBeDisabled();
  await confirm.check();
  await expect(page.getByRole("button", { name: "Lock in Break away" })).toBeEnabled();
  await select.selectOption("safe");
  await expect(page.getByRole("button", { name: "Lock in Follow" })).toBeEnabled();
  await expect(page.locator('[name="confirmOther"]')).not.toBeChecked();
  await expect(page.locator('[name="confirmOther"]')).toBeHidden();
  await expect(page.locator('[name="confirmOther"]')).toBeDisabled();
  expect(await page.evaluate(() => window.validateStrategy({ strategy: "risky", confirmOther: "false" }))).toContain(
    "Confirm the selected Strategy's requirement"
  );
});

test("unavailable Strategies explain their requirements and cannot be committed by a stale value", async ({ page }) => {
  await mount(page);
  await expect(page.locator('option[value="closed"]')).toBeDisabled();
  await page.getByText("1 unavailable Strategy", { exact: true }).click();
  await expect(page.getByText("Lead 6+", { exact: false })).toBeVisible();
  const reason = await page.evaluate(() => window.validateStrategy({ strategy: "closed", confirmOther: true }));
  expect(reason).toContain("Choose an available Strategy");
});

test("a conflict with no available Strategy keeps commitment disabled with a reason", async ({ page }) => {
  await mount(
    page,
    choices.filter(row => !row.available)
  );
  await expect(page.getByRole("button", { name: "Lock in this Strategy" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Lock in this Strategy" })).toHaveAttribute(
    "aria-description",
    /Choose an available Strategy/
  );
});
