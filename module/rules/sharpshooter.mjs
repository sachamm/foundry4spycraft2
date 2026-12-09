import { cqbRangedWeapon } from "./cqb.mjs";
import { loc } from "../i18n.mjs";
import { Refusal } from "../error-notices.mjs";
/** p.182: reduce only a positive Size bonus against this ranged attack. */
export function sharpshooterDefensePlan(
  system,
  { ranged = false, attackerSystem = null, attackerWeapon = null, opponentConfirmed = false } = {}
) {
  const active = attackerSystem?.activeFeatNames?.includes("Sharpshooter Basics") === true;
  if (!active) return { active: false, sizeReduction: 0 };
  if (!ranged || !attackerWeapon || !cqbRangedWeapon(attackerWeapon) || typeof opponentConfirmed !== "boolean")
    throw new Refusal(
      loc`Sharpshooter Basics requires the selected ranged weapon, ranged attack and opponent declaration.`
    );
  if (!opponentConfirmed) return { active: false, sizeReduction: 0 };
  if (!Number.isSafeInteger(system.sizeModifier))
    throw new Refusal(loc`Prepare the target’s Size Defense modifier before applying Sharpshooter Basics.`);
  const originalSizeBonus = Math.max(0, system.sizeModifier),
    retainedSizeBonus = Math.floor(originalSizeBonus / 2);
  return {
    version: 1,
    active: true,
    originalSizeBonus,
    retainedSizeBonus,
    sizeReduction: originalSizeBonus - retainedSizeBonus
  };
}
