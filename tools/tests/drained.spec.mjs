import { test, expect } from "@playwright/test";
import { systemCss } from "../lib/system-css.mjs";
import { createEnvironment } from "../lib/hbs-harness.mjs";
import { uiModuleUrl } from "../lib/ui-test-module.mjs";
import { drainedEffectFields } from "../../module/apps/drained-effects.mjs";
import { optionsMarkup } from "../../module/apps/dialog-kit.mjs";
import { mentalLeapState } from "../../module/rules/mental-leap.mjs";
import { combatToolVisibility } from "../../module/sheets/agent-ux.mjs";
const css = systemCss(),
  environment = createEnvironment();

test("Combat Expertise keeps its penalty explanation visible when its feat is suspended", async ({ page }) => {
  const label =
    "Combat Expertise: Defense bonus suspended while Drained. The original −3 attack/skill penalty remains.";
  const system = {
    combatExpertiseState: { active: true, suspended: true, penalty: 3, dodgeBonus: 0, suspensionLabel: label }
  };
  const html = environment.render("systems/spycraft2/templates/actor/agent-main.hbs", {
    tab: { cssClass: "active" },
    playLabels: {},
    combatTools: combatToolVisibility(system),
    system
  });
  await page.setContent(`<style>${css}</style><div class="spycraft2 sheet agent" style="width:600px">${html}</div>`);
  await page.locator("details").evaluateAll(elements => elements.forEach(e => (e.open = true)));
  await expect(page.getByText(label, { exact: true })).toBeVisible();
});

test("an ongoing rage remains endable after its feat is suspended, without offering another activation", async ({
  page
}) => {
  const context = {
    berserker: { ongoingOnly: true },
    system: {
      berserkerRageState: {
        active: true,
        record: { id: "original" },
        remaining: 4,
        bonusSuspended: true,
        suspensionLabel: "The rage's attribute bonus is suspended while Drained."
      }
    }
  };
  const html = environment.render("systems/spycraft2/templates/actor/play/combat-defense.hbs", context);
  await page.setContent(`<style>${css}</style><div class="spycraft2 sheet agent" style="width:600px">${html}</div>`);
  await page.locator("details").evaluateAll(elements => elements.forEach(e => (e.open = true)));
  await expect(page.locator('[data-action="endBerserkerRage"]')).toBeVisible();
  await expect(page.locator('[data-action="enterBerserkerRage"]')).toHaveCount(0);
  await expect(
    page.getByText("The rage's attribute bonus is suspended while Drained.", { exact: false })
  ).toBeVisible();
});

test("Intense Stance suspension stays visible after the initiating feat is lost", async ({ page }) => {
  const label = "Intense Stance: bonus suspended while Drained. The declared holding round still applies.";
  const system = { intenseStanceState: { holding: false, bonus: 0, suspended: true, suspensionLabel: label } };
  const html = environment.render("systems/spycraft2/templates/actor/agent-main.hbs", {
    tab: { cssClass: "active" },
    playLabels: {},
    combatTools: combatToolVisibility(system),
    system
  });
  await page.setContent(`<style>${css}</style><div class="spycraft2 sheet agent" style="width:600px">${html}</div>`);
  await page.locator("details").evaluateAll(elements => elements.forEach(e => (e.open = true)));
  await expect(page.getByText(label, { exact: true })).toBeVisible();
  await expect(page.locator('[data-action="declareIntenseStance"]')).toHaveCount(0);
});

test("a suspended Mental Leap shows its remaining time and keeps the early-end action", async ({ page }) => {
  const system = {
    worldTime: 18,
    mentalLeaps: [{ id: "original", ability: "int", bonus: 5, sourceLevel: 9, session: "s", startedAt: 0 }],
    drainedBenefitPolicy: {
      levels: 1,
      timedBenefitSuspensions: [{ kind: "mentalLeap", id: "original", untilLosses: 1 }]
    }
  };
  system.mentalLeapState = mentalLeapState(system);
  const html = environment.render("systems/spycraft2/templates/actor/play/reference-abilities.hbs", {
    system,
    playLabels: {}
  });
  await page.setContent(`<style>${css}</style><div class="spycraft2 sheet agent" style="width:600px">${html}</div>`);
  await page.locator("details").evaluateAll(elements => elements.forEach(e => (e.open = true)));
  const line = page.getByText("Mental Leap: suspended while Drained; 42 seconds remain.", { exact: false });
  await expect(line).toBeVisible();
  await expect(page.locator('[data-action="endMentalLeap"]')).toHaveAttribute("data-record-id", "original");
  expect(await page.locator('[data-action="endMentalLeap"]').locator("..").textContent()).not.toMatch(/\+5/);
});

for (const theme of ["light", "dark"])
  test(`Drained effect choices identify the item and preserve corrections in ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const actor = {
      flags: {},
      allApplicableEffects: () => [
        { uuid: "Actor.test.ActiveEffect.first", name: "Heightened awareness", changes: [{}], toObject: () => ({}) },
        {
          uuid: "Actor.test.Item.kit.ActiveEffect.second",
          name: "Enhanced protection",
          parent: { documentName: "Item", name: "Field kit" },
          changes: [{}],
          toObject: () => ({})
        }
      ]
    };
    const content = optionsMarkup({ fields: drainedEffectFields(actor, 2) });
    await page.setContent(
      `<style>${css}.application{position:fixed;left:100px;top:40px;width:560px;display:flex;flex-direction:column}.window-content{padding:12px}.standard-form{display:flex;flex-direction:column}</style><dialog open class="application spycraft2 sc2-dialog theme-${theme}"><header class="window-header">Apply Drained</header><div class="window-content"><form class="standard-form"><div class="dialog-content">${content}</div><footer class="form-footer"><button type="button" data-action="ok">Apply Drained</button><button type="button" data-action="cancel">Cancel</button></footer></form></div></dialog>`
    );
    await page.evaluate(async url => {
      const { holdUntilValid } = await import(url);
      holdUntilValid(document.querySelector("dialog"), values =>
        values.drainedEffect0 && values.drainedEffect1 ? null : "Choose a treatment for both effects."
      );
    }, uiModuleUrl("module/apps/hold-until-valid.mjs"));
    const first = page.getByRole("combobox", { name: "Heightened awareness" }),
      second = page.getByRole("combobox", { name: "Field kit: Enhanced protection" });
    await first.selectOption("1");
    await page.getByRole("button", { name: "Apply Drained", exact: true }).click();
    await expect(page.getByRole("alert")).toHaveText("Choose a treatment for both effects.");
    await expect(first).toHaveValue("1");
    await second.focus();
    await page.keyboard.press("Home");
    await page.keyboard.press("ArrowDown");
    await expect(second).toHaveValue("0");
    await expect(page.getByRole("button", { name: "Apply Drained", exact: true })).toBeInViewport();
    expect(await page.locator("dialog").evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
  });

for (const theme of ["light", "dark"])
  test(`NPC condition tools and pinned health remain usable in a narrow ${theme} sheet`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const html = environment.render("systems/spycraft2/templates/actor/npc-sheet.hbs", {
      actor: { name: "Condition review NPC" },
      editable: true,
      editMode: true,
      system: {
        npcProfile: { enabled: true },
        npcBuild: { xp: 120 },
        effectiveThreatLevel: 10,
        bab: 10,
        defense: { total: 24 },
        initiative: { total: 8 },
        defenseExtras: { misc: 1, dodge: 3 }
      },
      healthChip: "vitality 120/120 · wounds 18/18",
      saves: [
        { label: "Fortitude", total: 10 },
        { label: "Reflex", total: 12 },
        { label: "Will", total: 9 }
      ],
      npcConditions: { speed: 15, canRun: false, fatigue: true, fatigueRest: true }
    });
    await page.setContent(
      `<style>${css} body { margin: 0; } main.application { width: 480px; height: 660px; margin: 8px; display: flex; flex-direction: column; overflow: hidden; } main.application > .window-content { display: block; flex: 1; min-height: 0; overflow: auto; padding: 12px; }</style><main class="application spycraft2 sheet actor npc theme-${theme}"><div class="window-content">${html}</div></main>`
    );
    const health = page.locator(".npc-pinned-health");
    const grid = page.locator(".npc-pinned");
    expect((await health.boundingBox()).width).toBeGreaterThan((await grid.boundingBox()).width * 0.8);
    expect((await grid.boundingBox()).height).toBeLessThan(210);
    const tools = page.locator(".npc-condition-tools");
    await tools.locator("summary").click();
    await expect(tools).toContainText("Speed: 15 ft.");
    await expect(tools).toContainText("Run is unavailable");
    const last = tools.locator('[data-action="completeFatigueRest"]');
    await last.scrollIntoViewIfNeeded();
    await last.focus();
    await expect(last).toBeFocused();
    const box = await last.boundingBox();
    expect(box.y + box.height).toBeLessThanOrEqual(680);
    expect(box.y).toBeGreaterThan((await grid.boundingBox()).y + (await grid.boundingBox()).height);
    await expect(tools.locator('[data-action="completeMentalLeapSleep"]')).toHaveCount(0);
    expect(await tools.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  });

for (const theme of ["light", "dark"])
  for (const state of ["held", "pending", "review", "observer"])
    test(`NPC grapple ${state} controls respect ownership and fit in ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 720 });
      const owner = state !== "observer",
        html = environment.render("systems/spycraft2/templates/actor/parts/hazards.hbs", {
          hazards: {},
          npcRestraints: {
            held: state === "held" || state === "observer",
            canEscape: owner && state === "held",
            needsReview: state === "review",
            canReview: owner && state === "review",
            pending: state === "pending" ? [{ messageUuid: "ChatMessage.original", maximum: 30 }] : []
          }
        });
      await page.setContent(
        `<style>${css} main.application { width: 560px; height: 660px; display: flex; flex-direction: column; overflow: hidden; } .window-content { overflow: auto; padding: 12px; }</style><main class="application spycraft2 sheet actor npc theme-${theme}"><div class="window-content">${html}</div></main>`
      );
      await expect(page.locator('[data-action="escapeRestraint"]')).toHaveCount(state === "held" ? 1 : 0);
      await expect(page.locator('[data-action="reviewRestraintRelease"]')).toHaveCount(state === "review" ? 1 : 0);
      await expect(page.locator('[data-action="confirmRestraintEscapeMove"]')).toHaveCount(state === "pending" ? 1 : 0);
      if (state === "pending")
        await expect(page.locator('[data-action="confirmRestraintEscapeMove"]')).toHaveAttribute(
          "data-message-uuid",
          "ChatMessage.original"
        );
      const button = page.locator(".hazard button").last();
      if (owner) {
        await button.scrollIntoViewIfNeeded();
        await button.focus();
        await expect(button).toBeFocused();
        const rect = await button.boundingBox();
        expect(rect.y + rect.height).toBeLessThanOrEqual(680);
      } else await expect(page.locator(".hazard button")).toHaveCount(0);
    });
for (const theme of ["light", "dark"])
  for (const state of ["current", "review", "pending", "player"]) {
    test(`Drained ${state} controls respect ownership and remain reachable in ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 720 });
      const gc = state !== "player",
        html = environment.render("systems/spycraft2/templates/actor/parts/hazards.hbs", {
          hazards: {},
          drained: {
            levels: 1,
            effectiveLevel: 4,
            needsReview: state === "review",
            canApply: gc,
            canReview: gc,
            canRoll: gc && state === "current",
            pending: state === "pending" ? [{ mission: "previous-mission", dc: 20, state: "needsReview" }] : []
          }
        });
      await page.setContent(`<style>${css}
        body { margin: 0; } main.application { width: 560px; height: 660px; margin: 8px; display: flex; flex-direction: column; overflow: hidden; }
        main.application > .window-content { display: block; flex: 1; min-height: 0; overflow: auto; padding: 12px; }
        </style><main class="application spycraft2 sheet actor agent theme-${theme}"><div class="window-content">${html}</div></main>`);
      const region = page.locator(".hazards > section").first();
      await expect(region.getByRole("heading", { name: "Drained", exact: true })).toBeVisible();
      await expect(region.locator('[data-action="applyDrained"]')).toHaveCount(gc ? 1 : 0);
      await expect(region.locator('[data-action="rollDrainedRecovery"]')).toHaveCount(state === "current" ? 1 : 0);
      await expect(region.locator('[data-action="reviewDrainedRecovery"]')).toHaveCount(state === "pending" ? 1 : 0);
      if (state === "pending")
        await expect(region.locator('[data-action="reviewDrainedRecovery"]')).toHaveAttribute(
          "data-mission",
          "previous-mission"
        );
      if (gc) {
        const last = region.getByRole("button").last();
        await last.scrollIntoViewIfNeeded();
        await last.focus();
        await expect(last).toBeFocused();
        const rect = await last.boundingBox();
        expect(rect.y + rect.height).toBeLessThanOrEqual(680);
      } else await expect(region.getByRole("button")).toHaveCount(0);
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    });
  }

for (const theme of ["light", "dark"])
  for (const state of ["current", "review", "pending", "player"]) {
    test(`NPC Drained ${state} controls respect ownership and fit in ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 720 });
      const gc = state !== "player",
        html = environment.render("systems/spycraft2/templates/actor/parts/hazards.hbs", {
          hazards: {},
          npcDrained: {
            count: 2,
            gradeLosses: 2,
            effectiveLevel: 8,
            baseLevel: 10,
            specialLosses: true,
            manualStats: true,
            needsReview: state === "review",
            canApply: gc,
            canReview: gc,
            canRoll: gc && state === "current",
            losses: [{ source: "Original stress save", quality: "Damage Resistance" }],
            pending: state === "pending" ? [{ mission: "previous-mission", dc: 25, state: "needsReview" }] : []
          }
        });
      await page.setContent(
        `<style>${css} body { margin: 0; } main.application { width: 560px; height: 660px; margin: 8px; display: flex; flex-direction: column; overflow: hidden; } main.application > .window-content { display: block; flex: 1; min-height: 0; overflow: auto; padding: 12px; }</style><main class="application spycraft2 sheet actor npc theme-${theme}"><div class="window-content">${html}</div></main>`
      );
      const region = page.locator(".npc-drained");
      await expect(region.getByRole("heading", { name: "Drained", exact: true })).toBeVisible();
      await expect(region.locator('[data-action="applyNpcDrained"]')).toHaveCount(gc ? 1 : 0);
      await expect(region.locator('[data-action="rollDrainedRecovery"]')).toHaveCount(state === "current" ? 1 : 0);
      await expect(region.locator('[data-action="reviewDrainedRecovery"]')).toHaveCount(state === "pending" ? 1 : 0);
      if (gc) {
        const last = region.getByRole("button").last();
        await last.scrollIntoViewIfNeeded();
        await last.focus();
        await expect(last).toBeFocused();
        const rect = await last.boundingBox();
        expect(rect.y + rect.height).toBeLessThanOrEqual(680);
      } else await expect(region.getByRole("button")).toHaveCount(0);
      expect(await region.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    });
  }

test("Superior Cover explains its suspended DR after its feat is lost", async ({ page }) => {
  const label = "Superior Cover: DR suspended while Drained. The original −2 attack/skill penalty remains.";
  const system = {
    superiorCover: { id: "original" },
    superiorCoverState: { active: true, suspended: true, penalty: 2, dr: 0, dueRound: 6, suspensionLabel: label }
  };
  const html = environment.render("systems/spycraft2/templates/actor/agent-main.hbs", {
    tab: { cssClass: "active" },
    playLabels: {},
    combatTools: combatToolVisibility(system),
    system
  });
  await page.setContent(`<style>${css}</style><div class="spycraft2 sheet agent" style="width:600px">${html}</div>`);
  await page.locator("details").evaluateAll(elements => elements.forEach(e => (e.open = true)));
  await expect(page.getByText(label, { exact: true })).toBeVisible();
  await expect(page.locator('[data-action="reviewSuperiorCover"]')).toBeVisible();
});

test("suspended final attacks keep their penalty visible and hide the attack button", async ({ page }) => {
  const label = "Final attacks suspended while Drained. The original −4 attack/skill penalty remains.";
  const system = {
    dartingStyle: { id: "original" },
    dartingStyleState: {
      active: true,
      suspended: true,
      penalty: 4,
      extraAttacks: 2,
      dueRound: 6,
      suspensionLabel: label
    }
  };
  const html = environment.render("systems/spycraft2/templates/actor/agent-main.hbs", {
    tab: { cssClass: "active" },
    playLabels: {},
    combatTools: combatToolVisibility(system),
    system,
    dartingFinalAttack: { remaining: 0 }
  });
  await page.setContent(`<style>${css}</style><div class="spycraft2 sheet agent" style="width:600px">${html}</div>`);
  await page.locator("details").evaluateAll(elements => elements.forEach(e => (e.open = true)));
  await expect(page.getByText(label, { exact: true })).toBeVisible();
  await expect(page.locator('[data-action="takeDartingFinalAttack"]')).toHaveCount(0);
});

test("two-weapon suspension keeps its explanation visible and hides the final attack", async ({ page }) => {
  const label = "Two-weapon final attacks suspended while Drained. The original penalty and expiry still apply.";
  const system = {
    twoWeaponStyle: { id: "original" },
    twoWeaponStyleState: {
      active: true,
      suspended: true,
      penalty: 4,
      skillPenalty: 4,
      extraAttacks: 2,
      dueRound: 6,
      suspensionLabel: label
    }
  };
  const html = environment.render("systems/spycraft2/templates/actor/agent-main.hbs", {
    tab: { cssClass: "active" },
    playLabels: {},
    combatTools: combatToolVisibility(system),
    system,
    twoWeaponFinalAttack: { remaining: 0, used: 1, limit: 0 }
  });
  await page.setContent(`<style>${css}</style><div class="spycraft2 sheet agent" style="width:600px">${html}</div>`);
  await page.locator("details").evaluateAll(elements => elements.forEach(e => (e.open = true)));
  await expect(page.getByText(label, { exact: true })).toBeVisible();
  await expect(page.locator('[data-action="takeTwoWeaponFinalAttack"]')).toHaveCount(0);
});
