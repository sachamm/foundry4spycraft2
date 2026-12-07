import { damageLedgerSnapshot } from "../rules/accumulated-damage.mjs";
import { pendingDamageSave, currentDamageSaveMessage, plainSource } from "../rules/damage-saves.mjs";
import { damageSettlementPlan, validateDamageSettlement } from "../rules/damage-settlement.mjs";
import { shakenApplicationSnapshot } from "../rules/shaken.mjs";
import { applyShakenLocked } from "./shaken-application.mjs";
import { setConditionStatus } from "../rules/condition-status.mjs";
import { conditionDuration } from "../rules/timers.mjs";
import { queueResources } from "../services/transactions.mjs";
import { countNoun, loc } from "../i18n.mjs";
import { same } from "../rules/equal.mjs";
import { applyDrained } from "./drained.mjs";
import { rollEvidence } from "../rules/outcomes.mjs";
import { applyElectricalOutcome } from "./electrical-outcomes.mjs";
async function write(actor, patch, proof) {
  try {
    await actor.update(patch);
  } catch (error) {
    if (!proof()) throw error;
  }
  if (!proof()) throw new Error(loc`Review the damage-settlement receipt before retrying.`);
}
export async function settlePendingDamageSave(actor, options = {}) {
  if (actor?.type !== "agent" || !actor.isOwner) return null;
  const old = options.eventId && actor.flags?.spycraft2?.damageEvents?.[options.eventId];
  if (old?.state === "settled") {
    if (old.request?.typedDamageType === "electrical" && !old.settlement.succeeded && !old.settlement.handledByGC) {
      const source = [...(game.messages ?? [])].find(message => message.id === old.settlement.messageId);
      if (source) await applyElectricalOutcome(actor, source);
    }
    return old;
  }
  const record = pendingDamageSave(actor, options.eventId, { allowSettling: true });
  if (!record) return null;
  const message = currentDamageSaveMessage(actor, record, game.messages ?? []);
  if (!message) throw new Error(loc`Roll the pending save, confirm its outcome and finish it in chat first.`);
  if (options.messageId && options.messageId !== message.id)
    throw new Error(loc`Use the current save card to apply this result.`);
  if (message.blind && !game.user.isGM) throw new Error(loc`The GC resolves this secret result.`);
  const expected = damageLedgerSnapshot(actor);
  let input = options;
  if (input.confirmed !== true) {
    const esc = foundry.utils.escapeHTML;
    input = await foundry.applications.api.DialogV2.input({
      window: { title: loc`Apply save` },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options"><p>${loc`${esc(plainSource(record.source))}: ${record.kind === "stress" ? loc`Will` : loc`Fortitude`} DC ${record.save.dc}.`} ${
        typeof message.flags?.spycraft2?.successConfirmed === "boolean"
          ? message.flags.spycraft2.successConfirmed
            ? loc`The save passed: applying it clears the waiting save.`
            : loc`The save failed: applying it puts its result on the character.`
          : loc`Its outcome is not confirmed yet: settle the save on its chat card first.`
      }</p>${
        record.kind === "stress"
          ? `<label><input name="selfInflicted" type="checkbox"${record.settlement?.selfInflicted ? " checked" : ""} /> ${loc`This stress source was caused by the character's own action`}</label>`
          : ""
      }<label><input data-sc2-agreed name="confirmed" type="checkbox" /> ${
        record.kind === "stress"
          ? loc`Apply it: a pass clears the save, a failed stress save adds its listed condition once`
          : loc`Apply it: a pass clears the save, a failed save knocks the character out`
      }</label><label><input name="outcomeHandled" type="checkbox" /> ${loc`A Drained or GC-decided outcome has been applied by hand`}</label><p>${loc`Accumulated damage remains until separately recovered. An interrupted settlement resumes its original recorded details.`}</p></div>`
    });
    if (!input) return null;
  }
  if (input.confirmed !== true) return null;
  if (
    record.kind === "stress" &&
    record.state !== "settling" &&
    record.save.tier === 5 &&
    !record.save.needsOutcomeReview &&
    message.flags.spycraft2.resolved === true &&
    message.flags.spycraft2.successConfirmed === false &&
    input.outcomeHandled !== true
  ) {
    // Reject an inconsistent or unsupported finished save before changing the character's active build.
    damageSettlementPlan(record, message, { ...input, drainedApplied: true }, "drained-review", game.time.worldTime);
    const id = "damage-" + record.id;
    if (!actor.flags?.spycraft2?.drained?.applications?.[id]) {
      const evidence = rollEvidence(message.flags.spycraft2);
      const applied = await applyDrained(actor, {
        id,
        source: "Stress damage: " + record.source,
        levels: 1,
        validateSource: () => {
          const current = actor.flags?.spycraft2?.damageEvents?.[record.id],
            actual = current && currentDamageSaveMessage(actor, current, game.messages ?? []);
          if (
            !same(damageLedgerSnapshot(actor), expected) ||
            actual?.id !== message.id ||
            rollEvidence(actual?.flags?.spycraft2 ?? {}) !== evidence
          )
            throw Error(loc`The original stress save or ledger changed during Drained review. Reopen settlement.`);
        }
      });
      if (!applied) return null;
    }
    input = { ...input, drainedApplied: true };
  }
  const result = await queueResources(
    [actor],
    async () => {
      if (!actor.isOwner) throw new Error(loc`Ownership changed before damage settlement.`);
      let current = actor.flags?.spycraft2?.damageEvents?.[record.id];
      if (current?.state === "settled") return current;
      if (!same(damageLedgerSnapshot(actor), expected))
        throw new Error(loc`The damage ledger changed before settlement. Review it again.`);
      pendingDamageSave(actor, record.id, { allowSettling: true });
      const actual = currentDamageSaveMessage(actor, current, game.messages ?? []);
      if (actual?.id !== message.id) throw new Error(loc`The current damage-save result changed.`);
      let plan;
      if (current.state === "settling") {
        plan = validateDamageSettlement(current, actual, current.settlement);
        if (plan.grade && input.selfInflicted !== undefined && input.selfInflicted !== plan.selfInflicted)
          throw new Error(
            loc`Resume the original settlement source details, or have the GC review them before changing them.`
          );
      } else {
        plan = damageSettlementPlan(current, actual, input, foundry.utils.randomID(), game.time.worldTime);
        const staged = { ...current, state: "settling", settlement: plan };
        await write(actor, { ["flags.spycraft2.damageEvents." + record.id]: staged }, () =>
          same(actor.flags?.spycraft2?.damageEvents?.[record.id], staged)
        );
        current = staged;
      }
      validateDamageSettlement(current, actual, plan);
      if (plan.drainedApplied && !actor.flags?.spycraft2?.drained?.applications?.["damage-" + record.id])
        throw Error(loc`Review the missing Drained application before completing this stress save.`);
      if (plan.grade)
        await applyShakenLocked(actor, shakenApplicationSnapshot(actor), {
          id: plan.applicationId,
          grade: plan.grade,
          source: "Stress damage: " + current.source,
          confirmed: true,
          selfInflicted: plan.selfInflicted
        });
      if (plan.unconscious && !actor.statuses?.has("unconscious")) {
        const duration = conditionDuration(plan.knockout);
        await setConditionStatus(actor, "unconscious", true, {
          label: loc`Unconscious`,
          ...(duration ? { duration } : {})
        });
      }
      validateDamageSettlement(actor.flags.spycraft2.damageEvents[record.id], actual, plan);
      const ledger = actor.system.accumulatedDamage;
      if (ledger.pending[0] !== record.id || !Number.isSafeInteger(ledger.revision + 1))
        throw new Error(loc`Review the damage ledger before completing settlement.`);
      const completed = {
          ...current,
          state: "settled",
          settlement: { ...plan, state: "completed", completedAt: game.time.worldTime }
        },
        next = { ...ledger, revision: ledger.revision + 1, pending: ledger.pending.slice(1) };
      await write(
        actor,
        { "system.accumulatedDamage": next, ["flags.spycraft2.damageEvents." + record.id]: completed },
        () =>
          same(actor.system.accumulatedDamage, next) &&
          same(actor.flags?.spycraft2?.damageEvents?.[record.id], completed)
      );
      // Whoever could see the save sees what it did, and nobody else.
      const audience = message.whisper?.length
        ? { whisper: [...message.whisper] }
        : message.blind
          ? { whisper: ChatMessage.getWhisperRecipients("GM").map(user => user.id) }
          : {};
      if (plan.unconscious && globalThis.ChatMessage?.create) {
        const name = foundry.utils.escapeHTML(actor.name ?? "");
        await ChatMessage.create({
          speaker: ChatMessage.getSpeaker({ actor }),
          flags: { spycraft2: { saveApplied: record.id } },
          ...audience,
          content: `<div class="spycraft2 chat-note"><p>${
            plan.knockout
              ? loc`${name} fails the save and is unconscious for ${plan.knockout.count} ${countNoun(plan.knockout.count, plan.knockout.unit, plan.knockout.unit + "s")}.`
              : loc`${name} fails the save and is unconscious; the GC sets how long.`
          }</p></div>`
        });
      }
      // The other outcomes get their line too, so applying a save is never silent. A secret save's line stays with the GC.
      else if (globalThis.ChatMessage?.create) {
        const name = foundry.utils.escapeHTML(actor.name ?? ""),
          save = record.kind === "stress" ? loc`Will` : loc`Fortitude`;
        await ChatMessage.create({
          speaker: ChatMessage.getSpeaker({ actor }),
          // The system's own card for this step: the table-agreement record goes on it rather than in a second line.
          flags: { spycraft2: { saveApplied: record.id } },
          ...audience,
          content: `<div class="spycraft2 chat-note"><p>${
            plan.grade
              ? loc`${name} fails the ${save} save: the shaken condition is on the sheet.`
              : actual.flags?.spycraft2?.successConfirmed === true
                ? loc`${name} passes the ${save} save: nothing more happens.`
                : loc`${name}'s ${save} save is applied.`
          }</p></div>`
        });
      }
      return completed;
    },
    { messages: [message] }
  );
  if (
    result?.request?.typedDamageType === "electrical" &&
    !result.settlement.succeeded &&
    !result.settlement.handledByGC
  )
    await applyElectricalOutcome(actor, message);
  return result;
}

globalThis.Hooks?.on?.("updateActor", (actor, changed) => {
  if (
    !changed?.system?.accumulatedDamage &&
    !changed?.flags?.spycraft2?.damageEvents &&
    !Object.keys(changed ?? {}).some(
      key => key.startsWith("system.accumulatedDamage") || key.startsWith("flags.spycraft2.damageEvents")
    )
  )
    return;
  for (const message of game.messages ?? []) {
    const check = message.flags?.spycraft2;
    if (check?.actorUuid === actor.uuid && check.damageSave)
      Promise.resolve(globalThis.ui?.chat?.updateMessage?.(message)).catch(() => {});
  }
});
