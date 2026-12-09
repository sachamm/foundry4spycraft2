/** Combat Expertise p.172; full-round duration p.346. */
import { validOwnCountClock as validClock, ownCountDurationActive } from "./own-count-duration.mjs";
import { loc } from "../i18n.mjs";
import { drainedTimedBenefitSuppressed } from "./drained-benefit-policy.mjs";
import { Refusal } from "../error-notices.mjs";
export const expertiseBenefitId = record => `${record?.combatId}:${record?.combatantId}:${record?.startRound}`;
export function combatExpertiseState(system) {
  const r = system.combatExpertise,
    c = system.expertiseCombatContext;
  if (!ownCountDurationActive(r, c) || !Number.isSafeInteger(r.penalty) || r.penalty < 1 || r.penalty > 6)
    return { active: false, penalty: 0, dodgeBonus: 0 };
  const suspended = drainedTimedBenefitSuppressed(system, "combatExpertise", expertiseBenefitId(r));
  return {
    active: true,
    penalty: r.penalty,
    dodgeBonus: suspended ? 0 : r.penalty,
    dueRound: r.dueRound,
    ...(suspended
      ? {
          suspended: true,
          suspensionLabel: loc`Combat Expertise: Defense bonus suspended while Drained. The original −${r.penalty} attack/skill penalty remains.`
        }
      : {})
  };
}
export function combatExpertisePlan(system, combat, { penalty, confirmed = false } = {}) {
  if (!system.activeFeatNames?.includes("Combat Expertise"))
    throw new Refusal(loc`Combat Expertise has not been earned.`);
  if (!validClock(combat) || combat.turn !== combat.ownTurnIndex)
    throw new Refusal(loc`Declare Combat Expertise during this character’s Initiative Count in a started combat.`);
  const maximum = Math.min(6, system.defense?.base ?? 0);
  if (!Number.isSafeInteger(penalty) || penalty < 1 || penalty > maximum)
    throw new Refusal(loc`Choose a whole Combat Expertise penalty from 1 to ` + maximum + ".");
  if (confirmed !== true) throw new Refusal(loc`Confirm the free action and attack/skill penalty for the full round.`);
  if (combatExpertiseState({ ...system, expertiseCombatContext: combat }).active)
    throw new Refusal(loc`Combat Expertise is already active for this full round.`);
  return {
    combatId: combat.id,
    combatantId: combat.combatantId,
    startRound: combat.round,
    dueRound: combat.round + 1,
    penalty
  };
}
