import { Refusal } from "../../error-notices.mjs";
import { queueResources } from "../../services/transactions.mjs";
import { damageApplicationKey, damageApplicationSignature } from "../../rules/attack-damage-hits.mjs";
import { loc } from "../../i18n.mjs";
import { recordReplacementPatch } from "../../rules/record-patch.mjs";

const leases = new WeakMap();
export const damageApplications = actor => actor.flags?.spycraft2?.damageApplications ?? {};

export async function beginDamageApplication(actor, check, messageId, input) {
  const key = damageApplicationKey(check, messageId),
    signature = damageApplicationSignature(check, input);
  const lease = {};
  await queueResources([actor], async () => {
    if (
      Object.values(actor.system?.hazards?.acidSources ?? {}).some(source => source.roundAttempt?.state === "applying")
    )
      throw new Refusal(loc`Finish or review this target's interrupted acid round before applying another hit.`);
    if (Object.values(actor.flags?.spycraft2?.hazardResolutions ?? {}).some(r => r.state === "started"))
      throw new Refusal(loc`Finish or review this target's pending hazard result before applying another hit.`);
    if (Object.values(damageApplications(actor)).some(r => ["applying", "needsReview", "undoing"].includes(r.state)))
      throw new Refusal(loc`Finish or review this target's pending damage application before applying another hit.`);
    const old = damageApplications(actor)[key];
    if (old && old.state !== "undone")
      throw new Refusal(
        loc`This damage already reached this target or needs GC review. Use its original card instead of applying it again.`
      );
    const attempt = foundry.utils.randomID();
    await actor.update(
      recordReplacementPatch(
        `flags.spycraft2.damageApplications.${key}`,
        { version: 1, signature, attempt, state: "applying", messageId },
        old
      )
    );
    leases.set(lease, { actor, key, signature, attempt });
  });
  return lease;
}

/** Keep each simultaneous component's delivery visible if a later save is cancelled or interrupted. */
export async function recordDamageComponent(lease, type, result = null) {
  const data = leases.get(lease);
  if (!data) throw new Refusal(loc`The original damage application card is missing.`);
  await queueResources([data.actor], async () => {
    const row = damageApplications(data.actor)[data.key];
    if (row?.attempt !== data.attempt || row.signature !== data.signature || row.state !== "applying")
      throw new Refusal(loc`The damage application changed. Ask the GC to review its effects.`);
    const components = { ...row.components };
    components[type] = result ? { state: "posted", messageUuid: result.uuid ?? null } : { state: "started" };
    await data.actor.update({ [`flags.spycraft2.damageApplications.${data.key}.components`]: components });
  });
}

export async function finishDamageApplication(lease, completed, evidence = {}) {
  const data = leases.get(lease);
  if (!data) throw new Refusal(loc`The original damage application card is missing.`);
  await queueResources([data.actor], async () => {
    const row = damageApplications(data.actor)[data.key];
    if (row?.attempt !== data.attempt || row.signature !== data.signature)
      throw new Refusal(loc`The damage application changed. Ask the GC to review its effects.`);
    await data.actor.update({
      [`flags.spycraft2.damageApplications.${data.key}`]: {
        ...row,
        ...evidence,
        state: completed ? "complete" : "needsReview"
      }
    });
  });
}

export async function reviewDamageApplication(actor, key, { decision, note, confirmedNoEffects = false } = {}) {
  if (!game.user?.isGM || !actor.isOwner || typeof note !== "string" || !note.trim())
    throw new Refusal(loc`The GC must record what actually happened to this target.`);
  return queueResources([actor], async () => {
    const row = damageApplications(actor)[key];
    if (!row || !["applying", "needsReview", "undoing", "complete"].includes(row.state))
      throw new Refusal(loc`Choose this target's original pending damage card.`);
    if (
      decision !== "keep" &&
      (decision !== "release" ||
        !confirmedNoEffects ||
        row.lethalPlan ||
        row.undoEntry ||
        Object.values(row.components ?? {}).some(c => c.state === "posted"))
    )
      throw new Refusal(
        loc`Only a verified application with no effects or dice may be released. Keep effects and review their correction.`
      );
    await actor.update({
      [`flags.spycraft2.damageApplications.${key}`]: {
        ...row,
        state: decision === "keep" ? "complete" : "undone",
        review: { note: note.trim(), decision, userId: game.user.id }
      }
    });
    return row;
  });
}

export function damageApplicationUndo(lease) {
  const data = leases.get(lease);
  return { actorUuid: data.actor.uuid, key: data.key, attempt: data.attempt };
}

/** Caller already holds the target's resource lock during Undo. */
export async function setDamageUndo(actor, receipt, state) {
  const row = damageApplications(actor)[receipt.key];
  if (row?.attempt !== receipt.attempt || !["complete", "undoing"].includes(row.state))
    throw new Refusal(loc`Review this damage application's current card before Undo.`);
  await actor.update({ [`flags.spycraft2.damageApplications.${receipt.key}.state`]: state });
}
