import { drainedEffectRows } from "../rules/drained-effects.mjs";
import { countNoun, loc } from "../i18n.mjs";

export function drainedEffectFields(actor, levels) {
  const rows = drainedEffectRows(actor),
    record = actor.flags?.spycraft2?.drained;
  if (!rows.length) return [];
  return [
    {
      note: loc`Review existing effects, including item effects. Suspend only benefits lost to Drained. Original clocks and disabled states remain in force.`
    },
    ...rows.map((row, i) => {
      const previous = Array.isArray(record?.effectSuspensions)
        ? record.effectSuspensions.find(effect => effect?.uuid === row.uuid)?.untilLosses
        : null;
      return {
        select: `drainedEffect${i}`,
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
      };
    })
  ];
}
