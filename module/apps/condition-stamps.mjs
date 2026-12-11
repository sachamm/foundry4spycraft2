import { Refusal } from "../error-notices.mjs";
import { setConditionStatus } from "../rules/condition-status.mjs";
import { queueResources } from "../services/transactions.mjs";
import { withUndo } from "./undo.mjs";
import { loc } from "../i18n.mjs";
import { conditionStampSpec } from "../rules/condition-stamps.mjs";
/** Clearing an imposed condition is a correction, never a voluntary posture action. */
export function clearConditionStamp(actor, id) {
  const label = id === "flat-footed" ? loc`Flat-footed` : id.replace(/^./, letter => letter.toUpperCase());
  const spec = conditionStampSpec(label);
  if (!spec) throw new Refusal(loc`Review the underlying ability or effect to clear this condition.`);
  return queueResources([actor], async () => {
    if (!actor?.isOwner) throw new Refusal(loc`Only an owner may clear this character’s condition.`);
    if (["fatigued", "exhausted", "unconscious"].includes(id) && actor.system.mentalLeapState?.[id])
      throw new Refusal(
        loc`This condition is still supplied by Mental Leap. Use its recovery controls before clearing the condition.`
      );
    const active = [spec.id, ...spec.aliases].some(key => actor.statuses?.has(key));
    if (!active)
      throw new Refusal(
        loc`This condition has no editable status on the character. Review its underlying ability or effect.`
      );
    return withUndo([actor], loc`Cleared ${label}`, () => setConditionStatus(actor, spec.id, false, spec));
  });
}
