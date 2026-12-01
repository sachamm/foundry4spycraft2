import { test, expect } from "@playwright/test";
import { uiModuleUrl } from "../lib/ui-test-module.mjs";

const requestDialog = `<dialog open class="spycraft2 sc2-dialog"><form><div class="spycraft2-roll-options">
  <label>Check <select name="kind"><option value="request">Request</option><option value="common">Common Item</option></select></label>
  <label>Exact item or option <input name="name" required /></label>
  <label><input type="checkbox" name="notIntel" data-sc2-required /> We are in the field, after the Intel Phase</label>
  <label><input type="checkbox" name="rapidCommunication" data-sc2-required="kind=request" /> Rapid communication is available</label>
  <label><input type="checkbox" name="homeTurf" /> Within my home turf</label>
  </div><footer class="form-footer"><button type="button" data-action="ok">Roll</button></footer></form></dialog>`;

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
