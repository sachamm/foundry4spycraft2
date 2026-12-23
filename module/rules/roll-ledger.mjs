import { resolveSkillResult } from "./checks.mjs";
import { triumphAt } from "./check-candidates.mjs";
import { actionDieBoostResult } from "./action-dice.mjs";
import { missingRollBenefit, paymentIdValid } from "./action-die-payments.mjs";
import { actionDicePoolFingerprint } from "./bonus-pools.mjs";
import { Refusal } from "../error-notices.mjs";
import { loc } from "../i18n.mjs";

const payments = actor => actor?.flags?.spycraft2?.actionDiePayments ?? {};
const ordinary = row => row.payments?.find(p => !p.bonusPoolId)?.count ?? 0;
export const rollEntries = actor =>
  Object.values(payments(actor)).filter(
    row => row?.ledger === 1 && row.actorUuid === actor.uuid && paymentIdValid(row.id)
  );
export const chargedDice = (actor, patch) =>
  Object.values(payments(actor))
    .map(row => patch?.["flags.spycraft2.actionDiePayments." + row?.id] ?? row)
    .filter(r => r?.ledger === 1 && paymentIdValid(r.id))
    .reduce((n, row) => n + (!row.legacyReserved && ["spent", "reviewed"].includes(row.state) ? ordinary(row) : 0), 0);

// Only non-roll updates change the base and its checkpoint. Copies retain the original
// debits even though those historical cards still belong to the original character.
export function rollBalance(actor, value) {
  const included = actor.flags?.spycraft2?.rollDicePaid;
  return value + (Number.isSafeInteger(included) ? included : 0) - chargedDice(actor);
}
export function rollRecord(
  actor,
  message,
  quote,
  { purpose, details = {}, faces = [], plan, group, id, recipient = actor }
) {
  id ??= globalThis.foundry?.utils?.randomID?.() ?? globalThis.crypto.randomUUID();
  const check = message.flags.spycraft2;
  const record = {
    id,
    ledger: 1,
    group: group ?? id,
    actorUuid: actor.uuid,
    messageUuid: message.uuid ?? message.id ?? "",
    userId:
      message.blind && plan
        ? (message.author?.id ?? globalThis.game?.user?.id ?? "")
        : (globalThis.game?.user?.id ?? ""),
    at: Date.now(),
    session: String(actor.usagePeriods?.session ?? "initial"),
    storySceneId: String(actor.usagePeriods?.scene ?? "initial"),
    state: "spent",
    purpose,
    ...(purpose === "Critical activation"
      ? { awaitingCard: "criticalActivation" }
      : ["Generous", "Generous receiver surcharge"].includes(purpose)
        ? { awaitingCard: "generousBoost" }
        : {}),
    details: message.blind
      ? Object.fromEntries(Object.entries(details).filter(([key]) => key !== "evidenceBefore"))
      : details,
    count: quote.cost,
    payments: quote.payments,
    allocations: quote.allocations,
    faces
  };
  if (plan) {
    const { rolls, count, calculating, intelligence, bonusEach, wellRounded, betterLuck, bonusPoolId, die } = plan;
    // A later boost can rely on a surcharge paid by a different group, including a Generous donation.
    record.surchargeGroups = rollEntries(recipient)
      .filter(
        r =>
          r.messageUuid === record.messageUuid &&
          r.state === "spent" &&
          r.details?.benefit === "checkBoost" &&
          r.details.surcharge > 0 &&
          r.group !== record.group
      )
      .map(r => r.group);
    record.plan = {
      rolls,
      count,
      calculating,
      intelligence,
      bonusEach,
      wellRounded,
      betterLuck,
      bonusPoolId: bonusPoolId ?? "",
      die
    };
    record.base = check.rollSpendBase ?? {
      bonusBoosts: check.bonusBoosts ?? [],
      requiredBonusSpent: !!check.requiredBonusSpent,
      boostTotal: check.boostTotal ?? 0,
      boostSpent: check.boostSpent ?? 0,
      wellRoundedBoosts: check.wellRoundedBoosts ?? 0,
      betterLuckRefunds: check.betterLuckRefunds ?? []
    };
  }
  return record;
}
export function rollPatch(actor, row, voiding = false) {
  const patch = {
    ["flags.spycraft2.actionDiePayments." + row.id]: voiding
      ? { ...row, state: "void", voidedBy: globalThis.game?.user?.id ?? "" }
      : row
  };
  for (const p of row.payments) {
    const pool = actor.system.bonusActionDice?.[p.bonusPoolId];
    if (p.bonusPoolId && (!paymentIdValid(p.bonusPoolId) || actionDicePoolFingerprint(pool) !== p.poolFingerprint))
      throw new Refusal(loc`The bonus grant changed. Review its current balance.`);
    if (p.bonusPoolId) {
      const after = pool.remaining + (voiding ? 1 : -1) * p.count;
      if (after > pool.granted) throw new Refusal(loc`The bonus grant changed. Review its current balance.`);
      if (after < 0) throw new Refusal(loc`Not enough dice remain in a selected payment source.`);
      if (!voiding) p.afterBalance = after;
      patch["system.bonusActionDice." + p.bonusPoolId + ".remaining"] = after;
    }
  }
  return patch;
}

export const cardActors = check =>
  new Set([
    check.actorUuid,
    check.generousBoost?.donorUuid,
    check.criticalActivation?.payerUuid,
    ...Object.values(check.rollPayers ?? {})
  ]);
export function cardEntries(message, resolve = globalThis.fromUuidSync) {
  const check = message.flags?.spycraft2;
  const key = message.uuid ?? message.id;
  if (!key || !check?.actorUuid || !resolve) return [];
  const ids = cardActors(check);
  const rows = [];
  for (const uuid of ids) {
    if (!uuid || uuid === "GC") continue;
    const actor = resolve(uuid);
    for (const entry of rollEntries(actor)) {
      if (entry.messageUuid !== key) continue;
      if (
        uuid !== check.actorUuid &&
        entry.id !== check.generousBoost?.paymentReceiptId &&
        entry.id !== check.criticalActivation?.paymentReceiptId &&
        check.rollPayers?.[entry.id] !== uuid
      )
        continue;
      rows.push({ actor, entry });
    }
  }
  return rows;
}
export function projectBoosts(check, rows) {
  const boosts = rows
    .filter(
      r =>
        r.plan &&
        !missingRollBenefit(r, check) &&
        Array.isArray(r.faces) &&
        r.faces.length === r.plan.rolls &&
        r.faces.every(Number.isFinite)
    )
    .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  if (!boosts.length) return check;
  const base = check.rollSpendBase ?? boosts[0].base;
  let next = { ...check, ...base, rollSpendBase: base, lastBoostPayment: null };
  const applied = boosts.filter(r => r.state === "spent" || (r.state === "reviewed" && r.benefitRemains === true));
  for (const row of applied) {
    next = { ...next, ...actionDieBoostResult(next, row.plan, row.faces), lastBoostDice: row.faces };
    if (row.purpose !== "Check boost") continue;
    const { bonusPoolId: poolId, die, count } = row.plan;
    if (poolId) {
      const payment = row.payments.find(p => p.bonusPoolId === poolId);
      next.bonusBoosts = [...(next.bonusBoosts ?? []), { poolId, die, count, label: payment?.label }];
      if (check.requiredBonusPoolId === poolId) {
        const usesPool = r => r.plan.bonusPoolId === poolId && r.purpose === "Check boost";
        const first = boosts.find(usesPool).payments.find(p => p.bonusPoolId === poolId);
        next.requiredBonusSpent =
          applied.filter(usesPool).reduce((n, r) => n + r.plan.count, 0) === first.afterBalance + first.count;
      }
    }
    next.lastBoostPayment = {
      id: row.id,
      bonusPoolId: row.plan.bonusPoolId,
      die: row.plan.die,
      count: row.plan.count,
      surcharge: row.details.surcharge ?? 0,
      totalCost: row.count,
      allocations: row.allocations
    };
  }
  if (!applied.length) {
    const result = actionDieBoostResult(next, { rolls: 0, count: 0, bonusEach: 0 }, []);
    next = { ...next, ...result, lastBoostDice: [], lastBoostPayment: null };
  }
  if (typeof check.successConfirmed === "boolean") {
    const adjudicated = resolveSkillResult(check.rawTotal, check.naturalDie, {
      cap: next.boostCap,
      threat: check.threat ?? 0,
      actionDieBonus: next.boostTotal,
      succeeded: check.successConfirmed,
      triumphAt: triumphAt(check),
      ceiling: check.resultCeiling ?? null
    });
    next.effectiveTotal = adjudicated.total;
    next.capped = adjudicated.limited;
  }
  return { ...next, triumphed: check.triumphed };
}
export function projectedCard(message) {
  const check = message?.flags?.spycraft2;
  return check
    ? projectBoosts(
        check,
        cardEntries(message).map(r => r.entry)
      )
    : check;
}

// Encode legacy balance writes before schema cleaning and diffing, even when
// the stored value remains zero while a credit reduces the outstanding debt.
export function encodeRollBalance(actor, changes) {
  const path = "system.actionDice.value",
    paid = "flags.spycraft2.rollDicePaid";
  if (changes[paid] !== undefined || changes.flags?.spycraft2?.rollDicePaid !== undefined) return changes;
  const raw = changes[path] ?? changes.system?.actionDice?.value,
    value = typeof raw === "string" && raw.trim() ? Number(raw) : raw;
  if (!Number.isSafeInteger(value)) return changes;
  const next = { ...changes, [paid]: chargedDice(actor, changes) + Math.min(0, value) };
  if (changes[path] !== undefined) next[path] = Math.max(0, value);
  else next.system = { ...changes.system, actionDice: { ...changes.system.actionDice, value: Math.max(0, value) } };
  return next;
}
