import { loc } from "../i18n.mjs";
import { focusSelections, knownFocus } from "../rules/focus-names.mjs";

/** The checkboxes and review rows must describe the same canonical selections as the rules. */
export function focusGroupRows(system, cfg) {
  return ["cultures", "drive", "science"].map(skill => {
    const saved = focusSelections(skill, system.focuses?.[skill] ?? [], cfg),
      selected = system.focusTotals?.[skill] ?? saved.filter(name => knownFocus(skill, name, cfg)),
      review = system.focusReview?.[skill] ?? saved.filter(name => !knownFocus(skill, name, cfg));
    return {
      skill,
      label: cfg.skills[skill].name,
      picks: system.focusPicks?.[skill],
      reviewLabel: loc`Review these saved focuses. They grant no benefits and spend no picks.`,
      review: review.map(name => ({ name, removeLabel: loc`Remove saved focus ${name}` })),
      options: cfg.focuses[skill].map(name => ({
        name,
        checked: selected.includes(name),
        granted: system.forcedFocuses?.[skill]?.includes(name)
      }))
    };
  });
}
