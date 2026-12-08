/** Funding a player entered in a payment dialog, read into wallet allocations. */

/** Parse submitted wallet identifiers, never a fresh list that could omit a disappeared grant. */
export function surchargeFundingInput(input = {}) {
  const entries = Object.entries(input).filter(([key]) => key.startsWith("surchargePart__"));
  let surchargeAllocations = input.surchargeAllocations;
  if (entries.length) {
    surchargeAllocations = entries
      .map(([key, value]) => ({
        bonusPoolId:
          key === "surchargePart__ordinary"
            ? ""
            : key.startsWith("surchargePart__pool_") && key.length > "surchargePart__pool_".length
              ? key.slice("surchargePart__pool_".length)
              : "invalid:source",
        count: typeof value === "number" ? value : typeof value === "string" ? Number(value.trim()) : NaN
      }))
      .filter(p => p.count !== 0);
    if (!surchargeAllocations.length) surchargeAllocations = undefined;
  }
  return { surchargeBonusPoolId: input.surchargeBonusPoolId ?? "same", surchargeAllocations };
}

/** Whole-cost contributions entered for a workflow that rolls no payment dice. */
export function unrolledPaymentFundingInput(input = {}) {
  const entries = Object.entries(input).filter(([key]) => key.startsWith("unrolledPart__"));
  let allocations = input.allocations;
  if (entries.length) {
    allocations = entries
      .map(([key, value]) => ({
        bonusPoolId:
          key === "unrolledPart__ordinary"
            ? ""
            : key.startsWith("unrolledPart__pool_") && key.length > "unrolledPart__pool_".length
              ? key.slice("unrolledPart__pool_".length)
              : "invalid:source",
        count: typeof value === "number" ? value : typeof value === "string" ? Number(value.trim()) : NaN
      }))
      .filter(p => p.count !== 0);
    if (!allocations.length) allocations = undefined;
  }
  return { allocations };
}
