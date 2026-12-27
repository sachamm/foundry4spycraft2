/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { skillGearDefault, skillGearPlan, usableSkillGearKit } from "../module/rules/skill-gear.mjs";
import { standUpPlan } from "../module/rules/combat-movement.mjs";
import { RULE_REFERENCES } from "../module/data/rule-references.mjs";

const kit = (id, kitType, kitGrade, extra = {}) => ({
  id,
  name: `${kitType} ${kitGrade}`,
  type: "gear",
  system: {
    kitType,
    kitGrade,
    kitNonPortable: false,
    kitLocation: "",
    carried: true,
    destroyed: false,
    reserve: false,
    quantity: 1,
    ...extra
  }
});

test("W1.8a 7-row Skill Gear decision table covers carried kits, multi-tag, unanswered, scene memory, missing ordinary/Gear Only, and non-portable kits", () => {
  const single = { tags: "Gear (Mechanics Kit)" };
  const multi = { tags: "Gear (Mechanics Kit), Gear (Electronics Kit)" };
  const gearOnly = { tags: "Gear Only (Surgery Kit)" };

  // Destroyed, reserve, uncarried portable, zero-quantity, or bad-grade kits never match.
  assert.equal(usableSkillGearKit(kit("d", "Mechanics Kit", 3, { destroyed: true })), false);
  assert.equal(usableSkillGearKit(kit("r", "Mechanics Kit", 3, { reserve: true })), false);
  assert.equal(usableSkillGearKit(kit("u", "Mechanics Kit", 3, { carried: false })), false);
  assert.equal(usableSkillGearKit(kit("z", "Mechanics Kit", 3, { quantity: 0 })), false);
  assert.equal(usableSkillGearKit(kit("b", "Mechanics Kit", 0)), false);

  // Row 1: 1 gear tag + usable carried kits -> picks highest usable grade and rolls immediately on Shift-click.
  const row1 = skillGearDefault(single, [
    kit("k1", "Mechanics Kit", 1),
    kit("k3-broken", "Mechanics Kit", 3, { destroyed: true }),
    kit("k2", "Mechanics Kit", 2)
  ]);
  assert.equal(row1.gearStatus, "available");
  assert.equal(row1.gearItemId, "k2");
  assert.equal(row1.quickCanRoll, true);

  // Row 2: Multiple gear tags -> opens dialog unless EVERY tag is matched.
  const row2Partial = skillGearDefault(multi, [kit("k1", "Mechanics Kit", 1)]);
  assert.equal(row2Partial.quickCanRoll, false);
  assert.equal(row2Partial.gearStatus, "unknown");
  assert.equal(row2Partial.requirements.length, 2);
  const row2Full = skillGearDefault(multi, [kit("k1", "Mechanics Kit", 1), kit("k2", "Electronics Kit", 2)]);
  assert.equal(row2Full.quickCanRoll, true);
  assert.equal(row2Full.gearStatus, "available");

  // Row 3: No match, unanswered -> defaults to "unknown" and opens dialog.
  const row3 = skillGearDefault(single, []);
  assert.equal(row3.gearStatus, "unknown");
  assert.equal(row3.quickCanRoll, false);

  // Row 4: Answered earlier this scene -> prefilled with fromThisScene and rolls on Shift-click.
  const row4 = skillGearDefault(single, [], { rememberedStatus: "available", rememberedSceneMatch: true });
  assert.equal(row4.gearStatus, "available");
  assert.equal(row4.fromThisScene, true);
  assert.equal(row4.quickCanRoll, true);

  // Row 5: Missing ordinary Gear -> -4 gear penalty and rolls on Shift-click.
  const row5 = skillGearDefault(single, [], { rememberedStatus: "missing", rememberedSceneMatch: true });
  assert.equal(row5.gearStatus, "missing");
  assert.equal(row5.autoFail, false);
  assert.equal(row5.quickCanRoll, true);
  const plan5 = skillGearPlan(single, { gearStatus: "missing", fromThisScene: true });
  assert.equal(plan5.bonuses[0].value, -4);
  assert.match(plan5.notes[0], /from this scene/i);

  // Row 6: Missing Gear Only -> autoFail true on both plan and scene default (posts automatic-failure card).
  const row6 = skillGearDefault(gearOnly, [], { rememberedStatus: "missing", rememberedSceneMatch: true });
  assert.equal(row6.autoFail, true);
  assert.equal(row6.quickCanRoll, true);
  assert.equal(skillGearPlan(gearOnly, { gearStatus: "missing" }).autoFail, true);

  // Row 7: Non-portable kit -> requires location confirmation in dialog.
  const row7 = skillGearDefault(single, [
    kit("np", "Mechanics Kit", 3, { kitNonPortable: true, kitLocation: "Garage", carried: false })
  ]);
  assert.equal(row7.requiresLocationPrompt, true);
  assert.equal(row7.quickCanRoll, false);
  assert.equal(row7.gearItemId, "np");

  // Decision A: skill-options.hbs defaults gearStatus to unknown, never optimistically available.
  const hbs = readFileSync(new URL("../templates/rolls/skill-options.hbs", import.meta.url), "utf8");
  assert.match(hbs, /<option value="unknown" selected>/);
  assert.doesNotMatch(hbs, /<option value="available" selected>/);
});

test("W1.8b unified standUpPlan covers crouched, prone and sprawled for agents and NPCs with Rolling Basics exemption", () => {
  for (const posture of ["crouched", "prone", "sprawled"]) {
    const agent = { type: "agent", statuses: new Set([posture]), system: { activeFeatNames: [] }, items: [] };
    const plan = standUpPlan(agent);
    assert.equal(plan.canStandUp, true, posture);
    assert.deepEqual(plan.fromPostures, [posture]);
    assert.equal(plan.actionCost, "half");
    assert.equal(plan.appliesFlatFooted, true);

    const npc = { type: "npc", statuses: new Set([posture]), system: {}, items: [] };
    const npcPlan = standUpPlan(npc);
    assert.equal(npcPlan.canStandUp, true, `npc ${posture}`);
    assert.equal(npcPlan.actionCost, "half");
    assert.equal(npcPlan.appliesFlatFooted, true);
  }
  const withFeat = {
    type: "agent",
    statuses: new Set(["prone", "sprawled"]),
    system: { activeFeatNames: ["Rolling Basics"] },
    items: []
  };
  const freePlan = standUpPlan(withFeat);
  assert.equal(freePlan.canStandUp, true);
  assert.deepEqual(freePlan.fromPostures, ["prone", "sprawled"]);
  assert.equal(freePlan.actionCost, "free");
  assert.equal(freePlan.appliesFlatFooted, false);
  assert.equal(freePlan.featExemption, "Rolling Basics");
  assert.equal(standUpPlan({ type: "agent", statuses: new Set(), system: {}, items: [] }).canStandUp, false);
});

test("W1.8c Full action labels and corrected printed page citations", () => {
  const en = JSON.parse(readFileSync(new URL("../lang/en.json", import.meta.url), "utf8"));
  assert.equal(en.SPYCRAFT.ActionTime.full, "Full");
  assert.match(en.SPYCRAFT.Console.ReadyHint, /p\.359/);
  assert.deepEqual(RULE_REFERENCES.combat.Ready, [359]);
  assert.deepEqual(RULE_REFERENCES.combat.Burst, [355]);
  assert.deepEqual(RULE_REFERENCES.combat.Autofire, [354]);
  assert.deepEqual(RULE_REFERENCES.combat.Aim, [354]);
  assert.deepEqual(RULE_REFERENCES.combat.Strafe, [360, 361]);
});
