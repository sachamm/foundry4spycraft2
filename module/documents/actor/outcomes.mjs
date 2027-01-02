import { esc } from "../../html.mjs";
import { withRollCard, writeGrantBalance, withLimitedBoost } from "../../services/transactions.mjs";
import { updateRollCard, applyRollSpend, reconcileRoll, spendOnCard } from "./roll-spends.mjs";
import { cardEntries, rollRecord, projectedCard } from "../../rules/roll-ledger.mjs";
import { actorPrompt } from "./prompts.mjs";
import { actorWorkflow } from "./workflows.mjs";
import { followUpAudience } from "../../rolls/message-mode.mjs";
import { characterName } from "../../rules/token-numbers.mjs";
/** What happens to a check after it is posted: boosts, confirmation, criticals, rerolls and resolution. */
import { Refusal, refuse, refuseStep, refuseOrThrow, refuseStepOrThrow } from "../../error-notices.mjs";
import { validateAttributeDamageProof } from "../../rules/attribute-damage.mjs";
import { jinxCostPlan } from "../../rules/jinx.mjs";
import { validateDamageSaveRoll } from "../../rules/damage-saves.mjs";
import { surchargeFundingInput, unrolledPaymentFundingInput } from "../../rules/funding-input.mjs";
import {
  boostPaymentQuote,
  paidBoostSurcharge,
  generousSurchargeQuote,
  resolveRollBinding,
  rollBindingId
} from "../../rules/boost-payments.mjs";
import {
  missingRollBenefit,
  rollFunding,
  pendingReviews,
  getActionDieSettlementReview
} from "../../rules/action-die-payments.mjs";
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
import { queueResources, queueCardResources } from "../../services/transactions.mjs";
import { rememberDamageBoost, assertDamageNotStarted } from "./damage-hits.mjs";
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
import {
  happyMark,
  narratedCard,
  reopenBlocked,
  secretBoostInput,
  secretBoostRefusal,
  secretBoostRequests,
  errorDecisionOpen,
  secretPlayerView
} from "../../rules/narration.mjs";
import { rerollEligibility } from "../../rules/limited-uses.mjs";
import { betterLuckSettlement, betterLuckNote } from "../../rules/better-luck.mjs";
import { actionDieBoostPlan, actionDieBoostResult, generousBoostPlan } from "../../rules/action-dice.mjs";
import { declaredDCOutcome } from "../../rules/gc/declared-skill-dc.mjs";
import { npcDefenseRerollProof } from "../../rules/gc/post-hit-defense.mjs";
import { getNpcPrivateRollEvidence, recordNpcPrivateRollEvidence } from "../../rules/skill-audit.mjs";
import { countNoun, loc } from "../../i18n.mjs";
import { hiddenMissBoostReason, hiddenMissSettled } from "../../rules/damage-application.mjs";
import { damageBoostEligibility } from "../../rules/damage-types.mjs";
import { same } from "../../rules/equal.mjs";
import { weaponErrorState } from "../../rules/weapon-use.mjs";
import { actionDieBenefitQuote } from "../../rules/benefit-payments.mjs";
import { deletionEntry } from "../../rules/record-patch.mjs";

async function ensureNpcPrivateEvidence(check) {
  if (!check?.npcPrivateKey) return null;
  let priv = getNpcPrivateRollEvidence(check.npcPrivateKey);
  if (!priv && check.npcPrivateSealed) {
    try {
      const res = await actorWorkflow("readNpcPrivateRoll", check.npcPrivateSealed);
      if (res?.status === "ok" && res.payload) {
        priv = res.payload;
        recordNpcPrivateRollEvidence(check.npcPrivateKey, priv);
      }
    } catch {
      /* unavailable in isolated unit tests */
    }
  }
  return priv;
}

/** The ready-made attack effects for the critical activation dialog: Table 5.4 for errors, p.329 for threats. */
export function criticalPresetContent(check) {
  const group = (label, choices) =>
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

/** What a locked step returns when the GC must confirm a payment first; the step runs again after the answer. */
const CONFIRM_PAYMENT = Symbol("confirmPayment");
/** Carried into the run after the GC confirms a critical payment: what they agreed to and the result they saw. */
const CONFIRMED_PAYMENT = Symbol("confirmedPayment");
/** What the GC agreed to pay for a critical: who pays, and the dice the payment takes. */
const criticalPaymentFingerprint = (payer, quote) =>
  JSON.stringify([payer?.uuid ?? null, quote?.baseCost, quote?.surcharge, quote?.cost, quote?.grade]);

function bonusPoolOptions(actors, poolsFor) {
  return actors
    .flatMap(a =>
      poolsFor(a).map(
        p =>
          `<option value="${esc(a.uuid + "|" + p.id)}">${esc(a.name)} — ${esc(p.label)} (${p.available} d${p.die})</option>`
      )
    )
    .join("");
}

async function commitErrorSyncedCheck(actor, message, next) {
  let restoreWeapon;
  try {
    restoreWeapon = await actor.syncRollErrorEffect(next, message.uuid ?? message.id);
    await message.update({ "flags.spycraft2": next, flavor: checkFlavor(next) });
  } catch (error) {
    await restoreWeapon?.();
    throw error;
  }
  return next;
}

export const ActorOutcomes = Base =>
  class ActorOutcomes extends Base {
    /** Spend action dice on a recorded result, preserving the original roll and its cap. */
    async boostCheck(message, options = {}) {
      /** Why this result cannot be boosted now, or null. Checked before the dialog and again before rolling. */
      const blocked = ({ waitForError = false } = {}) => {
        if (!this.isOwner) return loc`You must own the actor spending action dice.`;
        const check = message.flags?.spycraft2;
        if (!check || check.actorUuid !== this.uuid) return loc`Choose a logged roll made by this actor.`;
        if (message.blind && !game.user?.isGM) return loc`The GC resolves secret results.`;
        if (hiddenMissSettled(check) && !game.user?.isGM) return hiddenMissBoostReason();
        if (errorDecisionOpen(check) && !game.user?.isGM && !waitForError)
          return loc`The GC must finish the opponents' error decision before this result can be boosted.`;
        if (check.checkKind === "damage") {
          const eligibility = damageBoostEligibility(check);
          if (!eligibility.allowed) return eligibility.reason;
        }
        const shaken = shakenRules(this.actionDiceFundingSystem);
        if (shaken.needsReview) return loc`Review the current Shaken sources before boosting.`;
        if (shaken.spendingForbidden) return loc`Shaken IV: no action dice may be spent at all (p.342).`;
        return null;
      };
      // Every choice is made before the character is locked, so a dialog left open never blocks anyone else's spend.
      // A choice made in a dialog was made against the result as it stood then; it must still stand when the choice is submitted.
      let prepared = null,
        preparedShaken = null,
        askedErrorDecision = false;
      // A player's own secret roll (p.61): the spend is sent to the GC's client, which makes it as soon as no
      // opponents' error decision is open. Every press looks the same to the player, whatever the hidden result.
      const secret = message.blind && !game.user?.isGM;
      // A player's boost pressed while the opponents still decide on the roll's error (p.62) is not refused: it waits
      // on the card the same way and is made once the GC settles the decision.
      const queued = !secret && !game.user?.isGM && errorDecisionOpen(message.flags?.spycraft2);
      // A boost pressed on the card asks before it takes the pool below 0 (player-experience.md §6.2, §9.1). A spend
      // made for someone on the GC's client never opens that review: a waiting request was answered by its roller
      // when it was sent (`poolAgreedBy` names them, `poolFloor` is the lowest pool they agreed to), and is noted
      // here, when the dice are really spent. A request that would go lower than was agreed is not made.
      const {
        reviewPool = false,
        requireAffordable = false,
        poolAgreedBy = null,
        poolFloor = null,
        ...chosen
      } = options;
      let input = chosen;
      const targetRollId = rollBindingId(message, { rollId: input.rollId });
      const reviewed = (run, { request = false } = {}) =>
        (reviewPool || poolAgreedBy) && Number.isSafeInteger(Number(input.count ?? 1))
          ? actorWorkflow(
              "spendPastPool",
              this,
              {
                purpose: poolAgreedBy ? loc`Boost this roll (asked by ${poolAgreedBy})` : loc`Boost this roll`,
                baseCost: Number(input.count ?? 1),
                input: { ...input, ...surchargeFundingInput(input) },
                ledger: true,
                // The Shaken surcharge is paid once per roll: what this roll has paid is not counted again.
                surchargePaid: paidBoostSurcharge(this, message, { rollId: targetRollId }),
                floor: poolFloor,
                // Asking is not spending: a request is logged by the client that makes it, if it is made.
                log: !request,
                agreed: !reviewPool
              },
              run
            )
          : run();
      if (secret || queued) {
        const reason = secretBoostRefusal(this, message) ?? (queued ? blocked({ waitForError: true }) : null);
        if (reason) return refuseStep(reason);
        if (!Object.keys(input).length || input.askOptions) {
          // Built from the card as the roller may see it: a settled outcome must not change the funding offered.
          const view = secret ? secretPlayerView(message) : message,
            check = view.flags.spycraft2,
            pools = availableCheckBonusPools(this.actionDiceFundingSystem, view, this.usagePeriods);
          const given = { ...input };
          delete given.askOptions;
          input = await actorPrompt("outcomes.boostCheck", this, {
            input: given,
            check,
            pools,
            currentShaken: shakenRules(this.actionDiceFundingSystem),
            message: view,
            esc: foundry.utils.escapeHTML,
            secret: true
          });
          if (!input) return null;
          delete input.askOptions;
        }
        return reviewed(
          approved => this.requestSecretBoost(message, input, approved ? approved.left - approved.cost : null),
          { request: true }
        );
      }
      if (!Object.keys(input).length || input.askOptions) {
        prepared = rollEvidence(projectedCard(message) ?? {});
        // The dialog shows the Shaken surcharge as it is now; a different one later must be seen before it is paid.
        preparedShaken = JSON.stringify(shakenRules(this.actionDiceFundingSystem));
        assertDamageNotStarted(this, message);
        const reason = blocked();
        if (reason) return refuseStep(reason);
        const check = message.flags.spycraft2,
          currentShaken = shakenRules(this.actionDiceFundingSystem),
          pools = availableCheckBonusPools(this.actionDiceFundingSystem, message, this.usagePeriods);
        const given = { ...input };
        delete given.askOptions;
        input = await actorPrompt("outcomes.boostCheck", this, {
          input: given,
          check,
          pools,
          currentShaken,
          message,
          esc
        });
        if (!input) return null;
        delete input.askOptions;
        if (!input.rollId) input.rollId = targetRollId;
      }
      if (
        game.user?.isGM &&
        input.bonusPoolId &&
        errorDecisionPending(message.flags?.spycraft2 ?? {}) &&
        input.errorDeclined === undefined
      ) {
        if (prepared === null) {
          assertDamageNotStarted(this, message);
          const reason = blocked();
          if (reason) return refuseStep(reason);
          prepared = rollEvidence(message.flags?.spycraft2 ?? {});
          preparedShaken = JSON.stringify(shakenRules(this.actionDiceFundingSystem));
        }
        const decision = await actorPrompt("outcomes.boostCheck2", this);
        if (!decision) return null;
        input = { ...input, errorDeclined: !!decision.errorDeclined };
        askedErrorDecision = true;
      }
      const work = async () => {
        await reconcileRoll(message);
        assertDamageNotStarted(this, message);
        const reason = blocked();
        if (reason) return refuseStep(reason);
        const check = message.flags.spycraft2;
        const binding = resolveRollBinding(message, { rollId: input.rollId ?? targetRollId, check });
        if (!binding.eligible) {
          return refuseStep(loc`The selected roll on this card is no longer eligible for an action die.`);
        }
        const resolvedRollId = binding.rollId;
        if (
          !Array.isArray(check.rolls) &&
          typeof input.rollId === "string" &&
          input.rollId &&
          rollBindingId(message, { check }) !== resolvedRollId
        ) {
          return refuseStep(loc`This roll identity no longer matches the card.`);
        }
        const expected = rollEvidence(check);
        if (prepared !== null && expected !== prepared)
          throw new Refusal(loc`This result changed while the boost was being prepared. Review the current result.`);
        const currentShaken = shakenRules(this.actionDiceFundingSystem);
        if (preparedShaken !== null && JSON.stringify(currentShaken) !== preparedShaken)
          throw new Refusal(loc`The Shaken grade changed while preparing this boost. Review it again.`);
        // The GC answered the opponents' error decision in a dialog; if it was settled elsewhere meanwhile, that
        // answer no longer applies.
        if (askedErrorDecision && !errorDecisionPending(check))
          throw new Refusal(
            loc`The opponents' error decision was settled while this boost was being prepared. Review the current result.`
          );
        const plan = input.bonusPoolId
          ? checkBonusBoostPlan(this.actionDiceFundingSystem, message, {
              ...input,
              count: Number(input.count ?? 1),
              periods: this.usagePeriods
            })
          : actionDieBoostPlan(this.system, check, { ...input, count: Number(input.count ?? 1) });
        if (plan.blocked) return refuseStep(plan.reason);
        input = { ...input, ...surchargeFundingInput(input), rollId: resolvedRollId };
        const boostQuote =
          currentShaken.extraDice || input.surchargeAllocations !== undefined
            ? boostPaymentQuote(this, message, { ...input, count: plan.count, rollId: resolvedRollId })
            : null;
        const requiredOrdinary = boostQuote
          ? boostQuote.payments.filter(p => !p.bonusPoolId).reduce((sum, p) => sum + p.count, 0)
          : plan.bonusPoolId
            ? 0
            : plan.count;
        if (requireAffordable && requiredOrdinary > 0 && requiredOrdinary > (this.system.actionDice?.value ?? 0)) {
          return refuseStep(
            loc`Not enough action dice remain (${this.system.actionDice?.value ?? 0} left, need ${requiredOrdinary}). Use a logged GC correction if dice were missed.`
          );
        }
        const roll = await new Roll(plan.formula).evaluate();
        if (shakenRules(this.actionDiceFundingSystem).grade !== currentShaken.grade)
          throw new Refusal(loc`The Shaken grade changed while preparing this boost. Review it again.`);
        if (!resolveRollBinding(message, { rollId: resolvedRollId, check: message.flags?.spycraft2 }).eligible)
          throw new Refusal(loc`The selected roll on this card is no longer eligible for an action die.`);
        if (rollEvidence(message.flags?.spycraft2) !== expected)
          throw new Refusal(loc`The result changed during the action-die roll. Review it before retrying.`);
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
        if (requireAffordable) {
          const postQuote = boostQuote
            ? boostPaymentQuote(this, message, { ...input, count: fresh.count, rollId: resolvedRollId })
            : null;
          const postOrdinary = postQuote
            ? postQuote.payments.filter(p => !p.bonusPoolId).reduce((sum, p) => sum + p.count, 0)
            : fresh.bonusPoolId
              ? 0
              : fresh.count;
          if (postOrdinary > 0 && postOrdinary > (this.system.actionDice?.value ?? 0)) {
            throw new Refusal(
              loc`Not enough action dice remain (${this.system.actionDice?.value ?? 0} left, need ${postOrdinary}). Use a logged GC correction if dice were missed.`
            );
          }
        }
        if (boostQuote)
          return actorWorkflow("applyPaidCheckBoost", this, message, {
            check,
            expected,
            input,
            plan,
            roll,
            quote: boostQuote
          });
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
          row = rollRecord(
            this,
            message,
            {
              cost: plan.count,
              payments: [payment],
              allocations: [{ bonusPoolId: payment.bonusPoolId, count: payment.count, scope: "boost" }]
            },
            { purpose: "Check boost", plan, faces: roll.dice.map(d => d.total), details: { rollId: resolvedRollId } }
          ),
          paymentReceiptId = row.id;
        const next = {
          ...check,
          ...result,
          rollSpendBase: row.base,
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
        await applyRollSpend(this, row, async () => {
          if (plan.bonusPoolId && plan.bonusPoolId === check.requiredBonusPoolId)
            next.requiredBonusSpent = this.system.bonusActionDice?.[plan.bonusPoolId]?.remaining === 0;
          let restoreWeapon;
          try {
            restoreWeapon = await this.syncRollErrorEffect(next, message.uuid ?? message.id);
            await updateRollCard(message, check, next);
          } catch (error) {
            if (message.flags?.spycraft2?.lastBoostPayment?.id !== paymentReceiptId) {
              try {
                await restoreWeapon?.();
              } catch (rollback) {
                const failure = new AggregateError([error, rollback], loc`The boosted effect needs GC review.`, {
                  cause: rollback
                });
                failure.actionDiceSettlementReview = {
                  purpose: "Check boost effect",
                  messageUuid: message.uuid ?? message.id
                };
                throw failure;
              }
              throw error;
            }
          }
        });
        try {
          // To the people who can see the boosted card, and to the roller of a secret one.
          const audience = followUpAudience(message, [message.author?.id, game.user?.id]);
          await roll.toMessage(
            {
              ...audience.data,
              speaker: ChatMessage.getSpeaker({ actor: this }),
              flavor: message.blind
                ? loc`Action dice spent on your secret roll.`
                : loc`Spent ${plan.count} ${plan.bonusPoolId ? "bonus " : ""}action ${plan.count === 1 ? "die" : "dice"}${plan.bonusPoolId ? ` from ${foundry.utils.escapeHTML(plan.pool.label)}` : ""}; rolled ${plan.rolls} ${plan.rolls === 1 ? "die" : "dice"}. Added +${result.added} after modifiers${result.replaced ? loc` and Calculating` : ""}.`,
              // A record of the spend, not a step: the boosted card stays the one Alt+Enter presses.
              flags: { spycraft2: { boostReceipt: message.id } }
            },
            audience.options
          );
        } catch (error) {
          ui.notifications.warn(
            loc`The boost was applied to the original result, but its follow-up chat message couldn't be posted. The dice stay spent; check the original result before retrying.`
          );
        }
        return result;
      };
      return reviewed(() => this.applyCardBoost(message, work));
    }
    async applyCardBoost(message, work, donor = null) {
      const apply = async () => {
        const result = await work();
        if (result) await rememberDamageBoost(this, message, message.flags.spycraft2);
        return result;
      };
      const result = await spendOnCard(message, () =>
        withLimitedBoost(this, message, apply, { generous: !!donor, donor })
      );
      if (result) await actorWorkflow("recheckBoostedAttack", message);
      return result;
    }

    async boostWithGenerous(message, options = {}) {
      if (!this.isOwner || message.flags?.spycraft2?.actorUuid !== this.uuid) return null;
      if (message.blind && !game.user?.isGM) return refuse(loc`The GC resolves secret results.`);
      if (hiddenMissSettled(message.flags.spycraft2) && !game.user?.isGM) return refuse(hiddenMissBoostReason());
      if (errorDecisionPending(message.flags.spycraft2) && !game.user?.isGM)
        return refuse(loc`The GC must finish the opponents' error decision before this result can be boosted.`);
      const expected = rollEvidence(projectedCard(message)),
        expectedShaken = JSON.stringify(shakenRules(this.actionDiceFundingSystem)),
        expectedPaid = paidBoostSurcharge(this, message);
      let input = options;
      if (!Object.keys(input).length) {
        const donors = [...(game.actors ?? [])].filter(
          a => a.type === "agent" && a.uuid !== this.uuid && a.isOwner && a.system.coreClassIds?.includes("pointman")
        );
        const pools = bonusPoolOptions(donors, a =>
          unrestrictedBonusPools(a.actionDiceFundingSystem, a.usagePeriods).filter(p => p.available)
        );
        input = await actorPrompt("outcomes.boostWithGenerous", this, { expectedPaid, donors, pools, message, esc });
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
        await reconcileRoll(message);
        if (rollEvidence(message.flags.spycraft2) !== expected)
          return refuseStep(loc`This result changed while Generous was being prepared. Review the current result.`);
        assertDamageNotStarted(this, message);
        if (
          JSON.stringify(shakenRules(this.actionDiceFundingSystem)) !== expectedShaken ||
          paidBoostSurcharge(this, message) !== expectedPaid
        )
          throw new Refusal(
            loc`The teammate’s condition or previously paid surcharge changed. Confirm Generous again.`
          );
        let surcharge;
        try {
          surcharge = generousSurchargeQuote(this, message, {
            ...surchargeFundingInput(input),
            surchargeBonusPoolId: input.surchargeBonusPoolId ?? ""
          });
        } catch (error) {
          return refuseStepOrThrow(error);
        }
        let recipientPayment = null,
          donorCallbackStarted = false;
        const check = message.flags.spycraft2,
          funding = actionDiceFundingContext(rollFunding(donor.actionDiceFundingSystem), {
            bonusPoolId,
            periods: donor.usagePeriods
          });
        if (funding.blocked) return refuseStep(funding.reason);
        const plan = generousBoostPlan(funding.system, check, { ...input, sameActor: donor.uuid === this.uuid });
        if (plan.blocked) return refuseStep(plan.reason);
        const donorRow = rollRecord(
          donor,
          message,
          {
            cost: 1,
            payments: [
              {
                bonusPoolId,
                count: 1,
                die: plan.die,
                label: funding.label,
                paymentPath: funding.paymentPath,
                balance: funding.balance,
                afterBalance: funding.balance - 1,
                poolFingerprint: funding.poolFingerprint ?? null
              }
            ],
            allocations: [{ bonusPoolId, count: 1, scope: "boost" }]
          },
          { purpose: "Generous", plan, recipient: this }
        );
        const donate = async () => {
          const roll = await new Roll(plan.formula).evaluate();
          if (typeof message.updateSource === "function")
            await message.update({ ["flags.spycraft2.rollPayers." + donorRow.id]: donor.uuid });
          const donated = await applyRollSpend(
            donor,
            { ...donorRow, faces: roll.dice.map(d => d.total) },
            async payment => {
              donorCallbackStarted = true;

              if (
                JSON.stringify(shakenRules(this.actionDiceFundingSystem)) !== expectedShaken ||
                surcharge.payments.some(
                  p =>
                    p.bonusPoolId &&
                    actionDicePoolFingerprint(this.system.bonusActionDice?.[p.bonusPoolId]) !== p.poolFingerprint
                )
              )
                throw new Refusal(
                  loc`The receiving teammate’s condition or surcharge source changed during the donor roll.`
                );
              if (rollEvidence(message.flags.spycraft2) !== expected)
                throw new Refusal(loc`The target result changed during the donor roll. Review it before retrying.`);
              let currentFunding = {
                ...donor.actionDiceFundingSystem,
                actionDice: { ...donor.system.actionDice, value: 1 }
              };
              if (bonusPoolId) {
                const pool = donor.system.bonusActionDice?.[bonusPoolId];
                if (actionDicePoolFingerprint(pool) !== payment.poolFingerprint)
                  throw new Refusal(loc`The donor bonus grant changed during its roll.`);
                const fresh = actionDiceFundingContext(
                  {
                    ...rollFunding(donor.actionDiceFundingSystem),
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
                paymentReceiptId = donorRow.id;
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
                rollSpendBase: donorRow.base,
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
                await updateRollCard(message, check, next);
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
            }
          );
          if (!donorCallbackStarted) throw new Refusal(loc`The donor payment changed before Generous.`);
          return donated;
        };
        if (!surcharge.surcharge) return donate();
        return applyRollSpend(
          this,
          rollRecord(this, message, surcharge, {
            purpose: "Generous receiver surcharge",
            group: donorRow.id,
            details: {
              benefit: "checkBoost",
              boostCount: 0,
              surcharge: surcharge.surcharge,
              generousDonorUuid: donor.uuid,
              conditionGrade: surcharge.grade,
              evidenceBefore: expected
            }
          }),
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
          }
        );
      };
      return this.applyCardBoost(message, work, donor);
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
        throw new Refusal(
          loc`The original weapon is no longer on this character. Restore it before changing this attack.`
        );
      const currentError = () => ({
          state: weapon.system.errorState ?? "",
          source: weapon.system.errorStateByRoll ?? ""
        }),
        previousError = currentError();
      if (activated && previousError.state && previousError.source !== messageId)
        throw new Refusal(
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

    useCardAbility(message, ...args) {
      return withRollCard(this, message, async () => {
        await reconcileRoll(message);
        return this.useLimitedAbility(...args);
      });
    }
    async useCunningPlan(message, options = {}) {
      if (!this.isOwner || message.flags?.spycraft2?.actorUuid !== this.uuid) return null;
      if (message.blind && !game.user?.isGM) return refuse(loc`The GC resolves secret results.`);
      const expected = rollEvidence(projectedCard(message));
      try {
        cunningPlanCheck(this.system, projectedCard(message));
      } catch (e) {
        return refuseOrThrow(e);
      }
      if (!options.freeActionConfirmed) {
        const input = await actorPrompt("outcomes.useCunningPlan", this);
        if (!input?.freeActionConfirmed) return null;
      }
      return this.useCardAbility(
        message,
        "cunningPlan",
        async () => {
          const check = message.flags.spycraft2;
          if (rollEvidence(check) !== expected)
            throw new Refusal(loc`This roll changed before Cunning Plan. Review its current result.`);
          const next = cunningPlanCheck(this.system, check);
          if (typeof check.successConfirmed === "boolean") {
            await ensureNpcPrivateEvidence(next);
            Object.assign(next, adjudicateCheck(next, check.successConfirmed));
          }
          return commitErrorSyncedCheck(this, message, next);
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
      const expected = rollEvidence(projectedCard(message));
      let succeeded = options.succeeded,
        difficultyClass = options.difficultyClass;
      if (typeof succeeded !== "boolean") {
        // A damage save offers only the outcome supported by its recorded DC and final result.
        const save = message.flags.spycraft2.damageSave,
          total = Number(projectedCard(message).effectiveTotal);
        const savePreset =
          save && Number.isFinite(Number(save.dc)) && Number.isFinite(total)
            ? total >= Number(save.dc)
              ? "success"
              : "failure"
            : "";
        const input = await actorPrompt("outcomes.confirmCheckOutcome", this, { message, savePreset });
        if (!input) return null;
        if (!["success", "failure"].includes(input.outcome)) {
          ui.notifications.warn(loc`Choose the GC-confirmed outcome.`);
          return null;
        }
        succeeded = input.outcome === "success";
        difficultyClass = input.difficultyClass;
      }
      const work = async () => {
        await reconcileRoll(message);
        const check = message.flags?.spycraft2;
        if (!Number.isFinite(check?.rawTotal)) return refuseStep(loc`Choose a logged check result.`);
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
            return refuseStep(loc`The outcome must match the check's logged declared DC.`);
          difficultyClass = declared.dc;
        }
        if (!coverContact && check.gcPostHitDefense && succeeded !== check.attackResolution?.hit)
          return refuseStep(loc`The outcome must match the finalized GC Defense decision.`);
        if (
          !coverContact &&
          check.npcDefenseReroll &&
          (!check.attackResolution || succeeded !== check.attackResolution.hit)
        )
          return refuseStep(loc`Resolve this replacement against its NPC Defense before confirming its outcome.`);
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
          return refuseStep(loc`The pressure outcome must match its final result and logged Challenge DC.`);
        if (check.damageSave && succeeded !== check.effectiveTotal >= check.damageSave.dc)
          return refuseStep(loc`The confirmed outcome must match this damage save’s final result and logged DC.`);
        if (options.campaignDC) {
          const planned = campaignSkillDCPlan(check, { baseDC: options.campaignDC.baseDC });
          if (
            JSON.stringify(planned) !== JSON.stringify(options.campaignDC) ||
            planned.succeeded !== succeeded ||
            planned.dc !== difficultyClass
          )
            return refuseStep(loc`The campaign DC or result changed before resolution. Review the current check.`);
        }
        await ensureNpcPrivateEvidence(check);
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
        await commitErrorSyncedCheck(this, message, next);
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
              check: next
            });
            next = { ...next, sleepWake: wake };
            await message.update({ "flags.spycraft2.sleepWake": wake });
          } catch (error) {
            ui.notifications.warn(loc`Awareness outcome logged; waking needs review or retry: ${error.message}`);
          }
        }
        return next;
      };
      return queueCardResources([this], work, { messages: [message], throwBusy: options.throwBusy === true });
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
          throw new Refusal(loc`This result changed before the critical hit was declined.`);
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

    /**
     * The GC can resolve an owned opponent's payment; cross-client authority remains a separate workflow.
     * `stillAsked`, for a player's request (gc-relay.mjs), throws when the GC confirms after it ran out of time.
     */
    async activateCritical(message, options = {}) {
      if (!game.user?.isGM) return refuse(loc`Ask the GC to review and activate this critical from its card.`);
      assertDamageNotStarted(this, message, { allowCover: true });
      if (message.flags?.spycraft2?.npcDefensePending)
        return refuse(loc`Finish the NPC Defense decision before critical activation.`);
      if (!this.isOwner || message.flags?.spycraft2?.actorUuid !== this.uuid) return null;
      if (message.blind && !game.user?.isGM) return refuse(loc`The GC resolves secret results.`);
      // After the GC confirms a payment, the activation runs again against the result the GC saw, not a newer one.
      const { preferredPayerUuid, stillAsked, [CONFIRMED_PAYMENT]: confirmed, ...activationOptions } = options;
      const expected = confirmed?.evidence ?? rollEvidence(projectedCard(message));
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
        const check = projectedCard(message),
          others = present.length ? present : owned;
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
          poolOptions = bonusPoolOptions(fundingActors, a =>
            unrestrictedBonusPools(a.actionDiceFundingSystem, a.usagePeriods).filter(p => p.available)
          );
        const threatPoolOptions = bonusPoolOptions(fundingActors, a =>
          availableThreatBonusPools(a.actionDiceFundingSystem, message, a.usagePeriods)
        );
        const errorOnly = check.errorConfirmed && !check.threatConfirmed,
          // The GC's dice pay for an error as an agent's opponent; an NPC's own error is paid by its opponents, the agents.
          gcCanPay = game.user?.isGM && this.type !== "npc",
          defaultGC = errorOnly && gcCanPay;
        // The choices are checked inside the dialog, so a refusal names what to change and nothing is lost.
        const critical = { form: null };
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
        input = await actorPrompt("outcomes.activateCritical", this, {
          defaultGC,
          errorOnly,
          check,
          esc,
          message,
          damageRolled,
          payers,
          threatPoolOptions,
          poolOptions,
          fundingActors,
          critical,
          splitFrom,
          preferredPayerUuid
        });
        if (!input) {
          globalThis.ui?.notifications?.info?.(
            loc`No critical activated. The card remains open; no action dice were spent.`
          );
          return null;
        }
        // Nothing is written yet; from here on the activation runs to its end.
        stillAsked?.();
        input.splitFunding = splitFrom(input);
        paymentReviewed = true;
      }
      try {
        input = applyCriticalChoice(message.flags.spycraft2, input);
      } catch (error) {
        return refuseOrThrow(error);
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
      const usesGrant =
        !useGC &&
        !!(
          bonusPoolId ||
          (surchargeBonusPoolId && surchargeBonusPoolId !== "same") ||
          (Array.isArray(allocations) && allocations.some(p => p?.bonusPoolId))
        );
      const expectedShaken = useGC ? null : JSON.stringify(shakenRules(payer.actionDiceFundingSystem));
      const work = async () => {
        await reconcileRoll(message);
        const reviews = [...pendingReviews(this), ...(payer && payer !== this ? pendingReviews(payer) : [])];
        if (
          cardEntries(message).some(
            ({ entry }) =>
              entry.awaitingCard === "criticalActivation" &&
              (missingRollBenefit(entry, message.flags.spycraft2) ||
                (entry.state === "reviewed" && entry.benefitRemains))
          ) ||
          reviews.some(
            r =>
              r.messageUuid &&
              r.messageUuid === (message.uuid ?? message.id) &&
              ["School of Hard Knocks credit", "Critical activation"].includes(r.purpose)
          )
        )
          return refuseStep(loc`Review this card’s interrupted activation before repeating it.`);
        if (!useGC && JSON.stringify(shakenRules(payer.actionDiceFundingSystem)) !== expectedShaken)
          throw new Refusal(loc`The Shaken condition changed. Review this payment again.`);
        if (npcSuccess && useGC && !npcCriticalAllowed())
          return refuseStep(
            loc`The NPC's critical-enabling quality changed before payment. Review its current profile.`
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
            throw new Refusal(loc`The critical effect cost or Jinx source changed before activation.`);
        };
        if (plan.cost && !allocations?.length && (useGC || bonusPoolId)) {
          const funding = useGC
            ? { blocked: false, balance: gcDiceStatus().value }
            : actionDiceFundingContext(rollFunding(payer.actionDiceFundingSystem), {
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
          throw new Refusal(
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
          return refuseOrThrow(error);
        }
        const spendsLastDie = paymentQuote?.payments.some(p => !p.bonusPoolId && p.afterBalance === 0 && p.count > 0);
        if (
          quotedPayment?.cost > 0 &&
          game.user?.isGM &&
          // A confirmation given in a dialog covers only the payment it showed: a changed one is asked about again.
          !(
            input.opponentPaymentConfirmed &&
            (!confirmed || confirmed.payment === criticalPaymentFingerprint(payer, quotedPayment))
          ) &&
          !paymentReviewed &&
          (payer.uuid !== this.uuid || spendsLastDie)
        ) {
          // The GC confirms with nothing locked: the activation runs again once they agree. Only a call that brought
          // its own choices gets here (an answered activation dialog already counts as the review), so running again
          // with the same options repeats the same choices. Nothing above has written anything yet.
          return { [CONFIRM_PAYMENT]: { quotedPayment, plan, payer } };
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
            throw new Refusal(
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
                  "system.actionDice.value": this.system.actionDice.value + gain.units,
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
        const pay = async () => {
          if (!useGC && Number.isSafeInteger(plan.maximumCost)) {
            const quote = shakenActionDieCost(payer.actionDiceFundingSystem, { baseCost: plan.cost });
            if (!quote.blocked && quote.cost > plan.maximumCost)
              throw new Refusal(
                loc`The complete payment exceeds the campaign's ${plan.maximumCost}-die limit for this skill error.`
              );
          }
          if (useGC && plan.cost)
            return spendGCDice(plan.cost, perform, {
              purpose: "Critical activation",
              messageUuid: message.uuid ?? message.id
            });
          if (!useGC) {
            if (!paymentQuote.cost) return perform();
            const row = rollRecord(payer, message, paymentQuote, {
              id: paymentReceiptId,
              purpose: "Critical activation",
              details: {
                benefit: plan.kind === "success" ? "criticalSuccess" : "criticalFailure",
                surcharge: paymentQuote.surcharge,
                actingActorUuid: this.uuid,
                kind: plan.kind,
                ...(jinxReservation ? { limitedUseSettlement: [jinxReservation.settlement] } : {})
              }
            });
            if (payer.uuid !== this.uuid && typeof message.updateSource === "function")
              await message.update({ ["flags.spycraft2.rollPayers." + row.id]: payer.uuid });
            return applyRollSpend(payer, row, perform, { grantHeld: usesGrant });
          }
          return perform();
        };
        if (plan.jinx)
          return actorWorkflow(
            "withJinxReservation",
            payer,
            plan,
            message,
            reservation => {
              jinxReservation = reservation;
              return pay();
            },
            { validateCost: validateJinxCost, paymentId: paymentReceiptId }
          );
        return pay();
      };
      // A critical has a single winner. Refresh the source card after acquiring the acting character’s rule scope.
      const activate = () => actorWorkflow("queueCriticalActivation", this, payer, message, work);
      const result = await spendOnCard(message, () =>
        withRollCard(this, message, () => (usesGrant ? writeGrantBalance(payer, activate) : activate()))
      );
      const confirm = result?.[CONFIRM_PAYMENT];
      if (!confirm) return result;
      const agreed = await actorPrompt("outcomes.activateCritical2", this, confirm);
      if (!agreed) return null;
      if (rollEvidence(message.flags.spycraft2) !== expected)
        return refuse(loc`The result changed while payment was being confirmed. Review the card and try again.`);
      return this.activateCritical(message, {
        ...activationOptions,
        opponentPaymentConfirmed: true,
        [CONFIRMED_PAYMENT]: {
          payment: criticalPaymentFingerprint(confirm.payer, confirm.quotedPayment),
          evidence: expected
        },
        preferredPayerUuid
      });
    }

    async finishCheck(message, options = {}) {
      if (!this.isOwner || message.flags?.spycraft2?.actorUuid !== this.uuid) return null;
      if (message.blind && !game.user?.isGM) return refuse(loc`The GC resolves secret results.`);
      const check = projectedCard(message);
      if (check.gearAttempt) return actorWorkflow("finishGearAcquisition", this, message, options);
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
      const expected = rollEvidence(projectedCard(message));
      return queueCardResources(
        [this],
        async () => {
          await reconcileRoll(message);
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
            // Closed by the GC's Narrate: only such a card can be reopened.
            ...(options.narrate === true && narratedCard(current) && game.user?.isGM
              ? {
                  "flags.spycraft2.narrated": true,
                  // Why a card closed by itself (module/apps/auto-close.mjs), in the same write.
                  ...(typeof options.closedBy === "string" ? { "flags.spycraft2.closedBy": options.closedBy } : {})
                }
              : {}),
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

    /**
     * Leave a spend on the roller's own card for the GC's client to make (applySecretBoosts): a secret roll, or one
     * whose error decision is still open. Nothing is paid
     * here; the dice are spent when it is applied, and a request that cannot be applied costs nothing.
     */
    async requestSecretBoost(message, input = {}, poolFloor = null) {
      const reason = secretBoostRefusal(this, message);
      if (reason) return refuse(reason);
      const count = Number(input.count ?? 1);
      if (!Number.isInteger(count) || count < 1) return refuse(loc`Choose at least one action die.`);
      const id =
          globalThis.foundry?.utils?.randomID?.() ?? `boost-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        request = {
          input: secretBoostInput({ ...input, count }),
          userId: game.user?.id ?? "",
          at: Date.now(),
          // The lowest pool the roller agreed to in the empty-pool review, when one was shown.
          ...(Number.isSafeInteger(poolFloor) ? { poolFloor } : {}),
          // The Shaken surcharge the roller agreed to: a different one when the GC's client makes it costs nothing.
          shaken: JSON.stringify(shakenRules(this.actionDiceFundingSystem))
        };
      await message.update({ [`flags.spycraft2.secretBoostRequests.${id}`]: request });
      ui.notifications?.info?.(
        message.blind
          ? loc`Sent to the GC: the dice are spent and rolled as soon as the GC's table applies it.`
          : loc`Waiting for the GC's error decision: the dice are spent and rolled once it is settled.`
      );
      return { requested: id };
    }

    /**
     * The roller takes back their own spends still waiting on this card. Nothing was paid for them; a spend the GC's
     * client has already taken off the card to make is not stopped by this.
     */
    async withdrawWaitingBoosts(message) {
      const userId = game.user?.id,
        check = message.flags?.spycraft2;
      if (!check || check.actorUuid !== this.uuid) return refuse(loc`Choose a logged roll made by this actor.`);
      const mine = secretBoostRequests(check).filter(request => request.userId === userId);
      if (!mine.length) return refuse(loc`You have no spend waiting on this roll.`);
      await message.update(
        Object.fromEntries(mine.map(request => deletionEntry(`flags.spycraft2.secretBoostRequests.${request.id}`)))
      );
      return true;
    }

    /**
     * The roller tells the GC they are happy with this result. The card stays open: action dice can still be spent on
     * it until the GC narrates the outcome (p.61). Pressed again, it takes the mark back.
     */
    async markCheckHappy(message, happy = true) {
      const check = message.flags?.spycraft2;
      if (!check || check.actorUuid !== this.uuid || !(message.isAuthor || game.user?.isGM))
        return refuse(loc`Only the roller or the GC can mark this result.`);
      if (check.resolved || check.superseded) return refuse(loc`This result is already narrated or replaced.`);
      if (!narratedCard(check)) return refuse(loc`This card closes with Finish.`);
      await message.update({ "flags.spycraft2.happy": happy ? happyMark(check) : null });
      return true;
    }

    /**
     * The roller asks the GC to open their narrated card again (it closed before they were done with it). Nothing
     * changes on the roll: the GC reopens it or leaves it closed.
     */
    async askReopen(message) {
      const check = message.flags?.spycraft2;
      if (!check || check.actorUuid !== this.uuid || !message.isAuthor)
        return refuse(loc`Only the roller can ask to reopen this result.`);
      const blocked = reopenBlocked(check);
      if (blocked) return refuse(blocked);
      if (message.blind) return refuse(loc`Ask the GC at the table: a secret roll is reopened by the GC alone.`);
      if (check.reopenRequest) return refuse(loc`The GC already has your request.`);
      await message.update({
        "flags.spycraft2.reopenRequest": { userId: game.user?.id ?? "", at: Date.now() }
      });
      ui.notifications?.info?.(loc`Sent to the GC: the roll opens again if the GC agrees.`);
      return true;
    }

    /** The GC leaves a narrated card closed: the roller's request to reopen it is taken off. */
    async declineReopen(message) {
      if (!game.user?.isGM) return refuse(loc`Only the GC can answer a request to reopen.`);
      const check = message.flags?.spycraft2;
      if (!check?.reopenRequest || check.actorUuid !== this.uuid) return refuse(loc`No request to reopen is waiting.`);
      await message.update({ "flags.spycraft2.reopenRequest": null });
      return true;
    }

    /**
     * The GC opens a narrated card again, so action dice can be spent on it once more, while nothing has been settled
     * from its result (see `reopenBlocked`). A class bonus die forfeited at narration stays forfeited.
     */
    async reopenCheck(message) {
      if (!game.user?.isGM) return refuse(loc`Only the GC can reopen a narrated result.`);
      const check = message.flags?.spycraft2;
      if (!check || check.actorUuid !== this.uuid) return refuse(loc`Choose a logged roll made by this actor.`);
      const blocked = reopenBlocked(check, message);
      if (blocked) return refuse(blocked);
      assertDamageNotStarted(this, message);
      const expected = rollEvidence(check);
      return queueResources(
        [this],
        async () => {
          const current = message.flags.spycraft2;
          if (reopenBlocked(current, message) || rollEvidence(current) !== expected)
            return refuseStep(loc`This result changed before it could be reopened. Review the card.`);
          assertDamageNotStarted(this, message);
          await message.update({
            "flags.spycraft2.resolved": false,
            "flags.spycraft2.narrated": false,
            "flags.spycraft2.happy": null,
            "flags.spycraft2.closedBy": null,
            "flags.spycraft2.reopenRequest": null,
            // Opened again on purpose: it no longer closes by itself.
            "flags.spycraft2.keptOpen": true,
            flavor: checkFlavor({ ...current, resolved: false })
          });
          return true;
        },
        { messages: [message] }
      );
    }

    /** Better Luck Next Time: return the recorded dice once; the check already records the refund as made. */
    async settleBetterLuck(luck, message) {
      const patch = {
        ...(luck.ordinary ? { "system.actionDice.value": this.system.actionDice.value + luck.ordinary } : {}),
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
        throw new Refusal(loc`The GC reviews allocations of past combined Bright Idea uses.`);
      if (allocations === undefined && !status.automatic) {
        if (!game.user?.isGM) throw new Refusal(loc`Ask the GC to allocate past combined Bright Idea uses.`);
        if (status.legacyUsed === null)
          throw new Refusal(loc`Review the malformed old Bright Idea counter before allocation.`);
        const input = await actorPrompt("outcomes.migrateBrightIdeaUses", this, { status, esc });
        if (!input) return null;
        allocations = Object.fromEntries(
          status.sources.map((s, index) => [s.id, Number(input[`source_${index}`] ?? 0)])
        );
      }
      return queueResources([this], async () => {
        if (allocations !== undefined && !game.user?.isGM)
          throw new Refusal(loc`Only the GC may allocate the old combined uses.`);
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
            return refuseStepOrThrow(error);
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
        throw new Refusal(loc`The GC resolves Manual Adjustment for a secret check.`);
      const expected = rollEvidence(message.flags.spycraft2);
      let input = options;
      if (!Object.keys(input).length) {
        input = await actorPrompt("outcomes.useManualAdjustment", this);
        if (!input) return null;
      }
      manualAdjustmentPlan(this.system, message.flags.spycraft2, input);
      return this.useLimitedAbility(
        "manualAdjustment",
        async () => {
          const check = message.flags.spycraft2;
          if (rollEvidence(check) !== expected)
            throw new Refusal(
              loc`This result changed while Manual Adjustment was being declared. Review the current check.`
            );
          const plan = manualAdjustmentPlan(this.system, check, input),
            safe = { ...check, cannotError: true };
          await ensureNpcPrivateEvidence(safe);
          const next = {
            ...safe,
            ...adjudicateCheck(safe, true),
            manualAdjustment: plan,
            cannotErrorBeforeManual: !!check.cannotError
          };
          return commitErrorSyncedCheck(this, message, next);
        },
        { workflow: "manualAdjustment", messages: [message] }
      );
    }

    async recordHintResponse(options = {}) {
      if (this.type !== "agent" || !this.isOwner || !game.user?.isGM)
        throw new Refusal(loc`The GC records the hint response for an owned agent.`);
      let input = options;
      if (!input.outcome) {
        const sources = hintSources(this.system, [...this.items]);
        input = await actorPrompt("outcomes.recordHintResponse", this, { sources, esc, options });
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
          if (!game.user?.isGM) throw new Refusal(loc`Only the GC may record a hint response.`);
          if (getActionDieSettlementReview(this).needsReview)
            throw new Refusal(loc`Review the interrupted action-die settlement before recording another hint.`);
          const current = plan(),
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
                  "system.actionDice.value": this.system.actionDice.value + current.units,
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
      const expected = rollEvidence(projectedCard(message));
      let input = options;
      if (!input.resource) {
        const available = this.limitedUseStatus.filter(
          spec =>
            spec.workflow === "reroll" &&
            spec.remaining &&
            rerollEligibility(spec, projectedCard(message), {
              failed: true,
              criticalFailure: !!message.flags.spycraft2.criticalFailure
            })
        );
        if (!available.length) return refuse(loc`No available reroll ability applies to this check.`);
        input = await actorPrompt("outcomes.rerollCheck", this, { available, esc });
        if (!input) return null;
      }
      // Re-read and validate inside the spending queue, after any dialog or earlier click.
      return this.useCardAbility(
        message,
        input.resource,
        async (status, payment) => {
          const check = message.flags?.spycraft2,
            spec = this.system.limitedUses.find(entry => entry.id === input.resource);
          if (rollEvidence(check) !== expected)
            throw new Refusal(loc`This roll changed while the reroll was being prepared. Review the current result.`);
          validateAttributeDamageProof(this.system, check.attributeDamage ?? null, { checkKind: check.checkKind });
          if (!rerollEligibility(spec, check, input))
            throw new Refusal(loc`This ability cannot reroll the selected check in its current state.`);
          let privateNpc = check.npcPrivateKey
            ? (getNpcPrivateRollEvidence(message.id) ?? getNpcPrivateRollEvidence(check.npcPrivateKey) ?? null)
            : null;
          if (!privateNpc && check.npcPrivateSealed) {
            try {
              const res = await actorWorkflow("readNpcPrivateRoll", check.npcPrivateSealed);
              if (res?.status === "ok" && res.payload) privateNpc = res.payload;
            } catch {
              /* unavailable in isolated unit tests */
            }
          }
          if (check.npcPrivateKey && (!privateNpc?.rollData || !Object.keys(privateNpc.rollData).length)) {
            throw new Refusal(loc`Private NPC roll inputs are unavailable; cannot reroll this check safely.`);
          }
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
              throw new Refusal(
                loc`The reroll source, period or original check changed before the replacement was posted.`
              );
          };
          const pending = transferableCheckBonusPool(this.system, message, this.usagePeriods);
          const resources = [...(check.rerollResources ?? []), spec.id];
          const rerollReceiptId =
            globalThis.foundry?.utils?.randomID?.() ??
            "reroll-" + (this._rerollReceiptSequence = (this._rerollReceiptSequence ?? 0) + 1);
          let replacement;
          const rerollData = privateNpc?.rollData ?? check.rollData;
          const rerollOptions = {
            ...check,
            ...(privateNpc
              ? {
                  cap: privateNpc.cap ?? check.cap ?? null,
                  resultCeiling: privateNpc.resultCeiling ?? check.resultCeiling ?? null,
                  ...(privateNpc.breakdown ? { breakdown: privateNpc.breakdown } : {}),
                  ...(privateNpc.planModifiers ? { planModifiers: privateNpc.planModifiers } : {}),
                  ...(privateNpc.pipelineModifiers ? { pipelineModifiers: privateNpc.pipelineModifiers } : {}),
                  ...(privateNpc.npcSkillContext ? { npcSkillContext: privateNpc.npcSkillContext } : {}),
                  ...(privateNpc.sensoryConditions ? { sensoryConditions: privateNpc.sensoryConditions } : {})
                }
              : {}),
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
          };
          try {
            replacement = await this.rollCheck(check.formula, rerollData, rerollOptions);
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
              throw new Refusal(
                loc`The original result changed during the replacement roll. Review it before retrying.`
              );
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
