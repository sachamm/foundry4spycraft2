/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Measures a spend of action dice against the ordinary pool (docs/design/player-experience.md §6.2, §7, §9.1).
 * The review and the payment that follow are in module/apps/dice-shortfall.mjs.
 */
import { shakenActionDieCost } from "./shaken.mjs";

/** True when a spend is paid from the ordinary pool alone: a grant has a hard limit and is never overdrawn. */
const ordinaryOnly = input =>
  !input?.bonusPoolId &&
  !input?.allocations?.length &&
  !input?.surchargeAllocations?.length &&
  [undefined, null, "", "same"].includes(input?.surchargeBonusPoolId);

/**
 * How far the ordinary pool falls short of a spend: `{ cost, left, short }`, or null when it covers the spend, when
 * another source pays, or when spending is barred for a reason of its own (Shaken IV, Shaken sources under review).
 */
export function diceShortfall(system = {}, { baseCost = 1, benefitCount = 1, surchargePaid = 0, input = {} } = {}) {
  if (!ordinaryOnly(input)) return null;
  const quote = shakenActionDieCost(system, { baseCost, benefitCount, surchargePaid });
  if (quote.blocked || !Number.isSafeInteger(quote.cost) || quote.cost < 1) return null;
  const left = Number(system.actionDice?.value ?? 0);
  if (!Number.isSafeInteger(left) || quote.cost <= left) return null;
  return { cost: quote.cost, left, short: quote.cost - left };
}
