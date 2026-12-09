import { rollPipeline } from "./roll-pipeline.mjs";
import { cheapShotPenalty } from "./cheap-shot-effects.mjs";
import { conditionSkillPenalty, conditionRollPenalties, conditionSkillPenaltyEntries } from "./attributes.mjs";
import { loc } from "../i18n.mjs";
import { Refusal } from "../error-notices.mjs";
/** pp.87,340,342: change the skill bonus, keeping check penalties and synergy separate. */
export function skillBonusCondition(system, normal) {
  if (!Number.isFinite(normal)) throw new Refusal(loc`Review the skill bonus before applying its condition.`);
  const c = system.conditionContext ?? {},
    state = c.incompetent === true ? "incompetent" : c.baffled === true ? "baffled" : "",
    total = state === "incompetent" ? 0 : state === "baffled" ? Math.ceil(normal / 2) || 0 : normal;
  return { state, normal, total, adjustment: total - normal };
}
export const skillConditionEntries = (system, entries = []) =>
  system.conditionContext?.sickened === true
    ? entries.filter(e => !(e.source === "Sickened" && e.value === -2))
    : entries;
export const skillConditionCheckPenalty = (system, ability) =>
  cheapShotPenalty(system, ability) + conditionRollPenalties(system).skill + conditionSkillPenalty(system, ability);
export const skillConditionCheckPenaltyEntries = (system, ability) => [
  { label: loc`Cheap Shot`, value: cheapShotPenalty(system, ability) },
  { label: loc`Sickened`, value: system.conditionContext?.sickened ? -2 : 0 },
  { label: loc`Cover Fire`, value: system.conditionContext?.coverFire ? -4 : 0 },
  ...conditionSkillPenaltyEntries(system, ability)
];
export function substituteConditionedBonus(source, result, normal, preservedSkill, preservedCheck) {
  const state = result.skillBonusCondition?.state || source.skillBonusCondition?.state || "",
    context = { conditionContext: { [state]: true } },
    condition = skillBonusCondition(context, normal + preservedSkill),
    bonus = skillBonusCondition(context, normal).total;
  return { bonus, condition, preservedBonus: condition.total - bonus + preservedCheck };
}

// Recorded on the posted check as the roll was given them.
rollPipeline.register({
  id: "skillConditionsRecord",
  order: 9745,
  record: ["skillBonusCondition", "skillCheckAdjustment"]
});
