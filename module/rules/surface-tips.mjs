/**
 * Calculation breakdown tooltips for the GC Console and Item sheets (style guide 4.7).
 * Kept pure so unit tests can verify reconciliation without Foundry globals.
 */
import { loc } from "../i18n.mjs";

const num = value => (Number.isFinite(Number(value)) ? Number(value) : 0);

/** Sum XP rows by group name while preserving first-seen group order. */
function groupXpRows(rows = []) {
  const totals = new Map();
  for (const row of rows) {
    const group = String(row?.group || loc`Other`);
    totals.set(group, (totals.get(group) ?? 0) + num(row?.xp));
  }
  return [...totals.entries()].filter(([, value]) => value !== 0);
}

/** Reconciled breakdown tooltips for computed GC Console mission facts. */
export function gcConsoleTips({
  mission = {},
  live = {},
  threatLevel = 0,
  planned = {},
  earned = {},
  bonusDice = 0,
  standing = {},
  terms = {}
} = {}) {
  const started = !!(mission.active || mission.ended);
  const tlRows = [
    ...(terms.threatLevel ? [[terms.threatLevel]] : []),
    ...(mission.threatOverride
      ? [[loc`Manual override`, num(threatLevel), "plain"]]
      : [
          [loc`Team average`, num(live.base), "plain"],
          ...(num(live.adjust) ? [[loc`Adjustments`, num(live.adjust)]] : [])
        ]),
    [loc`Threat Level`, num(threatLevel), "plain total"]
  ];

  const active = started ? earned : planned;
  const xpGroups = groupXpRows(active.rows);
  const xpTotal = num(active.total);
  const xpSum = xpGroups.reduce((n, [, v]) => n + v, 0);
  const xpRows = [
    ...xpGroups.map(([label, value]) => [label, value]),
    ...(xpTotal !== xpSum ? [[loc`Other`, xpTotal - xpSum]] : []),
    [started ? loc`Base XP earned` : loc`Planned base XP`, xpTotal, "plain total"],
    ...(started ? [[loc`Planned total: ${num(planned.total)} XP`, null, "plain"]] : [])
  ];

  const scenes = num(mission.scenesPlayed);
  const xpPerSceneRows = scenes
    ? [
        [loc`Base XP earned`, num(earned.total), "plain"],
        [loc`Scenes played`, scenes, "plain"],
        [loc`XP per scene`, Math.round(num(earned.total) / scenes), "plain total"]
      ]
    : [];

  const bonusDiceRows = bonusDice
    ? [
        [loc`Mission Threat Level`, num(threatLevel), "plain"],
        ...(Number.isFinite(Number(live.base)) ? [[loc`Team average`, num(live.base), "plain"]] : []),
        [loc`Bonus starting dice`, num(bonusDice), "plain total"]
      ]
    : [];

  const standingRows = [
    ...(terms.standing ? [[terms.standing]] : []),
    [loc`Threat Level`, num(threatLevel), "plain"],
    [loc`Reputation`, num(standing.reputation)],
    [loc`Net Worth`, standing.netWorthLabel ?? String(num(standing.netWorth)), "plain"]
  ];

  return {
    threatLevel: tlRows,
    xp: xpRows,
    xpPerScene: xpPerSceneRows,
    bonusDice: bonusDiceRows,
    standing: standingRows
  };
}

/** Reconciled breakdown tooltips for computed Gear and Armor item sheet values. */
export function itemSheetTips({
  item = {},
  breakState = null,
  repair = null,
  battery = null,
  armorTraining = null
} = {}) {
  const failed = num(item?.system?.failedSaves);
  const breakRows = breakState
    ? [
        [loc`Failed Damage saves`, failed, "plain"],
        [loc`Broken at`, num(breakState.brokenAt), "plain"],
        [loc`Destroyed at`, num(breakState.destroyedAt), "plain"],
        [loc`State`, String(breakState.state ?? ""), "plain total"]
      ]
    : [];

  const repairRows = repair
    ? [
        [loc`Skill`, String(repair.skillKey ?? ""), "plain"],
        [loc`Repair DC`, num(repair.dc), "plain total"]
      ]
    : [];

  const batteryRows = battery
    ? (() => {
        const cap = num(battery.capacity);
        const rem = num(battery.remaining);
        const used = Math.round(Math.max(0, cap - rem) * 100) / 100;
        const unit = battery.unit ?? "";
        return [
          [loc`Capacity`, `${cap} ${unit}`.trim(), "plain"],
          ...(used ? [[loc`Used`, `${used} ${unit}`.trim(), "plain"]] : []),
          ...(battery.depleted && !battery.dry
            ? [[loc`Past battery life (${num(battery.depletedUses)} uses)`, null, "plain"]]
            : []),
          [loc`Remaining`, battery.dry ? loc`Dry` : `${battery.remainingLabel ?? rem} ${unit}`.trim(), "plain total"]
        ];
      })()
    : [];

  const armorRows = armorTraining?.applies
    ? [
        [loc`Armor Training adjustments`],
        [loc`Defense modifier`, num(armorTraining.system?.defensePenalty)],
        [loc`ACP`, num(armorTraining.system?.armorCheck)],
        [loc`Speed modifier`, num(armorTraining.system?.speedPenalty)],
        ...(num(armorTraining.benefits?.meleeWeaponDR)
          ? [[loc`Extra melee weapon DR`, num(armorTraining.benefits.meleeWeaponDR)]]
          : []),
        ...(num(armorTraining.benefits?.rangedWeaponDR)
          ? [[loc`Extra ranged weapon DR`, num(armorTraining.benefits.rangedWeaponDR)]]
          : []),
        ...(num(armorTraining.benefits?.meleeAttackDR)
          ? [[loc`Extra melee/ranged attack DR`, num(armorTraining.benefits.meleeAttackDR)]]
          : []),
        ...(num(armorTraining.benefits?.defense) ? [[loc`Mastery Defense`, num(armorTraining.benefits.defense)]] : [])
      ]
    : [];

  return {
    breakState: breakRows,
    repair: repairRows,
    battery: batteryRows,
    armorTraining: armorRows
  };
}
