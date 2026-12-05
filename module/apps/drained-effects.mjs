import { drainedEffectRows, drainedEffectsPlan } from "../rules/drained-effects.mjs";
import { drainedTimedBenefitRows, drainedTimedBenefitsPlan } from "../rules/drained-timed-benefits.mjs";
import { countNoun, loc } from "../i18n.mjs";

export const drainedBenefitProof = actor => ({
  effects: drainedEffectRows(actor),
  timed: drainedTimedBenefitRows(actor)
});
export const reviewedDrainedBenefits = (actor, record, input) =>
  drainedTimedBenefitsPlan(actor, drainedEffectsPlan(actor, record, input), input);

export function drainedEffectFields(actor, levels) {
  const rows = drainedEffectRows(actor),
    timed = drainedTimedBenefitRows(actor),
    record = actor.flags?.spycraft2?.drained;
  if (!rows.length && !timed.length) return [];
  const field = (row, name, previous) => ({
    select: name,
    label: row.label,
    blank: loc`Choose effect treatment`,
    selected: previous > 0 && record?.levels >= previous ? previous : "",
    options: [
      [0, loc`Keep unchanged`],
      ...Array.from({ length: levels }, (_, index) => [
        index + 1,
        loc`Resume at ${index} lost ${countNoun(index, loc`level`, loc`levels`)}`
      ])
    ]
  });
  return [
    {
      note: loc`Review existing item, actor and timed benefits. Suspend only benefits lost to Drained. Original clocks, costs and later consequences still apply.`
    },
    ...(timed.some(row => row.kind === "bonusPool" && row.data.remaining === 0)
      ? [
          {
            note: loc`Choose a treatment even for spent bonus dice; Undo may return them before their original expiry.`
          }
        ]
      : []),
    ...rows.map((row, i) => {
      const previous = Array.isArray(record?.effectSuspensions)
        ? record.effectSuspensions.find(effect => effect?.uuid === row.uuid)?.untilLosses
        : null;
      return field(row, `drainedEffect${i}`, previous);
    }),
    ...timed.map((row, i) => {
      const previous = Array.isArray(record?.timedBenefitSuspensions)
        ? record.timedBenefitSuspensions.find(value => value?.kind === row.kind && value?.id === row.id)?.untilLosses
        : null;
      return field(row, `drainedBenefit${i}`, previous);
    })
  ];
}
