import { test, expect } from "@playwright/test";
import { serveUiModules } from "../lib/ui-test-module.mjs";

// The boxes as the sheets draw them: a meter label that goes on after its box, a label with a "next" figure, a pair
// named by aria-label, a number that may be empty and a box drawn empty.
const sheet = `<form class="spycraft2">
  <label class="res sc2-meter vitality"><span class="sc2-caption">Vitality <i class="fa-solid" aria-hidden="true"></i></span>
    <input type="number" name="system.vitality.value" value="47" /> <span class="sc2-meter-max">/ 60</span>
    <progress max="60" value="47" aria-hidden="true"></progress></label>
  <label>XP <input type="number" name="system.xp" value="25000" /><span class="muted"> / 36000</span></label>
  <span role="group" aria-label="Wounds">Wounds
    <input name="system.wounds.value" type="number" value="12" aria-label="Current wounds" />
    / <input name="system.wounds.max" type="number" value="14" aria-label="Maximum wounds" /></span>
  <label>Starting Intelligence modifier <input type="number" name="system.startingIntelligenceModifier" value="2" /></label>
  <label>Reputation <input type="number" name="system.reputation" value="" /></label>
  <label>Codename <input type="text" name="system.codename" value="Vector" /></label>
  <button type="button">Elsewhere</button>
</form>`;

/** A sheet that saves on every change, with Foundry's reading of the form: an empty number box is `null`. */
async function open(page) {
  const moduleUrl = await serveUiModules(page);
  await page.setContent(sheet);
  await page.evaluate(async url => {
    class NumberField {
      constructor(nullable) {
        this.nullable = nullable;
      }
    }
    window.foundry = { data: { fields: { NumberField } } };
    window.warnings = [];
    window.ui = { notifications: { warn: message => window.warnings.push(message) } };
    const fields = {
      "system.vitality.value": new NumberField(false),
      "system.xp": new NumberField(false),
      "system.wounds.value": new NumberField(false),
      "system.wounds.max": new NumberField(false),
      "system.reputation": new NumberField(false),
      "system.startingIntelligenceModifier": new NumberField(true)
    };
    const { SaveFeedback } = await import(url);
    class Base {
      document = { getFieldForProperty: name => fields[name] };
      _prepareSubmitData(_event, _form, formData) {
        return formData.object;
      }
    }
    const app = new (SaveFeedback(Base))();
    const form = document.querySelector("form");
    window.saves = [];
    form.addEventListener("change", event => {
      const object = {};
      for (const field of form.querySelectorAll("input[name]"))
        object[field.name] = field.type !== "number" ? field.value : field.value === "" ? null : Number(field.value);
      window.saves.push(app._prepareSubmitData(event, form, { object }));
    });
  }, moduleUrl("module/sheets/save-feedback.mjs"));
}
const lastSave = page => page.evaluate(() => window.saves.at(-1));

test("an emptied number box is not saved: the stored number comes back and the reason is said", async ({ page }) => {
  await open(page);
  const vitality = page.locator('[name="system.vitality.value"]');
  await vitality.click();
  await vitality.press("ControlOrMeta+a");
  await vitality.press("Backspace");
  await page.getByRole("button", { name: "Elsewhere" }).click();
  await expect(vitality).toHaveValue("47");
  const saved = await lastSave(page);
  expect(saved).not.toHaveProperty(["system.vitality.value"]);
  expect(saved["system.xp"]).toBe(25000);
  const said = "Vitality can't be empty, so it stays at 47. Type a number to change it.";
  expect(await page.evaluate(() => window.warnings)).toEqual([said]);
  await expect(page.locator("#sc2-announcements")).toHaveText(said);
});

test("text that is not a number reads as empty and is not saved either", async ({ page }) => {
  await open(page);
  const xp = page.locator('[name="system.xp"]');
  await xp.click();
  await xp.press("ControlOrMeta+a");
  await page.keyboard.type("-");
  await xp.press("Tab");
  await expect(xp).toHaveValue("25000");
  expect(await lastSave(page)).not.toHaveProperty(["system.xp"]);
  expect(await page.evaluate(() => window.warnings)).toEqual([
    "XP can't be empty, so it stays at 25000. Type a number to change it."
  ]);
});

test("a box named by aria-label uses that name, and a typed number saves as before", async ({ page }) => {
  await open(page);
  const max = page.locator('[name="system.wounds.max"]');
  await max.fill("");
  await max.press("Tab");
  await expect(max).toHaveValue("14");
  expect(await page.evaluate(() => window.warnings)).toEqual([
    "Maximum wounds can't be empty, so it stays at 14. Type a number to change it."
  ]);
  const now = page.locator('[name="system.wounds.value"]');
  await now.fill("0");
  await now.press("Tab");
  expect((await lastSave(page))["system.wounds.value"]).toBe(0);
  expect(await page.evaluate(() => window.warnings.length)).toBe(1);
});

test("a number that may be empty, and a box drawn empty, are left to save as they did", async ({ page }) => {
  await open(page);
  const modifier = page.locator('[name="system.startingIntelligenceModifier"]');
  await modifier.fill("");
  await modifier.press("Tab");
  await expect(modifier).toHaveValue("");
  const saved = await lastSave(page);
  expect(saved["system.startingIntelligenceModifier"]).toBeNull();
  // Reputation was drawn empty: nobody emptied it, so every other save of the form must not warn about it.
  expect(saved["system.reputation"]).toBeNull();
  expect(await page.evaluate(() => window.warnings)).toEqual([]);
});

test("the reason stays beside the box, tied to it, until the box is edited again", async ({ page }) => {
  await open(page);
  const vitality = page.locator('[name="system.vitality.value"]');
  await vitality.fill("");
  await vitality.press("Tab");
  const said = "Vitality can't be empty, so it stays at 47. Type a number to change it.";
  const note = page.locator(".sc2-empty-number-note");
  await expect(note).toHaveText(said);
  await expect(note).toBeVisible();
  await expect(vitality).toHaveAttribute("aria-invalid", "true");
  await expect(vitality).toHaveAccessibleDescription(said);
  // Emptied twice: still one line.
  await vitality.fill("");
  await vitality.press("Tab");
  await expect(note).toHaveCount(1);
  await vitality.fill("40");
  await expect(note).toHaveCount(0);
  await expect(vitality).not.toHaveAttribute("aria-invalid");
  await expect(vitality).not.toHaveAttribute("aria-describedby");
});
