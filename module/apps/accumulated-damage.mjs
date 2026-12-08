import { refuseOrThrow } from "../error-notices.mjs";
import { accumulatedDamagePlan } from "../rules/accumulated-damage.mjs";
import { loc } from "../i18n.mjs";
import { formDialog, optionsMarkup, raw } from "./dialog-kit.mjs";
const whole = value => {
  if (typeof value === "number") return value;
  if (typeof value === "string" && /^(0|[1-9]\d*)$/.test(value)) return Number(value);
  throw new Error(loc`Enter a nonnegative whole damage total.`);
};
export async function checkAccumulatedDamage(actor) {
  if (actor?.type !== "agent" || !actor.isOwner) return null;
  const input = await formDialog({
    title: loc`Stress/subdual thresholds`,
    intro: loc`Check one new damage event using the GC-confirmed existing total and damage remaining after all defenses. Stress ignores all DR; subdual doubles applicable DR. Apply resistance and other defenses separately before entering damage.`,
    fields: [
      {
        select: "kind",
        label: loc`Type`,
        options: [
          ["stress", loc`Stress (Will)`],
          ["subdual", loc`Subdual (Fortitude)`]
        ]
      },
      { number: "currentDamage", label: loc`Already accumulated damage`, min: "0", step: "1", required: true },
      { number: "newDamage", label: loc`New damage after defenses`, min: "0", step: "1", required: true },
      { check: "criticalHit", label: loc`This event came from a critical hit` },
      { check: "confirmed", agreed: true, label: loc`The GC confirmed both totals and resolved all defenses` },
      {
        note: loc`This checks the calculation. It does not apply damage, roll or settle a save, change conditions or recover damage.`
      }
    ]
  });
  if (!input) return null;
  let plan;
  try {
    plan = accumulatedDamagePlan(actor.system, {
      kind: input.kind,
      currentDamage: whole(input.currentDamage),
      newDamage: whole(input.newDamage),
      criticalHit: input.criticalHit ?? false,
      confirmed: input.confirmed
    });
  } catch (error) {
    return refuseOrThrow(error);
  }
  const esc = foundry.utils.escapeHTML,
    save = plan.saveKey === "will" ? "Will" : "Fortitude";
  await foundry.applications.api.DialogV2.input({
    window: { title: loc`Stress/subdual threshold result` },
    rejectClose: false,
    content: optionsMarkup({
      fields: [
        raw(
          `<p><b>${loc`${plan.kind === "stress" ? loc`Stress` : loc`Subdual`} total ${plan.currentDamage} + ${plan.newDamage} = ${plan.total}`}</b></p>`
        ),
        {
          note: loc`Current threshold ${plan.threshold}. A band is exceeded only when total damage is strictly greater than its threshold.`
        },
        raw(
          `<p>${plan.saveRequired ? `<b>${loc`${save} save DC ${plan.dc}`}</b>${loc`${plan.criticalHit ? loc` (critical hit)` : ""}. Each new positive damage event requires its own save when a threshold is exceeded, even within the same band.`}` : loc`No save is required by this damage event.`}</p>`
        ),
        raw(
          plan.failureOutcome
            ? `<p>${loc`On failure: ${esc(plan.failureOutcome)}.${plan.knockoutBase ? loc` Base knockout duration ${esc(plan.knockoutBase)} × half the difference between DC and save result.` : ""}${plan.tier === 5 && plan.kind === "stress" ? loc` The drained level persists below this damage threshold and can recover only at mission end.` : ""}`}</p>`
            : ""
        ),
        raw(
          plan.needsOutcomeReview
            ? `<p>${loc`The GC determines the failure outcome for this below-threshold critical hit.`}</p>`
            : ""
        ),
        raw(`<table><thead><tr><th>`),
        raw(loc`Damage exceeds`),
        raw(`</th><th>`),
        raw(loc`Ordinary DC`),
        raw(`</th><th>`),
        raw(loc`Failure outcome/base duration`),
        raw(`</th></tr></thead><tbody>`),
        raw(
          plan.rows
            .map(
              row =>
                `<tr><td>${row.thresholdValue}</td><td>${row.dc}</td><td>${esc(plan.kind === "stress" ? row.stress : row.knockout)}</td></tr>`
            )
            .join("")
        ),
        raw(`</tbody></table>`),
        {
          note: loc`Damage accumulates separately from vitality/wounds, causes no critical injuries, and cannot be boosted with action dice. These saves may use ordinary eligible save benefits. Recovery and condition application require separate resolution.`
        }
      ]
    })
  });
  return plan;
}
