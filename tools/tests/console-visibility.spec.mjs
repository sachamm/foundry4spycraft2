import { test, expect } from "@playwright/test";
import { createEnvironment } from "../lib/hbs-harness.mjs";
import { systemCss } from "../lib/system-css.mjs";
import { uiModuleUrl } from "../lib/ui-test-module.mjs";

const context = {
  sections: { combat: { open: true } },
  combat: {
    started: true,
    round: 1,
    acting: {
      id: "hero",
      name: "Agent",
      health: "Vitality 10",
      halfActions: "0 half actions left",
      spentOut: "No half actions left this turn.",
      delayOut: "This character already acted.",
      readyOut: "Ready needs a full action.",
      weapons: [{ id: "pistol", name: "Pistol" }]
    },
    combatants: Array.from({ length: 60 }, (_, index) => ({
      id: `npc-${index}`,
      name: `Guard ${index + 1}`,
      count: 20 - index
    })),
    readied: [
      {
        id: "ready",
        label: "Readied action triggered: Agent",
        trigger: "The door opens",
        hint: "Take its held half action."
      }
    ]
  },
  dice: { current: true, value: 5 },
  tips: {},
  shortcuts: {}
};
const content = createEnvironment().render("systems/spycraft2/templates/apps/gc-console-combat.hbs", context, {
  root: context
});

for (const height of [600, 696])
  test(`Console has one scrolling body and keeps Next turn visible at ${height}px`, async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.setContent(
      `<style>*{box-sizing:border-box}.application{position:absolute;top:8px;left:578px;width:480px;height:${height}px;display:flex;flex-direction:column;overflow:hidden}.window-header{flex:0 0 30px}.window-content{flex:1;min-height:0;overflow:auto}${systemCss()}</style><div class="application spycraft2 gc-console sidebar-popout"><header class="window-header">Console</header><div class="window-content"><section class="spycraft2 gc-console-body">${content}</section></div></div>`
    );
    await page.evaluate(async url => {
      const { pinConsoleTurnBar } = await import(url);
      pinConsoleTurnBar(document.querySelector(".application"));
      const later = document.createElement("section");
      later.style.height = "1000px";
      later.textContent = "Other Console tools";
      document.querySelector(".gc-console-body").append(later);
    }, uiModuleUrl("module/apps/gc/console-view.mjs"));
    const body = page.locator(".gc-console-body"),
      next = page.locator('[data-action="nextTurn"]');
    await expect(next).toBeInViewport();
    await body.evaluate(el => (el.scrollTop = el.scrollHeight));
    await expect(next).toBeInViewport();
    const sizes = await page
      .locator(".window-content")
      .evaluate(el => ({ scroll: el.scrollHeight, height: el.clientHeight, top: el.scrollTop }));
    expect(sizes.scroll).toBeLessThanOrEqual(sizes.height + 1);
    expect(sizes.top).toBe(0);
    await expect(page.getByText("The door opens", { exact: true })).toBeVisible();
  });

test("unavailable Console actions are focusable, explain their reason and cannot run", async ({ page }) => {
  await page.setContent(
    `<section><p class="controls"><button data-action="delay" disabled data-tooltip="This character already acted.">Delay</button><button data-action="ready" disabled data-tooltip="This character already acted.">Ready</button></p></section>`
  );
  await page.evaluate(async url => {
    const { explainUnavailableControls } = await import(url),
      root = document.querySelector("section");
    window.pressed = 0;
    window.reasons = [];
    explainUnavailableControls(root, reason => window.reasons.push(reason));
    explainUnavailableControls(root, reason => window.reasons.push(reason));
    root.addEventListener("click", () => window.pressed++);
  }, uiModuleUrl("module/apps/gc/console-view.mjs"));
  const delay = page.getByRole("button", { name: "Delay", exact: true });
  await expect(delay).toHaveJSProperty("disabled", false);
  await expect(delay).toHaveAttribute("aria-disabled", "true");
  await expect(delay).toHaveAccessibleDescription("This character already acted.");
  await delay.focus();
  await page.keyboard.press("Enter");
  expect(await page.evaluate(() => ({ pressed: window.pressed, reasons: window.reasons }))).toEqual({
    pressed: 0,
    reasons: ["This character already acted."]
  });
  await expect(page.locator(".gc-unavailable-reason")).toHaveCount(1);
  await expect(page.locator(".gc-unavailable-reason")).toHaveText("This character already acted.");
});
