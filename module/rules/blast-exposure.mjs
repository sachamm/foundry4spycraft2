import { blastDamageAt } from "./damage-application.mjs";
import { loc } from "../i18n.mjs";
import { sameValues } from "./equal.mjs";
import { Refusal } from "../error-notices.mjs";

/**
 * GC-confirmed direct paths, including character/scenery cover; never invent cover saves or bend a blast.
 * Contained-space bonus (when unbreached) and smothering Constitution adjust Ground Zero damage before halving outward
 * across rings (pp.343–345).
 */
export function blastExposurePlan(
  damage,
  targets,
  incrementFeet,
  { shape = "circle", containedBonus = 0, containedBreached = false, smothered = 0, smothererUuid = "" } = {}
) {
  blastDamageAt(damage, 0, incrementFeet);
  if (!Number.isSafeInteger(containedBonus) || containedBonus < 0 || !Number.isSafeInteger(smothered) || smothered < 0)
    throw new Refusal(loc`Review the blast's contained-space bonus and the Constitution covering it.`);
  const baseDamage = Math.max(0, damage);
  const appliedContainedBonus = containedBreached ? 0 : containedBonus;
  // p.345: effective Ground Zero damage = rolled - smothering Con + unbreached contained bonus, then halve per ring.
  // A completely smothered or 0-damage blast does not spread and cannot be revived by a contained-space bonus.
  const spreading = Math.max(0, baseDamage - smothered);
  const effectiveDamage = spreading > 0 ? spreading + appliedContainedBonus : 0;
  if (!["circle", "cone"].includes(shape)) throw new Refusal(loc`Choose a circle or cone blast shape.`);
  if (!Array.isArray(targets) || !targets.length) throw new Refusal(loc`Choose the characters caught in the blast.`);
  const seen = new Set();
  const rows = targets.map(row => {
    if (!row || typeof row.uuid !== "string" || !row.uuid.trim() || row.uuid.trim() !== row.uuid || seen.has(row.uuid))
      throw new Refusal(loc`Choose each blast target only once.`);
    seen.add(row.uuid);
    if (row.coverNote != null && typeof row.coverNote !== "string")
      throw new Refusal(loc`Record the cover decision as a brief note.`);
    const route = row.route ?? "clear",
      coverNote = (row.coverNote ?? "").trim();
    if (coverNote.length > 2048) throw new Refusal(loc`Keep the cover decision within 2048 characters.`);
    if (!["clear", "blocked", "breached"].includes(route)) throw new Refusal(loc`Review each target's blast path.`);
    if (route === "breached" && !coverNote)
      throw new Refusal(
        loc`Identify the intervening cover and its failed Damage save before passing the blast through it.`
      );
    const isSmotherer = Boolean(smothererUuid) && row.uuid === smothererUuid;
    const at = blastDamageAt(effectiveDamage, row.distanceFeet, incrementFeet);
    return {
      uuid: row.uuid,
      distanceFeet: row.distanceFeet,
      route,
      coverNote,
      rings: at.rings,
      ...(isSmotherer ? { smotherer: true } : {}),
      damage: route === "blocked" ? 0 : isSmotherer ? baseDamage : at.damage
    };
  });
  return {
    version: 1,
    damage: baseDamage,
    effectiveDamage,
    incrementFeet,
    shape,
    routeConfirmed: true,
    ...(containedBonus ? { containedBonus } : {}),
    ...(containedBreached ? { containedBreached: true } : {}),
    ...(smothered ? { smothered } : {}),
    ...(smothererUuid ? { smothererUuid } : {}),
    targets: rows
  };
}

/** Relay validation checks the computed damage too; a recorded review cannot silently raise it. */
export function validBlastExposureReview(value) {
  try {
    return (
      value?.version === 1 &&
      sameValues(value, blastExposurePlan(value.damage, value.targets, value.incrementFeet, value))
    );
  } catch {
    return false;
  }
}
