/**
 * Unified 9-action opposed picker and per-action eligibility rules (W2.3).
 *
 * Covers all nine opposed combat actions:
 *   Diversion, Feint, Trip, Bull Rush, Threaten, Taunt, Grapple, Tire, Disarm.
 *
 * Enforces identical per-action eligibility in both the picker and `soleOpposedOpponent()`,
 * respects per-recipient visibility (`tokenSeen()`), sorts opponents first with allies folded
 * inside a closed disclosure, pre-fills editable map measurements (size difference, distance,
 * adjacency), revalidates on live visibility/token hooks and before submission, and keeps
 * "Someone not on the map" as the sole off-map text entry.
 */
import { esc, raw } from "../html.mjs";
import { fieldsMarkup } from "../dialog-fields.mjs";
import { loc } from "../i18n.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { setOpposedPickerProvider } from "../rolls/dialogs/skill.mjs";
import { appliedDamageEntries } from "../rules/damage-application.mjs";
import { adjacent, distanceFeet, tokenBox, tokenReachFeet, withinReach } from "../rules/map.mjs";
import { tripSizeIndex } from "../rules/trip.mjs";
import { cqbRangedWeapon } from "../rules/cqb.mjs";
import { observedAttackTargetChoices, sightNoteText } from "./character-target.mjs";
import {
  actorToken,
  diagonalRule,
  hasStaleUnseenTarget,
  mapAvailable,
  soleOpponent,
  staleTargetNoticeText,
  visibleTargetedTokens,
  wallCheck
} from "./map.mjs";
import { tokenSeen } from "./sight.mjs";

export const OPPOSED_ACTIONS = Object.freeze([
  "diversion",
  "feint",
  "trip",
  "bull-rush",
  "threaten",
  "taunt",
  "grapple",
  "tire",
  "disarm"
]);

const values = c => (typeof c?.values === "function" ? [...c.values()] : Array.isArray(c) ? c : []);
const gridFacts = () => ({
  size: globalThis.canvas?.grid?.size,
  distance: globalThis.canvas?.grid?.distance ?? globalThis.canvas?.scene?.grid?.distance ?? 5
});
const boxOf = token => {
  const doc = token?.document ?? token;
  if (!doc || !["x", "y", "width", "height"].every(k => Number.isFinite(doc[k]))) return null;
  const grid = gridFacts();
  if (!Number.isFinite(grid.size) || grid.size <= 0) return null;
  return tokenBox({ x: doc.x, y: doc.y, width: doc.width, height: doc.height, elevation: doc.elevation ?? 0 }, grid);
};
const boxCentre = box => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });

/** Find a visible scene token for an actor (preferring a visible targeted token when linked actors repeat). */
export function resolveTargetToken(targetActor, explicitToken = null) {
  if (explicitToken) return explicitToken;
  if (!targetActor || !mapAvailable()) return null;
  const targets = visibleTargetedTokens();
  const targeted = targets.find(t => t.actor?.uuid === targetActor.uuid);
  if (targeted) return targeted;
  const active = targetActor.getActiveTokens?.(true) ?? [];
  const visibleActive = active.find(t => tokenSeen(t));
  if (visibleActive) return visibleActive;
  const placeables = globalThis.canvas?.tokens?.placeables ?? [];
  return placeables.find(t => t.actor?.uuid === targetActor.uuid && tokenSeen(t)) ?? null;
}

/** Find any token on the current scene for an actor (including one that just left sight, for live revalidation). */
function anySceneTokenForUuid(uuid) {
  if (!uuid) return null;
  const picked = globalThis.fromUuidSync?.(uuid);
  const active = picked?.getActiveTokens?.(true) ?? [];
  if (active.length) return active.find(t => tokenSeen(t)) ?? active[0];
  return (globalThis.canvas?.tokens?.placeables ?? []).find(t => t.actor?.uuid === uuid) ?? null;
}

/** Disposition relationship between actor and target on the scene: "opponent", "ally", or "neutral". */
export function targetRelation(actor, targetActor, targetToken = null) {
  const own = actorToken(actor)?.document ?? actor?.token ?? null;
  const other =
    targetToken?.document ?? targetToken ?? resolveTargetToken(targetActor)?.document ?? targetActor?.token ?? null;
  const aSide = own?.disposition;
  const bSide = other?.disposition;
  if (![1, -1].includes(aSide) || ![1, -1].includes(bSide)) return "neutral";
  return aSide === bSide ? "ally" : "opponent";
}

/** Whether a target is holding a readied non-unarmed weapon (returns null if items are unavailable). */
export function targetIsArmed(target) {
  if (!target) return null;
  if (target.system?.armed === true) return true;
  if (target.system?.armed === false) return false;
  if (Array.isArray(target.system?.disarmWeapons?.weapons)) return target.system.disarmWeapons.weapons.length > 0;
  if (target.items === undefined || target.items === null) return null;
  const items = values(target.items);
  return items.some(
    item =>
      item?.type === "weapon" &&
      item.system?.equipped === true &&
      item.system?.carried !== false &&
      !item.system?.reserve &&
      !item.system?.destroyed &&
      item.system?.proficiency !== "unarmed"
  );
}

/** Whether `target` has already been successfully Feinted in this combat and round (p.357). */
export function hasSuccessfulFeintThisRound(target, combat = globalThis.game?.combat) {
  if (!target || !combat?.started || !combat.id || !Number.isSafeInteger(combat.round)) return false;
  return (target.system?.feintHistory ?? []).some(row => row?.combatId === combat.id && row?.round === combat.round);
}

/** Whether `target` has already been successfully Diverted in this combat and round (p.357). */
export function hasSuccessfulDiversionThisRound(target, combat = globalThis.game?.combat) {
  if (!target || !combat?.started || !combat.id || !Number.isSafeInteger(combat.round)) return false;
  if ((target.system?.diversionHistory ?? []).some(row => row?.combatId === combat.id && row?.round === combat.round))
    return true;
  for (const message of values(globalThis.game?.messages)) {
    const f = message?.flags?.spycraft2;
    if (
      f?.diversion?.role === "attacker" &&
      f.diversionOutcome?.attackerWon === true &&
      f.diversion.opponentUuid === target.uuid &&
      f.diversion.combat?.id === combat.id &&
      f.diversion.combat?.round === combat.round &&
      !f.superseded
    )
      return true;
  }
  return false;
}

function parseAppliedDamageLoss(entry) {
  const num = v => (v === null || v === undefined || v === "" ? NaN : Number(v));
  const explicitVitality = num(entry.vitalityLoss);
  const explicitWounds = num(entry.woundLoss);
  if (Number.isFinite(explicitVitality) || Number.isFinite(explicitWounds)) {
    return {
      vitalityLoss: Math.max(0, Math.trunc(explicitVitality || 0)),
      woundLoss: Math.max(0, Math.trunc(explicitWounds || 0))
    };
  }
  const summary = String(entry.summary ?? "");
  if (/stopped by DR/i.test(summary)) return { vitalityLoss: 0, woundLoss: 0 };
  let vitalityLoss = 0;
  let woundLoss = 0;
  let parsedReport = false;
  const lines = Array.isArray(entry.report) ? entry.report : [];
  for (const line of lines) {
    const text = String(line ?? "");
    // Production `lethalHitLines()` emits "Vitality −6, now 14." / "Wounds −1, now 9." (en-dash, minus, or hyphen).
    const vitDelta = text.match(/vitality[^0-9−–-]*[−–-]\s*(\d+)/i);
    const vitArrow = text.match(/vitality[^0-9]*(\d+)\s*[→>-]+\s*(-?\d+)/i);
    if (vitDelta) {
      vitalityLoss += Math.max(0, Number(vitDelta[1]));
      parsedReport = true;
    } else if (vitArrow) {
      vitalityLoss += Math.max(0, Number(vitArrow[1]) - Number(vitArrow[2]));
      parsedReport = true;
    }
    const wndDelta = text.match(/wounds?[^0-9−–-]*[−–-]\s*(\d+)/i);
    const wndArrow = text.match(/wounds?[^0-9]*(\d+)\s*[→>-]+\s*(-?\d+)/i);
    if (wndDelta) {
      woundLoss += Math.max(0, Number(wndDelta[1]));
      parsedReport = true;
    } else if (wndArrow) {
      woundLoss += Math.max(0, Number(wndArrow[1]) - Number(wndArrow[2]));
      parsedReport = true;
    }
  }
  if (parsedReport) return { vitalityLoss, woundLoss };
  const summaryNet = summary.match(/^(\d+)\s+\w+\s+damage applied\b/i);
  const explicitNet = num(entry.net);
  const net = Number.isFinite(explicitNet)
    ? Math.max(0, Math.trunc(explicitNet))
    : summaryNet
      ? Math.max(0, Math.trunc(Number(summaryNet[1])))
      : Math.max(0, Math.trunc(num(entry.damage) || 0));
  return { vitalityLoss: net, woundLoss: 0 };
}

/**
 * Prior damage dealt by `actor` to `target` for Threaten eligibility (p.361).
 * Reads production keyed `damageAppliedBy` entries and legacy `damageApplied` arrays via `appliedDamageEntries()`.
 */
export function threatenPriorDamage(actor, target, options = {}) {
  if (!actor || !target) return { vitalityLoss: 0, woundLoss: 0 };
  if (typeof options.priorDamage === "function") {
    const res = options.priorDamage(target);
    return {
      vitalityLoss: Math.max(0, Math.trunc(Number(res?.vitalityLoss) || 0)),
      woundLoss: Math.max(0, Math.trunc(Number(res?.woundLoss) || 0))
    };
  }
  const explicit = options.priorDamageByTarget?.[target.uuid];
  if (explicit) {
    return {
      vitalityLoss: Math.max(0, Math.trunc(Number(explicit.vitalityLoss) || 0)),
      woundLoss: Math.max(0, Math.trunc(Number(explicit.woundLoss) || 0))
    };
  }
  let vitalityLoss = 0;
  let woundLoss = 0;
  const combatId = options.combat?.id ?? globalThis.game?.combat?.id ?? "";
  for (const message of values(globalThis.game?.messages)) {
    const f = message?.flags?.spycraft2;
    if (!f || f.superseded) continue;
    const msgCombatId = f.combat?.id ?? f.attackContext?.combatId ?? f.combatId ?? "";
    if (combatId && msgCombatId && msgCombatId !== combatId) continue;
    for (const entry of appliedDamageEntries(f)) {
      if (!entry || entry.targetUuid !== target.uuid) continue;
      const attackerUuid = entry.attackerUuid ?? f.actorUuid ?? "";
      if (attackerUuid !== actor.uuid) continue;
      if (combatId && entry.combatId && entry.combatId !== combatId) continue;
      if (["stress", "subdual"].includes(entry.kind)) continue;
      const loss = parseAppliedDamageLoss(entry);
      vitalityLoss += loss.vitalityLoss;
      woundLoss += loss.woundLoss;
    }
  }
  return { vitalityLoss, woundLoss };
}

/** Whether `actor` waives Threaten's prior-injury requirement against `target` (pp.180, 187, 361). */
export function threatenInjuryWaived(actor, target, options = {}) {
  const feats = actor?.system?.activeFeatNames ?? [];
  if (feats.includes("Glint of Madness")) return true;
  if (feats.includes("CQB Mastery")) {
    const hasRanged =
      options.hasReadiedRangedWeapon === true ||
      (actor?.system?.readiedRangedWeapons?.length ?? 0) > 0 ||
      values(actor?.items).some(
        item =>
          item?.type === "weapon" &&
          item.system?.equipped === true &&
          item.system?.carried !== false &&
          !item.system?.reserve &&
          !item.system?.destroyed &&
          cqbRangedWeapon(item.system)
      );
    if (hasRanged) return true;
  }
  if (options.oneWarning === true && feats.includes("Spirit Moves")) {
    const combatId = options.combat?.id ?? globalThis.game?.combat?.id ?? "";
    const alreadyUsed = (actor?.flags?.spycraft2?.oneWarningUsed?.[combatId] ?? []).includes(target?.uuid);
    if (!alreadyUsed) return true;
  }
  return false;
}

/** Sight-based line of sight check between two scene tokens. */
function checkSight(fromToken, toToken, { mutual = false } = {}) {
  if (!toToken) return { known: false, clear: true };
  if (!tokenSeen(toToken)) return { known: true, clear: false };
  if (fromToken?.actor?.statuses?.has?.("blinded")) return { known: true, clear: false };
  if (mutual && toToken?.actor?.statuses?.has?.("blinded")) return { known: true, clear: false };
  if (!mapAvailable() || !fromToken || !toToken) return { known: false, clear: true };
  const aBox = boxOf(fromToken);
  const tBox = boxOf(toToken);
  if (!aBox || !tBox) return { known: false, clear: true };
  const aCentre = boxCentre(aBox);
  const tCentre = boxCentre(tBox);
  const forward = wallCheck(aCentre, tCentre, "sight");
  if (forward.status === "known" && forward.blocked) return { known: true, clear: false };
  if (mutual) {
    const back = wallCheck(tCentre, aCentre, "sight");
    if (back.status === "known" && back.blocked) return { known: true, clear: false };
    if (forward.status !== "known" || back.status !== "known") return { known: false, clear: true };
  } else if (forward.status !== "known") {
    return { known: false, clear: true };
  }
  return { known: true, clear: true };
}

/**
 * Evaluate per-action RAW eligibility and map measurements for one candidate target.
 * Shared by both the opposed picker and `soleOpposedOpponent()`.
 */
export function evaluateOpposedEligibility(actor, target, action, options = {}) {
  const role = options.role === "defender" ? "defender" : "attacker";
  const combat = options.combat ?? globalThis.game?.combat ?? null;
  const reasons = [];
  const attackerToken = options.attackerToken ?? actorToken(actor);
  const targetToken = options.targetToken ?? resolveTargetToken(target);
  const aBox = attackerToken ? boxOf(attackerToken) : null;
  const tBox = targetToken ? boxOf(targetToken) : null;
  const ownSize = tripSizeIndex(actor?.system?.size);
  const targetSize = tripSizeIndex(target?.system?.size);
  const sizeDifference = ownSize >= 0 && targetSize >= 0 ? ownSize - targetSize : null;
  const grid = gridFacts();
  const diag = diagonalRule();
  const dist = aBox && tBox ? distanceFeet(aBox, tBox, { square: grid.distance, diagonal: diag }) : null;
  const isAdjacent = aBox && tBox ? adjacent(aBox, tBox) : null;
  const cqbRange = Number.isFinite(options.cqbRange)
    ? options.cqbRange
    : Number.isFinite(actor?.system?.cqbRange)
      ? actor.system.cqbRange
      : 30;
  const weapon = options.weapon ?? null;
  const disarmRanged =
    typeof options.ranged === "boolean" ? options.ranged : weapon ? cqbRangedWeapon(weapon.system ?? weapon) : false;
  const reachFeet = Number.isFinite(options.reachFeet)
    ? options.reachFeet
    : tokenReachFeet(actor, { explicitReachFeet: options.explicitReachFeet ?? null });
  const inReach = aBox && tBox ? withinReach(aBox, tBox, reachFeet) : null;
  const inCqb = dist !== null ? dist <= cqbRange : null;
  const armed = action === "disarm" ? targetIsArmed(target) : null;
  const los =
    action === "diversion"
      ? checkSight(attackerToken, targetToken, { mutual: true })
      : action === "disarm"
        ? checkSight(attackerToken, targetToken, { mutual: false })
        : null;

  if (!target || target.uuid === actor?.uuid) {
    reasons.push(loc`Choose another character.`);
  } else if (targetToken && !tokenSeen(targetToken)) {
    reasons.push(loc`Target is not visible.`);
  } else {
    switch (action) {
      case "diversion":
        if (los && los.known && !los.clear) reasons.push(loc`Mutual line of sight is required.`);
        if (role === "attacker" && hasSuccessfulDiversionThisRound(target, combat))
          reasons.push(loc`Already targeted by a successful Diversion this round.`);
        break;
      case "feint":
        if (isAdjacent === false) reasons.push(loc`Target must be adjacent.`);
        if (role === "attacker" && hasSuccessfulFeintThisRound(target, combat))
          reasons.push(loc`Already targeted by a successful Feint this round.`);
        break;
      case "trip":
        if (isAdjacent === false) reasons.push(loc`Target must be adjacent.`);
        if (sizeDifference !== null) {
          if (role === "attacker" && sizeDifference < -1)
            reasons.push(loc`Target is more than one Size category larger.`);
          if (role === "defender" && sizeDifference > 1)
            reasons.push(loc`Attacker is more than one Size category smaller.`);
        }
        break;
      case "bull-rush":
        if (sizeDifference !== null) {
          if (role === "attacker" && sizeDifference < -1)
            reasons.push(loc`Target is more than one Size category larger.`);
          if (role === "defender" && sizeDifference > 1)
            reasons.push(loc`Attacker is more than one Size category smaller.`);
        }
        break;
      case "grapple":
        if (isAdjacent === false) reasons.push(loc`Target must be adjacent.`);
        // The opening Size limit applies to initiating a new Grapple, not to escaping/resisting an existing hold.
        if (options.checkId !== "restraint-escape" && sizeDifference !== null) {
          if (role === "attacker" && sizeDifference < -1)
            reasons.push(loc`Target is more than one Size category larger.`);
          if (role === "defender" && sizeDifference > 1)
            reasons.push(loc`Attacker is more than one Size category smaller.`);
        }
        break;
      case "tire":
        if (isAdjacent === false) reasons.push(loc`Target must be adjacent.`);
        break;
      case "taunt":
        if (role === "attacker" && inCqb === false) reasons.push(loc`Target is beyond CQB Range (${cqbRange} ft.).`);
        break;
      case "threaten":
        if (role === "attacker") {
          if (inCqb === false) reasons.push(loc`Target is beyond CQB Range (${cqbRange} ft.).`);
          const dmg = threatenPriorDamage(actor, target, options);
          const injured = dmg.vitalityLoss >= 5 || dmg.woundLoss >= 1;
          if (!injured && !threatenInjuryWaived(actor, target, options))
            reasons.push(loc`Target has not lost 5 vitality or 1 wound to your attacks.`);
        }
        break;
      case "disarm":
        if (los && los.known && !los.clear) reasons.push(loc`Line of sight is required.`);
        if (armed === false) reasons.push(loc`Target is unarmed and cannot be disarmed.`);
        if (disarmRanged) {
          if (inCqb === false) reasons.push(loc`Target is beyond CQB Range (${cqbRange} ft.).`);
        } else if (inReach === false) {
          reasons.push(loc`Target is beyond Reach (${reachFeet} ft.).`);
        }
        break;
      default:
        break;
    }
  }

  const inApplicableRange = action === "disarm" ? (disarmRanged ? inCqb : inReach) : null;
  return {
    eligible: reasons.length === 0,
    reasons,
    map: {
      distanceFeet: dist,
      adjacent: isAdjacent,
      sizeDifference,
      withinReach: inReach,
      withinCqb: inCqb,
      inRange: inApplicableRange,
      armed,
      los: los ? (los.known ? los.clear : null) : null
    }
  };
}

/**
 * The sole eligible opponent for a specific opposed action, reusing `soleOpponent()` with the exact same
 * per-action eligibility predicate as the picker.
 */
export function soleOpposedOpponent(actor, action, options = {}) {
  const combat = options.combat ?? globalThis.game?.combat ?? null;
  return soleOpponent(actor, combat, {
    filter: row =>
      evaluateOpposedEligibility(actor, row.actor, action, {
        ...options,
        combat,
        targetToken: row.token?.object ?? row.token ?? null
      }).eligible
  });
}

/**
 * Build the categorized, visibility-safe target list for an opposed action:
 * opponents first (nearest first), allies folded, and (for the GC only) ineligible/off-scene overrides folded.
 */
export function opposedTargetChoices(actor, action, options = {}) {
  const isGM = globalThis.game?.user?.isGM === true;
  const world = options.world ?? isGM;
  const rawChoices = observedAttackTargetChoices(actor, { world });
  const opponents = [];
  const allies = [];
  const ineligible = [];

  for (const row of rawChoices) {
    const targetActor =
      globalThis.fromUuidSync?.(row.uuid) ??
      values(globalThis.game?.actors).find(a => a?.uuid === row.uuid) ??
      values(globalThis.canvas?.tokens?.placeables).find(t => t.actor?.uuid === row.uuid)?.actor ??
      null;
    const targetToken = resolveTargetToken(targetActor);
    const evalResult = evaluateOpposedEligibility(actor, targetActor ?? { uuid: row.uuid, system: {} }, action, {
      ...options,
      targetToken
    });
    const relation = targetActor ? targetRelation(actor, targetActor, targetToken) : "neutral";
    const entry = {
      ...row,
      actor: targetActor,
      relation,
      eligible: evalResult.eligible,
      reasons: evalResult.reasons,
      map: evalResult.map
    };
    if (!evalResult.eligible) {
      ineligible.push(entry);
    } else if (relation === "ally") {
      allies.push(entry);
    } else {
      opponents.push(entry);
    }
  }

  const soleSuggestion = soleOpposedOpponent(actor, action, options);
  const allEligible = [...opponents, ...allies];
  const all = isGM ? [...opponents, ...allies, ...ineligible] : allEligible;
  return {
    opponents,
    allies,
    ineligible,
    allEligible,
    all,
    staleTarget: hasStaleUnseenTarget(),
    soleSuggestion
  };
}

function optionLabel(entry, { showSize = false } = {}) {
  const label = entry.away ? loc`${entry.name} (not on the scene)` : entry.name;
  const sizeText = showSize && entry.actor?.system?.size ? ` — ${loc`Size`} ${entry.actor.system.size}` : "";
  return `${label}${sizeText}`;
}

function optionTag(entry, { selected = "", showSize = false } = {}) {
  return `<option value="${esc(entry.uuid)}"${entry.uuid === selected ? " selected" : ""}>${esc(optionLabel(entry, { showSize }))}</option>`;
}

function buildPrefillMap(entries) {
  return Object.fromEntries(
    entries.map(e => [
      e.uuid,
      {
        name: e.name,
        sizeDiff: e.map.sizeDifference,
        distance: e.map.distanceFeet,
        adjacent: e.map.adjacent,
        armed: e.map.armed,
        los: e.map.los,
        withinReach: e.map.withinReach,
        withinCqb: e.map.withinCqb,
        inRange: e.map.inRange
      }
    ])
  );
}

/**
 * Render the unified opposed-action picker HTML (opponents first, allies folded in a closed `<details>`,
 * stale unseen target recovery, intentional soleOpponent suggestion, and "Someone not on the map" as the
 * sole off-map text entry).
 */
export function opposedPickerMarkup({
  actor,
  action,
  role = "attacker",
  selectName,
  label,
  nameField = "",
  nameLabel = "",
  selected = "",
  blankLabel = "",
  showSize = false,
  includeIneligibleForGM = true,
  prefill = Boolean(nameField),
  eligibilityOptions = {}
} = {}) {
  const isGM = globalThis.game?.user?.isGM === true;
  const choices = opposedTargetChoices(actor, action, { role, ...eligibilityOptions });
  const visibleTargeted = visibleTargetedTokens();
  const autoTarget =
    selected ||
    (visibleTargeted.length === 1 && choices.allEligible.some(e => e.uuid === visibleTargeted[0].actor?.uuid)
      ? visibleTargeted[0].actor.uuid
      : "");
  const effectiveBlank = blankLabel || loc`Someone not on the map`;
  const oppHtml = choices.opponents.map(e => optionTag(e, { selected: autoTarget, showSize })).join("");
  // If an ally is explicitly preselected, include its option in the select; otherwise allies stay folded in <details>.
  const selectedAlly = choices.allies.find(e => e.uuid === autoTarget) ?? null;
  const selectedAllyHtml = selectedAlly ? optionTag(selectedAlly, { selected: autoTarget, showSize }) : "";
  const gmOverrideHtml =
    isGM && includeIneligibleForGM && choices.ineligible.length
      ? `<optgroup label="${esc(loc`Other characters (GC override)`)}">${choices.ineligible
          .map(e => optionTag(e, { selected: autoTarget, showSize }))
          .join("")}</optgroup>`
      : "";

  const alliesFoldHtml = choices.allies.length
    ? `<details class="sc2-opposed-allies"><summary>${esc(loc`Allies (${choices.allies.length})`)}</summary><div class="sc2-ally-list">${choices.allies
        .map(
          e =>
            `<button type="button" class="sc2-pick-ally" data-sc2-ally-uuid="${esc(e.uuid)}" data-sc2-ally-label="${esc(optionLabel(e, { showSize }))}">${esc(optionLabel(e, { showSize }))}</button>`
        )
        .join(" ")}</div></details>`
    : "";

  const prefillMap = buildPrefillMap(choices.all);

  const statusHtml = choices.staleTarget
    ? `<p class="hint sc2-target-status" role="status" aria-live="polite">${esc(staleTargetNoticeText())}</p>`
    : `<p class="hint sc2-target-status" role="status" aria-live="polite" hidden></p>`;

  const suggestionEntry =
    !autoTarget && choices.soleSuggestion
      ? (choices.allEligible.find(e => e.uuid === choices.soleSuggestion) ?? null)
      : null;
  const suggestionHtml = suggestionEntry
    ? `<div class="sc2-target-suggestion" data-sc2-suggestion-for="${esc(selectName)}"><span class="hint">${esc(loc`Suggested opponent from the map: ${suggestionEntry.name}`)}</span> <button type="button" class="sc2-confirm-suggestion" data-sc2-suggest-target="${esc(suggestionEntry.uuid)}">${esc(loc`Use ${suggestionEntry.name}`)}</button></div>`
    : `<div class="sc2-target-suggestion" data-sc2-suggestion-for="${esc(selectName)}" hidden></div>`;

  const sightHtml = sightNoteText() ? `<p class="hint" data-sc2-sight-note>${esc(sightNoteText())}</p>` : "";

  const textEntryHtml = nameField
    ? `<label data-sc2-off-map-name="${esc(selectName)}">${esc(nameLabel || loc`Someone not on the map`)} <input type="text" name="${esc(nameField)}" maxlength="200" /></label>`
    : "";

  const dataAttrs = [
    `data-sc2-opposed-picker="${esc(action)}"`,
    `data-sc2-opposed-role="${esc(role)}"`,
    showSize ? `data-sc2-show-size="true"` : "",
    prefill ? `data-sc2-map-prefill="${esc(JSON.stringify(prefillMap))}"` : "",
    nameField ? `data-sc2-name-field="${esc(nameField)}"` : ""
  ]
    .filter(Boolean)
    .join(" ");

  return `<div class="sc2-opposed-picker" ${dataAttrs}><label>${esc(label || loc`Opponent`)} <select name="${esc(selectName)}"><option value="">${esc(effectiveBlank)}</option>${oppHtml}${selectedAllyHtml}${gmOverrideHtml}</select></label>${alliesFoldHtml}${statusHtml}${suggestionHtml}${sightHtml}${textEntryHtml}</div>`;
}

/**
 * Prefill editable opposed fields (size difference, distance, adjacency, name) from the selected option's map data.
 * Fields the user edited by hand stay untouched until a different character is chosen.
 */
export function applyOpposedOptionPrefill(container, select, fieldMap = {}, { force = false } = {}) {
  if (!container || !select) return false;
  const form = container.closest?.("form") ?? container;
  const get = name => (name ? form.querySelector?.(`[name="${name}"]`) : null);
  const nameInput = get(fieldMap.nameField ?? container.dataset?.sc2NameField);
  const sizeInput = get(fieldMap.sizeDiffField);
  const distInput = get(fieldMap.distanceField);
  const adjInput = get(fieldMap.adjacentField);
  const armedInput = get(fieldMap.armedField);
  const losInput = get(fieldMap.losField);
  const rangeInput = get(fieldMap.rangeField);

  const trackable = [nameInput, sizeInput, distInput, adjInput, armedInput, losInput, rangeInput].filter(Boolean);
  for (const field of trackable) {
    if (field.dataset?.sc2EditTracked === "true") continue;
    if (field.dataset) field.dataset.sc2EditTracked = "true";
    const markEdited = ev => {
      if (ev?.isTrusted !== false && field.dataset) field.dataset.sc2UserEdited = "true";
    };
    field.addEventListener?.("input", markEdited);
    field.addEventListener?.("change", markEdited);
  }

  const prevUuid = container.dataset?.sc2LastPrefilledUuid ?? "";
  const targetChanged = select.value !== prevUuid;
  if (!force && !targetChanged) return false;
  if (container.dataset) container.dataset.sc2LastPrefilledUuid = select.value ?? "";
  if (targetChanged) {
    for (const field of trackable) {
      if (field.dataset) field.dataset.sc2UserEdited = "";
    }
  }

  let prefill;
  try {
    const map = JSON.parse(container.dataset?.sc2MapPrefill ?? "{}");
    prefill = select.value ? (map[select.value] ?? null) : null;
  } catch {
    prefill = null;
  }

  if (!select.value || !prefill) {
    if (nameInput && nameInput.dataset?.sc2Prefilled === "true" && nameInput.dataset?.sc2UserEdited !== "true") {
      nameInput.value = "";
      nameInput.dataset.sc2Prefilled = "";
    }
    if (sizeInput && sizeInput.dataset?.sc2Measured && sizeInput.dataset?.sc2UserEdited !== "true") {
      if (sizeInput.value === sizeInput.dataset.sc2Measured) sizeInput.value = "0";
      sizeInput.dataset.sc2Measured = "";
    }
    if (distInput && distInput.dataset?.sc2Measured && distInput.dataset?.sc2UserEdited !== "true") {
      if (distInput.value === distInput.dataset.sc2Measured) distInput.value = "";
      distInput.dataset.sc2Measured = "";
    }
    for (const box of [adjInput, armedInput, losInput, rangeInput]) {
      if (!box || box.dataset?.sc2UserEdited === "true") continue;
      if (box.dataset?.sc2Measured === "true") box.checked = false;
      if (box.dataset) box.dataset.sc2Measured = "";
    }
    return false;
  }

  if (nameInput && prefill.name && nameInput.dataset?.sc2UserEdited !== "true") {
    if (targetChanged || !nameInput.value || nameInput.dataset?.sc2Prefilled === "true") {
      nameInput.value = prefill.name;
      if (nameInput.dataset) nameInput.dataset.sc2Prefilled = "true";
    }
  }
  if (sizeInput && Number.isSafeInteger(prefill.sizeDiff) && sizeInput.dataset?.sc2UserEdited !== "true") {
    if (
      targetChanged ||
      sizeInput.value === "" ||
      sizeInput.value === "0" ||
      sizeInput.dataset?.sc2Measured === sizeInput.value
    ) {
      sizeInput.value = String(prefill.sizeDiff);
      if (sizeInput.dataset) sizeInput.dataset.sc2Measured = sizeInput.value;
    }
  }
  if (distInput && Number.isFinite(prefill.distance) && distInput.dataset?.sc2UserEdited !== "true") {
    if (targetChanged || distInput.value === "" || distInput.dataset?.sc2Measured === distInput.value) {
      distInput.value = String(prefill.distance);
      if (distInput.dataset) distInput.dataset.sc2Measured = distInput.value;
    }
  }
  if (adjInput && typeof prefill.adjacent === "boolean" && adjInput.dataset?.sc2UserEdited !== "true") {
    if (targetChanged || !adjInput.checked || adjInput.dataset?.sc2Measured === "true") {
      adjInput.checked = prefill.adjacent;
      if (adjInput.dataset) adjInput.dataset.sc2Measured = prefill.adjacent ? "true" : "";
    }
  }
  if (armedInput && typeof prefill.armed === "boolean" && armedInput.dataset?.sc2UserEdited !== "true") {
    if (targetChanged || !armedInput.checked || armedInput.dataset?.sc2Measured === "true") {
      armedInput.checked = prefill.armed;
      if (armedInput.dataset) armedInput.dataset.sc2Measured = prefill.armed ? "true" : "";
    }
  }
  if (losInput && typeof prefill.los === "boolean" && losInput.dataset?.sc2UserEdited !== "true") {
    if (targetChanged || !losInput.checked || losInput.dataset?.sc2Measured === "true") {
      losInput.checked = prefill.los;
      if (losInput.dataset) losInput.dataset.sc2Measured = prefill.los ? "true" : "";
    }
  }
  if (rangeInput && typeof prefill.inRange === "boolean" && rangeInput.dataset?.sc2UserEdited !== "true") {
    if (targetChanged || !rangeInput.checked || rangeInput.dataset?.sc2Measured === "true") {
      rangeInput.checked = prefill.inRange;
      if (rangeInput.dataset) rangeInput.dataset.sc2Measured = prefill.inRange ? "true" : "";
    }
  }
  return true;
}

const DEFAULT_FIELD_MAP = {
  feintOpponentUuid: { nameField: "feintOpponentName", adjacentField: "feintAdjacent" },
  tripAttackOpponentUuid: {
    nameField: "tripAttackOpponentName",
    sizeDiffField: "tripAttackSizeDifference",
    adjacentField: "tripAttackAdjacent"
  },
  tripOpponentUuid: {
    nameField: "tripOpponentName",
    sizeDiffField: "tripSizeDifference",
    adjacentField: "tripAdjacent"
  },
  bullRushAttackOpponentUuid: {
    nameField: "bullRushAttackOpponentName",
    sizeDiffField: "bullRushAttackSizeDifference",
    distanceField: "bullRushAttackDistanceFeet"
  },
  bullRushOpponentUuid: {
    nameField: "bullRushOpponentName",
    sizeDiffField: "bullRushSizeDifference"
  },
  threatenOpponentUuid: {
    nameField: "threatenOpponentName",
    distanceField: "threatenDistanceFeet"
  },
  grappleOpponentUuid: {
    nameField: "grappleOpponentName",
    sizeDiffField: "grappleSizeDifference"
  },
  tireOpponentUuid: {
    nameField: "tireOpponentName"
  },
  targetActorUuid: {
    nameField: "opponentLabel",
    distanceField: "distanceFeet",
    armedField: "opponentArmedConfirmed",
    losField: "lineOfSightConfirmed",
    rangeField: "rangeConfirmed"
  },
  disarmOpponentUuid: {
    nameField: "opponentLabel",
    distanceField: "distanceFeet",
    armedField: "opponentArmedConfirmed",
    losField: "lineOfSightConfirmed",
    rangeField: "rangeConfirmed"
  }
};

function wireAllyButton(allyBtn, select, wrapper) {
  allyBtn.addEventListener("click", () => {
    const uuid = allyBtn.dataset?.sc2AllyUuid ?? "";
    const label = allyBtn.dataset?.sc2AllyLabel ?? uuid;
    if (!uuid) return;
    if (![...(select.options ?? [])].some(o => o.value === uuid)) {
      const doc = wrapper.ownerDocument ?? globalThis.document;
      if (doc?.createElement) {
        const opt = doc.createElement("option");
        opt.value = uuid;
        opt.textContent = label;
        select.append?.(opt);
      }
    }
    select.value = uuid;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

/**
 * Rebuild a live `.sc2-opposed-picker`'s options, folded allies, prefill map, status notice, and suggestion button
 * (used when weapon/waiver changes or on live target/token/vision hook updates).
 */
export function refreshOpposedPicker(wrapper, actor, { eligibilityOptions = {}, focusOnAmbiguous = false } = {}) {
  const select = wrapper?.querySelector?.("select");
  if (!wrapper || !select || !actor) return true;
  const action = wrapper.dataset?.sc2OpposedPicker ?? "";
  const role = wrapper.dataset?.sc2OpposedRole ?? "attacker";
  const showSize = wrapper.dataset?.sc2ShowSize === "true";
  const doc = wrapper.ownerDocument ?? globalThis.document;
  const isGM = globalThis.game?.user?.isGM === true;
  const prevValue = select.value;

  const choices = opposedTargetChoices(actor, action, { role, ...eligibilityOptions });
  const stillAllowed = prevValue ? choices.all.some(e => e.uuid === prevValue) : true;
  const prevToken = prevValue ? anySceneTokenForUuid(prevValue) : null;
  const leftSight = Boolean(prevValue && prevToken && !tokenSeen(prevToken));

  // Rebuild select options via replaceChildren() ONLY when the option set actually changed (preserves open dropdowns).
  if (doc?.createElement) {
    const selectedAlly = stillAllowed ? (choices.allies.find(e => e.uuid === prevValue) ?? null) : null;
    const nextSignature = JSON.stringify({
      opps: choices.opponents.map(e => e.uuid),
      ally: selectedAlly?.uuid ?? "",
      gm: isGM ? choices.ineligible.map(e => e.uuid) : []
    });
    if (wrapper.dataset?.sc2OptionSig !== nextSignature) {
      if (wrapper.dataset) wrapper.dataset.sc2OptionSig = nextSignature;
      const blankText = select.options?.[0]?.textContent || loc`Someone not on the map`;
      const newNodes = [];
      const makeOpt = (val, text) => {
        const opt = doc.createElement("option");
        opt.value = val;
        opt.textContent = text;
        return opt;
      };
      newNodes.push(makeOpt("", blankText));
      for (const e of choices.opponents) newNodes.push(makeOpt(e.uuid, optionLabel(e, { showSize })));
      if (selectedAlly) newNodes.push(makeOpt(selectedAlly.uuid, optionLabel(selectedAlly, { showSize })));
      if (isGM && choices.ineligible.length) {
        const group = doc.createElement("optgroup");
        group.label = loc`Other characters (GC override)`;
        for (const e of choices.ineligible) group.append(makeOpt(e.uuid, optionLabel(e, { showSize })));
        newNodes.push(group);
      }
      select.replaceChildren?.(...newNodes);
    }

    // Rebuild folded allies disclosure only when the ally list changes.
    const allySig = JSON.stringify(choices.allies.map(a => a.uuid));
    const existingAllies = wrapper.querySelector(".sc2-opposed-allies");
    if (wrapper.dataset?.sc2AllySig !== allySig) {
      if (wrapper.dataset) wrapper.dataset.sc2AllySig = allySig;
      if (choices.allies.length) {
        const details = existingAllies ?? doc.createElement("details");
        details.className = "sc2-opposed-allies";
        const summary = doc.createElement("summary");
        summary.textContent = loc`Allies (${choices.allies.length})`;
        const list = doc.createElement("div");
        list.className = "sc2-ally-list";
        for (const ally of choices.allies) {
          const allyLabel = optionLabel(ally, { showSize });
          const allyBtn = doc.createElement("button");
          allyBtn.type = "button";
          allyBtn.className = "sc2-pick-ally";
          allyBtn.dataset.sc2AllyUuid = ally.uuid;
          allyBtn.dataset.sc2AllyLabel = allyLabel;
          allyBtn.textContent = allyLabel;
          wireAllyButton(allyBtn, select, wrapper);
          list.append(allyBtn);
        }
        details.replaceChildren?.(summary, list);
        if (!existingAllies) (select.closest?.("label") ?? select).after?.(details);
      } else {
        existingAllies?.remove?.();
      }
    }
  }

  if (wrapper.dataset && wrapper.dataset.sc2MapPrefill !== undefined) {
    wrapper.dataset.sc2MapPrefill = JSON.stringify(buildPrefillMap(choices.all));
  }

  const nextValue = stillAllowed && !leftSight ? prevValue : "";
  select.value = nextValue;
  const fields = DEFAULT_FIELD_MAP[select.name] ?? {};
  // Refresh map-controlled measurements (e.g., if the selected token moved) while preserving any user-edited fields.
  applyOpposedOptionPrefill(wrapper, select, fields, { force: true });

  const statusEl = wrapper.querySelector(".sc2-target-status");
  const stale = leftSight || (choices.staleTarget && !nextValue);
  if (statusEl) {
    if (stale) {
      statusEl.textContent = staleTargetNoticeText();
      statusEl.hidden = false;
    } else if (prevValue && !stillAllowed) {
      statusEl.textContent = loc`Your selected opponent is no longer eligible for this action. Choose another.`;
      statusEl.hidden = false;
    } else {
      statusEl.textContent = "";
      statusEl.hidden = true;
    }
  }

  const suggestionBox = wrapper.querySelector(".sc2-target-suggestion");
  const suggestionEntry =
    !nextValue && choices.soleSuggestion
      ? (choices.allEligible.find(e => e.uuid === choices.soleSuggestion) ?? null)
      : null;
  if (suggestionBox && doc?.createElement) {
    suggestionBox.replaceChildren?.();
    if (suggestionEntry) {
      const span = doc.createElement("span");
      span.className = "hint";
      span.textContent = loc`Suggested opponent from the map: ${suggestionEntry.name}`;
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "sc2-confirm-suggestion";
      btn.dataset.sc2SuggestTarget = suggestionEntry.uuid;
      btn.textContent = loc`Use ${suggestionEntry.name}`;
      btn.addEventListener("click", () => {
        if (![...(select.options ?? [])].some(o => o.value === suggestionEntry.uuid)) return;
        select.value = suggestionEntry.uuid;
        suggestionBox.hidden = true;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
      suggestionBox.append(span, " ", btn);
      suggestionBox.hidden = false;
    } else {
      suggestionBox.hidden = true;
    }
  }

  if ((leftSight || (prevValue && !stillAllowed)) && !suggestionEntry && focusOnAmbiguous) {
    select.focus?.();
  }
  return !leftSight && stillAllowed;
}

const OPPOSED_CHECK_IDS = {
  "diversion:attacker": ["diversion"],
  "diversion:defender": ["resist-diversion"],
  "feint:attacker": ["feint"],
  "feint:defender": ["resist-feint"],
  "trip:attacker": ["trip", "counter-trip"],
  "trip:defender": ["resist-trip"],
  "bull-rush:attacker": ["bull-rush"],
  "bull-rush:defender": ["resist-bull-rush"],
  "threaten:attacker": ["threaten"],
  "threaten:defender": ["resist-threaten"],
  "taunt:attacker": ["taunt"],
  "taunt:defender": ["resist-taunt"],
  "grapple:attacker": ["grapple", "restraint-escape"],
  "grapple:defender": ["grapple", "restraint-escape"],
  "tire:attacker": ["tire"],
  "tire:defender": ["tire"]
};

function isWrapperActive(wrapper, form) {
  const checkSelect = form?.querySelector?.('[name="check"]');
  if (!checkSelect) return true;
  const key = `${wrapper.dataset?.sc2OpposedPicker ?? ""}:${wrapper.dataset?.sc2OpposedRole ?? "attacker"}`;
  const allowed = OPPOSED_CHECK_IDS[key];
  return !allowed || allowed.includes(checkSelect.value);
}

/**
 * Wire map prefill, folded ally buttons, intentional suggestion confirmation, dynamic waiver/weapon refresh,
 * live visibility hook revalidation, and pre-submission / DialogV2 button-click revalidation for every
 * `.sc2-opposed-picker` in a dialog.
 */
export function wireOpposedPickers(
  root,
  { actor = null, dialog = null, getEligibilityOptions = null, preserveRestored = false } = {}
) {
  if (!root?.querySelectorAll) return;
  const wrappers = [...root.querySelectorAll(".sc2-opposed-picker")];
  const form = root.closest?.("form") ?? root.querySelector?.("form") ?? root;
  const checkSelect = form?.querySelector?.('[name="check"]') ?? null;
  const resolveOpts = wrapper => ({
    ...(checkSelect?.value ? { checkId: checkSelect.value } : {}),
    ...(typeof getEligibilityOptions === "function" ? getEligibilityOptions(wrapper) : {})
  });

  for (const wrapper of wrappers) {
    if (wrapper.dataset?.sc2Wired === "true") continue;
    if (wrapper.dataset) wrapper.dataset.sc2Wired = "true";
    const select = wrapper.querySelector("select");
    if (!select) continue;
    // Seed signatures from initial DOM (separating top-level options from GC-override <optgroup>) so the first
    // no-op hook never rebuilds unchanged controls and GC-override -> eligible transitions always rebuild.
    if (wrapper.dataset && wrapper.dataset.sc2OptionSig === undefined) {
      const initialAllies = [...wrapper.querySelectorAll(".sc2-pick-ally")]
        .map(b => b.dataset?.sc2AllyUuid ?? "")
        .filter(Boolean);
      const allySet = new Set(initialAllies);
      const directChildren = [...(select.children ?? [])];
      const topOpts = directChildren.filter(n => n.tagName === "OPTION" && n.value).map(o => o.value);
      const gmOpts = directChildren
        .filter(n => n.tagName === "OPTGROUP")
        .flatMap(g => [...(g.children ?? [])].filter(o => o.tagName === "OPTION" && o.value).map(o => o.value));
      const seededAlly = topOpts.find(v => allySet.has(v)) ?? "";
      const seededOpps = seededAlly ? topOpts.filter(v => v !== seededAlly) : topOpts;
      wrapper.dataset.sc2OptionSig = JSON.stringify({ opps: seededOpps, ally: seededAlly, gm: gmOpts });
      wrapper.dataset.sc2AllySig = JSON.stringify(initialAllies);
    }
    const fields = DEFAULT_FIELD_MAP[select.name] ?? {};
    const apply = () => applyOpposedOptionPrefill(wrapper, select, fields);
    select.addEventListener("change", () => {
      apply();
      const suggestion = wrapper.querySelector(".sc2-target-suggestion");
      if (suggestion && select.value) suggestion.hidden = true;
      const status = wrapper.querySelector(".sc2-target-status");
      if (status && select.value) {
        status.textContent = "";
        status.hidden = true;
      }
    });
    const btn = wrapper.querySelector(".sc2-confirm-suggestion");
    btn?.addEventListener("click", () => {
      const uuid = btn.dataset?.sc2SuggestTarget ?? "";
      if (!uuid || ![...(select.options ?? [])].some(o => o.value === uuid)) return;
      select.value = uuid;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    for (const allyBtn of wrapper.querySelectorAll(".sc2-pick-ally")) {
      wireAllyButton(allyBtn, select, wrapper);
    }
    // Threaten One Warning toggle dynamically updates eligible opponents in place.
    if (actor && wrapper.dataset?.sc2OpposedPicker === "threaten") {
      const warningBox = form.querySelector?.('[name="threatenOneWarning"]');
      warningBox?.addEventListener?.("change", () => {
        refreshOpposedPicker(wrapper, actor, {
          eligibilityOptions: { ...resolveOpts(wrapper), oneWarning: warningBox.checked === true }
        });
      });
    }
    if (preserveRestored) {
      if (wrapper.dataset) wrapper.dataset.sc2LastPrefilledUuid = select.value ?? "";
      for (const fieldName of Object.values(fields)) {
        const el = form.querySelector?.(`[name="${fieldName}"]`);
        if (el?.dataset) el.dataset.sc2UserEdited = "true";
      }
    } else if (select.value && isWrapperActive(wrapper, form)) {
      apply();
    }
  }

  if (!actor || !wrappers.length) return;

  // When switching named checks in a multi-check skill dialog, refresh Grapple eligibility and prefill whichever
  // opposed picker just became active (if it already has an auto-selected target).
  if (checkSelect && checkSelect.dataset?.sc2OpposedCheckWired !== "true") {
    if (checkSelect.dataset) checkSelect.dataset.sc2OpposedCheckWired = "true";
    checkSelect.addEventListener?.("change", () => {
      for (const wrapper of wrappers) {
        if (!isWrapperActive(wrapper, form)) continue;
        if (wrapper.dataset?.sc2OpposedPicker === "grapple") {
          refreshOpposedPicker(wrapper, actor, { eligibilityOptions: resolveOpts(wrapper) });
        } else {
          const select = wrapper.querySelector("select");
          if (select?.value) applyOpposedOptionPrefill(wrapper, select, DEFAULT_FIELD_MAP[select.name] ?? {});
        }
      }
    });
  }

  const revalidateActiveBeforeCommit = event => {
    for (const wrapper of wrappers) {
      if (!isWrapperActive(wrapper, form)) continue;
      const select = wrapper.querySelector("select");
      if (!select?.value) continue;
      const warningBox =
        wrapper.dataset?.sc2OpposedPicker === "threaten" ? form.querySelector?.('[name="threatenOneWarning"]') : null;
      const ok = refreshOpposedPicker(wrapper, actor, {
        eligibilityOptions: {
          ...resolveOpts(wrapper),
          ...(warningBox ? { oneWarning: warningBox.checked === true } : {})
        },
        focusOnAmbiguous: true
      });
      if (!ok) {
        event.preventDefault?.();
        event.stopImmediatePropagation?.();
        return;
      }
    }
  };

  // Immediate pre-submission & DialogV2 confirm-button revalidation for active pickers only.
  if (form && form.dataset?.sc2OpposedSubmitWired !== "true") {
    if (form.dataset) form.dataset.sc2OpposedSubmitWired = "true";
    form.addEventListener?.("submit", revalidateActiveBeforeCommit, true);
    for (const okBtn of form.querySelectorAll?.('button[data-action="ok"], button[type="submit"]') ?? []) {
      okBtn.addEventListener?.("click", revalidateActiveBeforeCommit, true);
    }
  }

  // Live revalidation on target/token/vision updates (coalesced via rAF; guarded against duplicate registration).
  if (globalThis.Hooks?.on && globalThis.Hooks?.off && root.dataset?.sc2OpposedHooksWired !== "true") {
    if (root.dataset) root.dataset.sc2OpposedHooksWired = "true";
    let rafId = null;
    const runRefresh = () => {
      rafId = null;
      if (root.isConnected === false) {
        cleanup();
        return;
      }
      for (const wrapper of wrappers) {
        const warningBox =
          wrapper.dataset?.sc2OpposedPicker === "threaten" ? form.querySelector?.('[name="threatenOneWarning"]') : null;
        refreshOpposedPicker(wrapper, actor, {
          eligibilityOptions: {
            ...resolveOpts(wrapper),
            ...(warningBox ? { oneWarning: warningBox.checked === true } : {})
          },
          focusOnAmbiguous: false
        });
      }
    };
    const onLiveChange = () => {
      if (typeof globalThis.requestAnimationFrame === "function") {
        if (rafId !== null) return;
        rafId = globalThis.requestAnimationFrame(runRefresh);
      } else {
        runRefresh();
      }
    };
    const hookIds = ["targetToken", "updateToken", "sightRefresh"].map(name => [
      name,
      globalThis.Hooks.on(name, onLiveChange)
    ]);
    const cleanup = () => {
      if (rafId !== null) {
        globalThis.cancelAnimationFrame?.(rafId);
        rafId = null;
      }
      if (root.dataset) root.dataset.sc2OpposedHooksWired = "";
      for (const [name, id] of hookIds) globalThis.Hooks.off(name, id);
    };
    dialog?.addEventListener?.("close", cleanup, { once: true });
  }
}

setOpposedPickerProvider({
  markup: opposedPickerMarkup,
  lookupName: (actor, uuid) =>
    observedAttackTargetChoices(actor, { world: true }).find(a => a.uuid === uuid)?.name ?? ""
});

rollPipeline.register({
  id: "tireContent:skill",
  dialogs: ["skill"],
  dialog: ({ key, actor }) =>
    key === "resolve"
      ? [
          {
            at: 211,
            html: fieldsMarkup([
              {
                details: loc`Tire action (p.361)`,
                fields: [
                  {
                    note: loc`Choose Tire Action above: half action, opposed Resolve (Con) against an adjacent opponent, error +1.`
                  },
                  raw(
                    opposedPickerMarkup({
                      actor,
                      action: "tire",
                      role: "attacker",
                      selectName: "tireOpponentUuid",
                      label: loc`Adjacent opponent`,
                      nameField: "tireOpponentName",
                      nameLabel: loc`Someone not on the map`
                    })
                  )
                ]
              }
            ])
          }
        ]
      : []
});
