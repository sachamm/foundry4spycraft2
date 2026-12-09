import { mentalLeapState } from "./mental-leap.mjs";
import { preparedBerserkerRageState, berserkerBenefitId } from "./berserker.mjs";
import { intenseStanceState, intenseBenefitId } from "./intense-stance.mjs";
import { combatExpertiseState, expertiseBenefitId } from "./combat-expertise.mjs";
import { UNRESTRICTED_POOL_SOURCES } from "./bonus-pools.mjs";
import { superiorCoverState } from "./superior-cover.mjs";
import { dartingStyleState } from "./darting-state.mjs";
import { twoWeaponStyleState } from "./two-weapon-state.mjs";
import { loc } from "../i18n.mjs";
import { Refusal } from "../error-notices.mjs";

const BONUS_SOURCES = new Set([...UNRESTRICTED_POOL_SOURCES, "favoredGear", "iKnowWhatDoing"]);

function snakeStrikeLabel(actor, row, index) {
  let target;
  try {
    target = globalThis.fromUuidSync?.(row.targetUuid);
  } catch {
    // A deleted opponent does not erase the accepted declaration's history.
  }
  const opponent = target?.name ?? loc`opponent ${index + 1}`,
    weapon = actor.items?.get?.(row.weaponId)?.name ?? loc`drawn weapon`;
  return loc`Snake Strike: ${weapon} against ${opponent}`;
}

/** Each family exposes its active benefit and original evidence, without changing its lifetime or payment. */
export function drainedTimedBenefitRows(actor) {
  const system = actor.system ?? {},
    rows = [];
  if (system.mentalLeaps?.length)
    rows.push(
      ...mentalLeapState(system)
        .rows.filter(row => row.phase === "boost")
        .map(row => ({
          kind: "mentalLeap",
          id: row.id,
          key: `mentalLeap:${row.id}`,
          label: loc`Mental Leap (${row.ability.toUpperCase()})`,
          data: structuredClone(actor.system.mentalLeaps.find(original => original.id === row.id))
        }))
    );
  const rage = preparedBerserkerRageState(system);
  if (rage.active)
    rows.push({
      kind: "berserkerRage",
      id: berserkerBenefitId(rage.record),
      key: `berserkerRage:${berserkerBenefitId(rage.record)}`,
      label: loc`Berserker rage attribute bonus`,
      data: structuredClone(system.berserkerRage)
    });
  const intense = intenseStanceState({ ...system, drainedBenefitPolicy: null });
  if (intense.holding || intense.bonus)
    rows.push({
      kind: "intenseStance",
      id: intenseBenefitId(system.intenseStance),
      key: `intenseStance:${intenseBenefitId(system.intenseStance)}`,
      label: loc`Intense Stance attack and damage bonus`,
      data: structuredClone(system.intenseStance)
    });
  const expertise = combatExpertiseState({ ...system, drainedBenefitPolicy: null });
  if (expertise.active)
    rows.push({
      kind: "combatExpertise",
      id: expertiseBenefitId(system.combatExpertise),
      key: `combatExpertise:${expertiseBenefitId(system.combatExpertise)}`,
      label: loc`Combat Expertise Defense bonus`,
      data: structuredClone(system.combatExpertise)
    });
  const cover = superiorCoverState({ ...system, drainedBenefitPolicy: null });
  if (cover.active)
    rows.push({
      kind: "superiorCover",
      id: system.superiorCover.id,
      key: `superiorCover:${system.superiorCover.id}`,
      label: loc`Superior Cover DR`,
      data: structuredClone(system.superiorCover)
    });
  const darting = dartingStyleState({ ...system, drainedBenefitPolicy: null });
  if (darting.active)
    rows.push({
      kind: "dartingStyle",
      id: system.dartingStyle.id,
      key: `dartingStyle:${system.dartingStyle.id}`,
      label: loc`Final attacks from the accepted tradeoff`,
      data: structuredClone(system.dartingStyle)
    });
  const twoWeapon = twoWeaponStyleState({ ...system, drainedBenefitPolicy: null });
  if (twoWeapon.active)
    rows.push({
      kind: "twoWeaponStyle",
      id: system.twoWeaponStyle.id,
      key: `twoWeaponStyle:${system.twoWeaponStyle.id}`,
      label: loc`Two-weapon final attacks`,
      data: structuredClone(system.twoWeaponStyle)
    });
  for (const [index, row] of (Array.isArray(system.snakeStrikes) ? system.snakeStrikes : []).entries()) {
    const combat = system.bonusPoolCombats?.[row?.combatId];
    if (
      row?.version !== 1 ||
      typeof row.id !== "string" ||
      !row.id ||
      typeof row.weaponId !== "string" ||
      !row.weaponId ||
      typeof row.targetUuid !== "string" ||
      !row.targetUuid ||
      !Number.isSafeInteger(row.round) ||
      row.round < 1 ||
      !combat?.started ||
      combat.round !== row.round
    )
      continue;
    rows.push({
      kind: "snakeStrike",
      id: row.id,
      key: `snakeStrike:${row.id}`,
      label: snakeStrikeLabel(actor, row, index),
      data: structuredClone(row)
    });
  }
  const epoch = period => String(system.usagePeriods?.[period] ?? "initial");
  for (const [id, pool] of Object.entries(system.bonusActionDice ?? {})) {
    if (
      !BONUS_SOURCES.has(pool?.source) ||
      !Number.isSafeInteger(pool.remaining) ||
      pool.remaining < 0 ||
      pool.forfeited
    )
      continue;
    if (pool.session && pool.session !== epoch("session")) continue;
    if (
      ["masterPlan", "adrenalineJunkie", "fortunate"].includes(pool.source) &&
      pool.scene &&
      pool.scene !== epoch("scene")
    )
      continue;
    if (pool.source === "strut" && system.bonusPoolCombats?.[pool.combatId]?.started !== true) continue;
    rows.push({
      kind: "bonusPool",
      id,
      key: `bonusPool:${id}`,
      label: loc`${pool.label ?? loc`Bonus dice`} (${pool.remaining} remaining)`,
      data: structuredClone(pool)
    });
  }
  return rows;
}

export function drainedTimedBenefitsPlan(actor, record, input) {
  const rows = drainedTimedBenefitRows(actor);
  if (!rows.length || !record.levels) return record;
  const choices =
    input.timedBenefitChoices ??
    Object.fromEntries(rows.map((row, index) => [row.key, input[`drainedBenefit${index}`]]));
  const timedBenefitSuspensions = [];
  for (const row of rows) {
    const choice = choices[row.key];
    if (!/^(0|[1-9]\d*)$/.test(String(choice ?? "")) || Number(choice) > record.levels)
      throw new Refusal(loc`Choose whether to keep or suspend ${row.label}, and when it returns.`);
    if (Number(choice)) timedBenefitSuspensions.push({ kind: row.kind, id: row.id, untilLosses: Number(choice) });
  }
  return { ...record, timedBenefitSuspensions };
}
