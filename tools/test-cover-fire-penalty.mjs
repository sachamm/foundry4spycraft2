/**
 * Cover Fire's penalty taken through the engine: an agent who failed the save loses 4 from skill and Knowledge
 * checks as well as from attacks, on the sheet's figures and on the planned checks.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { computeAgent } from "../module/rules/engine.mjs";
import { resolveSkillCheck } from "../module/rules/skills.mjs";
import { resolveKnowledgeCheck } from "../module/rules/knowledge.mjs";
import { skillBreakdown } from "../module/rules/bonus-breakdown.mjs";
import { campaignEffects, activeQualities } from "../module/rules/gc/campaign.mjs";
import { SPYCRAFT as cfg } from "../module/config.mjs";

const soldier = JSON.parse(readFileSync(new URL("../src/data/classes.json", import.meta.url))).find(
  c => c.key === "soldier"
);
const cls = {
  id: "soldier",
  name: "Soldier",
  type: "class",
  system: { ...soldier, identifier: "soldier", vitalityDie: soldier.vitality }
};
const halved = campaignEffects(activeQualities(["omni-competent"])).effects;
const compute = (conditionContext = {}, options = {}) =>
  computeAgent(
    {
      conditionContext,
      abilities: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(k => [k, { base: 12 }])),
      progression: Array.from({ length: 4 }, () => ({
        classId: "soldier",
        vitality: 6,
        skills: { athletics: 1, tactics: 1 }
      })),
      actionDice: { value: 2 },
      vitality: { value: 4 },
      wounds: { value: 4 }
    },
    [structuredClone(cls)],
    cfg,
    options
  );
const opts = { gearStatus: "available", synergySkill: "none" };
const rowFor = (system, key, ability) => system.skillTotals[key].totals.find(row => row.ability === ability);

/** Every skill total, Knowledge and the planned checks of `b` differ from those of `a` by `change`. */
function assertSkillChange(a, b, change, what) {
  for (const key of Object.keys(cfg.skills)) {
    for (const row of a.skillTotals[key].totals)
      assert.equal(rowFor(b, key, row.ability).total, row.total + change, `${what}: ${key}/${row.ability}`);
    assert.equal(b.skillTotals[key].total, a.skillTotals[key].total + change, `${what}: ${key}`);
    assert.equal(
      resolveKnowledgeCheck(b, { skill: key }).total,
      resolveKnowledgeCheck(a, { skill: key }).total + change,
      `${what}: Knowledge with ${key}`
    );
  }
  assert.equal(b.knowledge, a.knowledge + change, `${what}: Knowledge`);
  let planned = 0;
  for (const key of ["athletics", "tactics", "notice"])
    for (const check of cfg.skills[key].checks) {
      const before = resolveSkillCheck(a, key, check, opts),
        after = resolveSkillCheck(b, key, check, opts);
      if (!Number.isFinite(before?.total) || !Number.isFinite(after?.total)) continue;
      assert.equal(after.total, before.total + change, `${what}: ${key}/${check.id}`);
      planned++;
    }
  assert.ok(planned >= 3, `${what}: ${planned} planned checks compared`);
}

test("Cover Fire takes 4 from every skill total, Knowledge and their planned checks, as it does from attacks", () => {
  const a = compute(),
    b = compute({ coverFire: true });
  assertSkillChange(a, b, -4, "Cover Fire");
  for (const attack of ["unarmed", "melee", "ranged"]) assert.equal(b.attack[attack], a.attack[attack] - 4, attack);
  // The penalty is on the check, not in the skill bonus a condition such as Baffled halves.
  for (const key of Object.keys(cfg.skills)) {
    assert.equal(b.skillTotals[key].bonus, a.skillTotals[key].bonus, key);
    for (const row of a.skillTotals[key].totals) {
      assert.equal(rowFor(b, key, row.ability).normalSkillBonus, row.normalSkillBonus, `${key}/${row.ability}`);
      assert.equal(rowFor(b, key, row.ability).checkPenalty, row.checkPenalty - 4, `${key}/${row.ability}`);
    }
  }
  assert.equal(b.knowledgeStandardBonus, a.knowledgeStandardBonus);
  for (const save of ["fort", "ref", "will"]) assert.equal(b.saves[save].total, a.saves[save].total, save);
});

test("Cover Fire and Sickened together take 6, each counted once", () => {
  const a = compute(),
    sick = compute({ sickened: true }),
    both = compute({ sickened: true, coverFire: true });
  assertSkillChange(a, sick, -2, "Sickened");
  assertSkillChange(a, both, -6, "Sickened and Cover Fire");
  assertSkillChange(sick, both, -4, "Cover Fire on a Sickened agent");
  for (const attack of ["unarmed", "melee", "ranged"]) assert.equal(both.attack[attack], a.attack[attack] - 6, attack);
  assert.equal(both.knowledgeStandardBonus, a.knowledgeStandardBonus);
  assert.equal(rowFor(both, "athletics", "str").normalSkillBonus, rowFor(a, "athletics", "str").normalSkillBonus);
});

test("with halved skill penalties Cover Fire takes 2, and 3 together with Sickened", () => {
  const options = { campaignEffects: halved };
  assert.equal(halved.skillPenaltyDivisor, 2);
  const a = compute({}, options),
    cover = compute({ coverFire: true }, options),
    sick = compute({ sickened: true }, options),
    both = compute({ sickened: true, coverFire: true }, options);
  assertSkillChange(a, cover, -2, "halved Cover Fire");
  assertSkillChange(a, sick, -1, "halved Sickened");
  assertSkillChange(a, both, -3, "halved Sickened and Cover Fire");
  // The campaign rule halves skill penalties only: the attack loses the whole 4.
  assert.equal(cover.attack.melee, a.attack.melee - 4);
});

test("a Baffled agent under Cover Fire halves the skill bonus and then loses the whole 4", () => {
  const a = compute(),
    b = compute({ baffled: true, coverFire: true });
  for (const key of ["athletics", "tactics"])
    for (const row of a.skillTotals[key].totals)
      assert.equal(rowFor(b, key, row.ability).total, Math.ceil(row.normalSkillBonus / 2) - 4, `${key}/${row.ability}`);
  assert.equal(b.knowledge, Math.ceil(a.knowledgeStandardBonus / 2) - 4);
});

test("the skill tooltip's parts show Cover Fire as a penalty on the check and nothing that cancels it", () => {
  const sum = rows => rows.reduce((total, row) => total + row.value, 0);
  const cover = compute({ coverFire: true }),
    both = compute({ sickened: true, coverFire: true });
  const coverRows = skillBreakdown(cover, "athletics", "str");
  assert.equal(sum(coverRows), rowFor(cover, "athletics", "str").total);
  assert.deepEqual(
    coverRows.filter(row => row.value < 0),
    [{ label: "Attribute-based condition penalty", value: -4 }]
  );
  assert.ok(!coverRows.some(row => row.label === "Conditions"), JSON.stringify(coverRows));
  // Sickened is listed as a source on the skill, so that one −2 is taken back out before the check penalty row.
  const bothRows = skillBreakdown(both, "athletics", "str");
  assert.equal(sum(bothRows), rowFor(both, "athletics", "str").total);
  assert.deepEqual(
    bothRows.filter(row => ["Sickened", "Conditions", "Attribute-based condition penalty"].includes(row.label)),
    [
      { label: "Sickened", value: -2 },
      { label: "Conditions", value: 2 },
      { label: "Attribute-based condition penalty", value: -6 }
    ]
  );
});
