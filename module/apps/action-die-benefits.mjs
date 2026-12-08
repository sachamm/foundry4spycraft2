import { fieldsMarkup, raw } from "./dialog-kit.mjs";
import { refuseOrThrow } from "../error-notices.mjs";
import { shakenRules } from "../rules/shaken.mjs";
import { unrestrictedBonusPools } from "../rules/bonus-pools.mjs";
import { actionDieBenefitQuote } from "../rules/benefit-payments.mjs";
import { loc } from "../i18n.mjs";
import { surchargeFundingInput, unrolledPaymentFundingInput } from "../rules/funding-input.mjs";

export { surchargeFundingInput, unrolledPaymentFundingInput };
export function surchargeFundingControl(actor, { benefitCount = 1, perBenefit = false } = {}) {
  const rules = shakenRules(actor.actionDiceFundingSystem);
  if (!rules.extraDice || rules.spendingForbidden) return "";
  const esc = foundry.utils.escapeHTML;
  return fieldsMarkup([
    {
      note: loc`Shaken adds ${perBenefit ? loc`${rules.extraDice} extra action dice for each distinct paid benefit selected here` : loc`${rules.extraDice * benefitCount} extra action dice to this activation`}. Surcharge dice do not increase its benefit.`
    },
    raw(
      `<label>${loc`Surcharge funding`} <select name="surchargeBonusPoolId"><option value="same">${loc`Same source as the benefit dice`}</option><option value="">${loc`Ordinary action dice`}</option>${unrestrictedBonusPools(
        actor.actionDiceFundingSystem,
        actor.usagePeriods
      )
        .filter(p => p.available)
        .map(p => `<option value="${esc(p.id)}">${esc(p.label)}: ${p.available} d${p.die}</option>`)
        .join("")}</select></label>`
    ),
    raw(splitSurchargeFundingControl(actor))
  ]);
}
/** Caller holds this actor's resource transaction; existing zero-fee workflows retain their settlement behavior. */
export async function payActionDieBenefitLocked(
  actor,
  baseCost,
  perform,
  {
    benefitCount = 1,
    bonusPoolId = "",
    surchargeBonusPoolId = "same",
    purpose = "Action-die benefit",
    benefit = "actionDieBenefit",
    expectedShaken = null,
    message = null,
    details = {},
    allocations,
    surchargeAllocations
  } = {}
) {
  if (!actor.isOwner) throw new Error(loc`You must own the character spending action dice.`);
  if (expectedShaken !== null && JSON.stringify(shakenRules(actor.actionDiceFundingSystem)) !== expectedShaken)
    throw new Error(loc`The Shaken condition changed. Confirm this activation and its current cost again.`);
  const shakenSignature = JSON.stringify(shakenRules(actor.actionDiceFundingSystem));
  let quote;
  try {
    quote = actionDieBenefitQuote(actor, {
      baseCost,
      benefitCount,
      bonusPoolId,
      surchargeBonusPoolId,
      purpose,
      allocations,
      surchargeAllocations,
      benefit,
      message
    });
  } catch (error) {
    return refuseOrThrow(error);
  }
  if (!quote.cost) return perform(null);
  const run = payment =>
    perform({ ...payment, baseCost, benefitCount, surcharge: quote.surcharge, cost: quote.cost, shakenSignature });
  if (!quote.surcharge && !allocations?.length && !quote.allocations.some(p => p.scope === "threat"))
    return actor.payActionDiceLocked(baseCost, run, { bonusPoolId });
  return actor.payMultipartActionDiceLocked(quote.allocations, run, {
    message,
    purpose,
    details: { ...details, benefit, baseCost, benefitCount, surcharge: quote.surcharge, conditionGrade: quote.grade }
  });
}

/** Whole-cost contributions are only offered by workflows that roll no payment dice. */
export function unrolledPaymentFundingControl(actor) {
  const pools = unrestrictedBonusPools(actor.actionDiceFundingSystem, actor.usagePeriods).filter(p => p.available),
    esc = foundry.utils.escapeHTML;
  return fieldsMarkup([
    raw(`<details><summary>`),
    raw(loc`Split the full unrolled payment`),
    raw(`</summary>`),
    {
      note: loc`Optional: enter contributions totalling the full base cost plus Shaken surcharge for the benefits selected. These replace both funding selectors. Leave split-surcharge contributions at zero when using this option. Payment dice are not rolled.`
    },
    {
      number: "unrolledPart__ordinary",
      label: loc`Ordinary action dice (${actor.system.actionDice?.value ?? 0})`,
      min: 0,
      step: 1,
      value: 0
    },
    raw(
      pools
        .map(
          p =>
            `<label>${esc(p.label)} (${p.available}) <input type="number" name="unrolledPart__pool_${esc(p.id)}" min="0" step="1" value="0" /></label>`
        )
        .join("")
    ),
    raw(`</details>`)
  ]);
}
export function splitSurchargeFundingControl(actor) {
  const pools = unrestrictedBonusPools(actor.actionDiceFundingSystem, actor.usagePeriods).filter(p => p.available),
    esc = foundry.utils.escapeHTML;
  return fieldsMarkup([
    raw(`<details><summary>`),
    raw(loc`Split the surcharge across sources`),
    raw(`</summary>`),
    {
      note: loc`Optional: enter contributions totalling the surcharge. These replace the surcharge selector above; benefit dice still use their selected source.`
    },
    {
      number: "surchargePart__ordinary",
      label: loc`Ordinary action dice (${actor.system.actionDice?.value ?? 0})`,
      min: 0,
      step: 1,
      value: 0
    },
    raw(
      pools
        .map(
          p =>
            `<label>${esc(p.label)} (${p.available}) <input type="number" name="surchargePart__pool_${esc(p.id)}" min="0" step="1" value="0" /></label>`
        )
        .join("")
    ),
    raw(`</details>`)
  ]);
}
