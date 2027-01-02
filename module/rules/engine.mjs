import { campaignRules, campaignActionDice } from "./campaign-rules.mjs";
import { derivedMovementPlan } from "./derived-movement.mjs";
import { periodMoney } from "./period-money.mjs";
import { historicalCaliber } from "./gear-era.mjs";
import { applyGearRestrictions, gearRestrictionsInForce } from "./gear-restrictions.mjs";
import { standingStatus } from "./standing.mjs";
import { reviewContactPeople } from "./contact-people.mjs";
import { originRuleName, ruleName } from "./rule-name.mjs";
import { computeDrainedAgent } from "./drained.mjs";
import { classFeatureLevels, expertClassQualification } from "./class-features.mjs";
import { campaignCQBRange } from "./campaign-combat.mjs";
import { subplotPlan } from "./subplots.mjs";
import { crossroadsSessionPolicy } from "./crossroads-session.mjs";
import { skillPurchasePolicy } from "./skill-purchase-policy.mjs";
import { campaignAffiliationProblem } from "./campaign-affiliation.mjs";
import { purchasedFeatSources } from "./feat-purchase.mjs";
import { campaignPickCaliber } from "./campaign-gear.mjs";
import { startingAttributeReview } from "./starting-attributes.mjs";
import { modularCreationPlan } from "./modular-creation.mjs";
import { characterCampaignPolicy, CREATION_POLICY_KEYS } from "./creation-policy.mjs";
import {
  campaignAttributeLevels,
  campaignFeatCount,
  campaignProficiencyCount,
  campaignInterestCount,
  campaignFeatSlots,
  campaignVitalityDie,
  campaignXP
} from "./campaign-creation.mjs";
import { powerStanceBonus } from "./power-stance.mjs";
import { sideStanceDefensePenalty } from "./side-stance.mjs";
import { cheapShotPenalty, cheapShotRecords, cheapShotSpeedPenalty } from "./cheap-shot-effects.mjs";
import { readiedDisarmWeapons } from "./disarm-response.mjs";
import { readiedGuardWeapons } from "./guard.mjs";
import { polearmDefensePlan } from "./polearm-defense.mjs";
import { knifeBasicsPlan } from "./knife-basics.mjs";
import { swordBasicsPlan } from "./sword-basics.mjs";
import { preparedBerserkerRageState } from "./berserker.mjs";
import { favoredGearState, featPossessionWarnings } from "./favored-gear.mjs";
import { favoredGearAccess } from "./favored-gear-session.mjs";
import { duelingAllDodge } from "./dueling-basics.mjs";
import { fightDefensivelyState } from "./fight-defensively.mjs";
import { notTheFaceDR } from "./not-the-face.mjs";
import { underminedState } from "./taunt.mjs";
import { PERSONAL_LIEUTENANT, lieutenantReview, lieutenantAdvancement } from "./companions.mjs";
import { activeIdentity, identityReview, professionFocusesWithIdentity } from "./flawless-identity.mjs";
import { intenseStanceState } from "./intense-stance.mjs";
import { attributeDamageState } from "./attribute-damage.mjs";
import { candidatePlan } from "./candidate.mjs";
import { toolShedKitState } from "./tool-shed.mjs";
import { CONTACT_FEATS, contactFeatGrants, networkingContactFeatGrants } from "./contact-feats.mjs";
import { bloodstainDefensePlan } from "./appearance.mjs";
import { dartingStyleState } from "./darting-state.mjs";
import { superiorCoverState } from "./superior-cover.mjs";
import { readiedRangedWeapons, readiedMeleeWeapons } from "./readied-weapons.mjs";
import { twoWeaponStyleState } from "./two-weapon-state.mjs";
import { totalDefenseState } from "./total-defense.mjs";
import { combatMovementRules } from "./combat-movement.mjs";
import { combatExpertiseState } from "./combat-expertise.mjs";
import { armorTrainingRules, armorTrainingDRForAttack } from "./armor-training.mjs";
import { shakenRules, shakenStateFromContext } from "./shaken.mjs";
import { skillBonusCondition, skillConditionCheckPenaltyEntries, skillConditionEntries } from "./skill-conditions.mjs";
import { skillPenaltyEntries, skillPenaltyValue, intrinsicSkillPenaltyDelta } from "./skill-penalties.mjs";
import { stackedBonuses } from "./knowledge.mjs";
import { adrenalineSource } from "./adrenaline.mjs";
import { unrestrictedBonusPools } from "./bonus-pools.mjs";
import { drunkRepositionHistory } from "./condition-movement.mjs";
import { fatigueApplicationHistory, fatigueRestStatus } from "./fatigue.mjs";
import { uncannyDodgePlan, evasionPlan } from "./defense.mjs";
import { mentalLeapState } from "./mental-leap.mjs";
import {
  attributeCollapsePlan,
  attributeDefensePlan,
  conditionRollPenalties,
  conditionSkillPenalty,
  conditionAbilityPenalty,
  sickenedPenalty
} from "./attributes.mjs";
import { assistantGroupStatus } from "./summoned-assistants.mjs";
import { fleetSpeedPlan, burrowCapabilities } from "./environment.mjs";
import { ammunitionConfiguration } from "./ammunition.mjs";
import { characterSurvivalStats } from "./terrain.mjs";
import { baseSensoryRanges } from "./senses.mjs";
import { extraGearCategory } from "./feats.mjs";
import { sneakAttackCapacity } from "./sneak-attack.mjs";
import { eagleEyeState, sniperMagicTouchBonus } from "./sniper.mjs";
import { markPrerequisiteBonus } from "./marks.mjs";
import { classGearWarnings } from "./class-gear.mjs";
import {
  missionCaliberOptions,
  missionCaliberMatches,
  campaignMissionBonusPicks,
  pickCategory
} from "./mission-gear.mjs";
import { isResourceLock } from "./resource-locks.mjs";
import { improvedFortuneBonus, actionDieAwardSummary } from "./action-dice.mjs";
import {
  currentReserves,
  reserveAllocations,
  managedAcquisition,
  hasProcure,
  commonItemBundles,
  commonItemsUsed
} from "./gear-acquisition.mjs";
import { deathThreshold, activeDefenseBoost, activeFortunesOfWar, recoveryRatePlan } from "./health.mjs";
import { weaponSpecialist } from "./weapon-specialist.mjs";
import {
  temporaryFeatActive,
  sameFeatSelection,
  distinctFeatChoice,
  selfGrantedTemporaryFeat
} from "./temporary-feats.mjs";
import { skillFeatRules, limitedUseAbilities } from "./limited-uses.mjs";
import { inheritedClassFeatures } from "./inherited-classes.mjs";
import { classFeatSources, featAcquisition, historicalFeatEligibility } from "./feat-acquisition.mjs";
import { isCareerZeroCreation, featAcquisitionLevel } from "./career-zero.mjs";
/**
 * Spycraft 2.0 character engine: derives an agent's modifiers and final totals from its build choices.
 *
 * Pure functions: no Foundry globals, so the engine can be unit-tested in Node.
 * `computeAgent(system, items, cfg)` mutates `system` (an AgentData instance or plain object)
 * by adding derived values.
 */
import { resolveClassSkillSelections, orderedClassChoices } from "./class-skills.mjs";
import { agingEffects } from "./bio.mjs";
import { evaluate, stepLookup } from "./formula.mjs";
import { checkPrerequisites } from "./prerequisites.mjs";
import { resolveOriginChoices } from "./origins.mjs";
import { resolveFeatChoices } from "./feats.mjs";
import {
  armorTotals,
  loadTotals,
  possessionBudget,
  gearSourceKind,
  isAmmunitionItem,
  wealthPossessionIneligible,
  armorGrantStatus,
  bigStickStatus,
  bigStickMatches
} from "./gear.mjs";
import { proficiencyTotals, focusTotals, contactChoices } from "./training.mjs";
import { purchasedSkillRanks, availableSkillPoints } from "./checks.mjs";
import { countNoun, loc } from "../i18n.mjs";

const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"];
/**
 * Attributes that a named action's check uses and the skill's own list lacks: Diversion is Bluff with Dex and Joint
 * Action is Tactics with Int (p.357). Each gets a row in the skill's `checkTotals` so the check can be worked out.
 * tools/test-skill-check-attributes.mjs fails when a check added at run time needs a row that is missing here.
 */
export const ACTION_CHECK_ABILITIES = { bluff: ["dex"], tactics: ["int"] };
const GEAR = ["R", "T", "V", "S", "G", "W", "E"];
/** The categories' names, for messages a player reads (a letter alone means nothing to them). */
const gearName = key =>
  ({
    R: loc`Resources`,
    T: loc`Tradecraft`,
    V: loc`Vehicles`,
    S: loc`Security`,
    G: loc`Gadgets`,
    W: loc`Weapons`,
    E: loc`Electronics`
  })[key] ?? key;
const mod = score => Math.floor((score - 10) / 2);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const miscActionDice = sys => sys.misc?.actionDice ?? 0;
const norm = s =>
  String(s ?? "")
    .trim()
    .toLowerCase();

/** Accumulates bonus values by target. */
class Bonuses {
  constructor() {
    this.map = new Map();
    this.sources = new Map();
    this.entries = new Map();
    this._state = new Map();
  }
  add(target, value, source, type = "") {
    if (!target || !value) return;
    let st = this._state.get(target);
    if (!st) {
      st = { entries: [], unnamedTotal: 0, unnamedSources: [], typed: null };
      this._state.set(target, st);
      this.entries.set(target, st.entries);
    }
    const entry = { source, value, type };
    st.entries.push(entry);
    if (!type || type === "unnamed" || type === "dodge") {
      st.unnamedTotal += value;
      if (source) st.unnamedSources.push({ source, value });
      if (!st.typed) {
        this.map.set(target, st.unnamedTotal);
        this.sources.set(target, st.unnamedSources);
        return;
      }
    } else {
      if (!st.typed) st.typed = new Map();
      let slot = st.typed.get(type);
      if (!slot) {
        slot = { pos: null, neg: null };
        st.typed.set(type, slot);
      }
      if (value > 0) {
        if (!slot.pos || value > slot.pos.value) slot.pos = entry;
      } else if (value < 0) {
        if (!slot.neg || value < slot.neg.value) slot.neg = entry;
      }
    }
    let total = st.unnamedTotal;
    const activeSources = st.unnamedSources.slice();
    for (const slot of st.typed.values()) {
      if (slot.pos) {
        total += slot.pos.value;
        if (slot.pos.source) activeSources.push({ source: slot.pos.source, value: slot.pos.value });
      }
      if (slot.neg) {
        total += slot.neg.value;
        if (slot.neg.source) activeSources.push({ source: slot.neg.source, value: slot.neg.value });
      }
    }
    this.map.set(target, total);
    this.sources.set(target, activeSources);
  }
  get(target) {
    return this.map.get(target) ?? 0;
  }
  /** Sum of every target starting with prefix, keyed by remainder. */
  group(prefix) {
    const out = {};
    for (const [k, v] of this.map) if (k.startsWith(prefix)) out[k.slice(prefix.length)] = v;
    return out;
  }
}

const LEVEL_ZERO_VITALITY = 6;
const interestTableCache = new WeakMap();
function interestTablesFor(interests) {
  let cached = interestTableCache.get(interests);
  if (!cached) {
    cached = {
      base: interests.map(r => [r[0], r[1]]),
      talent: interests.map(r => [r[0], r[2]]),
      spec: interests.map(r => [r[0], r[3]])
    };
    interestTableCache.set(interests, cached);
  }
  return cached;
}

function indexBonusesByTarget(sourceList) {
  const byTarget = new Map();
  for (const source of sourceList) {
    for (const b of source.bonuses) {
      if (!b.target) continue;
      let list = byTarget.get(b.target);
      if (!list) {
        list = [];
        byTarget.set(b.target, list);
      }
      list.push({ source, b });
    }
  }
  return byTarget;
}

function cloneBaseSystem(sys, baseClone) {
  const cloned = sys.toObject ? sys.toObject() : structuredClone(baseClone ?? sys);
  return Object.assign(cloned, {
    usagePeriods: sys.usagePeriods,
    actorUuid: sys.actorUuid,
    sessionDiceReset: sys.sessionDiceReset,
    crossroadsSessionReviews: sys.crossroadsSessionReviews,
    worldTime: sys.worldTime,
    mentalLeapCombats: sys.mentalLeapCombats,
    conditionContext: sys.conditionContext
  });
}

/** Effective Lifestyle rank for wealth and prerequisite checks (Personal Lieutenants always have rank 0). */
function computeLifestyleRank(sys, B) {
  if (sys.companionOf?.feat === PERSONAL_LIEUTENANT) return 0;
  return clamp(1 + B.get("lifestyle") + (sys.wealthAllocation?.lifestyle ?? 0), 1, 10);
}

/**
 * @param {object} sys     agent system data (mutated)
 * @param {object[]} givenItems { id, name, type, system } for every embedded item
 * @param {object} cfg     CONFIG.SPYCRAFT
 */
export function computeAgent(sys, givenItems, cfg, options = {}) {
  if (options.drained) sys.drainedBenefitPolicy = options.drained;
  else delete sys.drainedBenefitPolicy;
  if (options.drained?.levels && !options.drainedProjection)
    return computeDrainedAgent(sys, givenItems, cfg, options, computeAgent);
  if (!options.drainedProjection) delete sys.drainedState;
  let baseClone = options._baseClone;
  if (
    !baseClone &&
    !sys.toObject &&
    !options._skipSubSystems &&
    givenItems.some(i => i.type === "feat" && (i.system?.featKind === "temporary" || i.system?.featKind === "virtual"))
  ) {
    baseClone = structuredClone(sys);
  }
  const internalOptions = options._internalCaches
    ? baseClone && !options._baseClone
      ? { ...options, _baseClone: baseClone }
      : options
    : {
        ...options,
        ...(baseClone ? { _baseClone: baseClone } : {}),
        _internalCaches: true,
        _stageBaseCache: new Map(),
        _classRowByLevel: new Map()
      };
  const state = { sys, givenItems, cfg, options: internalOptions };
  startPass(state);
  deriveCareerLevels(state);
  collectBonusSources(state);
  deriveAttributes(state);
  deriveSkillRanks(state);
  deriveFeatList(state);
  deriveOtherBonuses(state);
  deriveFocusesForPrereqs(state);
  sys.wealth = {
    lifestyle: { rank: computeLifestyleRank(sys, state.B) }
  };
  return settlePrerequisites(state);
}

const PREREQ_FEEDBACK_TARGETS =
  /^(?:abilities|prof|forte|focus|base|baseDefense|wealth|lifestyle|sneakAttack|featSlots|skillPoints|discountedSkillRanks|classSkillPicks)\b|^skills\.[^.]+\.(?:maxRanks|classSkill)$/;
const PREREQ_FEEDBACK_FEATS = new Set([
  "mark of conflict",
  "mark of strife",
  "mark of turmoil",
  "ambush basics",
  "ambush supremacy",
  "dirty fighting supremacy",
  "vital points supremacy",
  "wolfpack mastery",
  "wolfpack supremacy",
  "snake strike",
  "unlocked potential",
  "candidate",
  "training",
  "flawless identity",
  "well-funded",
  "career agent",
  "extra gear",
  "talented",
  "weapon focus",
  "gorgeous",
  "the look",
  "simply irresistible"
]);

function hasFeatTreePrereq(node) {
  if (!node) return false;
  if (node.type === "featTree") return true;
  if (Array.isArray(node.of)) return node.of.some(hasFeatTreePrereq);
  return false;
}

function collectReferencedFeatNames(node, out) {
  if (!node) return;
  if ((node.type === "feat" || node.type === "featChoice") && node.name) out.add(norm(node.name));
  if (Array.isArray(node.of)) for (const c of node.of) collectReferencedFeatNames(c, out);
}

function hasFeatPrereqCycle(feats) {
  const byName = new Map();
  for (const f of feats) {
    const key = norm(ruleName(f));
    let list = byName.get(key);
    if (!list) byName.set(key, (list = []));
    list.push(f);
  }
  const deps = new Map();
  for (const f of feats) {
    const names = new Set();
    collectReferencedFeatNames(f.system.prerequisites, names);
    const edges = [];
    for (const name of names) {
      const targets = byName.get(name);
      if (targets) edges.push(...targets);
    }
    deps.set(f.id, edges);
  }
  const state = new Map();
  const visit = f => {
    const s = state.get(f.id);
    if (s === 1) return true;
    if (s === 2) return false;
    state.set(f.id, 1);
    for (const next of deps.get(f.id) ?? []) if (visit(next)) return true;
    state.set(f.id, 2);
    return false;
  };
  return feats.some(visit);
}

function featPrereqsMetBySeed(node, names, choices, inAny = false) {
  if (!node) return true;
  switch (node.type) {
    case "all":
      return Array.isArray(node.of) && node.of.every(c => featPrereqsMetBySeed(c, names, choices, inAny));
    case "any":
      return Array.isArray(node.of) && node.of.some(c => featPrereqsMetBySeed(c, names, choices, true));
    case "feat":
      return names.has(norm(node.name));
    case "featChoice":
      return (
        names.has(norm(node.name)) &&
        choices.some(f => norm(ruleName(f)) === norm(node.name) && norm(f.system?.choice) === norm(node.choice))
      );
    case "featTree":
    case "never":
    case "unknown":
      return false;
    default:
      return !inAny;
  }
}

function featCanAffectPrereqs(f, cfg) {
  const rn = norm(ruleName(f));
  if (PREREQ_FEEDBACK_FEATS.has(rn)) return true;
  if (f.system?.choice) return true;
  const ruleDef = cfg?.tables?.featRules?.[ruleName(f)];
  if (ruleDef?.choice && /prof|focus|skill|abilit|virtual|slot|lifestyle/i.test(JSON.stringify(ruleDef))) return true;
  for (const b of f.system.bonuses ?? []) {
    if (PREREQ_FEEDBACK_TARGETS.test(b?.target ?? "")) return true;
  }
  return false;
}

/**
 * Topologically seed Pass 0 with legal, cycle-free feats that cannot feed back into non-feat prerequisites.
 * When any owned feat has a `featTree` prerequisite (which can self-qualify via its own tree count), fall back to
 * grants-only initialization so the exact least fixed point is preserved for temporary and acquisition-gated feats.
 */
function seedInitialActiveFeats(items, legalFeatIds, cfg) {
  const feats = items.filter(i => i.type === "feat" && legalFeatIds.has(i.id));
  const seed = new Set();
  const seedNames = new Set();
  const seedChoices = [];
  const addToSeed = f => {
    seed.add(f.id);
    seedNames.add(norm(ruleName(f)));
    seedChoices.push(f);
  };
  for (const f of feats) {
    if (f.system.granted && f.system.featKind !== "temporary") addToSeed(f);
  }
  if (
    feats.some(
      f =>
        hasFeatTreePrereq(f.system.prerequisites) ||
        (!seed.has(f.id) && featCanAffectPrereqs(f, cfg) && f.system.prerequisites)
    ) ||
    hasFeatPrereqCycle(feats)
  )
    return seed;
  const candidates = feats.filter(f => {
    if (seed.has(f.id)) return false;
    if (f.system.featKind === "virtual" || f.system.featKind === "temporary") return false;
    return !featCanAffectPrereqs(f, cfg);
  });
  let progressed = true;
  while (progressed) {
    progressed = false;
    for (const f of candidates) {
      if (seed.has(f.id)) continue;
      if (featPrereqsMetBySeed(f.system.prerequisites, seedNames, seedChoices)) {
        addToSeed(f);
        progressed = true;
      }
    }
  }
  return seed;
}

/** Step 1: drop expired items, read conditions and decide which feats may contribute this pass. */
function startPass(state) {
  const { sys, givenItems, cfg, options } = state;
  sys.cheapShotActive = cheapShotRecords(sys).filter(r => !r.recovered);
  sys.cheapShotSpeedPenalty = cheapShotSpeedPenalty(sys);
  const allItems = givenItems
    .filter(i => !isResourceLock(i))
    .map(item => {
      if (!["weapon", "armor", "gear"].includes(item.type)) return item;
      const reason = favoredGearAccess(sys, item.uuid, item.system);
      return reason ? { ...item, system: { ...item.system, favoredGearUnavailableReason: reason } } : item;
    });
  const items = allItems.filter(i => !toolShedKitState(sys, i).expired);
  if (sys.shakenState?.sourceKind !== "effects") sys.shakenState = shakenStateFromContext(sys.conditionContext);
  const shaken = shakenRules(sys);
  sys.shakenRules = shaken;
  const T = cfg.tables;
  if (Object.hasOwn(options, "creationPolicy")) {
    if (options.creationPolicy) sys.creationPolicy = options.creationPolicy;
    else delete sys.creationPolicy;
  }
  const creationPolicy = characterCampaignPolicy(
    sys,
    options.campaignEffects ?? sys.campaignEffects ?? campaignRules(),
    sys.creationPolicy
  );
  sys.campaignEffects = creationPolicy.effects;

  if (
    sys.creationPolicy ||
    creationPolicy.needsReview ||
    CREATION_POLICY_KEYS.some(k => Object.hasOwn(sys.campaignEffects, k))
  )
    sys.creationPolicyStatus = { recorded: creationPolicy.recorded, needsReview: creationPolicy.needsReview };
  else delete sys.creationPolicyStatus;
  if (Object.hasOwn(options, "featPurchases")) {
    if (options.featPurchases && Object.keys(options.featPurchases).length) sys.featPurchases = options.featPurchases;
    else delete sys.featPurchases;
  }
  if (Object.hasOwn(options, "creationAttributes")) {
    if (options.creationAttributes) sys.creationAttributes = options.creationAttributes;
    else delete sys.creationAttributes;
  }
  if (Object.hasOwn(options, "modularTrade")) {
    if (options.modularTrade) sys.modularTrade = options.modularTrade;
    else delete sys.modularTrade;
  }
  sys.abilityIncreaseLevels = campaignAttributeLevels(sys.campaignEffects, cfg.abilityIncreaseLevels);
  const warnings = [...shaken.warnings];
  for (const conflict of options.campaignConflicts ?? [])
    warnings.push(
      loc`Campaign qualities ${conflict.qualities.join(", ")} conflict. Ask the GC which one applies before using their disputed benefits.`
    );
  // Only granted or presently qualified feats may contribute effects.
  // Starting from grants prevents a feat from satisfying its own requirements.
  const legalFeatIds = new Set(),
    featCounts = new Map(),
    featSelectionCounts = new Map();
  for (const feat of items.filter(i => i.type === "feat")) {
    const temporary = feat.system.featKind === "temporary",
      selfTemporary = temporary && selfGrantedTemporaryFeat(sys, feat);
    if (!temporaryFeatActive(sys, feat)) {
      warnings.push(loc`${feat.name}: temporary feat expired; remove it or retain it as a record.`);
      continue;
    }
    if (
      temporary &&
      items.some(
        other =>
          other.type === "feat" &&
          other.id !== feat.id &&
          norm(ruleName(other)) === norm(ruleName(feat)) &&
          (!selfTemporary || sameFeatSelection(feat, other, cfg)) &&
          other.system.featKind !== "temporary"
      )
    )
      continue;
    const key = norm(ruleName(feat)),
      count = featCounts.get(key) ?? 0;
    const definition = cfg.tables.featRules?.[ruleName(feat)];
    const repeatable = feat.system.repeatable || definition?.repeatable;
    const maximum = repeatable ? feat.system.maxSelections || definition?.maxSelections || Infinity : 1;
    featCounts.set(key, count + 1);
    const selectionKey = feat.system.repeatable || definition?.repeatable ? `${key}:${norm(feat.system.choice)}` : key,
      selectionCount = featSelectionCounts.get(selectionKey) ?? 0;
    featSelectionCounts.set(selectionKey, selectionCount + 1);
    if ((feat.system.ranks ?? 1) !== 1)
      warnings.push(loc`${feat.name}: feats have no ranks; record each permitted selection separately.`);
    if (
      count >= maximum ||
      (temporary && (selfTemporary ? (!repeatable || distinctFeatChoice(feat)) && selectionCount > 0 : count > 0))
    ) {
      warnings.push(
        `${feat.name}: ${temporary && selectionCount > 0 ? loc`duplicate temporary selection` : loc`exceeds the maximum of ${maximum} ${countNoun(maximum, loc`selection`, loc`selections`)}`}.`
      );
      continue;
    }
    if (
      (!feat.system.granted || feat.system.featKind === "temporary") &&
      featAcquisitionLevel(feat.system) > (sys.progression?.length ?? 0)
    ) {
      warnings.push(loc`${feat.name}: has not been acquired at this career level.`);
      continue;
    }
    legalFeatIds.add(feat.id);
  }
  const activeFeatIds = options.activeFeatIds
    ? new Set([...options.activeFeatIds].filter(id => legalFeatIds.has(id)))
    : seedInitialActiveFeats(items, legalFeatIds, cfg);
  /** Things still left to pick: { order, tab, text, always?, browse?, skillLevel? } */
  const todo = [];
  if ((sys.featTrades?.purchased ?? 0) !== 0 || (sys.featTrades?.modular ?? 0) !== 0) {
    const text = loc`Legacy feat trade counts need GC review against the original XP cards and Modular creation record; counters alone grant no choices.`;
    warnings.push(text);
    todo.push({ order: 21, tab: "feats", error: true, always: true, text });
  }
  if (creationPolicy.needsReview) {
    const text = loc`The GC must review which creation-only campaign qualities applied when this character was created.`;
    warnings.push(text);
    todo.push({ order: 1, always: true, error: true, tab: "main", text });
  }
  const affiliationProblem = campaignAffiliationProblem(sys, sys.campaignEffects);
  if (affiliationProblem) {
    warnings.push(affiliationProblem);
    todo.push({ order: 1, always: true, tab: "main", text: affiliationProblem });
  }
  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  // Table 1.3, with the growth season qualities applied (p.407).
  const levelRow = l => T.levels[clamp(l, 0, 20)];
  Object.assign(state, { allItems, items, shaken, T, warnings, legalFeatIds, activeFeatIds, todo, plural, levelRow });
}

/** Step 2: classes and career level. */
function deriveCareerLevels(state) {
  const { sys, cfg, items, warnings, activeFeatIds, todo } = state;
  const classItems = items.filter(i => i.type === "class");
  const classById = new Map(classItems.map(i => [i.system.identifier || i.name, i]));
  const progression = sys.progression ?? [];
  const level = progression.length;
  sys.level = level;
  sys.specialtyName = originRuleName(items.find(i => i.type === "origin" && i.system?.originType === "specialty"));
  sys.talentName = originRuleName(items.find(i => i.type === "origin" && i.system?.originType === "talent"));
  sys.activeFeatSelections = items
    .filter(i => i.type === "feat" && activeFeatIds.has(i.id))
    .map(i => ({ name: ruleName(i), choice: i.system.choice ?? "", tree: i.system.tree ?? "" }));
  sys.activeFeatNames = sys.activeFeatSelections.map(i => i.name);
  const favoredValidation = favoredGearState(sys, items);
  sys.favoredGear = favoredValidation;
  state.items = items.map(item => {
    const reason = favoredValidation.invalid?.[item.id ?? item._id];
    return reason ? { ...item, system: { ...item.system, favoredGearUnavailableReason: reason } } : item;
  });

  sys.details ??= {};
  sys.details.level = level;
  const classLevels = {};
  const classAtLevel = [];
  for (const entry of progression) {
    const ci = classById.get(entry.classId);
    classAtLevel.push(ci ?? null);
    if (!ci) {
      warnings.push(loc`Unknown class "${entry.classId}" in level progression.`);
      continue;
    }
    classLevels[entry.classId] = (classLevels[entry.classId] ?? 0) + 1;
  }
  sys.classLevels = classLevels;
  const inactiveExpertClasses = new Set(state.options.inactiveExpertClasses ?? []);
  sys.activeClassLevels = Object.fromEntries(
    Object.entries(classLevels).map(([id, levels]) => [id, inactiveExpertClasses.has(id) ? 0 : levels])
  );
  delete sys.crossroadsSession;
  if (sys.crossroadsTitle) {
    try {
      sys.crossroadsSession = crossroadsSessionPolicy(sys);
    } catch (error) {
      sys.crossroadsSession = { bonus: 0, nextBonus: 0, needsReview: true, problem: error.message };
    }
  }
  for (const ci of new Set(classAtLevel.filter(Boolean))) {
    const book = cfg.classFeatures?.[ci.system.identifier]?.classSkills;
    const own = ci.system.classSkills ?? [];
    if (!book) continue;
    const extra = own.filter(key => !book.includes(key)),
      missing = book.filter(key => !own.includes(key));
    if (extra.length || missing.length)
      warnings.push(
        loc`${ci.name}: its class skills differ from the book (${[...extra.map(k => `+${cfg.skills[k]?.name ?? k}`), ...missing.map(k => `−${cfg.skills[k]?.name ?? k}`)].join(", ")}). Use Review catalog updates on the Bio tab to restore them.`
      );
  }
  const coreItems =
    sys.companionOf?.feat === PERSONAL_LIEUTENANT
      ? []
      : [classAtLevel.find(item => item && !item.system.expert), classAtLevel.find(item => item?.system.expert)].filter(
          item => item && !inactiveExpertClasses.has(item.system.identifier || item.name)
        );
  sys.coreClassIds = [...new Set(coreItems.map(item => item.system.identifier || item.name))];
  const inherited = inheritedClassFeatures(items, progression, cfg);
  sys.inheritedClassChoices = inherited.entries.filter(entry => !inactiveExpertClasses.has(entry.ownerClass));
  sys.inheritedFeatureGrants = inherited.grants;
  warnings.push(...inherited.warnings);
  for (const text of inherited.pending) todo.push({ order: 21, tab: "classes", text });
  const purchased = purchasedFeatSources(sys.featPurchases, sys.level, cfg);
  warnings.push(...purchased.warnings);
  sys.featAcquisitionSources = [
    ...classFeatSources(items, progression),
    ...inherited.featSources,
    ...purchased.sources
  ];

  const base = { bab: 0, fort: 0, ref: 0, will: 0, defense: 0, initiative: 0, wealth: 0 };
  const gearBase = Object.fromEntries(GEAR.map(g => [g, 0]));
  const classesData = {};
  for (const [cid, lvl] of Object.entries(classLevels)) {
    const ci = classById.get(cid);
    const row = ci.system.table.find(r => r.level === lvl) ?? ci.system.table.at(-1) ?? {};
    for (const k of Object.keys(base)) base[k] += row[k] ?? 0;
    for (const g of GEAR) gearBase[g] += row[`gear${g}`] ?? 0;
    classesData[cid] = { levels: lvl, ...row };
    if (lvl > ci.system.table.length && ci.system.table.length)
      warnings.push(loc`${ci.name} has a maximum of ${ci.system.table.length} levels.`);
  }
  // Origin increases to base Defense also count for base-Defense prerequisites.
  for (const origin of items.filter(i => i.type === "origin")) {
    for (const bonus of origin.system.bonuses ?? []) {
      if (bonus.target === "baseDefense") base.defense += evaluate(bonus.value, { level });
    }
  }
  sys.base = base;
  for (const originType of ["talent", "specialty"]) {
    const count = items.filter(i => i.type === "origin" && i.system.originType === originType).length;
    if (count > 1) warnings.push(loc`Multiple ${originType}s attached (${count}); only one is permitted.`);
  }
  for (const originType of ["talent", "specialty"]) {
    if (!items.some(i => i.type === "origin" && i.system.originType === originType)) {
      todo.push({
        order: originType === "talent" ? 1 : 2,
        always: true,
        tab: "main",
        browse: { type: "origin", originType },
        text: loc`Choose a ${originType}.`
      });
    }
  }
  if (
    !level &&
    !(
      isCareerZeroCreation(sys) &&
      (sys.originOnlyCreation || lieutenantAdvancement(sys, sys.lieutenantOwner).level === 0)
    )
  )
    todo.push({
      order: 3,
      always: true,
      tab: "classes",
      browse: { type: "class", originType: "" },
      text: loc`Take a first class level.`
    });
  Object.assign(state, {
    classItems,
    classById,
    progression,
    level,
    classLevels,
    classAtLevel,
    coreItems,
    inherited,
    base,
    gearBase,
    classesData
  });
}

/** Step 3: collect every bonus source. */
function collectBonusSources(state) {
  const {
    sys,
    cfg,
    items,
    shaken,
    T,
    warnings,
    activeFeatIds,
    todo,
    plural,
    levelRow,
    classById,
    level,
    classLevels,
    inherited
  } = state;
  sys.conditionalSkillBonuses = [];
  sys.classOptionSelections = [];
  const sources = [];
  sys.conditionPenalties = conditionRollPenalties(sys);
  if (shaken.initiativePenalty)
    sources.push({
      name: shaken.label,
      rank: 1,
      bonuses: [
        { target: "initiative", value: String(shaken.initiativePenalty) },
        ...(shaken.reflexWillPenalty
          ? ["saves.ref", "saves.will"].map(target => ({ target, value: String(shaken.reflexWillPenalty) }))
          : [])
      ]
    });
  if (sys.conditionContext?.drunk === true)
    sources.push({
      name: "Drunk",
      rank: 1,
      bonuses: ["saves.ref", "saves.will", "initiative"].map(target => ({ target, value: "-2" }))
    });
  if (sys.conditionPenalties.sickened)
    sources.push({
      name: "Sickened",
      rank: 1,
      bonuses: [
        ...Object.keys(cfg.skills).map(key => ({ target: `skills.${key}.misc`, value: "-2" })),
        ...["knowledge", "saves.fort", "saves.ref", "saves.will"].map(target => ({ target, value: "-2" }))
      ]
    });
  // Rooted Stance (Spirit Basics, p.187): +1 to all saves while in the stance.
  if (sys.combatStance?.key === "rooted" && sys.activeFeatNames?.includes("Spirit Basics"))
    sources.push({
      name: "Rooted Stance",
      rank: 1,
      bonuses: ["saves.fort", "saves.ref", "saves.will"].map(target => ({ target, value: "1" }))
    });
  // Dueling Basics, p.178: +1 dodge against all attacks for the declared round when no opponent was chosen.
  if (duelingAllDodge(sys))
    sources.push({ name: "Dueling Basics", rank: 1, bonuses: [{ target: "defense", value: "1", bonusType: "dodge" }] });
  // Dueling Supremacy, p.178: +2 dodge bonus to Defense.
  if (sys.activeFeatNames?.includes("Dueling Supremacy"))
    sources.push({
      name: "Dueling Supremacy",
      rank: 1,
      bonuses: [{ target: "defense", value: "2", bonusType: "dodge" }]
    });
  if ((classFeatureLevels(sys).triggerman ?? 0) >= 8)
    sources.push({
      name: loc`Eye of the Storm (all attackers)`,
      rank: 1,
      bonuses: [{ target: "defense", value: "3", bonusType: "dodge" }]
    });
  // { name, bonuses, rank }
  sys.originEffects = [];
  const linkedSkillPairs = [];
  const featChoiceBonuses = new Map();
  for (const i of items) {
    if (i.type === "origin") {
      const selected = resolveOriginChoices(i, sys, items, cfg);
      warnings.push(...selected.warnings);
      sys.originEffects.push(...selected.notes);
      if (selected.pending.length)
        todo.push({ order: 4, always: true, tab: "main", text: `${i.name}: ${selected.pending.join("; ")}.` });
      sources.push({
        name: i.name,
        origin: true,
        bonuses: [...(i.system.bonuses ?? []), ...selected.bonuses],
        rank: 1,
        acquiredAtLevel: 0
      });
    } else if (i.type === "feat" && activeFeatIds.has(i.id)) {
      const selected = resolveFeatChoices(i, sys, items, cfg, activeFeatIds);
      warnings.push(...selected.warnings);
      if (selected.pending.length)
        todo.push({
          order: 42,
          tab: "feats",
          field: `item:${i.id}:system.choice`,
          text: `${i.name}: ${selected.pending.join("; ")}.`
        });
      featChoiceBonuses.set(i.id, selected.bonuses);
      linkedSkillPairs.push(
        ...selected.linkedSkills.map(skills => ({ skills, level: featAcquisitionLevel(i.system) }))
      );
      const known = ruleName(i),
        contactFeat = Object.hasOwn(CONTACT_FEATS, known);
      sources.push({
        name: i.name,
        ruleName: known,
        bonuses: [
          ...(i.system.bonuses ?? []).filter(b => !contactFeat || b.target !== "contacts"),
          ...(contactFeat ? [{ target: "contacts", value: "2" }] : []),
          ...selected.bonuses,
          ...(["Gorgeous", "Simply Irresistible"].includes(known)
            ? [{ target: "abilities.cha", value: "1" }]
            : known === "The Look"
              ? [{ target: "appearance", value: "1" }]
              : [])
        ],
        rank: 1,
        acquiredAtLevel: featAcquisitionLevel(i.system),
        candidate: known === "Candidate",
        fieldOfExpertise: i.system.choice === "Field of Expertise"
      });
    } else if (i.type === "class") {
      const cid = i.system.identifier || i.name;
      const lvl = classLevels[cid] ?? 0;
      if (!lvl) continue;
      if (cid === "scientist")
        for (const [milestone, field] of [
          [2, "phdSkill"],
          [11, "phdSkill1"],
          [19, "phdSkill2"]
        ]) {
          if (lvl < milestone) continue;
          const key = i.system[field];
          if (i.system.classSkills?.includes(key))
            sources.push({
              name: `Scientist Ph.D. (${key})`,
              classId: cid,
              requiredClassLevel: milestone,
              rank: 1,
              bonuses: [{ target: `skills.${key}.maxRanks`, value: "5", level: milestone }]
            });
          else
            todo.push({
              order: 21,
              tab: "classes",
              text: loc`Scientist: choose the Ph.D. class skill earned at class level ${milestone}.`
            });
        }
      if (cid === "virtuoso") {
        const key = i.system.keySkill;
        if (cfg.skills[key]) {
          if (cfg.skills[key].focus && !i.system.keyFocus)
            todo.push({ order: 21, tab: "classes", text: loc`Virtuoso: choose the key skill's focus.` });
          if (!i.system.professionFocus)
            todo.push({ order: 21, tab: "classes", text: loc`Virtuoso: choose the related Profession focus.` });
          const bonuses = [
            { target: `skills.${key}.classSkill`, value: "1" },
            { target: `skills.${key}.misc`, value: "2", bonusType: "insight" },
            { target: `skills.${key}.baseThreat`, value: "19" },
            { target: "skills.profession.misc", value: "2", bonusType: "insight" },
            { target: "skills.profession.baseThreat", value: "19" }
          ];
          if (sys.coreClassIds.includes("virtuoso"))
            bonuses.push({
              target: `skills.${key}.errorReductionZero`,
              value: "2",
              restrictedFocus: cfg.skills[key].focus ? i.system.keyFocus || "__unselected__" : null
            });
          if (lvl >= 6 && i.system.classSkills?.includes(i.system.phdSkill))
            bonuses.push({ target: `skills.${i.system.phdSkill}.maxRanks`, value: "5", level: 6 });
          sources.push({
            name: "Field of Expertise",
            bonuses,
            rank: 1,
            classId: cid,
            requiredClassLevel: 1,
            fieldOfExpertise: true
          });
          if (lvl >= 6 && !i.system.classSkills?.includes(i.system.phdSkill))
            todo.push({ order: 21, tab: "classes", text: loc`Virtuoso: choose the Ph.D. skill.` });
        } else
          todo.push({
            order: 21,
            tab: "classes",
            text: loc`Virtuoso: choose the key skill, its focus if applicable, and the related Profession focus.`
          });
      }
      sources.push({
        name: i.name,
        bonuses: (i.system.bonuses ?? []).filter(b => (b.level ?? 0) <= lvl),
        rank: 1,
        classId: cid,
        requiredClassLevel: 1
      });
      const lists = Object.fromEntries((i.system.choiceLists ?? []).map(L => [L.key, L]));
      let unpicked = 0;
      const selectedOptions = new Map();
      orderedClassChoices(i).forEach(({ slot, index: idx }) => {
        if (slot.level > lvl) return;
        if (
          cid === "soldier" &&
          slot.list === "weaponSpecialist" &&
          slot.level > 6 &&
          i.system.weaponSpecialist?.[slot.level]?.mode === "proficiency"
        )
          return;
        const pick = i.system.choices?.[idx];
        const options = lists[slot.list]?.options ?? [];
        const opt =
          pick === null || pick === undefined || pick === "" ? null : options.find(o => o.index === Number(pick));
        if (opt) {
          const list = lists[slot.list];
          const key = `${slot.list}:${opt.abilityId ?? opt.index}`;
          const taken = selectedOptions.get(key) ?? 0;
          const maximum = list.kind === "option" ? 1 : list.kind === "crossClass" ? (opt.maxSelections ?? 1) : Infinity;
          selectedOptions.set(key, taken + 1);
          if (taken >= maximum) {
            warnings.push(
              loc`${i.name}: ${opt.name} may be selected only ${maximum} ${countNoun(maximum, loc`time`, loc`times`)}.`
            );
            return;
          }
          if (list.kind === "crossClass" && (classLevels[opt.classId] ?? 0) >= opt.assumedClassLevel) {
            warnings.push(loc`${i.name}: replace ${opt.name}; class levels already grant it.`);
            return;
          }
          sys.classOptionSelections.push({ classId: cid, name: opt.name, level: slot.level });
          sources.push({
            name: `${i.name}: ${opt.name}`,
            legacyGroup: opt.abilityId === "Soldier:Armor use I" ? "armorUse" : null,
            bonuses: opt.bonuses ?? [],
            rank: 1,
            classId: cid,
            requiredClassLevel: slot.level
          });
        } else if (options.length) unpicked += 1;
      });
      if (unpicked)
        todo.push({
          order: 20,
          tab: "classes",
          text: loc`${i.name}: ${plural(unpicked, "class-ability choice")} to make.`
        });
    }
  }

  sys.actionDieDefense = activeDefenseBoost(sys);
  if (sys.actionDieDefense)
    sources.push({ name: loc`Action die Defense boost`, rank: 1, bonuses: [{ target: "defense", value: "2" }] });
  sources.push(...inherited.sources);
  const inheritedArmor = sys.inheritedClassChoices.filter(entry => entry.name === "Soldier: Armor use I").length;
  const inheritedWar = sys.inheritedClassChoices.filter(entry => entry.name === "Soldier: Fortunes of war I").length;
  const soldierLevel = classLevels.soldier ?? 0,
    counterLevel = classFeatureLevels(sys).counterterrorist ?? 0;
  const armorGrade = Math.min(
    Math.floor(soldierLevel / 4) + Math.floor(counterLevel / 4) + inheritedArmor,
    Math.max(soldierLevel ? 5 : 0, counterLevel ? 2 : 0, inheritedArmor ? 1 : 0)
  );
  const warGrade = Math.min(
    (soldierLevel >= 2 ? 1 : 0) + (soldierLevel >= 11 ? 1 : 0) + (soldierLevel >= 19 ? 1 : 0) + inheritedWar,
    soldierLevel ? 3 : inheritedWar ? 1 : 0
  );
  sys.uncannyDodge = uncannyDodgePlan(sys);
  sys.evasion = evasionPlan(sys);
  sys.legacyAbilities = {
    evasion: sys.evasion,
    uncannyDodge: sys.uncannyDodge,
    armorUse: { grade: armorGrade, freeArmorCaliber: armorGrade },
    fortunesOfWar: { grade: warGrade }
  };
  for (const source of sources) {
    const native = source.name === classById.get(source.classId)?.name;
    source.bonuses = source.bonuses.filter(
      b =>
        !(
          (source.legacyGroup === "armorUse" || (native && ["soldier", "counterterrorist"].includes(source.classId))) &&
          ["defenseArmor", "armorCheck"].includes(b.target)
        ) &&
        !(
          b.target === "naturalDR" &&
          ((native && source.classId === "soldier") || source.name.endsWith(": Soldier: Fortunes of war I"))
        )
    );
  }
  sources.push({
    name: loc`Armor Use (combined legacy grades)`,
    rank: 1,
    bonuses: [
      { target: "defenseArmor", value: String(armorGrade) },
      { target: "armorCheck", value: String(armorGrade ? 1 : 0) }
    ]
  });
  sys.fortunesOfWarActive = activeFortunesOfWar(sys);
  if (sys.fortunesOfWarActive)
    sources.push({
      name: loc`Fortunes of War (one-full-round boost)`,
      rank: 1,
      bonuses: [{ target: "naturalDR", value: String(warGrade) }]
    });
  sources.push({
    name: loc`Fortunes of War (combined legacy grades)`,
    rank: 1,
    bonuses: [{ target: "naturalDR", value: String(warGrade) }]
  });

  const tb = {
    t1: stepLookup(T.talentBonus.t1, level),
    t2: stepLookup(T.talentBonus.t2, level),
    t3: stepLookup(T.talentBonus.t3, level),
    interestBase: campaignInterestCount(
      level,
      stepLookup(
        T.interests.map(r => [r[0], r[1]]),
        level
      ),
      sys.campaignEffects
    ),
    interestTalent: stepLookup(
      T.interests.map(r => [r[0], r[2]]),
      level
    ),
    interestSpec: stepLookup(
      T.interests.map(r => [r[0], r[3]]),
      level
    )
  };
  const lr = levelRow(level);
  const historicalSources = sources.map(source => ({ ...source, bonuses: [...source.bonuses] }));
  const currentSources = sources.map(source =>
    source.classId && !classFeatureLevels(sys)[source.classId]
      ? { ...source, bonuses: source.bonuses.filter(bonus => bonus.target?.startsWith("featSlots.")) }
      : source
  );
  sys.earnedClassOptionSelections = sys.classOptionSelections;
  sys.classOptionSelections = sys.classOptionSelections.filter(selection => classFeatureLevels(sys)[selection.classId]);
  Object.assign(state, { sources: currentSources, historicalSources, linkedSkillPairs, tb, lr });
}

/** Step 4 (phase A): attributes, which later bonuses may depend on. */
function deriveAttributes(state) {
  const {
    sys,
    cfg,
    items,
    T,
    warnings,
    activeFeatIds,
    todo,
    plural,
    classItems,
    classById,
    progression,
    level,
    inherited,
    base,
    classesData,
    sources,
    historicalSources,
    tb
  } = state;
  const abilityBonus = new Bonuses(),
    nonCandidateBonus = new Bonuses(),
    originAbility = new Map();
  sys.unrestrictedBonusPools = unrestrictedBonusPools(sys);
  for (const pool of sys.unrestrictedBonusPools) if (pool.needsReview) warnings.push(pool.reason);
  sys.drunkRepositionState = drunkRepositionHistory(sys);
  warnings.push(...sys.drunkRepositionState.warnings);
  sys.drunkPendingRepositions = sys.drunkRepositionState.rows.filter(r => ["pending", "moving"].includes(r.state));
  sys.drunkSleepState = fatigueRestStatus({ ...sys, fatigueRest: sys.drunkSleep }, { restKind: "drunk" });
  if (sys.drunkSleepState?.needsReview) warnings.push(loc`Drunk sleep: ${sys.drunkSleepState.warning}`);
  sys.fatigueRestState = fatigueRestStatus(sys);
  if (sys.fatigueRestState?.needsReview) warnings.push(sys.fatigueRestState.warning);
  sys.fatigueApplicationHistory = fatigueApplicationHistory(sys);
  warnings.push(...sys.fatigueApplicationHistory.warnings);
  sys.superiorCoverState = superiorCoverState(sys);
  if (sys.superiorCoverState.needsReview) warnings.push(sys.superiorCoverState.reason);
  sys.dartingStyleState = dartingStyleState(sys);
  if (sys.dartingStyleState.needsReview) warnings.push(sys.dartingStyleState.reason);
  sys.twoWeaponStyleState = twoWeaponStyleState(sys);
  if (sys.twoWeaponStyleState.needsReview) warnings.push(sys.twoWeaponStyleState.reason);
  sys.attributeDamageState = attributeDamageState(sys);
  if (sys.attributeDamageState.needsReview) {
    warnings.push(sys.attributeDamageState.reason);
    todo.push({ order: 10, tab: "main", text: sys.attributeDamageState.reason });
  }
  sys.mentalLeapState = mentalLeapState(sys);
  warnings.push(...sys.mentalLeapState.warnings);
  sys.aging = agingEffects(sys.details?.age);
  if (sys.aging.warning) warnings.push(sys.aging.warning);
  for (const [key, value] of Object.entries(sys.aging.modifiers)) {
    abilityBonus.add(key, value, "Age");
    nonCandidateBonus.add(key, value, "Age");
  }
  const preData = { level, tb, classes: classesData, base, rank: 1 };
  for (const s of sources)
    for (const b of s.bonuses) {
      if (b.target?.startsWith("abilities.")) {
        const amount = evaluate(b.value, { ...preData, rank: s.rank }),
          key = b.target.slice(10);
        abilityBonus.add(key, amount, s.name, b.bonusType);
        if (!s.candidate) nonCandidateBonus.add(key, amount, s.name, b.bonusType);
        if (s.origin) originAbility.set(key, (originAbility.get(key) ?? 0) + (Number(amount) || 0));
      }
    }
  // Berserker rage, pp.183–184: Strength and Constitution rise while it runs.
  sys.berserkerRageState = preparedBerserkerRageState(sys);
  const rageBonus =
    sys.berserkerRageState.active && !sys.berserkerRageState.bonusSuspended ? sys.berserkerRage.bonus : 0;
  if (sys.berserkerRageState.record && !sys.berserkerRageState.active)
    warnings.push(loc`The berserker rage has run out: end it to apply what follows.`);
  const increases = sys.abilityIncreases ?? {};
  const increaseAt = l => increases[`l${l}`] || "";
  let pointCost = 0;
  for (const k of ABILITIES) {
    const a = sys.abilities[k];
    a.increase = sys.abilityIncreaseLevels.filter(l => l <= level && increaseAt(l) === k).length;
    a.bonus = abilityBonus.get(k);
    // Where that bonus comes from, for the sheet's breakdown tooltip.
    a.bonusSources = abilityBonus.sources.get(k) ?? [];
    a.temporaryBonus = (sys.mentalLeapState.bonuses[k] ?? 0) + (["str", "con"].includes(k) ? rageBonus : 0);
    a.damage = sys.attributeDamageState.byAbility[k].total;
    a.undamagedValue = a.base + a.increase + (a.misc ?? 0) + a.bonus + a.temporaryBonus;
    a.value = a.undamagedValue - a.damage;
    a.mod = mod(a.value);
    a.cost = T.abilityScores.find(r => r.score === a.base)?.cost;
    if (a.base < 8 || a.base > 18 || typeof a.cost !== "number") {
      a.cost = 0;
      const text = loc`${k.toUpperCase()} ${a.base} is outside the creation point-buy range (8–18).`;
      warnings.push(text);
      todo.push({ order: 9, always: true, error: true, tab: "main", field: `system.abilities.${k}.base`, text });
    }
    // Misc is for a bonus the GC grants. While a level-1 agent is built, one not cleared holds the Attributes step,
    // so a stray number cannot quietly lift a score past what the point buy allows.
    if (level <= 1 && Number(a.misc) && a.miscGrantedValue !== a.misc && Math.abs(Number(a.misc)) <= 20) {
      // The GC reading it is the one who grants it.
      const text = globalThis.game?.user?.isGM
        ? loc`${k.toUpperCase()} has a Misc modifier of ${a.misc > 0 ? "+" : ""}${a.misc}. Clear it, or tick GC granted beside it.`
        : loc`${k.toUpperCase()} has a Misc modifier of ${a.misc > 0 ? "+" : ""}${a.misc}. Clear it, or ask your GC to tick GC granted beside it.`;
      warnings.push(text);
      todo.push({ order: 9, always: true, tab: "main", field: `system.abilities.${k}.misc`, text });
    }
    // The box allows −20 to +20; a value past that is a slip at any level (a Tab into Misc while typing scores).
    if (Math.abs(Number(a.misc) || 0) > 20) {
      const text = loc`${k.toUpperCase()} Misc ${a.misc} must be between −20 and +20.`;
      warnings.push(text);
      todo.push({ order: 9, always: true, error: true, tab: "main", field: `system.abilities.${k}.misc`, text });
    }
    pointCost += a.cost;
  }
  sys.candidateScores = Object.fromEntries(
    ABILITIES.map(k => [
      k,
      sys.abilities[k].base + sys.abilities[k].increase + (sys.abilities[k].misc ?? 0) + nonCandidateBonus.get(k)
    ])
  );
  const increasesDue = sys.abilityIncreaseLevels.filter(l => l <= level);
  const increasesMissing = increasesDue.filter(l => !ABILITIES.includes(increaseAt(l))).length;
  if (increasesMissing)
    todo.push({ order: 11, tab: "main", text: loc`${plural(increasesMissing, "attribute increase")} to assign.` });
  sys.pointBuy = {
    budget: sys.campaignEffects.creationPointBuy ?? sys.pointBuyBudget ?? cfg.pointBuy,
    spent: pointCost
  };
  if (sys.campaignEffects.startingAttributeCap) {
    sys.startingAttributeReview = startingAttributeReview(
      sys,
      items,
      sys.creationAttributes,
      sys.campaignEffects.startingAttributeCap
    );
    if (sys.startingAttributeReview.needsReview) {
      const text = loc`Small Screen: the GC must review the original starting attribute scores; current scores may include later gains.`;
      warnings.push(text);
      todo.push({ order: 9, always: true, error: true, tab: "main", text });
    }
    for (const row of sys.startingAttributeReview.violations) {
      const text = loc`Small Screen: ${row.ability.toUpperCase()} starts at ${row.score}; the limit including Origin benefits is ${row.cap}.`;
      warnings.push(text);
      todo.push({ order: 9, always: true, error: true, tab: "main", text });
    }
  } else delete sys.startingAttributeReview;
  const abil = Object.fromEntries(
    ABILITIES.map(k => [k, { value: sys.abilities[k].value, mod: sys.abilities[k].mod }])
  );
  /**
   * Reconstruct earned bonuses at each career level. Previously current-level
   * class/feat bonuses were applied to all earlier skill purchases.
   * Legacy feats with no acquisition level are assumed to date from level 1.
   */
  const historicalByTarget = indexBonusesByTarget(historicalSources);
  const activeByTarget = indexBonusesByTarget(sources);
  const maxRanksSkillTargets = new Map();
  const classSkillTargets = new Map();
  for (const target of new Set([...historicalByTarget.keys(), ...activeByTarget.keys()])) {
    if (target.startsWith("skills.")) {
      if (target.endsWith(".maxRanks")) maxRanksSkillTargets.set(target.slice(7, -9), target);
      else if (target.endsWith(".classSkill")) classSkillTargets.set(target.slice(7, -11), target);
    }
  }
  const interestTables = interestTablesFor(T.interests);
  const baseKeys = Object.keys(base);
  const stageBaseCache = (state.options._stageBaseCache ??= new Map());
  const classRowByLevel = (state.options._classRowByLevel ??= new Map());
  const getClassRow = (ci, count) => {
    let map = classRowByLevel.get(ci);
    if (!map) {
      map = new Map();
      for (const r of ci.system.table ?? []) map.set(r.level, r);
      classRowByLevel.set(ci, map);
    }
    return map.get(count) ?? ci.system.table?.at?.(-1) ?? {};
  };
  const stageCache = new Map();
  const stageAt = career => {
    if (stageCache.has(career)) return stageCache.get(career);
    let stageBase = stageBaseCache.get(career);
    if (!stageBase) {
      const counts = {};
      for (let i = 0; i < career && i < progression.length; i++) {
        const cid = progression[i].classId;
        if (classById.has(cid)) counts[cid] = (counts[cid] ?? 0) + 1;
      }
      const historicalClasses = {};
      const historicalBase = {};
      for (const k of baseKeys) historicalBase[k] = 0;
      for (const [cid, count] of Object.entries(counts)) {
        const ci = classById.get(cid);
        const row = getClassRow(ci, count);
        historicalClasses[cid] = { levels: count, ...row };
        for (const k of baseKeys) historicalBase[k] += row[k] ?? 0;
      }
      const historicalTb = {
        t1: stepLookup(T.talentBonus.t1, career),
        t2: stepLookup(T.talentBonus.t2, career),
        t3: stepLookup(T.talentBonus.t3, career),
        interestBase: campaignInterestCount(career, stepLookup(interestTables.base, career), sys.campaignEffects),
        interestTalent: stepLookup(interestTables.talent, career),
        interestSpec: stepLookup(interestTables.spec, career)
      };
      stageBase = {
        counts,
        snapshot: { level: career, tb: historicalTb, classes: historicalClasses, base: historicalBase }
      };
      stageBaseCache.set(career, stageBase);
    }
    const { counts, snapshot } = stageBase;
    const bonusCache = new Map();
    const bonusAt = (target, extra = null, activeOnly = false) => {
      const list = (activeOnly ? activeByTarget : historicalByTarget).get(target);
      if (!list) return 0;
      let value = 0;
      const isMaxRanks = target.endsWith(".maxRanks");
      for (let i = 0; i < list.length; i++) {
        const { source, b } = list[i];
        const taken = source.classId
          ? (counts[source.classId] ?? 0) >= source.requiredClassLevel
          : (source.acquiredAtLevel ?? 1) <= career;
        if (!taken) continue;
        if ((b.level ?? 0) > (source.classId ? (counts[source.classId] ?? 0) : career)) continue;
        const bv = b.value;
        let amount;
        if (typeof bv === "number") {
          amount = bv;
        } else {
          const num = bv !== "" && bv != null ? Number(bv) : NaN;
          amount = Number.isFinite(num)
            ? num
            : evaluate(bv, extra ? { ...snapshot, ...extra, rank: source.rank } : { ...snapshot, rank: source.rank });
        }
        value = isMaxRanks ? Math.max(value, amount) : value + amount;
      }
      return value;
    };
    const abilities = {};
    for (let i = 0; i < ABILITIES.length; i++) {
      const k = ABILITIES[i];
      const a = sys.abilities[k];
      let inc = 0;
      for (const x of sys.abilityIncreaseLevels) if (x <= career && increaseAt(x) === k) inc++;
      const value = a.base + inc + (a.misc ?? 0) + (sys.aging.modifiers[k] ?? 0) + bonusAt(`abilities.${k}`);
      abilities[k] = { value, mod: mod(value) };
    }
    const extraAbilities = { abilities };
    const stage = {
      abilities,
      classLevels: counts,
      bonus: (target, extra = null, activeOnly = false) => {
        if (!extra && !activeOnly) {
          if (!historicalByTarget.has(target)) return 0;
          let cached = bonusCache.get(target);
          if (cached === undefined) {
            cached = bonusAt(target, extraAbilities, false);
            bonusCache.set(target, cached);
          }
          return cached;
        }
        return bonusAt(target, extra ? { ...extraAbilities, ...extra } : extraAbilities, activeOnly);
      }
    };
    stageCache.set(career, stage);
    return stage;
  };
  if (sys.campaignEffects.modularCreation || sys.modularTrade) {
    const available = Object.fromEntries(
      ["any", ...Object.keys(cfg.featTrees)].map(tree => [
        tree,
        (level > 0 ? stageAt(1).bonus(`featSlots.${tree}`) : 0) + (tree === "any" && level > 0 ? 1 : 0)
      ])
    );
    const plan = modularCreationPlan(
      sys.modularTrade,
      available,
      sys.pointBuy.budget,
      !!sys.campaignEffects.modularCreation
    );
    sys.modularCreation = { ...plan, available, originalBudget: sys.pointBuy.budget };
    sys.pointBuy.budget += plan.pointAdjustment;
    sys.featAcquisitionSources.push(...plan.sources);
    for (const text of plan.warnings) {
      warnings.push(text);
      todo.push({ order: 9, always: true, error: true, tab: "main", text });
    }
  } else delete sys.modularCreation;
  sys.pointBuy.remaining = sys.pointBuy.budget - pointCost;
  if (sys.pointBuy.remaining < 0) {
    warnings.push(loc`Attribute point-buy overspent by ${-sys.pointBuy.remaining}.`);
    todo.push({
      order: 9,
      always: true,
      error: true,
      over: -sys.pointBuy.remaining,
      tab: "main",
      text: loc`Attribute points overspent by ${-sys.pointBuy.remaining}: lower an attribute.`
    });
  }
  if (sys.pointBuy.remaining > 0) {
    // The step lands on the first attribute still at its lowest, where a point is most likely meant to go.
    const lowest = ABILITIES.find(k => Number(sys.abilities?.[k]?.base) <= 8) ?? ABILITIES[0];
    todo.push({
      order: 10,
      always: true,
      tab: "main",
      field: `system.abilities.${lowest}.base`,
      text: loc`${plural(sys.pointBuy.remaining, "attribute point")} left to spend.`
    });
  }
  const targeted = resolveClassSkillSelections(items, progression, cfg, (key, career, item) => {
    const override = sys.skills?.[key];
    return (
      item.system.classSkills?.includes(key) ||
      (!sys.companionOf?.ownerUuid &&
        skillPurchasePolicy(progression[career - 1], career, sys.campaignEffects).allSkillsClass) ||
      (item.system.identifier === "schemer" && (stageAt(career).classLevels.schemer ?? 0) >= 6) ||
      stageAt(career).bonus(`skills.${key}.classSkill`) > 0 ||
      (override?.classSkill && career >= (override.classSkillAt ?? 1))
    );
  });
  targeted.rules.push(...inherited.skillRules);
  sys.classSkillRules = targeted.rules.filter(rule => {
    const owner = rule.sourceClassId ?? rule.classId;
    return !owner || classFeatureLevels(sys)[owner];
  });
  warnings.push(...targeted.warnings);
  // A skill pick that breaks its rule keeps the classes step open until it is changed.
  for (const text of new Set(targeted.warnings))
    todo.push({ order: 21, tab: "classes", error: true, always: true, text });
  for (const task of targeted.pendingTasks ?? targeted.pending.map(text => ({ text })))
    todo.push({ order: 21, tab: "classes", ...task });
  for (const rule of targeted.rules.filter(rule => rule.errorReduction))
    sources.push({
      name: rule.source,
      classId: rule.sourceClassId ?? rule.classId,
      requiredClassLevel: rule.sourceClassLevel ?? rule.classLevel,
      rank: 1,
      bonuses: [
        { target: `skills.${rule.skill}.errorReduction`, value: "2", bonusType: `class:${rule.name}` },
        { target: `skills.${rule.skill}.errorFloor`, value: "1" }
      ]
    });

  const unlocked = items
    .filter(item => item.type === "feat" && ruleName(item) === "Unlocked Potential" && activeFeatIds.has(item.id))
    .map(item => ({
      skill: cfg.skills[item.system.choice]
        ? item.system.choice
        : Object.values(cfg.skills).find(skill => norm(skill.name) === norm(item.system.choice))?.key,
      career: featAcquisitionLevel(item.system)
    }))
    .filter(item => item.skill);
  const phdLocks = classItems
    .flatMap(item => {
      const key = item.system.identifier || item.name,
        fields =
          key === "scientist"
            ? [
                [2, "phdSkill"],
                [11, "phdSkill1"],
                [19, "phdSkill2"]
              ]
            : key === "virtuoso"
              ? [[6, "phdSkill"]]
              : [];
      return fields.flatMap(([milestone, field]) => {
        if (!item.system.classSkills?.includes(item.system[field])) return [];
        let count = 0;
        const index = progression.findIndex(entry => entry.classId === key && ++count === milestone);
        return index < 0 ? [] : [{ skill: item.system[field], career: index + 1, sourceClassId: key }];
      });
    })
    .concat(
      inherited.entries
        .filter(
          entry =>
            entry.name === "Scientist: Ph.D. (1 skill)" && cfg.classFeatures.scientist.classSkills.includes(entry.skill)
        )
        .map(entry => ({ skill: entry.skill, career: entry.career, sourceClassId: entry.ownerClass }))
    );
  const fastMaxRanks = unlocked.length === 0 && phdLocks.length === 0 && maxRanksSkillTargets.size === 0;
  const maximumRanksAt = (key, career, activeOnly = false) => {
    const baseMax = T.levels[clamp(career, 0, 20)]?.maxRanks ?? 0;
    if (fastMaxRanks) return baseMax;
    let minLock = Infinity;
    for (let i = 0; i < unlocked.length; i++) {
      const lock = unlocked[i];
      if (lock.skill === key && lock.career <= career && 3 < minLock) minLock = 3;
    }
    if (minLock > 5 && phdLocks.length) {
      let cfl = null;
      for (let i = 0; i < phdLocks.length; i++) {
        const lock = phdLocks[i];
        if (lock.skill !== key || lock.career > career) continue;
        if (activeOnly) {
          if (!cfl) cfl = classFeatureLevels(sys);
          if (!cfl[lock.sourceClassId]) continue;
        }
        minLock = 5;
        break;
      }
    }
    let bonus;
    if (minLock < Infinity) bonus = minLock;
    else {
      const target = maxRanksSkillTargets.get(key);
      bonus = target ? stageAt(career).bonus(target, null, activeOnly) : 0;
    }
    return baseMax + bonus;
  };
  Object.assign(state, { preData, abil, stageAt, targeted, unlocked, maximumRanksAt, classSkillTargets });
}

/** Step 5: skill ranks. */
function deriveSkillRanks(state) {
  const {
    sys,
    cfg,
    items,
    warnings,
    activeFeatIds,
    todo,
    levelRow,
    progression,
    classAtLevel,
    sources,
    linkedSkillPairs,
    preData,
    stageAt,
    targeted,
    unlocked,
    maximumRanksAt,
    classSkillTargets
  } = state;
  const skillDefs = Object.values(cfg.skills);
  const talentClassSkill = new Set();
  for (const s of sources)
    for (const b of s.bonuses) {
      const m = b.target?.match(/^skills\.(\w+)\.classSkill$/);
      if (m && evaluate(b.value, preData)) talentClassSkill.add(m[1]);
    }
  sys.universalClassSkills = [...talentClassSkill];
  const entryClassId = idx => progression[idx]?.classId;
  const manualClassSkillAt = (key, idx) => {
    const override = sys.skills?.[key];
    return !!override?.classSkill && idx + 1 >= (override.classSkillAt ?? 1);
  };
  const isClassSkillAt = (key, idx) => manualClassSkillAt(key, idx) || ruleClassSkillAt(key, idx);
  const policies = progression.map((entry, idx) =>
    sys.companionOf?.ownerUuid
      ? { allSkillsClass: false, recorded: false, needsReview: false }
      : skillPurchasePolicy(entry, idx + 1, sys.campaignEffects)
  );
  const classSkillSetByClass = new Map();
  for (const ci of classAtLevel) {
    if (ci && !classSkillSetByClass.has(ci)) classSkillSetByClass.set(ci, new Set(ci.system.classSkills ?? []));
  }
  const targetedClassSkillRules = targeted.rules.filter(rule => rule.grantsClassSkill);
  const ruleClassSkillAt = (key, idx) => {
    if (policies[idx]?.allSkillsClass) return true;
    const csTarget = classSkillTargets.get(key);
    if (csTarget && stageAt(idx + 1).bonus(csTarget)) return true;
    const ci = classAtLevel[idx];
    if (ci) {
      if (classSkillSetByClass.get(ci)?.has(key)) return true;
      if (ci.system.identifier === "schemer" && (stageAt(idx + 1).classLevels.schemer ?? 0) >= 6) return true;
    }
    if (targetedClassSkillRules.length) {
      const cid = entryClassId(idx);
      const career = idx + 1;
      for (let i = 0; i < targetedClassSkillRules.length; i++) {
        const rule = targetedClassSkillRules[i];
        if (rule.skill === key && rule.classId === cid && career >= rule.career) return true;
      }
    }
    return false;
  };
  const skillRanks = {},
    purchasedRanks = {};
  const skillPurchaseIssues = [];
  const purchaseIssue = (code, level, message, extra = {}) =>
    skillPurchaseIssues.push({ code, level, message, ...extra });
  const trainingFeatsByLevel = new Map();
  for (const item of items) {
    if (item.type === "feat" && ruleName(item) === "Training" && activeFeatIds.has(item.id)) {
      const lvl = Math.max(1, featAcquisitionLevel(item.system));
      let list = trainingFeatsByLevel.get(lvl);
      if (!list) {
        list = [];
        trainingFeatsByLevel.set(lvl, list);
      }
      list.push(item);
    }
  }
  const linkedBySkill = new Map();
  for (const pair of linkedSkillPairs) {
    for (const sk of pair.skills) {
      let list = linkedBySkill.get(sk);
      if (!list) {
        list = [];
        linkedBySkill.set(sk, list);
      }
      list.push(pair);
    }
  }
  const skillPoints = [];
  progression.forEach((entry, idx) => {
    let spent = 0;
    const career = idx + 1;
    if (policies[idx].needsReview) {
      const message = loc`Level ${career}: the GC must review whether Jack-of-All-Trades applied to these skill purchases. Earlier costs are not inferred from the current season.`;
      warnings.push(message);
      purchaseIssue("campaign-history", career, message);
      todo.push({ order: 29, always: true, error: true, tab: "skills", skillLevel: career, text: message });
    }
    if (entry.skills) {
      for (const [key, raw] of Object.entries(entry.skills)) {
        const points = Number(raw);
        if (!cfg.skills[key] || !Number.isSafeInteger(points) || points < 0) {
          const message = loc`Level ${career}: skill purchases require nonnegative whole points for an existing skill (${key}).`;
          warnings.push(message);
          purchaseIssue("allocation", career, message, { skill: key });
        }
      }
    }
    const entrySkills = entry.skills;
    if (entrySkills) {
      const levelDiscount = stageAt(career).bonus("discountedSkillRanks");
      for (let si = 0; si < skillDefs.length; si++) {
        const sd = skillDefs[si];
        const rawPts = entrySkills[sd.key];
        if (!rawPts) continue;
        const pts = Number(rawPts) || 0;
        if (!Number.isSafeInteger(pts) || pts < 0 || !pts) continue;
        spent += pts;
        const ruleClass = ruleClassSkillAt(sd.key, idx);
        const classSkill = manualClassSkillAt(sd.key, idx) || ruleClass;
        if (classSkill && !ruleClass) {
          const message = loc`Level ${career}: untick ${sd.name}'s manual class-skill box unless the GC allowed it, as no class, origin or feat grants it.`;
          warnings.push(message);
          purchaseIssue("manual-class-skill", career, message, { skill: sd.key });
        }
        const purchase = purchasedSkillRanks(pts, classSkill, {
          discountedRanks: Math.max(0, levelDiscount - (skillRanks[sd.key] ?? 0))
        });
        if (!purchase.valid) {
          const message = loc`Level ${career}: ${sd.name} cross-class ranks cost 2 skill points each; ${pts} is invalid.`;
          warnings.push(message);
          purchaseIssue("point-cost", career, message, { skill: sd.key });
        }
        // Spycraft 2.0 has no fractional skill ranks. Do not pool odd
        // cross-class purchases from separate level-up allocations.
        skillRanks[sd.key] = (skillRanks[sd.key] ?? 0) + purchase.ranks;
        purchasedRanks[sd.key] = (purchasedRanks[sd.key] ?? 0) + purchase.ranks;
        const linked = linkedBySkill.get(sd.key);
        if (linked) {
          for (const pair of linked) {
            if (pair.level > career) continue;
            const other = pair.skills.find(key => key !== sd.key);
            const maximum = maximumRanksAt(other, career);
            skillRanks[other] = Math.min(maximum, (skillRanks[other] ?? 0) + purchase.ranks);
          }
        }
        const rankLimit = maximumRanksAt(sd.key, career);
        if (skillRanks[sd.key] > rankLimit) {
          const message = loc`Level ${career}: ${sd.name} has ${skillRanks[sd.key]} ranks, exceeding the purchase-time maximum of ${rankLimit}.`;
          warnings.push(message);
          purchaseIssue("rank-limit", career, message, { skill: sd.key });
        }
      }
    }
    const trainingAtLevel = trainingFeatsByLevel.get(career);
    if (trainingAtLevel) {
      for (const feat of trainingAtLevel) {
        let used = 0;
        for (const [key, raw] of Object.entries(feat.system.trainingSkills ?? {})) {
          const points = Number(raw);
          if (points === 0) continue;
          if (!cfg.skills[key] || !Number.isSafeInteger(points) || points < 0) {
            const message = loc`Training: each allocation must be a nonnegative whole number for an existing skill.`;
            warnings.push(message);
            purchaseIssue("training-allocation", career, message, { skill: key, sourceId: feat.id });
            continue;
          }
          used += points;
          skillRanks[key] = (skillRanks[key] ?? 0) + points;
          purchasedRanks[key] = (purchasedRanks[key] ?? 0) + points;
          const maximum = maximumRanksAt(key, career);
          if (skillRanks[key] > maximum) {
            const message = loc`Training: ${cfg.skills[key].name} exceeds its acquisition-level rank limit of ${maximum}.`;
            warnings.push(message);
            purchaseIssue("training-rank-limit", career, message, { skill: key, sourceId: feat.id });
          }
          const linked = linkedBySkill.get(key);
          if (linked) {
            for (const pair of linked) {
              if (pair.level > career) continue;
              const other = pair.skills.find(k => k !== key);
              if (other) skillRanks[other] = Math.min(maximumRanksAt(other, career), (skillRanks[other] ?? 0) + points);
            }
          }
        }
        if (used > 5) {
          const message = loc`Training: ${used - 5} of its 5 skill points overspent.`;
          warnings.push(message);
          purchaseIssue("training-budget", career, message, { sourceId: feat.id });
        }
        if (used < 5)
          todo.push({
            order: 32,
            tab: "feats",
            text: loc`${feat.name}: ${5 - used} ${countNoun(5 - used, loc`skill point`, loc`skill points`)} to allocate on its item sheet.`
          });
      }
    }
    for (let u = 0; u < unlocked.length; u++) {
      const lock = unlocked[u];
      if (lock.career > career) continue;
      const maxR = maximumRanksAt(lock.skill, career);
      if ((skillRanks[lock.skill] ?? 0) < maxR) {
        const message = loc`Level ${career}: Unlocked Potential requires ${cfg.skills[lock.skill].name} at its maximum rank (${maxR}) before spending points elsewhere.`;
        warnings.push(message);
        purchaseIssue("unlocked-potential", career, message, { skill: lock.skill });
      }
    }
    skillPoints.push({
      level: career,
      spent,
      available: 0,
      classId: entry.classId,
      ...(policies[idx].recorded || policies[idx].needsReview ? { skillPolicy: policies[idx] } : {}),
      maxRanks: levelRow(career)?.maxRanks ?? 0,
      // Snapshots of per-level ranks/purchasedRanks are materialized into `skills`/`classSkills` once on the final
      // converged pass in `deriveSkillTotals`, avoiding 32×20 allocations on intermediate fixed-point passes.
      _ranksSnap: { ...skillRanks },
      _purchasedSnap: { ...purchasedRanks },
      skills: null,
      classSkills: null
    });
  });
  for (const k of Object.keys(skillRanks)) skillRanks[k] = Math.floor(skillRanks[k]);
  sys._skillRanks = skillRanks;
  sys.bankedTrainingPoints =
    !progression.length && isCareerZeroCreation(sys)
      ? 5 *
        items.filter(item => item.type === "feat" && ruleName(item) === "Training" && activeFeatIds.has(item.id)).length
      : 0;
  Object.assign(state, {
    skillDefs,
    talentClassSkill,
    skillRanks,
    purchasedRanks,
    skillPurchaseIssues,
    purchaseIssue,
    skillPoints,
    isClassSkillAt
  });
}

/** Step 6: the feat list. */
function deriveFeatList(state) {
  const { sys, cfg, items, activeFeatIds, classItems, classLevels } = state;
  const featItems = items.filter(i => i.type === "feat");
  const featNames = new Set(featItems.filter(i => activeFeatIds.has(i.id)).map(i => norm(ruleName(i))));
  const featTrees = {};
  const activeFeatTrees = {};
  sys.virtualFeats = [];
  const virtuoso = classItems.find(
    c => (c.system.identifier || c.name) === "virtuoso" && classLevels.virtuoso && cfg.skills[c.system.keySkill]
  );
  if (virtuoso) {
    featNames.add("field of expertise");
    featTrees.basicSkill = 1;
    activeFeatTrees.basicSkill = 1;
    sys.virtualFeats.push({
      name: "Field of Expertise",
      tree: "basicSkill",
      skills: [virtuoso.system.keySkill],
      restrictions: virtuoso.system.keyFocus
    });
  }
  for (const f of featItems) {
    featTrees[f.system.tree] = (featTrees[f.system.tree] ?? 0) + 1;
    if (activeFeatIds.has(f.id)) activeFeatTrees[f.system.tree] = (activeFeatTrees[f.system.tree] ?? 0) + 1;
  }
  Object.assign(state, { featItems, featNames, featTrees, activeFeatTrees });
}

/** Step 7 (phase B): every other bonus. */
function deriveOtherBonuses(state) {
  const {
    sys,
    cfg,
    items,
    activeFeatIds,
    classItems,
    classById,
    level,
    classLevels,
    classAtLevel,
    base,
    classesData,
    sources,
    tb,
    lr,
    abil,
    skillDefs,
    skillRanks,
    activeFeatTrees
  } = state;
  for (const source of sources)
    for (const bonus of source.bonuses) {
      const key = bonus.target?.match(/^baseSave\.(fort|ref|will)$/)?.[1];
      if (key) base[key] += evaluate(bonus.value, { level, tb, classes: classesData, base, abilities: abil, rank: 1 });
    }
  // Replace Pointman's self-only source rows with the combined, capped team benefit.
  for (const source of sources)
    if (source.classId === "pointman" && source.name === classById.get("pointman")?.name)
      source.bonuses = source.bonuses.filter(b => b.target !== "actionDice.count");
  sys.improvedFortune = improvedFortuneBonus(classLevels.pointman ?? 0, sys.fortuneTeammates ?? []);
  if (sys.improvedFortune.value)
    sources.push({
      name: loc`Improved Fortune (team; maximum +3)`,
      rank: 1,
      bonuses: [{ target: "actionDice.count", value: String(sys.improvedFortune.value) }]
    });
  const rd = {
    level,
    tb,
    classes: classesData,
    base,
    abilities: abil,
    featTrees: activeFeatTrees,
    saves: { fort: { base: base.fort }, ref: { base: base.ref }, will: { base: base.will } },
    skills: Object.fromEntries(skillDefs.map(s => [s.key, { ranks: skillRanks[s.key] ?? 0 }])),
    actionDice: { max: lr?.actionDice ?? 0 }
  };
  const fortuneBold = items.some(
    i => i.type === "feat" && ruleName(i) === "Fortune Favors the Bold" && activeFeatIds.has(i.id)
  );
  rd.actionDice.max += miscActionDice(sys) + (sys.crossroadsSession?.bonus ?? 0);
  for (const source of sources)
    for (const b of source.bonuses)
      if (b.target === "actionDice.count") rd.actionDice.max += evaluate(b.value, { ...rd, rank: source.rank });
  if (fortuneBold && (lr?.actionDie ?? 4) === 12) rd.actionDice.max *= 2;
  sys.knowledgeSkillEffects = [];
  const B = new Bonuses(),
    fleetIndependentBonuses = new Bonuses();
  const focusVirtuoso = classItems.find(c => (c.system.identifier || c.name) === "virtuoso" && classLevels.virtuoso);
  const fieldRestrictions = {};
  if (focusVirtuoso) {
    const addFocus = (skill, focus) => {
      const values = fieldRestrictions[skill] ?? [];
      if (!values.includes(focus)) values.push(focus);
      fieldRestrictions[skill] = values;
    };
    if (cfg.skills[focusVirtuoso.system.keySkill]?.focus)
      addFocus(focusVirtuoso.system.keySkill, focusVirtuoso.system.keyFocus || "__unselected__");
    addFocus("profession", focusVirtuoso.system.professionFocus || "__unselected__");
  }
  const hasUnfairAdvantage = items.some(
    i => i.type === "feat" && ruleName(i) === "Unfair Advantage" && activeFeatIds.has(i.id)
  );
  for (const s of sources)
    for (const b of s.bonuses) {
      const target = b.target;
      if (!target || target.startsWith("abilities.")) continue;
      let value = evaluate(b.value, { ...rd, rank: s.rank });
      if (target === "speed" && (!s.classId || value <= 0))
        fleetIndependentBonuses.add("speed", value, s.name, b.bonusType);
      const isSkillTarget = target.startsWith("skills.");
      const knowledgeTarget = isSkillTarget ? target.match(/^skills\.(\w+)\.(misc|baseThreat)$/) : null;
      if (
        hasUnfairAdvantage &&
        b.bonusType === "insight" &&
        value > 0 &&
        (target === "knowledge" || (isSkillTarget && /^skills\.\w+\.misc$/.test(target)))
      )
        value += 1;
      if (
        knowledgeTarget &&
        (cfg.tables.basicSkillFeats?.[ruleName(s)] ||
          ["Advanced Skill Mastery", "Grand Skill Mastery", "Perfect Skill Mastery"].includes(ruleName(s)) ||
          s.fieldOfExpertise)
      )
        for (const focus of s.fieldOfExpertise ? (fieldRestrictions[knowledgeTarget[1]] ?? [""]) : [""])
          sys.knowledgeSkillEffects.push({
            skill: knowledgeTarget[1],
            kind: knowledgeTarget[2],
            value,
            type: b.bonusType ?? "",
            focus
          });
      const restricted = isSkillTarget
        ? target.match(/^skills\.(\w+)\.(misc|baseThreat|errorReduction|errorReductionZero|errorFloor|cap)$/)
        : null;
      if (s.fieldOfExpertise && restricted && fieldRestrictions[restricted[1]])
        for (const focus of b.restrictedFocus ? [b.restrictedFocus] : fieldRestrictions[restricted[1]])
          sys.conditionalSkillBonuses.push({
            skill: restricted[1],
            focus,
            kind: restricted[2],
            value,
            type: b.bonusType ?? "",
            source: s.name
          });
      else
        B.add(
          s.origin && target === "naturalDR"
            ? "qualityNaturalDR"
            : s.origin && isSkillTarget && /^skills\.\w+\.cap$/.test(target)
              ? target.replace(/\.cap$/, ".originCap")
              : target,
          value,
          s.name,
          b.bonusType
        );
    }
  sys.bonusSources = Object.fromEntries(B.sources);
  const misc = sys.misc ?? {};

  const proficiency = proficiencyTotals(
    sys,
    cfg,
    target => B.get(target),
    (classAtLevel[0]?.system.proficiencies ?? 0) +
      campaignProficiencyCount(sys.level, lr?.proficiencies ?? 0, sys.campaignEffects) +
      B.get("prof.generic")
  );
  sys.proficiencyTotals = proficiency.totals;
  sys.proficiencyPicks = proficiency.picks;
  Object.assign(state, { rd, fortuneBold, B, fleetIndependentBonuses, misc, proficiency });
}

/** Post-convergence tail of Step 7: proficiency warnings, weapon specialist, carry capacity, armor & load. */
function deriveEquipmentAndLoad(state) {
  const { sys, cfg, items, T, warnings, activeFeatIds, B, proficiency } = state;
  warnings.push(...proficiency.warnings);
  for (const text of proficiency.warnings) {
    const unpaid = Object.entries(proficiency.totals).find(
      ([key, value]) => value.unpaid && text.includes(cfg.proficiencies[key].label)
    );
    const field = unpaid
      ? `system.proficiencies.${unpaid[0]}.${unpaid[1].unpaidProficiency ? "proficient" : "forte"}`
      : undefined;
    state.todo.push({ order: 50, tab: "training", error: true, always: true, field, text });
  }
  sys.weaponSpecialist = weaponSpecialist(sys, items, cfg);

  const small = sys.aging.small;
  const large = !small && B.get("largeSize") > 0;
  // Table 4.3: each +10 Strength above 20–29 multiplies capacity by 4.
  const strength = Math.max(0, sys.abilities.str.value);
  const carrySteps = strength >= 30 ? Math.floor((strength - 20) / 10) : 0;
  const carryStrength = strength - carrySteps * 10;
  const carry = T.carry[Math.max(0, carryStrength - 1)];
  const carryScale = strength === 0 ? 0 : 4 ** carrySteps * (large ? 2 : small ? 0.5 : 1);
  sys.carry = Object.fromEntries(
    Object.entries(carry).map(([key, value]) => [
      key,
      key === "str" ? strength : key === "overload" ? carry.extreme * carryScale + 1 : value * carryScale
    ])
  );

  sys.armorTraining = armorTrainingRules(items, activeFeatIds);
  const equipped = armorTotals(items, {
    checkBonus: B.get("armorCheck"),
    partialDefenseBonus: B.get("defensePartialArmor"),
    armorDefenseBonus: B.get("defenseArmor"),
    armorTraining: sys.armorTraining
  });
  sys.armor = equipped.armor;
  sys.armorFeatRules = sys.armor?.training ?? {};
  warnings.push(...equipped.warnings);
  sys.encumbrance = loadTotals(items, sys.carry);
  const armorDef =
    Math.min(0, sys.armor?.defensePenalty ?? 0, sys.encumbrance.defense) + (sys.armor?.defenseBonus ?? 0);
  const armorCheck = Math.min(0, sys.armor?.check ?? 0, sys.encumbrance.check);
  const armorSpeed = sys.armor?.speed ?? 0;
  if (sys.encumbrance.condition) warnings.push(loc`${sys.encumbrance.load} load: ${sys.encumbrance.condition}.`);
  Object.assign(state, { small, large, armorDef, armorCheck, armorSpeed });
}

/** Step 8: final totals. */
function deriveFinalTotals(state) {
  const {
    sys,
    cfg,
    items,
    T,
    warnings,
    activeFeatIds,
    todo,
    classItems,
    progression,
    level,
    classAtLevel,
    base,
    lr,
    abil,
    featItems,
    fortuneBold,
    B,
    fleetIndependentBonuses,
    misc,
    small,
    large,
    armorDef,
    armorCheck,
    armorSpeed
  } = state;
  sys.size = large ? "Large (1×1)" : small ? "Small" : "Medium";
  sys.deathThreshold = deathThreshold(sys.size);
  sys.attributeCollapse = attributeCollapsePlan(sys);
  sys.sizeModifier = large ? -1 : small ? 1 : 0;
  // p.446: NPC-quality benefits cannot combine with identical gear/class benefits.
  sys.qualityNaturalDR = B.get("qualityNaturalDR");
  const classDR = B.get("naturalDR");
  sys.naturalDR = Math.max(classDR, sys.qualityNaturalDR);
  // Death Ride, p.192: DR equal to the Chase feats while driving a vehicle or riding a mount.
  sys.deathRideDR =
    sys.activeFeatNames.includes("Death Ride") && sys.operatingVehicle === true
      ? sys.activeFeatSelections.filter(f => f.tree === "chase").length
      : 0;
  const independentFeatDR =
    sys.superiorCoverState.dr + (sys.activeFeatNames.includes("Too Ugly to Die") ? 2 : 0) + sys.deathRideDR;
  sys.dr = {
    melee: Math.max(sys.qualityNaturalDR, (sys.armor?.dr ?? 0) + classDR) + independentFeatDR,
    other: Math.max(sys.qualityNaturalDR, (sys.armor?.drRanged ?? 0) + classDR) + independentFeatDR
  };
  sys.damageReductionComponents = {
    feat: independentFeatDR,
    natural: sys.qualityNaturalDR,
    class: classDR,
    armorMelee: sys.armor?.dr ?? 0,
    armorOther: sys.armor?.drRanged ?? 0
  };
  sys.armorDRByAttack = Object.fromEntries(
    ["unarmed", "meleeWeapon", "hurledWeapon", "rangedWeapon", "other"].map(kind => [
      kind,
      armorTrainingDRForAttack(sys, kind)
    ])
  );
  sys.sizeHideModifier = large ? -4 : small ? 4 : 0;
  sys.reach = large ? 2 : 1;
  sys.bab = base.bab + (misc.bab ?? 0);
  sys.saves = {
    fort: {
      base: base.fort,
      bonus: B.get("saves.fort"),
      total: base.fort + B.get("saves.fort") + abil.con.mod + (misc.fort ?? 0)
    },
    ref: {
      base: base.ref,
      bonus: B.get("saves.ref"),
      total: base.ref + B.get("saves.ref") + abil.dex.mod + armorCheck + (misc.ref ?? 0)
    },
    will: {
      base: base.will,
      bonus: B.get("saves.will"),
      total: base.will + B.get("saves.will") + abil.wis.mod + (misc.will ?? 0)
    }
  };
  for (const key of ["fort", "ref", "will"]) sys.saves[key].bonusEntries = B.entries.get(`saves.${key}`) ?? [];
  sys.lifestyleAppearance =
    (sys.companionOf?.feat === PERSONAL_LIEUTENANT
      ? 0
      : (T.lifestyle[clamp(1 + B.get("lifestyle") + (sys.wealthAllocation?.lifestyle ?? 0), 1, 10) - 1]
          ?.appearanceMod ?? 0)) + B.get("appearance");
  sys.readiedMeleeWeapons = readiedMeleeWeapons(sys, items);
  sys.guardWeapons = readiedGuardWeapons(sys, items);
  // Whatever's Handy also helps Defense while an improvised weapon is in hand (module/rules/defense.mjs).
  sys.readiedImprovised = items.some(
    i =>
      i.type === "weapon" &&
      i.system.improvised === true &&
      i.system.equipped === true &&
      i.system.carried !== false &&
      i.system.destroyed !== true &&
      i.system.reserve !== true &&
      (i.system.quantity ?? 1) > 0
  );
  sys.disarmWeapons = readiedDisarmWeapons(sys, items);
  sys.knifeBasics = knifeBasicsPlan(sys, items);
  sys.swordBasics = swordBasicsPlan(sys, items);
  sys.favoredGear = favoredGearState(sys, items);
  warnings.push(...sys.favoredGear.warnings, ...featPossessionWarnings(sys, items));
  for (const text of sys.favoredGear.warnings)
    todo.push({ order: 60, tab: "gear", category: "gear-review", error: true, always: true, text });
  for (const text of sys.favoredGear.pending ?? [])
    todo.push({ order: 60, tab: "gear", category: "gear-review", always: true, text });
  const heldReview = sys.guardWeapons.blockedReason || sys.disarmWeapons.blockedReason;
  if (heldReview) {
    warnings.push(heldReview);
    todo.push({ order: 10, tab: "gear", category: "gear-review", text: heldReview });
  }
  sys.polearmDefense = polearmDefensePlan(sys);
  if (sys.polearmDefense.gearBonus)
    B.add("defense", sys.polearmDefense.gearBonus, "Polearm Basics (readied polearm)", "gear");
  sys.bloodstainDefense = bloodstainDefensePlan(sys, {
    appearance: sys.lifestyleAppearance,
    wornArmor: sys.armor?.adjustments ?? []
  });
  if (sys.bloodstainDefense.bonus) B.add("defense", sys.bloodstainDefense.bonus, "Bloodstain Resistant");
  // Dueling Mastery, p.178: +1 to Defense while holding a readied melee weapon.
  if (
    sys.activeFeatNames.includes("Dueling Mastery") &&
    !sys.disarmWeapons.blockedReason &&
    sys.disarmWeapons.weapons.some(w => ["blunt", "exoticBlunt", "edged", "exoticEdged"].includes(w.proficiency))
  )
    B.add("defense", 1, "Dueling Mastery (readied melee weapon)");
  sys.totalDefenseState = totalDefenseState(sys);
  if (sys.totalDefenseState.needsReview) {
    warnings.push(sys.totalDefenseState.reason);
    todo.push({ order: 10, tab: "main", text: sys.totalDefenseState.reason });
  }
  if (sys.totalDefenseState.active) {
    B.add("defense", 4, "Total Defense", "dodge");
    if (sys.totalDefenseState.equilibrium)
      B.add("defense", sys.totalDefenseState.equilibrium.bonus, "Equilibrium Basics", "dodge");
  }
  sys.combatExpertiseState = combatExpertiseState(sys);
  if (sys.combatExpertiseState.active)
    B.add("defense", sys.combatExpertiseState.dodgeBonus, "Combat Expertise", "dodge");
  sys.fightDefensivelyState = fightDefensivelyState(sys);
  sys.intenseStanceState = intenseStanceState(sys);
  if (sys.fightDefensivelyState.active) {
    B.add("defense", sys.fightDefensivelyState.dodgeBonus, "Fight Defensively", "dodge");
    if (sys.fightDefensivelyState.equilibrium)
      B.add("defense", sys.fightDefensivelyState.equilibrium, "Equilibrium Supremacy", "dodge");
    if (sys.fightDefensivelyState.tribesman)
      B.add("defense", sys.fightDefensivelyState.tribesman, "Tribesman (Fight Defensively)");
  }
  // Not the Face: DR against melee and unarmed attacks while either defensive declaration lasts.
  sys.notTheFaceDR = notTheFaceDR(sys, abil.cha.mod);
  if (sys.notTheFaceDR) {
    sys.armorDRByAttack.unarmed += sys.notTheFaceDR;
    sys.armorDRByAttack.meleeWeapon += sys.notTheFaceDR;
  }
  const sideStanceDefense = sideStanceDefensePenalty(sys);
  if (sideStanceDefense) B.add("defense", sideStanceDefense, "Side Stance");
  sys.bonusSources.defense = B.sources.get("defense") ?? [];
  sys.defenseBonusEntries = (B.entries.get("defense") ?? []).map(e => ({ ...e }));
  const defenseState = attributeDefensePlan(sys, { dodgeEntries: B.entries.get("defense") ?? [] });
  sys.helpless = defenseState.helpless;
  sys.vulnerable = defenseState.vulnerable;
  const defenseBonus = B.get("defense") - defenseState.dodgeLost;
  sys.defense = {
    ...defenseState,
    base: base.defense,
    bonus: defenseBonus,
    armor: armorDef,
    total: 10 + base.defense + defenseBonus + defenseState.dexterity + armorDef + sys.sizeModifier + (misc.defense ?? 0)
  };
  sys.readiedRangedWeapons = readiedRangedWeapons(sys, items);
  sys.cqbReadiedRules = {
    initiativeBonus: sys.activeFeatNames.includes("CQB Supremacy") && sys.readiedRangedWeapons.length ? 5 : 0,
    weaponIds: sys.readiedRangedWeapons.map(w => w.id)
  };
  // Undermine (p.205): a morale penalty on Initiative while it lasts.
  sys.underminedState = underminedState(sys);
  if (sys.underminedState.penalty) B.add("initiative", -sys.underminedState.penalty, "Undermined", "morale");
  if (sys.cqbReadiedRules.initiativeBonus) {
    B.add("initiative", 5, "CQB Supremacy (readied ranged weapon)");
    sys.bonusSources.initiative = B.sources.get("initiative") ?? [];
  }
  const powerInitiative = powerStanceBonus(sys);
  if (powerInitiative) {
    B.add("initiative", powerInitiative, "Power Stance (Strength score)");
    sys.bonusSources.initiative = B.sources.get("initiative") ?? [];
  }
  sys.initiative = {
    base: base.initiative,
    bonus: B.get("initiative"),
    total: base.initiative + B.get("initiative") + abil.dex.mod + (misc.initiative ?? 0)
  };
  sys.conditionPenalties = conditionRollPenalties(sys);
  sys.attack = {
    unarmed:
      cheapShotPenalty(sys, "str") +
      sys.bab +
      abil.str.mod +
      sys.sizeModifier +
      B.get("unarmedAttack") +
      sys.conditionPenalties.attack +
      sys.conditionPenalties.meleeAttack +
      (sys.campaignEffects?.attackModifier ?? 0),
    melee:
      cheapShotPenalty(sys, "str") +
      sys.bab +
      abil.str.mod +
      sys.sizeModifier +
      sys.conditionPenalties.attack +
      sys.conditionPenalties.meleeAttack +
      (sys.campaignEffects?.attackModifier ?? 0),
    ranged:
      cheapShotPenalty(sys, "dex") +
      sys.bab +
      abil.dex.mod +
      sys.sizeModifier +
      sys.conditionPenalties.attack +
      conditionAbilityPenalty(sys, "dex") +
      (sys.campaignEffects?.attackModifier ?? 0)
  };
  const martialArtsFeat = featItems.find(feat => ruleName(feat) === "Martial Arts" && activeFeatIds.has(feat.id));
  const mastersArt = featItems.some(feat => ruleName(feat) === "Master's Art" && activeFeatIds.has(feat.id));
  sys.unarmed = {
    usesStrength: !martialArtsFeat || martialArtsFeat.system.choice === "str" || mastersArt,
    strengthComponent: !martialArtsFeat || martialArtsFeat.system.choice === "str" || mastersArt ? abil.str.mod : 0,
    die:
      Math.max(0, ...(B.entries.get("unarmedDie") ?? []).map(e => e.value)) ||
      (sys.proficiencyTotals?.unarmed?.proficient ? 4 : 3),
    extraDice: B.get("unarmedExtraDice"),
    damageBonus: abil.str.mod + B.get("unarmedDamage"),
    threat: Math.min(20, ...(B.entries.get("unarmedBaseThreat") ?? []).map(e => e.value))
  };
  sys.featBonuses = Object.fromEntries(B.map);
  if (small)
    warnings.push(
      loc`Child: Small size; two-handed weapons cannot be used and one-handed weapons require both hands (p.349).`
    );
  sys.knowledgeBonusEntries = B.entries.get("knowledge") ?? [];
  sys.knowledgePhdSkills = [
    ...new Set([
      ...classItems.flatMap(item => {
        const key = item.system.identifier || item.name,
          lvl = classFeatureLevels(sys)[key] ?? 0;
        const fields =
          key === "scientist"
            ? [
                [2, "phdSkill"],
                [11, "phdSkill1"],
                [19, "phdSkill2"]
              ]
            : key === "virtuoso"
              ? [[6, "phdSkill"]]
              : [];
        return fields
          .filter(([at, field]) => lvl >= at && item.system.classSkills?.includes(item.system[field]))
          .map(([, field]) => item.system[field]);
      }),
      ...sys.inheritedClassChoices
        .filter(
          entry =>
            entry.name === "Scientist: Ph.D. (1 skill)" && cfg.classFeatures.scientist.classSkills.includes(entry.skill)
        )
        .map(entry => entry.skill)
    ])
  ];
  // Sickened is among the Knowledge bonus sources: it comes back out here and is charged on the check instead.
  sys.knowledgeStandardBonus = level + abil.int.mod + B.get("knowledge") + (misc.knowledge ?? 0) - sickenedPenalty(sys);
  const knowledgeRawEntries = skillConditionEntries(sys, sys.knowledgeBonusEntries);
  sys.knowledgeSkillBonusCondition = skillBonusCondition(
    sys,
    sys.knowledgeStandardBonus +
      stackedBonuses(skillPenaltyEntries(sys, knowledgeRawEntries)) -
      stackedBonuses(knowledgeRawEntries) +
      intrinsicSkillPenaltyDelta(sys, "int", misc.knowledge ?? 0)
  );
  sys.knowledge = sys.knowledgeSkillBonusCondition.total + skillPenaltyValue(sys, sys.conditionPenalties.skill);
  sys.requestCheck = level + abil.cha.mod + (misc.request ?? 0);
  sys.gearCheck = level + abil.wis.mod + (misc.gearCheck ?? 0);
  sys.fleetSpeed = fleetSpeedPlan(sys, {
    ordinarySpeedBonus: B.get("speed"),
    independentSpeedBonus: fleetIndependentBonuses.get("speed"),
    armorSpeed
  });
  if (sys.fleetSpeed.qualityIncrease)
    sys.bonusSources.speed = [
      ...(sys.bonusSources.speed ?? []),
      { source: loc`Fleet (net benefit replacing identical class/gear Speed)`, value: sys.fleetSpeed.qualityIncrease }
    ];
  for (const entry of sys.attributeCollapse.entries) warnings.push(`${entry.label} ${entry.score}: ${entry.text}`);
  const ordinarySpeed = Math.max(
    0,
    sys.fleetSpeed.baseSpeed +
      cheapShotSpeedPenalty(sys) +
      Math.min(0, armorSpeed) +
      sys.encumbrance.speed +
      (misc.speed ?? 0)
  );
  Object.assign(sys, derivedMovementPlan(sys, ordinarySpeed));
  if (sys.conditionSpeedReview)
    warnings.push(loc`Multiple conditions halve Speed: the combined multiplier requires the pending GC ruling.`);

  // Vitality: max die at level 1, then rolls; Con modifier every level.
  let vit = 0;
  const vitalityBreakdown = { dice: 0, constitution: 0, minimumAdjustment: 0 };
  const vitMissing = [];
  progression.forEach((entry, idx) => {
    const ci = classAtLevel[idx];
    const die = ci?.system.vitalityDie ?? 0;
    const fixed = idx > 0 ? campaignVitalityDie(die, sys.campaignEffects) : null;
    const valid =
      fixed !== null || (Number.isSafeInteger(entry.vitality) && entry.vitality >= 0 && entry.vitality <= die);
    const roll = idx === 0 ? die : (fixed ?? (valid ? entry.vitality : 0));
    if (idx > 0 && entry.vitalityHistoryId && !entry.vitality && fixed === null) {
      const text = loc`Level ${idx + 1}: the class or vitality die changed after a logged level was removed. Review the raw vitality result; do not reroll it.`;
      warnings.push(text);
      todo.push({ order: 15, error: true, tab: "classes", text });
    }
    if (idx > 0 && !valid) {
      const text = loc`Level ${idx + 1}: review vitality and enter a whole die result from 1 to ${die}.`;
      warnings.push(text);
      todo.push({ order: 15, error: true, tab: "classes", text });
    }
    if (idx > 0 && !entry.vitality && fixed === null) vitMissing.push(idx + 1);
    vitalityBreakdown.dice += roll;
    vitalityBreakdown.constitution += abil.con.mod;
    vitalityBreakdown.minimumAdjustment += Math.max(0, 1 - roll - abil.con.mod);
    vit += Math.max(1, roll + abil.con.mod);
  });
  // A Career Level 0 character has a flat 6 vitality, which the first class level then replaces (p.27).
  if (!progression.length) vit = LEVEL_ZERO_VITALITY;
  if (vitMissing.length)
    todo.push({ order: 15, tab: "classes", text: loc`Vitality not rolled for level ${vitMissing.join(", ")}.` });
  sys.vitalityBreakdown = vitalityBreakdown;
  sys.vitality ??= { value: 0 };
  sys.vitality.max = Math.max(0, vit + B.get("vitality") + (misc.vitality ?? 0));
  sys.wounds ??= { value: 0 };
  sys.wounds.max =
    (small ? Math.ceil((sys.abilities.con.value * 2) / 3) : Math.floor(sys.abilities.con.value * (large ? 1.5 : 1))) +
    B.get("wounds") +
    (misc.wounds ?? 0);
  sys.stressThreshold = sys.abilities.wis.value + B.get("stressThreshold");
  sys.subdualThreshold = sys.abilities.con.value + B.get("subdualThreshold");

  sys.actionDice ??= { value: 0 };
  const title = Object.hasOwn(cfg.tables.crossroads ?? {}, sys.crossroadsTitle)
    ? cfg.tables.crossroads[sys.crossroadsTitle]
    : null;
  const earnedTitle = title && level >= title.level ? title : null;
  sys.crossroads = earnedTitle ?? { actionDice: 0, xpPercent: 0 };
  if ((title && level < title.level) || (!title && sys.crossroadsTitle)) {
    const text = title
      ? loc`${title.label}: the minimum Career Level is ${title.level}.`
      : loc`Review the saved Crossroads title; choose a known GC-confirmed title or clear it.`;
    warnings.push(text);
    todo.push({ order: 54, tab: "training", always: true, error: true, text });
  }
  sys.actionDice.max =
    (lr?.actionDice ?? 0) + B.get("actionDice.count") + (misc.actionDice ?? 0) + (sys.crossroadsSession?.bonus ?? 0);
  delete sys.actionDice.crossroadsCalculation;
  if (earnedTitle && !sys.crossroadsSession?.problem)
    sys.actionDice.crossroadsCalculation = {
      ownedTitle: sys.crossroadsTitle,
      currentBonus: sys.crossroadsSession.bonus,
      nextBonus: sys.crossroadsSession.nextBonus,
      multiplier: fortuneBold && (lr?.actionDie ?? 4) === 12 ? 2 : 1,
      fixed: sys.companionOf?.feat === PERSONAL_LIEUTENANT
    };
  if (sys.crossroadsSession?.needsReview) {
    const text =
      sys.crossroadsSession.problem ??
      loc`Crossroads: the GC must review which title benefit was eligible when this session began. Existing dice are preserved.`;
    warnings.push(text);
    todo.push({ order: 54, tab: "training", always: true, error: true, text });
  }
  sys.actionDice.die = lr?.actionDie ?? 4;
  if (fortuneBold) {
    if (sys.actionDice.die === 12) {
      sys.actionDice.die = 6;
      sys.actionDice.max *= 2;
      // Each die gained from now on arrives as two d6 (p.181), session adjustments included.
      sys.actionDice.gainMultiplier = 2;
    } else sys.actionDice.die += 2;
  }
  // Personal Lieutenant (p.204): always exactly 1 action die.
  if (sys.companionOf?.feat === PERSONAL_LIEUTENANT) {
    sys.actionDice.max = 1;
    const review = sys.lieutenantOwner
      ? lieutenantReview(sys, sys.lieutenantOwner).warnings
      : [loc`Personal Lieutenant: the owner could not be found.`];
    for (const text of review) {
      warnings.push(text);
      todo.push({ order: 11, tab: "training", error: true, always: true, text });
    }
  }
  sys.adrenalineJunkieSource = adrenalineSource(sys);
  sys.actionDieAwardSummary = actionDieAwardSummary(sys);
  sys.combatMovement = combatMovementRules(sys);
  sys.senses = baseSensoryRanges(sys);
  sys.cqbRange = campaignCQBRange(sys.activeFeatNames, sys.campaignEffects);
  const campaignDice = sys.companionOf?.ownerUuid
    ? { step: 0, noExplode: false, explodeLow: false }
    : campaignActionDice();
  if (campaignDice.step > 0) sys.actionDice.die = Math.min(12, sys.actionDice.die + 2 * campaignDice.step);
  sys.actionDice.explodes = !campaignDice.noExplode;
  sys.actionDice.explodeLow = campaignDice.explodeLow;
  sys.actionDice.explodeAt = sys.activeFeatNames.includes("Lady Luck's Smile")
    ? sys.actionDice.die - 1
    : sys.actionDice.die;
  sys.actionDice.bonus = B.get("actionDice.bonus");
}

/** Step 9: skill totals. */
function deriveSkillTotals(state) {
  const {
    sys,
    cfg,
    T,
    warnings,
    todo,
    plural,
    classItems,
    progression,
    level,
    classLevels,
    classAtLevel,
    lr,
    abil,
    stageAt,
    maximumRanksAt,
    skillDefs,
    talentClassSkill,
    skillRanks,
    purchasedRanks,
    skillPurchaseIssues,
    purchaseIssue,
    skillPoints,
    B
  } = state;
  const maxRanks = lr?.maxRanks ?? 0;
  sys.maxRanks = maxRanks;
  const anyClass = new Set(
    classItems.filter(c => classLevels[c.system.identifier || c.name]).flatMap(c => c.system.classSkills ?? [])
  );
  if ((classFeatureLevels(sys).schemer ?? 0) >= 6) for (const key of Object.keys(cfg.skills)) anyClass.add(key);
  if (sys.campaignEffects?.allSkillsClass === 1 && !sys.companionOf?.ownerUuid)
    for (const key of Object.keys(cfg.skills)) anyClass.add(key);
  const featureLevels = classFeatureLevels(sys);
  const suspendedClass = Object.entries(classLevels).some(([id, owned]) => owned > (featureLevels[id] ?? 0));
  const checkPenaltyByAbility = {};
  const abilityPenaltyByAbility = {};
  for (const a of ABILITIES) {
    abilityPenaltyByAbility[a] = conditionSkillPenalty(sys, a);
    checkPenaltyByAbility[a] = skillPenaltyEntries(sys, skillConditionCheckPenaltyEntries(sys, a)).reduce(
      (n, row) => n + row.value,
      0
    );
  }
  const halveSkillPenalties = (sys.campaignEffects?.skillPenaltyDivisor ?? 1) === 2;
  const classSkillRuleSet = new Set();
  const take10NormalSet = new Set();
  for (const rule of sys.classSkillRules) {
    if (rule.grantsClassSkill) classSkillRuleSet.add(rule.skill);
    if (rule.take10Normal) take10NormalSet.add(rule.skill);
  }
  const derivedSkills = {};
  for (const sd of skillDefs) {
    const stored = sys.skills?.[sd.key] ?? {};
    const ranks = skillRanks[sd.key] ?? 0;
    const appearanceMod =
      sd.key === "cultures" || sd.key === "impress" || sd.key === "networking" || sd.key === "profession"
        ? sys.lifestyleAppearance
        : 0;
    const bonus = B.get(`skills.${sd.key}.misc`) + (stored.misc ?? 0) + appearanceMod;
    const rawMiscEntries = B.entries.get(`skills.${sd.key}.misc`) ?? [];
    let condDelta = 0;
    if (halveSkillPenalties && rawMiscEntries.length) {
      const condEntries = skillConditionEntries(sys, rawMiscEntries);
      condDelta = stackedBonuses(skillPenaltyEntries(sys, condEntries)) - stackedBonuses(condEntries);
    }
    const totalFor = a => {
      // Sickened is among the skill's bonus sources: it comes back out here and is charged on the check instead.
      const normalSkillBonus = ranks + bonus + abil[a].mod - sickenedPenalty(sys),
        intrinsicDelta = halveSkillPenalties ? intrinsicSkillPenaltyDelta(sys, a, stored.misc ?? 0, appearanceMod) : 0,
        condition = skillBonusCondition(sys, normalSkillBonus + condDelta + intrinsicDelta),
        checkPenalty = checkPenaltyByAbility[a];
      return {
        ability: a,
        normalSkillBonus,
        skillBonus: condition.total,
        conditionBonusAdjustment: condition.adjustment,
        checkPenalty,
        total: condition.total + checkPenalty
      };
    };
    const totals = sd.abilities.map(totalFor);
    // Rows for attributes only an action's own check uses. They stay out of `totals`, so the sheet and the
    // attribute choice show the skill's own attributes only.
    const checkTotals = (ACTION_CHECK_ABILITIES[sd.key] ?? []).filter(a => !sd.abilities.includes(a)).map(totalFor);
    const chosen =
      stored.ability && sd.abilities.includes(stored.ability)
        ? totals.find(t => t.ability === stored.ability)
        : totals.reduce((a, b) => (b.total > a.total ? b : a));
    const capRow = stepLookup(T.skillCap, ranks);
    const rankPurchaseMax = maximumRanksAt(sd.key, level, true);
    const skillMaxRanks = suspendedClass ? Math.max(rankPurchaseMax, purchasedRanks[sd.key] ?? 0) : rankPurchaseMax;
    const abilityPenalties = {};
    for (const a of sd.abilities) abilityPenalties[a] = abilityPenaltyByAbility[a];
    const baseThreatEntries = B.entries.get(`skills.${sd.key}.baseThreat`);
    let baseThreat = 20;
    if (baseThreatEntries) for (const e of baseThreatEntries) if (e.value < baseThreat) baseThreat = e.value;
    const errorFloorEntries = B.entries.get(`skills.${sd.key}.errorFloor`);
    let errorFloor = 0;
    if (errorFloorEntries) for (const e of errorFloorEntries) if (e.value > errorFloor) errorFloor = e.value;
    derivedSkills[sd.key] = {
      ...stored,
      key: sd.key,
      name: sd.name,
      focus: sd.focus,
      abilities: sd.abilities,
      abilityPenalties,
      bonusEntries: rawMiscEntries,
      threatAdjustment: B.get(`skills.${sd.key}.threat`),
      ranks,
      purchasedRanks: purchasedRanks[sd.key] ?? 0,
      bonus,
      totals,
      checkTotals,
      ability: chosen.ability,
      total: chosen.total,
      isClass:
        anyClass.has(sd.key) || talentClassSkill.has(sd.key) || !!stored.classSkill || classSkillRuleSet.has(sd.key),
      classOverride: !!stored.classSkill,
      threat: baseThreat - B.get(`skills.${sd.key}.threat`),
      errorFloor,
      take10TimeMultiplier: take10NormalSet.has(sd.key) ? 1 : 2,
      errorReductionZero: B.get(`skills.${sd.key}.errorReductionZero`),
      errorReduction: B.get(`skills.${sd.key}.errorReduction`),
      cap:
        sys.campaignEffects?.uncappedSkills === 1
          ? null
          : Math.min(60, capRow + B.get(`skills.${sd.key}.originCap`)) +
            B.get(`skills.${sd.key}.cap`) +
            (ranks === 0 ? B.get("untrainedSkillCap") : 0),
      maxRanks: skillMaxRanks,
      rankPurchaseMax,
      overMax: ranks > skillMaxRanks
    };
    if (ranks > skillMaxRanks) {
      warnings.push(loc`${sd.name}: ${ranks} ranks exceeds the maximum of ${skillMaxRanks}.`);
      todo.push({
        order: 29,
        always: true,
        error: true,
        // Ranks past a maximum are a pick to fix, not points spent: they are not added to the overspend.
        tab: "skills",
        field: `skillpts.${sd.key}`,
        text: loc`${sd.name} is over its rank maximum (${ranks} / ${skillMaxRanks}): remove ${ranks - skillMaxRanks}.`
      });
    }
  }
  sys.skillTotals = derivedSkills;
  const overrides = skillDefs.filter(s => sys.skills?.[s.key]?.classSkill).length;
  sys.classSkillPicks = { available: B.get("classSkillPicks"), used: overrides };
  if (overrides > sys.classSkillPicks.available)
    warnings.push(loc`Extra class skills: ${overrides - sys.classSkillPicks.available} over the available choices.`);
  if (sys.classSkillPicks.available > overrides) {
    todo.push({
      order: 31,
      tab: "skills",
      text: loc`${plural(sys.classSkillPicks.available - overrides, "extra class skill")} to choose.`
    });
  }

  // Skill points per level.
  const { isClassSkillAt } = state;
  skillPoints.forEach((sp, idx) => {
    const career = idx + 1;
    const ranksSnap = sp._ranksSnap;
    const purchasedSnap = sp._purchasedSnap;
    const levelSkills = {};
    const levelClassSkills = [];
    for (let s = 0; s < skillDefs.length; s++) {
      const sd = skillDefs[s];
      const cs = isClassSkillAt(sd.key, idx);
      if (cs) levelClassSkills.push(sd.key);
      levelSkills[sd.key] = {
        ranks: ranksSnap[sd.key] ?? 0,
        purchasedRanks: purchasedSnap[sd.key] ?? 0,
        maxRanks: maximumRanksAt(sd.key, career),
        classSkill: cs
      };
    }
    delete sp._ranksSnap;
    delete sp._purchasedSnap;
    sp.skills = levelSkills;
    sp.classSkills = levelClassSkills;
    const ci = classAtLevel[idx];
    // Skill points are earned once. Later INT damage/temporary changes do not
    // rewrite them; legacy records reconstruct their permanent score at that level.
    const earnedInt = progression[idx].intelligenceModifier;
    const historicalInt = Number.isFinite(earnedInt)
      ? earnedInt
      : Math.floor((stageAt(idx + 1).abilities.int.value - (sys.abilities.int.misc ?? 0) - 10) / 2);
    sp.intelligenceModifier = historicalInt;
    // Still at first level, the recorded Int follows the build: a talent swap that changes Int is flagged here.
    if (idx === 0 && Number(sys.level) === 1 && Number.isFinite(earnedInt)) {
      const nowInt = Math.floor((stageAt(1).abilities.int.value - (sys.abilities.int.misc ?? 0) - 10) / 2);
      if (Number.isFinite(nowInt) && nowInt !== earnedInt)
        todo.push({
          order: 31,
          error: true,
          tab: "classes",
          field: "progression.0.intelligenceModifier",
          text: loc`Int has changed since level 1 was taken: set its INT to ${nowInt >= 0 ? "+" : ""}${nowInt}.`
        });
    }
    const keySkillPoint =
      ci && (ci.system.identifier || ci.name) === "virtuoso" && cfg.skills[ci.system.keySkill] ? 1 : 0;
    const schemerLevel = ci?.system.identifier === "schemer" ? (stageAt(idx + 1).classLevels.schemer ?? 0) : 0;
    sp.classGrantPoints = schemerLevel === 6 ? 12 : schemerLevel === 10 ? 24 : 0;
    sp.classGrantName = schemerLevel === 6 ? "Evolved Mind" : schemerLevel === 10 ? "Hyperconscious" : "";
    sp.available =
      availableSkillPoints(ci?.system.skillPoints ?? 0, historicalInt, stageAt(idx + 1).bonus("skillPoints"), idx + 1) +
      keySkillPoint +
      sp.classGrantPoints;
    if (keySkillPoint && !(Number(progression[idx].skills?.[ci.system.keySkill]) >= 1))
      warnings.push(
        loc`Level ${idx + 1}: the Virtuoso bonus skill point must be spent on ${cfg.skills[ci.system.keySkill].name}.`
      );
    sp.remaining = sp.available - sp.spent;
    sp.className = ci?.name ?? "?";
    if (sp.remaining < 0) {
      const paidSkills = Object.entries(progression[idx].skills ?? {})
        .filter(([key, points]) => cfg.skills[key] && Number(points) > 0)
        .sort((a, b) => Number(b[1]) - Number(a[1]));
      const message = loc`Level ${idx + 1}: ${-sp.remaining} ${countNoun(-sp.remaining, loc`skill point`, loc`skill points`)} overspent.`;
      warnings.push(message);
      purchaseIssue("career-budget", idx + 1, message);
      todo.push({
        order: 29,
        always: true,
        error: true,
        over: -sp.remaining,
        tab: "skills",
        skillLevel: idx + 1,
        ...(paidSkills.length ? { field: `skillpts.${paidSkills[0][0]}` } : {}),
        text: loc`Level ${idx + 1} skill points overspent by ${-sp.remaining}: reduce ${paidSkills.map(([key]) => cfg.skills[key].name).join(", ") || loc`the allocation`}.`
      });
    }
    sp.issues = skillPurchaseIssues.filter(issue => issue.level === idx + 1);
  });
  sys.skillPoints = skillPoints;
  sys.skillPurchaseIssues = skillPurchaseIssues;
  const spLeft = skillPoints.filter(sp => sp.remaining > 0);
  if (spLeft.length) {
    todo.push({
      order: 30,
      tab: "skills",
      skillLevel: spLeft[0].level,
      text: loc`Skill points unspent: ${spLeft.map(sp => `level ${sp.level} (${sp.remaining})`).join(", ")}.`
    });
  }
}

/** Step 10: feat slots. */
function deriveFeatSlots(state) {
  const { sys, cfg, items, warnings, todo, plural, classItems, classLevels, inherited, lr, featItems, featTrees, B } =
    state;
  const slots = {
    any:
      campaignFeatCount(sys.level, lr?.feats ?? 0, sys.campaignEffects) +
      B.get("featSlots.any") +
      sys.featAcquisitionSources.filter(s => s.kind === "featPurchase").length
  };
  for (const t of Object.keys(cfg.featTrees)) slots[t] = B.get(`featSlots.${t}`);
  if (sys.modularCreation?.valid) {
    slots.any += sys.modularCreation.bought;
    for (const [tree, count] of Object.entries(sys.modularCreation.surrendered)) slots[tree] -= count;
  }
  const classGrantCounts = new Map();
  const originGrantNames = new Set(
    items
      .filter(i => i.type === "origin")
      .flatMap(i => i.system.grants ?? [])
      .map(norm)
  );
  for (const cls of classItems)
    for (const grant of cls.system.featGrants ?? []) {
      if (grant.level <= (classLevels[cls.system.identifier || cls.name] ?? 0)) {
        const name = norm(grant.feat);
        classGrantCounts.set(name, (classGrantCounts.get(name) ?? 0) + 1);
      }
    }
  for (const grant of inherited.grants) {
    const name = norm(grant.name);
    classGrantCounts.set(name, (classGrantCounts.get(name) ?? 0) + 1);
  }
  const replacementGrants = [];
  for (const [name, count] of classGrantCounts) {
    const owned = featItems.find(f => norm(ruleName(f)) === name && f.system.featKind !== "temporary");
    if (!owned) continue;
    const replacements = !owned.system.granted ? count : Math.max(0, count + (originGrantNames.has(name) ? 1 : 0) - 1);
    if (replacements) {
      slots[owned.system.tree] = (slots[owned.system.tree] ?? 0) + replacements;
      replacementGrants.push({ name: owned.name, tree: owned.system.tree, count: replacements });
    }
  }
  const spent = {};
  for (const f of featItems)
    if (!f.system.granted && !["temporary", "virtual"].includes(f.system.featKind))
      spent[f.system.tree] = (spent[f.system.tree] ?? 0) + 1;
  const campaignAllocation = campaignFeatSlots(slots, spent, sys.campaignEffects);
  Object.assign(slots, campaignAllocation.slots);
  let overflow = 0;
  const trees = {};
  for (const t of Object.keys(cfg.featTrees)) {
    const s = spent[t] ?? 0;
    trees[t] = { slots: slots[t], spent: s, owned: featTrees[t] ?? 0 };
    overflow += Math.max(0, s - slots[t]);
  }
  for (const [t, s] of Object.entries(spent)) if (!(t in cfg.featTrees)) overflow += s;
  sys.feats = { any: { slots: slots.any, spent: overflow, remaining: slots.any - overflow }, trees, replacementGrants };
  if (campaignAllocation.replacements.length) sys.feats.campaignReplacements = campaignAllocation.replacements;
  if (overflow > slots.any) {
    const text = loc`${overflow - slots.any} ${countNoun(overflow - slots.any, loc`more feat`, loc`more feats`)} taken than available.`;
    warnings.push(text);
    // An overspend is a step to put right: it keeps the feats step open.
    const newest = [...featItems]
      .reverse()
      .find(item => !item.system.granted && !["temporary", "virtual"].includes(item.system.featKind));
    todo.push({
      order: 40,
      tab: "feats",
      error: true,
      over: overflow - slots.any,
      always: true,
      field: newest ? `removeFeat:${newest.id}` : undefined,
      text
    });
  }
  const unusedTree = Object.entries(trees)
    .filter(([, v]) => v.slots > v.spent + (v.lent ?? 0))
    .map(([t, v]) => `${v.slots - v.spent - (v.lent ?? 0)} ${cfg.featTrees[t]}`);
  sys.feats.unusedTreeSlots = unusedTree;
  const openAny = Math.max(0, sys.feats.any.remaining),
    openTree = Object.values(trees).reduce((sum, v) => sum + Math.max(0, v.slots - v.spent - (v.lent ?? 0)), 0),
    openTotal = openAny + openTree;
  if (openTotal > 0)
    todo.push({
      order: 40,
      tab: "feats",
      weight: openTotal,
      // As the talent and class steps do: the step opens the browser, so letters typed next reach its search.
      browse: {
        type: "feat",
        originType: openAny
          ? ""
          : (Object.entries(trees).find(([, value]) => value.slots > value.spent + (value.lent ?? 0))?.[0] ?? "")
      },
      text: loc`${plural(openTotal, "feat slot")} open: ${[...(openAny ? [loc`${openAny} any tree`] : []), ...unusedTree].join("; ")}.`
    });
}

/** Prerequisite-required slice of Step 11: focuses and active identity (read by `prerequisiteContext`). */
function deriveFocusesForPrereqs(state) {
  const { sys, cfg, items, activeFeatIds, progression, level, stageAt, skillRanks, purchasedRanks, B } = state;
  // `focusTotals` reads `sys.skillTotals[k].purchasedRanks` / `.ranks` for the 4 focus skills; populate that
  // lightweight view before full `deriveSkillTotals` runs post-convergence.
  sys.skillTotals = {
    cultures: { ranks: skillRanks.cultures ?? 0, purchasedRanks: purchasedRanks.cultures ?? 0 },
    drive: { ranks: skillRanks.drive ?? 0, purchasedRanks: purchasedRanks.drive ?? 0 },
    profession: { ranks: skillRanks.profession ?? 0, purchasedRanks: purchasedRanks.profession ?? 0 },
    science: { ranks: skillRanks.science ?? 0, purchasedRanks: purchasedRanks.science ?? 0 }
  };
  const earnedInt = sys.startingIntelligenceModifier ?? progression[0]?.intelligenceModifier;
  const initialInt = Number.isFinite(earnedInt)
    ? earnedInt
    : Math.floor((stageAt(1).abilities.int.value - (sys.abilities.int.misc ?? 0) - 10) / 2);
  const focuses = focusTotals(sys, items, cfg, target => B.get(target), {
    level,
    startingIntelligence: initialInt,
    activeFeatIds
  });
  sys.focusTotals = focuses.totals;
  sys.focusReview = focuses.review;
  // Flawless Identity (p.209): the identity in use adds its Profession focus.
  sys.activeIdentityState = activeIdentity(sys);
  if (sys.activeIdentityState && sys.focusTotals?.profession)
    sys.focusTotals.profession = professionFocusesWithIdentity(sys, sys.focusTotals.profession);
  state.focuses = focuses;
}

/** Post-convergence Step 11: proficiency/focus warnings, interests, contacts and subplots. */
function deriveProficiencies(state) {
  const { sys, cfg, items, warnings, activeFeatIds, todo, plural, level, tb, lr, purchasedRanks, B, focuses } = state;
  const { available: profAvail, used: profUsed } = sys.proficiencyPicks;
  if (profUsed > profAvail) {
    const text = loc`${profUsed - profAvail} more weapon proficiencies/fortes than available.`;
    warnings.push(text);
    todo.push({ order: 50, tab: "training", error: true, over: profUsed - profAvail, always: true, text });
  }
  if (profUsed < profAvail)
    todo.push({
      order: 50,
      tab: "training",
      text: `${plural(profAvail - profUsed, loc`weapon proficiency/forte pick`)} left.`
    });
  warnings.push(...identityReview(sys));
  sys.temporaryFocusGrants = focuses.temporaryGrants;
  sys.skillForteTotals = focuses.activeFortes;
  sys.forcedFocuses = Object.fromEntries(Object.entries(focuses.forced).map(([key, value]) => [key, [...value]]));
  sys.focusPicks = focuses.picks;
  warnings.push(...focuses.warnings);
  for (const text of focuses.warnings) todo.push({ order: 51, tab: "training", error: true, always: true, text });
  for (const entry of focuses.pending) {
    const pending = typeof entry === "string" ? { tab: "training", text: entry } : entry;
    todo.push({ order: 51, ...pending });
  }
  const focusLeft = Object.entries(sys.focusPicks)
    .filter(([, value]) => value.remaining > 0)
    .map(
      ([key, value]) =>
        `${key === "generic" ? loc`Extra focuses & fortes` : key.charAt(0).toUpperCase() + key.slice(1)} ${value.remaining}`
    );
  // Next setup step goes to the first group that still has picks, not to the first box on the tab.
  const firstFocusGroup = Object.entries(sys.focusPicks).find(([, value]) => value.remaining > 0)?.[0];
  if (focusLeft.length)
    todo.push({
      order: 51,
      tab: "training",
      ...(firstFocusGroup ? { field: `focus:${firstFocusGroup}` } : {}),
      text: loc`Focuses/fortes to choose: ${focusLeft.join(", ")}.`
    });

  const interestList = String(sys.interests ?? "")
    .split(/[\n,;]+/)
    .map(s => s.trim())
    .filter(Boolean);
  sys.interestPicks = {
    available:
      sys.companionOf?.feat === PERSONAL_LIEUTENANT
        ? 0
        : Math.max(0, tb.interestBase + B.get("interests") - (sys.relinquishedInterests ?? 0)),
    used: new Set(interestList.map(norm)).size
  };
  if (sys.interestPicks.used !== interestList.length) {
    const text = loc`Interests must be distinct.`;
    warnings.push(text);
    todo.push({ order: 52, tab: "training", error: true, always: true, text });
  }
  sys.interestPicks.remaining = sys.interestPicks.available - sys.interestPicks.used;
  if (sys.interestPicks.remaining > 0)
    todo.push({ order: 52, tab: "training", text: loc`${plural(sys.interestPicks.remaining, "interest")} to choose.` });

  if (sys.interestPicks.remaining < 0) {
    const text = loc`Interests: ${-sys.interestPicks.remaining} over the limit.`;
    warnings.push(text);
    todo.push({ order: 52, tab: "training", error: true, over: -sys.interestPicks.remaining, always: true, text });
  }
  sys.contactFeatBindings = items
    .filter(
      i =>
        sys.companionOf?.feat !== PERSONAL_LIEUTENANT &&
        i.type === "feat" &&
        activeFeatIds.has(i.id) &&
        Object.hasOwn(CONTACT_FEATS, ruleName(i))
    )
    .map(i => ({
      id: i.id,
      name: i.name,
      primaryName: i.system.choice ?? "",
      theme: i.system.contactTheme ?? "",
      themeConfirmed: i.system.contactThemeConfirmed === true,
      mode: i.system.contactGrantMode ?? "associate",
      acquiredAtLevel: i.system.acquiredAtLevel ?? 0
    }));
  sys.contactFeatGrants = contactFeatGrants(sys);
  const pendingContactGrants = sys.contactFeatGrants.filter(g => !g.valid);
  for (const g of pendingContactGrants) todo.push({ order: 53, tab: "feats", text: g.name + ": " + g.reason });
  sys.networkingContactFeatGrants =
    sys.companionOf?.feat === PERSONAL_LIEUTENANT ? [] : networkingContactFeatGrants(sys);
  for (const g of sys.networkingContactFeatGrants.filter(g => !g.valid))
    warnings.push((g.name || loc`Networking contact`) + ": " + g.reason);
  const contactsAvail =
    sys.companionOf?.feat === PERSONAL_LIEUTENANT
      ? 0
      : (level > 0 ? 1 : 0) +
        B.get("contacts") -
        2 * sys.contactFeatBindings.length +
        sys.contactFeatGrants.reduce((n, g) => n + g.credit, 0) +
        sys.networkingContactFeatGrants.filter(g => g.valid).length +
        Math.floor((purchasedRanks.networking ?? 0) / 4);
  const contactReview = contactChoices(sys.contacts ?? []),
    contactsUsed = contactReview.used;
  for (const text of contactReview.warnings) {
    warnings.push(text);
    todo.push({ order: 53, tab: "training", error: true, always: true, text });
  }
  sys.contactPicks = { available: contactsAvail, used: contactsUsed, remaining: contactsAvail - contactsUsed };
  if (contactsUsed > contactsAvail) {
    const text = loc`Contacts: ${contactsUsed - contactsAvail} ${countNoun(contactsUsed - contactsAvail, loc`choice`, loc`choices`)} over the limit.`;
    warnings.push(text);
    todo.push({ order: 53, tab: "training", error: true, over: contactsUsed - contactsAvail, always: true, text });
  }
  for (const contact of sys.contacts ?? []) warnings.push(...reviewContactPeople(contact).problems);
  if (contactsUsed < contactsAvail)
    todo.push({
      order: 53,
      tab: "training",
      text: `${plural(contactsAvail - contactsUsed, "contact choice")} unused.`
    });

  const unfinishedSubplots = (sys.subplots ?? []).filter(row => !row.complete),
    minimumSubplots =
      sys.companionOf?.feat === PERSONAL_LIEUTENANT ? 0 : sys.activeFeatNames.includes("Trouble Magnet") ? 1 : 0;
  // A row counts once it names or describes its Subplot (p.53); a blank row is not a Subplot yet.
  const subplotsInPlay = unfinishedSubplots.filter(
    row => String(row.name ?? "").trim() || String(row.notes ?? "").trim()
  ).length;
  const subplotValidation = subplotPlan(sys, cfg.tables.crossroads);
  for (const { text } of subplotValidation.errors) {
    warnings.push(text);
    todo.push({ order: 54, tab: "training", error: true, always: true, text });
  }
  sys.subplotPicks = {
    available:
      sys.companionOf?.feat === PERSONAL_LIEUTENANT
        ? 0
        : (lr?.subplots ?? 0) + B.get("subplots") + (sys.campaignEffects.extraSubplots ?? 0),
    used: subplotsInPlay,
    minimum: minimumSubplots,
    inPlay: subplotValidation.active.length,
    needsSubplot: subplotValidation.active.length < minimumSubplots
  };
  if (sys.subplotPicks.needsSubplot) {
    warnings.push(loc`Trouble Magnet: at least one unfinished Subplot must be in play (p.191).`);
    todo.push({ order: 54, tab: "training", text: loc`Trouble Magnet: keep at least one unfinished Subplot in play.` });
  }
  if (
    sys.campaignEffects.debtSubplot &&
    !sys.companionOf?.ownerUuid &&
    !(sys.subplots ?? []).some(row => /\bdebt\b/i.test(String(row.name ?? "")))
  )
    todo.push({
      order: 54,
      tab: "training",
      text: loc`Record the Debt Subplot required by Shoe String Budget (pp.55,408).`
    });
  if (sys.subplotPicks.used > sys.subplotPicks.available) {
    const over = sys.subplotPicks.used - sys.subplotPicks.available;
    const text = loc`Subplots: ${over} ${countNoun(over, loc`unfinished Subplot`, loc`unfinished Subplots`)} over the limit.`;
    warnings.push(text);
    todo.push({ order: 54, tab: "training", error: true, over, always: true, text });
  }
}

/** Step 12: wealth and mission gear. */
function deriveWealthAndGear(state) {
  const { sys, allItems, items, T, warnings, todo, plural, base, gearBase, abil, B, misc } = state;
  const wealthTotal =
    sys.companionOf?.feat === PERSONAL_LIEUTENANT
      ? 0
      : base.wealth +
        B.get("wealth") +
        Math.max(0, abil.cha.mod) +
        (misc.wealth ?? 0) +
        (sys.campaignEffects.startingWealth ?? 0);
  const alloc = sys.wealthAllocation ?? {};
  const allocated = (alloc.lifestyle ?? 0) + (alloc.possessions ?? 0) + (alloc.spendingCash ?? 0);
  const lifestyleRaw = 1 + B.get("lifestyle") + (alloc.lifestyle ?? 0);
  const possessionsRaw = 1 + B.get("possessions") + (alloc.possessions ?? 0);
  const cashRaw = 1 + B.get("spendingCash") + (alloc.spendingCash ?? 0);
  for (const [name, value] of Object.entries({
    Lifestyle: lifestyleRaw,
    Possessions: possessionsRaw,
    "Spending Cash": cashRaw
  }))
    if (value > 10) warnings.push(loc`${name}: maximum rank is 10.`);
  const lifestyle = computeLifestyleRank(sys, B),
    possessions = clamp(possessionsRaw, 1, 10),
    cash = clamp(cashRaw, 1, 10);
  const lsRow = T.lifestyle[clamp(lifestyle, 1, T.lifestyle.length) - 1];
  const posRow = T.possessions[clamp(possessions, 1, T.possessions.length) - 1];
  sys.wealth = {
    total: wealthTotal,
    allocated,
    remaining: wealthTotal - allocated,
    lifestyle: {
      rank: lifestyle,
      ...lsRow,
      appearanceMod: sys.lifestyleAppearance,
      appearanceFeatBonus: B.get("appearance")
    },
    possessions: { rank: possessions, picks: posRow?.picks },
    // Table 7.4 under the Historical quality (p.407).
    spendingCash: { rank: cash, amount: periodMoney(100 * cash * cash) }
  };
  if (sys.companionOf?.feat === PERSONAL_LIEUTENANT) {
    sys.wealth.lifestyle = { rank: 0, appearanceMod: B.get("appearance"), appearanceFeatBonus: B.get("appearance") };
    sys.wealth.possessions = { rank: 0, picks: "" };
    sys.wealth.spendingCash = { rank: 0, amount: 0 };
    sys.lifestyleAppearance = B.get("appearance");
  }
  sys.wealth.possessions.budget = possessionBudget(items, sys.wealth.possessions.picks, sys);
  warnings.push(...sys.wealth.possessions.budget.warnings);
  // Possessions the Wealth allowance cannot pay for keep the Gear step open, like a Wealth overspend.
  const unfundedPossessions = sys.wealth.possessions.budget.unfunded ?? 0;
  if (unfundedPossessions > 0)
    todo.push({
      order: 60,
      always: true,
      error: true,
      over: unfundedPossessions,
      tab: "gear",
      category: "gear-review",
      field: `item:${sys.wealth.possessions.budget.assignments.find(row => row.unfunded)?.id}:system.possessionSource`,
      text: loc`Possessions cannot fund ${sys.wealth.possessions.budget.assignments
        .filter(row => row.unfunded)
        .map(row => `${row.name} (Caliber ${["I", "II", "III", "IV", "V"][row.caliber - 1]})`)
        .join(", ")}; review each item’s Caliber and source, or remove it.`
    });
  const unclassified = items.filter(item => gearSourceKind(item, items) === "unclassified" && !isResourceLock(item));
  for (const item of unclassified) {
    const ammunition = isAmmunitionItem(item);
    const ineligibleForWealth = wealthPossessionIneligible(item);
    const text = ammunition
      ? loc`${item.name}: mark as a Common Item, link to a weapon’s included stockpile, or record its purchase/GC grant (ammunition cannot use a Wealth Possession).`
      : ineligibleForWealth
        ? loc`${item.name}: mark as a Common Item, record its purchase/GC grant, or set a Caliber I–V pick (Caliber 0 items cannot use a Wealth Possession).`
        : loc`${item.name}: choose its Possession, mission pick or purchase source before play.`;
    const field =
      ineligibleForWealth && item.type === "gear"
        ? `item:${item.id}:system.common`
        : ineligibleForWealth && item.type === "weapon" && ammunition
          ? `item:${item.id}:system.ammunitionOnly`
          : `item:${item.id}:system.possessionSource`;
    warnings.push(text);
    todo.push({
      order: 61,
      always: true,
      error: true,
      tab: "gear",
      category: "gear-review",
      field,
      text
    });
  }
  const approvalPending = items.filter(
    item => gearSourceKind(item) === "possession" && !item.system.possessionApproved
  );
  if (approvalPending.length)
    todo.push({
      order: 62,
      always: true,
      tab: "gear",
      category: "gear-review",
      field: "gearApproval",
      text:
        approvalPending.length === 1
          ? loc`1 Possession awaits GC approval.`
          : loc`${approvalPending.length} Possessions await GC approval.`
    });
  if (allocated > wealthTotal) {
    warnings.push(loc`Wealth overspent by ${allocated - wealthTotal}.`);
    // An overspend is a step to put right, not only a warning in a closed panel.
    todo.push({
      order: 60,
      always: true,
      error: true,
      over: allocated - wealthTotal,
      tab: "gear",
      text: loc`Wealth overspent by ${allocated - wealthTotal}: lower Lifestyle, Possessions or Spending Cash.`
    });
  }
  if (allocated < wealthTotal)
    todo.push({ order: 60, tab: "gear", text: loc`${plural(wealthTotal - allocated, "wealth point")} to allocate.` });

  const picks = {};
  for (const g of GEAR)
    picks[g] = {
      classGranted: Math.max(0, gearBase[g] ?? 0),
      available:
        sys.companionOf?.feat === PERSONAL_LIEUTENANT ? 0 : gearBase[g] + B.get(`gear.${g}`) + (misc[`gear${g}`] ?? 0),
      spent: 0
    };
  picks.CHA = { available: sys.companionOf?.feat === PERSONAL_LIEUTENANT ? 0 : Math.max(0, abil.cha.mod), spent: 0 };
  for (const i of items) {
    const p = i.system?.pick;
    if (!(p && picks[p] && i.type !== "class" && !managedAcquisition(sys, i))) continue;
    const count = i.system?.pickCount ?? 1;
    picks[p].spent += count;
  }
  const missionReserves = currentReserves(sys);
  // Shoe String Budget (p.408): a pick that falls below Caliber I is lost, so a Caliber I mission's picks buy nothing.
  if (
    missionReserves &&
    Number.isSafeInteger(missionReserves.caliber) &&
    missionReserves.caliber >= 1 &&
    missionReserves.caliber <= 5 &&
    campaignPickCaliber(missionReserves.caliber, sys.campaignEffects).lost
  ) {
    for (const key of Object.keys(picks)) picks[key].available = 0;
    warnings.push(
      loc`Shoe String Budget: this mission's gear picks fall below Caliber I, so they are lost and buy no gear (p.408).`
    );
  }
  const reservedAllocations = reserveAllocations(sys);
  for (const key of Object.keys(picks)) picks[key].spent += reservedAllocations[key] ?? 0;
  for (const [g, v] of Object.entries(picks)) {
    v.remaining = v.available - v.spent;
    if (v.remaining < 0) {
      const text = loc`Mission gear: ${-v.remaining} ${g} ${countNoun(-v.remaining, loc`pick`, loc`picks`)} over the limit.`;
      warnings.push(text);
      todo.push({
        order: 61,
        tab: "gear",
        category: "gear-review",
        error: true,
        over: -v.remaining,
        always: true,
        text
      });
    }
  }
  sys.gearPicks = picks;
  // An agent who owns no weapon and no armor is not ready to play, though gear is never forced on anyone.
  if (sys.level > 0 && !sys.companionOf?.feat && !items.some(i => i.type === "weapon" || i.type === "armor"))
    todo.push({
      order: 61,
      tab: "gear",
      browse: { type: "weapon", originType: "" },
      text: loc`No weapon or armor yet: browse weapons, or ask your GC what the mission will issue.`
    });
  sys.armorGrantStatus = armorGrantStatus(sys, items);
  warnings.push(...sys.armorGrantStatus.warnings);
  sys.bigStickStatus = bigStickStatus(sys, items);
  warnings.push(...sys.bigStickStatus.warnings);
  const missionExceptions = missionCaliberOptions(sys, items);
  sys.missionCaliberOptions = missionExceptions.options;
  warnings.push(...missionExceptions.warnings);
  warnings.push(...classGearWarnings(sys, allItems));
  // The picks lost come only from those the classes grant, and mission gear may fall to 0 (p.221): a penalty larger
  // than the class picks takes them all, and the rest is simply forfeit.
  const classPicks = GEAR.reduce((n, key) => n + Math.max(0, gearBase[key] ?? 0), 0);
  const penalty = Math.min(Math.max(0, -abil.cha.mod), classPicks);
  sys.chaPicksOwed = penalty;
  const lost = sys.gearPickLosses ?? {};
  const lossFor = key =>
    Number.isSafeInteger(lost[key] ?? 0) ? Math.min(Math.max(0, lost[key] ?? 0), picks[key].classGranted) : 0;
  const lostTotal = GEAR.reduce((n, key) => n + lossFor(key), 0);
  if (lostTotal !== penalty) {
    const text = loc`Charisma ${abil.cha.mod} costs ${penalty} ${countNoun(penalty, loc`mission gear pick`, loc`mission gear picks`)}; ${lostTotal} chosen so far. Choose which on the Gear tab, in the Charisma penalty list (it opens until they are chosen).`;
    warnings.push(text);
    todo.push({
      order: 61,
      always: true,
      error: true,
      tab: "gear",
      category: "gear-review",
      field: "charismaPicks",
      text
    });
  }
  for (const key of GEAR) {
    const value = lossFor(key),
      name = gearName(key);
    if (!Number.isSafeInteger(lost[key] ?? 0) || (lost[key] ?? 0) < 0 || (lost[key] ?? 0) > picks[key].classGranted) {
      const text = loc`Charisma loss: choose 0 to ${picks[key].classGranted} class-granted ${name} picks.`;
      warnings.push(text);
      todo.push({
        order: 61,
        always: true,
        error: true,
        tab: "gear",
        category: "gear-review",
        field: `system.gearPickLosses.${key}`,
        text
      });
    }
    picks[key].available = Math.max(0, picks[key].available - value);
    picks[key].remaining = picks[key].available - picks[key].spent;
    if (picks[key].remaining < 0)
      warnings.push(loc`After the Charisma loss, more ${name} picks are spent than remain. Return one ${name} item.`);
  }
  if (
    sys.campaignEffects.gearCaliberShift ||
    items.some(i => i.system?.campaignBonusOf && !i.system.possessionSource)
  ) {
    sys.campaignMissionBonusPicks = campaignMissionBonusPicks(sys, items);
    warnings.push(...sys.campaignMissionBonusPicks.warnings);
  } else delete sys.campaignMissionBonusPicks;
  // Negative standing (p.440): a burned agent keeps only personal Possessions, so no mission gear may be held.
  sys.standingStatus = standingStatus(sys);
  if (sys.standingStatus.burned) {
    const held = items.filter(
      i => ["weapon", "armor", "gear"].includes(i.type) && i.system?.pick && !i.system.possessionSource
    ).length;
    warnings.push(
      sys.standingStatus.liquidation
        ? loc`Targeted for liquidation (p.440): no mission gear, Requests or Gear checks, only personal Possessions.`
        : loc`Burned (p.440): no mission gear, Requests or Gear checks, only personal Possessions, until standing is back above 0.`
    );
    if (held)
      warnings.push(
        loc`Burned: ${held} ${countNoun(held, loc`mission gear pick`, loc`mission gear picks`)} ${held === 1 ? loc`is` : loc`are`} still on this sheet (p.440).`
      );
  }
  // Gear Restrictions (Table 7.8, p.437): the mission's lost picks, in the categories chosen at Intel, and any list of
  // allowed weapons or Mechanisms the GC keeps with the mission.
  const restriction = gearRestrictionsInForce(),
    restrictionLosses = sys.gearRestrictionLosses ?? {};
  warnings.push(...applyGearRestrictions(picks, restrictionLosses, items, restriction));
  sys.gearRestriction = {
    picks: restriction?.picks ?? 0,
    chooser: restriction?.chooser ?? "player",
    lists: restriction?.lists ?? [],
    // Shown while picks are lost, or while an earlier mission's losses are left to clear.
    show: (restriction?.picks ?? 0) > 0 || Object.values(restrictionLosses).some(value => Number(value) > 0)
  };
  sys.ammunitionConfigurations = {};
  for (const item of items.filter(i => i.type === "weapon")) {
    const configuration = ammunitionConfiguration(item.system);
    if (item.id) sys.ammunitionConfigurations[item.id] = configuration;
    if (configuration.applicable && (configuration.requiresChoice || configuration.needsReview))
      todo.push({
        order: 43,
        always: true,
        tab: "gear",
        category: "gear-review",
        field: `item:${item.id}:system.ammoCodeChoice`,
        text: `${item.name}: ${configuration.reason}`
      });
  }
  sys.reserveCapacity = Math.max(0, abil.wis.mod) + (hasProcure(sys) && currentReserves(sys)?.procureAtIntel ? 2 : 0);
  const reserveEntries = items.filter(i => ["weapon", "armor", "gear"].includes(i.type) && i.system.reserve);
  const activeReserves = currentReserves(sys);
  const validMissionCaliber =
    Number.isSafeInteger(activeReserves?.caliber) && activeReserves.caliber >= 1 && activeReserves.caliber <= 5;
  if (activeReserves && !validMissionCaliber) warnings.push(loc`Review the mission Caliber before choosing gear.`);
  for (const item of items.filter(i => i.system?.reserveAcquisition && !managedAcquisition(sys, i)))
    warnings.push(
      loc`${item.name}: its reserve-acquisition reference does not match a successful claimed transaction.`
    );
  sys.reserveUsed =
    reserveEntries.reduce((n, i) => n + (i.system.common ? commonItemBundles(i) : 1), 0) +
    (activeReserves ? activeReserves.common + Object.values(activeReserves.picks ?? {}).reduce((a, b) => a + b, 0) : 0);
  sys.activeMissionReserves = activeReserves;
  for (const item of items.filter(
    i =>
      i.system?.reserveAcquisition &&
      i.system.reserveAcquisition.epoch !== String(sys.usagePeriods?.mission ?? "initial")
  ))
    warnings.push(
      loc`${item.name}: acquired during an earlier mission; review its disposition before using it in this mission.`
    );
  if (sys.reserveUsed > sys.reserveCapacity)
    warnings.push(loc`Reserve picks/items: ${sys.reserveUsed} exceeds Wisdom's maximum ${sys.reserveCapacity}.`);
  const charismaCategories = sys.affiliationType === "freelance" ? ["E", "S", "V", "W"] : ["G", "T", "V", "R"];
  for (const item of items.filter(
    item => ["weapon", "armor", "gear", "vehicle"].includes(item.type) && item.system.pick
  )) {
    const category = pickCategory(item),
      pick = item.system.pick,
      // Historical (p.407): an item newer than the campaign year is a gadget one Caliber higher, never past V.
      era = historicalCaliber(item.system),
      caliber = era.caliber ?? 6;
    if (!era.available && !managedAcquisition(sys, item))
      warnings.push(
        loc`${item.name}: not yet introduced in the campaign year, and a gadget of it would pass Caliber V, so it cannot be had under Historical (p.407).`
      );
    // The allowance is the reserves' Caliber, or before reserves are allocated the running mission's (p.398).
    const allowance = activeReserves?.caliber ?? (Number.isSafeInteger(sys.missionCaliber) ? sys.missionCaliber : null);
    if (
      Number.isSafeInteger(allowance) &&
      allowance >= 1 &&
      allowance <= 5 &&
      era.available &&
      !managedAcquisition(sys, item) &&
      caliber > campaignPickCaliber(allowance, sys.campaignEffects).caliber
    ) {
      const exception =
        !!activeReserves &&
        bigStickMatches(sys, item) &&
        sys.bigStickMissionPick.missionCaliber === activeReserves.caliber &&
        sys.bigStickStatus.active &&
        activeReserves.caliber < 5 &&
        sys.weaponSpecialist?.proficiencies?.includes(item.system.proficiency) &&
        item.type === "weapon" &&
        category === "W" &&
        (pick === "W" || (pick === "CHA" && sys.affiliationType === "freelance")) &&
        (item.system.pickCount ?? 1) === 1 &&
        !item.system.possessionSource &&
        !item.system.common &&
        !item.system.ammunitionOnly &&
        !item.system.reserve &&
        caliber <= campaignPickCaliber(Math.min(5, activeReserves.caliber + 1), sys.campaignEffects).caliber;
      if (!exception && !missionCaliberMatches(sys, item))
        warnings.push(
          era.gadget
            ? loc`${item.name}: not yet introduced in the campaign year, so it is a Caliber ${["I", "II", "III", "IV", "V"][caliber - 1]} gadget (Historical, p.407), above this mission’s allowance.`
            : loc`${item.name}: Caliber exceeds this mission’s logged allowance; select a valid Big Stick exception or review another source-specific grant.`
        );
    }

    if (
      (item.system.quantity ?? 1) >
      (item.system.bundleSize ?? 1) * (item.system.pickCount ?? 1) +
        (managedAcquisition(sys, item) ? (item.system.reserveAcquisition?.bonusQuantity ?? 0) : 0)
    )
      warnings.push(
        loc`${item.name}: quantity exceeds its paid mission-pick bundles; review pick count or a source-specific extra-quantity grant.`
      );
    if (item.system.ammunitionOnly || ["Standard arrow", "Explosive arrow"].includes(ruleName(item)))
      warnings.push(
        loc`${item.name}: ammunition stockpiles cost upgrades/Common Items and cannot be acquired with an ordinary mission weapon pick.`
      );
    if (!GEAR.includes(category))
      warnings.push(loc`${item.name}: choose a valid equipment category before using a mission gear pick.`);
    else if (pick === "CHA" && !charismaCategories.includes(category))
      warnings.push(
        loc`${item.name}: this category is not permitted for ${sys.affiliationType ?? "faction"} Charisma picks.`
      );
    else if (pick !== "CHA" && pick !== category)
      warnings.push(
        era.gadget
          ? loc`${item.name}: not yet introduced in the campaign year, so it is paid for with a Gadget pick (Historical, p.407).`
          : loc`${item.name}: a ${pick} pick cannot buy ${category} gear.`
      );
  }

  for (const item of items.filter(i => i.type === "gear" && i.system.kitGrade && i.system.kitNonPortable)) {
    if (!String(item.system.kitLocation ?? "").trim())
      todo.push({
        order: 61,
        always: true,
        tab: "gear",
        category: "gear-review",
        text: loc`${item.name}: choose this non-portable kit's fixed location before using it.`
      });
    if (item.system.carried)
      warnings.push(loc`${item.name}: non-portable kit cannot be carried; use it at its location.`);
  }
  sys.commonItems = { count: sys.abilities.wis.value, perMission: Math.max(1, Math.ceil(sys.abilities.wis.value / 3)) };
  // Common Items use their own allowance; reserve setup reads the same count.
  sys.commonItems.used = commonItemsUsed(sys, items);
  sys.commonItems.remaining = sys.commonItems.count - sys.commonItems.used;
}

/** Step 13: experience. */
function deriveExperience(state) {
  const { sys, T, warnings, level } = state;
  sys.xpNext = level < 20 ? campaignXP(T.levels[level + 1]?.xp ?? null, sys.campaignEffects) : null;
  // Career levels follow XP thresholds (Table 1.3, p.27). A first-level character may start below its threshold,
  // so only later levels are checked; this is a reminder, as the GC may grant levels directly.
  const xpForLevel = campaignXP(T.levels[level]?.xp, sys.campaignEffects);
  if (level > 1 && Number.isFinite(xpForLevel) && (Number(sys.xp) || 0) < xpForLevel)
    warnings.push(loc`Career Level ${level} needs ${xpForLevel} XP; this character has ${Number(sys.xp) || 0}.`);

  sys.survivalStats = characterSurvivalStats(sys);
  sys.burrowCapabilities = burrowCapabilities(sys);
  sys.assistantGroupStatuses = (sys.assistantGroups ?? []).map(group => assistantGroupStatus(sys, group));
  sys.recoveryRates = level <= 20 ? recoveryRatePlan(sys) : null;
  if (level > 20) warnings.push(loc`Review Career Level: recovery rates require a printed level of 20 or lower.`);
}

/** Step 14: core abilities. */
function deriveCoreAbilities(state) {
  const { sys, warnings, coreItems } = state;
  sys.coreAbilities = coreItems.map(c => ({ className: c.name, ...c.system.coreAbility }));

  const eagle = eagleEyeState(sys);
  sys.eagleEyeActive = eagle.active ? eagle : null;
  if (eagle.review) warnings.push(loc`Review the saved Eagle Eye die result and range modifier.`);
}

/** Step 15: check prerequisites; run another pass if the set of qualifying feats changed, otherwise finish. */
function settlePrerequisites(state) {
  const {
    sys,
    cfg,
    options,
    allItems,
    items,
    warnings,
    legalFeatIds,
    activeFeatIds,
    todo,
    classById,
    progression,
    level,
    classLevels,
    skillRanks,
    featItems,
    rd
  } = state;
  const subOptions = {
    campaignEffects: sys.campaignEffects,
    featPurchases: sys.featPurchases,
    creationAttributes: sys.creationAttributes,
    creationPolicy: sys.creationPolicy,
    modularTrade: sys.modularTrade
  };
  const hasExpertWithReqs = Object.keys(classLevels).some(cid => {
    const ci = classById.get(cid);
    return !!(ci?.system.expert && ci.system.requirements);
  });
  const hasVirtualFeats = featItems.some(f => f.system.featKind === "virtual");
  const hasTempFeats = featItems.some(f => f.system.featKind === "temporary");
  let classQualificationSystem = options._classQualificationSystem ?? null;
  if (!classQualificationSystem && hasExpertWithReqs && (hasVirtualFeats || hasTempFeats)) {
    classQualificationSystem = computeAgent(
      cloneBaseSystem(sys, options._baseClone),
      items.filter(item => item.type !== "feat" || !["temporary", "virtual"].includes(item.system.featKind)),
      cfg,
      { ...subOptions, _skipSubSystems: true, _prereqOnly: true }
    );
  }
  let permanentSystem = options._permanentSystem ?? null;
  if (!permanentSystem) {
    permanentSystem = hasTempFeats
      ? computeAgent(
          cloneBaseSystem(sys, options._baseClone),
          items.filter(item => item.type !== "feat" || item.system.featKind !== "temporary"),
          cfg,
          {
            ...subOptions,
            ...(classQualificationSystem ? { _classQualificationSystem: classQualificationSystem } : {}),
            _skipSubSystems: true,
            _prereqOnly: true
          }
        )
      : sys;
  }
  if (!classQualificationSystem) classQualificationSystem = permanentSystem;
  const permanentSkillRanks =
    permanentSystem._skillRanks ??
    Object.fromEntries(Object.entries(permanentSystem.skillTotals ?? {}).map(([key, skill]) => [key, skill.ranks]));
  const featById = new Map(featItems.map(f => [f.id, f]));
  const featMeta = featItems.map(f => ({
    feat: f,
    isTemp: f.system.featKind === "temporary",
    acquisition: featAcquisition(f, sys.featAcquisitionSources, items, { campaignEffects: sys.campaignEffects }),
    historical: historicalFeatEligibility(f.system, { currentLevel: level }),
    exempt: f.system.granted && f.system.featKind !== "temporary",
    isCandidate: ruleName(f) === "Candidate",
    affectsPrereqs: featCanAffectPrereqs(f, cfg)
  }));
  const buildUsable = (activeSet, includeTemp) => {
    const usable = featItems.filter(
      other => activeSet.has(other.id) && (includeTemp || other.system.featKind !== "temporary")
    );
    const names = new Set([
      ...usable.map(other => norm(ruleName(other))),
      ...sys.virtualFeats.map(other => norm(ruleName(other)))
    ]);
    const trees = {};
    for (const other of usable) trees[other.system.tree] = (trees[other.system.tree] ?? 0) + 1;
    for (const other of sys.virtualFeats) trees[other.tree] = (trees[other.tree] ?? 0) + 1;
    return { usable, names, trees };
  };
  let curActiveFeatIds = activeFeatIds;
  let prereqWarnings;
  let prereqTodos;
  let eligible = curActiveFeatIds;
  let innerSteps = 0;
  const maxInnerSteps = featItems.length + 2;
  // Settle non-feedback feat prerequisite chains (e.g., Basics -> Mastery -> Supremacy) in-memory without
  // re-running full career/skill passes when newly activated feats cannot affect any non-feat prerequisite.
  for (;;) {
    const permUsable = buildUsable(curActiveFeatIds, false);
    const tempUsable = hasTempFeats ? buildUsable(curActiveFeatIds, true) : permUsable;
    const ctxByTreeCache = { perm: new Map(), temp: new Map() };
    const getPrereqBase = (isTemp, featTree) => {
      const cache = isTemp ? ctxByTreeCache.temp : ctxByTreeCache.perm;
      const key = featTree ?? "";
      let baseCtx = cache.get(key);
      if (!baseCtx) {
        const { usable, names, trees } = isTemp ? tempUsable : permUsable;
        baseCtx = prerequisiteContext(
          isTemp ? sys : permanentSystem,
          names,
          trees,
          isTemp ? skillRanks : permanentSkillRanks,
          {
            featTree: key,
            featChoices: usable
          }
        );
        cache.set(key, baseCtx);
      }
      return baseCtx;
    };
    prereqWarnings = [];
    prereqTodos = [];
    sys.featStatus = {};
    for (let i = 0; i < featMeta.length; i++) {
      const { feat: f, isTemp, acquisition, historical, exempt, isCandidate } = featMeta[i];
      let res;
      if (!legalFeatIds.has(f.id)) res = { ok: false, unmet: ["Invalid or unavailable feat selection"] };
      else if (!exempt && !historical.ok) res = { ok: false, unmet: [historical.reason] };
      else if (!acquisition.ok) res = { ok: false, unmet: [acquisition.reason] };
      else if (exempt) res = { ok: true, unmet: [] };
      else {
        const context = {
          ...getPrereqBase(isTemp, f.system.tree),
          prerequisiteLevel: acquisition.effectiveLevel,
          acquisitionLevel: featAcquisitionLevel(f.system),
          manualConfirmed: f.system.manualPrerequisitesConfirmed
        };
        res = checkPrerequisites(f.system.prerequisites, context);
      }
      if (res.ok && isCandidate)
        try {
          candidatePlan(sys, f);
        } catch (error) {
          res = { ok: false, unmet: [error.message] };
        }
      sys.featStatus[f.id] = res;
      if (!res.ok && !exempt) {
        const text = loc`${f.name}: prerequisites not met (${res.unmet.join("; ")}).`;
        prereqWarnings.push(text);
        // A feat on the sheet that the character does not qualify for keeps the Feats step open.
        prereqTodos.push({ order: 42, tab: "feats", error: true, text });
      }
    }
    eligible = new Set(
      featItems
        .filter(
          f =>
            legalFeatIds.has(f.id) &&
            (ruleName(f) !== "Candidate" || sys.featStatus[f.id]?.ok) &&
            ((f.system.granted && f.system.featKind !== "temporary") || sys.featStatus[f.id]?.ok)
        )
        .map(f => f.id)
    );
    let addedFeedback = false;
    let addedCount = 0;
    let removedCount = 0;
    for (const id of curActiveFeatIds) if (!eligible.has(id)) removedCount++;
    for (const id of eligible) {
      if (!curActiveFeatIds.has(id)) {
        addedCount++;
        const f = featById.get(id);
        if (f && featCanAffectPrereqs(f, cfg)) addedFeedback = true;
      }
    }
    if (removedCount === 0 && addedCount > 0 && !addedFeedback && innerSteps < maxInnerSteps) {
      curActiveFeatIds = eligible;
      innerSteps++;
      continue;
    }
    break;
  }
  const classQualificationRanks =
    classQualificationSystem._skillRanks ??
    Object.fromEntries(
      Object.entries(classQualificationSystem.skillTotals ?? {}).map(([key, skill]) => [key, skill.ranks])
    );
  // Keep entry evidence separate from present qualification: later losses suspend abilities, not owned progression.
  const expertStatuses = {},
    inactiveExpertClasses = [];
  if (hasExpertWithReqs) {
    const permanent = featItems.filter(
      f => curActiveFeatIds.has(f.id) && !["temporary", "virtual"].includes(f.system.featKind)
    );
    const permanentNames = new Set(permanent.map(f => norm(ruleName(f))));
    const permanentTrees = {};
    for (const f of permanent) permanentTrees[f.system.tree] = (permanentTrees[f.system.tree] ?? 0) + 1;
    const classContext = prerequisiteContext(
      classQualificationSystem,
      permanentNames,
      permanentTrees,
      classQualificationRanks
    );
    for (const cid of Object.keys(classLevels)) {
      const ci = classById.get(cid);
      if (!ci?.system.expert || !ci.system.requirements) continue;
      const firstEntry = progression.find(e => e.classId === cid);
      const status = expertClassQualification(ci.system, firstEntry, classContext, {
        entryCareer: progression.findIndex(entry => entry.classId === cid) + 1
      });
      expertStatuses[cid] = status;
      if (!status.active) inactiveExpertClasses.push(cid);
      const res = status.entry?.ok === false ? status.entry : status.current;
      if (!status.active)
        prereqWarnings.push(
          loc`${ci.name}: expert-class abilities are inactive (${status.earlyEntry ? loc`entered before Career Level 5` : status.malformedEntry ? loc`entry history needs review` : res.unmet.join("; ")}). Owned class levels, base totals, skills and acquired feats are retained.`
        );
      if (status.entryNeedsReview)
        prereqWarnings.push(loc`${ci.name}: original expert-class entry is unknown; the GC must review its history.`);
    }
  }
  sys.expertClassStatus = expertStatuses;

  // Re-evaluate to a fixed point, since enabling a qualified feat can unlock
  // other feats. Failed feats stay owned (and consume slots), but are inactive.
  const stable = eligible.size === activeFeatIds.size && [...eligible].every(id => activeFeatIds.has(id));
  const previousInactive = new Set(options.inactiveExpertClasses ?? []);
  const classStable =
    inactiveExpertClasses.length === previousInactive.size &&
    inactiveExpertClasses.every(id => previousInactive.has(id));
  const onlyNonFeedbackAdded =
    options._prereqOnly &&
    classStable &&
    !stable &&
    [...activeFeatIds].every(id => eligible.has(id)) &&
    [...eligible].every(id => activeFeatIds.has(id) || !featCanAffectPrereqs(featById.get(id), cfg));
  if (
    !onlyNonFeedbackAdded &&
    (!stable || !classStable) &&
    (options.pass ?? 0) < featItems.length + Object.keys(classLevels).length + 4
  ) {
    return computeAgent(sys, allItems, cfg, {
      ...options,
      ...(hasTempFeats ? { _permanentSystem: permanentSystem } : {}),
      ...(hasExpertWithReqs && hasVirtualFeats ? { _classQualificationSystem: classQualificationSystem } : {}),
      activeFeatIds: eligible,
      inactiveExpertClasses,
      pass: (options.pass ?? 0) + 1
    });
  }
  if (options._prereqOnly) return sys;
  // Converged final pass: run all non-prerequisite derivations once in exact canonical warning/todo order.
  deriveEquipmentAndLoad(state);
  deriveFinalTotals(state);
  deriveSkillTotals(state);
  deriveFeatSlots(state);
  deriveProficiencies(state);
  deriveWealthAndGear(state);
  deriveExperience(state);
  deriveCoreAbilities(state);
  delete sys._skillRanks;
  warnings.push(...prereqWarnings);
  todo.push(...prereqTodos);
  if (!stable) warnings.push(loc`Feat prerequisites did not converge; verify cyclic dependencies.`);
  if (!classStable)
    warnings.push(loc`Expert-class qualification did not converge; review dependent abilities and prerequisites.`);
  warnings.push(...sys.weaponSpecialist.warnings);
  for (const text of sys.weaponSpecialist.pending) todo.push({ order: 21, tab: "classes", text });
  sys.skillFeatRules = skillFeatRules(sys, items, cfg);
  sys.limitedUses = limitedUseAbilities(sys, items, cfg);
  sys.rollDataExtras = rd;
  sys.warnings = warnings;
  // Before the first class level only the opening steps are worth listing.
  sys.todo = (level || isCareerZeroCreation(sys) ? todo : todo.filter(t => t.always)).sort((a, b) => a.order - b.order);
  return sys;
}

/** Values prerequisite checks need, built from derived data. */
export function prerequisiteContext(
  sys,
  featNames,
  featTrees,
  skillRanks,
  { featTree = "", featChoices = sys.activeFeatSelections ?? [] } = {}
) {
  const focusSel = sys.focusTotals ?? sys.focuses ?? {};
  const mark = markPrerequisiteBonus(n => featNames.has(norm(n)), featTree);
  return {
    level: sys.level,
    levelBonus: mark,
    sneakAttackDice: sneakAttackCapacity(sys, featNames),
    base: {
      bab: (sys.base?.bab ?? 0) + (featTree === "rangedCombat" ? sniperMagicTouchBonus(sys) : 0) + mark,
      defense: sys.base?.defense ?? 0
    },
    // Attribute damage (fatigue, a critical) lowers the score for rolls, not the build: a feat taken legally does not
    // turn into a setup error while the damage lasts.
    abilities: Object.fromEntries(ABILITIES.map(k => [k, sys.abilities[k].undamagedValue ?? sys.abilities[k].value])),
    skills: skillRanks,
    featTrees,
    hasFeat: n => featNames.has(norm(n)),
    hasFeatChoice: (name, choice) =>
      featNames.has(norm(name)) &&
      featChoices.some(
        f =>
          norm(ruleName(f)) === norm(name) &&
          (norm(name) === "extra gear"
            ? extraGearCategory(f.system?.choice ?? f.choice) !== null &&
              extraGearCategory(f.system?.choice ?? f.choice) === extraGearCategory(choice)
            : norm(f.system?.choice ?? f.choice) === norm(choice))
      ),
    proficient: k => !!(sys.proficiencyTotals ?? sys.proficiencies)?.[k]?.proficient,
    focus: (skill, group) => (focusSel[skill] ?? []).some(f => norm(f) === norm(group)),
    lifestyle: sys.wealth?.lifestyle?.rank ?? 1,
    keySkillRanks: Math.max(0, ...Object.values(skillRanks))
  };
}
