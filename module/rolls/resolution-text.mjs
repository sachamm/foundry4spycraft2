import { loc } from "../i18n.mjs";

/** Describe the existing workflow; this guide never executes or broadens rules automation. */
export function resolutionGuide(kind) {
  switch (kind) {
    case "attack":
      return {
        automatic: loc`Rolls the attack, totals supported modifiers and records supported ammunition use. Resolve against Defense compares the total with the chosen Defense.`,
        manual: loc`Declare range and circumstances. Review Defense, cover and table rulings; resolve the attack before rolling damage.`
      };
    case "damage":
      return {
        automatic: loc`After Apply, uses the selected target's damage reduction and supported damage rules, updates owned targets and records a card.`,
        manual: loc`Review target, damage type and critical settings. A target you do not own is sent to the GC; wait for the application card.`
      };
    case "vehicle":
      return {
        automatic: loc`After confirmation, records fuel use and runs the selected supported vehicle check or damage action.`,
        manual: loc`Assign the driver and crew, select hazards and declare travel or combat circumstances. Review any follow-up prompts.`
      };
    case "gc":
      return {
        automatic: loc`Each confirmed tool performs its supported calculation or record update. Search only changes this view.`,
        manual: loc`The GC chooses mission and scene changes, approves requests and resolves circumstances not covered by the selected tool.`
      };
    case "play":
      return {
        automatic: loc`Roll buttons calculate supported totals. Confirmed resource and damage actions update their values.`,
        manual: loc`Declare circumstances, review prompts and use the result's follow-up controls. Rolling alone does not apply damage or decide every outcome.`
      };
    default:
      return {
        automatic: loc`Calculates the selected check method and includes supported modifiers from the sheet and selected options.`,
        manual: loc`Choose the check and circumstances. Compare with the difficulty or opposing result; use Confirm result when offered, then press Finish. Resolve unlisted effects at the table.`
      };
  }
}
