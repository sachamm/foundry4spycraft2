/**
 * Pure rules for Burst & Autofire per-hit damage batching and cover interception (W3.3, pp.345, 354–355).
 *
 * Reuses `fireActionPlan()`, `attackOutcome()` (which calls `burstHits()` and `autofireHits()`),
 * `coverInterceptionBasis()`, `lethalHitPlan()`, and `reducedDamage()` without re-prompting Defense.
 */
import { fireActionPlan, steelRainWeapon } from "./combat-actions.mjs";
import { attackOutcome, lethalHitPlan, reducedDamage } from "./damage-application.mjs";
import { coverInterceptionBasis } from "./cover-interception.mjs";
import { Refusal } from "../error-notices.mjs";
import { loc } from "../i18n.mjs";

const BURST_ACTIONS = new Set(["burst", "twoShotBurst"]);
const BATCHABLE_FIRE_ACTIONS = new Set(["burst", "twoShotBurst", "autofire"]);

/**
 * Deterministic Operation Journal identifiers for a Burst/Autofire damage batch and each independent hit.
 */
export function makeBurstAutofireBatchIds(attackKey, hitIndex = null, { phase = "roll" } = {}) {
  const base = String(attackKey || "").trim();
  if (!base) throw new Refusal(loc`A stable attack identifier is required for damage batching.`);
  const batchOperationId = `${base}:fireBatch:${phase}`;
  if (hitIndex === null || hitIndex === undefined) {
    return { batchOperationId, eventId: batchOperationId };
  }
  const index = Math.trunc(Number(hitIndex));
  if (!Number.isSafeInteger(index) || index < 1) {
    throw new Refusal(loc`Each batched hit requires a positive hit number.`);
  }
  const operationId = `${batchOperationId}:hit:${index}`;
  return { batchOperationId, operationId, eventId: operationId };
}

/**
 * Validate recoil, error range, fire-action legality, Sneak Attack eligibility, critical allocation,
 * and pre-compute `potential`, `direct`, and `intercepted` hits BEFORE damage batching.
 *
 * Preserves all existing feat/weapon exceptions via `fireActionPlan()` and `attackOutcome()`
 * (Rock and Roll, Autofire Supremacy, Flamethrower Basics, Steel Rain, Autofire Basics, Autofire Mastery).
 *
 * @param {object} check  attack card's `flags.spycraft2`
 * @param {object} [opts]
 * @returns {object} canonical batch plan with `potentialHits`, `directHits`, `interceptedHits`, `basis`, `hits[]`
 */
export function burstAutofireBatchPlan(
  check,
  {
    attackUuid = "",
    targetUuid = "",
    baseDefense = null,
    coverGrade = null,
    coverBonus = null,
    feats = [],
    weapon = null,
    shotsRemaining = null,
    alreadyRolled = 0
  } = {}
) {
  if (check?.checkKind !== "attack" || check.superseded) {
    throw new Refusal(loc`Use an active attack check for Burst or Autofire damage batching.`);
  }
  if (!Number.isFinite(check.effectiveTotal)) {
    throw new Refusal(loc`This attack has no result to compare.`);
  }
  const ctx = check.attackContext ?? {};
  const declared = ctx.fireAction ?? null;
  const action = declared?.action ?? "";
  const isBurst = BURST_ACTIONS.has(action);
  const isAutofire = action === "autofire";
  const resolution = check.attackResolution ?? null;
  const frozenCoverBasis =
    baseDefense === null && coverGrade === null && coverBonus === null ? (check.coverAwaiting?.basis ?? null) : null;
  const hasSettledHits =
    baseDefense === null &&
    coverGrade === null &&
    coverBonus === null &&
    resolution?.hit === true &&
    Number.isSafeInteger(resolution.hits) &&
    resolution.hits >= 1;
  const isAlreadySettled = Boolean(frozenCoverBasis || hasSettledHits);

  // Reuse fireActionPlan() to validate base rules and all feat/weapon exceptions for unsettled/explicit plans.
  // For already-settled attacks (frozen cover basis or settled resolution.hits), preserve the committed declaration
  // so later feat changes cannot retroactively block rolling earned hits.
  let validatedFire = declared;
  if (!isAlreadySettled && action && BATCHABLE_FIRE_ACTIONS.has(action)) {
    const weaponSystem = weapon?.system ?? weapon ?? null;
    const isSteelRain = weaponSystem ? steelRainWeapon({ activeFeatNames: feats }, weaponSystem) : false;
    const isFlamethrower = weaponSystem?.weaponCategory === "flamethrower";
    const nonFirearmProficiencies = new Set([
      "hurled",
      "exoticHurled",
      "unarmed",
      "blunt",
      "exoticBlunt",
      "edged",
      "exoticEdged"
    ]);
    const isFirearm = weaponSystem
      ? (weaponSystem.isFirearm ?? !nonFirearmProficiencies.has(weaponSystem.proficiency))
      : true;
    const fireMode = ctx.fireMode ?? (action === "autofire" ? "auto" : "burst");
    const fireFacts = {
      firearm: Boolean(isFirearm || isSteelRain),
      flamethrower: isFlamethrower,
      fireMode,
      attackAction: ctx.attackAction ?? (isAutofire ? "autofire" : "standard"),
      feats,
      recoilPenalty: Number(ctx.recoilPenalty) || 0,
      unlimitedShots: shotsRemaining === null
    };
    const rechecked = fireActionPlan(fireFacts, {
      action,
      volleys: declared.volleys ?? null,
      squares: declared.squares ?? null,
      shotsRemaining
    });
    if (rechecked?.blocked) {
      throw new Refusal(rechecked.reason);
    }
    validatedFire = rechecked ?? declared;
  }

  // Validate recoil & error allocation recorded on the attack check.
  const recoilPenalty = Math.min(0, Number(ctx.recoilPenalty) || 0);
  const expectedMinError = 1 + (validatedFire?.error ?? 0);
  const recordedError = Number.isSafeInteger(check.error) ? check.error : expectedMinError;
  const errorValid = recordedError >= expectedMinError || feats.includes("Autofire Mastery");

  // Resolve Defense without re-prompting: prefer explicit overrides, else frozen cover basis, else settled attackResolution.
  const grade = Number.isSafeInteger(coverGrade)
    ? coverGrade
    : Number.isSafeInteger(frozenCoverBasis?.grade)
      ? frozenCoverBasis.grade
      : (resolution?.cover?.grade ?? 0);
  const bonus =
    coverBonus !== null && coverBonus !== undefined
      ? coverBonus
      : Number.isSafeInteger(frozenCoverBasis?.coverBonus)
        ? frozenCoverBasis.coverBonus
        : grade > 0
          ? (resolution?.cover?.bonus ?? grade * 2)
          : 0;
  const resolvedBaseDefense =
    baseDefense !== null && baseDefense !== undefined
      ? baseDefense
      : Number.isSafeInteger(frozenCoverBasis?.baseDefense)
        ? frozenCoverBasis.baseDefense
        : Number.isSafeInteger(resolution?.defense)
          ? Math.max(0, resolution.defense - (resolution?.cover?.bonus ?? 0))
          : null;
  if (!Number.isSafeInteger(resolvedBaseDefense) || resolvedBaseDefense < 0) {
    throw new Refusal(loc`Resolve this attack against Defense before batching hit damage.`);
  }

  // Pre-compute potential, direct, and intercepted hits BEFORE damage batching.
  // Preserve already-frozen cover basis or settled hit count authoritatively in BOTH directions.
  let basis = null;
  let potentialHits;
  let directHits;
  let interceptedHits;
  const coveredDefense = resolvedBaseDefense + bonus;

  if (frozenCoverBasis && Number.isSafeInteger(frozenCoverBasis.potentialHits)) {
    basis = frozenCoverBasis;
    potentialHits = frozenCoverBasis.potentialHits;
    directHits = frozenCoverBasis.directHits;
    interceptedHits = frozenCoverBasis.interceptedHits;
  } else if (hasSettledHits && !check.coverAwaiting) {
    // A settled attack without coverAwaiting had zero intercepted hits; preserve resolution.hits authoritatively
    // in both directions so later feat changes cannot inflate or reduce earned hits.
    potentialHits = resolution.hits;
    directHits = resolution.hits;
    interceptedHits = 0;
  } else if (grade > 0) {
    basis = coverInterceptionBasis(check, {
      attackUuid: attackUuid || check.coverAwaiting?.basis?.attackUuid || "ChatMessage.attack",
      targetUuid: targetUuid || resolution?.targetUuid || ctx.targetActorUuid || "Actor.target",
      baseDefense: resolvedBaseDefense,
      grade,
      coverBonus: bonus,
      feats
    });
    potentialHits = basis.potentialHits;
    directHits = basis.directHits;
    interceptedHits = basis.interceptedHits;
  } else {
    const ordinary = attackOutcome({
      total: check.effectiveTotal,
      defense: resolvedBaseDefense,
      fireAction: validatedFire,
      feats
    });
    potentialHits = ordinary.hits;
    directHits = ordinary.hits;
    interceptedHits = 0;
  }

  const rolled = Math.max(0, Math.trunc(Number(alreadyRolled) || 0));
  const remainingHits = Math.max(0, potentialHits - rolled);
  const criticalActive = check.criticalSuccess === true;
  // p.355: Critical effects apply to the FIRST hit only. When total cover intercepts all hits,
  // critical remains scoped to the first struck cover (handled via coverCriticalContext).
  const criticalHitIndex = criticalActive && potentialHits > 0 ? 1 : null;
  const attackKey = ctx.operationId || attackUuid || check.weaponUuid || "attack";
  const { batchOperationId } = makeBurstAutofireBatchIds(attackKey);

  const hits = [];
  for (let hitIndex = 1; hitIndex <= potentialHits; hitIndex++) {
    const direct = hitIndex <= directHits;
    const intercepted = !direct;
    const ids = makeBurstAutofireBatchIds(attackKey, hitIndex);
    hits.push({
      hitIndex,
      direct,
      intercepted,
      critical: criticalHitIndex === hitIndex,
      boostLimit: 1,
      coverMargin: direct ? check.effectiveTotal - coveredDefense : check.effectiveTotal - resolvedBaseDefense,
      operationId: ids.operationId,
      eventId: ids.eventId
    });
  }

  return {
    action: action || "standard",
    isBurst,
    isAutofire,
    sneakAttackEligible: !isAutofire && (isBurst || !action),
    shotsCharged: validatedFire?.shots ?? 1,
    recoilPenalty,
    errorRange: recordedError,
    errorValid,
    criticalHitIndex,
    baseDefense: resolvedBaseDefense,
    coverGrade: grade,
    coverBonus: bonus,
    coveredDefense,
    potentialHits,
    directHits,
    interceptedHits,
    alreadyRolled: rolled,
    remainingHits,
    basis,
    batchOperationId,
    hits,
    rollLabel:
      remainingHits > 1 ? loc`Roll damage for ${remainingHits} hits` : remainingHits === 1 ? loc`Roll damage` : ""
  };
}

/**
 * Evaluate N independent hit damage rolls in order with per-hit DR, Damage save DC, massive damage,
 * boost limit, cover margin, and critical applied to the first hit only (p.355).
 *
 * @param {Array<{hitIndex: number, damage: number, direct?: boolean, intercepted?: boolean, coverMargin?: number, critical?: boolean, eventId?: string}>} hitRolls
 * @param {object} [targetFacts]
 * @returns {object} per-hit breakdown and cumulative target state
 */
export function perHitBatchEvaluation(
  hitRolls = [],
  {
    isSpecial = true,
    vitality = 20,
    wounds = 12,
    woundsMax = 12,
    deathThreshold = -10,
    accumulatedDamage = 0,
    dr = 0,
    armorPiercing = 0,
    armorPiercingAll = false,
    critical = false,
    criticalDice = 1,
    injuryBand = null
  } = {}
) {
  let curVitality = Math.max(0, Math.trunc(Number(vitality) || 0));
  let curWounds = Math.trunc(Number(wounds) || 0);
  let curAccumulated = Math.max(0, Math.trunc(Number(accumulatedDamage) || 0));
  const perHit = [];

  for (let i = 0; i < hitRolls.length; i++) {
    const raw = hitRolls[i];
    const hitIndex = Number.isSafeInteger(raw?.hitIndex) ? raw.hitIndex : i + 1;
    const damage = Math.max(0, Math.trunc(Number(raw?.damage) || 0));
    // p.355: Only hit 1 may be critical, regardless of whether caller passed critical on later hits.
    const hitCritical = hitIndex === 1 && (raw?.critical === true || critical === true);
    const hitCriticalDice = hitCritical ? Math.max(1, Math.trunc(Number(criticalDice) || 1)) : 0;

    if (isSpecial) {
      const plan = lethalHitPlan(
        { vitality: curVitality, wounds: curWounds, woundsMax, deathThreshold },
        { damage, dr, armorPiercing, armorPiercingAll, critical: hitCritical, injuryBand }
      );
      curVitality = plan.vitality;
      curWounds = plan.wounds;
      perHit.push({
        hitIndex,
        eventId: raw?.eventId ?? `hit:${hitIndex}`,
        direct: raw?.direct !== false,
        intercepted: raw?.intercepted === true,
        coverMargin: raw?.coverMargin ?? null,
        boostLimit: 1,
        critical: hitCritical,
        criticalDice: hitCriticalDice,
        damage,
        dr: plan.dr,
        net: plan.net,
        stopped: plan.stopped,
        bruise: plan.bruise,
        vitalityLoss: plan.vitalityLoss,
        woundLoss: plan.woundLoss,
        vitalityAfter: curVitality,
        woundsAfter: curWounds,
        massive: plan.massive,
        damageSaveDC: null
      });
    } else {
      const reduced = reducedDamage({ damage, dr, armorPiercing, armorPiercingAll });
      const effectiveDamage = reduced.stopped ? 1 : reduced.net;
      curAccumulated += effectiveDamage;
      const damageSaveDC = effectiveDamage > 0 ? 10 + Math.floor(curAccumulated / 2) : null;
      perHit.push({
        hitIndex,
        eventId: raw?.eventId ?? `hit:${hitIndex}`,
        direct: raw?.direct !== false,
        intercepted: raw?.intercepted === true,
        coverMargin: raw?.coverMargin ?? null,
        boostLimit: 1,
        critical: hitCritical,
        criticalDice: reduced.stopped ? 0 : hitCriticalDice,
        damage,
        dr: reduced.dr,
        net: reduced.net,
        stopped: reduced.stopped,
        bruise: reduced.stopped ? 1 : 0,
        accumulatedAfter: curAccumulated,
        damageSaveDC,
        massive: null
      });
    }
  }

  return {
    perHit,
    finalVitality: isSpecial ? curVitality : null,
    finalWounds: isSpecial ? curWounds : null,
    finalAccumulatedDamage: isSpecial ? null : curAccumulated
  };
}
