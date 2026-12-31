import { optionsMarkup, fieldsMarkup, raw } from "./dialog-kit.mjs";
import { deletionEntry, replacementEntry } from "../rules/record-patch.mjs";
import { checkCandidates } from "../rules/check-candidates.mjs";
import { attackTargetName } from "../rules/outcomes.mjs";
import { characterName } from "../rules/token-numbers.mjs";
import {
  TARGET_NAME_SLOT,
  canRevealHiddenTargetTo,
  hiddenTargetRecipients,
  isAttackTargetHidden,
  isTargetGCHidden,
  maskTargetNameWithSlot
} from "../rules/target-visibility.mjs";
import { opponentsFirst } from "./target-order.mjs";
import { flankingResolutionAssessment, meleeReach } from "./map.mjs";
import { baseReachFeet, tokenReachFeet } from "../rules/map.mjs";
import { flankingAttackEffects } from "../rules/class-checks.mjs";
import { actorOutOfFight, actorDamageFinished } from "../rules/condition-context.mjs";
import { queueFlatFootedEnd, deliverFlatFootedEnd, combatTurnMark } from "./flat-footed-delivery.mjs";
import { applyElectricalOutcome } from "./electrical-outcomes.mjs";
/**
 * The join between an attack, its target and the target's health.
 *
 *  - "Resolve against Defense" on an attack card reads the target's Defense, settles hit or miss (and the shots of a
 *    Burst or Autofire that land) and confirms the check's outcome.
 *  - "Roll damage" on a hit carries the target and the attack on to the damage roll.
 *  - "Apply damage to a target" on a damage card takes the damage off a special character's vitality and wounds,
 *    records stress and subdual damage, hands a special damage type to its own rules, or rolls a standard NPC's or
 *    a vehicle's Damage save. "Apply the blast to everyone caught" does it for each character in a blast.
 *  - A report that calls for a save (a hit of 25 or more, a stress or subdual threshold) carries a button that makes
 *    the character's save through the usual save roll; the save's card then applies the result.
 *
 * The rules are in module/rules/damage-application.mjs. Whoever applies damage must own the target: the GC, or the
 * target's own player.
 */
import { followStep, postUndo, withUndo } from "./undo.mjs";
import { settleDamageBatch, damageBatchLines } from "./damage-batch.mjs";
import { calledShotArmorConflict } from "../rules/called-shot.mjs";
import { readSetting } from "../settings.mjs";
import { esc } from "../html.mjs";
import { rollPipeline } from "../rules/roll-pipeline.mjs";
import { npcDefenseRerollOutcome } from "../rules/gc/post-hit-defense.mjs";
import { enhanceDamageDialog } from "./dialog-sections.mjs";
import {
  attackKindOf,
  checkedDefenseInput,
  appliedDamageEntries,
  applyDamageLabel,
  reportText,
  attackOutcome,
  byHandText,
  criticalDamageDefaults,
  damageProfile,
  drForAttack,
  damageReductionBreakdown,
  drWithoutWornArmor,
  knockoutDuration,
  lethalHitLines,
  lethalHitPlan,
  reducedDamage,
  woundState
} from "../rules/damage-application.mjs";
import { convertedDamageProfile } from "../rules/damage-conversion.mjs";
import { specialistDefense } from "../rules/weapon-specialist.mjs";
import { incomingDefensePlan } from "../rules/defense.mjs";
import { sharpshooterDefensePlan } from "../rules/sharpshooter.mjs";
import { reconcileAttackDefenseModifiers, MODIFIER_IDS } from "../rules/attack-defense-ledger.mjs";
import { sensoryDefensePlan } from "../rules/senses.mjs";
import { campaignStress } from "../rules/campaign-rules.mjs";
import { resolvedTargetRole } from "../rules/npc-qualities.mjs";
import { blastIncrementFeet } from "../rules/combat-actions.mjs";
import { blastExposurePlan } from "../rules/blast-exposure.mjs";
import {
  COVER_STOPS,
  coverInterceptionSummary,
  interceptedBasis,
  prepareCoverAttack,
  confirmPreparedCover,
  reviewCoverSaves
} from "./cover-interception.mjs";
import {
  burstAutofireBatchPlan,
  makeBurstAutofireBatchIds,
  perHitBatchEvaluation
} from "../rules/burst-autofire-batch.mjs";
import {
  coveredAttackOutcome,
  validateCoverAttack,
  coverDamageDelivery,
  coverRequestPending
} from "../rules/cover-interception.mjs";
import { validateGrappleDamageDelivery } from "../documents/actor/grapple-damage.mjs";
import { blastTargetRows, blastGeometryFields, measuredBlastActors } from "./blast-dialog.mjs";
import { DAMAGE_TYPES, DAMAGE_TYPE_LABELS } from "../rules/damage-types.mjs";
import { damageResistancePlan } from "../rules/resistances.mjs";
import { criticalInjuryResult, criticalInjuryRollPlan, surgeryDCNow } from "../rules/critical-injuries.mjs";
import { SUBDUAL_ATTACK_KINDS } from "../rules/subdual-defense.mjs";
import { setConditionStatus } from "../rules/condition-status.mjs";
import { conditionDuration, setCondition as condition, woundConditions } from "./wound-conditions.mjs";
import { nonLethalDamage } from "./nonlethal-damage.mjs";
export { accumulatedDamageLines, nonLethalTotals, nonLethalDamage } from "./nonlethal-damage.mjs";
import { npcDamageSave, npcIsSpecial, spendProfile } from "./gc/npc-play.mjs";
import { recordAutomaticFluidEvent } from "./gc/combat.mjs";
import { exposeToFire, hazardSaveResolvers } from "./hazards.mjs";
import { sufferTypedDamage } from "./damage-types.mjs";
import { rollCriticalInjury } from "./critical-injuries.mjs";
import { blastCaught, coverBetween, coverCheck, mapAvailable } from "./map.mjs";
import { hasDamageSaveBonus, rollObjectDamageSave } from "./vehicle-play.mjs";
import { systemDialog } from "./dialog-theme.mjs";
import { gunplayCountGain, juggernautConversion } from "../rules/class-combat.mjs";
import { shiftCount } from "./dueling.mjs";
import { askGC, askTimeoutSeconds, gcAvailable, markCard, registerRelay, requesterConcern } from "./gc-relay.mjs";
import { whileAsking } from "./held-requests.mjs";
import { heldDeadline } from "../rules/held-clock.mjs";
import { countNoun, loc, locKey } from "../i18n.mjs";
import { announce } from "../announcements.mjs";
import { lastRefusalMessage, refusalCount, refuse, refuseOrThrow, Refusal } from "../error-notices.mjs";
import { COVER_GRADES, coverPlan, precisionTakedownGrade } from "../rules/cover.mjs";
import { cqbRangedWeapon } from "../rules/cqb.mjs";
import { classFeatureLevels } from "../rules/class-features.mjs";
import { sniperWeapon } from "../rules/sniper.mjs";
import { hasSneakAttackSource, knownSneakAttackImmunity, sneakAttackDamagePlan } from "../rules/sneak-attack.mjs";
import { skipDialog } from "./remembered-choices.mjs";
import { sealGCAdjudicationSecret } from "./gc/client-secrets.mjs";

import { currentInjuryEffects, currentCampaignRules } from "../rules/gc/campaign.mjs";
import { applyShaken } from "./shaken-application.mjs";
import { applyNpcStressDrained } from "./stress-drained.mjs";
import {
  beginNpcDefenseReview,
  reviewNpcHitDefense,
  reopenNpcHitDefenseDecision,
  cancelNpcHitDefenseReopening
} from "./gc/post-hit-defense.mjs";
import { npcDefenseFinalizedSnapshot } from "../rules/gc/post-hit-defense.mjs";
import { queueResources, ResourceBusyError } from "../services/transactions.mjs";
import {
  OPERATION_JOURNAL_SETTING,
  OPERATION_STATES,
  getOperationJournal,
  isLeadGC,
  selectCardOperationId
} from "../services/operation-journal.mjs";
import { eligibleAttackDamageHits } from "./attack-damage-benefits.mjs";
import { eligibleSideStanceHits } from "./side-stance-damage.mjs";
import { damageApplicationKey } from "../rules/attack-damage-hits.mjs";
import { countContextFor } from "../documents/actor/count-shifts.mjs";
import { redrawDrawnCard } from "../chat-redraw.mjs";
import { renderAfterCover } from "../rolls/damage-results.mjs";
import {
  acquireDamageHit,
  validateDamageHit,
  damageHitCount,
  assertDamageNotStarted,
  reviewDamageHits
} from "../documents/actor/damage-hits.mjs";
import {
  beginDamageApplication,
  finishDamageApplication,
  recordDamageComponent,
  damageApplicationUndo,
  damageApplications,
  reviewDamageApplication
} from "../documents/actor/damage-applications.mjs";

const values = c => (typeof c?.values === "function" ? [...c.values()] : Array.isArray(c) ? c : []);
const TARGET_TYPES = ["agent", "npc", "vehicle"];
/** Whether a token of this actor is in this user's view on the current scene (not hidden, not out of sight). */
export const tokenInView = actor => {
  const tokens = actor?.token ? [actor.token.object ?? { document: actor.token }] : (actor?.getActiveTokens?.() ?? []);
  return tokens.some(token => token && token.document?.hidden !== true && token.visible !== false);
};
const canSee = actor =>
  actor?.isOwner === true || game.user?.isGM === true || actor?.visible === true || tokenInView(actor);
/** Post a report. `pendingSave` makes it a card with a button that rolls the save it calls for. */
export const postDamageReport = (
  actor,
  lines,
  { pendingSave = null, rolls = [], hideTargetName = false, reportTemplates = null } = {}
) =>
  ChatMessage.create({
    speaker: hideTargetName ? { alias: loc`Damage result` } : ChatMessage.getSpeaker({ actor }),
    ...(hideTargetName ? { whisper: hiddenTargetRecipients(actor) } : {}),
    content: `<div class="spycraft2 chat-note">${lines
      .filter(Boolean)
      .map(line => `<p>${line}</p>`)
      .join("")}</div>`,
    ...(rolls.length ? { rolls } : {}),
    flags: {
      spycraft2: {
        actorUuid: actor.uuid,
        checkKind: "note",
        damageReport: reportText(lines),
        ...(hideTargetName ? { targetNameHidden: true } : {}),
        ...(hideTargetName && Array.isArray(reportTemplates) && reportTemplates.length ? { reportTemplates } : {}),
        ...(pendingSave ? { pendingSave } : {})
      }
    }
  });

const post = (actor, lines, options = {}) => {
  const hideTargetName = options.hideTargetName ?? isTargetGCHidden(actor);
  if (!hideTargetName) return postDamageReport(actor, lines, { ...options, hideTargetName: false });
  const maskedLines = [];
  const lineTemplates = [];
  for (const line of lines) {
    const masked = maskTargetNameWithSlot(line, actor, { html: true });
    maskedLines.push(masked.text);
    lineTemplates.push(masked.template);
  }
  return postDamageReport(actor, maskedLines, {
    ...options,
    hideTargetName: true,
    reportTemplates: reportText(lineTemplates)
  });
};

function targetedTokens(exclude) {
  return values(game.user?.targets).filter(({ actor }) => TARGET_TYPES.includes(actor?.type) && actor.uuid !== exclude);
}

function singleAttackTarget(attacker) {
  const tokens = targetedTokens(attacker.uuid);
  return tokens.length === 1 ? tokens[0].actor : null;
}

/**
 * Characters and vehicles an attack or its damage can be settled against: targeted tokens first.
 * @param {object} [options]
 * @param {string} [options.exclude]   an actor uuid left out (the attacker, when resolving its own attack)
 * @param {"always"|"fallback"} [options.offScene]  "fallback" lists characters with no token on the scene only
 *                                     when nobody on the scene or in a combat can be chosen
 */
export function targetChoices({ exclude = "", offScene = "always", include = [] } = {}) {
  const actors = new Map();
  const defeated = new Set(
    [game.combat, ...values(game.combats)]
      .filter(c => c?.started)
      .flatMap(c => (c.turns ?? []).filter(t => t.isDefeated).map(t => t.actor?.uuid))
  );
  const allowed = (actor, explicit = false) =>
    TARGET_TYPES.includes(actor?.type) &&
    actor.uuid !== exclude &&
    (explicit || (!actorOutOfFight(actor) && !defeated.has(actor.uuid)));
  const targeted = targetedTokens(exclude);
  for (const token of targeted) actors.set(token.actor.uuid, token.actor);
  // The target an attack card already names stays choosable, seen or not: the attack was made against it.
  for (const uuid of include.filter(Boolean)) {
    let actor;
    try {
      actor = fromUuidSync(uuid);
    } catch {
      actor = null;
    }
    if (allowed(actor, true) && !actors.has(actor.uuid)) actors.set(actor.uuid, actor);
  }
  const add = (actor, shown = false) => {
    if (allowed(actor) && (shown || canSee(actor)) && !actors.has(actor.uuid)) actors.set(actor.uuid, actor);
  };
  // The fight in view, then any other fight on the scene in view: a fight on another scene is not offered. A
  // combatant the tracker shows is listed even out of this character's sight, as the Attack dialog lists it.
  const sceneId = globalThis.canvas?.scene?.id ?? null;
  for (const turn of game.combat?.turns ?? []) add(turn.actor, turn.hidden !== true);
  for (const combat of values(game.combats))
    if (!sceneId || !combat.scene || combat.scene.id === sceneId)
      for (const turn of combat.turns ?? []) add(turn.actor, turn.hidden !== true);
  // Tokens on the scene in view, then characters with no token there, which are marked as not on the scene.
  for (const token of values(globalThis.canvas?.scene?.tokens)) add(token.actor);
  // A sidebar actor whose unlinked token copies are already listed is the template for those copies, not another
  // character in play, so it is not offered beside them.
  const copied = new Set(
    [...actors.values()].filter(actor => actor.isToken).map(actor => actor.token?.actorId ?? actor.baseActor?.id)
  );
  if (offScene === "always" || !actors.size)
    for (const actor of values(game.actors)) if (!copied.has(actor.id)) add(actor);
  return {
    actors: opponentsFirst([...actors.values()], exclude ? globalThis.fromUuidSync?.(exclude) : null),
    selected: targeted.length === 1 ? targeted[0].actor.uuid : ""
  };
}

/** Derive the measured Table 5.14 sensory Defense modifier recorded on an attack check (W1.4, p.351). */
export function sensoryDefenseFromCheck(check = {}, attacker = null, { target = null } = {}) {
  const empty = { specified: false, blinded: false, targetDefenseBonus: 0, breakdown: [], notes: [] };
  const rawLight = check?.ambientLight ?? check?.attackContext?.ambientLight ?? null;
  const ambientLight =
    typeof rawLight === "string"
      ? rawLight
      : rawLight && typeof rawLight === "object" && rawLight.specified !== false
        ? (rawLight.ambientLight ?? "")
        : "";
  const rawFog = check?.fogSmoke ?? check?.attackContext?.fogSmoke ?? null;
  const fogSmoke = rawFog && typeof rawFog === "object" && rawFog.specified !== false ? rawFog : null;
  const precipitation = check?.precipitation ?? check?.attackContext?.precipitation ?? "";
  const storm = check?.storm ?? check?.attackContext?.storm ?? false;
  const underwater = check?.underwater ?? check?.attackContext?.underwater ?? "";
  const recordedSensory = check?.sensoryConditions ?? check?.attackContext?.sensoryConditions ?? null;
  const blinded =
    recordedSensory?.blinded === true ||
    check?.attackContext?.sensoryConditions?.blinded === true ||
    check?.attackContext?.blinded === true;
  const deafened =
    recordedSensory?.deafened === true ||
    check?.attackContext?.sensoryConditions?.deafened === true ||
    check?.attackContext?.deafened === true;
  const distanceFeet = check?.attackContext?.distanceFeet ?? check?.attackContext?.distance ?? null;
  const resolvedTarget =
    target ??
    (check?.attackContext?.targetActorUuid ? globalThis.fromUuidSync?.(check.attackContext.targetActorUuid) : null);
  const targetCharacter =
    typeof check?.attackContext?.targetCharacter === "boolean"
      ? check.attackContext.targetCharacter
      : typeof recordedSensory?.targetCharacter === "boolean"
        ? recordedSensory.targetCharacter
        : resolvedTarget
          ? resolvedTarget.type === "agent" || resolvedTarget.type === "npc"
          : check?.attackContext?.targetKind !== "object" && check?.attackContext?.targetKind !== "vehicle";
  const systemSnapshot =
    recordedSensory && attacker?.system
      ? {
          ...attacker.system,
          conditionContext: {
            ...(attacker.system.conditionContext ?? {}),
            blinded,
            deafened
          }
        }
      : (attacker?.system ?? {});
  try {
    return sensoryDefensePlan(systemSnapshot, {
      ambientLight,
      obscurant: fogSmoke?.obscurant ?? "",
      obscurantDensity: fogSmoke?.obscurantDensity ?? "",
      precipitation,
      storm,
      underwater,
      blinded,
      deafened,
      targetCharacter,
      distanceFeet
    });
  } catch {
    return empty;
  }
}

/**
 * Evaluate GM-private flanking resolution adjustments (unrevealed NPC flanking immunity or hidden allies).
 * Players cannot settle attacks that require private GC flanking review; GCs receive the exact adjustment (+2 to
 * neutralize a negated flank, −2 to credit a hidden flanker) without leaking hidden facts onto the public card.
 */
export function resolveFlankingAdjustment(
  check,
  attacker,
  target,
  { viewerIsGM = false, tokenId = null, override = null } = {}
) {
  const empty = {
    requiresPrivateGCReview: false,
    blockedForPlayer: false,
    defenseAdjustment: 0,
    hideDefense: false,
    gcNote: ""
  };
  if (!attacker || !target) return empty;
  const melee = check?.attackContext?.ranged === false;
  const rawDueling = check?.attackContext?.duelingReach;
  const hasDuelingReach =
    rawDueling === true || (Boolean(rawDueling) && typeof rawDueling === "object" && !rawDueling.blocked);
  const recordedExtraReach = Number(check?.attackContext?.reach?.extraReachFeet) || 0;
  const reachFeet = melee
    ? Number.isFinite(check?.attackContext?.reachFeet) && check.attackContext.reachFeet >= 5
      ? check.attackContext.reachFeet
      : Math.max(
          tokenReachFeet(attacker, { duelingReach: hasDuelingReach }),
          baseReachFeet(attacker) + recordedExtraReach + (hasDuelingReach ? 5 : 0)
        )
    : null;
  const declaredFlanked = check?.attackContext?.targetFlanked === true;
  const recordedBonus = check?.attackContext?.flanking?.attackBonus;
  const weaponStub = {
    proficiency: check?.weaponProficiency ?? (melee ? "unarmed" : "handgun"),
    qualities: check?.weaponQualities ?? ""
  };
  let computedBonus = null;
  if (declaredFlanked && Number.isSafeInteger(recordedBonus) && recordedBonus > 0) {
    computedBonus = recordedBonus;
  } else {
    try {
      const planned = flankingAttackEffects(attacker.system ?? {}, weaponStub, {
        targetFlanked: true,
        distanceFeet: check?.attackContext?.distanceFeet ?? check?.attackContext?.distance ?? null
      });
      if (planned.blocked && !declaredFlanked) return empty;
      if (!planned.blocked && Number.isSafeInteger(planned.attackBonus) && planned.attackBonus > 0) {
        computedBonus = planned.attackBonus;
      }
    } catch {
      computedBonus = null;
    }
  }
  let assessment;
  try {
    assessment = flankingResolutionAssessment(attacker, target, {
      melee,
      reachFeet,
      tokenId,
      declaredFlanked,
      flankingBonus: computedBonus
    });
  } catch {
    return empty;
  }
  if (!assessment.requiresPrivateGCReview) return empty;
  if (!viewerIsGM) {
    return {
      requiresPrivateGCReview: true,
      blockedForPlayer: true,
      defenseAdjustment: 0,
      hideDefense: true,
      gcNote: ""
    };
  }
  const adjustment = Number.isSafeInteger(override) ? override : assessment.defenseAdjustment;
  const bonusMag = assessment.flankingBonus || Math.abs(assessment.defenseAdjustment) || 2;
  const gcNote = assessment.immunityBlocksDeclaredFlank
    ? loc`Private GC review: target cannot be flanked (${assessment.immunityReason || loc`immunity`}); +${bonusMag} Defense cancels the declared flanking bonus.`
    : loc`Private GC review: hidden ally qualifies to flank; −${bonusMag} Defense applies the +${bonusMag} flanking bonus privately.`;
  return {
    requiresPrivateGCReview: true,
    blockedForPlayer: false,
    defenseAdjustment: adjustment,
    hideDefense: adjustment !== 0,
    gcNote
  };
}

/** The Defense a target's sheet shows now, or null when it has none. */
export function defenseOf(target, weaponProficiency = "", { laser = false, flatFootedAtAttack } = {}) {
  const system = target?.system ?? {};
  if (target?.type === "agent" && typeof flatFootedAtAttack === "boolean")
    return incomingDefensePlan(system, { weaponProficiency, laser, flatFootedAtAttack }).total;
  const value = target?.type === "vehicle" ? (system.defenseNow?.total ?? system.defense) : system.defense?.total;
  const dodge =
    target?.type !== "vehicle" && !system.defense?.vulnerable && !laser
      ? specialistDefense(system, weaponProficiency).dodge
      : 0;
  const removed =
    laser && target?.type !== "vehicle"
      ? Math.max(0, (system.defense?.dodgeBonuses ?? 0) - (system.defense?.dodgeLost ?? 0))
      : 0;
  return Number.isSafeInteger(value) ? value + dodge - removed : null;
}

/**
 * The target an attack card recorded, when this viewer can read its Defense from the sheet: { actor, defense }.
 * A GC setting can hide NPC Defense from players; the one-click resolve then stays with the dialog.
 */
export function declaredTarget(check) {
  const uuid = check.attackContext?.targetActorUuid;
  const target = readableTarget(uuid && uuid !== check.actorUuid ? fromUuidSync(uuid) : null);
  if (target)
    target.defense = defenseOf(target.actor, check.weaponProficiency, {
      laser: check.attackContext?.damageType === "laser",
      flatFootedAtAttack: check.attackContext?.targetDefense?.flatFooted
    });
  return target;
}

/** The attack's declared non-agent target when this viewer can see it but not read its Defense, otherwise null. */
function hiddenDeclaredTarget(check) {
  const uuid = check.attackContext?.targetActorUuid;
  const actor = uuid && uuid !== check.actorUuid ? fromUuidSync(uuid) : null;
  // An agent target answers with its own Defense check first (and may report it), so only an NPC or a thing is settled
  // this way.
  return actor && actor.type !== "agent" && TARGET_TYPES.includes(actor.type) && canSee(actor) && !readableTarget(actor)
    ? actor
    : null;
}

/** { actor, defense } for a target whose Defense this viewer may read from its sheet, otherwise null. */
function readableTarget(actor) {
  if (!actor || !TARGET_TYPES.includes(actor.type) || !canSee(actor)) return null;
  if (!actor.isOwner && !game.user?.isGM && !defenseVisibleToPlayers()) return null;
  const defense = defenseOf(actor);
  return defense === null ? null : { actor, defense };
}

/** Players see an opponent's listed Defense when resolving (a world setting, off unless the GC turns it on). */
export function defenseVisibleToPlayers() {
  return readSetting("showDefenseToPlayers", false) === true;
}

/** A target's label in a picker: its token's name when it differs, and a mark for an actor not on the scene. */
export function targetLabel(actor) {
  // A name shared on the scene carries the token's own number, the same in every picker, card and the tracker.
  const name = characterName(actor);
  // The scene's token records count too: a card drawn before the canvas is ready (a reload) has no live tokens yet.
  const onScene =
    !!actor.token ||
    (actor.getActiveTokens?.().length ?? 0) > 0 ||
    // The scene this client looks at; the active scene stands in only when none is known (before the canvas).
    !![
      globalThis.game?.scenes?.viewed ??
        globalThis.game?.scenes?.get?.(globalThis.game?.user?.viewedScene) ??
        globalThis.game?.scenes?.active
    ].some(scene => !!scene?.tokens?.some?.(token => token.actorId === actor.id));
  return onScene || actor.type === "vehicle" ? name : loc`${name} (not on the scene)`;
}

/** An applied-damage record's target as the pickers name it; the recorded name when the target is gone. */
function appliedLabel(entry) {
  let actor;
  try {
    actor = entry?.targetUuid ? globalThis.fromUuidSync?.(entry.targetUuid) : null;
  } catch {
    actor = null;
  }
  const recorded = entry?.name ?? entry?.targetName ?? "";
  if (entry?.targetNameHidden) {
    return actor?.documentName === "Actor" && canRevealHiddenTargetTo(actor) ? targetLabel(actor) : loc`the target`;
  }
  // A target this viewer may not see keeps the name the record was written with.
  const visible =
    actor?.documentName === "Actor" &&
    (actor.visible ?? actor.testUserPermission?.(globalThis.game?.user, "LIMITED") ?? true);
  return visible ? targetLabel(actor) : recorded;
}

/** The name a target goes by on the map: its token's name, or the actor's when it has no token here. */
export const tokenName = characterName;

/** Number repeated labels ("Thug 1", "Thug 2") so identical tokens can be told apart in a picker. */
export function distinctLabels(labels) {
  const totals = new Map(),
    seen = new Map();
  for (const label of labels) totals.set(label, (totals.get(label) ?? 0) + 1);
  return labels.map(label => {
    if (totals.get(label) < 2) return label;
    const n = (seen.get(label) ?? 0) + 1;
    seen.set(label, n);
    return `${label} ${n}`;
  });
}

const targetOptions = (actors, selected, label, disabled = () => false) => {
  const labels = distinctLabels(actors.map(actor => label(actor)));
  return actors
    .map(
      (actor, index) =>
        `<option value="${esc(actor.uuid)}"${actor.uuid === selected ? " selected" : ""}${disabled(actor) ? " disabled" : ""}>${esc(labels[index])}</option>`
    )
    .join("");
};

/* -------------------------------------------- */
/*  Hit or miss                                  */
/* -------------------------------------------- */

/**
 * Settle a posted attack against a target's Defense and confirm its outcome.
 * @param {ChatMessage} message  the attack card
 * @param {object} [options]     { targetUuid, defense } to skip the dialog; { ask: true } to always show it.
 *                               With neither, an attack that recorded no target is settled straight away against
 *                               the one token the user has targeted, and the dialog opens only when there is none.
 * @param {object} [relay]       { stillAsked } for a player's request (gc-relay.mjs): throws when the GC's first cover
 *                               ruling comes after it ran out of time. A review saved on the card continues at any time.
 */
const resolvingAttacks = new Map();
export function resolveAttack(message, options = {}, { stillAsked } = {}) {
  const key = message.uuid ?? message.id;
  const open = resolvingAttacks.get(key);
  if (open) {
    // Asked again while the first review is still open (its own request may have run out): one review answers both,
    // and counts as long as the newer request does, or at any time once the GC resolves the attack directly.
    if (game.user?.isGM) {
      if (open.stillAsked) open.stillAsked = stillAsked;
      open.request = message.flags?.spycraft2?.coverRequest;
    }
    return open.work;
  }
  if (!game.user?.isGM && coverRequestPending(message.flags?.spycraft2))
    return Promise.resolve(refuse(loc`The GC is already ruling on the cover for this shot.`));
  const review = { request: message.flags?.spycraft2?.coverRequest, stillAsked, work: null };
  review.work = Promise.resolve()
    .then(async () => {
      let state = "failed",
        reason = "";
      try {
        const result = await resolveAttackOnce(message, options, { stillAsked: () => review.stillAsked?.() });
        state = result ? "complete" : "cancelled";
        return result;
      } catch (error) {
        // Kept on the card, which otherwise says the GC declined. A lowered cover ruled on too late leaves the card
        // ready to resolve again, as one nobody ruled on does (held-requests.mjs).
        reason = String(error?.message ?? "");
        if (error?.relayState === "expired" && review.request?.kind === "lowered") state = "cancelled";
        throw error;
      } finally {
        const { request } = review;
        if (
          game.user?.isGM &&
          ["waiting", "queued", "failed"].includes(request?.state) &&
          message.flags?.spycraft2?.coverRequest?.id === request.id
        )
          await message.update({
            "flags.spycraft2.coverRequest.state": state,
            ...(state === "failed" ? { "flags.spycraft2.coverRequest.reason": reason } : {})
          });
      }
    })
    .finally(() => resolvingAttacks.delete(key));
  resolvingAttacks.set(key, review);
  return review.work;
}

async function resolveAttackOnce(message, options = {}, { stillAsked } = {}) {
  const check = message.flags?.spycraft2,
    attacker = check?.actorUuid ? fromUuidSync(check.actorUuid) : null;
  if (!attacker?.isOwner || check.checkKind !== "attack" || !Number.isFinite(check.effectiveTotal)) return null;
  if (check.npcDefensePending)
    return reviewNpcHitDefense(message, {
      finalize: (resolution, target, id) =>
        settleAttackResolution(message, attacker, target, resolution, {
          npcDefenseReviewId: id,
          ...(check.coverAwaiting ? { coverReviewId: check.coverAwaiting.id } : {})
        })
    });
  if (check.coverAwaiting) return resolveCoverAttack(message, attacker, options);
  assertDamageNotStarted(attacker, message);
  // What the card held when this began: a resolution someone else puts on it while the dialog is open is not overwritten.
  const openedOn = JSON.stringify(check.attackResolution ?? null);
  const openedDefense = JSON.stringify(check.incomingDefense ?? null);
  const workflow = () =>
    JSON.stringify([
      message.flags?.spycraft2?.coverRequest,
      message.flags?.spycraft2?.coverAwaiting,
      message.flags?.spycraft2?.npcDefensePending,
      message.flags?.spycraft2?.gcPostHitDefense,
      message.flags?.spycraft2?.resolved,
      message.flags?.spycraft2?.superseded
    ]);
  const openedWorkflow = workflow();
  if (check.gcPostHitDefense) return refuse(loc`This attack already has a finalized GC Defense decision.`);
  if (check.resolved || check.superseded) return refuse(loc`This attack has already been resolved or replaced.`);
  if (check.npcDefenseReroll) {
    try {
      const resolution = npcDefenseRerollOutcome(check.npcDefenseReroll, check),
        target = await fromUuid(check.npcDefenseReroll.targetUuid);
      if (target?.type !== "npc")
        return refuse(loc`The original NPC target is unavailable; ask the GC to review this replacement attack.`);
      const review = await beginNpcDefenseReview(message, attacker, target, resolution);
      return review ?? settleAttackResolution(message, attacker, target, resolution);
    } catch (error) {
      return refuseOrThrow(error);
    }
  }
  let input = options;
  // Whether the values came from this user's own dialog, not from a Defense check its target reported.
  let typedHere = false;
  const declared = check.attackContext?.targetActorUuid || "";
  const measuredSensory = sensoryDefenseFromCheck(check, attacker);
  if (
    options.ask !== true &&
    !check.attackResolution &&
    (input.defense === undefined || input.defense === "") &&
    input.cover === undefined
  ) {
    const reported = checkedDefenseInput(check, input.targetUuid || declared);
    if (reported) input = { ...input, ...reported, baseFromReportedDefense: true };
  }
  if (input.defense === undefined && input.targetUuid === undefined) {
    const quick =
      options.ask !== true && !check.attackResolution && !declared
        ? readableTarget(singleAttackTarget(attacker))
        : null;
    if (quick) input = { ...input, targetUuid: quick.actor.uuid, defense: "" };
  }
  if (input.defense === undefined && input.targetUuid === undefined) {
    const choices = targetChoices({ exclude: attacker.uuid, offScene: "fallback", include: [declared] }),
      selected = (declared !== attacker.uuid && declared) || choices.selected;
    const presetCover =
      input.cover !== undefined &&
      input.cover !== "" &&
      input.cover !== null &&
      Number.isSafeInteger(Number(input.cover))
        ? Math.max(0, Math.min(4, Number(input.cover)))
        : null;
    const reachLine = uuid => {
      if (check.attackContext?.ranged !== false) return "";
      const feet =
        5 + (check.attackContext?.reach?.extraReachFeet ?? 0) + (check.attackContext?.duelingReach === true ? 5 : 0);
      const measured = meleeReach(attacker, feet, uuid);
      return measured
        ? loc`${measured.targetName}: ${measured.distanceFeet} ft. away; ${measured.within ? loc`within` : loc`beyond`} Reach ${feet} ft.`
        : loc`Reach ${feet} ft.; map measurement unavailable. The GC checks the distance.`;
    };
    let mapCover = null;
    const chosenActor = selected ? fromUuidSync(selected) : null;
    try {
      mapCover = chosenActor ? coverBetween(attacker, chosenActor, { tokenId: message.speaker?.token }) : null;
    } catch {
      mapCover = null;
    }
    const dialogFlank = resolveFlankingAdjustment(check, attacker, chosenActor, {
      viewerIsGM: game.user?.isGM === true,
      tokenId: message.speaker?.token
    });
    if (dialogFlank.blockedForPlayer) {
      if (gcAvailable()) {
        ui.notifications.info(loc`Sent to the GC to resolve.`);
        return await askGC("resolveFlankingAttack", { messageId: message.id });
      }
      return refuse(loc`Wait for the GC to resolve this attack.`);
    }
    input = await systemDialog.input({
      window: { title: loc`Attack result ${check.effectiveTotal}: against Defense` },
      rejectClose: false,
      ok: { label: loc`Resolve` },
      // The cover follows the target chosen: it is measured again in view on each change of target, and a grade
      // picked by hand afterwards (None too) is the one used.
      render: (event, dialog) => {
        const form = (dialog?.element ?? event?.target)?.querySelector?.("form");
        const pick = form?.elements?.targetUuid,
          grade = form?.elements?.cover,
          live = form?.elements?.coverLive,
          edited = form?.elements?.coverEdited,
          mapValue = form?.elements?.coverMap,
          note = form?.querySelector?.(".sc2-cover-note");
        if (!pick || !grade || !live) return;
        live.value = "1";
        // A grade picked by hand says so, in place of the map's note; a new target is measured afresh.
        grade.addEventListener("change", () => {
          if (edited) edited.value = "1";
          if (note) note.textContent = loc`(set by hand)`;
        });
        pick.addEventListener("change", () => {
          const reach = form.querySelector(".sc2-resolve-reach");
          if (reach) reach.textContent = reachLine(pick.value);
          let seen;
          try {
            const chosen = pick.value ? fromUuidSync(pick.value) : null;
            seen = chosen ? coverBetween(attacker, chosen, { tokenId: message.speaker?.token }) : null;
          } catch {
            seen = null;
          }
          grade.value = String(Math.min(4, seen ?? 0));
          if (mapValue) mapValue.value = Number.isSafeInteger(seen) ? String(Math.min(4, seen)) : "";
          if (edited) edited.value = "";
          if (note)
            note.textContent = Number.isSafeInteger(seen)
              ? seen >= 4
                ? loc`(the map shows total cover)`
                : loc`(measured from the map)`
              : "";
        });
      },
      content: optionsMarkup({
        fields: [
          raw(
            check.attackContext?.ranged === false
              ? `<p class="hint sc2-resolve-reach" aria-live="polite">${esc(reachLine(selected))}</p>`
              : ""
          ),
          raw(
            `<input type="hidden" name="coverLive" value="" /><input type="hidden" name="coverEdited" value="${presetCover !== null ? "1" : ""}" /><input type="hidden" name="coverMap" value="`
          ),
          raw(Number.isSafeInteger(mapCover) ? Math.min(4, mapCover) : ""),
          raw(`" />`),
          raw(
            `<label>${loc`Target`} <select name="targetUuid"><option value="">${loc`Not listed (enter the Defense)`}</option>${targetOptions(
              choices.actors,
              selected,
              actor => {
                const defense =
                  actor.isOwner || game.user?.isGM || defenseVisibleToPlayers()
                    ? defenseOf(actor, check.weaponProficiency, {
                        laser: check.attackContext?.damageType === "laser",
                        ...(actor.uuid === check.attackContext?.targetActorUuid
                          ? { flatFootedAtAttack: check.attackContext?.targetDefense?.flatFooted }
                          : {})
                      })
                    : null;
                return defense === null ? targetLabel(actor) : loc`${targetLabel(actor)} — Defense ${defense}`;
              }
            )}</select></label>`
          ),
          raw(
            `<label>${loc`Cover between attacker and target`} <span class="hint sc2-cover-note" aria-live="polite">${presetCover !== null ? loc`(set by hand)` : Number.isSafeInteger(mapCover) ? (mapCover >= 4 ? loc`(the map shows total cover)` : loc`(measured from the map)`) : ""}</span> <select name="cover">${COVER_GRADES.map(
              (label, grade) =>
                `<option value="${grade}"${grade === (presetCover !== null ? presetCover : Math.min(4, mapCover ?? 0)) ? " selected" : ""}>${esc(label)}${grade ? ` (+${2 * grade})` : ""}</option>`
            ).join("")}</select></label>`
          ),
          {
            number: "sensoryDefense",
            label: measuredSensory.specified
              ? loc`Lighting and visibility Defense (measured ${measuredSensory.targetDefenseBonus >= 0 ? "+" : ""}${measuredSensory.targetDefenseBonus})`
              : loc`Lighting and visibility Defense`,
            value: measuredSensory.targetDefenseBonus,
            step: 1
          },
          ...(dialogFlank.requiresPrivateGCReview && game.user?.isGM
            ? [
                raw(`<p class="hint" role="status">${esc(dialogFlank.gcNote)}</p>`),
                {
                  number: "flankingDefenseAdjustment",
                  label: loc`Private flanking Defense adjustment`,
                  value: dialogFlank.defenseAdjustment,
                  step: 1
                }
              ]
            : []),
          raw(
            measuredSensory.breakdown.length
              ? `<p class="hint sc2-sensory-note">${esc(
                  measuredSensory.breakdown
                    .map(row => `${row.label} (${row.defense >= 0 ? "+" : ""}${row.defense})`)
                    .join(" · ")
                )}</p>`
              : ""
          ),
          { number: "defense", label: loc`Defense, if different from the target's sheet`, min: 0, step: 1 },
          raw(`<p class="hint">`),
          raw(
            loc`Cover adds to Defense; a miss caused only by cover hits the cover (p.345). Enter another Defense for a declared defense.`
          ),
          raw(`</p><p class="hint">`),
          raw(loc`Spend action dice on the attack before you resolve: after a miss no more can be added.`),
          raw(`</p>`)
        ]
      })
    });
    if (!input) return null;
    typedHere = true;
    // The cover shown was measured for the target first selected: when another target is chosen and the cover was
    // left as shown, it is measured again for the new one.
    // (Only where the dialog could not follow the target in view.)
    if (
      input.coverLive !== "1" &&
      input.targetUuid !== (selected || "") &&
      Number(input.cover) === Math.min(4, mapCover ?? 0)
    )
      input = { ...input, cover: undefined };
  }
  const target = input.targetUuid ? await fromUuid(input.targetUuid) : null;
  if (workflow() !== openedWorkflow)
    return refuse(
      loc`This attack's cover review or outcome changed while Resolve was open. Review the current card and try again.`
    );
  if (JSON.stringify(message.flags?.spycraft2?.incomingDefense ?? null) !== openedDefense)
    return refuse(
      loc`The target sent a different Defense while Resolve was open. Review the updated card and resolve again.`
    );
  if (JSON.stringify(message.flags?.spycraft2?.attackResolution ?? null) !== openedOn)
    return refuse(loc`This attack was resolved while the dialog was open. Review the current card before changing it.`);

  if (target && target.uuid === attacker.uuid)
    return refuse(loc`${characterName(attacker)} cannot be the target of its own attack. Choose another target.`);
  const entered = input.defense === "" || input.defense === null || input.defense === undefined;
  const laser = check.attackContext?.damageType === "laser";
  const baseDefense = entered
    ? defenseOf(target, check.weaponProficiency, {
        laser,
        ...(target?.uuid === check.attackContext?.targetActorUuid
          ? { flatFootedAtAttack: check.attackContext?.targetDefense?.flatFooted }
          : {})
      })
    : Number(input.defense);
  if (!Number.isSafeInteger(baseDefense) || baseDefense < 0)
    return refuse(loc`Choose a target with a Defense, or enter the Defense.`);
  // With no cover chosen, use any cover pill override declared on the attack, else the map walls (p.345).
  const COVER_OVERRIDE_GRADE = { none: 0, quarter: 1, half: 2, threeQuarters: 3, total: 4 };
  const attackCoverOverride =
    typeof check.attackContext?.coverOverride === "string" &&
    Object.hasOwn(COVER_OVERRIDE_GRADE, check.attackContext.coverOverride)
      ? COVER_OVERRIDE_GRADE[check.attackContext.coverOverride]
      : undefined;
  let measured = null;
  let measuredStatus = "known";
  if (input.cover === undefined && attackCoverOverride === undefined && target) {
    try {
      const checked = coverCheck(attacker, target, {
        tokenId: message.speaker?.token,
        attackerTokenUuid: check.attackContext?.attacker?.tokenUuid ?? "",
        targetTokenUuid: check.attackContext?.target?.tokenUuid ?? ""
      });
      if (checked.status === "known") {
        measured = checked.grade;
        measuredStatus = "known";
      } else if (checked.reason === "map-unavailable" && !globalThis.canvas?.scene) {
        measured = coverBetween(attacker, target, { tokenId: message.speaker?.token });
        measuredStatus = check.attackContext?.geometry?.cover?.status === "unknown" ? "unknown" : "known";
      } else {
        measured = null;
        measuredStatus = "unknown";
      }
    } catch {
      measured = null;
      measuredStatus = "unknown";
    }
  }
  const regionCover = Number.isSafeInteger(input.sceneryRegionCover)
    ? input.sceneryRegionCover
    : Number.isSafeInteger(check.attackContext?.environment?.regionCover)
      ? check.attackContext.environment.regionCover
      : 0;
  const reportedDef = check.incomingDefense?.targetUuid === target?.uuid ? check.incomingDefense : null;
  const reportedCover = reportedCoverContext(reportedDef);
  const effectiveCoverInput = input.cover ?? attackCoverOverride;
  const explicitCoverGrade =
    effectiveCoverInput !== undefined && effectiveCoverInput !== "" && effectiveCoverInput !== null
      ? Number(effectiveCoverInput)
      : null;
  // Split personal vs scenery cover cleanly so a combined reported grade is NEVER double-added with personalCover,
  // and distinguish an explicit human-adjudicated override from an ordinary reported measurement so Region cover is never suppressed.
  let personalCover = 0;
  let reportedSceneryCover = 0;
  let sceneryOverride = null;
  let skipAttackerReductions = input.coverAlreadyReduced === true;
  if (Number.isSafeInteger(input.personalCover) || Number.isSafeInteger(input.sceneryCover)) {
    personalCover = Number.isSafeInteger(input.personalCover) ? input.personalCover : 0;
    sceneryOverride = Number.isSafeInteger(input.sceneryCover) ? input.sceneryCover : null;
  } else if (Number.isSafeInteger(explicitCoverGrade)) {
    const hasReportedComponents =
      !typedHere &&
      !skipAttackerReductions &&
      input.cover !== undefined &&
      reportedDef &&
      explicitCoverGrade === reportedDef.cover &&
      (Number.isSafeInteger(reportedDef.personalCover) || Number.isSafeInteger(reportedDef.sceneryCover));
    if (hasReportedComponents) {
      // Preserve the unreduced reported personal/scenery components even when attacker reductions lowered reportedDef.cover,
      // so resolveCoverPlan applies attacker reductions once rather than twice.
      personalCover = reportedCover?.personalCover ?? 0;
      reportedSceneryCover = reportedCover?.sceneryCover ?? 0;
    } else {
      personalCover = 0;
      sceneryOverride = explicitCoverGrade;
      if (!typedHere && input.cover !== undefined && reportedDef && explicitCoverGrade === reportedDef.cover) {
        skipAttackerReductions = true;
      }
    }
  } else if (reportedDef) {
    personalCover = reportedCover?.personalCover ?? 0;
    if (Number.isSafeInteger(reportedCover?.sceneryCover)) reportedSceneryCover = reportedCover.sceneryCover;
  }
  const attackerWeapon = check.weaponUuid ? fromUuidSync(check.weaponUuid) : null;
  const carryReportedSpecial =
    Boolean(reportedCover?.hasSpecial) &&
    (Number.isSafeInteger(input.personalCover) ||
      Number.isSafeInteger(input.sceneryCover) ||
      input.cover === undefined ||
      explicitCoverGrade === reportedDef?.cover);
  const humanShieldDefense = Number.isSafeInteger(input.humanShieldDefense)
    ? input.humanShieldDefense
    : carryReportedSpecial
      ? reportedCover.humanShieldDefense
      : 0;
  const homeTurfCover =
    typeof input.homeTurfCover === "boolean"
      ? input.homeTurfCover
      : carryReportedSpecial && reportedCover.homeTurfCover;
  const homeTurfCoverSource =
    typeof input.homeTurfCoverSource === "string"
      ? input.homeTurfCoverSource
      : (reportedCover?.homeTurfCoverSource ?? "scenery");
  const partialSubmersionCover =
    typeof input.partialSubmersionCover === "boolean"
      ? input.partialSubmersionCover
      : carryReportedSpecial && reportedCover.partialSubmersionCover;
  const plannedCover = planInlineCover({
    personalCover,
    sceneryWallCover: Math.max(Number.isSafeInteger(measured) ? measured : 0, reportedSceneryCover),
    sceneryRegionCover: regionCover,
    sceneryCover: sceneryOverride,
    coverStatus: Number.isSafeInteger(sceneryOverride) ? "overridden" : measuredStatus,
    ranged: check.attackContext?.ranged === true,
    attacker: skipAttackerReductions ? null : attacker,
    attackerWeapon: skipAttackerReductions ? null : attackerWeapon,
    target,
    distanceFeet: check.attackContext?.distanceFeet ?? check.attackContext?.geometry?.distanceFeet,
    opponentConfirmed: input.opponentConfirmed !== false,
    humanShieldDefense,
    homeTurfCover,
    homeTurfCoverSource,
    partialSubmersionCover
  });
  if (plannedCover.blocked) return refuse(plannedCover.reason);
  const cover =
    plannedCover.plan && plannedCover.plan.grade > 0
      ? {
          grade: plannedCover.plan.grade,
          label: plannedCover.plan.label,
          bonus: plannedCover.plan.defenseBonus,
          personalCover: plannedCover.plan.personalCover,
          sceneryCover: plannedCover.plan.sceneryCover,
          ...(plannedCover.combinedCover ? { combinedCover: plannedCover.combinedCover } : {}),
          ...(effectiveCoverInput === undefined ? { measured: true } : {})
        }
      : null;
  // A Defense check reported to the card may count less than the grade's bonus (a human shield's Safe Attack);
  // never clamp down a higher cover grade introduced by a Region.
  if (cover && Number.isSafeInteger(input.coverBonus) && (!reportedDef || cover.grade <= (reportedDef.cover ?? 0))) {
    cover.bonus = Math.min(cover.bonus, input.coverBonus);
  }
  if (cover && !target) return refuse(loc`Choose the protected target so its original cover damage can be tracked.`);
  // Seal hidden attacker-side cover reductions privately on the GC client (§1.3).
  if (
    game.user?.isGM &&
    plannedCover.plan &&
    (plannedCover.plan.precisionReduction ||
      plannedCover.plan.supremacyReduction ||
      plannedCover.plan.sharpshooterReduction) &&
    target?.hasPlayerOwner &&
    !attacker?.hasPlayerOwner
  ) {
    try {
      await sealGCAdjudicationSecret(
        check.attackContext?.operationId || message.uuid || message.id,
        {
          kind: "attacker-cover-reduction",
          attackerUuid: attacker?.uuid ?? "",
          precisionReduction: plannedCover.plan.precisionReduction,
          supremacyReduction: plannedCover.plan.supremacyReduction,
          sharpshooterReduction: plannedCover.plan.sharpshooterReduction,
          baseGrade: plannedCover.plan.baseGrade,
          grade: plannedCover.plan.grade
        },
        { revision: check.attackContext?.revision ?? 1 }
      );
    } catch {
      /* client secret storage is best-effort when headless */
    }
  }
  const calledArmorProblem = target && calledShotArmorConflict(check, target.uuid, target.system);
  if (calledArmorProblem) return refuse(calledArmorProblem);
  const targetSensory = target ? sensoryDefenseFromCheck(check, attacker, { target }) : measuredSensory;
  const rawSensory =
    input.sensoryDefense !== undefined && input.sensoryDefense !== "" && input.sensoryDefense !== null
      ? Number(input.sensoryDefense)
      : null;
  const resolvedSensory = Number.isSafeInteger(rawSensory) ? rawSensory : targetSensory.targetDefenseBonus;
  const rawFlankAdj =
    input.flankingDefenseAdjustment !== undefined &&
    input.flankingDefenseAdjustment !== "" &&
    input.flankingDefenseAdjustment !== null
      ? Number(input.flankingDefenseAdjustment)
      : null;
  const flankReview = resolveFlankingAdjustment(check, attacker, target, {
    viewerIsGM: game.user?.isGM === true,
    tokenId: message.speaker?.token,
    override: Number.isSafeInteger(rawFlankAdj) ? rawFlankAdj : null
  });
  if (flankReview.blockedForPlayer) {
    if (gcAvailable()) {
      ui.notifications.info(loc`Sent to the GC to resolve.`);
      return await askGC("resolveFlankingAttack", { messageId: message.id });
    }
    return refuse(loc`Wait for the GC to resolve this attack.`);
  }
  let sharpshooterSizeReduction = 0;
  if (
    input.sharpshooterAlreadyReduced !== true &&
    check.attackContext?.ranged === true &&
    target?.system &&
    attacker?.system?.activeFeatNames?.includes("Sharpshooter Basics") &&
    attackerWeapon?.system &&
    cqbRangedWeapon(attackerWeapon.system) &&
    Number.isSafeInteger(target.system.sizeModifier)
  ) {
    const ssPlan = sharpshooterDefensePlan(target.system, {
      ranged: true,
      attackerSystem: attacker.system,
      attackerWeapon: attackerWeapon.system,
      opponentConfirmed: input.opponentConfirmed !== false
    });
    sharpshooterSizeReduction = ssPlan.sizeReduction ?? 0;
  }
  const reconciled = reconcileResolveDefense({
    baseDefense,
    baseIncludesReportedCover: input.baseIncludesReportedCover === true,
    baseFromReportedDefense: input.baseFromReportedDefense === true,
    resolvedCoverBonus: cover?.bonus ?? 0,
    measuredCoverBonus:
      Number.isSafeInteger(measured) && measured >= 0 ? Math.min(4, measured) * 2 : (cover?.bonus ?? 0),
    reportedDefense: check.incomingDefense?.targetUuid === target?.uuid ? check.incomingDefense : null,
    resolvedSensoryDefense: resolvedSensory,
    measuredSensoryDefense: targetSensory.targetDefenseBonus,
    check,
    flankAdjustment: flankReview.defenseAdjustment,
    sharpshooterSizeReduction
  });
  const ledger = reconciled.ledger;
  const sensoryDefenseBonus = ledger.appliedSensoryDefense;
  const defense = reconciled.defense;
  let outcome;
  try {
    outcome = attackOutcome({
      total: check.effectiveTotal,
      defense,
      fireAction: check.attackContext?.fireAction ?? null,
      feats: attacker.system?.activeFeatNames ?? []
    });
  } catch (error) {
    return refuseOrThrow(error);
  }
  // Worked out on the player's own client; a request the GC's client settles (a shot into cover) brings it along.
  const byHand = typedHere
    ? byHandNote({
        attacker,
        target,
        message,
        typedDefense: !entered,
        defenseValue: baseDefense,
        cover: input.cover,
        edited: input.coverEdited,
        mapValue: input.coverMap
      })
    : // A note that came with the request: on the GC's client, or on the player's when a saved request is sent again.
      input.byHand && typeof input.byHand === "object"
      ? {
          byHand: {
            defense: input.byHand.defense === true,
            cover: input.byHand.cover === true,
            userName: String(input.byHand.userName ?? "").slice(0, 80),
            ...(Number.isSafeInteger(input.byHand.defenseValue) ? { defenseValue: input.byHand.defenseValue } : {}),
            ...(Number.isSafeInteger(input.byHand.mapCoverGrade) ? { mapCoverGrade: input.byHand.mapCoverGrade } : {}),
            ...Object.fromEntries(
              ["coverLabel", "mapCoverLabel"]
                .filter(key => typeof input.byHand[key] === "string")
                .map(key => [key, input.byHand[key].slice(0, 80)])
            )
          }
        }
      : {};
  const targetTokenUuid = target?.token?.uuid || check.attackContext?.target?.tokenUuid || "";
  const targetHidden = target ? isTargetGCHidden(target, { tokenUuid: targetTokenUuid }) : false;
  const resolution = {
    targetUuid: target?.uuid ?? "",
    ...(targetTokenUuid ? { targetTokenUuid } : {}),
    // As the map and every list name it: with the token's number when the name is shared.
    // Omitted from stored flags when GC-hidden; seeing clients resolve via targetUuid once revealed or for the GC.
    ...(targetHidden ? { targetNameHidden: true } : { targetName: target ? tokenName(target) : "" }),
    defense,
    specialistDodge:
      entered && target?.type !== "vehicle" && !target?.system?.defense?.vulnerable && !laser
        ? specialistDefense(target?.system ?? {}, check.weaponProficiency).dodge
        : 0,
    total: check.effectiveTotal,
    // Updates merge, so resolving again without cover clears what an earlier resolution recorded.
    cover: cover ?? null,
    sensoryDefense:
      sensoryDefenseBonus !== 0 || targetSensory.targetDefenseBonus !== 0
        ? {
            measured: ledger.measuredSensoryDefense,
            applied: sensoryDefenseBonus,
            blinded: targetSensory.blinded
          }
        : null,
    modifierLedger: ledger.entries.length ? ledger.entries : null,
    hitsCover: cover ? cover.grade >= 4 || (!outcome.hit && check.effectiveTotal >= defense - cover.bonus) : false,
    // The card is public: an NPC's Defense stays off it when the GC keeps it from players or applies a private flanking ruling.
    ...(flankReview.hideDefense || (target && !target.hasPlayerOwner && !defenseVisibleToPlayers())
      ? { defenseHidden: true }
      : {}),
    // Updates merge: a later resolution without a hand-set value clears the note.
    byHand: null,
    // Likewise the GC's one-press cover ruling: a corrected result does not keep saying the cover stopped it.
    coverStopped: null,
    ...byHand,
    ...outcome
  };
  if (cover?.grade === 4) Object.assign(resolution, { hit: false, hits: 0 });
  // Combined cover (personal + scenery): pick which part is struck when the shot hits cover (p.345).
  if (resolution.hitsCover && resolution.cover?.combinedCover) {
    const chosenStruck = ["personal", "scenery", "both"].includes(input.combinedCoverStruck)
      ? input.combinedCoverStruck
      : pickCombinedCoverStruck();
    resolution.cover = {
      ...resolution.cover,
      combinedCover: { ...resolution.cover.combinedCover, struck: chosenStruck }
    };
  }
  // A player who chose less cover than the map reads does not settle the attack alone (Sacha's ruling, 2026-12-10):
  // the GC gets the same cover request as for a shot into cover, and allows the choice or keeps the map's.
  const lowered =
    !game.user?.isGM &&
    byHand.byHand?.cover === true &&
    Number.isSafeInteger(byHand.byHand.mapCoverGrade) &&
    (cover?.grade ?? 0) < byHand.byHand.mapCoverGrade;
  if (!game.user?.isGM && (lowered || (cover && interceptedBasis(message, attacker, resolution)))) {
    // The card stays as it is until the GC has ruled: say so, and let a second press wait for the first.
    if (coverAsked.has(message.id)) return refuse(loc`The GC is already ruling on the cover for this shot.`);
    coverAsked.add(message.id);
    const request = {
      id: foundry.utils.randomID(),
      state: gcAvailable() ? "waiting" : "queued",
      // Which ruling is asked for: a request saved for an absent GC is resumed as the same question.
      ...(lowered ? { kind: "lowered" } : {}),
      userId: game.user.id,
      // The GC it goes to: when that GC leaves, the request is closed and offered again (held-requests.mjs).
      gcId: game.users?.activeGM?.id ?? null,
      input: {
        targetUuid: target?.uuid ?? "",
        defense: baseDefense,
        ...(input.baseFromReportedDefense === true ? { baseFromReportedDefense: true } : {}),
        ...(input.sharpshooterAlreadyReduced === true ? { sharpshooterAlreadyReduced: true } : {}),
        cover: cover?.grade ?? 0,
        ...(cover ? { coverBonus: cover.bonus, coverAlreadyReduced: true } : {}),
        sensoryDefense: sensoryDefenseBonus,
        ...(Number.isSafeInteger(rawFlankAdj) ? { flankingDefenseAdjustment: rawFlankAdj } : {}),
        ...byHand
      },
      expiresAt: heldDeadline(askTimeoutSeconds() * 1000 + 10000)
    };
    // With no GC connected the request itself says so: no promise of a ruling then.
    if (game.users?.activeGM)
      ui.notifications.info(
        lowered
          ? loc`You chose less cover than the map shows: the GC rules on it now. The card updates when they have.`
          : loc`The shot struck the cover: the GC rules on it now. The card updates when they have.`
      );
    try {
      // Whole, in place of any earlier request: nothing of one that ended stays on this one.
      await message.update(Object.fromEntries([replacementEntry("flags.spycraft2.coverRequest", request)]));
      if (request.state === "queued")
        return {
          cardStatus: loc`Cover review saved for the GC. The target, Defense and cover choices will be here when a GC joins.`
        };
      const result = await whileAsking(request.id, () =>
        askGC(lowered ? "resolveLoweredCover" : "resolveCoverAttack", {
          messageId: message.id,
          input: request.input
        })
      );
      if (
        message.flags?.spycraft2?.coverRequest?.id === request.id &&
        message.flags.spycraft2.coverRequest.state === "waiting"
      )
        await message.update({ "flags.spycraft2.coverRequest.state": result ? "complete" : "cancelled" });
      return result;
    } catch (error) {
      if (
        message.flags?.spycraft2?.coverRequest?.id === request.id &&
        message.flags.spycraft2.coverRequest.state === "waiting"
      )
        // A lowered cover the GC did not allow leaves the card ready to resolve again, with the map's cover. Any
        // other request that came back unanswered keeps why, so the card can say the GC declined it.
        await message.update({
          "flags.spycraft2.coverRequest.state": lowered ? "cancelled" : "failed",
          ...(lowered ? {} : { "flags.spycraft2.coverRequest.reason": String(error?.message ?? "") })
        });
      if (lowered) return refuse(loc`${error.message} Resolve again with the cover the map shows, or ask once more.`);
      throw error;
    } finally {
      coverAsked.delete(message.id);
    }
  }
  const now = message.flags?.spycraft2?.attackResolution ?? null;
  if (JSON.stringify(message.flags?.spycraft2?.incomingDefense ?? null) !== openedDefense)
    return refuse(
      loc`The target sent a different Defense while Resolve was open. Review the updated card and resolve again.`
    );
  if (JSON.stringify(now) !== openedOn)
    return refuse(
      now?.hit
        ? loc`This attack was resolved while the dialog was open: it stands as a hit. Resolve again to change it.`
        : loc`This attack was resolved while the dialog was open: it stands as a miss. Resolve again to change it.`
    );
  if (workflow() !== openedWorkflow)
    return refuse(
      loc`This attack's cover review or outcome changed while Resolve was open. Review the current card and try again.`
    );
  if (JSON.stringify(message.flags?.spycraft2?.incomingDefense ?? null) !== openedDefense)
    return refuse(
      loc`The target sent a different Defense while Resolve was open. Review the updated card and resolve again.`
    );
  if (JSON.stringify(message.flags?.spycraft2?.attackResolution ?? null) !== openedOn)
    return refuse(loc`This attack was resolved while the dialog was open. Review the current card before changing it.`);
  // A villain role belongs to the target actually hit, not the one declared (pp.447–448): its threat range and
  // critical cost are read again for the target chosen here.
  if (target && !cover) {
    const roleChange = resolvedTargetRole(check, target.system);
    if (roleChange) {
      await message.update({
        "flags.spycraft2.threat": roleChange.threat,
        "flags.spycraft2.attackContext.targetRole": roleChange.role
      });
      check.threat = roleChange.threat;
      check.attackContext = { ...check.attackContext, targetRole: roleChange.role };
    }
  }
  const review = await beginNpcDefenseReview(message, attacker, target, resolution);
  if (review) return review;
  return settleAttackResolution(message, attacker, target, resolution, {
    stillAsked,
    reviewRecovery: options.ask === true
  });
}

/** A paid boost keeps the checked Defense and target, and runs the usual hit effects after the payment releases its locks. */
export async function recheckBoostedAttack(message) {
  const check = message.flags?.spycraft2,
    prior = check?.attackResolution;
  if (
    check?.checkKind !== "attack" ||
    !prior ||
    prior.total === check.effectiveTotal ||
    check.resolved ||
    check.superseded ||
    check.coverAwaiting ||
    check.npcDefensePending
  )
    return null;
  const attacker = fromUuidSync(check.actorUuid);
  if (!attacker?.isOwner || !Number.isSafeInteger(prior.defense)) return null;
  const outcome = attackOutcome({
    total: check.effectiveTotal,
    defense: prior.defense,
    fireAction: check.attackContext?.fireAction,
    feats: attacker.system?.activeFeatNames ?? []
  });
  if (prior.cover?.grade === 4) Object.assign(outcome, { hit: false, hits: 0 });
  const resolution = {
    ...prior,
    ...outcome,
    total: check.effectiveTotal,
    hitsCover: !!prior.cover && !outcome.hit && check.effectiveTotal >= prior.defense - prior.cover.bonus
  };
  const target = prior.targetUuid ? await fromUuid(prior.targetUuid) : null;
  const review = await beginNpcDefenseReview(message, attacker, target, resolution);
  return review ?? settleAttackResolution(message, attacker, target, resolution);
}

/** Attack cards whose cover question this client has sent to the GC and not yet heard back on. */
const coverAsked = new Set();

function settlementCardKey(check, message) {
  return check?.attackContext?.operationId || message?.uuid || message?.id || "msg";
}

function receiptStepCompleted(entry, stepId) {
  let latest = null;
  for (const r of entry?.receipts ?? []) {
    if (String(r?.stepId ?? "") === stepId) latest = String(r?.status ?? "complete");
  }
  return latest === "complete";
}

// Compares mechanical settlement fields (including gcDefenseBoost); targetName/targetNameHidden are display-only
// visibility projections that can change without altering the mechanical settlement.
function sameResolution(a, b) {
  if (!a || !b) return false;
  return (
    (a.targetUuid ?? null) === (b.targetUuid ?? null) &&
    Number(a.defense) === Number(b.defense) &&
    Boolean(a.hit) === Boolean(b.hit) &&
    Number(a.hits ?? 0) === Number(b.hits ?? 0) &&
    Number(a.total) === Number(b.total) &&
    Boolean(a.hitsCover) === Boolean(b.hitsCover) &&
    Boolean(a.coverStopped) === Boolean(b.coverStopped) &&
    Number(a.cover?.grade ?? 0) === Number(b.cover?.grade ?? 0) &&
    Number(a.cover?.bonus ?? 0) === Number(b.cover?.bonus ?? 0) &&
    JSON.stringify(a.gcDefenseBoost ?? null) === JSON.stringify(b.gcDefenseBoost ?? null)
  );
}

function hasUnfinishedResolveJournalEntry(check, message, { plainOnly = false } = {}) {
  const world = globalThis.game;
  if (!world?.settings?.get) return false;
  let data;
  try {
    data = world.settings.get("spycraft2", OPERATION_JOURNAL_SETTING);
  } catch {
    return false;
  }
  const entries = data?.entries;
  if (!entries || typeof entries !== "object") return false;
  const rev = Number(check?.operationRevision) || 0;
  const reopenCount = Array.isArray(check?.npcDefenseReopenHistory) ? check.npcDefenseReopenHistory.length : 0;
  const basePrefix = `${settlementCardKey(check, message)}:resolve:${rev > 0 ? `rev${rev}:` : ""}`;
  const plainBase = rev > 0 ? `${basePrefix}r${reopenCount}` : null;
  return Object.values(entries).some(e => {
    if (!e || typeof e.operationId !== "string" || !e.operationId.startsWith(basePrefix)) return false;
    if (plainOnly) {
      if (e.state === OPERATION_STATES.NEEDS_REVIEW) return false;
      if (plainBase && e.operationId !== plainBase && !e.operationId.startsWith(`${plainBase}:attempt:`)) return false;
    }
    return hasUnfinishedWork(e, { includeNeedsReview: !plainOnly });
  });
}

function hasUnfinishedWork(entry, { includeNeedsReview = false } = {}) {
  if (!entry) return false;
  if (entry.state === OPERATION_STATES.CLAIMED || entry.state === OPERATION_STATES.APPLYING) {
    return true;
  }
  if (includeNeedsReview && entry.state === OPERATION_STATES.NEEDS_REVIEW) {
    return true;
  }
  return (
    (entry.state === OPERATION_STATES.INTERRUPTED ||
      entry.state === OPERATION_STATES.DECLINED ||
      entry.state === OPERATION_STATES.NEEDS_REVIEW) &&
    (Boolean(entry.workCompleted) ||
      receiptStepCompleted(entry, "write-attack-resolution") ||
      receiptStepCompleted(entry, "confirm-outcome"))
  );
}

function findUnfinishedSettlementEntry(
  entries,
  { baseOpId, reopenCount, reviewPart, currentRev, nextRev, includeNeedsReview = false }
) {
  const map = entries && typeof entries === "object" ? entries : {};
  const reviewSuffix = reviewPart ? `:${reviewPart}` : "";
  const prefixes = [];
  if (currentRev > 0)
    prefixes.push({ rev: currentRev, base: `${baseOpId}:rev${currentRev}:r${reopenCount}${reviewSuffix}` });
  prefixes.push({ rev: nextRev, base: `${baseOpId}:rev${nextRev}:r${reopenCount}${reviewSuffix}` });
  for (const { rev, base } of prefixes) {
    const attemptPrefix = `${base}:attempt:`;
    const candidates = Object.values(map).filter(
      e =>
        e &&
        hasUnfinishedWork(e, { includeNeedsReview }) &&
        (e.operationId === base || (typeof e.operationId === "string" && e.operationId.startsWith(attemptPrefix)))
    );
    if (candidates.length) {
      candidates.sort(
        (a, b) => (b.journalOrder ?? 0) - (a.journalOrder ?? 0) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0)
      );
      return { entry: candidates[0], entryRev: rev };
    }
  }
  return null;
}

/**
 * Reconcile a leftover `claimed`/`applying` settlement entry on a card that already holds
 * both `attackResolution` and `successConfirmed` (e.g., disconnect before the final journal write),
 * so the entry is marked `complete` and can be pruned normally.
 */
export async function reconcileSettledAttackEntry(message) {
  if (!globalThis.game?.user?.isGM || !isLeadGC()) return false;
  const live = (globalThis.game?.messages?.get?.(message?.id) ?? message)?.flags?.spycraft2;
  const currentRev = Number(live?.operationRevision) || 0;
  if (
    !live?.attackResolution ||
    typeof live?.successConfirmed !== "boolean" ||
    live.successConfirmed !== Boolean(live.attackResolution.hit) ||
    currentRev < 1 ||
    !hasUnfinishedResolveJournalEntry(live, message)
  )
    return false;
  const journal = getOperationJournal();
  const baseOpId = `${settlementCardKey(live, message)}:resolve`;
  const revPrefix = `${baseOpId}:rev${currentRev}:`;
  const entries = (await journal.readAll())?.entries ?? {};
  const stale = Object.values(entries).filter(
    e =>
      e &&
      (e.state === OPERATION_STATES.CLAIMED || e.state === OPERATION_STATES.APPLYING) &&
      typeof e.operationId === "string" &&
      e.operationId.startsWith(revPrefix) &&
      (Boolean(e.workCompleted) ||
        receiptStepCompleted(e, "write-attack-resolution") ||
        receiptStepCompleted(e, "confirm-outcome"))
  );
  if (!stale.length) return false;
  const outcomes = await journal.reconcileInterrupted({
    operationIds: stale.map(e => e.operationId),
    verify: async () => ({ status: "complete" })
  });
  return outcomes.some(o => o?.status === "reconciled-complete");
}

export async function settleAttackResolution(
  message,
  attacker,
  target,
  resolution,
  { npcDefenseReviewId = "", coverReviewId = "", stillAsked, reviewRecovery = false } = {}
) {
  const check = message.flags.spycraft2,
    pending = check.npcDefensePending,
    outcome = resolution,
    defense = resolution.defense,
    before = check.attackResolution ?? null,
    beforeBoost = check.gcPostHitDefense;
  const calledArmorProblem = target && calledShotArmorConflict(check, target.uuid, target.system);
  if (calledArmorProblem) return refuse(calledArmorProblem);
  const completingCover =
    !!coverReviewId &&
    game.user?.isGM &&
    check.coverAwaiting?.id === coverReviewId &&
    check.coverInterception?.state === "reviewed";
  if (completingCover) {
    validateCoverAttack(check, check.coverInterception.record);
    const expected = coveredAttackOutcome(check.coverInterception.record, { defense: resolution.defense });
    if (
      expected.needsCoverReview.length ||
      expected.hit !== resolution.hit ||
      expected.hits !== resolution.hits ||
      target?.uuid !== check.coverAwaiting.basis.targetUuid
    )
      return refuse(loc`Review the original cover saves and final target hits before settlement.`);
  } else assertDamageNotStarted(attacker, message);
  if (
    pending &&
    (!game.user?.isGM ||
      pending.id !== npcDefenseReviewId ||
      pending.state !== "finalizing" ||
      pending.targetUuid !== target?.uuid ||
      JSON.stringify(pending.final) !== JSON.stringify(resolution))
  )
    return refuse(loc`The GC must finalize the saved NPC Defense decision.`);
  const alreadySettled =
    npcDefenseReviewId &&
    check.successConfirmed === outcome.hit &&
    check.gcPostHitDefense?.reviewId === npcDefenseReviewId &&
    JSON.stringify(check.attackResolution) === JSON.stringify(resolution);
  if (check.resolved && !alreadySettled) return refuse(loc`This attack has already been settled.`);
  if (!check.coverAwaiting && interceptedBasis(message, attacker, resolution)) {
    const prepared = await prepareCoverAttack(message, attacker, resolution, { npcDefenseReviewId, stillAsked });
    if (prepared !== COVER_STOPS) return prepared;
    // The GC's one-press ruling: the cover stopped the shot. It settles as a miss with nothing left to review.
    return settleAttackResolution(
      message,
      attacker,
      target,
      { ...resolution, hit: false, hits: 0, hitsCover: false, coverStopped: true },
      { npcDefenseReviewId }
    );
  }
  if (!alreadySettled) {
    const journal = getOperationJournal();
    const cardKey = settlementCardKey(check, message);
    const baseOpId = `${cardKey}:resolve`;
    const reopenCount = Array.isArray(check.npcDefenseReopenHistory) ? check.npcDefenseReopenHistory.length : 0;
    const priorOperationRevision = check?.operationRevision;
    const currentOperationRevision = Number(check?.operationRevision) || 0;
    const nextOperationRevision = (currentOperationRevision || Number(check?.attackContext?.revision) || 1) + 1;
    const reviewPart = [
      coverReviewId ? `cover:${coverReviewId}` : "",
      npcDefenseReviewId ? `npc:${npcDefenseReviewId}` : ""
    ]
      .filter(Boolean)
      .join(":");
    const baseEventId = `${baseOpId}:rev${nextOperationRevision}:r${reopenCount}${reviewPart ? `:${reviewPart}` : ""}`;
    const finalizedSnapshot =
      npcDefenseReviewId && pending && !completingCover
        ? npcDefenseFinalizedSnapshot(
            pending,
            check,
            message.flavor,
            combatTurnMark(),
            !!(target?.statuses?.has("flat-footed") || target?.statuses?.has("flatFooted"))
          )
        : null;
    const writeResolutionCard = async (rev, runStep = null) => {
      const doStep = fn => (typeof runStep === "function" ? runStep(fn) : fn());
      await doStep(() =>
        message.update({
          "flags.spycraft2.attackResolution": resolution,
          ...(before?.targetName && !Object.hasOwn(resolution, "targetName")
            ? Object.fromEntries([deletionEntry("flags.spycraft2.attackResolution.targetName")])
            : {}),
          ...(before?.targetNameHidden && !Object.hasOwn(resolution, "targetNameHidden")
            ? Object.fromEntries([deletionEntry("flags.spycraft2.attackResolution.targetNameHidden")])
            : {}),
          "flags.spycraft2.operationRevision": rev,
          ...(npcDefenseReviewId ? { "flags.spycraft2.gcPostHitDefense": resolution.gcDefenseBoost } : {}),
          ...(finalizedSnapshot ? { "flags.spycraft2.npcDefenseFinalized": finalizedSnapshot } : {})
        })
      );
    };
    const rollbackResolutionCard = async () => {
      await message.update({
        ...(before
          ? { "flags.spycraft2.attackResolution": before }
          : { ...Object.fromEntries([deletionEntry("flags.spycraft2.attackResolution")]) }),
        ...(priorOperationRevision !== undefined
          ? { "flags.spycraft2.operationRevision": priorOperationRevision }
          : { ...Object.fromEntries([deletionEntry("flags.spycraft2.operationRevision")]) }),
        ...(npcDefenseReviewId
          ? beforeBoost
            ? { "flags.spycraft2.gcPostHitDefense": beforeBoost }
            : { ...Object.fromEntries([deletionEntry("flags.spycraft2.gcPostHitDefense")]) }
          : {}),
        ...(finalizedSnapshot ? Object.fromEntries([deletionEntry("flags.spycraft2.npcDefenseFinalized")]) : {})
      });
    };
    const confirmOutcomeStep = async ({
      runStep = null,
      recordReceipt = null,
      signal = null,
      rollbackOnFailure = true
    } = {}) => {
      if (completingCover) return;
      const doStep = fn => (typeof runStep === "function" ? runStep(fn) : fn());
      const refusalsBefore = refusalCount();
      try {
        await doStep(() =>
          attacker.confirmCheckOutcome(message, {
            succeeded: outcome.hit,
            difficultyClass: defense,
            throwBusy: true,
            ...(npcDefenseReviewId ? { npcDefenseReviewId } : {})
          })
        );
        const liveAfterConfirm = (globalThis.game?.messages?.get?.(message.id) ?? message)?.flags?.spycraft2;
        if (liveAfterConfirm?.successConfirmed !== Boolean(outcome.hit)) {
          const alreadyNotified = refusalCount() > refusalsBefore;
          const reason =
            (alreadyNotified && lastRefusalMessage()) ||
            loc`The attack outcome could not be confirmed. Review the card and try again.`;
          const refusal = new Refusal(reason);
          refusal.alreadyNotified = alreadyNotified;
          throw refusal;
        }
      } catch (error) {
        if (rollbackOnFailure && !signal?.aborted) {
          await rollbackResolutionCard();
          if (recordReceipt) {
            await recordReceipt({
              stepId: "write-attack-resolution",
              status: "rolled-back",
              summary: loc`Rolled back`
            });
          }
        }
        const wrapped = error instanceof Refusal ? error : new Refusal(error.message);
        if (error?.alreadyNotified) wrapped.alreadyNotified = true;
        if (error instanceof ResourceBusyError || error?.retryable) wrapped.retryable = true;
        throw wrapped;
      }
      if (recordReceipt) {
        await recordReceipt({ stepId: "confirm-outcome", summary: loc`Outcome confirmed` });
      }
    };
    const applyResolutionWrite = async ({ recordReceipt = null, runStep = null, signal = null } = {}) => {
      await writeResolutionCard(nextOperationRevision, runStep);
      if (recordReceipt) {
        await recordReceipt({ stepId: "write-attack-resolution", summary: loc`Attack settled` });
      }
      await confirmOutcomeStep({ runStep, recordReceipt, signal, rollbackOnFailure: true });
      return true;
    };
    if (globalThis.game?.user?.isGM) {
      const readLiveCheck = () => (globalThis.game?.messages?.get?.(message.id) ?? message)?.flags?.spycraft2 ?? check;
      let handledByRecovery = false;
      const allEntries = (await journal.readAll())?.entries ?? {};
      const unfinished = findUnfinishedSettlementEntry(allEntries, {
        baseOpId,
        reopenCount,
        reviewPart,
        currentRev: currentOperationRevision,
        nextRev: nextOperationRevision,
        includeNeedsReview: reviewRecovery
      });
      if (unfinished) {
        const { entry: abandoned, entryRev } = unfinished;
        if (abandoned.state === OPERATION_STATES.NEEDS_REVIEW && !reviewRecovery) {
          return refuse(
            loc`This attack settlement was interrupted and needs GC review before trying again. Use “Correct the result…” to review and finish it.`
          );
        }
        let reconciledMatchingSettlement = false;
        let overwriteReviewedResolution = false;
        const outcomes = await journal.reconcileInterrupted({
          operationIds: [abandoned.operationId],
          includeNeedsReview: reviewRecovery,
          allowVerifiedRetry: true,
          verify: async entry => {
            const live = readLiveCheck();
            const needsOutcome = !completingCover;
            const cardHasResolution = Boolean(live?.attackResolution) && Number(live?.operationRevision) >= entryRev;
            const cardMatchesResolution = cardHasResolution && sameResolution(live.attackResolution, resolution);
            const cardHasOutcome =
              cardHasResolution &&
              typeof live?.successConfirmed === "boolean" &&
              live.successConfirmed === Boolean(live.attackResolution.hit);
            const cardMatchesOutcome = !needsOutcome || live?.successConfirmed === outcome.hit;
            const hasWriteReceipt = receiptStepCompleted(entry, "write-attack-resolution");
            const hasConfirmReceipt = receiptStepCompleted(entry, "confirm-outcome");

            if (cardHasResolution && (!needsOutcome || cardHasOutcome)) {
              if (cardMatchesResolution && cardMatchesOutcome) {
                reconciledMatchingSettlement = true;
                return { status: "complete" };
              }
              if (
                entryRev === currentOperationRevision &&
                (Boolean(entry.workCompleted) || hasWriteReceipt || hasConfirmReceipt)
              ) {
                return { status: "complete" };
              }
              return {
                status: "needsReview",
                reason: loc`This attack card already holds a different settlement. Review the card before trying again.`
              };
            }
            if (cardHasResolution && needsOutcome && !cardHasOutcome) {
              if (hasConfirmReceipt) {
                return {
                  status: "needsReview",
                  reason: loc`This attack settlement is out of sync with the card. Review the card before trying again.`
                };
              }
              if (!cardMatchesResolution) {
                if (reviewRecovery) {
                  overwriteReviewedResolution = true;
                  reconciledMatchingSettlement = true;
                  return {
                    status: "retry",
                    unfinishedSteps: ["write-attack-resolution", "confirm-outcome"],
                    voidSteps: ["write-attack-resolution"]
                  };
                }
                return {
                  status: "needsReview",
                  reason: loc`Another GC already wrote a different settlement to this card. Review the card before trying again.`
                };
              }
              reconciledMatchingSettlement = true;
              return { status: "retry", unfinishedSteps: ["confirm-outcome"] };
            }
            if (!cardHasResolution && (!needsOutcome || !cardHasOutcome)) {
              if (hasWriteReceipt || hasConfirmReceipt) {
                return {
                  status: "needsReview",
                  reason: loc`This attack settlement is out of sync with the card. Review the card before trying again.`
                };
              }
              reconciledMatchingSettlement = true;
              return {
                status: "retry",
                unfinishedSteps: completingCover
                  ? ["write-attack-resolution"]
                  : ["write-attack-resolution", "confirm-outcome"]
              };
            }
            return {
              status: "needsReview",
              reason: loc`This attack settlement was interrupted in an unexpected state. Review the card before trying again.`
            };
          },
          retryStep: async (_entry, stepId, { recordReceipt, runStep, signal }) => {
            if (stepId === "write-attack-resolution") {
              const live = readLiveCheck();
              if (
                overwriteReviewedResolution ||
                !(Boolean(live?.attackResolution) && Number(live?.operationRevision) >= entryRev)
              ) {
                await writeResolutionCard(entryRev, runStep);
              }
              await recordReceipt({ stepId: "write-attack-resolution", summary: loc`Attack settled` });
              return true;
            }
            if (stepId === "confirm-outcome") {
              const live = readLiveCheck();
              if (typeof live?.successConfirmed !== "boolean" || live.successConfirmed !== outcome.hit) {
                await confirmOutcomeStep({
                  runStep,
                  recordReceipt,
                  signal,
                  rollbackOnFailure: entryRev !== currentOperationRevision
                });
              } else {
                await recordReceipt({ stepId: "confirm-outcome", summary: loc`Outcome confirmed` });
              }
              return true;
            }
            return true;
          }
        });
        if (!outcomes.length) {
          return refuse(loc`Another user is already running this operation.`);
        }
        const rec = outcomes[0];
        if (rec.status === "reconciled-complete" || rec.status === "retried-complete") {
          handledByRecovery = reconciledMatchingSettlement;
        } else {
          if (rec.error?.alreadyNotified) return false;
          if (rec.status === "needsReview" && !reviewRecovery) {
            const base =
              rec.reason || loc`This attack settlement was interrupted and needs GC review before trying again.`;
            return refuse(`${base} ${loc`Use “Correct the result…” to review and finish it.`}`);
          }
          return refuse(
            rec.reason || loc`This attack settlement was interrupted and needs GC review before trying again.`
          );
        }
      }
      if (!handledByRecovery) {
        const liveCheck = readLiveCheck();
        const isRecordedOnCard = Number(liveCheck?.operationRevision) >= nextOperationRevision;
        const evtId = selectCardOperationId((await journal.readAll())?.entries, baseEventId, { isRecordedOnCard });
        const commit = await journal.execute({
          operationId: evtId,
          eventId: evtId,
          parentId: check.attackContext?.operationId || null,
          kind: "resolve",
          requireLeadGC: true,
          work: ctx => applyResolutionWrite(ctx)
        });
        if (commit.status !== "complete" && commit.status !== "deduplicated") {
          if (commit.error?.alreadyNotified) return false;
          if (commit.status === "needsReview" && !reviewRecovery) {
            const base =
              commit.reason || loc`This attack settlement was interrupted and needs GC review before trying again.`;
            return refuse(`${base} ${loc`Use “Correct the result…” to review and finish it.`}`);
          }
          return refuse(
            commit.reason || loc`This attack could not be settled right now. Review the card and try again.`
          );
        }
      }
    } else {
      try {
        await applyResolutionWrite();
      } catch (error) {
        if (error?.alreadyNotified) return false;
        return refuseOrThrow(error);
      }
    }
    if (!completingCover && npcDefenseReviewId && message.flags.spycraft2.successConfirmed !== outcome.hit) return null;
  }
  // Gunplay: each handgun hit moves the triggerman up the order, once per attack card.
  const gunplay = gunplayCountGain(attacker.system, check.weaponProficiency, outcome.hits);
  if (gunplay && !check.gunplayCount)
    try {
      await shiftCount(message, attacker, gunplay, "gunplayCount", loc`Gunplay`);
    } catch {
      /* not in a started combat with a rolled Count: nothing to move */
    }
  // A successful attack ends its target's flat-footedness (p.342).
  // A target the player does not own has it cleared by the GC's client, which checks the card's recorded hit.
  if (outcome.hit && (target?.statuses?.has("flat-footed") || target?.statuses?.has("flatFooted")))
    try {
      if (target.isOwner) {
        const targetHidden = resolution?.targetNameHidden === true || isTargetGCHidden(target);
        await withUndo(
          [target],
          loc`Hit ends ${targetHidden ? loc`the target` : tokenName(target)}'s flat-footedness`,
          () => setConditionStatus(target, "flat-footed", false, { label: loc`Flat-footed`, aliases: ["flatFooted"] }),
          {
            flatFootedEndAttackUuid: message.uuid,
            ...(targetHidden
              ? {
                  targetNameHidden: true,
                  labelTemplate: loc`Hit ends ${TARGET_NAME_SLOT}'s flat-footedness`
                }
              : {})
          }
        );
      } else if (await queueFlatFootedEnd(message, target)) {
        if (gcAvailable()) await askGC("endFlatFooted", { messageUuid: message.uuid });
        else
          globalThis.ui?.notifications?.info?.(
            loc`The GC's game will clear the target's flat-footed condition. This is kept across a reload.`
          );
      }
    } catch (error) {
      globalThis.ui?.notifications?.warn?.(loc`The GC must review flat-footed removal: ${error.message}`);
    }
  if (npcDefenseReviewId)
    await message.update(Object.fromEntries([deletionEntry("flags.spycraft2.npcDefensePending")]));
  if (completingCover) await message.update({ "flags.spycraft2.coverInterception.state": "complete" });
  clearInlineCoverPick(message);
  return resolution;
}

async function resolveCoverAttack(message, attacker, options = {}) {
  if (!game.user?.isGM) return refuse(loc`The GC finishes the cover-save review.`);
  if (message.flags.spycraft2.coverInterception?.state === "complete") return null;
  if (!(await confirmPreparedCover(message, attacker))) return null;
  let record = message.flags.spycraft2.coverInterception?.record;
  if (!record) record = await reviewCoverSaves(message, attacker, options);
  if (!record) return null;
  const pending = message.flags.spycraft2.coverAwaiting,
    outcome = coveredAttackOutcome(record);
  const target = await fromUuid(pending.basis.targetUuid);
  const resolution = {
    ...message.flags.spycraft2.attackResolution,
    ...outcome,
    defense: pending.basis.baseDefense,
    cover: null,
    hitsCover: true
  };
  if (!pending.npcDefenseReviewId && outcome.hit) {
    const review = await beginNpcDefenseReview(message, attacker, target, resolution);
    if (review) return review;
  }
  return settleAttackResolution(message, attacker, target, resolution, { coverReviewId: pending.id });
}

// A hit ends its target's flat-footedness (p.342): the GC's client clears it when the card records that hit, for
// the card's own author or its attacker's player.
registerRelay("endFlatFooted", {
  async run({ messageUuid }, user) {
    const message = messageUuid ? await fromUuid(messageUuid) : null;
    return deliverFlatFootedEnd(message, { sender: user });
  }
});

async function resolveRelayedCover({ messageId, input }, _user, { stillAsked } = {}) {
  const message = game.messages.get(messageId);
  if (!message) throw new Refusal(loc`The original attack is unavailable.`);
  return !!(await resolveAttack(message, input, { stillAsked }));
}

registerRelay("resolveFlankingAttack", {
  alwaysAsk: true,
  get acceptLabel() {
    return loc`Resolve attack`;
  },
  resultLabel: value =>
    value ? loc`The attack card is resolved.` : loc`Nothing changed. Continue from the attack card.`,
  async describe({ messageId }, user) {
    const message = game.messages.get(messageId);
    const check = message?.flags?.spycraft2;
    if (!check || check.checkKind !== "attack") throw new Refusal(loc`The attack card is no longer there.`);
    return loc`${esc(user.name)} asks to resolve the attack (${check.effectiveTotal}). Review and resolve?`;
  },
  async run({ messageId }, user) {
    const message = game.messages.get(messageId);
    const check = message?.flags?.spycraft2;
    const attacker = check?.actorUuid ? fromUuidSync(check.actorUuid) : null;
    if (!message || !attacker || (!attacker.testUserPermission?.(user, "OWNER") && !user?.isGM))
      throw new Refusal(loc`Only the attacker's owner or the GC can request this resolution.`);
    // Never accept untrusted player Defense, cover, sensory or flanking overrides: open the GC's Resolve dialog
    // directly so the GC sees the private flanking note and confirms the final numbers.
    return resolveAttack(message, { ask: true });
  }
});

registerRelay("resolveLoweredCover", {
  alwaysAsk: true,
  get acceptLabel() {
    return loc`Allow this cover`;
  },
  resultLabel: value =>
    value ? loc`Cover allowed. The attack card is resolved.` : loc`Nothing changed. Continue from the attack card.`,
  async describe({ messageId, input }, user) {
    const check = game.messages.get(messageId)?.flags?.spycraft2;
    const attacker = check?.actorUuid ? await fromUuid(check.actorUuid) : null;
    const targetUuid = input?.targetUuid ?? check?.attackContext?.targetActorUuid;
    const target = targetUuid ? await fromUuid(targetUuid) : null;
    const chosen = esc(String(input?.byHand?.coverLabel ?? COVER_GRADES[Number(input?.cover) || 0]));
    const map = esc(String(input?.byHand?.mapCoverLabel ?? loc`more`));
    return loc`${esc(user.name)} chose cover "${chosen}" where the map shows "${map}", on ${esc(attacker ? tokenName(attacker) : loc`the attacker`)}'s attack against ${esc(target ? tokenName(target) : loc`the target`)}. Allow it, or decline to keep the map's cover.`;
  },
  run: resolveRelayedCover
});

registerRelay("resolveCoverAttack", {
  alwaysAsk: true,
  get acceptLabel() {
    return loc`Review cover`;
  },
  resultLabel: value =>
    value
      ? loc`Cover review updated. Continue from the attack card.`
      : loc`Cover review closed. Continue from the attack card.`,
  async describe({ messageId, input }, user) {
    const check = game.messages.get(messageId)?.flags?.spycraft2;
    const attacker = check?.actorUuid ? await fromUuid(check.actorUuid) : null;
    const targetUuid = input?.targetUuid ?? check?.attackContext?.targetActorUuid;
    const target = targetUuid ? await fromUuid(targetUuid) : null;
    return loc`${esc(user.name)} asks to review cover on ${esc(attacker ? tokenName(attacker) : loc`the attacker`)}'s attack against ${esc(target ? tokenName(target) : loc`the target`)}.`;
  },
  run: resolveRelayedCover
});

/**
 * The cover chosen when resolving an attack (Table 5.10, p.345): its grade, name and Defense bonus, or null for none.
 * Total cover is resolved through actual interception and penetration.
 */
export function coverOnResolution(value) {
  const grade = Number(value);
  if (!Number.isSafeInteger(grade) || grade < 1 || grade > 4) return null;
  return { grade, label: COVER_GRADES[grade], bonus: 2 * grade };
}

/**
 * Client-local GC inline Cover picks (in memory on this client only — never persisted to flags or sockets).
 * Survives card redraws (e.g. boosts/modifiers) for the same unresolved attack and target, and drops automatically
 * if the target, declared attack, or resolution state changes.
 */
const inlineCoverPicks = new Map();
const COVER_OVERRIDE_GRADES = { none: 0, quarter: 1, half: 2, threeQuarters: 3, total: 4 };

function inlineCoverMessageKey(message) {
  return message?.uuid || message?.id || "";
}

function inlineCoverAttackKey(check) {
  return [
    check?.actorUuid ?? "",
    check?.attackContext?.operationId ?? "",
    check?.weaponUuid ?? "",
    Number.isFinite(check?.rawTotal) ? check.rawTotal : ""
  ].join("|");
}

export function getInlineCoverPick(message, check = message?.flags?.spycraft2, targetUuid = "") {
  const key = inlineCoverMessageKey(message);
  if (!key) return null;
  const entry = inlineCoverPicks.get(key);
  if (!entry) return null;
  if (
    !check ||
    check.resolved ||
    check.superseded ||
    check.attackResolution ||
    entry.targetUuid !== String(targetUuid ?? "") ||
    entry.attackKey !== inlineCoverAttackKey(check)
  ) {
    inlineCoverPicks.delete(key);
    return null;
  }
  return entry.grade;
}

export function setInlineCoverPick(message, grade, { check = message?.flags?.spycraft2, targetUuid = "" } = {}) {
  const key = inlineCoverMessageKey(message);
  if (!key) return null;
  if (grade === null || grade === undefined || grade === "") {
    inlineCoverPicks.delete(key);
    return null;
  }
  const parsed = Number(grade);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 4) {
    inlineCoverPicks.delete(key);
    return null;
  }
  inlineCoverPicks.set(key, {
    grade: parsed,
    targetUuid: String(targetUuid ?? ""),
    attackKey: inlineCoverAttackKey(check)
  });
  return parsed;
}

export function clearInlineCoverPick(message) {
  const key = inlineCoverMessageKey(message);
  if (key) inlineCoverPicks.delete(key);
}

export function clearInlineCoverPicks() {
  inlineCoverPicks.clear();
}

let untargetedRedrawTimer = null;
/**
 * Redraw unresolved attack cards with no declared target on the GC's client when their own targeting changes,
 * so the inline Cover picker reflects the newly targeted token before the GC presses Resolve.
 */
export function scheduleUntargetedAttackRedraw(user = globalThis.game?.user, { delayMs = 50 } = {}) {
  if (!globalThis.game?.user?.isGM) return false;
  if (user?.id && globalThis.game.user.id && user.id !== globalThis.game.user.id) return false;
  const run = () => {
    untargetedRedrawTimer = null;
    const chat = globalThis.ui?.chat;
    const ids = new Set();
    for (const log of [chat, chat?.popout?.rendered ? chat.popout : null]) {
      for (const row of log?.element?.querySelectorAll?.(".message[data-message-id]") ?? [])
        ids.add(row.dataset.messageId);
    }
    for (const id of ids) {
      const msg = globalThis.game.messages?.get(id);
      const check = msg?.flags?.spycraft2;
      if (
        check?.checkKind === "attack" &&
        !check.resolved &&
        !check.superseded &&
        !check.attackResolution &&
        !check.attackContext?.targetActorUuid &&
        check.attackContext?.fireAction?.action !== "strafe"
      ) {
        redrawDrawnCard(msg);
      }
    }
  };
  if (delayMs <= 0) {
    if (untargetedRedrawTimer) {
      clearTimeout(untargetedRedrawTimer);
      untargetedRedrawTimer = null;
    }
    run();
    return true;
  }
  if (untargetedRedrawTimer) clearTimeout(untargetedRedrawTimer);
  untargetedRedrawTimer = setTimeout(run, delayMs);
  return true;
}

globalThis.Hooks?.on?.("targetToken", user => {
  scheduleUntargetedAttackRedraw(user);
});

function reportedCoverContext(reported) {
  if (!reported || typeof reported !== "object") return null;
  const hasTerrain = reported.homeTurfCover === true || reported.partialSubmersionCover === true;
  const personalCover = Number.isSafeInteger(reported.rawPersonalCover)
    ? reported.rawPersonalCover
    : Number.isSafeInteger(reported.personalCover)
      ? reported.personalCover
      : 0;
  const sceneryCover = Number.isSafeInteger(reported.rawSceneryCover)
    ? reported.rawSceneryCover
    : Number.isSafeInteger(reported.sceneryCover)
      ? reported.sceneryCover
      : Number.isSafeInteger(reported.cover)
        ? Math.max(0, reported.cover - personalCover)
        : 0;
  const humanShieldDefense = Number.isSafeInteger(reported.humanShieldDefense) ? reported.humanShieldDefense : 0;
  return {
    personalCover,
    sceneryCover,
    humanShieldDefense,
    homeTurfCover: reported.homeTurfCover === true,
    homeTurfCoverSource: reported.homeTurfCoverSource ?? "scenery",
    partialSubmersionCover: reported.partialSubmersionCover === true,
    hasTerrain,
    hasSpecial: personalCover > 0 || humanShieldDefense > 0 || hasTerrain
  };
}

function measureAttackCover(message, check, attacker, target) {
  const regionCover = Number.isSafeInteger(check?.attackContext?.environment?.regionCover)
    ? Math.max(0, Math.min(4, check.attackContext.environment.regionCover))
    : 0;
  const overrideKey = check?.attackContext?.coverOverride;
  if (typeof overrideKey === "string" && Object.hasOwn(COVER_OVERRIDE_GRADES, overrideKey)) {
    const grade = COVER_OVERRIDE_GRADES[overrideKey];
    return { grade, coverUnknown: false, regionCover };
  }
  if (!target) return { grade: regionCover, coverUnknown: regionCover < 4, regionCover };
  try {
    const checked = coverCheck(attacker, target, {
      tokenId: message?.speaker?.token,
      attackerTokenUuid: check?.attackContext?.attacker?.tokenUuid ?? "",
      targetTokenUuid: check?.attackContext?.target?.tokenUuid ?? ""
    });
    if (checked.status === "known") {
      return { grade: Math.max(0, checked.grade, regionCover), coverUnknown: false, regionCover };
    }
    if (checked.reason === "map-unavailable" && !globalThis.canvas?.scene) {
      const grade = Math.max(0, coverBetween(attacker, target, { tokenId: message?.speaker?.token }) ?? 0, regionCover);
      const coverUnknown = check?.attackContext?.geometry?.cover?.status === "unknown" && grade < 4;
      return { grade, coverUnknown, regionCover };
    }
    return { grade: regionCover, coverUnknown: regionCover < 4, regionCover };
  } catch {
    return { grade: regionCover, coverUnknown: regionCover < 4, regionCover };
  }
}

/**
 * Run `resolveCoverPlan()` while clamping carried `humanShieldDefense` to the remaining cover Defense if
 * attacker reductions lowered total cover below the reported human-shield component.
 */
function planInlineCover(options = {}) {
  const personal = Number.isSafeInteger(options.personalCover) ? Math.max(0, Math.min(4, options.personalCover)) : 0;
  const scenery = Number.isSafeInteger(options.sceneryCover)
    ? Math.max(0, Math.min(4, options.sceneryCover))
    : Math.max(
        Number.isSafeInteger(options.sceneryWallCover) ? options.sceneryWallCover : 0,
        Number.isSafeInteger(options.sceneryRegionCover) ? options.sceneryRegionCover : 0
      );
  const homeTurfSource = options.homeTurfCoverSource ?? "scenery";
  const normalized = {
    ...options,
    homeTurfCover: options.homeTurfCover === true && (homeTurfSource === "personal" ? personal > 0 : scenery > 0),
    partialSubmersionCover: options.partialSubmersionCover === true && scenery > 0
  };
  const shield = Number.isSafeInteger(normalized.humanShieldDefense) ? normalized.humanShieldDefense : 0;
  if (shield <= 0) return resolveCoverPlan(normalized);
  const probe = resolveCoverPlan({ ...normalized, humanShieldDefense: 0 });
  if (probe.blocked || !probe.plan) return probe;
  const clamped = Math.min(shield, probe.plan.listedDefenseBonus, 2 * probe.plan.personalCover);
  return resolveCoverPlan({ ...normalized, humanShieldDefense: clamped });
}

function inlineCoverOptions(includeUnknown = false) {
  return [
    ...(includeUnknown ? [{ value: "", label: loc`Cover?` }] : []),
    { value: "0", label: loc`No cover` },
    { value: "1", label: loc`1/4 (+2)` },
    { value: "2", label: loc`1/2 (+4)` },
    { value: "3", label: loc`3/4 (+6)` },
    { value: "4", label: loc`Total` }
  ];
}

/**
 * Resolve inline Cover for an attack through `coverPlan()` (W3.1(c), Table 5.10 p.345).
 *
 * - Combines `best(personal) + best(scenery)` capped at Total (4), taking `max(wall, Region)` for scenery (never added).
 * - Blocks 1-click Resolve when map cover is `"unknown"`, unless a known source already gives Total cover.
 * - Routes attacker reductions (Precision Takedown, CQB Supremacy, Sharpshooter Basics) through `coverPlan()`,
 *   affecting partial cover only (never Total cover).
 */
export function resolveCoverPlan({
  personalCover = 0,
  sceneryWallCover = 0,
  sceneryRegionCover = 0,
  sceneryCover = null,
  coverStatus = "known",
  ranged = false,
  attacker = null,
  attackerWeapon = null,
  target = null,
  distanceFeet = undefined,
  opponentConfirmed = true,
  humanShieldDefense = 0,
  homeTurfCover = false,
  homeTurfCoverSource = "scenery",
  partialSubmersionCover = false
} = {}) {
  const personal = Number.isSafeInteger(personalCover) ? Math.max(0, Math.min(4, personalCover)) : 0;
  const wall = Number.isSafeInteger(sceneryWallCover) ? Math.max(0, Math.min(4, sceneryWallCover)) : 0;
  const region = Number.isSafeInteger(sceneryRegionCover) ? Math.max(0, Math.min(4, sceneryRegionCover)) : 0;
  const scenery = Number.isSafeInteger(sceneryCover) ? Math.max(0, Math.min(4, sceneryCover)) : Math.max(wall, region);
  const knownTotal = personal >= 4 || scenery >= 4;
  if (coverStatus === "unknown" && !knownTotal) {
    return {
      blocked: true,
      status: "unknown",
      reason: loc`Cover could not be measured from the map. Confirm the cover grade before resolving.`,
      plan: null,
      combinedCover: null
    };
  }
  const attackerSystem = attacker?.system ?? null;
  const weaponSystem = attackerWeapon?.system ?? attackerWeapon ?? null;
  const validRangedSource = Boolean(ranged && attackerSystem && weaponSystem && cqbRangedWeapon(weaponSystem));
  const hasSupremacy = attackerSystem?.activeFeatNames?.includes("CQB Supremacy") === true;
  const hasSharpshooter = attackerSystem?.activeFeatNames?.includes("Sharpshooter Basics") === true;
  const dist =
    typeof distanceFeet === "number" && Number.isFinite(distanceFeet) && distanceFeet >= 0
      ? distanceFeet
      : typeof distanceFeet === "string" && distanceFeet.trim() && Number.isFinite(Number(distanceFeet))
        ? Number(distanceFeet)
        : undefined;
  // Preserve Sharpshooter Basics's distance-independent cover reduction even when CQB Supremacy lacks a known distance.
  const canApplySupremacy = validRangedSource && hasSupremacy && dist !== undefined;
  const canApplySharpshooter = validRangedSource && hasSharpshooter;
  const effectiveRangedSystem = canApplySupremacy
    ? attackerSystem
    : canApplySharpshooter
      ? {
          ...attackerSystem,
          activeFeatNames: (attackerSystem.activeFeatNames ?? []).filter(n => n !== "CQB Supremacy")
        }
      : null;
  let precisionSystem = null;
  if (attackerSystem) {
    try {
      if (precisionTakedownGrade(attackerSystem) > 0) precisionSystem = attackerSystem;
    } catch {
      precisionSystem = null;
    }
  }
  const plan = coverPlan({
    personalCover: personal,
    sceneryCover: scenery,
    ranged: ranged === true,
    attackerSystem: effectiveRangedSystem,
    attackerWeapon: effectiveRangedSystem ? weaponSystem : null,
    precisionAttackerSystem: precisionSystem,
    distanceFeet: canApplySupremacy ? dist : undefined,
    opponentConfirmed: opponentConfirmed === true,
    humanShieldDefense: Number.isSafeInteger(humanShieldDefense) ? humanShieldDefense : 0,
    defenderSystem: target?.system ?? null,
    homeTurfCover: homeTurfCover === true,
    homeTurfCoverSource,
    partialSubmersionCover: partialSubmersionCover === true
  });
  const combinedCover =
    plan.personalCover > 0 && plan.sceneryCover > 0
      ? {
          personalCover: plan.personalCover,
          sceneryCover: plan.sceneryCover,
          struckOptions: ["personal", "scenery", "both"]
        }
      : null;
  return {
    blocked: false,
    status: coverStatus === "unknown" && knownTotal ? "known-total" : coverStatus,
    reason: "",
    plan,
    combinedCover
  };
}

/**
 * Randomly pick which part of combined cover (personal, scenery, or both) takes a cover-intercepted shot (p.345).
 */
export function pickCombinedCoverStruck(rng = Math.random) {
  const options = ["personal", "scenery", "both"];
  const value = Number(rng?.());
  const index = Number.isFinite(value) ? Math.min(2, Math.max(0, Math.floor(value * 3))) : 0;
  return options[index];
}

/**
 * Reconcile Resolve Defense using the unified modifier ledger so cover and sensory bonuses already included
 * in a reported Defense are never added twice (W1.4, W3.1(c)).
 */
export function reconcileResolveDefense({
  baseDefense,
  baseIncludesReportedCover = false,
  baseFromReportedDefense = false,
  resolvedCoverBonus = 0,
  measuredCoverBonus = 0,
  reportedDefense = null,
  resolvedSensoryDefense = null,
  measuredSensoryDefense = 0,
  check = null,
  flankAdjustment = 0,
  sharpshooterSizeReduction = 0
} = {}) {
  const ledger = reconcileAttackDefenseModifiers({
    check,
    reportedDefense,
    measuredCoverBonus,
    resolvedCoverBonus,
    measuredSensoryDefense,
    resolvedSensoryDefense
  });
  const reportedCoverIncluded =
    baseIncludesReportedCover &&
    (Array.isArray(reportedDefense?.includedModifierIds)
      ? reportedDefense.includedModifierIds.includes(MODIFIER_IDS.COVER)
      : Number.isSafeInteger(reportedDefense?.coverBonus) && reportedDefense.coverBonus > 0);
  const reportedSensoryIncluded =
    baseIncludesReportedCover &&
    (Array.isArray(reportedDefense?.includedModifierIds)
      ? reportedDefense.includedModifierIds.includes(MODIFIER_IDS.SENSORY_DEFENSE)
      : Number.isSafeInteger(reportedDefense?.sensoryDefenseBonus));
  const coverTerm = reportedCoverIncluded ? ledger.netCoverDelta : ledger.appliedCoverBonus;
  const sensoryTerm = reportedSensoryIncluded ? ledger.netSensoryDelta : ledger.appliedSensoryDefense;
  // checkedDefenseInput() strips cover/sensory from baseDefense but retains Sharpshooter Size reduction;
  // only credit reportedSharpshooter when the chosen base actually came from that report.
  const reportedSharpshooter =
    (baseFromReportedDefense || baseIncludesReportedCover) &&
    Number.isSafeInteger(reportedDefense?.sharpshooterSizeReduction)
      ? reportedDefense.sharpshooterSizeReduction
      : 0;
  const sharpshooterDelta = (Number(sharpshooterSizeReduction) || 0) - reportedSharpshooter;
  return {
    defense: Math.max(
      0,
      Number(baseDefense) + coverTerm + sensoryTerm + (Number(flankAdjustment) || 0) - sharpshooterDelta
    ),
    coverDelta: coverTerm,
    sensoryDelta: sensoryTerm,
    sharpshooterDelta,
    ledger
  };
}

/**
 * Evaluate whether Shift-click Quick Damage may include Sneak Attack automatically (W3.1(d), pp.80, 193–196, 339, 341).
 *
 * Includes Sneak Attack automatically ONLY when ALL gates are proven:
 * - Successful Standard Attack on a character (no Autofire/Strafe; Burst eligible)
 * - Flanked, helpless, or vulnerable AT DECLARATION
 * - Within weapon range limit (ranged: CQB Range p.339; Sniper p.80 extends ONLY for helpless/vulnerable, NEVER flanking p.341)
 * - Vitals confirmed
 * - Legal damage type (lethal/subdual), unconverted except lethal-to-subdual with Bludgeon
 * - Earned sneak source (minus No Quarter dice given up)
 * - Single qualifying hit
 *
 * Unknowns or multiple qualifying hits return `{ openDialog: true, focusField }`.
 * Hidden target immunity resolves privately: non-GC viewers without target visibility see only `"GC review"` (§1.3).
 */
export function evaluateQuickSneakAttack({
  attacker,
  weapon,
  target = null,
  sourceCheck = null,
  attackBonusHits = [],
  sideHits = [],
  viewerIsGM = false,
  distanceFeet = undefined,
  damageConversion = undefined,
  damageType = undefined,
  noQuarterDice = undefined,
  vitalsConfirmed = undefined,
  braced = undefined,
  sideStanceDie = false,
  trickSneak = null,
  hitIndex = null
} = {}) {
  const system = attacker?.system ?? {};
  const weaponSystem = weapon?.system ?? weapon ?? {};
  const ctx = sourceCheck?.attackContext ?? {};
  const resolution = sourceCheck?.attackResolution ?? null;
  if (attackBonusHits.length > 1 || sideHits.length > 1) {
    return {
      include: false,
      openDialog: true,
      focusField: "attackDamageSourceUuid",
      reason: loc`Multiple qualifying hits — confirm sneak attack in the damage dialog.`,
      cardLabel: ""
    };
  }
  const effectiveSideStanceDie = Boolean(sideStanceDie || sideHits.length === 1);
  const singleTrickHit = attackBonusHits.length === 1 ? attackBonusHits[0] : null;
  const effectiveTrickSneak =
    trickSneak ?? (singleTrickHit && Number(singleTrickHit.sneakDice) > 0 ? singleTrickHit : null);
  if (!hasSneakAttackSource(system, weaponSystem) && !effectiveSideStanceDie && !effectiveTrickSneak) {
    return {
      include: false,
      openDialog: false,
      reason: loc`no earned sneak attack dice`,
      cardLabel: ""
    };
  }
  if (resolution?.hit !== true || sourceCheck?.successConfirmed !== true) {
    const reason = loc`requires a successful Standard Attack`;
    return { include: false, openDialog: false, reason, cardLabel: loc`Sneak not included: ${reason}` };
  }
  const fireAction = ctx.fireAction?.action ?? "";
  if (fireAction && !["burst", "twoShotBurst"].includes(fireAction)) {
    const reason = loc`${fireAction === "autofire" ? "Autofire" : fireAction} cannot include sneak attack`;
    return { include: false, openDialog: false, reason, cardLabel: loc`Sneak not included: ${reason}` };
  }
  if (!target || !["agent", "npc"].includes(target.type)) {
    const reason = loc`target is not a character`;
    return { include: false, openDialog: false, reason, cardLabel: loc`Sneak not included: ${reason}` };
  }
  const canReadTarget =
    viewerIsGM === true ||
    target.isOwner === true ||
    target.testUserPermission?.(globalThis.game?.user, "OBSERVER") === true;
  const targetFlanked = ctx.targetFlanked === true && !ctx.flanking?.removed && !ctx.flanking?.blocked;
  const targetHelpless = ctx.targetHelpless === true || ctx.targetDefense?.helpless === true;
  const targetFlatFooted = ctx.targetFlatFooted === true || ctx.targetDefense?.flatFooted === true;
  const hasUncannyDodge =
    canReadTarget &&
    (target.system?.uncannyDodge?.cannotBeFlatFooted === true ||
      Number(target.system?.uncannyDodge?.grade) >= 5 ||
      target.system?.uncannyDodge === true);
  const targetVulnerable =
    ctx.targetVulnerable === true ||
    ctx.targetDefense?.vulnerable === true ||
    (targetFlatFooted && canReadTarget && !hasUncannyDodge);
  if (!targetFlanked && !targetHelpless && !targetVulnerable) {
    if (targetFlatFooted && !canReadTarget) {
      return {
        include: false,
        openDialog: true,
        focusField: "targetVulnerable",
        reason: loc`Confirm whether the flat-footed target is vulnerable to sneak attack.`,
        cardLabel: ""
      };
    }
    const reason = loc`target was not flanked, helpless, or vulnerable at declaration`;
    return { include: false, openDialog: false, reason, cardLabel: loc`Sneak not included: ${reason}` };
  }
  if (canReadTarget) {
    const immunity = knownSneakAttackImmunity(target.system ?? {});
    if (immunity.immune) {
      const reason = loc`target is immune to sneak attack`;
      return {
        include: false,
        openDialog: false,
        hiddenImmunity: target.hasPlayerOwner === false && viewerIsGM === true,
        privateReason: loc`Target is immune to sneak attack (${immunity.sources.join(", ")}).`,
        reason,
        cardLabel:
          target.hasPlayerOwner === false && viewerIsGM === true
            ? loc`Sneak attack: GC review`
            : loc`Sneak not included: ${reason}`
      };
    }
  }
  const isUnarmed = weaponSystem.proficiency === "unarmed" || /\bNKL\b/.test(weaponSystem.qualities ?? "");
  const isMelee =
    ctx.ranged !== true &&
    (isUnarmed || ["unarmed", "blunt", "exoticBlunt", "edged", "exoticEdged"].includes(weaponSystem.proficiency));
  let dist = null;
  if (!isMelee) {
    const rawDist = distanceFeet ?? ctx.distanceFeet ?? ctx.geometry?.distanceFeet;
    if (rawDist === null || rawDist === undefined || rawDist === "" || !Number.isFinite(Number(rawDist))) {
      return {
        include: false,
        openDialog: true,
        focusField: "distanceFeet",
        reason: loc`Enter the target distance to check sneak attack range.`,
        cardLabel: ""
      };
    }
    dist = Number(rawDist);
    if (dist < 0) {
      return {
        include: false,
        openDialog: true,
        focusField: "distanceFeet",
        reason: loc`Enter a nonnegative target distance.`,
        cardLabel: ""
      };
    }
    const cqbRange = system.cqbRange ?? 30;
    // Sniper (p.80) extends ranged Sneak Attack ONLY for helpless/vulnerable targets — NEVER for flanking (p.341).
    if (targetFlanked && !targetHelpless && !targetVulnerable && dist > cqbRange) {
      const reason = loc`ranged flanking requires CQB Range (Sniper does not extend flanking, p.341)`;
      return { include: false, openDialog: false, reason, cardLabel: loc`Sneak not included: ${reason}` };
    }
    const sniper = classFeatureLevels(system)?.sniper ?? 0;
    const increment = Number(weaponSystem.range);
    const limit =
      sniper >= 4 &&
      sniperWeapon(weaponSystem) &&
      Number.isFinite(increment) &&
      increment > 0 &&
      (targetHelpless || targetVulnerable)
        ? Math.max(cqbRange, sniper * increment)
        : cqbRange;
    if (dist > limit) {
      const reason = loc`target beyond sneak attack range`;
      return { include: false, openDialog: false, reason, cardLabel: loc`Sneak not included: ${reason}` };
    }
  }
  if (Number(hitIndex) > 1 && ["burst", "twoShotBurst"].includes(fireAction)) {
    const reason = loc`only the first hit of a Burst can include sneak attack`;
    return { include: false, openDialog: false, reason, cardLabel: loc`Sneak not included: ${reason}` };
  }
  if ((Number(resolution.hits) || 1) > 1 && !(hitIndex === 1 && ["burst", "twoShotBurst"].includes(fireAction))) {
    return {
      include: false,
      openDialog: true,
      focusField: "attackDamageSourceUuid",
      reason: loc`Multiple qualifying hits — confirm sneak attack in the damage dialog.`,
      cardLabel: ""
    };
  }
  const vitals = vitalsConfirmed ?? ctx.targetVitalsConfirmed;
  if (vitals !== true) {
    return {
      include: false,
      openDialog: true,
      focusField: "targetVitalsConfirmed",
      reason: loc`Confirm the target has reachable vitals before adding sneak attack.`,
      cardLabel: ""
    };
  }
  const rawConv = damageConversion ?? ctx.damageConversion ?? "none";
  const conv =
    rawConv === "subdual" ? "lethalToSubdual" : rawConv === "lethal" ? "subdualToLethal" : String(rawConv || "none");
  const baseProfile = damageProfile(weaponSystem.damage ?? "", weaponSystem.qualities ?? "");
  const dType =
    damageType ?? (conv === "lethalToSubdual" ? "subdual" : conv === "subdualToLethal" ? "lethal" : baseProfile.kind);
  if (!["lethal", "subdual"].includes(dType)) {
    const reason = loc`damage type is not eligible for sneak attack`;
    return { include: false, openDialog: false, reason, cardLabel: loc`Sneak not included: ${reason}` };
  }
  const hasBludgeon = (system.activeFeatNames ?? []).some(n => n.toLowerCase().replace(/\s+/g, "") === "bludgeon");
  if (conv !== "none" && !(conv === "lethalToSubdual" && hasBludgeon && dType === "subdual")) {
    const reason = loc`converted damage cannot include sneak attack without Bludgeon`;
    return { include: false, openDialog: false, reason, cardLabel: loc`Sneak not included: ${reason}` };
  }
  const nq = Number.isSafeInteger(noQuarterDice)
    ? noQuarterDice
    : Number.isSafeInteger(ctx.noQuarterDice)
      ? ctx.noQuarterDice
      : 0;
  try {
    const plan = sneakAttackDamagePlan(system, weaponSystem, {
      includeSneakAttack: true,
      successfulStandardAttack: true,
      targetCharacter: true,
      targetFlanked,
      targetHelpless,
      targetVulnerable,
      targetVitalsConfirmed: true,
      damageConversion: conv,
      damageType: dType,
      distanceFeet: isMelee ? null : dist,
      braced: braced ?? ctx.braced === true,
      targetSystem: canReadTarget ? (target.system ?? null) : null,
      targetSneakAttackImmune: false,
      sideStanceDie: effectiveSideStanceDie,
      trickSneak: effectiveTrickSneak,
      noQuarterDice: nq
    });
    if (!plan.active || !plan.dice) {
      const reason = nq > 0 ? loc`all sneak attack dice given up to No Quarter` : loc`no earned sneak attack dice`;
      return { include: false, openDialog: false, reason, cardLabel: loc`Sneak not included: ${reason}` };
    }
    // Wire-level confidentiality (§1.3): for an unobservable NPC target on a player's client, NEVER branch on
    // target immunity (which would create an immunity oracle). Always route to uniform "GC review" on the player client.
    if (!canReadTarget) {
      return {
        include: false,
        openDialog: false,
        gcReview: true,
        reason: loc`GC review`,
        cardLabel: loc`Sneak attack: GC review`
      };
    }
    return {
      include: true,
      openDialog: false,
      plan,
      dice: plan.dice,
      stress: plan.stress ?? 1,
      damageConversion: conv,
      damageType: dType,
      targetFlanked,
      targetHelpless,
      targetVulnerable,
      targetVitalsConfirmed: true,
      braced: braced ?? ctx.braced === true,
      distanceFeet: isMelee ? null : dist,
      noQuarterDice: nq,
      cardLabel: loc`Sneak +${plan.dice}d6 included`
    };
  } catch (error) {
    const reason = String(error?.message ?? error);
    return { include: false, openDialog: false, reason, cardLabel: loc`Sneak not included: ${reason}` };
  }
}

/** ": hit" or ": miss" for an attack card's total against a Defense, or "" when it cannot be told yet. */
export function standingAgainst(check, defense, attacker, uncovered = null) {
  try {
    const against = value =>
      attackOutcome({
        total: check.effectiveTotal,
        defense: value,
        fireAction: check.attackContext?.fireAction ?? null,
        feats: attacker?.system?.activeFeatNames ?? []
      });
    const outcome = against(defense);
    if (outcome.hit) return loc`: hit`;
    // Short of the cover's bonus but past the Defense itself: the shot strikes the cover.
    if (Number.isFinite(uncovered) && uncovered < defense && against(uncovered).hit) return loc`: hits the cover`;
    return loc`: miss`;
  } catch {
    return "";
  }
}

/** The GC's setting: a quick (Shift-click) NPC attack on a known target is resolved as soon as it is rolled. */
export function registerQuickResolveSetting() {
  game.settings.register("spycraft2", "quickNpcResolve", {
    name: locKey`Resolve quick NPC attacks at once`,
    hint: locKey`On: quick NPC attacks against one targeted token resolve against its Defense at once. Use a normal click to spend action dice before resolving.`,
    scope: "client",
    config: true,
    type: Boolean,
    default: true
  });
}

/**
 * After a quick NPC attack: settle it against the target recorded on its card. Anything that cannot be settled
 * this way is left on the card for its usual buttons.
 * @returns the card, as the attack returned it
 */
export async function resolveQuickAttack(message) {
  const check = message?.flags?.spycraft2;
  try {
    if (check?.checkKind !== "attack" || check.attackResolution || check.resolved) return message;
    if (!game.user?.isGM || game.settings.get("spycraft2", "quickNpcResolve") === false) return message;
    if (check.attackContext?.fireAction?.action === "strafe") return message;
    const known = declaredTarget(check);
    if (known) {
      const reported = checkedDefenseInput(check, known.actor.uuid);
      const players = typeof game.users?.[Symbol.iterator] === "function" ? [...game.users] : [];
      const playerAnswers =
        known.actor.type === "agent" &&
        players.some(user => user.active && !user.isGM && known.actor.testUserPermission?.(user, "OWNER"));
      if (playerAnswers && !reported) {
        await message.update({
          "flags.spycraft2.defenseResponsePending": { targetUuid: known.actor.uuid, state: "waiting" }
        });
        return message;
      }
      let cover = reported?.cover ?? 0;
      if (!reported)
        try {
          cover = coverBetween(fromUuidSync(check.actorUuid), known.actor, { tokenId: message.speaker?.token }) ?? 0;
        } catch {
          /* Settle unavailable geometry from the card. */
        }
      // A quick or mob roll posts its next step rather than blocking later members on an interactive cover question.
      if (cover > 0) return message;
      await resolveAttack(
        message,
        reported ? { ...reported, baseFromReportedDefense: true } : { targetUuid: known.actor.uuid, defense: "" }
      );
    }
  } catch (error) {
    console.warn("Field Agent's Handbook | The quick attack was left for its card.", error);
  }
  return message;
}

rollPipeline.register({
  id: "sourceAttackRecord",
  order: 9598,
  record: ["sourceAttack"],
  acquire: acquireDamageHit,
  validate: validateDamageHit,
  flags: ({ actor, checkKind, options, weaponQualities }) =>
    checkKind === "attack"
      ? {
          damageHitsVersion: 1,
          countContext: options.rerollOf ? (options.countContext ?? null) : countContextFor(actor)
        }
      : checkKind === "damage" && options.weaponDamageText
        ? {
            // The kind a conversion declared at the attack gives this damage is kept on the damage card itself:
            // the attack card may be deleted before the damage is applied.
            damageProfile: convertedDamageProfile(
              damageProfile(options.weaponDamageText, weaponQualities),
              options.declaredConversion
            )
          }
        : checkKind === "skill"
          ? { countContext: options.rerollOf ? (options.countContext ?? null) : countContextFor(actor) }
          : {}
});

export function batchDamageHits(message, check, messages) {
  const delivered =
    check.coverInterception?.state === "complete"
      ? new Map(
          coveredAttackOutcome(check.coverInterception.record, { defense: check.attackResolution.defense }).damage.map(
            row => [row.damageUuid, row]
          )
        )
      : null;
  const hitCards = [...messages]
    .filter(
      m =>
        m.flags?.spycraft2?.checkKind === "damage" &&
        m.flags?.spycraft2?.sourceAttack?.uuid === message.uuid &&
        !m.flags?.spycraft2?.superseded &&
        (!delivered || delivered.has(m.uuid))
    )
    .sort((a, b) => (a.flags.spycraft2.sourceAttack.hitIndex ?? 0) - (b.flags.spycraft2.sourceAttack.hitIndex ?? 0));
  return hitCards.map((card, idx) => {
    const row = delivered?.get(card.uuid);
    const hitIndex = row?.index ?? card.flags.spycraft2.sourceAttack?.hitIndex ?? idx + 1;
    return {
      card,
      hitIndex,
      damage: row?.amount ?? (Number(card.flags.spycraft2.effectiveTotal) || 0),
      critical: hitIndex === 1 && row?.direct !== false && check.criticalSuccess === true,
      ...(row ? { direct: row.direct, intercepted: !row.direct } : {}),
      damageMessageId: card.id
    };
  });
}
function unmatchedHitUndoControls(message, user) {
  if (!user?.isGM || !isLeadGC()) return [];
  const controls = [];
  let entries;
  try {
    entries = globalThis.game?.settings?.get?.("spycraft2", OPERATION_JOURNAL_SETTING)?.entries;
  } catch {
    // Card controls can render before settings registration.
  }
  for (const entry of Object.values(entries ?? {})) {
    if (!entry?.unmatchedHit || entry.state !== "needsReview" || entry.kind !== "burstAutofireApplyHit") continue;
    if (message.id !== entry.damageMessageId) continue;
    const hitIndex = entry.hitIndex ?? message.flags.spycraft2.sourceAttack?.hitIndex ?? 1;
    controls.push({
      label: loc`Review Undo for hit ${hitIndex}`,
      placement: "card",
      emphasis: "quiet",
      run: async () => {
        const confirmed = await systemDialog.confirm({
          window: { title: loc`Review Undo for hit ${hitIndex}` },
          content: `<p>${loc`The old damage record has no matching target. Check the damage and Undo cards for every target of this hit.`}</p><p>${loc`Has this damage already been undone? This only updates the record.`}</p>`,
          yes: { label: loc`Mark as undone` },
          no: { label: loc`Keep for review`, default: true },
          rejectClose: false
        });
        if (!confirmed) return;
        const result = await getOperationJournal().resolveUnmatchedHit(entry.operationId, entry.revision);
        if (result.status !== "ok") throw new Refusal(result.reason);
      }
    });
  }
  return controls;
}

function batchDamageControls(message, check, target, user) {
  if (!(check.attackResolution?.hits > 1 && target && (target.isOwner || user?.isGM))) return [];
  const controls = [];
  const hitCards = batchDamageHits(message, check, globalThis.game?.messages ?? []);
  const unappliedCards = hitCards.filter(
    ({ card }) => !appliedDamageEntries(card.flags?.spycraft2 ?? {}).some(e => e.targetUuid === target.uuid)
  );
  if (unappliedCards.length > 1) {
    const batchAttackKey = check.attackContext?.operationId || message.uuid || message.id;
    controls.push({
      label: loc`Apply all ${unappliedCards.length} hits to ${tokenName(target)}`,
      placement: "card",
      emphasis: "primary",
      run: () =>
        applyJournaledHitBatch(
          unappliedCards.map(hit => ({ ...hit, targetUuid: target.uuid })),
          {
            target,
            attackKey: batchAttackKey,
            parentId: check.attackContext?.operationId ?? null,
            applyHit: entry => applyDamage(entry.card, quickApplyInput(entry.card, target.uuid))
          }
        )
    });
  }
  const appliedCards = hitCards
    .map(hit => hit.card)
    .filter(m => appliedDamageEntries(m.flags?.spycraft2 ?? {}).some(e => e.targetUuid === target.uuid));
  if (user?.isGM && appliedCards.length > 0 && hitCards.length > 1) {
    const batchOpId = makeBurstAutofireBatchIds(check.attackContext?.operationId || message.uuid || message.id, null, {
      phase: "apply"
    }).batchOperationId;
    controls.push({
      label: loc`Undo all hits`,
      placement: "card",
      emphasis: "quiet",
      run: async () => {
        const { applyUndo } = await import("./undo.mjs");
        const ordered = batchUndoRecords(appliedCards, target.uuid, globalThis.game?.messages ?? []);
        const restoredHits = [];
        try {
          for (const { card, undoMsg } of ordered) {
            const hitIndex = card.flags.spycraft2.sourceAttack?.hitIndex ?? 1;
            const restoreExactHit = () => applyUndo(undoMsg);
            const journal = getOperationJournal();
            const allEntries = Object.values((await journal.readAll())?.entries ?? {});
            const appKey = damageApplicationKey(card.flags?.spycraft2, card.id);
            const applicationId =
              damageApplications(target)[appKey]?.attempt ??
              undoMsg?.flags?.spycraft2?.undo?.damageReceipt?.attempt ??
              null;
            const candidates = allEntries.filter(
              e =>
                e?.kind === "burstAutofireApplyHit" &&
                e.state !== "undone" &&
                (e.damageMessageId ?? e.rollEvidence?.damageMessageId) === card.id
            );
            const matchingEntry = applicationId ? candidates.findLast(e => e.applicationId === applicationId) : null;
            const incompleteApplied = candidates.some(
              e =>
                !e.unmatchedHit &&
                !e.applicationId &&
                (e.state === "complete" ||
                  e.workCompleted === true ||
                  (e.receipts ?? []).some(r => r?.status === "complete"))
            );
            if (!matchingEntry && incompleteApplied) {
              throw new Refusal(
                loc`This hit's application record is incomplete. Review this target's cards before Undo.`
              );
            }
            if (matchingEntry) {
              const undone = await undoJournaledHitBatch(batchOpId, {
                singleHitOperationId: matchingEntry.operationId,
                restoreHit: restoreExactHit
              });
              if (undone?.status !== "undone")
                throw new Refusal(undone?.reason || loc`Check the damage card for hit ${hitIndex} before continuing.`);
            } else {
              await restoreBatchEntry(restoreExactHit, {
                kind: "burstAutofireApplyHit",
                rollEvidence: { damageMessageId: card.id, targetUuid: target.uuid, hitIndex }
              });
            }
            restoredHits.push(hitIndex);
          }
        } catch (error) {
          if (!restoredHits.length) throw error;
          throw new Refusal(
            loc`Undo stopped after restoring hits ${restoredHits.join(", ")}. Check the remaining damage cards before continuing.`,
            { cause: error }
          );
        }
        return { status: "undone" };
      }
    });
  }
  return controls;
}

rollPipeline.register({
  id: "attackResolutionControl",
  kinds: ["attack"],
  order: 9165,
  chatControls({ message, check, actor, user }) {
    if (
      !Number.isFinite(check.rawTotal) ||
      check.superseded ||
      closedDamageTarget(check) ||
      !(message.isAuthor || user.isGM)
    )
      return null;
    if (!user.isGM && coverRequestPending(check))
      return [
        {
          label: loc`Check cover request`,
          placement: "card",
          hint: loc`Waiting for the GC's cover ruling. This request survives a reload.`,
          run: () => resolveAttack(message)
        }
      ];
    if (
      !check.resolved &&
      !check.attackResolution &&
      !check.coverAwaiting &&
      ["queued", "failed"].includes(check.coverRequest?.state)
    ) {
      const requestId = check.coverRequest.id;
      return [
        {
          label: user.isGM
            ? check.coverRequest.kind === "lowered"
              ? loc`GC: rule on the chosen cover`
              : loc`GC: review the waiting cover contact`
            : check.coverRequest.state === "failed"
              ? loc`Ask the GC again`
              : loc`Cover review saved for the GC`,
          key: "resolveQueuedCover",
          placement: "card",
          gcStep: user.isGM,
          // A request the GC declined or did not answer says so, rather than reading as still saved for them.
          ...(!user.isGM && check.coverRequest.state === "failed"
            ? {
                hint: check.coverRequest.reason
                  ? loc`The GC did not carry out the cover review: ${check.coverRequest.reason}`
                  : loc`The GC declined the cover review.`
              }
            : {}),
          ...(user.isGM
            ? { emphasis: "primary" }
            : !gcAvailable()
              ? { disabled: loc`Waiting for a GC to connect.` }
              : { emphasis: "primary" }),
          run: async () => {
            const current = message.flags?.spycraft2?.coverRequest;
            if (!current || current.id !== requestId || !["queued", "failed"].includes(current.state))
              return refuse(loc`This cover request changed. Review the current card.`);
            if (message.flags?.spycraft2?.gcDeclinedSteps?.attackResolutionControl)
              await message.update(
                Object.fromEntries([deletionEntry("flags.spycraft2.gcDeclinedSteps.attackResolutionControl")])
              );
            // A lowered cover is the GC's to allow: resuming it asks, and a refusal hands the card back to the player.
            if (user.isGM && current.kind === "lowered") {
              const by = current.input?.byHand ?? {};
              const allowed = await systemDialog.confirm({
                window: { title: loc`Rule on the chosen cover` },
                content: `<p>${esc(loc`${by.userName || loc`A player`} chose cover "${by.coverLabel ?? COVER_GRADES[Number(current.input?.cover) || 0]}" where the map shows "${by.mapCoverLabel ?? loc`more`}". Allow it?`)}</p>`,
                yes: { label: loc`Allow this cover` },
                no: { label: loc`Keep the map's cover` }
              });
              if (allowed === null || allowed === undefined) return null;
              if (!allowed) {
                await message.update({ "flags.spycraft2.coverRequest.state": "cancelled" });
                return { cardStatus: loc`The map's cover stands. The player resolves the attack again.` };
              }
            }
            return resolveAttack(message, current.input ?? { ask: true });
          }
        }
      ];
    }
    if (check.npcDefensePending)
      return user?.isGM
        ? [
            {
              label: loc`GC: finish NPC Defense decision`,
              placement: "card",
              emphasis: "primary",
              run: () => resolveAttack(message)
            }
          ]
        : [];
    const controls = [];
    if (check.coverAwaiting) {
      const pending = check.coverAwaiting,
        complete = check.coverInterception?.state === "complete";
      if (complete && check.attackResolution?.hit && check.successConfirmed === true && !check.damageGivenUp) {
        const target = fromUuidSync(pending.basis.targetUuid);
        return batchDamageControls(message, check, target, user);
      }
      const counted = damageHitCount(actor, message),
        rolled = counted ?? 0;
      if (user?.isGM && !complete) {
        // Reviewing a recorded damage roll only means something once one is recorded; until then the damage card's
        // own cover step is the way on. An older attack (made before damage records) with none still needs the review, which
        // sets that record up before any damage can be rolled.
        if (rolled > 0 || (counted === null && check.damageHitsVersion !== 1))
          controls.push({
            label: loc`GC: review the cover damage rolled`,
            placement: "card",
            gcStep: true,
            run: () => reviewDamageHitDialog(actor, message)
          });
        controls.push({
          label: loc`Review cover`,
          hint:
            check.successConfirmed !== true
              ? loc`Confirm what the attack struck first.`
              : loc`Settle the cover's saves and the hits reaching the target.`,
          placement: "card",
          // Finishing the saves needs the original damage first: until it is rolled this is no step for the GC's key.
          ...(check.successConfirmed !== true || rolled >= pending.basis.potentialHits ? { gcStep: true } : {}),
          ...(rolled >= pending.basis.potentialHits || check.successConfirmed !== true ? { emphasis: "primary" } : {}),
          run: () => resolveAttack(message)
        });
      }
      const weapon = check.weaponUuid ? fromUuidSync(check.weaponUuid) : null;
      if (!complete && check.successConfirmed === true && weapon && rolled < pending.basis.potentialHits) {
        const threatOpen = threatStillOpen(check, actor, rolled);
        const remaining = pending.basis.potentialHits - rolled;
        const batchHint = coverInterceptionSummary(pending.basis);
        controls.push({
          label: remaining > 1 ? loc`Roll damage for ${remaining} hits` : loc`Roll original damage`,
          ...(batchHint ? { hint: batchHint } : {}),
          // The card's damage step, as the key and a declined lead find it.
          key: "rollDamage",
          placement: "card",
          ...(threatOpen ? {} : { emphasis: "primary" }),
          run: async event => {
            if (threatOpen && !(await confirmGiveUpThreat())) return null;
            if (pending.basis.potentialHits > 1) {
              return rollDamageBatch(message, actor, weapon, {
                count: remaining,
                event,
                viewerIsGM: user?.isGM === true
              });
            }
            return actor.rollDamage(weapon, {
              sourceAttack: {
                uuid: message.uuid,
                targetUuid: pending.basis.targetUuid,
                ranged: check.attackContext?.ranged === true
              }
            });
          }
        });
      }
      return controls.length ? controls : null;
    }
    if (user?.isGM && check.attackResolution?.hit)
      controls.push({
        label: loc`GC: review damage hits`,
        placement: "card",
        run: () => reviewDamageHitDialog(actor, message)
      });
    if (
      user?.isGM &&
      check.gcPostHitDefense &&
      check.npcDefenseFinalized &&
      !check.resolved &&
      !check.superseded &&
      !check.coverAwaiting &&
      !check.coverInterception &&
      !check.criticalSuccess &&
      !check.criticalFailure &&
      !check.criticalDeclined &&
      !check.manualAdjustment &&
      !check.damageApplicationStarted
    )
      controls.push({
        label: loc`GC: reopen NPC Defense decision`,
        hint: loc`Undoes what the hit did on this attack and returns the decision to pending. Paid Defense dice stay.`,
        placement: "card",
        run: () => reopenNpcHitDefenseDecision(message)
      });
    if (user?.isGM && check.gcPostHitDefense && check.npcDefenseReopening)
      controls.push({
        label: loc`GC: keep the hit and stop reopening`,
        hint: loc`Clears an unfinished reopening so damage can be rolled. Anything it already undid stays undone.`,
        placement: "card",
        run: () => cancelNpcHitDefenseReopening(message)
      });
    if (!check.resolved && !check.gcPostHitDefense && check.npcDefenseReroll)
      controls.push({
        label: check.npcDefenseReroll.resolution.defenseHidden
          ? loc`Resolve vs logged NPC Defense`
          : loc`Resolve vs logged NPC Defense ${check.npcDefenseReroll.resolution.defense}`,
        hint: loc`Keeps the original target and previously paid GC Defense dice for this replacement attack.`,
        placement: "card",
        emphasis: typeof check.successConfirmed === "boolean" ? "quiet" : "primary",
        run: () => resolveAttack(message)
      });
    else if (!check.resolved && !check.gcPostHitDefense && check.attackContext?.fireAction?.action !== "strafe") {
      // A target recorded with the attack: one click settles it against that target's listed Defense.
      const known = !check.attackResolution ? declaredTarget(check) : null;
      const hidden = !check.attackResolution && !known ? hiddenDeclaredTarget(check) : null;
      const reported = check.incomingDefense;
      const attackerWeapon = check.weaponUuid ? fromUuidSync(check.weaponUuid) : null;
      const isGM = user?.isGM === true;
      if (known && reported?.targetUuid === known.actor.uuid && Number.isSafeInteger(reported.total)) {
        // The target's player checked Defense against this attack, cover included: that is what it is resolved against.
        const reportedInput = checkedDefenseInput(check, known.actor.uuid);
        const reportedCoverBonus =
          reportedInput?.coverBonus ??
          (reported.cover > 0
            ? Number.isSafeInteger(reported.coverBonus)
              ? reported.coverBonus
              : (coverOnResolution(reported.cover)?.bonus ?? 0)
            : 0);
        const reportedSensoryBonus = reportedInput?.sensoryDefense ?? 0;
        const baseDefense = reportedInput ? reportedInput.defense : reported.total - reportedCoverBonus;
        const reportedCtx = reportedCoverContext(reported);
        const presetGrade = reportedCtx?.sceneryCover ?? reported.cover ?? 0;
        const pickedGrade = isGM ? getInlineCoverPick(message, check, known.actor.uuid) : null;
        const activeGrade = pickedGrade !== null ? pickedGrade : presetGrade;
        const reportedButtonState = (grade, explicit = false) => {
          const isUnchanged = !explicit && grade === presetGrade;
          let effectiveGrade;
          let effectiveBonus;
          if (isUnchanged && !reportedCtx?.hasSpecial) {
            effectiveGrade = reported.cover ?? 0;
            effectiveBonus = reportedCoverBonus;
          } else {
            const planned = planInlineCover({
              personalCover: reportedCtx?.hasSpecial ? reportedCtx.personalCover : 0,
              sceneryCover: grade,
              coverStatus: "overridden",
              ranged: check.attackContext?.ranged === true,
              attacker: actor,
              attackerWeapon,
              target: known.actor,
              distanceFeet: check.attackContext?.distanceFeet ?? check.attackContext?.geometry?.distanceFeet,
              opponentConfirmed: true,
              humanShieldDefense: reportedCtx?.hasSpecial ? reportedCtx.humanShieldDefense : 0,
              homeTurfCover: reportedCtx?.hasSpecial ? reportedCtx.homeTurfCover : false,
              homeTurfCoverSource: reportedCtx?.homeTurfCoverSource ?? "scenery",
              partialSubmersionCover: reportedCtx?.hasSpecial ? reportedCtx.partialSubmersionCover : false
            });
            effectiveGrade = planned.plan?.grade ?? 0;
            effectiveBonus = planned.plan?.defenseBonus ?? 0;
            if (isUnchanged && effectiveGrade <= (reported.cover ?? 0)) {
              effectiveBonus = Math.min(effectiveBonus, reportedCoverBonus);
            }
          }
          const finalDefense = baseDefense + effectiveBonus + reportedSensoryBonus;
          const label =
            effectiveGrade >= 4
              ? loc`Resolve vs checked Defense ${finalDefense} (total cover)`
              : loc`Resolve vs checked Defense ${finalDefense}${standingAgainst(check, finalDefense, actor, effectiveBonus ? finalDefense - effectiveBonus : null)}`;
          const hint = isUnchanged
            ? loc`${tokenName(known.actor)}'s player checked Defense ${reported.total} against this attack, cover included`
            : loc`Resolve against ${tokenName(known.actor)}'s checked Defense ${finalDefense} with chosen cover`;
          return { label, hint, emphasis: "primary" };
        };
        const initialState = reportedButtonState(activeGrade, pickedGrade !== null);
        controls.push({
          ...initialState,
          placement: "card",
          ...(isGM
            ? {
                inlineCover: {
                  ariaLabel: loc`Cover`,
                  tooltip: loc`Cover before attacker reductions`,
                  value: String(activeGrade),
                  options: inlineCoverOptions(false),
                  onChange: rawValue => {
                    const nextGrade = setInlineCoverPick(message, rawValue, { check, targetUuid: known.actor.uuid });
                    return reportedButtonState(nextGrade ?? presetGrade, nextGrade !== null);
                  }
                }
              }
            : {}),
          run: () => {
            const liveCheck = message.flags?.spycraft2;
            if (liveCheck?.attackResolution || liveCheck?.resolved) {
              return refuse(loc`This attack has already been resolved. Review the current card.`);
            }
            const livePick = isGM ? getInlineCoverPick(message, liveCheck, known.actor.uuid) : null;
            const unchanged = livePick === null;
            const chosen = unchanged ? presetGrade : livePick;
            const sensoryOpt =
              reportedInput && Number.isSafeInteger(reportedInput.sensoryDefense)
                ? { sensoryDefense: reportedInput.sensoryDefense }
                : {};
            if (reportedCtx?.hasSpecial) {
              return resolveAttack(message, {
                targetUuid: known.actor.uuid,
                defense: baseDefense,
                baseFromReportedDefense: true,
                ...sensoryOpt,
                personalCover: reportedCtx.personalCover,
                sceneryCover: chosen,
                humanShieldDefense: reportedCtx.humanShieldDefense,
                homeTurfCover: reportedCtx.homeTurfCover,
                homeTurfCoverSource: reportedCtx.homeTurfCoverSource,
                partialSubmersionCover: reportedCtx.partialSubmersionCover,
                ...(unchanged ? { coverBonus: reportedCoverBonus } : {})
              });
            }
            if (unchanged) {
              return resolveAttack(message, {
                targetUuid: known.actor.uuid,
                defense: baseDefense,
                baseFromReportedDefense: true,
                ...sensoryOpt,
                cover: reported.cover,
                coverBonus: reportedCoverBonus
              });
            }
            return resolveAttack(message, {
              targetUuid: known.actor.uuid,
              defense: baseDefense,
              baseFromReportedDefense: true,
              ...sensoryOpt,
              personalCover: 0,
              sceneryCover: chosen
            });
          }
        });
      } else if (known) {
        // The press counts the cover the map shows between the two tokens, so the label must count it too.
        const measured = measureAttackCover(message, check, actor, known.actor);
        const pickedGrade = isGM ? getInlineCoverPick(message, check, known.actor.uuid) : null;
        const waitingDefense = check.defenseResponsePending?.state === "waiting";
        // An agent whose player is here answers with their own Defense check first: the GC's key waits for it.
        const players = typeof game.users?.[Symbol.iterator] === "function" ? [...game.users] : [];
        const playerFirst =
          isGM &&
          known.actor.type === "agent" &&
          players.some(u => u.active && !u.isGM && known.actor.testUserPermission?.(u, "OWNER"));
        const knownButtonState = grade => {
          const isUnknown = grade === null;
          if (isUnknown) {
            return {
              label: loc`Resolve vs Defense ${known.defense} (cover unmeasured)`,
              disabled: waitingDefense
                ? loc`The target's player must send this attack's checked Defense first.`
                : isGM
                  ? loc`Cover could not be measured from the map. Choose a cover grade to resolve.`
                  : loc`Cover could not be measured from the map. Use Cover, other target or Defense… to confirm.`,
              hint: loc`Map cover is unknown; confirm cover before resolving against ${tokenName(known.actor)}`,
              emphasis: undefined
            };
          }
          const planned = planInlineCover({
            personalCover: 0,
            sceneryCover: grade,
            coverStatus: "overridden",
            ranged: check.attackContext?.ranged === true,
            attacker: actor,
            attackerWeapon,
            target: known.actor,
            distanceFeet: check.attackContext?.distanceFeet ?? check.attackContext?.geometry?.distanceFeet,
            opponentConfirmed: true
          });
          const effectiveGrade = planned.plan?.grade ?? 0;
          const bonus = planned.plan?.defenseBonus ?? 0;
          const against = known.defense + bonus;
          const label =
            effectiveGrade >= 4
              ? loc`Resolve vs Defense ${known.defense} + total cover`
              : bonus
                ? loc`Resolve vs Defense ${known.defense} +${bonus} cover${standingAgainst(check, against, actor, known.defense)}`
                : loc`Resolve vs Defense ${known.defense}${standingAgainst(check, against, actor)}`;
          const hint =
            effectiveGrade >= 4
              ? loc`Resolve this attack against ${tokenName(known.actor)}, Defense ${known.defense}: total cover`
              : bonus
                ? loc`Resolve this attack against ${tokenName(known.actor)}, Defense ${known.defense} +${bonus} cover${standingAgainst(check, against, actor, known.defense)}`
                : loc`Resolve this attack against ${tokenName(known.actor)}, Defense ${known.defense}${standingAgainst(check, against, actor)}`;
          return {
            label,
            hint,
            ...(waitingDefense
              ? { disabled: loc`The target's player must send this attack's checked Defense first.` }
              : {}),
            emphasis: waitingDefense ? undefined : "primary"
          };
        };
        const activeGrade = pickedGrade !== null ? pickedGrade : measured.coverUnknown ? null : measured.grade;
        const initialState = knownButtonState(activeGrade);
        controls.push({
          ...initialState,
          placement: "card",
          ...(playerFirst ? { playerFirst: true } : {}),
          playerFirstActor: known.actor.type === "agent" ? known.actor.uuid : null,
          ...(isGM
            ? {
                inlineCover: {
                  ariaLabel: loc`Cover`,
                  tooltip: loc`Cover before attacker reductions`,
                  value: activeGrade === null ? "" : String(activeGrade),
                  options: inlineCoverOptions(measured.coverUnknown),
                  onChange: rawValue => {
                    const nextGrade = setInlineCoverPick(message, rawValue, { check, targetUuid: known.actor.uuid });
                    return knownButtonState(
                      nextGrade !== null ? nextGrade : measured.coverUnknown ? null : measured.grade
                    );
                  }
                }
              }
            : {}),
          run: () => {
            const liveCheck = message.flags?.spycraft2;
            if (liveCheck?.attackResolution || liveCheck?.resolved) {
              return refuse(loc`This attack has already been resolved. Review the current card.`);
            }
            const livePick = isGM ? getInlineCoverPick(message, liveCheck, known.actor.uuid) : null;
            if (livePick === null) {
              const fresh = measureAttackCover(message, liveCheck, actor, known.actor);
              if (fresh.grade !== measured.grade || fresh.coverUnknown !== measured.coverUnknown) {
                redrawDrawnCard(message);
                return refuse(
                  loc`Cover changed since this card was drawn. Review the updated card and press Resolve again.`
                );
              }
              if (fresh.coverUnknown) {
                return refuse(loc`Cover could not be measured from the map. Choose a cover grade to resolve.`);
              }
              return resolveAttack(message, { targetUuid: known.actor.uuid, defense: "" });
            }
            return resolveAttack(message, { targetUuid: known.actor.uuid, defense: "", cover: livePick });
          }
        });
      } else if (hidden) {
        // A target this player sees but whose Defense the GC keeps hidden: one press settles it against that Defense
        // and the cover the map shows, without a dialog that only repeats them (council XP1-23).
        controls.push({
          label: loc`Resolve against ${tokenName(hidden)}`,
          hint: loc`Resolve this attack against ${tokenName(hidden)}'s Defense and the cover the map shows`,
          placement: "card",
          emphasis: "primary",
          run: () => resolveAttack(message, { targetUuid: hidden.uuid, defense: "" })
        });
      }
      // An action die (or another boost) has lifted a recorded miss past the same Defense: that is now a hit, and
      // settling it again is the card's next step rather than a quiet correction.
      const lifted =
        check.attackResolution &&
        check.attackResolution.hit === false &&
        !check.resolved &&
        Number.isFinite(check.effectiveTotal) &&
        Number.isSafeInteger(check.attackResolution.defense) &&
        check.attackResolution.targetUuid &&
        check.effectiveTotal >= check.attackResolution.defense &&
        // With the Defense hidden, the miss already told the player the outcome, which ends boosting (p.61); offering
        // the flip would let a player boost until it appears and so find the Defense. The GC can still settle it.
        (!check.attackResolution.defenseHidden || game.user?.isGM);
      if (lifted)
        controls.push({
          // A Defense the GC keeps from players is not printed here either.
          label: check.attackResolution.defenseHidden
            ? loc`Now ${check.effectiveTotal}: resolve as a hit`
            : loc`Now ${check.effectiveTotal} vs Defense ${check.attackResolution.defense}: resolve as a hit`,
          hint: loc`The total has changed since this attack was resolved as a miss: settle it again against the same Defense`,
          placement: "card",
          emphasis: "primary",
          run: () =>
            // The recorded Defense already holds the cover's bonus: the base and the same cover are passed back, so
            // the cover is not counted twice.
            resolveAttack(message, {
              targetUuid: check.attackResolution.targetUuid,
              defense: check.attackResolution.defense - (Number(check.attackResolution.cover?.bonus) || 0),
              sharpshooterAlreadyReduced: true,
              cover: Number.isSafeInteger(check.attackResolution.cover?.grade) ? check.attackResolution.cover.grade : 0,
              ...(Number.isSafeInteger(check.attackResolution.cover?.grade) ? { coverAlreadyReduced: true } : {}),
              ...(Number.isSafeInteger(check.attackResolution.cover?.bonus)
                ? { coverBonus: check.attackResolution.cover.bonus }
                : {})
            })
        });
      const outcomeIncomplete =
        Boolean(check.attackResolution) &&
        (typeof check.successConfirmed !== "boolean" || check.successConfirmed !== Boolean(check.attackResolution.hit));
      const halfSettled =
        isGM &&
        outcomeIncomplete &&
        !check.resolved &&
        !check.coverAwaiting &&
        !check.npcDefensePending &&
        hasUnfinishedResolveJournalEntry(check, message, { plainOnly: true });
      if (halfSettled) {
        controls.push({
          label: loc`Resolve`,
          hint: loc`Finish confirming this interrupted attack settlement`,
          placement: "card",
          emphasis: "primary",
          run: async () => {
            const live = message.flags?.spycraft2;
            const prior = live?.attackResolution;
            const stillIncomplete =
              Boolean(prior) &&
              (typeof live?.successConfirmed !== "boolean" || live.successConfirmed !== Boolean(prior.hit));
            if (!stillIncomplete || live?.resolved) {
              return refuse(loc`This attack has already been resolved. Review the current card.`);
            }
            const target = prior.targetUuid ? await fromUuid(prior.targetUuid) : null;
            return settleAttackResolution(message, actor, target, prior);
          }
        });
      }
      // Once an attack is settled, only the GC corrects it: a player re-resolving against a Defense of their own choosing
      // would overrule the GC's call.
      if (!check.attackResolution || game.user?.isGM) {
        const untargetedPrimary = !check.attackResolution && !known && !hidden;
        const untargetedTarget = untargetedPrimary && isGM ? singleAttackTarget(actor) : null;
        const untargetedMeasured =
          untargetedPrimary && isGM ? measureAttackCover(message, check, actor, untargetedTarget) : null;
        const untargetedPick =
          untargetedPrimary && isGM ? getInlineCoverPick(message, check, untargetedTarget?.uuid ?? "") : null;
        const untargetedActive =
          untargetedPick !== null
            ? untargetedPick
            : untargetedMeasured?.coverUnknown
              ? null
              : (untargetedMeasured?.grade ?? 0);
        const resolveState = grade => ({
          emphasis: "primary",
          hint: loc`Spend action dice on the attack before you resolve: after a miss no more can be added.`,
          disabled:
            untargetedTarget && grade === null
              ? loc`Cover could not be measured from the map. Choose a cover grade to resolve.`
              : ""
        });
        controls.push({
          label: check.attackResolution
            ? loc`Correct the result…`
            : known || hidden
              ? loc`Cover, other target or Defense…`
              : loc`Resolve against Defense`,
          ...(!check.attackResolution && (known || hidden) ? { key: "resolveDialog" } : {}),
          ...(check.attackResolution
            ? { hint: loc`Settle this attack again, with other cover, another target or a Defense you enter` }
            : known || hidden
              ? { hint: loc`Resolve this attack with cover, against another target, or against a Defense you enter` }
              : resolveState(untargetedActive)),
          placement: "card",
          // Resolving again is a correction, not the next step: it stays available but quiet.
          ...(check.attackResolution ? { emphasis: "quiet" } : {}),
          ...(untargetedPrimary && isGM
            ? {
                inlineCover: {
                  ariaLabel: loc`Cover`,
                  tooltip: loc`Cover before attacker reductions`,
                  value: untargetedActive === null ? "" : String(untargetedActive),
                  options: inlineCoverOptions(untargetedMeasured?.coverUnknown === true),
                  onChange: rawValue => {
                    const grade = setInlineCoverPick(message, rawValue, {
                      check,
                      targetUuid: untargetedTarget?.uuid ?? ""
                    });
                    return resolveState(grade);
                  }
                }
              }
            : {}),
          // With no target on the card, the first press settles against the one targeted token, if there is one.
          run: () => {
            if (untargetedPrimary && isGM) {
              const liveCheck = message.flags?.spycraft2;
              if (liveCheck?.attackResolution || liveCheck?.resolved) {
                return refuse(loc`This attack has already been resolved. Review the current card.`);
              }
              const drawnTargetUuid = untargetedTarget?.uuid ?? "";
              const liveTarget = singleAttackTarget(actor);
              const liveTargetUuid = liveTarget?.uuid ?? "";
              // Carry the measured actor through settlement, even if the GC changes targets meanwhile.
              const input = readableTarget(liveTarget) ? { targetUuid: liveTargetUuid, defense: "" } : { ask: true };
              const hadPickForOldTarget =
                drawnTargetUuid !== liveTargetUuid && getInlineCoverPick(message, liveCheck, drawnTargetUuid) !== null;
              const livePick = getInlineCoverPick(message, liveCheck, liveTargetUuid);
              if (hadPickForOldTarget) {
                redrawDrawnCard(message);
                return refuse(
                  loc`Target selection changed since this card was drawn. Review the updated card and press Resolve again.`
                );
              }
              if (livePick !== null) {
                return resolveAttack(message, { ...input, cover: livePick });
              }
              if (liveTarget) {
                const fresh = measureAttackCover(message, liveCheck, actor, liveTarget);
                if (fresh.coverUnknown) {
                  if (!untargetedMeasured?.coverUnknown || liveTargetUuid !== drawnTargetUuid) redrawDrawnCard(message);
                  return refuse(loc`Cover could not be measured from the map. Choose a cover grade to resolve.`);
                }
                if (untargetedMeasured?.coverUnknown || fresh.grade !== untargetedMeasured?.grade) {
                  redrawDrawnCard(message);
                  return refuse(
                    loc`Cover changed since this card was drawn. Review the updated card and press Resolve again.`
                  );
                }
              }
              return resolveAttack(message, input);
            }
            return resolveAttack(message, check.attackResolution || known || hidden ? { ask: true } : {});
          }
        });
      }
    }
    const resolution = check.attackResolution,
      weapon = check.weaponUuid ? fromUuidSync(check.weaponUuid) : null;
    if (
      resolution?.hit &&
      check.successConfirmed === true &&
      weapon &&
      !check.attackContext?.pummel &&
      !check.damageGivenUp
    ) {
      const target = resolution.targetUuid ? fromUuidSync(resolution.targetUuid) : null;
      // Once every hit has its damage card, rolling damage is no longer the card's next step;
      // for multi-hit attacks, offer batch application (and reverse-order batch Undo for GC) directly on the card.
      const rolled = damageHitCount(actor, message) ?? damageCardsFor(message);
      const totalHits = Math.max(1, resolution.hits || 1);
      if (rolled >= totalHits) {
        controls.push(...batchDamageControls(message, check, target, user));
        return controls.length ? controls : null;
      }
      // A threat not yet activated or declined is the card's next step; rolling damage first asks, since it gives
      // the critical up.
      const threatOpen = threatStillOpen(check, actor, rolled);
      // A Kick, a trick, Brush or a halved final attack names this step. Its rule reaches the roll through the link
      // to this card, as it does for a roll from the sheet.
      const rule = rollPipeline.hitDamage({ checkKind: "attack", message, check, actor });
      const remaining = totalHits - rolled;
      controls.push({
        label: remaining > 1 ? loc`Roll damage for ${remaining} hits` : rule?.label || loc`Roll damage`,
        ...(remaining > 1
          ? {
              hint: loc`Rolls ${remaining} independent damage hits with per-hit DR and saves; critical applies to the first hit only (p.355).`
            }
          : rule?.hint
            ? { hint: rule.hint }
            : {}),
        placement: "card",
        key: "rollDamage",
        ...(rolled < totalHits && !threatOpen ? { emphasis: "primary" } : {}),
        run: async event => {
          if (threatOpen && !(await confirmGiveUpThreat())) return null;
          await reconcileSettledAttackEntry(message).catch(() => {});
          if (totalHits > 1) {
            return rollDamageBatch(message, actor, weapon, {
              count: remaining,
              event,
              viewerIsGM: user?.isGM === true
            });
          }
          const quick = event ? skipDialog(event) : false;
          const baseOptions = {
            // Vehicles are not character targets of a damage roll; they are picked again when the damage is applied.
            ...(target && ["agent", "npc"].includes(target.type) ? { targetActorUuid: target.uuid } : {}),
            sourceAttack: {
              uuid: message.uuid,
              targetUuid: resolution.targetUuid,
              ranged: check.attackContext?.ranged === true
            }
          };
          if (!quick) return actor.rollDamage(weapon, baseOptions);
          const attackBonusHits = eligibleAttackDamageHits(actor, weapon);
          const sideHits = eligibleSideStanceHits(actor, weapon);
          const evalSneak = evaluateQuickSneakAttack({
            attacker: actor,
            weapon,
            target,
            sourceCheck: check,
            attackBonusHits,
            sideHits,
            viewerIsGM: user?.isGM === true
          });
          if (evalSneak.openDialog || evalSneak.gcReview) {
            return actor.rollDamage(weapon, {
              ...baseOptions,
              quick: false,
              ...(evalSneak.focusField ? { focusField: evalSneak.focusField } : {})
            });
          }
          if (evalSneak.hiddenImmunity && user?.isGM) {
            try {
              await sealGCAdjudicationSecret(
                check.attackContext?.operationId || message.uuid || message.id,
                { kind: "sneak-attack-immunity", targetUuid: target?.uuid ?? "", reason: evalSneak.privateReason },
                { revision: check.attackContext?.revision ?? 1 }
              );
            } catch {
              /* client secret storage is best-effort when headless */
            }
          }
          return actor.rollDamage(weapon, {
            ...baseOptions,
            quick: true,
            includeSneakAttack: evalSneak.include,
            ...(evalSneak.cardLabel ? { sneakAttackSummary: evalSneak.cardLabel } : {}),
            ...(evalSneak.include
              ? {
                  successfulStandardAttack: true,
                  targetCharacter: true,
                  targetFlanked: evalSneak.targetFlanked,
                  targetHelpless: evalSneak.targetHelpless,
                  targetVulnerable: evalSneak.targetVulnerable,
                  targetVitalsConfirmed: true,
                  ...(evalSneak.braced === true ? { braced: true } : {}),
                  damageConversion: evalSneak.damageConversion,
                  damageType: evalSneak.damageType,
                  ...(evalSneak.distanceFeet !== null ? { distanceFeet: evalSneak.distanceFeet } : {}),
                  ...(evalSneak.noQuarterDice ? { noQuarterDice: evalSneak.noQuarterDice } : {})
                }
              : {})
          });
        }
      });
    }
    return controls.length ? controls : null;
  }
});

/**
 * A confirmed threat not yet activated or declined, with no damage rolled for the attack yet: an agent's, or an NPC's
 * the GC can pay for (a special NPC, or a standard one with the treacherous quality, p.452).
 */
function threatStillOpen(check, actor, rolled) {
  if (check.threatConfirmed !== true || check.criticalSuccess || check.criticalDeclined || rolled !== 0) return false;
  if (actor.type === "agent") return true;
  if (actor.type !== "npc" || !globalThis.game?.user?.isGM) return false;
  try {
    const profile = spendProfile(actor);
    return profile.type === "special" || profile.treacherous === true;
  } catch {
    return false;
  }
}

/** Asks before a damage roll gives up an open threat; true goes ahead. */
async function confirmGiveUpThreat() {
  return !!(await systemDialog.confirm({
    window: { title: loc`Roll damage` },
    content: `<p>${loc`This attack threatened a critical hit. Rolling damage now gives the critical up. Roll damage anyway?`}</p>`,
    yes: { label: loc`Roll damage`, default: true },
    no: { label: loc`Back to the card` },
    rejectClose: false
  }));
}

/**
 * The damage-roll options for this weapon's one hit in the character's current fight that still waits for damage,
 * else null: a damage roll from the sheet then answers that hit, as the card's own Roll damage does. Only an unsettled
 * hit from the fight now running counts; with none, or with several to choose between, the roll stands alone.
 */
export function waitingHitDamage(actor, weapon, messages = globalThis.game?.messages ?? []) {
  if (!actor || !weapon) return null;
  const fight = countContextFor(actor);
  if (!fight) return null;
  const list = [...messages];
  const waiting = list.filter(m => {
    const check = m.flags?.spycraft2,
      resolution = check?.attackResolution;
    if (
      check?.checkKind !== "attack" ||
      closedDamageTarget(check) ||
      check.actorUuid !== actor.uuid ||
      check.weaponUuid !== weapon.uuid ||
      check.countContext?.combatUuid !== fight.combatUuid ||
      check.successConfirmed !== true ||
      check.superseded ||
      check.attackContext?.pummel
    )
      return false;
    const rolled = damageHitCount(actor, m) ?? damageCardsFor(m, list);
    // A shot the cover took rolls its original damage for the cover review, as the card's own button does.
    if (check.coverAwaiting)
      return check.coverInterception?.state !== "complete" && rolled < (check.coverAwaiting.basis?.potentialHits ?? 1);
    if (!resolution?.hit || check.resolved) return false;
    return rolled < Math.max(1, resolution.hits || 1);
  });
  if (waiting.length !== 1) return null;
  const message = waiting[0],
    check = message.flags.spycraft2,
    resolution = check.attackResolution ?? {};
  if (check.coverAwaiting) {
    const basis = check.coverAwaiting.basis ?? {};
    const protectedTarget = basis.targetUuid ? fromUuidSync(basis.targetUuid) : null;
    const hidden = isAttackTargetHidden(check);
    return {
      sourceAttack: { uuid: message.uuid, targetUuid: basis.targetUuid, ranged: check.attackContext?.ranged === true },
      targetName: hidden
        ? protectedTarget && canRevealHiddenTargetTo(protectedTarget)
          ? tokenName(protectedTarget)
          : ""
        : (protectedTarget && tokenName(protectedTarget)) || resolution.targetName || "",
      cover: true,
      openThreat: threatStillOpen(check, actor, damageHitCount(actor, message) ?? damageCardsFor(message, list))
    };
  }
  const target = resolution.targetUuid ? fromUuidSync(resolution.targetUuid) : null;
  const hidden = isAttackTargetHidden(check);
  return {
    ...(target && ["agent", "npc"].includes(target.type) ? { targetActorUuid: target.uuid } : {}),
    sourceAttack: {
      uuid: message.uuid,
      targetUuid: resolution.targetUuid,
      ranged: check.attackContext?.ranged === true
    },
    targetName: hidden
      ? target && canRevealHiddenTargetTo(target)
        ? tokenName(target)
        : ""
      : resolution.targetName || (target && tokenName(target)) || "",
    openThreat: threatStillOpen(check, actor, damageHitCount(actor, message) ?? damageCardsFor(message, list))
  };
}

/**
 * For a sheet damage roll with no hit to answer: the newest attack this weapon made in the current fight when it is
 * still waiting for Resolve, with its target's name and whether its die threatens. Else null.
 */
export function unresolvedAttackFor(actor, weapon, messages = globalThis.game?.messages ?? []) {
  if (!actor || !weapon) return null;
  const fight = countContextFor(actor);
  if (!fight) return null;
  const list = [...messages];
  for (let index = list.length - 1; index >= 0; index--) {
    const check = list[index].flags?.spycraft2;
    if (
      check?.checkKind !== "attack" ||
      check.actorUuid !== actor.uuid ||
      check.weaponUuid !== weapon.uuid ||
      check.countContext?.combatUuid !== fight.combatUuid ||
      check.superseded
    )
      continue;
    if (typeof check.successConfirmed === "boolean" || check.resolved) return null;
    let threat;
    try {
      threat = actor.type === "agent" && !!checkCandidates(check)?.threat;
    } catch {
      threat = false;
    }
    return { targetName: attackTargetName(check, { forViewer: true }), threat };
  }
  return null;
}

/** Asks before a sheet damage roll goes ahead of an attack still waiting for Resolve; true goes ahead. */
export async function confirmDamageBeforeResolve({ targetName = "", threat = false } = {}) {
  const who = targetName ? loc`The attack on ${targetName} is not resolved yet.` : loc`The attack is not resolved yet.`;
  // A standalone roll changes nothing on the attack: it still waits for Resolve, and a threat on it stays open.
  const more = threat
    ? loc`Damage rolled now stands alone: the attack still needs Resolve, and its threat stays open there.`
    : loc`Damage rolled now stands alone: the attack still needs Resolve.`;
  return !!(await systemDialog.confirm({
    window: { title: loc`Roll damage` },
    content: `<p>${esc(who)} ${esc(more)} ${esc(loc`Roll standalone damage anyway?`)}</p>`,
    yes: { label: loc`Roll standalone damage` },
    no: { label: loc`Back to the sheet`, default: true },
    rejectClose: false
  }));
}

export { confirmGiveUpThreat };

/**
 * Roll weapon damage for an agent from either the sheet's Damage button or a hotbar damage macro:
 * links a pending hit (including cover and converted damage options), asks before giving up an open
 * threat or rolling ahead of an unresolved attack, and announces which hit is answered.
 */
export async function rollAgentWeaponDamage(actor, item, event = null) {
  if (!actor || !item) return null;
  let hit,
    unresolved = null;
  try {
    hit = waitingHitDamage(actor, item);
    if (!hit) unresolved = unresolvedAttackFor(actor, item);
  } catch {
    hit = null;
  }
  if (hit?.openThreat && !(await confirmGiveUpThreat())) return null;
  if (unresolved && !(await confirmDamageBeforeResolve(unresolved))) return null;
  if (hit?.targetName)
    ui.notifications.info(
      hit.cover
        ? loc`Damage for the shot the cover took, protecting ${hit.targetName}. The GC reviews the cover next.`
        : loc`Damage for the hit on ${hit.targetName}.`
    );
  const { targetName: _named, openThreat: _threat, cover: _cover, ...link } = hit ?? {};
  return actor.rollDamage(item, { ...(skipDialog(event) ? { quick: true } : {}), ...link });
}

/** How many damage cards answer an attack card. */
export function damageCardsFor(message, messages = globalThis.game?.messages ?? []) {
  let count = 0;
  for (const m of messages)
    if (m.flags?.spycraft2?.checkKind === "damage" && m.flags.spycraft2.sourceAttack?.uuid === message?.uuid) count++;
  return count;
}

export async function reviewDamageHitDialog(actor, message) {
  const ledger = actor.flags?.spycraft2?.attackDamageHits?.[message.id];
  if (!ledger) {
    const input = await systemDialog.input({
      window: { title: loc`Review older attack damage` },
      position: { width: 560 },
      rejectClose: false,
      content: `<p>${loc`Count every hit whose damage was rolled, deleted cards and interrupted results included. Those hits stay used; their damage cards stand, so don't reroll them.`}</p><label>${loc`Hits already rolled`} <input name="legacyUsed" type="number" min="0" max="${message.flags.spycraft2.attackResolution.hits}" step="1" required /></label>`,
      ok: { label: loc`Record reviewed history` }
    });
    if (input) return reviewDamageHits(actor, message, { legacyUsed: Number(input.legacyUsed) });
    return null;
  }
  const rows = ledger.slots.filter(r => r.state !== "cancelled");
  if (!rows.length) return null;
  const input = await systemDialog.input({
    window: { title: loc`Review attack damage hits` },
    position: { width: 560 },
    rejectClose: false,
    content: fieldsMarkup([
      {
        note: loc`Restore a saved result without new dice. A hit with unknown dice can only be consumed after reviewing its effects.`
      },
      {
        select: "claimId",
        label: loc`Hit`,
        optionsHtml: raw(
          rows.map(r => `<option value="${esc(r.claimId)}">${loc`Hit ${r.index}: ${r.state}`}</option>`).join("")
        )
      },
      raw(
        `<label>${loc`Decision`} <select name="decision"><option value="restore">${loc`Restore saved result`}</option><option value="consume">${loc`Keep hit consumed; no new dice`}</option></select></label>`
      )
    ]),
    ok: { label: loc`Record decision` }
  });
  if (input)
    return reviewDamageHits(actor, message, {
      [input.decision === "consume" ? "consumeClaimId" : "restoreClaimId"]: input.claimId
    });
  return null;
}

/* -------------------------------------------- */
/*  Damage onto a target                         */
/* -------------------------------------------- */

const isSpecial = target => target.type === "agent" || (target.type === "npc" && npcIsSpecial(target));
/** Damage types with rules of their own that an agent's hazards track; fire is kept with the other hazards. */
const TYPED = [...Object.keys(DAMAGE_TYPES), "fire", "flashBang"];
const typeLabel = type =>
  type === "flashBang" ? loc`Flash and bang` : type === "fire" ? loc`Fire` : (DAMAGE_TYPE_LABELS[type] ?? type);

/** Take a lethal hit off a special character's vitality and wounds and set the conditions that follow. */
export async function lethalOnSpecial(target, hit, source) {
  const plan = await queueResources([target], async () => {
    const system = target.system;
    const plan = lethalHitPlan(
      {
        vitality: system.vitality?.value,
        wounds: system.wounds?.value,
        woundsMax: system.wounds?.max,
        deathThreshold: system.deathThreshold
      },
      hit,
      currentInjuryEffects()
    );
    const update = {};
    if (plan.net) Object.assign(update, { "system.vitality.value": plan.vitality, "system.wounds.value": plan.wounds });
    if (hit.applicationReceipt) {
      const receipt = hit.applicationReceipt;
      const row = damageApplications(target)[receipt.key];
      if (row?.attempt !== receipt.attempt || row.state !== "applying" || row.lethalPlan)
        throw new Refusal(loc`This lethal hit already has effects or needs GC review.`);
      update[`flags.spycraft2.damageApplications.${receipt.key}.lethalPlan`] = plan;
    }
    if (Object.keys(update).length) await target.update(update);
    return plan;
  });
  const lines = lethalHitLines(esc(target.name), plan);
  if (plan.fatigued) lines.push(await condition(target, "fatigued", loc`Fatigued`));
  if (plan.stateChanged) lines.push(...(await woundConditions(target, plan.state)));
  if (plan.woundLoss > 0)
    lines.push(await recordAutomaticFluidEvent(target, hit.critical === true ? "criticalWoundLoss" : "woundLoss"));
  if (plan.bruise) {
    const bruising = await nonLethalDamage(target, "subdual", plan.bruise, {
      source: loc`Bruising: ${source}`,
      attackKind: "other"
    });
    lines.push(...bruising.lines);
    // What the bruise actually marked once a resistance had its say.
    plan.bruiseTaken = Number.isFinite(bruising.net) ? bruising.net : plan.bruise;
  }
  const pendingSave = plan.massive
    ? {
        kind: "massiveDamage",
        saveKey: "fort",
        dc: plan.massive.dc,
        label: loc`Massive damage`,
        damage: plan.net,
        toMinusNine: plan.massive.toMinusNine,
        ...(plan.massive.thresholds ? { thresholds: plan.massive.thresholds } : {}),
        source
      }
    : null;
  return { plan, lines, pendingSave };
}

/**
 * What a player set by hand when settling an attack against a character that is not theirs: a typed Defense, or a
 * cover grade other than the map's. The card then says so, since the GC did not make that call.
 */
function byHandNote({ attacker, target, message, typedDefense, defenseValue, cover, edited, mapValue }) {
  if (!target) return {};
  let seen = mapValue === "" ? null : Number(mapValue);
  if (mapValue === undefined)
    try {
      seen = coverBetween(attacker, target, { tokenId: message.speaker?.token });
    } catch {
      seen = null;
    }
  const coverSet =
    edited !== undefined
      ? edited === "1" && (seen === null || Number(cover) !== seen)
      : cover !== undefined && cover !== "" && Number(cover) !== Math.min(4, seen ?? 0);
  if (!typedDefense && !coverSet) return {};
  return {
    byHand: {
      defense: typedDefense,
      cover: coverSet,
      userName: game.user?.name ?? loc`GC`,
      ...(typedDefense ? { defenseValue } : {}),
      ...(coverSet
        ? {
            coverLabel: COVER_GRADES[Number(cover)],
            mapCoverLabel: Number.isSafeInteger(seen) ? COVER_GRADES[Math.min(4, seen)] : loc`Not measured`,
            ...(Number.isSafeInteger(seen) ? { mapCoverGrade: Math.min(4, seen) } : {})
          }
        : {})
    }
  };
}

/* -------------------------------------------- */
/*  Saves a report calls for                     */
/* -------------------------------------------- */

/** Roll the save a report asks for, through the character's usual save roll. */
export async function rollReportedSave(message) {
  const check = message.flags?.spycraft2,
    save = check?.pendingSave,
    actor = check?.actorUuid ? fromUuidSync(check.actorUuid) : null;
  if (!save || save.rolled || !actor?.isOwner) return null;
  const { saveKey, ...hazardSave } = save;
  const targetHidden = check?.targetNameHidden === true || isTargetGCHidden(actor);
  const card = await actor.rollSave(saveKey, {
    askContext: true,
    hazardSave,
    ...(targetHidden ? { rollMode: "gmroll", hideSpeakerName: true } : {})
  });
  // A cancelled dialog or a refused roll leaves the button in place.
  if (card?.flags) await markCard(message, "pendingSave.rolled");
  return card ?? null;
}

rollPipeline.register({
  id: "reportedSaveControl",
  kinds: ["note"],
  order: 9774,
  chatControls({ message, check }) {
    const save = check.pendingSave;
    if (!save || save.rolled) return null;
    return [
      {
        label:
          save.saveKey === "will"
            ? loc`Roll the Will save (DC ${save.dc})`
            : loc`Roll the Fortitude save (DC ${save.dc})`,
        // The card's one next step, so the card shortcut finds it.
        emphasis: "primary",
        run: () => rollReportedSave(message)
      }
    ];
  }
});

/** A hit of 25 or more (p.331): a failed save means a critical injury, and –9 wounds for a hit of 50 or more. */
hazardSaveResolvers.set("massiveDamage", async (actor, message, save, succeeded) => {
  if (succeeded)
    return post(actor, [loc`${esc(characterName(actor))} makes the save against massive damage: no critical injury.`]);
  const lines = [loc`${esc(characterName(actor))} fails the save against massive damage.`],
    rolls = [];
  const reference = `massive-${message?.id ?? foundry.utils.randomID(8)}`,
    source = loc`Massive damage: ${save.damage} in one hit`;
  if (actor.type === "agent") {
    await rollCriticalInjury(actor, { id: reference, damage: save.damage, source });
    lines.push(loc`The critical injury is rolled on its own card.`);
  } else {
    const plan = criticalInjuryRollPlan(actor.system, { id: reference, damage: save.damage, source }),
      roll = await new Roll(plan.formula).evaluate(),
      result = criticalInjuryResult(plan, roll.total - plan.damage);
    rolls.push(roll);
    lines.push(
      result.listed
        ? loc`Critical injury (${result.total}): ${esc(result.name)}. Surgery DC ${surgeryDCNow(result)}.`
        : loc`Critical injury (${result.total}): ${esc(result.name)}.`
    );
  }
  if (save.toMinusNine) {
    const wounds = Math.min(-9, Math.trunc(Number(actor.system.wounds?.value) || 0));
    await actor.update({ "system.wounds.value": wounds });
    lines.push(
      loc`A hit of ${save.thresholds?.massiveDamage ?? 50} or more: wounds drop to ${wounds}.`,
      ...(await woundConditions(actor, woundState(wounds, actor.system.deathThreshold)))
    );
  }
  return post(actor, lines, { rolls });
});

/** A stress or subdual threshold on a character without a ledger (pp.339–340). */
hazardSaveResolvers.set("thresholdSave", async (actor, message, save, succeeded, check) => {
  if (succeeded) return post(actor, [loc`${esc(characterName(actor))} makes the save: no further effect.`]);
  if (save.damageKind === "stress") {
    const legacyGrade = { "Shaken I": 1, "Shaken II": 2, "Shaken III": 3, "Shaken IV": 4 }[save.failureOutcome];
    const grade = save.stressGrade ?? legacyGrade;
    if (Number.isSafeInteger(grade) && grade >= 1 && grade <= 4) {
      if (
        actor.type === "npc" &&
        actor.system.npcProfile?.enabled &&
        actor.system.npcProfile.qualities?.some(q => q.id === "construct")
      )
        return post(actor, [loc`Construct: Shaken does not apply.`]);
      const reference = save.eventId ?? message?.id;
      if (typeof reference !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(reference))
        throw new Refusal(
          loc`This stress save needs a stable event reference before applying Shaken. Ask the GC to review its source.`
        );
      const application = await applyShaken(actor, {
        id: `stress-${reference}`,
        grade,
        source: loc`Failed stress damage save`
      });
      if (!application)
        throw new Error(loc`Shaken was not logged. Review ownership and the stress event before retrying.`);
      return post(actor, [loc`${esc(characterName(actor))} fails the stress save: Shaken grade ${grade} logged.`]);
    }
    if (actor.type === "npc" && (save.stressTier === 5 || save.failureOutcome === "Drained")) {
      await applyNpcStressDrained(actor, message, save);
      return post(actor, [
        loc`${esc(characterName(actor))} fails the stress save: the reviewed Drained loss is logged.`
      ]);
    }
    return post(actor, [
      save.failureOutcome
        ? loc`${esc(characterName(actor))} fails the save: ${esc(save.failureOutcome)}. The GC resolves this effect.`
        : loc`${esc(characterName(actor))} fails the save from a critical hit below every threshold: the GC decides the effect.`
    ]);
  }
  const time = knockoutDuration(save.knockoutBase, save.dc, Number(check?.effectiveTotal));
  const unconscious = await condition(actor, "unconscious", loc`Unconscious`, conditionDuration(time));
  if (save.typedDamageType === "electrical") await applyElectricalOutcome(actor, message, { undo: false });
  return post(actor, [
    time
      ? loc`${esc(characterName(actor))} fails the save and is unconscious for ${time.count} ${countNoun(time.count, time.unit, time.unit + "s")}. The game clock ends it.`
      : loc`${esc(characterName(actor))} fails the save and is unconscious; the GC sets how long.`,
    unconscious
  ]);
});

/* -------------------------------------------- */
/*  Applying a damage roll                       */
/* -------------------------------------------- */

const damageFacts = message => {
  const check = message.flags?.spycraft2 ?? {};
  const weapon = check.weaponUuid ? fromUuidSync(check.weaponUuid) : null,
    attack = check.sourceAttack?.uuid ? fromUuidSync(check.sourceAttack.uuid)?.flags?.spycraft2 : null,
    profile = check.fallingDamage
      ? {
          kind: check.fallingDamage.kind,
          type: "",
          armorPiercing: check.fallingDamage.armorPiercing,
          campaignStressAdjusted: check.fallingDamage.campaignStressAdjusted === true,
          blast: false
        }
      : convertedDamageProfile(
          check.damageProfile ??
            damageProfile(weapon?.system?.damage, check.weaponQualities ?? weapon?.system?.qualities),
          // A card rolled before the converted kind was kept on it reads the attack's record while that card
          // exists. A profile already converted is left as it is. Pummel damage is never lethal (p.358).
          check.pummelDamage ? null : attack?.attackContext?.damageConversion
        );
  return {
    check,
    weapon,
    attack,
    rolled: Number.isFinite(check.effectiveTotal) ? check.effectiveTotal : message.rolls?.[0]?.total,
    profile,
    attackKind: attackKindOf({
      proficiency: weapon?.system?.proficiency ?? check.weaponProficiency,
      ranged: check.sourceAttack?.ranged === true,
      unarmed: check.unarmed === true,
      blast: profile.blast === true
    }),
    applied: appliedDamageEntries(check)
  };
};
const hitProficiency = ({ check, attack, weapon }) =>
  check.weaponProficiency ?? attack?.weaponProficiency ?? weapon?.system?.proficiency ?? "";

/**
 * The hit an application makes of its fields: the damage type's own kind and armor-piercing are added, and a damage
 * card settled from an attack keeps that attack's critical hit. The GC's Allow card reads the same figures.
 */
function settledHit(message, input, target) {
  const { check, attack, profile, attackKind: kindOfAttack } = damageFacts(message),
    crit = criticalDamageDefaults(check.sourceAttack?.criticalSource ?? attack, message.id, {
      hitIndex: check.sourceAttack?.hitIndex,
      targetUuid: target.uuid
    }),
    claimed = !!check.sourceAttack?.claimId || !!attack?.attackContext?.strafeChain,
    damage = Number(input.damage),
    type = TYPED.includes(input.type ?? profile.type) ? (input.type ?? profile.type) : "",
    critical = check.grappleDamage ? false : claimed ? crit.critical : input.critical === true;
  return {
    damage,
    type,
    kind: DAMAGE_TYPES[type]?.damage === "subdual" ? "subdual" : (input.kind ?? profile.kind ?? "lethal"),
    attackKind: Object.hasOwn(SUBDUAL_ATTACK_KINDS, input.attackKind) ? input.attackKind : kindOfAttack,
    armorPiercing: Math.max(
      0,
      Math.trunc(Number(input.armorPiercing) || 0),
      DAMAGE_TYPES[type]?.minimumArmorPiercing ?? 0,
      DAMAGE_TYPES[type]?.armorPiercing === "damage" ? damage : 0
    ),
    armorPiercingAll:
      input.armorPiercingAll === true ||
      (["agent", "npc"].includes(target.type) && DAMAGE_TYPES[type]?.armorPiercing === "all"),
    critical,
    criticalDice: critical
      ? claimed
        ? crit.criticalDice
        : Math.max(1, Math.trunc(Number(input.criticalDice) || 0))
      : 0
  };
}

/** The target's damage reduction against this hit, before armor-piercing. */
function hitReduction(attack, target, attackKind, weaponProficiency) {
  // A Called Shot's hit ignores the damage reduction of the target's armor and gear (p.355), on its own target.
  // The settled target counts: one corrected at Resolve is the one the shot was called against.
  const calledAt = attack?.attackResolution?.targetUuid || attack?.attackContext?.targetActorUuid || "",
    calledShot = !!attack?.attackContext?.calledShot && (!calledAt || calledAt === target.uuid),
    armorDR = drForAttack(target.system, attackKind, weaponProficiency);
  let baseDR = armorDR;
  if (calledShot)
    try {
      baseDR = Math.min(baseDR, drWithoutWornArmor(target.system, attackKind, weaponProficiency));
    } catch {
      // A target whose other protection cannot be told apart keeps its full reduction; the GC reviews it.
    }
  return { armorDR, baseDR, calledShot };
}

/** Juggernaut: how much of a lethal hit is taken as subdual. Only what gets past damage reduction can be converted. */
const juggernautConverted = (target, input, { damage, dr, armorPiercing, armorPiercingAll }) =>
  Math.min(
    Math.max(0, Math.trunc(Number(input.juggernaut) || 0)),
    juggernautConversion(
      target.system,
      armorPiercingAll ? damage : Math.max(0, damage - Math.max(0, (dr ?? 0) - armorPiercing))
    )
  );

const option = (value, label, chosen) =>
  `<option value="${value}"${value === chosen ? " selected" : ""}>${esc(label)}</option>`;
/** The fields every way of applying damage shares: kind, special type, DR column and armor-piercing. */
const sharedFields = (profile, attackKind) =>
  fieldsMarkup([
    raw(
      `<label>${loc`Kind`} <select name="kind">${option("lethal", loc`Lethal`, profile.kind)}${option("subdual", loc`Subdual`, profile.kind)}${option("stress", loc`Stress`, profile.kind)}</select></label>`
    ),
    raw(
      `<label>${loc`Special damage type`} <select name="type">${option("", loc`None`, profile.type)}${TYPED.map(type =>
        option(type, typeLabel(type), profile.type)
      ).join("")}</select></label>`
    ),
    {
      select: "attackKind",
      label: loc`Damage reduction against`,
      optionsHtml: raw(
        Object.entries(SUBDUAL_ATTACK_KINDS)
          .map(([id, label]) => option(id, label, attackKind))
          .join("")
      )
    },
    raw(
      `<label>${loc`Armor-piercing`} <input type="number" name="armorPiercing" min="0" step="1" value="${profile.armorPiercing}" /></label>`
    ),
    { check: "armorPiercingAll", label: loc`Armor-piercing (all): ignore damage reduction` },
    raw(`<p class="hint">`),
    raw(
      loc`Cold, heat and electrical are subdual. Damage-type armor piercing applies automatically; acid and laser cannot be converted.`
    ),
    raw(`</p>`)
  ]);

/** Damage reduction for a standard character: as listed against lethal, doubled against subdual, none against stress. */
export function standardReduction(kind, hit) {
  if (kind === "lethal") return reducedDamage(hit);
  if (kind === "subdual")
    return reducedDamage({
      damage: hit.damage,
      dr: hit.armorPiercingAll ? 0 : 2 * Math.max(0, hit.dr - hit.armorPiercing),
      armorPiercing: 0
    });
  // Stress ignores DR; Tense and Mellow scale it (pp.407–408).
  return reducedDamage({ damage: campaignStress(hit.damage).amount });
}

/**
 * Apply rolled damage to one target.
 * @param {ChatMessage} message  the damage card
 * @param {object} [options]     the dialog's fields, to skip it: { targetUuid, damage, kind, type, attackKind,
 *                               armorPiercing, armorPiercingAll, critical, criticalDice, blast, reviewType }
 */
export async function applyDamage(message, options = {}) {
  const { check, weapon, attack, rolled, profile, attackKind: kindOfAttack, applied } = damageFacts(message);
  if (!message.flags?.spycraft2 || !Number.isFinite(rolled)) return null;
  if (usesStagedBlast(message, check)) return null;
  if (attack?.coverAwaiting && attack.coverInterception?.state !== "complete")
    return refuse(loc`Finish the original cover-save review before applying this damage to the protected target.`);
  let input = options;
  const coverDefault =
    attack?.coverAwaiting && attack.coverInterception?.state === "complete"
      ? (coveredAttackOutcome(attack.coverInterception.record, {
          defense: attack.attackResolution.defense
        }).damage.find(r => r.damageUuid === message.uuid)?.amount ?? 0)
      : Math.max(0, Math.trunc(rolled));
  const coverProtected =
    attack?.coverAwaiting && attack.coverInterception?.state === "complete"
      ? (attack.coverInterception.record?.basis?.targetUuid ?? "")
      : "";
  let crit = criticalDamageDefaults(check.sourceAttack?.criticalSource ?? attack, message.id, {
    hitIndex: check.sourceAttack?.hitIndex,
    targetUuid: input.targetUuid ?? check.sourceAttack?.targetUuid
  });
  if (input.targetUuid === undefined) {
    const cardNamed = [
      check.sourceAttack?.targetUuid,
      check.grappleDamage?.targetUuid,
      check.sneakAttackTarget?.actorUuid,
      check.attackDamageBenefit?.targetUuid
    ];
    // In a fight, characters with no token on the scene are listed only when nobody there can be chosen.
    const choices = targetChoices({ offScene: game.combat?.started ? "fallback" : "always", include: cardNamed }),
      // The one who rolled the damage is listed last and never chosen for them: one click must not hurt your own agent.
      roller = check.actorUuid ?? "",
      ordered = [...choices.actors.filter(a => a.uuid !== roller), ...choices.actors.filter(a => a.uuid === roller)],
      gcHere = gcAvailable(),
      named =
        check.sourceAttack?.targetUuid ||
        check.grappleDamage?.targetUuid ||
        check.sneakAttackTarget?.actorUuid ||
        check.attackDamageBenefit?.targetUuid ||
        choices.selected,
      // A target only the GC can damage is not preselected while no GC is connected: Apply would only be refused.
      reachable = uuid => gcHere || game.user?.isGM || ordered.find(a => a.uuid === uuid)?.isOwner === true,
      // A target this card already damaged is not chosen again for "Apply to another target".
      done = new Set(applied.map(entry => entry?.targetUuid)),
      // After a cover review only the protected target and the character recorded as cover can take this card's
      // damage: the others are listed but switched off, rather than refused once the dialog has closed.
      coverRefusal = uuid => {
        if (!attack?.coverAwaiting) return "";
        try {
          coverDamageDelivery(attack, message.uuid, rolled, uuid);
          return "";
        } catch (error) {
          return error.message || loc`Not a target of this cover review`;
        }
      },
      coverAllowed = uuid => !coverRefusal(uuid),
      // The character recorded as cover is the likelier next target once the protected one has had its share.
      coverContact = attack?.coverAwaiting?.criticalActorUuid ?? "",
      preferred =
        coverProtected && (done.has(coverProtected) || coverDefault === 0) && coverContact && !done.has(coverContact)
          ? coverContact
          : named,
      selected =
        preferred && preferred !== roller && reachable(preferred) && !done.has(preferred) && coverAllowed(preferred)
          ? preferred
          : "";
    // The miss warning follows the chosen target, so it is worked out for each one offered.
    const missNotes = {};
    for (const actor of ordered)
      try {
        const note = missConcern(message, actor.uuid);
        if (note) missNotes[actor.uuid] = note;
      } catch {
        // No warning for a target whose history cannot be read.
      }
    const missNote = missNotes[selected || check.attackContext?.targetActorUuid || ""] ?? null;
    // The amount the dialog opens on: what got through for the target the cover protected, the rolled damage for
    // anyone else (such as whoever took the shot as cover). The title says the same from the first frame.
    const rolledWhole = Math.max(0, Math.trunc(rolled)),
      startAmount = coverProtected && selected && selected !== coverProtected ? rolledWhole : coverDefault;
    input = await systemDialog.input({
      window: {
        title:
          startAmount !== rolledWhole
            ? loc`Apply ${startAmount} damage (${rolledWhole} before cover)`
            : loc`Apply ${startAmount} damage`
      },
      position: { width: 560 },
      rejectClose: false,
      render: (event, dialog) => {
        enhanceDamageDialog(event, dialog);
        const root = dialog?.element,
          select = root?.querySelector?.('select[name="targetUuid"]'),
          damage = root?.querySelector?.('input[name="damage"]'),
          title = dialog?.window?.title ?? root?.querySelector?.(".window-title");
        // The title names the amount the field now holds, so it never disagrees with it; the before-cover figure
        // shows only beside the protected target's reduced amount.
        const retitle = () => {
          if (!title) return;
          const raw = damage?.value ?? "",
            value = Number(raw);
          // A blank, fractional or negative entry names no amount until it is a whole number.
          if (raw === "" || !Number.isSafeInteger(value) || value < 0) {
            title.textContent = loc`Apply damage`;
            return;
          }
          const before = Math.max(0, Math.trunc(rolled));
          title.textContent =
            coverProtected && select?.value === coverProtected && value !== before
              ? loc`Apply ${value} damage (${before} before cover)`
              : loc`Apply ${value} damage`;
        };
        if (damage) damage.addEventListener("input", retitle);
        select?.addEventListener?.("change", () => queueMicrotask(retitle));
        retitle();
        // A player's damage to someone else's character goes to the GC: the button says so.
        const okButton = root?.querySelector?.('.form-footer button[data-action="ok"]'),
          sends = new Set(
            game.user?.isGM ? [] : ordered.filter(actor => !actor.isOwner && gcHere).map(actor => actor.uuid)
          );
        const relabel = () => {
          if (!okButton) return;
          const label = okButton.querySelector?.("span") ?? okButton;
          label.textContent = sends.has(select?.value) ? loc`Send to the GC` : loc`Apply`;
        };
        select?.addEventListener?.("change", relabel);
        relabel();
        // The cover limits only the target it protected: another target chosen here (whoever took the shot as
        // cover) starts from the rolled damage, and the protected one from what got through.
        if (!coverProtected) return;
        if (!select || !damage) return;
        let edited = false;
        damage.addEventListener("input", () => (edited = true));
        const follow = () => {
          if (edited) return;
          damage.value = String(select.value === coverProtected ? coverDefault : Math.max(0, Math.trunc(rolled)));
          damage.dispatchEvent(new Event("input"));
          edited = false;
        };
        select.addEventListener("change", follow);
        follow();
      },
      // Apply with no target keeps the dialog open and says so, rather than closing on a notice.
      // Said in the dialog, never by the browser's own bubble.
      // Each reason names the field it is about, which the dialog marks.
      validate: values =>
        !values.targetUuid
          ? { reason: loc`Choose a target.`, field: "targetUuid" }
          : !Number.isSafeInteger(Number(values.damage)) || Number(values.damage) < 0 || values.damage === ""
            ? { reason: loc`Enter the damage as a whole number of 0 or more.`, field: "damage" }
            : coverProtected && values.targetUuid === coverProtected && Number(values.damage) > coverDefault
              ? {
                  reason: loc`The cover review leaves at most ${coverDefault} damage for this target.`,
                  field: "damage"
                }
              : "",
      ok: { label: loc`Apply` },
      content: optionsMarkup({
        fields: [
          applied.length && {
            note: loc`Already applied to: ${applied.map(appliedLabel).join(", ")}.`,
            className: "inventory-warning"
          },
          raw(
            `<p class="inventory-warning" data-miss-notes="${esc(JSON.stringify(missNotes))}"${missNote ? "" : " hidden"}>${esc(missNote ?? "")}</p>`
          ),
          {
            select: "targetUuid",
            label: loc`Target`,
            optionsHtml: raw(
              `<option value=""${selected ? "" : " selected"}>${loc`Choose a target`}</option>` +
                targetOptions(
                  ordered,
                  selected,
                  actor =>
                    attack?.coverAwaiting && !coverAllowed(actor.uuid)
                      ? loc`${targetLabel(actor)} (not part of this cover review)`
                      : actor.isOwner || game.user?.isGM
                        ? targetLabel(actor)
                        : gcHere
                          ? loc`${targetLabel(actor)} (sent to the GC)`
                          : loc`${targetLabel(actor)} (needs the GC online)`,
                  actor =>
                    (!actor.isOwner && !gcHere && !game.user?.isGM) ||
                    (!!attack?.coverAwaiting && !coverAllowed(actor.uuid))
                )
            )
          },
          !(gcHere || game.user?.isGM) && {
            note: loc`No GC is online, so damage can only go to characters you own.`,
            className: "hint"
          },
          { number: "damage", label: loc`Damage`, min: 0, step: 1, value: startAmount },
          raw(sharedFields(profile, kindOfAttack)),
          raw(criticalHint(crit)),
          {
            check: "critical",
            checked: Boolean(crit.critical),
            label: loc`An activated critical hit (a special character with vitality left takes it on wounds)`
          },
          {
            number: "criticalDice",
            label: loc`Size of the critical hit in action dice, before any discount (a standard NPC fails that many more Damage saves)`,
            min: 0,
            step: 1,
            value: crit.criticalDice
          },
          { check: "blast", checked: Boolean(profile.blast), label: loc`The damage has a blast increment` },
          choices.actors.some(actor => juggernautConversion(actor.system, 2) > 0) && {
            number: "juggernaut",
            label: loc`Lethal damage taken as subdual instead (Juggernaut, Brawler 10th: up to half of what gets past damage reduction)`,
            min: 0,
            step: 1,
            value: 0
          },
          {
            note:
              game.user?.isGM || !gcHere
                ? loc`Enter the damage before damage reduction; the target's is read from its sheet. Special damage types use their hazard rules for agents and special NPCs.`
                : loc`Damage to your own character applies here; anyone else's goes to the GC. Enter it before DR (read from the target). Special types follow their hazard rules.`,
            className: "hint"
          },
          attack?.coverAwaiting && {
            note: loc`The protected target is limited to the reviewed damage remaining after cover. A cover critical applies only to its first contact.`,
            className: "hint"
          }
        ]
      })
    });
    if (!input) return null;
    input = { ...input, reviewType: true };
  }
  const target = input.targetUuid ? await fromUuid(input.targetUuid) : null;
  if (target && actorDamageFinished(target))
    return refuse(
      loc`${targetLabel(target)} is already dead or destroyed. No further damage is applied; any paid critical stays in its history for GC review.`
    );
  if (!target && !game.user?.isGM && input.targetUuid === recordedDamageTargetUuid(check) && gcAvailable()) {
    const { reviewType: _review, ...fields } = input;
    return askGC("applyDamage", { messageId: message.id, input: { ...fields, hideTargetName: true } });
  }
  if (!target || !TARGET_TYPES.includes(target.type)) return refuse(loc`Choose a target.`);
  try {
    const grapple = await validateGrappleDamageDelivery(message, target.uuid);
    if (
      grapple &&
      (Number(input.damage) > Math.max(0, rolled) ||
        (input.kind ?? profile.kind) !== grapple.profile.kind ||
        (input.type ?? profile.type ?? "") !== (grapple.profile.type ?? "") ||
        input.critical === true)
    )
      return refuse(
        loc`Use this benefit's original damage and confirmed type. Extra grapple benefits do not turn their damage into critical hits.`
      );
  } catch (error) {
    return refuseOrThrow(error);
  }
  if (attack?.attackContext?.strafeChain) {
    const source = check.sourceAttack;
    const hit = attack.strafeResult?.hits?.find(h => h.hitIndex === source.hitIndex);
    if (
      !hit ||
      hit.targetUuid !== target.uuid ||
      hit.targetTokenUuid !== source.targetTokenUuid ||
      hit.squareIndex !== source.squareIndex
    )
      return refuse(loc`Apply Strafe damage to the original target for this square.`);
  }
  try {
    const delivery = coverDamageDelivery(attack, message.uuid, rolled, target.uuid);
    if (delivery && Number(input.damage) > delivery.amount)
      return refuse(loc`Only ${delivery.amount} original damage reaches this target after the cover review.`);
  } catch (error) {
    return refuseOrThrow(error);
  }
  crit = criticalDamageDefaults(check.sourceAttack?.criticalSource ?? attack, message.id, {
    hitIndex: check.sourceAttack?.hitIndex,
    targetUuid: target.uuid
  });
  if (!target.isOwner) {
    // Someone else's character: the GC's client applies it.
    const { reviewType: _review, ...fields } = input;
    try {
      // With no GC online the request cannot go anywhere: only the refusal is shown, not a "sent" notice beside it.
      if (gcAvailable())
        // A target this player cannot see is not named, even here.
        ui.notifications.info(
          canSee(target)
            ? loc`Sent to the GC: damage to ${tokenName(target)}.`
            : loc`Sent to the GC: damage to the attack's target.`
        );
      return await askGC("applyDamage", { messageId: message.id, input: fields });
    } catch (error) {
      return refuseOrThrow(error);
    }
  }
  const { damage, type, kind, attackKind, armorPiercing, armorPiercingAll, critical, criticalDice } = settledHit(
    message,
    input,
    target
  );
  if (!Number.isSafeInteger(damage) || damage < 0) return refuse(loc`Enter the damage as a whole number, 0 or more.`);
  if (!["lethal", "subdual", "stress"].includes(kind)) return refuse(loc`Choose lethal, subdual or stress damage.`);
  if (type === "fire" && kind !== "lethal") return refuse(loc`Fire damage must remain lethal.`);
  if (DAMAGE_TYPES[type]?.convertible === false && kind !== "lethal")
    return refuse(loc`Acid and laser damage cannot be converted to subdual or stress damage.`);
  const source = loc`${weapon?.name ?? loc`Damage`} (${message.id ?? "roll"})`;
  const weaponProficiency = hitProficiency({ check, attack, weapon });
  const specialistDR = specialistDefense(target.system, weaponProficiency).damageReduction;
  const { armorDR, baseDR, calledShot } = hitReduction(attack, target, attackKind, weaponProficiency);
  if (calledShot) {
    const problem = calledShotArmorConflict(attack, target.uuid, target.system);
    if (problem) return refuse(problem);
  }
  const hit = {
    campaignStressAdjusted: kind === "stress" && profile.campaignStressAdjusted === true,
    damage,
    dr: baseDR,
    armorPiercing,
    armorPiercingAll,
    critical
  };
  // DR cancels accompanying effects when it stops a hit, including a critical (p.332). The GC may override that
  // default for the bruise; ask before writing anything and retain the original paid activation either way.
  let bruiseCritical = null;
  if (
    critical &&
    target.type !== "vehicle" &&
    !(type && ["agent", "npc"].includes(target.type)) &&
    !isSpecial(target) &&
    standardReduction(kind, hit).stopped &&
    damageResistancePlan(target.system, "subdual", 1).net
  ) {
    if (!game.user?.isGM)
      return refuse(
        loc`Damage reduction stops this critical hit, leaving one bruising point. Ask the GC to apply it from this card.`
      );
    const keep = await systemDialog.confirm({
      window: { title: loc`Critical hit stopped by damage reduction` },
      content: fieldsMarkup([
        {
          note: raw(
            loc`${esc(tokenName(target))}'s damage reduction stops all ${damage} damage, leaving one subdual bruising point.`
          )
        },
        raw(
          `<p>${loc`Bruise only follows the DR rule: a fully stopped hit loses its special effects, including critical effects (p.332). Keeping the critical is a GC override.`} ${loc`Keeping the critical adds ${criticalDice} ${countNoun(criticalDice, loc`automatic failed save`, loc`automatic failed saves`)} on top of the ordinary Damage save.`}</p>`
        ),
        { note: loc`The paid activation stays on the attack card. To reverse that spend, use its Undo note.` }
      ]),
      yes: { label: loc`Keep critical (GC override)` },
      no: { label: loc`Bruise only`, default: true },
      rejectClose: false
    });
    if (keep === null || keep === undefined) return null;
    bruiseCritical = keep === true;
  }
  // A vehicle's hit is one Damage save. What rules that save out is refused here, before the card is marked or an
  // application record is opened: neither then has anything to undo or review.
  if (target.type === "vehicle") {
    if (damage < 1) return refuse(loc`A Damage save needs at least 1 point of damage.`);
    if (!hasDamageSaveBonus(target)) return refuse(loc`${tokenName(target)} has no Damage save bonus logged.`);
  }
  if (!(await markCard(message, "damageApplicationStarted", { targetUuid: target.uuid }, { quiet: true })))
    return refuse(loc`Record the damage card's application before changing the target. Ask the GC to finish it.`);
  let lines = [],
    pendingSave = null,
    failed = false,
    result = null,
    // What got through damage reduction, on paths whose result does not say so (a standard NPC's save, subdual).
    landed = null;
  const application = await beginDamageApplication(target, check, message.id, {
    ...input,
    damage,
    kind,
    type,
    attackKind,
    armorPiercing,
    armorPiercingAll,
    critical,
    criticalDice
  });
  let completed = false;
  // The target is followed from before anything is written, so the application can be undone from chat.
  const step = followStep(target);
  try {
    hit.applicationReceipt = damageApplicationUndo(application);
    try {
      if (target.type === "vehicle") {
        result = await rollObjectDamageSave(target, {
          damage,
          armorPiercing,
          blast: input.blast === true,
          critical,
          fire: type === "fire" || profile.type === "fire"
        });
        // No save card means no save was settled: nothing is marked as applied.
        if (!result) return null;
      } else if (type && ["agent", "npc"].includes(target.type)) {
        if (type === "flashBang") {
          // The shared roll is each sensory type's DC, never divided between them (p.333).
          for (const component of ["flash", "bang"]) {
            await recordDamageComponent(application, component);
            const saved = await sufferTypedDamage(target, {
              type: component,
              amount: damage,
              source: weapon?.name ?? "",
              // The damage card leaves one Undo for the whole hit, so this step leaves none of its own.
              undo: false,
              hitContext: {
                critical,
                criticalDice,
                blast: input.blast === true || profile.blast === true,
                attackKind,
                weaponProficiency
              }
            });
            if (!saved) return null;
            await recordDamageComponent(application, component, saved);
          }
          result = true;
        } else {
          // Typed damage shares its hazard state and saves across agents and special NPCs.
          const typedAP = DAMAGE_TYPES[type]?.armorPiercing;
          const hitContext = {
            critical,
            criticalDice,
            blast: input.blast === true || profile.blast === true,
            attackKind,
            weaponProficiency
          };
          const reduction =
            armorPiercingAll || typedAP === "all"
              ? 0
              : Math.max(0, hit.dr - Math.max(armorPiercing, typedAP === "damage" ? damage : 0));
          result =
            type === "fire"
              ? await exposeToFire(target, {
                  damage,
                  ap: armorPiercing,
                  reduction,
                  save: true,
                  hitContext,
                  sourceId: message.id,
                  sourceLabel: weapon?.name ?? loc`Fire`
                })
              : await sufferTypedDamage(target, {
                  type,
                  amount: damage,
                  reduction,
                  ...(type === "acid"
                    ? {
                        armorPiercing,
                        sourceId: message.id,
                        sourceLabel: weapon?.name ?? loc`Acid attack`,
                        armor: { P: "partial", M: "moderate", F: "full" }[target.system.armor?.armorType] ?? "none",
                        unarmoredReduction: armorPiercingAll
                          ? 0
                          : Math.max(
                              0,
                              drWithoutWornArmor(target.system, attackKind, weaponProficiency) - armorPiercing
                            )
                      }
                    : {}),
                  source: weapon?.name ?? "",
                  review: input.reviewType === true,
                  undo: false,
                  hitContext
                });
          if (!result) return null;
        }
      } else if (!isSpecial(target)) {
        // Standard NPCs and animals: damage reduction, then a Damage save on what is left.
        const reduced = standardReduction(kind, hit);
        if (reduced.stopped) {
          result = await npcDamageSave(target, {
            damage: 1,
            kind: "subdual",
            blast: input.blast === true,
            criticalDice: bruiseCritical ? criticalDice : 0
          });
          if (!result) return null;
          lines.push(
            loc`${esc(tokenName(target))}: DR stops the original hit; one subdual bruising point is resolved with resistance.`
          );
          if (bruiseCritical !== null)
            lines.push(
              bruiseCritical
                ? loc`GC override: the paid critical's automatic failed saves were kept despite DR.`
                : loc`Bruise only (p.332): DR cancels the critical's automatic failed saves. Its paid activation remains on the attack card.`
            );
          landed = 1;
        } else if (reduced.net < 1) {
          lines.push(loc`${esc(tokenName(target))} takes no damage.`);
          landed = 0;
        } else {
          landed = reduced.net;
          if (reduced.dr) lines.push(loc`${esc(tokenName(target))}: ${damage} less damage reduction ${reduced.dr}.`);
          result = await npcDamageSave(target, {
            damage: reduced.net,
            kind,
            blast: input.blast === true,
            criticalDice,
            campaignStressAdjusted: hit.campaignStressAdjusted
          });
          if (!result) return null;
        }
      } else if (kind === "lethal") {
        // Juggernaut: the brawler may take up to half of the hit as subdual damage instead.
        const converted = juggernautConverted(target, input, hit);
        if (converted) hit.damage = damage - converted;
        ({ plan: result, lines, pendingSave } = await lethalOnSpecial(target, hit, source));
        if (converted) {
          // The converted points are already past damage reduction, so it is not taken off again.
          const subdual = await nonLethalDamage(target, "subdual", converted, {
            source,
            attackKind,
            armorPiercing,
            armorPiercingAll: true
          });
          lines.push(
            loc`Juggernaut: ${converted} of the ${damage} lethal damage is taken as subdual damage.`,
            ...subdual.lines
          );
          pendingSave ??= subdual.pendingSave;
        }
        if (type)
          lines.push(
            loc`${typeLabel(type)} damage: its other effects on ${esc(tokenName(target))} are worked out by hand.`
          );
      } else if (damage > 0) {
        ({
          lines,
          pendingSave,
          failed,
          net: landed = null
        } = await nonLethalDamage(target, kind, damage, {
          source,
          attackKind,
          weaponProficiency,
          armorPiercing,
          armorPiercingAll,
          critical,
          campaignStressAdjusted: hit.campaignStressAdjusted
        }));
      } else lines.push(loc`${esc(tokenName(target))} takes no damage.`);
    } catch (error) {
      return refuseOrThrow(error);
    }
    // A Table of Ouch critical on a special character (p.329). An agent's injury is rolled from the damage card, where
    // its sheet records it; a special NPC has no injury record, so its injury is rolled and reported here.
    const ouchHit = crit.ouch && isSpecial(target) && kind === "lethal" && Number.isFinite(result?.net),
      ouch = ouchHit && target.type === "agent",
      rolls = [];
    // The Called Shot's own effect is said, not left to be guessed from the numbers.
    if (calledShot && baseDR < armorDR)
      lines.unshift(loc`Called Shot: ${esc(tokenName(target))}’s armor DR ${armorDR - baseDR} is ignored (p.355).`);
    if (ouch) lines.push(loc`Table of Ouch critical: roll ${esc(tokenName(target))}’s injury from the damage card.`);
    else if (ouchHit) {
      const plan = criticalInjuryRollPlan(target.system, {
          id: `ouch-${message.id}-${target.id}`,
          damage: result.net,
          source: loc`Critical hit: ${weapon?.name ?? loc`Damage`}`
        }),
        roll = await new Roll(plan.formula).evaluate(),
        injury = criticalInjuryResult(plan, roll.total - plan.damage);
      rolls.push(roll);
      lines.push(
        injury.listed
          ? loc`Table of Ouch critical on ${esc(tokenName(target))} (${injury.total}): ${esc(injury.name)}. Surgery DC ${injury.surgeryDC}.`
          : loc`Table of Ouch critical on ${esc(tokenName(target))} (${injury.total}): ${esc(injury.name)}.`
      );
    }
    if (baseDR && kind !== "stress" && target.type !== "vehicle") {
      const breakdown = damageReductionBreakdown(target.system, attackKind, weaponProficiency);
      if (baseDR !== breakdown.total)
        breakdown.parts.push({ label: loc`Called Shot armor bypass`, value: baseDR - breakdown.total });
      lines.push(
        loc`Damage reduction ${baseDR} before armor piercing: ${breakdown.parts.map(part => loc`${part.label}: ${part.value}`).join("; ")}.`
      );
      if (kind === "subdual")
        lines.push(loc`Subdual damage counts the remaining damage reduction twice, after armor piercing.`);
    }
    if (specialistDR && kind !== "stress" && target.type !== "vehicle")
      lines.push(
        loc`Foibles supplies 1 class damage reduction against this weapon; natural quality defenses, armor piercing and damage-type rules still apply (p.49).`
      );
    const hideForStorage = input.hideTargetName === true || isTargetGCHidden(target);
    let lineTemplates = null;
    if (hideForStorage) {
      lineTemplates = [];
      for (let i = 0; i < lines.length; i++) {
        const masked = maskTargetNameWithSlot(lines[i], target, { html: true });
        lines[i] = masked.text;
        lineTemplates.push(masked.template);
      }
    }
    // The card and Undo note name what got through as well as what was rolled, when damage reduction took some of it.
    const through = Number.isFinite(result?.net) ? result.net : landed,
      net = Number.isFinite(through) && through !== damage ? through : null,
      // DR that stopped the hit leaves only a subdual bruise, which is not lethal damage after DR.
      bruised =
        kind === "lethal" &&
        damage > 0 &&
        (result?.stopped === true ||
          result?.bruise > 0 ||
          // A standard NPC's path reports no plan: DR that covers the whole hit stops it the same way. A save still
          // to settle (acid, say) decides what lands, so nothing is said to be stopped yet.
          (!pendingSave &&
            !armorPiercingAll &&
            Number.isFinite(hit?.dr) &&
            damage <= Math.max(0, hit.dr - (armorPiercing || 0)))),
      // A resistance can take the bruise too: the note gives what was actually marked.
      bruise = Number.isFinite(result?.bruiseTaken)
        ? result.bruiseTaken
        : Number.isFinite(result?.bruise)
          ? result.bruise
          : 1,
      appliedLabel = bruised
        ? bruise > 0
          ? loc`${bruise} subdual bruising damage applied to ${tokenName(target)} (${damage} ${kind} damage stopped by DR)`
          : loc`${damage} ${kind} damage stopped by DR, and no subdual got through, for ${tokenName(target)}`
        : net === null
          ? loc`${damage} ${kind} damage applied to ${tokenName(target)}`
          : loc`${net} ${kind} damage applied to ${tokenName(target)} (${damage} before defenses)`,
      maskedApplied = hideForStorage ? maskTargetNameWithSlot(appliedLabel, target) : null,
      storedAppliedLabel = maskedApplied ? maskedApplied.text : appliedLabel,
      appliedLabelTemplate = maskedApplied ? maskedApplied.template : "",
      publicSummary = hideForStorage
        ? loc`${damage} ${kind} damage applied to the target`
        : reportText([storedAppliedLabel])[0],
      publicSummaryTemplate = hideForStorage ? loc`${damage} ${kind} damage applied to ${TARGET_NAME_SLOT}` : "";
    const report = reportText(lines),
      reportTemplates = lineTemplates ? reportText(lineTemplates) : null,
      inline =
        !hideForStorage &&
        !failed &&
        !pendingSave &&
        !rolls.length &&
        report.length > 0 &&
        !message.blind &&
        !message.whisper?.length;
    let reportCard = null;
    if (!inline && lines.filter(Boolean).length)
      reportCard = await postDamageReport(target, lines, {
        pendingSave,
        rolls,
        hideTargetName: hideForStorage,
        reportTemplates
      });
    if (failed) return null;
    const entryId = foundry.utils.randomID();
    const marked = await markCard(
      message,
      "damageAppliedEntry",
      {
        targetUuid: target.uuid,
        name: hideForStorage ? loc`the target` : tokenName(target),
        damage,
        kind,
        summary: publicSummary,
        ...(hideForStorage ? { targetNameHidden: true, summaryTemplate: publicSummaryTemplate } : {}),
        ...(ouch ? { ouch: true, net: result.net } : {}),
        ...(inline ? { report, ...(reportTemplates ? { reportTemplates } : {}) } : {})
      },
      { quiet: true, entryId }
    );
    if (inline && !marked)
      reportCard = await postDamageReport(target, lines, {
        pendingSave,
        rolls,
        hideTargetName: hideForStorage,
        reportTemplates
      });
    const entry = failed ? null : step.entry();
    if (!failed) {
      const undoEntryForPost = entry && hideForStorage ? { ...entry, name: loc`the target` } : entry;
      await finishDamageApplication(application, true, {
        undoEntry: entry,
        label: appliedLabel,
        ...(result?.saveMessageId ? { resultCards: [{ messageId: result.saveMessageId, actorUuid: target.uuid }] } : {})
      });
      completed = true;
      if (undoEntryForPost)
        await postUndo(storedAppliedLabel, [undoEntryForPost], {
          damageCard: { messageId: message.id, targetUuid: target.uuid, entryId },
          ...(hideForStorage ? { targetNameHidden: true, labelTemplate: appliedLabelTemplate } : {}),
          ...(result?.saveMessageId
            ? { resultCards: [{ messageId: result.saveMessageId, actorUuid: target.uuid }] }
            : {}),
          ...(pendingSave && reportCard?.id ? { closeSaves: [reportCard.id] } : {}),
          damageApplicationUndo: damageApplicationUndo(application)
        });
    }
    // The first critical shot of a Burst or Autofire, a Table of Ouch one included: the attack's other damage cards
    // become normal hits.
    const attackMessage = check.sourceAttack?.uuid ? fromUuidSync(check.sourceAttack.uuid) : null;
    if (
      (critical || crit.ouch) &&
      attackMessage &&
      (Number(attack?.attackResolution?.hits) || 1) > 1 &&
      !attack.criticalShotApplied
    )
      await markCard(attackMessage, "criticalShotApplied", { damageMessageId: message.id }, { quiet: true });
    return result ?? true;
  } finally {
    let undoEntry = null;
    try {
      if (!completed) undoEntry = step.entry();
    } finally {
      step.stop();
    }
    if (!completed)
      await finishDamageApplication(application, false, {
        undoEntry,
        label: loc`Interrupted ${kind} damage to ${tokenName(target)}`
      });
  }
}

/**
 * A Table of Ouch critical: the injured agent's owner (or the GC) rolls it from the damage card, once per target
 * (p.329). The event reference is fixed, so a second press shows the injury already rolled instead of a new one.
 * Shown under the attacker's buttons and, for a player who owns only the target, in the target's own row.
 */
export function ouchInjuryControls(message, check) {
  const controls = [];
  for (const entry of appliedDamageEntries(check).filter(entry => entry.ouch === true)) {
    const injured = fromUuidSync(entry.targetUuid);
    if (!injured?.isOwner) continue;
    controls.push({
      id: "ouchInjury",
      label: loc`Table of Ouch: ${injured.name}`,
      hint: loc`Roll ${injured.name}’s critical injury on the Table of Ouch`,
      run: () =>
        rollCriticalInjury(injured, {
          id: `ouch-${message.id}-${injured.id}`,
          damage: entry.net,
          source: loc`Critical hit: ${fromUuidSync(check.weaponUuid ?? "")?.name ?? loc`Damage`}`,
          confirmed: true
        })
    });
  }
  return controls;
}

/** What does not fit a relayed damage request: who asks, and whether the amount is above the card's roll. */
/**
 * Damage rolled on its own, with no attack card behind it, after the same character's newest attack on this target
 * missed or was never resolved: the GC is told before allowing it.
 */
export function missConcern(message, targetUuid, messages = game.messages) {
  const check = message?.flags?.spycraft2;
  if (!check || check.sourceAttack || !check.actorUuid || !targetUuid) return null;
  // The newest attack by this character on this target: a later attack on someone else does not hide an earlier miss.
  // Attacks made after this card count too: a card left open adopts a new target, and that target's newest attack
  // may be a miss.
  const all = Array.isArray(messages?.contents) ? messages.contents : [...(messages ?? [])];
  let at = -1;
  for (let i = all.length - 1; i >= 0; i--) {
    if (all[i].id === message.id) {
      at = i;
      break;
    }
  }
  const checkCombatId = check.rollCombat?.id ?? check.combatId ?? null;
  let attack = null;
  for (let index = all.length - 1; index >= 0; index--) {
    const m = all[index];
    const c = m.flags?.spycraft2;
    if (c?.checkKind !== "attack" || c.actorUuid !== check.actorUuid || c.superseded) continue;
    // Another weapon's attack, or another fight's, says nothing about this card's damage.
    if (c.weaponUuid && check.weaponUuid && c.weaponUuid !== check.weaponUuid) continue;
    if ((c.rollCombat?.id ?? c.combatId ?? null) !== checkCombatId) continue;
    const aimed = c.attackResolution?.targetUuid || c.attackContext?.targetActorUuid || "";
    if (aimed ? aimed === targetUuid : at < 0 || index < at) {
      attack = m;
      break;
    }
  }
  const c = attack?.flags?.spycraft2,
    r = c?.attackResolution;
  if (!c) return null;
  // Once the GC has recorded the cover review, its result stands and the damage is the part that got through.
  if ((c.coverAwaiting || r?.hitsCover) && c.coverInterception?.state !== "reviewed")
    return loc`The newest attack by this character on this target hit its cover; the cover review settles what gets through.`;
  if (r?.hit === false) return loc`The newest attack by this character on this target missed.`;
  if (!r && !c.resolved) return loc`The newest attack by this character is not resolved yet.`;
  return null;
}

function damageConcerns(message, inputs, user) {
  const { rolled } = damageFacts(message),
    rolledAmount = Math.max(0, Math.trunc(Number(rolled) || 0));
  return [
    requesterConcern(message, user),
    ...inputs.map(input => missConcern(message, input?.targetUuid)),
    ...inputs.map(input =>
      Number(input?.damage) > rolledAmount
        ? loc`Damage raised from the card's ${rolledAmount} to ${Number(input.damage)}.`
        : null
    )
  ];
}

/**
 * What the GC is asked to allow states the figure as rolled (DR and saves come after), and repeats any Defense or
 * cover the player set by hand on the attack, so the GC need not open the attack card to see it.
 */
export function damageRequestNote(message) {
  try {
    const uuid = message?.flags?.spycraft2?.sourceAttack?.uuid,
      attack = uuid ? globalThis.fromUuidSync?.(uuid)?.flags?.spycraft2 : null;
    const byHand = attack ? byHandText(attack) : "";
    return byHand ? `<br>${esc(byHand)}` : "";
  } catch {
    return "";
  }
}

/**
 * One hit of a player's request as the GC is asked to allow it: the figures applyDamage will use, not the ones sent,
 * and only those its rules read for this kind of target. Values from the player's client are coerced or escaped here.
 */
function requestedHit(message, input, target) {
  const hit = settledHit(message, input, target),
    { check, weapon, attack, profile } = damageFacts(message),
    { damage, kind, armorPiercing, critical } = hit,
    vehicle = target.type === "vehicle",
    // A vehicle has no hazard rules of its own, but burns when the card's damage is fire.
    type = hit.type || (vehicle && profile.type === "fire" ? "fire" : ""),
    // Flash and bang set a save DC: nothing is reduced, and no Damage save is failed automatically.
    saveOnly = !vehicle && (type === "flashBang" || DAMAGE_TYPES[type]?.damage === "save"),
    // Stress ignores damage reduction.
    reduced = !saveOnly && (vehicle || type || kind !== "stress"),
    details = [];
  if (type) details.push(typeLabel(type));
  if (reduced) {
    if (hit.armorPiercingAll && !vehicle) details.push(loc`AP (all)`);
    else if (armorPiercing > 0) details.push(loc`AP ${armorPiercing}`);
  }
  if (critical && !vehicle && !saveOnly && !isSpecial(target))
    details.push(loc`Critical hit size ${hit.criticalDice} (action dice)`);
  if (kind === "lethal" && !type && !vehicle && isSpecial(target)) {
    const { baseDR } = hitReduction(attack, target, hit.attackKind, hitProficiency({ check, attack, weapon })),
      converted = juggernautConverted(target, input, { ...hit, dr: baseDR });
    if (converted) details.push(loc`Juggernaut: ${converted} taken as subdual`);
  }
  return { damage: esc(damage || 0), kind: esc(kind), critical, details: details.map(esc).join(" · ") };
}

registerRelay("applyDamage", {
  concerns: ({ messageId, input = {} }, user) => damageConcerns(game.messages.get(messageId), [input], user),
  async describe({ messageId, input = {} }, user) {
    const message = game.messages.get(messageId),
      target = input.targetUuid ? await fromUuid(input.targetUuid) : null;
    if (!message || !target) throw new Refusal(loc`The damage card or its target is no longer there.`);
    const hit = requestedHit(message, input, target);
    return `${loc`${esc(user.name)} applies ${hit.damage} ${hit.kind} damage, before DR and saves, to ${esc(tokenName(target))}${hit.critical ? loc` (a critical hit)` : ""}. Allow it?`}${hit.details ? `<br>${hit.details}` : ""}${damageRequestNote(message)}`;
  },
  async run({ messageId, input = {} }) {
    const message = game.messages.get(messageId);
    if (!message) throw new Refusal(loc`The damage card is no longer there.`);
    const result = await applyDamage(message, { ...input, targetUuid: input.targetUuid ?? "" });
    // Tell the player's client it did not happen; the GC's screen shows the reason.
    if (!result) throw new Refusal(loc`The GC’s client did not apply the damage; the GC sees why.`);
    return true;
  }
});

registerRelay("applyDamageMany", {
  concerns: ({ messageId, inputs = [] }, user) =>
    damageConcerns(game.messages.get(messageId), Array.isArray(inputs) ? inputs : [], user),
  async describe({ messageId, inputs = [] }, user) {
    const message = game.messages.get(messageId);
    if (!message || !Array.isArray(inputs) || !inputs.length)
      throw new Refusal(loc`The damage card or its targets are no longer there.`);
    const rows = [];
    for (const input of inputs) {
      let target = null;
      try {
        target = input?.targetUuid ? await fromUuid(input.targetUuid) : null;
      } catch {
        /* Unavailable targets stay in the review. */
      }
      const hit = target
        ? requestedHit(message, input, target)
        : {
            damage: esc(Number(input?.damage) || 0),
            kind: esc(input?.kind ?? "lethal"),
            critical: input?.critical === true,
            details: ""
          };
      rows.push(
        `${target ? esc(tokenName(target)) : esc(loc`Unavailable target`)}: ${hit.damage} ${hit.kind}${hit.critical ? loc` (a critical hit)` : ""}${hit.details ? ` · ${hit.details}` : ""}`
      );
    }
    return `${loc`${esc(user.name)} applies damage to ${inputs.length} targets (figures before DR and saves). Allow it?`}<br>${rows.join("<br>")}${damageRequestNote(message)}`;
  },
  async run({ messageId, inputs = [] }) {
    const message = game.messages.get(messageId);
    if (!message) throw new Refusal(loc`The damage card is no longer there.`);
    return applyDamageInputs(message, inputs);
  }
});

/* -------------------------------------------- */
/*  A blast                                      */
/* -------------------------------------------- */

/**
 * Apply a blast to each character caught in it: the damage halves for every increment out from Ground Zero.
 * With one token targeted on a scene the distances come from the map; otherwise they are entered.
 * @param {ChatMessage} message  the damage card
 * @param {object} [options]     { targets: [{ uuid, distanceFeet }], kind, type, attackKind, armorPiercing,
 *                               armorPiercingAll } to skip the dialog
 */
const stagedType = type => !type || ["explosive", "bang", "flash", "flashBang", "gas"].includes(type);
export function usesStagedBlast(message, check) {
  return (
    check.stagedBlast ||
    (!check.superseded &&
      /\bBLS\b/i.test(check.weaponQualities ?? "") &&
      mapAvailable() &&
      stagedType(damageFacts(message).profile.type) &&
      !appliedDamageEntries(check).length)
  );
}
export async function applyBlast(message, options = {}) {
  const { check, rolled, profile, attackKind, weapon, attack } = damageFacts(message);
  if (!message.flags?.spycraft2 || !Number.isFinite(rolled)) return null;
  const increment = blastIncrementFeet(check.weaponQualities, currentCampaignRules().effects);
  if (!check.stagedBlast && !Array.isArray(options.targets) && (check.superseded || closedDamageTarget(check)))
    return null;
  if (
    !Array.isArray(options.targets) &&
    game.user?.isGM &&
    ((mapAvailable() && stagedType(profile.type)) || check.stagedBlast)
  ) {
    const { stagedBlast } = await import("./staged-blast.mjs");
    return stagedBlast(message, {
      rolled,
      increment,
      profile,
      attackKind,
      weaponProficiency: hitProficiency({ check, weapon, attack }),
      criticalFor: targetUuid =>
        criticalDamageDefaults(check.sourceAttack?.criticalSource ?? attack, message.id, {
          hitIndex: check.sourceAttack?.hitIndex,
          targetUuid
        })
    });
  }
  let input = options;
  if (!Array.isArray(input.targets)) {
    const caught = blastCaught(rolled, increment),
      measured = measuredBlastActors(caught);
    const actors = [
      ...[...measured.values()].map(row => row.actor),
      ...targetChoices({ offScene: "fallback" }).actors.filter(actor => !measured.has(actor.uuid))
    ].filter(actor => actor.isOwner || gcAvailable());
    if (!actors.length) return refuse(loc`There is no character to apply the blast to.`);
    const rows = blastTargetRows(actors, measured, increment);
    const entered = await systemDialog.input({
      window: { title: loc`Blast of ${Math.max(0, rolled)}: who is caught` },
      position: { width: 700 },
      rejectClose: false,
      ok: { label: loc`Apply to those ticked` },
      content: optionsMarkup({
        intro: caught
          ? loc`Distances are measured from the targeted token at Ground Zero. Blast increment ${increment} ft.`
          : loc`Target the one token at Ground Zero to measure from the scene, or tick each character caught and enter its distance. Blast increment ${increment} ft.`,
        fields: [
          raw(
            `<table><thead><tr><th>${loc`Character`}</th><th>${loc`Feet from Ground Zero`}</th><th>${loc`Before cover`}</th><th>${loc`Blast path`}</th></tr></thead><tbody>${rows}</tbody></table>`
          ),
          raw(sharedFields(profile, attackKind)),
          raw(blastGeometryFields())
        ]
      })
    });
    if (!entered) return null;
    input = {
      ...entered,
      targets: actors
        .map((actor, index) => ({
          uuid: actor.uuid,
          ticked: entered[`hit${index}`] === true,
          feet: entered[`feet${index}`],
          route: entered[`route${index}`],
          coverNote: entered[`coverNote${index}`]
        }))
        .filter(row => row.ticked)
        .map(row => ({
          uuid: row.uuid,
          distanceFeet: row.feet == null || (typeof row.feet === "string" && !row.feet.trim()) ? NaN : Number(row.feet),
          route: row.route,
          coverNote: row.coverNote
        }))
    };
  }
  if (!input.targets.length) return refuse(loc`Tick at least one character caught in the blast.`);
  if (
    damageFacts(message).rolled !== rolled ||
    blastIncrementFeet(damageFacts(message).check.weaponQualities, currentCampaignRules().effects) !== increment
  )
    throw new Refusal(
      loc`The original blast result or increment changed during review. Review the card before applying it.`
    );
  // A contained blast: 2d6 more for each increment the space cuts off, rolled once for everyone inside (p.343).
  const cutOff = Math.max(0, Math.trunc(Number(input.containedIncrements) || 0));
  if (cutOff > 20) return refuse(loc`A space cuts off 20 blast increments at most.`);
  if (cutOff && currentCampaignRules().effects.noContainedBlastBonus) {
    ui.notifications.info(loc`Blockbuster: a contained blast does no extra damage (p.406).`);
    input = { ...input, containedBonus: 0 };
  } else if (cutOff && !Number.isSafeInteger(input.containedBonus)) {
    // One explosion, one bonus: a later application of the same card to more targets uses the dice already rolled.
    const kept = message.flags?.spycraft2?.containedBlast;
    if (kept?.increments === cutOff && Number.isSafeInteger(kept.bonus))
      input = { ...input, containedBonus: kept.bonus };
    else {
      const bonus = await new Roll(`${cutOff * 2}d6`).evaluate();
      await bonus.toMessage({
        flavor: loc`Contained blast: ${cutOff} ${countNoun(cutOff, loc`increment`, loc`increments`)} cut off (p.343)`
      });
      if (!(await markCard(message, "containedBlast", { increments: cutOff, bonus: bonus.total }, { quiet: true })))
        return refuse(loc`The contained blast's extra damage could not be kept on the card. Try again.`);
      input = { ...input, containedBonus: bonus.total };
    }
  }
  input = {
    ...input,
    containedBonus: Number(input.containedBonus) || 0,
    smothered: Math.max(0, Math.trunc(Number(input.smothered) || 0))
  };
  const review = blastExposurePlan(rolled, input.targets, increment, input),
    names = new Map();
  for (const row of review.targets) {
    const actor = await fromUuid(row.uuid);
    if (!TARGET_TYPES.includes(actor?.type))
      throw new Refusal(loc`A selected blast target is unavailable. Review all targets before applying damage.`);
    names.set(row.uuid, actor.name);
  }
  if (!(await markCard(message, "blastExposureReview", review, { quiet: true })))
    return refuse(loc`Record the reviewed blast paths before changing any target.`);
  const inputs = review.targets
    .filter(row => row.damage >= 1)
    .map(row => ({
      targetUuid: row.uuid,
      damage: row.damage,
      kind: input.kind ?? profile.kind,
      type: input.type ?? profile.type,
      attackKind: input.attackKind ?? attackKind,
      armorPiercing: input.armorPiercing ?? profile.armorPiercing,
      armorPiercingAll: input.armorPiercingAll === true,
      blast: true
    }));
  const { done, missed, outcomes } = await applyDamageBatch(message, inputs);
  await postBatchSummary(message, done, missed, {
    outcomes,
    blocked: review.targets.filter(row => row.route === "blocked").map(row => names.get(row.uuid))
  });
  return done;
}

/**
 * Apply damage to several targets. Targets this user owns are settled here, one after another; all the others go to
 * the GC as ONE request, so the GC answers a single Allow card instead of one per target and the player waits once.
 * @returns {Promise<{done: string[], missed: string[]}>} target labels the damage reached, and did not
 */
function applyDamageInputs(message, inputs) {
  return settleDamageBatch(inputs, {
    resolveTarget: uuid => fromUuid(uuid),
    applyTarget: input => applyDamage(message, input),
    labelTarget: targetLabel,
    receiptFor: target =>
      Object.values(damageApplications(target)).find(row => row?.messageId === message.id && row.state !== "undone"),
    reportFor: target =>
      appliedDamageEntries(message.flags?.spycraft2 ?? {}).findLast(entry => entry.targetUuid === target.uuid)
        ?.report ?? []
  });
}
export async function applyDamageBatch(message, inputs) {
  const done = [],
    missed = [],
    outcomes = [],
    local = [],
    relayed = [];
  for (const input of inputs) {
    let target = null;
    try {
      target = input?.targetUuid ? await fromUuid(input.targetUuid) : null;
    } catch {
      /* The settlement records this target's lookup failure independently. */
    }
    if ((!target || !target.isOwner) && !game.user?.isGM && gcAvailable()) relayed.push(input);
    else local.push(input);
  }
  const settled = await applyDamageInputs(message, local);
  done.push(...settled.done);
  missed.push(...settled.missed);
  outcomes.push(...settled.outcomes);
  if (relayed.length) {
    try {
      if (gcAvailable())
        ui.notifications.info(
          loc`Sent to the GC: damage to ${relayed.length} ${countNoun(relayed.length, loc`target`, loc`targets`)}.`
        );
      const answer = await askGC("applyDamageMany", { messageId: message.id, inputs: relayed });
      done.push(...(answer?.done ?? []));
      missed.push(...(answer?.missed ?? []));
      outcomes.push(...(answer?.outcomes ?? []));
    } catch (error) {
      const reason = relayed.some(input => input?.hideTargetName)
        ? loc`The GC did not confirm the batch’s final damage results. Review each target’s damage record before retrying.`
        : error.message;
      refuse(reason);
      for (const input of relayed) {
        let target = null;
        try {
          target = fromUuidSync(input?.targetUuid);
        } catch {
          /* A missing target still gets an outcome. */
        }
        const label = input?.hideTargetName
          ? loc`the target`
          : target
            ? targetLabel(target)
            : loc`an unavailable target`;
        missed.push(label);
        outcomes.push({
          targetUuid: input?.targetUuid ?? null,
          label,
          status: "review",
          reason,
          report: []
        });
      }
    }
  }
  return { done, missed, outcomes };
}

/** One line per outcome after a multi-target apply; a target the damage did not reach is always named. */
async function postBatchSummary(message, done, missed, { blocked = [], outcomes = [] } = {}) {
  if (done.length + missed.length < 2 && !missed.length && !blocked.length) return;
  const lines = [
    ...(outcomes.length
      ? damageBatchLines({ outcomes })
      : done.length > 1
        ? [loc`Damage applied to ${done.length} targets: ${done.join(", ")}.`]
        : done.length
          ? [loc`Damage applied to ${done[0]}.`]
          : []),
    ...(!outcomes.length && missed.length
      ? [loc`Not applied to: ${missed.join(", ")}. Check the warnings and apply those by hand.`]
      : []),
    ...(blocked.length ? [loc`Cover stopped the blast for: ${blocked.join(", ")}.`] : [])
  ];
  await ChatMessage.create({
    speaker: message.speaker,
    content: `<div class="spycraft2 chat-note">${lines.map(line => `<p>${esc(line)}</p>`).join("")}</div>`
  });
}

/** The apply dialog's defaults for one target, so a click can apply them without opening it. */
/** A line above the critical fields when the defaults differ from a plain critical hit. */
function criticalHint(crit) {
  if (crit.laterShot)
    return `<p class="hint">${loc`Another shot of this attack was already applied as the critical hit; only the first shot of a Burst or Autofire is critical (pp.354–355).`}</p>`;
  if (crit.ouch)
    return `<p class="hint">${loc`A Table of Ouch injury was chosen for this critical hit, so the damage is applied normally; roll the injury from the button on this card afterwards (p.329).`}</p>`;
  return "";
}

export function quickApplyInput(message, targetUuid, damage = null) {
  const { check, rolled, profile, attack, attackKind } = damageFacts(message);
  const delivery = coverDamageDelivery(attack, message.uuid, rolled, targetUuid);
  return {
    targetUuid,
    damage: damage ?? delivery?.amount ?? Math.max(0, Math.trunc(rolled)),
    kind: profile.kind,
    type: profile.type ?? "",
    attackKind,
    armorPiercing: profile.armorPiercing,
    armorPiercingAll: false,
    ...(({ critical, criticalDice }) => ({ critical, criticalDice }))(
      criticalDamageDefaults(check.sourceAttack?.criticalSource ?? attack, message.id, {
        hitIndex: check.sourceAttack?.hitIndex,
        targetUuid
      })
    ),
    blast: profile.blast === true,
    reviewType: true
  };
}

/** The target a damage card already names: the hit it came from, or the attack bonus it used. */
/** The target uuid a damage card recorded, readable or not. */
export const recordedDamageTargetUuid = check =>
  check.sourceAttack?.targetUuid ||
  check.grappleDamage?.targetUuid ||
  check.sneakAttackTarget?.actorUuid ||
  check.attackDamageBenefit?.targetUuid ||
  "";

export function damageCardTarget(check) {
  const uuid = recordedDamageTargetUuid(check);
  const actor = uuid ? fromUuidSync(uuid) : null;
  return actor && TARGET_TYPES.includes(actor.type) && canSee(actor) ? actor : null;
}

/** A visible, recorded target that no longer needs this card's damage, retaining any paid critical history. */
export function closedDamageTarget(check) {
  if (!["attack", "damage"].includes(check?.checkKind)) return null;
  let source = check;
  try {
    if (check.checkKind === "damage" && check.sourceAttack?.uuid)
      source = globalThis.fromUuidSync?.(check.sourceAttack.uuid)?.flags?.spycraft2 ?? check;
    if (source.coverAwaiting && source.coverInterception?.state !== "complete") return null;
    const uuid =
      check.checkKind === "attack"
        ? check.attackResolution?.targetUuid || check.attackContext?.targetActorUuid
        : recordedDamageTargetUuid(check);
    if (check.checkKind === "damage" && appliedDamageEntries(check).some(entry => entry.targetUuid === uuid))
      return null;
    const target = uuid ? globalThis.fromUuidSync?.(uuid) : null;
    if (!target || !canSee(target) || !actorDamageFinished(target)) return null;
    return { uuid, name: targetLabel(target), paidCritical: Number(source.criticalActivation?.cost) > 0 };
  } catch {
    return null;
  }
}

/** Characters targeted on the canvas that damage can be applied to (this user's own, or any through the GC). */
export const targetedForDamage = () =>
  values(game.user?.targets)
    .map(token => token.actor)
    .filter(actor => actor && TARGET_TYPES.includes(actor.type) && (actor.isOwner || gcAvailable()));

/**
 * Apply the same damage to several targets at once, each with its own save or report, then post one summary.
 * @param {ChatMessage} message  the damage card
 * @param {Actor[]} targets
 */
export async function applyDamageToEach(message, targets) {
  const { done, missed, outcomes } = await applyDamageBatch(
    message,
    targets.map(target => quickApplyInput(message, target.uuid))
  );
  // The summary names any target the damage did not reach, so a refusal is never reported as applied.
  await postBatchSummary(message, done, missed, { outcomes });
  return done;
}

/**
 * Roll N independent Burst or Autofire damage hits in one batch without re-prompting Defense (W3.3, pp.354–355).
 *
 * Pre-computes potential, direct, and cover-intercepted hits before rolling, preserves `coverInterceptionBasis`,
 * enforces critical on the first hit only and no Sneak Attack on Autofire, and keys every hit by a distinct
 * per-hit `eventId` in `OperationJournal`.
 */
export async function rollDamageBatch(
  message,
  attacker,
  weapon,
  {
    count = null,
    event = null,
    quick = event ? skipDialog(event) : true,
    journal = null,
    batchOperationId = null,
    viewerIsGM = false
  } = {}
) {
  const check = message?.flags?.spycraft2;
  if (!check || check.checkKind !== "attack" || !attacker || !weapon) return null;
  const pending = check.coverAwaiting ?? null;
  const resolution = check.attackResolution ?? null;
  const rolled = damageHitCount(attacker, message) ?? damageCardsFor(message);
  const feats =
    resolution?.gcDefenseBoost?.feats ?? check.npcDefenseReroll?.feats ?? attacker.system?.activeFeatNames ?? [];
  const targetUuid = pending?.basis?.targetUuid ?? resolution?.targetUuid ?? check.attackContext?.targetActorUuid ?? "";
  // Omit explicit defense/cover overrides so burstAutofireBatchPlan preserves frozen cover basis and settled hits.
  const plan = burstAutofireBatchPlan(check, {
    attackUuid: message.uuid ?? message.id ?? "ChatMessage.attack",
    targetUuid,
    feats,
    weapon,
    shotsRemaining: null,
    alreadyRolled: rolled
  });
  const toRoll = Math.min(plan.remainingHits, count === null ? plan.remainingHits : Math.max(0, Math.trunc(count)));
  if (toRoll < 1)
    return { batchOperationId: batchOperationId ?? plan.batchOperationId, plan, rolledCards: [], perHitOperations: [] };

  const target = targetUuid ? (globalThis.fromUuidSync?.(targetUuid) ?? null) : null;
  const activeJournal = journal ?? getOperationJournal();
  const baseBatchId = batchOperationId ?? plan.batchOperationId;
  const existingCardsByHit = new Map();
  if (message?.uuid) {
    const messageSource = globalThis.game?.messages;
    const allMessages = typeof messageSource?.values === "function" ? messageSource.values() : (messageSource ?? []);
    for (const msg of allMessages) {
      const f = msg?.flags?.spycraft2;
      if (f?.checkKind !== "damage" || f.superseded) continue;
      if (f.sourceAttack?.uuid !== message.uuid) continue;
      const idx = Number(f.sourceAttack?.hitIndex);
      if (Number.isSafeInteger(idx) && idx >= 1 && !existingCardsByHit.has(idx)) {
        existingCardsByHit.set(idx, msg);
      }
    }
  }
  const existingEntries = (await activeJournal.readAll())?.entries ?? {};
  // When resuming after one or more partial cancellations/interruptions (including older worlds
  // where a prior roll attempt was interrupted after posting a card), advance past every
  // interrupted/needsReview parent ID so remaining hits can finish in one press.
  let batchId = baseBatchId;
  for (let retry = 1; ["interrupted", "needsReview"].includes(existingEntries[batchId]?.state); retry++) {
    batchId = `${baseBatchId}:resume:${rolled + 1}${retry === 1 ? "" : `:${retry}`}`;
  }
  const rolledCards = [];
  const perHitOperations = [];
  const unrolledHits = existingCardsByHit.size
    ? plan.hits.filter(hit => !existingCardsByHit.has(hit.hitIndex))
    : plan.hits.slice(rolled);
  const slice = unrolledHits.slice(0, toRoll);
  if (slice.length < 1) {
    return { status: "complete", batchOperationId: batchId, plan, rolledCards: [], perHitOperations: [] };
  }

  const commit = await activeJournal.execute({
    operationId: batchId,
    eventId: `${batchId}:start:${rolled + 1}`,
    parentId: check.attackContext?.operationId ?? null,
    kind: "burstAutofireBatch",
    rollEvidence: {
      attackUuid: message.uuid ?? message.id ?? "",
      potentialHits: plan.potentialHits,
      directHits: plan.directHits,
      interceptedHits: plan.interceptedHits,
      criticalHitIndex: plan.criticalHitIndex,
      basis: plan.basis
    },
    requireLeadGC: false,
    work: async ({ executeChild, recordReceipt }) => {
      for (const hit of slice) {
        if (existingCardsByHit.has(hit.hitIndex)) continue;
        let hitOpId = hit.operationId;
        let hitEvtId = hit.eventId;
        for (let attempt = 2; ; attempt++) {
          const prior = existingEntries[hitOpId];
          if (!prior) break;
          const hasCompleted =
            prior.workCompleted === true || (prior.receipts ?? []).some(r => r?.status === "complete");
          if (["interrupted", "needsReview"].includes(prior.state) && !hasCompleted) {
            hitOpId = `${hit.operationId}:attempt:${attempt}`;
            hitEvtId = `${hit.eventId}:attempt:${attempt}`;
            continue;
          }
          break;
        }
        let liveCard = null;
        const hitRes = await executeChild({
          operationId: hitOpId,
          eventId: hitEvtId,
          kind: "burstAutofireHit",
          rollEvidence: {
            hitIndex: hit.hitIndex,
            direct: hit.direct,
            intercepted: hit.intercepted,
            critical: hit.critical,
            coverMargin: hit.coverMargin,
            boostLimit: hit.boostLimit
          },
          requireLeadGC: false,
          work: async ({ recordReceipt: recordHitReceipt }) => {
            const baseOptions = {
              ...(target && ["agent", "npc"].includes(target.type) ? { targetActorUuid: target.uuid } : {}),
              sourceAttack: {
                uuid: message.uuid,
                targetUuid,
                ranged: check.attackContext?.ranged === true,
                hitIndex: hit.hitIndex,
                batchOperationId: batchId,
                hitEventId: hit.eventId
              },
              quick: Boolean(quick)
            };
            // Autofire and hits 2..N disallow Sneak Attack without suppressing non-Sneak-Attack damage choices
            // (e.g., Style Over Caliber) on normal clicks (!quick).
            let rollOptions = {
              ...baseOptions,
              disallowSneakAttack: true,
              ...(quick ? { includeSneakAttack: false } : {})
            };
            if (plan.sneakAttackEligible && hit.hitIndex === 1 && hit.direct) {
              if (!quick) {
                rollOptions = baseOptions;
              } else {
                const attackBonusHits = eligibleAttackDamageHits(attacker, weapon);
                const sideHits = eligibleSideStanceHits(attacker, weapon);
                const evalSneak = evaluateQuickSneakAttack({
                  attacker,
                  weapon,
                  target,
                  sourceCheck: check,
                  attackBonusHits,
                  sideHits,
                  viewerIsGM,
                  hitIndex: hit.hitIndex
                });
                if (evalSneak.openDialog || evalSneak.gcReview) {
                  rollOptions = {
                    ...baseOptions,
                    quick: false,
                    ...(evalSneak.focusField ? { focusField: evalSneak.focusField } : {})
                  };
                } else {
                  if (evalSneak.hiddenImmunity && viewerIsGM) {
                    try {
                      await sealGCAdjudicationSecret(
                        check.attackContext?.operationId || message.uuid || message.id,
                        {
                          kind: "sneak-attack-immunity",
                          targetUuid: target?.uuid ?? "",
                          reason: evalSneak.privateReason
                        },
                        { revision: check.attackContext?.revision ?? 1 }
                      );
                    } catch {
                      /* client secret storage is best-effort when headless */
                    }
                  }
                  rollOptions = {
                    ...baseOptions,
                    includeSneakAttack: evalSneak.include,
                    ...(evalSneak.cardLabel ? { sneakAttackSummary: evalSneak.cardLabel } : {}),
                    ...(evalSneak.include
                      ? {
                          successfulStandardAttack: true,
                          targetCharacter: true,
                          targetFlanked: evalSneak.targetFlanked,
                          targetHelpless: evalSneak.targetHelpless,
                          targetVulnerable: evalSneak.targetVulnerable,
                          targetVitalsConfirmed: true,
                          ...(evalSneak.braced === true ? { braced: true } : {}),
                          damageConversion: evalSneak.damageConversion,
                          damageType: evalSneak.damageType,
                          ...(evalSneak.distanceFeet !== null ? { distanceFeet: evalSneak.distanceFeet } : {}),
                          ...(evalSneak.noQuarterDice ? { noQuarterDice: evalSneak.noQuarterDice } : {})
                        }
                      : {})
                  };
                }
              }
            }
            const card = await attacker.rollDamage(weapon, rollOptions);
            if (!card) {
              throw new Refusal(loc`Hit ${hit.hitIndex} damage roll was cancelled.`);
            }
            liveCard = card;
            await recordHitReceipt({
              stepId: `roll-hit-${hit.hitIndex}`,
              summary: loc`Rolled hit ${hit.hitIndex} of ${plan.potentialHits}`,
              data: {
                hitIndex: hit.hitIndex,
                damageUuid: card?.uuid ?? card?.id ?? null,
                direct: hit.direct,
                intercepted: hit.intercepted,
                critical: hit.critical
              }
            });
            return { hitIndex: hit.hitIndex, cardUuid: card?.uuid ?? card?.id ?? null };
          }
        });
        if (hitRes.status === "complete" || hitRes.status === "deduplicated") {
          const resolvedCard =
            liveCard ?? (hitRes.result?.cardUuid ? (globalThis.fromUuidSync?.(hitRes.result.cardUuid) ?? null) : null);
          if (resolvedCard) rolledCards.push(resolvedCard);
          perHitOperations.push({
            hitIndex: hit.hitIndex,
            operationId: hitOpId,
            eventId: hitEvtId,
            direct: hit.direct,
            intercepted: hit.intercepted,
            critical: hit.critical,
            coverMargin: hit.coverMargin,
            cardUuid: hitRes.result?.cardUuid ?? liveCard?.uuid ?? liveCard?.id ?? null
          });
        } else {
          if (rolledCards.length === 0 && hitRes.status !== "declined" && hitRes.error) {
            throw hitRes.error;
          }
          if (rolledCards.length > 0) {
            await recordReceipt({
              stepId: "batch-partial",
              status: "complete",
              summary: loc`Rolled ${rolledCards.length} of ${slice.length} hits before interruption`,
              data: { count: rolledCards.length }
            });
          }
          throw new Refusal(hitRes.reason || loc`Damage batch cancelled on hit ${hit.hitIndex}.`);
        }
      }
      await recordReceipt({
        stepId: "batch-rolled",
        summary: loc`Rolled ${rolledCards.length} independent hits`,
        data: { count: rolledCards.length }
      });
      return { count: rolledCards.length };
    }
  });
  return {
    status: commit.status,
    batchOperationId: batchId,
    plan,
    rolledCards,
    perHitOperations
  };
}

// Individual Undo notes restore the target outside the batch journal. Only a confirmed
// target receipt permits retiring a completed hit, never a missing chat-card mark.
async function reconcileHitUndos(journal, target, hits, requireLeadGC) {
  const entries = Object.values((await journal.readAll()).entries);
  for (const { card, targetUuid } of hits) {
    if (!card?.id || targetUuid !== target.uuid) continue;
    const key = damageApplicationKey(card.flags?.spycraft2, card.id);
    const receipt = damageApplications(target)[key];
    if (receipt?.state !== "undone" || receipt.messageId !== card.id || !receipt.attempt) continue;
    const candidates = entries.filter(
      e =>
        e.kind === "burstAutofireApplyHit" &&
        e.state === "complete" &&
        (e.damageMessageId ?? e.rollEvidence?.damageMessageId) === card.id
    );
    const hit = candidates.findLast(e => e.applicationId === receipt.attempt);
    if (!hit) {
      if (candidates.some(e => !e.applicationId)) {
        throw new Refusal(loc`This hit's application record is incomplete. Review this target's cards before Undo.`);
      }
      continue;
    }
    const result = await journal.undo(hit.operationId, {
      requireLeadGC,
      cascade: false,
      applyRestore: () => {
        const current = damageApplications(target)[key];
        if (current?.state !== "undone" || current.attempt !== receipt.attempt)
          throw new Refusal(loc`Review this damage application's current card before Undo.`);
      }
    });
    if (result.status !== "undone")
      throw new Refusal(result.reason || loc`Review this damage application's current card before Undo.`);
  }
}

/**
 * Apply a batch of per-hit Burst/Autofire damage results through `OperationJournal`, keying each hit
 * by its distinct per-hit `eventId` under one parent batch operation for per-hit or reverse-order Undo.
 */
export async function applyJournaledHitBatch(
  hitEntries = [],
  {
    journal = null,
    attackKey = "",
    target = null,
    batchOperationId = null,
    parentId = null,
    applyHit,
    readState = null,
    requireLeadGC = false
  } = {}
) {
  if (typeof applyHit !== "function") throw new Refusal(loc`A per-hit apply handler is required.`);
  const activeJournal = journal ?? getOperationJournal();
  const inferredKey =
    attackKey ||
    (typeof hitEntries[0]?.operationId === "string" && hitEntries[0].operationId.includes(":fireBatch:")
      ? hitEntries[0].operationId.split(":fireBatch:")[0]
      : "") ||
    (globalThis.foundry?.utils?.randomID?.() ??
      `atk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
  const rootBatchId =
    batchOperationId ?? makeBurstAutofireBatchIds(inferredKey, null, { phase: "apply" }).batchOperationId;
  const firstHitIndex = Number.isSafeInteger(hitEntries[0]?.hitIndex) ? hitEntries[0].hitIndex : 1;
  // Retry only restored hits. A partial Undo must leave the other event IDs intact.
  if (target) await reconcileHitUndos(activeJournal, target, hitEntries, requireLeadGC);
  const { entries } = await activeJournal.readAll();
  const attempts = hitEntries.map((entry, i) => {
    const hitIndex = Number.isSafeInteger(entry?.hitIndex) ? entry.hitIndex : i + 1;
    const damageMessageId = entry?.damageMessageId ?? entry?.card?.id ?? null;
    const targetReceipt =
      target && damageMessageId
        ? damageApplications(target)[damageApplicationKey(entry?.card?.flags?.spycraft2, damageMessageId)]
        : null;
    const id = entry?.applyOperationId ?? `${rootBatchId}:hit:${hitIndex}`;
    let suffix = "";
    for (let n = 2; ; n++) {
      const existing = entries[id + suffix];
      if (!existing) break;
      const belongsToOtherTarget =
        existing.state === "complete" &&
        Boolean(target) &&
        Boolean(existing.applicationId) &&
        !(targetReceipt?.state === "complete" && targetReceipt.attempt === existing.applicationId);
      if (existing.state === "undone" || belongsToOtherTarget) {
        suffix = `:attempt:${n}`;
        continue;
      }
      break;
    }
    return { hitIndex, damageMessageId, opId: id + suffix, evtId: (entry?.applyEventId ?? id) + suffix };
  });
  const hasNewAttempt = attempts.some(a => entries[a.opId]?.state !== "complete");
  const restored = Object.values(entries).filter(
    e =>
      e.kind === "burstAutofireApplyHit" &&
      e.state === "undone" &&
      (e.parentId === rootBatchId || e.parentId?.startsWith(rootBatchId + ":"))
  ).length;
  let baseBatchId = restored ? `${rootBatchId}:attempt:${restored + 1}` : rootBatchId;
  if (hasNewAttempt) {
    let n = restored ? restored + 2 : 2;
    while (entries[baseBatchId]?.state === "complete") {
      baseBatchId = `${rootBatchId}:attempt:${n++}`;
    }
  }
  let batchId = baseBatchId;
  for (let retry = 1; ["interrupted", "needsReview"].includes(entries[batchId]?.state); retry++) {
    batchId = `${baseBatchId}:resume:${firstHitIndex}${retry === 1 ? "" : ":" + retry}`;
  }
  const results = [];
  const perHitOperations = [];

  const commit = await activeJournal.execute({
    operationId: batchId,
    eventId: batchId,
    parentId,
    kind: "burstAutofireApplyBatch",
    rollEvidence: { hitCount: hitEntries.length },
    requireLeadGC,
    work: async ({ executeChild, recordReceipt }) => {
      for (let i = 0; i < hitEntries.length; i++) {
        const entry = hitEntries[i];
        const { hitIndex, damageMessageId, opId, evtId } = attempts[i];
        // p.355: Critical effects apply to hit 1 only.
        const hitCritical = hitIndex === 1 && entry?.critical === true;
        let liveOut = null;
        const child = await executeChild({
          operationId: opId,
          eventId: evtId,
          kind: "burstAutofireApplyHit",
          meta: {
            ...(damageMessageId ? { damageMessageId } : {}),
            hitIndex
          },
          rollEvidence: {
            hitIndex,
            damage: entry?.damage ?? 0,
            critical: hitCritical,
            direct: entry?.direct !== false,
            intercepted: entry?.intercepted === true,
            coverMargin: entry?.coverMargin ?? null,
            ...(damageMessageId ? { damageMessageId } : {}),
            ...(entry?.targetUuid ? { targetUuid: entry.targetUuid } : {}),
            ...(entry?.operationId ? { sourceRollOperationId: entry.operationId } : {}),
            ...(entry?.eventId ? { sourceRollEventId: entry.eventId } : {})
          },
          requireLeadGC,
          captureBefore: typeof readState === "function" ? () => readState() : null,
          captureAfter: typeof readState === "function" ? () => readState() : null,
          work: async ({ recordReceipt: recordHitReceipt, setMeta }) => {
            const out = await applyHit({
              ...entry,
              hitIndex,
              critical: hitCritical,
              operationId: opId,
              eventId: evtId
            });
            if (out === null || out === false) {
              throw new Refusal(loc`Hit ${hitIndex} damage application was cancelled.`);
            }
            liveOut = out;
            // Only a completed target receipt can identify this hit for Undo.
            const receipt =
              target && damageMessageId
                ? damageApplications(target)[damageApplicationKey(entry?.card?.flags?.spycraft2, damageMessageId)]
                : null;
            const resolvedAppId = receipt?.state === "complete" ? receipt.attempt : null;
            if (resolvedAppId) setMeta({ applicationId: String(resolvedAppId) });
            await recordHitReceipt({
              stepId: `apply-hit-${hitIndex}`,
              summary: loc`Applied hit ${hitIndex}`,
              data: { hitIndex, critical: hitCritical }
            });
            return { hitIndex, applied: true, ...(resolvedAppId ? { applicationId: String(resolvedAppId) } : {}) };
          }
        });
        perHitOperations.push({ hitIndex, operationId: opId, eventId: evtId, status: child.status });
        if (child.status !== "complete" && child.status !== "deduplicated") {
          if (results.length === 0 && child.status !== "declined" && child.error) {
            throw child.error;
          }
          if (results.length > 0) {
            await recordReceipt({
              stepId: "batch-apply-partial",
              status: "complete",
              summary: loc`Applied ${results.length} of ${hitEntries.length} hits before failure`,
              data: { applied: results.length }
            });
          }
          throw new Refusal(child.reason || loc`Damage batch application stopped on hit ${hitIndex}.`);
        }
        results.push(liveOut !== null ? { ...child, result: liveOut } : child);
      }
      await recordReceipt({
        stepId: "batch-applied",
        summary: loc`Applied ${results.length} hits`
      });
      return { applied: results.length };
    }
  });
  return { status: commit.status, batchOperationId: batchId, results, perHitOperations };
}

// A stable sort preserves chat insertion order for simultaneous reports. Undo newest first.
export function batchUndoRecords(cards, targetUuid, messages) {
  const remaining = new Map(cards.map(card => [card.id, card]));
  const ordered = [];
  for (const undoMsg of [...messages].sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0)).reverse()) {
    const undo = undoMsg.flags?.spycraft2?.undo;
    if (undo?.done || undo?.damageCard?.targetUuid !== targetUuid) continue;
    const card = remaining.get(undo.damageCard.messageId);
    if (!card) continue;
    ordered.push({ card, undoMsg });
    remaining.delete(card.id);
    if (!remaining.size) break;
  }
  if (remaining.size) {
    const hitIndex = remaining.values().next().value.flags.spycraft2.sourceAttack?.hitIndex ?? 1;
    throw new Refusal(
      loc`The Undo record for hit ${hitIndex} is missing or already undone. Review this target before continuing.`
    );
  }
  return ordered;
}

async function restoreBatchEntry(restoreHit, entry, before) {
  const restored = await restoreHit(entry, before);
  if (restored === null || restored === false) {
    throw new Refusal(loc`Undo for hit ${entry.hitIndex ?? entry.rollEvidence?.hitIndex} was cancelled.`);
  }
}

/**
 * Undo either a single journaled hit (`singleHitOperationId`) or the full batch in reverse commit order.
 */
export async function undoJournaledHitBatch(
  batchOperationId,
  {
    journal = null,
    singleHitOperationId = null,
    readState = null,
    restoreHit,
    requireLeadGC = false,
    force = false
  } = {}
) {
  if (typeof restoreHit !== "function") throw new Refusal(loc`A restore handler is required for batch Undo.`);
  const activeJournal = journal ?? getOperationJournal();
  const targetOpId = singleHitOperationId ?? batchOperationId;
  return activeJournal.undo(targetOpId, {
    cascade: !singleHitOperationId,
    readCurrentState: typeof readState === "function" ? entry => readState(entry) : null,
    applyRestore: (entry, before) => restoreBatchEntry(restoreHit, entry, before),
    requireLeadGC,
    force
  });
}

export { burstAutofireBatchPlan, perHitBatchEvaluation };

/**
 * What cover did to a damage card's shot, when its attack struck cover first: null when no cover was in the way,
 * { settled: false } while the GC's cover review is open, and { settled: true, amount } once it is done.
 */
export function coverOutcomeOf(message) {
  const check = message?.flags?.spycraft2;
  let attackMessage;
  try {
    attackMessage = check?.sourceAttack?.uuid ? fromUuidSync(check.sourceAttack.uuid) : null;
  } catch {
    attackMessage = null;
  }
  const attack = attackMessage?.flags?.spycraft2;
  if (!attack?.coverAwaiting) return null;
  if (attack.coverInterception?.state !== "complete") return { settled: false, attackMessage };
  try {
    const amount =
      coveredAttackOutcome(attack.coverInterception.record, { defense: attack.attackResolution.defense }).damage.find(
        r => r.damageUuid === message.uuid
      )?.amount ?? 0;
    return { settled: true, amount, attackMessage };
  } catch {
    return null;
  }
}

rollPipeline.register({
  id: "applyDamageControl",
  kinds: ["damage"],
  order: 9772,
  chatControls({ message, check, user }) {
    if (!check.stagedBlast && (check.superseded || closedDamageTarget(check))) return null;
    if (usesStagedBlast(message, check)) {
      return game.user?.isGM
        ? [
            {
              label: check.stagedBlast ? loc`Review blast or Undo` : loc`Place Ground Zero`,
              emphasis: "primary",
              gcStep: true,
              run: () => applyBlast(message)
            }
          ]
        : [];
    }
    const applied = appliedDamageEntries(check);
    const rolled = Number.isFinite(check.effectiveTotal) ? check.effectiveTotal : message.rolls?.[0]?.total;
    let amount = Math.max(0, Math.trunc(Number(rolled) || 0));
    const controls = unmatchedHitUndoControls(message, user ?? game.user);
    // A card Finished without applying: it says so, and a correction stays one quiet press away. This comes before
    // the cover steps, which a finished card no longer waits on.
    if (check.resolved && !applied.length) {
      controls.push(
        {
          label: loc`Finished without applying damage`,
          disabled: loc`This card was finished. Apply damage to a target still applies it, if that was a mistake.`,
          run: () => null
        },
        { label: loc`Apply damage to a target…`, emphasis: "quiet", run: () => applyDamage(message) }
      );
      return controls;
    }
    // An attack the cover took first: until the GC has settled the cover, nothing reaches the protected target, and
    // afterwards only what got through. The buttons say so instead of offering a press that is refused.
    let attackMessage = null;
    try {
      attackMessage = check.sourceAttack?.uuid ? fromUuidSync(check.sourceAttack.uuid) : null;
    } catch {
      attackMessage = null;
    }
    const attack = attackMessage?.flags?.spycraft2;
    if (attack?.coverAwaiting && attack.coverInterception?.state !== "complete") {
      if (game.user?.isGM) {
        const protectedActor = attack.attackResolution?.targetUuid
          ? fromUuidSync(attack.attackResolution.targetUuid)
          : null;
        const protectedName =
          attack.attackResolution?.targetName || (protectedActor ? tokenName(protectedActor) : "") || loc`the target`;
        controls.push({
          label: loc`Review cover`,
          gcStep: true,
          hint: loc`Cover: ${attack.coverAwaiting.criticalName || loc`unrecorded cover`}. Protecting ${protectedName}: settle the cover's save, then apply what gets through.`,
          emphasis: "primary",
          run: () => resolveAttack(attackMessage)
        });
      }
      // A player sees why there is nothing to apply yet.
      else
        controls.push({
          label: loc`Waiting for the GC's cover review`,
          disabled: loc`The shot struck cover first: the GC settles the cover's save, then what gets through can be applied.`,
          run: () => null
        });
      return controls;
    }
    if (attack?.coverAwaiting)
      try {
        amount =
          coveredAttackOutcome(attack.coverInterception.record, {
            defense: attack.attackResolution.defense
          }).damage.find(r => r.damageUuid === message.uuid)?.amount ?? 0;
      } catch {
        // The card keeps the rolled amount when the review cannot be read.
      }
    // The cover took the whole shot: nothing reaches the target, so there is nothing to apply.
    // That stays true once the GC has applied the shot to the cover: the protected target is never offered Apply 0.
    if (attack?.coverAwaiting && amount === 0) {
      const target = damageCardTarget(check);
      controls.push({
        label: target ? loc`Cover held: nothing reaches ${targetLabel(target)}` : loc`Cover held: nothing gets through`,
        disabled: loc`The GC's cover review found the cover stopped this shot.`,
        run: () => null
      });
      // The GC can still apply the shot to whatever took it, such as a character standing in as cover.
      if (game.user?.isGM)
        controls.push({
          label: applied.length ? loc`Apply to another target…` : loc`Apply damage to a target…`,
          hint: loc`Choose a target, such as the character who took the shot as cover, and apply this damage to it`,
          run: () => applyDamage(message)
        });
      return controls;
    }
    const totalHits = Math.max(1, Number(attack?.attackResolution?.hits) || 1);
    const batchHits =
      attackMessage && totalHits > 1 && (!attack.coverAwaiting || attack.coverInterception?.state === "complete")
        ? batchDamageHits(attackMessage, attack, globalThis.game?.messages ?? [])
        : [];
    const isLatestBatchCard =
      batchHits.length > 1 &&
      (attack?.coverInterception?.state === "complete" || batchHits.length >= totalHits) &&
      batchHits.at(-1)?.card?.id === message.id;
    const batchTarget =
      isLatestBatchCard && attack?.attackResolution?.targetUuid
        ? fromUuidSync(attack.attackResolution.targetUuid)
        : null;
    const latestBatchControls = isLatestBatchCard
      ? batchDamageControls(attackMessage, attack, batchTarget, user ?? game.user)
      : [];
    const hasBatchPrimary = latestBatchControls.some(c => c.emphasis === "primary");
    if (latestBatchControls.length) controls.push(...latestBatchControls);
    // The target the attack was resolved against comes first; the map's current targets only stand in without one.
    const resolved = damageCardTarget(check),
      // Map targets stand in only for whoever rolled the card: another viewer's targets say nothing about this shot.
      rolledHere = !message.author || message.author.id === game.user?.id,
      // A card that recorded a target this viewer cannot read keeps it: map targets never stand in for it.
      recordedHidden = !resolved && !!recordedDamageTargetUuid(check),
      targeted = resolved || !rolledHere || recordedHidden ? [] : targetedForDamage(),
      named = resolved ?? (targeted.length === 1 ? targeted[0] : null);
    // What a one-press apply takes as given, so the player knows when to open the full dialog instead.
    const called = check.sourceAttack?.uuid
      ? globalThis.fromUuidSync?.(check.sourceAttack.uuid)?.flags?.spycraft2?.attackContext?.calledShot
      : null;
    const assumes = called
      ? loc`Applies the damage as shown: a Called Shot ignores the target's armor DR (p.355), other DR counts, no more boosts. To change that, use Apply damage to a target.`
      : loc`Applies the rolled damage as the card shows it, with the target's armor and no further boost. To change any of that, use Apply damage to a target.`;
    if (
      targeted.length > 1 &&
      // A card for a miss is reviewed in the dialog, never applied to every target in one press.
      attack?.attackResolution?.hit !== false &&
      !targeted.some(target => missConcern(message, target.uuid))
    ) {
      // The recipients are fixed when the card is drawn and named on it: a target changed since does not join.
      const recipients = [...targeted];
      controls.push({
        label: applyDamageLabel(amount, loc`${recipients.length} targets`),
        key: "applyEach",
        hint: `${loc`Apply ${amount} damage to each of: ${recipients.map(targetLabel).join(", ")}.`} ${assumes}`,
        ...(!hasBatchPrimary ? { emphasis: "primary" } : {}),
        run: () => applyDamageToEach(message, recipients)
      });
    } else if (
      named &&
      // A card rolled for an attack that missed is not applied in one press: the dialog says why first.
      attack?.attackResolution?.hit !== false &&
      !applied.some(entry => entry.targetUuid === named.uuid) &&
      (named.isOwner || gcAvailable()) &&
      // Damage rolled from the weapon row has no source attack: the newest attack on this target is checked instead.
      !missConcern(message, named.uuid)
    )
      controls.push({
        label: applyDamageLabel(amount, targetLabel(named), { request: !named.isOwner }),
        hint: assumes,
        ...(!hasBatchPrimary ? { emphasis: "primary" } : {}),
        // Its own key, so a decline of this one-press step leaves the full dialog offered.
        key: "applyNamed",
        run: () => applyDamage(message, quickApplyInput(message, named.uuid))
      });
    if (recordedHidden && gcAvailable() && !applied.length && attack?.attackResolution?.hit !== false)
      controls.push({
        label: applyDamageLabel(amount, loc`the attack's target`, { request: true }),
        hint: assumes,
        ...(!hasBatchPrimary ? { emphasis: "primary" } : {}),
        run: () =>
          applyDamage(message, {
            ...quickApplyInput(message, recordedDamageTargetUuid(check)),
            hideTargetName: true
          })
      });
    // The hit's target is someone else's and no GC is online to apply it: the card says it waits, and choosing
    // another target is not offered as the next step, so the damage is never steered onto the player's own agent.
    const waitsForGC =
      !!named &&
      !named.isOwner &&
      !gcAvailable() &&
      targeted.length <= 1 &&
      !applied.some(entry => entry.targetUuid === named.uuid);
    // The recorded target is out of this player's sight and no GC is online: the damage waits for the GC.
    if (recordedHidden && !gcAvailable() && !game.user?.isGM && !applied.length)
      controls.push({
        label: loc`Waits for the GC to apply`,
        disabled: loc`No GC is online to apply damage to the character this attack hit. It can be applied once a GC joins.`,
        run: () => null
      });
    if (waitsForGC)
      controls.push({
        label: loc`Waits for the GC: ${amount} to ${targetLabel(named)}`,
        disabled: loc`No GC is online to apply damage to a character you do not own. It can be applied once a GC joins.`,
        run: () => null
      });
    controls.push({
      label: applied.length ? loc`Apply to another target…` : loc`Apply damage to a target…`,
      hint: loc`Choose a target and apply this damage to it`,
      // With no known target to apply to in one press, choosing one is the card's next step.
      ...(!applied.length &&
      !waitsForGC &&
      !(recordedHidden && !gcAvailable()) &&
      !controls.some(control => control.emphasis === "primary")
        ? { emphasis: "primary" }
        : {}),
      run: () => applyDamage(message)
    });
    if (
      game.user?.isGM &&
      /\bBLS\b/.test(check.weaponQualities ?? "") &&
      (!mapAvailable() || !stagedType(damageFacts(message).profile.type))
    )
      controls.push({
        label: loc`Apply blast to all caught`,
        hint: loc`Apply the blast to everyone caught in it, by distance from the centre`,
        run: () => applyBlast(message)
      });
    controls.push(...ouchInjuryControls(message, check));
    if (
      game.user?.isGM &&
      targetChoices().actors.some(actor => damageApplications(actor)[damageApplicationKey(check, message.id)])
    )
      controls.push({ label: loc`GC: review target application`, run: () => reviewTargetDamageDialog(message) });
    return controls;
  }
});

export async function reviewTargetDamageDialog(message) {
  const check = message.flags?.spycraft2 ?? {},
    key = damageApplicationKey(check, message.id);
  const actors = targetChoices().actors.filter(actor => actor.isOwner && damageApplications(actor)[key]);
  if (!actors.length) return refuse(loc`This damage has no target application card to review.`);
  const components = actors
    .flatMap(actor =>
      Object.entries(damageApplications(actor)[key].components ?? {}).map(
        ([type, component]) =>
          `<li>${esc(actor.name)}: ${esc(typeLabel(type))} — ${esc(component.state === "posted" ? loc`Save or immunity report delivered; check its outcome.` : loc`Delivery interrupted; check whether a save was rolled.`)}${component.messageUuid ? ` @UUID[${esc(component.messageUuid)}]` : ""}</li>`
      )
    )
    .join("");
  const input = await systemDialog.input({
    window: { title: loc`Review target damage` },
    position: { width: 560 },
    rejectClose: false,
    content: fieldsMarkup([
      {
        note: loc`Check the target's health, saves, conditions and reports first. Keep effects without replaying dice; release only if none happened. Saved Undo data can restore.`
      },
      raw(components ? `<ul>${components}</ul>` : ""),
      {
        select: "targetUuid",
        label: loc`Target`,
        optionsHtml: raw(
          actors
            .map(
              actor =>
                `<option value="${esc(actor.uuid)}">${esc(actor.name)} (${esc(damageApplications(actor)[key].state)})</option>`
            )
            .join("")
        )
      },
      raw(
        `<label>${loc`Decision`} <select name="decision"><option value="keep">${loc`Keep effects; restore saved Undo note`}</option><option value="release">${loc`Verified no effects or dice; allow same result again`}</option></select></label>`
      ),
      { check: "confirmedNoEffects", label: loc`Verified that no effects or dice occurred` },
      raw(`<label>${loc`What actually happened`} <textarea name="note" required></textarea></label>`)
    ]),
    ok: { label: loc`Record review` },
    // A missing note or tick keeps the dialog open on that field.
    validate: values =>
      !String(values.note ?? "").trim()
        ? { reason: loc`Write what actually happened.`, field: "note" }
        : values.decision === "release" && values.confirmedNoEffects !== true
          ? { reason: loc`Tick the box to release: no effects or dice occurred.`, field: "confirmedNoEffects" }
          : null
  });
  if (!input) return null;
  const actor = actors.find(a => a.uuid === input.targetUuid);
  if (!actor) return null;
  const row = await reviewDamageApplication(actor, key, input);
  if (input.decision === "keep" && row.undoEntry)
    return postUndo(row.label ?? loc`Reviewed damage application`, [row.undoEntry], {
      damageCard: { messageId: message.id, targetUuid: actor.uuid },
      resultCards: row.resultCards,
      damageApplicationUndo: { actorUuid: actor.uuid, key, attempt: row.attempt }
    });
  return true;
}

/**
 * Attack cards drawn before the scene was ready could not measure the cover between the two tokens, so their Resolve
 * label left it out. Once the canvas is ready, the unresolved attack cards are drawn again with the cover counted.
 */
export function installCoverLabelRefresh() {
  Hooks.on("userConnected", () => {
    for (const message of game.messages ?? [])
      if (["queued", "failed"].includes(message.flags?.spycraft2?.coverRequest?.state)) redrawDrawnCard(message);
  });
  // An attack's cover review changes what its damage cards offer ("Damage the cover first", then what gets
  // through): those cards are drawn again whenever the attack card's cover state changes.
  Hooks.on("updateChatMessage", (message, changed) => {
    const flags = changed?.flags?.spycraft2;
    if (
      !flags ||
      ![
        "coverInterception",
        "coverAwaiting",
        "-=coverAwaiting",
        "criticalSuccess",
        "criticalActivation",
        "criticalShotApplied"
      ].some(key => key in flags)
    )
      return;
    for (const other of [...(game.messages ?? [])].slice(-50)) {
      if (other.flags?.spycraft2?.sourceAttack?.uuid !== message.uuid) continue;
      try {
        ui.chat?.updateMessage?.(other);
      } catch {
        // A card that cannot be drawn again keeps its buttons until the chat is next drawn.
      }
    }
  });
  // What the cover review let through, beside the rolled total (module/rolls/damage-results.mjs).
  Hooks.on("renderChatMessageHTML", (message, html) => renderAfterCover(message, html, coverOutcomeOf));
  Hooks.on("canvasReady", () => {
    for (const message of [...(game.messages ?? [])].slice(-30)) {
      const check = message.flags?.spycraft2;
      if (check?.checkKind !== "attack" || check.resolved || check.attackResolution) continue;
      try {
        ui.chat?.updateMessage?.(message);
      } catch {
        // A card that cannot be drawn again keeps its first label.
      }
    }
  });
}

// A card drawn before the canvas was ready (a reload) read the scene without its tokens: once it is, the system's
// cards in the log are drawn again, so their target lists and repair buttons match the map.
globalThis.Hooks?.once?.("canvasReady", () => {
  for (const node of globalThis.document?.querySelectorAll?.(".chat-message[data-message-id]") ?? []) {
    const message = globalThis.game?.messages?.get?.(node.dataset.messageId);
    if (message?.flags?.spycraft2) globalThis.ui?.chat?.updateMessage?.(message);
  }
});

const queuedAttackRedraws = new Set();

/**
 * Redraw only the affected source attack card when one of its damage cards is posted, updated
 * (apply, Undo all, single-hit Undo, supersede), or deleted. Coalesced per attack message ID.
 */
export function redrawAttackForDamageCard(message, changed = null) {
  const check = message?.flags?.spycraft2;
  if (check?.checkKind !== "damage") return false;
  const source = check.sourceAttack?.uuid;
  if (!source) return false;
  if (changed !== null) {
    const flags = changed?.flags?.spycraft2;
    if (!flags || typeof flags !== "object" || Object.keys(flags).length === 0) return false;
  }
  const id = String(source).split(".").pop();
  if (!id || queuedAttackRedraws.has(id)) return false;
  const attack = globalThis.game?.messages?.get?.(id);
  if (!attack) return false;
  queuedAttackRedraws.add(id);
  queueMicrotask(() => {
    queuedAttackRedraws.delete(id);
    const live = globalThis.game?.messages?.get?.(id) ?? attack;
    redrawDrawnCard(live);
    const liveCheck = live?.flags?.spycraft2;
    if (Number(liveCheck?.attackResolution?.hits) > 1) {
      const batchHits = batchDamageHits(live, liveCheck, globalThis.game?.messages ?? []);
      for (const hit of batchHits.slice(-2)) {
        if (hit.card?.id && hit.card.id !== message.id) redrawDrawnCard(hit.card);
      }
    }
  });
  return true;
}

// A damage card counts against its attack card's hits and applied state: redraw only that attack card
// whenever a damage card posts, updates (apply / Undo all / single-hit Undo), or is deleted.
globalThis.Hooks?.on?.("createChatMessage", message => redrawAttackForDamageCard(message));
globalThis.Hooks?.on?.("updateChatMessage", (message, changed) => redrawAttackForDamageCard(message, changed));
globalThis.Hooks?.on?.("deleteChatMessage", message => redrawAttackForDamageCard(message));

rollPipeline.register({
  id: "electricalOutcome",
  kinds: ["save"],
  order: 9770,
  chatControls({ actor, message, check }) {
    if (!actor?.isOwner || !check.electricalOutcome || check.electricalOutcome.state === "complete" || check.superseded)
      return null;
    return [
      {
        label: loc`Finish applying electrical effects`,
        emphasis: "primary",
        hint: check.electricalOutcome.reason || loc`Apply nausea and the electrical Count loss from this failed save.`,
        run: () => applyElectricalOutcome(actor, message)
      }
    ];
  }
});

const queuedTargetRefresh = new Set();
function refreshTargetDamageCards(actor) {
  if (!actor?.uuid || queuedTargetRefresh.has(actor.uuid)) return;
  queuedTargetRefresh.add(actor.uuid);
  queueMicrotask(() => {
    queuedTargetRefresh.delete(actor.uuid);
    for (const message of [...(globalThis.game?.messages ?? [])].slice(-100)) {
      const check = message.flags?.spycraft2;
      const target =
        check?.checkKind === "attack"
          ? check.attackResolution?.targetUuid || check.attackContext?.targetActorUuid
          : check?.checkKind === "damage"
            ? recordedDamageTargetUuid(check)
            : "";
      if (target === actor.uuid) Promise.resolve(globalThis.ui?.chat?.updateMessage?.(message)).catch(() => {});
    }
  });
}

/** Redraw only cards flagged `targetNameHidden` for `actor` when its hidden state changes. */
export function refreshFlaggedHiddenTargetCards(actor) {
  if (!actor?.uuid) return;
  for (const message of [...(globalThis.game?.messages ?? [])].slice(-100)) {
    const check = message.flags?.spycraft2;
    const matches =
      check?.checkKind === "attack"
        ? isAttackTargetHidden(check) &&
          (check.attackResolution?.targetUuid || check.attackContext?.targetActorUuid) === actor.uuid
        : check?.checkKind === "damage"
          ? appliedDamageEntries(check).some(entry => entry?.targetNameHidden && entry.targetUuid === actor.uuid)
          : check?.checkKind === "note" && check.damageReport
            ? check.targetNameHidden === true && check.actorUuid === actor.uuid
            : check?.undo
              ? check.undo.targetNameHidden === true &&
                (check.undo.damageCard?.targetUuid === actor.uuid ||
                  (check.undo.entries ?? []).some(entry => entry?.uuid === actor.uuid))
              : false;
    if (matches) Promise.resolve(globalThis.ui?.chat?.updateMessage?.(message)).catch(() => {});
  }
}
globalThis.Hooks?.on?.("updateActor", refreshTargetDamageCards);
globalThis.Hooks?.on?.("updateToken", (tokenDoc, changed) => {
  if (changed?.hidden === undefined) return;
  const actor = tokenDoc?.actor;
  if (actor) refreshFlaggedHiddenTargetCards(actor);
});
globalThis.Hooks?.on?.("updateCombatant", (combatant, changed) => {
  if (changed?.hidden === undefined) return;
  const actor = combatant?.actor;
  if (actor) refreshFlaggedHiddenTargetCards(actor);
});
for (const hook of ["createActiveEffect", "updateActiveEffect", "deleteActiveEffect"])
  globalThis.Hooks?.on?.(hook, effect => refreshTargetDamageCards(effect.parent));

// A player whose agent the GC damages hears it on their own screen: the sheet's numbers change silently otherwise.
globalThis.Hooks?.on?.("preUpdateActor", (actor, changed, options) => {
  const vitality = foundry.utils.getProperty(changed, "system.vitality.value");
  const wounds = foundry.utils.getProperty(changed, "system.wounds.value");
  if (vitality === undefined && wounds === undefined) return;
  options.spycraft2Health = { vitality: actor.system?.vitality?.value, wounds: actor.system?.wounds?.value };
});
globalThis.Hooks?.on?.("updateActor", (actor, _changed, options, userId) => {
  const before = options?.spycraft2Health;
  if (!before || userId === globalThis.game?.user?.id || globalThis.game?.user?.isGM || !actor.isOwner) return;
  const vitality = Number(actor.system?.vitality?.value) || 0,
    wounds = Number(actor.system?.wounds?.value) || 0;
  const lost =
    Math.max(0, (Number(before.vitality) || 0) - vitality) + Math.max(0, (Number(before.wounds) || 0) - wounds);
  if (lost <= 0) return;
  const text = loc`${characterName(actor)} took ${lost} damage: ${vitality} vitality and ${wounds} wounds left.`;
  globalThis.ui?.notifications?.info?.(text);
  announce(text);
});
