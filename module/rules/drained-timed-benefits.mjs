import { mentalLeapState } from "./mental-leap.mjs";
import { preparedBerserkerRageState, berserkerBenefitId } from "./berserker.mjs";
import { intenseStanceState, intenseBenefitId } from "./intense-stance.mjs";
import { loc } from "../i18n.mjs";

/** Each family exposes its active benefit and original evidence, without changing its lifetime or payment. */
export function drainedTimedBenefitRows(actor) {
  const system = actor.system ?? {},
    rows = [];
  if (system.mentalLeaps?.length)
    rows.push(
      ...mentalLeapState(system)
        .rows.filter(row => row.phase === "boost")
        .map(row => ({
          kind: "mentalLeap",
          id: row.id,
          key: `mentalLeap:${row.id}`,
          label: loc`Mental Leap (${row.ability.toUpperCase()})`,
          data: structuredClone(actor.system.mentalLeaps.find(original => original.id === row.id))
        }))
    );
  const rage = preparedBerserkerRageState(system);
  if (rage.active)
    rows.push({
      kind: "berserkerRage",
      id: berserkerBenefitId(rage.record),
      key: `berserkerRage:${berserkerBenefitId(rage.record)}`,
      label: loc`Berserker rage attribute bonus`,
      data: structuredClone(system.berserkerRage)
    });
  const intense = intenseStanceState({ ...system, drainedBenefitPolicy: null });
  if (intense.holding || intense.bonus)
    rows.push({
      kind: "intenseStance",
      id: intenseBenefitId(system.intenseStance),
      key: `intenseStance:${intenseBenefitId(system.intenseStance)}`,
      label: loc`Intense Stance attack and damage bonus`,
      data: structuredClone(system.intenseStance)
    });
  return rows;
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
