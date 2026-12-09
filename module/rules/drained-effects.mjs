import { loc } from "../i18n.mjs";
import { Refusal } from "../error-notices.mjs";

/** Native effect identities survive temporary suppression; their documents and clocks stay untouched. */
export function drainedEffectRows(actor) {
  return [...(actor.allApplicableEffects?.() ?? [])]
    .filter(effect => effect.uuid && (effect.changes?.length || (effect.statuses?.size ?? effect.statuses?.length)))
    .map(effect => ({
      uuid: effect.uuid,
      label: effect.parent?.documentName === "Item" ? `${effect.parent.name}: ${effect.name}` : effect.name,
      data: effect.toObject()
    }));
}

/** Every listed effect needs an explicit GC decision; zero retains it, n resumes below n remaining losses. */
export function drainedEffectsPlan(actor, record, input) {
  const rows = drainedEffectRows(actor);
  if (!rows.length || !record.levels) return record;
  const choices =
    input.effectChoices ?? Object.fromEntries(rows.map((row, i) => [row.uuid, input[`drainedEffect${i}`]]));
  const effectSuspensions = [];
  for (const row of rows) {
    const choice = choices[row.uuid];
    if (!/^(0|[1-9]\d*)$/.test(String(choice ?? "")) || Number(choice) > record.levels)
      throw new Refusal(loc`Choose whether to keep or suspend ${row.label}, and when it returns.`);
    if (Number(choice)) effectSuspensions.push({ uuid: row.uuid, untilLosses: Number(choice) });
  }
  return { ...record, effectSuspensions };
}

export function drainedEffectSuppressed(effect) {
  const actor = effect.target,
    record = actor?.flags?.spycraft2?.drained,
    threshold = Array.isArray(record?.effectSuspensions)
      ? record.effectSuspensions.find(row => row?.uuid === effect.uuid)?.untilLosses
      : null;
  return (
    ["agent", "npc"].includes(actor?.type) &&
    Number.isSafeInteger(record?.levels) &&
    Number.isSafeInteger(threshold) &&
    threshold > 0 &&
    record.levels >= threshold
  );
}

/** Respect expiry, disabled effects and any suppression supplied by Foundry or another document class. */
export const drainedActiveEffectClass = Base =>
  class extends Base {
    get isSuppressed() {
      return super.isSuppressed || drainedEffectSuppressed(this);
    }
  };
