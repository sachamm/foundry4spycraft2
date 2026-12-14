import { classFeatureLevels } from "./class-features.mjs";
import { rollPipeline } from "./roll-pipeline.mjs";
import { sniperWeapon } from "./sniper.mjs";
import { loc } from "../i18n.mjs";
import { Refusal } from "../error-notices.mjs";
const normFeat = s => s.toLowerCase().replace(/\s+/g, "");
const has = (system, name) => {
  const target = normFeat(name);
  const names = system.activeFeatNames;
  if (!names?.length) return false;
  for (let i = 0; i < names.length; i++) if (normFeat(names[i]) === target) return true;
  return false;
};
const unarmed = weapon => weapon.proficiency === "unarmed" || /\bNKL\b/.test(weapon.qualities ?? "");
const melee = weapon =>
  unarmed(weapon) || ["unarmed", "blunt", "exoticBlunt", "edged", "exoticEdged"].includes(weapon.proficiency);
/** Derived dice only. Temporary Snake Strike grants and No Quarter trades need their own history. */
export function sneakAttackSources(
  system,
  weapon,
  { targetFlanked = false, braced = false, sideStanceDie = false, trickSneak = null } = {}
) {
  const sources = [],
    add = (source, dice) => {
      if (dice > 0) sources.push({ source, dice });
    };
  const scout = Math.floor(Math.min(20, classFeatureLevels(system)?.scout ?? 0) / 4),
    borrowed = (system.inheritedClassChoices ?? []).some(s => s.name === "Scout: Sneak attack (1 die)");
  add("Scout Sneak Attack", Math.max(scout, borrowed ? 1 : 0));
  if (sideStanceDie === true) add("Side Stance", 1);
  if (trickSneak) {
    // Snake Strike (p.183) adds its die with any weapon; Between the Ribs only with a melee, non-unarmed weapon.
    const snake = trickSneak.source === "Snake Strike";
    if (
      (!snake && trickSneak.source !== "Between the Ribs") ||
      trickSneak.dice !== 1 ||
      (!snake && (unarmed(weapon) || !melee(weapon)))
    )
      throw new Refusal(loc`Review the trick sneak attack die.`);
    add(trickSneak.source, trickSneak.dice);
  }
  for (const name of ["Ambush Basics", "Ambush Supremacy"]) if (has(system, name)) add(name, 1);
  if (unarmed(weapon))
    for (const name of ["Dirty Fighting Supremacy", "Vital Points Supremacy"]) if (has(system, name)) add(name, 1);
  if (targetFlanked === true)
    for (const name of ["Wolfpack Mastery", "Wolfpack Supremacy"]) if (has(system, name)) add(name, 1);
  const sniper = classFeatureLevels(system)?.sniper ?? 0;
  if (sniper >= 4 && sniperWeapon(weapon) && braced === true) add("Sniper Ranged Sneak Attack", sniper >= 8 ? 3 : 1);
  return sources;
}
export function hasSneakAttackSource(system, weapon) {
  return sneakAttackSources(system, weapon, { targetFlanked: true, braced: true }).length > 0;
}
/** pp.80,193–196,339. Context is confirmed for this successful Standard Attack. */
export function sneakAttackDamagePlan(
  system,
  weapon,
  {
    includeSneakAttack = false,
    successfulStandardAttack = false,
    targetCharacter = false,
    targetFlanked = false,
    targetHelpless = false,
    targetVulnerable = false,
    targetVitalsConfirmed = false,
    damageConversion = "none",
    damageType = "lethal",
    distanceFeet = null,
    braced = false,
    targetSystem = null,
    targetSneakAttackImmune = false,
    sideStanceDie = false,
    trickSneak = null,
    whirlingFlankingProof = null,
    noQuarterDice = 0
  } = {}
) {
  if (
    typeof includeSneakAttack !== "boolean" ||
    typeof targetSneakAttackImmune !== "boolean" ||
    typeof sideStanceDie !== "boolean"
  )
    throw new Refusal(loc`Confirm whether sneak attack damage and target immunity apply.`);
  if (!includeSneakAttack) return { active: false, dice: 0 };
  if (whirlingFlankingProof?.prevented) targetFlanked = false;
  if (targetSneakAttackImmune || knownSneakAttackImmunity(targetSystem ?? {}).immune)
    throw new Refusal(loc`The target is immune to sneak attack damage.`);
  if (successfulStandardAttack !== true)
    throw new Refusal(loc`Sneak attack damage requires a successful Standard Attack.`);
  if (targetCharacter !== true) throw new Refusal(loc`Sneak attack damage affects characters, not objects.`);
  if (![targetFlanked, targetHelpless, targetVulnerable].some(v => v === true))
    throw new Refusal(loc`Confirm this target is flanked, helpless or vulnerable.`);
  if (targetVitalsConfirmed !== true)
    throw new Refusal(
      loc`Confirm the target is not immune to critical hits, is not hidden to you and has reachable vitals.`
    );
  if (
    !["none", "lethalToSubdual", "subdualToLethal"].includes(damageConversion) ||
    !["lethal", "subdual"].includes(damageType)
  )
    throw new Refusal(loc`Review the damage type and conversion.`);
  if (
    damageConversion !== "none" &&
    !(damageConversion === "lethalToSubdual" && has(system, "Bludgeon") && damageType === "subdual")
  )
    throw new Refusal(
      loc`Converted damage cannot include sneak attack damage, except lethal to subdual with Bludgeon.`
    );
  const sources = sneakAttackSources(system, weapon, { targetFlanked, braced, sideStanceDie, trickSneak }),
    earned = sources.reduce((n, s) => n + s.dice, 0);
  if (!earned) throw new Refusal(loc`This weapon and declared circumstances have no earned sneak attack dice.`);
  // No Quarter (p.195): the dice given up before the attack are not rolled.
  const given = Number.isSafeInteger(noQuarterDice) && noQuarterDice > 0 ? noQuarterDice : 0,
    dice = Math.max(0, earned - given);
  if (!dice) return { active: false, dice: 0, noQuarterDice: given };
  let rangeLimit = null,
    extendedRange = false;
  if (!melee(weapon)) {
    const distance = typeof distanceFeet === "number" ? distanceFeet : Number(distanceFeet),
      increment = Number(weapon.range),
      sniper = classFeatureLevels(system)?.sniper ?? 0;
    if (
      !["number", "string"].includes(typeof distanceFeet) ||
      distanceFeet === "" ||
      !Number.isFinite(distance) ||
      distance < 0
    )
      throw new Refusal(loc`Enter the target distance for ranged sneak attack damage.`);
    rangeLimit = system.cqbRange ?? 30;
    if (targetFlanked === true && distance > rangeLimit)
      throw new Refusal(
        loc`A ranged flanking opponent must be within CQB; Sniper range does not extend flanking positions (p.341).`
      );
    if (sniper >= 4 && sniperWeapon(weapon) && Number.isFinite(increment) && increment > 0) {
      rangeLimit = Math.max(rangeLimit, sniper * increment);
      extendedRange = distance > (system.cqbRange ?? 30);
    }
    if (distance > rangeLimit) throw new Refusal(loc`This target is beyond your sneak attack range.`);
  }
  const bonusPerDie =
      (has(system, "Deadly Precision") ? 1 : 0) + (damageType === "subdual" && has(system, "Whack") ? 1 : 0),
    bonus = dice * bonusPerDie;
  return {
    active: true,
    ...(whirlingFlankingProof ? { whirling: whirlingFlankingProof } : {}),
    dice,
    sources,
    bonusPerDie,
    bonus,
    formula: `${dice}d6${bonus ? ` + ${bonus}` : ""}`,
    stress: 1,
    damageType,
    damageConversion,
    rangeLimit,
    extendedRange,
    braced: braced === true,
    targetFlanked: targetFlanked === true,
    targetHelpless: targetHelpless === true,
    targetVulnerable: targetVulnerable === true,
    targetCharacter: true,
    targetVitalsConfirmed: true,
    successfulStandardAttack: true,
    notes: loc`Sneak attack: +${dice}d6${bonus ? ` + ${bonus}` : ""} ${damageType} damage and 1 stress damage to the target; dice boost only base damage. ${extendedRange ? loc`Sniper extended sneak attack range applies. ` : ""}The target's immunities are checked (pp.80,193–196,339).`
  };
}

/** Ability prerequisites count an achievable combination, not mutually exclusive weapon contexts together. */
export function sneakAttackCapacity(system, featNames = system.activeFeatNames ?? []) {
  const feats = new Set();
  for (const n of featNames) feats.add(normFeat(n));
  const levels = classFeatureLevels(system);
  const scout = Math.floor(Math.min(20, levels?.scout ?? 0) / 4);
  const borrowed = (system.inheritedClassChoices ?? []).some(s => s.name === "Scout: Sneak attack (1 die)");
  let shared = Math.max(scout, borrowed ? 1 : 0);
  if (feats.has("ambushbasics")) shared++;
  if (feats.has("ambushsupremacy")) shared++;
  if (feats.has("wolfpackmastery")) shared++;
  if (feats.has("wolfpacksupremacy")) shared++;
  let unarmedExtra = 0;
  if (feats.has("dirtyfightingsupremacy")) unarmedExtra++;
  if (feats.has("vitalpointssupremacy")) unarmedExtra++;
  const sniper = levels?.sniper ?? 0;
  const rangedExtra = sniper >= 4 ? (sniper >= 8 ? 3 : 1) : 0;
  return shared + Math.max(unarmedExtra, rangedExtra) + (feats.has("snakestrike") ? 1 : 0);
}

/** Known target protections supplement the GC's other immunity/vitals confirmations. */
export function knownSneakAttackImmunity(system = {}) {
  const sources = [];
  if (system.armorFeatRules?.sneakAttackImmune === true) sources.push("Armor Supremacy");
  if (
    system.npcProfile?.enabled &&
    Array.isArray(system.npcProfile.qualities) &&
    system.npcProfile.qualities.some(q => q.id === "construct")
  )
    sources.push("Construct");
  return { immune: sources.length > 0, sources };
}

// Recorded on the posted check as the roll was given them.
rollPipeline.register({ id: "sneakAttackRecord", order: 9765, record: ["sneakAttackTarget"] });
