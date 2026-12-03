import { test, expect } from "@playwright/test";
import { createEnvironment } from "../lib/hbs-harness.mjs";

test("an approved item header keeps the single root required by native v14 rendering", async ({ page }) => {
  const hbs = createEnvironment();
  const render = context => hbs.render("systems/spycraft2/templates/item/item-header.hbs", context);
  const context = {
    item: { name: "QA possession", type: "gear", img: "icons/svg/item-bag.svg" },
    system: {},
    approvalHistory: [{ field: "Possession", text: "Approved by its owner" }]
  };
  for (const approvalHistory of [[], context.approvalHistory]) {
    await page.setContent(`<main>${render({ ...context, approvalHistory })}</main>`);
    await expect(page.locator("main > *")).toHaveCount(1);
    await expect(page.locator(".sheet-top details")).toHaveCount(approvalHistory.length ? 1 : 0);
  }
});
