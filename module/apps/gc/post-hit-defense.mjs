import { deletionEntry } from "../../rules/record-patch.mjs";
import {
  beginNpcHitDefense,
  npcHitDefenseOutcome,
  npcHitDefenseCanBenefit,
  addNpcHitDefenseDie,
  npcDefenseRerollProof,
  correctNpcHitDefense,
  npcHitBaseDefense,
  reopenNpcHitDefense,
  REOPEN_OUTCOME_KEYS
} from "../../rules/gc/post-hit-defense.mjs";
import { rollEvidence } from "../../rules/outcomes.mjs";
import { actionDieTotal, gcDieType } from "../../rules/gc/gc-spend.mjs";
import { spendProfile } from "./npc-play.mjs";
import { isDramaticScene } from "./state.mjs";
import { readSetting } from "../../settings.mjs";
import { queueResources } from "../../services/transactions.mjs";
import { gcDiceStatus } from "../../services/gc-dice.mjs";
import { sameValues } from "../../rules/equal.mjs";
import { systemDialog } from "../dialog-theme.mjs";
import { applyUndo, postUndo } from "../undo.mjs";
import { assertDamageNotStarted, damageHitCount } from "../../documents/actor/damage-hits.mjs";
import { countClaims, undoCountShift, releaseCountShift } from "../../documents/actor/count-shifts.mjs";
import { turnStartedSince } from "../flat-footed-delivery.mjs";
import { deliverNpcDefenseDie, writeNpcDefenseDelivery, recoverNpcDefense } from "./npc-defense.mjs";
import { esc } from "../../html.mjs";
import { formDialog, fieldsMarkup } from "../dialog-kit.mjs";
import { loc } from "../../i18n.mjs";
import { Refusal } from "../../error-notices.mjs";
import { characterName } from "../../rules/token-numbers.mjs";

const periods = () => {
  const p = readSetting("usagePeriods", {});
  return { session: String(p?.session ?? "initial"), scene: String(p?.scene ?? "initial") };
};
const pending = message => message?.flags?.spycraft2?.npcDefensePending;
const delivery = message => message?.flags?.spycraft2?.gcDefenseDelivery;
const requireGC = () => {
  if (!game.user?.isGM) throw new Refusal(loc`The GC decides post-hit NPC Defense.`);
};
async function writeReview(message, record) {
  try {
    await message.update({ "flags.spycraft2.npcDefensePending": record });
  } catch (error) {
    if (!sameValues(pending(message), record)) throw error;
  }
}
async function context(attack) {
  requireGC();
  const review = pending(attack),
    check = attack?.flags?.spycraft2;
  if (!review || review.attackerUuid !== check?.actorUuid)
    throw new Refusal(loc`Choose an attack waiting for the GC's NPC Defense decision.`);
  const npc = await fromUuid(review.targetUuid),
    attacker = await fromUuid(review.attackerUuid);
  if (npc?.type !== "npc" || !npc.isOwner || !attacker?.isOwner)
    throw new Refusal(loc`The NPC or attacking character is unavailable for this decision.`);
  return { review, check, npc, attacker };
}
function unresolvedDelivery(npc, attackUuid = null) {
  return [...(game.messages ?? [])].find(
    m =>
      delivery(m)?.actorUuid === npc.uuid &&
      (!attackUuid || delivery(m).attackUuid === attackUuid) &&
      ["reserved", "rolling", "rolled"].includes(delivery(m).state)
  );
}

/** Record the hit first; defer all hit/miss settlements until the GC finishes its reaction. */
export async function beginNpcDefenseReview(message, attacker, target, resolution) {
  if (!isDramaticScene() || target?.type !== "npc" || !resolution.hit) return null;
  const expected = rollEvidence(message.flags.spycraft2);
  return queueResources(
    [attacker],
    async () => {
      const check = message.flags.spycraft2;
      if (!attacker.isOwner || rollEvidence(check) !== expected || check.resolved || check.superseded)
        throw new Refusal(loc`The attack changed before its NPC Defense decision could be logged.`);
      if (pending(message)) return pending(message);
      const review = beginNpcHitDefense(check, resolution, {
        id: foundry.utils.randomID(),
        attackerUuid: attacker.uuid,
        targetUuid: target.uuid,
        ...periods(),
        combat: check.rollCombat ?? null,
        feats: check.npcDefenseReroll?.feats ?? attacker.system.activeFeatNames ?? []
      });
      await writeReview(message, review);
      return review;
    },
    { messages: [message] }
  );
}

export async function validateNpcDefenseReroll({ actor, options, checkKind }) {
  const proof = options?.npcDefenseReroll;
  if (!proof) return;
  const source = options.rerollOf ? await fromUuid(options.rerollOf) : null;
  if (
    checkKind !== "attack" ||
    source?.flags?.spycraft2?.actorUuid !== actor.uuid ||
    !sameValues(npcDefenseRerollProof(source.flags.spycraft2, source.uuid), proof)
  )
    throw new Refusal(loc`A replacement attack must retain its original paid NPC Defense and target.`);
}

function actualDie(record, rolls) {
  if (
    record?.kind !== "postHit" ||
    record.explodeLow !== true ||
    ![4, 6, 8, 10, 12].includes(record.die) ||
    !Array.isArray(rolls) ||
    !rolls.length
  )
    throw new Refusal(loc`Review the dramatic post-hit Defense die.`);
  const r = actionDieTotal(record.die, rolls, { explodeLow: true });
  if (!r.complete || r.used !== rolls.length) throw new Refusal(loc`Record the complete exploding Defense die.`);
  return r.total;
}
async function applyHitDie(npc, source, rolls, { recovering = false, note = "" } = {}) {
  const record = delivery(source);
  if (record.state === "complete") return record;
  const total = actualDie(record, rolls),
    attack = await fromUuid(record.attackUuid),
    ctx = await context(attack);
  if (ctx.npc.uuid !== npc.uuid || ctx.review.id !== record.reviewId)
    throw new Refusal(loc`The post-hit Defense delivery no longer matches its NPC and attack.`);
  if (
    !recovering &&
    (!isDramaticScene() ||
      periods().scene !== record.scene ||
      periods().session !== record.session ||
      gcDieType(spendProfile(npc)) !== record.die)
  )
    throw new Refusal(loc`The scene, session or NPC die changed. Recover the saved post-hit Defense die.`);
  const boost = { id: record.id, sourceUuid: source.uuid, die: record.die, rolls: [...rolls], total },
    next = addNpcHitDefenseDie(record.beforeReview, ctx.check, boost);
  if (!sameValues(ctx.review, record.beforeReview) && !sameValues(ctx.review, next))
    throw new Refusal(
      loc`Another decision changed this attack. Review its existing Defense dice before completing this delivery.`
    );
  await writeReview(attack, next);
  const outcome = npcHitDefenseOutcome(next, ctx.check),
    complete = {
      ...record,
      rolls: [...rolls],
      state: "complete",
      afterReview: next,
      result: { total, defense: outcome.defense, hit: outcome.hit, hits: outcome.hits },
      ...(recovering ? { recovery: { reviewerId: game.user.id, note } } : {})
    };
  await writeNpcDefenseDelivery(source, complete, {
    content: `<p>${loc`${esc(npc.name)}: Defense +${total} against this attack only. The attack now ${outcome.hit ? loc`hits` : loc`misses`}; finish its GC decision before damage.`}</p>`
  });
  return complete;
}
async function hitReceipt(npc, source) {
  if ([...(game.messages ?? [])].some(m => m.flags?.spycraft2?.undo?.gcDefenseDeliveryUuid === source.uuid)) return;
  const record = delivery(source);
  await postUndo(loc`${npc.name}: +${record.result.total} Defense against one pending attack`, [], {
    gcDice: 1,
    gcDiceSession: record.session,
    gcDefenseDeliveryUuid: source.uuid,
    npcHitDefenseUndo: {
      actorUuid: npc.uuid,
      attackUuid: record.attackUuid,
      reviewId: record.reviewId,
      before: record.beforeReview,
      after: record.afterReview
    }
  });
}

export async function boostNpcHitDefense(attack, { public: publicResult = false, expectedReview } = {}) {
  const first = await context(attack);
  const expected = structuredClone(expectedReview ?? first.review);
  return queueResources(
    [first.npc, first.attacker],
    async () => {
      const ctx = await context(attack),
        p = periods(),
        pool = gcDiceStatus();
      if (!sameValues(ctx.review, expected))
        throw new Refusal(loc`Another Defense decision changed this attack. Review the current state before spending.`);
      if (!npcHitDefenseCanBenefit(ctx.review, ctx.check))
        throw new Refusal(loc`Further Defense cannot reduce this attack's remaining hit. Keep the attack result.`);
      if (ctx.review.state !== "pending" || !npcHitDefenseOutcome(ctx.review, ctx.check).hit)
        throw new Refusal(loc`The attack must still hit before another NPC Defense die is spent.`);
      if (!isDramaticScene() || p.scene !== ctx.review.scene || p.session !== ctx.review.session)
        throw new Refusal(
          loc`The original dramatic scene or session ended. Finalize or review the saved attack without a new die.`
        );
      if (!pool.current || pool.value < 1)
        throw new Refusal(loc`No initialized GC die is available for this reaction.`);
      if (unresolvedDelivery(ctx.npc))
        throw new Refusal(loc`Recover the NPC's interrupted Defense delivery before rolling again.`);
      const record = {
          version: 1,
          kind: "postHit",
          id: foundry.utils.randomID(),
          actorUuid: ctx.npc.uuid,
          attackUuid: attack.uuid,
          reviewId: ctx.review.id,
          ...p,
          die: gcDieType(spendProfile(ctx.npc)),
          explodeLow: true,
          state: "reserved",
          rolls: [],
          beforeReview: structuredClone(ctx.review)
        },
        source = await ChatMessage.create({
          speaker: ChatMessage.getSpeaker({ actor: ctx.npc }),
          whisper: publicResult ? [] : ChatMessage.getWhisperRecipients("GM").map(u => u.id),
          content: `<p>${loc`${esc(ctx.npc.name)}: post-hit Defense die reserved for this attack.`}</p>`,
          flags: {
            spycraft2: {
              actorUuid: ctx.npc.uuid,
              checkKind: "gcDefenseDelivery",
              actionDiceAllowed: false,
              gcDefenseDelivery: record
            }
          }
        });
      return deliverNpcDefenseDie(ctx.npc, source, record, {
        beforeRoll: async () => {
          const live = await context(attack);
          if (
            !sameValues(live.review, record.beforeReview) ||
            !isDramaticScene() ||
            periods().scene !== record.scene ||
            gcDieType(spendProfile(live.npc)) !== record.die
          )
            throw new Refusal(loc`The pending attack or NPC changed before the Defense die could be rolled.`);
          npcHitDefenseOutcome(live.review, live.check);
        },
        apply: rolls => applyHitDie(ctx.npc, source, rolls),
        receipt: () => hitReceipt(ctx.npc, source)
      });
    },
    { messages: [attack] }
  );
}

export async function recoverNpcHitDefense(npc, source, input = {}) {
  requireGC();
  const record = delivery(source);
  if (record?.kind !== "postHit" || record.actorUuid !== npc.uuid)
    throw new Refusal(loc`Choose the NPC's post-hit Defense delivery.`);
  const attack = await fromUuid(record.attackUuid),
    ctx = await context(attack);
  return recoverNpcDefense(npc, source, input, {
    kind: "postHit",
    actors: [ctx.attacker],
    messages: [attack],
    validate: actualDie,
    apply: applyHitDie,
    receipt: hitReceipt
  });
}

export async function reviewNpcHitDefense(attack, { action, finalize } = {}) {
  let ctx = await context(attack);
  const shown = structuredClone(ctx.review);
  if (unresolvedDelivery(ctx.npc, attack.uuid))
    throw new Refusal(loc`Recover the pending Defense die before finalizing this attack.`);
  const result = ctx.review.state === "finalizing" ? ctx.review.final : npcHitDefenseOutcome(ctx.review, ctx.check);
  if (!action) {
    const pool = gcDiceStatus(),
      canBoost =
        ctx.review.state === "pending" &&
        npcHitDefenseCanBenefit(ctx.review, ctx.check) &&
        isDramaticScene() &&
        periods().scene === ctx.review.scene &&
        periods().session === ctx.review.session &&
        pool.current &&
        pool.value > 0;
    const input = await systemDialog.input({
      window: { title: loc`${ctx.npc.name}: Defense decision` },
      rejectClose: false,
      ok: { label: loc`Apply decision` },
      content: fieldsMarkup([
        {
          note: loc`Attack result ${ctx.check.effectiveTotal}; Defense ${result.defense}. This is ${result.hit ? loc`a hit` : loc`a miss`}${result.hits > 1 ? loc` (${result.hits} hits)` : ""}. Damage and on-hit effects wait for final settlement.`
        },
        ctx.check.effectiveTotal >= 75 && {
          note: ctx.check.coverAwaiting
            ? loc`Triumph critically hit cover; only reviewed penetrating damage reaches this target. Defense may still reduce additional shots.`
            : loc`Triumph preserves one critical hit. Defense may still reduce additional burst or autofire hits.`
        },
        {
          select: "action",
          label: loc`Decision`,
          options: [
            ["finalize", loc`Finalize outcome`, loc`Lock in this hit or miss and allow damage and on-hit effects.`],
            ...(canBoost
              ? [["boost", loc`Spend 1 GC die`, loc`Boost this NPC's Defense against this attack only.`]]
              : []),
            ...(!ctx.check.coverAwaiting && ctx.review.state === "pending" && ctx.review.boosts.length === 0
              ? [
                  [
                    "correct",
                    loc`Return for correction`,
                    loc`Return the attack for a Defense correction with no dice spent.`
                  ]
                ]
              : []),
            ...(!ctx.check.coverAwaiting && ctx.review.state === "pending" && ctx.review.boosts.length
              ? [["fix", loc`Correct Defense`, loc`Update the NPC's Defense and keep the paid GC dice.`]]
              : [])
          ]
        }
      ])
    });
    if (!input) return null;
    action = input.action;
  }
  if (action === "boost") return boostNpcHitDefense(attack, { expectedReview: shown });
  if (action === "fix") return fixNpcHitDefense(attack, { expectedReview: shown });
  if (action === "correct")
    return queueResources(
      [ctx.npc, ctx.attacker],
      async () => {
        const live = await context(attack);
        if (
          !sameValues(live.review, shown) ||
          live.review.state !== "pending" ||
          live.review.boosts.length ||
          unresolvedDelivery(live.npc, attack.uuid)
        )
          throw new Refusal(loc`Undo any paid Defense dice before returning this attack for correction.`);
        await attack.update({ ...Object.fromEntries([deletionEntry("flags.spycraft2.npcDefensePending")]) });
        return null;
      },
      { messages: [attack] }
    );
  if (action !== "finalize" || typeof finalize !== "function")
    throw new Refusal(loc`Finalize this decision from the original attack card.`);
  const expected = shown;
  const prepared = await queueResources(
    [ctx.npc, ctx.attacker],
    async () => {
      ctx = await context(attack);
      if (!sameValues(ctx.review, expected) || unresolvedDelivery(ctx.npc, attack.uuid))
        throw new Refusal(loc`The pending Defense decision changed. Review it again.`);
      if (ctx.review.state === "finalizing") return ctx.review;
      const final = npcHitDefenseOutcome(ctx.review, ctx.check),
        next = { ...ctx.review, state: "finalizing", final, reviewerId: game.user.id };
      await writeReview(attack, next);
      return next;
    },
    { messages: [attack] }
  );
  // The actor's own settlement acquires its resources; do not nest that actor transaction here.
  return finalize(prepared.final, ctx.npc, prepared.id);
}

export async function spendPostHitDefenseForNPC(npc, input = {}) {
  requireGC();
  if (npc?.type !== "npc" || !npc.isOwner)
    throw new Refusal(loc`Choose the NPC receiving this post-hit Defense boost.`);
  let uuid = input.attackUuid;
  if (!uuid) {
    const choices = [...(game.messages ?? [])].filter(
      m => pending(m)?.targetUuid === npc.uuid && pending(m).state === "pending"
    );
    if (!choices.length)
      throw new Refusal(loc`Resolve a hit against this NPC first; its pending decision identifies the attack.`);
    const picked = await systemDialog.input({
      window: { title: loc`${npc.name}: post-hit Defense die` },
      rejectClose: false,
      ok: { label: loc`Spend 1 GC die` },
      content: `<label>${loc`Pending attack`} <select name="attackUuid">${choices.map(m => `<option value="${esc(m.uuid)}">${esc(pending(m).original.targetName || npc.name)} · ${loc`attack result ${m.flags.spycraft2.effectiveTotal}`}</option>`).join("")}</select></label>`
    });
    if (!picked) return null;
    uuid = picked.attackUuid;
  }
  const attack = await fromUuid(uuid);
  if (pending(attack)?.targetUuid !== npc.uuid) throw new Refusal(loc`Choose a pending hit on this exact NPC.`);
  return boostNpcHitDefense(attack, { public: input.public === true });
}

export function npcHitDeliveryControls({ check, actor, message, user }) {
  const r = check?.gcDefenseDelivery;
  if (!user?.isGM || actor?.type !== "npc" || r?.kind !== "postHit" || r.state === "cancelled") return [];
  const held = gcDiceStatus().settlementReview,
    hasUndo = [...(game.messages ?? [])].some(m => m.flags?.spycraft2?.undo?.gcDefenseDeliveryUuid === message.uuid);
  return r.state !== "complete" || !hasUndo || (held?.needsReview && held.messageUuid === message.uuid)
    ? [
        {
          label: r.state === "reserved" ? loc`Release unrolled reservation` : loc`Recover post-hit Defense die`,
          placement: "card",
          run: () => recoverNpcHitDefense(actor, message)
        }
      ]
    : [];
}

/**
 * Correct the NPC's Defense on a pending decision after GC dice were paid. The paid dice and their cards stay as
 * they are; the review keeps each correction (old value, new value, who and why) and the final outcome carries them.
 */
export async function fixNpcHitDefense(attack, { expectedReview = null, defense, reason } = {}) {
  const ctx = await context(attack),
    shown = expectedReview ?? structuredClone(ctx.review);
  if (defense === undefined) {
    const input = await formDialog({
      title: loc`${ctx.npc.name}: correct Defense`,
      intro: loc`Paid Defense dice stay as rolled. Enter the Defense the NPC should have had before them.`,
      ok: loc`Correct Defense`,
      fields: [
        {
          number: "defense",
          label: loc`Corrected Defense`,
          min: 0,
          step: 1,
          value: npcHitBaseDefense(ctx.review),
          required: true
        },
        { text: "reason", label: loc`Reason`, maxlength: 200, required: true }
      ]
    });
    if (!input) return null;
    ({ defense, reason } = input);
  }
  return queueResources(
    [ctx.npc, ctx.attacker],
    async () => {
      const live = await context(attack);
      if (!sameValues(live.review, shown) || unresolvedDelivery(live.npc, attack.uuid))
        throw new Refusal(loc`The pending Defense decision changed. Review it again.`);
      const next = correctNpcHitDefense(live.review, live.check, {
        defense: Number(defense),
        by: game.user.id,
        reason
      });
      await writeReview(attack, next);
      return next;
    },
    { messages: [attack] }
  );
}

function replacementAttackFor(attackUuid) {
  return [...(game.messages ?? [])].find(
    m =>
      m.flags?.spycraft2?.npcDefenseReroll?.sourceAttackUuid === attackUuid ||
      m.flags?.spycraft2?.rerollOf === attackUuid
  );
}

function reopenUpdate(check, snapshot, reopened) {
  const restored = structuredClone(check);
  const update = {
    "flags.spycraft2.npcDefensePending": reopened,
    ...Object.fromEntries([
      deletionEntry("flags.spycraft2.attackResolution"),
      deletionEntry("flags.spycraft2.gcPostHitDefense"),
      deletionEntry("flags.spycraft2.npcDefenseFinalized"),
      ...(Object.hasOwn(check, "flatFootedEnd") ? [deletionEntry("flags.spycraft2.flatFootedEnd")] : []),
      ...(Object.hasOwn(check, "gunplayCount") ? [deletionEntry("flags.spycraft2.gunplayCount")] : [])
    ])
  };
  delete restored.attackResolution;
  delete restored.gcPostHitDefense;
  delete restored.npcDefenseFinalized;
  delete restored.flatFootedEnd;
  delete restored.gunplayCount;
  restored.npcDefensePending = reopened;
  for (const key of REOPEN_OUTCOME_KEYS)
    if (Object.hasOwn(snapshot.beforeOutcome, key)) {
      update[`flags.spycraft2.${key}`] = structuredClone(snapshot.beforeOutcome[key]);
      restored[key] = structuredClone(snapshot.beforeOutcome[key]);
    } else if (Object.hasOwn(check, key)) {
      Object.assign(update, Object.fromEntries([deletionEntry(`flags.spycraft2.${key}`)]));
      delete restored[key];
    }
  if (Object.hasOwn(snapshot.beforeOutcome, "flavor")) update.flavor = snapshot.beforeOutcome.flavor;
  npcHitDefenseOutcome(reopened, restored);
  return { update, restored };
}

/**
 * Reopen a finalized NPC Defense decision as pending without losing its paid GC dice. Undoes what the hit did that
 * the system tracks (flat-footed removal, Gunplay Count shift, confirmed outcome) and refuses if damage, cover,
 * criticals, or a replacement attack already built on the finalized result. Anything else the table did because of
 * the hit (a follow-up attack, say) is for the GC to review.
 *
 * The attack is first marked as being reopened under its locks, so no damage can be reserved on it while the hit's
 * effects are undone. If a step fails, the mark stays and reopening again resumes where it stopped.
 */
export async function reopenNpcHitDefenseDecision(attack, { reason } = {}) {
  requireGC();
  const initialCheck = attack?.flags?.spycraft2,
    initialSnapshot = initialCheck?.npcDefenseFinalized;
  if (!initialCheck?.gcPostHitDefense) throw new Refusal(loc`Choose an attack with a finalized NPC Defense decision.`);
  if (!initialSnapshot)
    throw new Refusal(
      loc`This finalized Defense decision has no saved state from before the hit. Use Undo or review by hand.`
    );
  const npc = await fromUuid(initialSnapshot.review?.targetUuid),
    attacker = await fromUuid(initialSnapshot.review?.attackerUuid);
  if (npc?.type !== "npc" || !npc.isOwner || !attacker?.isOwner)
    throw new Refusal(loc`The NPC or attacking character is unavailable for this decision.`);
  // The card's marker names the Count claim; if writing that marker failed, the claim is still found from the
  // attack's own trigger, provided it names this attack as its source.
  const gunplayKey = (check = attack.flags?.spycraft2) => {
    if (check?.gunplayCount?.receiptKey) return check.gunplayCount.receiptKey;
    const triggerId = check?.countContext?.triggerId,
      key = triggerId ? `${triggerId}-gunplayCount` : null;
    return key && countClaims(attacker)[key]?.sourceUuid === attack.uuid ? key : null;
  };
  const assertEligible = check => {
    if (!check.npcDefenseReopening) assertDamageNotStarted(attacker, attack);
    if (replacementAttackFor(attack.uuid))
      throw new Refusal(loc`A replacement attack already carried this Defense decision forward. Review it by hand.`);
    if (unresolvedDelivery(npc, attack.uuid))
      throw new Refusal(loc`Recover the pending Defense die before reopening this decision.`);
    if (check.flatFootedEnd?.state === "review")
      throw new Refusal(loc`Review the queued flat-footed removal on this attack before reopening.`);
    // A removal still waiting for the GC's client could land after step 2 decided flat-footed, so let it finish.
    if (check.flatFootedEnd && check.flatFootedEnd.state !== "complete")
      throw new Refusal(loc`Let the queued flat-footed removal on this attack finish before reopening.`);
    if (gunplayKey(check)) {
      const row = countClaims(attacker)[gunplayKey(check)];
      if (row && !["recorded", "undone", "reviewed"].includes(row.state))
        throw new Refusal(
          loc`This attack's Gunplay Count change already took effect. Review its Count history before reopening.`
        );
    }
    return reopenNpcHitDefense(check.npcDefenseFinalized, check, { by: game.user.id, reason: reason ?? "-" });
  };
  // The reopening may finish only once its Gunplay claim is withdrawn and freed (or was reviewed by hand).
  const assertGunplayWithdrawn = () => {
    const row = gunplayKey() && countClaims(attacker)[gunplayKey()];
    if (row && row.state !== "reviewed")
      throw new Refusal(
        loc`This attack's Gunplay Count change could not be withdrawn yet. Reopen again to retry, or keep the hit.`
      );
  };
  // Check before asking for a reason, so the GC does not type one for an attack that cannot be reopened.
  assertEligible(initialCheck);
  // A resumed reopening keeps the reason it was started with.
  if (reason === undefined && initialCheck.npcDefenseReopening?.reason)
    reason = initialCheck.npcDefenseReopening.reason;
  if (reason === undefined) {
    const input = await formDialog({
      title: loc`${characterName(npc)}: reopen Defense decision`,
      intro: loc`Paid Defense dice stay as rolled. What the hit did on this attack is undone so you can correct Defense or spend more dice.`,
      ok: loc`Reopen decision`,
      fields: [{ text: "reason", label: loc`Reason`, maxlength: 200, required: true }]
    });
    if (!input) return null;
    ({ reason } = input);
  }
  const resuming = !!initialCheck.npcDefenseReopening;
  // Each run holds its own token on the mark. The GC keeping the hit, or a later run taking over, replaces or clears
  // it, and this run then stops before its next step.
  const token = foundry.utils.randomID();
  const assertStillReopening = () => {
    if (attack.flags?.spycraft2?.npcDefenseReopening?.token !== token)
      throw new Refusal(loc`This reopening was stopped or taken over. Check the attack card before going on.`);
  };
  // 1. Mark the attack, under the same locks that reserve its damage.
  const reserved = await queueResources(
    [npc, attacker],
    async () => {
      const check = attack.flags?.spycraft2;
      assertEligible(check);
      await attack.update(
        check.npcDefenseReopening
          ? { "flags.spycraft2.npcDefenseReopening.token": token }
          : { "flags.spycraft2.npcDefenseReopening": { by: game.user.id, reason, token } }
      );
      return true;
    },
    { messages: [attack] }
  );
  // Another client holds a lock: nothing is marked, so nothing may be undone yet.
  if (reserved !== true) return null;
  const unmark = () =>
    resuming ? null : attack.update(Object.fromEntries([deletionEntry("flags.spycraft2.npcDefenseReopening")]));
  // 2. Flat-footed first: it is the step the GC may cancel. Flat-footedness ends when the NPC's own turn starts, but
  // a skipped turn (reeling, a lost surprise round) keeps it, which the turn order alone cannot tell, so once a turn
  // has come round the GC decides with the hit's Undo card.
  // A card an earlier reopening passed over (the NPC's turn had come) belongs to that finalization, not this one.
  const passedOver = initialCheck.npcDefensePassedUndos ?? [];
  const ffUndo = [...(game.messages ?? [])]
    .reverse()
    .find(
      m =>
        m.flags?.spycraft2?.undo?.flatFootedEndAttackUuid === attack.uuid &&
        !m.flags?.spycraft2?.undo?.done &&
        !passedOver.includes(m.id)
    );
  if (initialCheck.npcDefenseReopening?.flatFootedByHand)
    globalThis.ui?.notifications?.warn(
      loc`Check that ${characterName(npc)} is flat-footed again: restoring it failed on an earlier try.`
    );
  else if (ffUndo && turnStartedSince(initialSnapshot.turnMark, npc)) {
    await attack.update({ "flags.spycraft2.npcDefensePassedUndos": [...passedOver, ffUndo.id] });
    globalThis.ui?.notifications?.warn(
      loc`${characterName(npc)} has had a turn since the hit, so flat-footed is not put back. If that turn was skipped, use the hit's Undo card.`
    );
  } else if (
    !ffUndo &&
    initialCheck.attackResolution?.hit &&
    initialSnapshot.targetFlatFooted &&
    !(npc.statuses?.has("flat-footed") || npc.statuses?.has("flatFooted")) &&
    !turnStartedSince(initialSnapshot.turnMark, npc)
  )
    // The hit took flat-footed off but left no Undo card (its effect carried other changes and was kept).
    globalThis.ui?.notifications?.warn(
      loc`The hit ended ${characterName(npc)}'s flat-footedness and it cannot be put back automatically. Set it by hand if needed.`
    );
  else if (ffUndo) {
    let restored;
    try {
      restored = await applyUndo(ffUndo);
    } catch (error) {
      // Undo marks its card done before it writes, so a failed write cannot simply be retried from that card. Keep
      // the reopening mark and hand the condition to the GC rather than pass over it on the next try.
      if (ffUndo.flags?.spycraft2?.undo?.done) {
        await attack.update({ "flags.spycraft2.npcDefenseReopening.flatFootedByHand": true });
        throw new Refusal(
          loc`Flat-footed could not be put back on ${characterName(npc)}. Set it by hand, then reopen again.`,
          {
            cause: error
          }
        );
      }
      await unmark();
      throw error;
    }
    if (restored === null) {
      await unmark();
      return null;
    }
  }
  assertStillReopening();
  // 3. Gunplay: withdraw the Count change and free its trigger, so finalizing as a hit again gives it afresh. These
  // run outside queueResources so nested actor transactions cannot deadlock.
  if (gunplayKey()) {
    const row = countClaims(attacker)[gunplayKey()];
    if (row?.state === "recorded") await undoCountShift(attacker, gunplayKey());
    if (countClaims(attacker)[gunplayKey()]?.state === "undone") await releaseCountShift(attacker, gunplayKey());
    if (row?.state === "reviewed")
      globalThis.ui?.notifications?.warn(
        loc`This attack's Gunplay Count was already reviewed by hand. If it hits again, review its Count yourself.`
      );
    assertGunplayWithdrawn();
  }
  // 4. Reopen the decision and clear the mark in one write.
  return queueResources(
    [npc, attacker],
    async () => {
      const check = attack.flags?.spycraft2;
      assertStillReopening();
      assertEligible(check);
      assertGunplayWithdrawn();
      const reopened = reopenNpcHitDefense(check.npcDefenseFinalized, check, { by: game.user.id, reason });
      const { update, restored } = reopenUpdate(check, check.npcDefenseFinalized, reopened);
      Object.assign(update, Object.fromEntries([deletionEntry("flags.spycraft2.npcDefenseReopening")]));
      // Weapon effects tied to this roll's confirmed outcome (an improvised weapon broken on a miss) follow the
      // outcome back to pending; a failed write puts them back.
      const restoreWeapon = await attacker.syncRollErrorEffect?.(restored, attack.uuid ?? attack.id);
      try {
        // A damage roll opened and cancelled before reopening leaves a ledger on the old Defense; with no hit used
        // it can go, so the corrected attack reserves damage afresh.
        if (
          damageHitCount(attacker, attack) === 0 &&
          attacker.flags?.spycraft2?.attackDamageHits?.[attack.id] !== undefined
        )
          await attacker.update(Object.fromEntries([deletionEntry(`flags.spycraft2.attackDamageHits.${attack.id}`)]));
        await attack.update(update);
      } catch (error) {
        await restoreWeapon?.();
        throw error;
      }
      return reopened;
    },
    { messages: [attack] }
  );
}

/**
 * Give up an unfinished reopening and keep the finalized hit, so its damage can be rolled. Whatever the reopening
 * already undid (flat-footed put back, Gunplay Count withdrawn) is not redone here; the GC is told to check it.
 */
export async function cancelNpcHitDefenseReopening(attack) {
  requireGC();
  const check = attack?.flags?.spycraft2;
  if (!check?.npcDefenseReopening || !check.gcPostHitDefense)
    throw new Refusal(loc`This attack has no unfinished NPC Defense reopening.`);
  await attack.update(Object.fromEntries([deletionEntry("flags.spycraft2.npcDefenseReopening")]));
  globalThis.ui?.notifications?.warn(
    loc`The hit stands. Check flat-footed and the Gunplay Count by hand: a step already undone stays undone.`
  );
  return true;
}
