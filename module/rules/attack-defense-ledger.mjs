/**
 * Unified attack-defense modifier ledger (W1.4, S4-OB1, P2).
 *
 * Every tactical fact that touches an attack or Defense carries one canonical ID and applies at most once across
 * the attack roll and Defense resolution:
 *  - Pinned (+4 adjacent melee), Crouched (-1 ranged non-adjacent) and Prone (-2 ranged non-adjacent) live on the
 *    attack roll (`module/rules/gear.mjs`) and are dropped from Defense-side `attackerBonus` when already applied.
 *  - Blinded target (+2) and Helpless target (+4 in Melee Range) can arrive on Defense resolution if not applied.
 *  - Cover and Sensory Defense (Table 5.14 lighting/obscurants/weather/underwater/blinded) reconcile against any
 *    reported Defense so they are never added twice.
 *  - Vulnerable is an eligibility fact whose Dex/dodge loss applies on the Defense side only.
 */
import { loc } from "../i18n.mjs";

export const MODIFIER_IDS = Object.freeze({
  PINNED_ADJACENT_MELEE: "pinned-adjacent-melee",
  CROUCHED_RANGED_NON_ADJACENT: "crouched-ranged-non-adjacent",
  PRONE_RANGED_NON_ADJACENT: "prone-ranged-non-adjacent",
  BLINDED_TARGET: "blinded-target",
  HELPLESS_TARGET: "helpless-target",
  COVER: "cover",
  SENSORY_DEFENSE: "sensory-defense",
  VULNERABLE_TARGET: "vulnerable-target"
});

const whole = value => Number.isSafeInteger(value);

/**
 * Extract canonical modifier IDs already applied during the attack roll so Defense resolution never double-counts them.
 */
export function attackAppliedModifierIds(check = {}) {
  const ids = new Set();
  const explicit = check?.attackContext?.appliedModifierIds ?? check?.appliedModifierIds;
  if (Array.isArray(explicit)) {
    for (const id of explicit) if (typeof id === "string" && id) ids.add(id);
  }
  const ctx = check?.attackContext ?? {};
  const ranged = ctx.ranged !== false;
  if (!ranged && (ctx.targetPinnedAdjacent === true || (Number(check?.pinnedTargetBonus) || 0) > 0)) {
    ids.add(MODIFIER_IDS.PINNED_ADJACENT_MELEE);
  }
  if (ranged && ctx.targetCrouchedNonAdjacent === true) {
    ids.add(MODIFIER_IDS.CROUCHED_RANGED_NON_ADJACENT);
  }
  if (ranged && ctx.targetProneNonAdjacent === true) {
    ids.add(MODIFIER_IDS.PRONE_RANGED_NON_ADJACENT);
  }
  if (ranged && (Number(check?.targetPosturePenalty) || 0) !== 0) {
    const pen = Number(check.targetPosturePenalty);
    if (pen === -1) ids.add(MODIFIER_IDS.CROUCHED_RANGED_NON_ADJACENT);
    else if (pen === -2) ids.add(MODIFIER_IDS.PRONE_RANGED_NON_ADJACENT);
    else if (pen <= -3) {
      ids.add(MODIFIER_IDS.CROUCHED_RANGED_NON_ADJACENT);
      ids.add(MODIFIER_IDS.PRONE_RANGED_NON_ADJACENT);
    }
  }
  return [...ids];
}

/**
 * Reconcile attack-side and Defense-side contributions into one deduplicated ledger (W1.4, S4-OB1, P2).
 * Preserves both measured and overridden values for audit and Undo.
 */
export function reconcileAttackDefenseModifiers({
  check = null,
  attackModifierIds = null,
  defensePlan = null,
  reportedDefense = null,
  measuredCoverBonus = 0,
  resolvedCoverBonus = null,
  measuredSensoryDefense = 0,
  resolvedSensoryDefense = null
} = {}) {
  const alreadyOnAttack = new Set(
    Array.isArray(attackModifierIds) ? attackModifierIds : attackAppliedModifierIds(check)
  );
  const includedInReported = new Set(
    Array.isArray(reportedDefense?.includedModifierIds) ? reportedDefense.includedModifierIds : []
  );
  const reportedCoverBonus = whole(reportedDefense?.coverBonus)
    ? reportedDefense.coverBonus
    : includedInReported.has(MODIFIER_IDS.COVER)
      ? Math.max(0, Number(reportedDefense?.cover ?? 0) * 2)
      : 0;
  const reportedSensoryBonus = whole(reportedDefense?.sensoryDefenseBonus) ? reportedDefense.sensoryDefenseBonus : 0;

  const entries = [];
  const droppedAttackDuplicates = [];
  let netAttackDelta = 0;

  // 1. Reconcile Defense-discovered attacker modifiers: drop pinned/crouched/prone when already in the attack roll.
  const attackCandidates = [
    {
      id: MODIFIER_IDS.PINNED_ADJACENT_MELEE,
      value: Number(defensePlan?.pinnedAttackerBonus) || 0,
      label: loc`Pinned target (adjacent melee)`
    },
    {
      id: MODIFIER_IDS.CROUCHED_RANGED_NON_ADJACENT,
      value: Number(defensePlan?.crouchedAttackerPenalty) || 0,
      label: loc`Crouched target (ranged, non-adjacent)`
    },
    {
      id: MODIFIER_IDS.PRONE_RANGED_NON_ADJACENT,
      value: Number(defensePlan?.proneAttackerPenalty) || 0,
      label: loc`Prone target (ranged, non-adjacent)`
    },
    {
      id: MODIFIER_IDS.BLINDED_TARGET,
      value: Number(defensePlan?.blindedAttackerBonus) || 0,
      label: loc`Blinded target`
    },
    {
      id: MODIFIER_IDS.HELPLESS_TARGET,
      value: Number(defensePlan?.helplessAttackerBonus) || 0,
      label: loc`Helpless target (Melee Range)`
    }
  ];

  for (const item of attackCandidates) {
    if (!item.value) continue;
    if (alreadyOnAttack.has(item.id)) {
      droppedAttackDuplicates.push(item.id);
      entries.push({
        id: item.id,
        sourceKind: "condition",
        recipient: "attack",
        label: item.label,
        measuredValue: item.value,
        value: 0,
        included: false,
        overridden: false,
        droppedDuplicate: true,
        reason: loc`Already applied on the attack roll.`
      });
      continue;
    }
    netAttackDelta += item.value;
    entries.push({
      id: item.id,
      sourceKind: "condition",
      recipient: "attack",
      label: item.label,
      measuredValue: item.value,
      value: item.value,
      included: true,
      overridden: false,
      droppedDuplicate: false,
      reason: ""
    });
  }

  // 2. Vulnerable is an eligibility fact on Defense only (never an attack-roll bonus).
  if (defensePlan?.vulnerable === true) {
    entries.push({
      id: MODIFIER_IDS.VULNERABLE_TARGET,
      sourceKind: "eligibility",
      recipient: "defense",
      label: loc`Vulnerable target (no positive Dexterity or dodge)`,
      measuredValue: 0,
      value: 0,
      included: true,
      overridden: false,
      droppedDuplicate: false,
      reason: ""
    });
  }

  // 3. Reconcile Cover against reported Defense so cover already counted by the defender is never added twice.
  const targetCoverBonus = whole(resolvedCoverBonus)
    ? resolvedCoverBonus
    : Math.max(0, Number(measuredCoverBonus) || 0);
  const coverAlreadyCounted =
    includedInReported.has(MODIFIER_IDS.COVER) ||
    (whole(reportedDefense?.coverBonus) && reportedDefense.coverBonus > 0);
  const netCoverDelta = coverAlreadyCounted ? targetCoverBonus - reportedCoverBonus : targetCoverBonus;
  if (targetCoverBonus !== 0 || measuredCoverBonus !== 0 || coverAlreadyCounted) {
    entries.push({
      id: MODIFIER_IDS.COVER,
      sourceKind: "cover",
      recipient: "defense",
      label: loc`Cover`,
      measuredValue: Math.max(0, Number(measuredCoverBonus) || 0),
      value: targetCoverBonus,
      alreadyIncludedValue: coverAlreadyCounted ? reportedCoverBonus : 0,
      netDelta: netCoverDelta,
      included: targetCoverBonus !== 0,
      overridden: targetCoverBonus !== Math.max(0, Number(measuredCoverBonus) || 0),
      droppedDuplicate: false,
      reason: coverAlreadyCounted && netCoverDelta === 0 ? loc`Already included in reported Defense.` : ""
    });
  }

  // 4. Reconcile Sensory Defense (lighting, fog/smoke, precipitation, storm, underwater, blinded) against reported Defense.
  const measuredSensory = Math.trunc(Number(measuredSensoryDefense) || 0);
  const targetSensory =
    resolvedSensoryDefense !== null &&
    resolvedSensoryDefense !== undefined &&
    Number.isSafeInteger(resolvedSensoryDefense)
      ? resolvedSensoryDefense
      : measuredSensory;
  const sensoryAlreadyCounted =
    includedInReported.has(MODIFIER_IDS.SENSORY_DEFENSE) || whole(reportedDefense?.sensoryDefenseBonus);
  const netSensoryDelta = sensoryAlreadyCounted ? targetSensory - reportedSensoryBonus : targetSensory;
  if (targetSensory !== 0 || measuredSensory !== 0 || sensoryAlreadyCounted) {
    entries.push({
      id: MODIFIER_IDS.SENSORY_DEFENSE,
      sourceKind: "sensory",
      recipient: "defense",
      label: loc`Lighting and visibility`,
      measuredValue: measuredSensory,
      value: targetSensory,
      alreadyIncludedValue: sensoryAlreadyCounted ? reportedSensoryBonus : 0,
      netDelta: netSensoryDelta,
      included: targetSensory !== 0,
      overridden: targetSensory !== measuredSensory,
      droppedDuplicate: false,
      reason: sensoryAlreadyCounted && netSensoryDelta === 0 ? loc`Already included in reported Defense.` : ""
    });
  }

  return {
    entries,
    droppedAttackDuplicates,
    netAttackDelta,
    netCoverDelta,
    netSensoryDelta,
    netDefenseDelta: netCoverDelta + netSensoryDelta,
    measuredCoverBonus: Math.max(0, Number(measuredCoverBonus) || 0),
    appliedCoverBonus: targetCoverBonus,
    measuredSensoryDefense: measuredSensory,
    appliedSensoryDefense: targetSensory
  };
}
