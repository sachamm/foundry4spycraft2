import { loc } from "../i18n.mjs";
import { Refusal } from "../error-notices.mjs";

const equipmentBenefits = new Set(["draw", "second", "gear", "useWeapon"]);

/** Animal Grapple exceptions apply even with higher Intelligence or an augmented weapon (p.445). */
export const animalGrappleBenefitAllowed = (system, benefit) =>
  system?.npcType !== "animal" || !equipmentBenefits.has(benefit);

export function validateAnimalGrapple(system, { benefits = [], weapon = null, heldOpponents = 0 } = {}) {
  if (system?.npcType !== "animal") return;
  if (weapon || heldOpponents > 0 || benefits.some(id => !animalGrappleBenefitAllowed(system, id)))
    throw new Refusal(
      loc`Animals cannot use equipment, manipulate the opponent's gear or grapple a second opponent during a grapple (p.445).`
    );
}

/**
 * Why an animal cannot take this attack action, or "" (p.445): Burst and Pummel are for an animal of Intelligence
 * 5 or more. Autofire and Strafe stay open, since they need the attached firearm the attack is already made with.
 */
export function animalAttackActionRefusal(system, { fireAction = "", pummel = false } = {}) {
  if (system?.npcType !== "animal") return "";
  if ((Number(system.abilities?.int?.value) || 0) >= 5) return "";
  if (["burst", "twoShotBurst"].includes(fireAction))
    return loc`An animal needs Intelligence 5 or more for a Burst (p.445).`;
  if (pummel) return loc`An animal needs Intelligence 5 or more to Pummel (p.445).`;
  return "";
}
