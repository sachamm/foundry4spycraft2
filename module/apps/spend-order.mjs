/**
 * The roller's standing order on a skill check ("spend up to N action dice if needed", module/rules/action-dice.mjs).
 * The GC, who knows the DC, applies it from the card: the roller's dice are spent one at a time through the usual
 * boost, so every die rolls, explodes and is paid exactly as a pressed boost would be. Nothing is held while the order
 * waits, and the roller can take it back until it is applied.
 */
import { spendOrderLimit, spendOrderOpen, spendOrderStep } from "../rules/action-dice.mjs";
import { errorDecisionOpen } from "../rules/narration.mjs";
import { refuse } from "../error-notices.mjs";
import { systemDialog } from "./dialog-theme.mjs";
import { countNoun, loc } from "../i18n.mjs";

const REASONS = {
  reached: () => loc`the total reached the DC`,
  used: () => loc`the order was used up`,
  "out of reach": () => loc`the dice left could not reach the DC`,
  withdrawn: () => loc`the roller took the order back`,
  refused: () => loc`a spend was refused`,
  unknown: () => loc`the total or DC is unknown`
};

/** The GC applies the roller's order against a DC, asked for here when not given. */
export async function applySpendOrder(message, actor, { dc, boostInput = () => ({ count: 1 }) } = {}) {
  if (!game.user?.isGM) return refuse(loc`The GC applies a spend order, once the DC is known.`);
  const check = message?.flags?.spycraft2;
  if (!check || check.actorUuid !== actor?.uuid) return refuse(loc`Choose a logged roll made by this actor.`);
  if (!spendOrderOpen(check)) return refuse(loc`This roll has no spend order waiting.`);
  if (errorDecisionOpen(check)) return refuse(loc`Settle the opponents' error decision first.`);
  const limit = spendOrderLimit(check);
  if (dc === undefined) {
    const known = check.declaredSkillDC?.dc;
    const input = await systemDialog.input({
      window: { title: loc`Apply spend order` },
      content: `<p>${countNoun(
        limit,
        loc`The roller will spend up to 1 action die until the total reaches the DC.`,
        loc`The roller will spend up to ${limit} action dice until the total reaches the DC.`
      )}</p><label>${loc`DC`} <input type="number" name="dc" step="1" required${Number.isFinite(known) ? ` value="${known}"` : ""} autofocus /></label>`
    });
    if (!input) return null;
    dc = Number(input.dc);
  }
  if (!Number.isFinite(dc)) return refuse(loc`Enter the DC to apply the spend order against.`);
  let spent = 0,
    reason;
  for (;;) {
    const current = message.flags.spycraft2;
    // The roller may take the order back while the DC is being asked for or between dice: nothing more is spent.
    if (!spendOrderOpen(current)) {
      if (!spent) return refuse(loc`The roller took this spend order back.`);
      reason = "withdrawn";
      break;
    }
    const next = spendOrderStep({
      total: current.effectiveTotal,
      dc,
      spent,
      limit,
      die: actor.system?.actionDice?.die,
      available: actor.system?.actionDice?.value
    });
    if (next.step === "stop") {
      reason = next.reason;
      break;
    }
    // The same choices a pressed boost makes for this character (a Schemer's Calculating, the opening round).
    const result = await actor.boostCheck(message, { ...boostInput(), count: 1 });
    if (!result || result.requested) {
      reason = "refused";
      break;
    }
    spent++;
  }
  // A take-back that landed during the last die stays recorded as the roller's.
  if (!message.flags.spycraft2.spendOrderState)
    await message.update({ "flags.spycraft2.spendOrderState": { dc, spent, reason, at: Date.now() } });
  ui.notifications?.info?.(
    countNoun(
      spent,
      loc`Spend order: 1 action die spent; ${REASONS[reason]()}.`,
      loc`Spend order: ${spent} action dice spent; ${REASONS[reason]()}.`
    )
  );
  return { spent, reason };
}

/** The roller takes their order back before the GC applies it. */
export async function withdrawSpendOrder(message) {
  const check = message?.flags?.spycraft2;
  if (!message?.isAuthor || !spendOrderOpen(check)) return refuse(loc`This roll has no spend order of yours waiting.`);
  await message.update({ "flags.spycraft2.spendOrderState": { cancelled: true, at: Date.now() } });
  return true;
}
