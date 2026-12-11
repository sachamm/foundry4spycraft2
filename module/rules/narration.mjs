import { rollEvidence } from "./outcomes.mjs";
import { loc } from "../i18n.mjs";

/**
 * A plain skill check or attack stays open until the GC narrates its outcome (p.61: action dice can be spent on it
 * until then). The roller marks it as done instead of closing it. Cards with a step of their own after closing (gear
 * acquisition, a damage save, a restraint escape) keep the roller's Finish, and so does a result no die can change
 * (taken 10 or 20, or one that allows no action dice).
 */
export const narratedCard = check =>
  ["skill", "attack"].includes(check?.checkKind) &&
  check.actionDiceAllowed !== false &&
  (check.checkMethod ?? "roll") === "roll" &&
  !check.gearAttempt &&
  !check.damageSave &&
  !check.restraintEscape;

/**
 * The roller's done mark records the result it was given for, so a boost or reroll afterwards takes it away by
 * itself: the GC never sees "done" on a result the roller has not looked at.
 */
export const happyMark = check => rollEvidence(check);
export const markedHappy = check => typeof check?.happy === "string" && check.happy === rollEvidence(check);

/** Flags a rule writes on a check once it has settled something from its result (a Feint, a trip, a takedown...). */
const SETTLED_FLAG = /(Settlement|Settled|Outcome|Outcomes|Applied|AppliedBy)$/;

/**
 * Why the GC cannot open a narrated card again, or null. Only a card the GC closed with Narrate qualifies, and only
 * while nothing has been settled from its result: a hit or miss, an opposed comparison, a confirmed threat or error,
 * an activated critical, a Better Luck refund, damage, or any rule's own settlement. Opening such a card would let a
 * boost change a result that something already depends on. An attack records its hit or miss before it is narrated,
 * so in practice only attacks with no single Defense to resolve (a strafe) can be reopened.
 */
export function reopenBlocked(check) {
  if (!check?.resolved || !check.narrated || check.superseded || !narratedCard(check))
    return loc`Only a result the GC narrated can be reopened.`;
  if (
    check.attackResolution ||
    check.opposed?.outcome ||
    typeof check.successConfirmed === "boolean" ||
    check.criticalSuccess ||
    check.criticalFailure ||
    check.betterLuckRefunded ||
    check.damageApplicationStarted ||
    check.coverDamageFrozen ||
    Object.entries(check).some(([key, value]) => SETTLED_FLAG.test(key) && value != null && value !== false)
  )
    return loc`Something has already been settled from this result, so it stays narrated.`;
  return null;
}
