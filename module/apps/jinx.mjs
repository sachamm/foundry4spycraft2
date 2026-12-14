import { jinxUseSpec, jinxUseProof } from "../rules/jinx.mjs";
import { resourceUsePlan } from "../rules/limited-uses.mjs";
import { getActionDieSettlementReview, setPendingActionDieReview } from "../rules/action-die-payments.mjs";
import { loc } from "../i18n.mjs";
import { same } from "../rules/equal.mjs";
const state = a => ({ ...a.system, usagePeriods: a.usagePeriods });
// Only the limited-use counter is serialized locally, independently of ordinary card spending.
const uses = new WeakMap();
export function withJinxReservation(payer, ...args) {
  const result = (uses.get(payer) ?? Promise.resolve()).then(() => reserveJinx(payer, ...args));
  uses.set(
    payer,
    result.catch(() => {})
  );
  return result;
}
async function reserveJinx(payer, plan, message, perform, { validateCost = () => {} } = {}) {
  const prior = getActionDieSettlementReview(payer).id;
  const spec = jinxUseSpec(state(payer)),
    use = spec && resourceUsePlan(spec, payer.system.resourceUses, payer.usagePeriods, 0);
  if (!spec || use.blocked) throw new Error(use?.reason ?? loc`Jinx is no longer available.`);
  const before = structuredClone(payer.system.resourceUses?.jinx),
    reserved = structuredClone(use.record),
    row = { id: "jinx", before: before ?? null, reserved },
    receipt = () => message.flags?.spycraft2?.criticalActivation?.jinx;
  const committed = () => receipt()?.payerUuid === payer.uuid && same(receipt().use, reserved);
  const guard = () => {
    jinxUseProof(state(payer), plan.jinx, reserved);
    validateCost();
  };
  let reservedAttempted = false;
  const holdReview = async () => {
    const review = getActionDieSettlementReview(payer);
    if (!review.needsReview || review.id === prior) return false;
    const next = {
      ...review,
      limitedUseSettlement: [...(review.limitedUseSettlement ?? []).filter(r => r.id !== "jinx"), row]
    };
    setPendingActionDieReview(payer, next);
    try {
      await payer.update(payer.actorRecordRestorePatch("flags.spycraft2.actionDiceSettlementReview", next));
    } catch {
      ui.notifications.warn(loc`Jinx and the interrupted payment remain reserved for the same GC review.`);
    }
    return true;
  };
  const refund = async () => {
    if (!same(payer.system.resourceUses?.jinx, reserved)) {
      if (!same(payer.system.resourceUses?.jinx, before))
        ui.notifications.warn(loc`Jinx’s reserved counter changed; the GC must review its use before correcting it.`);
      return;
    }
    try {
      await payer.update(payer.actorRecordRestorePatch("system.resourceUses.jinx", before));
    } catch (error) {
      if (!same(payer.system.resourceUses?.jinx, before)) {
        ui.notifications.warn(
          loc`The unused Jinx allowance could not be restored. Review its saved count before retrying.`
        );
        throw error;
      }
    }
  };
  try {
    reservedAttempted = true;
    try {
      await payer.update({ "system.resourceUses.jinx": reserved });
    } catch (error) {
      if (!same(payer.system.resourceUses?.jinx, reserved)) throw error;
    }
    guard();
    const result = await perform({ record: reserved, settlement: row, guard });
    if (!committed() && !(await holdReview())) await refund();
    return result;
  } catch (error) {
    if (committed()) return plan;
    if (!(await holdReview()) && reservedAttempted)
      try {
        await refund();
      } catch (rollback) {
        throw new AggregateError([error, rollback], loc`The failed Jinx reservation needs GC counter review.`, {
          cause: rollback
        });
      }
    throw error;
  }
}
