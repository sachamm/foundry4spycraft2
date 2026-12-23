/**
 * Damage conversion (p.345): an unarmed, melee or hurled attack may deal subdual damage instead of lethal, or
 * lethal instead of subdual, at −4 to the attack check.
 *
 * Bludgeon (p.193) removes the penalty for any such attack. Club Basics (p.177) removes it while the attack is made
 * with the character's actual readied club.
 */
import { damageProfile } from "./damage-application.mjs";
import { DAMAGE_TYPES } from "./damage-types.mjs";
import { readiedMeleeFeatSource } from "./readied-weapons.mjs";
import { rollPipeline } from "./roll-pipeline.mjs";
import { loc } from "../i18n.mjs";

export const DAMAGE_CONVERSION_PENALTY = -4;

const MELEE = ["unarmed", "blunt", "exoticBlunt", "edged", "exoticEdged"],
  HURLED = ["hurled", "exoticHurled"];

/** Whether this weapon's kind of attack may convert its damage at all. */
export function conversionEligible(weapon = {}) {
  return MELEE.includes(weapon.proficiency) || HURLED.includes(weapon.proficiency);
}

/**
 * The weapon's own damage kind ("lethal", "subdual" or "stress"), read from its damage entry by the one reader the
 * damage card uses, so the attack and its damage never disagree about "1d4 sub" or an electrical weapon.
 */
export function normalDamageType(weapon = {}) {
  return damageProfile(weapon.damage, weapon.qualities).kind;
}

/**
 * Whether a special damage type settles the kind by itself: the types that are always subdual (cold, heat,
 * electrical), those that stay lethal (acid, explosive, laser, fire) and those that call for a save instead of
 * dealing damage (bang, flash). Applying the damage holds them to that kind as well.
 */
const kindSetByType = type =>
  type === "fire" ||
  type === "flashBang" ||
  (Object.hasOwn(DAMAGE_TYPES, type) &&
    (DAMAGE_TYPES[type].damage !== "lethal" || DAMAGE_TYPES[type].convertible === false));

/**
 * The two kinds a conversion of this damage moves between, or null where nothing can be converted: stress damage
 * and damage whose type settles its kind.
 * @param {{kind: string, type: string}} profile  what damageProfile() read from the damage entry
 * @returns {{from: "lethal"|"subdual", to: "lethal"|"subdual"}|null}
 */
export function conversionKinds(profile) {
  if (!["lethal", "subdual"].includes(profile?.kind) || kindSetByType(profile.type ?? "")) return null;
  return { from: profile.kind, to: profile.kind === "lethal" ? "subdual" : "lethal" };
}
const weaponConversionKinds = (weapon = {}) => conversionKinds(damageProfile(weapon.damage, weapon.qualities));

/** The Club Basics waiver: the attacking weapon is one of the readied reviewed clubs the feat recognises. */
function readiedClubWaiver(system, sourceWeapon) {
  let source;
  try {
    source = readiedMeleeFeatSource(system, { name: "Club Basics", family: "club", bonus: 0 });
  } catch {
    return null;
  }
  const id = sourceWeapon?.id ?? sourceWeapon?._id;
  return source?.weapons.some(w => w.id === id) ? "Club Basics" : null;
}

/**
 * The declared conversion as part of an attack plan, or null when none was declared.
 * @param {object} system         the attacker's prepared system data
 * @param {object} weapon         the attacking weapon's system data (proficiency, damage)
 * @param {object} sourceWeapon   the attacking weapon with its id
 * @param {object} options        { convert: boolean }
 */
export function damageConversionPlan(system, weapon, sourceWeapon, { convert = false } = {}) {
  if (convert !== true) return null;
  if (!conversionEligible(weapon))
    return {
      blocked: true,
      reason: loc`Only unarmed, melee and hurled attacks can convert their damage type (p.345).`
    };
  const kinds = weaponConversionKinds(weapon);
  if (!kinds)
    return {
      blocked: true,
      reason: loc`This weapon's damage type decides whether it is lethal or subdual, so it cannot be converted. Attack without the conversion.`
    };
  const names = system.activeFeatNames ?? [],
    waivedBy = names.includes("Bludgeon") ? "Bludgeon" : readiedClubWaiver(system, sourceWeapon);
  return {
    blocked: false,
    version: 1,
    from: kinds.from,
    to: kinds.to,
    attackPenalty: waivedBy ? 0 : DAMAGE_CONVERSION_PENALTY,
    waivedBy
  };
}

export function damageConversionNote(plan) {
  if (!plan || plan.blocked) return "";
  const what =
    plan.to === "subdual"
      ? loc`This hit deals subdual damage instead of lethal`
      : loc`This hit deals lethal damage instead of subdual`;
  return plan.waivedBy
    ? loc`${what}; ${plan.waivedBy} removes the −4 conversion penalty (p.345).`
    : loc`${what}, at −4 to the attack (p.345).`;
}

/** A plan an attack recorded and that still stands: not refused, and between lethal and subdual. */
const standingPlan = plan =>
  !!plan &&
  plan.blocked !== true &&
  plan.from !== plan.to &&
  ["lethal", "subdual"].includes(plan.from) &&
  ["lethal", "subdual"].includes(plan.to);

/**
 * What a damage entry says about a hit once the attack's declared conversion is counted. The profile is returned
 * as it is when no conversion was declared, when the damage is not of the kind the conversion started from (so a
 * converted profile is never converted back) or when its type settles the kind.
 * @param {object} profile    from damageProfile()
 * @param {object|null} plan  the attack's recorded damageConversionPlan()
 * @returns {object} the profile, with `kind` changed and `convertedFrom` added where the conversion applies
 */
export function convertedDamageProfile(profile, plan) {
  if (!standingPlan(plan) || profile?.kind !== plan.from || conversionKinds(profile)?.to !== plan.to) return profile;
  return { ...profile, kind: plan.to, convertedFrom: plan.from };
}

/** The damage dialog's Conversion choice for an attack's recorded plan. */
export const conversionChoice = plan =>
  !standingPlan(plan) ? "none" : plan.to === "subdual" ? "lethalToSubdual" : "subdualToLethal";

/** The line a converted damage card carries, or "" for damage that was not converted. */
export function convertedDamageNote(profile) {
  if (profile?.convertedFrom === "lethal" && profile.kind === "subdual")
    return loc`Damage conversion: subdual damage instead of lethal (p.345).`;
  if (profile?.convertedFrom === "subdual" && profile.kind === "lethal")
    return loc`Damage conversion: lethal damage instead of subdual (p.345).`;
  return "";
}

function conversionContent(item, { hurledOnly = false } = {}) {
  const w = item?.system ?? {},
    kinds = weaponConversionKinds(w);
  // Nothing is offered where the damage cannot change kind.
  if (!kinds || !conversionEligible(w) || (hurledOnly && !HURLED.includes(w.proficiency))) return "";
  const label =
    kinds.to === "subdual"
      ? loc`Deal subdual damage instead of lethal (−4 attack unless a feat removes it; p.345)`
      : loc`Deal lethal damage instead of subdual (−4 attack unless a feat removes it; p.345)`;
  return `<label><input type="checkbox" name="damageConversion" /> ${label}</label>`;
}

const read = ({ entered }, input) => {
  const value = (entered ?? input)?.damageConversion;
  return value === true || value === "on" || value === "true" ? { damageConversion: true } : null;
};

rollPipeline.register({
  id: "damageConversionContent:attack",
  dialogs: ["attack"],
  order: 66,
  dialog: ({ item }) => [{ at: 56, html: conversionContent(item) }],
  read
});
rollPipeline.register({
  id: "damageConversionContent:rangedAttack",
  dialogs: ["rangedAttack"],
  order: 9741,
  dialog: ({ item }) => [{ at: 176, html: conversionContent(item, { hurledOnly: true }) }],
  read
});

// The declared conversion as a term of the attack plan.
rollPipeline.register({
  id: "damageConversionAttackTerm",
  kinds: ["attack"],
  order: 9150,
  terms({ system, weapon, sourceWeapon, options }) {
    const plan = damageConversionPlan(system, weapon, sourceWeapon, { convert: options.damageConversion === true });
    return {
      key: "damageConversion",
      plan: plan && !plan.blocked ? plan : null,
      rowAt: 245,
      rows: plan && !plan.blocked ? [[loc`Damage conversion`, plan.attackPenalty]] : [],
      blockAt: 196,
      blocked: plan?.blocked ? plan.reason : "",
      noteAt: 496,
      notes: plan && !plan.blocked ? [damageConversionNote(plan)] : []
    };
  }
});
