/**
 * Called Shot, a trick on a Standard Attack (p.355): while aiming with a ranged weapon, or adjacent to the target
 * with an unarmed attack or a readied melee weapon. The attack takes −3, −6 or −9 for the target's partial, moderate
 * or full armor, −1 more for a helmet; the character's Initiative Count drops by 5; a hit ignores all damage reduction
 * from armor and other gear. Sharpshooter Mastery (p.183) reduces the attack penalty by 3 (minimum 0).
 */
import { rollPipeline } from "./roll-pipeline.mjs";
import { fieldsMarkup } from "../dialog-fields.mjs";
import { loc } from "../i18n.mjs";

export const CALLED_SHOT_ARMOR = Object.freeze({ none: 0, partial: 3, moderate: 6, full: 9 });
export const CALLED_SHOT_COUNT = 5;

/** Only selected, usable worn gear contributes; natural DR does not imply armor coverage. */
export function calledShotTargetArmor(system) {
  if (!system || !Object.hasOwn(system, "armor")) return null;
  if (!system.armor) return { armor: "none", helmet: false };
  const worn = system.armor,
    types = { P: "partial", M: "moderate", F: "full" };
  const body = worn.adjustments?.find(row => row.slot === "body");
  const type = body?.type ?? body?.system?.armorType ?? worn.armorType;
  if (type && !types[type]) return null;
  return {
    armor: types[type] ?? "none",
    helmet: (worn.adjustments ?? []).some(row => row.slot === "helmet" || row.system?.sealed === true)
  };
}
export function calledShotArmorConflict(check, targetUuid, system) {
  const called = check?.attackContext?.calledShot;
  if (!called || (called.verifiedArmor && check.attackContext.targetActorUuid === targetUuid)) return "";
  const actual = calledShotTargetArmor(system);
  return actual && (called.armor !== actual.armor || called.helmet !== actual.helmet)
    ? loc`The Called Shot used different armor or helmet coverage from this target’s worn gear. Review the declaration and replace the attack before applying it.`
    : "";
}

export function calledShotPlan(
  system,
  {
    calledShot = "",
    calledShotHelmet = false,
    calledShotAdjacent = false,
    attackAction = "standard",
    ranged,
    aimed,
    targetArmor = null
  } = {}
) {
  if (!calledShot) return null;
  if (!Object.hasOwn(CALLED_SHOT_ARMOR, calledShot))
    return { blocked: true, reason: loc`Choose the target’s armor for the Called Shot.` };
  if (attackAction !== "standard") return { blocked: true, reason: loc`A Called Shot is made with a Standard Attack.` };
  if (ranged && aimed !== true) return { blocked: true, reason: loc`A ranged Called Shot needs an Aim action.` };
  if (!ranged && calledShotAdjacent !== true)
    return { blocked: true, reason: loc`A melee or unarmed Called Shot is made against an adjacent target.` };
  if (targetArmor && (calledShot !== targetArmor.armor || calledShotHelmet !== targetArmor.helmet))
    return {
      blocked: true,
      reason: loc`The Called Shot armor or helmet choice does not match the selected target’s worn gear. Review those choices before rolling.`
    };
  const raw = CALLED_SHOT_ARMOR[calledShot] + (calledShotHelmet === true ? 1 : 0),
    reduction = system?.activeFeatNames?.includes("Sharpshooter Mastery") ? 3 : 0,
    penalty = Math.max(0, raw - reduction);
  return {
    blocked: false,
    version: 1,
    armor: calledShot,
    helmet: calledShotHelmet === true,
    ...(targetArmor ? { verifiedArmor: { ...targetArmor } } : {}),
    attackPenalty: -penalty,
    countCost: CALLED_SHOT_COUNT,
    note: loc`Called Shot: attack −${penalty}${reduction ? loc` (Sharpshooter Mastery takes 3 off)` : ""}; your Initiative Count drops by 5; a hit ignores all damage reduction from armor and other gear (p.355).`
  };
}

rollPipeline.register({
  id: "calledShotContent:attack",
  dialogs: ["attack", "rangedAttack"],
  order: 76,
  dialog: () => [
    {
      at: 66,
      html: fieldsMarkup([
        {
          details: loc`Called Shot (p.355)`,
          fields: [
            {
              select: "calledShot",
              label: loc`Target’s armor`,
              blank: loc`No Called Shot`,
              options: [
                ["none", loc`Called Shot, no armor (−0)`],
                ["partial", loc`Partial (−3)`],
                ["moderate", loc`Moderate (−6)`],
                ["full", loc`Full (−9)`]
              ]
            },
            { check: "calledShotHelmet", label: loc`The target wears a helmet (−1 more)` },
            { check: "calledShotAdjacent", label: loc`Melee or unarmed: the target is adjacent` }
          ]
        }
      ])
    }
  ],
  read: ({ entered }) =>
    entered?.calledShot
      ? {
          calledShot: String(entered.calledShot),
          calledShotHelmet: entered.calledShotHelmet === true,
          calledShotAdjacent: entered.calledShotAdjacent === true
        }
      : null
});

rollPipeline.register({
  id: "calledShotAttackTerm",
  kinds: ["attack"],
  order: 9194,
  terms({ system, options, ranged, stance }) {
    const plan = calledShotPlan(system, {
      calledShot: options.calledShot ?? "",
      calledShotHelmet: options.calledShotHelmet === true,
      calledShotAdjacent: options.calledShotAdjacent === true,
      attackAction: stance?.attackAction ?? options.attackAction ?? "standard",
      ranged,
      targetArmor: options.calledShotTargetArmor ?? null,
      aimed: stance?.aimed === true || (stance?.aimBonus ?? 0) > 0
    });
    if (!plan) return null;
    return {
      key: "calledShot",
      plan: plan.blocked ? null : plan,
      rowAt: 290,
      rows: plan.blocked ? [] : [[loc`Called Shot`, plan.attackPenalty]],
      blockAt: 201,
      blocked: plan.blocked ? plan.reason : "",
      noteAt: 502,
      notes: plan.blocked ? [] : [plan.note]
    };
  }
});
