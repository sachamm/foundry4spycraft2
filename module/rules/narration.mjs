import { checkCandidates, errorDecisionPending, rollEvidence } from "./outcomes.mjs";
import { loc } from "../i18n.mjs";
import { automaticSkillSuccessSources } from "./class-checks.mjs";
import { spendOrderApplying, spendOrderOpen } from "./action-dice.mjs";
import { heldNow, heldTimeLeft } from "./held-clock.mjs";

/** A standing spend order not yet settled: still waiting for the DC, or being applied by the GC now. */
const spendOrderWaiting = check => spendOrderOpen(check) || spendOrderApplying(check);

/**
 * A plain skill check or attack stays open until the GC narrates its outcome (p.61: action dice can be spent on it
 * until then). The roller marks it as done instead of closing it. Cards with a step of their own after closing (gear
 * acquisition, a damage save, a restraint escape) keep the roller's Finish, and so does a result no die can change
 * (taken 10 or 20, or one that allows no action dice).
 */
export const narratedCard = check =>
  ["skill", "attack"].includes(check?.checkKind) &&
  check.actionDiceAllowed !== false &&
  (check.checkMethod ?? "roll") === "roll" &&
  !check.gearAttempt &&
  !check.damageSave &&
  !check.restraintEscape;

/**
 * A secret roll's roller may spend action dice on it (p.61) and mark it done, and sees nothing else. Their spend goes
 * to the GC's client as a request (applySecretBoosts), so no button, refusal or wait on their side depends on the
 * hidden result: an opponents' error decision, a hidden miss or a cap is met there, not shown to them.
 */
export const SECRET_ROLL_CONTROLS = new Set(["boostControl", "finishControl"]);

/**
 * The card as its roller may see it: the settled outcome taken away (a critical failure, a confirmation, a hit or
 * miss), so a dialog built from it (funding choices, say) shows the same whatever the GC has decided.
 */
// What the GC decides from a result after it is rolled; a secret roll's roller never sees any of it.
const HIDDEN_DECISIONS = Object.freeze({
  criticalFailure: false,
  criticalSuccess: false,
  successConfirmed: null,
  errorConfirmed: false,
  threatConfirmed: false,
  attackResolution: null,
  opposed: null,
  criticalActivation: null,
  errorActivationDeclined: false
});

export function secretPlayerView(message) {
  const check = message?.flags?.spycraft2 ?? {};
  return {
    uuid: message?.uuid,
    id: message?.id,
    blind: true,
    flags: {
      spycraft2: {
        ...check,
        ...HIDDEN_DECISIONS
      }
    }
  };
}

/** Why the roller cannot ask for a spend on this secret card, judged only on what they can see, or null. */
export function secretBoostRefusal(actor, message) {
  const check = message?.flags?.spycraft2;
  if (!actor?.isOwner || actor.type !== "agent") return loc`You must own the agent spending action dice.`;
  if (!check || check.actorUuid !== actor.uuid || !message.isAuthor) return loc`Choose a logged roll you made.`;
  if (check.resolved || check.superseded) return loc`This result is already narrated or replaced.`;
  if (check.actionDiceAllowed === false) return loc`No action dice can be spent on this roll.`;
  return null;
}

/**
 * The choices a secret spend request may carry: what the boost dialog offers, nothing else. The GC's client makes the
 * spend, so anything more written on the card by hand is dropped rather than run with the GC's authority.
 */
const SECRET_INPUT_KEYS = ["count", "bonusPoolId", "surchargeBonusPoolId", "openingRound", "calculating"];
export function secretBoostInput(input = {}) {
  const kept = {};
  for (const key of SECRET_INPUT_KEYS) {
    const value = input[key];
    if (key === "count") kept.count = Math.max(1, Math.floor(Number(value) || 1));
    else if (typeof value === "string" || typeof value === "boolean") kept[key] = value;
  }
  for (const [key, value] of Object.entries(input))
    if (key.startsWith("surchargePart__") && ["string", "number"].includes(typeof value)) kept[key] = value;
  return kept;
}

/** The spends a roller left on their secret card for the GC's client to make, oldest first. */
export const secretBoostRequests = check =>
  Object.entries(check?.secretBoostRequests ?? {})
    .filter(([, request]) => request && typeof request === "object")
    .map(([id, request]) => ({ id, ...request }))
    .sort((a, b) => (a.at ?? 0) - (b.at ?? 0));

/**
 * The roller has asked the GC to activate their critical (requestCriticalReview in module/apps/gc/npc-card-dice.mjs)
 * and the request is still waiting for the GC's review. `now` is on the server's clock, as the request's time is.
 */
export const criticalAsked = (check, now = heldNow()) =>
  check?.criticalRequest?.state === "waiting" &&
  heldTimeLeft(check.criticalRequest.expiresAt, now) &&
  !check.criticalSuccess &&
  !check.criticalFailure;

/**
 * The roller's done mark records the result it was given for, so a boost or reroll afterwards takes it away by
 * itself: the GC never sees "done" on a result the roller has not looked at.
 */
// The mark is bound to the roll as the roller has it (dice, boosts, total), not to what the GC decides from it: a
// confirmation or a critical the GC records neither takes the mark away nor, on a secret roll, shows through it.
const rollerEvidence = check => rollEvidence({ ...check, ...HIDDEN_DECISIONS });
export const happyMark = check => rollerEvidence(check);
export const markedHappy = check => typeof check?.happy === "string" && check.happy === rollerEvidence(check);

/**
 * The fields a check had when it was posted (rolls.mjs records them as `postedKeys`). Anything a rule writes on the
 * card afterwards is treated as settled from its result, whatever the rule calls it, unless it is one of the card's
 * own action-die or narration fields below. Unknown means settled: a missed name keeps the card narrated rather than
 * letting a boost change a result something depends on.
 */
export const postedKeys = check =>
  Object.keys(check ?? {}).filter(key => check[key] !== null && check[key] !== undefined && check[key] !== false);

/** What spending action dice on the card, and the done / narrate / reopen steps, write on it. */
const CARD_STATE_KEYS = new Set([
  // A boost (actionDieBoostResult, boostCheck, paid and Generous boosts, a GC die on an NPC card).
  "added",
  "replaced",
  "boostTotal",
  "boostSpent",
  "boostCap",
  "wellRoundedBoosts",
  "betterLuckRefunds",
  "effectiveTotal",
  "capped",
  "potentialTriumph",
  "triumphed",
  "rollSpendBase",
  "rollPayers",
  "lastVoidedSpend",
  "lastBoostPayment",
  "lastBoostDice",
  "bonusBoosts",
  "requiredBonusSpent",
  "generousBoost",
  "gcBoosts",
  "errorActivationDeclined",
  "flawlessSearch",
  "automaticSkillSuccess",
  // The card's own state.
  "postedKeys",
  "secretBoostRequests",
  "criticalRequest",
  "opponentCriticalAsk",
  "spendOrderState",
  "resourceLock",
  "happy",
  "closedBy",
  "keptOpen",
  "reopenRequest",
  "resolved",
  "narrated"
]);

/** The first field written on the card after it was posted that is not its own action-die or narration state. */
const laterField = check => {
  if (!Array.isArray(check.postedKeys)) return "postedKeys";
  const posted = new Set(check.postedKeys);
  return postedKeys(check).find(key => !posted.has(key) && !CARD_STATE_KEYS.has(key)) ?? null;
};

/** Another card that names this one (an opposed comparison, a Feint or trip, a directed benefit...) uses its result. */
export const usedElsewhere = (message, messages = globalThis.game?.messages ?? []) => {
  const ids = [message?.uuid, message?.id].filter(Boolean);
  if (!ids.length) return false;
  // A Foundry Collection and a Map both list their cards through values().
  const list =
    typeof messages?.values === "function" ? [...messages.values()] : Array.isArray(messages) ? messages : [];
  for (const other of list) {
    if (other === message || (other.id && other.id === message.id)) continue;
    const flags = other.flags?.spycraft2;
    // A card this one replaced names it only as its replacement (superseded, bonusTransferredTo): nothing depends on
    // that, and a replaced card settles nothing further.
    if (
      !flags ||
      flags.superseded ||
      (flags.boostReceipt === message.id && flags.boostReceipt && Object.keys(flags).length === 1)
    )
      continue;
    const text = JSON.stringify(flags);
    if (ids.some(id => text.includes(id))) return true;
  }
  return false;
};

/**
 * Why the GC cannot open a narrated card again, or null. Only a card the GC closed with Narrate qualifies, and only
 * while nothing has been settled from its result: a hit or miss, an opposed comparison, a confirmed threat or error,
 * an activated critical, a Better Luck refund, damage, any field a rule wrote on the card after it was posted, or
 * another card that refers to it. Opening such a card would let a boost change a result that something already
 * depends on. An attack records its hit or miss before it is narrated, so in practice only attacks with no single
 * Defense to resolve (a strafe) can be reopened.
 * @param {object} check
 * @param {ChatMessage} [message]  when given, other chat cards are searched for a reference to this one
 */
export function reopenBlocked(check, message = null) {
  if (!check?.resolved || !check.narrated || check.superseded || !narratedCard(check))
    return loc`Only a result the GC narrated can be reopened.`;
  if (
    check.attackResolution ||
    check.opposed?.outcome ||
    typeof check.successConfirmed === "boolean" ||
    check.criticalSuccess ||
    check.criticalFailure ||
    check.betterLuckRefunded ||
    check.damageApplicationStarted ||
    check.coverDamageFrozen ||
    laterField(check) ||
    (message && usedElsewhere(message))
  )
    return loc`Something has already been settled from this result, so it stays narrated.`;
  return null;
}

/**
 * The opponents are still deciding on this roll's error (p.62), so a player's spend waits for them. Once the error has
 * been activated as a critical failure the decision is over: a spend is then judged as usual, not held.
 */
export const errorDecisionOpen = check => !check?.criticalFailure && errorDecisionPending(check ?? {});

/** The roller asked the GC to open this narrated card again, and the GC has not answered yet. */
export const reopenAsked = check =>
  !!check?.reopenRequest && !!check.resolved && !!check.narrated && !check.superseded && !reopenBlocked(check);

/**
 * An attack with nothing left to do on its card: it hit, a damage card answers every hit (so no die can be spent on
 * it and no critical activated, p.61), and no request, error decision, cover review or outcome still waits. Such a
 * card closes by itself (module/apps/auto-close.mjs). `damageCards` is how many damage cards name this attack.
 */
export function attackDamageDone(check, damageCards) {
  if (!check || check.checkKind !== "attack" || !narratedCard(check) || check.resolved || check.superseded)
    return false;
  if (check.attackResolution?.hit !== true || check.npcDefensePending) return false;
  if (!(damageCards >= Math.max(1, Number(check.attackResolution.hits) || 1))) return false;
  if (secretBoostRequests(check).length || errorDecisionOpen(check) || criticalAsked(check)) return false;
  if (check.coverAwaiting && check.coverInterception?.state !== "complete") return false;
  if (check.requiredBonusPoolId && !check.requiredBonusSpent) return false;
  if (typeof check.successConfirmed === "boolean") return true;
  const candidates = checkCandidates(check);
  return !(check.takedown || check.damageSave || candidates.error || candidates.threat || candidates.triumph);
}

/**
 * A card the GC can narrate along with others, with no question left to ask: a skill check its roller has marked done,
 * with no spend waiting, no error decision open and no threat, error, Triumph or class-feature outcome still to
 * confirm. Attacks are left to their own card, where hit, damage and criticals are settled. The roller's actor is
 * needed: a card whose actor is gone cannot be narrated in bulk. `marked: false` asks the same of a card whose roller
 * has not marked it (a card closing by itself, module/apps/auto-close.mjs).
 */
export function narrateReady(check, actor, { marked = true } = {}) {
  if (!check || !actor || !narratedCard(check) || check.checkKind !== "skill") return false;
  if (check.resolved || check.superseded) return false;
  if (
    (marked && !markedHappy(check)) ||
    secretBoostRequests(check).length ||
    errorDecisionOpen(check) ||
    criticalAsked(check) ||
    spendOrderWaiting(check)
  )
    return false;
  // A compulsory class bonus die still to spend holds the card; once the pool is spent out it no longer does.
  if ((check.requiredBonusPoolId && !check.requiredBonusSpent) || check.takedown) return false;
  if (typeof check.successConfirmed === "boolean") return true;
  const candidates = checkCandidates(check);
  return !(
    check.damageSave ||
    candidates.error ||
    candidates.threat ||
    candidates.triumph ||
    automaticSkillSuccessSources(actor.system ?? {}, check).length
  );
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const plainText = html =>
  String(html ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, name) => {
      if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? entity;
      const code = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
    })
    .replace(/\s+/g, " ")
    .trim();

/**
 * The GC's list of rolls still open for narration, newest first: who rolled, what, and where each one stands. Only the
 * newest cards are looked at; only those are copied out of the log.
 */
export function openRolls(
  messages,
  { limit = 12, scan = 300, actorOf = uuid => globalThis.fromUuidSync?.(uuid) } = {}
) {
  const rows = [],
    list = Array.isArray(messages?.contents)
      ? messages.contents
      : Array.isArray(messages)
        ? messages
        : [...(messages ?? [])],
    all = list.slice(-scan);
  for (let index = all.length - 1; index >= 0; index--) {
    const message = all[index];
    const check = message?.flags?.spycraft2;
    // A narrated card comes back into the list while its roller's request to reopen it waits.
    const reopen = reopenAsked(check);
    if (!check?.actorUuid || !narratedCard(check) || check.superseded || (check.resolved && !reopen)) continue;
    rows.push({
      id: message.id,
      name: message.speaker?.alias ?? message.alias ?? "",
      what: plainText(check.baseFlavor) || (check.checkKind === "attack" ? loc`Attack` : loc`Skill check`),
      blind: !!message.blind,
      happy: markedHappy(check),
      waiting: secretBoostRequests(check).length > 0 || spendOrderWaiting(check),
      critical: criticalAsked(check),
      reopen,
      ready: narrateReady(check, actorOf(check.actorUuid))
    });
    if (rows.length >= limit) break;
  }
  return rows;
}
