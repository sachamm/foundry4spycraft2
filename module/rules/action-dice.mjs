import { campaignTriumphXPPercent } from "./campaign-rules.mjs";
import { actionDieTerm } from "./action-die-formula.mjs";
import { triumphAt } from "./check-candidates.mjs";
import { rollPipeline } from "./roll-pipeline.mjs";
import { shakenRules } from "./shaken.mjs";
import { errorDecisionPending } from "./check-candidates.mjs";
import { resolveSkillResult } from "./checks.mjs";
import { trademarkBoost } from "./favored-gear.mjs";
import { loc } from "../i18n.mjs";
import { crossroadsMissionXPPolicy, crossroadsMissionXPBonus } from "./crossroads-xp.mjs";
import { Refusal } from "../error-notices.mjs";
/** Companion exceptions concern newly gained dice, not refreshing their allowed starting balance (pp.201,204). */
export const allowsAdditionalActionDice = system =>
  !["Animal Partner", "Personal Lieutenant"].includes(system?.companionOf?.feat);

/** Doubled-die abilities never exceed two dice per die spent (pp.29,62), including Card Shark p.202. */
export function actionDieBoostPlan(
  system,
  check,
  { count = 1, openingRound = false, calculating = false, errorDeclined = false } = {}
) {
  if (check.npcDefensePending || check.gcPostHitDefense)
    return {
      blocked: true,
      reason: loc`The attack has reached the GC's NPC Defense decision; its result is fixed.`
    };
  const shaken = shakenRules(system);
  if (shaken.needsReview || shaken.spendingForbidden)
    return {
      blocked: true,
      reason: shaken.needsReview
        ? loc`Review the paying character’s Shaken sources before boosting.`
        : loc`Shaken IV: no action dice may be spent at all (p.342).`
    };
  if (system.actionDieAwardReview?.needsReview)
    return { blocked: true, reason: loc`The GC must review the interrupted award before spending more action dice.` };
  const core = new Set(system.coreClassIds ?? []),
    kind = check.checkKind ?? "check",
    skillLike = ["skill", "knowledge"].includes(kind);
  if (!Number.isSafeInteger(count) || count < 1 || count > 100)
    return { blocked: true, reason: loc`Choose between 1 and 100 action dice.` };
  if (system.rollBonusPool && count > (system.actionDice?.value ?? 0))
    return { blocked: true, reason: loc`Not enough action dice remain.` };
  if (check.criticalFailure)
    return { blocked: true, reason: loc`An activated critical failure cannot be boosted (p.62).` };
  if (errorDecisionPending(check) && !errorDeclined)
    return {
      blocked: true,
      reason: loc`Opponents must decide whether to activate the error before you boost it (p.62).`
    };
  if (check.actionDiceAllowed === false || check.resolved)
    return { blocked: true, reason: loc`This result cannot be boosted, or its outcome has already been resolved.` };
  if (kind === "damage" && count + (check.boostSpent ?? 0) > 1)
    return { blocked: true, reason: loc`Only one action die may be spent to boost each damage result (p.61).` };
  const doubled =
    (system.activeFeatNames?.includes("Card Shark") &&
      kind === "skill" &&
      check.skillKey === "streetwise" &&
      check.checkId === "gambling") ||
    (core.has("soldier") && kind === "attack") ||
    (core.has("intruder") && skillLike && check.ability === "dex") ||
    (core.has("sleuth") && skillLike && ["cha", "wis"].includes(check.ability)) ||
    (core.has("snoop") && skillLike && ["int", "wis"].includes(check.ability)) ||
    (core.has("wheelman") &&
      kind === "skill" &&
      (check.checkId === "maneuver" || (check.skillKey === "mechanics" && check.checkId === "repair"))) ||
    (core.has("brawler") && kind === "damage" && (check.unarmed || check.improvised)) ||
    (core.has("counterterrorist") &&
      openingRound &&
      ["attack", "skill", "knowledge", "damage", "save"].includes(kind)) ||
    trademarkBoost(system, check);
  const rolls = count * (doubled ? 2 : 1),
    die = system.actionDice?.die ?? 4,
    explodeAt = system.actionDice?.explodeAt ?? die;
  return {
    blocked: false,
    count,
    rolls,
    die,
    explodeAt,
    bonusEach: system.actionDice?.bonus ?? 0,
    calculating:
      calculating &&
      core.has("schemer") &&
      (kind === "skill" ||
        kind === "attack" ||
        kind === "check" ||
        kind === "ability" ||
        kind === "knowledge" ||
        kind === "save" ||
        kind === "damage"),
    intelligence: system.abilities?.int?.mod ?? 0,
    formula: Array(rolls)
      .fill(actionDieTerm(die, explodeAt, system.actionDice))
      .join(" + "),
    wellRounded: system.activeFeatNames?.some(name => name.replaceAll("-", " ") === "Well Rounded") && kind === "skill",
    // Better Luck Next Time, p.189: a single boosting die on a skill check or save that rolls a natural 1 comes back.
    betterLuck: system.activeFeatNames?.includes("Better Luck Next Time") === true && ["skill", "save"].includes(kind)
  };
}
export function actionDieBoostResult(check, plan, dieResults) {
  const values = dieResults.map(Number);
  if (values.length !== plan.rolls || values.some(value => !Number.isFinite(value)))
    throw new Refusal(loc`One result is required for each action die rolled.`);
  let replaced = false;
  if (plan.calculating) {
    const lowest = Math.min(...values);
    if (plan.intelligence > lowest) {
      values[values.indexOf(lowest)] = plan.intelligence;
      replaced = true;
    }
  }
  const added = values.reduce((sum, value) => sum + value + plan.bonusEach, 0),
    boostTotal = (check.boostTotal ?? 0) + added;
  const wellRoundedBoosts = (check.wellRoundedBoosts ?? 0) + (plan.wellRounded ? 1 : 0);
  const cap = check.cap == null ? null : Math.max(check.cap, Math.min(60, check.cap + 10 * wellRoundedBoosts));
  const resolved = resolveSkillResult(check.rawTotal, check.naturalDie, {
    cap,
    threat: check.threat ?? 0,
    actionDieBonus: boostTotal,
    triumphAt: triumphAt(check),
    ceiling: check.resultCeiling ?? null
  });
  const naturalOne = plan.betterLuck === true && plan.count === 1 && plan.rolls === 1 && Number(dieResults[0]) === 1;
  return {
    added,
    boostTotal,
    ...(naturalOne
      ? {
          betterLuckRefunds: [
            ...(check.betterLuckRefunds ?? []),
            { bonusPoolId: plan.bonusPoolId ?? "", die: plan.die }
          ]
        }
      : {}),
    boostSpent: (check.boostSpent ?? 0) + plan.count,
    wellRoundedBoosts,
    effectiveTotal: resolved.total,
    capped: resolved.limited,
    potentialTriumph: ["skill", "knowledge", "attack"].includes(check.checkKind) && resolved.triumph,
    triumphed: false,
    replaced,
    boostCap: cap
  };
}

/** Generous uses one donor die and donor modifiers, once per target roll (p.39). */
export function generousBoostPlan(
  donor,
  check,
  { teammate = false, perceivedAtRoll = false, errorDeclined = false, calculating = false, sameActor = false } = {}
) {
  if (!donor.coreClassIds?.includes("pointman"))
    return { blocked: true, reason: loc`The donor must possess the Generous core ability.` };
  if (sameActor || !teammate || !perceivedAtRoll)
    return { blocked: true, reason: loc`Choose a teammate who could see or hear the donor when this roll was made.` };
  if (check.generousBoost)
    return {
      blocked: true,
      reason: loc`This roll has already benefited from Generous, even if another Pointman offers a die.`
    };
  const plan = actionDieBoostPlan(donor, check, { count: 1, errorDeclined, calculating });
  if (plan.blocked) return plan;
  // Generous explicitly uses one donor die; other doubled-die cores do not multiply it.
  return { ...plan, rolls: 1, formula: actionDieTerm(plan.die, plan.explodeAt, donor.actionDice), wellRounded: false };
}

/** Pointman Improved Fortune, p.41: distinct teammates stack with self, maximum three starting dice. */
export function pointmanLevel(actor) {
  if (
    actor?.type !== "agent" ||
    !actor.items?.some?.(item => item.type === "class" && item.system.identifier === "pointman")
  )
    return 0;
  return (actor.system.progression ?? []).filter(level => level.classId === "pointman").length;
}
export function improvedFortuneBonus(ownLevel = 0, teammates = []) {
  const amount = level => (level >= 20 ? 2 : level >= 10 ? 1 : 0),
    seen = new Set(),
    sources = [];
  if (amount(ownLevel)) sources.push({ name: "Own Improved Fortune", value: amount(ownLevel) });
  for (const ally of teammates) {
    if (!ally.id || seen.has(ally.id)) continue;
    seen.add(ally.id);
    const value = amount(ally.level);
    if (value) sources.push({ id: ally.id, name: ally.name ?? "Teammate", value });
  }
  const uncapped = sources.reduce((n, s) => n + s.value, 0);
  return { value: Math.min(3, uncapped), uncapped, sources };
}

/** p.189: apply Fortune Favors the Bold once at the time dice are gained. */
export function actionDiceGain(system, baseDie, count = 1) {
  if (![4, 6, 8, 10, 12].includes(baseDie) || !Number.isSafeInteger(count) || count < 1)
    throw new Refusal(loc`Choose a valid action-die type and positive whole-number count.`);
  const bold = system.activeFeatNames?.includes("Fortune Favors the Bold"),
    die = bold ? (baseDie === 12 ? 6 : baseDie + 2) : baseDie,
    units = count * (bold && baseDie === 12 ? 2 : 1);
  if (!Number.isSafeInteger(units)) throw new Refusal(loc`The gained dice exceed a safe whole number.`);
  return { die, units };
}

/** Ordinary GC awards, pp.63,397–398. Explicit bonus dice from abilities use their own rules. */
export function actionDieAwardPlan(
  system,
  { count = 1, careerDie = 4, reason = "", mission = "initial", session = "initial", id = "", at = 0 } = {}
) {
  if (system.companionOf?.feat === "Personal Lieutenant")
    throw new Refusal(loc`Personal Lieutenant cannot receive additional action dice.`);
  if (
    !Number.isSafeInteger(count) ||
    count < 1 ||
    ![4, 6, 8, 10, 12].includes(careerDie) ||
    !String(reason).trim() ||
    !id
  )
    throw new Refusal(loc`Enter a positive whole number of ordinary award dice and their reason.`);
  const { die, units } = actionDiceGain(system, careerDie, count);
  const value = (system.actionDice?.value ?? 0) + units;
  if (!Number.isSafeInteger(value)) throw new Refusal(loc`The awarded action-die balance exceeds a safe whole number.`);
  const key = encodeURIComponent(String(mission)).replaceAll(".", "%2E"),
    before = system.actionDieAwards?.[key];
  // A settlement reopened by Resume mission takes further awards; the next settlement pays the difference.
  if (system.missionXPRewards?.[key] && !system.missionXPRewards[key].reopened)
    throw new Refusal(
      loc`This mission’s XP was already settled. Start the next mission before recording further awards.`
    );
  if (before && before.mission !== String(mission))
    throw new Refusal(loc`The award ledger does not match this mission.`);
  const awarded = (before?.count ?? 0) + count;
  if (!Number.isSafeInteger(awarded)) throw new Refusal(loc`The award count exceeds a safe whole number.`);
  const event = {
    id,
    count,
    units,
    die,
    reason: String(reason).trim(),
    session: String(session),
    careerLevel: system.level ?? 0,
    at
  };
  return {
    key,
    value,
    die,
    units,
    gcGain: count,
    count,
    record: { ...(before ?? {}), mission: String(mission), count: awarded, events: [...(before?.events ?? []), event] }
  };
}
export function actionDieAwardSummary(system) {
  const key = encodeURIComponent(String(system.usagePeriods?.mission ?? "initial")).replaceAll(".", "%2E"),
    record = system.actionDieAwards?.[key];
  const reward = system.missionXPRewards?.[key],
    count = record?.count ?? 0;
  return {
    count,
    events: record?.events?.length ?? 0,
    baseXP: reward?.awardBaseBonus ?? 25 * Math.min(count, system.level ?? 0),
    settled: !!reward && !reward.reopened,
    totalXP: reward?.totalXP ?? 0
  };
}

/** User-confirmed precedence: p.440, rather than p.63's conflicting flat-XP examples. */
export function missionXPPlan(
  system,
  {
    baseXP = 0,
    threatLevel = 1,
    additionalXP = 0,
    modifierReason = "",
    missionCompleteConfirmed = false,
    mission = "initial",
    actorUuid = system.actorUuid,
    additionalExcludesCrossroads = false,
    at = 0,
    triumph = false,
    resettle = null
  } = {}
) {
  const level = system.level ?? 0;
  if (!Number.isSafeInteger(level) || level < 1 || level > 20)
    throw new Refusal(loc`Complete a Career Level 1–20 character before settling mission XP.`);
  if (
    ![baseXP, additionalXP].every(n => Number.isSafeInteger(n) && n >= 0) ||
    !Number.isSafeInteger(threatLevel) ||
    threatLevel < 1
  )
    throw new Refusal(loc`Enter nonnegative whole-number XP and a positive whole-number Threat Level.`);
  if (!missionCompleteConfirmed)
    throw new Refusal(loc`Confirm the mission has ended and all post-multiplier XP modifiers were reviewed.`);
  if (additionalXP && !String(modifierReason).trim())
    throw new Refusal(loc`Record the source of additional post-multiplier XP.`);
  const key = encodeURIComponent(String(mission)).replaceAll(".", "%2E");
  const previous = system.missionXPRewards?.[key] ?? null;
  // `resettle` (Wrap-up's Settle again): that one settlement settles again without being reopened first, so a
  // cancelled or lost prompt leaves nothing reopened.
  if (previous && !previous.reopened && !(resettle && previous.settlementId === resettle))
    throw new Refusal(loc`This mission’s XP was already settled.`);
  const count = system.actionDieAwards?.[key]?.count ?? 0;
  if (!Number.isSafeInteger(count) || count < 0) throw new Refusal(loc`Review the mission’s action-die award ledger.`);
  const crossroads = crossroadsMissionXPPolicy(system, { mission, actorUuid });
  if (crossroads.needsReview)
    throw new Refusal(loc`The GC must review which Crossroads XP benefit was eligible when this mission began.`);
  const awardBaseBonus = 25 * Math.min(count, level),
    combinedBase = baseXP + awardBaseBonus,
    multiplier = Math.min(level, threatLevel),
    coreXP = combinedBase * multiplier,
    crossroadsXP = crossroadsMissionXPBonus(coreXP, crossroads),
    triumphPercent = triumph ? campaignTriumphXPPercent() : 0,
    triumphXP = Math.ceil((coreXP * triumphPercent) / 100),
    totalXP = coreXP + triumphXP + crossroadsXP + additionalXP,
    previousTotalXP = previous ? Math.max(0, Number(previous.totalXP) || 0) : 0,
    gainedXP = totalXP - previousTotalXP,
    xp = (system.xp ?? 0) + gainedXP;
  if (![combinedBase, coreXP, totalXP, xp].every(Number.isSafeInteger))
    throw new Refusal(loc`The mission reward exceeds a safe whole number.`);
  if (crossroadsXP > 0 && additionalXP > 0 && additionalExcludesCrossroads !== true)
    throw new Refusal(
      loc`Confirm that other post-multiplier XP excludes the automatically calculated Crossroads bonus.`
    );
  return {
    key,
    xp,
    record: {
      mission: String(mission),
      level,
      threatLevel,
      baseXP,
      awardedDice: count,
      awardBaseBonus,
      combinedBase,
      multiplier,
      coreXP,
      ...(crossroads.source !== "no-xp-difference"
        ? { crossroads: { ...crossroads, bonusXP: crossroadsXP, rounding: "up" } }
        : {}),
      triumphPercent,
      triumphXP,
      crossroadsXP,
      additionalXP,
      modifierReason: String(modifierReason).trim(),
      totalXP,
      ...(previous ? { previousTotalXP, gainedXP } : {}),
      at,
      source: "p.440 (user-confirmed)"
    }
  };
}

// Recorded on the posted check as the roll was given them.
rollPipeline.register({ id: "actionDiceRecord", order: 9605, record: ["hailMary"] });

/**
 * A standing order on a skill check (the roll dialog's "spend up to N if needed"): once the GC knows the DC, the
 * roller's action dice are spent one at a time until the total reaches it, the order runs out, or the gap is too wide
 * for the dice left to close. Nothing is spent when the roll is made, so the order never holds anyone up.
 */
export const spendOrderLimit = check => {
  // A roll no action die can boost (Take 10, Take 20, a passive check) carries no order, whatever the dialog sent.
  if (check?.actionDiceAllowed === false || (check?.checkMethod ?? "roll") !== "roll") return 0;
  const n = Math.floor(Number(check?.spendUpTo) || 0);
  return n > 0 ? n : 0;
};

/** The order is still to be applied: set on an open roll, and neither applied nor taken back. */
export const spendOrderOpen = (check, now = Date.now()) =>
  spendOrderLimit(check) > 0 &&
  (!check.spendOrderState || spendOrderStale(check.spendOrderState, now)) &&
  !check.resolved &&
  !check.superseded;

/**
 * A GC's client claims the order while it applies it. A claim left behind (that client closed part way) lapses after
 * two minutes, so the order is never stuck: it can then be applied again or taken back.
 */
export const SPEND_ORDER_CLAIM_MS = 120000;
// Only a claim lapses: an applied or cancelled order is settled for good, whatever else its record still carries.
const spendOrderStale = (state, now) => state?.phase === "applying" && !(Number(state.at) > now - SPEND_ORDER_CLAIM_MS);

/** The order is being applied right now by a GC's client. */
export const spendOrderApplying = (check, now = Date.now()) =>
  check?.spendOrderState?.phase === "applying" && !spendOrderStale(check.spendOrderState, now);

/**
 * The next step of an order against `dc`: "spend" one more die, or "stop" with why. The order stops when the total
 * reaches the DC, when it is used up or the roller holds no more dice, or when even every die left showing twice its
 * size would fall short.
 */
export function spendOrderStep({ total, dc, spent, limit, die, available = Infinity }) {
  if (!Number.isFinite(total) || !Number.isFinite(dc)) return { step: "stop", reason: "unknown" };
  if (total >= dc) return { step: "stop", reason: "reached" };
  // Dice spent elsewhere while the order waited are not there to count on.
  const left = Math.min(limit - spent, Math.max(0, Math.floor(Number(available) || 0)));
  if (left <= 0) return { step: "stop", reason: "used" };
  if (dc - total > left * 2 * Math.max(1, Number(die) || 1)) return { step: "stop", reason: "out of reach" };
  return { step: "spend" };
}

/** The last order this character gave, as the dialog's starting value: each character keeps its own habit. */
export function lastSpendOrder(actor, messages = globalThis.game?.messages ?? []) {
  const list = Array.isArray(messages?.contents) ? messages.contents : [...messages];
  for (let index = list.length - 1, seen = 0; index >= 0 && seen < 200; index--, seen++) {
    const check = list[index]?.flags?.spycraft2;
    // A roll made without the field (a quick roll) records no order and leaves the habit as it was.
    if (check?.actorUuid === actor?.uuid && check.checkKind === "skill" && check.spendUpTo != null)
      return spendOrderLimit(check);
  }
  return 0;
}

// The order's field on the skill dialog, for an agent with action dice to spend (1-line stepper, W2.4a).
export const spendOrderContent = ({ actor }, messages) => {
  const dice = Number(actor?.system?.actionDice?.value) || 0;
  if (actor?.type !== "agent" || dice <= 0) return [];
  const start = Math.min(dice, lastSpendOrder(actor, messages));
  const tip = loc`Spent one at a time once the GC sets the DC, only until the total reaches it.`;
  const escTip = String(tip).replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
  const panelId = `sc2-auto-spend-detail-${Math.random().toString(36).slice(2, 8)}`;
  const carried = start > 0 ? loc`(${start} carried over)` : "";
  const lines = [
    `<div class="sc2-auto-spend" data-sc2-auto-spend data-sc2-carried="${start}">`,
    `<label class="sc2-auto-spend-label" data-tooltip="${escTip}">${loc`Auto-spend:`} `,
    `<input type="number" name="spendUpTo" min="0" max="${dice}" step="1" value="${start}" /></label>`,
    `<button type="button" class="sc2-quiet-action sc2-auto-spend-toggle" aria-expanded="false" `,
    `aria-controls="${panelId}" aria-label="${loc`Auto-spend details`}" data-tooltip="${escTip}">`,
    `<span class="sc2-auto-spend-carried"${carried ? "" : " hidden"}>${carried}</span> `,
    `<span class="sc2-auto-spend-caret" aria-hidden="true">▾</span></button>`,
    `<p class="hint sc2-auto-spend-detail" id="${panelId}" hidden>${tip}</p>`,
    `</div>`
  ];
  return [{ at: 975, html: lines.join("") }];
};
rollPipeline.register({
  id: "spendOrderContent:skill",
  dialogs: ["skill"],
  order: 9606,
  dialog: ctx => spendOrderContent(ctx),
  // Only an order that was given is read: a roll made without the field keeps its options object as it is.
  read: ({ actor, entered }, input) => {
    const given = (entered ?? input)?.spendUpTo;
    if (given === undefined || given === null || given === "") return null;
    const dice = Number(actor?.system?.actionDice?.value) || 0;
    const spendUpTo = Math.max(0, Math.min(Math.floor(Number(given) || 0), dice));
    // Unchanged and already among the options: nothing to add. A value from the dialog's own fields is always passed on.
    return spendUpTo === given && input?.spendUpTo === given ? null : { spendUpTo };
  }
});
rollPipeline.register({
  id: "spendOrderRecord",
  kinds: ["skill"],
  order: 9607,
  record: ["spendUpTo"],
  // A reroll starts without an order: the first card's may have been taken back or spent already.
  flags: ({ options }) => (options?.rerollOf ? { spendUpTo: null } : null)
});
