/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { test, expect } from "@playwright/test";
import { systemCss } from "../lib/system-css.mjs";
import { readFileSync } from "node:fs";
import { uiModuleUrl } from "../lib/ui-test-module.mjs";
import { createEnvironment } from "../lib/hbs-harness.mjs";
import { grappleCircumstancesContent } from "../../module/rules/grapple-check.mjs";
const sheetUX = readFileSync(new URL("../../module/sheets/agent-ux.mjs", import.meta.url), "utf8");
const skillUX = readFileSync(new URL("../../module/apps/skill-dialog-ux.mjs", import.meta.url), "utf8");
const css = systemCss();

for (const theme of ["light", "dark"])
  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 640, height: 360 }
  ])
    test(`notifications leave setup and turn controls visible in ${theme} at ${viewport.width}×${viewport.height}`, async ({
      page
    }) => {
      await page.setViewportSize(viewport);
      await page.setContent(`<style>
        #notifications{position:fixed;top:10vh;width:100%;margin:0;padding:0 20%;display:flex;flex-direction:column;list-style:none;pointer-events:none;box-sizing:border-box}
        .notification{padding:12px;pointer-events:auto}.controls{position:fixed;top:64px;left:20%;height:80px}
        ${css}</style><body class="theme-${theme}"><div class="spycraft2 controls"><nav class="creation-track"><button>Next setup step</button></nav><div class="gc-turn-bar"><button>Next turn</button></div></div>
        <ol id="notifications"><li class="notification">Review this setup choice before continuing.</li></ol></body>`);
      const toast = await page.locator(".notification").boundingBox();
      for (const name of ["Next setup step", "Next turn"]) {
        const control = await page.getByRole("button", { name, exact: true }).boundingBox();
        expect(toast.y).toBeGreaterThanOrEqual(control.y + control.height);
        await page.getByRole("button", { name, exact: true }).click();
      }
      expect(toast.y + toast.height).toBeLessThan(viewport.height);
    });

test("forte fields retain usable width in a narrow Training column and contact grade has a specific name", async ({
  page
}) => {
  const context = {
    editMode: true,
    system: {
      skillFortes: [{ skill: "drive", focus: "Standard", forte: "Heavy vehicles" }],
      contacts: [{ name: "Sam", rank: 2 }]
    },
    forteSkills: { drive: "Drive" },
    contactGrades: { 1: "I", 2: "II" },
    skillForteSkillLabel: "Skill for this forte",
    skillForteFocusLabel: "Owned focus for this forte",
    skillForteLabel: "Forte specialization",
    contactGradeLabel: "Contact grade"
  };
  const html = createEnvironment().render("systems/spycraft2/templates/actor/agent-training.hbs", context);
  await page.setContent(
    `<style>${css}</style><div class="spycraft2 sheet agent edit-mode" style="width:520px">${html}</div>`
  );
  const focus = page.getByRole("textbox", { name: "Owned focus for this forte" });
  const forte = page.getByRole("textbox", { name: "Forte specialization" });
  expect((await forte.boundingBox()).width).toBeGreaterThan(140);
  expect((await forte.boundingBox()).y).toBeGreaterThan((await focus.boundingBox()).y);
  await expect(forte).toHaveValue("Heavy vehicles");
  await expect(page.getByRole("combobox", { name: "Contact grade" })).toBeVisible();
});

test("the Dossier folds its rare and GC-ruled fields, opening the fold once one holds a value (NP1-12)", async ({
  page
}) => {
  const render = correctionsSet =>
    createEnvironment().render("systems/spycraft2/templates/actor/agent-training.hbs", {
      editMode: true,
      system: { relinquishedInterests: correctionsSet ? 1 : 0, skillFortes: [], contacts: [] },
      correctionsSet
    });
  for (const set of [false, true]) {
    await page.setContent(`<style>${css}</style><div class="spycraft2 sheet agent edit-mode">${render(set)}</div>`);
    const fold = page.locator("details.sc2-corrections");
    await expect(fold).toHaveCount(1);
    expect(await fold.evaluate(el => el.open)).toBe(set);
    // All three rare fields sit inside it, none outside.
    for (const name of [
      "system.relinquishedInterests",
      "system.crossroadsTitle",
      "system.startingIntelligenceModifier"
    ])
      expect(await page.locator(`[name="${name}"]`).evaluate(el => !!el.closest("details.sc2-corrections"))).toBe(true);
  }
});

test("compact Play keeps its turn pane beside a scrolling rail", async ({ page }) => {
  await page.setContent(`<style>${css}*{box-sizing:border-box}.application{width:640px;height:650px;display:flex;flex-direction:column}.window-content{flex:1;min-height:0}.window-header{height:40px}</style>
    <div class="application spycraft2 sheet agent play-mode"><header class="window-header">Agent</header><form class="window-content">
    <aside class="sheet-rail"><div style="min-height:1400px">Health and dice</div></aside><nav class="sheet-tabs">Play</nav>
    <section class="tab active"><button>End turn</button><div style="height:1400px"></div></section></form></div>`);
  const rail = await page.locator(".sheet-rail").boundingBox(),
    turn = await page.getByRole("button", { name: "End turn" }).boundingBox();
  expect(turn.x).toBeGreaterThan(rail.x + rail.width);
  expect(turn.y).toBeLessThan(160);
  expect(await page.locator(".sheet-rail").evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
  expect(await page.locator(".window-content").evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
});

test("skill filters retain the Pts column and wide editing stays within its scrolling table", async ({ page }) => {
  const context = {
    editMode: true,
    skillLevel: 1,
    system: { classSkillPicks: {} },
    skills: ["A very long skill name to exercise column sizing", "Bluff"].map((name, index) => ({
      name,
      key: `skill${index}`,
      points: 1,
      ranks: 1,
      maxRanks: 4,
      purchaseMaxRanks: 4,
      historicalRanks: 1,
      classAtLevel: true,
      totals: [{ total: 3, rollLabel: `Roll ${name}` }]
    }))
  };
  const html = createEnvironment().render("systems/spycraft2/templates/actor/agent-skills.hbs", context, {
    root: context
  });
  await page.setContent(
    `<style>${css}</style><div class="spycraft2 sheet agent edit-mode" style="width:520px">${html}</div>`
  );
  const points = page.locator('[name="skillpts.skill1"]'),
    before = await points.boundingBox();
  await page
    .locator("tr[data-skill-name]")
    .first()
    .evaluate(row => (row.hidden = true));
  expect((await points.boundingBox()).x).toBe(before.x);
  const box = await page.locator(".skills-table-wrap").boundingBox();
  expect(box.width).toBeLessThanOrEqual(520);
  expect(await page.locator(".skills-table-wrap").evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
});

test("in Play the skill pin keeps its own column, so skill rows stay one line at 640px (XP3-05)", async ({ page }) => {
  const names = ["Sleight of Hand", "Electronics", "Investigation", "Sense Motive", "Bureaucracy", "Notice"];
  const context = {
    editMode: false,
    system: { classSkillPicks: {} },
    skills: names.map((name, index) => ({
      name,
      key: `skill${index}`,
      // Untrained skills carry the pin that adds them to Play.
      ranks: 0,
      maxRanks: 4,
      abilityLabel: "WIS",
      focus: index % 2 === 0,
      totals: [{ total: 9, rollLabel: `Roll ${name}` }],
      threatLabel: "20",
      capLabel: "None"
    }))
  };
  const html = createEnvironment().render("systems/spycraft2/templates/actor/agent-skills.hbs", context, {
    root: context
  });
  await page.setViewportSize({ width: 640, height: 600 });
  await page.setContent(
    `<style>${css}</style><div class="spycraft2 application sheet agent play-mode" style="width:440px">${html}</div>`
  );
  const rows = await page.locator("tbody tr").evaluateAll(list =>
    list.map(row => {
      const name = row.querySelector('th button[data-action="rollSkill"]').getBoundingClientRect(),
        pin = row.querySelector(".sc2-pin-skill").getBoundingClientRect();
      return { name, pin, height: row.getBoundingClientRect().height };
    })
  );
  for (const { name, pin, height } of rows) {
    // The pin sits beside the name, never under it, and the row keeps one line's height.
    expect(pin.top).toBeLessThan(name.bottom);
    expect(pin.left).toBeGreaterThanOrEqual(name.right - 1);
    // One line: the pin no longer adds its own height to the row (37px when it sat in the text flow).
    expect(height).toBeLessThan(36);
  }
});

test("Next setup keeps its height for long choices and clamps cleanly without mid-line clipping", async ({ page }) => {
  const renderRail = (text, { error = false } = {}) =>
    createEnvironment().render(
      "systems/spycraft2/templates/actor/agent-rail.hbs",
      {
        actor: { name: "Agent", img: "" },
        editable: true,
        editMode: true,
        playLabels: { nextSetup: "Next setup step" },
        setupGuide: { next: { tab: "gear", order: 60, error, text }, count: 1, steps: [] },
        system: {
          level: 1,
          xp: 0,
          vitality: { value: 10, max: 10 },
          wounds: { value: 10, max: 10 },
          defense: { total: 10 },
          initiative: { total: 0 },
          speed: 30,
          actionDice: { value: 3, die: 4 }
        },
        saves: [],
        damageReduction: { byAttack: {} },
        tips: {},
        defenseBoost: {}
      },
      { root: { editMode: true } }
    );
  const longLabel =
    "Unclassified gear: Tactical Recon Fiber-Optic Surveillance Scope with Integrated Thermal Rangefinder — assign a gear pick or mark as a possession.";
  for (const theme of ["light", "dark"])
    for (const width of [860, 640]) {
      await page.setContent(
        `<style>*{box-sizing:border-box}${css}</style><body class="theme-${theme}"><div class="application spycraft2 sheet actor agent edit-mode" style="width:${width}px;height:700px"><form class="window-content">${renderRail("Fix Dexterity")}</form></div></body>`
      );
      const shortHeight = (await page.locator(".sc2-next-setup button").boundingBox()).height;
      await page.setContent(
        `<style>*{box-sizing:border-box}${css}</style><body class="theme-${theme}"><div class="application spycraft2 sheet actor agent edit-mode" style="width:${width}px;height:700px"><form class="window-content">${renderRail(longLabel, { error: true })}</form></div></body>`
      );
      await page.evaluate(async url => {
        const { enhanceAgentSheet } = await import(url);
        enhanceAgentSheet(document.querySelector(".spycraft2"), { editMode: true }, {});
      }, uiModuleUrl("module/sheets/agent-ux.mjs"));
      const button = page.locator(".sc2-next-setup button");
      const metrics = await button.evaluate(btn => {
        const span = btn.querySelector(".sc2-next-setup-text");
        const style = getComputedStyle(span);
        const lineHeight = parseFloat(style.lineHeight);
        const btnRect = btn.getBoundingClientRect();
        const spanRect = span.getBoundingClientRect();
        const rail = btn.closest(".sheet-rail");
        return {
          btnHeight: btnRect.height,
          spanHeight: spanRect.height,
          lineHeight,
          topPad: spanRect.top - btnRect.top,
          bottomPad: btnRect.bottom - spanRect.bottom,
          clamped: span.scrollHeight > span.clientHeight,
          railOverflowX: rail.scrollWidth > rail.clientWidth + 1
        };
      });
      expect(metrics.btnHeight).toBe(shortHeight);
      // Clamped text stops on an exact line boundary (<= 3 lines), never slicing a 4th line mid-glyph.
      const visibleLines = metrics.spanHeight / metrics.lineHeight;
      expect(Math.abs(visibleLines - Math.round(visibleLines))).toBeLessThan(0.05);
      expect(Math.round(visibleLines)).toBeLessThanOrEqual(3);
      expect(metrics.topPad).toBeGreaterThanOrEqual(6);
      expect(metrics.bottomPad).toBeGreaterThanOrEqual(6);
      expect(metrics.railOverflowX).toBe(false);
      await expect(button).toHaveAccessibleName(longLabel);
      if (metrics.clamped) await expect(button).toHaveAttribute("data-tooltip", longLabel);
    }
});

test("a setup jump centers its field inside the scrolling pane", async ({ page }) => {
  await page.setContent(
    `<section data-tab="skills" style="height:200px;overflow:auto"><div style="height:600px"></div><label>Skill points<input name="skillpts.test" value="2"></label><div style="height:300px"></div></section>`
  );
  await page.evaluate(async url => {
    const { focusSetupTask } = await import(url);
    focusSetupTask(document.body, { tab: "skills", field: "skillpts.test" });
  }, uiModuleUrl("module/sheets/agent-ux.mjs"));
  const input = page.getByLabel("Skill points"),
    pane = page.locator("section");
  await expect(input).toBeFocused();
  const fieldBox = await input.boundingBox(),
    paneBox = await pane.boundingBox();
  expect(Math.abs(fieldBox.y + fieldBox.height / 2 - paneBox.y - paneBox.height / 2)).toBeLessThan(4);
});

test("Play rail fits condition and non-lethal meters in 634px without splitting their values", async ({ page }) => {
  const context = {
    editable: true,
    editMode: false,
    actor: { name: "Rail Agent" },
    system: {
      codename: "ALPHA",
      level: 1,
      xp: 0,
      vitality: { value: 10, max: 10 },
      wounds: { value: 10, max: 10 },
      speed: 30,
      defense: { total: 12 },
      initiative: { total: 3 },
      actionDice: { die: 4, value: 2 }
    },
    talent: { id: "talent", name: "Fit" },
    specialty: { id: "specialty", name: "Hunter" },
    xpNext: 1000,
    setupGuide: { count: 1, next: { text: "Review a build choice", tab: "feats", order: 42 } },
    warnings: ["One build warning"],
    playLabels: { nextSetup: "Next setup step" },
    activeConditions: ["Fatigued"],
    conditionStamps: [
      {
        label: "Fatigued",
        condition: "fatigued",
        clearLabel: "Clear Fatigued",
        tip: "Fatigue penalties affect Strength and Dexterity."
      }
    ],
    damageReduction: { tip: "No damage reduction", line: "Damage reduction (DR): 0", short: "DR 0" },
    nonLethalMeters: [
      {
        label: "Stress",
        total: 2,
        threshold: 16,
        action: "checkAccumulatedDamage",
        tooltip: "Check stress thresholds"
      },
      {
        label: "Subdual",
        total: 4,
        threshold: 13,
        action: "checkAccumulatedDamage",
        tooltip: "Check subdual thresholds"
      }
    ],
    flatFootedDefense: 10,
    defenseBoost: { available: true },
    saves: ["fort", "ref", "will"].map(key => ({
      key,
      label: { fort: "Fortitude", ref: "Reflex", will: "Will" }[key],
      total: 2
    })),
    actionDicePips: [true, true, false]
  };
  const rail = createEnvironment().render("systems/spycraft2/templates/actor/agent-rail.hbs", context, {
    root: context
  });
  await page.setContent(
    `<style>*{box-sizing:border-box}body{margin:0}.application{width:860px;height:716px;display:flex;flex-direction:column}.window-header{height:40px;flex:0 0 40px}.window-content{flex:1;min-height:0;padding:10px}button{font:inherit}${css}</style><div class="application spycraft2 sheet actor agent play-mode"><header class="window-header">Agent</header><form class="window-content">${rail}<nav class="sheet-tabs">Play</nav><section class="tab active">Actions</section></form></div>`
  );
  const sidebar = page.locator(".sheet-rail");
  const size = await sidebar.evaluate(el => ({ height: el.clientHeight, scroll: el.scrollHeight }));
  expect(size.height).toBe(634);
  expect(size.scroll).toBeLessThanOrEqual(size.height + 1);
  await expect(sidebar.locator(".sc2-next-setup")).toBeHidden();
  await expect(sidebar.locator(".rail-conditions .sc2-stamp")).toHaveAttribute(
    "data-tooltip",
    /Strength and Dexterity/
  );
  for (const value of await sidebar.locator(".sc2-meter-value").all())
    expect(await value.evaluate(el => getComputedStyle(el).whiteSpace)).toBe("nowrap");
  // At the narrow Play width the part above the action dice is the only part that may scroll; the dice block keeps
  // its place in view without covering it. The compact rail holds this state with no scrolling at all.
  await page
    .locator(".application")
    .first()
    .evaluate(el => (el.style.width = "640px"));
  const narrow = await sidebar.evaluate(el => {
    const upper = el.querySelector(".rail-scroll"),
      boost = el.querySelector('[data-action="boostDefense"]').getBoundingClientRect(),
      dice = el.querySelector(".rail-block.action-dice").getBoundingClientRect();
    return {
      scrolls: upper.scrollHeight > upper.clientHeight,
      boost: boost.bottom,
      foot: el.getBoundingClientRect().bottom,
      upperEnd: upper.getBoundingClientRect().bottom,
      diceTop: dice.top
    };
  });
  expect(narrow.scrolls).toBe(false);
  expect(narrow.boost).toBeLessThanOrEqual(narrow.foot);
  expect(narrow.upperEnd).toBeLessThanOrEqual(narrow.diceTop + 1);
  // The three saves share one row there, and no caption is cut.
  const saves = await sidebar.evaluate(el => ({
    tops: [...el.querySelectorAll('[data-action="rollSave"]')].map(save =>
      Math.round(save.getBoundingClientRect().top)
    ),
    cut: [...el.querySelectorAll(".rail-fields .sc2-caption")].filter(
      caption => caption.scrollWidth > caption.clientWidth + 1
    ).length
  }));
  expect(new Set(saves.tops).size).toBe(1);
  // They are in view at rest even with a condition and both bars showing.
  const lastSave = await sidebar.evaluate(el =>
    Math.max(...[...el.querySelectorAll('[data-action="rollSave"]')].map(save => save.getBoundingClientRect().bottom))
  );
  expect(lastSave).toBeLessThanOrEqual(narrow.upperEnd + 1);
  expect(saves.cut).toBe(0);
  if (process.env.SC2_SHOT) await page.screenshot({ path: process.env.SC2_SHOT });
});

// The sheet opens for Play at 640×648 beside an open sidebar at 1280×720 (sheet-placement.mjs, agent-layout.mjs). The
// upper rail must not scroll there in its usual state, with everything the rail can show at once (style guide 6.3,
// player-experience.md 2.1): the setup chip, the one advancement cue and the way to an open roll.
for (const theme of ["light", "dark"])
  for (const cue of ["settle", "requested", "levelUp"])
    test(`the compact Play rail does not scroll with its chips and the open-roll link (${cue}) in ${theme}`, async ({
      page
    }) => {
      const context = {
        editable: true,
        editMode: false,
        actor: { name: "Noor Al-Masri" },
        system: {
          codename: "Skylark",
          level: 1,
          xp: 1000,
          vitality: { value: 11, max: 11 },
          wounds: { value: 12, max: 12 },
          speed: 30,
          defense: { total: 13 },
          initiative: { total: 5 },
          actionDice: { die: 4, value: 3 }
        },
        talent: { id: "talent", name: "Graceful" },
        specialty: { id: "specialty", name: "Grifter" },
        xpNext: 3000,
        setupGuide: { count: 1, next: { text: "Review a build choice", tab: "feats", order: 42 } },
        warnings: ["One build warning"],
        playLabels: { nextSetup: "Next setup step" },
        damageReduction: {
          tip: "Melee: DR 1",
          line: "Damage reduction (DR): 1 melee, 1 unarmed, 1 hurled, 2 ranged, 2 other",
          short: "DR 1 melee, 1 unarmed, 1 hurled, 2 ranged, 2 other"
        },
        flatFootedDefense: 10,
        // In a fight on the map: the token finder over the portrait, and Boost Defense with its round-start cost.
        hasSceneToken: true,
        defenseBoost: { available: true, roundStart: true },
        saves: ["fort", "ref", "will"].map(key => ({
          key,
          label: { fort: "Fortitude", ref: "Reflex", will: "Will" }[key],
          total: 2
        })),
        actionDicePips: [true, true, true],
        railDice: { separateCost: "1 die", separateTip: "Costs 1 action die.", openRoll: { messageId: "m1" } },
        ...(cue === "levelUp"
          ? { levelUpReady: true }
          : {
              pendingXP: {
                journalId: "j",
                periodKey: "p",
                tip: "Settle XP for the mission.",
                label: cue === "settle" ? "Settle XP" : "Requested — waiting for GC…",
                disabled: cue !== "settle"
              }
            })
      };
      const rail = createEnvironment().render("systems/spycraft2/templates/actor/agent-rail.hbs", context, {
        root: context
      });
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.setContent(
        `<style>*{box-sizing:border-box}body{margin:0}.application{width:640px;height:648px;display:flex;flex-direction:column;container-type:inline-size}.window-header{height:38px;flex:0 0 38px}.window-content{flex:1;min-height:0;margin:0}button{font:inherit}${css}</style><body class="theme-${theme}"><div class="application spycraft2 sheet actor agent play-mode"><header class="window-header">Agent</header><form class="window-content">${rail}<nav class="sheet-tabs">Play</nav><section class="tab active">Actions</section></form></div></body>`
      );
      const sidebar = page.locator(".sheet-rail");
      const fit = await sidebar.evaluate(el => {
        const upper = el.querySelector(".rail-scroll"),
          top = name => Math.round(el.querySelector(name).getBoundingClientRect().top);
        return {
          width: el.getBoundingClientRect().width,
          upper: [upper.scrollHeight, upper.clientHeight],
          sideways: el.scrollWidth - el.clientWidth,
          foot: el.querySelector(".rail-block.action-dice").getBoundingClientRect().bottom,
          end: el.getBoundingClientRect().bottom,
          sameRow: top(".dice-line") - top(".rail-more > summary"),
          footHeight: el.querySelector(".rail-block.action-dice").getBoundingClientRect().height,
          moreClear:
            el.querySelector(".rail-more > summary").getBoundingClientRect().left -
            el.querySelector(".dice-line > :last-child").getBoundingClientRect().right,
          headRow: Math.abs(top(".dice-head .sc2-caption") - top('[data-action="jumpToOpenRoll"]'))
        };
      });
      if (process.env.SC2_SHOT) await page.screenshot({ path: `${process.env.SC2_SHOT}-${cue}-${theme}.png` });
      expect(fit.width).toBe(192);
      expect(fit.upper[0]).toBeLessThanOrEqual(fit.upper[1]);
      expect(fit.sideways).toBeLessThanOrEqual(0);
      expect(fit.foot).toBeLessThanOrEqual(fit.end);
      // The link sits in the action dice heading and More ends the dice count's line, clear of the count: the foot
      // stays three lines tall with Boost Defense showing its cost.
      expect(Math.abs(fit.sameRow)).toBeLessThan(12);
      expect(fit.moreClear).toBeGreaterThanOrEqual(0);
      expect(fit.footHeight).toBeLessThanOrEqual(112);
      expect(fit.headRow).toBeLessThan(12);
      // The short labels are drawn; the controls keep their full names, and nothing interactive is under 28px.
      const edit = page.getByRole("button", { name: "Edit character", exact: true }),
        jump = page.getByRole("button", { name: "Jump to last open roll", exact: true });
      for (const control of [edit, jump]) {
        await expect(control).toBeVisible();
        expect((await control.boundingBox()).height).toBeGreaterThanOrEqual(28);
      }
      expect(await edit.evaluate(el => getComputedStyle(el, "::after").content)).toBe('"Edit"');
      expect(await jump.evaluate(el => getComputedStyle(el, "::after").content)).toBe('"Open roll"');
      await expect(sidebar.locator(".rail-defense-note .note-short")).toBeVisible();
      // The level chip reads "Level 1", which leaves room for the XP beside it; its full name is still read out.
      await expect(sidebar.locator(".summary .level .note-short")).toHaveText("Level 1");
      await expect(sidebar.locator(".summary .level .note-full")).toHaveText("Career Level 1");
      await expect(sidebar.locator(".setup-chip")).toBeVisible();
      // More opens by keyboard under Boost Defense, across the rail, and stays inside the sheet.
      const more = sidebar.locator(".rail-more > summary");
      expect((await more.boundingBox()).height).toBeGreaterThanOrEqual(28);
      await more.focus();
      await page.keyboard.press("Enter");
      const separate = page.getByRole("button", { name: /Roll a separate die|Spend/ });
      await expect(separate).toBeVisible();
      const opened = await sidebar.evaluate(el => ({
        under:
          el.querySelector('[data-action="spendActionDie"]').getBoundingClientRect().top -
          el.querySelector('[data-action="boostDefense"]').getBoundingClientRect().bottom,
        foot: el.querySelector(".rail-block.action-dice").getBoundingClientRect().bottom,
        end: el.getBoundingClientRect().bottom,
        sideways: el.scrollWidth - el.clientWidth
      }));
      expect(opened.under).toBeGreaterThanOrEqual(0);
      expect(opened.foot).toBeLessThanOrEqual(opened.end);
      expect(opened.sideways).toBeLessThanOrEqual(0);
      if (process.env.SC2_SHOT) await page.screenshot({ path: `${process.env.SC2_SHOT}-${cue}-${theme}-more.png` });
      await page.keyboard.press("Enter");
      await expect(sidebar.locator(".setup-chip-warnings")).toBeHidden();
      // At the wide rail everything is written out, and the link still shares the heading's line.
      await page.locator(".application").evaluate(el => (el.style.width = "860px"));
      expect(await jump.evaluate(el => getComputedStyle(el, "::after").content)).toBe("none");
      expect(await edit.evaluate(el => getComputedStyle(el, "::after").content)).toBe("none");
      await expect(sidebar.locator(".setup-chip-warnings")).toBeVisible();
      await expect(sidebar.locator(".rail-defense-note .note-full")).toBeVisible();
      await expect(sidebar.locator(".rail-defense-note .note-short")).toBeHidden();
      await expect(sidebar.locator(".summary .level .note-short")).toBeHidden();
      const headRow = await sidebar.evaluate(el => {
        const top = name => Math.round(el.querySelector(name).getBoundingClientRect().top);
        return Math.abs(top(".dice-head .sc2-caption") - top('[data-action="jumpToOpenRoll"]'));
      });
      expect(headRow).toBeLessThan(12);
    });

test("Play splits Setup and Gear to review chips, hides both for players in combat, and keeps them in Edit and for GC", async ({
  page
}) => {
  const base = {
    editable: true,
    editMode: false,
    hidePlayReminderChips: false,
    setupGuide: {
      count: 3,
      setupCount: 1,
      gearReviewCount: 2,
      next: { text: "Choose a feat", tab: "feats", order: 42 },
      steps: [
        { tab: "feats", label: "Feats", count: 1, tasks: [{ tab: "feats", order: 42, text: "Choose a feat" }] },
        { tab: "gear", label: "Gear", count: 2, tasks: [{ tab: "gear", order: 61, text: "Unsourced pistol" }] }
      ]
    },
    setupChecklistLabel: "Setup checklist · 3 reminders",
    warnings: ["Unsourced pistol"],
    open: { todo: true, warnings: false }
  };
  const renderTail = ctx =>
    createEnvironment().render("systems/spycraft2/templates/actor/agent-rail-tail.hbs", ctx, { root: ctx });

  // Outside combat (or GC in combat): both split chips are visible.
  await page.setContent(`<div class="spycraft2 sheet agent play-mode">${renderTail(base)}</div>`);
  await expect(page.locator('[data-action="toggleEditMode"].setup-chip')).toContainText("Setup: 1 left");
  await expect(page.locator('[data-action="openGearReview"].gear-review-chip')).toContainText("Gear to review: 2");

  // Gear review only: shows Gear to review chip without a Setup: 0 chip.
  const gearOnly = {
    ...base,
    setupGuide: { ...base.setupGuide, count: 2, setupCount: 0, gearReviewCount: 2 }
  };
  await page.setContent(`<div class="spycraft2 sheet agent play-mode">${renderTail(gearOnly)}</div>`);
  await expect(page.locator('[data-action="toggleEditMode"].setup-chip')).toHaveCount(0);
  await expect(page.locator('[data-action="openGearReview"].gear-review-chip')).toContainText("Gear to review: 2");

  // Player in started combat: both Play chips hidden.
  await page.setContent(
    `<div class="spycraft2 sheet agent play-mode">${renderTail({ ...base, hidePlayReminderChips: true })}</div>`
  );
  await expect(page.locator(".setup-chip")).toHaveCount(0);

  // Edit mode during started combat: checklist and warnings remain visible.
  await page.setContent(
    `<div class="spycraft2 sheet agent edit-mode">${renderTail({ ...base, editMode: true, hidePlayReminderChips: true })}</div>`
  );
  await expect(page.locator("details.todo")).toBeVisible();
  await expect(page.locator("details.warnings")).toBeVisible();
});

for (const theme of ["light", "dark"])
  test(`weapon Aim buttons identify their own cost and weapon by keyboard in ${theme}`, async ({ page }) => {
    const rows = ["trained", "untrained"].map(id => ({
      item: { id, name: `${id} rifle`, system: { damage: "1d6" } },
      attack: { total: 3 },
      aim: {
        id,
        label: `Aim (${id === "trained" ? "half" : "full"} action)`,
        ariaLabel: `Aim with ${id} rifle (${id === "trained" ? "half" : "full"} action)`
      }
    }));
    const env = createEnvironment();
    const markup = rows.map(row => env.render("systems/spycraft2/templates/actor/parts/weapon-row.hbs", row)).join("");
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.setContent(
      `<body class="theme-${theme}"><style>${css}</style><form class="spycraft2 sheet agent"><ul class="dashboard-weapons">${markup}</ul></form>`
    );
    await page.evaluate(() =>
      document.addEventListener("click", event => {
        const button = event.target.closest('[data-action="takeAim"]');
        if (button) window.aimWeapon = button.dataset.itemId;
      })
    );
    for (const id of ["trained", "untrained"]) {
      const button = page.getByRole("button", { name: `Aim with ${id} rifle`, exact: false });
      await expect(button).toBeVisible();
      await button.focus();
      await page.keyboard.press("Enter");
      expect(await page.evaluate(() => window.aimWeapon)).toBe(id);
      const rect = await button.boundingBox();
      expect(rect.x + rect.width).toBeLessThanOrEqual(1280);
    }
  });

for (const template of ["agent-gear", "parts/weapon-row"])
  test(`Trained Only ${template} attack stays focusable with a reason and leaves damage available`, async ({
    page
  }) => {
    const { trainedOnlyAttackReason } = await import("../../module/rules/trained-only.mjs");
    const row = {
      item: { id: "trained-only", name: "Trained Only weapon", system: { damage: "1d6" } },
      attack: { trained: false, total: -2 },
      untrained: true,
      attackUnavailable: trainedOnlyAttackReason(),
      trainingRequiredLabel: "Training required"
    };
    const markup = createEnvironment().render(
      `systems/spycraft2/templates/actor/${template}.hbs`,
      template === "agent-gear" ? { weapons: [row], system: {} } : row
    );
    await page.setContent(`<style>${css}</style><form class="spycraft2 sheet agent">${markup}</form>`);
    const attack = page.locator('[data-action="rollAttack"]');
    await expect(attack).toHaveAttribute("aria-disabled", "true");
    await expect(attack).toHaveAttribute(
      "aria-description",
      /train this weapon’s operating proficiency.*printed p.302/
    );
    await attack.focus();
    await expect(attack).toBeFocused();
    await expect(page.getByText("Training required", { exact: true })).toBeVisible();
    await expect(page.locator('[data-action="rollDamage"]')).toBeEnabled();
  });

test("Called Shot coverage follows a known target and preserves manual declarations for unknown targets", async ({
  page
}) => {
  await page.setContent(`<form><select name="targetActorUuid"><option value="full">Guard</option><option value="none">Unarmored</option><option value="manual">Manual</option></select>
    <label>Called Shot<select name="calledShot"><option value="">No Called Shot</option><option value="none">None</option><option value="partial">Partial</option><option value="full">Full</option></select></label>
    <label><input type="checkbox" name="calledShotHelmet" />Helmet</label></form>`);
  await page.addScriptTag({
    type: "module",
    content: `import { linkCalledShotArmor } from ${JSON.stringify(uiModuleUrl("module/apps/attack-dialog-ux.mjs"))}; window.linkCalledShotArmor = linkCalledShotArmor;`
  });
  await page.waitForFunction(() => typeof window.linkCalledShotArmor === "function");
  await page.evaluate(() =>
    window.linkCalledShotArmor(document.querySelector("form"), id =>
      id === "manual" ? null : { armor: id, helmet: id === "full" }
    )
  );
  await page.locator('[name="calledShot"]').selectOption("partial");
  await expect(page.locator('[name="calledShot"]')).toHaveValue("full");
  await expect(page.locator('[name="calledShotHelmet"]')).toBeChecked();
  await expect(page.locator("[data-called-shot-armor]")).toBeVisible();
  await page.locator('[name="targetActorUuid"]').selectOption("none");
  await expect(page.locator('[name="calledShot"]')).toHaveValue("none");
  await expect(page.locator('[name="calledShotHelmet"]')).not.toBeChecked();
  await page.locator('[name="targetActorUuid"]').selectOption("manual");
  await page.locator('[name="calledShot"]').selectOption("partial");
  await expect(page.locator('[name="calledShot"]')).toHaveValue("partial");
  await expect(page.locator("[data-called-shot-armor]")).toBeHidden();
});

test("in Edit the setup list follows the action dice in the page order too; in Play it scrolls above them (B-506)", async ({
  page
}) => {
  const render = editMode =>
    createEnvironment().render("systems/spycraft2/templates/actor/agent-rail.hbs", {
      actor: { name: "Agent" },
      system: { actionDice: { die: 4, value: 2 }, defense: {}, initiative: {}, vitality: {}, wounds: {} },
      editable: true,
      editMode,
      setupGuide: { next: { text: "Choose a talent", tab: "dossier", order: 1 }, count: 3, steps: [] }
    });
  for (const editMode of [true, false]) {
    await page.setContent(`<form class="spycraft2">${render(editMode)}</form>`);
    const order = await page.evaluate(() => {
      const tail = document.querySelector(".rail-tail"),
        dice = document.querySelector(".rail-block.action-dice");
      return {
        afterDice: !!(dice.compareDocumentPosition(tail) & Node.DOCUMENT_POSITION_FOLLOWING),
        inScroll: !!tail.closest(".rail-scroll")
      };
    });
    expect(order).toEqual({ afterDice: editMode, inScroll: !editMode });
    await expect(page.locator(".rail-tail")).toHaveCount(1);
  }
});

for (const theme of ["light", "dark"])
  test(`condition stamps name their clear action and work by keyboard in ${theme}`, async ({ page }) => {
    const { conditionStamps } = await import("../../module/sheets/agent-ux.mjs");
    const system = { conditionContext: { nauseated: true, crouched: true, prone: true } };
    const render = editable =>
      createEnvironment().render("systems/spycraft2/templates/actor/agent-rail.hbs", {
        actor: { name: "Agent" },
        system,
        editable,
        activeConditions: ["Nauseated", "Crouched", "Prone"],
        conditionStamps: conditionStamps(system)
      });
    await page.setContent(
      `<body class="theme-${theme}"><style>${css}</style><form class="spycraft2">${render(true)}</form>`
    );
    await page.evaluate(() => {
      window.cleared = [];
      document.addEventListener("click", event => {
        const button = event.target.closest('[data-action="clearConditionStamp"]');
        if (button) {
          window.cleared.push(button.dataset.condition);
          button.remove();
        }
      });
    });
    const nausea = page.getByRole("button", { name: "Clear Nauseated", exact: true });
    expect((await nausea.boundingBox()).height).toBeGreaterThanOrEqual(24);
    await nausea.focus();
    await page.keyboard.press("Enter");
    await expect(nausea).toHaveCount(0);
    await page.getByRole("button", { name: "Clear Prone", exact: true }).focus();
    await page.keyboard.press("Space");
    expect(await page.evaluate(() => window.cleared)).toEqual(["nauseated", "prone"]);
    await page.setContent(`<form class="spycraft2">${render(false)}</form>`);
    await expect(page.locator('[data-action="clearConditionStamp"]')).toHaveCount(0);
    await expect(page.locator(".rail-conditions .sc2-stamp")).toHaveCount(3);
  });

for (const theme of ["light", "dark"])
  test(`the Athletics grapple section remains visible for ordinary grapplers and other Athletics uses in ${theme}`, async ({
    page
  }) => {
    await page.setContent(`<style>${css}</style><form class="spycraft2 theme-${theme}"><div class="spycraft2-roll-options">
      <select name="check"><option value="grapple">Grapple</option><option value="climb">Climb</option></select>
      <select name="ability"><option value="str">STR</option></select>
      <details><summary>Grapple circumstances and feats</summary>${grappleCircumstancesContent({ items: [] })}<input name="grappleJointLock" type="checkbox" /></details>
      </div><button type="button" data-action="ok">Roll</button></form>`);
    await load(page, skillUX, "enhanceSkillDialog");
    await page.evaluate(() =>
      window.enhanceSkillDialog(null, { element: document.querySelector("form") }, [
        { id: "grapple", attributes: ["str"], tags: "Grasp" },
        { id: "climb", attributes: ["str"], tags: "Grasp" }
      ])
    );
    await expect(page.getByText("Grapple circumstances and feats", { exact: true })).toBeVisible();
    await page.getByText("Grapple circumstances and feats", { exact: true }).click();
    await expect(page.locator('[name="grappleHoldingTwo"]')).toBeEnabled();
    await page.locator('[name="grappleHoldingTwo"]').check();
    await page.locator('[name="check"]').selectOption("climb");
    await expect(page.locator('[name="grappleHoldingTwo"]')).toBeVisible();
    await expect(page.locator('[name="grappleHoldingTwo"]')).toBeEnabled();
    expect(await page.locator("form").evaluate(form => new FormData(form).get("grappleHoldingTwo"))).toBe("on");
  });

// The modules import the translation tag; a page script cannot resolve that path, so it is inlined.
const i18n = readFileSync(new URL("../../module/i18n.mjs", import.meta.url), "utf8").replace(/^export /gm, "");
const inline = source =>
  source
    .replace(/^import \{ (?:countNoun, )?loc(?:, locKey)? \} from "[^"]+";\n/m, `${i18n}\n`)
    .replace('"../announcements.mjs"', JSON.stringify(uiModuleUrl("module/announcements.mjs")))
    .replace('"../rules/references.mjs"', JSON.stringify(uiModuleUrl("module/rules/references.mjs")))
    .replace('"../rules/dice-shortfall.mjs"', JSON.stringify(uiModuleUrl("module/rules/dice-shortfall.mjs")))
    .replace('"./agent-layout.mjs"', JSON.stringify(uiModuleUrl("module/sheets/agent-layout.mjs")))
    .replace('"../apps/disclosure-memory.mjs"', JSON.stringify(uiModuleUrl("module/apps/disclosure-memory.mjs")))
    .replace('"../apps/tool-search.mjs"', JSON.stringify(uiModuleUrl("module/apps/tool-search.mjs")))
    .replace('"./tool-search.mjs"', JSON.stringify(uiModuleUrl("module/apps/tool-search.mjs")))
    .replace('"./dialog-sections.mjs"', JSON.stringify(uiModuleUrl("module/apps/dialog-sections.mjs")))
    .replace('"./resolution-guide.mjs"', JSON.stringify(uiModuleUrl("module/apps/resolution-guide.mjs")))
    .replaceAll('"./hold-until-valid.mjs"', JSON.stringify(uiModuleUrl("module/apps/hold-until-valid.mjs")))
    .replace('"./dialog-space.mjs"', JSON.stringify(uiModuleUrl("module/apps/dialog-space.mjs")))
    .replace('"./dialog-kit.mjs"', JSON.stringify(uiModuleUrl("module/apps/dialog-kit.mjs")))
    .replace('"./required-fields.mjs"', JSON.stringify(uiModuleUrl("module/apps/required-fields.mjs")))
    .replace('"./conditional-fields.mjs"', JSON.stringify(uiModuleUrl("module/apps/conditional-fields.mjs")))
    .replace('"./chat-follow.mjs"', JSON.stringify(uiModuleUrl("module/apps/chat-follow.mjs")))
    .replace('"../rules/condition-stamps.mjs"', JSON.stringify(uiModuleUrl("module/rules/condition-stamps.mjs")));

async function load(page, source, name) {
  await page.addScriptTag({ type: "module", content: `${inline(source)}\nwindow.${name}=${name};` });
  await page.waitForFunction(name => typeof window[name] === "function", name);
}

test("Play/Edit preserves resource access, disables build fields and supports keyboard actions and skill filtering", async ({
  page
}) => {
  await page.setContent(`<style>${css}</style><div class="spycraft2 application sheet agent">
    <input name="system.vitality.value" value="11" />
    <div class="edit-only"><input name="system.abilities.str.base" value="10" /><input name="granted" disabled /></div>
    <input class="edit-only" name="system.xp" value="0" />
    <button type="button" class="sc2-action" data-action="rollSave" data-save="fort">Fortitude</button>
    <button type="button" class="sc2-action" data-action="itemDelete" data-tooltip="SPYCRAFT.Origin.Remove" aria-label="Remove talent"><i aria-hidden="true"></i></button>
    <div class="play-only" data-testid="play-dashboard">Combat tools</div>
    <input class="skill-search" /><input class="trained-filter" type="checkbox" /><span class="skill-count"></span>
    <table class="skills-table"><tbody><tr data-skill-name="Athletics STR/CON" data-trained="true"><td>Athletics</td></tr><tr data-skill-name="Bluff CHA" data-trained="false"><td>Bluff</td></tr></tbody></table>
  </div>`);
  await load(page, sheetUX, "enhanceAgentSheet");
  await page.evaluate(() => {
    window.state = { _skillSearch: "", _trainedOnly: false };
    window.root = document.querySelector(".agent");
    window.enhanceAgentSheet(window.root, { editMode: false }, window.state);
  });
  await expect(page.locator('[name="system.abilities.str.base"]')).toBeHidden();
  await expect(page.locator('[name="system.abilities.str.base"]')).toBeDisabled();
  await expect(page.locator('[name="system.xp"]')).toBeDisabled();
  await expect(page.locator('[name="system.vitality.value"]')).toBeEnabled();
  const action = page.getByRole("button", { name: "Fortitude" });
  await expect(page.getByRole("button", { name: "Remove talent" })).toBeVisible();
  await expect(page.getByTestId("play-dashboard")).toBeVisible();
  await action.focus();
  await expect(action).toBeFocused();
  await page.locator(".skill-search").fill("CHA");
  await expect(page.locator('[data-skill-name="Athletics STR/CON"]')).toBeHidden();
  await expect(page.locator(".skill-count")).toHaveText("1 of 2 skills");
  await page.locator(".skill-search").fill("");
  await page.locator(".trained-filter").check();
  await expect(page.locator('[data-skill-name="Bluff CHA"]')).toBeHidden();
  await page.evaluate(() => window.enhanceAgentSheet(window.root, { editMode: true }, window.state));
  await expect(page.locator('[name="system.abilities.str.base"]')).toBeVisible();
  await expect(page.locator('[name="system.abilities.str.base"]')).toBeEnabled();
  await expect(page.locator('[name="granted"]')).toBeDisabled();
  await expect(page.getByTestId("play-dashboard")).toBeHidden();
  await expect(page.locator(".trained-filter")).toBeChecked();
});

test("named check changes show relevant circumstances, omit stale inputs and update the roll button", async ({
  page
}) => {
  await page.setContent(`<form><div class="spycraft2-roll-options">
    <select name="check"><option value="balance">Balance Check</option><option value="tumble">Tumble Check</option><option value="repair">Repair Check</option></select>
    <select name="ability"><option value="dex">DEX</option><option value="int">INT</option></select>
    <details><summary>Balance</summary><input name="balanceCircumstances" type="checkbox" /><input name="balanceSurface" value="slippery" /></details>
    <details><summary>Tumble</summary><input name="tumbleCircumstances" type="checkbox" /></details>
    <details><summary>Gear</summary><select name="gearStatus"><option value="unknown">Choose gear</option></select></details>
    <details><summary>Timing</summary><label>Method <select name="method"><option value="roll">Roll</option><option value="take10">Take 10</option></select></label></details>
    <input name="modifier" value="0" />
  </div><button type="button" data-action="ok">Confirm</button></form>`);
  await load(page, skillUX, "enhanceSkillDialog");
  await page.evaluate(() =>
    window.enhanceSkillDialog(null, { element: document.querySelector("form") }, [
      { id: "balance", attributes: ["dex"], tags: "Vision" },
      { id: "tumble", attributes: ["dex"], tags: "Vision" },
      { id: "repair", attributes: ["int"], tags: "Gear" }
    ])
  );
  await expect(page.locator(".sc2-check-context summary")).toHaveText("Balance");
  await expect(page.locator('[data-action="ok"]')).toHaveText("Roll Balance Check");
  await expect(page.locator('[name="method"]')).toBeVisible();
  await page.locator("details.sc2-check-context").evaluate(el => (el.open = true));
  await page.locator('[name="balanceCircumstances"]').check();
  await page.locator('[name="check"]').selectOption("tumble");
  await expect(page.locator('[name="balanceCircumstances"]')).toBeDisabled();
  await expect(page.locator(".sc2-check-context summary")).toHaveText("Tumble");
  const data = await page.locator("form").evaluate(form => Object.fromEntries(new FormData(form)));
  expect(data).not.toHaveProperty("balanceCircumstances");
  expect(data).not.toHaveProperty("balanceSurface");
  await page.locator('[name="check"]').selectOption("repair");
  await expect(page.locator('[name="ability"]')).toHaveValue("int");
  await expect(page.locator(".sc2-check-context summary")).toHaveText("Gear");
  await page.locator(".sc2-advanced-options").evaluate(el => (el.open = true));
  await page.locator('[name="method"]').selectOption("take10");
  await expect(page.locator('[data-action="ok"]')).toHaveText("Take 10: Repair Check");
  await expect(page.locator('[data-action="ok"]')).toHaveAccessibleName("Take 10: Repair Check");
});

test("a dialog reopened for a refused quick roll puts the unanswered gear question under the keyboard (XP9-04)", async ({
  page
}) => {
  await page.setContent(`<form><div class="spycraft2-roll-options">
    <select name="check"><option value="balance">Balance Check</option><option value="repair" selected>Repair Check</option></select>
    <details><summary>Gear</summary><select name="gearStatus"><option value="unknown">Choose gear</option><option value="available">Yes</option></select></details>
  </div><button type="button" data-action="ok">Confirm</button></form>`);
  await load(page, skillUX, "enhanceSkillDialog");
  await load(page, skillUX, "focusGearQuestion");
  const focused = await page.evaluate(() => {
    const form = document.querySelector("form");
    window.enhanceSkillDialog(
      null,
      { element: form },
      [
        { id: "balance", attributes: ["dex"], tags: "Vision" },
        { id: "repair", attributes: ["int"], tags: "Gear" }
      ],
      { keepCheck: true }
    );
    return window.focusGearQuestion(form);
  });
  expect(focused).toBe(true);
  await expect(page.locator('[name="gearStatus"]')).toBeFocused();
  // Answered, or on a check that does not ask, the question is left alone.
  await page.locator('[name="gearStatus"]').selectOption("available");
  await page.locator('[name="check"]').focus();
  expect(await page.evaluate(() => window.focusGearQuestion(document.querySelector("form")))).toBe(false);
  await page.locator('[name="gearStatus"]').selectOption("unknown");
  await page.locator('[name="check"]').selectOption("balance");
  expect(await page.evaluate(() => window.focusGearQuestion(document.querySelector("form")))).toBe(false);
  await expect(page.locator('[name="check"]')).toBeFocused();
});

test("combat disclosures retain independent open states across a complete sheet render", async ({ page }) => {
  const markup = `<div class="spycraft2 application sheet agent"><details data-key="combat-attacks"><summary>Attacks and reactions</summary><button type="button" class="sc2-action" data-action="rollDisarm">Disarm</button></details><details data-key="combat-review"><summary>GC review</summary><button type="button" class="sc2-action" data-action="reviewCounterTrip">Recover counter-Trip</button></details></div>`;
  await page.setContent(`<style>${css}</style>${markup}`);
  await load(page, sheetUX, "enhanceAgentSheet");
  await page.evaluate(() => {
    window.preferences = { _skillSearch: "", _trainedOnly: false };
    window.enhanceAgentSheet(document.querySelector(".agent"), { editMode: false }, window.preferences);
  });
  await page.getByText("GC review", { exact: true }).click();
  await expect(page.getByRole("button", { name: "Recover counter-Trip" })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.preferences._open["combat-review"])).toBe(true);
  await page.evaluate(markup => {
    document.querySelector(".agent").outerHTML = markup;
    window.enhanceAgentSheet(document.querySelector(".agent"), { editMode: false }, window.preferences);
  }, markup);
  await expect(page.getByRole("button", { name: "Recover counter-Trip" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Disarm", exact: true })).toBeHidden();
  await page.getByText("GC review", { exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.preferences._open["combat-review"])).toBe(false);
});

test("build-table Tab visits base scores down the column before Misc and leaves the table", async ({ page }) => {
  await page.setContent(`<button id="before">Before</button><div class="agent"><table class="abilities"><tbody>
    <tr><td><input name="system.abilities.str.base" value="10" /></td><td><input name="system.abilities.str.misc" value="0" /></td></tr>
    <tr><td><input name="system.abilities.dex.base" value="12" /></td><td><input name="system.abilities.dex.misc" value="0" /></td></tr>
  </tbody></table></div><button id="after">After</button>`);
  await load(page, sheetUX, "enhanceAgentSheet");
  await page.evaluate(() => window.enhanceAgentSheet(document.querySelector(".agent"), { editMode: true }, {}));
  await page.locator('[name="system.abilities.str.base"]').focus();
  for (const name of ["system.abilities.dex.base", "system.abilities.str.misc", "system.abilities.dex.misc"]) {
    await page.keyboard.press("Tab");
    await expect(page.locator(`[name="${name}"]`)).toBeFocused();
  }
  await page.keyboard.press("Tab");
  await expect(page.locator("#after")).toBeFocused();
  await page.locator('[name="system.abilities.str.base"]').focus();
  await page.keyboard.press("Shift+Tab");
  await expect(page.locator("#before")).toBeFocused();
});

test("Profession and flexible focus setup land in their own lists", async ({ page }) => {
  await page.setContent(`<div class="agent"><section data-tab="training">
    <input type="checkbox" data-action="toggleFocus" data-skill="cultures" />
    <textarea name="professionText"></textarea><textarea name="fortesText"></textarea>
    <button type="button" data-action="addRow" data-list="skillFortes">Add forte</button>
  </section></div>`);
  await load(page, sheetUX, "focusSetupTask");
  for (const [field, name] of [
    ["focus:profession", "professionText"],
    ["focus:generic", "fortesText"]
  ]) {
    await page.evaluate(
      field => window.focusSetupTask(document.querySelector(".agent"), { tab: "training", field }),
      field
    );
    await expect(page.locator(`[name="${name}"]`)).toBeFocused();
  }
  await page.evaluate(() =>
    window.focusSetupTask(document.querySelector(".agent"), { tab: "training", field: "forte:drive:Standard" })
  );
  await expect(page.getByRole("button", { name: "Add forte" })).toBeFocused();
});

test("setup navigation opens the correct collapsed controls without focusing the skill search or changing resources", async ({
  page
}) => {
  await page.setContent(`<div class="spycraft2 application sheet agent">
    <input name="system.vitality.value" value="11" />
    <section data-tab="gear"><details><summary>Mission planning</summary><input name="system.wealthAllocation.lifestyle" value="0" /></details></section>
    <section data-tab="skills"><input class="skill-search" /><input name="skillpts.athletics" value="0" /></section>
    <section data-tab="training"><input name="system.proficiencies.edged.proficient" type="checkbox" /><textarea name="system.interests"></textarea></section>
  </div>`);
  await load(page, sheetUX, "focusSetupTask");
  await page.evaluate(() => window.focusSetupTask(document.querySelector(".agent"), { tab: "gear", order: "60" }));
  await expect(page.locator('[name="system.wealthAllocation.lifestyle"]')).toBeFocused();
  await expect(page.locator("details")).toHaveAttribute("open", "");
  await page.evaluate(() => window.focusSetupTask(document.querySelector(".agent"), { tab: "skills", order: "30" }));
  await expect(page.locator('[name="skillpts.athletics"]')).toBeFocused();
  await page.evaluate(() => window.focusSetupTask(document.querySelector(".agent"), { tab: "training", order: "52" }));
  await expect(page.locator('[name="system.interests"]')).toBeFocused();
  await expect(page.locator('[name="system.vitality.value"]')).toHaveValue("11");
  await expect(page.locator('[name="skillpts.athletics"]')).toHaveValue("0");
});

for (const width of [560, 820])
  test(`primary rolls and combat tools have usable targets without horizontal overflow at ${width}px`, async ({
    page
  }) => {
    await page.setContent(`<style>*{box-sizing:border-box}${css}</style><div class="spycraft2 application sheet agent play-mode" style="width:${width}px">
    <div class="window-content"><div class="defense-summary"><div class="stat-grid">
      <button type="button" class="stat sc2-stat-action" data-action="rollSave"><span>Fortitude</span><b>+2</b></button>
      <div class="stat">Defense<b>13</b></div>
    </div></div>
    <button type="button" class="sc2-primary-action sc2-action" data-action="rollAttack">Attack: A weapon with a long but ordinary descriptive name</button>
    <div class="combat-tool-groups"><details class="combat-tool-group" data-key="combat-outcomes"><summary><span>Recorded outcomes</span><small>Resolve an attack already rolled</small></summary><div class="tool-actions"><button type="button" class="sc2-action" data-action="manageTakedown">Takedown saves/outcomes</button><button type="button" class="sc2-action" data-action="manageMeleeTradeoff">Recorded attack benefits</button></div></details><details class="combat-tool-group"><summary>Defense and damage</summary></details></div>
    </div></div>`);
    await load(page, sheetUX, "enhanceAgentSheet");
    await page.evaluate(() => {
      window.prefs = {};
      window.enhanceAgentSheet(document.querySelector(".agent"), { editMode: false }, window.prefs);
      window.rolls = 0;
      document.querySelector('[data-action="rollSave"]').addEventListener("click", () => window.rolls++);
    });
    const save = page.getByRole("button", { name: "Fortitude +2" });
    expect((await save.boundingBox()).height).toBeGreaterThanOrEqual(44);
    await save.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Space");
    expect(await page.evaluate(() => window.rolls)).toBe(2);
    expect((await page.locator('[data-action="rollAttack"]').boundingBox()).height).toBeGreaterThanOrEqual(32);
    await page.getByText("Recorded outcomes", { exact: true }).click();
    expect(
      (await page.getByRole("button", { name: "Takedown saves/outcomes" }).boundingBox()).height
    ).toBeGreaterThanOrEqual(32);
    expect(await page.locator(".window-content").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  });

const settings = readFileSync(new URL("../../module/settings.mjs", import.meta.url), "utf8").replace(/^export /gm, "");
const dialogUX = readFileSync(new URL("../../module/apps/dialog-theme.mjs", import.meta.url), "utf8").replace(
  /^import \{ readSetting \} from "[^"]+";\n/m,
  `${settings}\n`
);

for (const height of [600, 800])
  test(`system dialogs keep the dossier theme and confirmation reachable with expanded content at ${height}px`, async ({
    page
  }) => {
    await page.setViewportSize({ width: 1000, height });
    await page.setContent(`<style>*{box-sizing:border-box}body{margin:0}.application{display:flex;flex-direction:column;position:fixed;left:20px;top:20px;width:560px;padding:0;margin:0}.window-header{padding:8px}.window-content{padding:12px}.standard-form{display:flex;flex-direction:column;gap:12px}footer{display:flex}input,button{font:16px sans-serif}${css}</style>
  <dialog open class="application dialog" id="system-dialog"><header class="window-header">Skill check</header><div class="window-content"><form class="dialog-form standard-form"><div class="dialog-content"><div class="spycraft2-roll-options"><label>Modifier <input name="modifier" value="2"></label><input name="unavailable" value="ignored" disabled><details><summary>Advanced options</summary><div style="height:900px">Long options</div><label>Last option <input name="last" value="unchanged"></label></details></div></div><footer class="form-footer"><button type="button" data-action="ok">Roll selected check</button></footer></form></div></dialog>
  <div class="application dialog" id="unrelated" style="left:650px;width:250px"><div class="window-content">Unrelated Foundry dialog</div></div>`);
    await load(page, dialogUX, "themeSystemDialog");
    const before = await page.locator("form").evaluate(form => Object.fromEntries(new FormData(form)));
    await page.evaluate(() => {
      window.themeSystemDialog({ element: document.querySelector("#system-dialog") });
      window.themeSystemDialog({ element: document.querySelector("#unrelated") });
    });
    await expect(page.locator("#system-dialog")).toHaveClass(/sc2-dialog/);
    await expect(page.locator("#unrelated")).not.toHaveClass(/spycraft2/);
    await page.getByText("Advanced options", { exact: true }).click();
    await page.getByLabel("Last option").scrollIntoViewIfNeeded();
    await expect(page.getByLabel("Last option")).toBeInViewport();
    await expect(page.getByRole("button", { name: "Roll selected check" })).toBeInViewport();
    expect(await page.locator("form").evaluate(form => Object.fromEntries(new FormData(form)))).toEqual(before);
  });

test("the gear tab's own markup names its controls and keeps each item action on its row", async ({ page }) => {
  // The real template, so the names under test are the ones the sheet authors, not a copy of them.
  const weapon = {
    item: {
      id: "weapon",
      name: `Reviewed weapon ${"Descriptive ".repeat(12)}`,
      system: { equipped: true, damage: "1d10+1" }
    },
    attack: { trained: true, total: 3, range: 25, firearm: true, fireModeLabel: "Single-Shot", error: 1, threat: 20 },
    caliber: 2
  };
  const gear = createEnvironment().render("systems/spycraft2/templates/actor/agent-gear.hbs", {
    editMode: true,
    weapons: [weapon],
    armor: [{ item: { id: "armor", name: "Wide armor", system: { equipped: false } } }]
  });
  await page.setContent(
    `<style>*{box-sizing:border-box}${css}</style><div class="spycraft2 application sheet agent" style="width:560px">${gear}</div>`
  );
  await load(page, sheetUX, "enhanceAgentSheet");
  await page.evaluate(() => {
    window.enhanceAgentSheet(document.querySelector(".agent"), { editMode: true }, {});
    window.clicked = null;
    document.querySelector(".agent").addEventListener("click", event => {
      const action = event.target.closest("[data-action]");
      if (action)
        window.clicked = { action: action.dataset.action, item: action.closest("[data-item-id]")?.dataset.itemId };
    });
  });
  await expect(page.getByRole("button", { name: "Browse gear", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add gear", exact: true })).toBeVisible();
  await page.locator(".inventory-weapon summary").click();
  const remove = page.getByRole("button", { name: /^Remove Reviewed weapon/ });
  await expect(remove).toHaveText("Remove weapon");
  const unequip = page.getByRole("button", { name: /^Unequip Reviewed weapon/ });
  await expect(unequip).toHaveText("Unequip");
  await expect(unequip).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Equip Wide armor" })).toHaveText("Equip");
  await remove.click();
  expect(await page.evaluate(() => window.clicked)).toEqual({ action: "itemDelete", item: "weapon" });
  await page.getByRole("button", { name: "Remove Wide armor" }).click();
  expect(await page.evaluate(() => window.clicked)).toEqual({ action: "itemDelete", item: "armor" });
  // Nothing the sheet ran afterwards turned a button back into a link or dropped its type.
  expect(await page.locator(".gear a[data-action], .gear button:not([type=button])").count()).toBe(0);
  expect(await page.locator(".gear").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("pinned tools are copied to the top of Play, and pin mode chooses instead of using", async ({ page }) => {
  await page.setContent(`<style>${css}</style><div class="spycraft2 application sheet agent play-mode">
    <div class="pinned-tools tool-actions" hidden></div>
    <section class="combat-toolbox"><input class="combat-tool-search" /><p class="combat-tool-empty" hidden></p>
      <div class="combat-tool-groups"><details class="combat-tool-group" open><summary>Attacks</summary><div class="tool-actions">
        <button type="button" class="sc2-action" data-action="rollDisarm">Disarm</button><button type="button" class="sc2-action" data-action="takeTotalDefense">Total Defense</button>
        <button type="button" class="sc2-action" data-action="setMovementCondition" data-condition="prone">Prone</button>
        <button type="button" class="gc-review sc2-action" data-action="reviewLimitedUseCounter" data-resource="contempt">Review</button>
      </div></details></div>
    </section></div>`);
  await load(page, sheetUX, "enhanceAgentSheet");
  const render = context =>
    page.evaluate(context => {
      window.used ??= [];
      window.pins ??= [];
      window.sheet ??= { togglePin: tool => window.pins.push(tool) };
      const root = document.querySelector(".agent");
      if (!root.dataset.wired) {
        root.dataset.wired = "1";
        root.addEventListener("click", event => {
          const control = event.target.closest("[data-action]");
          if (control) window.used.push(control.dataset.action);
        });
      }
      window.enhanceAgentSheet(root, { editMode: false, ...context }, window.sheet);
    }, context);
  await render({
    pinnedTools: ["setMovementCondition:prone"],
    actionCosts: { rollDisarm: "Half", takeTotalDefense: "Full" }
  });
  const pinned = page.locator(".pinned-tools");
  await expect(pinned).toBeVisible();
  await expect(pinned.getByRole("button")).toHaveText(["Prone"]);
  // The time an action takes is shown only where the rules give one.
  await expect(page.locator('.combat-toolbox [data-action="rollDisarm"]')).toHaveAttribute("data-sc2-cost", "Half");
  await expect(page.locator('.combat-toolbox [data-action="setMovementCondition"]')).not.toHaveAttribute(
    "data-sc2-cost"
  );
  await pinned.getByRole("button", { name: "Prone" }).click();
  expect(await page.evaluate(() => window.used)).toEqual(["setMovementCondition"]);
  // In pin mode a choice pins the tool and does not run it; GC review controls cannot be pinned.
  await render({ pinnedTools: ["setMovementCondition:prone"], pinMode: true });
  await page.locator('.combat-toolbox [data-action="rollDisarm"]').click();
  expect(await page.evaluate(() => [window.used, window.pins])).toEqual([["setMovementCondition"], ["rollDisarm"]]);
  await expect(page.locator(".combat-toolbox .gc-review")).not.toHaveAttribute("data-tool");
  await render({ pinnedTools: [] });
  await expect(pinned).toBeHidden();
});

test("setup badges reserve their space so fixing a step cannot move the tabs below", async ({ page }) => {
  const env = createEnvironment();
  const steps = [
    "Attributes",
    "Origin",
    "Classes",
    "Skills",
    "Feats",
    "Interests",
    "Subplot",
    "Derived",
    "Description",
    "Gear"
  ].map((label, index) => ({ label, number: index + 1, tab: "main", done: true }));
  const render = changed =>
    env.render("systems/spycraft2/templates/actor/agent-track.hbs", {
      editMode: true,
      track: {
        ready: !changed,
        steps: steps.map((step, index) => ({
          ...step,
          ...(changed && index === 3
            ? { count: 6, error: true, overLabel: "6 points over", badgeLabel: "Over 6" }
            : {}),
          ...(changed && index === 1 ? { count: 2, start: true } : {})
        }))
      }
    });
  for (const width of [960, 760]) {
    await page.setContent(
      `<style>${css}</style><div class="spycraft2 sheet agent theme-dark" style="width:${width}px"><div class="window-content">${render(false)}<button class="tab-target">Skills tab</button></div></div>`
    );
    const before = await page.locator(".tab-target").boundingBox();
    const tileBefore = await page.locator(".track-button").first().boundingBox();
    await page.locator(".creation-track").evaluate((nav, html) => {
      nav.outerHTML = html;
    }, render(true));
    const after = await page.locator(".tab-target").boundingBox();
    const tileAfter = await page.locator(".track-button").first().boundingBox();
    expect(after.y).toBeCloseTo(before.y, 2);
    expect(tileAfter.height).toBeCloseTo(tileBefore.height, 2);
    const badge = await page.locator(".track-over").boundingBox();
    const tile = await page.locator(".track-step.over .track-button").boundingBox();
    expect(badge.y + badge.height).toBeLessThanOrEqual(tile.y + tile.height);
  }
});

test("the creation track counts reminders per step and marks only the first waiting step as the start", async ({
  page
}) => {
  await page.setContent("<main></main>");
  await load(page, sheetUX, "buildCreationTrack");
  const track = await page.evaluate(() =>
    window.buildCreationTrack([
      { tab: "skills", order: 30, text: "Skill points", skillLevel: 2 },
      { tab: "main", order: 4, text: "Origin choice" },
      { tab: "training", order: 54, text: "Subplot" },
      { tab: "training", order: 52, text: "Interests" },
      { tab: "training", order: 52, text: "Interests" }
    ])
  );
  expect(track.steps.map(step => step.key)).toEqual([
    "attributes",
    "origin",
    "class",
    "skills",
    "feats",
    "interests",
    "subplot",
    "derived",
    "describe",
    "gear"
  ]);
  const by = Object.fromEntries(track.steps.map(step => [step.key, step]));
  expect([by.origin.count, by.skills.count, by.interests.count, by.subplot.count, by.attributes.count]).toEqual([
    1, 1, 2, 1, 0
  ]);
  expect(track.steps.filter(step => step.start).map(step => step.key)).toEqual(["origin"]);
  expect(by.skills.skillLevel).toBe(2);
  expect(by.derived.automatic).toBe(true);
  // A step with nothing waiting still lands on its own pane.
  expect([by.class.tab, by.describe.tab, by.gear.tab]).toEqual(["classes", "bio", "gear"]);
  expect(track.waiting).toBe(5);
});

test("focus a redraw takes away lands on the same control in the new drawing, never on the page body", async ({
  page
}) => {
  await page.setContent(`<div class="application" id="console"><div class="window-content"><button data-action="nextTurn">Next turn</button><button data-action="other">Other</button></div></div>
  <div class="application" id="sheet"><div class="window-content"><ul><li data-item-id="a"><button data-action="reload">Reload</button></li><li data-item-id="b"><button data-action="reload">Reload</button></li></ul></div></div>`);
  const source = readFileSync(new URL("../../module/apps/focus-return.mjs", import.meta.url), "utf8");
  await page.evaluate(() => (window.Hooks = { on() {} }));
  await load(page, source.replace(/^export /gm, ""), "installFocusReturn");
  await page.evaluate(() => window.installFocusReturn());
  await page.getByRole("button", { name: "Next turn" }).focus();
  // The press redraws the window: the focused button is replaced by a new one.
  await page.evaluate(() => {
    const content = document.querySelector("#console .window-content");
    content.innerHTML = `<p>Round 2</p><button data-action="other">Other</button><button data-action="nextTurn">Next turn</button>`;
  });
  await expect(page.locator('#console [data-action="nextTurn"]')).toBeFocused();
  // A button on a row comes back on the same row, not on the first row with the same button.
  await page.locator('#sheet [data-item-id="b"] button').focus();
  await page.evaluate(() => {
    document.querySelector("#sheet ul").innerHTML =
      `<li data-item-id="a"><button data-action="reload">Reload</button></li><li data-item-id="b"><button data-action="reload">Reload</button></li>`;
  });
  await expect(page.locator('#sheet [data-item-id="b"] button')).toBeFocused();
});

test("attribute and rank errors mark their fields, speak once and clear after correction", async ({ page }) => {
  await page.setContent(
    '<div class="spycraft2 agent"><input name="system.abilities.str.base" /><input name="skillpts.athletics" /></div>'
  );
  await page.evaluate(async url => {
    const { enhanceAgentSheet } = await import(url);
    window.validateSheet = enhanceAgentSheet;
    window.validationState = {};
    window.validationContext = {
      editMode: true,
      skillLevel: 1,
      system: {
        todo: [{ order: 9, error: true, text: "Attribute budget exceeded." }],
        skillPoints: [{ level: 1, remaining: -1 }],
        skillPurchaseIssues: [{ level: 1, skill: "athletics", message: "Athletics exceeds its rank limit." }]
      }
    };
    enhanceAgentSheet(document.querySelector(".agent"), window.validationContext, window.validationState);
  }, uiModuleUrl("module/sheets/agent-ux.mjs"));
  await expect(page.locator('[name="system.abilities.str.base"]')).toHaveAttribute("aria-invalid", "true");
  await expect(page.locator('[name="skillpts.athletics"]')).toHaveAttribute(
    "aria-description",
    "Athletics exceeds its rank limit."
  );
  await expect(page.locator("#sc2-announcements")).toContainText("Attribute budget exceeded.");
  await page.evaluate(() => {
    window.validationContext.system = { todo: [], skillPurchaseIssues: [], skillPoints: [{ level: 1, remaining: 6 }] };
    window.validateSheet(document.querySelector(".agent"), window.validationContext, window.validationState);
  });
  await expect(page.locator('[name="skillpts.athletics"]')).not.toHaveAttribute("aria-invalid");
  await expect(page.locator("#sc2-announcements")).toContainText("Level 1 skill points: 6 left.");
  await page.evaluate(() => {
    window.validationContext.system.skillPoints[0].remaining = 0;
    window.validateSheet(document.querySelector(".agent"), window.validationContext, window.validationState);
  });
  await expect(page.locator("#sc2-announcements")).toContainText("Level 1 skill points: complete, 0 left.");
});

test("a range refusal marks the number and speaks its reason, then accepts a corrected value", async ({ page }) => {
  await page.setContent(
    '<div class="spycraft2"><label>Wealth <input type="number" name="wealth" min="0" max="10" value="2" /></label><button>Next</button></div>'
  );
  await page.evaluate(async url => {
    const { installNumberFieldHooks } = await import(url);
    installNumberFieldHooks();
  }, uiModuleUrl("module/apps/number-fields.mjs"));
  const field = page.locator("[name=wealth]");
  await field.fill("12");
  await field.press("Tab");
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(page.locator("#sc2-announcements")).toContainText("12 is outside 0 to 10");
  await field.fill("3");
  await field.press("Tab");
  await expect(field).not.toHaveAttribute("aria-invalid");
});

test("a pointer opener supersedes an older card even when the press never focuses its button", async ({ page }) => {
  await page.setContent(
    '<div data-message-id="older"><button data-action="resolve">Older Resolve</button></div><div data-message-id="current"><button data-action="resolve">Current Resolve</button></div>'
  );
  await page.evaluate(async url => {
    const hooks = new Map();
    window.Hooks = {
      on: (name, callback) => {
        const list = hooks.get(name) ?? [];
        list.push(callback);
        hooks.set(name, list);
      }
    };
    window.fireFocusHook = (name, ...args) => hooks.get(name)?.forEach(callback => callback(...args));
    const { installFocusReturn } = await import(url);
    installFocusReturn();
    document.querySelector('[data-message-id="older"] button').focus();
    const opener = document.querySelector('[data-message-id="current"] button');
    opener.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    document.body.insertAdjacentHTML("beforeend", "<dialog open><input /></dialog>");
    window.focusDialog = {};
    window.fireFocusHook("renderDialogV2", window.focusDialog, null, null, {});
    document.querySelector("dialog input").focus();
    document.querySelector("dialog").remove();
    document.querySelector('[data-message-id="current"]').innerHTML =
      '<button data-action="resolve">Current Resolve</button>';
    window.fireFocusHook("closeDialogV2", window.focusDialog);
  }, uiModuleUrl("module/apps/focus-return.mjs"));
  await expect(page.getByRole("button", { name: "Current Resolve", exact: true })).toBeFocused();
});

test("repeated Next skills visits another eligible field when the previous class skill stays at zero", async ({
  page
}) => {
  await page.setContent(
    '<div class="agent"><section data-tab="skills"><table><tbody><tr class="class-at-level"><td><input name="skillpts.athletics" value="0" /></td></tr><tr><td><input name="skillpts.bluff" value="0" /></td></tr></tbody></table></section></div>'
  );
  await page.evaluate(async url => {
    const { focusSetupTask } = await import(url);
    window.nextSkill = () => focusSetupTask(document.querySelector(".agent"), { tab: "skills", skillLevel: 1 });
    window.nextSkill();
  }, uiModuleUrl("module/sheets/agent-ux.mjs"));
  await expect(page.locator('[name="skillpts.athletics"]')).toBeFocused();
  await page.evaluate(() => window.nextSkill());
  await expect(page.locator('[name="skillpts.bluff"]')).toBeFocused();
  await expect(page.locator('[name="skillpts.athletics"]')).toHaveValue("0");
});

test("closing a condition question restores its replaced summary after Foundry focuses window content", async ({
  page
}) => {
  await page.setContent(
    '<div class="application" id="actor"><section class="window-content" tabindex="-1"><details open><summary>Condition reference</summary><p>Rules notes</p></details></section></div>'
  );
  await page.evaluate(async url => {
    const { describe, restore } = await import(url);
    const prior = document.querySelector("summary"),
      record = describe(prior),
      content = document.querySelector(".window-content");
    content.innerHTML = "<details open><summary>Condition reference</summary><p>Updated notes</p></details>";
    content.focus();
    restore(record, document);
  }, uiModuleUrl("module/apps/focus-return.mjs"));
  await expect(page.getByText("Condition reference", { exact: true })).toBeFocused();
});

test("a restored chat control is scrolled into view", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await page.setContent(
    '<div style="height:2000px"></div><article data-message-id="offscreen"><button data-action="resolve">Resolve</button></article>'
  );
  await page.evaluate(async url => {
    const { describe, restore } = await import(url),
      button = document.querySelector("button"),
      record = describe(button);
    document.body.focus();
    restore(record, document);
  }, uiModuleUrl("module/apps/focus-return.mjs"));
  await expect(page.getByRole("button")).toBeFocused();
  await expect(page.getByRole("button")).toBeInViewport();
});

test("a card step redrawn while its dialog was open takes the focus back, not the card frame (NP7-02)", async ({
  page
}) => {
  await page.setContent(
    '<ol id="chat-log"><li data-message-id="attack"><button data-roll-control="resolveAttack" class="sc2-primary-action">Resolve</button><button data-roll-control="targetCheckDefense">Check Defense for Nora</button></li></ol>'
  );
  await page.evaluate(async url => {
    const { describe, restore } = await import(url);
    const record = describe(document.querySelector('[data-roll-control="targetCheckDefense"]'));
    // The Defense reaches the card, which is drawn again with the step relabelled.
    document.querySelector("li").innerHTML =
      '<button data-roll-control="resolveAttack" class="sc2-primary-action">Resolve</button><button data-roll-control="targetCheckDefense">Defense 15 sent · Check again</button>';
    document.body.focus();
    restore(record, document);
  }, uiModuleUrl("module/apps/focus-return.mjs"));
  await expect(page.getByRole("button", { name: "Defense 15 sent · Check again" })).toBeFocused();
});

test("a new dialog or another window cancels a delayed focus repair", async ({ page }) => {
  await page.setContent(
    '<div class="application" id="old"><button>Old</button></div><div class="application" id="new"><input aria-label="New choice" /></div>'
  );
  await page.evaluate(async url => {
    const { laterUnlessMoved } = await import(url);
    window.repairs = 0;
    laterUnlessMoved(document, () => {
      window.repairs++;
      document.querySelector("button").focus();
    }, [30, 80]);
    document.querySelector("input").focus();
    document.querySelector("input").remove();
  }, uiModuleUrl("module/apps/focus-return.mjs"));
  await page.waitForTimeout(120);
  expect(await page.evaluate(() => window.repairs)).toBe(0);
});

test("an unrelated dialog never inherits Next turn as its opener", async ({ page }) => {
  await page.setContent(
    '<div class="application" id="console"><button data-action="nextTurn">Next turn</button></div>'
  );
  await page.evaluate(async url => {
    const hooks = new Map();
    window.Hooks = {
      on(name, fn) {
        const list = hooks.get(name) ?? [];
        list.push(fn);
        hooks.set(name, list);
      }
    };
    const { installFocusReturn } = await import(url);
    installFocusReturn();
    document.querySelector("button").focus();
    const app = {};
    for (const fn of hooks.get("renderDialogV2")) fn(app);
    window.unrelatedOpener = app._sc2Opener ?? null;
  }, uiModuleUrl("module/apps/focus-return.mjs"));
  expect(await page.evaluate(() => window.unrelatedOpener)).toBe(null);
});

test("closing an unrelated native dialog repairs automatic Next turn focus to its window", async ({ page }) => {
  await page.setContent(
    '<div class="application" id="console"><div class="window-content"><button data-action="nextTurn">Next turn</button></div></div>'
  );
  await page.evaluate(async url => {
    const hooks = new Map();
    window.Hooks = {
      on: (name, fn) => {
        const list = hooks.get(name) ?? [];
        list.push(fn);
        hooks.set(name, list);
      }
    };
    (await import(url)).installFocusReturn();
    document.querySelector("button").focus();
    const dialog = document.createElement("dialog");
    dialog.innerHTML = "<input />";
    document.body.append(dialog);
    dialog.showModal();
    const app = {};
    hooks.get("renderDialogV2").forEach(fn => fn(app));
    dialog.close();
    dialog.remove();
    document.querySelector("button").focus();
    hooks.get("closeDialogV2").forEach(fn => fn(app));
    setTimeout(() => document.querySelector("button").focus(), 10);
  }, uiModuleUrl("module/apps/focus-return.mjs"));
  await expect(page.locator(".window-content")).toBeFocused();
  await page.waitForTimeout(450);
  await expect(page.getByRole("button", { name: "Next turn" })).not.toBeFocused();
});

test("restoring a popup's control opens Chat and focuses its matching persistent card", async ({ page }) => {
  await page.setContent(
    '<div id="chat" hidden><ol id="chat-log"><li data-message-id="card"><button data-action="resolve">Resolve in Chat</button></li></ol></div><article data-message-id="card"><button data-action="resolve">Popup Resolve</button></article>'
  );
  await page.evaluate(async url => {
    const { describe, restore } = await import(url);
    window.ui = {
      sidebar: {
        expanded: false,
        toggleExpanded(value) {
          this.expanded = value;
        },
        changeTab(tab) {
          window.openedTab = tab;
          document.querySelector("#chat").hidden = false;
        }
      }
    };
    const record = describe(document.querySelector("article button"));
    restore(record, document);
  }, uiModuleUrl("module/apps/focus-return.mjs"));
  await expect(page.getByRole("button", { name: "Resolve in Chat" })).toBeFocused();
  await expect(page.getByRole("button", { name: "Resolve in Chat" })).toBeInViewport();
  expect(await page.evaluate(() => window.openedTab)).toBe("chat");
});

test("Next Wealth keeps the allocation column the player was editing", async ({ page }) => {
  await page.setContent(
    '<div id="sheet" data-sc2-last-wealth="system.wealthAllocation.possessions"><section data-tab="gear"><label>Lifestyle<input type="number" name="system.wealthAllocation.lifestyle" value="0" /></label><label>Possessions<input type="number" name="system.wealthAllocation.possessions" value="1" /></label></section></div>'
  );
  await page.evaluate(async url => {
    const { focusSetupTask } = await import(url);
    focusSetupTask(document.querySelector("#sheet"), { tab: "gear", order: "60" });
  }, uiModuleUrl("module/sheets/agent-ux.mjs"));
  await expect(page.getByRole("spinbutton", { name: "Possessions" })).toBeFocused();
});

test("agent sheet tabs preserve minimum click target height and readable text at compact and default widths", async ({
  page
}) => {
  const labels = ["Play", "Skills", "Gear", "Abilities", "Dossier"];
  const tabLinks = labels
    .map((label, i) => `<a data-tab="${label.toLowerCase()}"${i === 0 ? ' class="active"' : ""}>${label}</a>`)
    .join("");
  for (const width of [640, 860]) {
    await page.setContent(
      `<style>${css}*{box-sizing:border-box}.application{width:${width}px;height:650px;display:flex;flex-direction:column}.window-content{flex:1;min-height:0}</style>
      <div class="application spycraft2 sheet agent play-mode"><form class="window-content">
      <aside class="sheet-rail">Rail</aside>
      <nav class="sheet-tabs">${tabLinks}</nav>
      <section class="tab active">Play</section></form></div>`
    );
    const tabs = await page.locator(".sheet-tabs a").evaluateAll(elements =>
      elements.map(el => ({
        text: el.textContent,
        height: el.getBoundingClientRect().height,
        fontSize: parseFloat(getComputedStyle(el).fontSize)
      }))
    );
    expect(tabs).toHaveLength(labels.length);
    for (const tab of tabs) {
      // The compact floor (style guide 5.5): nothing interactive is under 28px tall (#249, B-089).
      expect(tab.height, `${width}px ${tab.text} height`).toBeGreaterThanOrEqual(28);
      expect(tab.height, `${width}px ${tab.text} height`).toBeLessThan(31);
      expect(tab.fontSize, `${width}px ${tab.text} fontSize`).toBe(13);
    }
    expect(await page.locator(".window-content").evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  }
});

test("skill pins visibly distinguish saved selection after sheet enhancement", async ({ page }) => {
  const context = {
    tab: {},
    system: {},
    skills: [false, true].map((pinned, index) => ({
      key: `skill${index}`,
      name: `Skill ${index}`,
      ranks: 0,
      pinned,
      abilityLabel: "WIS",
      totals: [],
      threatLabel: "20",
      capLabel: "None"
    }))
  };
  const html = createEnvironment().render("systems/spycraft2/templates/actor/agent-skills.hbs", context);
  // Enhancement adds .sc2-icon-button, whose pressed background fades in over 120 ms; read the settled colours.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setContent(`<style>${css}</style><div class="spycraft2 application sheet agent play-mode">${html}</div>`);
  await page.evaluate(async url => {
    const { enhanceTooltips } = await import(url);
    enhanceTooltips(document.querySelector(".spycraft2"));
  }, uiModuleUrl("module/apps/ui-tooltips.mjs"));
  const pins = page.locator(".sc2-pin-skill");
  await expect(pins.nth(0)).toHaveAttribute("aria-pressed", "false");
  await expect(pins.nth(1)).toHaveAttribute("aria-pressed", "true");
  const backgrounds = await pins.evaluateAll(list => list.map(el => getComputedStyle(el).backgroundColor));
  expect(backgrounds[0]).not.toBe(backgrounds[1]);
  await expect(pins.nth(1)).toHaveAccessibleName("Remove Skill 1 from the Play tab");
  await expect(pins.nth(1).locator(".sc2-button-icon")).toHaveClass(/fa-thumbtack/);
});

for (const theme of ["light", "dark"])
  for (const width of [1280, 1366])
    test(`gear sections collapse and retain their state in ${theme} at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 768 });
      const html = createEnvironment().render("systems/spycraft2/templates/actor/agent-gear.hbs", {
        tab: { cssClass: "active" },
        system: { encumbrance: { weight: 27, load: "light" }, dr: { melee: 1, other: 0 } }
      });
      const memoryUrl = `data:text/javascript;base64,${Buffer.from(readFileSync(new URL("../../module/apps/disclosure-memory.mjs", import.meta.url), "utf8")).toString("base64")}`;
      await page.setContent(
        `<style>${css}</style><body class="theme-${theme}"><form class="spycraft2 sheet agent application">${html}</form></body>`
      );
      await page.evaluate(async url => {
        window.gearState = {};
        window.rememberGear = (await import(url)).rememberDisclosures;
        window.rememberGear(document.querySelector("form"), window.gearState);
      }, memoryUrl);
      const keys = await page
        .locator(".gear > details, .gear > .gear-section-frame > details")
        .evaluateAll(nodes => nodes.map(n => n.dataset.key));
      expect(keys).toEqual([
        "gearLoadout",
        "gearWeapons",
        "gearArmor",
        "gearItems",
        "gearLoad",
        "gearVehicles",
        "gearPlanning"
      ]);
      await expect(page.locator('[data-key="gearLoad"]')).toContainText("27");
      await expect(page.locator('[data-key="gearPlanning"]')).not.toContainText("27");
      for (const key of keys.slice(0, -1)) {
        const section = page.locator(`[data-key="${key}"]`);
        await section.locator(":scope > summary").click({ position: { x: 5, y: 5 } });
        await expect(section).not.toHaveAttribute("open");
      }
      await page.waitForFunction(() => window.gearState.gearItems === false);
      await page.evaluate(markup => {
        document.querySelector("form").innerHTML = markup;
        window.rememberGear(document.querySelector("form"), window.gearState);
      }, html);
      const gear = page.locator('[data-key="gearItems"]');
      await expect(gear).not.toHaveAttribute("open");
      await gear.locator(":scope > summary").focus();
      await page.keyboard.press("Enter");
      await expect(gear).toHaveAttribute("open");
      // Emulate the application's delegated action listener, including an immediate redraw.
      await page.evaluate(markup => {
        window.bannerActions = [];
        document.querySelector("form").addEventListener("click", event => {
          const button = event.target.closest(".gear-banner-actions button[data-action]");
          if (!button) return;
          const section = button.parentElement.parentElement.querySelector(":scope > details[data-key]");
          window.bannerActions.push({
            key: section.dataset.key,
            action: button.dataset.action,
            type: button.dataset.type,
            ...(button.dataset.common ? { common: button.dataset.common } : {}),
            open: section.open
          });
          document.querySelector("form").innerHTML = markup;
          window.rememberGear(document.querySelector("form"), window.gearState);
        });
      }, html);
      let actions = 0;
      for (const [key, type] of [
        ["gearWeapons", "weapon"],
        ["gearArmor", "armor"],
        ["gearItems", "gear"],
        ["gearVehicles", "vehicle"]
      ]) {
        const section = page.locator(`[data-key="${key}"]`);
        if (await section.evaluate(node => node.open))
          await section.locator(":scope > summary").click({ position: { x: 5, y: 5 } });
        const bannerGroup = page.locator(`.gear-section-frame:has(> [data-key="${key}"]) > .gear-banner-actions`);
        await expect(section.locator("summary button, summary [data-action]")).toHaveCount(0);
        const browse = bannerGroup.locator('[data-action="browse"]');
        const add = bannerGroup.locator('[data-action="createItem"]:not([data-common="true"])');
        await expect(browse).toBeVisible();
        await expect(add).toBeVisible();
        const bannerBox = await section.locator("summary").boundingBox();
        const buttonBox = await add.boundingBox();
        expect(buttonBox.x + buttonBox.width).toBeLessThanOrEqual(bannerBox.x + bannerBox.width);
        expect(buttonBox.y + buttonBox.height).toBeLessThanOrEqual(bannerBox.y + bannerBox.height);
        await browse.click();
        await expect(section).toHaveAttribute("open");
        expect(await page.evaluate(() => window.bannerActions.at(-1))).toEqual({
          key,
          type,
          action: "browse",
          open: true
        });
        await section.locator(":scope > summary").click({ position: { x: 5, y: 5 } });
        await expect(section).not.toHaveAttribute("open");
        await add.focus();
        await page.keyboard.press("Space");
        await expect(section).toHaveAttribute("open");
        expect(await page.evaluate(() => window.bannerActions.at(-1))).toEqual({
          key,
          type,
          action: "createItem",
          open: true
        });
        // Reusing the same banner action while expanded must not collapse it or dispatch twice.
        await browse.focus();
        await page.keyboard.press("Enter");
        await expect(section).toHaveAttribute("open");
        actions += 3;
        expect(await page.evaluate(() => window.bannerActions.length)).toBe(actions);
        if (key === "gearItems") {
          await expect(section.locator(':scope > p [data-common="true"]')).toHaveCount(0);
          const addCommon = bannerGroup.locator('[data-action="createItem"][data-common="true"]');
          await expect(addCommon).toBeVisible();
          const commonBox = await addCommon.boundingBox();
          const gearBannerBox = await section.locator("summary").boundingBox();
          expect(commonBox.x + commonBox.width).toBeLessThanOrEqual(gearBannerBox.x + gearBannerBox.width);
          expect(commonBox.y + commonBox.height).toBeLessThanOrEqual(gearBannerBox.y + gearBannerBox.height);
          // Clicking Add custom Common Item while open keeps the disclosure open and dispatches the action.
          await addCommon.click();
          await expect(section).toHaveAttribute("open");
          expect(await page.evaluate(() => window.bannerActions.at(-1))).toEqual({
            key,
            type,
            action: "createItem",
            common: "true",
            open: true
          });
          // Clicking Add custom Common Item while collapsed expands the section and dispatches the action.
          await section.locator(":scope > summary").click({ position: { x: 5, y: 5 } });
          await expect(section).not.toHaveAttribute("open");
          await addCommon.click();
          await expect(section).toHaveAttribute("open");
          expect(await page.evaluate(() => window.bannerActions.at(-1))).toEqual({
            key,
            type,
            action: "createItem",
            common: "true",
            open: true
          });
          actions += 2;
          expect(await page.evaluate(() => window.bannerActions.length)).toBe(actions);
        }
      }
      // At a narrow sheet width, the Gear banner buttons wrap inside the banner, clear of its title, without breaking toggle.
      await page.setViewportSize({ width: 480, height: 768 });
      // The banner fits its wrapped actions on the next frame (a ResizeObserver).
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      const narrowGear = page.locator('[data-key="gearItems"]');
      const narrowBannerBox = await narrowGear.locator("summary").boundingBox();
      for (const btn of await page
        .locator('.gear-section-frame:has(> [data-key="gearItems"]) > .gear-banner-actions button')
        .all()) {
        const box = await btn.boundingBox();
        expect(box.x).toBeGreaterThanOrEqual(narrowBannerBox.x);
        expect(box.y).toBeGreaterThanOrEqual(narrowBannerBox.y);
        expect(box.x + box.width).toBeLessThanOrEqual(narrowBannerBox.x + narrowBannerBox.width + 1);
        expect(box.y + box.height).toBeLessThanOrEqual(narrowBannerBox.y + narrowBannerBox.height + 1);
        // The title keeps its own room: no button is drawn over it.
        const titleBox = await narrowGear.locator("summary").evaluate(summary => {
          const range = document.createRange();
          range.selectNodeContents(summary);
          const { x, y, width, height } = range.getBoundingClientRect();
          return { x, y, width, height };
        });
        expect(box.x >= titleBox.x + titleBox.width || box.y >= titleBox.y + titleBox.height).toBe(true);
      }
      await narrowGear.locator(":scope > summary").click({ position: { x: 5, y: 5 } });
      await expect(narrowGear).not.toHaveAttribute("open");
      await narrowGear.locator(":scope > summary").click({ position: { x: 5, y: 5 } });
      await expect(narrowGear).toHaveAttribute("open");
    });

test("minimizing a sheet and changing its mode hide even grid and flex components", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 600 });
  await page.setContent(`<style>${css}</style>
    <div class="spycraft2 application sheet agent play-mode">
      <div class="window-content">
        <span class="sc2-chip edit-only">Edit</span>
        <span class="sc2-chip play-only">Play</span>
        <span class="sc2-chip" hidden>Unavailable</span>
      </div>
    </div>`);
  const sheet = page.locator(".sheet");
  await expect(page.locator(".edit-only")).toBeHidden();
  await expect(page.locator(".play-only")).toBeVisible();
  await expect(page.locator(".sc2-chip[hidden]")).toBeHidden();
  await sheet.evaluate(el => el.classList.add("minimized"));
  await expect(page.locator(".window-content")).toBeHidden();
  await sheet.evaluate(el => {
    el.classList.remove("minimized");
    el.classList.replace("play-mode", "edit-mode");
  });
  await expect(page.locator(".play-only")).toBeHidden();
  await expect(page.locator(".edit-only")).toBeVisible();
});

test("dialog search labels have no trailing margin and filtered choices stay hidden", async ({ page }) => {
  await page.setContent(`<style>${css}</style>
    <div class="spycraft2 application sc2-dialog"><div class="dialog-content">
      <div class="sc2-option-search"><label>Find<input type="search"></label></div>
      <label hidden><input type="checkbox">Choice</label>
    </div></div>`);
  await expect(page.locator(".sc2-option-search label")).toHaveCSS("margin-bottom", "0px");
  const choice = page.locator("label:has(input[type=checkbox])");
  await expect(choice).toBeHidden();
  await choice.evaluate(el => (el.hidden = false));
  await expect(choice).toHaveCSS("display", "flex");
});

test("NPC header shows only the summary for the current sheet mode", async ({ page }) => {
  const environment = createEnvironment();
  for (const editMode of [true, false]) {
    const html = environment.render("systems/spycraft2/templates/actor/npc-sheet.hbs", {
      actor: { name: "Summary test" },
      editable: true,
      editMode,
      system: { npcProfile: { enabled: true }, effectiveThreatLevel: 10, defense: { total: 24 } }
    });
    await page.setContent(`<style>${css}</style>
      <main class="application spycraft2 sheet actor npc ${editMode ? "edit" : "play"}-mode">
        <div class="window-content">${html}</div>
      </main>`);
    const header = page.locator(".sheet-header");
    await expect(header.locator(".summary:visible")).toHaveCount(1);
    await expect(header.locator(editMode ? ".summary.edit-only" : ".summary.play-only")).toBeVisible();
  }
});
