import { loc } from "../i18n.mjs";
import { Refusal } from "../error-notices.mjs";

/** The GC-authored private cards are the journal; player-editable actor flags cannot authorize a transmission. */
export function transmissionRecords(sourceUuid, messages) {
  const list =
    typeof messages?.values === "function" ? [...messages.values()] : Array.isArray(messages) ? messages : [];
  return Object.fromEntries(
    list
      .filter(message => {
        const event = message.flags?.spycraft2?.contagionTransmission;
        return message.author?.isGM && event?.sourceUuid === sourceUuid && event.messageId === message.id;
      })
      .map(message => [message.flags.spycraft2.contagionTransmission.id, message.flags.spycraft2.contagionTransmission])
  );
}

export const contagiousDisease = entry =>
  entry?.kind === "disease" && Array.isArray(entry.notes) && entry.notes.includes("contagious");

/** The GC declares the delivery; each recipient starts with one dose and the disease's primary phase (p.335). */
export function transmissionPlan(entry, { route, distanceFeet, rounds } = {}) {
  if (!contagiousDisease(entry)) throw new Refusal(loc`Choose an active contagious disease.`);
  if (!["contact", "inhalation"].includes(route)) throw new Refusal(loc`Choose contact or inhalation exposure.`);
  if (
    route === "inhalation" &&
    (!Number.isFinite(distanceFeet) ||
      distanceFeet < 0 ||
      distanceFeet > 100 ||
      !Number.isSafeInteger(rounds) ||
      rounds < 10)
  )
    throw new Refusal(loc`Inhalation needs at least 10 rounds within 100 ft. of the infected character.`);
  return {
    contagion: {
      name: entry.name,
      kind: entry.kind,
      grade: entry.grade ?? "",
      notes: [...entry.notes],
      primary: { ...entry.primary },
      secondary: { ...entry.secondary }
    },
    route: route === "contact" ? { kind: route } : { kind: route, distanceFeet, rounds }
  };
}
