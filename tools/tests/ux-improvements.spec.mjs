import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { uiModuleUrl } from "../lib/ui-test-module.mjs";

const read = file => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
const data = source => `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
const i18n = data(read("module/i18n.mjs"));
const feedback = uiModuleUrl("module/sheets/save-feedback.mjs");
const attackUX = uiModuleUrl("module/apps/attack-dialog-ux.mjs");
const browserSource = data(
  read("module/apps/browser.mjs")
    .replace('"../rules/token-numbers.mjs"', JSON.stringify(uiModuleUrl("module/rules/token-numbers.mjs")))
    .replace(
      'import { campaignPickCaliber } from "../rules/campaign-gear.mjs";',
      "const campaignPickCaliber = value => value;"
    )
    .replace('import { currentReserves } from "../rules/gear-acquisition.mjs";', "const currentReserves = () => null;")
    .replace('"../announcements.mjs"', JSON.stringify(uiModuleUrl("module/announcements.mjs")))
    .replace('"../rules/career-zero.mjs"', JSON.stringify(uiModuleUrl("module/rules/career-zero.mjs")))
    .replace('"../rules/class-roles.mjs"', JSON.stringify(uiModuleUrl("module/rules/class-roles.mjs")))
    .replace('"../rules/rule-name.mjs"', JSON.stringify(uiModuleUrl("module/rules/rule-name.mjs")))
    .replace('"../rules/weapon-ranges.mjs"', JSON.stringify(uiModuleUrl("module/rules/weapon-ranges.mjs")))
    .replace('"../rules/outcome-labels.mjs"', JSON.stringify(uiModuleUrl("module/rules/outcome-labels.mjs")))
    .replace('import { enrich } from "../sheets/enrich.mjs";', 'const enrich = async html => html ?? "";')
    .replace(
      'import { refuse } from "../error-notices.mjs";',
      "const refuse = message => (globalThis.ui?.notifications?.warn(message), false);"
    )
    .replace('import { describe } from "../rules/prerequisites.mjs";', 'const describe = () => "";')
    .replace('import { VEHICLE_RULES } from "../rules/tables.mjs";', "const VEHICLE_RULES = {};")
    .replace('import { campaignYear } from "../rules/period-money.mjs";', "const campaignYear = () => null;")
    .replace('import { enhanceTooltips } from "./ui-tooltips.mjs";', "const enhanceTooltips = () => null;")
    .replace(
      'import { armorSlot } from "../rules/gear.mjs";',
      'const armorSlot = item => (/helmet/i.test(item?.name ?? "") ? "helmet" : /shield/i.test(item?.name ?? "") ? "shield" : "body");'
    )
    .replace(
      'import { availableIn, historicalCaliber } from "../rules/gear-era.mjs";',
      "const availableIn = () => true;\nconst historicalCaliber = system => ({ caliber: Number(system?.caliber), gadget: false, available: true });"
    )
    .replace('import { campaignRules } from "../rules/campaign-rules.mjs";', "const campaignRules = () => ({});")
    .replace(
      'import { weaponKind } from "../rules/item-order.mjs";',
      'const weaponKind = system => ({ proficiency: system?.proficiency ?? "", proficiencyLabel: "", category: "", label: "", rank: 0 });'
    )
    .replace('import { ensureTemplates } from "../templates/registry.mjs";', "const ensureTemplates = async () => {};")
    .replace(
      'import { fastUpdatePosition } from "./window-position.mjs";',
      "const fastUpdatePosition = (_app, pos, fb) => fb(pos);"
    )
    .replace('"./browser-init.mjs"', JSON.stringify(uiModuleUrl("module/apps/browser-init.mjs")))
    .replace('"../i18n.mjs"', JSON.stringify(i18n))
);
const tooltips = uiModuleUrl("module/apps/ui-tooltips.mjs");

test("unchanged select and text defaults do not count as configured circumstances", async ({ page }) => {
  await page.setContent(
    `<form><select name="mode"><option value="other">Other</option><option value="standard" selected>Standard</option></select><input name="source" value="Existing source" /><input name="volley" type="number" value="1" /></form>`
  );
  await page.evaluate(async url => {
    const { configuredOptions } = await import(url);
    window.countCircumstances = () => configuredOptions(document.querySelector("form"));
  }, uiModuleUrl("module/apps/dialog-sections.mjs"));
  expect(await page.evaluate(() => window.countCircumstances())).toBe(0);
  await page.locator("select").selectOption("other");
  expect(await page.evaluate(() => window.countCircumstances())).toBe(1);
});

test("sheet tabs and legacy NPC/catalog actions support keyboard use exactly once", async ({ page }) => {
  await page.setContent(`<main class="spycraft2 application" id="keyboard-test">
    <nav class="sheet-tabs"><a data-action="tab" data-group="primary" data-tab="play" class="active">Play</a>
      <a data-action="tab" data-group="primary" data-tab="skills">Skills</a>
      <a data-action="tab" data-group="primary" data-tab="gear">Gear</a></nav>
    <section class="tab active" data-group="primary" data-tab="play">Combat</section>
    <section class="tab" data-group="primary" data-tab="skills">Skills panel</section>
    <section class="tab" data-group="primary" data-tab="gear">Gear panel</section>
    <a data-action="rollNpcSkill">Skill check</a><a data-action="select">First Aid Kit</a>
    <a href="https://example.com">Reference</a></main>`);
  await page.evaluate(async url => {
    const root = document.querySelector("main");
    window.clicks = { rollNpcSkill: 0, select: 0 };
    root.addEventListener("click", event => {
      const control = event.target.closest("[data-action]");
      if (!control) return;
      if (control.dataset.action === "tab") {
        root.querySelectorAll("nav a").forEach(tab => tab.classList.toggle("active", tab === control));
      } else window.clicks[control.dataset.action]++;
    });
    const { enhanceTooltips } = await import(url);
    enhanceTooltips(root);
    enhanceTooltips(root);
  }, tooltips);
  const play = page.getByRole("tab", { name: "Play", exact: true });
  await play.focus();
  await play.press("End");
  const gear = page.getByRole("tab", { name: "Gear", exact: true });
  await expect(gear).toBeFocused();
  await expect(gear).toHaveAttribute("aria-selected", "true");
  await expect(play).toHaveAttribute("tabindex", "-1");
  await expect(page.getByRole("tabpanel", { name: "Gear" })).toHaveAttribute("aria-hidden", "false");
  await gear.press("ArrowRight");
  await expect(play).toBeFocused();
  await page.getByRole("button", { name: "Skill check", exact: true }).press("Space");
  await page.getByRole("button", { name: "First Aid Kit", exact: true }).press("Enter");
  expect(await page.evaluate(() => window.clicks)).toEqual({ rollNpcSkill: 1, select: 1 });
  await expect(page.getByRole("link", { name: "Reference" })).not.toHaveAttribute("role", "button");
});

test("keyboard catalog selection restores focus to the matching entry after replacement", async ({ page }) => {
  await page.setContent(
    `<main class="spycraft2 application"><input name="search" /><ul class="browser-list"><li data-uuid="kit-2"><a data-action="select">Kit II</a></li></ul></main>`
  );
  await page.evaluate(async url => {
    class Application {
      element = document.querySelector("main");
      async render() {
        this.element.innerHTML =
          '<input name="search" /><ul class="browser-list"><li data-uuid="kit-1"><a data-action="select">Kit I</a></li><li data-uuid="kit-2"><a data-action="select">Kit II</a></li></ul><aside>Preview loaded</aside>';
        this._onRender({}, {});
      }
      _onRender() {}
    }
    window.debounced = [];
    window.foundry = {
      applications: { api: { ApplicationV2: Application, HandlebarsApplicationMixin: Base => Base } },
      utils: {
        debounce:
          fn =>
          (...args) =>
            window.debounced.push(() => fn(...args))
      }
    };
    const { SpycraftBrowser } = await import(url);
    const browser = new SpycraftBrowser();
    browser._onRender({}, {});
    document.querySelector("input").dispatchEvent(new Event("input", { bubbles: true }));
    await SpycraftBrowser.DEFAULT_OPTIONS.actions.select.call(browser, { detail: 0 }, document.querySelector("a"));
    window.debounced.shift()();
  }, browserSource);
  await expect(page.getByText("Kit II", { exact: true })).toBeFocused();
  await expect(page.getByText("Preview loaded")).toBeVisible();
});

test("required Reach/range declarations stay visible and supplied action/modifier values survive grouping", async ({
  page
}) => {
  await page.setContent(`<dialog open><form><div class="spycraft2-roll-options">
    <label>Target <select name="targetActorUuid"><option value="guard">Guard</option></select></label>
    <fieldset><legend>Reach</legend><label>Adjacency <select name="reachAdjacency"><option value="nonadjacent">Nonadjacent</option></select></label></fieldset>
    <fieldset><legend>Aim and action</legend><label>Action <select name="attackAction"><option value="standard">Standard</option><option value="autofire" selected>Autofire</option></select></label><label><input name="aimed" type="checkbox" checked /> Aim already taken</label></fieldset>
    <label>Range <input type="number" name="distanceFeet" value="20" required /></label>
  </div></form></dialog>`);
  const values = await page.locator("form").evaluate(form => [...new FormData(form)].sort());
  await page.evaluate(async url => {
    const { enhanceAttackDialog } = await import(url);
    enhanceAttackDialog(null, { element: document.querySelector("dialog") });
  }, attackUX);
  await expect(page.locator('.sc2-attack-quick [name="reachAdjacency"]')).toBeVisible();
  await expect(page.locator('.sc2-attack-quick [name="distanceFeet"]')).toHaveAttribute("required", "");
  await expect(page.locator('[name="attackAction"]')).toHaveValue("autofire");
  await expect(page.locator(".sc2-attack-circumstances")).toHaveAttribute("open", "");
  expect(await page.locator("form").evaluate(form => [...new FormData(form)].sort())).toEqual(values);
  await expect(page.locator(".sc2-attack-quick")).toContainText("Range is required");
});

test("catalog arrow keys move through results and retain keyboard focus after redraw", async ({ page }) => {
  await page.setContent(
    '<main class="spycraft2 application"><input name="search"><ul class="browser-list"><li data-uuid="a"><button data-action="select">Alpha</button></li><li data-uuid="b"><button data-action="select">Beta</button></li></ul></main>'
  );
  await page.evaluate(async url => {
    class Application {
      element = document.querySelector("main");
      _attachFrameListeners() {}
      _onRender() {}
    }
    window.foundry = {
      applications: { api: { ApplicationV2: Application, HandlebarsApplicationMixin: Base => Base } },
      utils: { debounce: fn => fn }
    };
    const { SpycraftBrowser } = await import(url);
    const browser = new SpycraftBrowser();
    browser.renderPreview = async () => {};
    browser.selected = "a";
    browser._attachFrameListeners();
    browser._onRender({}, {});
  }, browserSource);
  await page.locator("input").press("ArrowDown");
  await expect(page.getByRole("button", { name: "Alpha" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("button", { name: "Beta" })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(page.getByRole("button", { name: "Alpha" })).toBeFocused();
});

test("catalog keys, row clicks and drags act once however often the whole browser is drawn again", async ({ page }) => {
  await page.setContent('<main class="spycraft2 application"></main>');
  await page.evaluate(async url => {
    window.closes = 0;
    // As Foundry draws it: the frame is built once and takes its listeners once; a full draw replaces what is inside.
    class Application {
      element = document.querySelector("main");
      rendered = true;
      _attachFrameListeners() {}
      _onRender() {}
      async close() {
        window.closes++;
      }
    }
    window.foundry = {
      applications: { api: { ApplicationV2: Application, HandlebarsApplicationMixin: Base => Base } },
      utils: { debounce: fn => fn }
    };
    const { SpycraftBrowser } = await import(url);
    const browser = new SpycraftBrowser();
    browser.renderPreview = async () => {};
    browser.renderResults = async () => {};
    browser._attachFrameListeners();
    // The first draw, then one after each of two Adds: Add of gear leaves the browser open and draws all of it.
    for (let draw = 0; draw < 3; draw++) {
      browser.element.innerHTML = `<input name="search"><ul class="browser-list">${["Alpha", "Beta", "Gamma", "Delta"]
        .map(name => `<li data-uuid="${name[0]}"><button data-action="select">${name}</button></li>`)
        .join("")}</ul>`;
      browser._onRender({}, {});
    }
    window.browser = browser;
  }, browserSource);
  // One row for each press, from Search and from the list.
  await page.locator("input").press("ArrowDown");
  await expect(page.getByRole("button", { name: "Alpha" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("button", { name: "Beta" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("button", { name: "Gamma" })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(page.getByRole("button", { name: "Beta" })).toBeFocused();
  // Escape in a search with words in it clears them and leaves the browser open; the next one closes it.
  await page.locator("input").fill("kit");
  expect(await page.evaluate(() => window.browser.filters.search)).toBe("kit");
  await page.locator("input").press("Escape");
  await expect(page.locator("input")).toHaveValue("");
  expect(await page.evaluate(() => [window.browser.filters.search, window.closes])).toEqual(["", 0]);
  await page.locator("input").press("Escape");
  expect(await page.evaluate(() => window.closes)).toBe(1);
  // A click on a row beside its name is passed to the name once, and a drag writes its data once.
  const counts = await page.evaluate(() => {
    const row = document.querySelector('[data-uuid="B"]');
    let selects = 0;
    row.querySelector("button").addEventListener("click", () => selects++);
    row.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
    const dataTransfer = new DataTransfer();
    const setData = dataTransfer.setData.bind(dataTransfer);
    let writes = 0;
    dataTransfer.setData = (...args) => {
      writes++;
      return setData(...args);
    };
    row.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer }));
    return { selects, writes, data: dataTransfer.getData("text/plain") };
  });
  expect(counts).toEqual({ selects: 1, writes: 1, data: JSON.stringify({ type: "Item", uuid: "B" }) });
});

test("autosave reports pending, newer unsaved edits, failures and successful retry truthfully", async ({ page }) => {
  await page.setContent(
    `<form class="spycraft2 application"><header class="window-header"><h1 class="window-title">Agent</h1></header><input name="system.codename" /></form>`
  );
  await page.evaluate(async url => {
    window.saves = [];
    class Sheet {
      element = document.querySelector("form");
      isEditable = true;
      _onRender() {}
      _processSubmitData() {
        return new Promise((resolve, reject) => window.saves.push({ resolve, reject }));
      }
    }
    const { SaveFeedback } = await import(url);
    window.sheet = new (SaveFeedback(Sheet))();
    window.sheet._onRender();
    window.sheet._onRender();
  }, feedback);
  const status = page.locator(".sc2-save-status");
  await expect(status).toHaveText("Auto-save on");
  await page.locator("input").fill("First edit");
  await expect(status).toHaveText("Unsaved changes");
  await page.evaluate(() => {
    window.pending = window.sheet._processSubmitData().catch(() => {});
  });
  await expect(status).toHaveText("Saving…");
  await page.locator("input").fill("Newer edit");
  await page.evaluate(async () => {
    window.saves.shift().resolve();
    await window.pending;
  });
  await expect(status).toHaveText("Unsaved changes");
  await page.evaluate(() => {
    window.pending = window.sheet._processSubmitData().catch(() => {});
  });
  await page.evaluate(async () => {
    window.saves.shift().reject(new Error("Save failed"));
    await window.pending;
  });
  await expect(status).toHaveText("Not saved — edit again to retry");
  await page.evaluate(() => {
    window.pending = window.sheet._processSubmitData();
  });
  await expect(status).toHaveText("Saving…");
  await page.evaluate(async () => {
    window.saves.shift().resolve();
    await window.pending;
  });
  await expect(status).toHaveText("Saved");
});

test("overlapping saves stay pending until both settle and never hide an unsaved failure", async ({ page }) => {
  await page.setContent(
    `<form class="spycraft2 application"><header class="window-header"><h1 class="window-title">Agent</h1></header><input name="name" /></form>`
  );
  await page.evaluate(async url => {
    window.saves = [];
    class Sheet {
      element = document.querySelector("form");
      isEditable = true;
      _onRender() {}
      _processSubmitData() {
        return new Promise((resolve, reject) => window.saves.push({ resolve, reject }));
      }
    }
    const { SaveFeedback } = await import(url);
    window.sheet = new (SaveFeedback(Sheet))();
    window.sheet._onRender();
    window.first = window.sheet._processSubmitData().catch(() => {});
    window.second = window.sheet._processSubmitData();
  }, feedback);
  await page.evaluate(async () => {
    window.saves[1].resolve();
    await window.second;
  });
  await expect(page.locator(".sc2-save-status")).toHaveText("Saving…");
  await page.evaluate(async () => {
    window.saves[0].reject(new Error("Save failed"));
    await window.first;
  });
  await expect(page.locator(".sc2-save-status")).toHaveText("Not saved — edit again to retry");
});

test("catalog previews omit only a repeated introductory title and retain the description", async ({ page }) => {
  const result = await page.evaluate(async url => {
    class Application {}
    window.foundry = {
      applications: { api: { ApplicationV2: Application, HandlebarsApplicationMixin: Base => Base } }
    };
    const { descriptionBody } = await import(url);
    return [
      descriptionBody("<h3>Weapon Focus</h3><p>Choose a proficiency.</p>", "Weapon Focus"),
      descriptionBody("<p><strong>Weapon Focus</strong>: Choose a proficiency.</p>", "Weapon Focus"),
      descriptionBody("<h3>Other heading</h3><p>Keep this.</p>", "Weapon Focus")
    ];
  }, browserSource);
  expect(result).toEqual([
    "<p>Choose a proficiency.</p>",
    "<p>Choose a proficiency.</p>",
    "<h3>Other heading</h3><p>Keep this.</p>"
  ]);
});

test("choosing a catalog row preserves the list and prepares its preview without another index lookup", async ({
  page
}) => {
  await page.setContent(
    '<main><ul class="browser-list"><li data-uuid="a"><button data-action="select">First</button></li><li data-uuid="b"><button data-action="select">Second</button></li></ul></main>'
  );
  const result = await page.evaluate(async url => {
    class Application {
      element = document.querySelector("main");
      async render(options) {
        this.partsRequested = options.parts;
        return this._prepareContext(options);
      }
    }
    window.foundry = {
      applications: { api: { ApplicationV2: Application, HandlebarsApplicationMixin: Base => Base } }
    };
    window.game = {
      packs: {
        get() {
          throw Error("A selection must not reload the index");
        }
      }
    };
    let reads = 0;
    window.fromUuid = async uuid => {
      reads++;
      return { name: uuid, system: { description: "<p>Details for the chosen entry.</p>" } };
    };
    const { SpycraftBrowser } = await import(url);
    const browser = new SpycraftBrowser();
    browser._resultsContext = {
      rows: [
        { uuid: "a", name: "First" },
        { uuid: "b", name: "Second" }
      ]
    };
    const first = await browser._preparePreview(browser._resultsContext.rows);
    const list = document.querySelector(".browser-list");
    browser.selected = "b";
    const next = await browser.renderPreview();
    return {
      first: first.name,
      next: next.preview.name,
      reads,
      sameList: list === document.querySelector(".browser-list"),
      parts: browser.partsRequested,
      selected: list.querySelector('[aria-current="true"]').textContent
    };
  }, browserSource);
  expect(result).toEqual({
    first: "First",
    next: "Second",
    reads: 2,
    sameList: true,
    parts: ["preview"],
    selected: "Second"
  });
});

test("a redraw matching the saved document clears stale Unsaved changes", async ({ page }) => {
  await page.setContent(
    '<form><header class="window-header"><h1 class="window-title">Agent</h1></header><input name="system.wealthAllocation.possessions" value="0" /></form>'
  );
  await page.evaluate(async url => {
    const { SaveFeedback } = await import(url);
    window.feedbackSheet = new (SaveFeedback(
      class {
        element = document.querySelector("form");
        isEditable = true;
        _onRender() {}
      }
    ))();
    window.feedbackSheet._onRender();
  }, feedback);
  await page.locator("input").fill("1");
  await expect(page.locator(".sc2-save-status")).toHaveText("Unsaved changes");
  await page.evaluate(() => {
    document.querySelector("input").defaultValue = "1";
    window.feedbackSheet._onRender();
  });
  await expect(page.locator(".sc2-save-status")).toHaveText("Saved");
});
