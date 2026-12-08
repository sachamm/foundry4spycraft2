import { directedBenefitActive, directedBenefitPlan } from "./directed-checks.mjs";
import { rollPipeline } from "./roll-pipeline.mjs";
import { loc } from "../i18n.mjs";
import { checkFocus } from "./check-identity.mjs";

export const directedContext = system => ({
  worldTime: system.worldTime,
  scene: String(system.usagePeriods?.scene ?? "initial"),
  sceneSequence: system.usagePeriods?.sceneSequence ?? 0
});

/**
 * Penalties the GC paid for on a failed teaching check (p.92) apply to every matching check of a watcher until the
 * scene ends, without being chosen. A record that cannot be read is left out rather than blocking the roll.
 */
function paidPenalties(system, skillKey, check, focus, chosenId) {
  return Object.values(system.directedBenefits ?? {}).filter(record => {
    if (record?.kind !== "penalty" || record.id === chosenId) return false;
    if (record.skillKey !== skillKey || record.checkId !== check.id || record.focus !== focus) return false;
    try {
      return directedBenefitActive(record, directedContext(system));
    } catch {
      return false;
    }
  });
}

export function directedSkillTerm({ system, skillKey, check, input }) {
  const teaching = input.directedTeaching;
  const penalties = paidPenalties(
    system,
    skillKey,
    check,
    input.focus || checkFocus(skillKey, check),
    input.directedBenefitId
  );
  if (!teaching && !input.directedBenefitId && !penalties.length) return;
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
        : []),
      ...penalties.map(record => ({ source: loc`Directed check`, type: "", value: record.value }))
    ],
    bonusAt: 130,
    // A paid secret penalty stays secret: the check it hits is rolled blind, so only the GC sees the bonus and total.
    blind: penalties.length ? 1 : 0,
    segment: [
      ...(teaching ? [loc`Directed check: the GC rolls secretly; teaching takes ten times the ordinary time.`] : []),
      ...(plan ? [loc`Directed check: ${plan.task}. Original scene and time limits apply.`] : [])
    ].join(" "),
    noteAt: 670
  };
}

rollPipeline.register({ id: "directedSkillTerm", kinds: ["skill"], order: 9245, terms: directedSkillTerm });
