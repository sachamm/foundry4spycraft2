import { activeRollPayments, needsRollReview, pendingReviews } from "../../rules/action-die-payments.mjs";
import { requireSettledPeriod, withRollCard, writeGrantBalance } from "../../services/transactions.mjs";
import { rememberDamageBoost } from "./damage-hits.mjs";
import { cardEntries, projectedCard, projectBoosts, rollPatch, rollEntries } from "../../rules/roll-ledger.mjs";
import { checkFlavor } from "../../rules/outcomes.mjs";
import { usedElsewhere } from "../../rules/narration.mjs";

import { Refusal } from "../../error-notices.mjs";
import { loc } from "../../i18n.mjs";

const pending = new WeakSet();
// Suppress simultaneous duplicate clicks locally. No document lock or character queue.
export async function spendOnCard(message, work) {
  if (pending.has(message)) return null;
  pending.add(message);
  try {
    await Promise.resolve();
    return await work();
  } finally {
    pending.delete(message);
  }
}

// A grant has a hard limit. Read it again under the same mutex as non-roll payments, then release
// before any second payer is involved. Ordinary entries never need this mutex.
async function writeSpend(actor, row, voiding, grantHeld = false, restoring = false) {
  const write = async () => {
    if (!voiding && !restoring) requireSettledPeriod();
    const existing = rollEntries(actor).find(r => r.id === row.id);
    if (voiding && existing?.state === "void") return true;
    if (!voiding && existing?.state === "spent") throw new Refusal(loc`You already spent these dice.`);
    if (!voiding && !restoring)
      for (const review of pendingReviews(actor))
        if (
          (review.payments ?? [review.payment]).some(
            p => p?.bonusPoolId && row.payments.some(r => r.bonusPoolId === p.bonusPoolId)
          )
        )
          throw new Refusal(loc`Review this bonus-die grant before spending it.`);
    const patch = rollPatch(actor, row, voiding);
    // Plain document adapters without Foundry data preparation maintain their own effective value.
    const ordinary = row.payments.find(p => !p.bonusPoolId);
    if (!actor.system._source && ordinary)
      patch["system.actionDice.value"] = Math.max(
        0,
        actor.system.actionDice.value + (voiding ? 1 : -1) * ordinary.count
      );
    await actor.update(patch);
    return true;
  };
  if (grantHeld || !row.payments.some(p => p.bonusPoolId)) return write();
  if (!(await writeGrantBalance(actor, write)))
    throw new Refusal(loc`The bonus grant changed. Review its current balance.`);
}
export async function applyRollSpend(actor, row, perform, { grantHeld = false } = {}) {
  if (!actor.isOwner) throw new Refusal(loc`You must own the paying character.`);
  const saved = () => rollEntries(actor).find(r => r.id === row.id);
  if (saved()) throw new Refusal(loc`You already spent these dice.`);
  let written = false;
  if (row.awaitingCard) activeRollPayments.add(row.id);
  try {
    await writeSpend(actor, row, false, grantHeld);
    written = true;
    return await perform({
      ...row.payments[0],
      ...row,
      cost: row.count,
      surcharge: row.details.surcharge ?? 0
    });
  } catch (error) {
    if (!written && !saved()) throw error;
    if (error.actionDiceSettlementReview) {
      await actor.markActionDiceSettlementReview(row, error, {
        ...row.details,
        purpose: row.purpose,
        messageUuid: row.messageUuid,
        ...error.actionDiceSettlementReview
      });
      throw error;
    }
    try {
      await writeSpend(actor, row, true, grantHeld);
    } catch (rollback) {
      await actor.markActionDiceSettlementReview(row, rollback, {
        ...row.details,
        purpose: row.purpose,
        messageUuid: row.messageUuid
      });
      throw new AggregateError([error, rollback], loc`The selected balance needs review.`, { cause: rollback });
    }
    throw error;
  } finally {
    if (row.awaitingCard) activeRollPayments.delete(row.id);
  }
}

export function canVoidSpend(check, entry, rows = []) {
  if (
    needsRollReview(entry, check) ||
    rows.some(({ entry: r }) => r.group === entry.group && needsRollReview(r, check))
  )
    return false;
  if (
    rows.some(
      ({ entry: other }) =>
        (other.state === "spent" || (other.state === "reviewed" && other.benefitRemains)) &&
        other.surchargeGroups?.includes(entry.group)
    )
  )
    return false;
  return (
    entry.state === "spent" &&
    !check.resolved &&
    !check.superseded &&
    !check.attackResolution &&
    !check.damageApplicationStarted &&
    !check.betterLuckRefunded &&
    !check.opposed?.outcome &&
    (entry.plan
      ? !check.criticalActivation
      : check.criticalActivation?.paymentReceiptId === entry.id &&
        !check.schoolOfHardKnocks &&
        !check.criticalActivation.jinx)
  );
}

export async function voidCardSpend(message, actorUuid, id) {
  if (!game.user?.isGM) throw new Refusal(loc`Review the current roll before undoing this spend.`);
  return spendOnCard(message, () =>
    withRollCard(fromUuidSync(message.flags.spycraft2.actorUuid), message, async () => {
      requireSettledPeriod();
      const check = message.flags.spycraft2;
      const rows = cardEntries(message);
      const selected = rows.find(({ actor, entry }) => actor.uuid === actorUuid && entry.id === id);
      if (!game.user?.isGM || !selected || !canVoidSpend(check, selected.entry, rows) || usedElsewhere(message))
        throw new Refusal(loc`Review the current roll before undoing this spend.`);
      const group = rows.filter(({ entry }) => entry.state === "spent" && entry.group === selected.entry.group);
      const patches = group.map(({ actor, entry }) => {
        if (!actor.isOwner || entry.session !== String(actor.usagePeriods?.session ?? "initial"))
          throw new Refusal(loc`Review the original session and paying character.`);
        return [actor, entry];
      });
      const next = {
        ...projectBoosts(
          selected.entry.plan ? { ...check, successConfirmed: null } : check,
          rows.map(({ entry }) => (entry.group === selected.entry.group ? { ...entry, state: "void" } : entry))
        ),
        lastVoidedSpend: id,
        happy: null
      };
      if (selected.entry.plan) {
        next.triumphed = false;
        next.successConfirmed = null;
        next.errorConfirmed = false;
        next.threatConfirmed = false;
        if (check.generousBoost?.paymentReceiptId === id) next.generousBoost = null;
        if (check.lastBoostPayment?.id === id && next.lastBoostPayment?.id === id) next.lastBoostPayment = null;
      } else {
        next.criticalActivation = null;
        next[check.criticalActivation.kind === "success" ? "criticalSuccess" : "criticalFailure"] = false;
        if (check.allOrNothingOverturned) {
          next.allOrNothingOverturned = false;
          next.successConfirmed = true;
        }
      }
      const completed = [];
      let restore;
      try {
        for (const [actor, entry] of patches) {
          try {
            await writeSpend(actor, entry, true);
          } catch (error) {
            if (!rollEntries(actor).some(r => r.id === entry.id && r.state === "void")) throw error;
          }
          completed.push([actor, entry]);
        }
        restore = await fromUuidSync(check.actorUuid)?.syncRollErrorEffect?.(next, message.uuid ?? message.id);
        try {
          await updateRollCard(message, check, next);
        } catch (error) {
          if (message.flags?.spycraft2?.lastVoidedSpend !== id) throw error;
        }
      } catch (error) {
        const failures = [];
        try {
          await restore?.();
        } catch (rollback) {
          failures.push(rollback);
        }
        for (const [actor, original] of completed.reverse()) {
          try {
            await writeSpend(actor, { ...original, voidedBy: null }, false, false, true);
          } catch (rollback) {
            failures.push(rollback);
          }
        }
        if (failures.length) {
          const failure = new AggregateError([error, ...failures], loc`The selected balance needs review.`, {
            cause: error
          });
          await Promise.allSettled(
            completed.map(([actor, entry]) =>
              actor.markActionDiceSettlementReview(entry, failure, {
                purpose: entry.purpose,
                messageUuid: entry.messageUuid
              })
            )
          );
          throw failure;
        }
        throw error;
      }
      await rememberDamageBoost(fromUuidSync(check.actorUuid), message, next);
      return next;
    })
  );
}

export function reconcileRoll(message) {
  const check = message.flags?.spycraft2;
  const next = projectedCard(message);
  if (
    !check ||
    next === check ||
    check.resolved ||
    check.superseded ||
    (next.boostSpent === check.boostSpent &&
      next.effectiveTotal === check.effectiveTotal &&
      next.boostTotal === check.boostTotal &&
      next.requiredBonusSpent === check.requiredBonusSpent &&
      JSON.stringify(next.bonusBoosts) === JSON.stringify(check.bonusBoosts))
  )
    return null;
  return updateRollCard(message, check, next);
}

// Foundry merges flag updates. Only send fields changed by this action so that
// independent requests and notes posted during a roll are not replaced.
export function updateRollCard(message, before, next) {
  const fields =
    typeof message.updateSource === "function"
      ? Object.fromEntries(Object.entries(next).filter(([key, value]) => before[key] !== value))
      : next;
  return message.update({ "flags.spycraft2": fields, flavor: checkFlavor(next) });
}
