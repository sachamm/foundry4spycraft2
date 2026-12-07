import { directedBenefitPlan } from "./directed-checks.mjs";
import { rollPipeline } from "./roll-pipeline.mjs";
import { loc } from "../i18n.mjs";
import { checkFocus } from "./check-identity.mjs";

export const directedContext = system => ({
  worldTime: system.worldTime,
  scene: String(system.usagePeriods?.scene ?? "initial"),
  sceneSequence: system.usagePeriods?.sceneSequence ?? 0
});

export function directedSkillTerm({ system, skillKey, check, input }) {
  const teaching = input.directedTeaching;
  // A paid teaching penalty (p.92) is never applied just because skill, check and focus match: the GC matches the
  // taught task by hand, from a GC-only note on the observer's check, and applies it by choosing it on a secret roll.
  if (!teaching && !input.directedBenefitId) return;
  let plan = null,
    blocked = "";
  if (input.directedBenefitId) {
    const record = system.directedBenefits?.[input.directedBenefitId];
    try {
      const available =
        record?.usedBy === input.directedAttemptId && input.directedAttemptId ? { ...record, usedBy: null } : record;
      directedBenefitPlan(available, directedContext(system), {
        skillKey,
        checkId: check.id,
        focus: input.focus || checkFocus(skillKey, check),
        identicalTask: input.directedTaskConfirmed
      });
      const { usedBy, ...basis } = record;
      plan = {
        ...basis,
        attemptId: input.directedAttemptId,
        ...(record.kind === "replacement" ? { useTutorBonus: input.directedUseTutorBonus === true } : {})
      };
    } catch (error) {
      blocked = error.message;
    }
  }
  return {
    key: "directedBenefit",
    plan,
    blocked,
    blockAt: 12,
    timeEffects: teaching ? [{ id: "directedTeaching", name: loc`Directed check`, multiplier: 10 }] : [],
    bonuses: [
      ...(plan && (plan.kind !== "replacement" || !plan.useTutorBonus)
        ? [
            {
              source: loc`Directed check`,
              type: plan.kind === "penalty" ? "" : "synergy",
              value: plan.kind === "replacement" ? 2 : plan.value
            }
          ]
        : [])
    ],
    bonusAt: 130,
    segment: [
      ...(teaching ? [loc`Directed check: the GC rolls secretly; teaching takes ten times the ordinary time.`] : []),
      ...(plan ? [loc`Directed check: ${plan.task}. Original scene and time limits apply.`] : [])
    ].join(" "),
    noteAt: 670
  };
}

rollPipeline.register({ id: "directedSkillTerm", kinds: ["skill"], order: 9245, terms: directedSkillTerm });
