import { optionsMarkup, raw } from "./dialog-kit.mjs";
import { SUBDUAL_ATTACK_KINDS, subdualDefenseSourceSnapshot } from "../rules/subdual-defense.mjs";
import {
  stressDefenseSource,
  stressDefenseSourceSnapshot,
  fireStressDefenseSourceSnapshot
} from "../rules/stress-defense.mjs";
import {
  damageLedgerSnapshot,
  reviewDamageLedgerPlan,
  damageLedgerEventPlan,
  validateDamageLedger
} from "../rules/accumulated-damage.mjs";
import { queueResources } from "../services/transactions.mjs";
import { loc } from "../i18n.mjs";
import { same } from "../rules/equal.mjs";
const whole = value => {
  if (typeof value === "number") return value;
  if (typeof value === "string" && /^(0|[1-9]\d*)$/.test(value)) return Number(value);
  throw new Error(loc`Enter a nonnegative whole damage total.`);
};
const owned = actor => actor?.type === "agent" && actor.isOwner === true;
async function commit(actor, patch, proved) {
  try {
    await actor.update(patch);
  } catch (error) {
    if (!proved()) throw error;
  }
  if (!proved()) throw new Error(loc`Verify the damage-ledger card before retrying this event.`);
}
export async function reviewDamageLedger(actor, options = {}) {
  if (!owned(actor) || !game.user.isGM) return null;
  const expected = damageLedgerSnapshot(actor);
  let input = options;
  if (!Object.keys(input).length) {
    const ledger = expected.ledger,
      esc = foundry.utils.escapeHTML;
    input = await foundry.applications.api.DialogV2.input({
      window: { title: loc`GC review — accumulated damage` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          {
            note: loc`Confirm the accumulated totals. An uninitialized ledger has no assumed zero balance. Resolve any recovery and conditions separately before recording a correction.`
          },
          raw(
            `<label>${loc`Stress`} <input name="stress" type="number" min="0" step="1" value="${ledger ? esc(ledger.stress) : ""}" required /></label>`
          ),
          raw(
            `<label>${loc`Subdual`} <input name="subdual" type="number" min="0" step="1" value="${ledger ? esc(ledger.subdual) : ""}" required /></label>`
          ),
          { text: "note", label: loc`GC review note`, maxlength: 500, required: true },
          {
            check: "confirmed",
            label: loc`I checked both totals; this does not heal or remove conditions automatically`
          }
        ]
      })
    });
    if (!input) return null;
  }
  if (input.confirmed !== true) return null;
  return queueResources([actor], async () => {
    if (!owned(actor) || !game.user.isGM)
      throw new Error(loc`Only the owning GC may initialize or correct accumulated totals.`);
    const id = foundry.utils.randomID(),
      plan = reviewDamageLedgerPlan(
        damageLedgerSnapshot(actor),
        expected,
        { ...input, stress: whole(input.stress), subdual: whole(input.subdual) },
        id,
        game.user.id,
        game.time.worldTime
      );
    await commit(
      actor,
      { "system.accumulatedDamage": plan.ledger, ["flags.spycraft2.damageLedgerReviews." + id]: plan.review },
      () =>
        same(actor.system.accumulatedDamage, plan.ledger) &&
        same(actor.flags?.spycraft2?.damageLedgerReviews?.[id], plan.review)
    );
    return plan.review;
  });
}
export async function applyAccumulatedDamage(actor, options = {}) {
  if (!owned(actor)) return null;
  const expected = damageLedgerSnapshot(actor);
  validateDamageLedger(expected.ledger);
  let input = options,
    defenseBefore = null,
    fireDefenseBefore = null,
    resistanceLabel = loc`not prepared`;
  try {
    defenseBefore = stressDefenseSourceSnapshot(actor.system);
    fireDefenseBefore = fireStressDefenseSourceSnapshot(actor.system);
    resistanceLabel = String(stressDefenseSource(actor.system).resistance);
  } catch (error) {
    // The dialog then shows "not prepared"; the console keeps the reason.
    console.warn("Field Agent's Handbook | Stress defenses could not be prepared:", error);
  }
  const subdualBefore = {};
  for (const kind of Object.keys(SUBDUAL_ATTACK_KINDS))
    try {
      subdualBefore[kind] = subdualDefenseSourceSnapshot(
        actor.system,
        kind,
        input.weaponProficiency,
        input.typedDamageType
      );
    } catch (error) {
      console.warn(`Field Agent's Handbook | Subdual defenses (${kind}) could not be prepared:`, error);
    }
  if (!Object.keys(input).length) {
    input = await foundry.applications.api.DialogV2.input({
      window: { title: loc`Record stress/subdual damage` },
      rejectClose: false,
      content: optionsMarkup({
        fields: [
          { number: "newDamage", label: loc`New damage amount`, min: 0, step: 1, required: true },
          {
            note: loc`Logged stress ${expected.ledger.stress}; subdual ${expected.ledger.subdual}. Record one GC-confirmed event. Choose whether the amount is final or still needs the prepared defenses below.`
          },
          { text: "source", label: loc`Unique source reference`, maxlength: 300, required: true },
          {
            note: loc`Use the attack/check reference or a distinct GC incident reference. Reusing the same reference cannot apply the same damage twice.`
          },
          raw(
            `<label>${loc`Type`} <select name="kind"><option value="stress">${loc`Stress`}</option><option value="subdual">${loc`Subdual`}</option></select></label>`
          ),
          {
            select: "damageMode",
            label: loc`Damage calculation`,
            options: [
              ["net", loc`Final damage after all defenses`],
              ["stressBeforeResistance", loc`Stress before campaign modifiers and prepared resistance`],
              [
                "fireStressBeforeDefenses",
                loc`Fire stress before campaign modifiers, Firefighter Training and resistance`
              ],
              ["subdualBeforeDefenses", loc`Subdual before listed DR and resistance`]
            ]
          },
          {
            note: loc`Stress resistance: ${resistanceLabel}, subtracted for you. Enter stress damage (not fire damage) before resistance. Fire-stress mode also halves it for Firefighter Training. Final-damage mode takes the amount as it stands. DR never reduces stress.`
          },
          raw(`<fieldset><legend>`),
          raw(loc`Subdual defense calculation`),
          raw(`</legend>`),
          raw(
            `<label>${loc`Attack source`} <select name="attackKind"><option value="">${loc`Choose for automatic subdual defenses`}</option>${Object.entries(
              SUBDUAL_ATTACK_KINDS
            )
              .map(
                ([id, label]) =>
                  `<option value="${id}">${loc`${label} (DR ${Number.isSafeInteger(actor.system.armorDRByAttack?.[id]) ? actor.system.armorDRByAttack[id] : "unavailable"})`}</option>`
              )
              .join("")}</select></label>`
          ),
          { number: "armorPiercing", label: loc`Armor-piercing points`, min: 0, step: 1, value: 0 },
          { check: "armorPiercingAll", label: loc`This damage has AP(all)` },
          {
            note: loc`AP reduces the listed DR before it becomes twice as effective. DR stopping the hit still causes 1 subdual bruising damage; prepared subdual resistance applies afterward. Use final damage when a special rule changes these defenses or accompanying effects.`
          },
          raw(`</fieldset>`),
          { check: "criticalHit", label: loc`This event came from a critical hit` },
          {
            check: "confirmed",
            label: loc`The GC confirmed this event, damage calculation and any separately adjudicated defenses`,
            agreed: true
          },
          {
            note: loc`Each required save is retained for separate resolution, in order. This records damage, without rolling saves or applying conditions, level loss or recovery.`
          }
        ]
      })
    });
    if (!input) return null;
  }
  if (input.confirmed !== true) return null;
  return queueResources([actor], async () => {
    if (!owned(actor)) throw new Error(loc`Ownership changed before damage was logged.`);
    const id = foundry.utils.randomID(),
      plan = damageLedgerEventPlan(
        actor.system,
        damageLedgerSnapshot(actor),
        expected,
        {
          ...input,
          newDamage: whole(input.newDamage),
          ...(input.damageMode === "subdualBeforeDefenses"
            ? {
                armorPiercing:
                  input.armorPiercing === undefined || input.armorPiercing === "" ? 0 : whole(input.armorPiercing),
                armorPiercingAll: input.armorPiercingAll ?? false
              }
            : {})
        },
        id,
        game.time.worldTime
      );
    if (plan.duplicate) return plan.record;
    if (
      plan.record.request.damageMode === "fireStressBeforeDefenses" &&
      fireStressDefenseSourceSnapshot(actor.system) !== fireDefenseBefore
    )
      throw new Error(
        loc`Firefighter Training or prepared stress resistance changed while fire stress was being logged. Review the amount again.`
      );
    if (plan.record.defenseContext?.kind === "stress" && stressDefenseSourceSnapshot(actor.system) !== defenseBefore)
      throw new Error(loc`Prepared stress resistance changed while damage was being logged. Review the amount again.`);
    if (
      plan.record.defenseContext?.kind === "subdual" &&
      subdualDefenseSourceSnapshot(
        actor.system,
        plan.record.defenseContext.attackKind,
        plan.record.defenseContext.weaponProficiency,
        plan.record.defenseContext.typedDamageType
      ) !== subdualBefore[plan.record.defenseContext.attackKind]
    )
      throw new Error(loc`Prepared subdual defenses changed while damage was being logged. Review the amount again.`);
    await commit(
      actor,
      { "system.accumulatedDamage": plan.ledger, ["flags.spycraft2.damageEvents." + id]: plan.record },
      () =>
        same(actor.system.accumulatedDamage, plan.ledger) &&
        same(actor.flags?.spycraft2?.damageEvents?.[id], plan.record)
    );
    return plan.record;
  });
}
