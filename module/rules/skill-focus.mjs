import { focusName } from "./focus-names.mjs";
import { checkFocus } from "./check-identity.mjs";

const norm = value =>
  String(value ?? "")
    .trim()
    .toLowerCase();

/**
 * Which focus a skill check uses and what the agent's focuses do for it (p.98): a check without the needed focus
 * counts half the ranks, a forte in that focus adds +1, and conditional bonuses apply only to their own focus.
 */
export function skillFocusPlan(system, key, check, { focus, forte, cfg } = {}) {
  const skill = system.skillTotals?.[key] ?? {},
    applicable = focusName(key, focus || checkFocus(key, check), cfg),
    matches = value => norm(focusName(key, value, cfg)) === norm(applicable),
    owned = system.focusTotals?.[key] ?? system.focuses?.[key] ?? [],
    missingFocus = !!skill.focus && !owned.some(matches),
    hasForte =
      !!forte &&
      (system.skillForteTotals ?? system.skillFortes ?? []).some(
        row => row.skill === key && matches(row.focus) && row.forte?.trim()
      );
  return {
    applicableFocus: applicable,
    missingFocus,
    rankAdjustment: missingFocus ? -Math.ceil(skill.ranks / 2) : 0,
    hasForte,
    conditional: (system.conditionalSkillBonuses ?? []).filter(row => row.skill === key && matches(row.focus))
  };
}
