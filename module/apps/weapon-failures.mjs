import { weaponFailureState } from "../rules/weapon-failures.mjs";
import { recordReplacementPatch } from "../rules/record-patch.mjs";
import { same } from "../rules/equal.mjs";
import { noActionsReason } from "../rules/condition-context.mjs";
import { queueResources } from "../services/transactions.mjs";
import { halfActionsLeft, markActionSpent } from "./gc/combat.mjs";
import { withUndo } from "./undo.mjs";
import { systemDialog } from "./dialog-theme.mjs";
import { refuse } from "../error-notices.mjs";
import { loc } from "../i18n.mjs";

/** Recover a weapon on its existing row; repairs and corrections require the GC's explicit confirmation. */
export async function recoverWeaponFailure(actor, item) {
  if (!actor?.isOwner || !item?.id || item.parent?.uuid !== actor.uuid) return null;
  const state = weaponFailureState(actor, item);
  if (!state) return null;
  const path = `flags.spycraft2.weaponFailures.${item.id}`,
    before = structuredClone(actor.flags.spycraft2.weaponFailures[item.id]);
  if (!state.cost) {
    if (!globalThis.game?.user?.isGM) return refuse(loc`The GC confirms this weapon's repair or replacement.`);
    if (
      !(await systemDialog.confirm({
        window: { title: state.recovery },
        content: loc`Clear ${item.name}'s weapon restriction after confirming its repair, replacement or a correction at the table?`,
        rejectClose: false
      }))
    )
      return null;
  }
  return queueResources([actor], async () => {
    if (!same(actor.flags?.spycraft2?.weaponFailures?.[item.id], before))
      return refuse(loc`The weapon's condition changed. Review its current row.`);
    const combat = actor.participatingCombat;
    if (state.cost && !game.user?.isGM && noActionsReason(actor)) return refuse(noActionsReason(actor));
    if (state.cost && combat?.started && !game.user?.isGM) {
      if (combat.combatant?.actor?.uuid !== actor.uuid)
        return refuse(loc`Recover the weapon on your own turn, or ask the GC.`);
      if (halfActionsLeft(combat.combatant) < (state.cost === "full" ? 2 : 1))
        return refuse(loc`Not enough actions remain to recover ${item.name}.`);
    }
    return withUndo([actor], loc`${state.recovery}: ${item.name}`, async () => {
      const records = Array.isArray(before) ? before : [before],
        kept = state.source ? records.filter(row => row.source !== state.source) : [];
      const after = kept.length ? kept : undefined;
      try {
        await actor.update(recordReplacementPatch(path, after, before));
      } catch (error) {
        if (!same(actor.flags?.spycraft2?.weaponFailures?.[item.id], after)) throw error;
      }
      if (state.cost) await markActionSpent(actor, state.cost, { label: state.recovery });
      return true;
    });
  });
}
