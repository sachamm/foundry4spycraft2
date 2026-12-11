import { test, expect } from "@playwright/test";
import { uiModuleUrl } from "../lib/ui-test-module.mjs";

const requestDialog = `<dialog open class="spycraft2 sc2-dialog"><form><div class="spycraft2-roll-options">
  <label>Check <select name="kind"><option value="request">Request</option><option value="common">Common Item</option></select></label>
  <label>Exact item or option <input name="name" required /></label>
  <label><input type="checkbox" name="notIntel" data-sc2-required /> We are in the field, after the Intel Phase</label>
  <label><input type="checkbox" name="rapidCommunication" data-sc2-required="kind=request" /> Rapid communication is available</label>
  <label><input type="checkbox" name="homeTurf" /> Within my home turf</label>
  </div><footer class="form-footer"><button type="button" data-action="ok">Roll</button></footer></form></dialog>`;

test("conditional text requirements follow choices, retain entries and start focus on the missing field", async ({
  page
}) => {
  await page.setContent(`<button id="outside">Outside</button><dialog open class="sc2-dialog"><form>
    <label><input type="checkbox" name="weaponWork" checked>Weapon work</label>
    <details><summary>Target</summary><label>Model <input name="model" data-sc2-required-when="weaponWork=on"></label></details>
    <footer class="form-footer"><button data-action="ok" autofocus>Roll</button><button type="button" data-action="cancel">Cancel</button></footer>
    </form></dialog>`);
  await page.evaluate(async url => {
    const { themeSystemDialog } = await import(url);
    window.tooltipDismissed = 0;
    window.game = { tooltip: { deactivate: () => window.tooltipDismissed++ } };
    themeSystemDialog({ element: document.querySelector("dialog") });
  }, uiModuleUrl("module/apps/dialog-theme.mjs"));
  const field = page.locator('[name="model"]');
  await expect(field).toBeFocused();
  await expect(field).toHaveJSProperty("required", true);
  await expect(page.getByText("Model (required)", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.tooltipDismissed)).toBe(1);
  await field.fill("Carbine");
  await page.locator('[name="weaponWork"]').uncheck();
  await expect(field).toHaveJSProperty("required", false);
  await expect(field).toHaveValue("Carbine");
  await expect(page.locator(".sc2-required-tag")).toBeHidden();
  await page.locator('[name="weaponWork"]').check();
  await expect(field).toHaveJSProperty("required", true);
});

test("revealing a conditional required field adds its named caption and validation", async ({ page }) => {
  await page.setContent(`<dialog open class="sc2-dialog"><form>
    <label>Delivery <select name="route"><option value="contact">Contact</option><option value="inhalation">Inhalation</option></select></label>
    <div data-when="route=inhalation"><label>Distance <input name="distance" type="number" min="0" max="100" required></label></div>
    <footer><button type="button" data-action="ok">Expose character</button></footer></form></dialog>`);
  await page.evaluate(
    async ([kit, hold]) => {
      const { wireConditionalFields } = await import(kit);
      const { holdUntilValid } = await import(hold);
      const root = document.querySelector("dialog");
      wireConditionalFields(root);
      holdUntilValid(root);
    },
    [uiModuleUrl("module/apps/dialog-kit.mjs"), uiModuleUrl("module/apps/hold-until-valid.mjs")]
  );
  const distance = page.locator('[name="distance"]');
  await expect(distance).toBeHidden();
  await page.getByRole("combobox").selectOption("inhalation");
  await expect(page.getByText("Distance (required)", { exact: true })).toBeVisible();
  await page.getByRole("button").click();
  await expect(page.getByRole("alert")).toHaveText("Fill in Distance: it is required.");
});

test("Tab and Shift+Tab stay in a Yes/No dialog", async ({ page }) => {
  await page.setContent(
    `<button>Outside</button><dialog open><form><footer><button autofocus>Yes</button><button>No</button></footer></form></dialog><button>Behind</button>`
  );
  await page.evaluate(async url => {
    const { focusWithinDialog } = await import(url);
    focusWithinDialog(document.querySelector("dialog"));
  }, uiModuleUrl("module/apps/dialog-theme.mjs"));
  const yes = page.getByRole("button", { name: "Yes", exact: true }),
    no = page.getByRole("button", { name: "No", exact: true });
  await expect(yes).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(no).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(yes).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(no).toBeFocused();
});

test("required boxes open ticked and say so; a required field is tagged and outlined", async ({ page }) => {
  await page.setContent(requestDialog);
  await page.evaluate(async url => {
    const { markRequiredFields } = await import(url);
    markRequiredFields(document.querySelector("dialog"));
  }, uiModuleUrl("module/apps/required-fields.mjs"));
  await expect(page.locator('[name="notIntel"]')).toBeChecked();
  await expect(page.locator('[name="rapidCommunication"]')).toBeChecked();
  await expect(page.locator('[name="homeTurf"]')).not.toBeChecked();
  await expect(page.getByText("We are in the field, after the Intel Phase (required)")).toBeVisible();
  await expect(page.locator(".sc2-field-caption")).toHaveText("Exact item or option (required)");
  await expect(page.locator('label:has([name="name"])')).toHaveClass(/sc2-required/);
  // A requirement that belongs to the Request option is dropped for a Common Item check.
  await expect(page.locator('[name="rapidCommunication"]')).toHaveJSProperty("required", true);
  await page.locator('[name="kind"]').selectOption("common");
  await expect(page.locator('[name="rapidCommunication"]')).toHaveJSProperty("required", false);
  await expect(page.locator('label:has([name="rapidCommunication"]) .sc2-required-tag')).toBeHidden();
});

test("a dialog missing a required entry stays open with the reason", async ({ page }) => {
  await page.setContent(requestDialog);
  await page.evaluate(
    async ([fields, hold]) => {
      const { markRequiredFields } = await import(fields);
      const { holdUntilValid } = await import(hold);
      const dialog = document.querySelector("dialog");
      markRequiredFields(dialog);
      holdUntilValid(dialog);
      window.pressed = 0;
      dialog.querySelector('[data-action="ok"]').addEventListener("click", () => window.pressed++);
    },
    [uiModuleUrl("module/apps/required-fields.mjs"), uiModuleUrl("module/apps/hold-until-valid.mjs")]
  );
  await page.locator('[name="name"]').fill("Lockpicks");
  await page.locator('[name="rapidCommunication"]').uncheck();
  await page.getByRole("button", { name: "Roll" }).click();
  await expect(page.getByRole("alert")).toHaveText("Required: Rapid communication is available");
  expect(await page.evaluate(() => window.pressed)).toBe(0);
  await page.locator('[name="rapidCommunication"]').check();
  await page.locator('[name="name"]').fill("");
  await page.getByRole("button", { name: "Roll" }).click();
  await expect(page.getByRole("alert")).toHaveText("Fill in Exact item or option: it is required.");
  await page.locator('[name="name"]').fill("Lockpicks");
  await page.getByRole("button", { name: "Roll" }).click();
  await expect.poll(() => page.evaluate(() => window.pressed)).toBe(1);
});

test("Back bypasses field and custom checks while the commit button still validates", async ({ page }) => {
  await page.setContent(`<dialog open><form><label>Starting Lead <input name="lead" required></label>
    <footer><button type="button" data-action="ok">Start</button><button type="submit" data-action="back" formnovalidate>Back</button></footer></form></dialog>`);
  await page.evaluate(async url => {
    const { holdUntilValid } = await import(url);
    const root = document.querySelector("dialog");
    window.backCount = 0;
    window.commitCount = 0;
    window.checkCount = 0;
    holdUntilValid(root, () => {
      window.checkCount++;
      return "Choose a valid Lead.";
    });
    root.querySelector('[data-action="ok"]').addEventListener("click", () => window.commitCount++);
    root.querySelector("form").addEventListener("submit", event => {
      event.preventDefault();
      window.backCount++;
    });
  }, uiModuleUrl("module/apps/hold-until-valid.mjs"));
  await page.getByRole("button", { name: "Start", exact: true }).click();
  expect(await page.evaluate(() => window.commitCount)).toBe(0);
  await page.getByRole("button", { name: "Back", exact: true }).click();
  expect(await page.evaluate(() => [window.backCount, window.checkCount])).toEqual([1, 0]);
  await page.getByLabel("Starting Lead").fill("3");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("Choose a valid Lead.");
  expect(await page.evaluate(() => window.commitCount)).toBe(0);
});

test("a dialog that asks for something gains a Cancel that closes it as the cross does", async ({ page }) => {
  await page.setContent(`<div id="asks"><form><label>Note <input name="note" /></label>
    <footer class="form-footer"><button type="submit" data-action="ok" class="default">Save</button></footer></form></div>
    <div id="tells"><form><p>Done.</p><footer class="form-footer"><button data-action="ok">OK</button></footer></form></div>
    <div id="choices"><form><footer class="form-footer"><button data-action="yes">Yes</button><button data-action="no">No</button></footer></form></div>`);
  const added = await page.evaluate(async url => {
    const { addCancelButton } = await import(url);
    window.closedIds = [];
    return ["asks", "tells", "choices"].map(id =>
      addCancelButton({ element: document.getElementById(id), close: () => window.closedIds.push(id) })
    );
  }, uiModuleUrl("module/apps/dialog-theme.mjs"));
  expect(added).toEqual([true, false, false]);
  const cancel = page.locator("#asks").getByRole("button", { name: "Cancel" });
  await expect(cancel).not.toHaveClass(/default/);
  await cancel.click();
  expect(await page.evaluate(() => window.closedIds)).toEqual(["asks"]);
});

test("a refused press puts the keyboard on the field the check names, marked invalid (XG9-01)", async ({ page }) => {
  await page.setContent(requestDialog);
  await page.evaluate(async hold => {
    const { holdUntilValid } = await import(hold);
    const dialog = document.querySelector("dialog");
    holdUntilValid(dialog, values =>
      values.homeTurf ? null : { reason: "Tick the box to confirm the saves were reviewed.", field: "homeTurf" }
    );
  }, uiModuleUrl("module/apps/hold-until-valid.mjs"));
  await page.locator('[name="name"]').fill("Lockpicks");
  await page.locator('[name="name"]').focus();
  await page.getByRole("button", { name: "Roll" }).click();
  await expect(page.getByRole("alert")).toHaveText("Tick the box to confirm the saves were reviewed.");
  await expect(page.locator('[name="homeTurf"]')).toBeFocused();
  await expect(page.locator('[name="homeTurf"]')).toHaveAttribute("aria-invalid", "true");
});
