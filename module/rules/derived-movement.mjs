import { loc } from "../i18n.mjs";
import { attributeCollapsePlan, conditionRollPenalties } from "./attributes.mjs";

export const speedReasonLabel = key =>
  ({
    encumbrance: loc`Overloaded`,
    attributeCollapse: loc`Attribute collapse`,
    unconscious: loc`Unconscious`,
    dead: loc`Dead`,
    dazed: loc`Dazed`,
    stunned: loc`Stunned`,
    paralyzed: loc`Paralyzed`,
    bound: loc`Bound`,
    sleeping: loc`Sleeping`,
    held: loc`Held`,
    pinned: loc`Pinned`,
    exhausted: loc`Exhausted`,
    entangled: loc`Entangled`,
    blinded: loc`Blinded`,
    crouched: loc`Crouched`
  })[key] ?? key;

/** Active movement-impeding reasons derived from current actor state. */
export function derivedMovementReasons(system) {
  const collapse = system.attributeCollapse ?? attributeCollapsePlan(system),
    condition = system.conditionPenalties ?? conditionRollPenalties(system),
    manual = system.conditionContext ?? {},
    fatigue = system.mentalLeapState ?? {},
    immobile = system.encumbrance?.immobile === true,
    manualImmobile = ["dead", "dazed", "stunned", "paralyzed", "bound", "sleeping", "held", "pinned"].filter(
      key => manual[key] === true
    ),
    incapacitatedForMovement = collapse.immobile || fatigue.unconscious === true || manualImmobile.length > 0,
    immobileReasons = [
      ...(immobile ? ["encumbrance"] : []),
      ...(collapse.immobile ? ["attributeCollapse"] : []),
      ...(fatigue.unconscious === true ? ["unconscious"] : []),
      ...manualImmobile
    ],
    halvingReasons = [
      ...(fatigue.exhausted === true ? ["exhausted"] : []),
      ...(condition.entangled ? ["entangled"] : []),
      ...(manual.blinded === true ? ["blinded"] : []),
      ...(manual.crouched === true ? ["crouched"] : [])
    ];
  return {
    condition,
    fatigue,
    immobile,
    incapacitatedForMovement,
    immobileReasons,
    halvingReasons,
    speedHalves: halvingReasons.length
  };
}

/** Shared current movement projection. Saved Speed and scores remain the source values. */
export function derivedMovementPlan(system, ordinarySpeed) {
  const { condition, fatigue, immobile, incapacitatedForMovement, speedHalves } = derivedMovementReasons(system),
    conditionSpeedReview = speedHalves > 1 && !immobile && !incapacitatedForMovement,
    standingMove = !incapacitatedForMovement && !immobile && !condition.prone && !condition.sprawled;
  return {
    incapacitatedForMovement,
    conditionSpeedReview,
    speed:
      immobile || incapacitatedForMovement
        ? 0
        : conditionSpeedReview
          ? null
          : Math.floor(ordinarySpeed * (speedHalves ? 0.5 : 1)),
    canRun: fatigue.canRun !== false && standingMove && !condition.entangled,
    postureMovement: {
      prone: condition.prone,
      sprawled: condition.sprawled,
      standardMove: standingMove,
      bullRush: standingMove,
      withdraw: standingMove,
      bonusStep: !incapacitatedForMovement && !immobile && !condition.sprawled
    }
  };
}
