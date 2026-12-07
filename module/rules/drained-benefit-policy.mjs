/** Suppress a benefit's contribution while preserving its paid history, timer and later consequences. */
export function drainedTimedBenefitSuppressed(system, kind, id) {
  const record = system.drainedBenefitPolicy,
    threshold = Array.isArray(record?.timedBenefitSuspensions)
      ? record.timedBenefitSuspensions.find(row => row?.kind === kind && row?.id === id)?.untilLosses
      : null;
  return (
    Number.isSafeInteger(record?.levels) &&
    Number.isSafeInteger(threshold) &&
    threshold > 0 &&
    record.levels >= threshold
  );
}
