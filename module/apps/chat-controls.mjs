import { needsRollReview } from "../rules/action-die-payments.mjs";
import { cardEntries, projectBoosts } from "../rules/roll-ledger.mjs";
import {
  actionDieVoidRefusal,
  canVoidSpend,
  voidActionDieRoll,
  voidCardSpend
} from "../documents/actor/roll-spends.mjs";
import { ownUndoableSpends, undoOwnActionDie, undoOwnSpend } from "./owner-undo.mjs";
import { renderDamageResults } from "../rolls/damage-results.mjs";
import { esc } from "../html.mjs";
import { characterName, numberedName } from "../rules/token-numbers.mjs";
import { canRevealHiddenTargetTo, fillTargetNameSlot, isAttackTargetHidden } from "../rules/target-visibility.mjs";
import { resultHiddenFrom } from "../rolls/card-visibility.mjs";
export { renderDamageResults } from "../rolls/damage-results.mjs";
/**
 * Buttons under a posted check: the core outcome workflow (boost, confirm, critical, reroll, resolve) and the two
 * follow-ups a resolved check can still need. Rules that add their own button register it from their own module.
 *
 * `renderCheckControls` is the one chat hook: it asks the pipeline for the buttons and lays them out.
 * A button is translated through lang/*.json under SPYCRAFT.RollControl.<contributor id>; a contributor whose
 * button text varies (the grapple escape steps) is shown as it supplies it.
 *   placement "card"    — one row under the whole card
 *   placement "content" — one row inside the message body
 *   placement "plain"   — a button of its own under the card (the default)
 * Within a row, a control with emphasis "primary" (the card's next step) comes first and is styled as the main action;
 * "quiet" controls (closing the outcome) come last as small text buttons.
 */
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { automaticSkillSuccessSources, cunningPlanCheck, manualAdjustmentSource } from "../rules/class-checks.mjs";
import { rerollEligibility } from "../rules/limited-uses.mjs";
import { checkFlavor, checkCandidates, errorDecisionPending, viewerFlavor } from "../rules/outcomes.mjs";
import {
  markedHappy,
  narratedCard,
  reopenAsked,
  reopenBlocked,
  SECRET_ROLL_CONTROLS,
  secretBoostRequests,
  errorDecisionOpen
} from "../rules/narration.mjs";
import { shakenActionDieCost, shakenRules } from "../rules/shaken.mjs";
import { paidBoostSurcharge, resolveRollBinding, rollBindingId } from "../rules/boost-payments.mjs";
import { availableCheckBonusPools, availableThreatBonusPools } from "../rules/bonus-pools.mjs";
import { applyUndo } from "./undo.mjs";
import { actionDieBoostPlan, spendOrderApplying, spendOrderLimit, spendOrderOpen } from "../rules/action-dice.mjs";
import { applySpendOrder, withdrawSpendOrder } from "./spend-order.mjs";
import {
  STANDARD_CRITICAL_PRESETS,
  applyCriticalChoice,
  criticalFundingReason,
  criticalHitChoices,
  presetForTarget,
  quickCriticalHint
} from "../rules/critical-effects.mjs";
import { criticalPlan } from "../rules/criticals.mjs";
import { cleaveLegacyTargetEligible } from "../rules/cleave.mjs";
import { currentCampaignRules } from "../rules/gc/campaign.mjs";
import { skipDialog } from "./remembered-choices.mjs";
import { readSetting } from "../settings.mjs";
import { countNoun, loc } from "../i18n.mjs";
import { renderCheckGuidance } from "../rolls/chat-guidance.mjs";
import { tidyFormulaText } from "../rules/formula-text.mjs";
import { refuse } from "../error-notices.mjs";

rollPipeline.register({
  id: "temporaryShareControls",
  order: 9998.8,
  kinds: ["temporaryShare"],
  chatControls({ actor, check, message, user }) {
    const card = check.temporaryShare;
    if (!user?.isGM || !actor?.isOwner || !card?.id) return null;
    const live = actor.system.temporaryShares?.[card.ability],
      state = live?.id === card.id ? live.state : card.state;
    if (state === "withdrawn") return null;
    return [
      ...(["pending", "needsReview"].includes(state) && live?.id === card.id
        ? [
            {
              label: loc`Review shared-feat grants`,
              placement: "card",
              emphasis: "primary",
              run: () => actor.reviewTemporaryShare(card.ability, { grantId: card.id })
            }
          ]
        : []),
      {
        label: loc`Undo recipient grants`,
        placement: "card",
        run: () => actor.withdrawTemporaryShare(card.ability, { messageUuid: message.uuid })
      }
    ];
  }
});
import {
  confirmOpenHitFinish,
  confirmUnappliedFinish,
  confirmUnresolvedFinish,
  runChatAction
} from "./chat-action-feedback.mjs";
import { targetResponseControls, closedDamageTarget } from "./target-response.mjs";
import { damageHitCount } from "../documents/actor/damage-hits.mjs";
import { damageBoostEligibility } from "../rules/damage-types.mjs";
import { appliedDamageEntries, hiddenMissBoostReason, hiddenMissSettled } from "../rules/damage-application.mjs";
import { registerCardStepHooks } from "./keybindings.mjs";

/** The viewer rolled this check (or is the GC) and it carries a result. */
const ownsResult = ({ message, check, user }) => Number.isFinite(check.rawTotal) && (message.isAuthor || user.isGM);
/** Damage that has been applied is settled: boosting or confirming it any further would change nothing. */
const settledDamage = check =>
  check.checkKind === "damage" && (appliedDamageEntries(check).length > 0 || !!check.coverDamageFrozen);
const open = ctx =>
  ownsResult(ctx) &&
  !ctx.check.resolved &&
  !ctx.check.npcDefensePending &&
  !settledDamage(ctx.check) &&
  !closedDamageTarget(ctx.check);
const resolved = ctx => ownsResult(ctx) && !!ctx.check.resolved && !ctx.check.npcDefensePending;
const card = (label, run, emphasis) => [{ label, run, placement: "card", ...(emphasis ? { emphasis } : {}) }];
const content = (label, run) => [{ label, run, placement: "content" }];
const manualAdjustment = ({ actor, check }) =>
  check.checkKind === "skill" && manualAdjustmentSource(actor.system)?.skills.includes(check.skillKey);

/** A teammate who could give a Generous die: another agent this user owns with the Pointman core class. */
export function generousDonorExists(actor) {
  for (const a of globalThis.game?.actors ?? []) {
    if (a.type === "agent" && a.uuid !== actor.uuid && a.isOwner && a.system?.coreClassIds?.includes("pointman"))
      return true;
  }
  return false;
}

/** True during a surprise round or the first round of the active combat. */
export const openingRound = () => {
  const combat = globalThis.game?.combat;
  return !!combat?.started && Number(combat.round) <= 1;
};

/**
 * Bind an action-die expenditure to the specific eligible roll on a card (supporting multi-roll cards where
 * `check.rolls[]` lists individual rolls rather than relying on card identity alone).
 */
export function rollBindingOf(message, check = message?.flags?.spycraft2 ?? {}, { rollId } = {}) {
  return resolveRollBinding(message, { rollId, check });
}

/**
 * Dynamic Shaken I–IV 1-click boost quote via the shared `shakenActionDieCost` function (W3.2(a)).
 * Computes total cost (I: +0, II: +1, III: +2, IV: barred), charges surcharge once per benefit without rolling
 * surcharge dice, displays actual rolled dice for doubled-die abilities, and returns a disabled reason when
 * unaffordable or barred (never offering an "override at 0 dice").
 */
export function quickBoost(actor, check, message = null, { rollId } = {}) {
  const system = actor?.system ?? {};
  if (errorDecisionPending(check)) return null;
  const die = system.actionDice?.die ?? 4;
  const binding = rollBindingOf(message, check, { rollId });
  if (!binding.eligible) {
    return {
      die,
      rolls: 1,
      cost: 1,
      baseCost: 1,
      surcharge: 0,
      grade: 0,
      shakenLabel: "",
      affordable: false,
      blocked: true,
      disabled: loc`No eligible roll on this card can take an action die.`,
      label: loc`Spend 1 action die (+1d${die})`,
      rollId: binding.rollId,
      input: null
    };
  }
  let funding, shaken;
  try {
    funding = actor.actionDiceFundingSystem ?? system;
    shaken = shakenRules(funding);
  } catch {
    return null;
  }
  let surchargePaid = 0;
  if (message) {
    try {
      surchargePaid = paidBoostSurcharge(actor, message, { rollId: binding.rollId });
    } catch (error) {
      return {
        die,
        rolls: 1,
        cost: 1,
        baseCost: 1,
        surcharge: 0,
        grade: shaken.grade ?? 0,
        shakenLabel: shaken.label ?? "",
        affordable: false,
        blocked: true,
        disabled: error?.message || loc`Review this roll’s saved boost-payment evidence.`,
        label: loc`Spend 1 action die (+1d${die})`,
        rollId: binding.rollId,
        input: null
      };
    }
  }
  const costQuote = shakenActionDieCost(funding, { baseCost: 1, surchargePaid });
  const input = {
    count: 1,
    bonusPoolId: "",
    openingRound: openingRound(),
    calculating: (system.coreClassIds ?? []).includes("schemer"),
    rollId: binding.rollId
  };
  // Some abilities roll two dice for one spent (Accurate, Counterterrorist opening round): the button names the
  // actual rolled dice while surcharge dice are payment only and never rolled.
  let rolls = 1;
  try {
    const plan = actionDieBoostPlan(funding, check, input);
    if (!plan.blocked && Number.isSafeInteger(plan.rolls) && plan.rolls > 0) rolls = plan.rolls;
  } catch {
    /* keep 1 rolled die when blocked (e.g. Shaken IV) */
  }
  if (costQuote.blocked) {
    const label = shaken.spendingForbidden
      ? loc`Spend action die (+${rolls}d${die}), ${shaken.label}`
      : loc`Spend 1 action die (+${rolls}d${die})`;
    return {
      die,
      rolls,
      cost: null,
      baseCost: 1,
      surcharge: shaken.extraDice ?? 0,
      grade: shaken.grade ?? 0,
      shakenLabel: shaken.label ?? "",
      affordable: false,
      blocked: true,
      disabled: costQuote.reason,
      label,
      rollId: binding.rollId,
      input
    };
  }
  const available = Number(funding.actionDice?.value ?? system.actionDice?.value ?? 0);
  const affordable = Number.isFinite(available) && available >= costQuote.cost;
  const label =
    costQuote.surcharge > 0
      ? loc`Spend ${costQuote.cost} action dice (+${rolls}d${die}), ${shaken.label} +${costQuote.surcharge}`
      : loc`Spend 1 action die (+${rolls}d${die})`;
  const disabled = affordable
    ? ""
    : available < 1
      ? loc`No action dice left. Use a logged GC correction if dice were missed.`
      : costQuote.surcharge > 0
        ? loc`Need ${costQuote.cost} action dice (${shaken.label} +${costQuote.surcharge}), only ${available} left. Use a logged GC correction if dice were missed.`
        : loc`Need ${costQuote.cost} action dice, only ${available} left. Use a logged GC correction if dice were missed.`;
  return {
    die,
    rolls,
    cost: costQuote.cost,
    baseCost: 1,
    surcharge: costQuote.surcharge,
    surchargePaid,
    grade: costQuote.grade ?? 0,
    shakenLabel: shaken.label ?? "",
    affordable,
    blocked: false,
    disabled,
    label,
    rollId: binding.rollId,
    input
  };
}

/**
 * Revalidate roll eligibility, ownership, Shaken quote, and remaining dice immediately before charging (W3.2(a)).
 */
export function validateRollBoostEligibility(actor, message, { rollId, expectedCost } = {}) {
  if (!actor?.isOwner) {
    return { ok: false, reason: loc`You must own the actor spending action dice.` };
  }
  const liveCheck = message?.flags?.spycraft2;
  if (!liveCheck || liveCheck.actorUuid !== actor.uuid) {
    return { ok: false, reason: loc`Choose a logged roll made by this actor.` };
  }
  if (
    liveCheck.resolved ||
    liveCheck.superseded ||
    liveCheck.npcDefensePending ||
    liveCheck.actionDiceAllowed === false
  ) {
    return { ok: false, reason: loc`This roll can no longer take an action die.` };
  }
  if (liveCheck.checkKind === "damage") {
    const eligibility = damageBoostEligibility(liveCheck);
    if (!eligibility.allowed) return { ok: false, reason: eligibility.reason };
  }
  const binding = rollBindingOf(message, liveCheck, { rollId });
  const targetRollId = binding.rollId;
  if (!binding.eligible) {
    return { ok: false, reason: loc`The selected roll on this card is no longer eligible for an action die.` };
  }
  if (!Array.isArray(liveCheck.rolls) && rollId && rollBindingId(message, { check: liveCheck }) !== targetRollId) {
    return { ok: false, reason: loc`This roll identity no longer matches the card.` };
  }
  const live = quickBoost(actor, liveCheck, message, { rollId: targetRollId });
  if (!live || live.rollId !== targetRollId) {
    return { ok: false, reason: loc`This roll cannot be boosted right now.` };
  }
  if (!live.affordable || live.disabled) {
    return { ok: false, reason: live.disabled || loc`Not enough action dice remain for this boost.` };
  }
  if (Number.isSafeInteger(expectedCost) && live.cost !== expectedCost) {
    return {
      ok: false,
      reason: loc`The action-die cost changed (${expectedCost} → ${live.cost}). Review the card and try again.`
    };
  }
  return { ok: true, quote: live };
}

const cachedLimitedUses = ctx => (ctx._limitedUseStatus ??= ctx.actor.limitedUseStatus ?? []);
const cachedQuickBoost = ctx =>
  Object.hasOwn(ctx, "_quickBoost")
    ? ctx._quickBoost
    : (ctx._quickBoost = quickBoost(ctx.actor, ctx.check, ctx.message));

const core = (id, order, chatControls) => rollPipeline.register({ id, order, chatControls });

/* ---- A resolved check that still has something to complete ---- */

core("restraintEscapeControl", 9000, ctx => {
  const { message, check, actor, user } = ctx;
  if (!resolved(ctx) || !check.restraintEscape?.sourceSnapshot) return null;
  const receipt = actor.flags?.spycraft2?.restraintReleases?.[message.id];
  const review = actor.system.restraintReleaseReview;
  if (review?.needsReview && review.id === message.id) {
    return user.isGM ? content(loc`GC review grapple release`, () => actor.reviewRestraintRelease()) : null;
  }
  if (receipt?.movement?.state === "required") {
    return content(loc`Confirm escape movement`, () => actor.confirmRestraintEscapeMove(message));
  }
  if (!receipt && check.successConfirmed === true && !check.superseded && !check.criticalFailure) {
    return content(loc`Apply grapple escape benefit`, () => actor.applyRestraintEscape(message));
  }
  return null;
});

core("gearAcquisitionControl", 9010, ctx => {
  const { message, check, actor } = ctx;
  const receipt = check.gearAttempt?.settlement;
  const attempt = actor.system.missionReserves?.attempts?.[check.gearAttempt?.id];
  if (
    check.checkKind === "request" &&
    check.requestBenefit?.source?.automatic &&
    attempt?.automatic &&
    attempt.requestAbility === check.requestBenefit.id &&
    attempt.epoch === check.gearAttempt.epoch &&
    actor.isOwner &&
    (message.isAuthor || ctx.user.isGM)
  ) {
    if (check.superseded || (receipt && attempt.settlementId === receipt.id)) return null;
    if (!check.resolved)
      return [
        {
          ...card(loc`Resolve delivery`, () => actor.finishCheck(message), "primary")[0],
          labelKey: "SPYCRAFT.RollControl.ResolveDelivery"
        }
      ];
    if (receipt) return content("Complete acquisition record", () => actor.finishCheck(message));
    return null;
  }
  if (!resolved(ctx) || check.restraintEscape?.sourceSnapshot) return null;
  if (!receipt || check.superseded || attempt?.settlementId === receipt.id) return null;
  return content("Complete acquisition record", () => actor.finishCheck(message));
});

/* ---- A check whose outcome is still open: one row, in this order ---- */

core("cunningPlanControl", 9100, ctx => {
  const { message, check, actor } = ctx;
  if (!open(ctx)) return null;
  try {
    cunningPlanCheck(actor.system, check);
  } catch {
    return null;
  }
  if (!cachedLimitedUses(ctx).some(s => s.id === "cunningPlan" && s.remaining > 0)) return null;
  return card("Cunning Plan", () => actor.useCunningPlan(message));
});

// A flanking bonus the map or the dialog ticked stays a choice until the attack is resolved (p.341).
core("removeFlankingControl", 9105, ctx => {
  const { message, check, actor } = ctx,
    flanking = check.attackContext?.flanking;
  if (!open(ctx) || check.checkKind !== "attack" || !flanking?.declared || flanking.blocked || flanking.removed)
    return null;
  if (!(flanking.attackBonus > 0) || typeof check.successConfirmed === "boolean" || check.attackResolution) return null;
  return [
    {
      label: loc`Not flanking (−${flanking.attackBonus})`,
      hint: loc`Not flanking (−${flanking.attackBonus}): take the flanking bonus off this attack`,
      run: () => actor.removeFlanking(message),
      placement: "card",
      emphasis: "quiet"
    }
  ];
});

// "Not flanking" pressed by mistake: the bonus goes back while the attack is still open.
core("restoreFlankingControl", 9106, ctx => {
  const { message, check, actor } = ctx,
    flanking = check.flankingRestore?.check?.attackContext?.flanking;
  if (!open(ctx) || check.checkKind !== "attack" || !check.attackContext?.flanking?.removed || !flanking) return null;
  if (typeof check.successConfirmed === "boolean" || check.attackResolution) return null;
  return [
    {
      label: loc`Flanking after all (+${flanking.attackBonus})`,
      hint: loc`Flanking after all (+${flanking.attackBonus}): put the flanking bonus back on this attack`,
      run: () => actor.restoreFlanking(message),
      placement: "card",
      emphasis: "quiet"
    }
  ];
});

core("manualAdjustmentControl", 9110, ctx => {
  const { message, check, actor } = ctx;
  if (!open(ctx) || !manualAdjustment(ctx)) return null;
  if (check.successConfirmed !== false || check.criticalFailure || check.manualAdjustment) return null;
  return card("Manual Adjustment", () => actor.useManualAdjustment(message));
});

core("requiredBonusControl", 9120, ctx => {
  const { message, check, actor } = ctx;
  if (!open(ctx) || boostEnded(ctx) || !check.requiredBonusPoolId || check.requiredBonusSpent || check.criticalFailure)
    return null;
  return card(loc`Spend required class bonus die`, () =>
    actor.boostCheck(message, { bonusPoolId: check.requiredBonusPoolId, count: 1, askOptions: true, reviewPool: true })
  );
});

/** Indexed count of damage cards per source attack UUID, rebuilt only when `game.messages` changes. */
let damageIndexRef = null;
let damageIndexSize = -1;
let damageIndexLastId = null;
let damageIndexMap = null;
let damageIndexHooked = false;
function invalidateDamageIndex() {
  damageIndexRef = null;
  damageIndexSize = -1;
  damageIndexLastId = null;
  damageIndexMap = null;
}
function ensureDamageIndexHooks() {
  if (damageIndexHooked || !globalThis.Hooks?.on) return;
  damageIndexHooked = true;
  for (const h of ["createChatMessage", "updateChatMessage", "deleteChatMessage"]) Hooks.on(h, invalidateDamageIndex);
}
function damageCountIndex() {
  const messages = globalThis.game?.messages;
  if (!messages) return null;
  ensureDamageIndexHooks();
  const size = messages.size ?? messages.length ?? -1;
  const contents = messages.contents;
  const lastId = Array.isArray(contents) ? (contents[contents.length - 1]?.id ?? null) : null;
  if (
    damageIndexMap &&
    damageIndexRef === messages &&
    damageIndexSize === size &&
    damageIndexLastId === lastId &&
    size >= 0
  )
    return damageIndexMap;
  const map = new Map();
  for (const m of messages) {
    const sc = m?.flags?.spycraft2;
    if (sc?.checkKind === "damage" && sc.sourceAttack?.uuid) {
      map.set(sc.sourceAttack.uuid, (map.get(sc.sourceAttack.uuid) ?? 0) + 1);
    }
  }
  damageIndexRef = messages;
  damageIndexSize = size;
  damageIndexLastId = lastId;
  damageIndexMap = map;
  return map;
}
/** Whether any damage card answers this attack yet: a critical can no longer be activated once one does. */
const damageCardsOf = message => (message?.uuid ? (damageCountIndex()?.get(message.uuid) ?? 0) : 0);
const damageStarted = message =>
  message?.flags?.spycraft2?.damageApplicationStarted === true || damageCardsOf(message) > 0;

// A player's spend waits while the opponents may still activate the roll's error (p.62). The GC says they decline it
// here; the waiting spend is then made, with no other payment needed.
core("secretErrorDeclineControl", 9129, ctx => {
  const { message, check } = ctx;
  if (!(ctx.user ?? globalThis.game?.user)?.isGM) return null;
  if (check.resolved || check.superseded || !secretBoostRequests(check).length || !errorDecisionOpen(check))
    return null;
  return [
    {
      label: loc`Decline the error`,
      run: () => message.update({ "flags.spycraft2.errorActivationDeclined": true }),
      placement: "card",
      gcStep: true,
      hint: loc`Opponents do not activate this error; the roller's waiting spend is made`
    }
  ];
});

// The roller's "spend up to N if needed" order waits on the card for the DC. The GC applies it; the roller can take
// it back until then. Not on a secret roll's player view: the card there shows only its spend and done controls.
core("spendOrderControl", 9132, ctx => {
  const { message, check, actor } = ctx;
  const user = ctx.user ?? globalThis.game?.user;
  if (check.checkKind !== "skill" || actor?.type !== "agent") return null;
  const open = spendOrderOpen(check);
  // While the GC applies it the roller can still take it back; the GC's own button waits for that run to end.
  if (!open && !(spendOrderApplying(check) && !user?.isGM && !check.resolved && !check.superseded)) return null;
  const limit = spendOrderLimit(check);
  if (user?.isGM)
    return [
      {
        label: countNoun(limit, loc`Apply spend order (up to 1 die)…`, loc`Apply spend order (up to ${limit} dice)…`),
        placement: "card",
        gcStep: true,
        hint: loc`Enter the DC; the roller's action dice are spent one at a time until the total reaches it`,
        ...(errorDecisionOpen(check) ? { disabled: loc`Settle the opponents' error decision first.` } : {}),
        run: () =>
          applySpendOrder(message, actor, {
            boostInput: () =>
              quickBoost(actor, message.flags.spycraft2)?.input ?? {
                bonusPoolId: "",
                openingRound: openingRound(),
                calculating: (actor.system?.coreClassIds ?? []).includes("schemer")
              }
          })
      }
    ];
  if (!message?.isAuthor || message.blind) return null;
  return [
    {
      label: loc`Take back spend order`,
      placement: "card",
      emphasis: "quiet",
      hint: loc`Cancel your order to spend action dice on this roll; nothing has been spent for it`,
      run: () => withdrawSpendOrder(message)
    }
  ];
});

function quickAgentCritical(actor, check, message) {
  if (
    actor?.type !== "agent" ||
    check?.checkKind !== "attack" ||
    !check.threatConfirmed ||
    check.errorConfirmed ||
    check.criticalSuccess ||
    check.criticalFailure ||
    check.criticalDeclined ||
    check.resolved ||
    check.superseded ||
    check.npcDefensePending ||
    check.coverAwaiting?.basis?.directHits === 0 ||
    damageStarted(message)
  )
    return null;
  const preset = presetForTarget(check, criticalHitChoices(check, { targetOnly: true }));
  if (!preset || !STANDARD_CRITICAL_PRESETS.has(preset.id)) return null;
  const system = actor.system ?? {};
  const needsMostLethal =
    typeof check.attackContext?.vehicleMounted !== "boolean" &&
    (system.classOptionSelections ?? []).some(e => e.classId === "wheelman" && e.name === "Most Lethal");
  if (needsMostLethal || cleaveLegacyTargetEligible(system, check)) return null;
  let applied;
  try {
    applied = applyCriticalChoice(check, {
      kind: "success",
      preset: preset.id,
      beforeDamage: true,
      effectConfirmed: true
    });
  } catch {
    return null;
  }
  const fundingSystem = actor.actionDiceFundingSystem ?? system;
  const plan = criticalPlan(system, check, {
    ...applied,
    samePayer: true,
    available: Number.MAX_SAFE_INTEGER,
    campaignEffects: currentCampaignRules().effects
  });
  if (plan.blocked) return null;
  const priced = shakenActionDieCost(fundingSystem, { baseCost: plan.cost });
  if (priced.blocked) return null;
  const available = fundingSystem?.actionDice?.value ?? system.actionDice?.value ?? 0;
  if (priced.cost > 0 && (!Number.isSafeInteger(available) || available < priced.cost)) return null;
  const shaken = shakenRules(fundingSystem);
  return {
    preset,
    plan,
    cost: priced.cost,
    surcharge: priced.surcharge ?? 0,
    shakenLabel: shaken.label ?? "",
    hint: quickCriticalHint({
      presetId: preset.id,
      cost: priced.cost,
      surcharge: priced.surcharge ?? 0,
      shakenLabel: shaken.label ?? "",
      gcDice: false,
      swapped: readSetting("skipRollDialogs", false) === true
    })
  };
}

core("criticalControl", 9130, ctx => {
  const { message, check, actor } = ctx;
  if (actor.type === "agent" && !(ctx.user ?? globalThis.game?.user)?.isGM) return null;
  if (!open(ctx) || !(check.threatConfirmed || check.errorConfirmed)) return null;
  if (check.criticalSuccess || check.criticalFailure) return null;
  if (check.criticalDeclined && !check.errorConfirmed) return null;
  // Opponents who declined to make the error a critical have answered: it is not offered again.
  if (check.errorConfirmed && !check.threatConfirmed && check.errorActivationDeclined) return null;
  // An NPC's own threat is paid from the GC pool by its own button (module/apps/gc/npc-card-dice.mjs).
  if (actor.type === "npc" && !check.errorConfirmed) return null;
  // An agent's error is activated by the GC, who pays for it: the player who rolled has nothing to spend here.
  if (check.errorConfirmed && actor.type === "agent" && !(ctx.user ?? globalThis.game?.user)?.isGM) return null;
  // Once damage answers the attack its critical can no longer be activated, so the press is not offered.
  if (check.threatConfirmed && check.checkKind === "attack" && !check.errorConfirmed && damageStarted(message))
    return null;
  // The label names what is being activated; the dialog works out the cost from the chosen effect.
  const fundingSystem = actor.actionDiceFundingSystem ?? actor.system;
  const ownThreatShaken =
    actor.type === "agent" && check.threatConfirmed && !check.errorConfirmed
      ? { rules: shakenRules(fundingSystem), quote: shakenActionDieCost(fundingSystem, { baseCost: 1 }) }
      : null;
  const shakenSuffix =
    ownThreatShaken && !ownThreatShaken.quote.blocked && ownThreatShaken.quote.surcharge > 0
      ? ` (${ownThreatShaken.rules.label} +${ownThreatShaken.quote.surcharge})`
      : "";
  const label = check.threatConfirmed
    ? check.checkKind === "attack"
      ? `${loc`Activate critical hit…`}${shakenSuffix}`
      : `${loc`Activate critical success…`}${shakenSuffix}`
    : check.checkKind === "attack"
      ? loc`Activate critical miss… (an opponent pays)`
      : loc`Activate critical failure… (an opponent pays)`;
  // An attack's threat comes before its damage: activating it is the card's next step, since rolling damage first
  // gives it up.
  const quick = quickAgentCritical(actor, check, message);
  const controls = card(
    label,
    event => {
      const liveCheck = message.flags?.spycraft2 ?? check;
      const fast = skipDialog(event) ? quickAgentCritical(actor, liveCheck, message) : null;
      if (fast)
        return actor.activateCritical(message, {
          kind: "success",
          preset: fast.preset.id,
          beforeDamage: true,
          effectConfirmed: true
        });
      return actor.activateCritical(message);
    },
    check.checkKind === "attack" ? "primary" : undefined
  );
  let funding = criticalFundingReason(fundingSystem, check, {
    message,
    periods: actor.usagePeriods
  });
  if (!funding && ownThreatShaken) {
    if (ownThreatShaken.quote.blocked) {
      funding = ownThreatShaken.quote.reason;
    } else if (ownThreatShaken.quote.surcharge > 0) {
      const available = Number(fundingSystem?.actionDice?.value ?? 0);
      const hasBonus = availableThreatBonusPools(fundingSystem, message, actor.usagePeriods).some(p => p.available > 0);
      if (!hasBonus) {
        const candidates = [
          { baseCost: 1, preset: "" },
          ...criticalHitChoices(check, { targetOnly: true }).map(choice => ({
            baseCost: choice.baseCost ?? choice.cost,
            preset: choice.id
          }))
        ];
        let minCost = ownThreatShaken.quote.cost;
        for (const effect of candidates) {
          const plan = criticalPlan(fundingSystem, check, {
            ...effect,
            effect: "Critical effect",
            effectConfirmed: true,
            beforeDamage: true,
            available: Number.MAX_SAFE_INTEGER
          });
          if (plan.blocked) continue;
          const priced = shakenActionDieCost(fundingSystem, { baseCost: plan.cost });
          if (!priced.blocked && priced.cost < minCost) minCost = priced.cost;
        }
        if (available < minCost) {
          funding = loc`Need ${minCost} action dice (${ownThreatShaken.rules.label} +${ownThreatShaken.quote.surcharge}), only ${available} left. Use a logged GC correction if dice were missed.`;
        }
      }
    }
  }
  // A miss is activated by the other side: on a player's card that is the GC's step.
  if (controls[0]) {
    controls[0].gcStep = true;
    controls[0].gcOptional = true;
    if (!funding && quick?.hint) controls[0].hint = quick.hint;
  }
  if (funding) {
    controls[0].disabled = funding;
    delete controls[0].emphasis;
  }
  // Bloodbath (p.406): the threat is a critical hit unless the attacker pays a die to hold it back.
  if (actor.bloodbathPending?.(check))
    controls.push({
      label: loc`Decline the critical hit (1 action die)`,
      run: () => actor.declineCritical(message),
      placement: "card",
      emphasis: "quiet"
    });
  return controls;
});

/** Only agents carry action dice: an NPC's card has no boost of its own (the GC's dice are spent from the GC tools). */
// A player's boost of a miss settled against a hidden Defense is over (p.61); the GC may still correct the card.
/** A player looking at their own secret roll: only its spend and done controls, and nothing that names its result. */
const secretView = ({ message, user }) => !!message?.blind && !(user ?? globalThis.game?.user)?.isGM;
// What a secret roll's roller may do is judged only on what they can see: the card is theirs and not yet narrated or
// replaced. Nothing that follows from the hidden result (a hit, a miss, an error, a defense) may change it.
const secretOpen = ctx => ownsResult(ctx) && !ctx.check.resolved && !ctx.check.superseded;
const boostEnded = ({ check, user }) => hiddenMissSettled(check) && !(user ?? globalThis.game?.user)?.isGM;
// An attack whose damage has started is fixed (its result can no longer change), so it offers no boost either.
const attackDamageStarted = ({ actor, check, message }) =>
  check.checkKind === "attack" &&
  (!!check.damageApplicationStarted || !!check.coverDamageFrozen || (damageHitCount(actor, message) ?? 0) > 0);
const spendsActionDice = ctx => {
  if (Object.hasOwn(ctx, "_spendsActionDice")) return ctx._spendsActionDice;
  const { actor, check, user, message } = ctx;
  return (ctx._spendsActionDice =
    actor?.type === "agent" &&
    !boostEnded({ check, user }) &&
    !attackDamageStarted({ actor, check, message }) &&
    // A single attack's recorded hit gains nothing from a higher total: a player's die would be spent for nothing. A
    // fire action (Burst, Autofire) still can: its margin over Defense adds hits until damage starts.
    !(
      check.checkKind === "attack" &&
      check.attackResolution?.hit === true &&
      !check.attackContext?.fireAction &&
      !(user ?? globalThis.game?.user)?.isGM
    ) &&
    check.actionDiceAllowed !== false &&
    // Enforce all 16 banned damage types and the 1-die-per-damage-result limit (pp.61, 333–340).
    damageBoostEligibility(check).allowed);
};

core("quickBoostControl", 9139, ctx => {
  const { message, actor } = ctx;
  // A secret roll keeps to the dialog: a one-click button that came and went would hint at the hidden result.
  if (!open(ctx) || !spendsActionDice(ctx) || secretView(ctx)) return null;
  const quick = cachedQuickBoost(ctx);
  if (!quick) return null;
  const compactLabel =
    quick.cost === null && quick.shakenLabel
      ? loc`${quick.shakenLabel} (+${quick.rolls}d${quick.die})`
      : quick.surcharge > 0
        ? loc`${quick.cost} dice, ${quick.shakenLabel}`
        : loc`1 die (+${quick.rolls}d${quick.die})`;
  if (!quick.affordable || quick.disabled) {
    return [
      {
        label: quick.label,
        compactLabel,
        placement: "card",
        disabled: quick.disabled || loc`Not enough action dice remain.`,
        run: () => null
      }
    ];
  }
  const [control] = card(quick.label, () => {
    const checkNow = validateRollBoostEligibility(actor, message, {
      rollId: quick.rollId,
      expectedCost: quick.cost
    });
    if (!checkNow.ok) return refuse(checkNow.reason);
    return actor.boostCheck(message, {
      ...checkNow.quote.input,
      rollId: checkNow.quote.rollId,
      requireAffordable: true
    });
  });
  return [{ ...control, compactLabel }];
});

core("boostControl", 9140, ctx => {
  const { message, actor } = ctx;
  // On a secret roll the spend is a request the GC's client makes: offered whatever the hidden result is.
  if (secretView(ctx))
    return secretOpen(ctx) && actor?.type === "agent" && ctx.check.actionDiceAllowed !== false
      ? card(loc`Spend action dice…`, () => actor.boostCheck(message, { reviewPool: true }))
      : null;
  if (open(ctx) && actor?.type === "agent" && boostEnded(ctx))
    return [{ label: loc`Spend action dice…`, placement: "card", disabled: hiddenMissBoostReason(), run: () => null }];
  if (!open(ctx) || !spendsActionDice(ctx)) return null;
  // While the opponents decide on the error the spend is chosen now and made once they have (p.62).
  if (errorDecisionOpen(ctx.check) && !(ctx.user ?? globalThis.game?.user)?.isGM)
    return [
      {
        label: loc`Spend action dice…`,
        placement: "card",
        hint: loc`The opponents first decide on this error; your spend is made as soon as they have`,
        run: () => actor.boostCheck(message, { reviewPool: true })
      }
    ];
  const quick = cachedQuickBoost(ctx);
  const binding = quick ? { rollId: quick.rollId, eligible: !quick.blocked } : rollBindingOf(message, ctx.check);
  const dialogRollId = binding.rollId;
  // When Shaken IV or review bars all spending, the disabled 1-click button already explains why.
  if (quick?.blocked) return null;
  // With an affordable one-click spend beside it, the full dialog is that button's "more" half.
  if (quick?.affordable)
    return [
      {
        label: "▾",
        hint: loc`More ways to spend action dice on this roll`,
        run: () => actor.boostCheck(message, { rollId: dialogRollId, askOptions: true, requireAffordable: true }),
        placement: "card",
        split: true
      }
    ];
  // When ordinary dice cannot cover the boost, never offer an "override at 0 dice": only expose the dialog split
  // if the agent holds an eligible bonus action-die pool that could still fund the boost.
  const funding = actor.actionDiceFundingSystem ?? actor.system ?? {};
  let hasBonusPool = false;
  try {
    hasBonusPool = availableCheckBonusPools(funding, message, actor.usagePeriods).some(pool => pool.available > 0);
  } catch {
    /* default false */
  }
  if (quick) {
    if (!hasBonusPool) return null;
    return [
      {
        label: "▾",
        hint: loc`Spend an eligible bonus action-die pool on this roll`,
        run: () => actor.boostCheck(message, { rollId: dialogRollId, askOptions: true, requireAffordable: true }),
        placement: "card",
        split: true
      }
    ];
  }
  // When quickBoost() returned null (e.g. errorDecisionPending for the GC), still enforce roll binding, Shaken IV,
  // and ordinary/bonus affordability instead of exposing an enabled spend button at 0 dice or under Shaken IV.
  if (!binding.eligible) {
    return [
      {
        label: loc`Spend action dice…`,
        placement: "card",
        disabled: loc`No eligible roll on this card can take an action die.`,
        run: () => null
      }
    ];
  }
  let surchargePaid;
  try {
    surchargePaid = paidBoostSurcharge(actor, message, { rollId: dialogRollId });
  } catch (error) {
    return [
      {
        label: loc`Spend action dice…`,
        placement: "card",
        disabled: error?.message || loc`Review this roll’s saved boost-payment evidence.`,
        run: () => null
      }
    ];
  }
  const quote = shakenActionDieCost(funding, { baseCost: 1, surchargePaid });
  if (quote.blocked) {
    return [{ label: loc`Spend action dice…`, placement: "card", disabled: quote.reason, run: () => null }];
  }
  const available = Number(funding.actionDice?.value ?? actor.system?.actionDice?.value ?? 0);
  if (available < quote.cost && !hasBonusPool) {
    const shaken = shakenRules(funding);
    const reason =
      available < 1
        ? loc`No action dice left. Use a logged GC correction if dice were missed.`
        : quote.surcharge > 0
          ? loc`Need ${quote.cost} action dice (${shaken.label} +${quote.surcharge}), only ${available} left. Use a logged GC correction if dice were missed.`
          : loc`Need ${quote.cost} action dice, only ${available} left. Use a logged GC correction if dice were missed.`;
    return [{ label: loc`Spend action dice…`, placement: "card", disabled: reason, run: () => null }];
  }
  return [
    {
      label: loc`Spend action dice…`,
      placement: "card",
      run: () => actor.boostCheck(message, { rollId: dialogRollId, askOptions: true, requireAffordable: true })
    }
  ];
});

core("generousControl", 9150, ctx => {
  const { message, check, actor } = ctx;
  if (!open(ctx) || !spendsActionDice(ctx) || check.generousBoost || !generousDonorExists(actor)) return null;
  if (errorDecisionPending(check) && !(ctx.user ?? globalThis.game?.user)?.isGM) return null;
  return card("Generous teammate die", () => actor.boostWithGenerous(message));
});

core("rerollControl", 9160, ctx => {
  const { message, check, actor } = ctx;
  if (!open(ctx) || check.checkMethod !== "roll") return null;
  const outcome = { failed: true, criticalFailure: !!check.criticalFailure };
  const baseUses = actor.system?.limitedUses;
  if (Array.isArray(baseUses) && !baseUses.some(spec => rerollEligibility(spec, check, outcome))) return null;
  if (!cachedLimitedUses(ctx).some(spec => spec.remaining && rerollEligibility(spec, check, outcome))) return null;
  return card("Reroll with ability", () => actor.rerollCheck(message));
});

core("confirmControl", 9170, ctx => {
  const { message, check, actor } = ctx;
  if (!open(ctx)) return null;
  const candidates = checkCandidates(check);
  const needed =
    candidates.error ||
    candidates.threat ||
    candidates.triumph ||
    automaticSkillSuccessSources(actor.system, check).length > 0 ||
    manualAdjustment(ctx);
  if (!needed) return null;
  if (check.checkKind === "attack") {
    // An attack's hit or miss is settled against the target's Defense: once that is done there is nothing to confirm,
    // and before it the GC confirms, so a player is never offered to call their own attack a hit.
    if (typeof check.successConfirmed === "boolean" || check.attackResolution) return null;
    if (!(ctx.user ?? globalThis.game?.user)?.isGM)
      return [
        {
          label: loc`Waits for the GC to confirm`,
          compactLabel: loc`Awaits GC`,
          labelKey: "SPYCRAFT.RollControl.confirmWaitsForGC",
          placement: "card",
          disabled: loc`An attack's result is settled by the GC against the target's Defense, threat or error included.`,
          run: () => null
        }
      ];
  }
  return card("Confirm result", () => actor.confirmCheckOutcome(message));
});

/**
 * Closing the outcome is a minor step. An attack waiting to be resolved against a Defense does not offer it: closing
 * it first would leave no way to roll the damage from the card.
 */
export const awaitingAttackResolution = check =>
  check.checkKind === "attack" &&
  !check.attackResolution &&
  check.successConfirmed === undefined &&
  !check.criticalFailure &&
  check.attackContext?.fireAction?.action !== "strafe";

/** A damage card whose shot struck cover first: the GC's cover review is still to settle what gets through. */
const coverReviewOpen = check => {
  if (check.checkKind !== "damage" || !check.sourceAttack?.uuid) return false;
  try {
    const attack = globalThis.fromUuidSync?.(check.sourceAttack.uuid)?.flags?.spycraft2;
    return !!attack?.coverAwaiting && attack.coverInterception?.state !== "complete";
  } catch {
    return false;
  }
};

/** The roller's mark that this result can be narrated, or its undo. */
function happyControl(ctx) {
  const happy = markedHappy(ctx.check);
  return [
    {
      label: happy ? loc`Not done yet` : loc`I'm done`,
      labelKey: happy ? "SPYCRAFT.RollControl.notHappy" : "SPYCRAFT.RollControl.happy",
      run: () => ctx.actor.markCheckHappy(ctx.message, !happy),
      placement: "card",
      emphasis: "quiet",
      hint: happy
        ? loc`Take back the mark: the GC sees this roll as still in play`
        : loc`Tell the GC this result can be narrated; you can still spend action dice until they do`
    }
  ];
}

// The roller can take back their own spends still waiting on the card: nothing has been paid for them yet. Not on a
// secret roll: how long a spend waits there depends on the hidden result, so a button that stayed would show it.
core("withdrawBoostControl", 9141, ctx => {
  const { message, actor, check } = ctx;
  const user = ctx.user ?? globalThis.game?.user;
  if (!message?.isAuthor || message.blind || user?.isGM || check.resolved || check.superseded) return null;
  const mine = secretBoostRequests(check).filter(request => request.userId === user?.id);
  if (!mine.length) return null;
  return [
    {
      label: loc`Take back waiting spend`,
      placement: "card",
      emphasis: "quiet",
      hint: loc`Cancel the action dice you asked to spend here; nothing has been paid for them yet`,
      run: () => actor.withdrawWaitingBoosts(message)
    }
  ];
});

core("rollAgainControl", 9178, ctx => {
  const { actor, check, message, user } = ctx;
  const replay = check?.skillRollReplay;
  if (check?.checkKind !== "skill" || !replay?.skillKey || !actor?.isOwner || (!message?.isAuthor && !user?.isGM))
    return null;
  if (typeof actor.rollSkill !== "function") return null;
  return [
    {
      label: loc`Roll again`,
      emphasis: "quiet",
      placement: "card",
      tooltip: loc`Open this check again with the same choices (Shift-click: roll immediately)`,
      run: event => {
        const wasBlind = Boolean(message?.blind || replay.secret);
        const wasPrivateWhisper = Array.isArray(message?.whisper) && message.whisper.length > 0 && !wasBlind;
        const canQuickReplay =
          skipDialog(event) &&
          !wasPrivateWhisper &&
          (replay.method || "roll") === "roll" &&
          replay.overrideRuleBlocks !== true;
        const draft = {
          ...replay,
          ...(wasBlind ? { secret: true } : {})
        };
        const preservedRollMode = wasBlind ? "blindroll" : wasPrivateWhisper ? check.rollMode || "gmroll" : undefined;
        return actor.rollSkill(replay.skillKey, replay.ability || null, {
          source: "card",
          initialCheck: replay.check,
          ...(preservedRollMode ? { rollMode: preservedRollMode } : {}),
          ...(canQuickReplay
            ? {
                quick: true,
                check: replay.check,
                ability: replay.ability || undefined,
                ...(replay.abilityOverride ? { abilityOverride: true } : {}),
                focus: replay.focus || "",
                focusAnswered: true,
                modifier: replay.modifier || 0,
                ...(wasBlind ? { secret: true, rollMode: "blindroll" } : {}),
                ...(replay.customMode ? { customMode: replay.customMode } : {}),
                ...(replay.baseErrorOverride !== null && replay.baseErrorOverride !== undefined
                  ? { baseErrorOverride: replay.baseErrorOverride }
                  : {}),
                improvisedNote: replay.improvisedNote || ""
              }
            : { draft, preserveMethod: true })
        });
      }
    }
  ];
});

core("finishControl", 9180, ctx => {
  if (secretView(ctx)) return secretOpen(ctx) && narratedCard(ctx.check) ? happyControl(ctx) : null;
  // A damage card waiting on the cover review is not closed from here: closing it would skip that step.
  if (
    !ownsResult(ctx) ||
    ctx.check.resolved ||
    ctx.check.npcDefensePending ||
    (ctx.check.checkKind === "damage" && appliedDamageEntries(ctx.check).length) ||
    awaitingAttackResolution(ctx.check) ||
    coverReviewOpen(ctx.check)
  )
    return null;
  if (narratedCard(ctx.check) && !ctx.user?.isGM) return happyControl(ctx);
  // An attack with no hit or miss recorded is closed only once the player says so: Finish cannot be undone here.
  const unresolved = ctx.check.checkKind === "attack" && !ctx.check.attackResolution;
  // A player's damage card still waiting to be applied asks too: closing it drops the GC's waiting step.
  const unapplied = ctx.check.checkKind === "damage" && !ctx.user?.isGM;
  // A hit with no damage rolled yet, or a critical still to decide, would lose that step: Finish asks first.
  const check = ctx.check,
    hits = Math.max(1, check.attackResolution?.hits || 1),
    // Counted as the card's Roll damage counts them: a Burst's later hits are still waiting after the first card.
    rolled = check.checkKind === "attack" ? (damageHitCount(ctx.actor, ctx.message) ?? damageCardsOf(ctx.message)) : 0,
    hitsLeft = check.checkKind === "attack" && check.attackResolution?.hit === true ? Math.max(0, hits - rolled) : 0,
    hitWaiting =
      check.checkKind === "attack" &&
      check.attackResolution?.hit === true &&
      // Only work still open counts: once damage has started, a critical can no longer be activated.
      hitsLeft > 0 &&
      !closedDamageTarget(ctx.check);
  const [control] = card(
    "Finish",
    async () => {
      if (unresolved) {
        if (!(await confirmUnresolvedFinish())) return null;
      }
      if (hitWaiting && !(await confirmOpenHitFinish(hitsLeft))) return null;
      if (unapplied && !settledDamage(ctx.check)) {
        if (!(await confirmUnappliedFinish())) return null;
      }
      // Only the GC's Narrate marks the card narrated (and so reopenable); other closing paths leave it unmarked.
      const finished = await ctx.actor.finishCheck(ctx.message, {
        narrate: narratedCard(ctx.check) && !!ctx.user?.isGM
      });
      // The damage step was given up on purpose: once the card is closed it no longer offers it. A refused Finish
      // leaves the step where it was.
      if (hitWaiting && finished)
        try {
          await ctx.message.update({ "flags.spycraft2.damageGivenUp": true });
        } catch {
          // A card this user cannot write keeps its step.
        }
      return finished;
    },
    "quiet"
  );
  // Its help says what Finish does, rather than a generic word for the button's icon.
  // A damage save still open: settling it is the card's next step, so it reads as one until the card is closed.
  if (ctx.check.damageSave)
    return [
      {
        ...control,
        label: loc`Confirm save`,
        labelKey: "SPYCRAFT.RollControl.settleSave",
        emphasis: "primary",
        hint: loc`Confirm whether the save passed, then close this card`
      }
    ];
  if (narratedCard(ctx.check))
    return [
      {
        ...control,
        label: loc`Narrate and finish`,
        compactLabel: loc`Narrate`,
        labelKey: "SPYCRAFT.RollControl.narrate",
        // Once the roller is done, narrating is the card's next step, unless another step still leads the row (rolling
        // damage, activating a critical): see `cardStepControls`.
        ...(markedHappy(ctx.check) ? { leadsWhenFree: true } : {}),
        hint: markedHappy(ctx.check)
          ? loc`The roller is done: describe the outcome and close the card; no more action dice can be spent on it`
          : loc`Describe the outcome and close the card; no more action dice can be spent on it`
      }
    ];
  return [{ ...control, hint: loc`Close this card: its result stands and no further step is offered` }];
});

// The GC opens a narrated roll again, so dice can still be spent on it, while nothing has been settled from it.
// Other cards that refer to this one are searched only when Reopen is pressed (`reopenCheck`), not on every render.
const reopenable = ctx =>
  resolved(ctx) &&
  !reopenBlocked(ctx.check) &&
  !(
    ctx.check.checkKind === "attack" &&
    Math.max(damageHitCount(ctx.actor, ctx.message) ?? 0, damageCardsOf(ctx.message)) > 0
  );
core("reopenControl", 9190, ctx => {
  if (!ctx.user?.isGM || !reopenable(ctx)) return null;
  const asked = reopenAsked(ctx.check);
  return [
    {
      label: loc`Reopen`,
      labelKey: "SPYCRAFT.RollControl.reopenControl",
      run: () => ctx.actor.reopenCheck(ctx.message),
      placement: "card",
      // The roller asked: answering is this card's next step.
      emphasis: asked ? "primary" : "quiet",
      hint: asked
        ? loc`The roller asks for this: open the roll again so action dice can be spent on it`
        : loc`Open this roll again so action dice can be spent on it`
    },
    ...(asked
      ? [
          {
            labelKey: "SPYCRAFT.RollControl.reopenDecline",
            label: loc`Leave closed`,
            run: () => ctx.actor.declineReopen(ctx.message),
            placement: "card",
            emphasis: "quiet",
            hint: loc`Keep this roll narrated and take the roller's request off the card`
          }
        ]
      : [])
  ];
});

// The roller's side of it: a card that closed before they were done can be asked back. Only the GC opens it.
core("reopenAskControl", 9191, ctx => {
  if (ctx.user?.isGM || !ctx.message?.isAuthor || ctx.message.blind || !reopenable(ctx)) return null;
  if (ctx.check.reopenRequest)
    return [
      {
        label: loc`Reopen asked`,
        placement: "card",
        emphasis: "quiet",
        disabled: loc`The GC has your request to reopen this roll`,
        run: () => null
      }
    ];
  return [
    {
      label: loc`Ask GC to reopen`,
      run: () => ctx.actor.askReopen(ctx.message),
      placement: "card",
      emphasis: "quiet",
      hint: loc`Ask the GC to open this roll again so you can spend action dice on it`
    }
  ];
});

/** Find the newest active (not yet undone) Undo note linked to this finished card (W3.2(b)). */
export function linkedUndoNote(message, user = globalThis.game?.user) {
  const id = message?.id;
  if (!id || !user) return null;
  const messages = globalThis.game?.messages;
  const list =
    typeof messages?.values === "function" ? [...messages.values()] : Array.isArray(messages) ? messages : [];
  for (let i = list.length - 1; i >= 0; i--) {
    const entry = list[i];
    const undo = entry?.flags?.spycraft2?.undo;
    if (!undo || undo.done) continue;
    if (!(user.isGM || entry.isAuthor)) continue;
    const matches =
      undo.damageCard?.messageId === id ||
      undo.cardBoost?.messageId === id ||
      undo.messageId === id ||
      (Array.isArray(undo.cardMarks) && undo.cardMarks.some(mark => mark?.messageId === id));
    if (matches) return entry;
  }
  return null;
}

// Keep Undo discoverable directly on the card after Finish / Narrate and finish (W3.2(b)).
core("finishedUndoControl", 9192, ctx => {
  if (!resolved(ctx)) return null;
  const undoNote = linkedUndoNote(ctx.message, ctx.user ?? globalThis.game?.user);
  if (!undoNote) return null;
  return [
    {
      label: loc`Undo`,
      labelKey: "SPYCRAFT.RollControl.finishedUndoControl",
      placement: "card",
      emphasis: "quiet",
      hint: loc`Undo the changes from this finished card`,
      run: () => applyUndo(undoNote)
    }
  ];
});

/* ---- The chat hook ---- */

/** A button's text: the translation keyed by its contributor id, or the contributor's own English label. */
export function localizedLabel(control, i18n = globalThis.game?.i18n) {
  const key = control.labelKey ?? `SPYCRAFT.RollControl.${control.id}`;
  return i18n?.has?.(key) ? i18n.localize(key) : control.label;
}

function button(control, { message = null, expectedRevision = undefined } = {}) {
  const element = document.createElement("button");
  element.type = "button";
  if (control.emphasis === "primary") element.className = "sc2-primary-action";
  else if (control.emphasis === "quiet") element.className = "sc2-quiet-action";
  if (control.split) element.classList.add("sc2-split-more");
  element.textContent = localizedLabel(control);
  // The face stays short enough for the chat column; the full wording is the tooltip. The accessible name always
  // contains the words on the face, so a voice command for what is seen finds the button; a button with no fuller
  // wording keeps its face as its name and gets no tooltip repeating it.
  const face = element.textContent,
    full = control.hint || face;
  if (control.hint) {
    const name = control.hint.toLocaleLowerCase().includes(face.toLocaleLowerCase())
      ? control.hint
      : `${face}: ${control.hint}`;
    element.setAttribute("aria-label", name);
    element.setAttribute("data-tooltip", control.hint);
  }
  element.dataset.rollControl = control.id;
  if (control.compactLabel) element.dataset.compactLabel = control.compactLabel;
  if (control.key) element.dataset.rollKey = control.key;
  if (Number.isSafeInteger(expectedRevision)) element.dataset.expectedRevision = String(expectedRevision);
  // A step only the GC can take: the GC's card shortcut never leaves it for the card's player.
  if (control.gcStep) element.dataset.gcStep = "true";
  if (control.gcOptional) element.dataset.gcOptional = "true";
  // A step that waits for a connected player first (their Defense): the GC's card shortcut leaves it for a click.
  if (control.playerFirst) element.dataset.playerFirst = "true";
  if (control.playerFirstActor) element.dataset.playerFirstActor = control.playerFirstActor;
  // A control that is not legal now is shown disabled with its reason (style guide 8.6), and does nothing.
  if (control.disabled) {
    element.disabled = true;
    element.setAttribute("data-tooltip", `${full}: ${control.disabled}`);
    if (!control.inlineCover) return element;
  }
  element.addEventListener("click", event => {
    if (element.disabled || element.getAttribute?.("aria-disabled") === "true") return;
    return runChatAction(element, () => {
      if (message && Number.isSafeInteger(expectedRevision)) {
        const liveCheck = message.flags?.spycraft2;
        const liveRev = cardRevisionOf(liveCheck);
        if (liveRev !== expectedRevision) {
          return refuse(
            loc`This card changed before your step ran (expected revision ${expectedRevision}, found ${liveRev}).`
          );
        }
        if (control.fromStage && control.toStage && !isLegalCardTransition(control.fromStage, control.toStage)) {
          return refuse(loc`This step is no longer legal for the card’s current stage.`);
        }
      }
      if (control.id === "boostDefense") {
        const timing = validateBoostDefenseTiming({
          combat: globalThis.game?.combat,
          phase: control.boostDefensePhase ?? ""
        });
        if (!timing.allowed) return refuse(timing.reason);
      }
      return control.run(event);
    });
  });
  return element;
}

function inlineCoverSelect(control, btn) {
  const spec = control.inlineCover;
  if (!spec || !Array.isArray(spec.options)) return null;
  const doc = btn.ownerDocument ?? document;
  const select = doc.createElement("select");
  select.className = "sc2-inline-cover";
  select.setAttribute("aria-label", spec.ariaLabel || loc`Cover`);
  if (spec.tooltip) select.dataset.tooltip = spec.tooltip;
  for (const opt of spec.options) {
    const option = doc.createElement("option");
    option.value = String(opt.value);
    option.textContent = opt.label;
    if (String(opt.value) === String(spec.value ?? "")) option.selected = true;
    select.append(option);
  }
  select.value = String(spec.value ?? "");
  btn.dataset.inlineCoverTarget = "true";
  select.addEventListener("change", () => {
    const next = spec.onChange?.(select.value);
    if (!next || typeof next !== "object") return;
    if (typeof next.label === "string") btn.textContent = next.label;
    const face = btn.textContent;
    if (next.hint) {
      const name = next.hint.toLocaleLowerCase().includes(face.toLocaleLowerCase())
        ? next.hint
        : `${face}: ${next.hint}`;
      btn.setAttribute("aria-label", name);
      btn.setAttribute("data-tooltip", next.disabled ? `${next.hint}: ${next.disabled}` : next.hint);
    } else if (next.disabled) {
      btn.setAttribute("data-tooltip", `${face}: ${next.disabled}`);
    } else {
      btn.removeAttribute("aria-label");
      btn.removeAttribute("data-tooltip");
    }
    const isDisabled = Boolean(next.disabled);
    btn.disabled = isDisabled;
    btn.classList.toggle("sc2-primary-action", !isDisabled && next.emphasis === "primary");
  });
  return select;
}

// The notes a check card's flavor may carry. Everything else in it becomes plain text.
const FLAVOR_TAGS = new Set(["B", "BR", "EM", "I", "SMALL", "SPAN", "STRONG"]);

/**
 * The translated flavor as nodes, keeping only simple inline markup and class names. It is built from the card's
 * flags, which the poster's client wrote, and shown on every other client, so it never goes in as raw HTML.
 */
export function safeFlavor(markup, doc = document) {
  const template = doc.createElement("template");
  template.innerHTML = markup;
  const clean = node => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === 3) continue;
      if (child.nodeType !== 1 || !FLAVOR_TAGS.has(child.tagName)) {
        child.replaceWith(doc.createTextNode(child.nodeType === 1 ? child.textContent : ""));
        continue;
      }
      for (const attr of [...child.attributes]) if (attr.name !== "class") child.removeAttribute(attr.name);
      clean(child);
    }
  };
  clean(template.content);
  return template.content;
}

const EMPHASIS_ORDER = { primary: 0, quiet: 2 };
/** Controls in display order: the primary step first, quiet ones last, the rest as the pipeline ordered them. */
export const byEmphasis = controls =>
  controls
    .map((control, index) => ({ control, index }))
    .sort(
      (a, b) =>
        (EMPHASIS_ORDER[a.control.emphasis] ?? 1) - (EMPHASIS_ORDER[b.control.emphasis] ?? 1) || a.index - b.index
    )
    .map(entry => entry.control);

/** The card, startup cue and keyboard all use this same next-step emphasis. */
export function cardStepControls(controls, check = {}) {
  const declined = control => !!check.gcDeclinedSteps?.[control.key || control.id];
  const result = controls.map(control =>
    declined(control) && control.emphasis === "primary" ? { ...control, emphasis: undefined } : control
  );
  if (result.length === 1 && result[0].id === "finishControl" && !result[0].disabled)
    return [{ ...result[0], emphasis: "primary" }];
  // A step that leads only when nothing else does (Narrate, once the roller is done): one primary per row.
  const free = result.findIndex(control => control.leadsWhenFree && !control.disabled);
  if (free >= 0 && !result.some(control => control.emphasis === "primary" && !control.disabled && !declined(control)))
    result[free] = { ...result[free], emphasis: "primary" };
  if (
    !result.some(control => control.emphasis === "primary" && !control.disabled && !declined(control)) &&
    Object.keys(check.gcDeclinedSteps ?? {}).length
  ) {
    const next = result.findIndex(control => control.key === "rollDamage" && !control.disabled && !declined(control));
    if (next >= 0) result[next] = { ...result[next], emphasis: "primary" };
  }
  return result;
}

/** Canonical viewer card lifecycle stages in strict forward order (W3.1(a)). */
export const CARD_LIFECYCLE_STAGES = Object.freeze([
  "pending-defense",
  "reactions",
  "resolve",
  "threat-or-error",
  "damage",
  "apply",
  "required-saves",
  "finish",
  "undo"
]);

const STAGE_INDEX = new Map(CARD_LIFECYCLE_STAGES.map((stage, index) => [stage, index]));

/**
 * Enforce legal transitions across the card lifecycle:
 * `Pending Defense -> Reactions -> Resolve -> Threat/Error -> Damage -> Apply -> Required Saves -> Finish -> Undo`.
 * Backward transitions are rejected (only explicit Reopen/Undo may return to an earlier stage).
 */
export function isLegalCardTransition(fromStage, toStage) {
  const from = STAGE_INDEX.get(fromStage);
  const to = STAGE_INDEX.get(toStage);
  if (from === undefined || to === undefined) return false;
  return to >= from;
}

/** Boost Defense is strictly restricted to round start (p.62, W3.1(a)). */
export function validateBoostDefenseTiming({ combat = globalThis.game?.combat, roundStart, phase = "" } = {}) {
  if (roundStart === true || phase === "round-start") return { allowed: true, reason: "" };
  if (roundStart === false || (phase && phase !== "round-start")) {
    return {
      allowed: false,
      reason: loc`Not done: Defense boosts are declared at the start of a round (p.62).`
    };
  }
  if (combat?.started) {
    const atStart = combat.turn === 0 || combat.turn === null || combat.turn === undefined;
    if (!atStart) {
      return {
        allowed: false,
        reason: loc`Not done: Defense boosts are declared at the start of a round (p.62).`
      };
    }
  }
  return { allowed: true, reason: "" };
}

/**
 * Validate turn-changing safeguards (combat stamp, expected revision, unused-action surrender,
 * Give back, Previous turn, Delay/Ready, and outstanding owner decisions) (W3.1(a)).
 */
export function validateTurnTransition(
  combat,
  {
    action = "endTurn",
    user = globalThis.game?.user,
    combatStamp = null,
    expectedRevision = undefined,
    unusedHalfActions = 0,
    surrenderConfirmed = false,
    pendingOwnerDecision = false,
    handoff = false,
    gcException = false,
    hasPriorTransfer = false,
    unableToAct = false
  } = {}
) {
  if (!combat?.started) {
    return { allowed: false, code: "no-combat", reason: loc`Start combat before changing turns.` };
  }
  if (combatStamp) {
    if (
      (combatStamp.id !== undefined && combatStamp.id !== combat.id) ||
      (combatStamp.round !== undefined && combatStamp.round !== combat.round) ||
      (combatStamp.turn !== undefined && combatStamp.turn !== combat.turn)
    ) {
      return {
        allowed: false,
        code: "stale-combat",
        reason: loc`The combat turn already moved on. Review the current turn order and try again.`
      };
    }
  }
  const currentRevision = combat.flags?.spycraft2?.turnRevision;
  if (expectedRevision !== undefined && currentRevision !== undefined && currentRevision !== expectedRevision) {
    return {
      allowed: false,
      code: "stale-revision",
      reason: loc`The turn state changed before this step ran (expected revision ${expectedRevision}, found ${currentRevision}).`
    };
  }
  if (pendingOwnerDecision && !handoff && !gcException) {
    return {
      allowed: false,
      code: "waiting-owner",
      reason: loc`An owner decision is still open. Wait for the player, use handoff, or record a GC override.`
    };
  }
  if (action === "previousTurn") {
    if (!user?.isGM) {
      return { allowed: false, code: "gc-only", reason: loc`Only the GC can step back to the previous turn.` };
    }
    if ((Number(combat.round) || 1) <= 1 && (Number(combat.turn) || 0) <= 0) {
      return { allowed: false, code: "at-start", reason: loc`Already at the first turn of Round 1.` };
    }
    return { allowed: true, code: "ok", reason: "" };
  }
  if (action === "giveBack") {
    const prior = hasPriorTransfer || Boolean(combat.flags?.spycraft2?.lastTurnTransfer);
    if (!prior) {
      return { allowed: false, code: "no-prior-turn", reason: loc`There is no prior turn handoff to give back.` };
    }
    return { allowed: true, code: "ok", reason: "" };
  }
  if (action === "delay" || action === "ready") {
    if (unableToAct) {
      return {
        allowed: false,
        code: "unable-to-act",
        reason: loc`This character is unable to act and cannot ${action === "delay" ? "Delay" : "Ready"}.`
      };
    }
    return { allowed: true, code: "ok", reason: "" };
  }
  if (
    (action === "endTurn" || action === "nextTurn") &&
    Number(unusedHalfActions) > 0 &&
    !surrenderConfirmed &&
    !gcException
  ) {
    return {
      allowed: false,
      code: "confirm-surrender",
      reason: loc`Confirm giving up ${unusedHalfActions} unused half ${unusedHalfActions === 1 ? "action" : "actions"} before ending the turn.`
    };
  }
  return { allowed: true, code: "ok", reason: "" };
}

function classifyControlStage(control, check = {}) {
  const id = control?.key || control?.id || "";
  if (id === "targetSendDefense" || id === "targetCheckDefense" || id === "targetDefenseSent") {
    return { operation: "pending-defense", stage: "pending-defense" };
  }
  if (
    id === "coverFireResponse" ||
    id === "secretErrorDeclineControl" ||
    id === "quickBoostControl" ||
    id === "boostControl" ||
    id === "generousControl" ||
    id === "rerollControl"
  ) {
    return { operation: "reactions", stage: "reactions" };
  }
  if (id === "attackResolutionControl" || id === "resolveQueuedCover" || id === "confirmControl") {
    return { operation: "resolve", stage: "resolve" };
  }
  if (id === "criticalControl") {
    return { operation: "threat-or-error", stage: "threat-or-error" };
  }
  if (id === "rollDamage") {
    return { operation: "damage", stage: "damage" };
  }
  if (id === "targetTakeDamage" || id === "applyDamageControl" || id === "applyDamage") {
    return { operation: "apply", stage: "apply" };
  }
  if (id === "finishControl") {
    return { operation: "finish", stage: "finish" };
  }
  if (
    id === "undoActionDie" ||
    id === "undoSpend" ||
    id === "voidSpend" ||
    id === "reopenControl" ||
    id === "finishedUndoControl"
  ) {
    return { operation: "undo", stage: "undo" };
  }
  if (id === "pendingSaveControl" || id === "ouchInjury" || check?.damageSave || check?.pendingSave) {
    return { operation: "required-saves", stage: "required-saves" };
  }
  return { operation: id || "step", stage: check?.resolved ? "undo" : "resolve" };
}

function cardRevisionOf(check = {}) {
  const base =
    Number.isSafeInteger(check?.operationRevision) && check.operationRevision >= 1
      ? check.operationRevision
      : Number.isSafeInteger(check?.attackContext?.revision) && check.attackContext.revision >= 1
        ? check.attackContext.revision
        : 1;
  const defenseSeq = Number.isSafeInteger(check?.incomingDefense?.submissionSeq)
    ? check.incomingDefense.submissionSeq
    : 0;
  return base + defenseSeq;
}

function targetTokenUuidOf(check = {}) {
  if (check?.attackContext?.target?.tokenUuid) return String(check.attackContext.target.tokenUuid);
  const targetActorUuid = check?.attackResolution?.targetUuid || check?.attackContext?.targetActorUuid || "";
  if (!targetActorUuid) return "";
  try {
    const actor = globalThis.fromUuidSync?.(targetActorUuid);
    return actor?.token?.uuid ?? actor?.getActiveTokens?.()?.[0]?.document?.uuid ?? "";
  } catch {
    return "";
  }
}

/**
 * Shared DOM-independent next-step resolver for Chat Cards, Console, Keyboard Shortcuts,
 * Native Combat Tracker, Token HUD, and opt-in Dock (W3.1(a), §1.2).
 *
 * Returns `{ messageUuid, operation, stage, targetTokenUuid, permission, reason, expectedRevision, label, controlId, run }`
 * or `null` when the card has no viewer-visible step. Never writes documents.
 */
export function nextCardStep(
  message,
  { user = globalThis.game?.user, handoff = false, gcException = false, expectedRevision = undefined } = {}
) {
  const check = message?.flags?.spycraft2;
  if (
    !user ||
    !check?.actorUuid ||
    !check.checkKind ||
    check.superseded ||
    closedDamageTarget(check) ||
    message.visible === false ||
    message.isContentVisible === false ||
    (check.secretFromPlayer && !user.isGM)
  )
    return null;

  const currentRevision = cardRevisionOf(check);
  const messageUuid = message.uuid ?? message.id ?? "";
  const targetTokenUuid = targetTokenUuidOf(check);

  if (expectedRevision !== undefined && currentRevision !== expectedRevision) {
    return {
      messageUuid,
      operation: "stale",
      stage: check.resolved ? "undo" : "resolve",
      targetTokenUuid,
      permission: "blocked",
      reason: loc`This card changed before your step ran (expected revision ${expectedRevision}, found ${currentRevision}).`,
      expectedRevision: currentRevision,
      label: "",
      controlId: "",
      run: null
    };
  }

  const actor = globalThis.fromUuidSync?.(check.actorUuid);
  const response = targetResponseControls({ message, check, user });
  const own = actor?.isOwner
    ? rollPipeline.chatControls({ message, check, actor, user, checkKind: check.checkKind })
    : [];
  const all = byEmphasis(cardStepControls([...response, ...own], check));
  const declined = control => !!check.gcDeclinedSteps?.[control.key || control.id];

  // Never bypass an outstanding owner decision (e.g., connected player's pending Defense check)
  // without explicit handoff or a recorded GC exception.
  const waitingOnOwner =
    user.isGM === true &&
    !handoff &&
    !gcException &&
    !check.gcOwnerBypass &&
    !check.attackResolution &&
    !check.resolved &&
    check.checkKind === "attack" &&
    (check.defenseResponsePending?.state === "waiting" ||
      all.some(
        c => c.playerFirst === true && c.playerFirstActor && check.incomingDefense?.targetUuid !== c.playerFirstActor
      ));
  if (waitingOnOwner) {
    return {
      messageUuid,
      operation: "pending-defense",
      stage: "pending-defense",
      targetTokenUuid,
      permission: "waiting-owner",
      reason: loc`Waiting for the target's player to send Defense. Wait for them, use a handoff, or make a GC override to proceed.`,
      expectedRevision: currentRevision,
      label: loc`Waiting for target's Defense`,
      controlId: "targetSendDefense",
      run: null
    };
  }

  const control = all.find(c => c.emphasis === "primary" && !c.disabled && !declined(c));
  if (!control) {
    const disabledLead = all.find(c => c.emphasis === "primary" && c.disabled);
    if (!disabledLead) return null;
    const { operation, stage } = classifyControlStage(disabledLead, check);
    return {
      messageUuid,
      operation,
      stage,
      targetTokenUuid,
      permission: "blocked",
      reason:
        typeof disabledLead.disabled === "string" ? disabledLead.disabled : loc`This step is not available right now.`,
      expectedRevision: currentRevision,
      label: localizedLabel(disabledLead),
      controlId: disabledLead.key || disabledLead.id || "",
      run: null
    };
  }

  const { operation, stage } = classifyControlStage(control, check);
  const guardedRun = control.run
    ? async event => {
        const recheck = nextCardStep(message, {
          user,
          handoff,
          gcException,
          expectedRevision: currentRevision
        });
        if (!recheck || recheck.permission !== "allowed" || recheck.controlId !== (control.key || control.id || "")) {
          return refuse(recheck?.reason || loc`This card changed before your step ran. Review the card and try again.`);
        }
        return control.run(event);
      }
    : null;
  return {
    messageUuid,
    operation,
    stage,
    targetTokenUuid,
    permission: "allowed",
    reason: "",
    expectedRevision: currentRevision,
    label: localizedLabel(control),
    controlId: control.key || control.id || "",
    run: guardedRun
  };
}

/** The viewer's next available step, using the same controls as the rendered card. No document writes. */
export function primaryCardStep(message, user = globalThis.game?.user) {
  const step = nextCardStep(message, { user });
  return step?.permission === "allowed" ? step.label : null;
}

/**
 * DOM-independent next-step lookup across a list of messages using the shared `nextCardStep()` resolver (W3.1(a)).
 */
export function resolveNextCardStep(
  messages = globalThis.game?.messages ?? [],
  { user = globalThis.game?.user, handoff = false, gcException = false } = {}
) {
  for (const message of [...messages].reverse()) {
    const step = nextCardStep(message, { user, handoff, gcException });
    if (step) return step;
  }
  return null;
}

registerCardStepHooks({ nextCardStep, validateTurnTransition, runChatAction });

function row(controls, context = {}) {
  const element = document.createElement("div");
  element.className = "spycraft2 roll-controls";
  for (const control of byEmphasis(controls)) {
    const btn = button(control, context);
    const select = inlineCoverSelect(control, btn);
    if (select) element.append(select);
    element.append(btn);
  }
  return element;
}

function viewerTargetFlavor(message, check, user) {
  if (check?.checkKind !== "attack" || !check.baseFlavor || !isAttackTargetHidden(check)) return null;
  const rendered = checkFlavor(check, { forViewer: true, user });
  return rendered !== message.flavor ? rendered : null;
}

function renderDamageReportVisibility(check, html, user) {
  if (check?.checkKind !== "note" || !check.damageReport || !check.targetNameHidden || !check.actorUuid) return;
  let target;
  try {
    target = globalThis.fromUuidSync?.(check.actorUuid) ?? null;
  } catch {
    target = null;
  }
  if (!target || !canRevealHiddenTargetTo(target, { user })) return;
  const name = characterName(target);
  if (!name) return;
  const sender = html.querySelector?.(".message-header .message-sender");
  if (sender) sender.textContent = name;
  const templates = Array.isArray(check.reportTemplates) ? check.reportTemplates : [];
  const lines = [...(html.querySelectorAll?.(".chat-note p") ?? [])];
  for (let i = 0; i < lines.length; i++) {
    if (templates[i]) lines[i].textContent = fillTargetNameSlot(templates[i], name, lines[i].textContent);
  }
}

function renderHiddenSpeakerAndFlavor(message, check, html, user) {
  if (!check?.targetNameHidden || !check.actorUuid) return;
  if (!check.npcDamageSave && check.checkKind !== "save" && check.checkKind !== "criticalInjury") return;
  let actor;
  try {
    actor = globalThis.fromUuidSync?.(check.actorUuid) ?? null;
  } catch {
    actor = null;
  }
  if (!actor || !canRevealHiddenTargetTo(actor, { user })) return;
  const name = check.npcDamageSave ? numberedName(actor.name, actor) : characterName(actor);
  if (!name) return;
  const sender = html.querySelector?.(".message-header .message-sender");
  if (sender) sender.textContent = name;
  if (check.flavorTemplate) {
    const flavor = html.querySelector?.(".flavor-text");
    if (flavor) {
      const filled = fillTargetNameSlot(check.flavorTemplate, esc(name), message.flavor);
      flavor.replaceChildren(safeFlavor(filled, flavor.ownerDocument));
    }
  }
}

/** Add this system's buttons to a rendered chat message (the `renderChatMessageHTML` hook). */
export function renderCheckControls(message, html) {
  let check = message.flags?.spycraft2;
  if (!check?.actorUuid) return;
  // A die rolled by itself has one thing left to do: take it back while it is still open, or say that it was.
  if (check.checkKind === "actionDie" && !check.voided) {
    const user = game.user;
    if (!actionDieVoidRefusal(message, user))
      html.append(
        row([
          {
            id: "undoActionDie",
            label: loc`Undo this die`,
            hint: loc`Returns the die to the character. Use it for a die rolled by mistake.`,
            emphasis: "quiet",
            run: () => (user.isGM ? voidActionDieRoll(message) : undoOwnActionDie(message))
          }
        ])
      );
  }
  // A roll kept from this viewer keeps Foundry's private drawing: no check name, notes, applied damage or buttons
  // that follow from its result. That is a blind roll for every player, and a whispered one for a player outside it.
  if (resultHiddenFrom(message, game.user)) {
    // A secret or passive check hides its result from the player who made it: say where it went.
    if (message.isAuthor && !html.querySelector(".sc2-secret-note")) {
      const note = document.createElement("p");
      note.className = "spycraft2 sc2-secret-note";
      note.textContent = loc`Secret check: the rules keep this result from you. It went to the GC, who tells you the outcome.`;
      (html.querySelector(".message-content") ?? html).append(note);
    }
    // The roller can still spend action dice on it and say they are done (p.61), without seeing the result.
    const actor = message.isAuthor ? fromUuidSync(check.actorUuid) : null;
    const secret = actor?.isOwner
      ? rollPipeline
          .chatControls({ message, check, actor, user: game.user, checkKind: check.checkKind })
          .filter(control => SECRET_ROLL_CONTROLS.has(control.id))
      : [];
    if (secret.length) html.append(row(cardStepControls(secret, check)));
    return;
  }
  // Posted in another language: show this viewer the record's notes in their own.
  const ledger = cardEntries(message);
  const projected = projectBoosts(
    check,
    ledger.map(r => r.entry)
  );
  const viewerOptions = { forViewer: true, user: game.user };
  const translated =
    projected !== check
      ? checkFlavor(projected, viewerOptions)
      : viewerFlavor(check, game.i18n?.lang, viewerOptions) || viewerTargetFlavor(message, check, game.user);
  check = projected;
  if (game.user.isGM) {
    for (const { actor: payer, entry } of ledger) {
      if (entry.state !== "spent" && !needsRollReview(entry, check)) continue;
      const note = (html.ownerDocument ?? document).createElement("p");
      note.className = "spycraft2";
      const balance = payer.system.actionDice?.value ?? 0;
      note.textContent =
        (entry.count === 1
          ? loc`${payer.name} spent 1 action die.`
          : loc`${payer.name} spent ${entry.count} action dice.`) +
        (balance < 0 && entry.payments?.some(p => !p.bonusPoolId) ? " " + loc`Overdrawn by ${-balance}.` : "");
      html.append(note);
      if (needsRollReview(entry, check))
        html.append(
          row([
            {
              id: "reviewSpend",
              key: entry.id,
              label: loc`Review interrupted payment`,
              emphasis: "quiet",
              run: () => payer.reviewActionDiceSettlement({ receiptId: entry.id })
            }
          ])
        );
      else if (canVoidSpend(check, entry, ledger))
        html.append(
          row([
            {
              id: "voidSpend",
              key: entry.id,
              label: loc`Void spend`,
              emphasis: "quiet",
              run: () => voidCardSpend(message, payer.uuid, entry.id)
            }
          ])
        );
    }
  } else {
    // The player who spent the dice can take them back while the roll is open (their own boost on any roll).
    for (const spend of ownUndoableSpends(message, game.user))
      html.append(
        row([
          {
            id: "undoSpend",
            key: spend.id,
            label: spend.count === 1 ? loc`Undo boost (1 die back)` : loc`Undo boost (${spend.count} dice back)`,
            hint: loc`Returns what ${spend.name} spent on this roll. Open until the GC rules, the story scene changes or the session ends.`,
            emphasis: "quiet",
            run: () => undoOwnSpend(message, spend.actorUuid, spend.id)
          }
        ])
      );
  }
  const flavor = translated ? html.querySelector(".flavor-text") : null;
  if (flavor) flavor.replaceChildren(safeFlavor(translated, flavor.ownerDocument));
  renderDamageResults(check, html, game.user);
  renderDamageReportVisibility(check, html, game.user);
  renderHiddenSpeakerAndFlavor(message, check, html, game.user);
  tidyFormula(html);
  const actor = fromUuidSync(check.actorUuid);
  // The player whose agent is the target answers from the same card.
  const response = targetResponseControls({ message, check, user: game.user });
  renderCheckGuidance(message, check, html, game.user, { closedTarget: closedDamageTarget(check) });
  // The roller sees their own spends still waiting on the card, whatever holds them.
  if (!game.user.isGM && message.isAuthor) {
    const mine = secretBoostRequests(check).filter(request => request.userId === game.user.id);
    if (mine.length && !html.querySelector(".sc2-queued-boost")) {
      const note = document.createElement("p");
      note.className = "spycraft2 sc2-queued-boost";
      const dice = mine.reduce((sum, request) => sum + (Number(request.input?.count) || 1), 0);
      note.textContent = countNoun(
        dice,
        loc`Your spend of 1 action die waits for the GC.`,
        loc`Your spend of ${dice} action dice waits for the GC.`
      );
      (html.querySelector(".message-content") ?? html).append(note);
    }
  }
  // The roller's standing order, until the GC applies it.
  if (!game.user.isGM && message.isAuthor && check.checkKind === "skill" && spendOrderOpen(check)) {
    if (!html.querySelector(".sc2-spend-order")) {
      const note = document.createElement("p");
      note.className = "spycraft2 sc2-spend-order";
      const limit = spendOrderLimit(check);
      note.textContent = countNoun(
        limit,
        loc`You will spend up to 1 action die here if needed, once the GC sets the DC.`,
        loc`You will spend up to ${limit} action dice here if needed, once the GC sets the DC.`
      );
      (html.querySelector(".message-content") ?? html).append(note);
    }
  }
  // A card that closed by itself says why, so nobody wonders where its buttons went.
  if (check.resolved && check.narrated && check.closedBy && !html.querySelector(".sc2-closed-by")) {
    const note = document.createElement("p");
    note.className = "spycraft2 sc2-closed-by";
    note.textContent =
      check.closedBy === "damage"
        ? loc`Closed when its damage was rolled.`
        : check.closedBy === "turn"
          ? loc`Closed when the character's turn ended. The GC can reopen it.`
          : loc`Closed when the character rolled again. The GC can reopen it.`;
    (html.querySelector(".message-content") ?? html).append(note);
  }
  // The roller's request to reopen, for the GC to answer.
  if (game.user.isGM && reopenAsked(check) && !html.querySelector(".sc2-reopen-asked")) {
    const note = document.createElement("p");
    note.className = "spycraft2 sc2-reopen-asked";
    note.textContent = loc`The roller asks to reopen this roll.`;
    (html.querySelector(".message-content") ?? html).append(note);
  }
  // A player's spend that is still waiting (an error decision open, or no GC client yet).
  const waiting = game.user.isGM ? secretBoostRequests(check) : [];
  if (waiting.length && !html.querySelector(".sc2-secret-boost")) {
    const note = document.createElement("p");
    note.className = "spycraft2 sc2-secret-boost";
    const dice = waiting.reduce((sum, request) => sum + (Number(request.input?.count) || 1), 0);
    note.textContent = countNoun(
      dice,
      loc`The roller asked to spend 1 action die on this roll. It is made once no error decision is open.`,
      loc`The roller asked to spend ${dice} action dice on this roll. It is made once no error decision is open.`
    );
    (html.querySelector(".message-content") ?? html).append(note);
  }
  const own = actor?.isOwner
    ? rollPipeline.chatControls({ message, check, actor, user: game.user, checkKind: check.checkKind })
    : [];
  const controls = cardStepControls([...response.map(control => ({ ...control, placement: "card" })), ...own], check);
  const buttonContext = { message, expectedRevision: cardRevisionOf(check) };
  const inContent = controls.filter(c => c.placement === "content");
  const onCard = controls.filter(c => c.placement === "card");
  if (inContent.length) html.querySelector(".message-content")?.append(row(inContent, buttonContext));
  if (onCard.length) html.append(row(onCard, buttonContext));
  for (const control of controls.filter(c => c.placement === "plain")) html.append(button(control, buttonContext));
  // A step the GC declined stays on the card for a second try, but not as its next step (kept across redraws).
  for (const [step, reason] of Object.entries(check.gcDeclinedSteps ?? {}))
    for (const element of html.querySelectorAll?.("button[data-roll-control]") ?? [])
      if ((element.dataset.rollKey || element.dataset.rollControl) === step) {
        element.dataset.gcDeclined = "true";
        element.classList.remove("sc2-primary-action");
        // The redraw keeps the line that said why, unless a press has just put its own there.
        const text =
          typeof reason === "string" && reason ? loc`Not done: ${reason}` : loc`Not done: the GC declined the request.`;
        // Nor a second copy of a line the card already carries elsewhere.
        const said = [...(html.querySelectorAll?.(".sc2-action-feedback") ?? [])].some(
          line => line.textContent.trim().toLocaleLowerCase() === text.toLocaleLowerCase()
        );
        if (!said && !element.nextElementSibling?.matches?.(".sc2-action-feedback")) {
          const status = element.ownerDocument.createElement("p");
          status.className = "spycraft2 sc2-action-feedback";
          status.textContent = text;
          element.after(status);
        }
      }
}

function tidyFormula(html) {
  for (const formula of html.querySelectorAll?.(".dice-formula") ?? []) {
    const raw = formula.textContent.trim(),
      tidy = tidyFormulaText(raw);
    if (tidy && tidy !== raw) {
      formula.textContent = tidy;
      formula.dataset.tooltip = raw;
    }
  }
}
