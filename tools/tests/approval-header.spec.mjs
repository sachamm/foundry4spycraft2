import { test, expect } from "@playwright/test";
import { createEnvironment } from "../lib/hbs-harness.mjs";
import { possessionAllowanceContent } from "../../module/apps/gear-approval.mjs";
import { systemCss } from "../lib/system-css.mjs";

test("a waiting Possession request stays disabled with its reason and the allowance fits at 440px", async ({
  page
}) => {
  const html = createEnvironment().render("systems/spycraft2/templates/actor/agent-gear.hbs", {
    editMode: true,
    system: {},
    pendingPossessions: 1,
    possessionApprovalWaiting: true,
    possessionApprovalLabel: "Approval requested",
    possessionApprovalStatus: "Waiting for the GC's approval."
  });
  await page.setContent(`<style>${systemCss()}</style><div class="spycraft2 sheet agent">${html}</div>`);
  await expect(page.getByRole("button", { name: "Approval requested" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Approval requested" })).toHaveAccessibleDescription(
    "Waiting for the GC's approval."
  );
  const content = possessionAllowanceContent({
    system: {
      wealth: {
        possessions: {
          budget: {
            available: { 1: 2, 2: 1 },
            remaining: { 1: 0, 2: 1 },
            unfunded: 1
          }
        }
      }
    }
  });
  await page.setContent(
    `<style>${systemCss()}</style><div class="spycraft2 sc2-dialog" style="width:440px"><div class="spycraft2-roll-options">${content}</div></div>`
  );
  await expect(page.getByRole("columnheader", { name: "Picks left" })).toBeVisible();
  expect(await page.locator(".sc2-dialog").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});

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
