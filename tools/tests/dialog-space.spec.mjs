import { test, expect } from "@playwright/test";
import { uiModuleUrl } from "../lib/ui-test-module.mjs";

async function fixture(page) {
  await page.setContent(`<style>
    .application { position:fixed; top:180px; left:calc(50% - 280px); width:560px;
      max-height:calc(100vh - 16px); display:flex; flex-direction:column; background:white; }
    header, footer { flex:none; padding:12px; }
    form { display:flex; flex-direction:column; min-height:0; }
    .dialog-content { overflow:auto; min-height:0; padding:12px; }
    #notifications { position:fixed; bottom:16px; left:calc(50% - 250px); width:500px; }
    .notification { padding:16px; background:orange; }
    input, button { min-height:32px; }
    </style><div class="application"><header>Expose character</header><form>
      <div class="dialog-content"><label>Distance <input name="distance"></label><div id="conditional"></div></div>
      <footer><button type="button">Expose character</button><button type="button">Cancel</button></footer>
    </form></div><div id="notifications"></div>`);
  await page.evaluate(async url => {
    const { watchDialogSpace } = await import(url);
    watchDialogSpace(document.querySelector(".application"));
  }, uiModuleUrl("module/apps/dialog-space.mjs"));
}

async function expectClear(page) {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const footer = document.querySelector("footer").getBoundingClientRect();
        const notice = document.querySelector(".notification").getBoundingClientRect();
        return footer.bottom <= notice.top - 8 && footer.top >= 8;
      })
    )
    .toBe(true);
}

test("late notices leave the action clear and preserve the current entry and focus", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await fixture(page);
  const input = page.getByRole("textbox");
  await input.fill("100");
  await page.evaluate(() => {
    document.querySelector(".application").style.top = "530px";
    document.querySelector("#notifications").innerHTML =
      '<div class="notification">NPC imported</div><div class="notification">Resolution warning</div>';
  });
  await expectClear(page);
  await expect(input).toHaveValue("100");
  await expect(input).toBeFocused();
});

test("conditional growth and a small viewport keep the footer clear with a scrollable body", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await fixture(page);
  await page.evaluate(() => {
    document.querySelector("#notifications").innerHTML = '<div class="notification">Persistent notice</div>';
    document.querySelector("#conditional").innerHTML =
      "<p>Additional choice</p>".repeat(20) + '<label>Last choice <input id="last"></label>';
  });
  await expectClear(page);
  await page.setViewportSize({ width: 640, height: 360 });
  await expectClear(page);
  await page.locator("#last").fill("Kept");
  await expect(page.locator("#last")).toBeInViewport();
  await page.evaluate(() => document.querySelector("#notifications").replaceChildren());
  await expect.poll(() => page.locator(".application").evaluate(e => e.style.maxHeight)).toBe("");
  await expect(page.locator("#last")).toHaveValue("Kept");
});

test("a notice beside the dialog leaves its position alone and removal stops watching", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await fixture(page);
  await page.evaluate(() => {
    const notices = document.querySelector("#notifications");
    notices.style.left = "0";
    notices.style.width = "100px";
    notices.innerHTML = '<div class="notification">Side notice</div>';
  });
  await expect.poll(() => page.locator(".application").evaluate(e => e.getBoundingClientRect().top)).toBe(180);
  await page.evaluate(() => {
    window.detachedDialog = document.querySelector(".application");
    window.detachedDialog.remove();
  });
  await expect.poll(() => page.evaluate(() => window.detachedDialog.dataset.sc2SpaceWatched)).toBe(undefined);
  await page.evaluate(() => document.querySelector("#notifications").append(document.createElement("div")));
  expect(await page.evaluate(() => window.detachedDialog.style.top)).toBe("");
});
