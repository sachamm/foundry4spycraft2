import { optionsMarkup, raw } from "./dialog-kit.mjs";
import { recoveryRatePlan } from "../rules/health.mjs";
import { loc } from "../i18n.mjs";
/** Read-only calculator; the table records rest, Treatment outcomes and actual healing. */
export async function calculateRecoveryRates(actor, options = {}) {
  let input = options;
  if (!Object.keys(input).length) {
    input = await foundry.applications.api.DialogV2.input({
      window: { title: loc`Recovery rate circumstances` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          {
            select: "treatment",
            label: loc`Resolved Medicine/Treatment for the current day`,
            options: [
              ["none", loc`None`],
              ["success", loc`Success (×2)`],
              ["threat", loc`Threat (×3)`],
              ["criticalSuccess", loc`Activated critical success (×5)`],
              ["error", loc`Any Treatment error today: cannot heal naturally`]
            ]
          },
          {
            check: "interest",
            label: loc`At least one hour indulging in one or more Interests (stress recovery only)`
          },
          {
            check: "poorForaging",
            label: loc`Failed Survival/Foraging for the current day (half-rate modifier, point values rounded down)`
          },
          { note: loc`This calculates rates. Record the time, applicable damage threshold and healing separately.` }
        ]
      })
    });
    if (!input) return null;
    input = {
      treatment: input.treatment,
      interest: input.interest === true,
      poorForaging: input.poorForaging === true
    };
  }
  let plan;
  try {
    plan = recoveryRatePlan(actor.system, input);
  } catch (error) {
    ui.notifications.warn(error.message);
    return null;
  }
  if (Object.keys(options).length) return plan;
  const esc = foundry.utils.escapeHTML,
    rows = plan.stress
      .map(
        (row, i) =>
          `<tr><td>${loc`${row.threshold}× score`}</td><td>${loc`${row.thresholdValue === null ? "Threshold stat unavailable" : `More than ${row.thresholdValue}`}: ${row.points} per ${esc(row.label)}`}</td><td>${loc`${plan.subdual[i].thresholdValue === null ? "Threshold stat unavailable" : `More than ${plan.subdual[i].thresholdValue}`}: ${plan.subdual[i].points} per ${esc(row.label)}`}</td></tr>`
      )
      .join("");
  await foundry.applications.api.DialogV2.input({
    window: { title: loc`Recovery rates` },
    rejectClose: false,
    content: optionsMarkup({
      fields: [
        {
          note: raw(
            loc`Natural recovery: ${plan.vitalityPoints} vitality per ${esc(plan.vitalityIntervalLabel)} of rest; ${plan.woundPoints} wounds per ${esc(plan.woundIntervalLabel)} of rest, with light activity only and no combat.` +
              " " +
              loc`Critical injuries don't block it and aren't healed by it.`
          )
        },
        {
          note: loc`${plan.fastHealing ? loc`Fast Healing included. ` : ""}${plan.quickHealer ? loc`Quick Healer halves the modified recovery intervals (p.175). ` : ""}${plan.poorForaging ? loc`Failed Foraging included; point values rounded down. ` : ""}Combined natural multiplier ×${plan.naturalMultiplier}; stress ×${plan.stressMultiplier}; subdual ×${plan.subdualMultiplier}. Multiple multipliers add, subtracting one for each beyond the first (p.329).`
        },
        raw(`<table><thead><tr><th>`),
        raw(loc`Threshold exceeded`),
        raw(`</th><th>`),
        raw(loc`Stress`),
        raw(`</th><th>`),
        raw(loc`Subdual`),
        raw(`</th></tr></thead><tbody>`),
        raw(rows),
        raw(`</tbody></table>`),
        {
          note: loc`These are the printed threshold rows using current derived stress/subdual thresholds; use the applicable current damage state. Rates apply only during the qualifying rest, Treatment or Interest period. This calculator does not change damage, injuries, conditions, time or resources.`
        }
      ]
    })
  });
  return plan;
}
