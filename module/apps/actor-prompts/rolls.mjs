/**
 * Dialogs the rolls actor methods open when called without input. They live in the app layer and register
 * with module/documents/actor/prompts.mjs, so the document mixin keeps only the rules and the persistence.
 */
import { rollDialogKey, systemDialog } from "../dialog-theme.mjs";
import { registerActorPrompts } from "../../documents/actor/prompts.mjs";
import { loc } from "../../i18n.mjs";
import { rollPipeline } from "../../rolls/index.mjs";
import { loadRollDialogTemplate } from "../../rolls/dialog-templates.mjs";
import { buildDialogPills } from "../modifier-pills.mjs";
import { mountDialogModifierPills } from "./pill-strip-bridge.mjs";

registerActorPrompts({
  "rolls.rollCheck": (actor, { choiceSource, alternatives }) =>
    systemDialog.input({
      window: { title: loc`${choiceSource}: choose the preferred result` },
      rejectClose: false,
      content: `<label>${loc`Result`} <select name="chosen">${alternatives.map((r, index) => `<option value="${index}">${loc`Roll ${index + 1}: ${r.total} (natural ${r.naturalDie})`}</option>`).join("")}</select></label><p>${loc`Closing this dialog keeps the first result.`}</p>`
    }),
  "rolls.rollAbility": (actor, { key }) =>
    systemDialog.input({
      single: rollDialogKey("ability", actor, key),
      window: { title: game.i18n.localize(CONFIG.SPYCRAFT.abilities[key]) },
      rejectClose: false,
      ok: { label: loc`Roll the check` },
      content: `<div class="spycraft2-roll-options"><label>${loc`Modifier the GC set for this check (0 for none)`} <input type="number" name="situationalModifier" step="1" value="0" autofocus /></label></div>`
    }),
  "rolls.rollSave": async (actor, { key, feats, stillStandingContent, options }) => {
    await loadRollDialogTemplate("save");
    return systemDialog.input({
      single: rollDialogKey("save", actor, key, options),
      window: { title: game.i18n.localize(CONFIG.SPYCRAFT.saves[key].label) },
      rejectClose: false,
      render: (event, dialog) => {
        mountDialogModifierPills(dialog?.element ?? event?.target, {
          dialog,
          actor,
          buildPills: () =>
            buildDialogPills({
              kind: "save",
              actor,
              braceActive: !!actor.getFlag?.("spycraft2", "brace")
            })
        });
      },
      content: rollPipeline.dialog({ dialog: "save", actor: actor, feats, key, stillStandingContent, options })
    });
  },
  "rolls.rollActionDie": actor =>
    systemDialog.input({
      window: { title: loc`Spend an action die` },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options">${actor.actionDiceFundingControl()}${actor.actionDiceSurchargeControl()}<p>${loc`Roll one benefit die. Surcharge dice are spent without being rolled.`}</p></div>`
    })
});
