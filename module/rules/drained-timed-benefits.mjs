import { mentalLeapState } from "./mental-leap.mjs";
import { loc } from "../i18n.mjs";

/** Each family exposes its active benefit and original evidence, without changing its lifetime or payment. */
export function drainedTimedBenefitRows(actor) {
  if (!actor.system?.mentalLeaps?.length) return [];
  return mentalLeapState(actor.system)
    .rows.filter(row => row.phase === "boost")
    .map(row => ({
      kind: "mentalLeap",
      id: row.id,
      key: `mentalLeap:${row.id}`,
      label: loc`Mental Leap (${row.ability.toUpperCase()})`,
      data: structuredClone(actor.system.mentalLeaps.find(original => original.id === row.id))
    }));
}

export function drainedTimedBenefitsPlan(actor, record, input) {
  const rows = drainedTimedBenefitRows(actor);
  if (!rows.length || !record.levels) return record;
  const choices =
    input.timedBenefitChoices ??
    Object.fromEntries(rows.map((row, index) => [row.key, input[`drainedBenefit${index}`]]));
  const timedBenefitSuspensions = [];
  for (const row of rows) {
    const choice = choices[row.key];
    if (!/^(0|[1-9]\d*)$/.test(String(choice ?? "")) || Number(choice) > record.levels)
      throw Error(loc`Choose whether to keep or suspend ${row.label}, and when it returns.`);
    if (Number(choice)) timedBenefitSuspensions.push({ kind: row.kind, id: row.id, untilLosses: Number(choice) });
  }
  return { ...record, timedBenefitSuspensions };
}
