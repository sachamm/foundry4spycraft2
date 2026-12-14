import { queueRuleState } from "../../services/rule-resource-scope.mjs";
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

// A grant has a hard limit. Read it again under the rule-state mutex, then release
// before any second payer is involved. Ordinary entries never need this mutex.
async function writeSpend(actor, row, voiding, ruleHeld = false) {
  const write = async () => {
    const existing = rollEntries(actor).find(r => r.id === row.id);
    if (voiding && existing?.state === "void") return true;
    if (!voiding && existing?.state === "spent") throw new Refusal(loc`You already spent these dice.`);
    await actor.update(rollPatch(actor, row, voiding));
    return true;
  };
  if (ruleHeld || !row.payments.some(p => p.bonusPoolId)) return write();
  if (!(await queueRuleState(actor, write)))
    throw new Refusal(loc`The bonus grant changed. Review its current balance.`);
}
export async function applyRollSpend(actor, row, perform, { ruleHeld = false } = {}) {
  if (!actor.isOwner) throw new Refusal(loc`You must own the paying character.`);
  const saved = () => rollEntries(actor).find(r => r.id === row.id);
  if (saved()) throw new Refusal(loc`You already spent these dice.`);
  try {
    await writeSpend(actor, row, false, ruleHeld);
  } catch (error) {
    if (!saved()) throw error;
    await writeSpend(actor, row, true, ruleHeld);
    throw error;
  }
  try {
    return await perform({
      ...row,
      ...row.payments[0],
      id: row.id,
      cost: row.count,
      surcharge: row.details.surcharge ?? 0
    });
  } catch (error) {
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
      await writeSpend(actor, row, true, ruleHeld);
    } catch (rollback) {
      await actor.markActionDiceSettlementReview(row, rollback, {
        ...row.details,
        purpose: row.purpose,
        messageUuid: row.messageUuid
      });
      throw new AggregateError([error, rollback], loc`The selected balance needs review.`, { cause: rollback });
    }
    throw error;
  }
}

export function canVoidSpend(check, entry, rows = []) {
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
  return spendOnCard(message, async () => {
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
      if (selected.entry.plan.bonusPoolId) {
        const list = [...(check.bonusBoosts ?? [])];
        const index = list.findIndex(
          p => p.poolId === selected.entry.plan.bonusPoolId && p.count === selected.entry.plan.count
        );
        if (index >= 0) list.splice(index, 1);
        next.bonusBoosts = list;
        if (check.requiredBonusPoolId === selected.entry.plan.bonusPoolId) next.requiredBonusSpent = false;
      }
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
          const original = group.find(g => g.actor === actor).entry;
          if (!rollEntries(actor).some(r => r.id === original.id && r.state === "void")) throw error;
        }
        completed.push(actor);
      }
      restore = await fromUuidSync(check.actorUuid)?.syncRollErrorEffect?.(next, message.uuid ?? message.id);
      try {
        await message.update({ "flags.spycraft2": next, flavor: checkFlavor(next) });
      } catch (error) {
        if (message.flags?.spycraft2?.lastVoidedSpend !== id) throw error;
      }
    } catch (error) {
      await restore?.();
      for (const actor of completed) {
        const original = group.find(g => g.actor === actor).entry;
        await writeSpend(actor, original, false);
      }
      throw error;
    }
    await rememberDamageBoost(fromUuidSync(check.actorUuid), message, next);
    return next;
  });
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
      next.boostTotal === check.boostTotal)
  )
    return null;
  return message.update({ "flags.spycraft2": next, flavor: checkFlavor(next) });
}
