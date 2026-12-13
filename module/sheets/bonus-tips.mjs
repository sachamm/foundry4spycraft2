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
  npcDamageSaveBreakdown,
  npcDefenseBreakdown,
  npcInitiativeBreakdown,
  requestBreakdown,
  saveBreakdown,
  skillBreakdown,
  speedBreakdown,
  thresholdBreakdown,
  vehicleDamageSaveBreakdown,
  wealthBreakdown,
  weaponAttackBreakdown
} from "../rules/bonus-breakdown.mjs";

const finite = value => (value != null && value !== "" && Number.isFinite(Number(value)) ? Number(value) : null);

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
  const remaining = finite(info.remaining) ?? available - spent;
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

/** All computed breakdown tooltips for an NPC sheet (play, graded play, and builder). */
export function npcSheetTips(system, damageState = null, { special = false, healthChip = "" } = {}) {
  const graded = system.npcProfile?.enabled === true;
  const def = npcDefenseBreakdown(system);
  const initRows = npcInitiativeBreakdown(system);
  const effectiveTL = finite(system.effectiveThreatLevel) ?? finite(system.threatLevel) ?? 0;
  const baseTL = system.usesMissionThreatLevel ? effectiveTL : (finite(system.threatLevel) ?? effectiveTL);
  const tlLabel = system.usesMissionThreatLevel ? loc`Mission Threat Level` : loc`NPC Threat Level`;
  const tlRows = [
    [tlLabel, baseTL, "plain"],
    ...(effectiveTL !== baseTL ? [[loc`Adjustments`, effectiveTL - baseTL]] : []),
    [loc`Total`, effectiveTL, "plain total"]
  ];
  const buildTL = finite(system.npcBuild?.effectiveLevel);
  const effectiveTLRows =
    graded && buildTL !== null
      ? [
          [tlLabel, baseTL, "plain"],
          ...(effectiveTL !== baseTL ? [[loc`Adjustments`, effectiveTL - baseTL]] : []),
          ...(buildTL !== effectiveTL ? [[loc`Tier adjustment`, buildTL - effectiveTL]] : []),
          [loc`Effective TL`, buildTL, "plain total"]
        ]
      : tlRows;

  const dmgRows = damageState ? bonusTip(npcDamageSaveBreakdown(system, damageState), damageState.bonus) : [];
  const accumulated = Number(damageState?.track?.accumulated) || 0;
  const halfDamage = Math.floor(accumulated / 2);
  const nextDC = finite(damageState?.nextDC) ?? 10 + halfDamage;
  const nextDCOther = nextDC - (10 + halfDamage);
  const nextDCRows = damageState
    ? [
        [loc`Next Damage save DC`],
        [loc`Base`, 10, "plain"],
        [loc`Half of ${accumulated} damage taken`, halfDamage],
        ...(nextDCOther ? [[loc`Other modifiers`, nextDCOther]] : []),
        [loc`Next DC`, nextDC, "plain total"]
      ]
    : [];

  const xpBreakdown = Array.isArray(system.npcBuild?.breakdown) ? system.npcBuild.breakdown : [];
  const xpTotal = finite(system.npcBuild?.xp);
  const xpRows = graded
    ? xpTotal !== null
      ? [
          ...xpBreakdown.map(row => [row.label, row.xp]),
          [loc`Total`, xpTotal, "plain total"],
          ...(finite(system.npcBuild?.missionXP) !== null
            ? [[loc`Mission XP: ${system.npcBuild.missionXP} (×${system.npcBuild.multiplier ?? 1})`, null, "plain"]]
            : [])
        ]
      : [
          ...xpBreakdown.map(row => [row.label, row.xp]),
          [loc`Total`, "—", "plain total"],
          [loc`Incomplete build: resolve warnings to calculate XP.`, null, "plain"]
        ]
    : [];

  const vitMax = Number(system.vitality?.max) || 0;
  const wndMax = Number(system.wounds?.max) || 0;
  const vitFeat = Number(system.featEffects?.vitality) || 0;
  const wndFeat = Number(system.featEffects?.wounds) || 0;
  const vitalityRows = [
    [graded ? loc`Health grade` : loc`Base`, vitMax - vitFeat, "plain"],
    ...(vitFeat ? [[loc`Feats/effects`, vitFeat]] : []),
    [loc`Total`, vitMax, "plain total"]
  ];
  const woundsRows = [
    [graded ? loc`Health grade` : loc`Base`, wndMax - wndFeat, "plain"],
    ...(system.size && system.size !== "Medium" ? [[loc`Size: ${system.size}`, null, "plain"]] : []),
    ...(wndFeat ? [[loc`Feats/effects`, wndFeat]] : []),
    [loc`Total`, wndMax, "plain total"]
  ];
  const healthRows = special
    ? [
        [loc`Vitality`, `${system.vitality?.value ?? 0} / ${vitMax}`, "plain"],
        [loc`Wounds`, `${system.wounds?.value ?? 0} / ${wndMax}`, "plain"]
      ]
    : damageState
      ? [
          [loc`Damage save`, damageState.bonus],
          [loc`Damage taken`, accumulated, "plain"],
          [loc`Next DC`, Number(damageState.nextDC) || 10, "plain"],
          [loc`State`, healthChip || damageState.stateLabel || "", "plain total"]
        ]
      : [];

  return {
    threatLevel: tlRows,
    effectiveThreatLevel: effectiveTLRows,
    bab: [
      [loc`Added to weapon attacks along with Strength or Dexterity.`],
      [graded ? loc`Attack grade` : loc`Base attack bonus`, Number(system.bab) || 0],
      [loc`Total`, Number(system.bab) || 0, "total"]
    ],
    defense: [
      [loc`Base`, def.base, "plain"],
      ...def.parts.map(row => [row.label, row.value]),
      [loc`Total`, def.total, "plain total"]
    ],
    initiative: bonusTip(initRows, system.initiative?.total),
    resilience: graded
      ? [
          [loc`Base bonus for all three saves before attribute modifiers.`],
          [loc`Resilience grade`, Number(system.npcBuild?.stats?.resilience) || 0],
          [loc`Total`, Number(system.npcBuild?.stats?.resilience) || 0, "total"]
        ]
      : [],
    damageSave: dmgRows,
    nextDC: nextDCRows,
    xp: xpRows,
    vitality: vitalityRows,
    wounds: woundsRows,
    health: healthRows
  };
}

/** Computed calculation breakdown tooltips for a Vehicle sheet. */
export function vehicleSheetTips(system, { fuel: derivedFuel } = {}) {
  const defenseRows = system.defenseNow
    ? [
        ...(system.defenseNow.rows ?? []).map((row, idx) => [row.label, row.value, idx === 0 ? "plain" : undefined]),
        [loc`Total`, system.defenseNow.total, "plain total"]
      ]
    : [];

  const ds = vehicleDamageSaveBreakdown(system);
  const damageSaveRows = ds
    ? [[loc`Base`, ds.base, "plain"], ...ds.parts.map(row => [row.label, row.value]), [loc`Total`, ds.total, "total"]]
    : [];

  const cond = system.condition ?? {};
  const accelRows = [
    ...(system.accelerationTurning ? [[loc`Printed Accel/Turn`, system.accelerationTurning, "plain"]] : []),
    ...(cond.immobilized ? [[loc`Immobilized`, null, "plain"]] : []),
    ...(cond.acceleration != null ? [[loc`Current Acceleration`, cond.acceleration, "plain total"]] : [])
  ];
  const turnRows = [
    ...(system.accelerationTurning ? [[loc`Printed Accel/Turn`, system.accelerationTurning, "plain"]] : []),
    ...(cond.immobilized ? [[loc`Immobilized`, null, "plain"]] : []),
    ...(cond.turning != null ? [[loc`Current Turning`, cond.turning, "plain total"]] : [])
  ];
  const mphRows = [
    ...(system.mph ? [[loc`Printed MPH`, system.mph, "plain"]] : []),
    ...(cond.immobilized ? [[loc`Immobilized`, null, "plain"]] : []),
    ...(cond.cruiseMph != null
      ? [[loc`Current Cruise / Top MPH`, `${cond.cruiseMph}/${cond.topMph}`, "plain total"]]
      : [])
  ];

  const fuel = derivedFuel !== undefined ? derivedFuel : system.fuel;
  let fuelRows = [];
  if (fuel) {
    const capacity = finite(fuel.capacity) ?? 0;
    const baseHours = finite(fuel.hours);
    const upgradeHours = baseHours !== null ? capacity - baseHours : 0;
    const lost = Math.max(0, finite(fuel.lost) ?? finite(system.damage?.fuelHours) ?? 0);
    const used = Math.max(0, finite(fuel.used) ?? finite(system.fuelUsed) ?? 0);
    const remaining = finite(fuel.remaining) ?? Math.max(0, capacity - lost - used);
    const rawRemaining = capacity - lost - used;
    const clamp = remaining - rawRemaining;
    fuelRows = [
      ...(baseHours !== null && upgradeHours
        ? [
            [loc`Base capacity (hr)`, baseHours, "plain"],
            [loc`Upgrades`, upgradeHours]
          ]
        : [[loc`Capacity (hr)`, capacity, "plain"]]),
      ...(lost ? [[loc`Lost to damage`, -lost]] : []),
      ...(used ? [[loc`Used`, -used]] : []),
      ...(clamp ? [[rawRemaining < 0 && remaining === 0 ? loc`Minimum 0` : loc`Other modifiers`, clamp]] : []),
      [loc`Remaining (hr)`, remaining, "plain total"]
    ];
  }

  return {
    defense: defenseRows,
    damageSave: damageSaveRows,
    acceleration: accelRows,
    turning: turnRows,
    mph: mphRows,
    fuel: fuelRows
  };
}

export const saveTip = (system, key, ability) =>
  bonusTip(saveBreakdown(system, key, ability), system.saves?.[key]?.total);
