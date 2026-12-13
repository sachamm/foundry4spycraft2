/**
 * Tooltip rows for the bonuses on a sheet's roll buttons: each part of the bonus on its own line, then the total,
 * which is the figure on the button (style guide 4.7 and 6.2). The `sc2tip` helper prints the rows.
 */
import { loc } from "../i18n.mjs";
import { readSetting } from "../settings.mjs";
import { pageReference, skillPages } from "../rules/references.mjs";
import { signed } from "../handlebars-helpers.mjs";
import {
  abilityBreakdown,
  attackBreakdown,
  baseAttackBreakdown,
  breakdownRows,
  cqbRangeBreakdown,
  flatFootedDefenseBreakdown,
  gearCheckBreakdown,
  gearPickBreakdown,
  initiativeBreakdown,
  knowledgeBreakdown,
  requestBreakdown,
  saveBreakdown,
  skillBreakdown,
  speedBreakdown,
  thresholdBreakdown,
  wealthBreakdown,
  weaponAttackBreakdown
} from "../rules/bonus-breakdown.mjs";

/** Parts and the total they reach, as tooltip rows. A bonus with no parts at all still states its total. */
export const bonusTip = (rows, total) => [
  ...rows.map(row => [row.label, row.value]),
  [loc`Total`, Number(total) || 0, "total"]
];

/**
 * An attribute button: the attribute's full name (the button may show only its abbreviation), what the score is
 * made of, then the modifier that score gives.
 */
export function abilityTip(system, key, name) {
  const { base, score, value, mod } = abilityBreakdown(system, key);
  return [
    ...(name ? [[name]] : []),
    ...(base === null ? [] : [[loc`Base`, base, "plain"]]),
    ...score.map(row => [row.label, row.value]),
    [loc`Score ${value}: modifier ${signed(mod)}`, null, "total"]
  ];
}

/**
 * The last line of a roll button's tooltip: what Shift does on it, as the player's "Roll without the dialog" setting
 * has it (module/apps/remembered-choices.mjs).
 */
export function shiftLine(kind = "roll", swapped = readSetting("skipRollDialogs", false) === true) {
  if (swapped) return [loc`Shift-click opens the dialog`, null, "plain"];
  return kind === "attack"
    ? [loc`Shift-click: attack at once, with one token targeted`, null, "plain"]
    : [loc`Shift-click: roll at once with your last choices`, null, "plain"];
}

/** A weapon's Attack button: the parts the attack plan lists (module/rules/gear.mjs, weaponAttack). */
export const weaponAttackTip = attack =>
  Number.isFinite(attack?.total)
    ? [...bonusTip(weaponAttackBreakdown(attack), attack.total), shiftLine("attack")]
    : null;

/** A skill button that shows several totals (one per attribute): each total with its parts, one after another. */
export function skillTip(system, key, abilities) {
  const skill = system.skillTotals?.[key];
  const several = abilities.length > 1;
  const rows = abilities.flatMap(ability => {
    const total = skill?.totals?.find(row => row.ability === ability)?.total;
    const rows = bonusTip(skillBreakdown(system, key, ability), total);
    if (several) rows.at(-1)[0] = loc`Total with ${ability.toUpperCase()}`;
    return rows;
  });
  const reference = pageReference(skillPages(key));
  return [...rows, ...(reference ? [[reference, null, "plain"]] : [])];
}

/** An NPC's skill button: its graded bonus, and the reminder that the roll adds the attribute. */
export function npcSkillTip(resolved) {
  const bonus = Number(resolved?.bonus) || 0;
  const listed = Number.isFinite(resolved?.listed) && resolved.listed >= (resolved?.competence ?? 0);
  return [
    [loc`Roll this skill now (Skill check opens the full dialog)`],
    ...bonusTip(
      breakdownRows(
        [{ label: listed ? loc`Skill grade` : loc`Competence`, value: resolved?.normalBonus ?? bonus, keep: true }],
        bonus,
        loc`Baffled/Incompetent`
      ),
      bonus
    ),
    [loc`The roll adds the attribute modifier.`]
  ];
}

/** The Speed tile on an agent's rail: base, modifiers, penalties, movement conditions, and the displayed Speed. */
export function speedTip(system) {
  const { base, parts, movement, total } = speedBreakdown(system);
  const rows = [[loc`Base`, base, "plain"], ...parts.map(row => [row.label, row.value])];
  if (movement?.kind === "immobile") {
    if (movement.delta) rows.push([movement.label, movement.delta]);
    else rows.push([movement.label, null, "plain"]);
    rows.push([loc`Total`, 0, "plain total"]);
  } else if (movement?.kind === "review") {
    rows.push([movement.label, null, "plain"]);
    rows.push([loc`Total`, "?", "plain total"]);
  } else if (movement?.kind === "halved") {
    if (movement.delta) rows.push([movement.label, movement.delta]);
    else rows.push([movement.label, null, "plain"]);
    rows.push([loc`Total`, total, "plain total"]);
  } else {
    rows.push([loc`Total`, total, "plain total"]);
  }
  return rows;
}

/** Flat-footed Defense breakdown on the agent rail. */
export function flatFootedDefenseTip(system, flatFootedTotal) {
  const { base, parts, note, total } = flatFootedDefenseBreakdown(system, flatFootedTotal);
  return [
    [loc`Flat-footed Defense`],
    [loc`Defense`, base, "plain"],
    ...parts.map(row => [row.label, row.value]),
    ...(note ? [[note, null, "plain"]] : []),
    [loc`Total`, total, "plain total"]
  ];
}

/** CQB range breakdown on the agent reference card. */
export function cqbRangeTip(system) {
  const { base, baseLabel, parts, total } = cqbRangeBreakdown(system);
  return [
    [baseLabel, `${base} ft.`, "plain"],
    ...parts.map(row => [row.label, row.value]),
    [loc`Total`, `${total} ft.`, "plain total"]
  ];
}

/** Stress or Subdual damage threshold breakdown (meaning first, then itemized sum). */
export function thresholdTip(system, kind) {
  const { base, baseLabel, parts, total } = thresholdBreakdown(system, kind);
  const meaning =
    kind === "stress"
      ? loc`Stress above this total calls for a Will save.`
      : loc`Subdual damage above this total calls for a Fortitude save.`;
  return [
    [meaning],
    [baseLabel, base, "plain"],
    ...parts.map(row => [row.label, row.value]),
    [loc`Total`, total, "plain total"]
  ];
}

/** Carrying capacity thresholds derived from Strength and Size. */
export function carryTip(system) {
  const str = Number(system.abilities?.str?.value) || 0;
  const carry = system.carry ?? {};
  const size = system.size && system.size !== "Medium" ? system.size : "";
  return [
    [loc`STR`, str, "plain"],
    ...(size ? [[loc`Size`, size, "plain"]] : []),
    [loc`Light / Medium`, `${carry.light ?? 0} / ${carry.medium ?? 0} lbs`, "plain"],
    [loc`Heavy / Extreme`, `${carry.heavy ?? 0} / ${carry.extreme ?? 0} lbs`, "plain"]
  ];
}

/** Carried weight and active encumbrance load penalties. */
export function encumbranceTip(system) {
  const enc = system.encumbrance ?? {};
  const carry = system.carry ?? {};
  const rows = [
    [loc`Carried weight`, `${enc.weight ?? 0} lbs`, "plain"],
    [loc`Light / Medium`, `${carry.light ?? 0} / ${carry.medium ?? 0} lbs`, "plain"],
    [loc`Heavy / Extreme`, `${carry.heavy ?? 0} / ${carry.extreme ?? 0} lbs`, "plain"]
  ];
  if (enc.defense) rows.push([loc`Defense`, enc.defense]);
  if (enc.check) rows.push([loc`Check penalty`, enc.check]);
  if (enc.speed) rows.push([loc`Speed`, enc.speed]);
  if (enc.immobile) rows.push([loc`Overloaded: immobile`, null, "plain"]);
  rows.push([loc`Load`, enc.load ?? loc`Light`, "plain total"]);
  return rows;
}

/** Mission gear pick slot breakdown. */
export function gearPickTip(system, key, label, pick) {
  const { base, baseLabel, parts, available, spent, remaining } = gearPickBreakdown(system, key, pick);
  return [
    [label],
    [baseLabel, base, "plain"],
    ...parts.map(row => [row.label, row.value]),
    [loc`Available`, available, "plain total"],
    [loc`Spent ${spent} · Remaining ${remaining}`, null, "plain"]
  ];
}

/** Wealth point pool breakdown. */
export function wealthTip(system) {
  const { base, parts, total, allocated, remaining } = wealthBreakdown(system);
  return [
    [loc`Base`, base, "plain"],
    ...parts.map(row => [row.label, row.value]),
    [loc`Total`, total, "plain total"],
    [loc`Allocated ${allocated} · Remaining ${remaining}`, null, "plain"]
  ];
}

/** Skill points breakdown for the selected level on the Skills tab. */
export function skillPointsTip(info, classBasePoints = 0) {
  if (!info) return [];
  const level = Number(info.level) || 1;
  const intMod = Number(info.intelligenceModifier) || 0;
  const grant = Number(info.classGrantPoints) || 0;
  const available = Number(info.available) || 0;
  const spent = Number(info.spent) || 0;
  const remaining = Number.isFinite(Number(info.remaining)) ? Number(info.remaining) : available - spent;
  const perLevel = Math.max(1, classBasePoints + intMod);
  const minimumAdjustment = perLevel - (classBasePoints + intMod);
  const baseTotal = level === 1 ? perLevel * 4 : perLevel;
  const other = available - baseTotal - grant;
  const rows = [
    [info.className || loc`Class`, classBasePoints, "plain"],
    ["INT", intMod]
  ];
  if (minimumAdjustment) rows.push([loc`Minimum 1 per level`, minimumAdjustment]);
  if (level === 1) rows.push([loc`Level 1 multiplier`, "×4", "plain"]);
  if (grant) rows.push([info.classGrantName || loc`Class feature`, grant]);
  if (other) rows.push([loc`Other modifiers`, other]);
  rows.push([loc`Available`, available, "plain total"]);
  rows.push([loc`Spent ${spent} · Remaining ${remaining}`, null, "plain"]);
  return rows;
}

/** Maximum skill ranks breakdown for the selected level. */
export function maxRanksTip(info) {
  if (!info) return [];
  const level = Number(info.level) || 0;
  const maxRanks = Number(info.maxRanks) || 0;
  const other = maxRanks - level - 3;
  const rows = [
    [loc`Career Level`, level, "plain"],
    [loc`Base`, 3]
  ];
  if (other) rows.push([loc`Other modifiers`, other]);
  rows.push([loc`Max ranks`, maxRanks, "plain total"]);
  return rows;
}

/** Every fixed roll bonus on an agent's sheet, keyed as the templates read them. */
export function agentBonusTips(system) {
  return {
    initiative: bonusTip(initiativeBreakdown(system), system.initiative?.total),
    speed: speedTip(system),
    knowledge: bonusTip(knowledgeBreakdown(system), system.knowledge),
    request: bonusTip(requestBreakdown(system), system.requestCheck),
    gearCheck: bonusTip(gearCheckBreakdown(system), system.gearCheck),
    bab: bonusTip(baseAttackBreakdown(system), system.bab),
    attackUnarmed: bonusTip(attackBreakdown(system, "unarmed"), system.attack?.unarmed),
    attackMelee: bonusTip(attackBreakdown(system, "melee"), system.attack?.melee),
    attackRanged: bonusTip(attackBreakdown(system, "ranged"), system.attack?.ranged),
    cqbRange: cqbRangeTip(system),
    stressThreshold: thresholdTip(system, "stress"),
    subdualThreshold: thresholdTip(system, "subdual"),
    carry: carryTip(system),
    encumbrance: encumbranceTip(system),
    wealth: wealthTip(system)
  };
}

export const saveTip = (system, key, ability) =>
  bonusTip(saveBreakdown(system, key, ability), system.saves?.[key]?.total);
