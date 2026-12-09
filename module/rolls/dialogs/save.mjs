/**
 * The "save" roll dialog. Its own fields are in templates/rolls/save-options.hbs (#248); a rule adds its own piece by
 * registering a `dialog` contributor for "save" with an `at` position, and the template places it with sc2slot.
 * The template's fields sit at these positions: modifier 15, Still Standing 20, Baffled 30, fatigue 40, Reflex damage
 * and flat-footed 60, Evasion method 70, Uncanny Dodge 80, braced and underwater 90, poison 100, disease 110, catching
 * fire 120, smoke 130.
 */
import { rollPipeline } from "../../rules/roll-pipeline.mjs";
import { evasionPlan, uncannyDodgePlan } from "../../rules/defense.mjs";
import { renderRollDialog } from "../dialog-templates.mjs";

/** What the template shows, from the acting character and the values the roll has worked out so far. */
export function saveDialogContext({ actor, feats = new Set(), key, options, stillStandingContent = "" }) {
  const system = actor?.system ?? {},
    reflex = key === "ref",
    firefighter = feats.has("Firefighter Training");
  return {
    stillStandingContent: String(stillStandingContent ?? ""),
    baffled: system.conditionContext?.baffled === true,
    fatigueBonus: Boolean(system.mentalLeapState?.fatigueSaveBonus),
    reflex,
    reducesDamage: options?.reflexReducesDamage === true,
    take10: reflex && Boolean(evasionPlan(system).canTake10),
    securityBonus: reflex && Boolean(uncannyDodgePlan(system).securityBonus),
    poison: feats.has("Swamp Training") || feats.has("Poison Basics"),
    disease: feats.has("Disease Basics"),
    avoidFire: firefighter && reflex,
    smoke: firefighter && key === "fort"
  };
}

export const SAVE_DIALOG = Object.freeze({ id: "save", anchors: Object.freeze({}) });

rollPipeline.register({
  id: "saveDialog",
  dialogs: ["save"],
  layout: (context, pieces) => renderRollDialog("save", saveDialogContext(context), pieces)
});
