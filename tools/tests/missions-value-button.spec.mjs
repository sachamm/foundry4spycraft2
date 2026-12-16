/**
 * The shared value button (docs/design/gc-console.md, v18 19.1) in a browser: the real module, markup and
 * stylesheets, inside a deliberate console dialog wired by the console's own dialog rule, as Start uses it.
 */
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "../lib/hbs-harness.mjs";
import { systemCss } from "../lib/system-css.mjs";
import { valueButtonHtml } from "../../module/apps/gc/missions/console/value-button.mjs";

const ORIGIN = "http://sc2.test";

/** One dialog: a line with a figure the GC can type over, set either through callbacks or through its field. */
async function open(page, { callbacks = true, set = false, slow = false, two = false, scope = "" } = {}) {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.route(`${ORIGIN}/**`, route => {
    const path = new URL(route.request().url()).pathname.slice(1);
    if (path === "") return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>value</title>" });
    return route.fulfill({ contentType: "text/javascript", body: readFileSync(join(ROOT, path), "utf8") });
  });
  await page.goto(`${ORIGIN}/`);
  const button = valueButtonHtml({
    name: "gcDice",
    value: set ? 9 : 5,
    rule: 5,
    set,
    field: !callbacks,
    label: "GC dice",
    scope
  });
  // `two`: a second figure on its own line (the harness's slow writer fills each figure's own hidden field).
  const second = two
    ? `<p class="line">Base XP ${valueButtonHtml({ name: "baseXp", value: 100, rule: 100, field: !callbacks, label: "Base XP" })}</p>`
    : "";
  await page.setContent(`<style>*{box-sizing:border-box}body{margin:0}${systemCss()}</style>
    <div class="application spycraft2 sc2-dialog" style="position:fixed;top:8px;left:400px;width:560px">
      <div class="window-content"><form><div class="dialog-content"><p class="line">GC dice 7 → ${button} (p.397).</p>${second}</div>
        <footer class="form-footer"><button type="submit" data-action="cancel">Cancel</button><button type="submit" data-action="ok">Start</button></footer>
      </form></div></div>`);
  await page.evaluate(
    async ({ origin, callbacks, slow, scope }) => {
      globalThis.foundry = { applications: { api: { DialogV2: {} } } };
      const { wireConsoleDialog } = await import(`${origin}/module/apps/gc/missions/console/dialog.mjs`);
      const { wireValueButtons } = await import(`${origin}/module/apps/gc/missions/console/value-button.mjs`);
      const dialog = document.querySelector(".application"),
        form = dialog.querySelector("form");
      globalThis.__submits = [];
      globalThis.__calls = [];
      globalThis.__changes = [];
      form.addEventListener("submit", event => {
        event.preventDefault();
        const hidden = form.querySelector('input[type="hidden"]');
        globalThis.__submits.push(event.submitter?.dataset.action ?? "none");
        if (hidden) globalThis.__submitted = hidden.value;
        globalThis.__form = Object.fromEntries(new FormData(form));
      });
      form.addEventListener("change", event => globalThis.__changes.push(`${event.target.name}=${event.target.value}`));
      wireConsoleDialog(dialog, { hint: "Press Ctrl+Enter to start." });
      // `slow`: a callback whose write lands a while later; it writes no markup (the control then shows the saved
      // figure, and fills its hidden field, by itself).
      // `slow: "fail"`: the write is refused at once.
      // With `scope`, each call also records the scope it was given (and, for a Clear, whether it got a control).
      const later = (name, value, control, given) =>
        slow === "fail" || (slow === "failOnce" && !globalThis.__failedOnce++)
          ? Promise.reject(new TypeError("broken"))
          : new Promise(resolve =>
              setTimeout(() => {
                globalThis.__calls.push(
                  scope
                    ? value === null
                      ? ["clear", name, given, control ? "control" : null]
                      : ["set", name, value, given]
                    : value === null
                      ? ["clear", name]
                      : ["set", name, value]
                );
                resolve();
              }, 400)
            );
      globalThis.__errors = [];
      globalThis.__failedOnce = 0;
      window.addEventListener("unhandledrejection", event => {
        event.preventDefault();
        globalThis.__errors.push(String(event.reason?.message ?? event.reason));
      });
      wireValueButtons(
        dialog,
        slow
          ? { onSet: later, onClear: (name, control, given) => later(name, null, control, given) }
          : callbacks
            ? {
                onSet: (name, value) => globalThis.__calls.push(["set", name, value]),
                onClear: name => globalThis.__calls.push(["clear", name])
              }
            : {}
      );
    },
    { origin: ORIGIN, callbacks, slow, scope }
  );
  return page.locator(".application");
}

test("the figure is a borderless button; click gives a focused, selected field and Enter keeps the figure", async ({
  page
}) => {
  const dialog = await open(page);
  const button = dialog.locator("button.gc-value");
  await expect(button).toHaveText("5");
  await expect(button).toHaveAttribute("data-tooltip", "By the rules: 5");
  await expect(button).toHaveAccessibleName("GC dice: 5. Type another figure.");
  expect(await button.evaluate(el => getComputedStyle(el).borderTopColor)).toBe("rgba(0, 0, 0, 0)");
  await button.click();
  const field = dialog.locator("input.gc-value-field");
  await expect(field).toBeFocused();
  expect(await field.evaluate(el => el.selectionStart === 0 && el.selectionEnd === el.value.length)).toBe(true);
  await page.keyboard.type("12");
  await page.keyboard.press("Enter");
  expect(await page.evaluate(() => globalThis.__calls)).toEqual([["set", "gcDice", 12]]);
  // The deliberate dialog neither confirmed nor said how to start, and the form was not submitted.
  expect(await page.evaluate(() => globalThis.__submits)).toEqual([]);
  await expect(dialog.locator(".gc-dialog-status")).toHaveCount(0);
  await expect(dialog.locator("button.gc-value")).toBeFocused();
});

test("Esc keeps the old figure and the window; a blank field gives the rule's figure back; blur keeps what was typed", async ({
  page
}) => {
  const dialog = await open(page);
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("40");
  await page.keyboard.press("Escape");
  await expect(dialog.locator("button.gc-value")).toHaveText("5");
  expect(await page.evaluate(() => globalThis.__calls)).toEqual([]);
  await dialog.locator("button.gc-value").click();
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Enter");
  // Already at the rule's figure: a blank field writes nothing.
  expect(await page.evaluate(() => globalThis.__calls)).toEqual([]);
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("1,200");
  await dialog.locator(".line").click({ position: { x: 2, y: 2 } });
  await expect.poll(() => page.evaluate(() => globalThis.__calls)).toEqual([["set", "gcDice", 1200]]);
  // Set by the GC now: a blank field gives the rule's figure back.
  await dialog.locator("button.gc-value").click();
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Enter");
  expect(await page.evaluate(() => globalThis.__calls)).toEqual([
    ["set", "gcDice", 1200],
    ["clear", "gcDice"]
  ]);
  await expect(dialog.locator("button.gc-value")).toHaveText("5");
});

test("without callbacks the hidden field carries the figure and announces it; Clear empties it", async ({ page }) => {
  const dialog = await open(page, { callbacks: false, set: true });
  await expect(dialog.locator(".gc-value-set")).toHaveText("(set by GC)");
  await expect(dialog.locator('input[type="hidden"][name="gcDice"]')).toHaveValue("9");
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("3");
  await page.keyboard.press("Enter");
  await expect(dialog.locator('input[type="hidden"][name="gcDice"]')).toHaveValue("3");
  await dialog.locator("button.gc-value-clear").click();
  await expect(dialog.locator('input[type="hidden"][name="gcDice"]')).toHaveValue("");
  // A change from a press is sent once that press's click is through.
  await expect.poll(() => page.evaluate(() => globalThis.__changes)).toEqual(["gcDice=3", "gcDice="]);
  expect(await page.evaluate(() => globalThis.__submits)).toEqual([]);
});

test("Ctrl+Enter while a figure is typed keeps the figure before the dialog confirms", async ({ page }) => {
  const dialog = await open(page, { callbacks: false });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("11");
  await page.keyboard.press("Control+Enter");
  await expect.poll(() => page.evaluate(() => globalThis.__submits)).toEqual(["ok"]);
  expect(await page.evaluate(() => globalThis.__submitted)).toBe("11");
});

test("Ctrl+Enter waits for a write that lands later before the dialog confirms", async ({ page }) => {
  const dialog = await open(page, { callbacks: false, slow: true });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("12");
  await page.keyboard.press("Control+Enter");
  expect(await page.evaluate(() => globalThis.__submits)).toEqual([]);
  await expect.poll(() => page.evaluate(() => globalThis.__submits)).toEqual(["ok"]);
  expect(await page.evaluate(() => globalThis.__submitted)).toBe("12");
  expect(await page.evaluate(() => globalThis.__calls)).toEqual([["set", "gcDice", 12]]);
});

test("a click on the confirm button, or Tab then Ctrl+Enter, also waits for a write that lands later", async ({
  page
}) => {
  let dialog = await open(page, { callbacks: false, slow: true });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("13");
  await dialog.locator('button[data-action="ok"]').click();
  expect(await page.evaluate(() => globalThis.__submits)).toEqual([]);
  await expect.poll(() => page.evaluate(() => globalThis.__submits)).toEqual(["ok"]);
  expect(await page.evaluate(() => globalThis.__submitted)).toBe("13");

  dialog = await open(page, { callbacks: false, slow: true });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("14");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Control+Enter");
  expect(await page.evaluate(() => globalThis.__submits)).toEqual([]);
  await expect.poll(() => page.evaluate(() => globalThis.__submits)).toEqual(["ok"]);
  expect(await page.evaluate(() => globalThis.__submitted)).toBe("14");
  expect(await page.evaluate(() => globalThis.__calls)).toEqual([["set", "gcDice", 14]]);
});

test("a callback that saves without drawing again: the control shows the saved figure, once, and Clear goes back", async ({
  page
}) => {
  const dialog = await open(page);
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("12");
  await page.keyboard.press("Enter");
  await expect(dialog.locator("button.gc-value")).toHaveText("12");
  await expect(dialog.locator("button.gc-value")).toBeFocused();
  await expect(dialog.locator(".gc-value-set")).toHaveText("(set by GC)");
  await dialog.locator("button.gc-value").click();
  await expect(dialog.locator("input.gc-value-field")).toHaveValue("12");
  await page.keyboard.press("Escape");
  await dialog.locator("button.gc-value-clear").click();
  await expect(dialog.locator("button.gc-value")).toHaveText("5");
  await expect(dialog.locator(".gc-value-set")).toHaveCount(0);
  expect(await page.evaluate(() => globalThis.__calls)).toEqual([
    ["set", "gcDice", 12],
    ["clear", "gcDice"]
  ]);
});

test("a slow Clear, a refused write, a second confirm and a second edit while saving are all held", async ({
  page
}) => {
  // A Clear that lands later: the confirm waits for it.
  let dialog = await open(page, { callbacks: false, slow: true, set: true });
  await dialog.locator("button.gc-value-clear").click();
  await dialog.locator('button[data-action="ok"]').click();
  expect(await page.evaluate(() => globalThis.__submits)).toEqual([]);
  await expect.poll(() => page.evaluate(() => globalThis.__submits)).toEqual(["ok"]);
  expect(await page.evaluate(() => globalThis.__submitted)).toBe("");

  // Two Ctrl+Enter presses while a write is pending confirm once; the figure is busy until the write lands.
  dialog = await open(page, { callbacks: false, slow: true });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("12");
  await page.keyboard.press("Enter");
  await expect(dialog.locator(".gc-value-wrap")).toHaveAttribute("aria-busy", "true");
  await dialog.locator("button.gc-value").click();
  await expect(dialog.locator("input.gc-value-field")).toHaveCount(0);
  await page.keyboard.press("Control+Enter");
  await page.keyboard.press("Control+Enter");
  await expect.poll(() => page.evaluate(() => globalThis.__submits)).toEqual(["ok"]);
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => globalThis.__submits)).toEqual(["ok"]);
  await expect(dialog.locator(".gc-value-wrap")).not.toHaveAttribute("aria-busy", "true");
  await expect(dialog.locator("button.gc-value")).toHaveText("12");

  // A refused write stops that confirm and says so; the next confirm goes through.
  dialog = await open(page, { callbacks: false, slow: "fail" });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("7");
  await dialog.locator('button[data-action="ok"]').click();
  await expect(dialog.locator(".gc-dialog-status")).toHaveText("A figure was not saved. Check it, then confirm again.");
  expect(await page.evaluate(() => globalThis.__submits)).toEqual([]);
  expect(await page.evaluate(() => globalThis.__errors)).toEqual(["broken"]);
  await expect(dialog.locator("button.gc-value")).toHaveText("5");
  await dialog.locator('button[data-action="ok"]').click();
  expect(await page.evaluate(() => globalThis.__submits)).toEqual(["ok"]);
});

test("Tab from a set figure to its Clear keeps the focus on Clear after the save", async ({ page }) => {
  const dialog = await open(page, { set: true });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("11");
  await page.keyboard.press("Tab");
  await expect(dialog.locator("button.gc-value")).toHaveText("11");
  await expect(dialog.locator("button.gc-value-clear")).toBeFocused();
  expect(await page.evaluate(() => globalThis.__calls)).toEqual([["set", "gcDice", 11]]);
});

test("a slow save does not take the focus from another figure being typed; a confirm waiting while a figure is opened is dropped", async ({
  page
}) => {
  const dialog = await open(page, { callbacks: false, slow: true, two: true });
  await dialog.locator('button.gc-value[data-name="gcDice"]').click();
  await page.keyboard.type("12");
  await page.keyboard.press("Enter");
  // While the first write is pending, the GC opens the second figure and types.
  await dialog.locator('button.gc-value[data-name="baseXp"]').click();
  await page.keyboard.type("1");
  await expect(dialog.locator('[data-value-for="gcDice"]')).not.toHaveAttribute("aria-busy", "true");
  await expect(dialog.locator("input.gc-value-field")).toBeFocused();
  await page.keyboard.type("50");
  await expect(dialog.locator("input.gc-value-field")).toHaveValue("150");
  // A confirm while that figure is still open: it is kept and its write waited for.
  await page.keyboard.press("Enter");
  await expect(dialog.locator('[data-value-for="baseXp"]')).not.toHaveAttribute("aria-busy", "true");
  await dialog.locator('button.gc-value[data-name="gcDice"]').click();
  await page.keyboard.type("13");
  await dialog.locator('button[data-action="ok"]').click();
  // The GC opens another figure while that confirm waits: the confirm is dropped, never keeping half a figure.
  await dialog.locator('button.gc-value[data-name="baseXp"]').click();
  await page.keyboard.type("1");
  await expect(dialog.locator('[data-value-for="gcDice"]')).not.toHaveAttribute("aria-busy", "true");
  await expect(dialog.locator(".gc-dialog-status")).toHaveText(
    "A figure was changed while waiting. Check it, then confirm again."
  );
  await expect(dialog.locator("input.gc-value-field")).toBeFocused();
  await page.keyboard.type("75");
  expect(await page.evaluate(() => globalThis.__submits)).toEqual([]);
  // Confirmed again: the figure open is kept and waited for.
  await page.keyboard.press("Control+Enter");
  await expect.poll(() => page.evaluate(() => globalThis.__submits), { timeout: 3000 }).toEqual(["ok"]);
  expect(await page.evaluate(() => globalThis.__form)).toEqual({ gcDice: "13", baseXp: "175" });
});

test("a refused write keeps the focus on its figure; saving that figure again clears the failure", async ({ page }) => {
  const dialog = await open(page, { callbacks: false, slow: "failOnce" });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("7");
  await page.keyboard.press("Enter");
  await expect(dialog.locator("button.gc-value")).toBeFocused();
  await expect.poll(() => page.evaluate(() => globalThis.__errors)).toEqual(["broken"]);
  // The GC types it again and it saves: the confirm goes through with no warning.
  await page.keyboard.press("Enter");
  await page.keyboard.type("8");
  await page.keyboard.press("Enter");
  await expect(dialog.locator("button.gc-value")).toHaveText("8");
  await dialog.locator('button[data-action="ok"]').click();
  await expect.poll(() => page.evaluate(() => globalThis.__submits)).toEqual(["ok"]);
  expect(await page.evaluate(() => globalThis.__submitted)).toBe("8");
  await expect(dialog.locator(".gc-dialog-status")).toHaveCount(0);
});

test("a confirm activated without a mousedown still keeps the figure being typed", async ({ page }) => {
  const dialog = await open(page, { callbacks: false, slow: true });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("16");
  await page.evaluate(() => document.querySelector('button[data-action="ok"]').click());
  await expect.poll(() => page.evaluate(() => globalThis.__submits)).toEqual(["ok"]);
  expect(await page.evaluate(() => globalThis.__submitted)).toBe("16");
});

test("Esc after a refused save writes nothing, so the confirm still warns", async ({ page }) => {
  const dialog = await open(page, { callbacks: false, slow: "fail" });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("7");
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => globalThis.__errors)).toEqual(["broken"]);
  await dialog.locator("button.gc-value").click();
  await page.keyboard.press("Escape");
  await dialog.locator('button[data-action="ok"]').click();
  await expect(dialog.locator(".gc-dialog-status")).toHaveText("A figure was not saved. Check it, then confirm again.");
  expect(await page.evaluate(() => globalThis.__submits)).toEqual([]);
});

test("a figure drawn again while its save is pending still takes no new edit", async ({ page }) => {
  const dialog = await open(page, { callbacks: false, slow: true });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("12");
  await page.keyboard.press("Enter");
  // The view draws the control again (unlocked markup) before the write lands.
  await page.evaluate(() => {
    const wrap = document.querySelector(".gc-value-wrap");
    wrap.removeAttribute("aria-busy");
    wrap.replaceWith(wrap.cloneNode(true));
  });
  await dialog.locator("button.gc-value").click();
  await expect(dialog.locator("input.gc-value-field")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => globalThis.__calls)).toEqual([["set", "gcDice", 12]]);
  // The control drawn again shows the figure saved, and its field starts from it.
  await expect(dialog.locator("button.gc-value")).toHaveText("12");
  await expect(dialog.locator('input[type="hidden"][name="gcDice"]')).toHaveValue("12");
  await dialog.locator("button.gc-value").click();
  await expect(dialog.locator("input.gc-value-field")).toHaveValue("12");
});

test("Clear pressed while typing over a set figure clears it without saving what was typed", async ({ page }) => {
  const dialog = await open(page, { callbacks: false, slow: true, set: true });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("20");
  await dialog.locator("button.gc-value-clear").click();
  await expect.poll(() => page.evaluate(() => globalThis.__calls)).toEqual([["clear", "gcDice"]]);
  await expect(dialog.locator('input[type="hidden"][name="gcDice"]')).toHaveValue("");
  await expect(dialog.locator("button.gc-value")).toHaveText("5");
});

test("wiring the same root again uses the new callbacks and minimum, with one listener", async ({ page }) => {
  const dialog = await open(page);
  await page.evaluate(async origin => {
    const { wireValueButtons } = await import(`${origin}/module/apps/gc/missions/console/value-button.mjs`);
    wireValueButtons(document.querySelector(".application"), {
      onSet: (name, value) => globalThis.__calls.push(["again", name, value]),
      min: 10
    });
  }, ORIGIN);
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("4");
  await page.keyboard.press("Enter");
  expect(await page.evaluate(() => globalThis.__calls)).toEqual([]);
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("14");
  await page.keyboard.press("Enter");
  expect(await page.evaluate(() => globalThis.__calls)).toEqual([["again", "gcDice", 14]]);
});

test("leaving the field with Tab keeps the figure and leaves the focus where it went", async ({ page }) => {
  const dialog = await open(page);
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("8");
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => globalThis.__calls)).toEqual([["set", "gcDice", 8]]);
  await expect(dialog.locator("button.gc-value")).not.toBeFocused();
  expect(await page.evaluate(() => document.activeElement?.dataset?.action ?? null)).toBe("cancel");
});

test("Clear pressed from the keyboard while a typed figure is still saving waits for it, then clears", async ({
  page
}) => {
  const dialog = await open(page, { callbacks: false, slow: true, set: true });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("11");
  await page.keyboard.press("Tab");
  await expect(dialog.locator("button.gc-value-clear")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect
    .poll(() => page.evaluate(() => globalThis.__calls))
    .toEqual([
      ["set", "gcDice", 11],
      ["clear", "gcDice"]
    ]);
  await expect(dialog.locator("button.gc-value")).toHaveText("5");
  await expect(dialog.locator('input[type="hidden"][name="gcDice"]')).toHaveValue("");
  await expect(dialog.locator(".gc-value-wrap")).not.toHaveAttribute("aria-busy", "true");
});

test("Enter then Ctrl+Enter at once: the focus stays on the figure and the dialog confirms after the save", async ({
  page
}) => {
  const dialog = await open(page, { callbacks: false, slow: true });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("12");
  await page.keyboard.press("Enter");
  // Still saving, and the figure already has the focus.
  expect(
    await page.evaluate(() => [
      document.querySelector(".gc-value-wrap").getAttribute("aria-busy"),
      document.activeElement?.matches("button.gc-value")
    ])
  ).toEqual(["true", true]);
  await page.keyboard.press("Control+Enter");
  expect(await page.evaluate(() => globalThis.__submits)).toEqual([]);
  await expect.poll(() => page.evaluate(() => globalThis.__submits)).toEqual(["ok"]);
  expect(await page.evaluate(() => globalThis.__submitted)).toBe("12");
});

test("a save that lands after the view moved on to another mission leaves that mission's figure alone", async ({
  page
}) => {
  const dialog = await open(page, { callbacks: false, slow: true });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("12");
  await page.keyboard.press("Enter");
  // Before the write lands, the view draws another mission's control of the same name.
  await page.evaluate(async origin => {
    const { valueButtonHtml } = await import(`${origin}/module/apps/gc/missions/console/value-button.mjs`);
    const wrap = document.querySelector(".gc-value-wrap");
    wrap.outerHTML = valueButtonHtml({ name: "gcDice", value: 3, rule: 3, field: true, scope: "other" });
  }, ORIGIN);
  await expect.poll(() => page.evaluate(() => globalThis.__calls)).toEqual([["set", "gcDice", 12]]);
  await page.waitForTimeout(50);
  await expect(dialog.locator("button.gc-value")).toHaveText("3");
  await expect(dialog.locator(".gc-value-wrap")).toHaveAttribute("data-value-scope", "other");
  await expect(dialog.locator(".gc-value-set")).toHaveCount(0);
  await expect(dialog.locator('input[type="hidden"][name="gcDice"]')).toHaveValue("");
});

test("a save that lands after the view changed the same control in place for another mission leaves it alone", async ({
  page
}) => {
  const dialog = await open(page, { callbacks: false, slow: true });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("12");
  await page.keyboard.press("Enter");
  // The view keeps the control and changes it for another mission (its scope and figure).
  await page.evaluate(() => {
    const wrap = document.querySelector(".gc-value-wrap"),
      button = wrap.querySelector("button.gc-value");
    wrap.dataset.valueScope = "other";
    Object.assign(button.dataset, { value: "3", rule: "3" });
    button.textContent = "3";
  });
  await expect.poll(() => page.evaluate(() => globalThis.__calls)).toEqual([["set", "gcDice", 12]]);
  await page.waitForTimeout(50);
  await expect(dialog.locator("button.gc-value")).toHaveText("3");
  await expect(dialog.locator(".gc-value-set")).toHaveCount(0);
  await expect(dialog.locator('input[type="hidden"][name="gcDice"]')).toHaveValue("");
  await dialog.locator('button[data-action="ok"]').click();
  await expect.poll(() => page.evaluate(() => globalThis.__submits)).toEqual(["ok"]);
  expect(await page.evaluate(() => globalThis.__submitted)).toBe("");
});

test("a save that lands after a redraw changed the rule's figure still shows, and confirms, the GC's figure", async ({
  page
}) => {
  const dialog = await open(page, { callbacks: false, slow: true });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("12");
  await page.keyboard.press("Enter");
  await page.evaluate(async origin => {
    const { valueButtonHtml } = await import(`${origin}/module/apps/gc/missions/console/value-button.mjs`);
    document.querySelector(".gc-value-wrap").outerHTML = valueButtonHtml({
      name: "gcDice",
      value: 6,
      rule: 6,
      field: true
    });
  }, ORIGIN);
  await dialog.locator('button[data-action="ok"]').click();
  await expect.poll(() => page.evaluate(() => globalThis.__submits)).toEqual(["ok"]);
  expect(await page.evaluate(() => globalThis.__submitted)).toBe("12");
  await expect(dialog.locator("button.gc-value")).toHaveText("12");
  await expect(dialog.locator("button.gc-value")).toHaveAttribute("data-tooltip", "By the rules: 6");
});

test("a Clear queued behind a save keeps the figure busy until the Clear lands", async ({ page }) => {
  const dialog = await open(page, { callbacks: false, slow: true, set: true });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("11");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  // Between the two writes (each lands 400 ms after it starts), the figure shown is still busy.
  await expect.poll(() => page.evaluate(() => globalThis.__calls.length), { intervals: [10] }).toBe(1);
  expect(await page.evaluate(() => document.querySelector(".gc-value-wrap").getAttribute("aria-busy"))).toBe("true");
  await expect.poll(() => page.evaluate(() => globalThis.__calls.length)).toBe(2);
  await expect(dialog.locator(".gc-value-wrap")).not.toHaveAttribute("aria-busy", "true");
});

test("a Clear queued behind a save still clears after the view moved on to another mission", async ({ page }) => {
  const dialog = await open(page, { callbacks: false, slow: true, set: true });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("11");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await page.evaluate(async origin => {
    const { valueButtonHtml } = await import(`${origin}/module/apps/gc/missions/console/value-button.mjs`);
    document.querySelector(".gc-value-wrap").outerHTML = valueButtonHtml({
      name: "gcDice",
      value: 3,
      rule: 3,
      field: true,
      scope: "other"
    });
  }, ORIGIN);
  await expect
    .poll(() => page.evaluate(() => globalThis.__calls))
    .toEqual([
      ["set", "gcDice", 11],
      ["clear", "gcDice"]
    ]);
  await expect(dialog.locator("button.gc-value")).toHaveText("3");
});

test("a refused save after Ctrl+Enter closed the field leaves the focus on the figure for a retry", async ({
  page
}) => {
  const dialog = await open(page, { callbacks: false, slow: "failOnce" });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("7");
  await page.keyboard.press("Control+Enter");
  await expect(dialog.locator(".gc-dialog-status")).toHaveText("A figure was not saved. Check it, then confirm again.");
  await expect(dialog.locator("button.gc-value")).toBeFocused();
  await page.keyboard.press("Control+Enter");
  await expect.poll(() => page.evaluate(() => globalThis.__submits)).toEqual(["ok"]);
});

test("a Clear queued behind a save, after the view reused the control for another mission, clears the first one", async ({
  page
}) => {
  const dialog = await open(page, { slow: true, set: true, scope: "m1" });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("11");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await page.evaluate(() => {
    const wrap = document.querySelector(".gc-value-wrap");
    wrap.dataset.valueScope = "m2";
  });
  await expect
    .poll(() => page.evaluate(() => globalThis.__calls))
    .toEqual([
      ["set", "gcDice", 11, "m1"],
      ["clear", "gcDice", "m1", null]
    ]);
});

test("Enter, then Tab to Clear during the save: the focus stays on Clear once the save lands", async ({ page }) => {
  const dialog = await open(page, { callbacks: false, slow: true, set: true });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("11");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(dialog.locator("button.gc-value-clear")).toBeFocused();
  await expect.poll(() => page.evaluate(() => globalThis.__calls)).toEqual([["set", "gcDice", 11]]);
  await page.waitForTimeout(50);
  await expect(dialog.locator("button.gc-value-clear")).toBeFocused();
});

test("a confirm stopped by another figure's earlier failure keeps the keyboard in the dialog for a retry", async ({
  page
}) => {
  const dialog = await open(page, { callbacks: false, slow: "failOnce", two: true });
  await dialog.locator('button.gc-value[data-name="baseXp"]').click();
  await page.keyboard.type("150");
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => globalThis.__errors)).toEqual(["broken"]);
  await dialog.locator('button.gc-value[data-name="gcDice"]').click();
  await page.keyboard.type("12");
  await page.keyboard.press("Control+Enter");
  await expect(dialog.locator(".gc-dialog-status")).toHaveText("A figure was not saved. Check it, then confirm again.");
  expect(await page.evaluate(() => document.querySelector(".application").contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Control+Enter");
  await expect.poll(() => page.evaluate(() => globalThis.__submits)).toEqual(["ok"]);
});

test("figures of the same name for two missions: one saving leaves the other free, and each finds its own control", async ({
  page
}) => {
  const dialog = await open(page, { slow: true, scope: "m1" });
  // Another mission's control of the same name, drawn first.
  await page.evaluate(async origin => {
    const { valueButtonHtml } = await import(`${origin}/module/apps/gc/missions/console/value-button.mjs`);
    const line = document.createElement("p");
    line.className = "line";
    line.innerHTML = valueButtonHtml({ name: "gcDice", value: 4, rule: 4, scope: "m2" });
    document.querySelector(".dialog-content").prepend(line);
  }, ORIGIN);
  const m1 = dialog.locator('[data-value-scope="m1"]'),
    m2 = dialog.locator('[data-value-scope="m2"]');
  await m1.locator("button.gc-value").click();
  await page.keyboard.type("12");
  await page.keyboard.press("Enter");
  // m1 is drawn again by the view while its save runs; m2 is still free to edit.
  await page.evaluate(() => {
    const wrap = document.querySelector('[data-value-scope="m1"]');
    wrap.replaceWith(wrap.cloneNode(true));
  });
  await expect(m2).not.toHaveAttribute("aria-busy", "true");
  await m2.locator("button.gc-value").click();
  await expect(dialog.locator("input.gc-value-field")).toBeFocused();
  await page.keyboard.type("7");
  await page.keyboard.press("Enter");
  await expect
    .poll(() => page.evaluate(() => globalThis.__calls))
    .toEqual([
      ["set", "gcDice", 12, "m1"],
      ["set", "gcDice", 7, "m2"]
    ]);
  await expect(m1.locator("button.gc-value")).toHaveText("12");
  await expect(m2.locator("button.gc-value")).toHaveText("7");
});

test("Clear clicked while typing keeps the keyboard in the dialog, so Ctrl+Enter waits for it and confirms", async ({
  page
}) => {
  const dialog = await open(page, { callbacks: false, slow: true, set: true });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("20");
  await dialog.locator("button.gc-value-clear").click();
  expect(await page.evaluate(() => document.querySelector(".application").contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Control+Enter");
  await expect.poll(() => page.evaluate(() => globalThis.__submits)).toEqual(["ok"]);
  expect(await page.evaluate(() => globalThis.__submitted)).toBe("");
});

test("a refused Clear clicked while typing leaves the focus on its figure", async ({ page }) => {
  const dialog = await open(page, { callbacks: false, slow: "fail", set: true });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("20");
  await dialog.locator("button.gc-value-clear").click();
  await expect.poll(() => page.evaluate(() => globalThis.__errors)).toEqual(["broken"]);
  await expect(dialog.locator("button.gc-value")).toBeFocused();
});

test("a second Clear of a figure while the first is still pending adds nothing", async ({ page }) => {
  const dialog = await open(page, { callbacks: false, slow: true, set: true });
  await dialog.locator("button.gc-value-clear").click();
  await page.evaluate(() => document.querySelector("button.gc-value-clear")?.click());
  await expect.poll(() => page.evaluate(() => globalThis.__calls)).toEqual([["clear", "gcDice"]]);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => globalThis.__calls)).toEqual([["clear", "gcDice"]]);
});

test("a save that lands after two missions' controls swapped places shows on its own mission's control", async ({
  page
}) => {
  const dialog = await open(page, { slow: true, scope: "m1", two: true });
  await dialog.locator('[data-value-scope="m1"] button.gc-value').click();
  await page.keyboard.type("12");
  await page.keyboard.press("Enter");
  // The view reuses the first control for mission m2 and draws m1's figure further down.
  await page.evaluate(async origin => {
    const { valueButtonHtml } = await import(`${origin}/module/apps/gc/missions/console/value-button.mjs`);
    const wrap = document.querySelector('[data-value-scope="m1"]');
    wrap.dataset.valueScope = "m2";
    const line = document.createElement("p");
    line.innerHTML = valueButtonHtml({ name: "gcDice", value: 5, rule: 5, scope: "m1" });
    document.querySelector(".dialog-content").append(line);
  }, ORIGIN);
  await expect.poll(() => page.evaluate(() => globalThis.__calls)).toEqual([["set", "gcDice", 12, "m1"]]);
  await expect(dialog.locator('[data-value-scope="m1"] button.gc-value')).toHaveText("12");
  await expect(dialog.locator('[data-value-scope="m2"] button.gc-value')).toHaveText("5");
});

test("Cancel while a confirm waits for a write drops that confirm", async ({ page }) => {
  const dialog = await open(page, { callbacks: false, slow: true });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("12");
  await page.keyboard.press("Control+Enter");
  // The harness form records Cancel as a submit too; the confirm that waited must not follow it.
  await dialog.locator('button[data-action="cancel"]').click();
  await expect.poll(() => page.evaluate(() => globalThis.__calls)).toEqual([["set", "gcDice", 12]]);
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => globalThis.__submits)).toEqual(["cancel"]);
});

test("a Clear pressed while a blank field is clearing the figure adds nothing", async ({ page }) => {
  const dialog = await open(page, { callbacks: false, slow: true, set: true });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Delete");
  await page.keyboard.press("Enter");
  await dialog.locator("button.gc-value-clear").click();
  await expect.poll(() => page.evaluate(() => globalThis.__calls)).toEqual([["clear", "gcDice"]]);
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => globalThis.__calls)).toEqual([["clear", "gcDice"]]);
});

test("a save landing after its control was reused for another mission leaves the GC typing there", async ({ page }) => {
  const dialog = await open(page, { slow: true, scope: "m1" });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("12");
  await page.keyboard.press("Enter");
  // The view reuses the control for mission m2, and the GC starts typing m2's figure.
  await page.evaluate(() => {
    const wrap = document.querySelector(".gc-value-wrap");
    wrap.dataset.valueScope = "m2";
    wrap.removeAttribute("aria-busy");
  });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("3");
  await expect.poll(() => page.evaluate(() => globalThis.__calls)).toEqual([["set", "gcDice", 12, "m1"]]);
  await page.waitForTimeout(50);
  await expect(dialog.locator("input.gc-value-field")).toBeFocused();
  await expect(dialog.locator("input.gc-value-field")).toHaveValue("3");
});

test("a confirm waiting for a write is dropped by Escape, and by the dialog closing", async ({ page }) => {
  let dialog = await open(page, { callbacks: false, slow: true });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("12");
  await page.keyboard.press("Control+Enter");
  // The keyboard stayed in the dialog, so the GC's Escape reaches it.
  await page.keyboard.press("Escape");
  await expect.poll(() => page.evaluate(() => globalThis.__calls)).toEqual([["set", "gcDice", 12]]);
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => globalThis.__submits)).toEqual([]);

  // Foundry's close (its window no longer RENDERED) while the write is pending.
  dialog = await open(page, { callbacks: false, slow: true });
  await page.evaluate(() => {
    class Window {
      static RENDER_STATES = { RENDERED: 2 };
      state = 2;
    }
    const app = new Window();
    document.querySelector(".application").id = "start-dialog";
    globalThis.foundry.applications.instances = new Map([["start-dialog", app]]);
    globalThis.__app = app;
  });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("12");
  await page.keyboard.press("Control+Enter");
  await page.evaluate(() => (globalThis.__app.state = -2));
  await expect.poll(() => page.evaluate(() => globalThis.__calls)).toEqual([["set", "gcDice", 12]]);
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => globalThis.__submits)).toEqual([]);
});

test("a dialog that redraws on change still gets the click that closed the field", async ({ page }) => {
  const dialog = await open(page, { callbacks: false });
  await page.evaluate(() => {
    const form = document.querySelector("form");
    const label = document.createElement("label");
    label.className = "tick";
    label.innerHTML = '<input type="checkbox" name="tick"> Show the Briefing';
    form.querySelector(".dialog-content").append(label);
    // Redraw on a figure's change, as Start's dialog does: the tick line is drawn again from the form's state.
    form.addEventListener("change", event => {
      if (event.target.type !== "hidden") return;
      const old = form.querySelector("label.tick");
      const fresh = old.cloneNode(true);
      fresh.querySelector("input").checked = old.querySelector("input").checked;
      old.replaceWith(fresh);
    });
  });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("12");
  await dialog.locator('label.tick input[name="tick"]').click();
  await expect(dialog.locator('label.tick input[name="tick"]')).toBeChecked();
  await expect(dialog.locator('input[type="hidden"][name="gcDice"]')).toHaveValue("12");
  await expect.poll(() => page.evaluate(() => globalThis.__changes)).toContain("gcDice=12");
});

test("clicking from one figure to another in a dialog that redraws on change opens the second one", async ({
  page
}) => {
  const dialog = await open(page, { callbacks: false, two: true });
  await page.evaluate(() => {
    const form = document.querySelector("form");
    // Redraw every figure on a change, as a dialog that draws its content again would.
    form.addEventListener("change", event => {
      if (event.target.type !== "hidden") return;
      for (const wrap of form.querySelectorAll(".gc-value-wrap")) wrap.replaceWith(wrap.cloneNode(true));
    });
  });
  await dialog.locator('button.gc-value[data-name="gcDice"]').click();
  await page.keyboard.type("12");
  await dialog.locator('button.gc-value[data-name="baseXp"]').click();
  await expect(dialog.locator("input.gc-value-field")).toBeFocused();
  await page.keyboard.type("150");
  await page.keyboard.press("Enter");
  await dialog.locator('button[data-action="ok"]').click();
  await expect.poll(() => page.evaluate(() => globalThis.__submits)).toEqual(["ok"]);
  expect(await page.evaluate(() => globalThis.__form)).toEqual({ gcDice: "12", baseXp: "150" });
});

test("a callback that redraws both figures at once still lets the click open the second one", async ({ page }) => {
  const dialog = await open(page, { two: true });
  await page.evaluate(async origin => {
    const { wireValueButtons } = await import(`${origin}/module/apps/gc/missions/console/value-button.mjs`);
    const dialog = document.querySelector(".application");
    const redraw = () => {
      for (const wrap of dialog.querySelectorAll(".gc-value-wrap")) wrap.replaceWith(wrap.cloneNode(true));
    };
    wireValueButtons(dialog, {
      onSet: (name, value) => {
        globalThis.__calls.push(["set", name, value]);
        redraw();
      },
      onClear: name => {
        globalThis.__calls.push(["clear", name]);
        redraw();
      }
    });
  }, ORIGIN);
  await dialog.locator('button.gc-value[data-name="gcDice"]').click();
  await page.keyboard.type("12");
  await dialog.locator('button.gc-value[data-name="baseXp"]').click();
  await expect(dialog.locator("input.gc-value-field")).toBeFocused();
  await page.keyboard.type("150");
  await page.keyboard.press("Enter");
  await expect
    .poll(() => page.evaluate(() => globalThis.__calls))
    .toEqual([
      ["set", "gcDice", 12],
      ["set", "baseXp", 150]
    ]);
});

test("a press held on a control that redraws the dialog from its own state still keeps the typed figure", async ({
  page
}) => {
  const dialog = await open(page, { callbacks: false });
  await page.evaluate(async origin => {
    const { valueButtonHtml } = await import(`${origin}/module/apps/gc/missions/console/value-button.mjs`);
    const form = document.querySelector("form");
    const label = document.createElement("label");
    label.className = "tick";
    label.innerHTML = '<input type="checkbox" name="tick"> Show the Briefing';
    form.querySelector(".dialog-content").append(label);
    // The tick redraws the figure from what the dialog knew when it opened (the rule's 5), as a cached view would.
    label.querySelector("input").addEventListener("change", () => {
      form.querySelector(".gc-value-wrap").outerHTML = valueButtonHtml({
        name: "gcDice",
        value: 5,
        rule: 5,
        field: true,
        label: "GC dice"
      });
    });
  }, ORIGIN);
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("12");
  const box = await dialog.locator('label.tick input[name="tick"]').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(200);
  await page.mouse.up();
  await expect(dialog.locator('label.tick input[name="tick"]')).toBeChecked();
  await expect(dialog.locator('input[type="hidden"][name="gcDice"]')).toHaveValue("12");
  await expect(dialog.locator("button.gc-value")).toHaveText("12");
});

test("a field left by a press that reuses its control for another mission writes nothing into that mission", async ({
  page
}) => {
  const dialog = await open(page, { callbacks: false, scope: "m1" });
  await page.evaluate(() => {
    const content = document.querySelector(".dialog-content");
    const next = document.createElement("button");
    next.type = "button";
    next.className = "next-mission";
    next.textContent = "Next mission";
    content.append(next);
    // The press moves the view to mission m2 in place: the same control now holds m2's figure.
    next.addEventListener("pointerdown", () => {
      const wrap = content.querySelector(".gc-value-wrap");
      wrap.dataset.valueScope = "m2";
      wrap.querySelector('input[type="hidden"]').value = "7";
    });
  });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("12");
  await dialog.locator("button.next-mission").click();
  await page.waitForTimeout(50);
  expect(await page.evaluate(() => document.querySelector('.gc-value-wrap input[type="hidden"]').value)).toBe("7");
  expect(await page.evaluate(() => globalThis.__changes)).toEqual([]);
});

test("a figure opening that waited for another's save is dropped once the GC types somewhere else", async ({
  page
}) => {
  const dialog = await open(page, { slow: true, two: true });
  await page.evaluate(() => {
    const note = document.createElement("input");
    note.type = "text";
    note.className = "note";
    document.querySelector(".dialog-content").append(note);
  });
  await dialog.locator('button.gc-value[data-name="gcDice"]').click();
  await page.keyboard.type("12");
  // The click on Base XP waits for the Dice save before opening; the GC moves on to the note meanwhile.
  await dialog.locator('button.gc-value[data-name="baseXp"]').click();
  await dialog.locator("input.note").click();
  await page.keyboard.type("ok");
  await expect.poll(() => page.evaluate(() => globalThis.__calls)).toEqual([["set", "gcDice", 12]]);
  await page.waitForTimeout(50);
  await expect(dialog.locator("input.note")).toBeFocused();
  await expect(dialog.locator("input.gc-value-field")).toHaveCount(0);
  expect(await dialog.locator("input.note").inputValue()).toBe("ok");
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true });
  test("a tap on a tick in a dialog that redraws on change still ticks it and keeps the figure", async ({ page }) => {
    const dialog = await open(page, { callbacks: false });
    await page.evaluate(() => {
      const form = document.querySelector("form");
      const label = document.createElement("label");
      label.className = "tick";
      label.innerHTML = '<input type="checkbox" name="tick"> Show the Briefing';
      form.querySelector(".dialog-content").append(label);
      form.addEventListener("change", event => {
        if (event.target.type !== "hidden") return;
        const old = form.querySelector("label.tick");
        const fresh = old.cloneNode(true);
        fresh.querySelector("input").checked = old.querySelector("input").checked;
        old.replaceWith(fresh);
      });
    });
    await dialog.locator("button.gc-value").tap();
    await page.keyboard.type("12");
    await dialog.locator('label.tick input[name="tick"]').tap();
    await expect(dialog.locator('label.tick input[name="tick"]')).toBeChecked();
    await expect(dialog.locator('input[type="hidden"][name="gcDice"]')).toHaveValue("12");
  });
});

test("an Enter held down on a figure opens it and its repeats keep nothing", async ({ page }) => {
  const dialog = await open(page);
  await dialog.locator("button.gc-value").focus();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(dialog.locator("input.gc-value-field")).toBeFocused();
  await page.keyboard.type("12");
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => globalThis.__calls)).toEqual([["set", "gcDice", 12]]);
  expect(await page.evaluate(() => globalThis.__submits)).toEqual([]);
});

test("Cancel held down while the waited write lands drops the confirm before it is released", async ({ page }) => {
  const dialog = await open(page, { callbacks: false, slow: true });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("12");
  await page.keyboard.press("Control+Enter");
  const box = await dialog.locator('button[data-action="cancel"]').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  // The write lands while Cancel is held: the confirm that waited for it must not go through.
  await expect.poll(() => page.evaluate(() => globalThis.__calls)).toEqual([["set", "gcDice", 12]]);
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => globalThis.__submits)).toEqual([]);
  await page.mouse.up();
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => globalThis.__submits)).toEqual(["cancel"]);
});

test("figures typed straight after clicking from one to another while the first saves are all kept", async ({
  page
}) => {
  const dialog = await open(page, { slow: true, two: true });
  await dialog.locator('button.gc-value[data-name="gcDice"]').click();
  await page.keyboard.type("12");
  // The second figure opens only once the first save lands; what is typed meanwhile goes into it.
  await dialog.locator('button.gc-value[data-name="baseXp"]').click();
  await page.keyboard.type("150");
  await expect(dialog.locator("input.gc-value-field")).toBeFocused();
  await expect(dialog.locator("input.gc-value-field")).toHaveValue("150");
  await page.keyboard.press("Enter");
  await expect
    .poll(() => page.evaluate(() => globalThis.__calls))
    .toEqual([
      ["set", "gcDice", 12],
      ["set", "baseXp", 150]
    ]);
});

test("Space held on Cancel while the waited write lands drops the confirm", async ({ page }) => {
  const dialog = await open(page, { callbacks: false, slow: true });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("12");
  await page.keyboard.press("Control+Enter");
  await dialog.locator('button[data-action="cancel"]').focus();
  await page.keyboard.down(" ");
  await expect.poll(() => page.evaluate(() => globalThis.__calls)).toEqual([["set", "gcDice", 12]]);
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => globalThis.__submits)).toEqual([]);
  await page.keyboard.up(" ");
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => globalThis.__submits)).toEqual(["cancel"]);
});

test("the figure and its Clear keep the compact 28px hit area", async ({ page }) => {
  const dialog = await open(page, { set: true });
  for (const selector of ["button.gc-value", "button.gc-value-clear"]) {
    const box = await dialog.locator(selector).boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(28);
  }
});

test("a figure typed and kept with Enter while its opening waits for another save is saved as typed", async ({
  page
}) => {
  const dialog = await open(page, { slow: true, two: true });
  await dialog.locator('button.gc-value[data-name="gcDice"]').click();
  await page.keyboard.type("12");
  await dialog.locator('button.gc-value[data-name="baseXp"]').click();
  await page.keyboard.type("1x");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("50");
  await page.keyboard.press("Enter");
  await expect
    .poll(() => page.evaluate(() => globalThis.__calls))
    .toEqual([
      ["set", "gcDice", 12],
      ["set", "baseXp", 150]
    ]);
  await expect(dialog.locator("input.gc-value-field")).toHaveCount(0);
});

test("Esc while an opening waits for another save drops the opening and leaves the dialog alone", async ({ page }) => {
  const dialog = await open(page, { slow: true, two: true });
  await dialog.locator('button.gc-value[data-name="gcDice"]').click();
  await page.keyboard.type("12");
  await dialog.locator('button.gc-value[data-name="baseXp"]').click();
  await page.keyboard.press("Escape");
  await expect.poll(() => page.evaluate(() => globalThis.__calls)).toEqual([["set", "gcDice", 12]]);
  await page.waitForTimeout(50);
  await expect(dialog.locator("input.gc-value-field")).toHaveCount(0);
  await expect(dialog).toBeVisible();
});

test("Ctrl+Enter again with the focus on Cancel keeps the waiting confirm", async ({ page }) => {
  const dialog = await open(page, { callbacks: false, slow: true });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("12");
  await page.keyboard.press("Control+Enter");
  await dialog.locator('button[data-action="cancel"]').focus();
  await page.keyboard.press("Control+Enter");
  await expect.poll(() => page.evaluate(() => globalThis.__submits), { timeout: 3000 }).toEqual(["ok"]);
});

test("a confirm asked again after a press on Cancel was dragged off still goes through", async ({ page }) => {
  const dialog = await open(page, { callbacks: false, slow: true });
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("12");
  await page.keyboard.press("Control+Enter");
  const box = await dialog.locator('button[data-action="cancel"]').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y - 200);
  await page.mouse.up();
  await page.keyboard.press("Control+Enter");
  await expect.poll(() => page.evaluate(() => globalThis.__submits), { timeout: 3000 }).toEqual(["ok"]);
});

test("a right press that leaves the field never holds its save", async ({ page }) => {
  const dialog = await open(page);
  await dialog.locator("button.gc-value").click();
  await page.keyboard.type("12");
  await page.evaluate(() => {
    document.addEventListener("contextmenu", event => event.stopImmediatePropagation(), true);
    const doc = document;
    const at = { bubbles: true, cancelable: true, button: 2 };
    doc.body.dispatchEvent(new PointerEvent("pointerdown", at));
    doc.body.dispatchEvent(new MouseEvent("mousedown", at));
    doc.activeElement.blur();
  });
  await expect.poll(() => page.evaluate(() => globalThis.__calls)).toEqual([["set", "gcDice", 12]]);
});

test("clicking from one figure to another in a dialog whose redraw moves the focus still opens the second", async ({
  page
}) => {
  const dialog = await open(page, { callbacks: false, two: true });
  await page.evaluate(() => {
    const form = document.querySelector("form");
    const label = document.createElement("label");
    label.className = "tick";
    label.innerHTML = '<input type="checkbox" name="tick" data-sc2-first> Show the Briefing';
    form.querySelector(".dialog-content").append(label);
    // Redraw every figure on a change and put the focus back on the dialog's first control, as a re-render would.
    form.addEventListener("change", event => {
      if (event.target.type !== "hidden") return;
      for (const wrap of form.querySelectorAll(".gc-value-wrap")) wrap.replaceWith(wrap.cloneNode(true));
      form.querySelector("[data-sc2-first]").focus();
    });
  });
  await dialog.locator('button.gc-value[data-name="gcDice"]').click();
  await page.keyboard.type("12");
  await dialog.locator('button.gc-value[data-name="baseXp"]').click();
  await expect(dialog.locator("input.gc-value-field")).toBeFocused();
  await page.keyboard.type("150");
  await page.keyboard.press("Enter");
  await dialog.locator('button[data-action="ok"]').click();
  await expect.poll(() => page.evaluate(() => globalThis.__submits)).toEqual(["ok"]);
  expect(await page.evaluate(() => globalThis.__form)).toMatchObject({ gcDice: "12", baseXp: "150" });
});

test("a figure typed while its opening waits is kept when the GC Tabs away before the first save lands", async ({
  page
}) => {
  const dialog = await open(page, { slow: true, two: true });
  await dialog.locator('button.gc-value[data-name="gcDice"]').click();
  await page.keyboard.type("12");
  await dialog.locator('button.gc-value[data-name="baseXp"]').click();
  await page.keyboard.type("150");
  await page.keyboard.press("Tab");
  await expect
    .poll(() => page.evaluate(() => globalThis.__calls))
    .toEqual([
      ["set", "gcDice", 12],
      ["set", "baseXp", 150]
    ]);
  await expect(dialog.locator("input.gc-value-field")).toHaveCount(0);
});

test("a figure typed and kept with Enter while its opening waits, then confirmed at once, is in the confirm", async ({
  page
}) => {
  const dialog = await open(page, { callbacks: false, slow: true, two: true });
  await dialog.locator('button.gc-value[data-name="gcDice"]').click();
  await page.keyboard.type("12");
  await dialog.locator('button.gc-value[data-name="baseXp"]').click();
  await page.keyboard.type("150");
  await page.keyboard.press("Enter");
  await dialog.locator('button[data-action="ok"]').click();
  await expect.poll(() => page.evaluate(() => globalThis.__submits), { timeout: 4000 }).toEqual(["ok"]);
  expect(await page.evaluate(() => globalThis.__form)).toEqual({ gcDice: "12", baseXp: "150" });
});
