import { braceControl } from "../apps/brace.mjs";
import { installEscapeClose } from "./escape-close.mjs";
import {
  openSkillCheckMenu,
  openSkillMicroQuestion,
  reanchorSkillPopover,
  closeSkillPopoverForApp,
  announceSkillRollStatus
} from "../apps/skill-menu.mjs";
import {
  usualCheckForSkill,
  dualAttributeContext,
  skillTotalForAbility,
  ownedFocusNames
} from "../rules/skill-defaults.mjs";
import { gearMark } from "../rules/skill-check-order.mjs";
import { rollPipeline } from "../rolls/index.mjs";
import { readSetting } from "../settings.mjs";
import { rememberDisclosures } from "../apps/disclosure-memory.mjs";
import { characterName } from "../rules/token-numbers.mjs";
import { compareByLabelThenName, compareByName, compareText, sortedWeapons, weaponKind } from "../rules/item-order.mjs";
import { announce } from "../announcements.mjs";
import {
  decidePossessionRequest,
  makePersonal,
  reopenPossessionDecision,
  requestPossessionApproval,
  pendingPossessions,
  gearApprovalWaiting,
  withdrawPossessionRequest
} from "../apps/gear-approval.mjs";
import { missionContext, openBriefing, watchMissionContext } from "../apps/mission-context.mjs";
import {
  GEAR_ACTION,
  GEAR_DONE,
  returnGearItem,
  deleteLoadout,
  packLoadout,
  packSuggested,
  returnIssued,
  reuseCommonItems,
  saveLoadout,
  undoGearAction
} from "../apps/gear-loadouts.mjs";
import { gearReadinessContext } from "./gear-readiness-context.mjs";
import { clearConditionStamp } from "../apps/condition-stamps.mjs";
import { trainedOnlyAttackReason } from "../rules/trained-only.mjs";
import { isCareerZeroCreation } from "../rules/career-zero.mjs";
import { numberedName, shownCombatantName } from "../apps/token-labels.mjs";
import { laterUnlessMoved } from "../apps/focus-return.mjs";
import { focusName, focusSelections, knownFocus } from "../rules/focus-names.mjs";
import { proficiencyTotals } from "../rules/training.mjs";
import { focusGroupRows } from "./focus-rows.mjs";
import { canApprove, approvalHistory } from "../approvals.mjs";
import { actorExceptionLog, deltaScopedFlags } from "../exceptions.mjs";
import { advancementCues, downtimeSummary, levelUp, resumeAdvancement, settlePendingXP } from "./advancement-cues.mjs";
import { jumpToRoll, railDiceCues } from "./rail-dice.mjs";
import { applyStartingPlan, loadStartingPlans, startingPlanConfirmHtml } from "../rules/starting-plans.mjs";
import {
  confirmDiscreteEdit,
  confirmPlayEdit,
  isPickAllowanceField,
  logConfirmedEdit,
  onlyEditedField,
  pendingOverrides,
  pickAllowanceItems,
  playEditOverride,
  reviewPendingOverrides,
  submittedValue,
  trackEditSave
} from "./rule-overrides.mjs";
import { abilityCounterRows, refreshCounterDay, useCounterContext } from "./ability-counter-rows.mjs";
import { refuse, refuseStep, Refusal } from "../error-notices.mjs";
import { fastUpdatePosition, placeSheet, rememberSheetPlacement, repairCollapsedSheet } from "./sheet-placement.mjs";
import { enrich } from "./enrich.mjs";
import { chosenPicks, needsAsyncTipSummary, ruleTip } from "./rule-tips.mjs";
import { itemPages, classAbilityPages } from "../rules/references.mjs";
import {
  abilityTip,
  agentBonusTips,
  flatFootedDefenseTip,
  gearPickTip,
  maxRanksTip,
  npcSheetTips,
  npcSkillTip,
  saveTip,
  skillPointsTip,
  skillTip,
  weaponAttackTip
} from "./bonus-tips.mjs";
import { classAbilityControl } from "./class-ability-controls.mjs";
import {
  HALF_ACTIONS_PER_TURN,
  actionBudget,
  giveBackAction,
  pipSources,
  setActionsUsed
} from "../rules/action-budget.mjs";
import { triggeredReadied } from "../rules/action-budget.mjs";
import { withUndo } from "../apps/undo.mjs";
import { standUpPlan } from "../rules/combat-movement.mjs";
import { systemDialog } from "../apps/dialog-theme.mjs";
import { formDialog } from "../apps/dialog-kit.mjs";
import { weaponFacts } from "./play-rows.mjs";
import { weaponErrorState } from "../rules/weapon-use.mjs";
import { formatRange } from "../rules/outcome-labels.mjs";
import { originRuleName, ruleItem, sameEntry } from "../rules/rule-name.mjs";
import { SaveFeedback } from "./save-feedback.mjs";
import { KeepPlace } from "./keep-place.mjs";
import { removeSheetItem } from "./remove-item.mjs";
import { installResolutionGuide } from "../apps/resolution-guide.mjs";
import { vehicleClass } from "../rules/vehicles.mjs";
import {
  buildSetupGuide,
  combatToolVisibility,
  focusSetupTask,
  activeConditionLabels,
  conditionStamps,
  npcConditionStamps,
  npcDefenseLossText,
  activeEffectLines,
  defenseBoostState,
  flatFootedDefense,
  enhanceAgentSheet,
  forgetSkillFilterRestore,
  markPlayTabWaiting,
  showAllSkills,
  buildCreationTrack,
  scrollWithin
} from "./agent-ux.mjs";
import { COMBAT_STANCES } from "../rules/combat-stance.mjs";
import { takeCounterTrip, reviewCounterTrip, counterTripCandidates } from "../apps/counter-trip.mjs";
import { pointmanLevel } from "../rules/action-dice.mjs";
import { announceChanges } from "./change-announcer.mjs";
import { takeTripFinalAttack, reviewTripFinalAttack, tripFinalAttackCandidates } from "../apps/trip-final-attack.mjs";
import {
  settleSilverTongueVictory,
  resumeSilverTongueVictory,
  correctSilverTongueVictory,
  recoverSilverTongueAtMissionEnd,
  silverVictoryRows
} from "../apps/silver-tongue.mjs";
import { markRows } from "../rules/mark.mjs";
import { safeHouseSource, safeHouseRows } from "../rules/safe-house.mjs";
import { careerAgentMissionKey, getCareerAgentReview } from "../rules/career-agent.mjs";
import { wellFundedCashHistory } from "../rules/well-funded.mjs";
import { toolShedKitState, toolShedSource } from "../rules/tool-shed.mjs";
import { careerFormPlan, mergeCareerForm } from "../rules/career-form.mjs";
import { currentDamageSaveMessage, pendingDamageSave } from "../rules/damage-saves.mjs";
import {
  applyDrained,
  reviewDrainedBuild,
  rollDrainedRecovery,
  settleDrainedRecoveryCheck,
  reviewDrainedRecovery,
  drainedView
} from "../apps/drained.mjs";
import { nonLethalMeters } from "../rules/accumulated-damage.mjs";
import { hazardsView } from "../apps/hazards-view.mjs";
import { shiftCount } from "../apps/dueling.mjs";
import { gcAvailable } from "../apps/gc-relay.mjs";
import { countContextFor } from "../documents/actor/count-shifts.mjs";
import {
  companionsContext,
  createCompanion,
  recordCompanionDeath,
  reviewCompanionLoss,
  reviewCompanionCreation,
  reviewLieutenantHistory
} from "../apps/companions.mjs";
import {
  criticalInjuryReviews,
  criticalInjuryRows,
  markInjuryHealed,
  recordInjurySurgery
} from "../apps/critical-injuries.mjs";
import { computeAgent } from "../rules/engine.mjs";
import { currentCampaignRules } from "../rules/gc/campaign.mjs";
import { trackFall, reviewFallTiming, fallTimingView } from "../apps/falling-time.mjs";
import { cakewalkSelectionState } from "../rules/cakewalk.mjs";
import { campaignVitalityDie } from "../rules/campaign-creation.mjs";
import {
  ACTION_COSTS,
  aimActionCost,
  aimMarked,
  aimAfterActionRefund,
  braceAfterActionRefund,
  createAimState,
  createBraceState,
  attackActionCost
} from "../rules/combat-actions.mjs";
import { reconcileInvalidatedStancesAfterRefund } from "../apps/stance-refund.mjs";
import { cqbRangedWeapon } from "../rules/cqb.mjs";
import { targetChoices } from "../apps/target-choices.mjs";
import { nonLethalTotals } from "../apps/nonlethal-damage.mjs";
import { woundState, damageReductionSummary } from "../rules/damage-application.mjs";
import { reloadWeapon, resupplyWeapon, weaponAmmunition, clearWeaponError } from "../apps/ammunition-use.mjs";
import { ammunitionLabel } from "../rules/ammunition-use.mjs";
import { ammunitionConfiguration, compatibleAmmunition } from "../rules/ammunition.mjs";
import { CAMOUFLAGE_TERRAINS, camouflageTerrain } from "../rules/quality-checks.mjs";
import { RESISTANCE_TYPES, resistanceType } from "../rules/resistances.mjs";
import { brightIdeaPoolStatus } from "../rules/bright-idea.mjs";
import { queueResources, isResourceLock } from "../services/transactions.mjs";
import { conditionNpcProfile, npcSkillConditionContext } from "../rules/npc-conditions.mjs";
import { ownedNpcProfile } from "../rules/npc-drained.mjs";
import { applyNpcDrained, reviewNpcDrainedHistory, npcDrainedView } from "../apps/npc-drained.mjs";
import { NPC_RULES, NPC_STATS, NPC_CATEGORIES, defaultNpcProfile, computeNpcProfile } from "../rules/npcs.mjs";
import { organizationChoices } from "../rules/npc-organization.mjs";
import { classSkillSelections, orderedClassChoices } from "../rules/class-skills.mjs";
import { armorSlot } from "../rules/gear.mjs";
import { renderTemplate } from "../rules/formula.mjs";
import { describe as describePrereq } from "../rules/prerequisites.mjs";
import { SpycraftBrowser, confirmFeatAdd, equipAddedItem } from "../apps/browser.mjs";
import { damageSaveState } from "../apps/gc/npc-damage-save.mjs";
import { npcIsSpecial } from "../rules/gc/npc-state.mjs";
import { dispositionGrade } from "../rules/gc/disposition.mjs";
import { endTurnState, markSecondaryAttacks, outsideFightLine } from "../apps/fight-presence.mjs";
import { waitingDamageHandoffs, waitingDefenseChecks } from "../apps/target-response-state.mjs";
import {
  END_TURN_GUARD_MS,
  combatStamp,
  staleStampReason,
  endTurnArmed,
  giveUpLabel,
  giveUpNotice,
  pressEndTurn,
  resolveCombatant
} from "../apps/turn-guard.mjs";
import { conflictStrips, requestStrategyPrompt } from "../apps/conflict-strip.mjs";
import { giveBackHalfActions } from "../apps/gc/combat.mjs";
import { rollSheetInitiative } from "../apps/sheet-initiative.mjs";
import { requestLineExpiry, waitingCheckRequests } from "../apps/gc/request-check-init.mjs";
import { costsAction, halfActionsLeft, readyCombatant, delayCombatant, delayUnavailable } from "../apps/gc/combat.mjs";
import { actorUnableToAct } from "../rules/condition-context.mjs";
import { usesSceneDisposition } from "../rules/scene-disposition.mjs";
import { countNoun, loc } from "../i18n.mjs";
import { signed as signedNumber } from "../handlebars-helpers.mjs";
import { shortcutLabel } from "../apps/keybindings-core.mjs";
import { featActions } from "./feat-actions.mjs";
import { quickAttackOptions, quickAttackHasTarget, skipDialog } from "../apps/remembered-choices.mjs";
import { enableHotbarDrag } from "../apps/hotbar.mjs";
import { bindWeaponHover } from "../apps/canvas-telemetry.mjs";

import { contactPeopleRows, editContactPeople, summonContactPerson } from "../apps/contact-people.mjs";
import { buyFeatWithXP, featTradeContext } from "../apps/feat-purchase.mjs";
import { ensureTemplates } from "../templates/registry.mjs";
import { hasLazyUILoader, loadLazyUI } from "../apps/gc/gm-loader.mjs";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;
const TPL = "systems/spycraft2/templates/actor";
const AGENT_TAB_PARTS = new Set(["play", "skills", "gear", "abilities", "dossier"]);

/* -------------------------------------------------------------------------- */
/*  Agent sheet                                                               */
/* -------------------------------------------------------------------------- */

/** Build or return the cached pure-JS derived-data tips/abilities/saves block for an agent sheet. */
export function buildAgentDerivedSheetCache(actor, { editMode = false, flatFooted = null } = {}) {
  const sys = actor?.system;
  const cfg = globalThis.CONFIG?.SPYCRAFT;
  if (!sys || !cfg) return null;
  const ff = flatFooted ?? flatFootedDefense(sys);
  const derivedKey = `${actor._sc2DerivedRev ?? 0}|${editMode ? 1 : 0}|${actor.isOwner ? 1 : 0}|${ff?.total ?? ""}|${globalThis.game?.i18n?.lang ?? ""}`;
  if (actor._sc2SheetDerivedCache?.key === derivedKey) return actor._sc2SheetDerivedCache;
  const src = sys.bonusSources ?? {};
  const misc = sys.misc ?? {};
  const tip = (parts, ...targets) => {
    const rows = parts.filter(([, v]) => v);
    for (const t of targets) for (const s of src[t] ?? []) rows.push([s.source, s.value]);
    return rows;
  };
  const miscLabel = game.i18n.localize("SPYCRAFT.Misc");
  const classLabel = game.i18n.localize("SPYCRAFT.Class.Label");
  const armorLabel = game.i18n.localize("SPYCRAFT.Armor");
  const conPart = sys.abilities.con.mod * sys.level;
  const tips = {
    // Roll bonuses: every part, then a total that matches the button (module/sheets/bonus-tips.mjs).
    ...agentBonusTips(sys),
    defense: [
      ...tip(
        [
          [game.i18n.localize("SPYCRAFT.Base"), 10, "plain"],
          [classLabel, sys.defense.base],
          ["DEX", sys.defense.dexterity],
          [loc`Vulnerable: dodge bonuses lost`, -sys.defense.dodgeLost],
          [armorLabel, sys.defense.armor],
          [loc`Size`, sys.sizeModifier],
          [miscLabel, misc.defense]
        ],
        "defense"
      ),
      [loc`Total`, sys.defense.total, "plain total"]
    ],
    flatFootedDefense: flatFootedDefenseTip(sys, ff),
    vitality: [
      ...tip(
        [
          [game.i18n.localize("SPYCRAFT.VitalityDice"), sys.vitalityBreakdown?.dice ?? 0, "plain"],
          [`CON × ${sys.level}`, conPart],
          [loc`Minimum 1 per level`, sys.vitalityBreakdown?.minimumAdjustment],
          [miscLabel, misc.vitality]
        ],
        "vitality"
      ),
      [loc`Total`, sys.vitality.max, "plain total"]
    ],
    wounds: [
      ...tip(
        [
          ["CON", sys.abilities.con.value, "plain"],
          [
            loc`Size`,
            sys.wounds.max -
              sys.abilities.con.value -
              (misc.wounds ?? 0) -
              (src.wounds ?? []).reduce((n, s) => n + s.value, 0)
          ],
          [miscLabel, misc.wounds]
        ],
        "wounds"
      ),
      [loc`Total`, sys.wounds.max, "plain total"]
    ],
    actionDice: [
      ...tip(
        [
          [
            game.i18n.localize("SPYCRAFT.Level"),
            sys.actionDice.max -
              (src["actionDice.count"] ?? []).reduce((n, s) => n + s.value, 0) -
              (misc.actionDice ?? 0),
            "plain"
          ],
          [miscLabel, misc.actionDice]
        ],
        "actionDice.count"
      ),
      [loc`Total`, sys.actionDice.max, "plain total"]
    ]
  };
  const abilities = Object.entries(cfg.abilities).map(([key, label]) => ({
    key,
    label: game.i18n.localize(label),
    abbr: game.i18n.localize(`SPYCRAFT.AbilityAbbr.${key}`),
    ...sys.abilities[key],
    miscGrantedNow:
      Number(sys.abilities[key]?.misc) !== 0 && sys.abilities[key]?.miscGrantedValue === sys.abilities[key]?.misc,
    tip: abilityTip(sys, key, game.i18n.localize(label))
  }));
  const saves = Object.entries(cfg.saves).map(([key, s]) => ({
    key,
    label: game.i18n.localize(s.label),
    ...sys.saves[key],
    tip: saveTip(sys, key, s.ability)
  }));
  const entry = { key: derivedKey, tips, abilities, saves };
  actor._sc2SheetDerivedCache = entry;
  return entry;
}

/**
 * Prewarm the pure-JS Play-mode context & Handlebars template compilation for an agent during post-load idle time.
 * Produces zero DOM mutations and zero side effects; caches derived tooltips by `actor._sc2DerivedRev`.
 */
export async function prewarmAgentSheet(actor) {
  if (!actor || actor.type !== "agent") return;
  buildAgentDerivedSheetCache(actor, { editMode: false });
  const sheet = actor.sheet;
  if (!sheet || sheet.rendered || typeof sheet._prepareContext !== "function") return;
  const ctx = await sheet._prepareContext({
    isFirstRender: true,
    _sc2Prewarm: true,
    parts: ["rail", "track", "tabs", "play"],
    _sc2LazyEmpty: new Set(["skills", "gear", "abilities", "dossier"])
  });
  // Warm V8 compilation of the Play Handlebars templates once into a discarded string (0 DOM writes).
  const partials = globalThis.Handlebars?.partials;
  if (partials && ctx) {
    for (const name of [
      `${TPL}/agent-rail.hbs`,
      `${TPL}/agent-track.hbs`,
      `${TPL}/agent-tabs.hbs`,
      `${TPL}/agent-main.hbs`
    ]) {
      const fn = partials[name];
      if (typeof fn === "function") {
        try {
          fn(ctx, { data: { root: ctx } });
        } catch {
          // Ignore if Foundry helpers expect live render state.
        }
      }
    }
  }
}

/** A weapon's counted shots for the sheets, or null when it has none to count. */
function weaponShots(item) {
  const state = weaponAmmunition(item);
  return state ? { ...state, label: ammunitionLabel(state), empty: state.loaded === 0 } : null;
}
/** What an NPC's feat items add, as the sheet shows it. */
/** What a campaign budget quality does to one NPC pick (pp.405, 408), or "" when the pick is carried as chosen. */
function npcPickBudgetNote(pick) {
  if (!pick || (!pick.lost && !pick.pastV && pick.carried === pick.caliber)) return "";
  const roman = n => NPC_RULES.grades[n - 1] ?? String(n);
  if (pick.lost) return loc`Lost under Shoe-String Budget`;
  if (pick.pastV) return loc`Carried at V, with an extra Caliber I item`;
  return loc`Carried at Caliber ${roman(pick.carried)}`;
}

function npcFeatPlay(effects) {
  if (!effects?.rows?.length && !effects?.uncounted?.length) return null;
  const signed = value => (value >= 0 ? `+${value}` : `${value}`);
  const healthLeft = !effects.healthApplied && !effects.damageSaveHealth && (effects.vitality || effects.wounds);
  return {
    title: loc`Feats in play`,
    rows: effects.rows.map(row => loc`${row.name}: ${row.label} ${signed(row.value)}`),
    health: effects.damageSaveHealth
      ? effects.damageSaveHealth.needsReview
        ? loc`Health bonuses would adjust the Damage save by ${signed(effects.damageSaveHealth.automatic)}. Review the existing manual adjustment before adding them.`
        : loc`Health bonuses add ${signed(effects.damageSaveHealth.applied)} to the Damage save; the manual adjustment is separate.`
      : healthLeft
        ? loc`Vitality ${signed(effects.vitality)} and wounds ${signed(effects.wounds)} are not added to typed-in maximums: include them in the numbers above.`
        : "",
    uncounted: effects.uncounted.length
      ? loc`These feats have other bonuses that are not worked out; apply them by hand: ${effects.uncounted.join(", ")}.`
      : ""
  };
}

const playLabels = () => ({
  reload: loc`Reload`,
  resupply: loc`Restore the printed supply`,
  rest: loc`Rest and recover`,
  stress: loc`Stress damage`,
  subdual: loc`Subdual damage`,
  nextSetup: loc`Next setup step`,
  allSkills: loc`All skills`,
  allSkillsHint: loc`Opens Skills with the whole list shown and the search ready.`,
  restoreSkillFilters: loc`Restore previous filters`,
  clearSkillFilters: loc`Clear filters`,
  dying: loc`Dying: roll to stabilize`
});

/** Sheet actions for buttons whose whole job is to call the Actor method named like the action. */
const actorMethods = (...names) =>
  Object.fromEntries(
    names.map(name => [
      name,
      function () {
        return this.actor[name]();
      }
    ])
  );

let lazyUIPromise = null;
const importLazyUI = () =>
  hasLazyUILoader() ? loadLazyUI() : import(new URL("./lazy-" + "ui.mjs", import.meta.url).href);
const loadLazyUIModule = (importer = importLazyUI) =>
  (lazyUIPromise ??= Promise.resolve()
    .then(() => importer())
    .catch(error => {
      lazyUIPromise = null;
      throw error;
    }));
export function loadSheetActions(importer = importLazyUI) {
  return loadLazyUIModule(importer).then(mod => mod.sheetActions);
}
const lazyHazard = name => actor => loadLazyUIModule().then(mod => mod.hazards[name](actor));
const lazyNpcPlay = name => actor => loadLazyUIModule().then(mod => mod.npcPlay[name](actor));
const dispositionRows = actor => {
  const record = actor.system.disposition ?? { base: "neutral", toward: {} };
  return Object.entries(record.toward ?? {}).map(([id, entry]) => ({
    id,
    name: game.actors.get(id)?.name ?? id,
    grade: dispositionGrade(entry.grade).name
  }));
};
const lazySheet = name => actor => loadSheetActions().then(mod => mod[name](actor));
const takeDropFollowUp = (...args) => loadSheetActions().then(mod => mod.takeDropFollowUp(...args));
const [
  manageTripOutcomes,
  manageFeintOutcomes,
  settleGrapple,
  recordAnticipate,
  standOff,
  tireResult,
  coupDeGraceSave,
  cancelReady
] = [
  "manageTripOutcomes",
  "manageFeintOutcomes",
  "settleGrapple",
  "recordAnticipate",
  "standOff",
  "tireResult",
  "coupDeGraceSave",
  "cancelReady"
].map(lazySheet);

/** Sheet actions that lazily load their workflow function from the sheet-actions chunk on first click. */
const lazyWorkflows = map =>
  Object.fromEntries(
    Object.entries(map).map(([action, exportName]) => [
      action,
      function () {
        return loadSheetActions().then(mod => mod[exportName](this.actor));
      }
    ])
  );

/** Shared hazard and counter actions used by both agent and NPC sheets. */
const SHARED_LAZY_SHEET_ACTIONS = {
  configureAbilityCounter(event, target) {
    return loadSheetActions().then(mod => mod.configureAbilityCounter(this.actor, target.dataset.counter));
  },
  resetCustomAbilityPeriod(event, target) {
    return loadSheetActions().then(mod => mod.resetCustomAbilityPeriod(this.actor, target.dataset.counter));
  },
  transmitContagion(event, target) {
    return loadSheetActions().then(mod => mod.transmitContagion(this.actor, target.dataset.id));
  },
  resumeContagionTransmission(event, target) {
    return loadSheetActions().then(mod => mod.resumeContagionTransmission(this.actor, target.dataset.id));
  },
  discardContagionTransmission(event, target) {
    return loadSheetActions().then(mod => mod.discardContagionTransmission(this.actor, target.dataset.id));
  },
  reviewHazardResolution(event, target) {
    return loadSheetActions().then(mod => mod.reviewHazardResolution(this.actor, target.dataset.hazard));
  },
  reviewFireSource(event, target) {
    return loadSheetActions().then(mod => mod.reviewFireSource(this.actor, target.dataset.fireSource));
  },
  acidStep: costsAction(
    result => (result?.washed ? "full" : null),
    function (event, target) {
      return loadSheetActions().then(mod => mod.acidStep(this.actor, target.dataset.step, target.dataset.acidSource));
    }
  ),
  endSurvivalHazard(event, target) {
    return loadSheetActions().then(mod => mod.endSurvivalHazard(this.actor, target.dataset.kind));
  }
};

/** Sheet actions for buttons whose whole job is to hand the actor to a workflow function. */
const actorWorkflows = workflows =>
  Object.fromEntries(
    Object.entries(workflows).map(([name, workflow]) => [
      name,
      function () {
        return workflow(this.actor);
      }
    ])
  );

/**
 * Aim's state on an open sheet follows the map's target: choosing or dropping one updates the button in place, without
 * a redraw that would take the focus from a field.
 */
let aimRefreshInstalled = false;
function installAimRefresh() {
  if (aimRefreshInstalled || !globalThis.Hooks?.on) return;
  aimRefreshInstalled = true;
  Hooks.on("targetToken", user => {
    if (!user?.isSelf) return;
    for (const app of foundry.applications.instances.values()) {
      const buttons = app.rendered && app.actor ? app.element?.querySelectorAll('[data-action="takeAim"]') : [];
      for (const button of buttons ?? []) {
        const combat = app.actor.participatingCombat;
        const weaponId = button.dataset.itemId ?? button.closest("[data-item-id]")?.dataset.itemId;
        const why = aimUnavailable(app.actor, combat, app._prepareAimCost?.(weaponId) ?? "half");
        const targeted = aimTarget(app.actor)?.actor.uuid ?? "";
        button.setAttribute(
          "aria-pressed",
          String(aimMarked(app.actor.getFlag?.("spycraft2", "aim"), combat, targeted))
        );
        if (why) {
          button.setAttribute("aria-disabled", "true");
          button.setAttribute("aria-description", why);
          button.dataset.tooltip = why;
          delete button.dataset.tooltipHtml;
        } else {
          button.removeAttribute("aria-disabled");
          button.removeAttribute("aria-description");
          delete button.dataset.tooltip;
          delete button.dataset.tooltipHtml;
        }
      }
    }
  });
}

/**
 * On a player's own turn, the sheet's costed buttons look the way the GC Console's do: one the turn's time cannot pay
 * for is shown unavailable, with the reason on it, before it is pressed. The press is still refused with that reason.
 */
const TURN_COSTS = [
  [
    '[data-action="rollAttack"]',
    1,
    () => loc`No half actions left this turn for an attack. End your turn, or ask the GC.`
  ],
  ['[data-action="takeTotalDefense"]', 2, () => loc`Total Defense takes a full action, and less is left this turn.`],
  [
    '.tool-actions [data-action="setMovementCondition"][data-condition="standUp"]',
    1,
    () => loc`No half actions left this turn to drop prone or stand up.`
  ],
  [
    '.tool-actions [data-action="setMovementCondition"][data-condition="prone"]',
    1,
    () => loc`No half actions left this turn to drop prone or stand up.`
  ],
  ['[data-action="reloadWeapon"]', 1, () => loc`No half actions left this turn to reload.`]
];
/** Why a player cannot take Total Defense now, or "": a full action on their own turn. */
export function totalDefenseReason(actor) {
  const combat = actor?.participatingCombat;
  if (globalThis.game?.user?.isGM || !combat?.started) return "";
  if (combat.combatant?.actor?.uuid !== actor.uuid) return loc`Total Defense is taken on your own turn.`;
  return halfActionsLeft(combat.combatant) < 2
    ? loc`Total Defense takes a full action, and less is left this turn.`
    : "";
}
export function turnCostReason(actor, need) {
  const combat = actor?.participatingCombat;
  if (globalThis.game?.user?.isGM || !combat?.started || combat.combatant?.actor?.uuid !== actor.uuid) return "";
  return halfActionsLeft(combat.combatant) < need ? (TURN_COSTS.find(([, n]) => n === need)?.[2]() ?? "") : "";
}
/** Why a weapon's recovery (Clear jam, Pick up weapon) cannot be paid now, naming the recovery, or "". */
function recoveryReason(actor, state) {
  if (!state?.cost) return "";
  const need = state.cost === "full" ? 2 : 1;
  // The refusal names the recovery itself, not another action that happens to cost the same.
  const combat = actor?.participatingCombat;
  // Off the character's turn only a triggered readied action allows it, and that is one half action.
  const offTurnFull =
    need === 2 && !globalThis.game?.user?.isGM && combat?.started && combat.combatant?.actor?.uuid !== actor.uuid
      ? loc`${state.recovery} takes a full action, and a readied action gives one half action.`
      : "";
  return (
    offTurnReloadReason(actor, state.recovery) ||
    offTurnFull ||
    (turnCostReason(actor, need)
      ? need === 2
        ? loc`${state.recovery} takes a full action, and less is left this turn.`
        : loc`No half actions left this turn to ${state.recovery.toLocaleLowerCase()}.`
      : "")
  );
}
async function clearErrorFromRow(event, target) {
  const item = this._item(target),
    state = weaponErrorState(item?.system);
  if (!state) return null;
  const reason = recoveryReason(this.actor, state);
  if (reason) return refuse(reason);
  return clearWeaponError(item);
}
/** Why a player cannot drop prone or stand up now, or "": it is their own half action, taken on their turn. */
export function postureReason(actor, { standingUp = false } = {}) {
  const combat = actor?.participatingCombat;
  if (globalThis.game?.user?.isGM || !combat?.started) return "";
  if (combat.combatant?.actor?.uuid !== actor.uuid)
    return loc`Drop prone or stand up on your own turn; the GC can change it at any time.`;
  if (standingUp && standUpPlan(actor).actionCost === "free") return "";
  return turnCostReason(actor, 1) ? loc`No half actions left this turn to drop prone or stand up.` : "";
}
/**
 * Why a player cannot reload now: off their own turn a Reload spends no time anyone tracks, so it waits for their turn
 * unless they readied an action. The GC reloads at any time. "" when it may go ahead.
 */
export function offTurnReloadReason(actor, step = "") {
  const combat = actor?.participatingCombat;
  if (globalThis.game?.user?.isGM || !combat?.started || combat.combatant?.actor?.uuid === actor.uuid) return "";
  const own = combat.combatants?.find?.(c => c.actor?.uuid === actor.uuid);
  // A readied action the GC has just triggered is taken during this turn, once; one still waiting is not yet due.
  const triggered = own?.flags?.spycraft2?.readiedTriggered;
  if (
    triggered &&
    !triggered.used &&
    !triggered.lapsed &&
    triggered.round === combat.round &&
    triggered.turn === combat.turn
  )
    return "";
  // Another step taken like a Reload (Clear jam) is named in the refusal instead.
  if (step)
    return own?.flags?.spycraft2?.readied
      ? loc`Your readied action has not been triggered yet: the GC triggers it, then ${step} is open.`
      : loc`${step} on your own turn, or ready an action for it.`;
  return own?.flags?.spycraft2?.readied
    ? loc`Your readied action has not been triggered yet: the GC triggers it, then Reload is open.`
    : loc`Reload on your own turn, or ready an action for it; the GC can reload at any time.`;
}
/** A triggered readied action spent on a Reload is used up: a second Reload that turn is off-turn again. */
async function useTriggeredReady(actor) {
  const combat = actor?.participatingCombat;
  const own = combat?.combatants?.find?.(c => c.actor?.uuid === actor.uuid);
  const triggered = own?.flags?.spycraft2?.readiedTriggered;
  // One that lapsed when the turn moved on is gone: an action taken later is not it.
  if (!triggered || triggered.used || triggered.lapsed || combat.combatant?.actor?.uuid === actor.uuid) return;
  await own.update({ "flags.spycraft2.readiedTriggered.used": true });
}
/** Off the player's own turn an attack is a readied action or the GC's call: the button says so. */
export function markOffTurn(root, actor) {
  const combat = actor?.participatingCombat;
  if (globalThis.game?.user?.isGM || !combat?.started || combat.combatant?.actor?.uuid === actor.uuid) return;
  const reload = offTurnReloadReason(actor);
  for (const button of root?.querySelectorAll?.('[data-action="reloadWeapon"]') ?? []) {
    if (!reload) continue;
    button.setAttribute("aria-disabled", "true");
    button.setAttribute("aria-description", reload);
    button.dataset.tooltip = reload;
    delete button.dataset.tooltipHtml;
  }
  const own = combat.combatants?.find?.(row => row.actor?.uuid === actor.uuid);
  if (triggeredReadied(own, combat)) return;
  const note = loc`Not your turn: use this for a readied action, or when the GC allows it.`;
  for (const button of root?.querySelectorAll?.('[data-action="rollAttack"]') ?? []) {
    if (button.getAttribute("aria-disabled") === "true") continue;
    button.classList.add("sc2-off-turn");
    // The turn note comes after the attack's own breakdown, which stays.
    const own = button.getAttribute("aria-description");
    button.setAttribute("aria-description", own ? `${own} ${note}` : note);
    if (button.dataset.tooltipHtml)
      button.dataset.tooltipHtml = `${button.dataset.tooltipHtml}<p>${foundry.utils.escapeHTML(note)}</p>`;
    // The plain text is what a tooltip without the HTML form shows: it carries the note as well.
    button.dataset.tooltip = button.dataset.tooltip ? `${button.dataset.tooltip} · ${note}` : note;
  }
}
/** A row's label for its Remove button: the first named field's text, so each Remove says which row it takes. */
function rowLabel(button) {
  const row = button.closest("li, tr, fieldset");
  // Every naming field counts (a forte's skill and its own name), so two rows under one skill are told apart.
  const read = field =>
    (field?.tagName === "SELECT" ? field.selectedOptions?.[0]?.textContent : field?.value)?.trim() ?? "";
  // The row's own name is what was typed; a picked kind or grade follows in brackets, wherever it sits in the row.
  const typed = read(row?.querySelector?.('input[type="text"][name]')),
    picked = read(row?.querySelector?.("select[name]"));
  if (typed && picked) return `${typed} (${picked})`;
  if (typed || picked) return typed || picked;
  return "";
}
function nameRemoveButtons(root) {
  for (const button of root?.querySelectorAll?.('[data-action="removeRow"]') ?? []) {
    const base = button.dataset.baseLabel ?? button.getAttribute("aria-label") ?? "";
    button.dataset.baseLabel = base;
    const label = rowLabel(button);
    button.setAttribute("aria-label", label ? `${base}: ${label}` : base);
  }
}
function markTurnCosts(root, actor) {
  markOffTurn(root, actor);
  // A weapon recovery's cost depends on the weapon's state, so each button is read from its own row.
  for (const button of root?.querySelectorAll?.('[data-action="clearWeaponError"]') ?? []) {
    const id = button.closest?.("[data-item-id]")?.dataset.itemId;
    const short = recoveryReason(actor, weaponErrorState(actor.items?.get?.(id)?.system));
    if (!short || button.getAttribute("aria-disabled") === "true") continue;
    button.setAttribute("aria-disabled", "true");
    button.setAttribute("aria-description", short);
    button.dataset.tooltip = short;
  }
  for (const [selector, need, reason] of TURN_COSTS) {
    const short = selector.includes("standUp")
      ? postureReason(actor, { standingUp: true })
      : selector.includes("prone")
        ? postureReason(actor, { standingUp: false })
        : selector.includes("takeTotalDefense")
          ? totalDefenseReason(actor)
          : turnCostReason(actor, need)
            ? reason()
            : "";
    for (const button of root?.querySelectorAll?.(selector) ?? []) {
      if (!short || button.getAttribute("aria-disabled") === "true") continue;
      button.setAttribute("aria-disabled", "true");
      // The reason is read with the button, not only shown on hover.
      button.setAttribute("aria-description", short);
      button.dataset.tooltip = short;
      delete button.dataset.tooltipHtml;
    }
  }
}

/** The selected opponent, or the sole available opponent when no token is targeted. */
function aimTarget(actor) {
  const targeted = [...(globalThis.game?.user?.targets ?? [])];
  if (targeted.length > 1) return null;
  const choices = targetChoices({ exclude: actor.uuid, offScene: "fallback" });
  const uuid = choices.selected || (choices.actors.length === 1 ? choices.actors[0].uuid : "");
  const target = uuid ? choices.actors.find(row => row.uuid === uuid) : null;
  if (!target) return null;
  const token =
    targeted.find(row => row.actor?.uuid === uuid)?.document ??
    target.token ??
    target.getActiveTokens?.(true)?.[0]?.document;
  return { actor: target, token };
}

/** Why Aim cannot be taken now; it costs time on the character's own turn. */
export function aimUnavailable(actor, combat, cost = "half") {
  if (!combat?.started) return loc`Aim is taken during a fight, on your own turn.`;
  if (combat.combatant?.actor?.uuid !== actor.uuid) return loc`Aim is taken on your own turn.`;
  // Aim is a half action; with none left a player cannot take it (the GC may still record one).
  // Aim is a half action, a full one with an untrained weapon; a player needs that much left (the GC may still record one).
  const need = cost === "full" ? 2 : 1;
  if (!globalThis.game?.user?.isGM && halfActionsLeft(combat.combatant) < need)
    return need === 2
      ? loc`Aim with an untrained weapon takes a full action, and less is left this turn.`
      : loc`No half actions left this turn for Aim.`;
  // Aim taken at one target does not stop a new Aim at another: the map's current target is the one compared.
  const targeted = aimTarget(actor)?.actor.uuid ?? "";
  const choices = targetChoices({ exclude: actor.uuid, offScene: "fallback" });
  if (!choices.actors.length) return loc`No visible target is available for Aim.`;
  if (targeted && choices.actors.length === 1 && aimMarked(actor.getFlag?.("spycraft2", "aim"), combat, targeted))
    return loc`Already aiming at this target. Standard Attacks keep the bonus while the target stays in place.`;
  return "";
}

/** Lapsed readied actions whose player has been told at the Attack button, by fight, character and round. */
const lapseTold = new Set();

/** Once the waiting save is rolled, its tile points at the card where it is settled rather than offering a roll. */
function settledCue(actor, meters) {
  if (!meters.some(meter => meter.pending)) return meters;
  let record = null,
    message = null;
  try {
    record = pendingDamageSave(actor, undefined, { allowSettling: true });
    message = record ? currentDamageSaveMessage(actor, record, game.messages ?? []) : null;
  } catch {
    record = null;
  }
  if (!record) return meters;
  // Finished in chat: what is left is applying its result, which is the sheet's own step.
  const finished = message?.flags?.spycraft2?.resolved === true;
  // A secret save is the GC's to settle: the player's tile says so and offers no step.
  const withGC = !!message?.blind && !game.user?.isGM;
  return meters.map(meter => {
    if (!meter.pending) return meter;
    // Only the meter of the save's own kind carries the step: the other one just shows its total.
    if (meter.kind !== record.kind)
      return {
        ...meter,
        pending: false,
        cue: "",
        action: "checkAccumulatedDamage",
        tooltip: loc`${meter.label} damage ${meter.total}, threshold ${meter.threshold}. Click to check the thresholds.`
      };
    if (!message) return meter;
    if (withGC)
      return {
        ...meter,
        cue: loc`With the GC`,
        action: "checkAccumulatedDamage",
        tooltip: loc`${meter.label} damage ${meter.total}, threshold ${meter.threshold}. The GC settles this secret save.`
      };
    return {
      ...meter,
      cue: finished ? loc`Apply save` : loc`Confirm save`,
      ...(finished ? { action: "settlePendingDamageSave" } : {}),
      tooltip: finished
        ? loc`${meter.label} damage ${meter.total}, threshold ${meter.threshold}. The save is finished: click to apply its result.`
        : loc`${meter.label} damage ${meter.total}, threshold ${meter.threshold}. The save is rolled: click to go to its chat card.`
    };
  });
}

/** Synchronous drop-payload cache so `_onDropItem` still sees browser metadata after Foundry's async drop lookup. */
const DROP_PAYLOADS = new WeakMap();

function captureDropPayload(event) {
  if (!event || typeof event !== "object") return null;
  let payload;
  try {
    payload = JSON.parse(event.dataTransfer?.getData("text/plain") || "{}")?.spycraft2 ?? null;
  } catch {
    payload = null;
  }
  DROP_PAYLOADS.set(event, payload);
  return payload;
}

function readDropPayload(event) {
  if (event && typeof event === "object" && DROP_PAYLOADS.has(event)) {
    return DROP_PAYLOADS.get(event);
  }
  try {
    return JSON.parse(event?.dataTransfer?.getData("text/plain") || "{}")?.spycraft2 ?? null;
  } catch {
    return null;
  }
}

export class SpycraftAgentSheet extends KeepPlace(HandlebarsApplicationMixin(SaveFeedback(ActorSheetV2))) {
  refreshForClock() {
    return refreshCounterDay(this);
  }
  /** Career level whose skill points are being edited on the Skills tab. */
  _skillLevel = null;

  /** Local disclosure preferences survive complete and partial sheet renders. */
  _open = { todo: false, warnings: false };

  /** A local view preference, never stored on the character. */
  _editMode = null;
  _showAllTools = false;
  /** While set, choosing a combat tool pins or unpins it instead of using it. */
  _pinMode = false;
  _toolSearch = "";
  _skillSearch = "";
  _trainedOnly = false;
  /** The Skills filters All skills put aside, until they are restored or the tab is left. */
  _skillFilterRestore = null;
  /** The pin just pressed on Skills, so the redraw gives it the focus and the list's place back. */
  _pinFocus = null;

  /** Open where this user last left a agent sheet, or against the left edge, clear of the map's centre and the chat. */
  _initializeApplicationOptions(options) {
    const applied = placeSheet(super._initializeApplicationOptions(options), options, "agent");
    // Size the window for its initial view (Play: 640, Edit: 860) before first layout so `_onRender`'s
    // `updateAgentLayout` does not force a second synchronous `_updatePosition` reflow on cold open.
    const actor = options?.document ?? applied?.document;
    if (actor && options?.position?.width === undefined && applied.position?.width === 860) {
      const sys = actor.system;
      const fighting = !!actor.participatingCombat?.started;
      const played =
        fighting ||
        !!actor.flags?.spycraft2?.sessionDiceReset ||
        !!actor.flags?.spycraft2?.startingDiceCreation?.claimed ||
        !!actor.flags?.spycraft2?.sampleAgent;
      const startsInPlay =
        !actor.isOwner || fighting || ((sys?.level ?? 0) > 0 && (played || !(sys?.todo?.length > 0)));
      if (startsInPlay) applied.position = { ...applied.position, width: 640 };
    }
    return applied;
  }

  /**
   * Review the agent's unconfirmed rule overrides in one dialog (player-experience.md §9.1).
   * Resolves "none", "back", "revert" or "proceed"; a review already open answers "back".
   */
  async reviewRuleOverrides() {
    if (this._reviewingOverrides) return "back";
    this._reviewingOverrides = true;
    try {
      await this.whenSaved();
      if (!Object.keys(deltaScopedFlags(this.actor).pendingExceptionBaseline ?? {}).length) return "none";
      const { confirmRuleExceptions } = await loadSheetActions();
      return await reviewPendingOverrides(this.actor, { confirm: confirmRuleExceptions });
    } catch (err) {
      if (err instanceof Refusal) {
        refuse(err.message);
        return "back";
      }
      throw err;
    } finally {
      this._reviewingOverrides = false;
    }
  }

  /** Remember where the sheet was, so the next one opens there. */
  _onClose(options) {
    clearTimeout(this._requestLineTimer);
    this._requestLineTimer = null;
    this._interruptedEdit = null;
    this._stopGearWatch?.();
    this._stopGearWatch = null;
    this._gearUndo = null;
    closeSkillPopoverForApp(this);
    super._onClose(options);
    rememberSheetPlacement("agent", this.position, undefined, { minimized: this.minimized === true });
  }

  /** A restore that came back as a bare header gets its height again. */
  async maximize() {
    const result = await super.maximize();
    repairCollapsedSheet(this, "agent");
    return result;
  }

  static DEFAULT_OPTIONS = {
    classes: ["spycraft2", "sheet", "actor", "agent"],
    // Wide enough for the rail and one pane, narrow enough to leave the map and the chat in view.
    position: { width: 860, height: 760 },
    window: { resizable: true },
    form: { submitOnChange: true },
    actions: {
      // Players without Foundry's file browser can still change the picture (module/apps/portrait-picker.mjs).
      editImage(event, target) {
        return loadSheetActions().then(mod => mod.editPortrait.call(this, event, target));
      },
      async openExceptionLog() {
        try {
          const { openExceptionLogDialog } = await loadSheetActions();
          return await openExceptionLogDialog({ actorUuid: this.actor.uuid });
        } catch (err) {
          if (err instanceof Refusal) return refuse(err.message);
          throw err;
        }
      },
      async applyStartingPlan(_event, target) {
        const planId = target?.dataset?.planId;
        if (!planId || !this.isEditable || this._applyingStartingPlan) return null;
        this._applyingStartingPlan = true;
        try {
          const pack = globalThis.game?.packs?.get?.("spycraft2.sample-agents");
          const doc = pack?.getDocument ? await pack.getDocument(planId) : null;
          if (!doc) return refuse(loc`That starting plan is unavailable.`);
          const res = await applyStartingPlan(this.actor, doc, {
            confirm: preview =>
              systemDialog.confirm({
                window: { title: loc`Apply starting plan` },
                content: startingPlanConfirmHtml(preview)
              })
          });
          if (res?.applied) {
            this._interruptedEdit = null;
            this.dismissSaveFailures?.();
          }
          return res;
        } catch (err) {
          if (err instanceof Refusal) return refuse(err.message);
          throw err;
        } finally {
          this._applyingStartingPlan = false;
        }
      },
      async restoreFieldOverride(_event, target) {
        const field = target?.dataset?.field;
        if (!field || !this.isEditable) return null;
        if (!/^system\.(misc\.[a-zA-Z0-9_]+|abilities\.(str|dex|con|int|wis|cha)\.misc)$/.test(field)) return null;
        const result = await this.actor.update(
          { [field]: 0 },
          { spycraft2: { editBatch: true, revertToStandard: true } }
        );
        if (result) this.dismissSaveFailures?.(field);
        return result;
      },
      async resumeInterruptedEdit() {
        const saved = this._interruptedEdit;
        this._interruptedEdit = null;
        if (!saved) return null;
        if (saved.tab && typeof this.changeTab === "function") {
          this.changeTab(saved.tab, "primary");
          if (this._tabRenderPromise) await this._tabRenderPromise;
        }
        const root = this.element;
        const field =
          saved.fieldName && root?.querySelector
            ? root.querySelector(
                `[name="${globalThis.CSS?.escape ? globalThis.CSS.escape(saved.fieldName) : saved.fieldName}"]`
              )
            : null;
        if (field) {
          let details = field.closest?.("details");
          while (details) {
            details.open = true;
            details = details.parentElement?.closest?.("details");
          }
          field.focus?.();
          field.scrollIntoView?.({ block: "center" });
        } else {
          const escTab = globalThis.CSS?.escape ? globalThis.CSS.escape(saved.tab) : saved.tab;
          const pane =
            root?.querySelector?.(`section.tab[data-tab="${escTab}"] h2, section.tab[data-tab="${escTab}"] h3`) ??
            root?.querySelector?.(`section.tab[data-tab="${escTab}"]`);
          if (pane && !pane.hasAttribute("tabindex")) pane.setAttribute("tabindex", "-1");
          pane?.focus?.();
        }
        root?.querySelector?.(".sc2-resume-edit")?.remove?.();
        return true;
      },
      // Buttons that call the Actor method of the same name.
      ...actorMethods(
        "applyShaken",
        "reviewShakenApplication",
        "reviewMissionXP",
        "reviewActionDieAward",
        "reviewActionDiceSettlement",
        "activateMasterPlan",
        "rollDrunkReposition",
        "beginDrunkSleep",
        "completeDrunkSleep",
        "beginFatigueRest",
        "completeFatigueRest",
        "reviewRestraintRelease",
        "applyBaffled",
        "reviewBaffledApplication",
        "applyFatigue",
        "wakeFromSleep",
        "setSickened",
        "rollCriticalInjury",
        "manageCheapShots",
        "manageAnalysisTasks",
        "manageTakedown",
        "manageMeleeTradeoff",
        "sufferInitiativeLoss",
        "useEagleEye",
        "useRenaissanceMan",
        "useMark",
        "migrateBrightIdeaUses",
        "recordAdrenalineWoundLoss",
        "useFinalDeduction",
        "useGlobalSearch",
        "useLittleDetails",
        "useMasterThief",
        "useSafeHouse",
        "useCareerAgentReward",
        "reviewCareerAgentReward",
        "useWellFunded",
        "useToolShed",
        "improviseCommonItem",
        "useOneInAMillion",
        "selectBigStickGear",
        "selectArmorUseGear",
        "reviewReserveTransaction",
        "allocateMissionReserves",
        "settleFavoredGearSession",
        "reviewFavoredGearSession",
        "recordFavoredGearLevelChoices",
        "findImprovisedWeapon",
        "claimGearAcquisition",
        "recoverResourceTransaction",
        "settleMissionXP",
        "reviewCrossroadsMissionXP",
        "reviewCrossroadsSession",
        "completeCrossroads",
        "purchaseFeatChoice",
        "reviewStartingAttributes",
        "reviewCreationPolicy",
        "configureModularCreation",
        "reviewAdvancement",
        "reviewExpertEntry",
        "awardActionDice",
        "configureFortuneTeammates",
        "activateMentalLeap",
        "recordFatigueEscalation",
        "startMentalLeapSleep",
        "completeMentalLeapSleep",
        "rollWisdomCollapse",
        "useEverydayGenius",
        "useKnowItAll",
        "useAnyTimeAnyPlace",
        "activateNoFear",
        "boostFortunesOfWar"
      ),
      // Buttons that hand the actor to a workflow.
      ...actorWorkflows({
        trackFall,
        reviewFallTiming,
        takeCounterTrip,
        reviewCounterTrip,
        takeTripFinalAttack,
        reviewTripFinalAttack,
        exposeToContagion: lazyHazard("exposeToContagion"),
        exposeToFire: lazyHazard("exposeToFire"),
        burningRound: lazyHazard("burningRound"),
        extinguishFire: lazyHazard("extinguish"),
        settleSilverTongueVictory,
        recoverSilverTongueAtMissionEnd
      }),
      ...lazyWorkflows({
        manageSceneDisposition: "manageSceneDisposition",
        reviewSkillPurchasePolicy: "reviewSkillPurchasePolicy",
        selectCakewalkSkills: "selectCakewalkSkills",
        recordUncontrolledFall: "recordUncontrolledFall",
        checkReflexDamage: "checkReflexDamage",
        takeMobileOffense: "takeMobileOffense",
        takeContempt: "takeContempt",
        takeCombatInstincts: "takeCombatInstincts",
        takeOpportunist: "takeOpportunist",
        grantFortunate: "grantFortunate",
        applyBlackCat: "applyBlackCat",
        enterBerserkerRage: "enterBerserkerRage",
        useGunslingersEye: "useGunslingersEye",
        takeFireTeamSupremacy: "takeFireTeamSupremacy",
        declareDuelingBasics: "declareDuelingBasics",
        declareFightDefensively: "declareFightDefensively",
        declareIntenseStance: "declareIntenseStance",
        declareSnakeStrike: "declareSnakeStrike",
        leaveIdentity: "leaveIdentity",
        endBerserkerRage: "endBerserkerRage",
        reviewFeintBonuses: "reviewFeintBenefits",
        reviewTriggeredAttacks: "reviewTriggeredAttacks",
        manageTripOutcomes: "manageTripOutcomes",
        manageFeintOutcomes: "manageFeintOutcomes",
        takeStrikingAttack: "takeStrikingAttack",
        reviewStrikingAttack: "reviewStrikingAttack",
        manageThreadNeedle: "manageThreadNeedle",
        recordFendMovement: "recordFendMovement",
        reviewStanceMovement: "reviewStanceMovement",
        reviewPowerStanceInitiative: "managePowerStanceInitiative",
        declareCombatStance: "declareCombatStance",
        manageDrivingStance: "manageDrivingStance",
        manageStanceDamage: "manageStanceDamage",
        managePunishingDamage: "managePunishingDamage",
        takeMissTrick: "takeMissTrick",
        rollCheapShot: "rollCheapShot",
        declareTwoWeapon: "declareTwoWeapon",
        takeTwoWeaponFinalAttack: "takeTwoWeaponFinalAttack",
        reviewTwoWeapon: "reviewTwoWeapon",
        checkNumericalAdvantage: "checkNumericalAdvantage",
        checkCombatMovement: "checkCombatMovement",
        declareDarting: "declareDarting",
        takeDartingFinalAttack: "takeDartingFinalAttack",
        reviewDarting: "reviewDarting",
        declareSuperiorCover: "declareSuperiorCover",
        reviewSuperiorCover: "reviewSuperiorCover",
        activateCombatExpertise: "activateCombatExpertise",
        settlePendingDamageSave: "settlePendingDamageSave",
        rollPendingDamageSave: "rollPendingDamageSave",
        reviewDamageLedger: "reviewDamageLedger",
        applyAccumulatedDamage: "applyAccumulatedDamage",
        checkAccumulatedDamage: "checkAccumulatedDamage",
        settleGrapple: "settleGrapple",
        sufferTypedDamage: "sufferTypedDamage",
        survivalSave: "survivalSave",
        exposureFailedSave: "exposureFailedSave",
        endTypedExposure: "endTypedExposure",
        recordAnticipate: "recordAnticipate",
        standOff: "standOff",
        tireResult: "tireResult",
        coupDeGraceSave: "coupDeGraceSave",
        cancelReady: "cancelReady",
        checkIncomingDefense: "checkIncomingDefense",
        checkBurrowMaterial: "checkBurrowMaterial",
        reviewRules: "reviewActorRules",
        restAndRecover: "restAndRecover",
        rollDying: "rollDying",
        calculateRecoveryRates: "calculateRecoveryRates"
      }),
      ...SHARED_LAZY_SHEET_ACTIONS,
      async toggleEditMode() {
        if (!this.isEditable) return;
        // Done reviews what the build changed past the standard rule, once, before the play view opens.
        if (this._editMode && (await this.reviewRuleOverrides()) === "back") return this.render();
        this._editMode = !this._editMode;
        // Done returns to the play view, as its hint says, from whichever tab the build ended on.
        if (!this._editMode && this.tabGroups?.primary !== "play") this.tabGroups.primary = "play";
        return this.render();
      },
      openGearReview() {
        if (!this.isEditable) return;
        this._editMode = true;
        if (this.tabGroups) this.tabGroups.primary = "gear";
        return this.render();
      },
      // The chip that stands while overrides wait: the same review, from Play or Edit.
      async reviewOverrides() {
        if (!this.isEditable) return null;
        if ((await this.reviewRuleOverrides()) === "back") this._editMode = true;
        return this.render();
      },
      // The rail's pending XP chip: the same request as the report card's button (player-experience.md 8.2).
      settlePendingXP(event, target) {
        if (!this.isEditable) return null;
        return settlePendingXP(this.actor, {
          journalId: target.dataset.journalId,
          periodKey: target.dataset.periodKey
        });
      },
      resumeAdvancement(event, target) {
        if (!this.isEditable) return null;
        return resumeAdvancement(this, Number(target.dataset.index));
      },
      toggleAllTools(event, target) {
        if (!game.user.isGM) return;
        this._showAllTools = target.checked;
        return this.render();
      },
      togglePinMode() {
        this._pinMode = !this._pinMode;
        return this.render();
      },
      async toggleHalfAction(event, target) {
        if (!this.isEditable) return;
        const combat = this.actor.participatingCombat;
        if (!combat?.started) return;
        const combatant = this._roundCombatant();
        if (!combatant) return;
        const index = Number(target.dataset.index);
        const spent = this._roundActionsSpent();
        // One press is one half action: a spent pip gives back the action it names, a free pip marks one spent.
        // The same record the combat tracker's menu keeps, so the two always agree.
        const record = actionBudget(combatant.flags?.spycraft2?.actions, { round: combat.round });
        const change =
          index < spent ? giveBackAction(record, index) : setActionsUsed(record, spent + 1, loc`a click on the pip`);
        await combatant.update({ "flags.spycraft2.actions": change });
        if (index < spent) {
          const refundInfo = {
            combatId: combat.id,
            round: combat.round,
            combatantUuid: combatant.uuid,
            index
          };
          const before = this.actor.getFlag?.("spycraft2", "aim");
          const after = aimAfterActionRefund(before, refundInfo);
          if (after !== before) await this.actor.setFlag("spycraft2", "aim", after);
          const beforeBrace = this.actor.getFlag?.("spycraft2", "brace");
          const afterBrace = braceAfterActionRefund(beforeBrace, refundInfo);
          if (afterBrace !== beforeBrace) await this.actor.setFlag("spycraft2", "brace", afterBrace);
          if (this.actor?.uuid) reconcileInvalidatedStancesAfterRefund(this.actor.uuid, refundInfo);
        }
        return this.render();
      },
      setupTask: SpycraftAgentSheet.#onSetupTask,
      // The GC grants a new agent's Misc modifier at its current value; unticking withdraws the grant.
      async grantMisc(event, target) {
        if (!game.user?.isGM) return null;
        // A Misc just typed is saving as the box is ticked: the grant is for the value it saves.
        const ticked = target.checked;
        await this.whenSaved();
        const key = target.dataset.ability,
          misc = this.actor.system.abilities?.[key]?.misc;
        if (!key || misc === undefined) return null;
        return this.actor.update({ [`system.abilities.${key}.miscGrantedValue`]: ticked ? misc : null });
      },
      // Every step is done but build warnings are left: open the list on the rail and put focus on it.
      reviewWarnings() {
        const list = this.element.querySelector("details.warnings");
        if (!list) return;
        list.open = true;
        list.scrollIntoView?.({ block: "nearest" });
        list.querySelector("summary")?.focus();
      },
      editShakenSource(event, target) {
        return this.actor.editShakenSource(target.dataset.sourceUuid);
      },
      reviewShakenInitiative(event, target) {
        return this.actor.reviewShakenInitiative(target.dataset.combatId, target.dataset.combatantId);
      },
      applyDrunkReposition(event, target) {
        return this.actor.applyDrunkReposition({ id: target.dataset.recordId });
      },
      confirmDrunkReposition(event, target) {
        return this.actor.confirmDrunkReposition({ id: target.dataset.recordId });
      },
      confirmRestraintEscapeMove(event, target) {
        const message = game.messages.get(target.dataset.messageId);
        if (!message) return refuse(loc`Load the original grapple message before confirming movement.`);
        return this.actor.confirmRestraintEscapeMove(message);
      },
      escapeRestraint() {
        return this.actor.rollSkill("athletics", "str", { initialCheck: "restraint-escape" });
      },
      async clearConditionStamp(event, target) {
        const stamps = [...(this.element?.querySelectorAll('[data-action="clearConditionStamp"]') ?? [])];
        const index = stamps.indexOf(target),
          doc = target.ownerDocument;
        const result = await clearConditionStamp(this.actor, target.dataset.condition);
        if (result?.changed) {
          await this.render();
          const refocus = () => {
            if (doc.activeElement !== doc.body && doc.activeElement?.isConnected) return;
            const remaining = this.element?.querySelectorAll('[data-action="clearConditionStamp"]');
            (
              remaining?.[Math.min(index, remaining.length - 1)] ??
              this.element?.querySelector(".sheet-rail .mode-toggle")
            )?.focus();
          };
          refocus();
          laterUnlessMoved(doc, refocus, [150]);
        }
        return result;
      },
      // Dropping prone or standing up is the character's own half action (pp.356, 360): the dashboard button does it
      // in one press and marks the time; other conditions open their review.
      setMovementCondition: costsAction(
        result => result?.posture ?? null,
        async function (event, target) {
          const condition = target.dataset.condition;
          // The Conditions list reviews a condition someone imposed (a trip, a GC ruling): it takes no action. Only
          // the Your turn strip's Drop prone or Stand up is the character's own movement.
          if ((condition !== "prone" && condition !== "standUp") || !target.closest?.(".tool-actions"))
            return void (await this.actor.setReviewedCondition(condition));
          const isProne = !!this.actor.system.postureMovement?.prone || this.actor.statuses?.has?.("prone") === true;
          if (condition === "standUp" || (condition === "prone" && isProne)) {
            const short = postureReason(this.actor, { standingUp: true });
            if (short) {
              ui.notifications.info(short);
              return null;
            }
            return loadLazyUIModule().then(mod => mod.combatActions.standUp(this.actor));
          }
          // Off-turn, or a turn without the time, is refused before the condition changes, not warned about after.
          const short = postureReason(this.actor, { standingUp: false });
          if (short) {
            ui.notifications.info(short);
            return null;
          }
          const done = await this.actor.setReviewedCondition("prone", { confirmed: true, active: true });
          if (done === null) return null;
          const name = foundry.utils.escapeHTML(numberedName(this.actor.name, this.actor));
          ChatMessage.create({
            speaker: ChatMessage.getSpeaker({ actor: this.actor }),
            // A record, not a step: the card shortcuts look past it to the attack card before it.
            flags: { spycraft2: { postureNote: true } },
            content: `<p>${loc`${name} drops prone (half action): −2 to melee attacks, and −2 for ranged attackers who are not adjacent.`}</p>`
          });
          return { posture: "half" };
        },
        loc`Drop prone or stand up`
      ),
      reviewCriticalInjury(event, target) {
        return this.actor.reviewCriticalInjury(target.dataset.injury);
      },
      // The same Apply damage as the damage card's, pressed from the sheet's standing line.
      applyWaitingDamage(event, target) {
        const waiting = waitingDamageHandoffs(this.actor).find(entry => entry.messageId === target.dataset.messageId);
        if (!waiting) return refuse(loc`That damage is already applied or settled.`);
        return waiting.run();
      },
      // The same Check Defense as the attack card's, pressed from the sheet's standing line.
      checkWaitingDefense(event, target) {
        const waiting = waitingDefenseChecks(this.actor).find(entry => entry.messageId === target.dataset.messageId);
        if (!waiting) return refuse(loc`That attack no longer waits for a Defense check.`);
        return waiting.run();
      },
      recordInjurySurgery(event, target) {
        return recordInjurySurgery(this.actor, target.dataset.injury);
      },
      markInjuryHealed(event, target) {
        return markInjuryHealed(this.actor, target.dataset.injury);
      },
      // Aim from the Your turn strip: its time is marked, and the next attack dialog starts with Aim ticked.
      takeAim: costsAction(
        result => result?.cost ?? null,
        async function (_event, target) {
          const combat = this.actor.participatingCombat;
          // The cost is known first, so a turn without enough left never arms Aim or asks for its Count.
          const weaponId = target?.dataset?.itemId ?? target?.closest?.("[data-item-id]")?.dataset.itemId;
          const weapon = weaponId ? this.actor.items.get(weaponId) : null;
          if (weaponId && (!weapon || !cqbRangedWeapon(weapon.system))) return null;
          if (weapon && weaponErrorState(weapon.system)) return refuse(weaponErrorState(weapon.system).reason);
          const cost = this._prepareAimCost(weaponId);
          const why = aimUnavailable(this.actor, combat, cost);
          if (why) {
            ui.notifications.info(why);
            return null;
          }
          const opened = JSON.stringify([combat.id, combat.round, combat.turn, combat.combatant?.id]);
          let aimedAt = aimTarget(this.actor);
          if (!aimedAt || aimMarked(this.actor.getFlag?.("spycraft2", "aim"), combat, aimedAt.actor.uuid)) {
            const choices = targetChoices({ exclude: this.actor.uuid, offScene: "fallback" });
            const stamp = combatStamp(this.actor, this._roundCombatant());
            const pick = await formDialog({
              title: loc`Aim at a target`,
              ok: loc`Take Aim`,
              // Confirmed after the turn moved on, the dialog stays open and says why.
              validate: () => staleStampReason(stamp) || null,
              fields: [
                {
                  select: "targetUuid",
                  label: loc`Target`,
                  selected: aimedAt?.actor.uuid ?? choices.selected,
                  options: choices.actors.map(actor => [
                    actor.uuid,
                    numberedName(actor.token?.name || actor.name, actor)
                  ])
                }
              ]
            });
            if (!pick) return null;
            if (
              this.actor.participatingCombat !== combat ||
              JSON.stringify([combat.id, combat.round, combat.turn, combat.combatant?.id]) !== opened ||
              this._prepareAimCost(weaponId) !== cost ||
              (weaponId && (this.actor.items.get(weaponId) !== weapon || weaponErrorState(weapon.system)))
            )
              return refuse(loc`The turn or Aim cost changed. Choose the target again on the current turn.`);
            const current = targetChoices({ exclude: this.actor.uuid, offScene: "fallback" }).actors.find(
              actor => actor.uuid === pick.targetUuid
            );
            if (!current) return refuse(loc`That Aim target is no longer available. Choose a current target.`);
            const reason = aimUnavailable(this.actor, combat, cost);
            if (reason) return refuse(reason);
            if (aimMarked(this.actor.getFlag?.("spycraft2", "aim"), combat, current.uuid))
              return refuse(
                loc`Already aiming at this target. Standard Attacks keep the bonus while the target stays in place.`
              );
            aimedAt = { actor: current, token: current.token ?? current.getActiveTokens?.(true)?.[0]?.document };
          }
          const targetToken = aimedAt?.token;
          const targetActor = aimedAt?.actor;
          const targetUuid = targetActor?.uuid;
          const targetName = targetActor ? numberedName(targetActor.token?.name || targetActor.name, targetActor) : "";
          const attackerTok = this._sceneToken()?.document ?? this.token ?? null;
          this.validateHudTurn?.();
          const aim = createAimState({
            origin: targetToken
              ? {
                  x: targetToken.x,
                  y: targetToken.y,
                  elevation: Number(targetToken.elevation) || 0,
                  sceneUuid: targetToken.parent?.uuid ?? ""
                }
              : null,
            weaponUuid: weapon?.uuid ?? "",
            weaponId: weapon?.id ?? null,
            combatUuid: combat.uuid ?? "",
            combatId: combat.id,
            round: combat.round,
            attackerTokenUuid: attackerTok?.uuid ?? "",
            targetTokenUuid: targetToken?.uuid ?? "",
            targetUuid: targetUuid || null,
            targetAt: targetToken
              ? {
                  uuid: targetToken.uuid,
                  x: targetToken.x,
                  y: targetToken.y,
                  elevation: Number(targetToken.elevation) || 0
                }
              : null,
            actionCost: cost,
            actionReceipt: {
              combatantUuid: this._roundCombatant()?.uuid ?? "",
              firstPip: this._roundActionsSpent(),
              cost: cost === "full" ? 2 : 1,
              round: combat.round
            }
          });
          if (this.commitHudStance) await this.commitHudStance(aim);
          else await this.actor.setFlag("spycraft2", "aim", aim);
          ui.notifications.info(
            targetName
              ? loc`${characterName(this.actor)} aims at ${targetName}. Standard Attacks against this target can use Aim.`
              : loc`${characterName(this.actor)} aims. Aim is active for the chosen target.`
          );
          // Aim also raises the Initiative Count by 1 (p.354), queued like any other Count modifier.
          const context = countContextFor(this.actor);
          if (context) {
            const actor = this.actor;
            // A player's Count change is set by the GC's client: with none connected, the card keeps a button for it.
            const away = !game.user?.isGM && !gcAvailable();
            ChatMessage.create({
              speaker: ChatMessage.getSpeaker({ actor }),
              content: foundry.utils.escapeHTML(
                away
                  ? targetName
                    ? loc`${characterName(actor)} aims at ${targetName}. The Initiative Count +1 (p.354) is queued for when a GC joins.`
                    : loc`${characterName(actor)} aims. The Initiative Count +1 (p.354) is queued for when a GC joins.`
                  : targetName
                    ? loc`${characterName(actor)} aims at ${targetName}: Initiative Count +1 (p.354).`
                    : loc`${characterName(actor)} aims: Initiative Count +1 (p.354).`
              ),
              flags: {
                spycraft2: {
                  actorUuid: actor.uuid,
                  // A note card, so the GC's Count review control shows on it.
                  checkKind: "note",
                  actionDiceAllowed: false,
                  countContext: context,
                  aimReceipt: true,
                  aimTargetName: targetName,
                  ...(!game.user?.isGM ? { aimCountPending: true } : {})
                }
              }
            })
              .then(async card => {
                try {
                  await shiftCount(card, actor, 1, "aimCount", loc`Aim`);
                } catch (error) {
                  // The card says what happened: the Aim stands, its +1 Count was not added.
                  await card
                    .update({
                      content: foundry.utils.escapeHTML(
                        targetName
                          ? loc`${characterName(actor)} aims at ${targetName}. The Initiative Count +1 (p.354) was not added: ${error.message} The GC can add it by hand.`
                          : loc`${characterName(actor)} aims. The Initiative Count +1 (p.354) was not added: ${error.message} The GC can add it by hand.`
                      ),
                      // The card's button offers it again.
                      "flags.spycraft2.aimCountPending": true
                    })
                    .catch(() => null);
                  throw error;
                }
              })
              .catch(error =>
                ui.notifications.warn(loc`Aim is active. Its Initiative Count +1 was not added: ${error.message}`)
              );
          }
          return { cost };
        },
        () => loc`Aim`
      ),
      // Brace from the Play sheet: persists canonical Brace state with origin, cone orientation, surface, and receipt.
      takeBrace: costsAction(
        result => result?.cost ?? null,
        async function (_event, target) {
          const combat = this.actor.participatingCombat;
          if (!combat?.started) {
            ui.notifications.info(loc`Brace is tracked during an active combat.`);
            return null;
          }
          const weaponId = target?.dataset?.itemId ?? target?.closest?.("[data-item-id]")?.dataset.itemId;
          const weapon = weaponId ? this.actor.items.get(weaponId) : null;
          const control = braceControl(this.actor, weapon);
          if (!control || control.unavailable)
            return refuse(control?.unavailable || loc`Equip a firearm or heavy weapon first.`);
          const combatant = resolveCombatant(this.actor, { token: this.token ?? null, active: combat });
          if (!combatant || combatant !== combat.combatant) return refuse(loc`Wait for this token’s turn.`);
          const attackerTok = this.token ?? combatant.token ?? this._sceneToken?.()?.document;
          const orientation = Number(attackerTok?.rotation ?? 0) || 0;
          const hasMarksmanship = this.actor.system?.activeFeatNames?.includes("Marksmanship Basics") === true;
          const brace = createBraceState({
            origin: attackerTok
              ? {
                  x: attackerTok.x,
                  y: attackerTok.y,
                  elevation: Number(attackerTok.elevation) || 0,
                  sceneUuid: attackerTok.parent?.uuid ?? ""
                }
              : null,
            weaponUuid: weapon?.uuid ?? "",
            weaponId: weapon?.id ?? null,
            combatUuid: combat.uuid ?? "",
            combatId: combat.id,
            round: combat.round,
            attackerTokenUuid: attackerTok?.uuid ?? "",
            orientation,
            surface: !hasMarksmanship,
            actionCost: "half",
            actionReceipt: {
              combatantUuid: combatant.uuid ?? "",
              firstPip: actionBudget(combatant.flags?.spycraft2?.actions, { round: combat.round }).used,
              cost: 1,
              round: combat.round
            }
          });
          if (this.commitHudStance) await this.commitHudStance(brace, "brace");
          else await this.actor.setFlag("spycraft2", "brace", brace);
          ui.notifications.info(
            hasMarksmanship
              ? loc`${characterName(this.actor)} braces with Marksmanship Basics. No stable surface is needed.`
              : loc`${characterName(this.actor)} braces. A stable surface is assumed.`
          );
          return { cost: "half" };
        },
        () => loc`Brace`
      ),
      takeTotalDefense: costsAction(
        "full",
        function () {
          // Total Defense is a full action (p.355): a player with less left this turn is told before the dialog opens.
          const combat = this.actor.participatingCombat;
          if (!game.user?.isGM && combat?.started && combat.combatant?.actor?.uuid !== this.actor.uuid) {
            ui.notifications.info(loc`Total Defense is taken on your own turn.`);
            return null;
          }
          if (
            !game.user?.isGM &&
            combat?.started &&
            combat.combatant?.actor?.uuid === this.actor.uuid &&
            halfActionsLeft(combat.combatant) < 2
          ) {
            ui.notifications.info(loc`Total Defense takes a full action, and less is left this turn.`);
            return null;
          }
          return loadSheetActions().then(mod => mod.takeTotalDefense(this.actor));
        },
        () => loc`Total Defense`
      ),
      takeCleaveBasics() {
        return takeDropFollowUp(this.actor, "cleaveBasics");
      },
      takeSnapShot() {
        return takeDropFollowUp(this.actor, "snapShot");
      },
      createCompanion(event, target) {
        return createCompanion(this.actor, target.dataset.feat);
      },
      openCompanion(event, target) {
        return fromUuidSync(target.dataset.uuid)?.sheet?.render(true);
      },
      companionDied(event, target) {
        return recordCompanionDeath(this.actor, target.dataset.uuid);
      },
      reviewLieutenantHistory() {
        return reviewLieutenantHistory(this.actor);
      },
      reviewCompanionLoss(event, target) {
        return reviewCompanionLoss(this.actor, target.dataset.uuid);
      },
      reviewCompanionCreation() {
        return reviewCompanionCreation(this.actor);
      },
      editIdentity(event, target) {
        return loadSheetActions().then(mod => mod.editIdentity(this.actor, target.dataset.id ?? ""));
      },
      removeIdentity(event, target) {
        return loadSheetActions().then(mod => mod.removeIdentity(this.actor, target.dataset.id));
      },
      enterIdentity(event, target) {
        return loadSheetActions().then(mod => mod.enterIdentity(this.actor, target.dataset.id));
      },
      rollDisarm: costsAction(
        attackActionCost,
        function () {
          return loadSheetActions().then(mod => mod.rollDisarm(this.actor));
        },
        () => loc`Disarm`
      ),
      rollDisarmResponse(event, target) {
        return loadSheetActions().then(mod =>
          mod.rollDisarmResponse(this.actor, { weaponId: target.closest("[data-item-id]")?.dataset.itemId })
        );
      },
      declareFollowUp() {
        return loadSheetActions().then(mod => mod.declareDarting(this.actor, { kind: "followUp" }));
      },
      declareTwoHit() {
        return loadSheetActions().then(mod => mod.declareDarting(this.actor, { kind: "twoHit" }));
      },
      rollContagionSave(event, target) {
        return loadLazyUIModule().then(mod => mod.hazards.rollContagionSave(this.actor, target.dataset.id));
      },
      cureHazard(event, target) {
        return loadLazyUIModule().then(mod => mod.hazards.cureHazard(this.actor, target.dataset.id));
      },
      fightFire(event, target) {
        return loadLazyUIModule().then(mod => mod.hazards.fightFire(this.actor, target.dataset.method));
      },
      applyDrained() {
        return applyDrained(this.actor);
      },
      reviewDrainedBuild() {
        return reviewDrainedBuild(this.actor);
      },
      rollDrainedRecovery() {
        return rollDrainedRecovery(this.actor);
      },
      settleDrainedRecoveryCheck(event, target) {
        return settleDrainedRecoveryCheck(this.actor, { mission: target.dataset.mission });
      },
      reviewDrainedRecovery(event, target) {
        return reviewDrainedRecovery(this.actor, { mission: target.dataset.mission });
      },
      rollFireSave(event, target) {
        return loadLazyUIModule().then(mod =>
          mod.hazards.rollFireSave(this.actor, target.dataset.kind, target.dataset.fireSource)
        );
      },
      planAmmunition(event, target) {
        return loadSheetActions().then(mod =>
          mod.planAmmunitionStockpile(this.actor.items.get(target.closest("[data-item-id]").dataset.itemId))
        );
      },
      rollAbility: SpycraftAgentSheet.#onRollAbility,
      rollSave: SpycraftAgentSheet.#onRollSave,
      rollSkill: SpycraftAgentSheet.#onRollSkill,
      openSkillMenu: SpycraftAgentSheet.#onOpenSkillMenu,
      // Shift-click (or the player's swapped setting) reuses the related skill named last time, as a skill does.
      rollKnowledge(event) {
        return this.actor.rollKnowledge(skipDialog(event) ? { quick: true } : {});
      },
      showAllSkills: SpycraftAgentSheet.#onShowAllSkills,
      // The same roll as the request card's button, pressed from the sheet's standing line.
      answerCheckRequest(event, target) {
        const waiting = waitingCheckRequests(this.actor).find(entry => entry.messageId === target.dataset.messageId);
        if (!waiting) return refuse(loc`That check request no longer waits for this agent.`);
        return waiting.run(event);
      },
      shareTemporaryFeats(event, target) {
        return this.actor.shareTemporaryFeats(target.dataset.ability);
      },
      reviewLimitedUseCounter(event, target) {
        return this.actor.reviewLimitedUseCounter(target.dataset.resource);
      },
      editContactPeople(event, target) {
        return editContactPeople(this.actor, Number(target.dataset.index));
      },
      buyFeatWithXP() {
        return buyFeatWithXP(this.actor);
      },
      summonContactPerson(event, target) {
        return summonContactPerson(this.actor, Number(target.dataset.index), Number(target.dataset.person));
      },
      chooseTemporaryFocuses(event, target) {
        return this.actor.chooseTemporaryFocuses({ featId: target.dataset.itemId });
      },
      resumeSilverTongueVictory(event, target) {
        return resumeSilverTongueVictory(this.actor, target.dataset.victory);
      },
      correctSilverTongueVictory(event, target) {
        return correctSilverTongueVictory(this.actor, target.dataset.victory);
      },
      discloseMark(event, target) {
        return this.actor.discloseMark(target.dataset.observation);
      },
      correctMark(event, target) {
        return this.actor.correctMark(target.dataset.observation);
      },
      useFeatFreeAction(event, target) {
        return this.actor.useFeatFreeAction(target.dataset.resource);
      },
      useLimitedAbility(event, target) {
        return this.actor.useManualLimitedAbility(target.dataset.resource);
      },
      recordTableLimitedUse(event, target) {
        return this.actor.useManualLimitedAbility(target.dataset.resource, { tableResolved: true });
      },
      recordHintResponse(event, target) {
        return this.actor.recordHintResponse({ source: target.dataset.resource });
      },
      correctSafeHouseRecord(event, target) {
        return this.actor.correctSafeHouseRecord(target.dataset.house);
      },
      placeSafeHouse(event, target) {
        return this.actor.placeSafeHouse(target.dataset.house);
      },
      reviewSafeHouseMission() {
        return this.actor.reviewLimitedUseCounter("safeHouseMission");
      },
      reviewSafeHouseScene() {
        return this.actor.reviewLimitedUseCounter("safeHouseScene");
      },
      reviewWellFundedCounter() {
        return this.actor.reviewLimitedUseCounter("wellFunded");
      },
      reviewToolShedCounter() {
        return this.actor.reviewLimitedUseCounter("toolShed");
      },
      selectMissionCaliberGear(event, target) {
        return this.actor.selectMissionCaliberGear({ source: target.dataset.source });
      },
      rollGearAcquisition(event, target) {
        return this.actor.rollGearAcquisition(
          target?.dataset.resource ? { requestAbility: target.dataset.resource } : {}
        );
      },
      manageGCDice() {
        return game.spycraft2.gcDice.manage();
      },
      reviewUsagePeriod() {
        return game.spycraft2.reviewUsagePeriod();
      },
      // The usagePeriods setting's onChange redraws every open sheet on every client (refreshUsagePeriodActors).
      resetUsagePeriod(event, target) {
        return game.spycraft2.resetUsagePeriod(target.dataset.period);
      },
      initializeResources() {
        return this.actor.initializeStartingResources();
      },
      keepResources() {
        return this.actor.initializeStartingResources({ keepCurrent: true });
      },
      restoreRules() {
        return loadSheetActions().then(mod => mod.reviewActorRules(this.actor, { restore: true }));
      },
      clearWeaponError: costsAction(
        result => result?.cost,
        clearErrorFromRow,
        () => loc`Weapon recovery`
      ),
      reloadWeapon: costsAction(
        "half",
        async function (event, target) {
          // Off the player's own turn, and a turn without the time, are refused before the weapon is reloaded.
          const offTurn = offTurnReloadReason(this.actor);
          if (offTurn) {
            ui.notifications.info(offTurn);
            return null;
          }
          if (turnCostReason(this.actor, 1)) {
            ui.notifications.info(loc`No half actions left this turn to reload.`);
            return null;
          }
          const done = await reloadWeapon(this._item(target));
          if (done) await useTriggeredReady(this.actor);
          return done;
        },
        () => loc`Reload`
      ),
      resupplyWeapon(event, target) {
        return resupplyWeapon(this._item(target));
      },
      rollAttack: costsAction(attackActionCost, SpycraftAgentSheet.#onRollAttack, () => loc`Attack`),
      suppressiveFire: costsAction("full", SpycraftAgentSheet.#onSuppressiveFire, () => loc`Suppressive Fire`),
      rollRangedAttack: costsAction(
        attackActionCost,
        function (event, target) {
          return this.actor.rollRangedAttack(this._item(target));
        },
        () => loc`Attack`
      ),
      rollDamage: SpycraftAgentSheet.#onRollDamage,
      rollInitiative: SpycraftAgentSheet.#onRollInitiative,
      pinPlaySkill: SpycraftAgentSheet.#onPinPlaySkill,
      rollVitality: SpycraftAgentSheet.#onRollVitality,
      reviewVitality(event, target) {
        return this.actor.reviewVitality(Number(target.dataset.index));
      },
      todo: SpycraftAgentSheet.#onTodo,
      healActionDice() {
        return this.actor.healWithActionDice();
      },
      refreshAction() {
        return this.actor.refreshWithActionDie();
      },
      endMentalLeap(event, target) {
        return this.actor.endMentalLeap({ id: target.dataset.recordId });
      },
      summonClassAssistants(event, target) {
        return this.actor.summonClassAssistants(target.dataset.resource);
      },
      withdrawClassAssistants(event, target) {
        return this.actor.withdrawClassAssistants(target.dataset.groupId);
      },
      useIntelTemporaryFeats(event, target) {
        return this.actor.useIntelTemporaryFeats(target.dataset.resource);
      },
      boostDefense(event, target) {
        // Unavailable, the button stays reachable so its reason can be read: a press says it. The fight is read
        // again here, since the sheet may have drawn before the turn moved on.
        const combat = this.actor.participatingCombat,
          state = defenseBoostState(
            this.actor.system,
            combat,
            combat?.combatants?.some(member => member.actor?.uuid === this.actor.uuid) ?? false
          );
        const late =
          state.active && Number(combat?.turn) > 0
            ? loc`Not now: round ${combat.round} is under way. A Defense boost is declared at the start of a round.`
            : "";
        if (!state.available || late) {
          ui.notifications.info(late || state.reason || loc`Boost Defense is not available now.`);
          return null;
        }
        return this.actor.boostDefenseWithActionDie({ roundStart: state.roundStart === true });
      },
      async endTurn() {
        const combat = this.actor.participatingCombat;
        if (!combat?.started) return refuse(loc`${characterName(this.actor)} is not in a running combat.`);
        const own = this._roundCombatant();
        if (triggeredReadied(own, combat)) {
          await own.update({ "flags.spycraft2.readiedTriggered.used": true });
          await this.render(false);
          return true;
        }
        if (combat.combatant?.actor?.uuid !== this.actor.uuid)
          return refuse(loc`It is not ${characterName(this.actor)}'s turn, so there is no turn to end.`);
        // Half actions still unspent: the first press says what a second gives up, here and on the shortcut alike.
        const press = pressEndTurn(combat, combat.combatant, { bypass: actorUnableToAct(this.actor) });
        if (!press.proceed) {
          announce(giveUpNotice(press.left));
          clearTimeout(this._endTurnGuardTimer);
          // The button goes back to End turn once the offer has run out.
          this._endTurnGuardTimer = setTimeout(() => this.rendered && this.render(false), END_TURN_GUARD_MS + 100);
          await this.render(false);
          this.element?.querySelector?.('[data-action="endTurn"]')?.focus?.();
          return null;
        }
        // Damage this turn left unapplied is said first, as the GC's Next turn does.
        const { consoleTurn } = await loadLazyUIModule();
        if (!consoleTurn.nextTurnAllowed(combat, { ownTurn: true, unspentAnswered: true })) {
          // The half-action offer is answered: the button reads End turn again while the other warning waits.
          await this.render(false);
          return null;
        }
        const result = await combat.nextTurn({ spycraft2Checked: true });
        await this.render(false);
        return result;
      },
      // Total Defense taken by mistake comes back while the turn it was taken on is still running.
      async undoTotalDefense() {
        const own = this._roundCombatant(),
          combat = own?.parent,
          record = this.actor.system.totalDefense;
        if (
          !this.isEditable ||
          !record ||
          combat?.combatant?.id !== own?.id ||
          record.combatId !== combat.id ||
          record.combatantId !== own.id ||
          record.startRound !== combat.round
        )
          return refuse(loc`Total Defense can be undone only on the turn it was taken.`);
        await this.actor.update({ "system.totalDefense": null });
        await giveBackHalfActions(own, 2);
        await ChatMessage.create({
          speaker: ChatMessage.getSpeaker({ actor: this.actor }),
          content: foundry.utils.escapeHTML(
            loc`${characterName(this.actor)} takes back Total Defense: the full action is returned.`
          ),
          flags: { spycraft2: { actorUuid: this.actor.uuid, checkKind: "note", actionDiceAllowed: false } }
        });
        return this.render(false);
      },
      // Show where this character's token is on the map in view.
      findMyToken() {
        const token = this._sceneToken();
        if (!token) return refuse(loc`${characterName(this.actor)} has no token on the map in view.`);
        const center = token.center ?? { x: token.x, y: token.y };
        canvas.animatePan?.({ x: center.x, y: center.y, duration: 250 });
        // Selecting it too makes it plain which token is meant, and readies T-targeting from it.
        if (token.isOwner !== false) token.control?.({ releaseOthers: true });
        return true;
      },
      // A Strategy prompt closed by mistake: the GC's client sends it again.
      async askStrategyPrompt(event, target) {
        try {
          await requestStrategyPrompt(target.dataset.conflictId, target.dataset.side ?? "");
          ui.notifications.info(loc`Your Strategy prompt is on its way.`);
        } catch (error) {
          ui.notifications.warn(error.message);
        }
        return this.render(false);
      },
      async readyAction() {
        const own = this._roundCombatant();
        if (!own?.isOwner) return null;
        return withUndo([this.actor], loc`Ready an action: ${characterName(this.actor)}`, () => readyCombatant(own));
      },
      async delayAction() {
        const own = this._roundCombatant();
        if (!own?.isOwner) return null;
        return withUndo([this.actor], loc`Delay: ${characterName(this.actor)}`, () => delayCombatant(own), {
          combatTurn: { combat: own.parent?.id, combatant: own.id, round: own.parent?.round }
        });
      },
      async adjustActionDice() {
        if (!this.isEditable) return null;
        const held = this.actor.system.actionDice?.value ?? 0;
        const input = await formDialog({
          title: loc`Adjust action dice`,
          intro: loc`${characterName(this.actor)} holds ${held} ${countNoun(held, loc`action die`, loc`action dice`)}. Use this to correct the count; spending and awards change it for you.`,
          fields: [{ number: "value", label: loc`Action dice held`, min: 0, step: 1, value: held, required: true }]
        });
        const value = Math.trunc(Number(input?.value));
        if (!input || !Number.isSafeInteger(value) || value < 0 || value === held) return null;
        return this.actor.update({ "system.actionDice.value": value });
      },
      spendActionDie: SpycraftAgentSheet.#onSpendActionDie,
      jumpToOpenRoll: (_event, target) => jumpToRoll(target.dataset.messageId),
      addLevel: SpycraftAgentSheet.#onAddLevel,
      addLevelInClass: SpycraftAgentSheet.#onAddLevelInClass,
      removeLevel: SpycraftAgentSheet.#onRemoveLevel,
      browse: SpycraftAgentSheet.#onBrowse,
      itemEdit: SpycraftAgentSheet.#onItemEdit,
      itemDelete: SpycraftAgentSheet.#onItemDelete,
      itemChat: SpycraftAgentSheet.#onItemChat,
      itemEquip: SpycraftAgentSheet.#onItemEquip,
      createItem: SpycraftAgentSheet.#onCreateItem,
      toggleFocus: SpycraftAgentSheet.#onToggleFocus,
      addRow: SpycraftAgentSheet.#onAddRow,
      removeRow: SpycraftAgentSheet.#onRemoveRow,
      skillLevel: SpycraftAgentSheet.#onSkillLevel,
      syncGrants: SpycraftAgentSheet.#onSyncGrants,
      openGlossary: () => loadSheetActions().then(mod => mod.openGlossary()),
      requestPossessionApproval() {
        return requestPossessionApproval(this.actor);
      },
      openBriefing: () => openBriefing(),
      packSuggested() {
        return this._gearAction(() => packSuggested(this.actor));
      },
      packLoadout(event, target) {
        return this._gearAction(() => packLoadout(this.actor, target.dataset.loadout));
      },
      reuseCommonItems(event, target) {
        return this._gearAction(() => reuseCommonItems(this.actor, target.dataset.loadout));
      },
      returnIssued() {
        return this._gearAction(() => returnIssued(this.actor));
      },
      saveLoadout() {
        return saveLoadout(this.actor);
      },
      deleteLoadout(event, target) {
        return deleteLoadout(this.actor, target.dataset.loadout);
      },
      /** One click on an over-Caliber or over-budget row: the item goes back, and Undo brings it back. */
      returnGearItem(event, target) {
        const item = this._item(target);
        if (!item || !this.isEditable) return null;
        return this._gearAction(() => returnGearItem(this.actor, item.id));
      },
      async undoGear() {
        const undo = this._gearUndo;
        if (!undo) return null;
        // Kept while another gear action is still open: an Undo that did not run is still on offer.
        if (!(await undoGearAction(this.actor, undo))) return null;
        if (this._gearUndo === undo) this._gearUndo = null;
        await this.render({ parts: ["gear"] });
        return this._focusGearBar();
      },
      requestItemPossession(event, target) {
        const id = this._item(target)?.id;
        return id ? requestPossessionApproval(this.actor, { itemId: id }) : null;
      },
      withdrawPossession(event, target) {
        const id = this._item(target)?.id;
        return id ? withdrawPossessionRequest(this.actor, id) : null;
      },
      decidePossession(event, target) {
        const id = this._item(target)?.id;
        return id
          ? decidePossessionRequest({
              actorUuid: this.actor.uuid,
              itemId: id,
              requestId: target.dataset.requestId,
              decision: target.dataset.decision
            })
          : null;
      },
      reopenPossession(event, target) {
        const id = this._item(target)?.id;
        return id ? reopenPossessionDecision(this.actor, id) : null;
      },
      makePersonal(event, target) {
        const id = this._item(target)?.id;
        return id ? makePersonal(this.actor, id) : null;
      }
    }
  };

  static PARTS = {
    rail: {
      template: `${TPL}/agent-rail.hbs`,
      templates: [`${TPL}/agent-rail-tail.hbs`],
      scrollable: ["", ".rail-scroll"]
    },
    track: { template: `${TPL}/agent-track.hbs` },
    tabs: { template: `${TPL}/agent-tabs.hbs` },
    // The Play tab is one part built from partials, so it keeps one scroll position and one pinned-tools row.
    play: {
      template: `${TPL}/agent-main.hbs`,
      templates: [
        ...[
          "dashboard",
          "identities",
          "reference",
          "reference-abilities",
          "reference-combat",
          "combat-attacks",
          "combat-movement",
          "combat-defense",
          "combat-outcomes",
          "combat-conditions",
          "combat-review",
          "round-counter",
          "gc-review"
        ].map(name => `${TPL}/play/${name}.hbs`),
        `${TPL}/parts/hazards.hbs`,
        `${TPL}/parts/weapon-row.hbs`,
        `${TPL}/parts/combat-outcome-buttons.hbs`,
        `${TPL}/parts/use-counter.hbs`,
        `${TPL}/parts/review-notices.hbs`,
        `${TPL}/parts/shaken-sources.hbs`
      ],
      scrollable: [""]
    },
    skills: { template: `${TPL}/agent-skills.hbs`, scrollable: [""] },
    gear: {
      template: `${TPL}/agent-gear.hbs`,
      templates: [
        `${TPL}/parts/gear-heading.hbs`,
        `${TPL}/parts/gear-row-controls.hbs`,
        `${TPL}/parts/gear-row-status.hbs`
      ],
      scrollable: [""]
    },
    abilities: {
      template: `${TPL}/agent-abilities.hbs`,
      templates: [
        `${TPL}/agent-feats.hbs`,
        `${TPL}/agent-classes.hbs`,
        `${TPL}/parts/ability-counters.hbs`,
        `${TPL}/play/gc-review.hbs`,
        `${TPL}/parts/use-counter.hbs`
      ],
      scrollable: [""]
    },
    dossier: {
      template: `${TPL}/agent-dossier.hbs`,
      templates: [`${TPL}/agent-training.hbs`, `${TPL}/agent-bio.hbs`],
      scrollable: [""]
    }
  };

  static TABS = {
    primary: {
      tabs: [
        { id: "play", label: "SPYCRAFT.Tab.Play" },
        { id: "skills", label: "SPYCRAFT.Tab.Skills" },
        { id: "gear", label: "SPYCRAFT.Tab.Gear" },
        { id: "abilities", label: "SPYCRAFT.Tab.Abilities" },
        { id: "dossier", label: "SPYCRAFT.Tab.Dossier" }
      ],
      initial: "play"
    }
  };

  /** Build reminders name the pane that resolves them; several panes share a tab. */
  static PANE_TABS = { main: "play", classes: "abilities", feats: "abilities", training: "dossier", bio: "dossier" };

  /** This character's combatant in the fight it is taking part in. */
  _roundCombatant() {
    // One rule for the sheet and the shortcuts (module/apps/turn-guard.mjs): a token's sheet takes its own token's
    // combatant, and the world actor's sheet never takes one made from an unlinked copy.
    return resolveCombatant(this.actor, {
      token: this.token ?? null,
      active: this.actor.participatingCombat ?? globalThis.game?.combat ?? null
    });
  }

  /** This character's token on the map in view, or null (none placed there, or the map is switched off). */
  _sceneToken() {
    if (!globalThis.canvas?.ready) return null;
    const own = this.token?.object;
    if (own && this.token.parent?.id === canvas.scene?.id) return own;
    return (this.actor.getActiveTokens?.() ?? []).find(token => token.scene?.id === canvas.scene?.id) ?? null;
  }

  /** Aim's time with the weapon in hand: a full action untrained, else a half action (p.354). */
  _prepareAimCost(weaponId = null) {
    if (weaponId) return aimActionCost(this.actor.weaponAttack(this.actor.items.get(weaponId)) ?? {});
    // The same weapon the Your turn strip names: the sheet's order, a trained one equipped first, or the only one carried.
    const weapons = sortedWeapons(this.actor.items.contents.filter(i => !isResourceLock(i))),
      equipped = weapons.filter(w => w.system?.equipped === true),
      inHand =
        equipped.find(w => this.actor.weaponAttack(w)?.trained !== false) ??
        equipped[0] ??
        (weapons.length === 1 ? weapons[0] : null);
    return aimActionCost(inHand ? (this.actor.weaponAttack(inHand) ?? {}) : { trained: true });
  }

  /** Half actions this round: two, and one more after a Press. */
  _roundActionLimit() {
    const combatant = this._roundCombatant(),
      fluid = combatant?.flags?.spycraft2?.fluid;
    return HALF_ACTIONS_PER_TURN + (fluid?.pressed && fluid.round === combatant.parent.round ? 1 : 0);
  }

  /** Half actions marked as spent in the round now being played; an older record counts as none. */
  _roundActionsSpent() {
    const combatant = this._roundCombatant();
    if (!combatant) return 0;
    const record = actionBudget(combatant.flags?.spycraft2?.actions, { round: combatant.parent.round });
    return Math.min(this._roundActionLimit(), Math.max(0, Number(record.used) || 0));
  }

  /** Pin a combat tool to the top of Play, or take it down. */
  togglePin(tool) {
    if (!this.isEditable || !tool) return;
    const pinned = new Set(this.actor.getFlag("spycraft2", "pinnedTools") ?? []);
    if (!pinned.delete(tool)) pinned.add(tool);
    return this.actor.setFlag("spycraft2", "pinnedTools", [...pinned]);
  }

  /* -------------------------------------------- */

  /** Render only the active tab on open and on full redraws; inactive tabs mount on first activation. */
  _updatePosition(position) {
    return fastUpdatePosition(this, position, pos => super._updatePosition(pos), { minWidth: 320, minHeight: 240 });
  }

  _applyCombatTransition(participatingCombat = this.actor?.participatingCombat) {
    const fight = participatingCombat?.started ? participatingCombat.id : null;
    if (!fight || this._playTurnedFor === fight) return false;
    this._playTurnedFor = fight;
    if (!this._editMode) return false;
    const tab = this.tabGroups?.primary || "play";
    const tabLabels = {
      play: loc`Attributes`,
      abilities: loc`Abilities`,
      classes: loc`Classes`,
      skills: loc`Skills`,
      feats: loc`Feats`,
      training: loc`Training`,
      gear: loc`Gear`,
      dossier: loc`Dossier`,
      bio: loc`Dossier`
    };
    const active = this.element?.contains?.(globalThis.document?.activeElement)
      ? globalThis.document.activeElement
      : null;
    const sectionLabel = tabLabels[tab] ?? loc`Edit`;
    this._interruptedEdit = {
      tab,
      sectionLabel,
      buttonLabel: loc`Resume ${sectionLabel}`,
      fieldName: active?.getAttribute?.("name") ?? null
    };
    this._editMode = false;
    if (this.tabGroups && this.tabGroups.primary !== "play") this.tabGroups.primary = "play";
    return true;
  }

  _configureRenderOptions(options) {
    const explicitParts = Array.isArray(options.parts);
    // Apply any combat-start transition to Play BEFORE `super._configureRenderOptions` invokes `_configureRenderParts`.
    const transitionedToPlay = this.actor ? this._applyCombatTransition(this.actor.participatingCombat) : false;
    if (transitionedToPlay && explicitParts && !options.parts.includes("play")) {
      options.parts = [...options.parts, "play"];
    }
    super._configureRenderOptions(options);
    const activeTab = this.tabGroups?.primary || "play";
    this._renderedTabs ??= new Set();
    this._dirtyTabs ??= new Set();
    if (options.isFirstRender && !explicitParts) {
      const lazyEmpty = new Set();
      for (const tab of AGENT_TAB_PARTS) {
        if (tab !== activeTab) lazyEmpty.add(tab);
      }
      options._sc2LazyEmpty = lazyEmpty;
    } else if (!options.isFirstRender && !explicitParts) {
      for (const tab of AGENT_TAB_PARTS) {
        if (tab !== activeTab && this._renderedTabs.has(tab)) {
          this._dirtyTabs.add(tab);
          this._renderedTabs.delete(tab);
          // Evict stale inactive tab DOM immediately so subsequent form auto-submits from the active tab
          // cannot serialize obsolete named inputs from an outdated inactive tab.
          const staleSection =
            this.parts?.[tab] ?? this.element?.querySelector?.(`section.tab[data-tab="${tab}"]`) ?? null;
          if (staleSection) {
            staleSection.replaceChildren?.();
            staleSection.classList?.remove?.("active");
            if (staleSection.dataset) staleSection.dataset.sc2LazyTab = "1";
          }
        }
      }
      options.parts = options.parts.filter(partId => !AGENT_TAB_PARTS.has(partId) || partId === activeTab);
    }
  }

  _configureRenderParts(options) {
    const parts = super._configureRenderParts(options);
    const activeTab = this.tabGroups?.primary || "play";
    const explicitParts = Array.isArray(options.parts) ? new Set(options.parts) : null;
    for (const [partId, part] of Object.entries(parts)) {
      if (!AGENT_TAB_PARTS.has(partId)) continue;
      const skipped =
        options._sc2LazyEmpty?.has(partId) || (explicitParts ? !explicitParts.has(partId) : partId !== activeTab);
      if (skipped) {
        // Point skipped inactive parts at a tiny already-loaded template so Foundry's _preRender does not fetch
        // inactive tabs' templates over Socket.IO; _renderHTML emits a lightweight placeholder element instead.
        parts[partId] = { ...part, template: `${TPL}/agent-track.hbs`, templates: [] };
      }
    }
    if (parts.play?.templates?.length && this._editMode === false) {
      const deferRef = !this._open?.["play-reference"];
      const deferTools =
        !this._open?.combatTools &&
        !this._toolSearch &&
        !this._pinMode &&
        !(globalThis.game?.user?.isGM && this._showAllTools) &&
        !(this.actor?.getFlag?.("spycraft2", "pinnedTools")?.length > 0);
      if (deferRef && deferTools) {
        // Only preload partials actually rendered when both closed folds are deferred.
        parts.play = {
          ...parts.play,
          templates: [
            `${TPL}/play/dashboard.hbs`,
            `${TPL}/play/identities.hbs`,
            `${TPL}/parts/weapon-row.hbs`,
            `${TPL}/parts/use-counter.hbs`,
            `${TPL}/parts/review-notices.hbs`
          ]
        };
      }
    }
    return parts;
  }

  async _preRender(context, options) {
    const lazyEmpty = options._sc2LazyEmpty;
    const configured = this._configureRenderParts(options);
    const needed = [];
    for (const partId of options.parts ?? []) {
      if (lazyEmpty?.has(partId)) continue;
      const part = configured[partId] ?? SpycraftAgentSheet.PARTS[partId];
      if (!part) continue;
      needed.push(part.template);
      if (part.templates) needed.push(...part.templates);
    }
    await ensureTemplates(needed);
    await super._preRender(context, options);
  }

  async _renderHTML(context, options) {
    const lazyEmpty = options._sc2LazyEmpty;
    if (!lazyEmpty?.size) {
      const rendered = await super._renderHTML(context, options);
      for (const partId of options.parts ?? []) {
        if (AGENT_TAB_PARTS.has(partId)) {
          this._renderedTabs?.add(partId);
          this._dirtyTabs?.delete(partId);
        }
      }
      return rendered;
    }
    const realParts = (options.parts ?? []).filter(partId => !lazyEmpty.has(partId));
    const rendered = await super._renderHTML(context, { ...options, parts: realParts });
    for (const partId of realParts) {
      if (AGENT_TAB_PARTS.has(partId)) {
        this._renderedTabs?.add(partId);
        this._dirtyTabs?.delete(partId);
      }
    }
    for (const partId of lazyEmpty) {
      const sec = document.createElement("section");
      sec.className = `tab ${partId}`;
      sec.dataset.tab = partId;
      sec.dataset.group = "primary";
      sec.dataset.applicationPart = partId;
      sec.dataset.sc2LazyTab = "1";
      rendered[partId] = sec;
    }
    return rendered;
  }

  _tearDown(options) {
    this._renderedTabs?.clear();
    this._dirtyTabs?.clear();
    this._tabRenderPromise = null;
    super._tearDown(options);
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const actor = this.actor;
    const sys = actor.system;
    const cakewalk = cakewalkSelectionState(sys);
    context.cakewalk = cakewalk.enabled
      ? {
          label: loc`Cakewalk mission skills`,
          selected: cakewalk.selected.map(key => CONFIG.SPYCRAFT.skills[key]?.name ?? key).join(", ") || loc`None`,
          warning: cakewalk.needsReview ? loc`The saved selection is invalid; the GC must review it.` : "",
          action: cakewalk.recorded ? loc`Review mission skills` : loc`Choose mission skills`,
          canChoose: this.isEditable && ((!cakewalk.recorded && !cakewalk.needsReview) || game.user.isGM)
        }
      : null;
    // The status getter is not cached: it reads a setting, scans the combats and maps every limited-use ability.
    // Read it once per render.
    const uses = (actor.limitedUseStatus ?? []).map(useCounterContext);
    const useById = new Map(uses.map(s => [s.id, s]));
    const participatingCombat = actor.participatingCombat;
    // A new or unfinished character opens ready for building: Career Level 0, or setup reminders still open before
    // its first session (a GC session start records sessionDiceReset; a claimed creation entry is the older record).
    // An agent in a started fight is being played, whatever reminders are open.
    const fighting = !!participatingCombat?.started;
    const setupGuide = buildSetupGuide(sys.todo);
    // A sample agent is ready-made, and one the GC has put in the tracker is about to be played: both open in Play
    // with their reminders on the "Setup: N left" badge.
    let listed = !!participatingCombat;
    if (!listed) {
      for (const combat of globalThis.game?.combats ?? []) {
        if (combat.combatants?.some(c => c.actor?.uuid === actor.uuid)) {
          listed = true;
          break;
        }
      }
    }
    const played =
      !!actor.flags?.spycraft2?.sessionDiceReset ||
      !!actor.flags?.spycraft2?.startingDiceCreation?.claimed ||
      !!actor.flags?.spycraft2?.sampleAgent ||
      listed ||
      fighting;
    const isPrewarm = options?._sc2Prewarm === true;
    // A sheet left in its setup view when the fight began turns to Play once for that fight: the turn controls are
    // what its player needs now. Remember the interrupted Edit section/field so returning to Edit offers Resume.
    if (!isPrewarm) this._applyCombatTransition(participatingCombat);
    // A combatant in a started fight opens on its turn controls even at Career Level 0; Edit stays a press away.
    const effectiveEditMode = isPrewarm
      ? false
      : (this._editMode ??= this.isEditable && !fighting && (sys.level === 0 || (!played && setupGuide.count > 0)));
    const showStartingPlans = effectiveEditMode && this.isEditable && (sys.level ?? 0) <= 1;
    let startingPlans = [];
    if (showStartingPlans) {
      SpycraftAgentSheet._startingPlansPromise ??= loadStartingPlans()
        .then(plans => {
          if (!plans.length) SpycraftAgentSheet._startingPlansPromise = null;
          return plans;
        })
        .catch(() => {
          SpycraftAgentSheet._startingPlansPromise = null;
          return [];
        });
      startingPlans = await SpycraftAgentSheet._startingPlansPromise;
    }
    const cfg = CONFIG.SPYCRAFT;
    const rollData = actor.getRollData();
    const hasPlayerOwner = [...(globalThis.game?.users ?? [])].some(
      u => u && !u.isGM && u.id !== globalThis.game?.user?.id && (actor.ownership?.[u.id] ?? 0) >= 3
    );
    Object.assign(context, {
      actor,
      // Prefix for element ids, so two open sheets never share one.
      appId: this.id,
      system: sys,
      observerReadOnly: !this.isEditable && !globalThis.game?.user?.isGM,
      observerReadOnlyLabel:
        !actor.pack && hasPlayerOwner
          ? loc`Viewing ${actor.name} (read-only — owned by another player)`
          : loc`Viewing ${actor.name} (read-only)`,
      editModeCue: loc`Play: roll & track · Edit: change build & overrides, saved automatically`,
      interruptedEdit: effectiveEditMode && this.isEditable ? (this._interruptedEdit ?? null) : null,
      pendingOverrideCount: this.isEditable ? pendingOverrides(actor).length : 0,
      pendingOverridesLabel: loc`Unconfirmed rule overrides · Review`,
      showStartingPlans: showStartingPlans && startingPlans.length > 0,
      startingPlansOpen: (sys.level ?? 0) === 0,
      startingPlans,
      startingPlansHeading: loc`Start from a template (${startingPlans.length} plans)`,
      startingPlansHint: loc`Fills class, origin, attributes, level-1 skills, training, and starting feats while keeping your identity, portrait, XP, and kit.`,
      restoreLabel: loc`Restore`,
      shakenInitiativeReviews: actor.shakenInitiativeReviews,
      usagePeriodReview: game.spycraft2?.getUsagePeriodReview?.() ?? {},
      source: actor.system._source,
      config: cfg,
      editable: this.isEditable,
      tabs: this._prepareTabs("primary"),
      warnings: sys.warnings ?? [],
      setupGuide,
      // Hide Play reminder chips during a started fight for players; Edit mode and the GC keep seeing them.
      hidePlayReminderChips: fighting && !globalThis.game?.user?.isGM,
      setupChecklistLabel:
        setupGuide.count === 1
          ? loc`Setup checklist · 1 reminder`
          : loc`Setup checklist · ${setupGuide.count} reminders`,
      gameTermsLabel: loc`Game terms`,
      reviewCharismaPicksLabel: loc`Choose Charisma pick losses`,
      pendingPossessions: pendingPossessions(actor).length,
      // A finished agent with no token on the scene in view: the sheet says how it gets onto the map.
      offMap:
        !!globalThis.canvas?.scene && ![...(globalThis.canvas.scene.tokens ?? [])].some(t => t.actorId === actor.id),
      possessionApprovalWaiting: gearApprovalWaiting(actor),
      possessionApprovalLabel: gearApprovalWaiting(actor)
        ? loc`Approval requested`
        : game.user.isGM
          ? loc`Review Possession approvals`
          : canApprove(actor)
            ? loc`Confirm GC approval`
            : loc`Request Possession approval`,
      possessionApprovalStatus: gearApprovalWaiting(actor)
        ? loc`Waiting for the GC's approval.`
        : loc`These Possessions need GC approval before play.`,
      lifestyleAppearanceHint: loc`Lifestyle's appearance modifier is already included in Cultures, Impress, Networking and Profession. A negative value is a penalty.`,
      track: buildCreationTrack(sys.todo, {
        firstClassMissing: !(Number(sys.level) >= 1),
        warnings: (sys.warnings ?? []).length,
        gcPending: actor.items.filter(item => item.system?.possessionSource && !item.system.possessionApproved).length,
        empty: {
          subplot: !(sys.subplots ?? []).some(row => String(row?.name ?? "").trim()),
          describe:
            !String(sys.biography ?? "")
              .replace(/<[^>]*>/g, "")
              .trim() &&
            !Object.entries(sys.details ?? {}).some(
              ([key, value]) => key !== "level" && typeof value === "string" && value.trim()
            )
        }
      }),
      pinnedTools: actor.getFlag("spycraft2", "pinnedTools") ?? [],
      pinMode: this.isEditable && this._pinMode,
      actionCosts: Object.fromEntries(
        Object.entries({ ...ACTION_COSTS, readyAction: "full", delayAction: "free" }).map(([action, cost]) => [
          action,
          game.i18n.localize(`SPYCRAFT.ActionTime.${cost}`)
        ])
      ),
      open: this._open,
      editMode: this.isEditable && effectiveEditMode,
      activeConditions: activeConditionLabels(sys),
      conditionStamps: conditionStamps(sys),
      flatFootedDefense: flatFootedDefense(sys),
      damageReduction: damageReductionSummary(sys),
      defenseBoost: defenseBoostState(
        sys,
        actor.participatingCombat,
        actor.participatingCombat?.combatants?.some(member => member.actor?.uuid === actor.uuid) ?? false
      ),
      nonLethalMeters: settledCue(actor, nonLethalMeters(sys)),
      showAllTools: game.user.isGM && this._showAllTools
    });
    const deferCombatTools =
      !context.editMode &&
      !this._open?.combatTools &&
      !this._toolSearch &&
      !this._pinMode &&
      !context.showAllTools &&
      !(context.pinnedTools?.length > 0);
    context.deferCombatTools = deferCombatTools;
    context.deferPlayReference = !context.editMode && !this._open?.["play-reference"];
    const hasFortuneTeammates = () =>
      (sys.fortuneTeammateIds?.length ?? 0) > 0 ||
      [...(game.actors ?? [])].some(other => other.id !== this.actor.id && pointmanLevel(other) >= 10);
    context.combatTools = deferCombatTools
      ? context.deferPlayReference
        ? {}
        : { fortuneTeammates: hasFortuneTeammates() }
      : combatToolVisibility(sys, COMBAT_STANCES, {
          showAll: game.user.isGM && this._showAllTools,
          earned: {
            counterTrip: counterTripCandidates(this.actor).length > 0,
            tripFinalAttack: tripFinalAttackCandidates(this.actor).length > 0,
            // Picking teammates matters only when another agent in the world has Improved Fortune, or some are picked.
            fortuneTeammates: hasFortuneTeammates()
          }
        });

    // Hover breakdowns, abilities, saves, and origin tooltips depend only on derived actor data + editMode + lang.
    const parts = Array.isArray(options?.parts) ? new Set(options.parts) : null;
    const lazyEmpty = options?._sc2LazyEmpty ?? null;
    const wantPart = id => (!parts || parts.has(id)) && !lazyEmpty?.has(id);
    const needAbilitySetup =
      Boolean(context.editMode) || !context.deferPlayReference || wantPart("abilities") || wantPart("dossier");
    const needOriginFields =
      Boolean(context.editMode) ||
      !context.deferPlayReference ||
      wantPart("rail") ||
      wantPart("abilities") ||
      wantPart("dossier");

    const src = sys.bonusSources ?? {};
    const tip = (parts, ...targets) => {
      const rows = parts.filter(([, v]) => v);
      for (const t of targets) for (const s of src[t] ?? []) rows.push([s.source, s.value]);
      return rows;
    };
    const miscLabel = game.i18n.localize("SPYCRAFT.Misc");
    const derived = buildAgentDerivedSheetCache(actor, {
      editMode: Boolean(context.editMode),
      flatFooted: context.flatFootedDefense
    });
    context.tips = derived.tips;
    context.abilities = derived.abilities;
    context.saves = derived.saves;

    context.increaseLevels = needAbilitySetup
      ? (sys.abilityIncreaseLevels ?? cfg.abilityIncreaseLevels).map(l => ({
          level: l,
          key: `l${l}`,
          value: sys.abilityIncreases[`l${l}`],
          reached: sys.level >= l
        }))
      : [];
    context.abilityOptions =
      needAbilitySetup || needOriginFields
        ? Object.fromEntries(Object.entries(cfg.abilities).map(([k, v]) => [k, game.i18n.localize(v)]))
        : {};

    // Items by type
    const items = actor.items.contents.filter(i => !isResourceLock(i)).sort((a, b) => (a.sort || 0) - (b.sort || 0));
    const byType = t => items.filter(i => i.type === t);
    const originItems = byType("origin");
    context.talent = originItems.find(i => i.system.originType === "talent");
    context.specialty = originItems.find(i => i.system.originType === "specialty");
    if (needOriginFields) {
      context.originSelections = originItems.map(item => {
        const rule = cfg.tables.originChoices?.[originRuleName(item)] ?? {};
        const choices = item.system.originChoices ?? {};
        const fields = [];
        const focusRule = cfg.tables.originFocuses?.[originRuleName(item)];
        if (focusRule?.choiceSkill) {
          const skill = focusRule.choiceSkill;
          fields.push({
            key: "grantedFocus",
            label: loc`Granted ${cfg.skills[skill].name} focus`,
            value: choices.grantedFocus,
            text: skill === "profession",
            options:
              skill === "profession"
                ? null
                : Object.fromEntries((focusRule.domain ?? cfg.focuses[skill]).map(focus => [focus, focus]))
          });
        }
        if (rule.attributes) {
          fields.push({ key: "up", label: loc`+2 attribute`, value: choices.up, options: context.abilityOptions });
          fields.push({ key: "down", label: loc`−2 attribute`, value: choices.down, options: context.abilityOptions });
        }
        const skillOptions = Object.fromEntries(Object.values(cfg.skills).map(s => [s.key, s.name]));
        for (const [kind, number, label] of [
          [
            "classSkill",
            rule.classSkills === "scaling" ? 1 + Math.floor(sys.level / 4) : (rule.classSkills ?? 0),
            loc`Class skill`
          ],
          ["maxRank", rule.maxRankSkills === "scaling" ? 1 + Math.floor(sys.level / 4) : 0, loc`Maximum-rank skill`]
        ])
          for (let index = 0; index < number; index++)
            fields.push({
              key: `${kind}${index}`,
              label: `${label} ${index + 1}`,
              value: choices[`${kind}${index}`],
              options: skillOptions
            });
        if (rule.threatSkill)
          fields.push({
            key: "threatSkill",
            label: loc`Threat-range skill`,
            value: choices.threatSkill,
            options: skillOptions
          });
        if (rule.npcQualities) {
          const options = Object.fromEntries(
            Object.entries(cfg.tables.testSubjectQualities).map(([key, quality]) => [key, quality.label])
          );
          for (let index = 0; index < rule.npcQualities; index++) {
            fields.push({
              key: `npcQuality${index}`,
              label: loc`NPC quality ${index + 1} (GC approval)`,
              value: choices[`npcQuality${index}`],
              options
            });
            if (choices[`npcQuality${index}`] === "damageResistance")
              fields.push({
                key: `npcDetails${index}`,
                label: loc`Quality ${index + 1} resisted damage type`,
                value: resistanceType(choices[`npcDetails${index}`]),
                options: RESISTANCE_TYPES
              });
            else if (choices[`npcQuality${index}`] === "camouflaged")
              fields.push({
                key: `npcDetails${index}`,
                label: loc`Quality ${index + 1} camouflage terrain`,
                value: camouflageTerrain(choices[`npcDetails${index}`]),
                options: CAMOUFLAGE_TERRAINS
              });
            else if (["augmented", "naturalAttack"].includes(choices[`npcQuality${index}`])) {
              // The built-in item is one the agent carries: a weapon for a natural attack, any weapon or gear if augmented.
              const kinds =
                choices[`npcQuality${index}`] === "naturalAttack" ? ["weapon"] : ["weapon", "armor", "gear"];
              fields.push({
                key: `npcDetails${index}`,
                label: loc`Quality ${index + 1} built-in item`,
                value: choices[`npcDetails${index}`],
                options: Object.fromEntries(items.filter(i => kinds.includes(i.type)).map(i => [i.name, i.name]))
              });
            } else
              fields.push({
                key: `npcDetails${index}`,
                label: loc`Quality ${index + 1} details / chosen item`,
                value: choices[`npcDetails${index}`],
                text: true
              });
          }
        }
        return { id: item.id, name: item.name, fields, item };
      });
    } else {
      context.originSelections = originItems.map(item => ({ id: item.id, name: item.name, fields: [], item }));
    }
    // Origin text is the item's own rich text: its secrets are for the item's owners and its links resolve from it.
    // In Play mode with the reference fold closed, origin HTML descriptions are not shown until opened.
    if (wantPart("rail") || wantPart("dossier") || wantPart("play") || wantPart("abilities")) {
      const needOriginHtml = wantPart("dossier") || (wantPart("play") && !context.deferPlayReference);
      await Promise.all(
        context.originSelections.map(async origin => {
          const desc = origin.item.system.description;
          const descPromise = needOriginHtml ? enrich(desc, origin.item) : Promise.resolve("");
          const tipNeedsEnrich = needsAsyncTipSummary(desc);
          const sameNoSecrets = needOriginHtml && (!origin.item.isOwner || !/secret|@embed/i.test(String(desc ?? "")));
          const [enrichedDesc, summary] = tipNeedsEnrich
            ? sameNoSecrets
              ? [await descPromise, null]
              : await Promise.all([descPromise, enrich(desc, origin.item, { secrets: false })])
            : [await descPromise, desc];
          origin.description = enrichedDesc;
          // What the pick does and how its owner set it up, for the rail chip and for viewers who cannot edit it.
          origin.picks = origin.fields.length ? chosenPicks(origin.fields) : [];
          // The tooltip shows to anyone, so it leaves out the secret blocks an owner sees in the description.
          origin.tip = ruleTip({
            pages: itemPages(origin.item),
            kind: game.i18n.localize(`SPYCRAFT.Origin.${origin.item.system.originType}`),
            summary: tipNeedsEnrich ? (sameNoSecrets ? enrichedDesc : summary) : summary,
            picks: origin.picks
          });
          delete origin.item;
        })
      );
    } else {
      for (const origin of context.originSelections) delete origin.item;
    }
    const originTip = item => context.originSelections.find(origin => origin.id === item?.id)?.tip ?? null;
    context.talentTip = originTip(context.talent);
    context.specialtyTip = originTip(context.specialty);

    // Classes & progression — only needed when Abilities tab is rendered.
    const classItems = byType("class");
    context.finalAttackRound = useById.get("finalAttackRound");
    context.dartingFinalAttack = useById.get("dartingFinalAttack");
    if (wantPart("abilities")) {
      context.hasExpertClasses = classItems.some(
        item => item.system.expert && sys.classLevels?.[item.system.identifier || item.name]
      );
      const classById = Object.fromEntries(classItems.map(c => [c.system.identifier || c.name, c]));
      context.canRecordVitality = this.actor.isOwner === true;
      context.progression = sys.progression.map((p, i) => {
        const ci = classById[p.classId];
        const fixed = i > 0 ? campaignVitalityDie(ci?.system.vitalityDie, sys.campaignEffects) : null;
        const counts = sys.progression.slice(0, i + 1).filter(x => x.classId === p.classId).length;
        return {
          index: i,
          level: i + 1,
          classId: p.classId,
          className: ci?.name ?? p.classId,
          classLevel: counts,
          vitalityDie: ci?.system.vitalityDie,
          vitality: fixed ?? p.vitality,
          needsVitalityReview: !!p.vitalityHistoryId && !p.vitality,
          fixedVitality: fixed !== null,
          fixedVitalityLabel: fixed !== null ? loc`Fragile: fixed class gain.` : "",
          first: i === 0,
          isLast: i === sys.progression.length - 1,
          skillPoints: sys.skillPoints?.[i]
        };
      });
      context.classes = classItems.map(ci => {
        const ident = ci.system.identifier || ci.name;
        const lvl = sys.classLevels?.[ident] ?? 0;
        const lists = Object.fromEntries((ci.system.choiceLists ?? []).map(L => [L.key, L]));
        return {
          specialistFields: (sys.weaponSpecialist?.fields ?? []).filter(field => field.itemId === ci.id),
          specialistModes: { ability: loc`Another ability`, proficiency: loc`Another possessed proficiency` },
          specialistProficiencies: Object.fromEntries(
            Object.entries(cfg.proficiencies)
              .filter(([key]) => sys.proficiencyTotals?.[key]?.proficient)
              .map(([key, value]) => [key, value.label])
          ),
          inheritedChoices: (sys.inheritedClassChoices ?? [])
            .filter(entry => entry.ownerId === ci.id)
            .map(entry => ({
              ...entry,
              options: Object.fromEntries((entry.menu?.options ?? []).map(option => [option.index, option.name])),
              skillOptions: Object.fromEntries(
                (entry.skillOptions ?? []).map(key => [key, cfg.skills[key]?.name ?? key])
              )
            })),
          skillChoiceFields: classSkillSelections(ci, lvl).map((field, index, fields) => {
            const value = ci.system.skillChoices?.[field.key] ?? "";
            const ownClass = key => ci.system.classSkills?.includes(key) || sys.universalClassSkills?.includes(key);
            // A skill another pick of the same ability already holds is not offered again.
            const taken = new Set(
              fields
                .filter(other => other !== field && other.name === field.name)
                .map(other => ci.system.skillChoices?.[other.key])
                .filter(Boolean)
            );
            const fits = key =>
              !taken.has(key) &&
              // Talent-granted class skills are already owned; the historical rules check still validates each level.
              (field.versatility ? !ownClass(key) : field.anySkill || ownClass(key) || sys.skills?.[key]?.classSkill);
            // A pick that no longer fits stays shown, marked, so the player sees what to change.
            const invalid = !!value && !fits(value);
            return {
              ...field,
              value,
              invalid,
              ...(invalid
                ? {
                    error: taken.has(value)
                      ? loc`${cfg.skills[value]?.name ?? value} is already chosen for ${field.name}: choose another.`
                      : field.versatility
                        ? loc`${cfg.skills[value]?.name ?? value} is already a class skill: Versatility takes a cross-class skill.`
                        : loc`${cfg.skills[value]?.name ?? value} is not one of this class's skills.`
                  }
                : {}),
              options: Object.fromEntries(
                Object.values(cfg.skills)
                  .filter(skill => skill.key === value || fits(skill.key))
                  .map(skill => [skill.key, skill.name])
              )
            };
          }),
          phdOptions: Object.fromEntries((ci.system.classSkills ?? []).map(key => [key, cfg.skills[key]?.name ?? key])),
          phdFields:
            ident === "scientist"
              ? [
                  [2, "phdSkill"],
                  [11, "phdSkill1"],
                  [19, "phdSkill2"]
                ]
                  .filter(([level]) => lvl >= level)
                  .map(([level, key]) => ({ level, key, value: ci.system[key] }))
              : [],
          item: ci,
          levels: lvl,
          qualificationNote: sys.expertClassStatus?.[ident]
            ? !sys.expertClassStatus[ident].active
              ? loc`Expert-class abilities are inactive. Review current requirements and original entry history.`
              : sys.expertClassStatus[ident].entryNeedsReview
                ? loc`Original expert-class entry needs GC review.`
                : ""
            : "",
          isVirtuoso: ident === "virtuoso",
          skillOptions: Object.fromEntries(Object.values(cfg.skills).map(s => [s.key, s.name])),
          abilities: (ci.system.abilities ?? [])
            .filter(a => a.level <= lvl)
            .map(a => {
              const text = renderTemplate(a.description, { ...rollData, classes: { ...rollData.classes } });
              return {
                ...a,
                text,
                tip: ruleTip({ kind: a.name, summary: text, pages: classAbilityPages(ident, a.name) })
              };
            }),
          choices: orderedClassChoices(ci)
            .map(({ slot, index: idx }) => ({
              idx,
              level: slot.level,
              list: lists[slot.list]?.name ?? slot.list,
              active:
                slot.level <= lvl &&
                !(
                  ident === "soldier" &&
                  slot.list === "weaponSpecialist" &&
                  slot.level > 6 &&
                  ci.system.weaponSpecialist?.[slot.level]?.mode === "proficiency"
                ),
              value: ci.system.choices?.[idx] ?? "",
              options: Object.fromEntries((lists[slot.list]?.options ?? []).map(o => [o.index, o.name])),
              description:
                lists[slot.list]?.options?.find(o => o.index === Number(ci.system.choices?.[idx]))?.description ?? ""
            }))
            .filter(c => c.active)
        };
      });
    } else {
      context.hasExpertClasses = false;
      context.canRecordVitality = false;
      context.progression = [];
      context.classes = [];
    }
    context.xpNext = sys.xpNext;
    // Enough experience for the next Career Level: the rail offers to add it when the timing allows, and says why
    // when it does not. A level-0 agent is still being made: its first class level comes from the Classes step.
    Object.assign(context, advancementCues(actor, { editable: this.isEditable, fighting }));

    // Skills — build full 32-skill table only for Skills tab; Play tab only needs trained + pinned skills.
    const lvl = Math.clamp(this._skillLevel ?? sys.level, 1, Math.max(1, sys.level));
    context.skillLevel = sys.level ? lvl : null;
    if (wantPart("skills")) {
      const entry = sys.progression[lvl - 1];
      context.skillLevelInfo = sys.skillPoints?.[lvl - 1];
      const skillLevelClass = actor.items.find(
        item => item.type === "class" && (item.system.identifier || item.name) === context.skillLevelInfo?.classId
      );
      context.skillPointsTip = skillPointsTip(
        context.skillLevelInfo,
        Number(skillLevelClass?.system?.skillPoints) || 0
      );
      context.maxRanksTip = maxRanksTip(context.skillLevelInfo);
      context.canReviewSkillPurchasePolicy = game.user.isGM && sys.level > 0 && !sys.companionOf?.ownerUuid;
      context.skillPurchasePolicyLabel = loc`Review skill-cost history`;
      const costPolicy = context.skillLevelInfo?.skillPolicy;
      context.skillPurchasePolicyNeedsReview = costPolicy?.needsReview === true;
      context.skillPurchasePolicyHint = costPolicy?.needsReview
        ? loc`Review this level's purchase-time campaign rules before relying on its skill ranks.`
        : costPolicy?.allSkillsClass
          ? loc`Jack-of-All-Trades applied when these points were spent; historical class-skill costs are retained.`
          : costPolicy?.recorded && sys.campaignEffects?.allSkillsClass === 1
            ? loc`This level retains its normal class-skill costs despite the current Jack-of-All-Trades quality.`
            : "";
      context.skillLevels = sys.progression.map((p, i) => ({
        level: i + 1,
        active: i + 1 === lvl,
        label: loc`Spend skill points at Career Level ${i + 1}`
      }));
      context.skills = Object.values(sys.skillTotals ?? {}).map(s => ({
        ...s,
        // The accessible name carries the number the button shows.
        rollLabel: loc`Roll ${s.name} ${s.totals.map(t => `${t.total >= 0 ? "+" : ""}${t.total}`).join(" / ")}`.trim(),
        capLabel: s.cap === null ? loc`No cap` : s.cap,
        points: entry?.skills?.[s.key] ?? 0,
        historicalRanks: context.skillLevelInfo?.skills?.[s.key]?.ranks ?? s.ranks,
        purchaseMaxRanks: context.skillLevelInfo?.skills?.[s.key]?.maxRanks ?? s.maxRanks,
        classAtLevel: !!sys.skillPoints?.[lvl - 1]?.classSkills?.includes(s.key),
        abilityLabel: s.abilities.map(a => a.toUpperCase()).join("/"),
        totalsLabel: s.totals.map(t => `${t.total >= 0 ? "+" : ""}${t.total}`).join(" / "),
        bonusTip: tip([[miscLabel, s.misc]], `skills.${s.key}.misc`),
        threatTip: tip([], `skills.${s.key}.threat`),
        threatLabel: formatRange("threat", s.threat),
        capTip: tip([], `skills.${s.key}.cap`),
        totals: s.totals.map(t => ({
          ...t,
          rollLabel: loc`Roll ${s.name} (${t.ability.toUpperCase()})`,
          tip: skillTip(sys, s.key, [t.ability])
        })),
        // The Play tab's button shows every total at once.
        playTip: skillTip(
          sys,
          s.key,
          s.totals.map(t => t.ability)
        )
      }));
    } else {
      context.skills = [];
      context.skillLevels = [];
    }

    // Feats — full feat list, trees, prerequisites, tooltips and core abilities are only needed on Abilities tab.
    const featItems = byType("feat");
    if (wantPart("abilities")) {
      context.feats = featItems
        .map(f => {
          const status = sys.featStatus?.[f.id] ?? { ok: true, unmet: [] };
          const treeLabel = cfg.featTrees[f.system.tree] ?? f.system.tree;
          return {
            item: f,
            treeLabel,
            tipKind: treeLabel ? loc`${treeLabel} feat` : game.i18n.localize("TYPES.Item.feat"),
            status,
            actions: featActions(f, { qualified: status.ok, isGM: game.user.isGM }),
            prereqText: describePrereq(f.system.prerequisites)
          };
        })
        .sort((a, b) => compareText(a.treeLabel, b.treeLabel) || compareText(a.item.name, b.item.name));
      context.featPlayActions = context.feats.flatMap(row =>
        row.actions.map(entry => ({ ...entry, feat: row.item.name }))
      );
      // Hover help shows to anyone who can open the sheet, so it is rendered with every secret block left out.
      const asyncFeats = [];
      for (const feat of context.feats) {
        const desc = feat.item.system.description;
        if (needsAsyncTipSummary(desc)) {
          asyncFeats.push(
            enrich(desc, feat.item, { secrets: false }).then(summary => {
              feat.tip = ruleTip({ pages: itemPages(feat.item), kind: feat.tipKind, summary });
            })
          );
        } else {
          feat.tip = ruleTip({ pages: itemPages(feat.item), kind: feat.tipKind, summary: desc });
        }
      }
      if (asyncFeats.length) await Promise.all(asyncFeats);
      context.featAnySlotLabel = loc`${sys.feats.any.spent} filled of ${sys.feats.any.slots}, ${sys.feats.any.remaining} open`;
      context.featTrees = Object.entries(sys.feats?.trees ?? {})
        .filter(([, v]) => v.slots || v.spent || v.owned)
        .map(([k, v]) => {
          const filled = v.slots ? Math.min(v.spent, v.slots) : v.spent;
          const inAny = v.slots ? Math.max(0, v.spent - v.slots) : 0;
          return {
            key: k,
            label: cfg.featTrees[k],
            ...v,
            filled,
            slotLabel: v.slots
              ? loc`${filled} filled of ${v.slots}, ${Math.max(0, v.slots - v.spent - (v.lent ?? 0))} open`
              : loc`${v.owned} owned`,
            lentLabel: v.lent ? loc`${v.lent} lent to another tree` : "",
            inAny: inAny ? loc`+${inAny} in Any` : "",
            inAnyTip: inAny
              ? loc`${inAny} more ${cfg.featTrees[k]} ${countNoun(inAny, loc`feat`, loc`feats`)} ${inAny === 1 ? loc`fills an Any slot` : loc`fill Any slots`}, counted on the Any chip.`
              : ""
          };
        });
      context.campaignFeatReplacements = (sys.feats?.campaignReplacements ?? []).map(
        r => loc`Campaign feat replacement: ${cfg.featTrees[r.source]} → ${cfg.featTrees[r.target]}; ${r.count} used.`
      );
      context.coreAbilities = (sys.coreAbilities ?? []).map(row => ({
        ...row,
        tip: ruleTip({
          kind: row.name,
          summary: row.description,
          pages: classAbilityPages(classItems.find(item => item.name === row.className)?.system.identifier, row.name)
        })
      }));
    } else {
      context.feats = [];
      context.featTrees = [];
      context.campaignFeatReplacements = [];
      context.coreAbilities = [];
      context.featPlayActions = wantPart("play")
        ? [...featItems]
            .sort(compareByLabelThenName(f => cfg.featTrees[f.system.tree] ?? f.system.tree ?? ""))
            .flatMap(f => {
              const status = sys.featStatus?.[f.id] ?? { ok: true, unmet: [] };
              return featActions(f, { qualified: status.ok, isGM: game.user.isGM }).map(entry => ({
                ...entry,
                feat: f.name
              }));
            })
        : [];
    }
    // Skip heavy combat-toolbox / reference-only context builders when both folds are closed and no other tab needs them.
    const needPlayExtras =
      !deferCombatTools ||
      !context.deferPlayReference ||
      wantPart("abilities") ||
      wantPart("dossier") ||
      wantPart("gear");
    context.criticalInjuries = needPlayExtras ? criticalInjuryRows(this.actor) : [];
    context.criticalInjuryReviews = needPlayExtras
      ? criticalInjuryReviews(this.actor).filter(review => !context.criticalInjuries.some(row => row.id === review.id))
      : [];
    context.startedCharacterCombat = participatingCombat?.started === true;
    // Picks Charisma still owes: the fold where they are chosen opens by itself.
    context.chaPickOwed =
      (sys.chaPicksOwed ?? Math.max(0, -(sys.abilities?.cha?.mod ?? 0))) !==
      Object.values(sys.gearPickLosses ?? {}).reduce((n, v) => n + (Number(v) || 0), 0);
    for (const key of [
      "mobileOffense",
      "contempt",
      "contemptRound",
      "combatInstincts",
      "cleaveBasics",
      "snapShot",
      "opportunist",
      "fortunate",
      "blackCat",
      "fireTeamSupremacy",
      "twoWeaponFinalAttack"
    ])
      context[key] = useById.get(key);
    context.berserker = useById.get("berserkerRage") ?? (sys.berserkerRageState?.record ? { ongoingOnly: true } : null);
    context.gunslinger = useById.get("gunslingersEye");
    context.companions = this.actor.type === "agent" ? companionsContext(this.actor) : null;
    context.lieutenantProvisioning =
      sys.companionOf?.feat === "Personal Lieutenant" ? { ownerUuid: sys.companionOf.ownerUuid } : null;
    context.flawlessIdentity = this.actor.system.activeFeatNames?.includes("Flawless Identity") === true;
    context.jinxUse = useById.get("jinx");
    context.markUse = useById.get("mark");
    context.silverVictories = needPlayExtras ? silverVictoryRows(this.actor) : [];
    context.attributeDamageRows = needPlayExtras
      ? Object.entries(sys.attributeDamageState?.byAbility ?? {})
          .filter(([_k, v]) => v.total > 0)
          .map(([key, v]) => ({ key, label: game.i18n.localize(cfg.abilities[key]), ...v }))
      : [];
    context.attributeDamageHistory = !!sys.attributeDamageState?.events?.length;
    context.attributeMissionRecovered = needPlayExtras
      ? (sys.attributeDamage?.recoveries ?? []).some(
          r => r.kind === "missionEnd" && r.missionId === (this.actor.usagePeriods?.mission ?? "initial")
        )
      : false;
    context.markObservations = needPlayExtras ? markRows(this.actor.flags.spycraft2?.markObservations, cfg) : [];
    context.featFreeActions = uses.filter(spec => ["featFreeAction", "featFreeActionRound"].includes(spec.workflow));
    context.limitedUses = uses
      .filter(spec => !spec.hidden || spec.counterReview)
      .map(spec => ({ ...spec, control: classAbilityControl(spec.workflow) }));
    context.abilityCounterRows = needPlayExtras ? abilityCounterRows(actor) : [];
    context.combatReviewNeeded = !!(
      context.usagePeriodReview.needsReview ||
      actor.flags.spycraft2?.missionXPReview?.needsReview ||
      actor.flags.spycraft2?.actionDieAwardReview?.needsReview ||
      sys.actionDiceSettlementReview?.needsReview ||
      Object.values(actor.flags.spycraft2?.triggeredAttacks ?? {}).some(r => r?.state === "reserved")
    );
    const brightStatus = needPlayExtras
      ? brightIdeaPoolStatus(sys, this.actor.usagePeriods)
      : { needsReview: false, legacyUsed: 0 };
    context.brightIdeaLegacy = brightStatus.needsReview;
    context.brightIdeaLegacyMalformed = brightStatus.legacyUsed === null;
    context.isGM = game.user.isGM;
    context.canApprove = canApprove(actor);
    context.approvalHistory = needPlayExtras ? approvalHistory(actor) : [];
    context.canViewExceptionLog = Boolean(game.user?.isGM || actor.isOwner);
    context.exceptionLogCount = needPlayExtras && context.canViewExceptionLog ? actorExceptionLog(actor).length : 0;
    context.exceptionLogHeading = loc`Rule-override history`;
    context.exceptionLogOpenLabel = loc`View rule-override log`;
    context.downtime = needPlayExtras ? downtimeSummary(actor) : null;
    context.favoredGearSessionControl =
      game.user.isGM && this.actor.items.some(i => i.system?.possessionSource === "favoredGear");
    context.favoredGearSessionLabel = loc`Settle favored items for session`;
    context.canSettleFavoredGear = !Object.values(this.actor.flags?.spycraft2?.favoredGearSessions ?? {}).some(
      r =>
        r?.session === String(this.actor.usagePeriods?.session ?? "initial") &&
        r.state === "complete" &&
        r.actorUuid === this.actor.uuid
    );
    context.favoredGearReviewLabel = loc`Review favored item history`;
    const favoredReceipt = Object.values(this.actor.flags?.spycraft2?.favoredGearSessions ?? {}).find(
      r => r?.session === String(this.actor.usagePeriods?.session ?? "initial") && r.actorUuid === this.actor.uuid
    );
    const favoredPriorLevel =
      favoredReceipt?.lastSelectionLevel ??
      favoredReceipt?.sessionStartLevel ??
      favoredReceipt?.level ??
      this.actor.flags?.spycraft2?.sessionDiceReset?.level;
    context.canRecordFavoredLevelChoices =
      context.favoredGearSessionControl && Number.isSafeInteger(favoredPriorLevel) && favoredPriorLevel < sys.level;
    context.favoredGearLevelLabel = loc`Record new-level favored items`;
    if (context.canRecordFavoredLevelChoices && !favoredReceipt) context.canSettleFavoredGear = false;
    context.hazards = needPlayExtras ? hazardsView(this.actor) : null;
    context.drained = needPlayExtras ? drainedView(this.actor) : null;
    context.fallTiming = needPlayExtras ? fallTimingView(this.actor) : null;
    context.canReviewFallTiming = game.user.isGM && this.actor.isOwner;
    context.professor = sys.coreClassIds?.includes("scientist");
    context.trailblazer = sys.coreClassIds?.includes("scout");

    // Training & Dossier — only build when Dossier tab is rendered.
    if (wantPart("dossier")) {
      context.skillForteSkillLabel = loc`Skill for this forte`;
      context.skillForteFocusLabel = loc`Owned focus for this forte`;
      context.skillForteLabel = loc`Forte specialization`;
      context.contactGradeLabel = loc`Contact grade`;
      context.contactPickLabel = loc`Contact choices: ${sys.contactPicks.used} spent of ${sys.contactPicks.available}, ${sys.contactPicks.remaining} left`;
      context.contactCostHint = loc`Each contact spends choices equal to its grade (1–4).`;
      context.wealthAllocationLabel = loc`Allocated ${sys.wealth.allocated} / ${sys.wealth.total}`;
      context.proficiencies = Object.entries(cfg.proficiencies).map(([k, p]) => ({
        key: k,
        label: p.label,
        ...(sys.proficiencyTotals ?? sys.proficiencies)[k],
        hint: sys.proficiencyPicks?.hints?.[k],
        unpaidLabel: loc`not paid`,
        unpaidTip: loc`Ticked, but no pick is left to pay for it: it gives nothing until one is earned, or untick another.`
      }));
      context.focusGroups = focusGroupRows(sys, cfg);
      context.professionText = sys.focuses.profession.join("\n");
      const startingInt = sys.skillPoints?.[0]?.intelligenceModifier;
      context.startingIntPlaceholder = Number.isFinite(startingInt) ? String(startingInt) : "";
      context.correctionsSet =
        (sys.relinquishedInterests ?? 0) > 0 ||
        !!sys.crossroadsTitle ||
        Number.isFinite(sys.startingIntelligenceModifier);
      context.forteSkills = {
        cultures: loc`Cultures`,
        drive: loc`Drive`,
        profession: loc`Profession`,
        science: loc`Science`
      };
      context.crossroadsTitles = Object.fromEntries(
        Object.entries(cfg.tables.crossroads).map(([key, value]) => [key, value.label])
      );
      if (sys.crossroadsTitle && !Object.hasOwn(context.crossroadsTitles, sys.crossroadsTitle))
        context.crossroadsTitles = {
          ...context.crossroadsTitles,
          [sys.crossroadsTitle]: loc`${sys.crossroadsTitle} — review saved title`
        };
      context.subplotKindLabel = loc`Subplot type`;
      context.crossroadsXPReviewLabel = loc`Review mission title XP`;
      context.canManageSceneDisposition = game.user.isGM && usesSceneDisposition(this.actor.type, sys);
      context.sceneDispositionLabel = loc`Scene disposition effects`;
      context.crossroadsSessionReviewLabel = loc`Review session title dice`;
      context.completeCrossroadsLabel = loc`Complete Crossroads and award title`;
      context.canCompleteCrossroads = sys.subplots.some(
        row => !row.complete && Object.hasOwn(cfg.tables.crossroads, row.kind)
      );
      context.subplotNameLabel = loc`Subplot name`;
      context.subplotNotesLabel = loc`Subplot notes`;
      context.subplotCompleteLabel = loc`Completed Subplot`;
      context.routineSubplotHint =
        sys.campaignEffects?.forbidCrossroads === true
          ? loc`Routine: choose standard Subplots. Completed Crossroads history and existing titles remain logged.`
          : "";
      context.subplotRows = sys.subplots.map(row => ({
        ...row,
        kindLabel: Object.hasOwn(cfg.tables.crossroads, row.kind)
          ? loc`Crossroads: ${cfg.tables.crossroads[row.kind].label}`
          : row.kind === "standard"
            ? loc`Standard Subplot`
            : loc`Review Subplot type`,
        kinds: [
          { value: "", label: loc`Choose Subplot type` },
          { value: "standard", label: loc`Standard Subplot` },
          ...(row.kind && row.kind !== "standard" && !Object.hasOwn(cfg.tables.crossroads, row.kind)
            ? [{ value: row.kind, label: loc`${row.kind} — review saved type` }]
            : []),
          ...Object.entries(cfg.tables.crossroads).map(([value, title]) => ({
            value,
            label: loc`Crossroads: ${title.label}`
          }))
        ].map(option => ({
          ...option,
          selected: option.value === (row.kind ?? ""),
          disabled:
            sys.campaignEffects?.forbidCrossroads === true &&
            !row.complete &&
            option.value !== "" &&
            option.value !== "standard" &&
            option.value !== row.kind
        }))
      }));
      context.fortesText = sys.focuses.fortes.join("\n");
      context.hasContactFeatUpgrades =
        !!sys.contactFeatBindings?.length || sys.contacts.some(c => c.networkingFeat || c.networkingMilestone);
      context.contactFeatOptions = Object.fromEntries([
        ["", loc`No contact feat`],
        ...(sys.contactFeatBindings ?? []).map(b => [b.name, b.name]),
        ...sys.contacts
          .filter(c => c.networkingFeat && !sys.contactFeatBindings?.some(b => b.name === c.networkingFeat))
          .map(c => [c.networkingFeat, c.networkingFeat + " — source unavailable"])
      ]);
      const contactMilestones = new Set(
        Array.from(
          { length: Math.floor((sys.skillTotals?.networking?.purchasedRanks ?? 0) / 4) },
          (_, i) => (i + 1) * 4
        )
      );
      for (const c of sys.contacts) if (c.networkingMilestone) contactMilestones.add(c.networkingMilestone);
      context.contactMilestones = Object.fromEntries([
        ["0", loc`No Networking feat upgrade`],
        ...[...contactMilestones].sort((a, b) => a - b).map(n => [n, "Networking " + n + " purchased ranks"])
      ]);
      context.contactGrades = Object.fromEntries(cfg.tables.contacts.map(c => [c.rank, `${c.rank} — ${c.grade}`]));
      context.contactPeople = contactPeopleRows(sys);
      context.featTrades = featTradeContext(sys);
    } else {
      context.proficiencies = [];
      context.focusGroups = [];
      context.subplotRows = [];
      context.contactPeople = [];
    }

    // Gear — weapons are needed for Play and Gear tabs.
    const wantGearPart = wantPart("gear");
    const ammoCatalog = wantGearPart ? (CONFIG.SPYCRAFT.tables?.ammunitionCatalog ?? []) : null;
    context.weapons =
      wantPart("play") || wantGearPart
        ? sortedWeapons(items).map(w => ({
            item: w,
            kind: weaponKind(w.system).label,
            canResistDisarm:
              !sys.disarmWeapons?.blockedReason &&
              sys.disarmWeapons?.weapons?.some(source => source.id === w.id) === true,
            ammoConfiguration: wantGearPart ? ammunitionConfiguration(w.system) : null,
            canPlanAmmunition: wantGearPart ? compatibleAmmunition(w.system, ammoCatalog).length > 0 : false,
            attack: actor.weaponAttack(w),
            shots: weaponShots(w),
            caliber: cfg.calibers[w.system.caliber]
          }))
        : [];
    let aimTargetUuid;
    const aimFlag = context.weapons.length ? actor.getFlag?.("spycraft2", "aim") : null;
    for (const row of context.weapons) {
      row.errorState = weaponErrorState(row.item.system);
      row.untrained = row.attack?.trained === false;
      row.trainingRequiredLabel = row.untrained && row.attack?.trainedOnly?.trainedOnly ? loc`Training required` : "";
      row.attackUnavailable = row.errorState?.reason || (row.trainingRequiredLabel ? trainedOnlyAttackReason() : "");
      const aimCost = row.attack?.trained === false ? "full" : "half";
      row.brace = braceControl(actor, row.item);
      if (row.item.system.equipped === true && row.item.system.carried !== false && cqbRangedWeapon(row.item.system)) {
        if (aimTargetUuid === undefined) aimTargetUuid = aimTarget(actor)?.actor.uuid ?? "";
        row.aim = {
          id: row.item.id,
          label: aimCost === "full" ? loc`Aim (full action, untrained)` : loc`Aim (half action)`,
          ariaLabel:
            aimCost === "full"
              ? loc`Aim with ${row.item.name} (full action, untrained)`
              : loc`Aim with ${row.item.name} (half action)`,
          taken: aimMarked(aimFlag, participatingCombat, aimTargetUuid),
          unavailable: row.attackUnavailable || aimUnavailable(actor, participatingCombat, aimCost)
        };
      } else {
        row.aim = null;
      }
      // Said before the click: the attack goes ahead, with a notice, from a weapon not in hand.
      row.notEquipped = row.item.system?.equipped === false;
      row.attackTip = weaponAttackTip(row.attack);
      row.facts = weaponFacts(row.attack);
      row.threatLabel = formatRange("threat", row.attack?.threat);
      row.errorLabel = formatRange("error", row.attack?.error);
    }
    // The Your turn strip attacks with the weapon in hand: the first one equipped that the character is trained
    // with, else the first equipped, or the only weapon carried.
    const equipped = context.weapons.filter(row => row.item.system?.equipped === true),
      usable = equipped.filter(row => !row.attackUnavailable);
    const inHand =
      usable.find(row => row.attack?.trained !== false) ??
      usable[0] ??
      equipped[0] ??
      (context.weapons.length === 1 ? context.weapons[0] : null);
    // Aim, for a ranged weapon in hand: a half action, or a full one untrained (p.352).
    context.turnAim = inHand?.aim ? { ...inHand.aim, label: inHand.aim.ariaLabel } : null;
    context.turnAttack = inHand
      ? {
          id: inHand.item.id,
          label: loc`Attack: ${inHand.item.name}`,
          ariaLabel: loc`Roll attack with ${inHand.item.name} ${signedNumber(inHand.attack?.total)}`,
          tip: inHand.attackTip,
          unavailable: inHand.attackUnavailable,
          trainingRequiredLabel: inHand.trainingRequiredLabel
        }
      : null;
    // Play: the skills the character is trained in, one click from a roll.
    context.miscLabels = context.editMode ? miscModifierLabels(cfg) : {};
    // An untrained skill the player pinned from the Skills tab joins them.
    const pinned = new Set(actor.getFlag?.("spycraft2", "playSkills") ?? []);
    if (wantPart("skills")) {
      for (const skill of context.skills) skill.pinned = pinned.has(skill.key);
    }
    if (wantPart("play")) {
      const basePlaySkills = wantPart("skills")
        ? context.skills.filter(skill => skill.ranks > 0 || skill.pinned)
        : Object.values(sys.skillTotals ?? {})
            .filter(s => s.ranks > 0 || pinned.has(s.key))
            .map(s => ({
              ...s,
              pinned: pinned.has(s.key),
              rollLabel:
                loc`Roll ${s.name} ${s.totals.map(t => `${t.total >= 0 ? "+" : ""}${t.total}`).join(" / ")}`.trim(),
              totalsLabel: s.totals.map(t => `${t.total >= 0 ? "+" : ""}${t.total}`).join(" / "),
              playTip: skillTip(
                sys,
                s.key,
                s.totals.map(t => t.ability)
              )
            }));
      const swappedQuick = readSetting("skipRollDialogs", false) === true;
      const optionalSkillRules = game.settings?.get?.("spycraft2", "linguistics") ? ["linguistics"] : [];
      const signedNum = n => (n >= 0 ? `+${n}` : `−${Math.abs(n)}`);
      context.playSkills = basePlaySkills.map(skill => {
        const liveChecks = rollPipeline.skillChecks(
          { actor, checkKind: "skill", skillKey: skill.key, options: {}, optionalRules: optionalSkillRules },
          cfg.skills[skill.key]?.checks ?? []
        );
        const usual = usualCheckForSkill(sys, skill.key, liveChecks);
        const scienceNoFocus = skill.key === "science" && ownedFocusNames(sys, "science").length === 0;
        const hasMenu = liveChecks.length > 1 || scienceNoFocus;
        let chipTotal = skill.totalsLabel;
        let usualSummary = "";
        if (scienceNoFocus) {
          chipTotal = "";
          usualSummary = loc`choose discipline`;
        } else if (usual) {
          const dual = dualAttributeContext(skill.key, usual.id);
          if (dual) {
            const pair = dual.choices.map(c => signedNum(skillTotalForAbility(sys, skill.key, c.ability)?.total ?? 0));
            chipTotal = pair.join("/");
            usualSummary = loc`${usual.name} (${dual.choices.map(c => c.ability.toUpperCase()).join("/")})`;
          } else {
            const attr = usual.attributes?.[0] ?? skill.ability;
            const row = skillTotalForAbility(sys, skill.key, attr);
            chipTotal = Number.isFinite(row?.total) ? signedNum(row.total) : skill.totalsLabel;
            usualSummary = loc`${usual.name} ${chipTotal} (${attr.toUpperCase()})`;
          }
        }
        const asksGear = usual && Boolean(gearMark(usual));
        const quickHint = scienceNoFocus
          ? loc`Click to choose a Science discipline`
          : swappedQuick
            ? loc`Click: roll ${usualSummary} now with standard options. Shift-click: open options`
            : loc`Shift-click: roll ${usualSummary} now with standard options`;
        const rollLabel = scienceNoFocus
          ? loc`${skill.name}, choose discipline`
          : usual
            ? loc`${skill.name} ${chipTotal}, usual check ${usual.name}`.trim()
            : skill.rollLabel;
        const tipBase = skill.playTip;
        const extraTip = [asksGear ? loc`Asks about gear` : "", quickHint].filter(Boolean).join(" · ");
        const playTip =
          tipBase && typeof tipBase === "object"
            ? { ...tipBase, note: [tipBase.note, extraTip].filter(Boolean).join(" · ") }
            : tipBase;
        return {
          ...skill,
          hasMenu,
          totalsLabel: chipTotal,
          rollLabel,
          menuLabel: loc`${skill.name} checks`,
          menuTip: loc`Choose a ${skill.name} check or improvise`,
          playTip,
          // A widened error range is said on the button, before the roll.
          errorLabel: skill.errorFloor > 1 ? loc`error ${formatRange("error", skill.errorFloor)}` : ""
        };
      });
    } else {
      context.playSkills = [];
    }
    context.activeEffects = activeEffectLines(sys);
    context.ownTurn =
      participatingCombat?.started === true && participatingCombat.combatant?.actor?.uuid === actor.uuid;
    context.turnUnable = actorUnableToAct(actor);
    // The strip's heading says whose turn it is: "Your turn" only on this agent's own.
    const acting = participatingCombat?.started ? participatingCombat.combatant : null;
    const ownRow = participatingCombat?.started
      ? participatingCombat.combatants?.find?.(c => c.actor?.uuid === actor.uuid)
      : null;
    const readyNow = triggeredReadied(ownRow, participatingCombat);
    // A combatant the GC keeps hidden from this user is not named: the strip then reads as it does between turns.
    const actingName = shownCombatantName(acting);
    context.turnHeading = context.turnUnable
      ? loc`Unable to act`
      : readyNow
        ? loc`Readied half action`
        : context.ownTurn && halfActionsLeft(participatingCombat.combatant) <= 0
          ? loc`Turn used up`
          : context.ownTurn
            ? loc`Your turn`
            : actingName
              ? loc`Now acting: ${actingName}`
              : loc`Actions`;
    // A readied action is said on the strip: waiting for its trigger, due now, or used.
    const fired = ownRow?.flags?.spycraft2?.readiedTriggered,
      firedNow = !!fired && fired.round === participatingCombat?.round && fired.turn === participatingCombat?.turn;
    context.canEndTurn = context.ownTurn || readyNow;
    // A first press with half actions unspent arms the button for 12 seconds: it then says what a second press gives up.
    const armedLeft =
      context.ownTurn && !readyNow && endTurnArmed(participatingCombat, participatingCombat.combatant)
        ? halfActionsLeft(participatingCombat.combatant)
        : 0;
    context.endTurnArmed = armedLeft > 0;
    context.endTurnLabel = readyNow ? loc`Finish readied action` : armedLeft ? giveUpLabel(armedLeft) : loc`End turn`;
    context.endTurnArmedLine = armedLeft ? giveUpNotice(armedLeft) : "";
    // Total Defense taken this turn can be taken back until the turn ends.
    const totalRecord = sys.totalDefense;
    context.totalDefenseUndo =
      context.ownTurn &&
      !!totalRecord &&
      totalRecord.combatId === participatingCombat.id &&
      totalRecord.combatantId === participatingCombat.combatant?.id &&
      totalRecord.startRound === participatingCombat.round;
    context.halfActionsPerTurn = loc`${this._roundActionLimit()} half actions per turn`;
    context.conflictStrips = conflictStrips(actor);
    context.hasSceneToken = !!this._sceneToken();
    context.readyActionLabel = loc`Ready…`;
    context.delayActionLabel = loc`Delay…`;
    context.readyActionUnavailable = !context.ownTurn
      ? loc`Ready an action on your own turn; the GC triggers it later.`
      : halfActionsLeft(ownRow) < 2
        ? loc`Ready takes a full action.`
        : ownRow?.flags?.spycraft2?.readied
          ? loc`A readied action is already waiting.`
          : "";
    context.delayActionUnavailable = readyNow
      ? loc`Finish the triggered readied action first.`
      : !ownRow
        ? loc`Join a running combat first.`
        : delayUnavailable(ownRow);
    context.readiedLine = ownRow?.flags?.spycraft2?.readied
      ? loc`Readied action: waiting for the GC to trigger it.`
      : firedNow && !context.ownTurn
        ? fired.used
          ? loc`Readied action: used.`
          : fired.lapsed
            ? loc`Readied action: lost when the turn moved on.`
            : loc`Readied action triggered: act now.`
        : // A lapse stays on the strip for the rest of its round, whoever's turn it now is.
          fired?.lapsed && !fired.used && fired.round === participatingCombat?.round && !context.ownTurn
          ? loc`Readied action: lost when the turn moved on.`
          : "";
    context.playLabels = playLabels();
    // End turn names its key, so a player learns it where they use it.
    const endKey = shortcutLabel("endMyTurn");
    context.endTurnKey = endKey;
    context.endTurnTip = readyNow
      ? loc`Finishes the readied half action; the interrupted turn resumes.`
      : endKey
        ? loc`Ends this turn; the next combatant acts (${endKey})`
        : loc`Ends this turn; the next combatant acts`;
    // One pip per action die the agent could hold; filled pips are dice in hand.
    const diceHeld = Math.max(0, Number(sys.actionDice?.value) || 0);
    const diceShown = Math.min(12, Math.max(diceHeld, Number(sys.actionDice?.max) || 0));
    context.actionDicePips = Array.from({ length: diceShown }, (_, index) => index < diceHeld);
    const halfSpent = this._roundActionsSpent();
    const roundCombatant = this._roundCombatant(),
      pipMarks = roundCombatant
        ? pipSources(
            actionBudget(roundCombatant.flags?.spycraft2?.actions, { round: roundCombatant.parent.round }),
            halfSpent
          )
        : [];
    const pipCount = this._roundActionLimit();
    context.roundActionsLeft = Math.max(0, pipCount - halfSpent);
    // Before End turn becomes the strip's main step, its tooltip says what would go unused.
    const { actionsOpen, endTurnPrimary } = endTurnState({
      canEndTurn: context.canEndTurn,
      ownTurn: context.ownTurn,
      readyNow,
      turnUnable: context.turnUnable,
      actionsLeft: context.roundActionsLeft
    });
    context.endTurnPrimary = endTurnPrimary;
    // One main button on the tab: End turn once the turn is used up, else the ready weapon's attack (UX1-10).
    markSecondaryAttacks(context.weapons, { endTurnPrimary });
    if (actionsOpen) {
      const unused =
        context.roundActionsLeft === 1
          ? loc`1 half action is still unused.`
          : loc`${context.roundActionsLeft} half actions are still unused.`;
      const tip = String(context.endTurnTip ?? "").replace(/\.$/, "");
      context.endTurnTip = tip ? `${tip}. ${unused}` : unused;
    }
    context.outsideFightLine = outsideFightLine(actor);
    // An attack still waiting for this character's Defense stays in view here until it is answered (council NP2-06).
    context.waitingDefenses = waitingDefenseChecks(actor).map(({ messageId, attacker }) => ({
      messageId,
      line: loc`${attacker} is attacking you.`
    }));
    // The rail's action-dice cues: what a die rolled by itself costs, and the roll that can still take one (§6.2).
    context.railDice = railDiceCues(actor);
    // Damage rolled against this character and not yet applied stays in view the same way, so a player who dropped
    // out before applying it finds it again on the sheet.
    context.waitingDamage = waitingDamageHandoffs(actor);
    // So does a check the GC asked this agent for, until it is rolled (docs/design/player-experience.md §6.3).
    const askedChecks = waitingCheckRequests(actor);
    // A request stops being a standing step after an hour. Nothing else redraws an idle sheet then, so the line
    // would stay past its time: one timer, set again by each draw, takes it off.
    clearTimeout(this._requestLineTimer);
    const lineEnds = requestLineExpiry(askedChecks);
    this._requestLineTimer =
      lineEnds === null ? null : setTimeout(() => this.rendered && this.render(), lineEnds + 1000);
    context.waitingCheckRequests = askedChecks.map(({ messageId, skillName, label }) => ({
      messageId,
      label,
      line: loc`The GC asks for a ${skillName} check.`,
      tip: shortcutLabel("cardPrimary") ? loc`Or press ${shortcutLabel("cardPrimary")}.` : ""
    }));
    // A step waiting on the Play tab shows on its tab label while another tab is open.
    context.playWaiting =
      context.waitingDefenses.length + context.waitingDamage.length + context.waitingCheckRequests.length;
    // Play context queue is populated after mission readiness so shared mission briefings are included.
    context.playMoreActionsLabel = loc`More actions`;
    context.playSkillActionLabel = loc`Skill…`;
    // The point-buy scale, for the Cost header's tooltip: costs do not rise evenly, so the whole scale is shown.
    context.abilityCostScale = needAbilitySetup
      ? (cfg.tables?.abilityScores ?? [])
          .filter(row => Number.isFinite(row.cost) && row.score >= 8)
          .map(row => `${row.score}: ${row.cost}`)
          .join(", ")
      : "";
    // How to move is said where the turn is played, not only in a tooltip: drag the token.
    const standPlan = standUpPlan(actor);
    context.canStandUp = standPlan.canStandUp;
    context.standUpFree = standPlan.canStandUp && standPlan.actionCost === "free";
    context.moveLine =
      actionsOpen &&
      Number(sys.speed) > 0 &&
      // Prone or sprawled: no Standard Move until the agent stands, so the line is not offered then.
      sys.postureMovement?.standardMove !== false
        ? loc`To move, drag your token: up to ${Number(sys.speed)} ft. for each half action.`
        : "";
    context.roundActions = Array.from({ length: pipCount }, (_, index) => ({
      index,
      spent: index < halfSpent,
      // Each pip is named by its place and state, so a screen reader tells them apart.
      label:
        index < halfSpent
          ? loc`Half action ${index + 1} of ${pipCount}: spent`
          : loc`Half action ${index + 1} of ${pipCount}: free`,
      // On hover, a spent pip says what marked it; a free one says what a click does.
      tip:
        index < halfSpent
          ? pipMarks[index]
            ? loc`Spent: marked by ${pipMarks[index]}. Click to give back this half action.`
            : loc`Spent. Click to give back one half action.`
          : loc`Free. Click to mark one half action spent for something this sheet did not count.`
    }));
    context.dying = woundState(Number(sys.wounds?.value), sys.deathThreshold) === "dying";
    if (wantPart("gear")) {
      context.armor = byType("armor")
        .sort(compareByName)
        .map(a => ({ item: a, caliber: cfg.calibers[a.system.caliber] }));
      context.safeHouseSource = safeHouseSource(sys);
      context.safeHouseMissionUse = useById.get("safeHouseMission") ?? null;
      context.safeHouseSceneUse = useById.get("safeHouseScene") ?? null;
      context.safeHouseSpent = !!(
        context.safeHouseMissionUse?.counterReview ||
        context.safeHouseSceneUse?.counterReview ||
        context.safeHouseMissionUse?.remaining === 0 ||
        context.safeHouseSceneUse?.remaining === 0
      );
      context.safeHouseSpentTooltip =
        context.safeHouseMissionUse?.counterReview || context.safeHouseSceneUse?.counterReview
          ? loc`Saved use history needs GC review.`
          : context.safeHouseMissionUse?.remaining === 0
            ? context.safeHouseMissionUse.spentTooltip
            : context.safeHouseSceneUse?.remaining === 0
              ? context.safeHouseSceneUse.spentTooltip
              : "";
      context.safeHouses = safeHouseRows(sys, cfg);
      context.careerAgentReward = {
        active: sys.activeFeatNames?.includes("Career Agent"),
        record: sys.careerAgentRewards?.[careerAgentMissionKey(sys)],
        review: getCareerAgentReview(this.actor)
      };
      context.wellFundedActive = sys.activeFeatNames?.includes("Well-Funded");
      context.wellFundedUse = useById.get("wellFunded") ?? null;
      context.wellFundedCash = wellFundedCashHistory(sys);
      context.toolShedSource = toolShedSource(sys);
      context.toolShedUse = useById.get("toolShed") ?? null;
      context.personalStashUse = useById.get("personalStash") ?? null;
      context.gear = byType("gear")
        .sort(compareByName)
        .map(g => ({
          item: g,
          caliber: cfg.calibers[g.system.caliber],
          toolShed: toolShedKitState(sys, g)
        }));
      context.vehicles = byType("vehicle")
        .sort(compareByLabelThenName(v => vehicleClass(v.system.vehicleClass)?.label ?? ""))
        .map(v => ({
          item: v,
          caliber: cfg.calibers[v.system.caliber],
          classLabel: vehicleClass(v.system.vehicleClass)?.label ?? ""
        }));
      context.gearPicks = Object.entries(sys.gearPicks ?? {}).map(([k, v]) => ({
        key: k,
        label: cfg.gearPicks[k],
        canLose: (v.classGranted ?? 0) > 0 || (sys.gearPickLosses?.[k] ?? 0) > 0,
        tip: gearPickTip(sys, k, cfg.gearPicks[k], v),
        ...v
      }));
      context.pickOptions = Object.fromEntries([["", "—"], ...Object.entries(cfg.gearPicks).map(([k]) => [k, k])]);
    } else {
      context.armor = [];
      context.safeHouses = [];
      context.gear = [];
      context.vehicles = [];
      context.gearPicks = [];
    }
    // Mission readiness (player-experience.md 5): the Gear tab's header and row states, and Play's mission strip.
    if (wantPart("gear")) Object.assign(context, await gearReadinessContext(this, context));
    else if (wantPart("play")) context.missionGear = missionContext(game.user);
    // W4.2b: Consolidate active context banners so at most ONE primary context line occupies the Play budget above
    // Weapons, collapsing additional waiting/context items into "N waiting" (most urgent first).
    const contextQueue = [
      ...context.waitingDefenses.map(item => ({
        kind: "defense",
        line: item.line,
        action: "checkWaitingDefense",
        messageId: item.messageId,
        label: game.i18n.localize("SPYCRAFT.Play.CheckDefense")
      })),
      ...context.waitingDamage.map(item => ({
        kind: "damage",
        line: item.line,
        action: "applyWaitingDamage",
        messageId: item.messageId,
        label: item.label
      })),
      ...context.waitingCheckRequests.map(item => ({
        kind: "check",
        line: item.line,
        action: "answerCheckRequest",
        messageId: item.messageId,
        label: item.label,
        tip: item.tip
      })),
      ...(context.conflictStrips ?? []).map(strip => ({
        kind: "conflict",
        ...strip
      })),
      ...(context.readiedLine ? [{ kind: "readied", line: context.readiedLine }] : []),
      ...(context.missionGear?.briefing
        ? [
            {
              kind: "mission",
              name: context.missionGear.name,
              caliberLabel: context.missionGear.caliberLabel,
              briefingTip: context.missionGear.briefingTip,
              briefingLabel: context.missionGear.briefingLabel
            }
          ]
        : [])
    ];
    context.playContextPrimary = contextQueue[0] ?? null;
    context.playContextExtras = contextQueue.slice(1);
    context.playContextSafetyWarnings = context.playContextExtras
      .filter(item => item.kind === "conflict" && item.safety)
      .map(item => ({ heading: item.heading, safety: item.safety }));
    context.playContextExtrasLabel =
      context.playContextExtras.length === 1
        ? loc`1 more waiting`
        : context.playContextExtras.length
          ? loc`${context.playContextExtras.length} waiting`
          : "";
    const itemRowsToEnrich = wantPart("gear")
      ? [...context.weapons, ...context.armor, ...context.gear, ...context.vehicles]
      : wantPart("play")
        ? context.weapons
        : [];
    if (itemRowsToEnrich.length) {
      const asyncRows = [];
      for (const row of itemRowsToEnrich) {
        const desc = row.item.system.description;
        if (needsAsyncTipSummary(desc)) {
          asyncRows.push(
            enrich(desc, row.item, { secrets: false }).then(summary => {
              row.tip = ruleTip({ kind: row.item.name, summary, pages: itemPages(row.item) });
            })
          );
        } else {
          row.tip = ruleTip({ kind: row.item.name, summary: desc, pages: itemPages(row.item) });
        }
      }
      if (asyncRows.length) await Promise.all(asyncRows);
    }

    context.enrichedBiography = wantPart("dossier") ? await enrich(sys.biography, actor, { rollData }) : "";
    return context;
  }

  /** The last gear action this sheet can take back (player-experience.md 5.2): kept here, gone when it closes. */
  _gearUndo = null;
  _stopGearWatch = null;

  /**
   * Run a packing action and keep its Undo. An action that changed nothing (null) leaves the earlier Undo alone;
   * one that changed the gear and cannot be undone (`GEAR_DONE`) takes the earlier Undo away with it.
   */
  async _gearAction(work) {
    const undo = await work();
    if (undo && typeof undo === "object") {
      this._gearUndo = undo === GEAR_DONE ? null : undo;
      await this.render({ parts: ["gear"] });
      this._focusGearBar();
    }
    return undo;
  }

  /** After an Undo or a pack the row that had the focus may be gone: the keyboard goes to the Gear action bar. */
  _focusGearBar() {
    setTimeout(() => {
      const root = this.element;
      if (!root?.isConnected) return;
      const place = root.querySelector(
        ".tab.gear .sc2-gear-undo button, .tab.gear .gear-loadout-bar button, .tab.gear .gear-loadout summary"
      );
      place?.focus?.({ preventScroll: true });
    }, 50);
    return null;
  }

  /**
   * While the sheet is open: the mission line and Briefing link follow what the GC shows and hides, and the Undo
   * is dropped when someone else changes this character's items, the Caliber changes or another mission starts.
   */
  _watchGear() {
    if (this._stopGearWatch || !globalThis.Hooks?.on) return;
    const redraw = () => this.rendered && this.render({ parts: ["play", "gear"] });
    const dropUndo = () => {
      if (!this._gearUndo) return;
      this._gearUndo = null;
      if (this.rendered) this.render({ parts: ["gear"] });
    };
    const stopMission = watchMissionContext(reason => {
      if (reason !== "briefing") this._gearUndo = null;
      redraw();
    });
    const mine = (options, userId) => userId === game.user.id && options?.[GEAR_ACTION] === true;
    // A resource lock is an Item on the character too, but it is bookkeeping and not a change to the gear.
    const here = item => item?.parent?.uuid === this.actor.uuid && !isResourceLock(item);
    const ids = [
      [
        "createItem",
        Hooks.on("createItem", (item, options, userId) => here(item) && !mine(options, userId) && dropUndo())
      ],
      [
        "deleteItem",
        Hooks.on("deleteItem", (item, options, userId) => here(item) && !mine(options, userId) && dropUndo())
      ],
      [
        "updateItem",
        // The viewer's own pins, equipping and ammunition keep the Undo; a change to what an item is, costs or is
        // approved as does not, and nor does anyone else's change.
        Hooks.on(
          "updateItem",
          (item, changed, options, userId) =>
            here(item) &&
            (userId !== game.user.id ||
              "name" in (changed ?? {}) ||
              ["pick", "pickCount", "caliber", "streetValue", "possessionSource", "possessionApproved"].some(
                key => key in (changed?.system ?? {})
              )) &&
            dropUndo()
        )
      ]
    ];
    this._stopGearWatch = () => {
      stopMission();
      for (const [name, id] of ids) Hooks.off(name, id);
    };
  }

  /** Remember which header panels the player has opened or closed. */
  _onRender(context, options) {
    super._onRender(context, options);
    // Keep primary tab section `.active` classes synchronized when a combat transition or lazy eviction shifts tabs.
    const activePrimary = this.tabGroups?.primary || "play";
    for (const section of this.element?.querySelectorAll?.('section.tab[data-group="primary"]') ?? []) {
      section.classList?.toggle?.("active", section.dataset?.tab === activePrimary);
    }
    // A sheet reopened after a collapsed restore draws at a usable height.
    repairCollapsedSheet(this, "agent");
    installEscapeClose(this);
    this._watchGear();
    if (this._setupWasReady === false && context.track?.ready)
      announce(loc`${characterName(this.actor)}: Ready to play.`);
    this._setupWasReady = context.track?.ready;
    if (this.isEditable && this.element && !this.element.dataset.sc2ResumeClearBound) {
      this.element.dataset.sc2ResumeClearBound = "true";
      this.element.addEventListener("input", () => {
        if (!this._editMode || !this._interruptedEdit) return;
        this._interruptedEdit = null;
        this.element?.querySelector?.(".sc2-resume-edit")?.remove?.();
      });
    }
    enhanceAgentSheet(this.element, context, this);
    markPlayTabWaiting(this.element, context.playWaiting);
    // A pin pressed on Skills keeps the keyboard on that pin and the list where it was scrolled to.
    if (this._pinFocus) {
      const { skill, scrollTop } = this._pinFocus;
      this._pinFocus = null;
      const wrap = this.element.querySelector(".skills-table-wrap");
      if (wrap && Number.isFinite(scrollTop)) wrap.scrollTop = scrollTop;
      this.element
        .querySelector(`[data-action="pinPlaySkill"][data-skill="${globalThis.CSS?.escape?.(skill) ?? skill}"]`)
        ?.focus({ preventScroll: true });
    }
    enableHotbarDrag(this.element, this.actor);
    bindWeaponHover(this.element, this.actor);
    this.#bindSkillContextMenus();
    reanchorSkillPopover(this);
    this.#keepSetupPress();
    installAimRefresh();
    markTurnCosts(this.element, this.actor);
    nameRemoveButtons(this.element);
    // The guide is reading for a quiet moment: it closes the Play tab, after the tools, not ahead of Your turn.
    const playTab = this.element.querySelector('section.tab[data-tab="play"]');
    if (playTab) {
      for (const lazyDetail of playTab.querySelectorAll("details[data-sc2-lazy-detail]")) {
        if (lazyDetail.dataset.sc2LazyBound) continue;
        lazyDetail.dataset.sc2LazyBound = "true";
        const key = lazyDetail.dataset.sc2LazyDetail;
        lazyDetail.addEventListener("toggle", () => {
          if (!lazyDetail.open) return;
          this._open ??= {};
          this._open[key] = true;
          this.render({ parts: ["play"] });
        });
      }
      if (context.deferCombatTools) {
        const toolSearch = playTab.querySelector(".combat-tool-search");
        if (toolSearch && !toolSearch.dataset.sc2LazySearch) {
          toolSearch.dataset.sc2LazySearch = "true";
          const expandTools = () => {
            this._toolSearch = toolSearch.value;
            this._open ??= {};
            if (this._open.combatTools) return;
            this._open.combatTools = true;
            this._focusToolSearch = true;
            this.render({ parts: ["play"] });
          };
          toolSearch.addEventListener("input", () => {
            this._toolSearch = toolSearch.value;
            expandTools();
          });
          toolSearch.addEventListener("focus", expandTools, { once: true });
        }
      } else if (this._focusToolSearch) {
        this._focusToolSearch = false;
        const toolSearch = playTab.querySelector(".combat-tool-search");
        if (toolSearch) {
          const val = String(this._toolSearch ?? "");
          if (toolSearch.value !== val) toolSearch.value = val;
          toolSearch.focus({ preventScroll: true });
          toolSearch.setSelectionRange?.(val.length, val.length);
          if (val) toolSearch.dispatchEvent(new Event("input", { bubbles: true }));
        }
      }
    }
    installResolutionGuide(playTab, "play", { append: true });
    playTab?.querySelector(":scope > .sc2-resolution-guide")?.classList.add("play-only");
    // A keyboard user lands in the sheet, on the next setup step while the agent is being built.
    if (options.isFirstRender) {
      const start =
        this.element.querySelector('.sheet-rail [data-action="setupTask"].sc2-primary-action') ??
        this.element.querySelector('[data-action="setupTask"].sc2-primary-action');
      const doc = this.element.ownerDocument;
      if (start && (!doc.activeElement || doc.activeElement === doc.body)) start.focus({ preventScroll: true });
    }
    // A new contact or subplot row takes the focus on its first field.
    if (this._focusNewRow) {
      const key = this._focusNewRow;
      const suffix = this._focusNewRowField;
      this._focusNewRow = null;
      this._focusNewRowField = null;
      const fields = this.element.querySelectorAll(
        suffix
          ? `[name^="${key}."][name$=".${suffix}"]`
          : `[name^="${key}."][name$=".name"], [name^="${key}."][name$=".skill"]`
      );
      const fresh = fields[fields.length - 1];
      fresh?.focus();
      // A redraw from the name saved just before can land after this one and put the focus back on that row, where
      // the next name typed would replace the one just entered: the new row keeps it.
      const doc = this.element.ownerDocument,
        sameList = suffix
          ? `[name^="${key}."][name$=".${suffix}"]`
          : `[name^="${key}."][name$=".name"], [name^="${key}."][name$=".skill"]`;
      laterUnlessMoved(doc, () => {
        const now = this.element?.querySelectorAll(sameList);
        const target = now?.[now.length - 1],
          active = doc.activeElement;
        if (target && target !== active && (!active || active === doc.body || active.matches?.(sameList)))
          target.focus();
      }, [150]);
    }
  }

  /**
   * A press on a setup step straight after typing: leaving the field saves, the redraw replaces the button under the
   * pointer, and the browser drops the click. When the button is gone by the time the pointer lifts, its new copy
   * is pressed instead.
   */
  #keepSetupPress() {
    if (this._setupPressWatched || !this.element) return;
    this._setupPressWatched = true;
    const doc = this.element.ownerDocument;
    this.element.addEventListener(
      "pointerdown",
      event => {
        // The Add contact and Add subplot buttons lose their press the same way, right after a name is typed.
        const button = event.target?.closest?.('[data-action="setupTask"], [data-action="addRow"]');
        const typing = doc.activeElement?.matches?.("input, textarea, select");
        if (!button || !typing || event.button !== 0) return;
        // The save may have finished the step pressed: the Next setup step button then names the new next step, and
        // that is the one pressed. Another step is matched by its tab and order, not by the field it pointed at.
        const primary = button.classList.contains("sc2-primary-action"),
          action = button.dataset.action;
        const same =
          action === "addRow"
            ? `[data-list="${CSS.escape(button.dataset.list ?? "")}"]`
            : primary
              ? ".sc2-primary-action"
              : ["tab", "order", "field"]
                  .filter(key => button.dataset[key] !== undefined)
                  .map(key => `[data-${key}="${CSS.escape(button.dataset[key])}"]`)
                  .join("");
        // Only the same pointer, let go over the button that replaced it, presses it: releasing elsewhere cancels, as
        // it would on the original button, and so does a cancelled pointer.
        const pointerId = event.pointerId,
          pressedBox = button.getBoundingClientRect?.();
        const inside = (box, at) =>
          !!box &&
          at.clientX >= box.left &&
          at.clientX <= box.right &&
          at.clientY >= box.top &&
          at.clientY <= box.bottom;
        const disarm = () => {
          doc.removeEventListener("pointerup", release, true);
          doc.removeEventListener("pointercancel", cancel, true);
        };
        const cancel = cancelled => {
          if (cancelled.pointerId === pointerId) disarm();
        };
        const release = up => {
          if (up.pointerId !== pointerId) return;
          disarm();
          if (button.isConnected) return;
          const replacement = this.element?.querySelector(`[data-action="${action}"]${same}`);
          // The redraw can shift the button a little: where it was pressed counts as well as where it is now.
          if (replacement && (inside(replacement.getBoundingClientRect?.(), up) || inside(pressedBox, up)))
            setTimeout(() => replacement.isConnected && replacement.click(), 0);
        };
        doc.addEventListener("pointerup", release, true);
        doc.addEventListener("pointercancel", cancel, true);
      },
      true
    );
  }

  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);
    if (context.tabs?.[partId]) context.tab = context.tabs[partId];
    return context;
  }

  /* -------------------------------------------- */
  /*  Form handling                                */
  /* -------------------------------------------- */

  _onChangeForm(formConfig, event) {
    const control = event.target,
      sys = this.actor.system;
    const match = /^system\.proficiencies\.(\w+)\.(proficient|forte)$/.exec(control?.name ?? "");
    if (
      match &&
      control.checked &&
      !sys.proficiencies?.[match[1]]?.[match[2]] &&
      Number.isFinite(sys.proficiencyPicks?.available)
    ) {
      const selections = Object.fromEntries(
        Object.entries(sys.proficiencies ?? {}).map(([key, value]) => [key, { ...value }])
      );
      for (const field of control.form?.elements ?? []) {
        const picked = /^system\.proficiencies\.(\w+)\.(proficient|forte)$/.exec(field.name ?? "");
        if (picked) (selections[picked[1]] ??= {})[picked[2]] = field.checked === true;
      }
      const cfg = CONFIG.SPYCRAFT;
      const draft = proficiencyTotals(
        { proficiencies: selections },
        cfg,
        key => {
          const [kind, name] = key.split(".");
          return sys.proficiencyTotals?.[name]?.[kind === "prof" ? "granted" : "forteGranted"] ? 1 : 0;
        },
        sys.proficiencyPicks.available
      );
      if (draft.picks.used > draft.picks.available) {
        control.checked = false;
        const label = cfg.proficiencies[match[1]]?.label ?? match[1];
        refuseStep(loc`${label}: no weapon picks remain for this choice. Uncheck a selection before choosing another.`);
      }
    }
    return super._onChangeForm(formConfig, event);
  }

  /** Merge array/embedded edits (progression, contacts, subplots, class choices) before update. */
  _prepareSubmitData(event, form, formData, updateData) {
    const flat = formData.object;
    const sys = this.actor.system;
    const progression = sys.progression.map(p => ({ ...p, skills: { ...p.skills } }));
    const rows = {
      contacts: sys.contacts.map(r => ({ ...r })),
      subplots: sys.subplots.map(r => ({ ...r })),
      skillFortes: (sys.skillFortes ?? []).map(r => ({ ...r }))
    };
    const changed = new Set();
    const careerRequests = [];
    const itemUpdates = {};
    const skillIdx = Math.clamp(this._skillLevel ?? sys.level, 1, Math.max(1, sys.level)) - 1;
    // A number outside its field's own limits is not saved: the field goes back to what is stored, so a run of fast
    // typing cannot leave an attribute in the millions.
    for (const field of form?.querySelectorAll?.('input[type="number"][name]') ?? []) {
      if (!Object.hasOwn(flat, field.name) || !(field.validity?.rangeUnderflow || field.validity?.rangeOverflow))
        continue;
      delete flat[field.name];
      // The page's number check has already said why (number-fields.mjs); the stored value comes back.
      field.value = field.defaultValue;
    }

    for (const [k, v] of Object.entries(flat)) {
      let m;
      if (/^progression\.(\d+)\.vitality$/.test(k)) {
        // Raw vitality is recorded through its source/audit control, not a plain form edit.
      } else if ((m = k.match(/^progression\.(\d+)\.intelligenceModifier$/))) {
        const value = v === "" || v == null ? null : Number(v);
        careerRequests.push({ index: Number(m[1]), field: "intelligenceModifier", value });
        if (progression[m[1]]) progression[m[1]].intelligenceModifier = value;
        changed.add("progression");
      } else if ((m = k.match(/^system\.skills\.(\w+)\.classSkill$/))) {
        if (v && !sys.skills?.[m[1]]?.classSkill) flat[`system.skills.${m[1]}.classSkillAt`] = skillIdx + 1;
        continue;
      } else if ((m = k.match(/^skillpts\.(\w+)$/))) {
        if (progression[skillIdx]) {
          const n = v === "" || v == null ? 0 : Number(v);
          careerRequests.push({ index: skillIdx, field: "skill", key: m[1], value: n });
          if (n) progression[skillIdx].skills[m[1]] = n;
          else delete progression[skillIdx].skills[m[1]];
        }
        changed.add("progression");
      } else if ((m = k.match(/^inheritedChoice\.(\w+)\.(\w+)\.(option|skill)$/))) {
        (itemUpdates[m[1]] ??= {})[`system.inheritedChoices.${m[2]}.${m[3]}`] =
          m[3] === "option" ? (v === "" || v == null ? null : Number(v)) : v;
      } else if ((m = k.match(/^specialistChoice\.(\w+)\.(\d+)\.(mode|proficiency)$/))) {
        (itemUpdates[m[1]] ??= {})[`system.weaponSpecialist.${m[2]}.${m[3]}`] = v;
      } else if ((m = k.match(/^classSkillChoice\.(\w+)\.(\w+)$/))) {
        (itemUpdates[m[1]] ??= {})[`system.skillChoices.${m[2]}`] = v;
      } else if ((m = k.match(/^classField\.(\w+)\.(\w+)$/))) {
        (itemUpdates[m[1]] ??= {})[`system.${m[2]}`] = v;
      } else if ((m = k.match(/^originChoice\.(\w+)\.(\w+)$/))) {
        (itemUpdates[m[1]] ??= {})[`system.originChoices.${m[2]}`] = v;
      } else if ((m = k.match(/^choice\.(\w+)\.(\d+)$/))) {
        (itemUpdates[m[1]] ??= {})[`system.choices.${m[2]}`] =
          v === "" || v == null || !Number.isFinite(Number(v)) ? null : Number(v);
      } else if ((m = k.match(/^(contacts|subplots|skillFortes)\.(\d+)\.(\w+)$/))) {
        if (rows[m[1]][m[2]]) rows[m[1]][m[2]][m[3]] = v;
        changed.add(m[1]);
      } else if (k === "system.startingIntelligenceModifier") {
        flat[k] = v === "" || v == null || !Number.isFinite(Number(v)) ? null : Number(v);
        continue;
      } else if (k === "professionText" || k === "fortesText") {
        flat[`system.focuses.${k === "professionText" ? "profession" : "fortes"}`] = String(v)
          .split(/[\n,;]+/)
          .map(s => s.trim())
          .filter(Boolean);
      } else continue;
      delete flat[k];
    }
    this._pendingCareerForm = changed.has("progression") ? careerFormPlan(sys.progression, careerRequests) : null;
    if (changed.has("progression")) flat["system.progression"] = progression;
    for (const key of ["contacts", "subplots", "skillFortes"]) if (changed.has(key)) flat[`system.${key}`] = rows[key];
    this._pendingItemUpdates = itemUpdates;
    return super._prepareSubmitData(event, form, formData, updateData);
  }

  async _processSubmitData(event, form, submitData, options) {
    const itemUpdates = Object.entries(this._pendingItemUpdates ?? {}).map(([_id, u]) => ({ _id, ...u }));
    this._pendingItemUpdates = null;
    const careerPlan = this._pendingCareerForm;
    this._pendingCareerForm = null;
    if (Object.hasOwn(submitData, "system.progression") && !careerPlan)
      throw new Refusal(loc`Use the career form controls to edit progression.`);
    // Submit data arrives nested (system.progression), not as a flat key; clear both shapes, so an unedited career
    // never writes back the copy captured when the form was drawn.
    if (careerPlan && !careerPlan.edits.length) {
      delete submitData["system.progression"];
      foundry.utils.deleteProperty(submitData, "system.progression");
    }
    const resources = [
      "system.actionDice.value",
      "system.vitality.value",
      "system.wounds.value",
      "system.reputation",
      "system.netWorth",
      "system.xp"
    ];
    const edited = event?.target?.name;
    // A full auto-submit includes stale resource inputs. Only an explicitly edited resource may overwrite its value.
    for (const path of resources)
      if (path !== edited) {
        delete submitData[path];
        const keys = path.split(".");
        let parent = submitData;
        for (const key of keys.slice(0, -1)) parent = parent?.[key];
        if (parent) delete parent[keys.at(-1)];
      }
    // The agent's numbers as a save would leave them, worked out without writing anything.
    const afterSave = data => {
      const system = foundry.utils.mergeObject(
        this.actor.system.toObject(),
        foundry.utils.expandObject(data).system ?? {},
        { inplace: false }
      );
      system.usagePeriods = this.actor.usagePeriods;
      Object.assign(system, this.actor.attributeRuleContext);
      computeAgent(
        system,
        this.actor.items.map(i => ruleItem(i)),
        CONFIG.SPYCRAFT,
        { campaignEffects: currentCampaignRules().effects }
      );
      return system;
    };
    if (this.actor.system?.focusPicks?.generic.reservedAvailable) {
      const system = afterSave(submitData);
      if (
        system.focusPicks.generic.unscopedRemaining <
        Math.min(0, this.actor.system.focusPicks.generic.unscopedRemaining)
      ) {
        this.render();
        return refuseStep(loc`Use each temporary Depth of Study source to spend its reserved focus/forte picks.`);
      }
    }
    const miscLabels = globalThis.CONFIG?.SPYCRAFT && globalThis.game?.i18n ? miscModifierLabels(CONFIG.SPYCRAFT) : {};
    const editing = this._editMode;
    if (isPickAllowanceField(edited)) {
      // Taking picks from a pool that carried gear has already used asks first, in Edit or Play (§5.3, §9.1).
      // The form was read before the prompt, so only the edited box is judged and saved.
      const only = onlyEditedField(edited, submittedValue(submitData, edited));
      const { confirmRuleExceptions } = await loadSheetActions();
      const { proceed, items, asked } = await confirmDiscreteEdit(
        this.actor,
        () => pickAllowanceItems(this.actor.system.gearPicks, afterSave(only).gearPicks, CONFIG.SPYCRAFT.gearPicks),
        { confirm: confirmRuleExceptions }
      );
      if (!proceed) {
        await this.render();
        return null;
      }
      if (asked) {
        submitData = only;
        itemUpdates.length = 0;
        for (const item of items) logConfirmedEdit(this.actor, submitData, item);
      }
    }
    if (editing) {
      // An Edit save is marked so Done can review what still differs from the standard rule (§4.2).
      options = { ...options, spycraft2: { ...options?.spycraft2, editBatch: true } };
    } else if (edited) {
      // In Play a pool typed past its maximum is asked about before anything is written (§9.1).
      const value = submittedValue(submitData, edited);
      if (playEditOverride(this.actor, edited, value, { miscLabels })) {
        const { confirmRuleExceptions } = await loadSheetActions();
        const { proceed, item } = await confirmPlayEdit(this.actor, edited, value, {
          confirm: confirmRuleExceptions,
          miscLabels
        });
        if (!proceed) {
          await this.render();
          return null;
        }
        // The form was read before the prompt: save only the edited pool, not its other fields.
        submitData = onlyEditedField(edited, value);
        itemUpdates.length = 0;
        if (item) logConfirmedEdit(this.actor, submitData, item);
      }
    }
    const save = async () => {
      if (careerPlan?.edits.length) {
        if (this.actor.isOwner !== true) throw new Refusal(loc`You must own the character before editing its career.`);
        mergeCareerForm(this.actor.system.progression, careerPlan);
      }
      if (itemUpdates.length) await this.actor.updateEmbeddedDocuments("Item", itemUpdates);
      if (careerPlan?.edits.length)
        submitData["system.progression"] = mergeCareerForm(this.actor.system.progression, careerPlan);
      // Where each followed field started is noted here, inside the save: a save waiting its turn behind another
      // then sees the record the first one left, and does not send a second start for the same field.
      if (editing) trackEditSave(this.actor, submitData, { miscLabels });
      return super._processSubmitData(event, form, submitData, options);
    };
    return resources.includes(edited) || careerPlan?.edits.length ? queueResources([this.actor], save) : save();
  }

  /** Capture browser drag metadata synchronously before Foundry's async drop lookup empties dataTransfer. */
  async _onDrop(event) {
    captureDropPayload(event);
    return super._onDrop(event);
  }

  /** Dropping a class adds a level; origins replace the existing talent/specialty. */
  async _onDropItem(event, item) {
    if (!this.actor.isOwner) return null;
    if (item.parent === this.actor) return super._onDropItem(event, item);
    if (item.type === "class") return this.actor.addClassLevel(item, { askOverride: true });
    if (item.type === "feat") {
      if (!item.system.repeatable && this.actor.items.some(i => sameEntry(i, item))) {
        return refuseStep(loc`${item.name} may only be selected once.`);
      }
      const data = item.toObject?.() ?? foundry.utils.deepClone(item);
      delete data._id;
      // Dragged from the feat browser, the feat keeps the bonus-feat source chosen there, as Add does.
      const source = readDropPayload(event)?.acquisitionSource ?? "";
      // A drop asks the same questions as the browser's Add: unmet prerequisites, or no feat pick left.
      if (!(await confirmFeatAdd(this.actor, item, typeof source === "string" ? source : ""))) return null;
      data.system.acquiredAtCareerZero = isCareerZeroCreation(this.actor.system);
      data.system.acquiredAtLevel = data.system.acquiredAtCareerZero ? 0 : Math.max(1, this.actor.system.level ?? 1);
      if (typeof source === "string" && source) data.system.acquisitionSource = source;
      const made = await this.actor.createEmbeddedDocuments("Item", [data]);
      const { promptItemChoice } = await import("../apps/item-choices.mjs");
      if (made?.[0]) await promptItemChoice(made[0]);
      return made;
    }
    if (item.type === "origin" && item.parent !== this.actor) {
      // The old talent or specialty goes only once the new one is on the sheet, so a failed drop loses nothing.
      const old = this.actor.items.filter(i => i.type === "origin" && i.system.originType === item.system.originType);
      const made = await super._onDropItem(event, item);
      const added = Array.isArray(made) ? made.length > 0 : !!made;
      if (old.length && added)
        await this.actor.deleteEmbeddedDocuments(
          "Item",
          old.map(i => i.id).filter(id => this.actor.items.has(id))
        );
      return made;
    }
    const dropSpycraft = readDropPayload(event);
    const made = await super._onDropItem(event, item);
    const added = Array.isArray(made) ? made[0] : made;
    if (dropSpycraft?.equipOnAdd === true && added && added !== item) {
      await equipAddedItem(this.actor, added);
    }
    if (item.type === "weapon") {
      const { promptItemChoice } = await import("../apps/item-choices.mjs");
      await promptItemChoice(added);
    }
    // New gear is asked where it comes from once, with a button per source (NP1-03). A reorder on this sheet returned
    // at the top; the `added !== item` check also keeps a sort result (the dropped item itself) from being asked.
    if (added && added !== item) {
      const { promptGearSource } = await import("../apps/gear-source.mjs");
      await promptGearSource(added);
    }
    return made;
  }

  /* -------------------------------------------- */
  /*  Actions                                      */
  /* -------------------------------------------- */

  _item(target) {
    const id = target.closest("[data-item-id]")?.dataset.itemId;
    return this.actor.items.get(id);
  }

  static #onRollAbility(event, target) {
    return this.actor.rollAbility(target.dataset.ability, { askContext: !skipDialog(event) });
  }
  static #onRollSave(event, target) {
    return this.actor.rollSave(target.dataset.save, {
      askContext: !skipDialog(event),
      askModifier: !skipDialog(event)
    });
  }
  /** Right-click or Shift+F10 on any Play or Skills skill button opens the shared sub-check menu. */
  #bindSkillContextMenus() {
    if (!this.element || this.element.dataset.sc2SkillMenuBound) return;
    this.element.dataset.sc2SkillMenuBound = "true";
    const openFor = btn => {
      const skillKey = btn?.dataset?.skill;
      if (!skillKey) return;
      const anchor = btn.closest(".sc2-split-skill")?.querySelector('[data-action="openSkillMenu"]') ?? btn;
      this._openSkillMenuAt(skillKey, anchor);
    };
    this.element.addEventListener("contextmenu", event => {
      const btn = event.target?.closest?.('[data-action="rollSkill"][data-skill]');
      if (!btn) return;
      event.preventDefault();
      event.stopPropagation();
      openFor(btn);
    });
    this.element.addEventListener("keydown", event => {
      if (!(event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) return;
      const btn = event.target?.closest?.('[data-action="rollSkill"][data-skill]');
      if (!btn) return;
      event.preventDefault();
      event.stopPropagation();
      openFor(btn);
    });
  }

  _openSkillMenuAt(skillKey, anchor) {
    openSkillCheckMenu({
      app: this,
      actor: this.actor,
      skillKey,
      anchor,
      onSelect: ({ check, quick, anchor: liveAnchor }) => {
        const resolvedAnchor =
          (liveAnchor?.isConnected ? liveAnchor : null) ??
          this.element?.querySelector?.(`[data-action="rollSkill"][data-skill="${skillKey}"]`) ??
          this.element?.querySelector?.(`[data-action="openSkillMenu"][data-skill="${skillKey}"]`) ??
          anchor;
        this._runSkillRoll(skillKey, null, {
          check: quick ? check.id : undefined,
          initialCheck: check.id,
          quick,
          anchor: resolvedAnchor,
          source: "play"
        });
      }
    });
  }

  async _runSkillRoll(
    skillKey,
    ability,
    { check, initialCheck, quick, anchor, source = "play", extra = {}, _inner = false } = {}
  ) {
    const rollAnchor =
      anchor ?? this.element?.querySelector?.(`[data-action="rollSkill"][data-skill="${skillKey}"]`) ?? null;
    const rolled = await this.actor.rollSkill(skillKey, ability || null, {
      source,
      ...extra,
      ...(check ? { check } : {}),
      ...(initialCheck ? { initialCheck } : {}),
      ...(quick ? { quick: true } : {}),
      onOpenMenu: () => {
        const menuAnchor =
          rollAnchor?.closest?.(".sc2-split-skill")?.querySelector?.('[data-action="openSkillMenu"]') ?? rollAnchor;
        if (menuAnchor) this._openSkillMenuAt(skillKey, menuAnchor);
      },
      onMicroQuestion: defaults => {
        if (!rollAnchor) {
          return this.actor.rollSkill(skillKey, ability || null, {
            source,
            ...extra,
            quick: false,
            initialCheck: defaults.check?.id
          });
        }
        return openSkillMicroQuestion({
          app: this,
          actor: this.actor,
          skillKey,
          defaults,
          anchor: rollAnchor,
          onOpenDialog: () =>
            this.actor.rollSkill(skillKey, ability || null, {
              source,
              ...extra,
              quick: false,
              initialCheck: defaults.check?.id
            }),
          onAnswer: patch => {
            const nextExtra = { ...extra, ...patch };
            if (patch.selectedOpponent) {
              const target = patch.selectedOpponent;
              nextExtra.explicitOpponent = target;
              delete nextExtra.selectedOpponent;
              const checkId = defaults.check?.id;
              const map = {
                feint: ["feintOpponentUuid", "feintOpponentName"],
                "resist-feint": ["feintOpponentUuid", "feintOpponentName"],
                trip: ["tripAttackOpponentUuid", "tripAttackOpponentName"],
                "counter-trip": ["tripAttackOpponentUuid", "tripAttackOpponentName"],
                "resist-trip": ["tripOpponentUuid", "tripOpponentName"],
                "bull-rush": ["bullRushAttackOpponentUuid", "bullRushAttackOpponentName"],
                "resist-bull-rush": ["bullRushOpponentUuid", "bullRushOpponentName"],
                threaten: ["threatenOpponentUuid", "threatenOpponentName"],
                "resist-threaten": ["threatenOpponentUuid", "threatenOpponentName"],
                taunt: ["tauntOpponentUuid", "tauntOpponentName"],
                "resist-taunt": ["tauntOpponentUuid", "tauntOpponentName"],
                diversion: ["diversionOpponentUuid", "diversionOpponentName"],
                "resist-diversion": ["diversionOpponentUuid", "diversionOpponentName"],
                tire: ["tireOpponentUuid", "tireOpponentName"],
                grapple: ["grappleOpponentUuid", "grappleOpponentName"],
                "restraint-escape": ["grappleOpponentUuid", "grappleOpponentName"]
              };
              const pair = map[checkId];
              if (pair) {
                nextExtra[pair[0]] = target.uuid;
                nextExtra[pair[1]] = target.name;
                if (checkId === "threaten" || checkId === "resist-threaten") nextExtra.threatenOpponentConfirmed = true;
              }
            }
            const nextAbility = patch.ability ?? ability;
            return this._runSkillRoll(skillKey, nextAbility, {
              check: defaults.check?.id,
              initialCheck: defaults.check?.id,
              quick: true,
              anchor: rollAnchor,
              source,
              extra: nextExtra,
              _inner: true
            });
          }
        });
      }
    });
    // A skill check can be the readied action too; only consume and announce once on the outermost completed roll.
    if (rolled && !_inner) {
      await useTriggeredReady(this.actor);
      if (quick && rolled !== true) {
        const flags = rolled?.flags?.spycraft2 ?? rolled?.data?.flags?.spycraft2 ?? {};
        const name = flags.rollAudit?.checkName || flags.checkId || skillKey;
        const isSecret = Boolean(rolled?.blind || /Secret|Passive/i.test(flags.rollAudit?.effectiveMode ?? ""));
        announceSkillRollStatus(this.element, name, { secret: isSecret });
      }
    }
    return rolled;
  }

  static #onOpenSkillMenu(_event, target) {
    const skillKey = target?.dataset?.skill;
    if (!skillKey) return;
    this._openSkillMenuAt(skillKey, target);
  }

  static async #onRollSkill(event, target) {
    const source = target?.dataset?.source || (target?.closest?.(".dashboard-skills") ? "play" : "skills");
    const explicitQuick =
      target?.dataset?.quick === "true" ? true : target?.dataset?.quick === "false" ? false : skipDialog(event);
    const chosenCheck = target?.dataset?.check || undefined;
    return this._runSkillRoll(target.dataset.skill, target.dataset.ability || null, {
      ...(chosenCheck ? { check: explicitQuick ? chosenCheck : undefined, initialCheck: chosenCheck } : {}),
      quick: explicitQuick,
      anchor: target,
      source
    });
  }
  static async #onRollAttack(event, target) {
    const item = this._item(target);
    // On a player's own turn an attack needs the time for it: refused before any dialog, with the GC free to allow it.
    const combat = this.actor.participatingCombat;
    // A readied attack that lapsed when the turn moved on is not taken late: the player is told at the button.
    if (!game.user?.isGM && item && combat?.started && combat.combatant?.actor?.uuid !== this.actor.uuid) {
      const lost = combat.combatants?.find?.(c => c.actor?.uuid === this.actor.uuid)?.flags?.spycraft2
        ?.readiedTriggered;
      // Told once: an attack the GC allows after that (or one that has nothing to do with the readied action) goes
      // ahead on the next press.
      const told = `${combat.id}:${this.actor.uuid}:${combat.round}`;
      if (lost?.lapsed && !lost.used && lost.round === combat.round && !lapseTold.has(told)) {
        lapseTold.add(told);
        ui.notifications.info(
          loc`Your readied action was lost when the turn moved on. If the GC allows an attack now, press again.`
        );
        return null;
      }
    }
    if (!game.user?.isGM && item && combat?.started && combat.combatant?.actor?.uuid === this.actor.uuid) {
      // Only a turn with no time at all is refused here: whether the attack is trained can depend on the firing
      // mode chosen in its dialog (indirect fire), so a full-action cost is checked once that is known.
      if (halfActionsLeft(combat.combatant) < 1) {
        ui.notifications.info(loc`No half actions left this turn for an attack. End your turn, or ask the GC.`);
        return null;
      }
    }
    // What is left of the player's own turn: a full-action attack (untrained, Autofire) is checked against it once
    // its dialog has settled the firing mode.
    const turn = triggeredReadied(this._roundCombatant(), combat)
      ? { turnHalfActionsLeft: 1 }
      : !game.user?.isGM && combat?.started && combat.combatant?.actor?.uuid === this.actor.uuid
        ? { turnHalfActionsLeft: halfActionsLeft(combat.combatant) }
        : {};
    const rolled = await this.actor.rollAttack(
      item,
      {
        ...(skipDialog(event) ? quickAttackOptions(this.actor, item) : { askContext: true }),
        ...turn
      },
      this.commitHudAttack
    );
    // The action-cost wrapper consumes a triggered Ready instead of spending this turn a second time.
    return rolled;
  }
  static async #onSuppressiveFire(_event, target) {
    const item = this._item(target);
    if (!item) return null;
    const combat = this.actor.participatingCombat;
    const turn = triggeredReadied(this._roundCombatant(), combat)
      ? { turnHalfActionsLeft: 1 }
      : !game.user?.isGM && combat?.started && combat.combatant?.actor?.uuid === this.actor.uuid
        ? { turnHalfActionsLeft: halfActionsLeft(combat.combatant) }
        : {};
    return this.actor.rollAttack(item, { fireAction: "suppressiveFire", ...turn }, this.commitHudAttack);
  }
  static async #onRollDamage(event, target) {
    const { damageApplication } = await loadLazyUIModule();
    return damageApplication.rollAgentWeaponDamage(this.actor, this._item(target), event);
  }
  static #onRollInitiative() {
    return rollSheetInitiative(this.actor, { token: this.token ?? null });
  }
  /** Pin an untrained skill to the Play tab, or take it off again. */
  static #onPinPlaySkill(event, target) {
    const key = target.dataset.skill,
      pinned = new Set(this.actor.getFlag("spycraft2", "playSkills") ?? []);
    if (pinned.has(key)) pinned.delete(key);
    else pinned.add(key);
    this._pinFocus = { skill: key, scrollTop: this.element?.querySelector(".skills-table-wrap")?.scrollTop ?? 0 };
    return this.actor.setFlag("spycraft2", "playSkills", [...pinned]);
  }
  /** All skills on Play: Skills opens with its whole list shown, the search ready and the old filters one press away. */
  static async #onShowAllSkills() {
    this.changeTab("skills", "primary");
    if (this._tabRenderPromise) await this._tabRenderPromise;
    const search = showAllSkills(this.element, this);
    search?.focus?.({ preventScroll: true });
    search?.scrollIntoView?.({ block: "nearest" });
  }
  /** Leaving Skills drops the filters All skills put aside; entering an unrendered or stale tab renders it on demand. */
  changeTab(tab, group, options) {
    if (group === "primary" && tab !== "skills" && this._skillFilterRestore)
      forgetSkillFilterRestore(this.element, this);
    const res = super.changeTab(tab, group, options);
    if (
      group === "primary" &&
      AGENT_TAB_PARTS.has(tab) &&
      this.rendered &&
      (!this._renderedTabs?.has(tab) || this._dirtyTabs?.has(tab))
    ) {
      const renderPromise = this.render({ parts: [tab] });
      this._tabRenderPromise = renderPromise;
      renderPromise.finally(() => {
        if (this._tabRenderPromise === renderPromise) this._tabRenderPromise = null;
      });
    } else if (group === "primary") {
      this._tabRenderPromise = null;
    }
    return res;
  }
  static #onRollVitality(event, target) {
    return this.actor.rollVitality(Number(target.dataset.index));
  }
  /** Jump from a to-do entry to the tab where it gets resolved. */
  static async #onTodo(event, target, { focus = true } = {}) {
    const { tab, skillLevel } = target.dataset;
    if (skillLevel) this._skillLevel = Number(skillLevel);
    this.changeTab(SpycraftAgentSheet.PANE_TABS[tab] ?? tab, "primary");
    this._editMode = this.isEditable;
    this._open.todo = false;
    if (tab === "main") this._open.origins = true;
    await this.render();
    this.bringToFront?.();
    if (focus && target.dataset.field === "gearApproval") return requestPossessionApproval(this.actor);
    if (focus && String(target.dataset.field ?? "").startsWith("item:")) {
      const [, id, field] = target.dataset.field.split(":");
      if (["system.choice", "system.ammoCodeChoice"].includes(field)) {
        const { promptItemChoice } = await import("../apps/item-choices.mjs");
        return promptItemChoice(this.actor.items.get(id));
      }
      const { openItemEditor } = await import("../apps/item-choices.mjs");
      return openItemEditor(this.actor.items.get(id), field);
    }
    if (focus && tab === "training" && Number(target.dataset.order) === 53) {
      const empty = [...this.element.querySelectorAll('[name^="contacts."][name$=".name"]')].find(
        field => !field.value.trim()
      );
      if (empty) {
        scrollWithin(empty);
        empty.focus({ preventScroll: true });
        return;
      }
      return SpycraftAgentSheet.#onAddRow.call(this, event, { dataset: { list: "contacts" } });
    }
    if (focus && String(target.dataset.field ?? "").startsWith("forte:")) {
      const [, skill, ownedFocus] = target.dataset.field.split(":");
      await this.whenSaved();
      const index = this.actor.system.skillFortes.findIndex(
        row => row.skill === skill && (!ownedFocus || row.focus === ownedFocus) && !row.forte.trim()
      );
      if (index >= 0) {
        const field = this.element.querySelector(`[name="skillFortes.${index}.${ownedFocus ? "forte" : "focus"}"]`);
        if (field) scrollWithin(field);
        field?.focus({ preventScroll: true });
        return;
      }
      this._focusNewRow = "skillFortes";
      this._focusNewRowField = ownedFocus ? "forte" : "focus";
      return this.actor.update({
        "system.skillFortes": [
          ...this.actor.system.skillFortes.map(row => ({ ...row })),
          { skill, focus: ownedFocus, forte: "" }
        ]
      });
    }
    if (focus) focusSetupTask(this.element, target.dataset);
  }
  static async #onSetupTask(event, target) {
    if (!this.isEditable) return;
    // Pressed while the field just typed in is still saving: the save may finish this step and redraw the sheet. The
    // press then goes to what the button shows after the save, not to the step it showed before.
    // A field typed in but not yet saved counts too: its save can start a moment after the press.
    const unsaved = () =>
      (this._editRevision ?? 0) > (this._savedRevision ?? 0) &&
      (this._failedRevision ?? -1) < (this._editRevision ?? 0);
    if (this._saving?.size || unsaved()) {
      const primary = target.classList.contains("sc2-primary-action"),
        { tab, order, field } = target.dataset;
      // Timers rather than animation frames: a sheet in a hidden window gets no frames and would wait for ever.
      const tick = (ms = 16) => new Promise(resolve => setTimeout(resolve, ms));
      for (let waited = 0; !this._saving?.size && unsaved() && waited < 600; waited += 25) await tick(25);
      await this.whenSaved();
      for (let tries = 0; tries < 10 && target.isConnected; tries++) await tick();
      if (!target.isConnected) {
        const same = primary
          ? ".sc2-primary-action"
          : [
              tab !== undefined ? `[data-tab="${CSS.escape(tab)}"]` : "",
              order !== undefined ? `[data-order="${CSS.escape(order)}"]` : "",
              // One entry of a step (Fix Dexterity) is told from its siblings (Fix Strength) by its field.
              field !== undefined ? `[data-field="${CSS.escape(field)}"]` : ""
            ].join("");
        const replacement =
          (primary && this.element?.querySelector('.sheet-rail [data-action="setupTask"].sc2-primary-action')) ||
          this.element?.querySelector(`[data-action="setupTask"]${same}`);
        if (!replacement) return;
        target = replacement;
      }
    }
    // A step that opens a browser opens it first, so keys typed straight after the press reach its search box rather
    // than the step button while the sheet redraws; a second press meanwhile does not stack a second browser.
    if (target.dataset.type) {
      if (this._openingBrowser) return;
      this._openingBrowser = true;
      try {
        const opened = SpycraftAgentSheet.#onBrowse.call(this, event, target);
        await SpycraftAgentSheet.#onTodo.call(this, event, target, { focus: false });
        return await opened;
      } finally {
        this._openingBrowser = false;
      }
    }
    await SpycraftAgentSheet.#onTodo.call(this, event, target, { focus: true });
    // The save's own redraw can land after this step's: if it drops the focus, the step's field gets it back.
    const doc = this.element?.ownerDocument,
      wanted = { ...target.dataset };
    // A click or key press anywhere since (the map, another window) is the user moving on: the focus is left alone.
    const refocus = () => {
      if (doc && (!doc.activeElement || doc.activeElement === doc.body) && this.element?.isConnected)
        focusSetupTask(this.element, wanted);
    };
    laterUnlessMoved(doc, refocus, [150, 450]);
  }
  static #onSpendActionDie() {
    return this.actor.rollActionDie();
  }
  static #onAddLevel() {
    return levelUp(this.actor, () => {
      const browser = new SpycraftBrowser({ actor: this.actor, itemType: "class" });
      browser._sc2OpenedAt = Date.now();
      return browser.render(true);
    });
  }
  /** Another level in a class the character already has, without opening the class browser. */
  static async #onAddLevelInClass(event, target) {
    const cls = this._item(target);
    if (cls?.type !== "class") return null;
    // The level brings choices (skill points, perhaps a feat): the sheet then turns to Edit with the list of what
    // is left open, as after every way of gaining a level (advancement-cues.mjs `afterLevelGained`).
    return this.actor.addClassLevel(cls, { askOverride: true });
  }
  static async #onRemoveLevel() {
    const ok = await systemDialog.confirm({
      window: { title: game.i18n.localize("SPYCRAFT.Class.RemoveLevel") },
      content: `<p>${game.i18n.localize("SPYCRAFT.Class.RemoveLevelConfirm")}</p>`
    });
    if (ok) return this.actor.removeLastLevel();
  }
  static #onBrowse(event, target) {
    // One browser of a kind per character: a second press (a double-click) brings the open one forward.
    const open = [...(foundry.applications?.instances?.values?.() ?? [])].find(
      app => app instanceof SpycraftBrowser && app.actor === this.actor && app.itemType === target.dataset.type
    );
    if (open) {
      // Asked for another kind of origin (a Specialty while the Talents are open): the open browser shows that kind.
      const group = target.dataset.originType ?? "";
      // A press well after it opened is a new step asking for the browser: it starts over (no old search, source or
      // selection) with the search box focused, as a fresh one would. A double-click only brings it forward.
      const fresh = Date.now() - (open._sc2OpenedAt ?? 0) < 1000;
      if (open.filters && (!fresh || (group && open.filters.group !== group))) {
        Object.assign(open.filters, {
          search: "",
          acquisitionSource: "",
          group: group || (fresh ? open.filters.group : "")
        });
        open.selected = null;
        open._sc2OpenedAt = Date.now();
        Promise.resolve(open.render?.()).then(() => {
          const search = open.element?.querySelector?.('[name="search"]');
          // Someone who has moved on to another field meanwhile keeps their place.
          const at = search?.ownerDocument?.activeElement;
          const moved = at && at !== search.ownerDocument.body && at !== target && !open.element.contains(at);
          if (search && !moved) {
            search.value = "";
            search.focus({ preventScroll: true });
          }
        });
      }
      open.bringToFront?.();
      return open;
    }
    const browser = new SpycraftBrowser({
      actor: this.actor,
      itemType: target.dataset.type,
      originType: target.dataset.originType
    });
    browser._sc2OpenedAt = Date.now();
    return browser.render(true);
  }
  static async #onItemEdit(event, target) {
    const { openItemEditor } = await import("../apps/item-choices.mjs");
    return openItemEditor(this._item(target));
  }
  static async #onItemDelete(event, target) {
    const item = this._item(target);
    if (!item) return null;
    const type = item.type,
      id = item.id;
    const order = [...this.element.querySelectorAll("[data-item-id]")]
      .map(row => row.dataset.itemId)
      .filter(other => this.actor.items.get(other)?.type === type);
    const index = order.indexOf(id);
    const deleted = await removeSheetItem(item);
    // The confirm dialog took the focus and the row is gone: the keyboard goes to the next row of that kind, else to
    // the way to add one, rather than falling to the page.
    if (deleted && !this.actor.items.get(id))
      setTimeout(() => {
        const root = this.element;
        const active = globalThis.document?.activeElement;
        if (!root?.isConnected || (active && active !== document.body && active.isConnected)) return;
        const drawn = selector =>
          [...root.querySelectorAll(selector)].find(element => element.getClientRects?.().length > 0);
        const neighbours = order.filter(other => other !== id && this.actor.items.has(other));
        const nextId = neighbours[Math.min(Math.max(0, index), neighbours.length - 1)];
        const place =
          (nextId ? drawn(`[data-item-id="${CSS.escape(nextId)}"] [data-action="itemEdit"]`) : null) ??
          drawn(`[data-action="browse"][data-type="${CSS.escape(type)}"]:not([disabled])`) ??
          drawn(".tab.active [data-action='browse']:not([disabled]), .tab.active [data-action^='add']:not([disabled])");
        place?.scrollIntoView?.({ block: "nearest" });
        place?.focus?.({ preventScroll: true });
      }, 150);
    return deleted;
  }
  static #onItemChat(event, target) {
    return this._item(target)?.toChat();
  }
  static #onItemEquip(event, target) {
    const item = this._item(target);
    if (!item) return;
    if (item.type === "armor" && !item.system.equipped) {
      // Toggle all suits in one embedded-document update, so never count two.
      return this.actor.updateEmbeddedDocuments("Item", [
        ...this.actor.items
          .filter(
            i =>
              i.type === "armor" &&
              i.system.equipped &&
              (armorSlot(i) === armorSlot(item) ||
                (item.system.sealed && armorSlot(i) === "helmet") ||
                (armorSlot(item) === "helmet" && i.system.sealed))
          )
          .map(i => ({ _id: i.id, "system.equipped": false })),
        { _id: item.id, "system.equipped": true }
      ]);
    }
    return item.update({ "system.equipped": !item.system.equipped });
  }
  static async #onCreateItem(event, target) {
    const type = target.dataset.type;
    const common = type === "gear" && target.dataset.common === "true";
    await this.whenSaved();
    const items = await this.actor.createEmbeddedDocuments("Item", [
      {
        name: common
          ? loc`New Common Item`
          : game.i18n.format("DOCUMENT.New", { type: game.i18n.localize(`TYPES.Item.${type}`) }),
        type,
        ...(common
          ? { system: { common: true, caliber: 0, pick: "", source: "Custom Common Item — Spycraft 2.0 pp.212–213" } }
          : {})
      }
    ]);
    if (items[0]) {
      const text = ["weapon", "armor", "gear", "vehicle"].includes(type)
        ? loc`Added ${items[0].name}. Name it and choose its gear source in the item window.`
        : loc`Added ${items[0].name}. Complete its details in the item window.`;
      ui.notifications.info(text);
      announce(text);
      await items[0].sheet.render({ force: true, focusField: "name" });
    }
    return items;
  }
  static #onToggleFocus(event, target) {
    // Quick ticks queue: each takes its place before waiting, then builds on the list the one before it saved.
    const prior = this._focusToggle;
    const mine = (async () => {
      await prior;
      await this.whenSaved();
      return SpycraftAgentSheet.#toggleFocusNow.call(this, target);
    })();
    this._focusToggle = mine.catch(() => null);
    return mine;
  }
  static async #toggleFocusNow(target) {
    const { skill, value } = target.dataset;
    const cfg = CONFIG.SPYCRAFT,
      chosen = focusName(skill, value, cfg);
    const list = new Set(focusSelections(skill, this.actor.system.focuses[skill], cfg));
    if (list.has(chosen)) list.delete(chosen);
    else {
      if (!knownFocus(skill, chosen, cfg)) return refuse(loc`Choose a focus from the skill's printed list.`);
      const picks = this.actor.system.focusPicks;
      if (picks.generic.reservedAvailable && picks[skill].remaining <= 0 && picks.generic.unscopedRemaining <= 0) {
        this.render();
        return refuse(loc`Use the temporary Depth of Study control on Training to spend its source-scoped picks.`);
      }
      list.add(chosen);
    }
    return this.actor.update({ [`system.focuses.${skill}`]: [...list] });
  }
  static async #onAddRow(event, target) {
    const key = target.dataset.list;
    // Leaving a field to press this button starts a save; build the new list on its result, not on the old rows.
    await this.whenSaved();
    const row =
      key === "contacts"
        ? { name: "", rank: 1, notes: "" }
        : key === "skillFortes"
          ? { skill: "drive", focus: "", forte: "" }
          : { name: "", notes: "", complete: false, kind: "standard" };
    this._focusNewRow = key;
    return this.actor.update({ [`system.${key}`]: [...(this.actor.system[key] ?? []).map(r => ({ ...r })), row] });
  }
  static async #onRemoveRow(event, target) {
    const key = target.dataset.list;
    const label = rowLabel(target);
    await this.whenSaved();
    const rows = this.actor.system[key].map(r => ({ ...r }));
    const index = Number(target.dataset.index);
    rows.splice(index, 1);
    await this.actor.update({ [`system.${key}`]: rows });
    ui.notifications.info(label ? loc`Removed ${label}.` : loc`Row removed.`);
    // The focus goes to the first field of the row now in that place (or the list's Add button), never to the next
    // row's Remove, where a second Enter would take that row too.
    const doc = this.element?.ownerDocument;
    if (!doc) return;
    laterUnlessMoved(doc, () => {
      const active = doc.activeElement;
      if (active && active !== doc.body && !active.matches?.('[data-action="removeRow"]')) return;
      const fields = [...(this.element?.querySelectorAll?.(`[name^="${key}."]`) ?? [])].filter(field =>
        field.name.startsWith(`${key}.${Math.min(index, rows.length - 1)}.`)
      );
      const next = fields[0] ?? this.element?.querySelector?.(`[data-action="addRow"][data-list="${key}"]`);
      next?.scrollIntoView?.({ block: "nearest" });
      next?.focus();
    }, [60, 400]);
  }
  static #onSkillLevel(event, target) {
    this._skillLevel = Number(target.dataset.level);
    return this.render({ parts: ["skills"] });
  }
  static #onSyncGrants() {
    return this.actor.syncGrantedFeats();
  }
}

/** Readable names for the manual modifier fields, which are stored under short keys. */
function miscModifierLabels(cfg) {
  const named = key => game.i18n.localize(key);
  const gear = letter => loc`Gear picks: ${cfg.gearPicks?.[letter] ?? letter}`;
  return {
    bab: named("SPYCRAFT.BAB"),
    fort: loc`Fortitude save`,
    ref: loc`Reflex save`,
    will: loc`Will save`,
    defense: named("SPYCRAFT.Defense"),
    initiative: named("SPYCRAFT.Initiative"),
    wealth: loc`Wealth`,
    vitality: named("SPYCRAFT.Vitality"),
    wounds: named("SPYCRAFT.Wounds"),
    speed: named("SPYCRAFT.Speed"),
    actionDice: named("SPYCRAFT.ActionDice.Label"),
    knowledge: named("SPYCRAFT.Knowledge"),
    request: named("SPYCRAFT.Request"),
    gearCheck: named("SPYCRAFT.GearCheck"),
    gearR: gear("R"),
    gearT: gear("T"),
    gearV: gear("V"),
    gearS: gear("S"),
    gearG: gear("G"),
    gearW: gear("W"),
    gearE: gear("E")
  };
}

/** A standard NPC's Damage save track state, as a word for the sheet. */
const damageStateLabel = state =>
  ({ active: loc`Up`, unconscious: loc`Unconscious`, dead: loc`Dead`, destroyed: loc`Destroyed` })[state] ??
  String(state ?? "");

/* -------------------------------------------------------------------------- */
/*  NPC sheet (simple stat block)                                             */
/* -------------------------------------------------------------------------- */

/** An NPC with no graded profile, package or items has nothing to play yet. */
export function npcNeedsSetup(actor) {
  return !actor.system?.npcProfile?.enabled && !actor.flags?.spycraft2?.npcTemplate && !(actor.items?.size > 0);
}

let _npcSheetStatics = null;
function getNpcSheetStatics() {
  if (_npcSheetStatics) return _npcSheetStatics;
  const gradeOptions = Object.fromEntries(NPC_RULES.grades.map((g, i) => [i + 1, g]));
  const tierOptions = Object.fromEntries(
    NPC_RULES.tiers.map(t => [t.tier, `${NPC_RULES.grades[t.tier - 1]} (${t.offset >= 0 ? "+" : ""}${t.offset} TL)`])
  );
  const caliberOptions = Object.fromEntries(NPC_RULES.grades.slice(0, 5).map((g, i) => [i + 1, g]));
  const qualityById = new Map(NPC_RULES.qualities.map(r => [r.id, r]));
  const qualityOptionsByType = {};
  for (const type of ["standard", "special", "animal"]) {
    qualityOptionsByType[type] = Object.fromEntries(
      NPC_RULES.qualities
        .filter(q => q.types.includes(type) && q.mode !== "dedicated")
        .map(q => [q.id, `${q.name} (${q.costLabel})`])
    );
  }
  const referenceTables = Object.entries(NPC_RULES.tables).map(([key, rows]) => ({
    label: key,
    rows: rows.map((values, i) => ({
      grade: NPC_RULES.grades[i],
      values: values.map(v => (Array.isArray(v) ? v.join("/") : v))
    }))
  }));
  const levels = Array.from({ length: 20 }, (_, i) => i + 1);
  _npcSheetStatics = {
    gradeOptions,
    tierOptions,
    caliberOptions,
    qualityById,
    qualityOptionsByType,
    referenceTables,
    levels
  };
  return _npcSheetStatics;
}

export class SpycraftNpcSheet extends KeepPlace(HandlebarsApplicationMixin(SaveFeedback(ActorSheetV2))) {
  refreshForClock() {
    return refreshCounterDay(this);
  }
  /** A local view preference. Null until first render, when an NPC with nothing built yet opens in setup. */
  _editMode = null;

  /** Open where this user last left a npc sheet, or against the left edge, clear of the map's centre and the chat. */
  _initializeApplicationOptions(options) {
    return placeSheet(super._initializeApplicationOptions(options), options, "npc");
  }

  /** Remember where the sheet was, so the next one opens there. */
  _onClose(options) {
    super._onClose(options);
    rememberSheetPlacement("npc", this.position, undefined, { minimized: this.minimized === true });
  }

  /** A restore that came back as a bare header gets its height again. */
  async maximize() {
    const result = await super.maximize();
    repairCollapsedSheet(this, "npc");
    return result;
  }

  static DEFAULT_OPTIONS = {
    classes: ["spycraft2", "sheet", "actor", "npc"],
    position: { width: 480, height: 640 },
    window: { resizable: true },
    form: { submitOnChange: true },
    actions: {
      // Players without Foundry's file browser can still change the picture (module/apps/portrait-picker.mjs).
      editImage(event, target) {
        return loadSheetActions().then(mod => mod.editPortrait.call(this, event, target));
      },
      // Buttons that call the Actor method of the same name.
      ...actorMethods(
        "manageTakedown",
        "applyFatigue",
        "beginFatigueRest",
        "completeFatigueRest",
        "beginDrunkSleep",
        "completeDrunkSleep",
        "startMentalLeapSleep",
        "completeMentalLeapSleep",
        "applyShaken",
        "reviewShakenApplication",
        "applyBaffled",
        "reviewBaffledApplication",
        "manageCheapShots",
        // The GC reviews in the builder, as on the agent sheet.
        "reviewCreationPolicy",
        "reviewStartingAttributes"
      ),
      // Buttons that hand the actor to a workflow.
      ...actorWorkflows({
        npcDamageSave: lazyNpcPlay("npcDamageSaveWithUndo"),
        trackFall,
        reviewFallTiming,
        manageDisposition: lazyNpcPlay("manageDisposition"),
        exposeToContagion: lazyHazard("exposeToContagion"),
        exposeToFire: lazyHazard("exposeToFire"),
        burningRound: lazyHazard("burningRound"),
        extinguishFire: lazyHazard("extinguish"),
        // The same combat outcomes as the agent's Play tab, so the GC can settle them for an NPC.
        manageTripOutcomes,
        manageFeintOutcomes,
        settleGrapple,
        recordAnticipate,
        standOff,
        tireResult,
        coupDeGraceSave,
        cancelReady
      }),
      ...lazyWorkflows({
        recordUncontrolledFall: "recordUncontrolledFall",
        npcPackages: "manageNpcPackages",
        reviewTriggeredAttacks: "reviewTriggeredAttacks",
        restAndRecover: "restAndRecover",
        rollDying: "rollDying",
        sufferTypedDamage: "sufferTypedDamage",
        survivalSave: "survivalSave",
        exposureFailedSave: "exposureFailedSave",
        endTypedExposure: "endTypedExposure"
      }),
      ...SHARED_LAZY_SHEET_ACTIONS,
      toggleEditMode() {
        if (!this.isEditable) return;
        this._editMode = !this._editMode;
        return this.render();
      },
      editShakenSource(event, target) {
        return this.actor.editShakenSource(target.dataset.sourceUuid);
      },
      reviewShakenInitiative(event, target) {
        return this.actor.reviewShakenInitiative(target.dataset.combatId, target.dataset.combatantId);
      },
      setNpcSkillCondition(event, target) {
        return this.actor.setReviewedCondition(target.dataset.condition);
      },
      rollNpcSkill(event, target) {
        // A skill named on the sheet rolls at once with the usual defaults; "Skill check" opens the full dialog.
        const key = target?.dataset?.skill;
        // No error range is named, so the skill's first check rolls with its own.
        return loadLazyUIModule().then(mod =>
          mod.npcPlay.rollNpcSkill(this.actor, key ? { key, ability: "", modifier: 0 } : null)
        );
      },
      applyNpcDrained() {
        return applyNpcDrained(this.actor);
      },
      escapeRestraint() {
        return loadLazyUIModule().then(mod =>
          mod.npcPlay.rollNpcSkill(this.actor, null, { initialSkill: "athletics/restraint-escape" })
        );
      },
      reviewRestraintRelease() {
        return this.actor.reviewRestraintRelease();
      },
      async confirmRestraintEscapeMove(event, target) {
        const message = await fromUuid(target.dataset.messageUuid);
        if (!message)
          return refuse(loc`The original grapple message is unavailable. Review its saved movement with the GC.`);
        return this.actor.confirmRestraintEscapeMove(message);
      },
      rollDrainedRecovery() {
        return rollDrainedRecovery(this.actor);
      },
      settleDrainedRecoveryCheck(event, target) {
        return settleDrainedRecoveryCheck(this.actor, { mission: target.dataset.mission });
      },
      reviewDrainedRecovery(event, target) {
        return reviewDrainedRecovery(this.actor, { mission: target.dataset.mission });
      },
      reviewNpcDrainedHistory() {
        return reviewNpcDrainedHistory(this.actor);
      },
      callQualitySave(event, target) {
        return loadLazyUIModule().then(mod => mod.npcPlay.callQualitySave(this.actor, target.dataset.id));
      },
      // The actor update redraws the sheet; nothing changed means nothing to redraw.
      resetDamageTrack() {
        return loadLazyUIModule().then(mod => mod.npcPlay.resetDamageTrack(this.actor));
      },
      async endPromotion() {
        await this.actor.update({ "system.promotion": null });
      },
      npcPackageBands() {
        return loadSheetActions().then(mod => mod.manageNpcPackages(this.actor, { editBands: true }));
      },
      npcEnable: SpycraftNpcSheet.#onEnable,
      npcAddSkill: SpycraftNpcSheet.#onAddSkill,
      npcAddQuality: SpycraftNpcSheet.#onAddQuality,
      npcAddPick: SpycraftNpcSheet.#onAddPick,
      npcRemoveRow: SpycraftNpcSheet.#onRemoveRow,
      rollAbility: SpycraftNpcSheet.#onRollAbility,
      rollSave: SpycraftNpcSheet.#onRollSave,
      clearWeaponError: costsAction(
        result => result?.cost,
        clearErrorFromRow,
        () => loc`Weapon recovery`
      ),
      reloadWeapon: costsAction(
        "half",
        async function (event, target) {
          const offTurn = offTurnReloadReason(this.actor);
          if (offTurn) {
            ui.notifications.info(offTurn);
            return null;
          }
          const done = await reloadWeapon(this._item(target));
          if (done) await useTriggeredReady(this.actor);
          return done;
        },
        () => loc`Reload`
      ),
      useLimitedAbility(event, target) {
        return this.actor.useManualLimitedAbility(target.dataset.resource);
      },
      reviewLimitedUseCounter(event, target) {
        return this.actor.reviewLimitedUseCounter(target.dataset.resource);
      },
      recordTableLimitedUse(event, target) {
        return this.actor.useManualLimitedAbility(target.dataset.resource, { tableResolved: true });
      },
      resupplyWeapon(event, target) {
        return resupplyWeapon(this._item(target));
      },
      rollContagionSave(event, target) {
        return loadLazyUIModule().then(mod => mod.hazards.rollContagionSave(this.actor, target.dataset.id));
      },
      cureHazard(event, target) {
        return loadLazyUIModule().then(mod => mod.hazards.cureHazard(this.actor, target.dataset.id));
      },
      fightFire(event, target) {
        return loadLazyUIModule().then(mod => mod.hazards.fightFire(this.actor, target.dataset.method));
      },
      rollFireSave(event, target) {
        return loadLazyUIModule().then(mod =>
          mod.hazards.rollFireSave(this.actor, target.dataset.kind, target.dataset.fireSource)
        );
      },
      takeBrace: SpycraftAgentSheet.DEFAULT_OPTIONS.actions.takeBrace,
      rollAttack: costsAction(attackActionCost, SpycraftNpcSheet.#onRollAttack, () => loc`Attack`),
      rollDamage: SpycraftNpcSheet.#onRollDamage,
      itemEdit: SpycraftNpcSheet.#onItemEdit,
      itemDelete: SpycraftNpcSheet.#onItemDelete,
      // The Weapons heading's Browse and Add, as on the agent's Gear tab: a new NPC gets its gun from here.
      browse(event, target) {
        return Object.assign(new SpycraftBrowser({ actor: this.actor, itemType: target.dataset.type }), {
          _sc2OpenedAt: Date.now()
        }).render(true);
      },
      createItem(event, target) {
        const type = target.dataset.type;
        return this.actor.createEmbeddedDocuments("Item", [
          { name: game.i18n.format("DOCUMENT.New", { type: game.i18n.localize(`TYPES.Item.${type}`) }), type }
        ]);
      }
    }
  };

  static PARTS = {
    main: {
      template: `${TPL}/npc-sheet.hbs`,
      templates: [
        `${TPL}/parts/hazards.hbs`,
        `${TPL}/parts/shaken-sources.hbs`,
        `${TPL}/parts/weapon-row.hbs`,
        `${TPL}/parts/gear-heading.hbs`,
        `${TPL}/parts/combat-outcome-buttons.hbs`,
        `${TPL}/npc-graded-play.hbs`,
        `${TPL}/parts/ability-counters.hbs`,
        `${TPL}/npc-builder.hbs`,
        "systems/spycraft2/templates/parts/editor.hbs"
      ],
      scrollable: [""]
    }
  };

  _updatePosition(position) {
    return fastUpdatePosition(this, position, pos => super._updatePosition(pos), { minWidth: 320, minHeight: 240 });
  }

  async _preRender(context, options) {
    await ensureTemplates([SpycraftNpcSheet.PARTS.main.template, ...(SpycraftNpcSheet.PARTS.main.templates ?? [])]);
    await super._preRender(context, options);
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const sys = this.actor.system;
    this._editMode ??= npcNeedsSetup(this.actor);
    const damage = (state => ({ ...state, stateLabel: damageStateLabel(state.track.state) }))(
      damageSaveState(this.actor)
    );
    const special = npcIsSpecial(this.actor);
    const healthChip = special
      ? loc`Vitality ${sys.vitality?.value ?? 0}/${sys.vitality?.max ?? 0} · Wounds ${sys.wounds?.value ?? 0}/${sys.wounds?.max ?? 0}`
      : damage.track.accumulated > 0 || damage.track.failures > 0
        ? loc`Damage save ${signedNumber(damage.bonus)} · DC ${damage.nextDC} (${damage.stateLabel})`
        : loc`Damage save ${signedNumber(damage.bonus)} · ${damage.stateLabel}`;
    const vulnerableDefenseNote = npcDefenseLossText(sys);
    const showVulnerableNote = !!vulnerableDefenseNote;
    const editMode = this.isEditable && this._editMode;
    Object.assign(context, {
      actor: this.actor,
      vulnerableDefenseNote,
      showVulnerableNote,
      // Keep one editable vitality/wounds pair per branch: ungraded Special NPCs edit them in the header in Edit mode.
      showSpecialVitalsInBlock: !editMode || sys.npcProfile?.enabled === true,
      // Prefix for element ids: a token's copy of an actor shares the actor's id, but not the sheet's.
      appId: this.id,
      system: sys,
      abilityCounterRows: abilityCounterRows(this.actor),
      editMode,
      shakenInitiativeReviews: this.actor.shakenInitiativeReviews,
      isGM: game.user.isGM,
      config: CONFIG.SPYCRAFT,
      editable: this.isEditable,
      // Commander (p.447) marks one token of a Minion squad; a linked NPC is one character for every token.
      commanderMark:
        sys.npcProfile?.enabled && (sys.npcProfile.qualities ?? []).some(entry => entry?.id === "commander")
          ? { token: !!this.actor.isToken }
          : null,
      abilities: Object.entries(CONFIG.SPYCRAFT.abilities).map(([key, label]) => ({
        key,
        label: game.i18n.localize(label),
        abbr: game.i18n.localize(`SPYCRAFT.AbilityAbbr.${key}`),
        ...sys.abilities[key],
        tip: abilityTip(sys, key, game.i18n.localize(label))
      })),
      saves: Object.entries(CONFIG.SPYCRAFT.saves).map(([key, s]) => ({
        key,
        label: game.i18n.localize(s.label),
        ...sys.saves[key],
        tip: saveTip(sys, key, s.ability)
      })),
      weapons: (() => {
        const list = sortedWeapons(this.actor.items);
        const ammoCatalog = list.length ? (CONFIG.SPYCRAFT.tables?.ammunitionCatalog ?? []) : [];
        return list
          .map(w => ({
            item: w,
            ammoConfiguration: ammunitionConfiguration(w.system),
            canPlanAmmunition: compatibleAmmunition(w.system, ammoCatalog).length > 0,
            attack: this.actor.weaponAttack(w),
            shots: weaponShots(w)
          }))
          .map(row => ({
            ...row,
            errorState: weaponErrorState(row.item.system),
            facts: weaponFacts(row.attack),
            attackTip: weaponAttackTip(row.attack),
            attackUnavailable:
              weaponErrorState(row.item.system)?.reason ||
              (row.attack?.trained === false && row.attack?.trainedOnly?.trainedOnly ? trainedOnlyAttackReason() : ""),
            trainingRequiredLabel:
              row.attack?.trained === false && row.attack?.trainedOnly?.trainedOnly ? loc`Training required` : ""
          }));
      })(),
      playLabels: playLabels(),
      featPlay: npcFeatPlay(sys.featEffects),
      damageSaveHealthModes: {
        review: loc`Review existing adjustment`,
        automatic: loc`Add feat and effect health bonuses`,
        manual: loc`Health bonuses already included manually`
      },
      hazards: hazardsView(this.actor),
      npcDrained: npcDrainedView(this.actor),
      npcConditions: this.isEditable
        ? {
            speed: sys.speed,
            reviewSpeed: sys.conditionSpeedReview,
            canRun: sys.canRun,
            fatigue: sys.conditionContext?.fatigued || sys.conditionContext?.exhausted,
            fatigueRest: sys.fatigueRest?.completedAt === null,
            drunk: sys.conditionContext?.drunk,
            drunkSleep: sys.drunkSleep?.completedAt === null,
            unconscious: sys.mentalLeapState?.recoveryAvailable,
            unconsciousSleep: sys.mentalLeapSleep?.completedAt === null
          }
        : null,
      npcRestraints: {
        held: !!sys.conditionContext?.held || !!sys.conditionContext?.pinned,
        canEscape: this.actor.isOwner && (!!sys.conditionContext?.held || !!sys.conditionContext?.pinned),
        needsReview: sys.restraintReleaseReview?.needsReview,
        canReview: this.actor.isOwner && game.user.isGM && sys.restraintReleaseReview?.needsReview,
        pending: this.actor.isOwner
          ? (sys.pendingRestraintMoves ?? []).map(row => ({
              id: row.id,
              messageUuid: row.messageUuid,
              minimum: row.movement.minimum,
              maximum: row.movement.maximum
            }))
          : []
      },
      nonLethal: nonLethalTotals(this.actor),
      dying: woundState(Number(this.actor.system.wounds?.value), this.actor.system.deathThreshold) === "dying",
      otherItems: this.actor.items
        .filter(i => i.type !== "weapon" && !isResourceLock(i))
        .sort(compareByLabelThenName(i => game.i18n.localize(`TYPES.Item.${i.type}`))),
      npcTypes: {
        standard: loc`Standard`,
        special: loc`Special`,
        villain: loc`Villain (legacy special)`,
        animal: loc`Animal`
      },
      npcPackages: this.actor.flags?.spycraft2?.npcTemplate
        ? {
            label: this.actor.flags?.spycraft2?.npcPackage?.label ?? loc`Fixed loadout`,
            current: loc`Current package`,
            note: loc`TL packages are optional. Changing Threat Level leaves the current feats and equipment in place.`,
            preview: loc`Preview a package`,
            bands: loc`Edit TL bands`
          }
        : null,
      npc: this._npcContext(),
      manualRoles: { "": loc`None`, minion: loc`Minion`, henchman: loc`Henchman`, mastermind: loc`Mastermind` },
      healthChip,
      tips: npcSheetTips(sys, damage, { special, healthChip }),
      // The conditions set on the token or the actor, by their Spycraft names, with lost-Defense details attached.
      conditionStamps: npcConditionStamps(
        sys,
        [...(this.actor.statuses ?? [])]
          .map(id => CONFIG.statusEffects?.find(effect => effect.id === id)?.name)
          .filter(Boolean)
          .map(name => game.i18n.localize(name))
      ),
      gcPlay: {
        damage,
        special,
        sceneDisposition: usesSceneDisposition(this.actor.type, sys),
        sceneDispositionLabel: loc`Scene disposition effects`,
        dispositions: dispositionRows(this.actor),
        baseDisposition: sys.disposition?.base ?? "neutral"
      },
      enrichedBiography:
        sys.biography && (this._editMode || this._open?.["play:npcNotes"])
          ? await enrich(sys.biography, this.actor)
          : ""
    });
    this._npcBioDeferred = !this._editMode && !this._open?.["play:npcNotes"] && !!sys.biography;
    for (const row of context.weapons) row.brace = braceControl(this.actor, row.item);
    markSecondaryAttacks(context.weapons);
    return context;
  }

  _onRender(context, options) {
    super._onRender(context, options);
    repairCollapsedSheet(this, "npc");
    installEscapeClose(this);
    this.element.classList.toggle("play-mode", !context.editMode);
    this.element.classList.toggle("edit-mode", !!context.editMode);
    // Disclosures keep their state across redraws, per view: Items and notes opens in Edit, and stays as the GC left it.
    this._open ??= {};
    const mode = context.editMode ? "edit" : "play";
    rememberDisclosures(this.element, this._open, { prefix: `${mode}:` });
    if (this._npcBioDeferred) {
      const notes = this.element.querySelector("details.npc-notes");
      if (notes && !notes.dataset.sc2BioWired) {
        notes.dataset.sc2BioWired = "1";
        notes.addEventListener("toggle", () => {
          if (notes.open && this._npcBioDeferred) {
            this._open["play:npcNotes"] = true;
            this._npcBioDeferred = false;
            this.render();
          }
        });
      }
    }
    // The pinned figures are redrawn whole; only the ones that changed are said.
    announceChanges(this, this.element, this.element.querySelector(".npc-pinned"));
    enableHotbarDrag(this.element, this.actor);
    bindWeaponHover(this.element, this.actor);
  }

  _npcContext() {
    const sys = this.actor.system,
      editMode = this.isEditable && this._editMode,
      profile = (editMode ? ownedNpcProfile(this.actor) : sys.npcProfile) ?? defaultNpcProfile();
    const result =
      sys.npcProfile?.enabled && sys.npcBuild
        ? sys.npcBuild
        : conditionNpcProfile(
            computeNpcProfile(
              sys.npcProfile ?? profile,
              sys.npcType,
              sys.effectiveThreatLevel ?? sys.threatLevel,
              sys.abilities
            ),
            npcSkillConditionContext(this.actor)
          );
    const statics = getNpcSheetStatics();
    const skills = (profile.skills ?? []).map((s, index) => ({
      ...s,
      index,
      resolved: result.skills?.[index],
      tip: npcSkillTip(result.skills?.[index])
    }));
    const qualities = (profile.qualities ?? []).map((q, index) => {
      const rule = statics.qualityById.get(q.id);
      return {
        ...q,
        index,
        rule,
        classLevel: rule?.mode === "classLevel",
        decision: rule?.mode === "decision",
        linked: rule?.mode === "linked",
        movement: rule?.mode === "movement",
        caliberCost: rule?.mode === "caliber"
      };
    });
    const organizationCapsNote = result.organizationCaps
      ? loc`${result.organizationCaps.name}'s Tools: weapons up to Caliber ${NPC_RULES.grades[result.organizationCaps.weapons - 1]}, gear up to ${NPC_RULES.grades[result.organizationCaps.gear - 1]}, vehicles up to ${NPC_RULES.grades[result.organizationCaps.vehicles - 1]}.`
      : "";
    const wealthOptions = { 0: loc`None`, ...statics.gradeOptions };
    const grades = Object.entries(NPC_STATS)
      .filter(([key]) => !(result.type === "animal" && ["competence", "wealth"].includes(key)))
      .map(([key, label]) => ({
        key,
        label: key === "health" ? (result.type === "special" ? loc`Vitality / wounds` : loc`Damage save`) : label,
        value: profile.grades?.[key],
        // What the grade is worth at this Threat Level, so the GC need not look the table up.
        gives: npcGradeGives(key, result),
        options: key === "wealth" ? wealthOptions : statics.gradeOptions
      }));
    const qualityOptions = statics.qualityOptionsByType[result.type] ?? statics.qualityOptionsByType.standard;
    const skillOptions = Object.fromEntries(Object.entries(CONFIG.SPYCRAFT.skills).map(([k, v]) => [k, v.name]));
    if (!editMode) {
      return {
        profile,
        drainedBuildNote: false,
        result,
        organizationCapsNote,
        skillOptions,
        grades,
        skills,
        qualityOptions,
        qualities,
        referenceTables: statics.referenceTables,
        levels: statics.levels,
        special: result.type === "special",
        animal: result.type === "animal"
      };
    }
    const orgs = organizationChoices();
    return {
      profile,
      drainedBuildNote: !!sys.drainedState,
      result,
      gradeOptions: statics.gradeOptions,
      wealthOptions,
      tierOptions: statics.tierOptions,
      caliberOptions: statics.caliberOptions,
      // Tools (p.394): the organization this NPC serves caps its gear Calibers.
      organizationOptions: orgs.length ? { "": loc`None logged`, ...Object.fromEntries(orgs) } : null,
      organizationCapsNote,
      skillOptions,
      grades,
      skills,
      equipment: NPC_CATEGORIES.map(category => ({
        category,
        picks: (profile.equipment?.[category] ?? []).map((caliber, index) => ({
          caliber,
          index,
          category,
          budget: npcPickBudgetNote(result.carriedEquipment?.[category]?.picks?.[index])
        }))
      })),
      qualityOptions,
      qualities,
      referenceTables: statics.referenceTables,
      levels: statics.levels,
      catalog: NPC_RULES.qualities,
      source: NPC_RULES.source,
      special: result.type === "special",
      animal: result.type === "animal"
    };
  }

  _prepareSubmitData(event, form, formData, updateData) {
    const flat = formData.object,
      profile = structuredClone(ownedNpcProfile(this.actor) ?? defaultNpcProfile());
    const changed = new Set();
    for (const [key, value] of Object.entries(flat)) {
      let m;
      if ((m = key.match(/^npcSkill\.(\d+)\.(key|grade)$/))) {
        if (profile.skills[m[1]]) profile.skills[m[1]][m[2]] = m[2] === "grade" ? Number(value) : value;
        changed.add("skills");
      } else if ((m = key.match(/^npcQuality\.(\d+)\.(id|units|details|level|modifier|linkedCost|limited|caliber)$/))) {
        if (profile.qualities[m[1]])
          profile.qualities[m[1]][m[2]] = ["id", "details"].includes(m[2])
            ? value
            : m[2] === "limited"
              ? !!value
              : Number(value);
        changed.add("qualities");
      } else if ((m = key.match(/^npcPick\.(weapons|gear|vehicles)\.(\d+)$/))) {
        if (profile.equipment[m[1]]) profile.equipment[m[1]][m[2]] = Number(value);
        changed.add("equipment");
      } else continue;
      delete flat[key];
    }
    for (const key of changed) flat[`system.npcProfile.${key}`] = profile[key];
    return super._prepareSubmitData(event, form, formData, updateData);
  }

  static #onEnable() {
    if (!this.isEditable) return;
    return this.actor.update({ "system.npcProfile.enabled": !ownedNpcProfile(this.actor)?.enabled });
  }
  static async #onAddSkill() {
    if (!this.isEditable) return;
    // A row just edited may still be saving: the new list is built on what that save leaves, not on the old rows.
    await this.whenSaved();
    const rows = structuredClone(ownedNpcProfile(this.actor).skills);
    const key = Object.keys(CONFIG.SPYCRAFT.skills).find(key => !rows.some(s => s.key === key));
    if (key) rows.push({ key, grade: 1 });
    return this.actor.update({ "system.npcProfile.skills": rows });
  }
  static async #onAddQuality() {
    if (!this.isEditable) return;
    await this.whenSaved();
    return this.actor.update({
      "system.npcProfile.qualities": [
        ...structuredClone(ownedNpcProfile(this.actor).qualities),
        { id: "all-thumbs", units: 1, details: "", level: 1, modifier: 0, linkedCost: 1, limited: false, caliber: 1 }
      ]
    });
  }
  static async #onAddPick(event, target) {
    if (!this.isEditable || !NPC_CATEGORIES.includes(target.dataset.category)) return;
    await this.whenSaved();
    const equipment = structuredClone(ownedNpcProfile(this.actor).equipment);
    equipment[target.dataset.category].push(1);
    return this.actor.update({ "system.npcProfile.equipment": equipment });
  }
  static async #onRemoveRow(event, target) {
    if (!this.isEditable) return;
    const { list, index, category } = target.dataset;
    if (!["skills", "qualities", "equipment"].includes(list)) return;
    await this.whenSaved();
    const rows = structuredClone(ownedNpcProfile(this.actor)[list]);
    const array = list === "equipment" ? rows[category] : rows;
    if (!Array.isArray(array)) return;
    array.splice(Number(index), 1);
    return this.actor.update({ [`system.npcProfile.${list}`]: rows });
  }

  _item(target) {
    return this.actor.items.get(target.closest("[data-item-id]")?.dataset.itemId);
  }
  static #onRollAbility(event, target) {
    return this.actor.rollAbility(target.dataset.ability, { askContext: !skipDialog(event) });
  }
  static #onRollSave(event, target) {
    return this.actor.rollSave(target.dataset.save, {
      askContext: !skipDialog(event),
      askModifier: !skipDialog(event)
    });
  }
  static async #onRollAttack(event, target) {
    const item = this._item(target);
    const quick = skipDialog(event) && quickAttackHasTarget(this.actor);
    const message = await this.actor.rollAttack(
      item,
      skipDialog(event) ? quickAttackOptions(this.actor, item) : { askContext: true },
      this.commitHudAttack
    );
    // A quick NPC attack on a targeted token goes straight on to hit or miss.
    if (!quick) return message;
    const { damageApplication } = await loadLazyUIModule();
    return damageApplication.resolveQuickAttack(message);
  }
  static #onRollDamage(event, target) {
    return this.actor.rollDamage(this._item(target), skipDialog(event) ? { quick: true } : {});
  }
  static async #onItemEdit(event, target) {
    const { openItemEditor } = await import("../apps/item-choices.mjs");
    return openItemEditor(this._item(target));
  }
  static #onItemDelete(event, target) {
    return removeSheetItem(this._item(target));
  }
}

/** The figure a statistic's grade produces at the NPC's effective Threat Level, as text for the builder; "" if none. */
export function npcGradeGives(key, result = {}) {
  const sign = value => (Number.isFinite(value) ? (value >= 0 ? `+${value}` : `−${Math.abs(value)}`) : "");
  if (key === "health")
    return Array.isArray(result.health)
      ? loc`${result.health[0]} vitality, ${result.health[1]} wounds`
      : sign(result.health);
  if (key === "competence") return sign(result.competence);
  return sign(result.stats?.[key]);
}

// Share the sheet actions (including quick-roll preferences, Ready and spend accounting)
// without opening a sheet or depending on a user's choice of sheet class.
export function hudActionsFor(actor, token, refresh, validateHudTurn, commitAttack, commitStance) {
  const proto = SpycraftAgentSheet.prototype;
  const context = {
    actor,
    token,
    render: refresh,
    validateHudTurn,
    rendered: true,
    _item: proto._item,
    _roundCombatant: proto._roundCombatant,
    _roundActionLimit: proto._roundActionLimit,
    _roundActionsSpent: proto._roundActionsSpent,
    _sceneToken: proto._sceneToken,
    _prepareAimCost: proto._prepareAimCost,
    _openSkillMenuAt: proto._openSkillMenuAt,
    _runSkillRoll: proto._runSkillRoll
  };
  return (name, e, b) => {
    const sheet =
      actor.type === "npc" && SpycraftNpcSheet.DEFAULT_OPTIONS.actions[name] ? SpycraftNpcSheet : SpycraftAgentSheet;
    const invocation = {
      ...context,
      async commitHudStance(state, key = "aim") {
        const paid = await commitStance(state, key);
        if (paid !== false) invocation.actionPaid = true;
      },
      async commitHudAttack(cost, post) {
        const result = await commitAttack(cost, post);
        invocation.actionPaid = !!result;
        return result;
      }
    };
    return sheet.DEFAULT_OPTIONS.actions[name].call(invocation, e, b);
  };
}
