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

/**
 * Targets the engine reads but sets for itself: it turns an origin's `naturalDR` and `skills.<skill>.cap` into
 * `qualityNaturalDR` and `skills.<skill>.originCap`, and a few feats into `errorReductionZero`. Data may use them, but
 * the item sheet does not offer them.
 */
export const ENGINE_SET_TARGETS = ["qualityNaturalDR"];
export const ENGINE_SET_SKILL_KINDS = ["originCap", "errorReductionZero"];

/** The second part of a two-part target, by its first part: [what the part names, the names the engine reads]. */
function targetGroups({ focusSkills, attributes, proficiencies, featTrees }) {
  const saves = ["fort", "ref", "will"];
  return new Map([
    ["abilities", ["attribute", [...attributes]]],
    ["saves", ["save", saves]],
    ["baseSave", ["save", saves]],
    ["actionDice", ["action dice bonus", ["count", "bonus"]]],
    ["featSlots", ["feat tree", [...featTrees, "any"]]],
    ["prof", ["weapon proficiency", [...proficiencies, "generic"]]],
    ["forte", ["weapon proficiency", [...proficiencies]]],
    ["focus", ["focus skill", [...focusSkills, "generic"]]],
    ["focusForte", ["focus skill", [...focusSkills]]],
    ["gear", ["gear pick category", GEAR_PICK_KEYS]]
  ]);
}

/**
 * @param {object} lists  the keys a target may name: `skills`, `focusSkills`, `attributes`, `proficiencies`
 *                        and `featTrees`, each an iterable of strings
 * @returns {string[]}  every target the engine reads
 */
export function bonusTargetNames(lists) {
  const names = [...PLAIN_BONUS_TARGETS];
  for (const skill of lists.skills) for (const kind of SKILL_BONUS_KINDS) names.push(`skills.${skill}.${kind}`);
  for (const [group, [, keys]] of targetGroups(lists)) for (const key of keys) names.push(`${group}.${key}`);
  return names;
}

/**
 * @param {object} lists  as for `bonusTargetNames`
 * @returns {(target: unknown) => string | null}  what is wrong with a target, or null when the engine reads it
 */
export function bonusTargetChecker(lists) {
  const skillKeys = new Set(lists.skills),
    plain = new Set(PLAIN_BONUS_TARGETS),
    kinds = new Set(SKILL_BONUS_KINDS),
    groups = new Map([...targetGroups(lists)].map(([group, [what, keys]]) => [group, [what, new Set(keys)]]));
  return target => {
    if (typeof target !== "string" || !target) return "no target";
    const parts = target.split("."),
      [group, key] = parts;
    if (parts.length === 1) return plain.has(target) ? null : `no statistic is named ${target}`;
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
