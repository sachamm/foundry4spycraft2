import { shakenActionDieCost } from "./shaken.mjs";
import { rollFunding, multipartActionDicePlan, paymentIdValid } from "./action-die-payments.mjs";
import { loc } from "../i18n.mjs";
import { Refusal } from "../error-notices.mjs";
/**
 * Resolve the specific eligible roll binding on a card so multi-roll cards bind spends per roll, not card-wide.
 * When an explicit roll ID is supplied (via options or `check.rollId`), requires an exact match rather than
 * silently substituting another roll.
 */
export function resolveRollBinding(message, { rollId, check } = {}) {
  const c = check ?? message?.flags?.spycraft2 ?? {};
  const messageUuid = message?.uuid ?? message?.id ?? "";
  const explicitId =
    typeof rollId === "string" && rollId.trim()
      ? rollId.trim()
      : typeof c.rollId === "string" && c.rollId.trim()
        ? c.rollId.trim()
        : "";
  if (Array.isArray(c.rolls)) {
    if (!c.rolls.length) {
      return { messageUuid, rollId: explicitId || "roll-0", eligible: false };
    }
    if (explicitId) {
      const chosen = c.rolls.find(r => r && String(r.id) === explicitId) ?? null;
      return {
        messageUuid,
        rollId: explicitId,
        eligible: !!chosen && chosen.eligible !== false && chosen.resolved !== true
      };
    }
    const chosen = c.rolls.find(r => r && r.eligible !== false && r.resolved !== true) ?? c.rolls[0];
    return {
      messageUuid,
      rollId: String(chosen?.id ?? "roll-0"),
      eligible: !!chosen && chosen.eligible !== false && chosen.resolved !== true
    };
  }
  const resolvedId =
    explicitId || (Number.isSafeInteger(c.rollIndex) && c.rollIndex >= 0 ? `roll-${c.rollIndex}` : "roll-0");
  return { messageUuid, rollId: resolvedId, eligible: true };
}

/** Resolve the specific eligible roll identifier on a card so multi-roll cards bind spends per roll, not card-wide. */
export function rollBindingId(message, { rollId, check } = {}) {
  return resolveRollBinding(message, { rollId, check }).rollId;
}

/** Actor receipts, rather than editable counters on the roll, prove this check's previously paid surcharge. */
export function paidBoostSurcharge(actor, message, { rollId } = {}) {
  let paid = 0;
  const messageUuid = message?.uuid ?? message?.id;
  const targetRollId = rollBindingId(message, { rollId });
  for (const row of Object.values(actor.flags?.spycraft2?.actionDiePayments ?? {})) {
    if (
      row?.actorUuid !== actor.uuid ||
      row.messageUuid !== messageUuid ||
      row.details?.benefit !== "checkBoost" ||
      (row.details?.rollId ?? "roll-0") !== targetRollId ||
      !["spent", "reviewed"].includes(row.state) ||
      (row.state === "reviewed" && row.benefitRemains !== true)
    )
      continue;
    const fee = row.details.surcharge,
      base = row.details.boostCount,
      parts = row.allocations;
    if (
      !paymentIdValid(row.id) ||
      !Number.isSafeInteger(fee) ||
      fee < 0 ||
      fee > 2 ||
      !Number.isSafeInteger(base) ||
      base < 0 ||
      (base === 0 &&
        !(
          typeof row.details.generousDonorUuid === "string" &&
          row.details.generousDonorUuid &&
          row.details.generousDonorUuid !== actor.uuid &&
          fee > 0
        )) ||
      !Array.isArray(parts) ||
      parts.some(p => !Number.isSafeInteger(p.count) || p.count < 1 || !["boost", "surcharge"].includes(p.scope)) ||
      parts.filter(p => p.scope === "surcharge").reduce((n, p) => n + p.count, 0) !== fee ||
      parts.filter(p => p.scope === "boost").reduce((n, p) => n + p.count, 0) !== base ||
      row.count !== base + fee
    )
      throw new Refusal(loc`Review this check’s saved boost-payment evidence.`);
    paid += fee;
  }
  if (!Number.isSafeInteger(paid) || paid > 2)
    throw new Refusal(loc`Review the previously paid boost surcharge for this check.`);
  return paid;
}
export function boostPaymentQuote(
  actor,
  message,
  { count = 1, bonusPoolId = "", surchargeBonusPoolId, surchargeAllocations, rollId } = {}
) {
  const targetRollId = rollBindingId(message, { rollId });
  const system = rollFunding(actor.actionDiceFundingSystem),
    cost = shakenActionDieCost(system, {
      baseCost: count,
      surchargePaid: paidBoostSurcharge(actor, message, { rollId: targetRollId })
    });
  if (cost.blocked) throw new Refusal(cost.reason);
  const pool = system.bonusActionDice?.[bonusPoolId],
    feeSource =
      surchargeBonusPoolId === undefined || surchargeBonusPoolId === "same"
        ? pool?.unrestricted
          ? bonusPoolId
          : ""
        : surchargeBonusPoolId;
  const allocations = [
    { bonusPoolId, count, scope: "boost" },
    ...boostSurchargeAllocations(cost.surcharge, { surchargeBonusPoolId: feeSource, surchargeAllocations })
  ];
  const payment = multipartActionDicePlan(system, allocations, {
    id: "boostQuote",
    actorUuid: actor.uuid,
    message,
    periods: actor.usagePeriods,
    purpose: "Check boost"
  });
  return { ...cost, rollId: targetRollId, allocations, payments: payment.payments };
}
export const boostPaymentSignature = quote =>
  JSON.stringify([
    quote.rollId ?? "roll-0",
    quote.grade,
    quote.totalGrade,
    quote.surchargePaid,
    quote.surcharge,
    quote.payments
  ]);

/** Generous: the receiver pays only their remaining check surcharge; the Pointman supplies the one benefit die. */
export function generousSurchargeQuote(actor, message, { surchargeBonusPoolId = "", surchargeAllocations } = {}) {
  const system = rollFunding(actor.actionDiceFundingSystem);
  if (system.actionDieAwardReview?.needsReview)
    throw new Refusal(loc`Resolve the teammate’s interrupted action-die records before Generous.`);
  const cost = shakenActionDieCost(system, { baseCost: 0, surchargePaid: paidBoostSurcharge(actor, message) });
  if (cost.blocked) throw new Refusal(cost.reason);
  const allocations = boostSurchargeAllocations(cost.surcharge, { surchargeBonusPoolId, surchargeAllocations });
  if (!cost.surcharge) return { ...cost, allocations, payments: [] };
  const payment = multipartActionDicePlan(system, allocations, {
    id: "generousQuote",
    actorUuid: actor.uuid,
    message,
    periods: actor.usagePeriods,
    purpose: "Generous receiver surcharge"
  });
  return { ...cost, allocations, payments: payment.payments };
}

function boostSurchargeAllocations(fee, { surchargeBonusPoolId = "", surchargeAllocations } = {}) {
  if (surchargeAllocations !== undefined && !Array.isArray(surchargeAllocations))
    throw new Refusal(loc`Choose valid split surcharge contributions.`);
  if (surchargeAllocations?.length) {
    if (
      surchargeAllocations.length > 32 ||
      surchargeAllocations.some(p => !Number.isSafeInteger(p?.count) || p.count < 1) ||
      surchargeAllocations.reduce((n, p) => n + p.count, 0) !== fee
    )
      throw new Refusal(loc`Surcharge contributions must total the remaining ${fee}-die check fee.`);
    return surchargeAllocations.map(p => ({ bonusPoolId: p.bonusPoolId ?? "", count: p.count, scope: "surcharge" }));
  }
  return fee ? [{ bonusPoolId: surchargeBonusPoolId, count: fee, scope: "surcharge" }] : [];
}
