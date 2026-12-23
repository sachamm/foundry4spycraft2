import { activeRollPayments, needsRollReview, pendingReviews } from "../../rules/action-die-payments.mjs";
import { queueResources, requireSettledPeriod, withRollCard, writeGrantBalance } from "../../services/transactions.mjs";
import { rememberDamageBoost } from "./damage-hits.mjs";
import { cardEntries, projectedCard, projectBoosts, rollPatch, rollEntries } from "../../rules/roll-ledger.mjs";
import { checkFlavor } from "../../rules/outcomes.mjs";
import { usedElsewhere } from "../../rules/narration.mjs";

import { actionDicePaymentRefund } from "../../rules/bonus-pools.mjs";
import { buildExceptionCommitPatch } from "../../exceptions.mjs";
import { Refusal } from "../../error-notices.mjs";
import { deletionEntry } from "../../rules/record-patch.mjs";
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

/** Whether a user owns an actor: asked of the user named, so the GC's client can check a player's claim. */
const ownedBy = (actor, user) =>
  !!actor &&
  !!user &&
  (user.isGM === true ||
    (typeof actor.testUserPermission === "function"
      ? actor.testUserPermission(user, "OWNER") === true
      : actor.isOwner === true));
const periodOf = (actor, key) => String(actor?.usagePeriods?.[key] ?? "initial");
/** The wording for a roll its owner can no longer change. */
const closedToOwner = () => loc`This roll is closed: only the GC can undo a spend on it now.`;
/** Refused when the user neither wrote the card nor owns its roller: the GC's client has to make the change. */
export const waitsForGC = () => loc`Undo on another user's roll waits for a connected GC.`;

/**
 * Why this user may not undo this spend as the one who made it, or null when they may
 * (docs/design/player-experience.md §6.2). The roll must still be open in every way the GC's own undo asks for, in
 * the session and story scene it was made in, and the user must own every character whose dice the spend took.
 */
export function ownerVoidRefusal(message, actorUuid, id, user = globalThis.game?.user) {
  const check = message?.flags?.spycraft2;
  if (!check?.actorUuid || message.blind) return closedToOwner();
  const rows = cardEntries(message);
  const selected = rows.find(({ actor, entry }) => actor.uuid === actorUuid && entry.id === id);
  if (!selected || !canVoidSpend(check, selected.entry, rows) || usedElsewhere(message)) return closedToOwner();
  const group = rows.filter(({ entry }) => entry.state === "spent" && entry.group === selected.entry.group);
  if (!group.length || !group.every(({ actor }) => ownedBy(actor, user)))
    return loc`Only the player who spent these dice, or the GC, can undo this spend.`;
  if (group.some(({ actor, entry }) => entry.session !== periodOf(actor, "session")))
    return loc`This spend is from an earlier session: only the GC can undo it now.`;
  if (check.rollSession !== periodOf(selected.actor, "session"))
    return loc`This roll is from an earlier session: only the GC can undo a spend on it now.`;
  const scene = periodOf(selected.actor, "scene");
  if (check.storySceneId !== scene || group.some(({ entry }) => entry.storySceneId !== scene))
    return loc`The story scene has moved on: only the GC can undo this spend now.`;
  return null;
}

/** Whether this client can make the change itself: it wrote the card and owns the character that rolled. */
export const ownerVoidsHere = (message, user = globalThis.game?.user) =>
  user?.isGM === true ||
  (message?.isAuthor === true && globalThis.fromUuidSync?.(message.flags?.spycraft2?.actorUuid)?.isOwner === true);

/** Note an owner's undo in the character's rule-override log, when the GC keeps that log for action dice (§9). */
async function logOwnerUndo(actor, user, { label, before, after }) {
  try {
    const patch = buildExceptionCommitPatch(actor, [{ category: "dice", label, before, after, reason: "" }], { user });
    if (Object.keys(patch).length) await actor.update(patch);
  } catch (error) {
    console.warn("Field Agent's Handbook | An undone spend was not noted in the rule-override log.", error);
  }
}

/**
 * Undo a spend on a roll card. The GC may undo any spend that is still open. A player may undo their own, while the
 * roll is open in the same session and story scene (`owner` is that player: on the GC's client, the one who asked).
 */
export async function voidCardSpend(message, actorUuid, id, { owner = null } = {}) {
  const asOwner = owner ?? (game.user?.isGM ? null : game.user);
  if (asOwner) {
    const refusal = ownerVoidRefusal(message, actorUuid, id, asOwner);
    if (refusal) throw new Refusal(refusal);
    // Refused before any die is returned: a change this client cannot finish is never begun.
    if (!ownerVoidsHere(message)) throw new Refusal(waitsForGC());
  }
  return spendOnCard(message, () =>
    withRollCard(fromUuidSync(message.flags.spycraft2.actorUuid), message, async () => {
      requireSettledPeriod();
      const check = message.flags.spycraft2;
      const rows = cardEntries(message);
      const selected = rows.find(({ actor, entry }) => actor.uuid === actorUuid && entry.id === id);
      if (!selected || !canVoidSpend(check, selected.entry, rows) || usedElsewhere(message))
        throw new Refusal(loc`Review the current roll before undoing this spend.`);
      // Checked again on the card and characters as they stand now, inside the card's own turn.
      const stale = asOwner ? ownerVoidRefusal(message, actorUuid, id, asOwner) : null;
      if (stale) throw new Refusal(stale);
      const diceBefore = selected.actor.system.actionDice?.value ?? 0;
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
      if (asOwner)
        await logOwnerUndo(selected.actor, asOwner, {
          label: loc`Undid an action-die spend on an open roll`,
          before: diceBefore,
          after: selected.actor.system.actionDice?.value ?? 0
        });
      return next;
    })
  );
}

/* -------------------------------------------- */
/*  A die rolled by itself                       */
/* -------------------------------------------- */

/**
 * Why this user may not undo a separately rolled action die, or null when they may. Only a single die from the
 * character's ordinary dice comes back this way: one paid from a bonus grant or with a surcharge has more than one
 * balance to restore, which is the GC's to review.
 */
export function actionDieVoidRefusal(message, user = globalThis.game?.user) {
  const check = message?.flags?.spycraft2;
  if (check?.checkKind !== "actionDie" || !check.actorUuid) return loc`This is not a separately rolled action die.`;
  if (check.voided) return loc`This action die was already undone.`;
  const actor = globalThis.fromUuidSync?.(check.actorUuid);
  if (!actor) return loc`The character who rolled this die is no longer available.`;
  if (!ownedBy(actor, user)) return loc`Only the player who spent this die, or the GC, can undo it.`;
  const funding = check.funding ?? {};
  if (funding.bonusPoolId || funding.surcharge || (funding.count ?? 1) !== 1)
    return loc`This die was paid from a bonus grant or with a surcharge: ask the GC to return it.`;
  if (!user?.isGM) {
    if (check.rollSession !== periodOf(actor, "session"))
      return loc`This die is from an earlier session: only the GC can undo it now.`;
    if (check.storySceneId !== periodOf(actor, "scene"))
      return loc`The story scene has moved on: only the GC can undo this die now.`;
  }
  // Last: it reads every card in the log, and most cards are settled by the cheaper tests above.
  if (usedElsewhere(message)) return loc`This roll is closed: only the GC can undo it now.`;
  return null;
}

/**
 * Take back a die rolled by itself: the die returns to the character, then the card is marked undone.
 *
 * The character keeps a note of each card whose die has come back, written in the same change as the die itself.
 * An undo cut short between the two writes (the GC's page closing, a lost connection) therefore leaves a card that
 * can still be undone and a character that knows its die is already back: asking again only marks the card. The die
 * is never lost and never returned twice. The note comes off once the card says undone.
 */
export async function voidActionDieRoll(message, { owner = null } = {}) {
  const asOwner = owner ?? (game.user?.isGM ? null : game.user);
  const refusal = actionDieVoidRefusal(message, asOwner ?? game.user);
  if (refusal) throw new Refusal(refusal);
  if (asOwner && !ownerVoidsHere(message)) throw new Refusal(waitsForGC());
  const actor = fromUuidSync(message.flags.spycraft2.actorUuid);
  // In the character's own queue, as every spend is: two undos at once (two of its cards, or a spend made
  // meanwhile) each read the balance the one before left, and none overwrites another.
  const inQueue = work => queueResources([actor], work, { messages: [message] });
  return spendOnCard(message, () => inQueue(() => returnActionDie(message, actor, asOwner)));
}

/** Where a character notes the cards whose separately rolled die has come back: { [message id]: time }. */
const RETURNS = "flags.spycraft2.actionDieReturns";
const returnNoted = (actor, message) => actor.flags?.spycraft2?.actionDieReturns?.[message.id] ?? null;

async function returnActionDie(message, actor, asOwner) {
  {
    const stale = actionDieVoidRefusal(message, asOwner ?? game.user);
    if (stale) throw new Refusal(stale);
    const flavor = message.flavor ?? "";
    // An earlier undo of this card that returned the die and went no further: only the card is left to mark.
    const earlier = returnNoted(actor, message);
    const before = (actor.system.actionDice?.value ?? 0) - (earlier ? 1 : 0);
    const mark = { userId: (asOwner ?? game.user).id, at: earlier ?? Date.now() };
    if (!earlier) {
      // The pool can stand below 0, by this die itself when it was rolled past the pool, or by a boost made since:
      // the die comes back to it all the same.
      const refund = actionDicePaymentRefund(actor.actionDiceFundingSystem ?? actor.system, {
        count: 1,
        bonusPoolId: "",
        paymentPath: "system.actionDice.value",
        overdrawn: true
      });
      try {
        // The die and the note that it is back, in one change: neither can be saved without the other.
        await actor.update({ ...refund, [`${RETURNS}.${message.id}`]: mark.at });
      } catch (error) {
        // A write that reports a failure may still have been saved: the note says so. Only a die that did not come
        // back stops here, with nothing changed and the card still open to another undo.
        if (returnNoted(actor, message) !== mark.at) throw error;
      }
      // A change turned away without an error returned nothing: the card stays open and is not marked.
      if (returnNoted(actor, message) !== mark.at)
        throw new Refusal(loc`The die was not returned, so the card was left as it was. Try the undo again.`);
    }
    try {
      await message.update({
        "flags.spycraft2.voided": mark,
        flavor: `${flavor} — ${loc`undone, die returned`}`
      });
    } catch (error) {
      // As with the character: a mark that was saved although the write reported a failure counts. A card left
      // unmarked keeps the character's note, so the next undo of it marks the card and returns nothing more.
      if (message.flags?.spycraft2?.voided?.at !== mark.at) throw error;
    }
    // The card now says undone, which is what refuses a second undo: the note has done its work. A card whose mark
    // was not saved after all (a write turned away without an error) keeps the note.
    if (message.flags?.spycraft2?.voided?.at === mark.at)
      await actor.update(Object.fromEntries([deletionEntry(`${RETURNS}.${message.id}`)])).catch(() => null);
    if (asOwner)
      await logOwnerUndo(actor, asOwner, {
        label: loc`Undid a separately rolled action die`,
        before,
        after: actor.system.actionDice?.value ?? before + 1
      });
    return true;
  }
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
