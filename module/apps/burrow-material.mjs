import { optionsMarkup, raw } from "./dialog-kit.mjs";
import { refuse } from "../error-notices.mjs";
import { burrowCapabilities, burrowMaterialPlan } from "../rules/environment.mjs";
import { loc } from "../i18n.mjs";
/** Read-only material check; no token movement, terrain alteration, resource use or follower adjudication. */
export async function checkBurrowMaterial(actor) {
  if (actor?.type !== "agent" || !actor.isOwner) return null;
  const initial = burrowCapabilities(actor.system);
  if (!initial) return refuse(loc`An active Burrow quality and valid Strength are required.`);
  const input = await foundry.applications.api.DialogV2.input({
    window: { title: loc`Burrow — material check` },
    rejectClose: false,
    content: optionsMarkup({
      fields: [
        {
          note: loc`Use the material’s Damage save bonus at one-inch thickness. Strength ${initial.strength} permits a bonus of +${initial.maximumMaterialSave} or less. This checks the rule; it does not move a token or alter the map.`
        },
        { number: "damageSaveBonus", label: loc`One-inch material Damage save bonus`, step: 1, value: 6 },
        raw(
          `<label>${loc`Action`} <select name="action"><option value="move">${loc`Move while burrowing`}</option><option value="run">${loc`Run while burrowing`}</option></select></label>`
        ),
        { check: "followerHasBurrow", label: loc`The follower also possesses Burrow` }
      ]
    })
  });
  if (!input) return null;
  let plan;
  try {
    if (typeof input.damageSaveBonus === "string" && !input.damageSaveBonus.trim())
      throw new Error(loc`Enter the one-inch material Damage save bonus.`);
    plan = burrowMaterialPlan(actor.system, {
      damageSaveBonus: Number(input.damageSaveBonus),
      action: input.action,
      followerHasBurrow: input.followerHasBurrow === true
    });
  } catch (error) {
    ui.notifications.warn(error.message);
    return null;
  }
  const esc = foundry.utils.escapeHTML;
  await foundry.applications.api.DialogV2.input({
    window: { title: loc`Burrow — result` },
    rejectClose: false,
    content: optionsMarkup({
      fields: [
        raw(`<p><b>${plan.allowed ? loc`Burrowing permitted by this quality.` : loc`Burrowing blocked.`}</b></p>`),
        {
          note: loc`Strength ${plan.strength}; one-inch material bonus ${plan.damageSaveBonus >= 0 ? "+" : ""}${plan.damageSaveBonus}; maximum +${plan.maximumMaterialSave}.`
        },
        raw([...plan.reasons, ...plan.notes].map(note => `<p>${esc(note)}</p>`).join("")),
        {
          note: loc`Run actions are always forbidden while burrowing. Apply normal movement conditions and have the GC determine material statistics and follower access (p.446).`
        }
      ]
    })
  });
  return plan;
}
