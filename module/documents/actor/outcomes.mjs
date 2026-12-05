import { characterName } from "../../rules/token-numbers.mjs";
/** What happens to a check after it is posted: boosts, confirmation, criticals, rerolls and resolution. */
import { refuse, refuseStep } from "../../error-notices.mjs";
import { systemDialog, formValues } from "../../apps/dialog-theme.mjs";
import { validateAttributeDamageProof } from "../../rules/attribute-damage.mjs";
import { withJinxReservation } from "../../apps/jinx.mjs";
import { jinxCostPlan } from "../../rules/jinx.mjs";
import { cleaveLegacyTargetEligible } from "../../rules/cleave.mjs";
import { validateDamageSaveRoll } from "../../rules/damage-saves.mjs";
import {
  surchargeFundingInput,
  splitSurchargeFundingControl,
  unrolledPaymentFundingInput
} from "../../apps/action-die-benefits.mjs";
import { boostPaymentQuote, paidBoostSurcharge, generousSurchargeQuote } from "../../rules/boost-payments.mjs";
import { applyPaidCheckBoost, recheckBoostedAttack } from "../../apps/paid-check-boost.mjs";
import { getActionDieSettlementReview } from "../../rules/action-die-payments.mjs";
import { shakenRules, shakenActionDieCost } from "../../rules/shaken.mjs";
import { campaignSkillDCPlan } from "../../rules/campaign-skill-dc.mjs";
import { brightIdeaPoolStatus, brightIdeaMigrationPlan } from "../../rules/bright-idea.mjs";
import { hintSources, hintResponsePlan } from "../../rules/hints.mjs";
import {
  actionDiceFundingContext,
  actionDicePoolFingerprint,
  unrestrictedBonusPools,
  availableThreatBonusPools,
  bonusPoolForCheck,
  checkBonusBoostPlan,
  availableCheckBonusPools,
  hardKnocksGainPlan,
  transferableCheckBonusPool
} from "../../rules/bonus-pools.mjs";
import {
  automaticSkillSuccessSources,
  automaticSkillSuccessPlan,
  manualAdjustmentPlan,
  cunningPlanCheck,
  withoutFlanking
} from "../../rules/class-checks.mjs";
import { queueResources } from "../../services/transactions.mjs";
import { assertDamageNotStarted } from "./damage-hits.mjs";
import { openingRound } from "../../rolls/chat-controls.mjs";
import { finishGearAcquisition } from "../../apps/gear-acquisition.mjs";
import { gcDiceStatus, spendGCDice, gcDiceController, refreshGCDiceTransaction } from "../../services/gc-dice.mjs";
import { undoHook } from "../undo-hook.mjs";
import { criticalPlan, bloodbathPending } from "../../rules/criticals.mjs";
import { currentCampaignRules } from "../../rules/gc/campaign.mjs";
import { spendProfile } from "../../rules/gc/npc-state.mjs";
import {
  applyCriticalChoice,
  criticalHitChoices,
  criticalMissChoices,
  presetForTarget
} from "../../rules/critical-effects.mjs";
import {
  checkCandidates,
  errorDecisionPending,
  adjudicateCheck,
  checkFlavor,
  rollEvidence
} from "../../rules/outcomes.mjs";
import { rerollEligibility } from "../../rules/limited-uses.mjs";
import { betterLuckSettlement, betterLuckNote } from "../../rules/better-luck.mjs";
import { actionDieBoostPlan, actionDieBoostResult, generousBoostPlan } from "../../rules/action-dice.mjs";
import { declaredDCOutcome } from "../../rules/gc/declared-skill-dc.mjs";
import { npcDefenseRerollProof } from "../../rules/gc/post-hit-defense.mjs";
import { countNoun, loc } from "../../i18n.mjs";
import { hiddenMissBoostReason, hiddenMissSettled } from "../../rules/damage-application.mjs";
import { same } from "../../rules/equal.mjs";
import { weaponErrorState } from "../../rules/weapon-use.mjs";
import { actionDieBenefitQuote } from "../../rules/benefit-payments.mjs";

/** The ready-made attack effects for the critical activation dialog: Table 5.4 for errors, p.329 for threats. */
function criticalPresetContent(check) {
  const esc = foundry.utils.escapeHTML,
    group = (label, choices) =>
      choices.length
        ? `<optgroup label="${esc(label)}">${choices.map(c => `<option value="${esc(c.id)}" data-cost="${esc(String(c.baseCost ?? c.cost))}">${esc(`${(c.baseCost ?? c.cost) === 1 ? loc`Base 1 die` : loc`Base ${c.baseCost ?? c.cost} dice`} — ${c.label}`)}</option>`).join("")}</optgroup>`
        : "";
  const hits = check.threatConfirmed ? criticalHitChoices(check, { targetOnly: true }) : [],
    misses = check.errorConfirmed ? criticalMissChoices(check) : [];
  if (!hits.length && !misses.length) return "";
  // With a single ready-made effect on offer it is chosen already; the GC only changes it to describe another.
  // A critical hit on a target the card names starts on the effect that fits it, so nobody has to know whether the
  // target is a standard or a special character.
  const only = criticalOnlyPreset(check) ?? (misses.length ? misses[0] : presetForTarget(check, hits));
  const markup = `<label>${loc`Ready-made effect (sets the effect and base cost; match it to the result chosen above)`} <select name="preset"><option value="">${loc`None — describe the effect below`}</option>${group(loc`Critical hit`, hits)}${group(loc`Critical miss (one per error; needs the listed error range)`, misses)}</select></label>`;
  return only
    ? markup.replace(`<option value="${esc(only.id)}" `, `<option value="${esc(only.id)}" selected `)
    : markup;
}
/** The one ready-made effect a result offers, when there is exactly one. */
export function criticalOnlyPreset(check) {
  const all = [
    ...(check.threatConfirmed ? criticalHitChoices(check, { targetOnly: true }) : []),
    ...(check.errorConfirmed ? criticalMissChoices(check) : [])
  ];
  return all.length === 1 ? all[0] : null;
}

export const ActorOutcomes = Base =>
  class ActorOutcomes extends Base {
    /** Spend action dice on a recorded result, preserving the original roll and its cap. */
    boostCheck(message, options = {}) {
      const work = async () => {
        assertDamageNotStarted(this, message);
        if (!this.isOwner) return refuseStep(loc`You must own the actor spending action dice.`);
        let check = message.flags?.spycraft2;
        if (!check || check.actorUuid !== this.uuid) return refuseStep(loc`Choose a recorded roll made by this actor.`);
        if (message.blind && !game.user?.isGM) return refuseStep(loc`The GC resolves secret results.`);
        if (hiddenMissSettled(check) && !game.user?.isGM) return refuseStep(hiddenMissBoostReason());
        if (errorDecisionPending(check) && !game.user?.isGM)
          return refuseStep(loc`The GC must finish the opponents' error decision before this result can be boosted.`);
        if (check.checkKind === "damage" && ["electrical", "explosive"].includes(check.damageProfile?.type))
          return refuseStep(loc`Action dice cannot boost electrical or explosive damage (p.338).`);
        const expected = rollEvidence(check);
        const currentShaken = shakenRules(this.actionDiceFundingSystem);
        if (currentShaken.needsReview || currentShaken.spendingForbidden)
          return refuseStep(
            currentShaken.needsReview
              ? loc`Review the current Shaken sources before boosting.`
              : loc`Shaken IV: no action dice may be spent at all (p.342).`
          );
        let input = options;
        if (!Object.keys(input).length || input.askOptions) {
          const pools = availableCheckBonusPools(this.actionDiceFundingSystem, message, this.usagePeriods),
            esc = foundry.utils.escapeHTML;
          input = await systemDialog.input({
            window: { title: loc`Boost result before its outcome is described` },
            rejectClose: false,
            // A boost the roll would refuse (an undecided error, too many dice) is said in the dialog, choices kept.
            validate: values => {
              const now = message.flags?.spycraft2 ?? check,
                count = Number(values.count ?? 1),
                plan = values.bonusPoolId
                  ? checkBonusBoostPlan(this.actionDiceFundingSystem, message, {
                      ...values,
                      count,
                      periods: this.usagePeriods
                    })
                  : actionDieBoostPlan(this.system, now, { ...values, count });
              // A bonus pool asks about the error in its own step, after this one.
              if (values.bonusPoolId && /error/i.test(plan.reason ?? "") && errorDecisionPending(now)) return null;
              return plan.blocked ? plan.reason : null;
            },
            content: `<div class="spycraft2-roll-options">
          <label>${loc`Funding`} <select name="bonusPoolId"><option value="" ${!input.bonusPoolId ? "selected" : ""} ${check.actionDiceAllowed === false ? "disabled" : ""}>${loc`Ordinary action dice`}</option>${pools.map(pool => `<option value="${pool.id}" ${input.bonusPoolId === pool.id ? "selected" : ""}>${esc(pool.label)}: ${pool.remaining} d${pool.die}, ${esc(pool.restrictionLabel ?? (pool.unrestricted ? loc`until scene end` : loc`this check only`))}</option>`).join("")}</select></label>
          ${
            currentShaken.extraDice
              ? `<p>${loc`Shaken surcharge: ${Math.max(0, currentShaken.extraDice - paidBoostSurcharge(this, message))} extra action dice for this check. Surcharge dice do not add to the result; later boosts of this check pay only any remaining surcharge.`}</p><label>${loc`Surcharge funding`} <select name="surchargeBonusPoolId"><option value="same">${loc`Boost source if unrestricted, otherwise ordinary dice`}</option><option value="">${loc`Ordinary action dice`}</option>${unrestrictedBonusPools(
                  this.actionDiceFundingSystem,
                  this.usagePeriods
                )
                  .filter(p => p.available)
                  .map(p => `<option value="${esc(p.id)}">${esc(p.label)}: ${p.available} d${p.die}</option>`)
                  .join(
                    ""
                  )}</select></label>${currentShaken.extraDice > paidBoostSurcharge(this, message) ? splitSurchargeFundingControl(this) : ""}`
              : ""
          }
          <p class="hint">${loc`Action dice left: ${this.system.actionDice?.value ?? 0} (d${this.system.actionDice?.die ?? 4}). Each die spent adds its roll to this result.`}</p>
          <label>${loc`Boosting dice (excluding surcharge)`} <input type="number" name="count" min="1" value="1" /></label>
          ${(this.system.coreClassIds ?? []).includes("counterterrorist") ? `<label><input type="checkbox" name="openingRound"${openingRound() ? " checked" : ""} /> ${loc`Surprise round or first standard combat round`}</label>` : ""}
          ${game.user?.isGM && errorDecisionPending(check) ? `<label><input type="checkbox" name="errorDeclined" /> ${loc`Opponents declined to activate this error as a critical failure`}</label>` : ""}
          ${(this.system.coreClassIds ?? []).includes("schemer") ? `<label><input type="checkbox" name="calculating" checked /> ${loc`Use Calculating if replacing the lowest action die improves the result`}</label>` : ""}</div>`
          });
          if (!input) return null;
        }
        check = message.flags?.spycraft2;
        if (game.user?.isGM && input.bonusPoolId && errorDecisionPending(check) && input.errorDeclined === undefined) {
          const decision = await systemDialog.input({
            window: { title: loc`Decide the error before spending the bonus` },
            rejectClose: false,
            content: `<p>${loc`Opponents decide whether to activate this error first. Close this dialog to resolve a critical failure.`}</p><label><input type="checkbox" name="errorDeclined" /> ${loc`Opponents declined to activate the error`}</label>`
          });
          if (!decision) return null;
          input = { ...input, errorDeclined: !!decision.errorDeclined };
        }
        if (rollEvidence(check) !== expected)
          throw new Error(loc`This result changed while the boost was being prepared. Review the current result.`);
        const plan = input.bonusPoolId
          ? checkBonusBoostPlan(this.actionDiceFundingSystem, message, {
              ...input,
              count: Number(input.count ?? 1),
              periods: this.usagePeriods
            })
          : actionDieBoostPlan(this.system, check, { ...input, count: Number(input.count ?? 1) });
        if (plan.blocked) return refuseStep(plan.reason);
        input = { ...input, ...surchargeFundingInput(input) };
        const boostQuote =
          currentShaken.extraDice || input.surchargeAllocations !== undefined
            ? boostPaymentQuote(this, message, { ...input, count: plan.count })
            : null;
        const roll = await new Roll(plan.formula).evaluate();
        if (shakenRules(this.actionDiceFundingSystem).grade !== currentShaken.grade)
          throw new Error(loc`The Shaken grade changed while preparing this boost. Review it again.`);
        if (rollEvidence(message.flags?.spycraft2) !== expected)
          throw new Error(loc`The result changed during the action-die roll. Review it before retrying.`);
        const fresh = plan.bonusPoolId
          ? checkBonusBoostPlan(this.actionDiceFundingSystem, message, {
              ...input,
              count: plan.count,
              periods: this.usagePeriods
            })
          : actionDieBoostPlan(this.actionDiceFundingSystem, message.flags.spycraft2, { ...input, count: plan.count });
        const signature = p =>
          JSON.stringify([p.die, p.explodeAt, p.rolls, p.bonusEach, p.calculating, p.intelligence, p.wellRounded]);
        if (
          fresh.blocked ||
          signature(fresh) !== signature(plan) ||
          (plan.bonusPoolId &&
            (fresh.pool?.remaining !== plan.pool.remaining ||
              actionDicePoolFingerprint(fresh.pool) !== actionDicePoolFingerprint(plan.pool)))
        )
          throw new Error(fresh.reason || loc`The action-die source changed before payment. Review the current grant.`);
        if (boostQuote)
          return applyPaidCheckBoost(this, message, { check, expected, input, plan, roll, quote: boostQuote });
        const result = actionDieBoostResult(
            check,
            plan,
            roll.dice.map(die => die.total)
          ),
          paymentPath = plan.bonusPoolId
            ? `system.bonusActionDice.${plan.bonusPoolId}.remaining`
            : "system.actionDice.value",
          balance = plan.bonusPoolId ? plan.pool.remaining : this.system.actionDice.value;
        const payment = {
            bonusPoolId: plan.bonusPoolId ?? "",
            count: plan.count,
            balance,
            afterBalance: balance - plan.count,
            paymentPath,
            die: plan.die,
            label: plan.pool?.label ?? loc`Ordinary action dice`,
            poolFingerprint: plan.bonusPoolId ? actionDicePoolFingerprint(plan.pool) : null
          },
          paymentReceiptId =
            globalThis.foundry?.utils?.randomID?.() ??
            "boost-" + (this._boostReceiptSequence = (this._boostReceiptSequence ?? 0) + 1),
          reviewDetails = { purpose: "check boost", messageUuid: message.uuid ?? message.id };
        try {
          await this.update({ [paymentPath]: payment.afterBalance });
        } catch (error) {
          const observed = plan.bonusPoolId
            ? this.system.bonusActionDice?.[plan.bonusPoolId]?.remaining
            : this.system.actionDice.value;
          if (observed === payment.afterBalance)
            try {
              await this.refundActionDicePayment(payment);
            } catch (rollback) {
              await this.markActionDiceSettlementReview(payment, rollback, reviewDetails);
              throw new AggregateError([error, rollback], loc`The interrupted boost payment needs GC review.`);
            }
          else if (observed !== balance) await this.markActionDiceSettlementReview(payment, error, reviewDetails);
          throw error;
        }
        const next = {
          ...check,
          ...result,
          lastBoostPayment: {
            id: paymentReceiptId,
            bonusPoolId: payment.bonusPoolId,
            die: payment.die,
            count: payment.count,
            surcharge: 0,
            totalCost: payment.count,
            allocations: [{ bonusPoolId: payment.bonusPoolId, count: payment.count, scope: "boost" }]
          },
          ...(plan.bonusPoolId
            ? {
                ...(plan.bonusPoolId === check.requiredBonusPoolId
                  ? { requiredBonusSpent: balance - plan.count === 0 }
                  : {}),
                bonusBoosts: [
                  ...(check.bonusBoosts ?? []),
                  { poolId: plan.bonusPoolId, label: plan.pool.label, die: plan.die, count: plan.count }
                ]
              }
            : {}),
          lastBoostDice: roll.dice.map(die => die.total),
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
          restoreWeapon = await this.syncRollErrorEffect(next, message.uuid ?? message.id);
          await message.update({ "flags.spycraft2": next, flavor: checkFlavor(next) });
        } catch (error) {
          if (message.flags?.spycraft2?.lastBoostPayment?.id !== paymentReceiptId) {
            try {
              await restoreWeapon?.();
            } catch (rollback) {
              await this.markActionDiceSettlementReview(payment, rollback, reviewDetails);
              throw new AggregateError([error, rollback], loc`The boosted effect needs GC review.`);
            }
            try {
              await this.refundActionDicePayment(payment);
            } catch (rollback) {
              await this.markActionDiceSettlementReview(payment, rollback, reviewDetails);
              throw new AggregateError([error, rollback], loc`The selected boost balance needs GC review.`);
            }
            throw error;
          }
        }

        try {
          await roll.toMessage({
            speaker: ChatMessage.getSpeaker({ actor: this }),
            flavor: loc`Spent ${plan.count} ${plan.bonusPoolId ? "bonus " : ""}action ${plan.count === 1 ? "die" : "dice"}${plan.bonusPoolId ? ` from ${foundry.utils.escapeHTML(plan.pool.label)}` : ""}; rolled ${plan.rolls} ${plan.rolls === 1 ? "die" : "dice"}. Added +${result.added} after modifiers${result.replaced ? loc` and Calculating` : ""}.`,
            // A record of the spend, not a step: the boosted card stays the one Alt+Enter presses.
            flags: { spycraft2: { boostReceipt: message.id } }
          });
        } catch (error) {
          ui.notifications.warn(
            loc`The boost was applied to the original result, but its supplementary chat message could not be posted. The dice remain spent; check the original result before retrying.`
          );
        }
        return result;
      };
      return queueResources([this], work, { messages: [message] }).then(async result => {
        if (result) await recheckBoostedAttack(message);
        return result;
      });
    }

    async boostWithGenerous(message, options = {}) {
      if (!this.isOwner || message.flags?.spycraft2?.actorUuid !== this.uuid) return null;
      if (message.blind && !game.user?.isGM) return refuse(loc`The GC resolves secret results.`);
      if (hiddenMissSettled(message.flags.spycraft2) && !game.user?.isGM) return refuse(hiddenMissBoostReason());
      if (errorDecisionPending(message.flags.spycraft2) && !game.user?.isGM)
        return refuse(loc`The GC must finish the opponents' error decision before this result can be boosted.`);
      const expected = rollEvidence(message.flags.spycraft2),
        expectedShaken = JSON.stringify(shakenRules(this.actionDiceFundingSystem)),
        expectedPaid = paidBoostSurcharge(this, message);
      if (getActionDieSettlementReview(this).needsReview)
        return refuse(loc`Resolve this teammate’s interrupted payment before Generous.`);
      let input = options;
      if (!Object.keys(input).length) {
        const donors = [...(game.actors ?? [])].filter(
            a => a.type === "agent" && a.uuid !== this.uuid && a.isOwner && a.system.coreClassIds?.includes("pointman")
          ),
          esc = foundry.utils.escapeHTML;
        const pools = donors
          .flatMap(a =>
            unrestrictedBonusPools(a.actionDiceFundingSystem, a.usagePeriods)
              .filter(p => p.available)
              .map(
                p =>
                  `<option value="${esc(a.uuid + "|" + p.id)}">${esc(a.name)} — ${esc(p.label)} (${p.available} d${p.die})</option>`
              )
          )
          .join("");
        input = await systemDialog.input({
          window: { title: loc`Generous: one teammate action die` },
          rejectClose: false,
          content: `<div class="spycraft2-roll-options">
        ${
          shakenRules(this.actionDiceFundingSystem).extraDice
            ? `<p>${loc`The receiving teammate must pay ${Math.max(0, shakenRules(this.actionDiceFundingSystem).extraDice - expectedPaid)} remaining Shaken surcharge dice. Only the Pointman's one die is rolled; the fee is once per check.`}</p>${this.actionDiceFundingControl()
                .replace('name="bonusPoolId"', 'name="surchargeBonusPoolId"')
                .replace(
                  `<label>${loc`Funding`}`,
                  `<label>${loc`Teammate surcharge funding`}`
                )}${shakenRules(this.actionDiceFundingSystem).extraDice > expectedPaid ? splitSurchargeFundingControl(this) : ""}`
            : ""
        }
        <label>${loc`Donor`} <select name="donorId">${donors.map(a => `<option value="${a.id}">${esc(a.name)}</option>`).join("")}</select></label>
        <label>${loc`Funding from the donor`} <select name="funding"><option value="">${loc`Ordinary action dice`}</option>${pools}</select></label>
        <label><input type="checkbox" name="teammate" /> ${loc`Donor is a teammate`}</label>
        <label><input type="checkbox" name="perceivedAtRoll" /> ${loc`The acting character could see or hear the donor when this roll was made`}</label>
        ${game.user?.isGM && errorDecisionPending(message.flags.spycraft2) ? `<label><input type="checkbox" name="errorDeclined" /> ${loc`Opponents declined error activation before this boost`}</label>` : ""}
        <label><input type="checkbox" name="calculating" /> ${loc`Use the donor’s Calculating if applicable`}</label>
        <p>${loc`Only one Generous die may benefit a roll. The donor uses their own die and modifiers. The GC can resolve donations from other players’ actors.`}</p></div>`
        });
        if (!input) return null;
      }
      const donor = input.donor ?? game.actors?.get(input.donorId);
      if (donor?.type !== "agent" || !donor.isOwner)
        return refuse(loc`Choose an owned donor or ask the GC to resolve the donation.`);
      let bonusPoolId = input.bonusPoolId ?? "";
      if (input.funding) {
        const [uuid, id, ...extra] = String(input.funding).split("|");
        if (uuid !== donor.uuid || !id || extra.length)
          return refuse(loc`Choose funding belonging to the selected donor.`);
        bonusPoolId = id;
      }
      const work = async () => {
        if (rollEvidence(message.flags.spycraft2) !== expected)
          return refuseStep(loc`This result changed while Generous was being prepared. Review the current result.`);
        assertDamageNotStarted(this, message);
        if (
          JSON.stringify(shakenRules(this.actionDiceFundingSystem)) !== expectedShaken ||
          paidBoostSurcharge(this, message) !== expectedPaid
        )
          throw new Error(loc`The teammate’s condition or previously paid surcharge changed. Confirm Generous again.`);
        let surcharge;
        try {
          surcharge = generousSurchargeQuote(this, message, {
            ...surchargeFundingInput(input),
            surchargeBonusPoolId: input.surchargeBonusPoolId ?? ""
          });
        } catch (error) {
          return refuseStep(error.message);
        }
        let recipientPayment = null,
          donorCallbackStarted = false;
        const check = message.flags.spycraft2,
          funding = actionDiceFundingContext(donor.actionDiceFundingSystem, {
            bonusPoolId,
            periods: donor.usagePeriods
          });
        if (funding.blocked) return refuseStep(funding.reason);
        const plan = generousBoostPlan(funding.system, check, { ...input, sameActor: donor.uuid === this.uuid });
        if (plan.blocked) return refuseStep(plan.reason);
        const donate = async () => {
          const donated = await donor.payActionDiceLocked(
            1,
            async payment => {
              donorCallbackStarted = true;
              const roll = await new Roll(plan.formula).evaluate();
              if (
                JSON.stringify(shakenRules(this.actionDiceFundingSystem)) !== expectedShaken ||
                surcharge.payments.some(
                  p =>
                    p.bonusPoolId &&
                    actionDicePoolFingerprint(this.system.bonusActionDice?.[p.bonusPoolId]) !== p.poolFingerprint
                )
              )
                throw new Error(
                  loc`The receiving teammate’s condition or surcharge source changed during the donor roll.`
                );
              if (rollEvidence(message.flags.spycraft2) !== expected)
                throw new Error(loc`The target result changed during the donor roll. Review it before retrying.`);
              let currentFunding = {
                ...donor.actionDiceFundingSystem,
                actionDice: { ...donor.system.actionDice, value: 1 }
              };
              if (bonusPoolId) {
                const pool = donor.system.bonusActionDice?.[bonusPoolId];
                if (actionDicePoolFingerprint(pool) !== payment.poolFingerprint)
                  throw new Error(loc`The donor bonus grant changed during its roll.`);
                const fresh = actionDiceFundingContext(
                  {
                    ...donor.actionDiceFundingSystem,
                    bonusActionDice: {
                      ...donor.system.bonusActionDice,
                      [bonusPoolId]: { ...pool, remaining: pool.remaining + 1 }
                    }
                  },
                  { bonusPoolId, periods: donor.usagePeriods }
                );
                if (fresh.blocked) throw new Error(fresh.reason);
                currentFunding = fresh.system;
              }
              const stillValid = generousBoostPlan(currentFunding, message.flags.spycraft2, {
                ...input,
                sameActor: donor.uuid === this.uuid
              });
              if (
                stillValid.blocked ||
                stillValid.die !== plan.die ||
                stillValid.explodeAt !== plan.explodeAt ||
                stillValid.bonusEach !== plan.bonusEach
              )
                throw new Error(stillValid.reason ?? loc`The donor benefit changed during its roll.`);
              const dice = roll.dice.map(d => d.total),
                result = actionDieBoostResult(check, plan, dice),
                paymentReceiptId =
                  globalThis.foundry?.utils?.randomID?.() ??
                  "generous-" + (donor._generousReceiptSequence = (donor._generousReceiptSequence ?? 0) + 1);
              const next = {
                ...check,
                ...result,
                successConfirmed: null,
                errorConfirmed: false,
                threatConfirmed: false,
                triumphed: false,
                flawlessSearch: null,
                automaticSkillSuccess: null,
                errorActivationDeclined: !!check.errorActivationDeclined || !!input.errorDeclined,
                generousBoost: {
                  donorUuid: donor.uuid,
                  die: plan.die,
                  bonusEach: plan.bonusEach,
                  dice,
                  added: result.added,
                  replaced: result.replaced,
                  paymentReceiptId,
                  funding: { bonusPoolId: payment.bonusPoolId, count: 1 },
                  recipientSurcharge: {
                    paymentId: recipientPayment?.id ?? null,
                    count: surcharge.surcharge,
                    allocations: surcharge.allocations
                  }
                }
              };
              let restoreWeapon;
              try {
                restoreWeapon = await this.syncRollErrorEffect(next, message.uuid ?? message.id);
                await message.update({ "flags.spycraft2": next, flavor: checkFlavor(next) });
              } catch (error) {
                if (message.flags?.spycraft2?.generousBoost?.paymentReceiptId === paymentReceiptId) return result;
                try {
                  await restoreWeapon?.();
                } catch (rollback) {
                  const failure = new AggregateError([error, rollback], loc`The donated boost needs GC review.`);
                  failure.actionDiceSettlementReview = {
                    purpose: "Generous",
                    targetActorUuid: this.uuid,
                    messageUuid: message.uuid ?? message.id
                  };
                  throw failure;
                }
                throw error;
              }
              return result;
            },
            { bonusPoolId }
          );
          if (!donorCallbackStarted) throw new Error(loc`The donor payment changed before Generous.`);
          return donated;
        };
        if (!surcharge.surcharge) return donate();
        return this.payMultipartActionDiceLocked(
          surcharge.allocations,
          async payment => {
            recipientPayment = payment;
            try {
              return await donate();
            } catch (error) {
              if (getActionDieSettlementReview(donor).needsReview)
                error.actionDiceSettlementReview = {
                  ...error.actionDiceSettlementReview,
                  purpose: loc`Generous donor and recipient`,
                  donorActorUuid: donor.uuid,
                  messageUuid: message.uuid ?? message.id
                };
              throw error;
            }
          },
          {
            message,
            purpose: "Generous receiver surcharge",
            details: {
              benefit: "checkBoost",
              boostCount: 0,
              surcharge: surcharge.surcharge,
              generousDonorUuid: donor.uuid,
              conditionGrade: surcharge.grade,
              evidenceBefore: expected
            }
          }
        );
      };
      return queueResources([this, donor], work, { messages: [message] }).then(async result => {
        if (result) await recheckBoostedAttack(message);
        return result;
      });
    }

    /** Apply only weapon effects belonging to this roll; unrelated damage is preserved. */
    async syncRollErrorEffect(check, messageId) {
      if (check.checkKind !== "attack") return null;
      const preset = check.criticalFailure ? (check.criticalActivation?.preset ?? "") : "",
        state = preset.startsWith("miss.") ? preset.split(".").at(-1) : "",
        activated = !!weaponErrorState({ errorState: state }),
        weapon = check.weaponUuid ? globalThis.fromUuidSync?.(check.weaponUuid) : null;
      if (!weapon && !activated && !check.improvised) return null;
      if (!weapon || weapon.type !== "weapon" || weapon.parent?.uuid !== this.uuid || weapon.uuid !== check.weaponUuid)
        throw new Error(
          loc`The original weapon is no longer on this character. Restore it before changing this attack.`
        );
      const currentError = () => ({
          state: weapon.system.errorState ?? "",
          source: weapon.system.errorStateByRoll ?? ""
        }),
        previousError = currentError();
      if (activated && previousError.state && previousError.source !== messageId)
        throw new Error(
          loc`This weapon already needs recovery from another attack. Resolve that before changing its state.`
        );
      const nextError = activated
        ? { state, source: messageId }
        : previousError.source === messageId
          ? { state: "", source: "" }
          : previousError;
      // A rejected response may follow a committed write. Accept only the complete expected state.
      const write = async (patch, matches) => {
        try {
          await weapon.update(patch);
        } catch (error) {
          if (!matches()) throw error;
        }
      };
      const changedError = !same(previousError, nextError);
      if (changedError)
        await write({ "system.errorState": nextError.state, "system.errorStateByRoll": nextError.source }, () =>
          same(currentError(), nextError)
        );
      const restoreError = async () => {
        if (!changedError) return true;
        if (
          !same(currentError(), nextError) ||
          globalThis.fromUuidSync?.(check.weaponUuid) !== weapon ||
          weapon.parent?.uuid !== this.uuid
        )
          return false;
        await write({ "system.errorState": previousError.state, "system.errorStateByRoll": previousError.source }, () =>
          same(currentError(), previousError)
        );
        return true;
      };
      const previousAim = structuredClone(this.flags?.spycraft2?.aim),
        loseAim = changedError && ["dud", "jam"].includes(state) && !!previousAim;
      const restoreState = async () => {
        const restored = await restoreError();
        // Do not resurrect an old Aim over a new declaration or a newer weapon error.
        if (restored && loseAim && this.flags?.spycraft2?.aim == null)
          await this.update(this.actorRecordRestorePatch("flags.spycraft2.aim", previousAim));
      };
      if (loseAim) {
        try {
          await this.update({ "flags.spycraft2.aim": null });
        } catch (error) {
          if (this.flags?.spycraft2?.aim != null) {
            await restoreState();
            throw error;
          }
        }
      }
      if (!check.improvised) return changedError || loseAim ? restoreState : null;
      const currentDestroyed = () => ({
          destroyed: !!weapon.system.destroyed,
          destroyedByRoll: weapon.system.destroyedByRoll ?? ""
        }),
        before = currentDestroyed(),
        tracks = before.destroyedByRoll === messageId,
        shouldDestroy = !!check.errorConfirmed && !check.criticalFailure,
        after =
          shouldDestroy && (!before.destroyed || tracks)
            ? { destroyed: true, destroyedByRoll: messageId }
            : !shouldDestroy && tracks
              ? { destroyed: false, destroyedByRoll: "" }
              : before;
      if (same(before, after)) return changedError || loseAim ? restoreState : null;
      try {
        await write({ "system.destroyed": after.destroyed, "system.destroyedByRoll": after.destroyedByRoll }, () =>
          same(currentDestroyed(), after)
        );
      } catch (error) {
        await restoreState();
        throw error;
      }
      return async () => {
        await restoreState();
        if (
          same(currentDestroyed(), after) &&
          globalThis.fromUuidSync?.(check.weaponUuid) === weapon &&
          weapon.parent?.uuid === this.uuid
        )
          await write({ "system.destroyed": before.destroyed, "system.destroyedByRoll": before.destroyedByRoll }, () =>
            same(currentDestroyed(), before)
          );
      };
    }

    async useCunningPlan(message, options = {}) {
      if (!this.isOwner || message.flags?.spycraft2?.actorUuid !== this.uuid) return null;
      if (message.blind && !game.user?.isGM) return refuse(loc`The GC resolves secret results.`);
      const expected = rollEvidence(message.flags.spycraft2);
      try {
        cunningPlanCheck(this.system, message.flags.spycraft2);
      } catch (e) {
        return refuse(e.message);
      }
      if (!options.freeActionConfirmed) {
        const input = await systemDialog.input({
          window: { title: loc`Cunning Plan` },
          rejectClose: false,
          content: `<p>${loc`Reduce this check’s error range by your Intelligence modifier (minimum zero). Its rolled result is retained; a negative result still operates like an error.`}</p><label><input data-sc2-required type="checkbox" name="freeActionConfirmed" /> ${loc`I spend the required free action before this check is resolved or a critical is activated`}</label>`
        });
        if (!input?.freeActionConfirmed) return null;
      }
      return this.useLimitedAbility(
        "cunningPlan",
        async () => {
          const check = message.flags.spycraft2;
          if (rollEvidence(check) !== expected)
            throw new Error(loc`This roll changed before Cunning Plan. Review its current result.`);
          const next = cunningPlanCheck(this.system, check);
          if (typeof check.successConfirmed === "boolean")
            Object.assign(next, adjudicateCheck(next, check.successConfirmed));
          let restoreWeapon;
          try {
            restoreWeapon = await this.syncRollErrorEffect(next, message.uuid ?? message.id);
            await message.update({ "flags.spycraft2": next, flavor: checkFlavor(next) });
          } catch (error) {
            await restoreWeapon?.();
            throw error;
          }
          return next;
        },
        { workflow: "cunningPlan", messages: [message] }
      );
    }

    async confirmCheckOutcome(message, options = {}) {
      if (!this.isOwner || message.flags?.spycraft2?.actorUuid !== this.uuid) return null;
      const defenseReview = message.flags.spycraft2.npcDefensePending;
      if (
        defenseReview &&
        (!game.user?.isGM || defenseReview.state !== "finalizing" || options.npcDefenseReviewId !== defenseReview.id)
      )
        return refuse(loc`The GC must finish the NPC Defense decision before confirming this attack.`);
      if (message.blind && !game.user?.isGM) return refuse(loc`The GC resolves secret results.`);
      const expected = rollEvidence(message.flags.spycraft2);
      let succeeded = options.succeeded,
        difficultyClass = options.difficultyClass;
      if (typeof succeeded !== "boolean") {
        // A damage save offers only the outcome supported by its recorded DC and final result.
        const save = message.flags.spycraft2.damageSave,
          total = Number(message.flags.spycraft2.effectiveTotal);
        const savePreset =
          save && Number.isFinite(Number(save.dc)) && Number.isFinite(total)
            ? total >= Number(save.dc)
              ? "success"
              : "failure"
            : "";
        const input = await systemDialog.input({
          window: { title: message.flags.spycraft2.damageSave ? loc`Confirm save` : loc`Confirm the check's outcome` },
          rejectClose: false,
          content: `${message.flags.spycraft2.damageSave ? `<p>${loc`Recorded damage-event save DC ${Number(message.flags.spycraft2.damageSave.dc)}; final result ${Number(message.flags.spycraft2.effectiveTotal)}.`}</p>` : ""}<label>${loc`GC-confirmed result`} <select name="outcome" required><option value="">${loc`Choose…`}</option>${savePreset !== "failure" ? `<option value="success"${savePreset === "success" ? " selected" : ""}>${loc`Succeeded`}</option>` : ""}${savePreset !== "success" ? `<option value="failure"${savePreset === "failure" ? " selected" : ""}>${loc`Failed`}</option>` : ""}</select></label>${automaticSkillSuccessSources(this.system, message.flags.spycraft2).length > 0 ? `<label>${loc`GC-confirmed DC / final opposing result (required for a class automatic-success fallback)`} <input type="number" name="difficultyClass" step="1" /></label>` : ""}<p>${loc`A natural range is not an automatic success or failure. Negative skill, Knowledge and attack results operate like errors (pp.96–97,330).`}</p>`
        });
        if (!input) return null;
        if (!["success", "failure"].includes(input.outcome)) {
          ui.notifications.warn(loc`Choose the GC-confirmed outcome.`);
          return null;
        }
        succeeded = input.outcome === "success";
        difficultyClass = input.difficultyClass;
      }
      const work = async () => {
        const check = message.flags?.spycraft2;
        if (!Number.isFinite(check?.rawTotal)) return refuseStep(loc`Choose a recorded check result.`);
        const coverContact =
          game.user?.isGM &&
          options.coverReviewId === check.coverAwaiting?.id &&
          !!check.coverAwaiting &&
          succeeded === true;
        if (check.checkKind === "attack" && succeeded !== check.successConfirmed)
          assertDamageNotStarted(this, message, {
            allowCover: game.user?.isGM && options.coverReviewId === check.coverAwaiting?.id
          });
        if (check.declaredSkillDC) {
          const declared = declaredDCOutcome(check);
          if (succeeded !== declared.succeeded || (difficultyClass !== undefined && difficultyClass !== declared.dc))
            return refuseStep(loc`The outcome must match the check's recorded declared DC.`);
          difficultyClass = declared.dc;
        }
        if (!coverContact && check.gcPostHitDefense && succeeded !== check.attackResolution?.hit)
          return refuseStep(loc`The outcome must match the finalized GC Defense decision.`);
        if (
          !coverContact &&
          check.npcDefenseReroll &&
          (!check.attackResolution || succeeded !== check.attackResolution.hit)
        )
          return refuseStep(
            loc`Resolve this replacement against its recorded NPC Defense before confirming its outcome.`
          );
        if (
          check.npcDefensePending &&
          (!game.user?.isGM ||
            check.npcDefensePending.state !== "finalizing" ||
            options.npcDefenseReviewId !== check.npcDefensePending.id)
        )
          return refuseStep(loc`The NPC Defense decision changed before settlement.`);
        if (check.resolved || check.superseded)
          return refuseStep(loc`This check has already been resolved or replaced.`);
        if (rollEvidence(check) !== expected)
          return refuseStep(loc`This roll changed while its outcome was being confirmed. Review the current result.`);
        if (check.takedown && succeeded !== check.effectiveTotal >= check.takedown.dc)
          return refuseStep(loc`The confirmed takedown outcome must match its final result and fixed Fortitude DC.`);
        validateDamageSaveRoll(this, check.damageSave, check.checkKind, check.checkId);
        if (
          check.analysisTask?.stage === "pressure" &&
          succeeded !== check.effectiveTotal >= check.analysisTask.challengeDC
        )
          return refuseStep(loc`The pressure outcome must match its final result and recorded Challenge DC.`);
        if (check.damageSave && succeeded !== check.effectiveTotal >= check.damageSave.dc)
          return refuseStep(loc`The confirmed outcome must match this damage save’s final result and recorded DC.`);
        if (options.campaignDC) {
          const planned = campaignSkillDCPlan(check, { baseDC: options.campaignDC.baseDC, confirmed: true });
          if (
            JSON.stringify(planned) !== JSON.stringify(options.campaignDC) ||
            planned.succeeded !== succeeded ||
            planned.dc !== difficultyClass
          )
            return refuseStep(loc`The campaign DC or result changed before resolution. Review the current check.`);
        }
        let next = {
          ...check,
          ...adjudicateCheck(check, succeeded),
          flawlessSearch: null,
          automaticSkillSuccess: null
        };
        if (options.campaignDC) next.campaignDC = options.campaignDC;
        const automatic = automaticSkillSuccessPlan(this.system, next, { difficultyClass });
        if (automatic)
          next = {
            ...next,
            ...adjudicateCheck(check, true),
            automaticSkillSuccess: automatic,
            flawlessSearch: automatic.id === "flawlessSearch" ? automatic : null
          };
        let restoreWeapon;
        try {
          restoreWeapon = await this.syncRollErrorEffect(next, message.uuid ?? message.id);
          await message.update({ "flags.spycraft2": next, flavor: checkFlavor(next) });
        } catch (error) {
          await restoreWeapon?.();
          throw error;
        }
        if (
          next.successConfirmed === true &&
          next.checkKind === "skill" &&
          next.skillKey === "notice" &&
          next.checkId === "awareness" &&
          next.sleepSnapshot?.state === "sleeping"
        ) {
          // Outcome commits first. Waking is a historical event; never undo it when a later receipt write fails.
          try {
            const wake = await this.settleSleepWake(next.sleepSnapshot, {
              cause: "awareness",
              confirmed: true,
              check: next
            });
            next = { ...next, sleepWake: wake };
            await message.update({ "flags.spycraft2.sleepWake": wake });
          } catch (error) {
            ui.notifications.warn(loc`Awareness outcome recorded; waking needs review or retry: ${error.message}`);
          }
        }
        return next;
      };
      return queueResources([this], work, { messages: [message] });
    }

    /** Whether this card's threat is a Bloodbath critical hit still waiting to be activated or declined. */
    bloodbathPending(check) {
      return bloodbathPending(this.system, check, currentCampaignRules().effects);
    }

    /**
     * Bloodbath (p.406): the attacker spends 1 action die so the threat does not become a critical hit. An agent
     * pays from their own dice, a special NPC from the GC's.
     */
    async declineCritical(message) {
      const check = message?.flags?.spycraft2;
      if (!this.isOwner || check?.actorUuid !== this.uuid) return null;
      const effects = currentCampaignRules().effects;
      if (!bloodbathPending(this.system, check, effects))
        return refuse(loc`There is no Bloodbath critical hit to decline on this card.`);
      assertDamageNotStarted(this, message, { allowCover: true });
      const useGC = this.type === "npc";
      if (useGC && !game.user?.isGM) return refuse(loc`The GC declines an NPC's critical hit.`);
      const record = async () => {
        const fresh = message.flags.spycraft2;
        if (!bloodbathPending(this.system, fresh, effects))
          throw new Error(loc`This result changed before the critical hit was declined.`);
        const next = { ...fresh, criticalDeclined: { cost: 1, payer: useGC ? "gc" : this.uuid } };
        await message.update({ "flags.spycraft2.criticalDeclined": next.criticalDeclined, flavor: checkFlavor(next) });
        return next;
      };
      // The Undo note returns the die and clears the mark, so a mistaken press costs nothing.
      const flavor = message.flavor;
      return undoHook.run(
        useGC ? [] : [this],
        loc`Bloodbath: ${characterName(this)} declined the critical hit`,
        () =>
          useGC
            ? spendGCDice(1, record, { purpose: loc`Bloodbath: critical hit declined`, messageUuid: message.uuid })
            : this.spendActionDice(1, record),
        result =>
          result
            ? {
                gcDice: useGC ? 1 : 0,
                cardMarks: [{ messageId: message.id, key: "criticalDeclined", flavor, whileOpen: true }]
              }
            : {}
      );
    }

    /** The GC can resolve an owned opponent's payment; cross-client authority remains a separate workflow. */
    async activateCritical(message, options = {}) {
      if (!game.user?.isGM) return refuse(loc`Ask the GC to review and activate this critical from its card.`);
      assertDamageNotStarted(this, message, { allowCover: true });
      if (message.flags?.spycraft2?.npcDefensePending)
        return refuse(loc`Finish the NPC Defense decision before critical activation.`);
      if (!this.isOwner || message.flags?.spycraft2?.actorUuid !== this.uuid) return null;
      if (message.blind && !game.user?.isGM) return refuse(loc`The GC resolves secret results.`);
      const expected = rollEvidence(message.flags.spycraft2);
      const { preferredPayerUuid, ...activationOptions } = options;
      let input = activationOptions;
      let paymentReviewed = false;
      if (!Object.keys(input).length) {
        // Payers and pools come from the agents in this fight or on this scene; every owned agent only when none are.
        const owned = [...(game.actors ?? [])].filter(a => a.type === "agent" && a.uuid !== this.uuid && a.isOwner),
          present = owned.filter(
            a =>
              game.combat?.combatants?.some(c => c.actor?.uuid === a.uuid) ||
              globalThis.canvas?.scene?.tokens?.some(t => t.actorId === a.id)
          );
        const check = message.flags.spycraft2,
          others = present.length ? present : owned,
          esc = foundry.utils.escapeHTML;
        // Only an opponent pays for a failure: a character on the same side as the acting one (by token disposition)
        // is left off the payer list. One whose side is unknown stays, so agents set against each other still can.
        // A side is known only from a token on the scene that is friendly or hostile: neutral tokens and characters
        // off the scene could be on either.
        const side = a => {
          const disposition = (
            a.token ??
            a.getActiveTokens?.()?.[0]?.document ??
            globalThis.canvas?.scene?.tokens?.find?.(t => t.actorId === a.id)
          )?.disposition;
          return disposition === 1 || disposition === -1 ? disposition : undefined;
        };
        const ownSide = side(this),
          payers = others.filter(a => ownSide === undefined || side(a) === undefined || side(a) !== ownSide);
        // A critical hit bought before damage is the usual case; tick it while no damage card answers this attack.
        const damageRolled = [...(game.messages ?? [])].some(
          m => m.flags?.spycraft2?.checkKind === "damage" && m.flags.spycraft2.sourceAttack?.uuid === message.uuid
        );
        // Only an error is on offer: its payer is an opponent, so the acting character's own wallet is not listed.
        const fundingActors = check.errorConfirmed && !check.threatConfirmed ? payers : [this, ...others],
          poolOptions = fundingActors
            .flatMap(a =>
              unrestrictedBonusPools(a.actionDiceFundingSystem, a.usagePeriods)
                .filter(p => p.available)
                .map(
                  p =>
                    `<option value="${esc(a.uuid + "|" + p.id)}">${esc(a.name)} — ${esc(p.label)} (${p.available} d${p.die})</option>`
                )
            )
            .join("");
        const threatPoolOptions = fundingActors
          .flatMap(a =>
            availableThreatBonusPools(a.actionDiceFundingSystem, message, a.usagePeriods).map(
              p =>
                `<option value="${esc(a.uuid + "|" + p.id)}">${esc(a.name)} — ${esc(p.label)} (${p.available} d${p.die})</option>`
            )
          )
          .join("");
        const errorOnly = check.errorConfirmed && !check.threatConfirmed,
          // The GC's dice pay for an error as an agent's opponent; an NPC's own error is paid by its opponents, the agents.
          gcCanPay = game.user?.isGM && this.type !== "npc",
          defaultGC = errorOnly && gcCanPay;
        // The choices are checked inside the dialog, so a refusal names what to change and nothing is lost.
        let criticalForm = null;
        const splitFrom = values =>
          fundingActors
            .flatMap(a => [
              { actorUuid: a.uuid, bonusPoolId: "", count: Number(values["criticalFund_" + a.id] ?? 0) },
              ...availableThreatBonusPools(a.actionDiceFundingSystem, message, a.usagePeriods)
                .filter(p => p.available)
                .map(p => ({
                  actorUuid: a.uuid,
                  bonusPoolId: p.id,
                  count: Number(values["criticalPool_" + a.id + "_" + p.id] ?? 0)
                }))
            ])
            .filter(p => p.count);
        input = await systemDialog.input({
          window: { title: loc`Activate a confirmed critical result` },
          ok: { label: loc`Pay and activate` },
          rejectClose: false,
          validate: values => {
            // Number fields read as numbers, as the dialog will return them.
            const typed = Object.fromEntries(
              Object.entries(values).map(([key, value]) => [
                key,
                criticalForm?.elements?.[key]?.type === "number" && value !== "" ? Number(value) : value
              ])
            );
            let applied;
            try {
              applied = applyCriticalChoice(message.flags.spycraft2, { ...typed, splitFunding: splitFrom(typed) });
            } catch (error) {
              return { reason: error.message, field: "preset" };
            }
            // The same payer and plan checks the activation makes, so a refusal keeps the dialog and its choices.
            const npcHit = applied.kind === "success" && this.type === "npc",
              gcPays = (applied.kind === "failure" || npcHit) && applied.payerId === "gc";
            if (gcPays && !game.user?.isGM)
              return { reason: loc`Only the GC can spend GC action dice.`, field: "payerId" };
            if (gcPays && applied.kind === "failure" && this.type === "npc")
              return {
                reason: loc`An NPC's error is paid by one of its opponents: choose the agent who pays.`,
                field: "payerId"
              };
            const chosen = gcPays ? null : applied.kind === "failure" ? game.actors?.get(applied.payerId) : this;
            if (applied.kind === "failure" && !gcPays && !chosen)
              return { reason: loc`Choose the opponent who pays.`, field: "payerId" };
            const plan = criticalPlan(this.system, message.flags.spycraft2, {
              ...applied,
              baseCost: Number(applied.baseCost ?? 1),
              samePayer: (npcHit && gcPays) || (!gcPays && chosen?.uuid === this.uuid),
              available: Number.MAX_SAFE_INTEGER,
              campaignEffects: currentCampaignRules().effects
            });
            if (!plan.blocked) {
              // Paid from one wallet with no Jinx, the balance is known here: a cost it cannot meet is said before the
              // dialog closes. Bonus pools, split funding and Jinx are settled by the payment itself.
              const simple =
                (applied.kind === "success" || gcPays || !!chosen) &&
                !applied.funding &&
                !applied.jinx &&
                !applied.splitFunding?.length;
              let balance = null;
              try {
                balance = gcPays ? gcDiceStatus().value : chosen ? Number(chosen.system?.actionDice?.value ?? 0) : null;
              } catch {
                balance = null;
              }
              if (simple && Number.isFinite(balance) && plan.cost > balance)
                return {
                  reason: loc`This effect costs ${plan.cost} ${countNoun(plan.cost, loc`action die`, loc`action dice`)} and the payer has ${balance}. Choose a cheaper effect, another payer or other funding.`,
                  field: applied.preset ? "preset" : "baseCost"
                };
              return "";
            }
            const field =
              applied.kind === "failure" && !applied.opponent
                ? "opponent"
                : applied.kind === "failure" && !applied.lineOfSight
                  ? "lineOfSight"
                  : !applied.effectConfirmed
                    ? "effectConfirmed"
                    : !String(applied.effect ?? "").trim()
                      ? "effect"
                      : applied.kind === "success" && check.checkKind === "attack" && !applied.beforeDamage
                        ? "beforeDamage"
                        : null;
            return field ? { reason: plan.reason, field } : plan.reason;
          },
          render: (event, dialog) => {
            criticalForm = (dialog?.element ?? event?.target)?.querySelector?.("form") ?? null;
            // When the GC picks a ready-made effect, its set cost goes with the GC's agreement. A player's box is the
            // player's own word that the GC agreed, so it is never ticked for them.
            const form = dialog?.element ?? event?.target;
            const preset = form?.querySelector?.('[name="preset"]'),
              agreed = form?.querySelector?.('[name="effectConfirmed"]');
            if (game.user?.isGM)
              preset?.addEventListener("change", () => {
                if (agreed && preset.value) agreed.checked = true;
              });
            // The base cost shown is the chosen effect's own, so the cost the dialog checks is the one on screen.
            const cost = form?.querySelector?.('[name="baseCost"]');
            const typed = { value: cost?.value ?? "" };
            const showCost = () => {
              const set = preset?.selectedOptions?.[0]?.dataset?.cost;
              if (!cost) return;
              // A custom effect gets back the cost typed for it (or the starting one), not the last preset's.
              if (set) {
                if (!cost.readOnly) typed.value = cost.value;
                cost.value = set;
              } else if (cost.readOnly) cost.value = typed.value;
              cost.readOnly = !!set;
            };
            preset?.addEventListener("change", showCost);
            showCost();
            const price = form?.querySelector?.(".sc2-critical-price");
            const showPrice = () => {
              if (!price || !criticalForm) return;
              try {
                const values = formValues(criticalForm);
                const applied = applyCriticalChoice(check, {
                  ...values,
                  baseCost: Number(values.baseCost),
                  effect: values.effect || loc`Chosen effect`,
                  effectConfirmed: true,
                  beforeDamage: true
                });
                const gcPays = applied.payerId === "gc";
                const chosen = gcPays ? null : applied.kind === "failure" ? game.actors?.get(applied.payerId) : this;
                let plan = criticalPlan(this.system, check, {
                  ...applied,
                  samePayer: gcPays ? this.type === "npc" : chosen?.uuid === this.uuid,
                  available: Number.MAX_SAFE_INTEGER,
                  campaignEffects: currentCampaignRules().effects
                });
                if (!plan.blocked)
                  plan = jinxCostPlan(gcPays ? {} : { ...chosen?.system, usagePeriods: chosen?.usagePeriods }, plan, {
                    jinx: values.jinx === true,
                    payerUuid: gcPays ? "GC" : chosen?.uuid,
                    actingActorUuid: this.uuid
                  });
                const quote =
                  !plan.blocked && chosen
                    ? shakenActionDieCost(chosen.actionDiceFundingSystem, { baseCost: plan.cost })
                    : plan;
                price.textContent = plan.blocked
                  ? plan.reason
                  : quote.blocked
                    ? quote.reason
                    : (quote.cost ?? plan.cost) === 1
                      ? loc`Final cost: 1 action die${plan.sources.length ? ` (${plan.sources.join(", ")})` : ""}.`
                      : loc`Final cost: ${quote.cost ?? plan.cost} ${countNoun(quote.cost ?? plan.cost, loc`action die`, loc`action dice`)}${plan.sources.length ? ` (${plan.sources.join(", ")})` : ""}.`;
                if (!plan.blocked && !quote.blocked && chosen) {
                  const cost = quote.cost ?? plan.cost;
                  price.textContent += " " + loc`${chosen.name} pays.`;
                  if (
                    !values.funding &&
                    !splitFrom(values).length &&
                    cost > 0 &&
                    cost === chosen.system.actionDice?.value
                  )
                    price.textContent += " " + loc`This leaves no ordinary action dice.`;
                }
              } catch (error) {
                price.textContent = error.message;
              }
            };
            form?.addEventListener("input", showPrice);
            form?.addEventListener("change", showPrice);
            showPrice();
            // Choosing who pays is the declaration that they may: both conditions start ticked and can be unticked.
            const payer = form?.querySelector?.('[name="payerId"]');
            payer?.addEventListener("change", () => {
              if (!payer.value) return;
              for (const name of ["opponent", "lineOfSight"]) {
                const box = form.querySelector(`[name="${name}"]`);
                if (box) box.checked = true;
              }
            });
          },
          content: `<div class="spycraft2-roll-options">
        <p class="hint">${
          defaultGC
            ? loc`GC action dice left: ${gcDiceStatus().value}. Choose the effect; who pays and from where are under the headings below.`
            : errorOnly
              ? loc`An opponent pays for this failure. Choose the effect; who pays and from where are under the headings below.`
              : loc`${characterName(this)}'s action dice left: ${this.system.actionDice?.value ?? 0}. Choose the effect; who pays and from where are under the headings below.`
        }</p>
        <label>${loc`Result`} <select name="kind">${check.threatConfirmed ? `<option value="success">${check.checkKind === "attack" ? loc`Critical hit (${esc(characterName(this))} pays)` : loc`Critical success (${esc(characterName(this))} pays)`}</option>` : ""}${check.errorConfirmed ? `<option value="failure"${errorOnly ? " selected" : ""}>${check.checkKind === "attack" ? loc`Critical miss (an opponent pays)` : loc`Critical failure (an opponent pays)`}</option>` : ""}</select></label>
        ${message.flags.spycraft2.checkKind === "attack" && typeof message.flags.spycraft2.attackContext?.vehicleMounted !== "boolean" && (this.system.classOptionSelections ?? []).some(e => e.classId === "wheelman" && e.name === "Most Lethal") ? `<label><input type="checkbox" name="vehicleMountedConfirmed" /> ${loc`Unrecorded attack platform: confirm this weapon was vehicle-mounted when the attack was rolled (Most Lethal)`}</label>` : ""}
        ${cleaveLegacyTargetEligible(this.system, check) ? `<label><input type="checkbox" name="legacyStandardTargetConfirmed" /> ${loc`Unrecorded original target: the GC confirms this melee attack was against a standard character (Cleave Supremacy)`}</label>` : ""}
        ${criticalPresetContent(check)}
        <label>${loc`Or describe the effect`} <textarea name="effect"></textarea></label>
        <label>${loc`Base action-die cost from the applicable effect`} <input type="number" name="baseCost" min="1" value="1" /></label>
        <p class="sc2-critical-price" role="status" aria-live="polite"></p>
          ${check.checkKind === "attack" && check.threatConfirmed ? `<label><input type="checkbox" name="criticalInjuryConfirmed" data-sc2-choice /> ${loc`The custom effect inflicts a critical injury`}</label><p class="hint">${loc`Ready-made injury effects apply campaign costs automatically; use this box for a custom injury effect.`}</p>` : ""}
        <label><input data-sc2-agreed type="checkbox" name="effectConfirmed"${criticalOnlyPreset(check) ? " checked" : ""} /> ${game.user?.isGM ? loc`The GC confirms this effect is possible and its base cost is correct before the automatic modifiers below` : loc`The GC has agreed this effect is possible and its base cost is correct before the automatic modifiers below`}</label>
        ${message.flags.spycraft2.checkKind === "attack" && check.threatConfirmed ? `<label><input type="checkbox" name="beforeDamage"${damageRolled ? "" : " checked"} /> ${loc`Critical hit: damage has not been rolled`}</label>` : ""}
        ${
          check.errorConfirmed
            ? `<details${errorOnly ? " open" : ""}><summary>${check.checkKind === "attack" ? loc`Who pays for a critical miss` : loc`Who pays for a critical failure`}</summary>
        <label>${loc`Opponent paying for a failure`} <select name="payerId"><option value="">${loc`Choose opponent…`}</option>${game.user?.isGM && !(errorOnly && this.type === "npc") ? `<option value="gc"${defaultGC ? " selected" : ""}>${loc`GC action dice`}</option>` : ""}${payers.map(a => `<option value="${a.id}"${a.uuid === preferredPayerUuid ? " selected" : ""}>${esc(a.name)}</option>`).join("")}</select></label>
        <label><input type="checkbox" name="opponent"${errorOnly ? " checked" : ""} /> ${loc`Failure payer is an opponent`}</label>
        <label><input type="checkbox" name="lineOfSight"${errorOnly ? " checked" : ""} /> ${loc`Failure payer has line of sight to the acting character`}</label>
        <label><input type="checkbox" name="jinx" /> ${loc`Use the paying opponent’s earned Jinx (−1 cost, minimum 0; one Chance-based session use)`}</label>
        </details>`
            : ""
        }
        <details><summary>${loc`Pay from bonus dice or several wallets`}</summary>
        <label>${loc`Funding from the paying character`} <select name="funding"><option value="">${loc`Ordinary action dice / GC action dice`}</option>${threatPoolOptions}</select></label>
        <label>${loc`Shaken surcharge funding`} <select name="feeFunding"><option value="same">${loc`Base source if unrestricted, otherwise ordinary dice`}</option><option value="">${loc`Paying character's ordinary dice`}</option>${poolOptions}</select></label>
        <p>${loc`If any contribution is entered, these fields replace both source selectors. Total the final cost after automatic reductions and the payer's Shaken surcharge; only the selected payer may contribute.`}</p>${fundingActors
          .map(
            a =>
              `<label>${loc`${esc(a.name)}: ordinary dice (${a.system.actionDice?.value ?? 0})`} <input name="criticalFund_${a.id}" type="number" min="0" value="0" /></label>${availableThreatBonusPools(
                a.actionDiceFundingSystem,
                message,
                a.usagePeriods
              )
                .filter(p => p.available)
                .map(
                  p =>
                    `<label>${esc(a.name)}: ${esc(p.label)} (${p.available} d${p.die}) <input name="criticalPool_${a.id}_${p.id}" type="number" min="0" value="0" /></label>`
                )
                .join("")}`
          )
          .join("")}</details>
        <details><summary>${loc`How the cost is worked out`}</summary><p>${loc`Your feats and class abilities that change a critical's cost are applied automatically. Jinx lowers the paying opponent's cost by 1 (minimum 0) and uses their own session allowance. A Shaken payer adds the surcharge after that, even if the cost reaches 0; surcharge dice are not rolled. The GC can pay from other players' characters or from the GC action dice. Apply the recorded effect at the table.`}</p></details></div>`
        });
        if (!input) {
          globalThis.ui?.notifications?.info?.(
            loc`No critical activated. The card remains open; no action dice were spent.`
          );
          return null;
        }
        input.splitFunding = splitFrom(input);
        paymentReviewed = true;
      }
      try {
        input = applyCriticalChoice(message.flags.spycraft2, input);
      } catch (error) {
        return refuse(error.message);
      }
      const npcSuccess = input.kind === "success" && this.type === "npc";
      const useGC = (input.kind === "failure" || npcSuccess) && (input.payerId === "gc" || input.payer === "gc");
      if (useGC && !game.user?.isGM) return refuse(loc`Only the GC can spend GC action dice.`);
      const npcCriticalAllowed = () => {
        const profile = spendProfile(this);
        return (
          profile.type === "special" ||
          (message.flags.spycraft2.checkKind === "attack" ? profile.treacherous : profile.prodigy)
        );
      };
      if (npcSuccess && useGC && !npcCriticalAllowed())
        return refuse(loc`A standard NPC needs Treacherous for critical hits or Prodigy for skill criticals (p.452).`);
      const controller = useGC ? gcDiceController({ required: false }) : null;
      const payer = useGC ? null : input.kind === "failure" ? (input.payer ?? game.actors?.get(input.payerId)) : this;
      if (!useGC && (payer?.type !== "agent" || !payer.isOwner))
        return refuse(loc`Choose a paying character you can update, or ask the GC to resolve the payment.`);
      let bonusPoolId = input.bonusPoolId ?? "";
      if (input.funding) {
        const [payerUuid, id, ...extra] = String(input.funding).split("|");
        if (useGC || payerUuid !== payer.uuid || !id || extra.length)
          return refuse(loc`Choose a bonus pool belonging to the paying character.`);
        bonusPoolId = id;
      }
      if (useGC && bonusPoolId) return refuse(loc`GC action dice cannot be paid with a character bonus grant.`);
      let surchargeBonusPoolId = input.surchargeBonusPoolId ?? "same";
      if (input.feeFunding !== undefined && input.feeFunding !== "same") {
        if (input.feeFunding === "") surchargeBonusPoolId = "";
        else {
          const [uuid, id, ...extra] = String(input.feeFunding).split("|");
          if (useGC || uuid !== payer.uuid || !id || extra.length)
            return refuse(loc`Choose surcharge funding belonging to the paying character.`);
          surchargeBonusPoolId = id;
        }
      }
      if (input.splitFunding !== undefined && !Array.isArray(input.splitFunding))
        return refuse(loc`Choose valid split contributions for the paying character.`);
      if (input.splitFunding?.some(p => useGC || p.actorUuid !== payer.uuid))
        return refuse(loc`Split contributions must belong to the selected paying character.`);
      const allocations = input.splitFunding?.length
        ? input.splitFunding.map(({ bonusPoolId, count }) => ({ bonusPoolId, count }))
        : input.paymentAllocations;
      if (useGC && allocations?.length) return refuse(loc`GC action dice use one GC payment, not character wallets.`);
      const expectedShaken = useGC ? null : JSON.stringify(shakenRules(payer.actionDiceFundingSystem));
      const work = async () => {
        if (npcSuccess && useGC && !npcCriticalAllowed())
          return refuseStep(
            loc`The NPC's critical-enabling quality changed before payment. Review its current profile.`
          );
        if (getActionDieSettlementReview(this).needsReview)
          return refuseStep(
            loc`Review this character’s interrupted action-die settlement before activating another critical result.`
          );
        assertDamageNotStarted(this, message, { allowCover: true });
        if (rollEvidence(message.flags.spycraft2) !== expected)
          return refuseStep(
            loc`This result changed while its critical activation was being prepared. Review the current result.`
          );
        if (useGC) await refreshGCDiceTransaction(controller);
        const check = message.flags.spycraft2,
          base = {
            ...input,
            baseCost: Number(input.baseCost ?? 1),
            samePayer: (npcSuccess && useGC) || (!useGC && payer.uuid === this.uuid)
          };
        const quoteCritical = available =>
          criticalPlan(this.system, message.flags.spycraft2, {
            ...base,
            available,
            campaignEffects: currentCampaignRules().effects
          });
        let plan = quoteCritical(Number.MAX_SAFE_INTEGER);
        if (plan.blocked) return refuseStep(plan.reason);
        const jinxOptions = {
          jinx: input.jinx ?? false,
          payerUuid: useGC ? "GC" : payer.uuid,
          actingActorUuid: this.uuid
        };
        plan = jinxCostPlan(useGC ? {} : { ...payer.system, usagePeriods: payer.usagePeriods }, plan, jinxOptions);
        let jinxReservation = null;
        const validateJinxCost = () => {
          const fresh = jinxCostPlan(
            useGC ? {} : { ...payer.system, usagePeriods: payer.usagePeriods },
            quoteCritical(Number.MAX_SAFE_INTEGER),
            jinxOptions
          );
          if (JSON.stringify(fresh) !== JSON.stringify(plan))
            throw new Error(loc`The critical effect cost or Jinx source changed before activation.`);
        };
        if (plan.cost && !allocations?.length) {
          const funding = useGC
            ? { blocked: false, balance: gcDiceStatus().value }
            : actionDiceFundingContext(payer.actionDiceFundingSystem, {
                bonusPoolId,
                periods: payer.usagePeriods,
                message,
                purpose: plan.kind === "success" ? "threat" : ""
              });
          if (funding.blocked) return refuseStep(funding.reason);
          if (plan.jinx) {
            if (plan.cost > funding.balance)
              return refuseStep(loc`Not enough action dice remain in the paying character’s pool.`);
          } else {
            plan = quoteCritical(funding.balance);
            if (plan.blocked) return refuseStep(plan.reason);
          }
        }
        const quotedPayment = !useGC
          ? shakenActionDieCost(payer.actionDiceFundingSystem, { baseCost: plan.cost })
          : null;
        if (
          Number.isSafeInteger(plan.maximumCost) &&
          quotedPayment &&
          !quotedPayment.blocked &&
          quotedPayment.cost > plan.maximumCost
        )
          throw new Error(
            loc`The complete payment exceeds the campaign's ${plan.maximumCost}-die limit for this skill error.`
          );
        let paymentQuote = null;
        try {
          if (!useGC)
            paymentQuote = actionDieBenefitQuote(payer, {
              baseCost: plan.cost,
              bonusPoolId,
              surchargeBonusPoolId,
              allocations,
              message,
              benefit: plan.kind === "success" ? "criticalSuccess" : "criticalFailure"
            });
        } catch (error) {
          return refuse(error.message);
        }
        const spendsLastDie = paymentQuote?.payments.some(p => !p.bonusPoolId && p.afterBalance === 0 && p.count > 0);
        if (
          quotedPayment?.cost > 0 &&
          game.user?.isGM &&
          !input.opponentPaymentConfirmed &&
          !paymentReviewed &&
          (payer.uuid !== this.uuid || spendsLastDie)
        ) {
          const agreed = await systemDialog.confirm({
            window: { title: loc`Spend another character's action dice` },
            content: `<p>${loc`Spend ${quotedPayment.cost ?? plan.cost} of ${foundry.utils.escapeHTML(characterName(payer))}'s action dice to activate this critical effect on ${foundry.utils.escapeHTML(characterName(this))}?`}</p>`,
            yes: { label: loc`Spend the dice` },
            no: { label: loc`Keep the dice`, default: true },
            rejectClose: false
          });
          if (!agreed) return null;
          if (rollEvidence(message.flags.spycraft2) !== expected)
            return refuseStep(
              loc`The result changed while payment was being confirmed. Review the card and try again.`
            );
        }
        const paymentReceiptId =
          globalThis.foundry?.utils?.randomID?.() ??
          "critical-" + (this._criticalReceiptSequence = (this._criticalReceiptSequence ?? 0) + 1);
        const perform = async (payment = null) => {
          validateJinxCost();
          jinxReservation?.guard();
          const paidPlan = payment?.surcharge
            ? {
                ...plan,
                adjustedBaseCost: plan.cost,
                surcharge: payment.surcharge,
                cost: payment.cost,
                sources: [...plan.sources, `Shaken surcharge +${payment.surcharge}`]
              }
            : plan;
          if (Number.isSafeInteger(plan.maximumCost) && paidPlan.cost > plan.maximumCost)
            throw new Error(
              loc`The complete payment exceeds the campaign's ${plan.maximumCost}-die limit for this skill error.`
            );
          const gain =
            this.type === "npc"
              ? null
              : hardKnocksGainPlan(this.system, check, {
                  kind: plan.kind,
                  careerDie: globalThis.CONFIG?.SPYCRAFT?.tables?.levels?.[this.system.level ?? 0]?.actionDie ?? 4
                });
          const next = {
            ...check,
            ...(plan.vehicleMountDeclared || plan.targetStandardDeclared
              ? {
                  attackContext: {
                    ...check.attackContext,
                    ...(plan.vehicleMountDeclared
                      ? { vehicleMounted: true, vehicleMountDeclaredAtActivation: true }
                      : {}),
                    ...(plan.targetStandardDeclared
                      ? {
                          characterTarget: {
                            version: 1,
                            source: "gcLegacy",
                            standard: true,
                            confirmedAtActivation: true
                          }
                        }
                      : {})
                  }
                }
              : {}),
            [plan.kind === "success" ? "criticalSuccess" : "criticalFailure"]: true,
            // All or Nothing: an activated error turns even a success into a critical failure or miss.
            ...(plan.kind === "failure" && check.allOrNothing === true && check.successConfirmed === true
              ? { successConfirmed: false, allOrNothingOverturned: true }
              : {}),
            criticalActivation: {
              ...(plan.jinx ? { jinx: { ...plan.jinx, use: structuredClone(jinxReservation.record) } } : {}),
              kind: plan.kind,
              payerUuid: useGC ? "GC" : payer.uuid,
              payerName: useGC ? loc`GC action dice` : payer.name,
              initiativeContext: this.participatingCombat?.started
                ? { id: this.participatingCombat.id, round: this.participatingCombat.round }
                : null,
              cost: paidPlan.cost,
              baseCost: plan.baseCost,
              ...(payment?.surcharge ? { adjustedBaseCost: plan.cost, surcharge: payment.surcharge } : {}),
              effect: plan.effect,
              // The ready-made effect chosen, if any: damage application reads it to set its defaults.
              ...(typeof input.preset === "string" && input.preset ? { preset: input.preset } : {}),
              sources: paidPlan.sources,
              ...(paidPlan.coverScope ? { scope: structuredClone(paidPlan.coverScope) } : {}),
              paymentReceiptId,
              funding: payment
                ? {
                    bonusPoolId: payment.bonusPoolId,
                    die: payment.die,
                    count: plan.cost,
                    ...(payment.surcharge || allocations?.length
                      ? { surcharge: payment.surcharge, totalCost: payment.cost, allocations: payment.allocations }
                      : {})
                  }
                : null
            },
            ...(gain ? { schoolOfHardKnocks: { count: 1, units: gain.units, die: gain.die } } : {})
          };
          const creditPath = "flags.spycraft2.hardKnocksCredit",
            previousCredit = structuredClone(this.flags?.spycraft2?.hardKnocksCredit),
            beforeDice = this.system.actionDice?.value ?? 0;
          const credit = {
              id: paymentReceiptId,
              messageUuid: message.uuid ?? message.id,
              units: gain?.units ?? 0,
              die: gain?.die ?? null,
              session: String(this.usagePeriods.session ?? "initial")
            },
            currentCredit = () => this.flags?.spycraft2?.hardKnocksCredit;
          let restoreWeapon,
            gained = false,
            creditAttempted = false;
          try {
            if (gain) {
              creditAttempted = true;
              try {
                await this.update({
                  "system.actionDice.value": gain.value,
                  ...this.actorRecordRestorePatch(creditPath, credit)
                });
              } catch (error) {
                if (!same(currentCredit(), credit)) throw error;
              }
              gained = true;
            }
            jinxReservation?.guard();
            restoreWeapon = await this.syncRollErrorEffect(next, message.uuid ?? message.id);
            jinxReservation?.guard();
            await message.update({ "flags.spycraft2": next, flavor: checkFlavor(next) });
          } catch (error) {
            if (message.flags?.spycraft2?.criticalActivation?.paymentReceiptId === paymentReceiptId) return paidPlan;
            const failures = [];
            try {
              await restoreWeapon?.();
            } catch (rollback) {
              failures.push(rollback);
            }
            if (gained) {
              const balance = this.system.actionDice.value - gain.units;
              if (!same(currentCredit(), credit) || !Number.isSafeInteger(balance) || balance < 0)
                failures.push(new Error(loc`The School of Hard Knocks credit changed before restoration.`));
              else
                try {
                  await this.update({
                    "system.actionDice.value": balance,
                    ...this.actorRecordRestorePatch(creditPath, previousCredit)
                  });
                } catch (rollback) {
                  if (this.system.actionDice.value !== balance || !same(currentCredit(), previousCredit))
                    failures.push(rollback);
                }
            } else if (
              creditAttempted &&
              (!same(currentCredit(), previousCredit) || this.system.actionDice.value !== beforeDice)
            )
              failures.push(new Error(loc`The class die credit could not be confirmed.`));
            if (failures.length) {
              const failure = new AggregateError(
                [error, ...failures],
                loc`The critical effect could not be safely restored.`
              );
              failure.actionDiceSettlementReview = {
                purpose: "critical activation",
                messageUuid: message.uuid ?? message.id
              };
              if (gain)
                await this.markActionDiceSettlementReview(
                  {
                    count: gain.units,
                    balance: beforeDice,
                    paymentPath: "system.actionDice.value",
                    bonusPoolId: "",
                    die: gain.die,
                    label: loc`School of Hard Knocks credit`
                  },
                  failure,
                  { purpose: "School of Hard Knocks credit", messageUuid: message.uuid ?? message.id }
                );
              throw failure;
            }
            throw error;
          }
          if (!useGC && payer.uuid !== this.uuid) {
            const owners = [...(game.users ?? [])]
              .filter(
                user =>
                  user.isGM || payer.testUserPermission?.(user, "OWNER") || this.testUserPermission?.(user, "OWNER")
              )
              .map(user => user.id);
            if (owners.length) {
              try {
                await ChatMessage.create({
                  speaker: ChatMessage.getSpeaker({ actor: payer }),
                  whisper: owners,
                  content: `<div class="spycraft2 chat-note"><p>${
                    paidPlan.cost === 1
                      ? loc`${foundry.utils.escapeHTML(characterName(payer))} spent 1 action die on ${foundry.utils.escapeHTML(characterName(this))}'s critical miss: ${foundry.utils.escapeHTML(plan.effect)}.`
                      : loc`${foundry.utils.escapeHTML(characterName(payer))} spent ${paidPlan.cost} ${countNoun(paidPlan.cost, loc`action die`, loc`action dice`)} on ${foundry.utils.escapeHTML(characterName(this))}'s critical miss: ${foundry.utils.escapeHTML(plan.effect)}.`
                  }</p></div>`
                });
              } catch (error) {
                console.warn("Field Agent's Handbook | Critical payment notice failed.", error);
              }
            }
          }
          return paidPlan;
        };
        const pay = () => {
          if (!useGC && Number.isSafeInteger(plan.maximumCost)) {
            const quote = shakenActionDieCost(payer.actionDiceFundingSystem, { baseCost: plan.cost });
            if (!quote.blocked && quote.cost > plan.maximumCost)
              throw new Error(
                loc`The complete payment exceeds the campaign's ${plan.maximumCost}-die limit for this skill error.`
              );
          }
          if (useGC && plan.cost)
            return spendGCDice(plan.cost, perform, {
              purpose: "Critical activation",
              messageUuid: message.uuid ?? message.id
            });
          if (!useGC)
            return payer.payActionDiceBenefitLocked(plan.cost, perform, {
              bonusPoolId,
              surchargeBonusPoolId,
              allocations,
              purpose: "Critical activation",
              benefit: plan.kind === "success" ? "criticalSuccess" : "criticalFailure",
              expectedShaken,
              message,
              details: {
                actingActorUuid: this.uuid,
                kind: plan.kind,
                ...(jinxReservation ? { limitedUseSettlement: [jinxReservation.settlement] } : {})
              }
            });
          return perform();
        };
        if (plan.jinx)
          return withJinxReservation(
            payer,
            plan,
            message,
            reservation => {
              jinxReservation = reservation;
              return pay();
            },
            { validateCost: validateJinxCost }
          );
        return pay();
      };
      // One activation at a time across actors avoids reciprocal payment queues deadlocking.
      return queueResources(useGC ? [this] : [this, payer], work, { messages: [message] });
    }

    async finishCheck(message, options = {}) {
      if (!this.isOwner || message.flags?.spycraft2?.actorUuid !== this.uuid) return null;
      if (message.blind && !game.user?.isGM) return refuse(loc`The GC resolves secret results.`);
      const check = message.flags.spycraft2;
      if (check.gearAttempt) return finishGearAcquisition(this, message, options);
      if (check.coverAwaiting && check.coverInterception?.state !== "complete")
        return refuse(loc`Finish the original cover-save review and target settlement before resolving this attack.`);
      if (
        check.requiredBonusPoolId &&
        bonusPoolForCheck(this.system, check.requiredBonusPoolId, message, { periods: this.usagePeriods }).available
      )
        return refuse(loc`Spend the required class bonus die before resolving this check.`);
      const candidates = checkCandidates(check);
      if (
        typeof check.successConfirmed !== "boolean" &&
        (check.takedown ||
          check.damageSave ||
          candidates.error ||
          candidates.threat ||
          candidates.triumph ||
          automaticSkillSuccessSources(this.system, check).length > 0)
      ) {
        const result = await this.confirmCheckOutcome(message, options);
        if (!result) return null;
      }
      const expected = rollEvidence(message.flags.spycraft2);
      return queueResources(
        [this],
        async () => {
          const current = message.flags.spycraft2;
          if (current.resolved || current.superseded)
            return refuseStep(loc`This result is already resolved or replaced.`);
          if (rollEvidence(current) !== expected)
            return refuseStep(loc`This roll changed before resolution. Review and confirm its current result.`);
          if (
            current.requiredBonusPoolId &&
            bonusPoolForCheck(this.system, current.requiredBonusPoolId, message, { periods: this.usagePeriods })
              .available
          )
            return refuseStep(loc`Spend the required class bonus die before resolving this check.`);
          const luck = betterLuckSettlement(this.system, current, { periods: this.usagePeriods });
          const result = await message.update({
            "flags.spycraft2.resolved": true,
            ...(luck ? { "flags.spycraft2.betterLuckRefunded": true } : {}),
            flavor: checkFlavor({ ...current, resolved: true })
          });
          await this.retireCheckBonusPool(message);
          if (luck) await this.settleBetterLuck(luck, message);
          return result;
        },
        { messages: [message] }
      );
    }

    /** Better Luck Next Time: return the recorded dice once; the check already records the refund as made. */
    async settleBetterLuck(luck, message) {
      const patch = {
        ...(luck.ordinary ? { "system.actionDice.value": luck.value } : {}),
        ...Object.fromEntries(
          Object.entries(luck.pools).map(([id, remaining]) => [`system.bonusActionDice.${id}.remaining`, remaining])
        )
      };
      try {
        if (Object.keys(patch).length) await this.update(patch);
        ui.notifications.info?.(betterLuckNote(luck));
      } catch (error) {
        ui.notifications.warn(
          loc`Better Luck Next Time could not return the action die (${error.message}). The GC should add it by hand for ${message.uuid ?? message.id}.`
        );
      }
    }

    async retireCheckBonusPool(message) {
      const id = message.flags?.spycraft2?.requiredBonusPoolId,
        pool = this.system.bonusActionDice?.[id];
      if (!pool || pool.messageUuid !== (message.uuid ?? message.id) || !pool.remaining) return;
      try {
        await this.update({
          [`system.bonusActionDice.${id}.remaining`]: 0,
          [`system.bonusActionDice.${id}.forfeited`]: true
        });
      } catch (error) {
        ui.notifications.warn(
          loc`The check is already resolved or replaced, but its unused bonus bookkeeping needs GC review. Do not retry the resolved check.`
        );
      }
    }

    async migrateBrightIdeaUses(options = {}) {
      if (this.type !== "agent" || !this.isOwner) return null;
      let status = brightIdeaPoolStatus(this.system, this.usagePeriods);
      if (!status.pending) return null;
      let allocations = options.allocations;
      if (allocations !== undefined && !game.user?.isGM)
        throw new Error(loc`The GC reviews allocations of past combined Bright Idea uses.`);
      if (allocations === undefined && !status.automatic) {
        if (!game.user?.isGM) throw new Error(loc`Ask the GC to allocate past combined Bright Idea uses.`);
        if (status.legacyUsed === null)
          throw new Error(loc`Review the malformed old Bright Idea counter before allocation.`);
        const esc = foundry.utils.escapeHTML,
          input = await systemDialog.input({
            window: { title: loc`Allocate past Bright Idea uses` },
            rejectClose: false,
            content: `<div class="spycraft2-roll-options"><p>${loc`The old combined pool records ${status.legacyUsed} uses this session. Confirm which class supplied each use; the allocated total must match. This preserves past use and grants no dice.`}</p>${status.sources.map((s, index) => `<label>${loc`${esc(s.name)} (${s.remaining} allowance remaining)`} <input type="number" name="source_${index}" value="0" min="0" max="${s.remaining}" /></label>`).join("")}</div>`
          });
        if (!input) return null;
        allocations = Object.fromEntries(
          status.sources.map((s, index) => [s.id, Number(input[`source_${index}`] ?? 0)])
        );
      }
      return queueResources([this], async () => {
        if (allocations !== undefined && !game.user?.isGM)
          throw new Error(loc`Only the GC may allocate the old combined uses.`);
        const plan = brightIdeaMigrationPlan(this.system, this.usagePeriods, allocations, {
          at: Date.now(),
          reviewedBy: game.user?.id ?? "automatic single source"
        });
        if (plan) await this.update(plan.updates);
        return plan;
      });
    }

    /** Take a flanking bonus off an open attack card: the GC, or the roller, rules the attacker was not flanking. */
    async removeFlanking(message) {
      const check = message.flags?.spycraft2;
      if (!check || check.actorUuid !== this.uuid || !(message.isAuthor || game.user?.isGM))
        return refuse(loc`Only the roller or the GC can change this attack.`);
      const expected = rollEvidence(check);
      return queueResources(
        [this],
        async () => {
          const current = message.flags.spycraft2;
          if (rollEvidence(current) !== expected)
            return refuseStep(loc`This attack changed while flanking was being taken off. Review the card.`);
          let next;
          try {
            next = withoutFlanking(current);
          } catch (error) {
            return refuseStep(error.message);
          }
          // The card as it was rides along, so "Flanking after all" can put it back while nothing else has changed.
          const marked = { ...next, flankingRestore: { check: current, evidence: rollEvidence(next) } };
          await message.update({ "flags.spycraft2": marked, flavor: checkFlavor(next) });
          return marked;
        },
        { messages: [message] }
      );
    }

    /** Put back a flanking bonus "Not flanking" took off, while the attack is still open and otherwise unchanged. */
    async restoreFlanking(message) {
      const check = message.flags?.spycraft2;
      if (!check || check.actorUuid !== this.uuid || !(message.isAuthor || game.user?.isGM))
        return refuse(loc`Only the roller or the GC can change this attack.`);
      return queueResources(
        [this],
        async () => {
          const { flankingRestore: saved, ...current } = message.flags.spycraft2 ?? {};
          if (!saved?.check || rollEvidence(current) !== saved.evidence)
            return refuseStep(loc`This attack changed after flanking was taken off. Review the card.`);
          if (typeof current.successConfirmed === "boolean" || current.attackResolution || current.resolved)
            return refuseStep(loc`The attack has been resolved, so its flanking bonus stays off.`);
          await message.update({ "flags.==spycraft2": saved.check, flavor: checkFlavor(saved.check) });
          return saved.check;
        },
        { messages: [message] }
      );
    }

    async useManualAdjustment(message, options = {}) {
      if (this.type !== "agent" || !this.isOwner || message.flags?.spycraft2?.actorUuid !== this.uuid) return null;
      if (message.blind && !game.user?.isGM)
        throw new Error(loc`The GC resolves Manual Adjustment for a secret check.`);
      const expected = rollEvidence(message.flags.spycraft2);
      let input = options;
      if (!Object.keys(input).length) {
        input = await systemDialog.input({
          window: { title: loc`Manual Adjustment: reverse a failed check` },
          rejectClose: false,
          content: `<div class="spycraft2-roll-options"><p>${loc`Use after a failed eligible check, before any critical failure is activated. One half action reverses a retryable failure within effective class level +20, at the lowest positive grade. No action die is spent; one session use is consumed.`}</p><label>${loc`GC-confirmed DC`} <input type="number" name="difficultyClass" step="1" required /></label><label>${loc`Target device`} <input name="device" required /></label><label><input data-sc2-agreed type="checkbox" name="retryConfirmed" /> ${loc`The GC confirms this check may be retried`}</label><label><input data-sc2-required type="checkbox" name="halfActionConfirmed" /> ${loc`Spend one half action`}</label><label><input data-sc2-required type="checkbox" name="whackConfirmed" /> ${loc`Give the target device a whack`}</label></div>`
        });
        if (!input) return null;
      }
      manualAdjustmentPlan(this.system, message.flags.spycraft2, input);
      return this.useLimitedAbility(
        "manualAdjustment",
        async () => {
          const check = message.flags.spycraft2;
          if (rollEvidence(check) !== expected)
            throw new Error(
              loc`This result changed while Manual Adjustment was being declared. Review the current check.`
            );
          const plan = manualAdjustmentPlan(this.system, check, input),
            safe = { ...check, cannotError: true };
          const next = {
            ...safe,
            ...adjudicateCheck(safe, true),
            manualAdjustment: plan,
            cannotErrorBeforeManual: !!check.cannotError
          };
          let restoreWeapon;
          try {
            restoreWeapon = await this.syncRollErrorEffect(next, message.uuid ?? message.id);
            await message.update({ "flags.spycraft2": next, flavor: checkFlavor(next) });
          } catch (error) {
            await restoreWeapon?.();
            throw error;
          }
          return next;
        },
        { workflow: "manualAdjustment", messages: [message] }
      );
    }

    async recordHintResponse(options = {}) {
      if (this.type !== "agent" || !this.isOwner || !game.user?.isGM)
        throw new Error(loc`The GC records the hint response for an owned agent.`);
      let input = options;
      if (!input.outcome) {
        const esc = foundry.utils.escapeHTML,
          sources = hintSources(this.system, [...this.items]);
        input = await systemDialog.input({
          window: { title: loc`Record free-hint response` },
          rejectClose: false,
          content: `<div class="spycraft2-roll-options"><p>${loc`Record one request after the GC provides or refuses the hint. No action die is charged and the GC gains no die. A refusal grants the source’s bonus dice, without award XP.`}</p><label>${loc`Source`} <select name="source">${sources.map(spec => `<option value="${esc(spec.id)}" ${options.source === spec.id ? "selected" : ""}>${loc`${esc(spec.name)} (${spec.refusalDice} refusal dice)`}</option>`).join("")}</select></label><label>${loc`GC response`} <select name="outcome"><option value="provided">${loc`Hint provided`}</option><option value="refused">${loc`Hint refused`}</option></select></label><label>${loc`Hint / refusal note`} <textarea name="text"></textarea></label><label><input type="checkbox" name="minuteConfirmed" /> ${loc`The agent spends one minute (required for Intuition)`}</label></div>`
        });
        if (!input) return null;
      }
      const plan = () =>
        hintResponsePlan(this.system, [...this.items], {
          ...input,
          careerDie: CONFIG.SPYCRAFT.tables.levels[this.system.level ?? 0]?.actionDie ?? 4
        });
      plan();
      return this.useLimitedAbility(
        input.source,
        async () => {
          if (!game.user?.isGM) throw new Error(loc`Only the GC may record a hint response.`);
          if (getActionDieSettlementReview(this).needsReview)
            throw new Error(loc`Review the interrupted action-die settlement before recording another hint.`);
          const current = plan(),
            esc = foundry.utils.escapeHTML,
            id =
              foundry.utils.randomID?.() ??
              "hint-" + (this._hintReceiptSequence = (this._hintReceiptSequence ?? 0) + 1);
          const path = "flags.spycraft2.hintCredit",
            previous = structuredClone(this.flags?.spycraft2?.hintCredit),
            before = this.system.actionDice.value,
            receipt = { id, source: input.source, outcome: current.outcome, units: current.units, die: current.die },
            credit = () => this.flags?.spycraft2?.hintCredit;
          let credited = false,
            attempted = false;
          try {
            if (current.units) {
              attempted = true;
              try {
                await this.update({
                  "system.actionDice.value": current.value,
                  ...this.actorRecordRestorePatch(path, receipt)
                });
              } catch (error) {
                if (!same(credit(), receipt)) throw error;
              }
              credited = true;
            }
            return await ChatMessage.create({
              speaker: ChatMessage.getSpeaker({ actor: this }),
              content: `<p>${esc(current.spec.name)}: ${current.outcome === "provided" ? loc`hint provided` : loc`hint refused; gain ${current.units}d${current.die}`}.</p>${current.text ? `<p>${esc(current.text)}</p>` : ""}`,
              flags: {
                spycraft2: {
                  actorUuid: this.uuid,
                  checkKind: "hintResponse",
                  actionDiceAllowed: false,
                  receiptId: id,
                  source: input.source,
                  outcome: current.outcome,
                  bonusDice: current.units,
                  bonusDie: current.die
                }
              }
            });
          } catch (error) {
            const posted = [...(game.messages ?? [])].find(
              m =>
                m.flags?.spycraft2?.actorUuid === this.uuid &&
                m.flags.spycraft2.checkKind === "hintResponse" &&
                m.flags.spycraft2.receiptId === id
            );
            if (posted) return posted;
            let uncertain =
                attempted && !credited && (!same(credit(), previous) || this.system.actionDice.value !== before),
              rollbackError = null;
            if (credited) {
              const restored = this.system.actionDice.value - current.units;
              if (!same(credit(), receipt) || !Number.isSafeInteger(restored) || restored < 0) uncertain = true;
              else
                try {
                  await this.update({
                    "system.actionDice.value": restored,
                    ...this.actorRecordRestorePatch(path, previous)
                  });
                } catch (rollback) {
                  if (this.system.actionDice.value !== restored || !same(credit(), previous)) {
                    uncertain = true;
                    rollbackError = rollback;
                  }
                }
            }
            if (uncertain) {
              const failure = new AggregateError(
                [error, ...(rollbackError ? [rollbackError] : [])],
                loc`The hint credit needs GC review.`
              );
              await this.markActionDiceSettlementReview(
                {
                  count: current.units,
                  balance: before,
                  paymentPath: "system.actionDice.value",
                  bonusPoolId: "",
                  die: current.die,
                  label: current.spec.name
                },
                failure,
                { purpose: "hint response credit", hintReceipt: receipt }
              );
              throw failure;
            }
            throw error;
          }
        },
        { workflow: "hintResponse" }
      );
    }

    async rerollCheck(message, options = {}) {
      assertDamageNotStarted(this, message);
      if (!this.isOwner || message.flags?.spycraft2?.actorUuid !== this.uuid) return null;
      if (message.flags.spycraft2.npcDefensePending)
        return refuse(loc`The attack result is fixed during the NPC Defense decision.`);
      if (message.blind && !game.user?.isGM) return refuse(loc`The GC resolves secret results.`);
      const expected = rollEvidence(message.flags.spycraft2);
      let input = options;
      const esc = foundry.utils.escapeHTML;
      if (!input.resource) {
        const available = this.limitedUseStatus.filter(
          spec =>
            spec.workflow === "reroll" &&
            spec.remaining &&
            rerollEligibility(spec, message.flags.spycraft2, {
              failed: true,
              criticalFailure: !!message.flags.spycraft2.criticalFailure
            })
        );
        if (!available.length) return refuse(loc`No available reroll ability applies to this check.`);
        input = await systemDialog.input({
          window: { title: loc`Reroll check` },
          rejectClose: false,
          content: `<div class="spycraft2-roll-options">
        ${this.actionDiceFundingControl()}${this.actionDiceSurchargeControl({ perBenefit: true, unrolled: true })}<label>${loc`Ability`} <select name="resource">${available.map(spec => `<option value="${esc(spec.id)}">${loc`${esc(spec.name)} (${spec.remaining}/${spec.limit}, ${spec.cost} ${countNoun(spec.cost, loc`action die`, loc`action dice`)})`}</option>`).join("")}</select></label>
        <label><input type="checkbox" name="failed" /> ${loc`The GC confirmed this check failed`}</label>
        <label><input type="checkbox" name="criticalFailure" /> ${loc`This is an activated critical failure`}</label></div>`
        });
        if (!input) return null;
      }
      // Re-read and validate inside the spending queue, after any dialog or earlier click.
      return this.useLimitedAbility(
        input.resource,
        async (status, payment) => {
          const check = message.flags?.spycraft2,
            spec = this.system.limitedUses.find(entry => entry.id === input.resource);
          if (rollEvidence(check) !== expected)
            throw new Error(loc`This roll changed while the reroll was being prepared. Review the current result.`);
          validateAttributeDamageProof(this.system, check.attributeDamage ?? null, { checkKind: check.checkKind });
          if (!rerollEligibility(spec, check, input))
            throw new Error(loc`This ability cannot reroll the selected check in its current state.`);
          const {
              epoch: sourceEpoch,
              used: reservedUsed,
              remaining: reservedRemaining,
              counterReview: reservedReview,
              ...reservedSource
            } = status,
            sourceSignature = JSON.stringify(reservedSource),
            rerollSource = {
              version: 1,
              id: spec.id,
              name: spec.name ?? spec.id,
              mastery: spec.mastery ?? "",
              period: spec.period,
              epoch: sourceEpoch,
              skills: structuredClone(spec.skills ?? [])
            };
          const validateRerollContext = () => {
            assertDamageNotStarted(this, message);
            const live = this.system.limitedUses?.find(s => s.id === spec.id);
            if (
              JSON.stringify(live) !== sourceSignature ||
              String(this.usagePeriods[spec.period] ?? "initial") !== sourceEpoch ||
              rollEvidence(message.flags?.spycraft2) !== expected ||
              !rerollEligibility(live, message.flags?.spycraft2, input)
            )
              throw new Error(
                loc`The reroll source, period or original check changed before the replacement was posted.`
              );
          };
          const pending = transferableCheckBonusPool(this.system, message, this.usagePeriods);
          const resources = [...(check.rerollResources ?? []), spec.id];
          const rerollReceiptId =
            globalThis.foundry?.utils?.randomID?.() ??
            "reroll-" + (this._rerollReceiptSequence = (this._rerollReceiptSequence ?? 0) + 1);
          let replacement;
          try {
            replacement = await this.rollCheck(check.formula, check.rollData, {
              ...check,
              ...(check.gcPostHitDefense || check.npcDefenseReroll
                ? { npcDefenseReroll: npcDefenseRerollProof(check, message.uuid) }
                : {}),
              rerollSource,
              validateRerollContext,
              preRollFunding: null,
              rerollFunding: this.preRollPaymentReceipt(payment),
              rerollReceiptId,
              rerollOf: message.uuid ?? message.id,
              shakenContext: check.shakenContext ?? null,
              flavor: loc`${check.baseFlavor ?? loc`Check`} — ${spec.name} reroll`,
              requiredBonusPoolId: pending?.id ?? null,
              oneInAMillion: false,
              millionCommitted: false,
              tenSecondSolution: false,
              solutionCommitted: false,
              // A replacement keeps All or Nothing: its ranges are already in the check's threat and error.
              allOrNothingCommitted: check.allOrNothing === true,
              allOrNothingRangesApplied: check.allOrNothing === true,
              blackCatApplied: !!check.blackCat,
              noForcedReroll: false,
              forcedThreat: false,
              cannotError: check.manualAdjustment ? (check.cannotErrorBeforeManual ?? false) : check.cannotError,
              threat: check.oneInAMillion || check.tenSecondSolution ? check.normalThreat : check.threat,
              rerollResources: resources
            });
          } catch (error) {
            replacement = [...(game.messages ?? [])].find(
              m =>
                m.flags?.spycraft2?.actorUuid === this.uuid && m.flags?.spycraft2?.rerollReceiptId === rerollReceiptId
            );
            if (!replacement) throw error;
          }
          const weapon =
            check.weaponUuid && typeof fromUuidSync !== "undefined" ? fromUuidSync(check.weaponUuid) : null;
          const tracksDestruction = !!weapon && weapon.system.destroyedByRoll === (message.uuid ?? message.id);
          const previousWeapon = tracksDestruction
            ? { destroyed: weapon.system.destroyed, destroyedByRoll: weapon.system.destroyedByRoll }
            : null;
          let transferred = false;
          try {
            if (rollEvidence(message.flags.spycraft2) !== expected)
              throw new Error(loc`The original result changed during the replacement roll. Review it before retrying.`);
            if (pending) {
              await this.update({
                [`system.bonusActionDice.${pending.id}.messageUuid`]: replacement.uuid ?? replacement.id
              });
              transferred = true;
            }
            if (tracksDestruction) {
              const next = replacement.flags?.spycraft2 ?? replacement.data?.flags?.spycraft2;
              const destroyed = !!next?.errorConfirmed;
              await weapon.update({
                "system.destroyed": destroyed,
                "system.destroyedByRoll": destroyed ? (replacement.uuid ?? replacement.id) : ""
              });
            }
            await message.update({
              "flags.spycraft2.superseded": replacement.uuid ?? replacement.id,
              "flags.spycraft2.resolved": true,
              ...(pending ? { "flags.spycraft2.bonusTransferredTo": replacement.uuid ?? replacement.id } : {}),
              flavor: checkFlavor({
                ...check,
                resolved: true,
                superseded: replacement.uuid ?? replacement.id,
                ...(pending ? { bonusTransferredTo: replacement.uuid ?? replacement.id } : {})
              })
            });
          } catch (error) {
            if (
              message.flags?.spycraft2?.superseded === (replacement.uuid ?? replacement.id) &&
              message.flags?.spycraft2?.resolved
            ) {
              await this.retireCheckBonusPool(message);
              return replacement;
            }
            const failures = [];
            if (
              pending &&
              (transferred ||
                this.system.bonusActionDice?.[pending.id]?.messageUuid === (replacement.uuid ?? replacement.id))
            )
              try {
                await this.update({ [`system.bonusActionDice.${pending.id}.messageUuid`]: pending.messageUuid });
              } catch (e) {
                failures.push(e);
              }
            if (previousWeapon)
              try {
                await weapon.update({
                  "system.destroyed": previousWeapon.destroyed,
                  "system.destroyedByRoll": previousWeapon.destroyedByRoll
                });
              } catch (e) {
                failures.push(e);
              }
            try {
              await replacement.delete?.();
            } catch (e) {
              if (
                [...(game.messages ?? [])].some(
                  m => m.uuid === (replacement.uuid ?? replacement.id) || m.id === replacement.id
                )
              )
                failures.push(e);
            }
            if (failures.length) {
              const failure = new AggregateError(
                [error, ...failures],
                loc`The replacement result needs GC review before retrying.`
              );
              failure.actionDiceSettlementReview = {
                purpose: "class reroll",
                messageUuid: message.uuid ?? message.id,
                replacementUuid: replacement.uuid ?? replacement.id
              };
              throw failure;
            }
            throw error;
          }
          await this.retireCheckBonusPool(message);
          return replacement;
        },
        {
          workflow: "reroll",
          messages: [message],
          bonusPoolId: input.bonusPoolId ?? "",
          ...surchargeFundingInput(input),
          ...unrolledPaymentFundingInput(input)
        }
      );
    }
  };
