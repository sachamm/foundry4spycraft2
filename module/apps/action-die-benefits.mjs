import { fieldsMarkup, raw } from "./dialog-kit.mjs";
import { refuseOrThrow, Refusal } from "../error-notices.mjs";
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
    surchargeAllocations,
    // Dice the ordinary pool may fall below 0 by: the answer to the rule-override review (dice-shortfall.mjs).
    overdraw = 0
  } = {}
) {
  if (!actor.isOwner) throw new Refusal(loc`You must own the character spending action dice.`);
  if (expectedShaken !== null && JSON.stringify(shakenRules(actor.actionDiceFundingSystem)) !== expectedShaken)
    throw new Refusal(loc`The Shaken condition changed. Confirm this activation and its current cost again.`);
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
      message,
      overdraw
    });
  } catch (error) {
    return refuseOrThrow(error);
  }
  if (!quote.cost) return perform(null);
  const run = payment =>
    perform({ ...payment, baseCost, benefitCount, surcharge: quote.surcharge, cost: quote.cost, shakenSignature });
  if (!quote.surcharge && !allocations?.length && !quote.allocations.some(p => p.scope === "threat"))
    return actor.payActionDiceLocked(baseCost, run, { bonusPoolId, overdraw });
  return actor.payMultipartActionDiceLocked(quote.allocations, run, {
    message,
    purpose,
    overdraw,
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
      note: loc`Optional: contributions totalling base cost plus Shaken surcharge replace both funding selectors. Leave split surcharges at 0; no dice are rolled.`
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
