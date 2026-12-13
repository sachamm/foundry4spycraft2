import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gcConsoleTips, itemSheetTips } from "../module/rules/surface-tips.mjs";

const sumNumeric = rows =>
  rows
    .filter(row => !/total/.test(row[2] ?? "") && typeof row[1] === "number")
    .reduce((total, [, value]) => total + value, 0);

test("GC Console calculation breakdown tooltips reconcile Threat Level, XP, XP/scene, Standing, and Bonus Dice", () => {
  const tips = gcConsoleTips({
    mission: { active: true, scenesPlayed: 4 },
    live: { base: 6, adjust: 2, value: 8 },
    threatLevel: 8,
    planned: {
      total: 350,
      rows: [
        { group: "Objectives", label: "Obj 1", xp: 150 },
        { group: "Antagonists", label: "Boss", xp: 200 }
      ]
    },
    earned: {
      total: 225,
      rows: [
        { group: "Objectives", label: "Obj 1", xp: 100 },
        { group: "Objectives", label: "Obj 2", xp: 50 },
        { group: "Complications", label: "Security", xp: 75 }
      ]
    },
    bonusDice: 2,
    standing: { reputation: 3, netWorth: 5000, netWorthLabel: "5,000" },
    terms: { threatLevel: "Mission difficulty rating.", standing: "Reputation and Net Worth earned." }
  });

  assert.equal(tips.threatLevel.at(-1)[1], 8);
  assert.equal(sumNumeric(tips.threatLevel), 8);

  const xpTotalRow = tips.xp.find(row => row[2] === "plain total");
  assert.equal(xpTotalRow[1], 225);
  assert.equal(sumNumeric(tips.xp), 225);
  assert.ok(tips.xp.some(([label, value]) => label === "Objectives" && value === 150));
  assert.ok(tips.xp.some(([label, value]) => label === "Complications" && value === 75));

  assert.deepEqual(tips.xpPerScene.at(-1), ["XP per scene", 56, "plain total"]);
  assert.deepEqual(tips.bonusDice.at(-1), ["Bonus starting dice", 2, "plain total"]);
  assert.ok(tips.standing.some(([label, value]) => label === "Reputation" && value === 3));

  const overrideTips = gcConsoleTips({
    mission: { threatOverride: true },
    threatLevel: 12,
    planned: { total: 0, rows: [] },
    earned: { total: 0, rows: [] }
  });
  assert.ok(overrideTips.threatLevel.some(([label, value]) => label === "Manual override" && value === 12));
  assert.equal(overrideTips.threatLevel.at(-1)[1], 12);
});

test("Item sheet calculation breakdown tooltips cover Gear break state, Repair, Battery, and Armor Training", () => {
  const tips = itemSheetTips({
    item: { system: { failedSaves: 2 } },
    breakState: { brokenAt: 2, destroyedAt: 4, state: "broken" },
    repair: { skillKey: "mechanics", dc: 18 },
    battery: { capacity: 10, remaining: 3.5, remainingLabel: 3.5, unit: "hours", depleted: false, dry: false },
    armorTraining: {
      applies: true,
      system: { defensePenalty: -1, armorCheck: -2, speedPenalty: -5 },
      benefits: { meleeWeaponDR: 2, rangedWeaponDR: 0, meleeAttackDR: 1, defense: 1 }
    }
  });

  assert.deepEqual(tips.breakState.at(-1), ["State", "broken", "plain total"]);
  assert.deepEqual(tips.repair.at(-1), ["Repair DC", 18, "plain total"]);
  assert.deepEqual(tips.battery.at(-1), ["Remaining", "3.5 hours", "plain total"]);
  assert.ok(tips.armorTraining.some(([label, value]) => label === "Extra melee weapon DR" && value === 2));
  assert.ok(tips.armorTraining.some(([label, value]) => label === "Mastery Defense" && value === 1));
});

test("GC Console and Item templates expose keyboard-focusable breakdown tooltips without raw title attributes", () => {
  const files = [
    "../templates/apps/gc-console.hbs",
    "../templates/apps/gc-console-combat.hbs",
    "../templates/apps/gc-console-session.hbs",
    "../templates/item/item-gear.hbs",
    "../templates/item/item-armor.hbs",
    "../templates/item/item-weapon.hbs"
  ];
  for (const rel of files) {
    const html = readFileSync(new URL(rel, import.meta.url), "utf8");
    const stripped = html.replace(/\{\{[^}]*\}\}/g, "");
    assert.doesNotMatch(stripped, /\btitle="/, `${rel} must use data-tooltip rather than raw title`);
  }
  const gc = readFileSync(new URL("../templates/apps/gc-console.hbs", import.meta.url), "utf8");
  assert.match(gc, /tabindex="0" \{\{sc2tip calcTips\.threatLevel\}\}/);
  assert.match(gc, /tabindex="0" \{\{sc2tip calcTips\.xp\}\}/);
  assert.match(gc, /tabindex="0" \{\{sc2tip calcTips\.standing\}\}/);
  assert.match(gc, /tabindex="0" \{\{sc2tip calcTips\.bonusDice\}\}/);
  assert.match(gc, /tabindex="0" \{\{sc2tip calcTips\.xpPerScene\}\}/);

  const gear = readFileSync(new URL("../templates/item/item-gear.hbs", import.meta.url), "utf8");
  assert.match(gear, /tabindex="0" \{\{sc2tip tips\.breakState\}\}/);
  assert.match(gear, /tabindex="0" \{\{sc2tip tips\.repair\}\}/);
  assert.match(gear, /tabindex="0" \{\{sc2tip tips\.battery\}\}/);

  const armor = readFileSync(new URL("../templates/item/item-armor.hbs", import.meta.url), "utf8");
  assert.match(armor, /tabindex="0" \{\{sc2tip tips\.armorTraining\}\}/);
});
