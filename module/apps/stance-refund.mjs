/**
 * Tracks recently invalidated Aim/Brace stances so an action-pip refund or movement Undo can reconcile them
 * without pulling the full Called Shot / movement reconciliation runtime into startup.
 */
import { aimAfterActionRefund, braceAfterActionRefund } from "../rules/combat-actions.mjs";

/** Recently invalidated Aim/Brace records by actor UUID so a movement Undo can restore them cleanly. */
export const invalidatedStances = new Map();

/** Reconcile cached invalidated Aim/Brace entries when their originating action pip is refunded (P2 #7). */
export function reconcileInvalidatedStancesAfterRefund(actorUuid, refundInfo) {
  const entry = invalidatedStances.get(actorUuid);
  if (!entry) return;
  if (entry.aim) {
    const next = aimAfterActionRefund(entry.aim, refundInfo);
    if (!next) delete entry.aim;
    else entry.aim = next;
  }
  if (entry.brace) {
    const next = braceAfterActionRefund(entry.brace, refundInfo);
    if (!next) delete entry.brace;
    else entry.brace = next;
  }
  if (!entry.aim && !entry.brace) invalidatedStances.delete(actorUuid);
}
