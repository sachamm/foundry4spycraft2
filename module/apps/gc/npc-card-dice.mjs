import { Refusal } from "../../error-notices.mjs";
import { fieldsMarkup, raw } from "../dialog-kit.mjs";
import { characterName } from "../../rules/token-numbers.mjs";
/**
 * GC action dice spent straight from an NPC's roll card.
 *
 * NPCs have no action dice of their own; the GC spends from the session pool (pp.397–399, 452). On an NPC's open
 * attack, skill or save card the GC gets two buttons:
 *  - "GC boost (+1dN)" pays one die, rolls the NPC's die type and adds it to the card's total;
 *  - "Activate threat… (GC dice)" pays for a confirmed threat and marks the card as a critical success, so the damage roll
 *    and its application carry the critical hit on.
 * Both go through spendGCDice, which checks the pool, the NPC's qualities and posts the spend to the GC.
 */
import { triumphAt } from "../../rules/check-candidates.mjs";
import { rollPipeline } from "../../rules/roll-pipeline.mjs";
import { gcDieType } from "../../rules/gc/gc-spend.mjs";
import { spendProfile } from "./npc-play.mjs";
import { gcDiceStatus } from "../../services/gc-dice.mjs";
import { postUndo } from "../undo.mjs";
import { resolveSkillResult } from "../../rules/checks.mjs";
import { getNpcPrivateRollEvidence } from "../../rules/skill-audit.mjs";
import { readGCAdjudicationSecret } from "./client-secrets.mjs";
import { countNoun, loc } from "../../i18n.mjs";
import {
  STANDARD_CRITICAL_PRESETS,
  criticalHitChoices,
  presetForTarget,
  applyCriticalChoice,
  criticalFundingReason,
  quickCriticalHint
} from "../../rules/critical-effects.mjs";
import { criticalPlan } from "../../rules/criticals.mjs";
import { currentCampaignRules } from "../../rules/gc/campaign.mjs";
import { skipDialog } from "../remembered-choices.mjs";
import { readSetting } from "../../settings.mjs";
import { assertDamageNotStarted } from "../../documents/actor/damage-hits.mjs";
import { systemDialog, formValues } from "../dialog-theme.mjs";
import { esc } from "../../html.mjs";
import { npcDefenseDeliveryControls } from "./npc-defense.mjs";
import { npcHitDeliveryControls, validateNpcDefenseReroll } from "./post-hit-defense.mjs";
import { acquireDeclaredDC, validateDeclaredDC, declaredDCControls } from "./declared-skill-dc.mjs";
import { checkFlavor, rollEvidence } from "../../rules/outcomes.mjs";
import { askGC, askTimeoutSeconds, gcAvailable, registerRelay } from "../gc-relay.mjs";
import { deletionEntry, replacementEntry } from "../../rules/record-patch.mjs";
import { heldRequestGcGone, redrawCardCopies, whileAsking } from "../held-requests.mjs";
import { heldDeadline, heldTimeLeft } from "../../rules/held-clock.mjs";
import { recheckBoostedAttack } from "../damage-application.mjs";
import { damageBoostEligibility } from "../../rules/damage-types.mjs";

/** NPC skill rolls are posted as plain checks that name the skill (module/apps/gc/npc-play.mjs). */
const npcCheckKind = check =>
  ["attack", "skill", "save", "ability", "knowledge"].includes(check.checkKind) || !!check.npcSkill;
rollPipeline.register({ id: "npcDefenseDeliveryControl", order: 9998.5, chatControls: npcDefenseDeliveryControls });
rollPipeline.register({
  id: "npcPostHitDefenseDeliveryControl",
  order: 9998.6,
  chatControls: npcHitDeliveryControls,
  validate: validateNpcDefenseReroll,
  flags: ({ options }) => (options?.npcDefenseReroll ? { npcDefenseReroll: options.npcDefenseReroll } : {})
});
rollPipeline.register({
  id: "declaredSkillDC",
  order: 9998.7,
  kinds: ["skill", "knowledge", "gcDeclaredDC"],
  acquire: acquireDeclaredDC,
  validate: validateDeclaredDC,
  chatControls: declaredDCControls,
  flags: ({ options }) => (options.declaredSkillDC ? { declaredSkillDC: options.declaredSkillDC } : {})
});
/** Whether an attack's damage has started, so its result is fixed (the same test the boost itself makes). */
function damageStarted(actor, message) {
  if (!actor || !message) return false;
  try {
    assertDamageNotStarted(actor, message, { allowCover: true });
    return false;
  } catch {
    return true;
  }
}
/**
 * An activated critical failure can no longer be boosted (the same rule as an agent's boost), nor an attack whose
 * damage has started: the boost would be refused after its die was spent.
 */
export const gcBoostable = (check, actor = null, message = null) =>
  !(check?.checkKind === "attack" && damageStarted(actor, message)) &&
  damageBoostEligibility(check).allowed &&
  Number.isFinite(check?.rawTotal) &&
  check.actionDiceAllowed !== false &&
  (check.checkMethod ?? "roll") === "roll" &&
  !check.resolved &&
  !check.superseded &&
  !check.criticalFailure &&
  !check.coverAwaiting &&
  !check.coverDamageFrozen &&
  !check.gcPostHitDefense &&
  !check.npcDefensePending;
const npcOpen = ({ check, actor, user }) =>
  user?.isGM === true &&
  actor?.type === "npc" &&
  Number.isFinite(check.rawTotal) &&
  !check.resolved &&
  !check.superseded &&
  !check.npcDefensePending &&
  npcCheckKind(check);

/**
 * Add a GC boost to the card. The boost is kept in the card's flags, like an agent's boost, and the result is worked
 * out again through the cap, threat and Triumph rules. The card's content is left alone: a roll card shows its dice
 * breakdown only while its content is plain, so appending a line there would hide the dice.
 */
export async function gcBoostCard(message, actor) {
  const initialCheck = message.flags?.spycraft2;
  if (!gcBoostable(initialCheck, actor, message)) {
    ui.notifications.warn(loc`This card can no longer be boosted.`);
    return null;
  }
  let initialPriv =
    getNpcPrivateRollEvidence(message.id) ?? getNpcPrivateRollEvidence(initialCheck.npcPrivateKey) ?? null;
  if (!initialPriv && initialCheck.npcPrivateSealed) {
    const sealedRes = await readGCAdjudicationSecret(initialCheck.npcPrivateSealed);
    if (sealedRes?.status === "ok" && sealedRes.payload) initialPriv = sealedRes.payload;
  }
  const initialCap = initialCheck.cap ?? initialPriv?.cap ?? null;
  const initialCeiling = initialCheck.resultCeiling ?? initialPriv?.resultCeiling ?? null;
  if (initialCheck.npcPrivateKey && initialCheck.capped === true && initialCap === null && initialCeiling === null) {
    ui.notifications.warn(loc`Private NPC cap record is unavailable; cannot boost this capped card safely.`);
    return null;
  }
  const { spendGCDice } = await import("./missions/gm-bootstrap.mjs");
  const result = await spendGCDice({ id: "boostRoll", actor, onCard: true });
  if (!result?.die) return null;
  const check = message.flags.spycraft2,
    before = {
      effectiveTotal: check.effectiveTotal,
      boostTotal: check.boostTotal ?? 0,
      capped: check.capped ?? false,
      potentialTriumph: check.potentialTriumph ?? false,
      gcBoosts: [...(check.gcBoosts ?? [])],
      confirmed: check.successConfirmed ?? null,
      flavor: message.flavor
    },
    priv = getNpcPrivateRollEvidence(message.id) ?? getNpcPrivateRollEvidence(check.npcPrivateKey) ?? initialPriv,
    effectiveCap = check.cap ?? priv?.cap ?? null,
    effectiveCeiling = check.resultCeiling ?? priv?.resultCeiling ?? null;
  const boostTotal = (check.boostTotal ?? 0) + result.die.total,
    resolved = resolveSkillResult(check.rawTotal, check.naturalDie, {
      cap: effectiveCap,
      threat: check.threat ?? 0,
      actionDieBonus: boostTotal,
      triumphAt: triumphAt(check),
      ceiling: effectiveCeiling
    });
  await message.update({
    "flags.spycraft2.effectiveTotal": resolved.total,
    "flags.spycraft2.boostTotal": boostTotal,
    "flags.spycraft2.capped": resolved.limited,
    "flags.spycraft2.potentialTriumph": ["skill", "knowledge", "attack"].includes(check.checkKind) && resolved.triumph,
    "flags.spycraft2.gcBoosts": [...(check.gcBoosts ?? []), result.die.total],
    flavor: checkFlavor({
      ...check,
      effectiveTotal: resolved.total,
      boostTotal,
      capped: resolved.limited,
      gcBoosts: [...(check.gcBoosts ?? []), result.die.total]
    })
  });
  await recheckBoostedAttack(message);
  // The die goes back to the pool and the card to its earlier total, while the roll is still unsettled.
  try {
    await postUndo(loc`GC boost on ${characterName(actor)}'s roll: +${result.die.total}`, [], {
      gcDice: result.plan?.cost ?? 1,
      cardBoost: {
        messageId: message.id,
        before,
        after: { boostTotal, count: before.gcBoosts.length + 1 }
      }
    });
  } catch (error) {
    console.warn("Field Agent's Handbook | No Undo note could be left for this boost.", error);
  }
  return resolved.total;
}

function criticalRefusal(check, actor) {
  let profile;
  try {
    profile = spendProfile(actor);
  } catch {
    return "";
  }
  if (profile.type === "special") return "";
  const attack = check.checkKind === "attack";
  if (attack ? profile.treacherous === true : profile.prodigy === true) return "";
  return attack
    ? loc`A standard NPC needs the treacherous quality for a critical hit (p.452)`
    : loc`A standard NPC needs the prodigy quality for a critical success (p.452)`;
}

/** Pay for an NPC's confirmed threat from the GC pool and record the critical on its card. */
export async function gcActivateThreat(message, actor, options = {}) {
  if (!game.user?.isGM || actor?.type !== "npc" || !actor.isOwner || message.flags?.spycraft2?.actorUuid !== actor.uuid)
    throw new Refusal(loc`The GC activates the NPC's own confirmed threat.`);
  assertDamageNotStarted(actor, message, { allowCover: true });
  if (message.flags?.spycraft2?.npcDefensePending)
    throw new Refusal(loc`Finish the NPC Defense decision before activating a critical hit.`);
  const check = message.flags.spycraft2;
  let input = options;
  if (!Object.keys(input).length) {
    const choices = criticalHitChoices(check, { targetOnly: true });
    // Starts on the effect that fits the target the attack was settled against, as the agents' dialog does.
    const fits = check.coverAwaiting?.basis.directHits === 0 ? null : presetForTarget(check, choices);
    input = await systemDialog.input({
      window: { title: loc`Activate NPC critical result` },
      rejectClose: false,
      ok: { label: loc`Activate chosen effect` },
      render: (event, dialog) => {
        const form = (dialog?.element ?? event?.target)?.querySelector("form");
        if (!form) return;
        const price = document.createElement("p");
        price.setAttribute("role", "status");
        price.setAttribute("aria-live", "polite");
        const showPrice = () => {
          const values = formValues(form);
          const applied = applyCriticalChoice(check, {
            ...values,
            kind: "success",
            baseCost: Number(values.baseCost ?? 1),
            effect: values.effect || loc`Chosen effect`
          });
          const plan = criticalPlan(actor.system, check, {
            ...applied,
            samePayer: true,
            effectConfirmed: true,
            beforeDamage: true,
            available: Number.MAX_SAFE_INTEGER
          });
          price.textContent = plan.blocked
            ? plan.reason
            : loc`Final cost: ${plan.cost} ${countNoun(plan.cost, loc`GC action die`, loc`GC action dice`)}${plan.sources.length ? ` (${plan.sources.join(", ")})` : ""}.`;
        };
        form.querySelector(".spycraft2-roll-options")?.append(price);
        form.addEventListener("input", showPrice);
        form.addEventListener("change", showPrice);
        showPrice();
      },
      // Refused inside the dialog, on the field to change, so the choice is not lost.
      validate: values =>
        choices.length
          ? values.preset
            ? ""
            : { reason: loc`Choose the critical effect.`, field: "preset" }
          : !String(values.effect ?? "").trim()
            ? { reason: loc`Describe the effect the GC confirms.`, field: "effect" }
            : !(Number.isInteger(Number(values.baseCost)) && Number(values.baseCost) >= 1)
              ? { reason: loc`Enter the base cost as a whole number of 1 or more.`, field: "baseCost" }
              : "",
      content: `<div class="spycraft2-roll-options">${
        check.coverAwaiting?.basis.directHits === 0
          ? fieldsMarkup([
              {
                note: loc`Critical target: ${check.coverAwaiting.criticalName}. This critical does not transfer to the protected character.`
              }
            ])
          : ""
      }${
        choices.length
          ? `<label>${loc`GC-confirmed critical effect`} <select name="preset" required><option value="">${loc`Choose…`}</option>${choices.map(c => `<option value="${esc(c.id)}"${fits?.id === c.id ? " selected" : ""}>${esc(c.label)} (${c.cost})</option>`).join("")}</select></label>`
          : fieldsMarkup([
              raw(`<label>${loc`GC-confirmed effect`} <textarea name="effect" required></textarea></label>`),
              { number: "baseCost", label: loc`Base cost in action dice`, min: 1, step: 1, value: 1, required: true }
            ])
      }<p class="hint">${loc`The GC's action dice pay the final cost after discounts and role changes. An attack Triumph includes a one-die critical; activate it before rolling damage.`}</p></div>`
    });
    if (!input) return null;
  }
  return actor.activateCritical(message, {
    ...input,
    kind: "success",
    payerId: "gc",
    effectConfirmed: true,
    beforeDamage: true
  });
}

// An attack Triumph shakes the opponents who saw it (p.331); the GC targets them and presses this.
rollPipeline.register({
  id: "triumphWitnessControl",
  kinds: ["attack"],
  order: 9137,
  chatControls({ message, check, user }) {
    if (user?.isGM !== true || !check.triumphed || check.triumphWitnesses || check.superseded) return null;
    return [
      {
        label: loc`Triumph: stress damage to the targeted opponents`,
        run: async () => (await import("./triumph-witnesses.mjs")).shakeTriumphWitnesses(message),
        placement: "card",
        emphasis: "quiet"
      }
    ];
  }
});
function quickNpcCritical(actor, check, message) {
  if (
    actor?.type !== "npc" ||
    check?.checkKind !== "attack" ||
    !check.threatConfirmed ||
    check.errorConfirmed ||
    check.criticalSuccess ||
    check.criticalFailure ||
    check.criticalDeclined ||
    check.resolved ||
    check.superseded ||
    check.npcDefensePending ||
    damageStarted(actor, message) ||
    criticalRefusal(check, actor) ||
    diceNotSetUp() ||
    check.coverAwaiting?.basis?.directHits === 0
  )
    return null;
  const preset = presetForTarget(check, criticalHitChoices(check, { targetOnly: true }));
  if (!preset || !STANDARD_CRITICAL_PRESETS.has(preset.id)) return null;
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
  const plan = criticalPlan(actor.system ?? {}, check, {
    ...applied,
    samePayer: true,
    available: Number.MAX_SAFE_INTEGER,
    campaignEffects: currentCampaignRules().effects
  });
  if (plan.blocked) return null;
  let pool;
  try {
    pool = gcDiceStatus();
  } catch {
    pool = null;
  }
  if (plan.cost > 0) {
    if (!pool?.current || pool.counterReview || !Number.isSafeInteger(pool.value) || pool.value < plan.cost)
      return null;
  } else if (pool && (!pool.current || pool.counterReview)) {
    return null;
  }
  return {
    preset,
    plan,
    cost: plan.cost,
    hint: quickCriticalHint({
      presetId: preset.id,
      cost: plan.cost,
      gcDice: true,
      swapped: readSetting("skipRollDialogs", false) === true
    })
  };
}

/** Why a GC-dice button cannot work yet: the GC's pool for this session was never set up. */
function diceNotSetUp() {
  try {
    if (gcDiceStatus().current) return "";
  } catch {
    return "";
  }
  return loc`The GC's action dice are not set up for this session: set them up under GC action dice in the GC Console.`;
}

rollPipeline.register({
  id: "gcNpcDiceControl",
  order: 9136,
  chatControls(ctx) {
    if (ctx.actor?.type === "agent" && !ctx.user?.isGM) return playerCriticalControls(ctx);
    if (!npcOpen(ctx)) return null;
    const { message, check, actor } = ctx;
    let die = 4;
    try {
      die = gcDieType(spendProfile(actor));
    } catch {
      /* an incomplete NPC profile rolls the basic die */
    }
    const controls = gcBoostable(check, actor, message)
      ? [
          {
            label: loc`GC boost (+1d${die})`,
            key: "gcBoost",
            placement: "card",
            ...(diceNotSetUp() ? { disabled: diceNotSetUp() } : {}),
            run: () => gcBoostCard(message, actor)
          }
        ]
      : [];
    if (check.threatConfirmed && !check.criticalSuccess && !check.criticalFailure && !check.criticalDeclined) {
      // Bloodbath (p.406): a special NPC's threat is a critical hit unless the GC pays a die to hold it back.
      if (actor.bloodbathPending?.(check))
        controls.unshift({
          label: loc`Decline the critical hit (1 GC die)`,
          key: "declineCritical",
          placement: "card",
          emphasis: "quiet",
          run: () => actor.declineCritical(message)
        });
      const refusal = criticalRefusal(check, actor) || diceNotSetUp();
      let started = false;
      try {
        assertDamageNotStarted(actor, message, { allowCover: true });
      } catch {
        started = true;
      }
      // Damage already rolled has given the threat up: the press is not offered.
      if (!started) {
        const quick = refusal ? null : quickNpcCritical(actor, check, message);
        controls.unshift({
          label: loc`Activate threat… (GC dice)`,
          placement: "card",
          // Before its damage, an attack's threat is the card's next step, since rolling damage first gives it up.
          ...(!refusal && check.checkKind === "attack" ? { emphasis: "primary" } : {}),
          // A GC step: once the key has opened it and the GC let it be, the next press moves on to Roll damage.
          gcStep: true,
          gcOptional: true,
          ...(quick?.hint ? { hint: quick.hint } : {}),
          ...(refusal ? { disabled: refusal } : {}),
          run: event => {
            const liveCheck = message.flags?.spycraft2 ?? check;
            const fast = skipDialog(event) ? quickNpcCritical(actor, liveCheck, message) : null;
            if (fast) return gcActivateThreat(message, actor, { preset: fast.preset.id });
            return gcActivateThreat(message, actor);
          }
        });
      }
    }
    return controls.length ? controls : null;
  }
});

/** Critical reviews open on this GC's client: the roll's uuid → { work, asked }, with every request it answers. */
const criticalReviews = new Map();
const criticalWaiting = check =>
  check.criticalRequest?.state === "waiting" && heldTimeLeft(check.criticalRequest.expiresAt);

export async function requestCriticalReview(message, actor) {
  const check = message.flags.spycraft2;
  if (criticalWaiting(check)) return null;
  const request = {
    id: foundry.utils.randomID(),
    userId: game.user.id,
    // The GC it goes to: when that GC leaves, the request is closed and offered again (held-requests.mjs).
    gcId: game.users?.activeGM?.id ?? null,
    state: "waiting",
    // Never shorter than the time the GC has to answer, so a request is not closed while the GC still can.
    expiresAt: heldDeadline(Math.max(5 * 60, askTimeoutSeconds() + 10) * 1000),
    evidence: rollEvidence(check)
  };
  // Whole, in place of any earlier request: nothing of one that ended (its reason, who ended it) stays on this one.
  await message.update(Object.fromEntries([replacementEntry("flags.spycraft2.criticalRequest", request)]));
  try {
    const activated = await whileAsking(request.id, () =>
      askGC("activatePlayerCritical", {
        messageUuid: message.uuid,
        actorUuid: actor.uuid,
        requestId: request.id
      })
    );
    return activated
      ? { cardStatus: loc`The GC activated ${characterName(actor)}'s critical. Continue from the updated roll card.` }
      : null;
  } catch (error) {
    // A request already closed for this client (its GC left) keeps the reason it was closed with.
    const current = message.flags.spycraft2.criticalRequest;
    if (current?.id === request.id && current.state === "waiting")
      await message.update({
        "flags.spycraft2.criticalRequest.state": "failed",
        "flags.spycraft2.criticalRequest.reason": error.message
      });
    throw error;
  }
}

registerRelay("activatePlayerCritical", {
  alwaysAsk: true,
  get acceptLabel() {
    return loc`Review critical`;
  },
  resultLabel: value =>
    value
      ? loc`Critical activated. Continue from the updated roll card.`
      : loc`Critical review closed. Continue from the roll card.`,
  async describe(data) {
    const actor = await fromUuid(data.actorUuid);
    return loc`${esc(characterName(actor) || loc`Character`)} requests a critical. Review its effect and payment before spending dice.`;
  },
  async run(data, user, { stillAsked } = {}) {
    const message = await fromUuid(data.messageUuid);
    const check = message?.flags?.spycraft2;
    const actor = check?.actorUuid ? await fromUuid(check.actorUuid) : null;
    const request = check?.criticalRequest;
    if (
      actor?.type !== "agent" ||
      actor.uuid !== data.actorUuid ||
      !actor.testUserPermission?.(user, "OWNER") ||
      request?.id !== data.requestId ||
      request.userId !== user.id ||
      !criticalWaiting(check) ||
      request.evidence !== rollEvidence(check) ||
      !check.threatConfirmed ||
      check.criticalSuccess ||
      check.criticalFailure ||
      check.resolved ||
      check.superseded
    )
      throw new Refusal(loc`This character's critical request changed. Review its current card before asking again.`);
    // Asked again while the first review is still open (its own request may have run out): one review answers both.
    const open = criticalReviews.get(message.uuid);
    if (open) {
      open.asked.set(request.id, stillAsked);
      return open.work;
    }
    const review = { asked: new Map([[request.id, stillAsked]]), work: null };
    const current = () => review.asked.has(message.flags.spycraft2.criticalRequest?.id);
    // The review counts while any request it answers does.
    const anyAsked = () => {
      let late = null;
      for (const check of review.asked.values())
        try {
          return check?.();
        } catch (error) {
          late = error;
        }
      throw late;
    };
    review.work = (async () => {
      try {
        const result = await actor.activateCritical(message, { stillAsked: anyAsked });
        if (current())
          await message.update({
            "flags.spycraft2.criticalRequest.state": result ? "complete" : "cancelled",
            "flags.spycraft2.criticalRequest.decidedBy": game.user.id
          });
        return !!result;
      } catch (error) {
        if (current())
          await message.update({
            "flags.spycraft2.criticalRequest.state": "failed",
            "flags.spycraft2.criticalRequest.reason": error.message
          });
        throw error;
      } finally {
        criticalReviews.delete(message.uuid);
      }
    })();
    criticalReviews.set(message.uuid, review);
    return review.work;
  }
});

export function playerCriticalControls({ actor, check, message, user }) {
  if (
    user?.isGM ||
    actor?.type !== "agent" ||
    !actor.isOwner ||
    !message.isAuthor ||
    !Number.isFinite(check.rawTotal) ||
    !check.threatConfirmed ||
    check.errorConfirmed ||
    check.criticalSuccess ||
    check.criticalFailure ||
    check.criticalDeclined ||
    check.resolved ||
    check.superseded ||
    check.npcDefensePending
  )
    return null;
  try {
    assertDamageNotStarted(actor, message, { allowCover: true });
  } catch {
    return null;
  }
  const reason = criticalWaiting(check)
    ? loc`The GC is reviewing this critical. No dice are spent until it is approved.`
    : !gcAvailable()
      ? loc`No GC is connected. Ask again when the GC joins.`
      : criticalFundingReason(actor.actionDiceFundingSystem ?? actor.system, check, {
          message,
          periods: actor.usagePeriods
        });
  const asked = criticalWaiting(check);
  return [
    {
      // Waiting, the button says it has been asked, on every copy of the card (the request is a flag on the card).
      label: asked
        ? loc`Asked the GC: critical`
        : check.checkKind === "attack"
          ? loc`Ask GC to activate critical hit`
          : loc`Ask GC to activate critical success`,
      // The cost is the roller's own action dice, paid only once the GC approves the effect.
      hint:
        check.checkKind === "attack"
          ? loc`Costs your own action dice once the GC approves the effect (usually 1). Damage reduction that stops all the damage also stops the critical (p.332).`
          : loc`Costs your own action dice once the GC approves the effect (usually 1).`,
      placement: "card",
      key: "requestCritical",
      ...(!reason && check.checkKind === "attack" ? { emphasis: "primary" } : {}),
      ...(reason ? { disabled: reason } : {}),
      run: () => requestCriticalReview(message, actor)
    }
  ];
}

export function opponentCriticalPayer(check, user = globalThis.game?.user) {
  if (!check?.errorConfirmed || check.criticalFailure || check.resolved || check.superseded) return null;
  const targetUuid = check.attackResolution?.targetUuid || check.attackContext?.targetActorUuid;
  if (!targetUuid) return null;
  const payer = globalThis.fromUuidSync?.(targetUuid);
  return payer?.type === "agent" && payer.testUserPermission?.(user, "OWNER") ? payer : null;
}

async function requestActors(data, user) {
  const message = await fromUuid(data.messageUuid),
    check = message?.flags?.spycraft2;
  const actor = check?.actorUuid ? await fromUuid(check.actorUuid) : null;
  const payer = opponentCriticalPayer(check, user);
  if (actor?.type !== "npc" || !payer || payer.uuid !== data.payerUuid)
    throw new Refusal(loc`This NPC's error is no longer waiting for an opponent to activate it.`);
  return { actor, payer, message };
}

registerRelay("opponentCritical", {
  alwaysAsk: true,
  get acceptLabel() {
    return loc`Review critical miss`;
  },
  resultLabel: value =>
    value
      ? loc`Critical miss activated. Continue from the updated roll card.`
      : loc`Critical miss review closed. Continue from the roll card.`,
  async describe(data, user) {
    const { actor, payer } = await requestActors(data, user);
    return loc`${esc(characterName(payer))} asks to activate ${esc(characterName(actor))}'s critical miss using their own action dice. Choose the effect and review the cost.`;
  },
  // The card itself says the critical miss has been asked, on every copy and after a reload, until the GC answers.
  async pending(data, user) {
    const { message, payer } = await requestActors(data, user);
    await message.update({
      "flags.spycraft2.opponentCriticalAsk": {
        userId: user.id,
        payerUuid: payer.uuid,
        // This GC holds the request: the mark stands only while this GC is here (held-requests.mjs).
        gcId: game.user.id,
        expiresAt: heldDeadline(askTimeoutSeconds() * 1000 + 10000)
      }
    });
  },
  async settled(data) {
    const message = await fromUuid(data.messageUuid);
    if (message?.flags?.spycraft2?.opponentCriticalAsk)
      await message.update(Object.fromEntries([deletionEntry("flags.spycraft2.opponentCriticalAsk")]));
  },
  async run(data, user, { stillAsked } = {}) {
    const { actor, payer, message } = await requestActors(data, user);
    return actor.activateCritical(message, { preferredPayerUuid: payer.uuid, stillAsked });
  }
});

/**
 * Whether the card records a critical-miss request the GC has not answered yet: one that has not run out, and whose
 * GC is still connected.
 */
const opponentCriticalAsked = check =>
  heldTimeLeft(check?.opponentCriticalAsk?.expiresAt) && !heldRequestGcGone(check.opponentCriticalAsk);

/** NPC cards whose critical miss this client has asked about: shown at once, before the GC's mark reaches the card. */
const opponentCriticalAsks = new Set();
const ASKED_MISS = () => loc`Asked the GC: critical miss`;

/** Every copy of the card on screen (the chat log and any pop-out) shows the ask as made at once. */
function markOpponentCriticalCopies(message) {
  const copies = globalThis.document?.querySelectorAll?.(
    `[data-message-id="${message.id}"] button[data-roll-key="opponentCritical"]`
  );
  for (const copy of copies ?? []) {
    copy.disabled = true;
    copy.textContent = ASKED_MISS();
    copy.setAttribute("data-tooltip", loc`The GC is reviewing this critical miss.`);
  }
}

export async function askOpponentCritical(message, actor, payer) {
  if (opponentCriticalAsks.has(message.uuid) || opponentCriticalAsked(message.flags?.spycraft2)) return null;
  opponentCriticalAsks.add(message.uuid);
  markOpponentCriticalCopies(message);
  try {
    if (gcAvailable()) ui.notifications?.info?.(loc`Sent to the GC: critical miss on ${characterName(actor)}.`);
    return await askGC("opponentCritical", { messageUuid: message.uuid, payerUuid: payer.uuid });
  } finally {
    opponentCriticalAsks.delete(message.uuid);
    // Every copy is drawn again, so a button drawn disabled while the ask was open comes back with its action
    // rather than merely enabled.
    redrawCardCopies(message);
  }
}

export function opponentCriticalControls({ actor, check, message, user }) {
  if (user?.isGM || actor?.type !== "npc") return [];
  const payer = opponentCriticalPayer(check, user);
  if (!payer) return [];
  const asked = opponentCriticalAsks.has(message.uuid) || opponentCriticalAsked(check),
    label = loc`Ask the GC to activate this critical miss`;
  return [
    {
      label: asked ? ASKED_MISS() : label,
      // The cost is the player's own action dice, paid only once the GC has chosen the effect.
      hint: loc`Costs your own action dice once the GC chooses the effect and its cost.`,
      placement: "card",
      key: "opponentCritical",
      ...(asked
        ? { disabled: loc`The GC is reviewing this critical miss.` }
        : gcAvailable()
          ? {}
          : { disabled: loc`No GC is connected. Ask again when the GC joins.` }),
      run: () => askOpponentCritical(message, actor, payer)
    }
  ];
}
