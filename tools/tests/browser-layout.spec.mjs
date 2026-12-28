import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createEnvironment } from "../lib/hbs-harness.mjs";

const read = file => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const CSS = [
  read("styles/tokens.css"),
  read("styles/components.css"),
  read("styles/sheet-item.css"),
  read("styles/retro.css")
].join("\n");

const env = createEnvironment();

function renderBrowserHtml({ equipOnAdd = true, showEquipOnAdd = true } = {}) {
  const ctx = {
    missingPack: false,
    dated: true,
    restrictable: false,
    hasPrereqs: false,
    showAcquisitionSources: false,
    showEquipOnAdd,
    filters: { search: "", group: "", caliber: "available", showFuture: false, equipOnAdd },
    groups: { handgun: "Handgun", rifle: "Rifle" },
    weaponGroups: null,
    calibers: { available: "Within your Caliber allowance", 1: "Caliber I", 2: "Caliber II" },
    era: "Everything listed was available by 2020.",
    futureReason: "",
    actor: { name: "Agent" },
    rows: [
      {
        uuid: "Compendium.spycraft2.weapons.Item.pistol1",
        name: "Beretta 92",
        groupLabel: "Service Pistol",
        extra: "Caliber II · damage 1d10 · threat 20 · error 1 · range 30 ft.",
        qualified: true,
        owned: false,
        selected: true,
        future: false,
        locked: false
      },
      {
        uuid: "Compendium.spycraft2.weapons.Item.pistol2",
        name: "Walther PPK",
        groupLabel: "Holdout Pistol",
        extra: "Caliber I · damage 1d8 · threat 20 · error 1 · range 20 ft.",
        qualified: true,
        owned: false,
        selected: false,
        future: false,
        locked: false
      }
    ],
    preview: {
      uuid: "Compendium.spycraft2.weapons.Item.pistol1",
      name: "Beretta 92",
      groupLabel: "Service Pistol",
      extra: "Caliber II · damage 1d10 · threat 20 · error 1 · range 30 ft.",
      qualified: true,
      locked: false,
      description: "<p>Standard-issue sidearm.</p>"
    }
  };
  const filters = env.render("systems/spycraft2/templates/apps/browser-filters.hbs", ctx, { root: ctx });
  const results = env.render("systems/spycraft2/templates/apps/browser-results.hbs", ctx, { root: ctx });
  const preview = env.render("systems/spycraft2/templates/apps/browser-preview.hbs", ctx, { root: ctx });
  return `${filters}${results.replace('<aside class="browser-preview" data-application-part="preview"></aside>', preview)}`;
}

for (const theme of ["theme-light", "theme-dark"]) {
  test(`compendium browser filters and equip-on-add layout stay readable and draggable in ${theme}`, async ({
    page
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.setContent(`<!doctype html><html><body class="${theme}">
      <style>${CSS}
        .application.browser { width: 900px; height: 680px; display: flex; flex-direction: column; padding: 12px; background: var(--sc2-surface); color: var(--sc2-ink); }
      </style>
      <section class="application spycraft2 browser themed ${theme}">
        <div class="window-content">${renderBrowserHtml({ equipOnAdd: true, showEquipOnAdd: true })}</div>
      </section>
    </body></html>`);

    const toggle = page.locator('input[name="equipOnAdd"]');
    await expect(toggle).toBeVisible();
    await expect(toggle).toBeChecked();
    const label = page.locator('label:has(input[name="equipOnAdd"])');
    await expect(label).toContainText("Equip / Ready on add");
    await expect(label).toHaveAttribute("data-tooltip", /Ready weapons or equip armor/);

    // Verify no horizontal overflow or zero-height collapse in the filter bar or panes.
    const metrics = await page.evaluate(() => {
      const app = document.querySelector(".application.browser").getBoundingClientRect();
      const toggleBox = document.querySelector('label:has(input[name="equipOnAdd"])').getBoundingClientRect();
      const scrollBox = document.querySelector(".browser-list-scroll").getBoundingClientRect();
      const listBox = document.querySelector(".browser-list").getBoundingClientRect();
      const previewBox = document.querySelector(".browser-preview").getBoundingClientRect();
      const rows = [...document.querySelectorAll(".browser-list [data-uuid]")];
      return {
        toggleInside: toggleBox.left >= app.left - 1 && toggleBox.right <= app.right + 1 && toggleBox.height >= 16,
        listVisible: scrollBox.width > 200 && scrollBox.height > 100 && listBox.height > 0,
        previewVisible: previewBox.width > 200 && previewBox.height > 100,
        noHorizontalOverlap: scrollBox.right <= previewBox.left + 1,
        allDraggable: rows.length === 2 && rows.every(r => r.draggable === true)
      };
    });
    expect(metrics).toEqual({
      toggleInside: true,
      listVisible: true,
      previewVisible: true,
      noHorizontalOverlap: true,
      allDraggable: true
    });

    // When a row grows inside the fixed-height scroll container, the single .browser-list ResizeObserver fires.
    const reflowed = await page.evaluate(async () => {
      const scroll = document.querySelector(".browser-list-scroll");
      const list = document.querySelector(".browser-list");
      const scrollBefore = scroll.getBoundingClientRect().height;
      const listBefore = list.getBoundingClientRect().height;
      let calls = 0;
      const observed = new Promise(resolve => {
        const ro = new ResizeObserver(() => {
          calls++;
          if (calls >= 2) {
            ro.disconnect();
            resolve(true);
          }
        });
        ro.observe(list);
      });
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const extra = document.createElement("div");
      extra.style.height = "60px";
      extra.textContent = "Expanded row detail";
      list.querySelector("[data-uuid]").append(extra);
      const fired = await observed;
      const scrollAfter = scroll.getBoundingClientRect().height;
      const listAfter = list.getBoundingClientRect().height;
      return { fired, scrollUnchanged: Math.abs(scrollAfter - scrollBefore) < 1, listGrew: listAfter > listBefore };
    });
    expect(reflowed).toEqual({ fired: true, scrollUnchanged: true, listGrew: true });
  });
}
