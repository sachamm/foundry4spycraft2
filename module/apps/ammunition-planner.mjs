import { refuse } from "../error-notices.mjs";
import { compatibleAmmunition, ammunitionStockpilePlan } from "../rules/ammunition.mjs";
import { countNoun, loc } from "../i18n.mjs";
import { formDialog, raw, optionsMarkup } from "./dialog-kit.mjs";
/** Read-only source calculation. Actual acquisition/payment is recorded separately. */
export async function planAmmunitionStockpile(item, options = {}) {
  const catalog = CONFIG.SPYCRAFT.tables.ammunitionCatalog ?? [],
    choices = compatibleAmmunition(item.system, catalog),
    esc = foundry.utils.escapeHTML;
  if (!choices.length)
    return refuse(
      loc`This weapon needs a supported ammunition category and projectile caliber/model before calculating Table 4.62 stockpiles.`
    );
  let input = options;
  if (!input.ammunitionId) {
    input = await formDialog({
      title: loc`Stockpile calculation: ${item.name}`,
      fields: [
        {
          select: "ammunitionId",
          label: loc`Ammunition`,
          optionsHtml: raw(
            choices
              .map(
                a =>
                  `<option value="${esc(a.id)}">${esc(a.name)}${a.firstStockpile ? " (first stockpile permitted)" : ""}</option>`
              )
              .join("")
          )
        },
        { number: "stockpiles", label: loc`Stockpiles`, min: "1", step: "1", value: "1" },
        raw(
          choices.some(a => a.firstStockpile)
            ? `<label><input name="initial" type="checkbox" /> ${loc`Calculate the included stockpile for one weapon (including a conversion if needed)`}</label>`
            : ""
        ),
        {
          note: loc`Use the selected supplied ammunition code on the item. Listed prices are per stockpile; weight is per projectile.`
        }
      ]
    });
    if (!input) return null;
    input = { ...input, stockpiles: Number(input.stockpiles), initial: input.initial === true };
  }
  let plan;
  try {
    plan = ammunitionStockpilePlan(item.system, catalog, input);
  } catch (error) {
    ui.notifications.warn(error.message);
    return null;
  }
  if (options.ammunitionId) return plan;
  await foundry.applications.api.DialogV2.input({
    window: { title: loc`Stockpile calculation` },
    rejectClose: false,
    content: optionsMarkup({
      fields: [
        raw(`<p>${esc(item.name)}: ${esc(plan.ammunitionName)}</p>`),
        {
          note: loc`${plan.stockpiles} ${countNoun(plan.stockpiles, loc`stockpile`, loc`stockpiles`)} × ${plan.shotsPerStockpile} shots = ${plan.totalShots} shots. Weight: ${plan.totalWeight.toLocaleString("en-US", { maximumFractionDigits: 6 })} lbs.`
        },
        {
          note: loc`Cost: ${plan.upgradeCost} upgrades${plan.commonItemCost === null ? "" : loc` or ${plan.commonItemCost} Common Items`}.${plan.convertedInitial ? loc` Initial conversion discount included.` : ""}`
        },
        { note: loc`Use this calculation when recording the stockpile’s acquisition and payment.` },
        raw(plan.reviewNotes.map(note => `<p>${esc(note)}</p>`).join(""))
      ]
    })
  });
  return plan;
}
