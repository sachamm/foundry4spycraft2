/**
 * Unified 9-action opposed picker and per-action eligibility rules (W2.3).
 *
 * Covers all nine opposed combat actions:
 *   Diversion, Feint, Trip, Bull Rush, Threaten, Taunt, Grapple, Tire, Disarm.
 *
 * Enforces identical per-action eligibility in both the picker and `soleOpposedOpponent()`,
 * respects per-recipient visibility (`tokenSeen()`), sorts opponents first with allies folded,
 * pre-fills editable map measurements (size difference, distance, adjacency), and keeps
 * "Someone not on the map" as the sole off-map text entry.
 */
import { esc, raw } from "../html.mjs";
import { fieldsMarkup } from "../dialog-fields.mjs";
import { loc } from "../i18n.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { setOpposedPickerProvider } from "../rolls/dialogs/skill.mjs";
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

/** Prior damage dealt by `actor` to `target` for Threaten eligibility (p.361). */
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
  const flagged = target.flags?.spycraft2?.damageByAttacker?.[actor.uuid];
  if (flagged) {
    return {
      vitalityLoss: Math.max(0, Math.trunc(Number(flagged.vitalityLoss) || 0)),
      woundLoss: Math.max(0, Math.trunc(Number(flagged.woundLoss) || 0))
    };
  }
  let vitalityLoss = 0;
  let woundLoss = 0;
  const combatId = options.combat?.id ?? globalThis.game?.combat?.id ?? "";
  for (const message of values(globalThis.game?.messages)) {
    const f = message?.flags?.spycraft2;
    if (!f || f.superseded) continue;
    const applied = f.damageApplied ?? f.appliedDamage ?? null;
    if (!applied) continue;
    if (combatId && applied.combatId && applied.combatId !== combatId) continue;
    if (applied.attackerUuid !== actor.uuid || applied.targetUuid !== target.uuid) continue;
    vitalityLoss += Math.max(0, Math.trunc(Number(applied.vitalityLoss) || 0));
    woundLoss += Math.max(0, Math.trunc(Number(applied.woundLoss) || 0));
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
        if (sizeDifference !== null) {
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

  return {
    eligible: reasons.length === 0,
    reasons,
    map: {
      distanceFeet: dist,
      adjacent: isAdjacent,
      sizeDifference,
      withinReach: inReach,
      withinCqb: inCqb,
      armed,
      los: los ? los.clear : null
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

function optionTag(entry, { selected = "", showSize = false } = {}) {
  const label = entry.away ? loc`${entry.name} (not on the scene)` : entry.name;
  const sizeText = showSize && entry.actor?.system?.size ? ` — ${loc`Size`} ${entry.actor.system.size}` : "";
  return `<option value="${esc(entry.uuid)}"${entry.uuid === selected ? " selected" : ""}>${esc(`${label}${sizeText}`)}</option>`;
}

/**
 * Render the unified opposed-action picker HTML (opponents first, allies folded, stale unseen target recovery,
 * intentional soleOpponent suggestion, and "Someone not on the map" as the sole off-map text entry).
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
  const allyHtml = choices.allies.length
    ? `<optgroup label="${esc(loc`Allies`)}">${choices.allies
        .map(e => optionTag(e, { selected: autoTarget, showSize }))
        .join("")}</optgroup>`
    : "";
  const gmOverrideHtml =
    isGM && includeIneligibleForGM && choices.ineligible.length
      ? `<optgroup label="${esc(loc`Other characters (GC override)`)}">${choices.ineligible
          .map(e => optionTag(e, { selected: autoTarget, showSize }))
          .join("")}</optgroup>`
      : "";

  const prefillMap = Object.fromEntries(
    choices.all.map(e => [
      e.uuid,
      {
        name: e.name,
        sizeDiff: e.map.sizeDifference,
        distance: e.map.distanceFeet,
        adjacent: e.map.adjacent,
        armed: e.map.armed,
        los: e.map.los,
        withinReach: e.map.withinReach,
        withinCqb: e.map.withinCqb
      }
    ])
  );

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
    nameField ? `data-sc2-map-prefill="${esc(JSON.stringify(prefillMap))}"` : "",
    nameField ? `data-sc2-name-field="${esc(nameField)}"` : ""
  ]
    .filter(Boolean)
    .join(" ");

  return `<div class="sc2-opposed-picker" ${dataAttrs}><label>${esc(label || loc`Opponent`)} <select name="${esc(selectName)}"><option value="">${esc(effectiveBlank)}</option>${oppHtml}${allyHtml}${gmOverrideHtml}</select></label>${statusHtml}${suggestionHtml}${sightHtml}${textEntryHtml}</div>`;
}

/**
 * Prefill editable opposed fields (size difference, distance, adjacency, name) from the selected option's map data.
 * Fields the user edited by hand stay untouched until a different character is chosen.
 */
export function applyOpposedOptionPrefill(container, select, fieldMap = {}) {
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

  let prefill;
  try {
    const map = JSON.parse(container.dataset?.sc2MapPrefill ?? "{}");
    prefill = select.value ? (map[select.value] ?? null) : null;
  } catch {
    prefill = null;
  }

  if (!select.value || !prefill) {
    if (nameInput && nameInput.dataset?.sc2Prefilled === "true") {
      nameInput.value = "";
      nameInput.dataset.sc2Prefilled = "";
    }
    return false;
  }

  if (nameInput && prefill.name) {
    if (!nameInput.value || nameInput.dataset?.sc2Prefilled === "true") {
      nameInput.value = prefill.name;
      if (nameInput.dataset) nameInput.dataset.sc2Prefilled = "true";
    }
  }
  if (sizeInput && Number.isSafeInteger(prefill.sizeDiff)) {
    if (sizeInput.value === "" || sizeInput.value === "0" || sizeInput.dataset?.sc2Measured === sizeInput.value) {
      sizeInput.value = String(prefill.sizeDiff);
      if (sizeInput.dataset) sizeInput.dataset.sc2Measured = sizeInput.value;
    }
  }
  if (distInput && Number.isFinite(prefill.distance)) {
    if (distInput.value === "" || distInput.dataset?.sc2Measured === distInput.value) {
      distInput.value = String(prefill.distance);
      if (distInput.dataset) distInput.dataset.sc2Measured = distInput.value;
    }
  }
  if (adjInput && typeof prefill.adjacent === "boolean") {
    if (!adjInput.checked || adjInput.dataset?.sc2Measured === "true") {
      adjInput.checked = prefill.adjacent;
      if (adjInput.dataset) adjInput.dataset.sc2Measured = prefill.adjacent ? "true" : "";
    }
  }
  if (armedInput && typeof prefill.armed === "boolean") {
    if (!armedInput.checked || armedInput.dataset?.sc2Measured === "true") {
      armedInput.checked = prefill.armed;
      if (armedInput.dataset) armedInput.dataset.sc2Measured = prefill.armed ? "true" : "";
    }
  }
  if (losInput && typeof prefill.los === "boolean") {
    if (!losInput.checked || losInput.dataset?.sc2Measured === "true") {
      losInput.checked = prefill.los;
      if (losInput.dataset) losInput.dataset.sc2Measured = prefill.los ? "true" : "";
    }
  }
  if (rangeInput && typeof prefill.withinReach === "boolean") {
    const inRange = prefill.withinReach || prefill.withinCqb === true;
    if (!rangeInput.checked || rangeInput.dataset?.sc2Measured === "true") {
      rangeInput.checked = inRange;
      if (rangeInput.dataset) rangeInput.dataset.sc2Measured = inRange ? "true" : "";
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
  disarmOpponentUuid: {
    nameField: "opponentLabel",
    distanceField: "distanceFeet"
  }
};

/** Wire map prefill and intentional suggestion confirmation for every `.sc2-opposed-picker` in a dialog root. */
export function wireOpposedPickers(root) {
  if (!root?.querySelectorAll) return;
  for (const wrapper of root.querySelectorAll(".sc2-opposed-picker")) {
    if (wrapper.dataset?.sc2Wired === "true") continue;
    if (wrapper.dataset) wrapper.dataset.sc2Wired = "true";
    const select = wrapper.querySelector("select");
    if (!select) continue;
    const fields = DEFAULT_FIELD_MAP[select.name] ?? {};
    const apply = () => applyOpposedOptionPrefill(wrapper, select, fields);
    select.addEventListener("change", () => {
      apply();
      const suggestion = wrapper.querySelector(".sc2-target-suggestion");
      if (suggestion && select.value) suggestion.hidden = true;
    });
    const btn = wrapper.querySelector(".sc2-confirm-suggestion");
    btn?.addEventListener("click", () => {
      const uuid = btn.dataset?.sc2SuggestTarget ?? "";
      if (!uuid || ![...(select.options ?? [])].some(o => o.value === uuid)) return;
      select.value = uuid;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    if (select.value) apply();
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
