import { braceMarked, revalidateBraceState } from "../rules/combat-actions.mjs";
import { weaponFireModes } from "../rules/firearms.mjs";
import { cqbRangedWeapon } from "../rules/cqb.mjs";

export const braceWeapon = (actor, item) =>
  !!item?.system && cqbRangedWeapon(item.system) && weaponFireModes(item.system, actor?.system).length > 0;

export function trackedBrace(actor, item, targetUuid = "") {
  const brace = actor?.getFlag?.("spycraft2", "brace");
  const combat = actor?.participatingCombat ?? globalThis.game?.combat;
  if (!braceMarked(brace, combat) || !braceWeapon(actor, item)) return null;
  if (brace.weaponUuid ? brace.weaponUuid !== item?.uuid : brace.weaponId && brace.weaponId !== item?.id) return null;
  const tokens = actor.getActiveTokens?.(true) ?? [];
  const attacker =
    tokens.find(token => token.controlled) ??
    tokens.find(token => token.document?.uuid === brace.attackerTokenUuid) ??
    tokens[0];
  const attackerPos =
    actor.token ?? attacker?.document ?? (combat.combatant?.actor === actor ? combat.combatant.token : null);
  if (brace.attackerTokenUuid && attackerPos?.uuid && brace.attackerTokenUuid !== attackerPos.uuid) return null;
  const target = targetUuid ? globalThis.fromUuidSync?.(targetUuid) : null;
  const targetPos = target?.token ?? target?.getActiveTokens?.()?.[0]?.document;
  return revalidateBraceState(brace, { combat, attackerPos, targetPos }).valid ? brace : null;
}
