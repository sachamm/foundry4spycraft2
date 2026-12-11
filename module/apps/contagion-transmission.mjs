import { contagiousDisease, transmissionPlan, transmissionRecords } from "../rules/contagion-transmission.mjs";
import { exposurePlan, hazardState, parseOnset } from "../rules/hazards.mjs";
import { sameValues } from "../rules/equal.mjs";
import { characterName } from "../rules/token-numbers.mjs";
import { queueResources } from "../services/transactions.mjs";
import { formDialog, raw } from "./dialog-kit.mjs";
import { rollTotal } from "./hazards.mjs";
import { withUndo } from "./undo.mjs";
import { refuse, refuseOrThrow, Refusal } from "../error-notices.mjs";
import { esc } from "../html.mjs";
import { countNoun, loc } from "../i18n.mjs";

const records = actor => transmissionRecords(actor.uuid, game.messages);
const exposures = actor => actor.flags?.spycraft2?.contagionExposures ?? {};
const validId = id =>
  typeof id === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(id) && !["constructor", "prototype", "__proto__"].includes(id);
const active = new Map();
const measured = value => (String(value ?? "").trim() === "" ? NaN : Number(value));
const gc = actor => {
  if (!game.user?.isGM || !actor?.isOwner) throw new Refusal(loc`The owning GC records disease transmission.`);
};
const person = actor => actor?.isOwner && ["agent", "npc"].includes(actor.type);
const entryOf = (actor, id) => hazardState(actor.system).contagions[id];
function refreshSource(actor) {
  const sheet = actor?.sheet;
  if (sheet?.rendered)
    Promise.resolve(sheet.render({ force: true })).catch(error =>
      console.warn("Field Agent's Handbook | Could not refresh the disease transmission controls.", error)
    );
}
async function saveEvent(card, event) {
  try {
    await card.update({ "flags.spycraft2.contagionTransmission": event });
  } catch (error) {
    if (!sameValues(card.flags?.spycraft2?.contagionTransmission, event)) throw error;
  }
  if (!sameValues(card.flags?.spycraft2?.contagionTransmission, event))
    throw new Refusal(loc`The original exposure card needs review before retrying.`);
}
async function loadEvent(source, id) {
  const index = records(source)[id];
  const card = index?.messageId ? await fromUuid(`ChatMessage.${index.messageId}`) : null;
  // Read the journal again under the character lock before resuming another GC client's work.
  if (card?.constructor.database?.get) {
    const fresh = await card.constructor.database.get(card.constructor, { query: { _id: card.id } });
    if (fresh.length !== 1) throw new Refusal(loc`The original exposure card is unavailable.`);
    card.updateSource(fresh[0].toObject());
  }
  const event = card?.flags?.spycraft2?.contagionTransmission;
  if (!card?.author?.isGM || event?.sourceUuid !== source.uuid || event.id !== id)
    throw new Refusal(loc`Resume only an original exposure declared by a GC.`);
  return { card, event };
}

function targetRows(source) {
  const actors = new Map();
  for (const actor of game.actors ?? []) if (person(actor)) actors.set(actor.uuid, actor);
  for (const token of globalThis.canvas?.tokens?.placeables ?? [])
    if (person(token.actor)) actors.set(token.actor.uuid, token.actor);
  actors.delete(source.uuid);
  return [...actors.values()].map(actor => [actor.uuid, characterName(actor)]).sort((a, b) => a[1].localeCompare(b[1]));
}

/** One open transmission form per disease; a separate later contact is a new exposure. */
export function transmitContagion(source, contagionId, input = {}) {
  const key = `${source.uuid}:${contagionId}`;
  if (active.has(key)) return active.get(key);
  const work = startTransmission(source, contagionId, input).catch(error => refuse(error.message));
  active.set(key, work);
  work.finally(() => {
    active.delete(key);
    refreshSource(source);
  });
  return work;
}

async function startTransmission(source, contagionId, input) {
  gc(source);
  const entry = entryOf(source, contagionId);
  if (!contagiousDisease(entry)) throw new Refusal(loc`Choose an active contagious disease.`);
  if (Object.values(records(source)).some(record => record.contagionId === contagionId && record.state !== "completed"))
    throw new Refusal(loc`Resume the interrupted exposure before declaring another one.`);
  const expected = structuredClone(entry);
  if (!input.targetUuid) {
    const rows = targetRows(source);
    input = await formDialog({
      title: loc`Transmit ${entry.label}`,
      ok: loc`Expose character`,
      intro: loc`Declare contact, or at least 10 rounds within 100 ft. (p.335).`,
      fields: [
        { select: "targetUuid", label: loc`Recipient`, options: rows, blank: loc`Choose a character` },
        {
          select: "route",
          label: loc`Delivery`,
          options: [
            ["contact", loc`Contact`],
            ["inhalation", loc`Inhalation`]
          ],
          selected: "contact"
        },
        raw('<div class="sc2-transmission-limits" data-when="route=inhalation">'),
        { number: "distanceFeet", label: loc`Distance (ft.)`, min: 0, max: 100, value: 100, step: 1, required: true },
        { number: "rounds", label: loc`Rounds within range`, min: 10, value: 10, step: 1, required: true },
        raw("</div>")
      ],
      validate: values => {
        if (!rows.some(([uuid]) => uuid === values.targetUuid)) return loc`Choose the recipient of this exposure.`;
        if (values.route === "inhalation" && !Number.isFinite(measured(values.distanceFeet)))
          return { reason: loc`Enter the distance from the infected character.`, field: "distanceFeet" };
        try {
          transmissionPlan(expected, {
            route: values.route,
            distanceFeet: measured(values.distanceFeet),
            rounds: measured(values.rounds)
          });
        } catch (error) {
          return error.message;
        }
        return "";
      }
    });
    if (!input) return null;
    input = { ...input, distanceFeet: measured(input.distanceFeet), rounds: measured(input.rounds) };
  }
  const target = await fromUuid(input.targetUuid);
  if (!person(target) || target.uuid === source.uuid)
    throw new Refusal(loc`Choose another character the GC can change.`);
  const planned = transmissionPlan(expected, input);
  return queueResources([source, target], async () => {
    gc(source);
    if (!person(target) || !sameValues(entryOf(source, contagionId), expected))
      throw new Refusal(loc`The disease or recipient changed. Review the exposure again.`);
    const id = input.exposureId ?? foundry.utils.randomID();
    if (!validId(id) || records(source)[id])
      throw new Refusal(loc`Choose a new exposure, or resume its original history.`);
    const event = {
      version: 1,
      id,
      sourceUuid: source.uuid,
      state: "prepared",
      contagionId,
      contagion: planned.contagion,
      route: planned.route,
      targetUuid: target.uuid,
      targetName: characterName(target),
      at: game.time.worldTime,
      messageId: foundry.utils.randomID(),
      entryId: foundry.utils.randomID()
    };
    exposurePlan(hazardState(target.system), event.contagion, { id: event.entryId, worldTime: event.at, onsetRoll: 1 });
    // A pending event survives a reload and keeps the same recipient, time and eventual onset dice.
    let card;
    try {
      card = await ChatMessage.create(
        {
          _id: event.messageId,
          speaker: ChatMessage.getSpeaker({ actor: source }),
          whisper: ChatMessage.getWhisperRecipients("GM").map(user => user.id),
          content: `<p>${esc(loc`Exposure to ${event.contagion.name}: ${event.targetName}. Awaiting completion.`)}</p>`,
          flags: { spycraft2: { contagionTransmission: event } }
        },
        { keepId: true }
      );
    } catch (error) {
      card = await fromUuid(`ChatMessage.${event.messageId}`);
      if (!card) throw error;
    }
    if (!card.author?.isGM || !sameValues(card.flags?.spycraft2?.contagionTransmission, event))
      throw new Refusal(loc`The original exposure card changed. Review its history before continuing.`);
    return finishTransmission(source, target, event, card);
  });
}

/** Finish the frozen exposure; later treatment of the carrier does not erase that earlier contact. */
export async function resumeContagionTransmission(source, id) {
  try {
    gc(source);
    if (!validId(id) || !records(source)[id]) throw new Refusal(loc`That exposure history is unavailable.`);
    const original = await loadEvent(source, id);
    const target = await fromUuid(original.event.targetUuid);
    if (!person(target)) throw new Refusal(loc`The original recipient is unavailable; review this exposure's history.`);
    return await queueResources([source, target], async () => {
      gc(source);
      const { card, event } = await loadEvent(source, id);
      if (event?.targetUuid !== target.uuid)
        throw new Refusal(loc`The original recipient changed. Review the exposure history.`);
      return finishTransmission(source, target, event, card);
    });
  } catch (error) {
    return refuseOrThrow(error);
  } finally {
    refreshSource(source);
  }
}

/** Cancel only an unapplied event; applied exposure keeps its history and uses the result's Undo. */
export async function discardContagionTransmission(source, id, options = {}) {
  try {
    gc(source);
    if (!validId(id) || !records(source)[id]) throw new Refusal(loc`That exposure history is unavailable.`);
    const expected = structuredClone(records(source)[id]);
    let note = options.note;
    if (typeof note !== "string" || !note.trim()) {
      const input = await formDialog({
        title: loc`Cancel unapplied exposure`,
        ok: loc`Cancel exposure`,
        fields: [{ text: "note", label: loc`Reason`, required: true, maxlength: 500 }]
      });
      if (!input) return null;
      note = input.note;
    }
    const target = await fromUuid(expected.targetUuid);
    return await queueResources([source, ...(person(target) ? [target] : [])], async () => {
      gc(source);
      const { card, event } = await loadEvent(source, id);
      if (event.state === "completed") return event;
      if (!sameValues(event, expected)) throw new Refusal(loc`This exposure changed. Review its current history.`);
      if (target && exposures(target)[id])
        throw new Refusal(loc`This exposure was applied. Resume it, then use its Undo note.`);
      const cancelled = { ...event, state: "completed", cancelled: true, note: note.trim() };
      await card.update({ content: "<p>" + esc(loc`Exposure cancelled before application: ${note.trim()}`) + "</p>" });
      await saveEvent(card, cancelled);
      return cancelled;
    });
  } catch (error) {
    return refuseOrThrow(error);
  } finally {
    refreshSource(source);
  }
}

async function finishTransmission(source, target, original, card) {
  if (original.state === "completed") {
    return original;
  }
  if (!person(target)) throw new Refusal(loc`The GC must own the exposure's recipient.`);
  let event = structuredClone(original);
  const applied = exposures(target)[event.id];
  if (applied && (applied.sourceUuid !== source.uuid || applied.contagionId !== event.contagionId))
    throw new Refusal(loc`This exposure id has a different history. Ask the GC to review it.`);
  if (!applied && !event.onset) {
    const trial = exposurePlan(hazardState(target.system), event.contagion, {
      id: event.entryId,
      worldTime: event.at,
      onsetRoll: 1
    });
    const onset = parseOnset(event.contagion.primary.onset);
    const rolled = trial.added ? await rollTotal(onset.formula) : { total: 1, roll: null };
    event = {
      ...event,
      state: "rolled",
      added: trial.added,
      onset: {
        total: rolled.total,
        unit: onset.unit,
        rollData: rolled.roll ? JSON.parse(JSON.stringify(rolled.roll)) : null
      }
    };
    await saveEvent(card, event);
  }
  return withUndo([target], loc`Disease exposure: ${characterName(target)}`, async () => {
    if (!applied) {
      const plan = exposurePlan(hazardState(target.system), event.contagion, {
        id: event.entryId,
        worldTime: event.at,
        onsetRoll: event.onset.total
      });
      event = { ...event, targetEntryId: plan.entry.id, added: plan.added };
      await saveEvent(card, event);
      const marker = { sourceUuid: source.uuid, contagionId: event.contagionId, entryId: plan.entry.id };
      try {
        await target.update({
          "system.==hazards": plan.hazards,
          [`flags.spycraft2.contagionExposures.${event.id}`]: marker
        });
      } catch (error) {
        if (!sameValues(exposures(target)[event.id], marker)) throw error;
      }
      if (!sameValues(exposures(target)[event.id], marker))
        throw new Refusal(loc`Review whether this exposure was applied before retrying.`);
    } else event = { ...event, targetEntryId: applied.entryId };
    const roll = event.onset?.rollData ? Roll.fromJSON(JSON.stringify(event.onset.rollData)) : null;
    const result = {
      content: `<p>${esc(loc`${characterName(target)} was exposed to ${event.contagion.name} by ${characterName(source)}.`)}</p><p>${esc(
        event.added === false
          ? loc`One additional dose; the current incubation continues.`
          : loc`Primary onset: ${event.onset.total} ${countNoun(event.onset.total, event.onset.unit, event.onset.unit + "s")}.`
      )}</p>`,
      rolls: roll ? [roll] : []
    };
    await card.update(result);
    event = { ...event, state: "completed", completedAt: game.time.worldTime };
    await saveEvent(card, event);
    return event;
  });
}
