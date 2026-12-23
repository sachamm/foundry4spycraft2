/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Spending action dice the pool does not hold (docs/design/player-experience.md §6.2, §7, §9.1). The owner or the
 * GC is asked first; nothing is written until they proceed, the pool then stands below 0, and the override is noted
 * for the GC.
 *
 * Two kinds of spend, because the system pays for them differently:
 *   - a boost on a roll's chat card is charged to the roll ledger, which itself takes the pool below 0. Here the
 *     review is all that is added; the boost is left to its usual path.
 *   - any other spend (a separate die, a Defense boost) is paid by a path that refuses a pool it would empty past 0.
 *     On Proceed that payment is given an allowance: the number of dice the review showed as missing, which it may
 *     take the ordinary pool below 0 by (`overdraw`, read by actionDicePaymentPlan and multipartActionDicePlan). The
 *     payment is one write made inside the character's resource queue, so the pool never holds dice it does not
 *     have: another spend pressed meanwhile reads the true pool, and a client that drops leaves nothing to take
 *     back. A pool that fell further before the payment was made is refused, never taken lower than was agreed.
 */
import { buildExceptionCommitPatch } from "../exceptions.mjs";
import { loc } from "../i18n.mjs";
import { diceShortfall } from "../rules/dice-shortfall.mjs";

/** The review row for a spend the pool cannot cover. `purpose` names the spend, as its button does. */
export const shortfallItem = (shortfall, { purpose } = {}) => ({
  category: "dice",
  label: loc`Action dice: ${purpose}`,
  before: shortfall.left,
  after: shortfall.left - shortfall.cost,
  reason: loc`A spend uses action dice the agent has. This one takes the pool below 0.`
});

/**
 * Make a spend that the pool may not cover. With enough dice it is `spend()` and nothing else. Short of them, the
 * owner or GC is asked; on Proceed the spend is made and the override logged, and anything else writes nothing.
 * @param {Actor} actor
 * @param {object} options
 * @param {string} options.purpose      what is being bought, as the review names it
 * @param {number} [options.baseCost]   dice before any Shaken surcharge
 * @param {object} [options.input]      the spend's funding choices; a bonus grant or split payment is never overdrawn
 * @param {boolean} [options.ledger]    a card boost: the roll ledger carries the shortfall, so no allowance is given
 * @param {boolean} [options.log]       false for a spend that is only asked for here and made on the GC's client
 * @param {number} [options.surchargePaid] Shaken surcharge dice this roll has already paid
 * @param {boolean} [options.agreed]    the question was answered where the spend was asked for: make and log it
 * @param {number|null} [options.floor] with `agreed`, the lowest pool the answer allowed; a spend that would end
 *                                      below it, or one nobody was asked about, is not made
 * @param {Function} spend              makes the spend, given the reviewed shortfall or null, and the dice its
 *                                      payment may take the pool below 0 by; a null, undefined or false result
 *                                      means it was not made
 * @param {Function} options.confirm    `confirmRuleExceptions`
 * @returns {Promise<any>} the spend's own result, or null when the user kept the standard rule
 */
export async function spendPastPool(
  actor,
  {
    purpose,
    baseCost = 1,
    benefitCount = 1,
    input = {},
    ledger = false,
    surchargePaid = 0,
    log: logged = true,
    agreed = false,
    floor = null,
    confirm
  },
  spend
) {
  const measure = () =>
    diceShortfall(actor.actionDiceFundingSystem ?? actor.system, { baseCost, benefitCount, surchargePaid, input });
  let shortfall = measure();
  if (!shortfall) return spend(null, 0);
  if (agreed && !(Number.isSafeInteger(floor) && shortfall.left - shortfall.cost >= floor)) return null;
  // The dialog can stay open while dice are awarded or spent: the answer holds only for the figures it showed.
  while (!agreed) {
    const { decision } = await confirm({ actor, items: [shortfallItem(shortfall, { purpose })], mode: "discrete" });
    if (decision !== "proceed") return null;
    const now = measure();
    if (!now) return spend(null, 0);
    if (now.left === shortfall.left && now.cost === shortfall.cost) break;
    shortfall = now;
  }
  const result = await spend(shortfall, ledger ? 0 : shortfall.short);
  const made = result !== null && result !== undefined && result !== false;
  // Noted once the dice are really spent: a spend that was refused or not made leaves no override behind.
  if (made && logged) await actor.update(buildExceptionCommitPatch(actor, [shortfallItem(shortfall, { purpose })]));
  return result;
}
