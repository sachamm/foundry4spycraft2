/**
 * The bonus targets the rules engine reads. A bonus with any other target is added to a total nothing looks at,
 * so the class, feat or origin that carries it loses that benefit without a warning.
 *
 * This is not `SPYCRAFT.bonusTargets`. That table holds the labels the item sheet shows, and the engine reads
 * targets it has no label for. tools/test-bonus-targets.mjs compares the lists below with the engine's source.
 */

/** Targets that are one word: totals the engine reads by that exact name. */
export const PLAIN_BONUS_TARGETS = [
  "appearance",
  "armorCheck",
  "baseDefense",
  "classSkillPicks",
  "contacts",
  "defense",
  "defenseArmor",
  "defensePartialArmor",
  "discountedSkillRanks",
  "initiative",
  "interests",
  "knowledge",
  "largeSize",
  "lifestyle",
  "naturalDR",
  "possessions",
  "qualityNaturalDR",
  "skillPoints",
  "speed",
  "spendingCash",
  "stressThreshold",
  "subdualThreshold",
  "subplots",
  "unarmedAttack",
  "unarmedBaseThreat",
  "unarmedDamage",
  "unarmedDie",
  "unarmedExtraDice",
  "untrainedSkillCap",
  "vitality",
  "wealth",
  "wounds"
];

/** The last part of `skills.<skill>.<kind>`. */
export const SKILL_BONUS_KINDS = [
  "misc",
  "threat",
  "baseThreat",
  "cap",
  "originCap",
  "classSkill",
  "errorReduction",
  "errorReductionZero",
  "errorFloor",
  "maxRanks"
];

/** The mission-gear pick categories that take a `gear.<category>` bonus. */
export const GEAR_PICK_KEYS = ["R", "T", "V", "S", "G", "W", "E"];

/** Targets the item sheet's label list offers although nothing reads them. */
export const UNREAD_CATALOGUE_TARGETS = ["stressDamage"];

/**
 * @param {object} lists  the keys a target may name: `skills`, `focusSkills`, `attributes`, `proficiencies`
 *                        and `featTrees`, each an iterable of strings
 * @returns {(target: unknown) => string | null}  what is wrong with a target, or null when the engine reads it
 */
export function bonusTargetChecker({ skills, focusSkills, attributes, proficiencies, featTrees }) {
  const skillKeys = new Set(skills),
    plain = new Set(PLAIN_BONUS_TARGETS),
    kinds = new Set(SKILL_BONUS_KINDS),
    unread = new Set(UNREAD_CATALOGUE_TARGETS);
  const saves = ["fort", "ref", "will"];
  // The second part of a two-part target, by its first part: [what the part names, the names the engine reads].
  const groups = new Map([
    ["abilities", ["attribute", new Set(attributes)]],
    ["saves", ["save", new Set(saves)]],
    ["baseSave", ["save", new Set(saves)]],
    ["actionDice", ["action dice bonus", new Set(["count", "bonus"])]],
    ["featSlots", ["feat tree", new Set([...featTrees, "any"])]],
    ["prof", ["weapon proficiency", new Set([...proficiencies, "generic"])]],
    ["forte", ["weapon proficiency", new Set(proficiencies)]],
    ["focus", ["focus skill", new Set([...focusSkills, "generic"])]],
    ["focusForte", ["focus skill", new Set(focusSkills)]],
    ["gear", ["gear pick category", new Set(GEAR_PICK_KEYS)]]
  ]);
  return target => {
    if (typeof target !== "string" || !target) return "no target";
    const parts = target.split("."),
      [group, key] = parts;
    if (parts.length === 1) {
      if (plain.has(target)) return null;
      return unread.has(target) ? "nothing reads it" : `no statistic is named ${target}`;
    }
    if (group === "skills") {
      if (parts.length !== 3) return "a skill target is skills.<skill>.<kind>";
      if (!skillKeys.has(key)) return `no skill ${key}`;
      return kinds.has(parts[2]) ? null : `no skill bonus is named ${parts[2]}`;
    }
    const known = groups.get(group);
    if (!known) return `no target starts with ${group}`;
    if (parts.length !== 2) return `a ${group} target has two parts`;
    return known[1].has(key) ? null : `no ${known[0]} ${key}`;
  };
}
