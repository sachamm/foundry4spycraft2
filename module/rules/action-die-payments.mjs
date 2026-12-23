import { underminedSpendBlock } from "./taunt.mjs";
import { rollPipeline } from "./roll-pipeline.mjs";
import {
  overdrawAllowance,
  actionDiceFundingContext,
  actionDicePoolFingerprint,
  bonusPoolForCheck,
  actionDicePaymentRefund,
  spentPoolDie
} from "./bonus-pools.mjs";
import { shakenRules } from "./shaken.mjs";
import { RESOURCE_LOCK_ID } from "./resource-locks.mjs";
import { loc } from "../i18n.mjs";
import { same } from "./equal.mjs";
import { Refusal } from "../error-notices.mjs";
const active = new WeakMap(),
  local = new WeakMap();
export const paymentIdValid = id =>
  typeof id === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(id) && !["constructor", "prototype", "__proto__"].includes(id);
export const paymentLockToken = actor =>
  [...(actor.items ?? [])].find(i => i.id === RESOURCE_LOCK_ID)?.flags?.spycraft2?.resourceLock?.token ?? null;
export const activeRollPayments = new Set();
export function beginActionDiePayment(actor, id) {
  const ids = active.get(actor) ?? new Set();
  if (ids.size) throw new Refusal(loc`Combine this character’s payment sources in one transaction.`);
  ids.add(id);
  active.set(actor, ids);
}
export function endActionDiePayment(actor, id) {
  active.get(actor)?.delete(id);
}
export function setPendingActionDieReview(actor, review) {
  local.set(actor, review);
  if (actor.system) actor.system.actionDiceSettlementReview = review;
}
export function clearPendingActionDieReview(actor, id) {
  if (local.get(actor)?.id === id) local.delete(actor);
}
export function getActionDieSettlementReview(actor, includeCards = true) {
  return pendingReviews(actor, includeCards).next().value ?? actor.flags?.spycraft2?.actionDiceSettlementReview ?? {};
}
// The actor write and the card acknowledgement are on different documents.
// A missing acknowledgement on a surviving card is recoverable after reload.
export const needsRollReview = (row, check) =>
  (row.state !== "reviewed" && row.review?.needsReview) || missingRollBenefit(row, check);
export function missingRollBenefit(record, check) {
  return (
    record?.ledger === 1 &&
    record.state === "spent" &&
    ["criticalActivation", "generousBoost"].includes(record.awaitingCard) &&
    !!check &&
    check[record.awaitingCard]?.paymentReceiptId !== record.group
  );
}
export function* pendingReviews(actor, includeCards = true) {
  const stored = actor.flags?.spycraft2?.actionDiceSettlementReview,
    pending = local.get(actor);
  if (stored?.needsReview) yield stored;
  if (
    pending?.needsReview &&
    actor.flags?.spycraft2?.actionDiePayments?.[pending.id]?.state !== "reviewed" &&
    !(stored?.id === pending.id && stored.needsReview === false)
  )
    yield pending;
  const token = paymentLockToken(actor);
  for (const record of Object.values(actor.flags?.spycraft2?.actionDiePayments ?? {})) {
    if (record?.review?.needsReview && record.state !== "reviewed") {
      yield record.review;
      continue;
    }
    if (
      (!["reserved", "interrupted"].includes(record?.state) &&
        !(
          includeCards &&
          record?.awaitingCard &&
          !activeRollPayments.has(record.id) &&
          missingRollBenefit(
            record,
            globalThis.game?.messages?.get?.(record.messageUuid?.split(".").at(-1))?.flags?.spycraft2
          )
        )) ||
      active.get(actor)?.has(record.id) ||
      (record.state === "reserved" && record.lockToken && record.lockToken === token)
    )
      continue;
    yield {
      ...structuredClone(record.details ?? {}),
      id: record.id,
      needsReview: true,
      payments: record.payments,
      payment: record.payments?.[0],
      markerIds: [record.id],
      purpose: record.purpose,
      messageUuid: record.messageUuid,
      reason: loc`An interrupted payment has no final card. Review the benefit and every selected balance before retrying.`
    };
  }
}
export function multipartActionDicePlan(
  system,
  allocations,
  { id, actorUuid, message = null, periods = system.usagePeriods, purpose = "Action-die use", overdraw = 0 } = {}
) {
  // An agreed allowance lets the ordinary pool end below 0 by that many dice (overdrawAllowance); a grant never does.
  const allowance = overdrawAllowance(overdraw);
  const shaken = shakenRules(system);
  if (shaken.needsReview || system.actionDieAwardReview?.needsReview || system.actionDiceSettlementReview?.needsReview)
    throw new Refusal(loc`Review the interrupted action-die or condition records before spending.`);
  if (shaken.spendingForbidden) throw new Refusal(loc`Shaken IV: no action dice may be spent at all (p.342).`);
  if (underminedSpendBlock(system)) throw new Refusal(underminedSpendBlock(system));
  if (
    !paymentIdValid(id) ||
    typeof actorUuid !== "string" ||
    !actorUuid ||
    typeof purpose !== "string" ||
    !purpose.trim() ||
    purpose.length > 500 ||
    !Array.isArray(allocations) ||
    !allocations.length ||
    allocations.length > 32
  )
    throw new Refusal(loc`Choose a valid payment reference and its action-die sources.`);
  const groups = new Map(),
    parts = [];
  for (const allocation of allocations) {
    const { bonusPoolId = "", count, scope = "general" } = allocation ?? {};
    if (
      typeof bonusPoolId !== "string" ||
      (bonusPoolId && !paymentIdValid(bonusPoolId)) ||
      !Number.isSafeInteger(count) ||
      count < 1 ||
      !["general", "boost", "threat", "surcharge"].includes(scope)
    )
      throw new Refusal(loc`Choose whole positive amounts from valid action-die sources.`);
    let funding;
    if (scope === "boost") {
      const check = message?.flags?.spycraft2;
      if (
        check?.actorUuid !== actorUuid ||
        !Number.isFinite(check.rawTotal) ||
        check.resolved ||
        check.superseded ||
        check.criticalFailure
      )
        throw new Refusal(loc`Choose this character’s unresolved logged roll for boost funding.`);
      if (bonusPoolId) {
        const pool = bonusPoolForCheck(system, bonusPoolId, message, { periods });
        if (!pool.available) throw new Refusal(pool.reason);
        const ad = system.actionDice ?? {},
          die = spentPoolDie(system, pool.die),
          threshold = Math.max(2, die - Math.max(0, (ad.die ?? 4) - (ad.explodeAt ?? ad.die ?? 4)));
        funding = {
          bonusPoolId,
          label: pool.label,
          paymentPath: "system.bonusActionDice." + bonusPoolId + ".remaining",
          balance: pool.remaining,
          die,
          poolFingerprint: actionDicePoolFingerprint(pool),
          system: { ...system, actionDice: { ...ad, value: pool.remaining, die, explodeAt: threshold } }
        };
      } else {
        if (check.actionDiceAllowed === false) throw new Refusal(loc`Ordinary action dice cannot fund this result.`);
        funding = actionDiceFundingContext(system, { periods });
      }
    } else
      funding = actionDiceFundingContext(allowance && !bonusPoolId ? { ...system, rollSpend: true } : system, {
        bonusPoolId,
        periods,
        ...(scope === "threat" ? { message, purpose: "threat" } : {})
      });
    if (funding.blocked) throw new Refusal(funding.reason);
    const existing = groups.get(bonusPoolId),
      total = (existing?.count ?? 0) + count;
    if (
      !Number.isSafeInteger(total) ||
      ((bonusPoolId || !system.rollSpend) && total > funding.balance + (bonusPoolId ? 0 : allowance))
    )
      throw new Refusal(loc`Not enough dice remain in a selected payment source.`);
    groups.set(bonusPoolId, {
      ...funding,
      count: total,
      afterBalance: funding.balance - total,
      // Marked so that its refund is given back to a pool that may still be below 0 (actionDicePaymentRefund).
      overdrawn: !bonusPoolId && allowance > 0 && funding.balance - total < 0,
      poolFingerprint: funding.poolFingerprint ?? null
    });
    parts.push({ bonusPoolId, count, scope });
  }
  const prepared = [...groups.values()],
    total = prepared.reduce((sum, row) => sum + row.count, 0);
  if (!Number.isSafeInteger(total)) throw new Refusal(loc`The total action-die payment is unsafe.`);
  const payments = prepared.map(
      ({ bonusPoolId, label, paymentPath, balance, die, poolFingerprint, count, afterBalance, overdrawn }) => ({
        bonusPoolId,
        label,
        paymentPath,
        balance,
        die,
        poolFingerprint,
        count,
        afterBalance,
        ...(overdrawn ? { overdrawn: true } : {})
      })
    ),
    primary = prepared[0],
    // The benefit reads the pool as its roller's sheet does: the allowance's own reading of it is not passed on.
    { rollSpend: _read, ...plain } = primary.system,
    read = system.rollSpend ? primary.system : plain;
  return {
    id,
    actorUuid,
    purpose: purpose.trim(),
    messageUuid: message?.uuid ?? message?.id ?? "",
    count: total,
    payments,
    allocations: parts,
    bonusPoolId: primary.bonusPoolId,
    label: primary.label,
    paymentPath: primary.paymentPath,
    balance: primary.balance,
    afterBalance: primary.afterBalance,
    die: primary.die,
    poolFingerprint: primary.poolFingerprint,
    system: { ...read, actionDice: { ...read.actionDice, value: Math.max(primary.balance, total) } }
  };
}
export function multipartPaymentRecord(plan, { lockToken = null, at = 0, details = {} } = {}) {
  if (!Number.isFinite(at)) throw new Refusal(loc`Review the payment time.`);
  return {
    id: plan.id,
    actorUuid: plan.actorUuid,
    purpose: plan.purpose,
    messageUuid: plan.messageUuid,
    count: plan.count,
    payments: structuredClone(plan.payments),
    allocations: structuredClone(plan.allocations),
    state: "reserved",
    lockToken,
    at,
    details: structuredClone(details)
  };
}
export function multipartDebitPatch(record) {
  return {
    ...Object.fromEntries(record.payments.map(p => [p.paymentPath, p.afterBalance])),
    ["flags.spycraft2.actionDiePayments." + record.id]: record
  };
}
export function multipartRefundPatch(system, record) {
  if (
    !paymentIdValid(record?.id) ||
    !Array.isArray(record.payments) ||
    !record.payments.length ||
    new Set(record.payments.map(p => p.paymentPath)).size !== record.payments.length
  )
    throw new Refusal(loc`Review the original payment sources.`);
  const patch = {};
  for (const payment of record.payments) Object.assign(patch, actionDicePaymentRefund(system, payment));
  patch["flags.spycraft2.actionDiePayments." + record.id] = { ...record, state: "refunded" };
  return patch;
}
export function paymentRecordMatches(actor, record) {
  return same(actor.flags?.spycraft2?.actionDiePayments?.[record.id], record);
}

// Recorded on the posted check as the roll was given them.
rollPipeline.register({
  id: "actionDiePaymentsRecord",
  order: 9610,
  record: ["preRollFunding", "rerollFunding", "rerollReceiptId"]
});

export function rollFunding(system) {
  const review = system.actionDiceSettlementReview;
  const bonusActionDice = { ...system.bonusActionDice };
  if (review?.needsReview)
    for (const row of review.payments ?? [review.payment])
      if (row?.bonusPoolId) delete bonusActionDice[row.bonusPoolId];
  return { ...system, rollSpend: true, bonusActionDice, actionDiceSettlementReview: null };
}
