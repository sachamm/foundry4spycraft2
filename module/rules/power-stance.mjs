import { combatStanceState } from "./combat-stance.mjs";
import { loc } from "../i18n.mjs";
import { Refusal } from "../error-notices.mjs";
export const stablePower = v =>
  JSON.stringify(v, (_k, x) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(
          Object.keys(x)
            .sort()
            .map(k => [k, x[k]])
        )
      : x
  );
const markerFacts = r =>
  r
    ? {
        version: r.version,
        count: r.count,
        includedBonus: r.includedBonus,
        stanceId: r.stanceId,
        needsReview: r.needsReview,
        reason: r.reason ?? null
      }
    : null;
const countValid = n => typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER;
export function powerStanceBonus(system) {
  if (combatStanceState(system)?.key !== "power") return 0;
  const score = system.abilities?.str?.value;
  if (!Number.isSafeInteger(score) || score < 1)
    throw new Refusal(loc`Review the current Strength score before applying Power Stance to Initiative Count.`);
  return score;
}
export function powerStanceInitiativeMarker(system, initiative) {
  if (initiative !== null && !countValid(initiative)) throw new Refusal(loc`Review the finite Initiative Count.`);
  const bonus = initiative === null ? 0 : powerStanceBonus(system);
  return {
    version: 1,
    count: initiative,
    includedBonus: bonus,
    stanceId: bonus ? combatStanceState(system).id : null,
    needsReview: false,
    reason: null
  };
}
/** Preserve unrelated Count gains/losses by changing only the verified stance component. */
export function powerStanceInitiativePlan(system, { initiative, record, untrackedExit = false } = {}) {
  if (initiative === null) {
    const next = powerStanceInitiativeMarker(system, null);
    return {
      changed: stablePower(markerFacts(record)) !== stablePower(markerFacts(next)),
      initiative: null,
      record: next,
      delta: 0
    };
  }
  const review = reason => ({ needsReview: true, reason, initiative, record, delta: 0, changed: false });
  if (!countValid(initiative)) return review(loc`Review the finite Initiative Count.`);
  let bonus;
  try {
    bonus = powerStanceBonus(system);
  } catch (error) {
    return review(error.message);
  }
  if (!record && !bonus && !untrackedExit) return { changed: false, initiative, record: null, delta: 0 };
  if (record?.needsReview) return review(record.reason ?? loc`Review this Count’s included Power Stance bonus.`);
  if (
    record?.version !== 1 ||
    !countValid(record.count) ||
    !Number.isSafeInteger(record.includedBonus) ||
    record.includedBonus < 0 ||
    (record.includedBonus && !(typeof record.stanceId === "string" && record.stanceId))
  )
    return review(loc`This existing Count has no verified Power Stance component. Confirm the bonus already included.`);
  if (record.count !== initiative)
    return review(loc`Initiative Count changed without its Power Stance record. Confirm its included bonus.`);
  const delta = bonus - record.includedBonus,
    next = initiative + delta;
  if (!countValid(next)) return review(loc`The adjusted Initiative Count is unsafe.`);
  const nextRecord = powerStanceInitiativeMarker(system, next);
  return {
    changed: delta !== 0 || stablePower(markerFacts(record)) !== stablePower(markerFacts(nextRecord)),
    initiative: next,
    record: nextRecord,
    delta
  };
}
export function reviewedPowerStanceInitiativePlan(system, { initiative, record } = {}, includedBonus) {
  if (!Number.isSafeInteger(includedBonus) || includedBonus < 0)
    throw new Refusal(loc`Confirm the whole nonnegative Power Stance bonus already included in this Count.`);
  const p = powerStanceInitiativePlan(system, {
    initiative,
    record: {
      version: 1,
      count: initiative,
      includedBonus,
      stanceId: includedBonus ? "gc-reviewed" : null,
      needsReview: false
    }
  });
  if (p.needsReview) throw new Refusal(p.reason);
  return { ...p, changed: true, record: { ...record, ...p.record } };
}
