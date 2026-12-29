import { Refusal } from "../error-notices.mjs";
import { characterName } from "../rules/token-numbers.mjs";
import { TARGET_NAME_SLOT, hiddenTargetRecipients, isTargetGCHidden } from "../rules/target-visibility.mjs";
import { electricalFailure } from "../rules/damage-types.mjs";
import { same } from "../rules/equal.mjs";
import { countContextFor } from "../documents/actor/count-shifts.mjs";
import { queueResources } from "../services/transactions.mjs";
import { countNoun, loc } from "../i18n.mjs";
import { markup } from "../html.mjs";
import { shiftCount } from "./dueling.mjs";
import { withUndo } from "./undo.mjs";

const outcomes = actor => actor.flags?.spycraft2?.electricalOutcomes ?? {};
const visibility = message =>
  message.whisper?.length
    ? { whisper: [...message.whisper] }
    : message.blind
      ? { whisper: ChatMessage.getWhisperRecipients("GM").map(user => user.id) }
      : {};

function sourceDamage(actor, message) {
  const check = message?.flags?.spycraft2;
  if (
    !actor?.isOwner ||
    check?.actorUuid !== actor.uuid ||
    check.checkKind !== "save" ||
    check.checkId !== "fort" ||
    check.successConfirmed !== false ||
    !check.resolved ||
    check.superseded
  )
    throw new Refusal(loc`Use the original finished, failed electrical Fortitude save.`);
  const record = actor.flags?.spycraft2?.damageEvents?.[check.damageSave?.eventId];
  const damage =
    record?.state === "settled" &&
    record.kind === "subdual" &&
    record.request?.typedDamageType === "electrical" &&
    record.settlement?.messageId === message.id &&
    !record.settlement.succeeded &&
    !record.settlement.handledByGC
      ? record.newDamage
      : check.hazardSave?.kind === "thresholdSave" && check.hazardSave.typedDamageType === "electrical"
        ? check.hazardSave.electricalDamage
        : null;
  if (!Number.isSafeInteger(damage) || damage <= 0) throw new Refusal(loc`The save has no verified electrical damage.`);
  return damage;
}

async function write(actor, id, plan) {
  try {
    await actor.update({ [`flags.spycraft2.electricalOutcomes.${id}`]: plan });
  } catch (error) {
    if (!same(outcomes(actor)[id], plan)) throw error;
  }
  if (!same(outcomes(actor)[id], plan))
    throw Error(loc`Electrical effects could not be saved. Review this result before retrying.`);
}

async function applyCondition(actor, id, statusId, label, duration, source) {
  const existing = actor.effects?.find(effect => effect.id === id);
  if (existing) {
    if (existing.flags?.spycraft2?.electricalOutcome !== source || !existing.statuses?.has(statusId))
      throw new Refusal(loc`The electrical condition changed. Preserve it for GC review.`);
    return;
  }
  const status = CONFIG.statusEffects.find(row => row.id === statusId);
  if (!status) throw new Error(loc`This electrical condition is not configured.`);
  try {
    await actor.createEmbeddedDocuments(
      "ActiveEffect",
      [
        {
          _id: id,
          name: label,
          img: status.img,
          statuses: [statusId],
          ...(duration ? { duration } : {}),
          flags: {
            spycraft2: { electricalOutcome: source, conditionOperation: id, ...(duration ? { timed: true } : {}) }
          }
        }
      ],
      { keepId: true }
    );
  } catch (error) {
    if (!actor.effects?.some(effect => effect.id === id)) throw error;
  }
  if (!actor.effects?.some(effect => effect.id === id)) throw new Error(loc`The electrical condition was not applied.`);
}

/** Secondary dice and condition identities are saved before applying anything, including interrupted retries. */
export async function applyElectricalOutcome(actor, message, { undo = true } = {}) {
  const id = message?.id;
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(id))
    throw new Refusal(loc`Use the original electrical save card.`);
  const damage = sourceDamage(actor, message);
  if (outcomes(actor)[id]?.state === "complete") {
    await message.update({ "flags.spycraft2.electricalOutcome": { state: "complete" } });
    return outcomes(actor)[id];
  }
  const work = async () => {
    await message.update({ "flags.spycraft2.electricalOutcome": { state: "waiting" } });
    const prepareConditions = () =>
      queueResources(
        [actor],
        async () => {
          if (sourceDamage(actor, message) !== damage) throw new Refusal(loc`The electrical save changed.`);
          let saved = outcomes(actor)[id];
          if (saved && (saved.damage !== damage || saved.messageUuid !== message.uuid))
            throw new Refusal(loc`The saved electrical effects belong to a different result.`);
          if (!saved) {
            const context = message.flags.spycraft2.countContext ?? countContextFor(actor);
            const combatant =
              context &&
              [...(game.combats ?? [])]
                .find(c => c.uuid === context.combatUuid)
                ?.combatants.find(c => c.uuid === context.combatantUuid);
            const failure = electricalFailure(damage, combatant?.initiative ?? null);
            const roll = await new Roll(failure.nauseated).evaluate();
            if (!Number.isSafeInteger(roll.total) || roll.total < 1 || roll.total > 6)
              throw new Error(loc`Review the nausea duration roll.`);
            saved = {
              state: "prepared",
              damage,
              messageUuid: message.uuid,
              context,
              ...failure,
              nauseatedRounds: roll.total,
              nauseaEffectId: foundry.utils.randomID(),
              knockoutEffectId: foundry.utils.randomID()
            };
            await write(actor, id, saved);
          }
          if (!saved.conditionsApplied) {
            await applyCondition(
              actor,
              saved.nauseaEffectId,
              "nauseated",
              loc`Nauseated: electrical damage`,
              { value: saved.nauseatedRounds, units: "rounds", expiry: "turnStart" },
              message.uuid
            );
            if (saved.unconsciousMinutes !== null)
              await applyCondition(
                actor,
                saved.knockoutEffectId,
                "unconscious",
                loc`Unconscious: electrical damage`,
                saved.unconsciousMinutes > 0
                  ? { value: saved.unconsciousMinutes, units: "minutes", expiry: null }
                  : null,
                message.uuid
              );
            saved = { ...saved, conditionsApplied: true };
            await write(actor, id, saved);
          }
          return saved;
        },
        { messages: [message] }
      );
    const targetHidden = message.flags?.spycraft2?.targetNameHidden === true || isTargetGCHidden(actor);
    let plan = undo
      ? await withUndo(
          [actor],
          loc`Electrical conditions: ${targetHidden ? loc`the target` : characterName(actor)}`,
          prepareConditions,
          targetHidden ? { targetNameHidden: true, labelTemplate: loc`Electrical conditions: ${TARGET_NAME_SLOT}` } : {}
        )
      : await prepareConditions();
    if (!plan) throw new Refusal(loc`Electrical effects are busy. Apply this result again.`);
    if (plan.context && plan.countLoss) {
      if (!same(message.flags.spycraft2.countContext, plan.context))
        await message.update({ "flags.spycraft2.countContext": plan.context });
      const queued = await shiftCount(message, actor, -plan.countLoss, "electricalCount", loc`Electrical damage`);
      if (!queued) throw new Error(loc`The electrical Count loss was not queued. Apply this result again.`);
    }
    const buildNote = who =>
      [
        loc`${who}: Nauseated for ${plan.nauseatedRounds} ${countNoun(plan.nauseatedRounds, loc`round`, loc`rounds`)}.`,
        plan.context && plan.countLoss
          ? loc`Initiative Count −${plan.countLoss} queued for the end of its round.`
          : loc`No tracked combat Count to change.`,
        plan.unconsciousMinutes === null
          ? ""
          : plan.unconsciousMinutes > 0
            ? loc`Electrical knockout: ${plan.unconsciousMinutes} ${countNoun(plan.unconsciousMinutes, loc`minute`, loc`minutes`)}.`
            : loc`Count reached 0: the GC sets the electrical knockout's duration.`
      ]
        .filter(Boolean)
        .join(" ");
    const storedLine = buildNote(targetHidden ? loc`the target` : characterName(actor));
    await ChatMessage.create({
      speaker: targetHidden ? { alias: loc`Damage result` } : ChatMessage.getSpeaker({ actor }),
      ...(targetHidden ? { whisper: hiddenTargetRecipients(actor) } : visibility(message)),
      content: markup`<div class="spycraft2 chat-note"><p>${storedLine}</p></div>`,
      ...(targetHidden
        ? {
            flags: {
              spycraft2: {
                actorUuid: actor.uuid,
                checkKind: "note",
                targetNameHidden: true,
                damageReport: [storedLine],
                reportTemplates: [buildNote(TARGET_NAME_SLOT)]
              }
            }
          }
        : {})
    });
    plan = { ...plan, state: "complete" };
    await queueResources([actor], () => write(actor, id, plan));
    await message.update({ "flags.spycraft2.electricalOutcome": { state: "complete" } });
    return plan;
  };
  try {
    return await work();
  } catch (error) {
    await message.update({ "flags.spycraft2.electricalOutcome": { state: "review", reason: error.message } });
    throw error;
  }
}
