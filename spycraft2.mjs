import "./module/apps/roll-contributors.mjs";
import "./module/apps/actor-actions-lazy.mjs";
import "./module/apps/actor-workflows.mjs";
import { setActorPromptLoader } from "./module/documents/actor/prompts.mjs";
import { installUndo } from "./module/apps/undo.mjs";
import "./module/apps/directed-checks.mjs";
import { installIdentitySpeaker } from "./module/apps/flawless-identity.mjs";
import { installTokenNumbers } from "./module/apps/token-labels.mjs";
import { installTokenMovement } from "./module/apps/token-movement.mjs";
import { nextTurnAllowed } from "./module/apps/gc/console-turn.mjs";
import { installNpcImport } from "./module/apps/npc-import.mjs";
import { installCheckRequests } from "./module/apps/gc/request-check-init.mjs";
import { installOpenRollCue } from "./module/sheets/rail-dice.mjs";
import { renderOpenSheet, readyRefreshActors } from "./module/services/refresh.mjs";
import { installUITooltipHooks } from "./module/apps/ui-tooltips.mjs";
import { installNumberFieldHooks } from "./module/apps/number-fields.mjs";
import { installFocusReturn } from "./module/apps/focus-return.mjs";
import { installChatFollow } from "./module/apps/chat-follow.mjs";
import { installChatFocus, registerChatFocusSetting } from "./module/apps/chat-focus.mjs";
import { installSampleAgentHooks } from "./module/sample-agents.mjs";
import { inputRollTableClass } from "./module/roll-table-input.mjs";
import { installDialogThemeHooks, registerTableTrustSetting } from "./module/apps/dialog-theme.mjs";
import { installChatSearchHooks } from "./module/apps/chat-search.mjs";
import { installChatDiceHooks } from "./module/apps/chat-dice.mjs";
import { installPowerStanceInitiativeHooks } from "./module/apps/power-stance.mjs";
import { installPoolMaxHooks } from "./module/apps/pool-max.mjs";
import { installFuriousStanceHooks } from "./module/apps/furious-stance.mjs";
import { installCombatStanceHooks } from "./module/apps/combat-stance.mjs";
import { installFallingTimeHooks } from "./module/apps/falling-time.mjs";
import { installShakenInitiativeHooks, shakenCombatantClass } from "./module/apps/shaken-initiative.mjs";
import { rollPipeline } from "./module/rolls/index.mjs";
import { registerMissionChoices } from "./module/apps/gc/missions/choices.mjs";
import { setConsoleLoader } from "./module/apps/gc/missions/console/registry.mjs";
import { registerConsoleKeybindings } from "./module/apps/gc/missions/console/console-keys.mjs";
import * as missionReaders from "./module/apps/gc/missions/access.mjs";
import { installMissionYear } from "./module/apps/gc/missions/dates.mjs";
import { registerOwnershipHooks } from "./module/apps/gc/missions/ownership-hooks.mjs";
import { pinOwnerApprovalsDefault } from "./module/approvals.mjs";
import {
  PROTECTED_FLAG_KEYS,
  guardProtectedFlagsUpdate,
  registerExceptionSettings,
  stripProtectedFlagsOnCreate
} from "./module/exceptions.mjs";
import { deletionEntry } from "./module/rules/record-patch.mjs";
import { Refusal, refuse } from "./module/error-notices.mjs";
import { primaryWriterFor } from "./module/writers.mjs";
import { registerGmLocks } from "./module/rules/gm-locks.mjs";
import { registerMapSettings } from "./module/apps/map.mjs";
import { blastQuery, answerBlastChoice } from "./module/apps/blast-choice.mjs";
import { registerTacticalRegionBehavior } from "./module/data/region-tactical.mjs";
import { installRoundStateEffects } from "./module/apps/round-state-effects.mjs";
import { installRoundReminders } from "./module/apps/round-reminders.mjs";
import { installInitiativeBoost } from "./module/apps/initiative-boost.mjs";
import { installSkillActionMark } from "./module/apps/skill-action-mark.mjs";
import { installTargetNotices } from "./module/apps/target-response-state.mjs";
import { installAnnouncements } from "./module/announcements.mjs";
import {
  renderCheckControls,
  primaryCardStep,
  isChatControlsLoaded,
  onChatControlsLoaded
} from "./module/apps/chat-controls-lazy.mjs";
import { GC_TABLE_CATALOG } from "./module/data/gc-table-catalog.mjs";
import { SCHEMA_VERSION } from "./module/migrations/version.mjs";
import { compactChatCard } from "./module/rolls/chat-compact.mjs";
import { renderCheckBreakdown } from "./module/rolls/chat-breakdown.mjs";
import {
  startUsagePeriod,
  refreshUsagePeriodActors,
  getUsagePeriodReview,
  reviewUsagePeriod
} from "./module/services/periods.mjs";
import { registerStrategyQuery } from "./module/apps/conflict-choice.mjs";
import {
  clearOwnLeftLocks,
  isResourceLock,
  nativeResourceLocks,
  periodResourceActors,
  registerLockRecovery
} from "./module/services/transactions.mjs";
import {
  manageGCDice,
  gcDiceStatus,
  initializeGCDice,
  adjustGCDice,
  reviewGCDiceSettlement,
  recordGCHint
} from "./module/services/gc-dice.mjs";
import { SPYCRAFT } from "./module/config.mjs";
import {
  registerGCSettings,
  getMission,
  missionThreatLevel,
  isDramaticScene,
  qualitiesInForce,
  currentCampaignEffects,
  missionXP,
  SECRETS_QUERY,
  answerSecretsQuery,
  syncConflictSecrets
} from "./module/apps/gc/state.mjs";
import { registerGCClientSecrets } from "./module/apps/gc/client-secrets.mjs";
import { registerOperationJournal, migrateOperationJournal } from "./module/services/operation-journal.mjs";
import { registerLazyGCConsoleTab, renderGCConsole } from "./module/apps/gc/console-tab.mjs";
import {
  placedName,
  actorKeys,
  antagonistRowFor,
  antagonistRecorded,
  setMissionWriterLoader
} from "./module/apps/gc/antagonist-lookup.mjs";
import { setGMLoader, setLazyUILoader } from "./module/apps/gc/gm-loader.mjs";
import { installGCRulingMenu } from "./module/apps/gc/card-ruling.mjs";
import { installLateInitiative, lateCombatantClass } from "./module/apps/gc/late-initiative.mjs";
import { registerKeybindings } from "./module/apps/keybindings-core.mjs";
import {
  installFluidInitiativeHooks,
  fluidCombatClass,
  fluidEventDialog,
  recordFluidEvent,
  registerAutomaticFluidSetting,
  rollGroupInitiative,
  surpriseRoundDialog
} from "./module/apps/gc/combat.mjs";
import { rollNpcSkill, npcDamageSave, resetDamageTrack, manageDisposition } from "./module/apps/gc/npc-play.mjs";
import { registerMissionSummaryPage } from "./module/apps/gc/missions/summary-page/index.mjs";
import "./module/apps/gc/missions/console/wrapup/report-card-hooks.mjs";
import * as dataModels from "./module/data/_module.mjs";
import { SpycraftActor } from "./module/documents/actor.mjs";
import { SpycraftItem } from "./module/documents/item.mjs";
import { drainedActiveEffectClass } from "./module/rules/drained-effects.mjs";
import { SpycraftAgentSheet, SpycraftNpcSheet, hudActionsFor, aimUnavailable } from "./module/sheets/actor-sheet.mjs";
import { SpycraftItemSheet } from "./module/sheets/item-sheet.mjs";
import { SpycraftVehicleSheet } from "./module/sheets/vehicle-sheet.mjs";
import * as vehiclePlay from "./module/apps/vehicle-play.mjs";
import { SpycraftBrowser, registerBrowserIndexHooks, registerBrowserSettings } from "./module/apps/browser.mjs";
let lazyUIPromise = null;
const loadLazyUI = () =>
  (lazyUIPromise ??= import("./module/sheets/lazy-ui.mjs").catch(error => {
    lazyUIPromise = null;
    throw error;
  }));
let gmBootstrapPromise = null;
const loadGM = () =>
  (gmBootstrapPromise ??= import("./module/apps/gc/missions/gm-bootstrap.mjs").catch(error => {
    gmBootstrapPromise = null;
    throw error;
  }));
const loadGMReady = async () => {
  const mod = await loadGM();
  await game.spycraft2ReadyUpgradeGC?.();
  mod.initMissionConsoleModules();
  return mod;
};
import { evaluate, renderTemplate } from "./module/rules/formula.mjs";
import { checkPrerequisites, describe } from "./module/rules/prerequisites.mjs";
import { loc, locKey } from "./module/i18n.mjs";
import { registerSystemHelpers } from "./module/handlebars-helpers.mjs";
import { loadRollDialogTemplates } from "./module/rolls/dialog-templates.mjs";
import { localizeConfig } from "./module/i18n-data.mjs";
import { registerErrorNotices } from "./module/error-notices.mjs";
import * as gameClock from "./module/apps/game-clock.mjs";
import { installGCRelay, askGC, setRelayLoader } from "./module/apps/gc-relay.mjs";
import { registerPossessionApprovalHooks } from "./module/apps/gear-approval.mjs";
import { installSecretBoosts } from "./module/apps/secret-boosts.mjs";
import { installHeldRequests } from "./module/apps/held-requests.mjs";
import { installAutoClose } from "./module/apps/auto-close.mjs";
import { registerFastPathSetting } from "./module/apps/fast-path-setting.mjs";
import { installCoverLabelRefresh, registerQuickResolveSetting } from "./module/apps/damage-application-init.mjs";
import { installTurnCue } from "./module/apps/turn-cue.mjs";
import { installPendingCardCue } from "./module/apps/pending-card-cue.mjs";
import { installHotbar, rollFromMacro } from "./module/apps/hotbar.mjs";
import { installCharacterOwnership, newAgentForPlayer } from "./module/apps/character-ownership.mjs";
import { installTokenLinks } from "./module/apps/token-links.mjs";
import { installConditionTimeLimit } from "./module/apps/condition-time-limit.mjs";
import { installTokenHud } from "./module/apps/token-hud-init.mjs";
import { installCanvasTelemetry } from "./module/apps/canvas-telemetry.mjs";
import { SYSTEM_STATUSES, buildSystemStatusEffects } from "./module/rules/system-statuses.mjs";

/** Name the system's conditions in the active language. */
function nameSystemStatuses() {
  for (const [id, label] of SYSTEM_STATUSES) {
    const effect = CONFIG.statusEffects.find(entry => entry.id === id);
    if (effect && effect.name === id) effect.name = label();
  }
}

Hooks.once("init", () => {
  registerErrorNotices();
  console.log("Field Agent's Handbook | Initializing system");
  installChatSearchHooks();
  installChatDiceHooks();
  installDialogThemeHooks();
  installUITooltipHooks();
  installNumberFieldHooks();
  installFocusReturn();
  installChatFollow();
  installChatFocus();
  // The agent sheet says when its agent has no token on the scene in view: a token placed or removed, or another
  // scene opened, redraws the open sheets it concerns.
  const redrawFor = actorId => {
    for (const actor of game.actors ?? []) {
      if (actor.type !== "agent" || (actorId && actor.id !== actorId)) continue;
      if (actor.sheet?.rendered) actor.sheet.render();
    }
  };
  // Space on a focused button presses it, as anywhere on the web: Foundry's pause key (also Space) is kept from
  // firing as well, which paused the game for the table each time a keyboard GC pressed a console button.
  globalThis.document?.body?.addEventListener?.("keydown", event => {
    if (event.code !== "Space" || event.ctrlKey || event.altKey || event.metaKey) return;
    const target = event.target;
    // The same for focus resting on a card's result line or a window's body: a habitual Space there does nothing.
    if (
      target?.matches?.("input, textarea, select") ||
      target?.isContentEditable ||
      target === globalThis.document.body
    )
      return;
    if (target?.closest?.(".spycraft2, .chat-message, #gc")) event.stopPropagation();
  });
  const onView = token => token?.parent && token.parent === globalThis.canvas?.scene;
  Hooks.on("createToken", token => onView(token) && redrawFor(token.actorId));
  Hooks.on("deleteToken", token => onView(token) && redrawFor(token.actorId));
  Hooks.on("canvasReady", () => redrawFor());
  CONFIG.SPYCRAFT = SPYCRAFT;
  setActorPromptLoader(loadLazyUI);
  setRelayLoader(async () => {
    await loadLazyUI();
    if (game.user?.isGM) await loadGM();
  });
  const openGCConsole = (...args) => loadGMReady().then(mod => mod.openGCConsole(...args));
  registerKeybindings({ openConsole: openGCConsole });
  // The token HUD lists this system's conditions only. Core entries are kept when Foundry itself reads them
  // (defeated, invisible and the like) or when they share an id with one of ours, whose icon is then reused.
  const coreStatuses = CONFIG.statusEffects ?? [];
  const coreSpecial = new Set(Object.values(CONFIG.specialStatusEffects ?? {}));
  CONFIG.statusEffects = buildSystemStatusEffects(coreStatuses, coreSpecial);
  game.settings.register("spycraft2", "linguistics", {
    name: locKey`Optional Linguistics checks`,
    hint: locKey`Enable the optional separate-language rule on p.124; the core game uses Cultures focuses.`,
    scope: "world",
    config: true,
    type: Boolean,
    default: false
  });

  game.settings.register("spycraft2", "countAmmunition", {
    name: locKey`Count ammunition`,
    hint: locKey`Attacks take their shots from the weapon, a weapon that is empty must be reloaded, and Reload draws on the loads its ammunition code supplies.`,
    scope: "world",
    config: true,
    type: Boolean,
    default: true
  });

  game.settings.register("spycraft2", "usagePeriods", {
    scope: "world",
    config: false,
    type: Object,
    default: {},
    onChange: refreshUsagePeriodActors
  });
  game.settings.register("spycraft2", "usagePeriodReview", {
    scope: "world",
    config: false,
    type: Object,
    default: {},
    onChange: refreshUsagePeriodActors
  });
  game.settings.register("spycraft2", "gcActionDice", {
    scope: "world",
    config: false,
    type: Object,
    default: {},
    onChange() {
      for (const actor of game.actors ?? []) renderOpenSheet(actor);
      // Cards drawn before the GC's dice were set up offer their GC-dice buttons once the pool is there: every
      // card drawn in a chat log or pop-out, however old. Non-GM clients never render GC-dice controls, and note
      // cards never offer them.
      if (game.user?.isGM) {
        const drawn = new Set(
          [...(globalThis.document?.querySelectorAll?.(".chat-message[data-message-id]") ?? [])].map(
            node => node.dataset.messageId
          )
        );
        for (const id of drawn) {
          const message = game.messages?.get?.(id);
          const check = message?.flags?.spycraft2;
          if (check?.checkKind && check.checkKind !== "note" && !check.resolved && !check.superseded)
            ui.chat?.updateMessage?.(message);
        }
      }
      // The GC Console's dice line follows at once.
      renderGCConsole();
    }
  });
  registerGCSettings();
  registerExceptionSettings();
  Hooks.on("preCreateToken", (doc, data, options, userId) => {
    const user = game.users?.get?.(userId) ?? game.user;
    if (stripProtectedFlagsOnCreate(data, options, user, { scope: "token", doc })) {
      const patch = Object.fromEntries(PROTECTED_FLAG_KEYS.map(key => deletionEntry(`delta.flags.spycraft2.${key}`)));
      doc.updateSource(patch);
    }
  });
  Hooks.on("preUpdateToken", (doc, changed, options, userId) => {
    const user = game.users?.get?.(userId) ?? game.user;
    try {
      guardProtectedFlagsUpdate(doc, changed, options, user, { scope: "token", resolvedActor: doc.actor });
    } catch (err) {
      if (err instanceof Refusal) {
        refuse(err.message);
        return false;
      }
      throw err;
    }
  });
  Hooks.on("preUpdateActorDelta", (doc, changed, options, userId) => {
    const user = game.users?.get?.(userId) ?? game.user;
    try {
      guardProtectedFlagsUpdate(doc, changed, options, user, {
        scope: "delta",
        resolvedActor: doc?.syntheticActor ?? doc?.parent?.actor ?? null
      });
    } catch (err) {
      if (err instanceof Refusal) {
        refuse(err.message);
        return false;
      }
      throw err;
    }
  });
  registerMissionChoices();
  game.settings.register("spycraft2", "missionsMigration", {
    scope: "world",
    config: false,
    type: String,
    default: "",
    onChange: value => {
      if (!game.user?.isGM || game.users?.activeGM?.isSelf) return;
      if (value === "running") ui.notifications?.info(loc`Missions are being moved into the Journal…`);
      else if (value === "failed")
        ui.notifications?.warn(
          loc`Moving missions into the Journal failed on the lead GC's client; it will be tried again.`
        );
    }
  });
  registerOwnershipHooks();
  registerConsoleKeybindings();
  registerMissionSummaryPage();
  const gcConsoleTab = registerLazyGCConsoleTab(loadGM);
  game.spycraft2ReadyUpgradeGC = gcConsoleTab.upgrade;
  game.settings.register("spycraft2", "gcTableSetup", { scope: "world", config: false, type: Object, default: {} });
  CONFIG.RollTable.documentClass = inputRollTableClass(CONFIG.RollTable.documentClass);
  installSampleAgentHooks();
  game.settings.register("spycraft2", "sampleSceneSetup", { scope: "world", config: false, type: Object, default: {} });
  game.settings.register("spycraft2", "actorFolderSetup", {
    scope: "world",
    config: false,
    type: Boolean,
    default: false
  });
  game.settings.register("spycraft2", "sampleActorSetup", { scope: "world", config: false, type: Object, default: {} });
  game.settings.register("spycraft2", "soundtrackSetup", {
    scope: "world",
    config: false,
    type: Boolean,
    default: false
  });
  game.settings.register("spycraft2", "schemaVersion", { scope: "world", config: false, type: Number, default: 0 });
  // The client running the world migration, so a second GC client waits for it (module/migrations/exclusive.mjs).
  game.settings.register("spycraft2", "migrationRun", { scope: "world", config: false, type: Object, default: {} });
  registerGmLocks();
  registerLockRecovery();
  registerStrategyQuery();
  CONFIG.queries["spycraft2.conflictCrash"] = (...args) => loadGM().then(mod => mod.answerCrashQuery(...args));
  // One GC reads the Strategies another keeps hidden in their browser: sent to that GC's client alone.
  CONFIG.queries[SECRETS_QUERY] = answerSecretsQuery;
  registerGCClientSecrets();
  registerOperationJournal();
  registerMapSettings();
  registerBrowserSettings();
  registerBrowserIndexHooks();
  if (globalThis.CONFIG?.queries) globalThis.CONFIG.queries[blastQuery] = answerBlastChoice;
  registerTacticalRegionBehavior();
  // The game clock sets how much time a combat round adds (CONFIG.time.roundTime).
  gameClock.installGameClock();
  installMissionYear();
  installGCRelay();
  installSecretBoosts();
  installHeldRequests();
  installAutoClose();
  installUndo();
  registerFastPathSetting();
  registerChatFocusSetting();
  registerQuickResolveSetting();
  registerTableTrustSetting();
  installCharacterOwnership();
  installTokenLinks();
  installConditionTimeLimit();
  installTokenHud({ hudActionsFor, aimUnavailable });
  installTurnCue();
  installPendingCardCue({
    primaryStep: primaryCardStep,
    isPrimaryStepReady: isChatControlsLoaded,
    onPrimaryStepReady: onChatControlsLoaded,
    loadPrimaryStep: loadLazyUI
  });
  installCoverLabelRefresh();
  // A tooltip whose control was redrawn or closed would stay on screen over other controls: it goes with it.
  for (const hook of ["closeApplicationV2", "renderApplicationV2"])
    Hooks.on(hook, app => {
      if (app?.element?.classList?.contains?.("spycraft2") || hook === "closeApplicationV2")
        globalThis.game?.tooltip?.deactivate?.();
    });
  installHotbar({ hudActionsFor });
  registerAutomaticFluidSetting();
  installRoundStateEffects();
  CONFIG.Combat.documentClass = fluidCombatClass(CONFIG.Combat.documentClass, { canAdvance: nextTurnAllowed });
  installFluidInitiativeHooks();
  installGCRulingMenu();
  installLateInitiative();
  Hooks.on("updateCombatant", (combatant, changed) => {
    if (game.users?.activeGM?.id !== game.user.id || !Object.hasOwn(changed, "initiative")) return;
    if (!Number.isFinite(changed.initiative) || combatant.flags?.spycraft2?.dramaticDoubled) return;
    if (!isDramaticScene()) return;
    loadGM()
      .then(mod =>
        mod.dramaticOpponent(combatant) ? mod.doubleOpponentInitiative(combatant.combat, { quiet: true }) : null
      )
      .catch(error => console.warn("Field Agent's Handbook | A dramatic Initiative Count was not doubled.", error));
  });
  installRoundReminders();
  installInitiativeBoost();
  installSkillActionMark();
  installIdentitySpeaker();
  installTokenNumbers();
  installTokenMovement();
  installCanvasTelemetry();
  installNpcImport();
  installCheckRequests();
  installOpenRollCue();
  installTargetNotices();
  installAnnouncements();
  CONFIG.Combatant.documentClass = lateCombatantClass(shakenCombatantClass(CONFIG.Combatant.documentClass));
  installShakenInitiativeHooks();
  installCombatStanceHooks();
  installFallingTimeHooks();
  installPowerStanceInitiativeHooks();
  installPoolMaxHooks();
  installFuriousStanceHooks();
  CONFIG.Actor.documentClass = SpycraftActor;
  CONFIG.Item.documentClass = SpycraftItem;
  CONFIG.ActiveEffect.documentClass = drainedActiveEffectClass(CONFIG.ActiveEffect.documentClass);
  Object.assign(CONFIG.Actor.dataModels, dataModels.actor);
  Object.assign(CONFIG.Item.dataModels, dataModels.item);
  CONFIG.Actor.trackableAttributes = {
    agent: { bar: ["vitality", "wounds", "actionDice"], value: [] },
    npc: { bar: ["vitality", "wounds"], value: ["damageSave", "damageAccumulated", "failedSaves"] },
    vehicle: { bar: [], value: ["failedSaves", "defense", "damageSave"] }
  };

  CONFIG.Combat.initiative = { formula: "1d20 + @initiative.total", decimals: 0 };

  setGMLoader(loadGM);
  setLazyUILoader(loadLazyUI);
  setConsoleLoader(async () => {
    const gm = await loadGM();
    gm.initMissionConsoleModules();
  });
  setMissionWriterLoader(() => loadGM().then(mod => mod.gcMission));
  const lazyGcTables = {
    securityDeviceDialog: (...args) => loadGM().then(mod => mod.gcTables.securityDeviceDialog(...args)),
    hazardLookupDialog: (...args) => loadGM().then(mod => mod.gcTables.hazardLookupDialog(...args)),
    eventReferenceDialog: (...args) => loadGM().then(mod => mod.gcTables.eventReferenceDialog(...args)),
    randomPossessionsDialog: (...args) => loadGM().then(mod => mod.gcTables.randomPossessionsDialog(...args)),
    npcKnowledgeDialog: (...args) => loadGM().then(mod => mod.gcTables.npcKnowledgeDialog(...args))
  };
  const lazyMission = {
    placedName,
    actorKeys,
    antagonistRowFor,
    antagonistRecorded,
    get: getMission,
    threatLevel: missionThreatLevel,
    xp: missionXP,
    markAntagonistPromoted: (...args) => loadGM().then(mod => mod.gcMission.markAntagonistPromoted(...args)),
    markAntagonistsFaced: (...args) => loadGM().then(mod => mod.gcMission.markAntagonistsFaced(...args)),
    recordAntagonist: (...args) => loadGM().then(mod => mod.gcMission.recordAntagonist(...args)),
    recordInfraction: (...args) => loadGM().then(mod => mod.gcMission.recordInfraction(...args)),
    applySessionDiceAdjustments: (...args) => loadGM().then(mod => mod.gcMission.applySessionDiceAdjustments(...args)),
    awardStanding: (...args) => loadGM().then(mod => mod.gcMission.awardStanding(...args))
  };
  game.spycraft2 = {
    gc: {
      open: openGCConsole,
      run: (...args) => loadGMReady().then(mod => mod.runConsoleTool(...args)),
      console: null,
      mission: lazyMission,
      missions: missionReaders,
      spend: (...args) => loadGM().then(mod => mod.spendGCDice(...args)),
      setDramaticScene: (...args) => loadGM().then(mod => mod.setDramaticScene(...args)),
      isDramaticScene,
      doubleOpponentInitiative: (...args) => loadGM().then(mod => mod.doubleOpponentInitiative(...args)),
      fluidEvent: fluidEventDialog,
      recordFluidEvent,
      rollGroupInitiative,
      surpriseRound: surpriseRoundDialog,
      conflicts: {
        start: (...args) => loadGM().then(mod => mod.startConflictDialog(...args)),
        advance: (...args) => loadGM().then(mod => mod.advanceConflict(...args)),
        manage: (...args) => loadGM().then(mod => mod.manageConflict(...args))
      },
      npc: {
        rollSkill: rollNpcSkill,
        damageSave: npcDamageSave,
        resetDamage: resetDamageTrack,
        disposition: manageDisposition
      },
      campaign: { qualities: qualitiesInForce, effects: currentCampaignEffects },
      tables: lazyGcTables,
      newAgentForPlayer
    },
    resourceLocks: nativeResourceLocks,
    SpycraftBrowser,
    gcDice: {
      status: gcDiceStatus,
      initialize: initializeGCDice,
      adjust: adjustGCDice,
      manage: manageGCDice,
      review: reviewGCDiceSettlement,
      hint: recordGCHint
    },
    resetUsagePeriod: startUsagePeriod,
    getUsagePeriodReview,
    reviewUsagePeriod,
    rules: { evaluate, renderTemplate, checkPrerequisites, describe },
    rollPipeline,
    rollFromMacro,
    vehicles: vehiclePlay,
    askGC,
    clock: {
      open: gameClock.openGameClock,
      label: gameClock.clockLabel,
      advance: gameClock.advanceClock,
      setDate: gameClock.setClockDateDialog,
      addTimer: gameClock.addTimer,
      timers: gameClock.myTimers,
      deleteTimer: gameClock.deleteTimer
    }
  };

  // Preserve Foundry sheet/application/document constructor names under release minification so Foundry v14's
  // sheet registration IDs and `render<ClassName>` lifecycle hooks keep stable identities without global keepNames bloat.
  for (const [cls, name] of [
    [SpycraftActor, "SpycraftActor"],
    [SpycraftItem, "SpycraftItem"],
    [SpycraftAgentSheet, "SpycraftAgentSheet"],
    [SpycraftNpcSheet, "SpycraftNpcSheet"],
    [SpycraftVehicleSheet, "SpycraftVehicleSheet"],
    [SpycraftItemSheet, "SpycraftItemSheet"],
    [SpycraftBrowser, "SpycraftBrowser"]
  ]) {
    if (cls.name !== name) Object.defineProperty(cls, "name", { value: name, configurable: true });
  }

  const { Actors, Items } = foundry.documents.collections;
  Actors.registerSheet("spycraft2", SpycraftAgentSheet, {
    types: ["agent"],
    makeDefault: true,
    label: "SPYCRAFT.Sheet.Agent"
  });
  Actors.registerSheet("spycraft2", SpycraftNpcSheet, {
    types: ["npc"],
    makeDefault: true,
    label: "SPYCRAFT.Sheet.Npc"
  });
  Actors.registerSheet("spycraft2", SpycraftVehicleSheet, {
    types: ["vehicle"],
    makeDefault: true,
    label: "SPYCRAFT.Sheet.Vehicle"
  });
  Items.registerSheet("spycraft2", SpycraftItemSheet, { makeDefault: true, label: "SPYCRAFT.Sheet.Item" });

  // Partials are loaded by the sheet part that uses them (PARTS.x.templates), when that sheet first renders.
  registerSystemHelpers(Handlebars);
  // Roll dialog templates compile lazily on first sheet render or before the first roll dialog opens, avoiding
  // eager WebSocket template fetches during world startup.
  const warmRollTemplates = () => {
    loadRollDialogTemplates().catch(error =>
      console.error(loc`Field Agent's Handbook | Roll dialog templates failed to load`, error)
    );
  };
  Hooks.once("renderSpycraftAgentSheet", warmRollTemplates);
  Hooks.once("renderSpycraftNpcSheet", warmRollTemplates);
});

// Buttons under posted checks come from roll pipeline contributors (module/apps/chat-controls.mjs), followed in
// exact order by card compaction (module/rolls/chat-compact.mjs) even when chat controls load lazily.
Hooks.on("renderChatMessageHTML", (message, html) => renderCheckControls(message, html, compactChatCard));
// A Possession request's card gets Approve and Decline from what is true now (module/apps/gear-approval.mjs).
registerPossessionApprovalHooks();
Hooks.on("renderChatMessageHTML", (message, html) => renderCheckBreakdown(message, html));

// Recompute round-based bonuses and counters when combat progresses or ends. Changes arriving together (a round
// advance updates many combatants) are gathered into one pass; a combat change only touches that combat's agents.
let pendingRefresh = null;
function refreshCombatActorData(scope = null) {
  const all = scope === null || !Array.isArray(scope);
  if (!pendingRefresh) {
    pendingRefresh = { all: false, actors: new Set() };
    setTimeout(() => {
      const { all: everyone, actors } = pendingRefresh;
      pendingRefresh = null;
      const chosen = everyone ? periodResourceActors() : actors;
      for (const actor of chosen)
        if (actor?.type === "agent") {
          actor.reset();
          renderOpenSheet(actor);
        }
      renderGCConsole();
    }, 0);
  }
  if (all) pendingRefresh.all = true;
  else for (const actor of scope) pendingRefresh.actors.add(actor);
}
/** The agents taking part in a combat: what a change to that combat can affect. */
const combatActors = combat => [...(combat?.combatants ?? [])].map(combatant => combatant.actor).filter(Boolean);
// Display names that come from the rules data are translated once the language is known.
Hooks.once("i18nInit", () => {
  localizeConfig(CONFIG.SPYCRAFT);
  nameSystemStatuses();
});
Hooks.once("ready", async () => {
  // Locks this GC's previous session left mid-transaction (a reload during Start, say) would refuse the next action,
  // so they go before the actors are refreshed.
  await clearOwnLeftLocks().catch(error => console.warn("Spycraft 2.0 | Clearing left resource locks failed", error));
  for (const actor of readyRefreshActors({
    actors: periodResourceActors(),
    combats: game.combats ?? [],
    worldActors: game.actors ?? []
  })) {
    if (!actor.participatingCombat && actor.system?._sc2NeedsReadyRefresh === false) {
      actor.system.currentCombatId = null;
      const combat = game.combat;
      actor.system.combatContext = combat ? { id: combat.id, round: combat.round, started: combat.started } : null;
      renderOpenSheet(actor);
    } else {
      actor.reset();
      renderOpenSheet(actor);
    }
  }
  // A conflict's hidden Strategies are read from the GC who keeps them, and taken out of the shared record of a world
  // saved before they were kept apart.
  if (game.user?.isGM) syncConflictSecrets().catch(() => null);
});
// Check cheaply whether this world still needs blocking migrations or first-load setups before `spycraft2.ready`.
function gmMigrationsPending() {
  const read = key => {
    try {
      return game.settings?.get?.("spycraft2", key);
    } catch {
      return undefined;
    }
  };
  if (read("schemaVersion") !== SCHEMA_VERSION) return true;
  if (read("missionsMigration") !== "done") return true;
  if (read("sampleSceneSetup")?.status !== "done") return true;
  if (read("actorFolderSetup") !== true) return true;
  if (read("sampleActorSetup")?.status !== "done") return true;
  if (read("soundtrackSetup") !== true) return true;
  const tables = read("gcTableSetup")?.installed;
  const installedTables = new Set(Array.isArray(tables) ? tables : []);
  if (GC_TABLE_CATALOG.some(entry => !installedTables.has(entry.key))) return true;
  const worldStorage = game.settings?.storage?.get?.("world");
  if (typeof worldStorage?.getSetting === "function" && !worldStorage.getSetting("spycraft2.ownerApprovals"))
    return true;
  const opJournal = read("operationJournal");
  if (opJournal && typeof opJournal === "object" && opJournal.entries && Object.keys(opJournal.entries).length > 0)
    return true;
  return false;
}

// Check whether an active or pending mission record needs background crash-repair / journal reconciliation.
function gmMissionReconcilePending() {
  try {
    const mission = game.settings?.get?.("spycraft2", "mission");
    return Boolean(
      mission?.active || mission?.pending || (mission?.missionId && !game.journal?.get?.(mission.missionId))
    );
  } catch {
    return false;
  }
}

function hasActiveSuppressiveFire() {
  for (const message of game.messages ?? []) {
    const f = message?.flags?.spycraft2?.suppression;
    if (f && !f.ended && !f.undone) return true;
  }
  const hasOrphanEffect = actor => {
    for (const effect of actor?.effects ?? []) {
      if (effect?.flags?.spycraft2?.suppressionSource || effect?.flags?.spycraft2?.coverFire) return true;
    }
    return false;
  };
  for (const actor of game.actors ?? []) {
    if (hasOrphanEffect(actor)) return true;
  }
  for (const scene of game.scenes ?? []) {
    for (const region of scene?.regions ?? []) {
      const f = region?.flags?.spycraft2?.suppression;
      if (f && !f.ended && !f.undone) return true;
    }
    for (const token of scene?.tokens ?? []) {
      if (!token?.actorLink && hasOrphanEffect(token?.actor)) return true;
    }
  }
  return false;
}

// One ordered start-up on the lead GC's client: bring stored world data up to this build's schema version
// (module/migrations/index.mjs) first, then add the sample scenes, folders, tables and soundtrack, so nothing is
// imported into data that is still being migrated. "spycraft2.ready" then tells the reconcilers to catch up.
Hooks.once("ready", async () => {
  let gm = null;
  const needsMigrations = game.user?.isGM && gmMigrationsPending();
  if (needsMigrations) {
    try {
      gm = await loadGMReady();
    } catch (error) {
      console.error(loc`Field Agent's Handbook | GC Console modules failed to load`, error);
      ui.notifications?.error(
        loc`The Field Agent's Handbook could not load its GC tools. Reload the page before running world setup or mission updates.`,
        { permanent: true }
      );
      if (game.users?.activeGM?.isSelf) return;
    }
  }
  if (game.users?.activeGM?.isSelf && gm) {
    const {
      runWorldMigrations,
      migrateMissions,
      setupSampleScenes,
      setupActorFolders,
      setupGCTables,
      setupSoundtrack
    } = gm;
    try {
      await pinOwnerApprovalsDefault();
    } catch (error) {
      console.error(loc`Field Agent's Handbook | Could not record the owner approvals default`, error);
    }
    try {
      await runWorldMigrations({ missions: migrateMissions });
    } catch (error) {
      console.error(loc`Field Agent's Handbook | World data migration failed`, error);
      ui.notifications?.error(
        loc`The Field Agent's Handbook could not update this world's data. See the console for details.`
      );
    }
    try {
      await migrateOperationJournal();
    } catch (error) {
      console.error(loc`Field Agent's Handbook | Operation journal cleanup failed`, error);
    }
    await Promise.all(
      [setupSampleScenes, setupActorFolders, setupGCTables, setupSoundtrack].map(async setup => {
        try {
          await setup();
        } catch (error) {
          console.error(loc`Field Agent's Handbook | A first-load setup step failed`, error);
        }
      })
    );
  }
  game.spycraft2ReadyFired = true;
  Hooks.callAll("spycraft2.ready");
  // Non-blocking background GC tasks (suppressive-fire watchers and crash-repair reconciliation) run after the
  // initial world load settles so clients can interact with sheets and the map immediately.
  if (game.user?.isGM) {
    let fireReady = false;
    let firePromise = null;
    const pendingFireRenders = [];
    const pendingFireMoves = [];
    const activateFire = () => {
      if (fireReady) return Promise.resolve();
      if (!firePromise) {
        firePromise = loadGMReady()
          .then(mod => {
            fireReady = true;
            // Enqueue any moves captured before `installFire()` into the shared serial queue first so FIFO order
            // is preserved ahead of recovery and live `moveToken` hooks.
            for (const [token, movement] of pendingFireMoves.splice(0)) {
              mod.queueFireMove?.(token, movement);
            }
            mod.installFire();
            for (const [card, html] of pendingFireRenders.splice(0)) {
              if (html?.isConnected !== false) mod.renderFire?.(card, html);
            }
            return mod;
          })
          .catch(error => {
            firePromise = null;
            pendingFireRenders.length = 0;
            pendingFireMoves.length = 0;
            console.warn("Field Agent's Handbook | Suppressive Fire startup failed", error);
          });
      }
      return firePromise;
    };
    const needFire = hasActiveSuppressiveFire();
    // Lightweight zero-cost watchers install `installFire()` the instant any new suppression zone or card is created,
    // queuing any card renders or token moves that arrive while `gm-bootstrap` finishes loading (or during the
    // background deferral window when a zone is already active) so no event is dropped.
    const isSuppressionDoc = doc => Boolean(doc?.flags?.spycraft2?.suppression);
    for (const hook of ["createRegion", "updateRegion", "createChatMessage"]) {
      Hooks.on(hook, doc => {
        if (!fireReady && isSuppressionDoc(doc)) activateFire();
      });
    }
    Hooks.on("renderChatMessageHTML", (card, html) => {
      if (!fireReady && isSuppressionDoc(card)) {
        pendingFireRenders.push([card, html]);
        activateFire();
      }
    });
    Hooks.on("moveToken", (token, movement) => {
      if (!fireReady && (firePromise || needFire)) {
        pendingFireMoves.push([token, movement]);
        activateFire();
      }
    });
    const needReconcile = !gm && gmMissionReconcilePending();
    if (needFire || needReconcile) {
      const runBackground = () => {
        if (needFire) activateFire();
        else loadGMReady().catch(error => console.warn("Field Agent's Handbook | Background GC startup failed", error));
      };
      if (typeof globalThis.requestIdleCallback === "function")
        setTimeout(() => globalThis.requestIdleCallback(runBackground, { timeout: 3000 }), 2500);
      else setTimeout(runBackground, 2500);
    }
  }
});
Hooks.on("updateWorldTime", () => refreshCombatActorData());
Hooks.on("updateCombat", (combat, changed) => {
  if (Object.hasOwn(changed, "round") || Object.hasOwn(changed, "active") || Object.hasOwn(changed, "turn"))
    refreshCombatActorData(combatActors(combat));
});
Hooks.on("deleteCombat", combat => refreshCombatActorData(combatActors(combat)));
// Preserve the character's completed-round clock before leaving a tracked combat.
function detachMentalLeapClocks(combat) {
  for (const actor of periodResourceActors()) {
    if (actor.type !== "agent" || !(actor.system.mentalLeaps ?? []).some(r => r.combatId === combat.id && !r.detached))
      continue;
    if (primaryWriterFor(actor)?.id !== game.user.id || !actor.isOwner) continue;
    actor
      .detachMentalLeapCombat(combat)
      .catch(error => ui.notifications.warn(loc`Mental Leap clock needs review: ${error.message}`));
  }
}
Hooks.on("deleteCombat", detachMentalLeapClocks);
Hooks.on("updateCombat", (combat, changed) => {
  if ((Object.hasOwn(changed, "active") || Object.hasOwn(changed, "round")) && !combat.started)
    detachMentalLeapClocks(combat);
});

Hooks.on("updateCombatant", (combatant, changed) => {
  if (["initiative", "actorId", "tokenId", "sceneId", "group"].some(key => Object.hasOwn(changed, key)))
    refreshCombatActorData(combatActors(combatant.parent));
  else {
    if (changed.flags?.spycraft2?.actions || Object.hasOwn(changed, "flags.spycraft2.actions"))
      renderOpenSheet(combatant.actor);
    renderGCConsole();
  }
});
Hooks.on("createCombatant", combatant => refreshCombatActorData(combatActors(combatant.parent)));
Hooks.on("deleteCombatant", combatant =>
  refreshCombatActorData([...combatActors(combatant.parent), combatant.actor].filter(Boolean))
);

// Team references read actual class levels, so a source's advancement/removal refreshes its recipients.
function refreshFortuneRecipients(source) {
  for (const actor of game.actors ?? [])
    if (actor.type === "agent" && actor.system.fortuneTeammateIds?.includes(source.id)) {
      actor.reset();
      renderOpenSheet(actor);
    }
}
Hooks.on("updateActor", (actor, changed, options) => {
  if (options?.spycraft2Migration) return;
  if (
    (changed.system || Object.keys(changed).some(key => key.startsWith("system."))) &&
    primaryWriterFor(actor)?.id === game.user?.id
  )
    actor
      .refreshCurrentFeatAcquisitions?.()
      .catch(error => console.warn("Field Agent's Handbook | Feat eligibility refresh failed", error));
  if (changed.system?.progression || Object.hasOwn(changed, "system.progression")) refreshFortuneRecipients(actor);
});
Hooks.on("deleteActor", refreshFortuneRecipients);
for (const event of ["createItem", "updateItem", "deleteItem"])
  Hooks.on(event, (item, ...rest) => {
    // A migration writes many items at once and changes no class levels a teammate reads; a resource lock item is
    // transient transaction bookkeeping and never changes feat eligibility or class levels.
    if (isResourceLock(item) || rest.some(arg => arg?.spycraft2Migration)) return;
    if (item.parent?.documentName === "Actor" && primaryWriterFor(item.parent)?.id === game.user?.id)
      item.parent
        .refreshCurrentFeatAcquisitions?.()
        .catch(error => console.warn("Field Agent's Handbook | Feat eligibility refresh failed", error));
    if (item.type === "class" && item.parent?.documentName === "Actor") refreshFortuneRecipients(item.parent);
  });

// A mission's Threat Level and campaign qualities affect derived numbers; refresh sheets when a scene or session starts.
Hooks.on("updateSetting", setting => {
  if (setting.key === "spycraft2.usagePeriods") renderGCConsole();
});

// Toasts are read out by screen readers: "Your turn", "Press again within 3 seconds" and refusals included.
Hooks.once("ready", () => {
  const notes = document.getElementById("notifications");
  if (notes && !notes.hasAttribute("aria-live")) {
    notes.setAttribute("role", "status");
    notes.setAttribute("aria-live", "polite");
  }
});
