/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import { test, expect } from "@playwright/test";
import { createEnvironment } from "../lib/hbs-harness.mjs";
import { systemCss } from "../lib/system-css.mjs";
import { markSecondaryAttacks } from "../../module/apps/fight-presence.mjs";
import { npcDamageBadgeText } from "../../module/apps/token-labels.mjs";
import { npcIsSpecial } from "../../module/rules/gc/npc-state.mjs";
import { recordOwnSubmittedStrategy } from "../../module/apps/conflict-choice.mjs";
import { conflictStrips } from "../../module/apps/conflict-strip.mjs";
import { npcConditionStamps, npcDefenseLossText } from "../../module/sheets/agent-ux.mjs";

const css = systemCss();

function makeNpcContext({
  special = false,
  graded = true,
  promoted = false,
  npcType = special ? "special" : "standard",
  actorName = special ? "Special Viper Operative" : "Dock Guard",
  weapons = 3,
  flatFooted = true,
  dexterityLost = flatFooted ? 2 : 0,
  dodgeLost = 0,
  dispositions = []
} = {}) {
  const weaponDefs = [
    { name: "Backup Derringer", damage: "1d6", facts: "threat 19–20 · error 1 · range 10 ft." },
    { name: "Suppressed SMG", damage: "1d10+2", facts: "threat 19–20 · error 1 · range 30 ft." },
    { name: "Tactical Knife", damage: "1d6+2", facts: "threat 19–20 · error 1" }
  ];
  const weaponRows = Array.from({ length: weapons }, (_, i) => {
    const def = weaponDefs[i % weaponDefs.length];
    return {
      item: { id: `w${i}`, name: def.name, system: { damage: def.damage, equipped: i > 0 } },
      brace:
        i === 1
          ? { id: "w1", label: "Brace", ariaLabel: "Brace with Suppressed SMG (half action)", taken: false }
          : null,
      attack: { total: 4 },
      facts: def.facts
    };
  });
  markSecondaryAttacks(weaponRows);
  const system = {
    effectiveThreatLevel: 4,
    npcType,
    promoted,
    defense: { total: 12, dexterity: 0, dodgeLost },
    initiative: { total: 3 },
    bab: 4,
    vitality: { value: 16, max: 42 },
    wounds: { value: 14, max: 15 },
    npcProfile: { enabled: graded },
    conditionContext: flatFooted ? { flatFooted: true } : {},
    defenseConditions: { vulnerable: flatFooted, dexterityLost, dodgeLost },
    qualityEffects: { notes: [] }
  };
  const vulnerableDefenseNote = npcDefenseLossText(system);
  return {
    appId: "npc-test",
    editable: true,
    editMode: false,
    isGM: true,
    actor: { name: actorName, img: "", flags: { spycraft2: {} } },
    npcTypes: { standard: "Standard", special: "Special", animal: "Animal" },
    system,
    vulnerableDefenseNote,
    showVulnerableNote: !!vulnerableDefenseNote,
    healthChip: special ? "Vitality 16/42 · Wounds 14/15" : "Damage save +4 · DC 14 (Standing)",
    conditionStamps: npcConditionStamps(system, flatFooted ? ["Flat-footed"] : []),
    weapons: weaponRows,
    abilities: [
      { key: "str", label: "Strength", abbr: "STR", mod: 1, value: 12 },
      { key: "dex", label: "Dexterity", abbr: "DEX", mod: 2, value: 14 },
      { key: "con", label: "Constitution", abbr: "CON", mod: 1, value: 12 },
      { key: "int", label: "Intelligence", abbr: "INT", mod: 0, value: 10 },
      { key: "wis", label: "Wisdom", abbr: "WIS", mod: 1, value: 12 },
      { key: "cha", label: "Charisma", abbr: "CHA", mod: 0, value: 10 }
    ],
    saves: [
      { key: "fort", label: "Fortitude", total: 2 },
      { key: "ref", label: "Reflex", total: 3 },
      { key: "will", label: "Will", total: 2 }
    ],
    npc: {
      special,
      animal: npcType === "animal",
      result: {
        stats: { resilience: 3 },
        competence: 4,
        normalCompetence: 4,
        competenceCondition: { state: "normal" }
      },
      skills: [
        { key: "notice", resolved: { bonus: 4 } },
        { key: "sneak", resolved: { bonus: 4 } }
      ],
      skillOptions: { notice: "Notice", sneak: "Sneak" }
    },
    gcPlay: {
      special,
      baseDisposition: "neutral",
      dispositions,
      damage: {
        bonus: 4,
        nextDC: 14,
        tough: 0,
        stateLabel: "Standing",
        track: { accumulated: 8, failures: 0, ignored: 0 }
      }
    },
    nonLethal: { stress: 0, subdual: 0 },
    showSpecialVitalsInBlock: true,
    playLabels: {
      stress: "Stress damage",
      subdual: "Subdual damage",
      rest: "Rest and recover",
      dying: "Dying: roll to stabilize",
      reload: "Reload"
    },
    tips: {}
  };
}

for (const theme of ["theme-light", "theme-dark"]) {
  test(`NPC Play ${theme} leads with the damage save only without weapons`, async ({ page }) => {
    for (const weapons of [0, 1]) {
      const html = createEnvironment().render(
        "systems/spycraft2/templates/actor/npc-sheet.hbs",
        makeNpcContext({ weapons })
      );
      await page.setContent(
        `<style>${css}</style><div class="spycraft2 sheet npc application play-mode ${theme}" style="width:480px">${html}</div>`
      );
      expect(await page.locator(".sc2-primary-action").count()).toBe(weapons ? 0 : 1);
      await expect(page.locator('[data-action="npcDamageSave"]')).toHaveClass(
        weapons ? "sc2-action" : /sc2-primary-action/
      );
    }
  });
}
const npcBranches = [
  { name: "graded Standard NPC", special: false, graded: true, promoted: false, npcType: "standard" },
  { name: "ungraded Standard NPC", special: false, graded: false, promoted: false, npcType: "standard" },
  { name: "graded Special NPC", special: true, graded: true, promoted: false, npcType: "special" },
  { name: "ungraded Special NPC", special: true, graded: false, promoted: false, npcType: "special" },
  {
    name: "promoted NPC",
    special: true,
    graded: true,
    promoted: true,
    npcType: "standard",
    actorName: "Promoted Viper Operative"
  },
  {
    name: "partner NPC",
    special: true,
    graded: false,
    promoted: false,
    npcType: "animal",
    actorName: "Bracken — Animal Partner"
  }
];
for (const { branch, theme } of npcBranches.flatMap(branch =>
  ["theme-light", "theme-dark"].map(theme => ({ branch, theme }))
)) {
  test(`W4.3 ${theme} ${branch.name} Play sheet puts Weapons & Health first, hides Edit/max tiles, and fits <= 536px at 480x640 while flat-footed`, async ({
    page
  }) => {
    await page.setViewportSize({ width: 480, height: 640 });
    const html = createEnvironment().render("systems/spycraft2/templates/actor/npc-sheet.hbs", makeNpcContext(branch));
    await page.setContent(
      `<style>${css} body { margin: 0; font: 14px/1.4 "Signika", system-ui, sans-serif; }</style><div class="spycraft2 sheet npc application play-mode ${theme}" style="width:480px"><div class="window-content" style="padding:8px">${html}</div></div>`
    );
    await expect(page.locator(".sheet-header")).not.toContainText("Initiative");
    await expect(page.locator(branch.graded ? ".npc-graded-summary" : ".npc-secondary-stats")).toContainText(
      "Initiative"
    );
    const controls = page.locator(
      ".npc-saves-row button, .npc-skill-line button, .npc-special-meters button, .npc-special-meters input"
    );
    expect
      .soft(await controls.evaluateAll(nodes => Math.min(...nodes.map(n => n.getBoundingClientRect().height))))
      .toBeGreaterThanOrEqual(28);
    expect(await page.locator(".sc2-primary-action").count()).toBe(1);
    await expect(page.locator('[data-item-id="w1"] [data-action="rollAttack"]')).toHaveClass(/sc2-primary-action/);
    if (!branch.special) await expect(page.locator('[data-action="npcDamageSave"]')).toHaveClass("sc2-action");
    // Play mode hides Browse/Add weapon builder buttons and keeps the lost-Defense note off its own line.
    await expect(page.locator('[data-action="browse"]')).toHaveCount(0);
    await expect(page.locator('[data-action="createItem"]')).toHaveCount(0);
    await expect(page.locator(".npc-vulnerable-note")).toHaveCount(0);
    // Lost-Defense description is keyboard and screen-reader reachable on the Flat-footed stamp.
    const flatFootedStamp = page.locator(".sheet-header .sc2-stamp", { hasText: "Flat-footed" });
    await expect(flatFootedStamp).toHaveCount(1);
    await expect(flatFootedStamp).toHaveAttribute("tabindex", "0");
    await expect(flatFootedStamp).toHaveAttribute("data-tooltip", /Lost \+2 Dexterity to Defense\./);
    await expect(flatFootedStamp).toHaveAttribute("aria-label", /Lost \+2 Dexterity to Defense\./);
    // Standalone Vitality max / Wounds max tiles are never rendered in Play.
    await expect(page.getByText("Vitality max", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Wounds max", { exact: true })).toHaveCount(0);
    // Special NPCs never display Standard Damage Save; Standard NPCs always do.
    if (branch.special) {
      await expect(page.locator(".npc-damage-save")).toHaveCount(0);
      await expect(page.locator(".npc-special-health")).toHaveCount(1);
    } else {
      await expect(page.locator(".npc-damage-save")).toHaveCount(1);
      await expect(page.locator(".npc-special-health")).toHaveCount(0);
    }
    if (branch.promoted) {
      await expect(page.locator('[data-action="endPromotion"]')).toHaveCount(1);
    }
    const metrics = await page.evaluate(() => {
      const sheet = document.querySelector(".spycraft2-sheet.npc");
      const top = sheet.getBoundingClientRect().top;
      const weapons = sheet.querySelector(".npc-weapons-block").getBoundingClientRect();
      const actions = sheet.querySelector(".npc-actions").getBoundingClientRect();
      const abilities = sheet.querySelector(".abilities-row").getBoundingClientRect();
      const firstSave = sheet.querySelector('.npc-saves-row [data-action="rollSave"]').getBoundingClientRect();
      const disposition = sheet
        .querySelector('.npc-saves-row [data-action="manageDisposition"]')
        .getBoundingClientRect();
      return {
        weaponsBeforeAbilities: weapons.top < abilities.top,
        dispositionOnSavesRow: Math.abs(disposition.top - firstSave.top) <= 4,
        throughActionsHeight: Math.round(actions.bottom - top)
      };
    });
    await expect(page.locator('[data-action="takeBrace"]')).toHaveAttribute("aria-pressed", "false");
    expect(metrics.weaponsBeforeAbilities).toBe(true);
    expect(metrics.dispositionOnSavesRow).toBe(true);
    expect(metrics.throughActionsHeight).toBeLessThanOrEqual(536);
  });
}

test("W4.3 NPC saves row keeps Disposition on one row under wide fonts, long disposition lists, and 420px minimum width", async ({
  page
}) => {
  const longDispositions = [
    { name: "Luka Petrov", grade: "helpful" },
    { name: "Noor Al-Masri", grade: "unfriendly" }
  ];
  const expectedFullLabel = "Disposition (neutral; Luka Petrov: helpful; Noor Al-Masri: unfriendly)";
  const wideFontCss = `body { margin: 0; font: 14px/1.4 Verdana, sans-serif; } .spycraft2-sheet.npc { letter-spacing: 0.05em; }`;

  for (const branch of [
    { name: "graded Standard NPC", special: false, graded: true, promoted: false, npcType: "standard" },
    { name: "ungraded Standard NPC", special: false, graded: false, promoted: false, npcType: "standard" },
    { name: "graded Special NPC", special: true, graded: true, promoted: false, npcType: "special" },
    { name: "ungraded Special NPC", special: true, graded: false, promoted: false, npcType: "special" },
    {
      name: "promoted NPC",
      special: true,
      graded: true,
      promoted: true,
      npcType: "standard",
      actorName: "Promoted Viper Operative"
    },
    {
      name: "partner NPC",
      special: true,
      graded: false,
      promoted: false,
      npcType: "animal",
      actorName: "Bracken — Animal Partner"
    }
  ]) {
    await page.setViewportSize({ width: 480, height: 640 });
    const html = createEnvironment().render(
      "systems/spycraft2/templates/actor/npc-sheet.hbs",
      makeNpcContext({ ...branch, dispositions: longDispositions })
    );
    await page.setContent(
      `<style>${css} ${wideFontCss}</style><div class="spycraft2 sheet npc application play-mode" style="width:480px"><div class="window-content" style="padding:8px">${html}</div></div>`
    );
    const dispBtn = page.locator('.npc-saves-row [data-action="manageDisposition"]');
    await expect(dispBtn).toHaveAttribute("aria-label", expectedFullLabel);
    await expect(dispBtn).toHaveAttribute("data-tooltip", expectedFullLabel);
    const metrics = await page.evaluate(() => {
      const sheet = document.querySelector(".spycraft2-sheet.npc");
      const row = sheet.querySelector(".npc-saves-row");
      const buttons = [...row.querySelectorAll("button")].map(b => b.getBoundingClientRect());
      const overlap = buttons.some((rect, i) => i > 0 && rect.left < buttons[i - 1].right - 0.5);
      const sameRow = buttons.every(rect => Math.abs(rect.top - buttons[0].top) <= 4);
      const actions = sheet.querySelector(".npc-actions").getBoundingClientRect();
      return {
        sameRow,
        overlap,
        rowOverflowX: row.scrollWidth > row.clientWidth + 1,
        sheetOverflowX: sheet.scrollWidth > sheet.clientWidth + 1,
        throughActionsHeight: Math.round(actions.bottom - sheet.getBoundingClientRect().top)
      };
    });
    expect(metrics.sameRow, `${branch.name} wide-font sameRow`).toBe(true);
    expect(metrics.overlap, `${branch.name} wide-font overlap`).toBe(false);
    expect(metrics.rowOverflowX, `${branch.name} wide-font rowOverflowX`).toBe(false);
    expect(metrics.sheetOverflowX, `${branch.name} wide-font sheetOverflowX`).toBe(false);
    expect(metrics.throughActionsHeight, `${branch.name} wide-font height`).toBeLessThanOrEqual(536);
  }

  // At the 420px minimum width, the saves row stays free of overlap and sideways overflow.
  await page.setViewportSize({ width: 420, height: 640 });
  const minWidthHtml = createEnvironment().render(
    "systems/spycraft2/templates/actor/npc-sheet.hbs",
    makeNpcContext({ special: true, graded: true, dispositions: longDispositions })
  );
  await page.setContent(
    `<style>${css} body { margin: 0; font: 14px/1.4 "Signika", system-ui, sans-serif; }</style><div class="spycraft2 sheet npc application play-mode" style="width:420px"><div class="window-content" style="padding:8px">${minWidthHtml}</div></div>`
  );
  const minMetrics = await page.evaluate(() => {
    const sheet = document.querySelector(".spycraft2-sheet.npc");
    const row = sheet.querySelector(".npc-saves-row");
    const buttons = [...row.querySelectorAll("button")].map(b => b.getBoundingClientRect());
    const overlap = buttons.some((rect, i) => i > 0 && rect.left < buttons[i - 1].right - 0.5);
    const sameRow = buttons.every(rect => Math.abs(rect.top - buttons[0].top) <= 4);
    const dispBtn = row.querySelector('[data-action="manageDisposition"]').getBoundingClientRect();
    return {
      sameRow,
      overlap,
      dispHeight: Math.round(dispBtn.height),
      rowOverflowX: row.scrollWidth > row.clientWidth + 1,
      sheetOverflowX: sheet.scrollWidth > sheet.clientWidth + 1
    };
  });
  expect(minMetrics.sameRow).toBe(true);
  expect(minMetrics.overlap).toBe(false);
  expect(minMetrics.dispHeight).toBeGreaterThanOrEqual(26);
  expect(minMetrics.rowOverflowX).toBe(false);
  expect(minMetrics.sheetOverflowX).toBe(false);
});

test("W4.2b Agent Play consolidates multiple context lines and keeps 4 primary turn buttons + More actions", async ({
  page
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const html = createEnvironment().render("systems/spycraft2/templates/actor/play/dashboard.hbs", {
    startedCharacterCombat: true,
    halfActionsPerTurn: "2 half",
    roundActions: [
      { index: 0, spent: false, label: "Half action 1 of 2: free", tip: "Free" },
      { index: 1, spent: false, label: "Half action 2 of 2: free", tip: "Free" }
    ],
    roundActionsLeft: 2,
    ownTurn: true,
    turnHeading: "Your turn",
    playContextPrimary: {
      kind: "defense",
      line: "Guard is attacking you.",
      action: "checkWaitingDefense",
      messageId: "m1",
      label: "Check Defense"
    },
    playContextExtras: [
      { kind: "mission", name: "Operation Glass Wake", caliberLabel: "Caliber II", briefingLabel: "Briefing" },
      { kind: "readied", line: "Readied action waiting." }
    ],
    playContextExtrasLabel: "2 waiting",
    playMoreActionsLabel: "More actions",
    playSkillActionLabel: "Skill…",
    turnAttack: { id: "w1", label: "Attack: Walther PPK", ariaLabel: "Roll attack with Walther PPK +6" },
    endTurnLabel: "End turn",
    canEndTurn: true,
    endTurnPrimary: false,
    weapons: [
      {
        item: { id: "w1", name: "Walther PPK", system: { damage: "1d10+1" } },
        attack: { total: 6 },
        brace: { id: "w1", label: "Brace", ariaLabel: "Brace with Walther PPK (half action)", taken: true },
        aim: { id: "w1", label: "Aim (half action)", ariaLabel: "Aim with Walther PPK (half action)", taken: false },
        shots: { loaded: 7, capacity: 7, empty: false },
        facts: "20 ft · 20"
      },
      {
        item: { id: "w2", name: "Combat Knife", system: { damage: "1d6+1" } },
        attack: { total: 5 },
        secondaryAttack: true,
        facts: "Melee · 19–20"
      },
      {
        item: { id: "w3", name: "Backup Pistol", system: { damage: "1d8" } },
        attack: { total: 4 },
        secondaryAttack: true,
        facts: "15 ft"
      }
    ],
    playSkills: [
      { key: "notice", name: "Notice", totalsLabel: "+7", rollLabel: "Roll Notice +7" },
      { key: "sneak", name: "Sneak", totalsLabel: "+6", rollLabel: "Roll Sneak +6" },
      { key: "bluff", name: "Bluff", totalsLabel: "+5", rollLabel: "Roll Bluff +5" },
      { key: "search", name: "Search", totalsLabel: "+5", rollLabel: "Roll Search +5" }
    ],
    playLabels: { allSkills: "All skills", allSkillsHint: "Open all skills", reload: "Reload" },
    system: { speed: 30, postureMovement: { prone: false } }
  });
  await page.setContent(
    `<style>${css} body { margin: 0; }</style><div class="spycraft2 sheet agent application play-mode" style="width:376px"><div class="window-content" style="padding:8px">${html}</div></div>`
  );
  // Aim stays strictly on weapon rows, never duplicated in the top turn strip.
  await expect(page.locator('.play-turn-primary [data-action="takeAim"]')).toHaveCount(0);
  await expect(page.locator('.dashboard-weapons [data-action="takeAim"]')).toHaveCount(1);
  await expect(page.locator('.dashboard-weapons [data-action="takeBrace"]')).toHaveAttribute("aria-pressed", "true");
  // Extra contexts collapse cleanly under "2 waiting".
  await expect(page.locator(".sc2-extra-context > summary")).toHaveText("2 waiting");
  // Strictly 1 .sc2-primary-action in the Play region.
  await expect(page.locator(".play-dashboard .sc2-primary-action")).toHaveCount(1);
  // Base blocks + 1 context line through 2 weapons + skills fit <= 594px body height without scrolling
  // (with the third weapon naturally below the fold when more than two weapons are equipped).
  const metrics = await page.evaluate(() => {
    const dash = document.querySelector(".play-dashboard");
    const top = dash.getBoundingClientRect().top;
    const weapons = [...dash.querySelectorAll(".dashboard-weapons .sc2-weapon")];
    const thirdWeaponHeight = weapons[2] ? weapons[2].getBoundingClientRect().height : 0;
    const skills = dash.querySelector(".dashboard-skills").getBoundingClientRect();
    return {
      withTwoWeapons: Math.round(skills.bottom - top - thirdWeaponHeight),
      withThreeWeapons: Math.round(skills.bottom - top)
    };
  });
  expect(metrics.withTwoWeapons).toBeLessThanOrEqual(558);
  expect(metrics.withThreeWeapons).toBeLessThanOrEqual(594);

  // Pre-review P2-1 regression: ungraded Special NPC in Edit mode has exactly one Vitality/Wounds value input.
  const editSpecialHtml = createEnvironment().render("systems/spycraft2/templates/actor/npc-sheet.hbs", {
    ...makeNpcContext({ special: true, graded: false }),
    editMode: true,
    showSpecialVitalsInBlock: false
  });
  await page.setContent(
    `<style>${css} body { margin: 0; }</style><div class="spycraft2 sheet npc application edit-mode" style="width:480px"><div class="window-content" style="padding:8px">${editSpecialHtml}</div></div>`
  );
  await expect(page.locator(".npc-pinned")).toContainText("Initiative");
  await expect(page.locator('[name="system.vitality.value"]')).toHaveCount(1);
  await expect(page.locator('[name="system.wounds.value"]')).toHaveCount(1);
  await expect(page.locator(".npc-vulnerable-note")).toHaveText("Lost +2 Dexterity to Defense.");

  const editZeroLossHtml = createEnvironment().render("systems/spycraft2/templates/actor/npc-sheet.hbs", {
    ...makeNpcContext({ special: true, graded: false, dexterityLost: 0, dodgeLost: 0 }),
    editMode: true,
    showSpecialVitalsInBlock: false
  });
  await page.setContent(
    `<style>${css} body { margin: 0; }</style><div class="spycraft2 sheet npc application edit-mode" style="width:480px"><div class="window-content" style="padding:8px">${editZeroLossHtml}</div></div>`
  );
  await expect(page.locator(".npc-vulnerable-note")).toHaveCount(0);

  // Pre-review P2-2 regression: conflict strip as playContextPrimary retains its cue and safety warning.
  const conflictPrimaryHtml = createEnvironment().render("systems/spycraft2/templates/actor/play/dashboard.hbs", {
    startedCharacterCombat: false,
    ownTurn: false,
    turnHeading: "Actions",
    playContextPrimary: {
      kind: "conflict",
      id: "c-1",
      heading: "Dockside Chase",
      status: "Round 2 · Lead 5",
      cue: "Pick your Strategy before the GC reveals both.",
      safety: "If you fail this round, the contact escapes."
    },
    playContextExtras: [],
    playMoreActionsLabel: "More actions",
    playSkillActionLabel: "Skill…",
    weapons: [],
    playSkills: [],
    playLabels: { allSkills: "All skills", allSkillsHint: "Open all skills", reload: "Reload" },
    system: { speed: 30, postureMovement: { prone: false } }
  });
  await page.setContent(
    `<style>${css} body { margin: 0; }</style><div class="spycraft2 sheet agent application play-mode" style="width:376px"><div class="window-content" style="padding:8px">${conflictPrimaryHtml}</div></div>`
  );
  await expect(page.locator(".conflict-safety")).toBeVisible();
  await expect(page.locator(".conflict-safety")).toHaveText("If you fail this round, the contact escapes.");

  // Conflict safety warnings remain visible above the fold even when a waiting defense occupies playContextPrimary.
  const hoistedSafetyHtml = createEnvironment().render("systems/spycraft2/templates/actor/play/dashboard.hbs", {
    startedCharacterCombat: true,
    halfActionsPerTurn: "2",
    roundActions: [{ index: 0, spent: false, label: "Half action 1", tip: "Free" }],
    roundActionsLeft: 1,
    playContextPrimary: {
      kind: "defense",
      line: "Guard attacked you.",
      action: "checkWaitingDefense",
      messageId: "m-def",
      label: "Check Defense"
    },
    playContextSafetyWarnings: [{ heading: "Dockside Chase", safety: "If you fail this round, the contact escapes." }],
    playContextExtras: [
      {
        kind: "conflict",
        id: "c-2",
        heading: "Dockside Chase",
        status: "Pending: choose your Strategy.",
        side: "predator",
        canAsk: true,
        cue: "Pick a Strategy.",
        safety: "If you fail this round, the contact escapes."
      }
    ],
    playContextExtrasLabel: "1 more waiting",
    turnHeading: "Your turn",
    playSkillActionLabel: "Skill…",
    playMoreActionsLabel: "More actions",
    playLabels: { allSkillsHint: "All skills" },
    system: { speed: 30, postureMovement: { prone: false } }
  });
  await page.setContent(
    `<style>${css} body { margin: 0; }</style><div class="spycraft2 sheet agent application play-mode" style="width:376px"><div class="window-content" style="padding:8px">${hoistedSafetyHtml}</div></div>`
  );
  await expect(page.locator(".play-dashboard > .conflict-cue .conflict-safety")).toBeVisible();
});

test("Agent Play active Dramatic Conflict strip keeps base + context within 594px in light and dark at 1280x720 and 1366x768", async ({
  page
}) => {
  const foundryBaseline = `*{box-sizing:border-box}body{margin:0;font:14px/1.4 "Signika",system-ui,sans-serif}button{height:36px}`;
  const wideFontBaseline = `*{box-sizing:border-box}body{margin:0;font:14px/1.4 Verdana,sans-serif}button{height:36px}`;
  const env = createEnvironment();
  const buildStrip = (overrides = {}, { actorUuid = "Actor.p2", promptOpen = false } = {}) => {
    const [strip] = conflictStrips(
      { uuid: actorUuid, type: "agent", isOwner: true },
      {
        user: { id: "u1", isGM: false },
        conflicts: {
          "c-1": {
            name: "Rooftop pursuit",
            type: "chase",
            round: 2,
            lead: 5,
            step: "strategies",
            predator: { actorUuid: "Actor.p1" },
            prey: { actorUuid: "Actor.p2" },
            predatorStrategySubmitted: false,
            preyStrategySubmitted: false,
            ...overrides
          }
        },
        promptOpen: () => promptOpen
      }
    );
    return strip;
  };
  const baseContext = strip => ({
    startedCharacterCombat: true,
    halfActionsPerTurn: "2 half",
    roundActions: [
      { index: 0, spent: false, label: "Half action 1 of 2: free", tip: "Free" },
      { index: 1, spent: false, label: "Half action 2 of 2: free", tip: "Free" }
    ],
    roundActionsLeft: 2,
    ownTurn: true,
    turnHeading: "Your turn",
    playContextPrimary: { kind: "conflict", ...strip },
    playContextExtras: [
      { kind: "mission", name: "Operation Glass Wake", caliberLabel: "Caliber II", briefingLabel: "Briefing" }
    ],
    playContextExtrasLabel: "1 waiting",
    playMoreActionsLabel: "More actions",
    playSkillActionLabel: "Skill…",
    turnAttack: { id: "w1", label: "Attack: Walther PPK", ariaLabel: "Roll attack with Walther PPK +6" },
    endTurnLabel: "End turn",
    canEndTurn: true,
    endTurnPrimary: false,
    weapons: [
      {
        item: { id: "w1", name: "Walther PPK", system: { damage: "1d10+1" } },
        attack: { total: 6 },
        brace: { id: "w1", label: "Brace", ariaLabel: "Brace with Walther PPK (half action)", taken: false },
        aim: { id: "w1", label: "Aim (half action)", ariaLabel: "Aim with Walther PPK (half action)", taken: false },
        shots: { loaded: 7, capacity: 7, empty: false },
        facts: "20 ft · 20"
      },
      {
        item: { id: "w2", name: "Combat Knife", system: { damage: "1d6+1" } },
        attack: { total: 5 },
        secondaryAttack: true,
        facts: "Melee · 19–20"
      }
    ],
    playSkills: [
      { key: "notice", name: "Notice", totalsLabel: "+7", rollLabel: "Roll Notice +7" },
      { key: "sneak", name: "Sneak", totalsLabel: "+6", rollLabel: "Roll Sneak +6" },
      { key: "bluff", name: "Bluff", totalsLabel: "+5", rollLabel: "Roll Bluff +5" },
      { key: "search", name: "Search", totalsLabel: "+5", rollLabel: "Roll Search +5" }
    ],
    playLabels: { allSkills: "All skills", allSkillsHint: "Open all skills", reload: "Reload" },
    system: { speed: 30, postureMovement: { prone: false } }
  });

  const pendingStrip = buildStrip();
  const pendingHtml = env.render("systems/spycraft2/templates/actor/play/dashboard.hbs", baseContext(pendingStrip));

  for (const vp of [
    { width: 1280, height: 720 },
    { width: 1366, height: 768 }
  ]) {
    await page.setViewportSize(vp);
    for (const theme of ["theme-light", "theme-dark"]) {
      await page.setContent(
        `<style>${foundryBaseline}${css}</style><body class="${theme}"><div class="spycraft2 sheet agent application play-mode ${theme}" style="width:376px"><div class="window-content" style="padding:8px">${pendingHtml}</div></div></body>`
      );
      const metrics = await page.evaluate(() => {
        const dash = document.querySelector(".play-dashboard");
        const top = dash.getBoundingClientRect().top;
        const stripEl = dash.querySelector(".conflict-strip");
        const extraEl = dash.querySelector(".sc2-extra-context");
        const skills = dash.querySelector(".dashboard-skills").getBoundingClientRect();
        const stripRect = stripEl.getBoundingClientRect();
        const controls = [...stripEl.querySelectorAll("button, [tabindex='0']")].map(el => ({
          text: el.textContent?.trim() || el.getAttribute("aria-label"),
          rect: el.getBoundingClientRect(),
          scrollW: el.scrollWidth,
          clientW: el.clientWidth
        }));
        const issues = [];
        for (const c of controls) {
          if (c.rect.height < 27.5) issues.push({ kind: "short", text: c.text, height: c.rect.height });
          if (c.rect.right > stripRect.right + 0.5) issues.push({ kind: "overflow", text: c.text });
          if (c.clientW > 0 && c.scrollW > c.clientW + 1) issues.push({ kind: "clipped", text: c.text });
        }
        for (let i = 0; i < controls.length; i++) {
          for (let j = i + 1; j < controls.length; j++) {
            const a = controls[i].rect,
              b = controls[j].rect;
            if (
              Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
              Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1
            ) {
              issues.push({ kind: "overlap", a: controls[i].text, b: controls[j].text });
            }
          }
        }
        return {
          totalHeight: Math.round((skills.bottom - top) * 10) / 10,
          stripHeight: Math.round(stripRect.height * 10) / 10,
          baseHeight:
            Math.round((skills.bottom - top - stripRect.height - extraEl.getBoundingClientRect().height) * 10) / 10,
          stripOverflowX: stripEl.scrollWidth > stripEl.clientWidth + 1,
          issues
        };
      });
      // Saving >= 73px from the 143.8px baseline keeps live Foundry (661px -> <= 588px) within the 594px budget.
      expect(metrics.stripHeight, `${vp.width}x${vp.height} ${theme} strip height`).toBeLessThanOrEqual(70);
      expect(metrics.totalHeight, `${vp.width}x${vp.height} ${theme} base+context height`).toBeLessThanOrEqual(594);
      expect(metrics.baseHeight, `${vp.width}x${vp.height} ${theme} base height`).toBeLessThanOrEqual(482);
      expect(metrics.stripOverflowX, `${vp.width}x${vp.height} ${theme} strip overflowX`).toBe(false);
      expect(metrics.issues, `${vp.width}x${vp.height} ${theme} control geometry`).toEqual([]);

      // Required visible facts & button without opening anything.
      const strip = page.locator(".conflict-strip");
      await expect(strip).toContainText("Rooftop pursuit");
      await expect(strip).toContainText(/Round 2|round 2/);
      await expect(strip).toContainText("Lead 5");
      await expect(strip).toContainText("Prey");
      await expect(strip).toContainText(/pending/i);
      const askBtn = strip.locator('button[data-action="askStrategyPrompt"]');
      await expect(askBtn).toBeVisible();
      await expect(askBtn).toHaveText("Send my Strategy prompt again");

      // Explanation of conflict type, winning Leads & secrecy is reachable by mouse, keyboard, and screen reader.
      const help = strip.getByRole("img", { name: /Chase: Predator wins at Lead 0, Prey at Lead 10.*secret/ });
      await expect(help).toBeVisible();
      await expect(help).toHaveAttribute("tabindex", "0");
      await expect(help).toHaveAttribute("data-tooltip", /Chase: Predator wins at Lead 0, Prey at Lead 10.*secret/);
      await help.focus();
      await expect(help).toBeFocused();
    }
  }

  // Wide-font parity (e.g. Linux DejaVu Sans / Verdana): strip still stays <= 70px at 376px without wrapping.
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.setContent(
    `<style>${wideFontBaseline}${css}</style><body class="theme-light"><div class="spycraft2 sheet agent application play-mode theme-light" style="width:376px"><div class="window-content" style="padding:8px">${pendingHtml}</div></div></body>`
  );
  const wideStripH = await page
    .locator(".conflict-strip")
    .evaluate(el => Math.round(el.getBoundingClientRect().height * 10) / 10);
  expect(wideStripH, "wide-font strip height").toBeLessThanOrEqual(70);

  // Other conflict states (waiting on opponent, prompt open, revealed, predator side, long name) stay readable without overflow.
  for (const state of [
    { label: "waiting on opponent", opts: { preyStrategySubmitted: true } },
    { label: "prompt open", opts: {}, extra: { promptOpen: true } },
    { label: "revealed", opts: { step: "check" } },
    { label: "predator side", opts: {}, extra: { actorUuid: "Actor.p1" } },
    { label: "long name", opts: { name: "High-Speed Motorcade Extraction Across the Harbor Bridge" } }
  ]) {
    const html = env.render(
      "systems/spycraft2/templates/actor/play/dashboard.hbs",
      baseContext(buildStrip(state.opts, state.extra))
    );
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.setContent(
      `<style>${foundryBaseline}${css}</style><body class="theme-light"><div class="spycraft2 sheet agent application play-mode theme-light" style="width:376px"><div class="window-content" style="padding:8px">${html}</div></div></body>`
    );
    const overflowX = await page.locator(".conflict-strip").evaluate(el => el.scrollWidth > el.clientWidth + 1);
    expect(overflowX, `${state.label} overflowX`).toBe(false);
    await expect(page.locator(".conflict-strip")).toBeVisible();
  }
});

test("W4.2e & W4.3d conflict self-receipt stays private and opt-in GC NPC badge respects npcIsSpecial()", () => {
  // Submitting player sees their own Strategy name; opponent never sees it.
  recordOwnSubmittedStrategy("c-1", "predator", 2, "Break away");
  const conflict = {
    name: "Dockside Chase",
    type: "chase",
    round: 2,
    lead: 5,
    step: "strategies",
    predator: { actorUuid: "Actor.p1" },
    prey: { actorUuid: "Actor.p2" },
    predatorStrategySubmitted: true,
    preyStrategySubmitted: true
  };
  const predatorView = conflictStrips(
    { uuid: "Actor.p1", type: "agent", isOwner: true },
    { user: { isGM: false }, conflicts: { "c-1": conflict }, promptOpen: () => false }
  );
  const preyView = conflictStrips(
    { uuid: "Actor.p2", type: "agent", isOwner: true },
    { user: { isGM: false }, conflicts: { "c-1": conflict }, promptOpen: () => false }
  );
  expect(predatorView[0].status).toContain("Break away");
  expect(preyView[0].status).not.toContain("Break away");

  // GC-only opt-in canvas badge honors npcIsSpecial (standard, special, promoted, partner) and reads system.damageTrack.
  const prevGame = globalThis.game;
  globalThis.game = {
    user: { isGM: true },
    settings: {
      get: (_ns, key) =>
        key === "npcDamageCanvasBadge" ? true : key === "usagePeriods" ? { mission: "m1", scene: "s1" } : undefined
    }
  };
  try {
    const std = {
      type: "npc",
      system: {
        npcType: "standard",
        promotion: null,
        usagePeriods: { mission: "m1", scene: "s1" },
        npcProfile: { enabled: true, qualities: [{ id: "tough", units: 2 }] },
        damageTrack: { scene: "s1", accumulated: 10, failures: 1, ignored: 1 }
      }
    };
    const special = { ...std, system: { ...std.system, npcType: "special" } };
    const promoted = { ...std, system: { ...std.system, promotion: { mission: "m1" } } };
    const partner = { ...std, system: { ...std.system, animalPartner: true } };
    expect(npcIsSpecial(std)).toBe(false);
    expect(npcIsSpecial(special)).toBe(true);
    expect(npcIsSpecial(promoted)).toBe(true);
    expect(npcIsSpecial(partner)).toBe(true);
    expect(npcDamageBadgeText(std, { gm: true })).toBe("DC 15 · 1 fail · Tough 1/2");
    expect(npcDamageBadgeText(std, { gm: false })).toBe("");
    expect(npcDamageBadgeText(special, { gm: true })).toBe("");
    expect(npcDamageBadgeText(promoted, { gm: true })).toBe("");
    expect(npcDamageBadgeText(partner, { gm: true })).toBe("");
  } finally {
    globalThis.game = prevGame;
  }
});
