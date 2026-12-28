import { updateRollCard, applyRollSpend } from "../documents/actor/roll-spends.mjs";
import { rollRecord } from "../rules/roll-ledger.mjs";
import { Refusal } from "../error-notices.mjs";
import { actionDieBoostResult } from "../rules/action-dice.mjs";
import { rollEvidence } from "../rules/outcomes.mjs";
import { boostPaymentQuote, boostPaymentSignature } from "../rules/boost-payments.mjs";
import { countNoun, loc } from "../i18n.mjs";
import { assertDamageNotStarted } from "../documents/actor/damage-hits.mjs";
import { followUpAudience } from "../rolls/message-mode.mjs";
export { recheckBoostedAttack } from "./damage-application.mjs";
/** Caller owns the actor/result transaction. Only plan.rolls dice contribute; surcharge dice are payment only. */
export async function applyPaidCheckBoost(actor, message, { check, expected, input, plan, roll, quote }) {
  assertDamageNotStarted(actor, message);
  const rollId = quote.rollId ?? input.rollId ?? "roll-0";
  const fresh = boostPaymentQuote(actor, message, { ...input, count: plan.count, rollId });
  if (
    boostPaymentSignature(fresh) !== boostPaymentSignature(quote) ||
    rollEvidence(message.flags?.spycraft2) !== expected
  )
    throw new Refusal(loc`The condition, surcharge, funding or original result changed. Review this boost again.`);
  const result = actionDieBoostResult(
    check,
    plan,
    roll.dice.map(d => d.total)
  );
  const applied = await applyRollSpend(
    actor,
    rollRecord(actor, message, quote, {
      purpose: "Check boost",
      faces: roll.dice.map(d => d.total),
      plan,
      details: {
        benefit: "checkBoost",
        rollId,
        boostCount: plan.count,
        surcharge: quote.surcharge,
        conditionGrade: quote.grade,
        evidenceBefore: expected
      }
    }),
    async payment => {
      if (rollEvidence(message.flags?.spycraft2) !== expected)
        throw new Refusal(loc`The original result changed before its boost was applied.`);
      const boostPayment = {
        id: payment.id,
        bonusPoolId: plan.bonusPoolId ?? "",
        die: plan.die,
        count: plan.count,
        surcharge: quote.surcharge,
        totalCost: quote.cost,
        allocations: payment.allocations
      };
      const next = {
        ...check,
        ...result,
        rollSpendBase: payment.base,
        lastBoostPayment: boostPayment,
        ...(plan.bonusPoolId
          ? {
              ...(plan.bonusPoolId === check.requiredBonusPoolId
                ? {
                    requiredBonusSpent: actor.system.bonusActionDice?.[plan.bonusPoolId]?.remaining === 0
                  }
                : {}),
              bonusBoosts: [
                ...(check.bonusBoosts ?? []),
                { poolId: plan.bonusPoolId, label: plan.pool.label, die: plan.die, count: plan.count }
              ]
            }
          : {}),
        lastBoostDice: roll.dice.map(d => d.total),
        successConfirmed: null,
        errorConfirmed: false,
        threatConfirmed: false,
        triumphed: false,
        flawlessSearch: null,
        automaticSkillSuccess: null,
        errorActivationDeclined: !!check.errorActivationDeclined || !!input.errorDeclined
      };
      let restoreWeapon;
      try {
        restoreWeapon = await actor.syncRollErrorEffect(next, message.uuid ?? message.id);
        await updateRollCard(message, check, next);
      } catch (error) {
        if (message.flags?.spycraft2?.lastBoostPayment?.id !== payment.id) {
          try {
            await restoreWeapon?.();
          } catch (rollback) {
            const failure = new AggregateError([error, rollback], loc`The boosted effect needs GC review.`);
            failure.actionDiceSettlementReview = {
              purpose: "Check boost effect",
              messageUuid: message.uuid ?? message.id
            };
            throw failure;
          }
          throw error;
        }
      }

      return result;
    }
  );
  try {
    // To the people who can see the boosted card, and to the roller of a secret one.
    const audience = followUpAudience(message, [message.author?.id, game.user?.id]);
    await roll.toMessage(
      {
        ...audience.data,
        flags: { spycraft2: { boostReceipt: message.id } },
        speaker: ChatMessage.getSpeaker({ actor }),
        flavor: message.blind
          ? loc`Action dice spent on your secret roll.`
          : loc`Spent ${quote.cost} ${countNoun(quote.cost, loc`action die`, loc`action dice`)}: ${plan.count} boosting ${plan.count === 1 ? "die" : "dice"} and ${quote.surcharge} Shaken surcharge ${quote.surcharge === 1 ? "die" : "dice"}. Rolled ${plan.rolls}; added +${result.added} after modifiers${result.replaced ? loc` and Calculating` : ""}.`
      },
      audience.options
    );
  } catch {
    ui.notifications.warn(
      loc`The original result contains the paid boost. Its supplementary chat message could not be posted; check the original result before retrying.`
    );
  }
  return applied;
}
