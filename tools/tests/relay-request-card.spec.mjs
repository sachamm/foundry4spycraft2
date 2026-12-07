import { test, expect } from "@playwright/test";
import { relayAnswerContent } from "../../module/apps/relay-request-card.mjs";

test("a resolved approval card shows its outcome and keeps the old question behind keyboard-accessible history", async ({
  page
}) => {
  await page.setContent(relayAnswerContent("<p>Player applies 12 damage. Allow it?</p>", "Allowed and applied."));
  await expect(page.getByRole("status")).toHaveText("Allowed and applied.");
  await expect(page.getByText("Player applies 12 damage. Allow it?")).toBeHidden();
  const history = page.getByText("Request details", { exact: true });
  await history.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Player applies 12 damage. Allow it?")).toBeVisible();
  await page.setContent(relayAnswerContent("<p>Allow it?</p>", ["Applied to First.", "Second needs <review>."]));
  await expect(page.getByRole("status").getByRole("listitem")).toHaveText([
    "Applied to First.",
    "Second needs <review>."
  ]);
  await expect(page.locator("review")).toHaveCount(0);
});
