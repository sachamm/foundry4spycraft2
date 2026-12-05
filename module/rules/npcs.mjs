import { TABLES } from "./tables.mjs";
import { stepLookup } from "./formula.mjs";
import { NPC_RULES } from "./npc-tables.mjs";
import { countNoun, loc } from "../i18n.mjs";
import { organizationNpcCaps } from "./npc-organization.mjs";
import { campaignGearCaliber } from "./campaign-rules.mjs";
export { NPC_RULES };
export const NPC_STATS = {
  initiative: "Initiative",
  attack: "Attack",
  defense: "Defense",
  resilience: "Resilience",
  health: "Damage save / vitality & wounds",
  competence: "Competence",
  wealth: "Wealth"
};
export const NPC_CATEGORIES = ["weapons", "gear", "vehicles"];
const ROMAN_CALIBER = ["I", "II", "III", "IV", "V"];
export function defaultNpcProfile() {
  return {
    enabled: false,
    tier: 3,
    group: false,
    grades: Object.fromEntries(Object.keys(NPC_STATS).map(k => [k, 1])),
    skills: [],
    equipment: { weapons: [1], gear: [1], vehicles: [1] },
    extraAmmoPairs: 0,
    qualities: []
  };
}
const integer = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
export function npcTableValue(stat, grade, level, rules = NPC_RULES) {
  if (!integer(grade, 1, 10) || !integer(level, 1, 20) || !rules.tables[stat]) return null;
  return rules.tables[stat][grade - 1][level - 1];
}
export function npcSkillBonus(profile, key, level, rules = NPC_RULES) {
  const competence =
    profile.type === "animal" ? 0 : (npcTableValue("competence", profile.grades.competence, level, rules) ?? 0);
  const selected = profile.skills.find(s => s.key === key);
  const listed = selected ? npcTableValue("skill", selected.grade, level, rules) : null;
  const bonus = Math.max(competence, listed ?? 0);
  return { competence, listed, bonus, ranks: bonus, classSkill: !!selected, cap: stepLookup(TABLES.skillCap, bonus) };
}
/** Cost of ONE selected quality entry; units mean the unit named in its cost label. */
export function npcQualityCost(entry, catalog = NPC_RULES.qualities) {
  const rule = catalog.find(q => q.id === entry.id);
  if (!rule) return null;
  const units = entry.units ?? 1;
  if (!integer(units, 1, 100)) return null;
  if (rule.mode === "caliber") return integer(entry.caliber, 1, 5) ? rule.cost * entry.caliber * units : null;
  if (rule.mode === "dedicated") return null; // Skilled and attributes are priced in their dedicated controls.
  if (rule.mode === "classLevel") return integer(entry.level, 1, 20) ? entry.level * units : null;
  if (rule.mode === "decision") return integer(entry.modifier, -5, 5) ? entry.modifier : null;
  if (rule.mode === "linked")
    return Number.isFinite(entry.linkedCost) && entry.linkedCost >= 0
      ? Math.max(1, entry.linkedCost - 1) * units
      : null;
  if (rule.mode === "movement") return (entry.limited ? Math.sign(rule.cost) : rule.cost) * units;
  return rule.cost * units;
}
/**
 * What an NPC actually carries for its picks under Big Budget or Shoe-String Budget (pp.405, 408): each pick shifted
 * by the campaign, a pick pushed below I lost, and one pushed past V kept at V with an extra Caliber I item. The XP
 * stays on the Calibers as chosen. Returns { carried: [Calibers], picks: [{ caliber, carried, lost, pastV }] }.
 */
export function npcCarriedPicks(picks = [], effects) {
  const rows = picks.map(chosen => {
    const shifted = campaignGearCaliber(chosen, ...(effects ? [effects] : []));
    return {
      caliber: chosen,
      carried: shifted.lost ? null : shifted.caliber,
      lost: shifted.lost,
      pastV: shifted.pastV
    };
  });
  return {
    carried: rows.flatMap(row => (row.lost ? [] : row.pastV ? [row.carried, 1] : [row.carried])),
    picks: rows
  };
}
/** Equipment is fixed at every TL; vehicle pick belongs to the group for standard NPCs. */
export function npcEquipmentCost(profile, type, rules = NPC_RULES, effects) {
  const rows = [],
    warnings = [],
    carried = {},
    // Tools (p.394): an organization's NPCs carry gear no higher than its Calibers.
    caps = organizationNpcCaps(profile.organization);
  let total = 0;
  for (const category of NPC_CATEGORIES) {
    const picks = profile.equipment?.[category];
    if (!Array.isArray(picks) || picks.some(c => !integer(c, 1, 5))) {
      warnings.push(loc`${category}: every pick needs a Caliber from I to V.`);
      continue;
    }
    if (type === "animal" && picks.length)
      warnings.push(loc`Animals gain equipment through Augmented, not ordinary picks.`);
    if (caps && picks.some(c => c > caps[category]))
      warnings.push(
        loc`${category}: ${caps.name}'s Tools reach Caliber ${ROMAN_CALIBER[caps[category] - 1]}, so no pick may be higher (p.394).`
      );
    const starting = rules.equipment.starting[type][category];
    const removed = Math.max(0, starting - picks.length);
    const added = Math.max(0, picks.length - starting);
    const upgrades = picks.reduce((sum, c) => sum + c - 1, 0);
    const xp =
      removed * rules.equipment.removedStartingPickXP +
      added * rules.equipment.additionalPickXP +
      upgrades * rules.equipment.caliberRaiseXP;
    rows.push({ label: category, xp });
    total += xp;
    carried[category] = npcCarriedPicks(picks, effects);
  }
  if (!integer(profile.extraAmmoPairs ?? 0, 0, 100))
    warnings.push(loc`Additional ammunition must be entered in pairs of stockpiles.`);
  else {
    total += profile.extraAmmoPairs ?? 0;
    rows.push({ label: loc`Additional ammunition`, xp: profile.extraAmmoPairs ?? 0 });
  }
  return { total, rows, warnings, caps, carried };
}
export function computeNpcProfile(profile, type = "standard", threatLevel = 1, abilities = {}, rules = NPC_RULES) {
  // Legacy villain selection maps to special; villain roles are qualities in new profiles.
  type = type === "villain" ? "special" : type;
  const warnings = [],
    manual = [],
    breakdown = [];
  if (!["standard", "special", "animal"].includes(type))
    return { warnings: [loc`Unknown NPC type.`], complete: false, xp: null };
  if (!integer(threatLevel, 1, 20)) warnings.push(loc`Threat Level must be from 1 to 20.`);
  if (!integer(profile.tier, 1, 5)) warnings.push(loc`NPC Tier must be from I to V.`);
  const effectiveLevel = clamp((Number(threatLevel) || 1) + ((Number(profile.tier) || 3) - 3) * 2, 1, 20);
  if (profile.tier !== 3)
    manual.push(loc`Tier III is the mission-design default; use other Tiers only when a rule specifies them (p.452).`);
  const grades = profile.grades ?? {};
  for (const key of Object.keys(NPC_STATS)) {
    if (type === "animal" && ["competence", "wealth"].includes(key)) continue;
    if (key === "wealth" && grades[key] === 0) continue;
    if (!integer(grades[key], 1, 10)) warnings.push(loc`${NPC_STATS[key]} needs a grade from I to X.`);
  }
  const baseXP = Object.entries(grades)
    .filter(([key]) => Object.hasOwn(NPC_STATS, key) && !(type === "animal" && ["competence", "wealth"].includes(key)))
    .reduce((n, [, g]) => n + (Number(g) || 0), 0);
  breakdown.push({ label: loc`Statistic grades (including Wealth)`, xp: baseXP });
  const equipment = npcEquipmentCost(profile, type, rules);
  warnings.push(...equipment.warnings);
  const skills = profile.skills ?? [];
  if (type !== "animal" && skills.length > (type === "special" ? 5 : 3))
    warnings.push(loc`Skilled permits at most ${type === "special" ? 5 : 3} listed skills for this NPC type.`);
  const seen = new Set();
  const animalSkills = [
    "acrobatics",
    "athletics",
    "blend",
    "intimidate",
    "notice",
    "search",
    "resolve",
    "senseMotive",
    "sneak",
    "survival",
    "tactics"
  ];
  for (const s of skills) {
    if (!s.key || seen.has(s.key)) warnings.push(loc`Listed skills must be distinct and named.`);
    if (type === "animal" && !animalSkills.includes(s.key))
      warnings.push(loc`${s.key}: not an allowed animal skill (p.445).`);
    seen.add(s.key);
    if (!integer(s.grade, 1, 10)) warnings.push(loc`${s.key}: invalid skill grade.`);
  }
  let qualityXP = skills.reduce((n, s) => n + (Number(s.grade) || 0), 0);
  breakdown.push({ label: loc`Skilled qualities`, xp: qualityXP });
  // Attribute differences are quality purchases; do not also add a quality row.
  for (const [key, value] of Object.entries(abilities)) {
    const score = Number(value?.value ?? value),
      base = type === "animal" && key === "int" ? 2 : 10;
    if (!integer(score, 2, type === "animal" && key === "int" ? 6 : 30))
      warnings.push(loc`${key.toUpperCase()}: attribute outside NPC quality limits.`);
    const delta = score - base;
    qualityXP += delta;
    if (delta) breakdown.push({ label: loc`${key.toUpperCase()} attribute quality`, xp: delta });
  }
  const selections = profile.qualities ?? [],
    counts = new Map();
  const ids = new Set(selections.map(q => q.id));
  for (const entry of selections) {
    const q = rules.qualities.find(q => q.id === entry.id),
      cost = npcQualityCost(entry, rules.qualities);
    if (!q || cost === null) {
      warnings.push(loc`Unresolved quality cost: ${entry.id}.`);
      continue;
    }
    if (!q.types.includes(type)) warnings.push(loc`${q.name} is not available to ${type} NPCs.`);
    if (q.requires && !ids.has(q.requires)) warnings.push(loc`${q.name} requires ${q.requires}.`);
    if (q.groupOnly && !profile.group) warnings.push(loc`${q.name} requires an NPC group.`);
    const count = (counts.get(q.id) ?? 0) + (entry.units ?? 1);
    counts.set(q.id, count);
    let max = q.max ?? (q.repeatable ? Infinity : 1);
    if (q.id === "feat") max = ids.has("mastermind") ? 15 : ids.has("henchman") || ids.has("foil") ? 10 : 5;
    if (q.id === "class-ability") max = type === "special" ? 10 : 5;
    if (count > max)
      warnings.push(loc`${q.name}: maximum ${max} ${countNoun(max, loc`application`, loc`applications`)}.`);
    if (q.id === "flight" && (entry.units ?? 1) > 5) warnings.push(loc`Flight is limited to 100 ft.`);
    if (q.mode === "linked")
      manual.push(
        loc`Removable Quality replaces the linked quality cost. Record its effect here; do not charge it a second time.`
      );
    if (q.id === "class-ability")
      manual.push(loc`Class Ability: GC must check ability eligibility and its lowest granting class level (p.446).`);
    if (q.id === "feat") manual.push(loc`Feat: GC must check feat prerequisites that require other feats (p.447).`);
    manual.push(loc`${q.name}: apply its play effects from p.${q.page}${entry.details ? ` (${entry.details})` : ""}.`);
    qualityXP += cost;
    breakdown.push({ label: q.name, xp: cost });
  }
  if (["minion", "henchman", "mastermind"].filter(id => ids.has(id)).length > 1)
    warnings.push(loc`Minion, henchman and mastermind are mutually exclusive.`);
  const floor = Math.ceil(baseXP * rules.qualityFloorFraction);
  const afterQualities = Math.max(floor, baseXP + qualityXP);
  breakdown.push({ label: loc`Quality floor adjustment`, xp: afterQualities - baseXP - qualityXP });
  breakdown.push(...equipment.rows);
  const reward = Math.max(0, afterQualities + equipment.total);
  const multiplier = type === "special" ? rules.specialMultiplier : 1;
  const stats = Object.fromEntries(
    ["initiative", "attack", "defense", "resilience"].map(key => [
      key,
      npcTableValue(key, grades[key], effectiveLevel, rules)
    ])
  );
  const health = npcTableValue(type === "special" ? "health" : "damageSave", grades.health, effectiveLevel, rules);
  if (
    type === "special" &&
    ((grades.health === 1 && effectiveLevel === 12) || (grades.health === 5 && effectiveLevel === 9))
  )
    manual.push(
      loc`This health cell is corrected from the printed Table 7.11, which shows I/TL12 as 26/14 and V/TL9 as 45/10; the corrected values follow the table's pattern (36/14 and 45/19).`
    );
  if (type === "animal")
    manual.push(
      loc`Animal permitted actions, trained commands and skill-check restrictions require GC adjudication (p.445).`
    );
  const attributes = {
    str: 10,
    dex: 10,
    con: 10,
    int: type === "animal" ? 2 : 10,
    wis: 10,
    cha: 10,
    ...Object.fromEntries(Object.entries(abilities).map(([k, v]) => [k, Number(v?.value ?? v)]))
  };
  const skillTotals = skills.map(s => ({ ...s, ...npcSkillBonus({ ...profile, type }, s.key, effectiveLevel, rules) }));
  const complete = warnings.length === 0;
  return {
    type,
    effectiveLevel,
    baseXP,
    qualityXP,
    qualityFloor: floor,
    equipmentXP: equipment.total,
    organizationCaps: equipment.caps,
    carriedEquipment: equipment.carried,
    breakdown,
    complete,
    xp: complete ? reward : null,
    missionXP: complete ? reward * multiplier : null,
    multiplier,
    stats,
    health,
    attributes,
    competence: type === "animal" ? 0 : npcTableValue("competence", grades.competence, effectiveLevel, rules),
    skills: skillTotals,
    warnings,
    manual: [...new Set(manual)],
    ammoPerWeapon: rules.equipment.ammo[type]
  };
}
