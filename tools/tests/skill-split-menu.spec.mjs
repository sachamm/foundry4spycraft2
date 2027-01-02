/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { test, expect } from "@playwright/test";
import { createEnvironment } from "../lib/hbs-harness.mjs";
import { systemCss } from "../lib/system-css.mjs";
import { serveUiModules } from "../lib/ui-test-module.mjs";
import { pressNextStep } from "../../module/apps/keybindings.mjs";

const css = systemCss();

const EIGHTEEN_SKILLS = [
  {
    key: "acrobatics",
    name: "Acrobatics",
    totalsLabel: "+7",
    hasMenu: true,
    rollLabel: "Acrobatics +7, usual check Balance Check",
    menuLabel: "Acrobatics checks",
    menuTip: "Choose a check"
  },
  {
    key: "analysis",
    name: "Analysis",
    totalsLabel: "+6",
    hasMenu: true,
    rollLabel: "Analysis +6, usual check Examine Media Check",
    menuLabel: "Analysis checks",
    menuTip: "Choose a check"
  },
  {
    key: "athletics",
    name: "Athletics",
    totalsLabel: "+6",
    hasMenu: true,
    rollLabel: "Athletics +6, usual check Climb Check",
    menuLabel: "Athletics checks",
    menuTip: "Choose a check"
  },
  {
    key: "blend",
    name: "Blend",
    totalsLabel: "+4/+7",
    hasMenu: false,
    rollLabel: "Blend +4/+7, usual check Stealth Check"
  },
  {
    key: "bluff",
    name: "Bluff",
    totalsLabel: "+8",
    hasMenu: true,
    rollLabel: "Bluff +8, usual check Deception Check",
    menuLabel: "Bluff checks",
    menuTip: "Choose a check"
  },
  {
    key: "computers",
    name: "Computers",
    totalsLabel: "+9",
    hasMenu: false,
    rollLabel: "Computers +9, usual check Optimize Check"
  },
  {
    key: "cultures",
    name: "Cultures",
    totalsLabel: "+5",
    hasMenu: true,
    rollLabel: "Cultures +5, usual check Communication Check",
    menuLabel: "Cultures checks",
    menuTip: "Choose a check"
  },
  { key: "drive", name: "Drive", totalsLabel: "+7", hasMenu: false, rollLabel: "Drive +7, usual check Maneuver Check" },
  {
    key: "electronics",
    name: "Electronics",
    totalsLabel: "+8",
    hasMenu: true,
    rollLabel: "Electronics +8, usual check Repair Check",
    menuLabel: "Electronics checks",
    menuTip: "Choose a check"
  },
  {
    key: "impress",
    name: "Impress",
    totalsLabel: "+7",
    hasMenu: true,
    rollLabel: "Impress +7, usual check Persuasion Check",
    menuLabel: "Impress checks",
    menuTip: "Choose a check"
  },
  {
    key: "intimidate",
    name: "Intimidate",
    totalsLabel: "+5/+4",
    hasMenu: true,
    rollLabel: "Intimidate +5/+4, usual check Coercion Check",
    menuLabel: "Intimidate checks",
    menuTip: "Choose a check"
  },
  {
    key: "investigation",
    name: "Investigation",
    totalsLabel: "+6",
    hasMenu: true,
    rollLabel: "Investigation +6, usual check Canvass Area Check",
    menuLabel: "Investigation checks",
    menuTip: "Choose a check"
  },
  {
    key: "mechanics",
    name: "Mechanics",
    totalsLabel: "+7",
    hasMenu: true,
    rollLabel: "Mechanics +7, usual check Repair Check",
    menuLabel: "Mechanics checks",
    menuTip: "Choose a check"
  },
  {
    key: "medicine",
    name: "Medicine",
    totalsLabel: "+6",
    hasMenu: true,
    rollLabel: "Medicine +6, usual check First Aid Check",
    menuLabel: "Medicine checks",
    menuTip: "Choose a check"
  },
  {
    key: "notice",
    name: "Notice",
    totalsLabel: "+8",
    hasMenu: false,
    rollLabel: "Notice +8, usual check Awareness Check"
  },
  {
    key: "search",
    name: "Search",
    totalsLabel: "+7",
    hasMenu: false,
    rollLabel: "Search +7, usual check Perception Check"
  },
  {
    key: "sleightOfHand",
    name: "Sleight of Hand",
    totalsLabel: "+7",
    hasMenu: true,
    rollLabel: "Sleight of Hand +7, usual check Conceal Action Check",
    menuLabel: "Sleight of Hand checks",
    menuTip: "Choose a check"
  },
  {
    key: "sneak",
    name: "Sneak",
    totalsLabel: "+8/+6",
    hasMenu: true,
    rollLabel: "Sneak +8/+6, usual check Hide Check",
    menuLabel: "Sneak checks",
    menuTip: "Choose a check"
  }
];

test("18-skill Play pane renders adaptive split chips cleanly at 376px and 560px with >= 28px targets and zero overflow", async ({
  page
}) => {
  const html = createEnvironment().render("systems/spycraft2/templates/actor/play/dashboard.hbs", {
    turnHeading: "Your turn",
    playSkillActionLabel: "Skill…",
    playMoreActionsLabel: "More actions",
    weapons: [],
    playSkills: EIGHTEEN_SKILLS,
    playLabels: { allSkills: "All skills", allSkillsHint: "Open all skills" },
    system: { speed: 30, postureMovement: { prone: false } }
  });

  for (const theme of ["theme-light", "theme-dark"]) {
    for (const width of [376, 560]) {
      await page.setContent(
        `<style>${css} body { margin: 0; }</style><div class="spycraft2 sheet agent application play-mode ${theme}" style="width:${width}px"><div class="window-content" style="padding:8px">${html}</div></div>`
      );
      await expect(page.locator(".dashboard-skills .sc2-split-skill")).toHaveCount(13);
      await expect(page.locator('.dashboard-skills .tool-actions > button[data-action="rollSkill"]')).toHaveCount(5);
      await expect(page.locator('.dashboard-skills .sc2-skill-status[role="status"]')).toHaveCount(1);

      const audit = await page.evaluate(() => {
        const container = document.querySelector(".dashboard-skills .tool-actions");
        const containerRect = container.getBoundingClientRect();
        const buttons = [...container.querySelectorAll("button")];
        const minHeight = Math.min(...buttons.map(b => b.getBoundingClientRect().height));
        const clipped = buttons.filter(b => b.scrollWidth > b.clientWidth + 2).map(b => b.textContent.trim());
        const overflow = container.scrollWidth > containerRect.width + 2;
        return { minHeight, clipped, overflow, count: buttons.length };
      });
      expect(audit.minHeight).toBeGreaterThanOrEqual(28);
      expect(audit.clipped).toEqual([]);
      expect(audit.overflow).toBe(false);
    }
  }
});

test("skill card audit pills and uncollapsed rule-exception banner render visibly outside Details in light and dark themes", async ({
  page
}) => {
  for (const theme of ["theme-light", "theme-dark"]) {
    await page.setContent(`
      <style>${css} body { margin: 0; padding: 8px; }</style>
      <div class="chat-log themed ${theme}" style="width: 300px">
        <li class="chat-message sc2-card">
          <div class="message-content">
            <div class="spycraft2 sc2-audit-strip" role="list" aria-label="Check summary">
              <span class="sc2-modifier-pill sc2-audit-warn" role="listitem">CHA instead of CON</span>
              <span class="sc2-modifier-pill" role="listitem">Quick roll · standard options</span>
            </div>
            <div class="spycraft2 sc2-override-note" role="note">
              <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
              <strong>Rolled with table exception: </strong>Gear Only bypassed.
            </div>
            <details class="spycraft2 sc2-card-details"><summary>Details</summary></details>
          </div>
        </li>
      </div>
    `);
    await expect(page.locator(".sc2-override-note")).toBeVisible();
    await expect(page.locator(".sc2-audit-strip .sc2-modifier-pill")).toHaveCount(2);
    const inDetails = await page.evaluate(() =>
      Boolean(document.querySelector(".sc2-card-details .sc2-override-note"))
    );
    expect(inDetails).toBe(false);
  }
});

test("pressNextStep ignores Shift+Enter originating on skill chips, chevrons, open menus, or micro-popovers", () => {
  const fakeEvent = selectorMatch => ({
    shiftKey: true,
    target: {
      closest: sel => (sel.includes(selectorMatch) ? {} : null)
    }
  });
  expect(pressNextStep("button.sc2-primary-action", { event: fakeEvent('[data-action="rollSkill"]') })).toBe(false);
  expect(pressNextStep("button.sc2-primary-action", { event: fakeEvent('[data-action="openSkillMenu"]') })).toBe(false);
  expect(pressNextStep("button.sc2-primary-action", { event: fakeEvent(".sc2-skill-menu") })).toBe(false);
  expect(pressNextStep("button.sc2-primary-action", { event: fakeEvent(".sc2-skill-micro") })).toBe(false);
});

test("real openSkillCheckMenu and openSkillMicroQuestion operate end-to-end with keyboard nav, Escape focus restore, and cancel-safe Promise semantics", async ({
  page
}) => {
  const moduleUrl = await serveUiModules(page);
  await page.setContent(`
    <style>${css}</style>
    <div class="spycraft2 theme-light" style="padding: 24px">
      <div class="sc2-split-skill">
        <button type="button" id="face" data-action="rollSkill" data-skill="athletics">Athletics +6</button>
        <button type="button" id="chevron" data-action="openSkillMenu" data-skill="athletics" aria-expanded="false">▾</button>
      </div>
    </div>
  `);

  const result = await page.evaluate(async url => {
    window.CONFIG = {
      SPYCRAFT: {
        skills: {
          athletics: {
            name: "Athletics",
            abilities: ["str", "con"],
            checks: [
              {
                id: "climb",
                name: "Climb",
                attributes: ["con"],
                mode: "Active",
                tags: "Gear (Climbing Kit)",
                error: 1
              },
              { id: "swim", name: "Swim", attributes: ["str"], mode: "Active", tags: "", error: 1 }
            ]
          }
        }
      }
    };
    window.game = {
      user: { isGM: false, targets: [] },
      settings: { get: () => false },
      i18n: { localize: s => s }
    };
    const actor = {
      uuid: "Actor.e2e",
      items: [],
      system: {
        abilities: {
          str: { mod: 2 },
          dex: { mod: 1 },
          con: { mod: 3 },
          int: { mod: 0 },
          wis: { mod: 0 },
          cha: { mod: 0 }
        },
        skillTotals: {
          athletics: {
            name: "Athletics",
            ranks: 3,
            ability: "con",
            abilities: ["str", "con"],
            totals: [
              { ability: "str", total: 5, skillBonus: 5, normalSkillBonus: 5, checkPenalty: 0 },
              { ability: "con", total: 6, skillBonus: 6, normalSkillBonus: 6, checkPenalty: 0 }
            ],
            checkTotals: []
          }
        }
      }
    };
    const { openSkillCheckMenu, openSkillMicroQuestion } = await import(url);
    const chevron = document.getElementById("chevron");
    const selections = [];
    openSkillCheckMenu({
      actor,
      skillKey: "athletics",
      anchor: chevron,
      onSelect: sel => selections.push({ id: sel.check.id, quick: sel.quick })
    });
    const menuOpen = Boolean(document.querySelector(".sc2-skill-menu:popover-open"));
    const expandedOpen = chevron.getAttribute("aria-expanded");

    // Shift-click Swim inside the real menu -> quick: true
    const swimBtn = [...document.querySelectorAll(".sc2-skill-menu button.sc2-skill-menu-item")].find(b =>
      b.textContent.includes("Swim")
    );
    swimBtn.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, shiftKey: true }));
    const menuClosedAfterPick = !document.querySelector(".sc2-skill-menu:popover-open");

    // Reopen and dismiss with Escape -> restores focus to chevron
    openSkillCheckMenu({ actor, skillKey: "athletics", anchor: chevron, onSelect: () => {} });
    const panel = document.querySelector(".sc2-skill-menu:popover-open");
    panel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    const focusRestoredToChevron = document.activeElement === chevron;

    // P2 #7: openSkillMicroQuestion returns a Promise resolving to null on Escape cancel (never early truthy).
    let answeredCalls = 0;
    const cancelPromise = openSkillMicroQuestion({
      actor,
      skillKey: "athletics",
      anchor: document.getElementById("face"),
      defaults: {
        check: window.CONFIG.SPYCRAFT.skills.athletics.checks[0],
        ability: "con",
        gear: { gearStatuses: { "climbing kit": "unknown" } },
        microQuestion: {
          kind: "gear",
          requirement: "Climbing Kit",
          requirementKey: "climbing kit",
          only: false,
          consumable: false
        }
      },
      onAnswer: () => {
        answeredCalls++;
        return { posted: true };
      }
    });
    const microPanel = document.querySelector(".sc2-skill-micro:popover-open");
    const focusedHeading = document.activeElement?.classList.contains("sc2-skill-micro-title");
    microPanel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    const cancelValue = await cancelPromise;

    // Answering resolves the Promise to the completed roll result.
    let capturedPatch = null;
    const answerPromise = openSkillMicroQuestion({
      actor,
      skillKey: "athletics",
      anchor: document.getElementById("face"),
      defaults: {
        check: window.CONFIG.SPYCRAFT.skills.athletics.checks[0],
        ability: "con",
        gear: { gearStatuses: { "climbing kit": "unknown" } },
        microQuestion: {
          kind: "gear",
          requirement: "Climbing Kit",
          requirementKey: "climbing kit",
          only: false,
          consumable: false
        }
      },
      onAnswer: patch => {
        capturedPatch = patch;
        return { postedId: "msg-933" };
      }
    });
    const haveItBtn = [...document.querySelectorAll(".sc2-skill-micro .sc2-skill-micro-actions button")].find(b =>
      b.textContent.includes("Have it")
    );
    haveItBtn.click();
    const answerValue = await answerPromise;

    return {
      menuOpen,
      expandedOpen,
      selections,
      menuClosedAfterPick,
      focusRestoredToChevron,
      focusedHeading,
      answeredCalls,
      cancelValue,
      capturedPatch,
      answerValue
    };
  }, moduleUrl("module/apps/skill-menu.mjs"));

  expect(result.menuOpen).toBe(true);
  expect(result.expandedOpen).toBe("true");
  expect(result.selections).toEqual([{ id: "swim", quick: true }]);
  expect(result.menuClosedAfterPick).toBe(true);
  expect(result.focusRestoredToChevron).toBe(true);
  expect(result.focusedHeading).toBe(true);
  expect(result.answeredCalls).toBe(0);
  expect(result.cancelValue).toBeNull();
  expect(result.capturedPatch?.gearStatus).toBe("available");
  expect(result.capturedPatch?.gearConfirmed).toBe(true);
  expect(result.answerValue).toEqual({ postedId: "msg-933" });
});

test("enhanceSkillDialog mounts baseErrorOverride for all four variable-error checks keyed by skill:check", async ({
  page
}) => {
  const moduleUrl = await serveUiModules(page);
  await page.setContent(`<!doctype html><html><body><div id="host"></div></body></html>`);
  const results = await page.evaluate(async url => {
    window.game = {
      user: { isGM: false },
      settings: { get: () => false },
      i18n: { localize: s => s }
    };
    const { enhanceSkillDialog } = await import(url);
    const cases = [
      { skillKey: "analysis", check: { id: "decipher", name: "Decipher", attributes: ["int"], mode: "Secret" } },
      { skillKey: "bureaucracy", check: { id: "bribe", name: "Bribe", attributes: ["cha"], mode: "Active" } },
      { skillKey: "streetwise", check: { id: "bribe", name: "Bribe", attributes: ["cha"], mode: "Active" } },
      { skillKey: "falsify", check: { id: "cover-up", name: "Cover Up", attributes: ["wis"], mode: "Secret" } },
      { skillKey: "bluff", check: { id: "bribe", name: "Bribe", attributes: ["cha"], mode: "Active" } }
    ];
    const out = [];
    for (const c of cases) {
      const host = document.getElementById("host");
      host.innerHTML = `
        <form class="dialog-form">
          <div class="spycraft2-roll-options">
            <label>Check <select name="check"><option value="${c.check.id}" selected>${c.check.name}</option></select></label>
            <label>Ability <select name="ability"><option value="${c.check.attributes[0]}" selected>${c.check.attributes[0].toUpperCase()}</option></select></label>
            <p class="hint sc2-custom-ability-note" hidden></p>
            <template data-sc2-var-error>
              <label class="sc2-var-error-field">Base error <input type="number" name="baseErrorOverride" /></label>
            </template>
          </div>
          <div class="form-footer"><button type="submit" data-action="ok">Roll</button></div>
        </form>
      `;
      const form = host.querySelector("form");
      enhanceSkillDialog(null, { element: form }, [c.check], { keepCheck: true, skillKey: c.skillKey });
      out.push({
        key: `${c.skillKey}:${c.check.id}`,
        mounted: Boolean(form.querySelector('input[name="baseErrorOverride"]'))
      });
    }
    return out;
  }, moduleUrl("module/apps/skill-dialog-ux.mjs"));

  expect(results).toEqual([
    { key: "analysis:decipher", mounted: true },
    { key: "bureaucracy:bribe", mounted: true },
    { key: "streetwise:bribe", mounted: true },
    { key: "falsify:cover-up", mounted: true },
    { key: "bluff:bribe", mounted: false }
  ]);
});

test("gearLocation micro-popover previews cleared missing-gear penalty for Not here button", async ({ page }) => {
  const moduleUrl = await serveUiModules(page);
  await page.setContent(`
    <style>${css}</style>
    <div class="spycraft2 theme-light" style="padding: 24px">
      <button type="button" id="anchor" data-action="rollSkill" data-skill="electronics">Electronics +6</button>
    </div>
  `);
  const labels = await page.evaluate(async url => {
    window.CONFIG = {
      SPYCRAFT: {
        skills: {
          electronics: {
            name: "Electronics",
            abilities: ["int"],
            checks: [
              {
                id: "repair",
                name: "Repair",
                attributes: ["int"],
                mode: "Active",
                tags: "Gear (Electronics Kit)",
                error: 1
              }
            ]
          }
        }
      }
    };
    window.game = {
      user: { isGM: false, targets: [] },
      settings: { get: () => false },
      i18n: { localize: s => s }
    };
    const kit = {
      id: "kit-3",
      name: "Electronics Kit III",
      type: "gear",
      system: {
        kitType: "electronics",
        kitGrade: 3,
        kitPortable: false,
        kitLocation: "Safe House",
        quantity: 1
      }
    };
    const actor = {
      uuid: "Actor.elec",
      items: [kit],
      system: {
        abilities: {
          str: { mod: 0 },
          dex: { mod: 0 },
          con: { mod: 0 },
          int: { mod: 2 },
          wis: { mod: 0 },
          cha: { mod: 0 }
        },
        skillTotals: {
          electronics: {
            name: "Electronics",
            ranks: 4,
            ability: "int",
            abilities: ["int"],
            totals: [{ ability: "int", total: 6, skillBonus: 6, normalSkillBonus: 6, checkPenalty: 0 }],
            checkTotals: []
          }
        }
      }
    };
    const { openSkillMicroQuestion } = await import(url);
    const check = window.CONFIG.SPYCRAFT.skills.electronics.checks[0];
    const p = openSkillMicroQuestion({
      actor,
      skillKey: "electronics",
      anchor: document.getElementById("anchor"),
      defaults: {
        check,
        ability: "int",
        gear: { gearItem: kit, gearStatus: "unknown", requiresLocationPrompt: true },
        microQuestion: {
          kind: "gearLocation",
          itemId: "kit-3",
          itemName: "Electronics Kit III",
          kitLocation: "Safe House",
          requirement: "Electronics Kit",
          requirementKey: "electronics-kit",
          only: false
        }
      },
      onAnswer: () => null
    });
    const texts = [...document.querySelectorAll(".sc2-skill-micro .sc2-skill-micro-actions button")].map(b =>
      b.textContent.trim()
    );
    document.querySelector(".sc2-skill-micro")?.hidePopover?.();
    await p;
    return texts;
  }, moduleUrl("module/apps/skill-menu.mjs"));

  expect(labels.some(t => /At Safe House.*(\+8|\+7|\+6)/.test(t))).toBe(true);
  expect(labels.some(t => /Not here.*\+2/.test(t))).toBe(true);
});
