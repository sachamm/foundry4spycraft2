import { test, expect } from "@playwright/test";
import { serveUiModules } from "../lib/ui-test-module.mjs";

async function mountPickerPage(page) {
  const moduleUrl = await serveUiModules(page);
  await page.setContent(`
    <style>
      body { margin: 0; }
      #board { display: block; width: 600px; height: 600px; background: #1a1f24; }
      .dialog { position: fixed; top: 20px; left: 20px; padding: 12px; background: #fff; }
    </style>
    <canvas id="board" width="600" height="600"></canvas>
    <div class="dialog" id="attack-dialog">
      <button type="button" id="start-fire">Lay Suppressive Fire</button>
    </div>
  `);
  await page.evaluate(async url => {
    const view = document.getElementById("board");
    window.__destroyed = 0;
    const ink = {
      clear() {},
      lineStyle() {
        return this;
      },
      beginFill() {
        return this;
      },
      drawRect() {
        return this;
      },
      endFill() {},
      destroy() {
        window.__destroyed++;
      }
    };
    window.PIXI = { Graphics: class {} };
    window.Hooks = { on() {}, off() {} };
    window.ui = { notifications: { info() {}, warn() {} } };
    window.canvas = {
      grid: {
        type: 1,
        size: 100,
        distance: 5,
        getOffset: p => ({ i: Math.floor(p.y / 100), j: Math.floor(p.x / 100) }),
        getTopLeftPoint: o => ({ x: o.j * 100, y: o.i * 100 })
      },
      app: { canvas: view, screen: { width: 600, height: 600 } },
      stage: { addChild: () => ink, toLocal: p => p }
    };
    const { pickSquares } = await import(url);
    window.__pickSquares = pickSquares;
  }, moduleUrl("module/apps/fire-squares.mjs"));
}

test("token actions pass clicks to the map and keep keyboard focus while picking (#881)", async ({ page }) => {
  await mountPickerPage(page);
  await page.addStyleTag({ path: "styles/components.css" });
  await page.evaluate(() => {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div class="spycraft2 sc2-hud-tools sc2-token-actions" popover="manual" style="left:120px;top:120px">
      <button style="width:100px;height:60px">Action</button></div>`
    );
    const hud = document.querySelector(".sc2-token-actions");
    hud.showPopover();
    hud.querySelector("button").focus();
    window.__pickResult = window.__pickSquares({ center: { x: 50, y: 50 } }, 1);
  });
  const button = page.getByRole("button", { name: "Action", exact: true });
  await expect(button).toBeFocused();
  const hit = () => page.evaluate(() => document.elementFromPoint(150, 150).tagName);
  expect(await hit()).toBe("CANVAS");
  await page.mouse.click(150, 150);
  expect(await page.evaluate(() => window.__pickResult)).toEqual([{ i: 1, j: 1 }]);
  expect(await hit()).toBe("BUTTON");
});

test("closing a focused dialog button does not cancel pickSquares and drag completes selection (#879)", async ({
  page
}) => {
  await mountPickerPage(page);
  await page.evaluate(() => {
    const btn = document.getElementById("start-fire");
    const dlg = document.getElementById("attack-dialog");
    btn.addEventListener("click", () => {
      window.__pickResult = window.__pickSquares({ center: { x: 50, y: 50 } }, 2).then(res => {
        window.__settled = true;
        return res;
      });
      // Mirror DialogV2 closing asynchronously after the button click, blurring the focused button.
      setTimeout(() => {
        btn.blur();
        dlg.remove();
      }, 50);
    });
  });

  const button = page.locator("#start-fire");
  await button.focus();
  await button.click();
  await expect(page.locator("#attack-dialog")).toHaveCount(0);
  // Give the blur event time to settle; the picker must still be active.
  await page.waitForTimeout(30);
  expect(await page.evaluate(() => Boolean(window.__settled))).toBe(false);

  // Drag across two valid adjacent squares (1,1) -> (1,2) relative to origin (0,0).
  await page.mouse.move(150, 150);
  await page.mouse.down();
  await page.mouse.move(250, 150);
  await page.mouse.up();

  const cells = await page.evaluate(() => window.__pickResult);
  expect(cells).toEqual([
    { i: 1, j: 1 },
    { i: 1, j: 2 }
  ]);
  expect(await page.evaluate(() => window.__destroyed)).toBe(1);
});

test("real window blur still cancels pickSquares (#879)", async ({ page }) => {
  await mountPickerPage(page);
  await page.evaluate(() => {
    window.__pickResult = window.__pickSquares({ center: { x: 50, y: 50 } }, 2);
    window.dispatchEvent(new FocusEvent("blur"));
  });
  const cells = await page.evaluate(() => window.__pickResult);
  expect(cells).toBeNull();
  expect(await page.evaluate(() => window.__destroyed)).toBe(1);
});
