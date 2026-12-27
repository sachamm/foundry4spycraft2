import { test, expect } from "@playwright/test";
import { uiModuleUrl } from "../lib/ui-test-module.mjs";

test("modifier pill strip renders aria-pressed buttons, 1-row +N more cap, tab order, live Changed, and mandatory GC approval", async ({
  page
}) => {
  await page.setContent(`<dialog open><form>
    <div class="spycraft2-roll-options">
      <div class="sc2-attack-quick">
        <label>Target <select name="targetActorUuid"><option value="guard">Guard</option></select></label>
      </div>
      <div class="sc2-modifier-pills-slot" data-sc2-pill-strip></div>
      <details class="sc2-attack-circumstances">
        <summary>Special circumstances</summary>
        <label><input type="checkbox" name="targetFlanked" checked /> Flanking</label>
        <label><input type="checkbox" name="blinded" checked /> Blinded</label>
      </details>
    </div>
    <footer class="form-footer"><button type="submit" data-action="ok">Roll</button></footer>
  </form></dialog>`);

  await page.evaluate(async url => {
    const { installModifierPillStrip } = await import(url);
    window.__approvalCalls = [];
    window.__strip = installModifierPillStrip(document.querySelector("dialog"), {
      isGM: false,
      maxVisible: 2,
      onRequestGCApproval: payload => window.__approvalCalls.push(payload),
      pills: [
        {
          id: "cover",
          field: "coverOverride",
          fieldValue: "none",
          inactiveValue: "none",
          label: "? Cover not measured",
          effect: "confirm before quick roll",
          source: "unknown",
          sourceLabel: "Wall",
          unknown: true,
          blocksOneClick: true,
          affectsTotal: true
        },
        {
          id: "blinded",
          field: "blinded",
          label: "Blinded",
          effect: "target +8 Defense",
          source: "sheet",
          sourceLabel: "Sheet condition",
          active: true,
          mandatory: true,
          affectsTotal: true
        },
        {
          id: "flanking",
          field: "targetFlanked",
          label: "Flanking",
          effect: "+2 attack",
          source: "map",
          sourceLabel: "Map",
          active: true,
          affectsTotal: false
        },
        {
          id: "extra1",
          label: "In combat",
          effect: "note",
          source: "map",
          sourceLabel: "Combat",
          active: true,
          affectsTotal: false
        }
      ]
    });
  }, uiModuleUrl("module/apps/modifier-pills.mjs"));

  // Real <button type="button" aria-pressed> with source + effect in accessible name.
  const coverBtn = page.locator('button[data-pill-id="cover"]');
  await expect(coverBtn).toHaveAttribute("type", "button");
  await expect(coverBtn).toHaveAttribute("aria-pressed", "mixed");
  await expect(coverBtn).toHaveAttribute("aria-label", /Cover not measured.*unknown/);

  // Unknown pill blocks one-click until confirmed, and writes coverOverride into FormData.
  expect(await page.evaluate(() => window.__strip.blocksOneClick())).toBe(true);
  await coverBtn.click();
  expect(await page.evaluate(() => window.__strip.blocksOneClick())).toBe(false);
  await expect(coverBtn).toHaveAttribute("aria-pressed", "true");
  expect(await page.locator("form").evaluate(form => new FormData(form).get("coverOverride"))).toBe("none");

  // 1-row cap hides overflow non-total pills behind +N more; expanding reveals them.
  const moreBtn = page.locator("button.sc2-pill-more");
  await expect(moreBtn).toBeVisible();
  await expect(moreBtn).toHaveAttribute("aria-expanded", "false");
  await moreBtn.click();
  await expect(moreBtn).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator('button[data-pill-id="extra1"]')).toBeVisible();

  // Player clicking mandatory pill triggers GC approval and does NOT untick it.
  const blindedBtn = page.locator('button[data-pill-id="blinded"]');
  await blindedBtn.click();
  await expect(blindedBtn).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => window.__approvalCalls.length)).toBe(1);
  await expect(page.locator(".sc2-pill-live")).toContainText("GC approval requested");

  // Non-mandatory pill toggles freely via keyboard, retains focus, and syncs checkbox; live source change marks Changed while preserving human edit.
  const flankBtn = page.locator('button[data-pill-id="flanking"]');
  await flankBtn.focus();
  await page.keyboard.press("Space");
  await expect(flankBtn).toHaveAttribute("aria-pressed", "false");
  await expect(flankBtn).toBeFocused();
  await expect(page.locator('input[name="targetFlanked"]')).not.toBeChecked();

  await page.evaluate(() => {
    window.__strip.updateLiveSources([
      {
        id: "flanking",
        field: "targetFlanked",
        label: "Flanking",
        effect: "+2 attack",
        source: "map",
        sourceLabel: "Map",
        active: false,
        affectsTotal: true
      }
    ]);
  });
  await expect(page.locator('button[data-pill-id="flanking"]')).toHaveAttribute("data-changed", "true");
  await expect(page.locator(".sc2-pill-live")).toContainText("Live modifiers changed");

  // Removed unknown cover measurement no longer blocks one-click (P2 #5).
  expect(await page.evaluate(() => window.__strip.blocksOneClick())).toBe(false);

  // Reset to measured restores human edits and clears Changed.
  await page.locator("button.sc2-pill-reset").click();
  await expect(page.locator('button[data-pill-id="flanking"]')).toHaveAttribute("aria-pressed", "false");

  // Tab order: primary fields -> pills -> special circumstances -> footer.
  const order = await page.evaluate(() => {
    const nodes = [
      document.querySelector('[name="targetActorUuid"]'),
      document.querySelector("button.sc2-modifier-pill"),
      document.querySelector(".sc2-attack-circumstances > summary"),
      document.querySelector('footer button[data-action="ok"]')
    ];
    return nodes.every(
      (n, i) => i === 0 || Boolean(nodes[i - 1].compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING)
    );
  });
  expect(order).toBe(true);
});
