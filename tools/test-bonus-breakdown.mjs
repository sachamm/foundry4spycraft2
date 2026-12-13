/**
 * Bonus breakdowns (module/rules/bonus-breakdown.mjs): the rows behind a tooltip always add up to the figure the
 * button or card shows, for every sample agent, and a posted check explains its own total.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Handlebars from "handlebars";
import { buildPacks } from "./lib/pack-docs.mjs";
import { computeAgent } from "../module/rules/engine.mjs";
import { derivedMovementPlan } from "../module/rules/derived-movement.mjs";
import { flatFootedDefense } from "../module/sheets/agent-ux.mjs";
import { SPYCRAFT } from "../module/config.mjs";
import { weaponAttack, weaponDamage } from "../module/rules/gear.mjs";
import { resolveSkillCheck } from "../module/rules/skills.mjs";
import { fuelState } from "../module/rules/vehicle-play-rules.mjs";
import {
  abilityBreakdown,
  breakdownRows,
  checkBreakdown,
  expandRow,
  gearPickBreakdown,
  npcDefenseBreakdown,
  skillCheckBreakdown,
  vehicleDamageSaveBreakdown,
  weaponAttackBreakdown
} from "../module/rules/bonus-breakdown.mjs";
import {
  abilityTip,
  agentBonusTips,
  cqbRangeTip,
  encumbranceTip,
  flatFootedDefenseTip,
  gearPickTip,
  maxRanksTip,
  npcSheetTips,
  npcSkillTip,
  saveTip,
  skillPointsTip,
  skillTip,
  speedTip,
  thresholdTip,
  vehicleSheetTips,
  weaponAttackTip
} from "../module/sheets/bonus-tips.mjs";
import { registerSystemHelpers, tipHtml, tipLines } from "../module/handlebars-helpers.mjs";
import { breakdownTipRows } from "../module/rolls/chat-breakdown.mjs";

const sum = rows => rows.reduce((total, row) => total + row.value, 0);

test("NPC save tooltips distinguish graded Resilience from a manual base and retain the total", () => {
  for (const enabled of [true, false]) {
    const system = {
      npcType: "standard",
      npcProfile: { enabled },
      abilities: { con: { mod: 2 } },
      saves: { fort: { base: 4, total: 6 } }
    };
    const rows = saveTip(system, "fort", "con");
    assert.equal(rows[0][0], enabled ? "Resilience" : "Base save");
    assert.deepEqual(rows, [
      [enabled ? "Resilience" : "Base save", 4],
      ["CON", 2],
      ["Total", 6, "total"]
    ]);
  }
});
const pack = buildPacks().packs["sample-agents"];
const agents = pack.docs.flatMap(doc =>
  [1, 5, 10].map(level => {
    const system = structuredClone(doc.system);
    while (system.progression.length < level) system.progression.push(structuredClone(system.progression[0]));
    const items = doc.embedded.items.map(item => ({ ...structuredClone(item), id: item._id }));
    return { name: `${doc.name} L${level}`, items, system: computeAgent(system, items, SPYCRAFT) };
  })
);
/** A tooltip's rows before its total add up to that total. */
const assertAddsUp = (rows, total, what) => {
  const parts = rows.filter(row => row[2] !== "total");
  const closing = rows.find(row => row[2] === "total");
  assert.ok(closing, `${what}: no total line`);
  assert.equal(closing[1], total, `${what}: total line`);
  assert.equal(
    parts.reduce((n, [, value]) => n + value, 0),
    total,
    `${what}: ${JSON.stringify(rows)}`
  );
};

test("the rows keep what counts and add one for any difference from the total", () => {
  assert.deepEqual(
    breakdownRows(
      [{ label: "Class", value: 0, keep: true }, { label: "DEX", value: 2 }, { label: "Misc", value: 0 }, null],
      5
    ),
    [
      { label: "Class", value: 0 },
      { label: "DEX", value: 2 },
      { label: "Other modifiers", value: 3 }
    ]
  );
  assert.deepEqual(breakdownRows([{ label: "DEX", value: -1 }], -1), [{ label: "DEX", value: -1 }]);
  assert.deepEqual(breakdownRows([], 0), []);
});

test("a row is replaced by its parts only when they add up to it", () => {
  const rows = [
    { label: "Save bonus", value: 5 },
    { label: "Cover", value: 2 }
  ];
  assert.deepEqual(
    expandRow(rows, "Save bonus", [
      { label: "Class", value: 2 },
      { label: "CON", value: 3 }
    ]).map(row => row.label),
    ["Class", "CON", "Cover"]
  );
  assert.equal(expandRow(rows, "Save bonus", [{ label: "Class", value: 2 }]), rows);
  assert.equal(expandRow(rows, "Missing", [{ label: "Class", value: 5 }]), rows);
});

test("every roll bonus on a sample agent's sheet has a tooltip whose rows add up to it", () => {
  for (const { name, system, items } of agents) {
    const tips = agentBonusTips(system);
    assertAddsUp(tips.initiative, system.initiative.total, `${name} initiative`);
    assertAddsUp(tips.knowledge, system.knowledge, `${name} knowledge`);
    assertAddsUp(tips.request, system.requestCheck, `${name} request`);
    assertAddsUp(tips.gearCheck, system.gearCheck, `${name} gear check`);
    assertAddsUp(tips.bab, system.bab, `${name} base attack`);
    for (const kind of ["unarmed", "melee", "ranged"])
      assertAddsUp(tips[`attack${kind[0].toUpperCase()}${kind.slice(1)}`], system.attack[kind], `${name} ${kind}`);
    for (const key of ["fort", "ref", "will"]) {
      const tip = saveTip(system, key, SPYCRAFT.saves[key].ability);
      assertAddsUp(tip, system.saves[key].total, `${name} ${key}`);
      assert.ok(!tip.some(([label]) => label === "Other modifiers"), `${name} ${key}: every part is named`);
    }
    for (const skill of Object.values(system.skillTotals))
      for (const row of skill.totals) {
        const tip = skillTip(system, skill.key, [row.ability]);
        assertAddsUp(tip, row.total, `${name} ${skill.key} ${row.ability}`);
        assert.ok(!tip.some(([label]) => label === "Other modifiers"), `${name} ${skill.key}: every part is named`);
      }
    for (const key of Object.keys(SPYCRAFT.abilities)) {
      const { base, score, value } = abilityBreakdown(system, key);
      assert.equal(base + sum(score), value, `${name} ${key} score`);
      assert.match(abilityTip(system, key, "Name").at(-1)[0], new RegExp(`^Score ${value}: modifier [+\u2212]\\d+$`));
    }
    for (const weapon of items.filter(item => item.type === "weapon")) {
      const attack = weaponAttack(
        system,
        { ...weapon.system, id: weapon.id, name: weapon.name },
        SPYCRAFT,
        "agent",
        {}
      );
      if (!Number.isFinite(attack?.total)) continue;
      const tip = weaponAttackTip(attack);
      assertAddsUp(tip, attack.total, `${name} ${weapon.name}`);
      assert.deepEqual(
        tip.slice(0, 2).map(([label]) => label),
        ["Base attack bonus", attack.ability.toUpperCase()],
        `${name} ${weapon.name}: the base attack bonus and attribute come first, even at +0`
      );
      const damage = weaponDamage(system, { ...weapon.system, id: weapon.id, name: weapon.name }, {}, "agent");
      if (damage?.bonusRows) assert.equal(sum(damage.bonusRows), damage.bonus, `${name} ${weapon.name} damage`);
    }
  }
});

test("a bonus of +0 still says what it is made of", () => {
  const { system } = agents[0];
  const zero = { ...system, initiative: { base: 0, total: 0 }, abilities: { ...system.abilities, dex: { mod: 0 } } };
  assert.deepEqual(agentBonusTips({ ...zero, bonusSources: {}, misc: {} }).initiative, [
    ["Class", 0],
    ["DEX", 0],
    ["Total", 0, "total"]
  ]);
});

test("a skill button with two attributes explains each total", () => {
  const { system } = agents[0];
  const skill = Object.values(system.skillTotals).find(entry => entry.totals.length > 1);
  const tip = skillTip(
    system,
    skill.key,
    skill.totals.map(row => row.ability)
  );
  assert.deepEqual(
    tip.filter(row => row[2] === "total").map(([label, value]) => [label, value]),
    skill.totals.map(row => [`Total with ${row.ability.toUpperCase()}`, row.total])
  );
});

test("an NPC skill button names the grade behind its bonus and says the attribute is added", () => {
  const tip = npcSkillTip({ competence: 3, listed: 6, bonus: 6, normalBonus: 6 });
  assert.deepEqual(tip.slice(1, 3), [
    ["Skill grade", 6],
    ["Total", 6, "total"]
  ]);
  assert.match(tip.at(-1)[0], /attribute modifier/);
  assert.deepEqual(npcSkillTip({ competence: 4, listed: null, bonus: 2, normalBonus: 4 }).slice(1, 4), [
    ["Competence", 4],
    ["Baffled/Incompetent", -2],
    ["Total", 2, "total"]
  ]);
});

test("tooltip lines: signed parts, plain figures, and a bold total", () => {
  const lines = tipLines([["Strength"], ["Base", 12, "plain"], ["A <b>", -2], ["Total", 3, "total"], null, []]);
  assert.deepEqual(
    lines.map(line => line.text),
    ["Strength", "Base 12", "A <b> \u22122", "Total +3"]
  );
  assert.equal(
    tipHtml(lines, text => text.replaceAll("<", "&lt;").replaceAll(">", "&gt;")),
    "Strength<br>Base 12<br>A &lt;b&gt; \u22122<br><strong>Total +3</strong>"
  );
  assert.deepEqual(tipLines(undefined), []);
});

test("a planned skill check's parts add up to its total, with the skill's own parts in place of one row", () => {
  let checked = 0;
  for (const { name, system } of agents.slice(0, 12)) {
    for (const skill of Object.values(system.skillTotals).filter(entry => entry.ranks > 0)) {
      const check = SPYCRAFT.skills[skill.key]?.checks?.[0];
      if (!check) continue;
      let plan;
      try {
        plan = resolveSkillCheck(system, skill.key, check, { ability: skill.ability, modifier: 2 });
      } catch {
        continue;
      }
      if (!plan || !Number.isFinite(plan.total)) continue;
      const rows = skillCheckBreakdown(system, skill.key, plan, 2);
      assert.equal(sum(rows), plan.total, `${name} ${skill.key}: ${JSON.stringify(rows)}`);
      assert.ok(
        rows.some(row => row.label === "Situational modifier" && row.value === 2),
        `${name} ${skill.key}: the typed modifier has its own row`
      );
      assert.ok(
        rows.some(row => row.label === "Ranks"),
        `${name} ${skill.key}: ${JSON.stringify(rows)}`
      );
      checked++;
    }
  }
  assert.ok(checked > 10, `checked ${checked} skill plans`);
});

test("a weapon attack's parts name the attribute used", () => {
  const rows = weaponAttackBreakdown({
    total: 4,
    ability: "dex",
    modifiers: [
      { label: "Range", value: -2 },
      { label: "Base attack bonus", value: 3 },
      { label: "Attribute", value: 2 }
    ]
  });
  assert.deepEqual(rows, [
    { label: "Base attack bonus", value: 3 },
    { label: "DEX", value: 2 },
    { label: "Range", value: -2 },
    { label: "Other modifiers", value: 1 }
  ]);
  assert.deepEqual(weaponAttackBreakdown(null), []);
});

test("a posted check explains its total: the die, the recorded parts and what was added to the dice", () => {
  const check = {
    checkKind: "attack",
    naturalDie: 14,
    rawTotal: 22,
    breakdown: [
      { label: "Base attack bonus", value: 3 },
      { label: "DEX", value: 2 }
    ],
    pipelineModifiers: [{ id: "cover", label: "Point blank", value: 1 }],
    oldSchool: { bonus: 2 }
  };
  const result = checkBreakdown(check);
  assert.equal(result.die + sum(result.rows), 22);
  assert.deepEqual(
    result.rows.map(row => row.label),
    ["Base attack bonus", "DEX", "Point blank", "Old School"]
  );
  assert.deepEqual(breakdownTipRows(check).at(0), ["Die", 14, "plain"]);
  assert.deepEqual(breakdownTipRows(check).at(-1), ["Total", 22, "plain total"]);
});

test("a check without recorded parts shows the die and one bonus row; a fixed result says it was taken", () => {
  assert.deepEqual(checkBreakdown({ checkKind: "gear", naturalDie: 9, rawTotal: 13 }).rows, [
    { label: "Bonus", value: 4 }
  ]);
  assert.deepEqual(checkBreakdown({ checkKind: "ability", naturalDie: 9, rawTotal: 9 }).rows, []);
  const taken = { checkKind: "skill", checkMethod: "take10", naturalDie: null, rawTotal: 17, breakdown: [] };
  assert.deepEqual(breakdownTipRows(taken), [
    ["Taken", 10, "plain"],
    ["Bonus", 7],
    ["Total", 17, "plain total"]
  ]);
  assert.equal(checkBreakdown({ checkKind: "skill", rawTotal: 5, naturalDie: null }), null);
  assert.equal(checkBreakdown({ checkKind: "skill" }), null);
});

test("a damage card explains its flat bonus, and stays quiet without one", () => {
  const rows = breakdownTipRows({
    checkKind: "damage",
    rawTotal: 9,
    breakdown: [
      { label: "STR", value: 3 },
      { label: "Improvised weapon", value: -2 }
    ]
  });
  assert.deepEqual(rows, [
    ["STR", 3],
    ["Improvised weapon", -2],
    ["Damage bonus", 1, "total"]
  ]);
  assert.equal(breakdownTipRows({ checkKind: "damage", rawTotal: 4 }), null);
});

test("a knuckle weapon's damage names Strength, grip and unarmed feats apart", () => {
  const { system } = agents[0];
  const knuckles = { name: "Brass knuckles", proficiency: "unarmed", damage: "1", qualities: "NKL" };
  const swapped = {
    ...system,
    unarmed: { die: 4, extraDice: 0, damageBonus: 5, usesStrength: false, strengthComponent: 0 },
    abilities: { ...system.abilities, str: { ...system.abilities.str, mod: 2 } }
  };
  const damage = weaponDamage(swapped, knuckles, {}, "agent");
  assert.equal(sum(damage.bonusRows), damage.bonus);
  assert.ok(!damage.bonusRows.some(row => row.label === "STR"), JSON.stringify(damage.bonusRows));
  assert.deepEqual(damage.bonusRows[0], { label: "Unarmed feats", value: 5 });
  const plain = weaponDamage(
    { ...swapped, unarmed: { die: 4, extraDice: 0, damageBonus: 3, usesStrength: true, strengthComponent: 2 } },
    knuckles,
    {},
    "agent"
  );
  assert.deepEqual(plain.bonusRows.slice(0, 2), [
    { label: "STR", value: 2 },
    { label: "Unarmed feats", value: 1 }
  ]);
});

test("speed tooltip reconciles every factor for sample agents, penalties, halving and immobility", () => {
  const sumSpeedRows = rows =>
    rows
      .filter(row => row[2] !== "plain total" && typeof row[1] === "number")
      .reduce((total, [, value]) => total + value, 0);

  for (const { name, system } of agents) {
    const rows = agentBonusTips(system).speed;
    const closing = rows.at(-1);
    assert.equal(closing[0], "Total", `${name} speed total label`);
    assert.equal(closing[1], system.speed, `${name} speed total value`);
    assert.equal(sumSpeedRows(rows), system.speed, `${name} speed sum: ${JSON.stringify(rows)}`);
  }

  // Modifiers + armor + encumbrance + Cheap Shot + misc
  const baseSys = {
    bonusSources: { speed: [{ source: "Agile", value: 5 }] },
    armor: { speed: -5 },
    encumbrance: { load: "Heavy", speed: -10, immobile: false },
    cheapShotSpeedPenalty: -5,
    misc: { speed: 10 }
  };
  const normal = { ...baseSys, ...derivedMovementPlan(baseSys, 25) };
  const normalRows = speedTip(normal);
  assert.deepEqual(normalRows, [
    ["Base", 30, "plain"],
    ["Agile", 5],
    ["Armor", -5],
    ["Heavy load", -10],
    ["Cheap Shot", -5],
    ["Misc", 10],
    ["Total", 25, "plain total"]
  ]);
  assert.equal(sumSpeedRows(normalRows), 25);

  // Single halving condition (rounded down)
  const exhausted = {
    ...baseSys,
    mentalLeapState: { exhausted: true }
  };
  Object.assign(exhausted, derivedMovementPlan(exhausted, 25));
  const halvedRows = speedTip(exhausted);
  assert.equal(exhausted.speed, 12);
  assert.equal(halvedRows.at(-2)[0], "Exhausted (halved)");
  assert.equal(halvedRows.at(-2)[1], -13);
  assert.deepEqual(halvedRows.at(-1), ["Total", 12, "plain total"]);
  assert.equal(sumSpeedRows(halvedRows), 12);

  // Multiple halving conditions -> GC ruling (?)
  const multiHalved = {
    ...baseSys,
    mentalLeapState: { exhausted: true },
    conditionContext: { blinded: true }
  };
  Object.assign(multiHalved, derivedMovementPlan(multiHalved, 25));
  const reviewRows = speedTip(multiHalved);
  assert.equal(multiHalved.conditionSpeedReview, true);
  assert.equal(multiHalved.speed, null);
  assert.equal(reviewRows.at(-2)[0], "Halved by Exhausted, Blinded (GC ruling needed)");
  assert.deepEqual(reviewRows.at(-1), ["Total", "?", "plain total"]);

  // Immobile / incapacitated -> 0 with reason
  const paralyzed = {
    ...baseSys,
    conditionContext: { paralyzed: true }
  };
  Object.assign(paralyzed, derivedMovementPlan(paralyzed, 25));
  const immobileRows = speedTip(paralyzed);
  assert.equal(paralyzed.speed, 0);
  assert.deepEqual(immobileRows.at(-2), ["Paralyzed (immobile)", -25]);
  assert.deepEqual(immobileRows.at(-1), ["Total", 0, "plain total"]);
  assert.equal(sumSpeedRows(immobileRows), 0);

  // Overloaded encumbrance -> 0 with reason
  const overloaded = {
    bonusSources: {},
    encumbrance: { load: "Overloaded", speed: 0, immobile: true }
  };
  Object.assign(overloaded, derivedMovementPlan(overloaded, 30));
  const overloadedRows = speedTip(overloaded);
  assert.equal(overloaded.speed, 0);
  assert.deepEqual(overloadedRows.at(-2), ["Overloaded (immobile)", -30]);
  assert.deepEqual(overloadedRows.at(-1), ["Total", 0, "plain total"]);
  assert.equal(sumSpeedRows(overloadedRows), 0);
});

test("agent rail places speed tooltip and keyboard focus on the full Speed field container", () => {
  const rail = readFileSync(new URL("../templates/actor/agent-rail.hbs", import.meta.url), "utf8");
  assert.match(rail, /<div class="sc2-field" tabindex="0" \{\{sc2tip tips\.speed\}\}>/);
  assert.doesNotMatch(rail, /<b class="sc2-value" \{\{sc2tip tips\.speed\}\}>/);
});

test("computed agent sheet hover breakdowns reconcile for every sample agent and edge case", () => {
  const sumNumeric = rows =>
    rows
      .filter(row => !/total/.test(row[2] ?? "") && typeof row[1] === "number")
      .reduce((total, [, value]) => total + value, 0);

  for (const { name, system } of agents) {
    const tips = agentBonusTips(system);

    // Stress & Subdual thresholds
    assert.equal(tips.stressThreshold.at(-1)[1], system.stressThreshold, `${name} stressThreshold total`);
    assert.equal(sumNumeric(tips.stressThreshold), system.stressThreshold, `${name} stressThreshold sum`);
    assert.equal(tips.subdualThreshold.at(-1)[1], system.subdualThreshold, `${name} subdualThreshold total`);
    assert.equal(sumNumeric(tips.subdualThreshold), system.subdualThreshold, `${name} subdualThreshold sum`);

    // CQB range
    assert.equal(tips.cqbRange.at(-1)[1], `${system.cqbRange} ft.`, `${name} cqbRange total`);

    // Flat-footed Defense
    const ff = flatFootedDefense(system);
    const ffRows = flatFootedDefenseTip(system, ff);
    assert.equal(ffRows.at(-1)[1], ff, `${name} flatFootedDefense total`);
    assert.equal(sumNumeric(ffRows), ff, `${name} flatFootedDefense sum`);

    // Wealth
    const wealthRows = tips.wealth;
    const wealthTotalRow = wealthRows.find(row => row[2] === "plain total");
    assert.equal(wealthTotalRow[1], system.wealth.total, `${name} wealth total`);
    assert.equal(sumNumeric(wealthRows), system.wealth.total, `${name} wealth sum`);

    // Gear picks
    for (const [key, pick] of Object.entries(system.gearPicks ?? {})) {
      const rows = gearPickTip(system, key, SPYCRAFT.gearPicks[key] ?? key, pick);
      const availRow = rows.find(row => row[2] === "plain total");
      assert.equal(availRow[1], pick.available, `${name} gearPick ${key} available`);
      assert.equal(sumNumeric(rows), pick.available, `${name} gearPick ${key} sum`);
    }

    // Encumbrance & Carry
    assert.equal(tips.encumbrance.at(-1)[1], system.encumbrance.load, `${name} encumbrance load`);
    assert.equal(tips.carry[0][1], system.abilities.str.value, `${name} carry STR`);
  }

  // CQB range with Marksmanship Supremacy
  assert.deepEqual(cqbRangeTip({ cqbRange: 60, activeFeatNames: ["Marksmanship Supremacy"] }), [
    ["Base", "30 ft.", "plain"],
    ["Marksmanship Supremacy", 30],
    ["Total", "60 ft.", "plain total"]
  ]);

  // Flat-footed Defense with Uncanny Dodge V
  const ud5 = flatFootedDefenseTip(
    { defense: { total: 17, dexterity: 3, dodgeBonuses: 2 }, uncannyDodge: { grade: 5 } },
    17
  );
  assert.equal(ud5.at(-2)[0], "Uncanny Dodge V retains full Defense");
  assert.deepEqual(ud5.at(-1), ["Total", 17, "plain total"]);

  // Threshold with bonus
  const stressRows = thresholdTip(
    {
      stressThreshold: 16,
      abilities: { wis: { value: 14 } },
      bonusSources: { stressThreshold: [{ source: "Iron Will", value: 2 }] }
    },
    "stress"
  );
  assert.equal(sumNumeric(stressRows), 16);
  assert.deepEqual(stressRows.at(-1), ["Total", 16, "plain total"]);

  // Encumbrance with penalties
  const heavyRows = encumbranceTip({
    encumbrance: { weight: 120, load: "Heavy", defense: -3, check: -4, speed: -10, immobile: false },
    carry: { light: 43, medium: 86, heavy: 130, extreme: 175 }
  });
  assert.ok(heavyRows.some(([label, value]) => label === "Defense" && value === -3));
  assert.ok(heavyRows.some(([label, value]) => label === "Check penalty" && value === -4));
  assert.ok(heavyRows.some(([label, value]) => label === "Speed" && value === -10));
  assert.deepEqual(heavyRows.at(-1), ["Load", "Heavy", "plain total"]);

  // Skill points and max ranks
  const spRows = skillPointsTip(
    {
      level: 1,
      className: "Faceman",
      intelligenceModifier: 2,
      classGrantPoints: 0,
      available: 32,
      spent: 20,
      remaining: 12
    },
    6
  );
  assert.ok(spRows.some(([label, value]) => label === "Level 1 multiplier" && value === "×4"));
  assert.deepEqual(
    spRows.find(row => row[2] === "plain total"),
    ["Available", 32, "plain total"]
  );

  // A per-level total below 1 is raised to 1; the tip shows that adjustment so the rows reconcile.
  const lowIntRows = skillPointsTip(
    {
      level: 2,
      className: "Soldier",
      intelligenceModifier: -4,
      classGrantPoints: 0,
      available: 1,
      spent: 0,
      remaining: 1
    },
    4
  );
  assert.ok(lowIntRows.some(([label, value]) => label === "Minimum 1 per level" && value === 1));
  assert.equal(sumNumeric(lowIntRows), 1);
  assert.ok(!lowIntRows.some(([label]) => label === "Other modifiers"));

  const mrRows = maxRanksTip({ level: 4, maxRanks: 7 });
  assert.deepEqual(mrRows, [
    ["Career Level", 4, "plain"],
    ["Base", 3],
    ["Max ranks", 7, "plain total"]
  ]);
});

test("gear pick breakdown counts only a Gear Restriction in force, not stored loss selections", () => {
  // A leftover selection with no restriction in force: applyGearRestrictions() leaves `restricted` unset.
  const leftover = gearPickBreakdown({ gearRestrictionLosses: { V: 1 } }, "V", {
    classGranted: 1,
    available: 1,
    spent: 0
  });
  assert.deepEqual(leftover.parts, []);
  const applied = gearPickBreakdown({ gearRestrictionLosses: { V: 1 } }, "V", {
    classGranted: 1,
    available: 0,
    spent: 0,
    restricted: 1
  });
  assert.deepEqual(
    applied.parts.map(row => [row.label, row.value]),
    [["Gear restrictions", -1]]
  );
});

test("agent sheet templates expose keyboard-focusable breakdown tooltips on computed fields without raw title attributes", () => {
  const files = [
    "../templates/actor/agent-rail.hbs",
    "../templates/actor/play/reference-combat.hbs",
    "../templates/actor/agent-gear.hbs",
    "../templates/actor/agent-skills.hbs"
  ];
  for (const rel of files) {
    const html = readFileSync(new URL(rel, import.meta.url), "utf8");
    const stripped = html.replace(/\{\{[^}]*\}\}/g, "");
    assert.doesNotMatch(stripped, /\btitle="/, `${rel} must use data-tooltip rather than raw title`);
  }
  const combat = readFileSync(new URL("../templates/actor/play/reference-combat.hbs", import.meta.url), "utf8");
  assert.match(combat, /<div class="stat" tabindex="0" \{\{sc2tip tips\.cqbRange\}\}>/);
  assert.match(combat, /<div class="stat" tabindex="0" \{\{sc2tip tips\.bab\}\}>/);
  assert.match(combat, /<div class="stat" tabindex="0" \{\{sc2tip tips\.stressThreshold\}\}>/);
  assert.match(combat, /<div class="stat" tabindex="0" \{\{sc2tip tips\.subdualThreshold\}\}>/);
  assert.match(combat, /<div class="carry muted" tabindex="0" \{\{sc2tip tips\.carry\}\}>/);

  const gear = readFileSync(new URL("../templates/actor/agent-gear.hbs", import.meta.url), "utf8");
  assert.match(gear, /tabindex="0" \{\{sc2tip tips\.encumbrance\}\}/);
  assert.match(gear, /tabindex="0" \{\{sc2tip tips\.wealth\}\}/);
  assert.match(gear, /tabindex="0" \{\{sc2tip tips\.request\}\}/);
  assert.match(gear, /tabindex="0" \{\{sc2tip tips\.gearCheck\}\}/);
});

test("NPC and Vehicle sheet breakdown tooltips reconcile computed values", () => {
  const sumNumeric = rows =>
    rows
      .filter(row => !/total/.test(row[2] ?? "") && typeof row[1] === "number")
      .reduce((total, [, value]) => total + value, 0);

  const npcSystem = {
    npcProfile: { enabled: true },
    usesMissionThreatLevel: true,
    effectiveThreatLevel: 5,
    threatLevel: 4,
    bab: 4,
    size: "Medium",
    sizeModifier: 0,
    abilities: { dex: { mod: 2 } },
    defense: { bonus: 3, dexterity: 2, dodgeLost: 0, total: 17 },
    defenseExtras: { misc: 1, dodge: 1 },
    initiative: { bonus: 2, total: 2 },
    shakenRules: { initiativePenalty: -2 },
    damageSave: 3,
    damageSaveAdjust: 1,
    featEffects: { damageSaveHealth: { applied: 2 }, vitality: 5, wounds: 2 },
    vitality: { value: 20, max: 35 },
    wounds: { value: 10, max: 14 },
    npcBuild: {
      effectiveLevel: 6,
      xp: 25,
      missionXP: 50,
      multiplier: 2,
      stats: { resilience: 3 },
      breakdown: [
        { label: "Attack IV", xp: 10 },
        { label: "Defense III", xp: 15 }
      ]
    }
  };
  const dmgState = { bonus: 6, nextDC: 17, stateLabel: "Active", track: { accumulated: 14, failures: 0 } };
  const npcTips = npcSheetTips(npcSystem, dmgState, { special: false, healthChip: "damage track Active" });

  assert.equal(npcTips.defense.at(-1)[1], 17);
  assert.equal(sumNumeric(npcTips.defense), 17);
  assert.equal(npcTips.initiative.at(-1)[1], 2);
  assert.equal(sumNumeric(npcTips.initiative), 2);
  assert.equal(npcTips.damageSave.at(-1)[1], 6);
  assert.equal(sumNumeric(npcTips.damageSave), 6);
  assert.equal(npcTips.nextDC.at(-1)[1], 17);
  assert.equal(sumNumeric(npcTips.nextDC), 17);
  assert.equal(npcTips.threatLevel.at(-1)[1], 5);
  assert.equal(sumNumeric(npcTips.threatLevel), 5);
  assert.equal(npcTips.effectiveThreatLevel.at(-1)[1], 6);
  assert.equal(sumNumeric(npcTips.effectiveThreatLevel), 6);
  assert.equal(npcTips.xp.find(row => row[2] === "plain total")[1], 25);
  assert.equal(sumNumeric(npcTips.xp), 25);

  // Incomplete graded NPC build (xp: null) preserves unavailable total rather than coercing to 0.
  const incompleteXpTips = npcSheetTips(
    {
      ...npcSystem,
      npcBuild: {
        ...npcSystem.npcBuild,
        xp: null,
        missionXP: null
      }
    },
    dmgState,
    { special: false }
  );
  assert.deepEqual(
    incompleteXpTips.xp.find(row => row[2] === "plain total"),
    ["Total", "—", "plain total"]
  );
  assert.ok(!incompleteXpTips.xp.some(([label, value]) => label === "Total" && value === 0));
  assert.equal(npcTips.vitality.at(-1)[1], 35);
  assert.equal(sumNumeric(npcTips.vitality), 35);
  assert.equal(npcTips.wounds.at(-1)[1], 14);
  assert.equal(sumNumeric(npcTips.wounds), 14);

  // Next DC residual row reconciles when nextDC differs from 10 + floor(accumulated/2).
  const adjustedDC = npcSheetTips(npcSystem, { ...dmgState, nextDC: 19 }, { special: false });
  assert.equal(adjustedDC.nextDC.at(-1)[1], 19);
  assert.equal(sumNumeric(adjustedDC.nextDC), 19);
  assert.ok(adjustedDC.nextDC.some(([label, value]) => label === "Other modifiers" && value === 2));

  // NPC Defense: null dexterity falls back to abilities.dex.mod, and unexplained remainder does not duplicate labels.
  const npcDefFallback = npcDefenseBreakdown({
    npcProfile: { enabled: false },
    abilities: { dex: { mod: 3 } },
    defense: { bonus: 2, dexterity: null, dodgeLost: 0, total: 18 },
    defenseExtras: { misc: 1, dodge: 0 }
  });
  assert.ok(npcDefFallback.parts.some(row => row.label === "DEX" && row.value === 3));
  assert.equal(npcDefFallback.base + sum(npcDefFallback.parts), 18);
  const npcDefLabels = npcDefFallback.parts.map(row => row.label);
  assert.equal(new Set(npcDefLabels).size, npcDefLabels.length);

  const vehicleFuel = fuelState("10/G", { used: 3, lost: 2, extraHours: 4 });
  const vehicleSystem = {
    defenseNow: {
      total: 14,
      rows: [
        { label: "Base", value: 10 },
        { label: "Driver DEX", value: 2 },
        { label: "Speed", value: 2 }
      ]
    },
    size: "M",
    qualitiesNow: "RGD",
    upgraded: { damageSave: 8, fuelHours: 4 },
    damageSaveBase: 8,
    damageSaveNow: 12,
    crewSave: { bonus: 2 },
    accelerationTurning: "4/2",
    mph: "60/120",
    condition: { acceleration: 3, turning: 2, cruiseMph: 50, topMph: 100, immobilized: false },
    fuel: vehicleFuel,
    damage: { fuelHours: 2 },
    fuelUsed: 3
  };
  const vehTips = vehicleSheetTips(vehicleSystem, { fuel: vehicleFuel });
  assert.equal(vehTips.defense.at(-1)[1], 14);
  assert.equal(sumNumeric(vehTips.defense), 14);
  assert.equal(vehTips.damageSave.at(-1)[1], 12);
  assert.equal(sumNumeric(vehTips.damageSave), 12);
  assert.ok(vehTips.damageSave.some(([label, value]) => label === "Rugged" && value === 2));
  assert.ok(vehTips.damageSave.some(([label, value]) => label === "Crew Chase feats" && value === 2));
  assert.equal(vehTips.acceleration.at(-1)[1], 3);
  assert.equal(vehTips.turning.at(-1)[1], 2);
  assert.equal(vehTips.mph.at(-1)[1], "50/100");
  assert.equal(vehTips.fuel.at(-1)[1], 9);
  assert.equal(sumNumeric(vehTips.fuel), 9);

  // Null damageSaveNow yields no breakdown (never coerces null -> 0 or fabricates Rugged).
  assert.equal(
    vehicleDamageSaveBreakdown({
      damageSaveNow: null,
      upgraded: { damageSave: 8 },
      damageSave: 8,
      qualitiesNow: "RGD",
      size: "M"
    }),
    null
  );
  assert.deepEqual(vehicleSheetTips({ damageSaveNow: null, upgraded: { damageSave: 8 } }).damageSave, []);

  // Linked mount preserves its resolved base Damage save when upgraded/printed damageSave are null.
  const mountSave = vehicleDamageSaveBreakdown({
    upgraded: { damageSave: null },
    damageSave: null,
    damageSaveBase: 7,
    damageSaveNow: 9,
    crewSave: { bonus: 2 },
    qualitiesNow: ""
  });
  assert.equal(mountSave.base, 7);
  assert.equal(mountSave.total, 9);
  assert.deepEqual(mountSave.parts, [{ label: "Crew Chase feats", value: 2 }]);

  // Without Rugged (RGD), an unexplained remainder is labelled Other rather than Rugged.
  const nonRugged = vehicleDamageSaveBreakdown({
    upgraded: { damageSave: 8 },
    damageSaveBase: 8,
    damageSaveNow: 12,
    crewSave: { bonus: 2 },
    qualitiesNow: "OPN",
    size: "M"
  });
  assert.ok(!nonRugged.parts.some(row => row.label === "Rugged"));
  assert.ok(nonRugged.parts.some(row => row.label === "Other" && row.value === 2));
  assert.equal(nonRugged.base + sum(nonRugged.parts), 12);
});

test("sc2tip focus=true emits tabindex=0 only when the tooltip is non-empty", () => {
  const hb = Handlebars.create();
  registerSystemHelpers(hb);
  const tpl = hb.compile("<span {{sc2tip rows focus=true}}>x</span>");
  assert.equal(tpl({ rows: [] }), "<span >x</span>");
  assert.equal(tpl({ rows: null }), "<span >x</span>");
  const rendered = tpl({ rows: [["Base", 10, "plain"]] });
  assert.match(rendered, /tabindex="0" data-tooltip="Base 10"/);
});

test("NPC and Vehicle templates expose keyboard-focusable breakdown tooltips without raw title attributes", () => {
  const files = [
    "../templates/actor/npc-sheet.hbs",
    "../templates/actor/npc-graded-play.hbs",
    "../templates/actor/npc-builder.hbs",
    "../templates/actor/vehicle-sheet.hbs"
  ];
  for (const rel of files) {
    const html = readFileSync(new URL(rel, import.meta.url), "utf8");
    const stripped = html.replace(/\{\{[^}]*\}\}/g, "");
    assert.doesNotMatch(stripped, /\btitle="/, `${rel} must use data-tooltip rather than raw title`);
  }
  const npc = readFileSync(new URL("../templates/actor/npc-sheet.hbs", import.meta.url), "utf8");
  assert.match(npc, /\{\{sc2tip tips\.defense focus=true\}\}/);
  assert.match(npc, /\{\{sc2tip tips\.initiative focus=true\}\}/);
  assert.match(npc, /\{\{sc2tip tips\.damageSave focus=true\}\}/);
  assert.match(npc, /\{\{sc2tip tips\.nextDC focus=true\}\}/);

  const builder = readFileSync(new URL("../templates/actor/npc-builder.hbs", import.meta.url), "utf8");
  assert.match(builder, /\{\{sc2tip tips\.effectiveThreatLevel focus=true\}\}/);

  const graded = readFileSync(new URL("../templates/actor/npc-graded-play.hbs", import.meta.url), "utf8");
  assert.match(graded, /\{\{sc2tip tips\.resilience focus=true\}\}/);
  assert.match(graded, /\{\{sc2tip tips\.vitality focus=true\}\}/);
  assert.match(graded, /\{\{sc2tip tips\.wounds focus=true\}\}/);

  const vehicle = readFileSync(new URL("../templates/actor/vehicle-sheet.hbs", import.meta.url), "utf8");
  assert.match(vehicle, /\{\{sc2tip tips\.defense focus=true\}\}/);
  assert.match(vehicle, /\{\{sc2tip tips\.damageSave focus=true\}\}/);
  assert.match(vehicle, /\{\{sc2tip tips\.fuel focus=true\}\}/);
});
