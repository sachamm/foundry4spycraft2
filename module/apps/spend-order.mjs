import { projectedCard } from "../rules/roll-ledger.mjs";
/**
 * The roller's standing order on a skill check ("spend up to N action dice if needed", module/rules/action-dice.mjs).
 * The GC, who knows the DC, applies it from the card: the roller's dice are spent one at a time through the usual
 * boost, so every die rolls, explodes and is paid exactly as a pressed boost would be. Nothing is held while the order
 * waits, and the roller can take it back until it is applied.
 */
import { spendOrderApplying, spendOrderLimit, spendOrderOpen, spendOrderStep } from "../rules/action-dice.mjs";
import { errorDecisionOpen } from "../rules/narration.mjs";
import { refuse } from "../error-notices.mjs";
import { shakenRules } from "../rules/shaken.mjs";
import { deletionEntry } from "../rules/record-patch.mjs";
import { paidBoostSurcharge } from "../rules/boost-payments.mjs";
import { systemDialog } from "./dialog-theme.mjs";
import { countNoun, loc } from "../i18n.mjs";

const REASONS = {
  reached: () => loc`the total reached the DC`,
  used: () => loc`the order was used up`,
  "out of reach": () => loc`the dice left could not reach the DC`,
  withdrawn: () => loc`the roller took the order back`,
  claimed: () => loc`another GC took the order over`,
  closed: () => loc`the card was narrated or replaced`,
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
    // An empty field is no DC: it must not count as 0 and use the order up.
    dc = String(input.dc ?? "").trim() === "" ? NaN : Number(input.dc);
  }
  if (!Number.isFinite(dc)) return refuse(loc`Enter the DC to apply the spend order against.`);
  // The DC dialog may have stayed open a while: the order and the error decision are judged again now.
  if (!spendOrderOpen(message.flags.spycraft2)) return refuse(loc`The roller took this spend order back.`);
  if (errorDecisionOpen(message.flags.spycraft2)) return refuse(loc`Settle the opponents' error decision first.`);
  // One application at a time: a second press, here or on another GC's client, finds the order claimed.
  if (applying.has(message.id)) return refuse(loc`This spend order is already being applied.`);
  // A claim that lapsed part way (the GC's client closed) left its progress behind: the order resumes from there.
  const before = message.flags.spycraft2.spendOrderState;
  const resumed = before?.phase === "applying" ? Math.max(0, Math.trunc(Number(before.spent)) || 0) : 0;
  const token = globalThis.foundry?.utils?.randomID?.() ?? `order-${Date.now()}-${Math.random()}`;
  applying.add(message.id);
  try {
    // Foundry merges an object written over an object, so the state is told apart by `phase`, which every write
    // sets: keys left over from an earlier phase mean nothing.
    await message.update({
      "flags.spycraft2.spendOrderState": { phase: "applying", token, dc, spent: resumed, at: Date.now() }
    });
    const ours = () => {
      const state = message.flags.spycraft2.spendOrderState;
      return state?.phase === "applying" && state.token === token;
    };
    // Two GCs may have claimed at the same moment: the later claim stands, and reaches both before anything is paid.
    if (spendOrderTiming.settle) await new Promise(resolve => setTimeout(resolve, spendOrderTiming.settle));
    if (!ours()) return refuse(loc`This spend order is already being applied.`);
    const lost = () => (message.flags.spycraft2.spendOrderState?.phase === "cancelled" ? "withdrawn" : "claimed");
    // Shaken (p.342) adds dice to a check's boosts once: what is still owed counts toward the order too.
    let surcharged = 0;
    const owed = () =>
      Math.max(
        0,
        (shakenRules(actor.actionDiceFundingSystem ?? actor.system ?? {}).extraDice ?? 0) -
          Math.max(paidBoostSurcharge(actor, message), surcharged)
      );
    let spent = resumed,
      reason;
    for (;;) {
      const current = projectedCard(message);
      // Taken back between dice, or the card narrated or replaced meanwhile: nothing more is spent.
      if (!ours()) {
        reason = lost();
        break;
      }
      if (current.resolved || current.superseded) {
        reason = "closed";
        break;
      }
      const extra = owed();
      const next = spendOrderStep({
        total: current.effectiveTotal,
        dc,
        spent: 0,
        limit: limit - spent - extra,
        die: actor.system?.actionDice?.die,
        available: (Number(actor.system?.actionDice?.value) || 0) - extra
      });
      if (next.step === "stop") {
        reason = next.reason;
        break;
      }
      // The same choices a pressed boost makes for this character (a Schemer's Calculating, the opening round).
      // Progress is recorded before the dice are paid, so an interrupted run can never spend past the order. Only
      // the count and the time are written (keeping a slow run's claim alive): a take-back or another claim that
      // landed meanwhile keeps its phase and token.
      const each = 1 + extra;
      await message.update({ "flags.spycraft2.spendOrderState": { spent: spent + each, at: Date.now() } });
      if (!ours()) {
        reason = lost();
        break;
      }
      let result = null;
      try {
        result = await actor.boostCheck(message, { ...boostInput(), count: 1 });
      } catch (error) {
        // A spend that fails part way ends the run here, with what was spent recorded, not a claim left behind.
        console.error(error);
      }
      if (!result || result.requested) {
        reason = "refused";
        break;
      }
      spent += each;
      surcharged += extra;
    }
    const fresh = spent - resumed;
    if (ours()) {
      // Nothing spent because of something the GC can clear: the order stays waiting for another try.
      if (!spent && (reason === "unknown" || reason === "refused"))
        await message.update(Object.fromEntries([deletionEntry("flags.spycraft2.spendOrderState")]));
      else
        await message.update({
          "flags.spycraft2.spendOrderState": { phase: "applied", dc, spent, reason, at: Date.now() }
        });
    }
    ui.notifications?.info?.(
      countNoun(
        fresh,
        loc`Spend order: 1 action die spent; ${REASONS[reason]()}.`,
        loc`Spend order: ${fresh} action dice spent; ${REASONS[reason]()}.`
      )
    );
    return { spent: fresh, reason };
  } finally {
    applying.delete(message.id);
  }
}
const applying = new Set();
/** How long a fresh claim waits for a rival claim to arrive before the first die is paid. */
export const spendOrderTiming = { settle: 750 };

/** The roller takes their order back before the GC applies it. */
export async function withdrawSpendOrder(message) {
  const check = message?.flags?.spycraft2;
  // Also while the GC is applying it: the dice already rolled stand, and no more are spent.
  if (!message?.isAuthor || !(spendOrderOpen(check) || spendOrderApplying(check)))
    return refuse(loc`This roll has no spend order of yours waiting.`);
  await message.update({ "flags.spycraft2.spendOrderState": { phase: "cancelled", at: Date.now() } });
  return true;
}
