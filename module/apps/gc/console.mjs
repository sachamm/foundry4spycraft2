import { requestSkillCheck } from "./request-check.mjs";
import { signed } from "./ui.mjs";
import { startDirectedCheck } from "../directed-checks.mjs";
import { readSetting } from "../../settings.mjs";
import { gcConsoleTips } from "../../rules/surface-tips.mjs";
import { refuse } from "../../error-notices.mjs";
import { systemDialog } from "../dialog-theme.mjs";
import { installToolSearch } from "../tool-search.mjs";
import { installResolutionGuide } from "../resolution-guide.mjs";
/** The GC Console: sidebar tools for the mission record, scene and action dice, combat, Dramatic Conflicts and reference tables. */
import { gcDiceStatus, initializeGCDice, manageGCDice } from "../../services/gc-dice.mjs";
import { antagonistReward, threatLevel, threatBonusActionDice, missionStanding } from "../../rules/gc/mission.mjs";
import { campaignQuality } from "../../rules/gc/campaign.mjs";
import { campaignRuleLines } from "../../rules/campaign-rules.mjs";
import { campaignYear, periodMoney, periodMoneyModifier } from "../../rules/period-money.mjs";
import { standingStatus } from "../../rules/standing.mjs";
import { GC_DATA } from "../../rules/gc-tables.mjs";
import {
  getMission,
  missionEpoch,
  teamActors,
  teamLevels,
  missionXP,
  getSceneState,
  qualitiesInForce,
  currentCampaignEffects,
  fixThreatLevel
} from "./state.mjs";
import { todayWrite } from "./missions/today-writes.mjs";
import { teamTriumph } from "./mission-defaults.mjs";
import * as mission from "./mission.mjs";
import * as spend from "./spend.mjs";
import * as combat from "./combat.mjs";
import { weaponErrorState } from "../../rules/weapon-use.mjs";
import { clearWeaponError } from "../ammunition-use.mjs";
import * as conflicts from "./conflicts.mjs";
import * as organizations from "./organizations.mjs";
import * as tables from "./tables.mjs";
import { addNpcToScene } from "./add-npc.mjs";
import * as turn from "./console-turn.mjs";
import { missionsNextEnabled } from "./missions/gate.mjs";
import { MissionsConsole } from "./missions/console/shell.mjs";
import {
  VIEWS,
  VIEW_SECTIONS,
  applyConsoleButtonTips,
  pinConsoleTurnBar,
  explainUnavailableControls,
  consoleWindowPosition,
  placementMoved,
  consoleView,
  consoleSections,
  effectLabel,
  firstSessionChecklist,
  primaryAction,
  qualityHandling,
  searchOtherViews
} from "./console-view.mjs";
import { npcDamageSaveWithUndo } from "./npc-play.mjs";
import { withUndo } from "../undo.mjs";
import { openGlossary, termMeans } from "../glossary.mjs";
import { pressActorCard, shortcutLabel } from "../keybindings.mjs";
import { combatantName } from "../token-labels.mjs";
import {
  advanceClock,
  advanceClockDialog,
  clockLabel,
  clockSteps,
  openGameClock,
  setClockDateDialog
} from "../game-clock.mjs";
import { countNoun, loc } from "../../i18n.mjs";
import { pendingRequests } from "../gc-relay.mjs";
import { isLeadGM } from "../../writers.mjs";
import { appliedDamageEntries } from "../../rules/damage-application.mjs";
import { narratedCard, narrateReady, openRolls } from "../../rules/narration.mjs";
import { setConditionStatus } from "../../rules/condition-status.mjs";

let lastCardFeedback = null;
const feedbackTurn = combat => (combat?.started ? `${combat.id}:${combat.round}:${combat.combatant?.id}` : "");

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { AbstractSidebarTab } = foundry.applications.sidebar;
const ROMAN = ["I", "II", "III", "IV", "V"];
/** The words a GC types for a console tool that its label does not contain. */
const SEARCH_TERMS = () => ({
  missionReport: loc`xp report experience award earned planned`,
  awardStanding: loc`standing reputation net worth payout reward`,
  recordInfraction: loc`exposure infraction penalty`,
  spendDice: loc`gc dice action dice spend buy`,
  gcDice: loc`gc dice pool starting reset`,
  addNpcToScene: loc`npc place token opponent enemy library compendium import`,
  startMission: loc`begin mission threat level`,
  beginSession: loc`session start reset dice`,
  nextScene: loc`scene new standard npc damage`,
  dramaticOn: loc`dramatic scene`,
  doubleInitiative: loc`dramatic initiative double`,
  mobAttack: loc`mob group attack minions`,
  groupInitiative: loc`initiative roll npc`,
  clockAdvance: loc`time clock date`,
  seasonQualities: loc`season campaign qualities`,
  caliberIncrease: loc`caliber raise`,
  hazards: loc`hazard fire falling poison`,
  npcKnowledge: loc`npc knowledge information`
});
/** Tools a GC looks for here that live somewhere else. */
const SEARCH_ELSEWHERE = () => ({
  [loc`player request requests approve allow`]: loc`Player requests arrive as chat cards with Allow and Refuse.`,
  [loc`disposition attitude`]: loc`Disposition changes come from a social skill check with the NPC targeted.`,
  [loc`condition conditions status effect`]: loc`Conditions go on from the token: right-click it on the map and pick from its status icons.`
});
/**
 * A console action runs once at a time: a second press while it is still working, or its dialog is open, is dropped.
 * A press from the keyboard is remembered before the work starts, so the redraw after a dialog gives the focus back to
 * the same control (or, when the control is gone, to its section) instead of dropping it to the page.
 */
const guard = work => {
  let busy = false;
  return async function (event, target) {
    if (busy) return;
    busy = true;
    if (event?.detail === 0 && this?.element) this._pressed = controlKey(target, this.element);
    // The pressed button says it is working until the step settles, so a slow save does not look like nothing.
    target?.setAttribute?.("aria-busy", "true");
    try {
      await work.call(this, event, target);
    } catch (error) {
      refuse(error.message);
    } finally {
      busy = false;
      target?.removeAttribute?.("aria-busy");
    }
    this.render();
  };
};

/** What an Undo note calls a turn-action step. */
const stepLabel = (kind, name) =>
  kind === "half"
    ? loc`Half action spent: ${name}`
    : kind === "full"
      ? loc`Full action spent: ${name}`
      : loc`Actions given back: ${name}`;

/**
 * The combatant an acting-block button was drawn for, while it is still the one acting. When the turn has moved on
 * (another GC, a player's Delay, a shortcut), nothing is done and the GC is told: returns false.
 */
function actingCombatant(target) {
  const wanted = target?.dataset?.combatant,
    now = combat.actingCombatantFor(game.combat);
  if (!now) {
    ui.notifications.warn(loc`No combatant is acting now; nothing was done.`);
    return false;
  }
  if (wanted && now.id !== wanted) {
    ui.notifications.warn(loc`The turn has moved to ${combatantName(now)}; nothing was done.`);
    return false;
  }
  return now;
}

/** A combatant the NPC Initiative buttons roll for: an NPC no player owns, still in the fight, with no Count yet. */
const npcWithoutCount = c =>
  !Number.isFinite(c.initiative) && c.actor?.type === "npc" && !c.hasPlayerOwner && !c.isDefeated;

/** The tooltip of the NPC Initiative buttons: the NPCs they roll, then the characters left to roll themselves. */
function initiativeTip(combat) {
  const waiting = combat.turns.filter(c => !Number.isFinite(c.initiative) && c.actor && !c.isDefeated),
    count = names => {
      const tally = new Map();
      for (const name of names) tally.set(name, (tally.get(name) ?? 0) + 1);
      return [...tally].map(([name, n]) => (n > 1 ? `${name} ×${n}` : name)).join(", ");
    };
  const npcs = waiting.filter(c => c.actor.type === "npc" && !c.hasPlayerOwner).map(c => c.actor.name),
    others = waiting.filter(c => !(c.actor.type === "npc" && !c.hasPlayerOwner)).map(c => c.name);
  return [
    npcs.length ? loc`Rolls for ${count(npcs)}.` : loc`No NPC is waiting to roll.`,
    others.length ? loc`Rolling from their own sheets: ${count(others)}.` : ""
  ]
    .filter(Boolean)
    .join(" ");
}

const QUALITY_HANDLING = {
  auto: () => loc`applied by the system`,
  partly: () => loc`partly by hand`,
  hand: () => loc`by hand`
};

export const GC_TOOL_DRAG = "spycraft2.gcTool";
/** Whether a console button works from its action alone: one that names a combatant, a row, a view or a field does not. */
export function hotbarTool(button) {
  const data = Object.keys(button?.dataset ?? {}).filter(
    key => !["action", "tooltip", "tooltipDirection"].includes(key)
  );
  // A button that reads a field beside it (the quick Add) has nothing to read from the hotbar.
  if (button?.closest?.(".gc-quick-add")) return false;
  return (
    !!button?.dataset?.action &&
    data.every(key => /^sc2|^search/.test(key)) &&
    !button.disabled &&
    button.getAttribute?.("aria-disabled") !== "true"
  );
}

/**
 * Run one of the console's tools by its action name, as a hotbar macro does: `game.spycraft2.gc.run("spendDice")`.
 * Only tools that need no row or combatant can run this way.
 */
export async function runConsoleTool(action) {
  if (!game.user?.isGM) return refuse(loc`The GC Console is for the Game Control.`);
  const handler = GCConsole.DEFAULT_OPTIONS.actions[action];
  if (typeof handler !== "function") return refuse(loc`The GC Console has no tool called ${action}.`);
  const target = globalThis.document?.createElement?.("button") ?? {
    dataset: {},
    setAttribute() {},
    removeAttribute() {}
  };
  target.dataset.action = action;
  return handler.call(ui.gc, { detail: 1 }, target);
}

export class GCConsole extends HandlebarsApplicationMixin(AbstractSidebarTab) {
  static tabName = "gc";

  static DEFAULT_OPTIONS = {
    classes: ["spycraft2", "gc-console"],
    // One column of controls needs no more width than this, and a narrower window leaves the map in view.
    position: { width: 480, height: 800 },
    window: {
      get title() {
        return loc`GC Console`;
      },
      resizable: true
    },
    actions: {
      editMission: guard(() => mission.editMission()),
      startMission: guard(() => mission.startMission()),
      endMission: guard(() => mission.endMission()),
      resumeMission: guard(() => mission.resumeMission()),
      planNextMission: guard(() => mission.planNextMission()),
      missionDrafts: guard(() => mission.missionDrafts()),
      clearMission: guard(async () => {
        if (
          await systemDialog.confirm({
            window: { title: loc`Clear the mission record` },
            content: `<p class="bad">${loc`This cannot be undone.`}</p><p>${loc`Remove every objective, complication and antagonist from the mission? To keep a copy, use Plan the next mission once it ends (it files a journal entry).`}</p>`,
            yes: { label: loc`Clear the record`, default: false },
            no: { label: loc`Cancel`, default: true }
          })
        )
          await mission.endMission({ clear: true });
      }),
      recalculateTL: guard(async () => {
        const before = getMission().threatLevel,
          result = await fixThreatLevel();
        ui.notifications.info(
          result.value === before
            ? loc`Threat Level unchanged at ${result.value}.`
            : loc`Threat Level ${before ?? "—"} → ${result.value}.`
        );
        return result;
      }),
      addObjective: guard(() => mission.addObjective()),
      pasteObjectives: guard(() => mission.pasteObjectives()),
      // The inline field under the list: Enter or Add saves what is typed, and the field empties for the next one.
      quickObjective: guard(async function (event, target) {
        const field = target.closest(".gc-quick-add")?.querySelector("input[name='quickObjective']");
        // The field, not the Add button that Enter clicks, keeps the keyboard for the next objective.
        if (event?.detail === 0) this._pressed = { quick: true };
        if (!field?.value.trim()) return field?.focus();
        const text = field.value;
        field.value = "";
        // Nothing saved, or the save failed: the words go back, unless something new was typed meanwhile.
        const giveBack = () => {
          const now = this.element?.querySelector("input[name='quickObjective']") ?? field;
          if (!now.value) now.value = text;
        };
        let added;
        try {
          added = await mission.addObjectiveLines(text);
        } catch (error) {
          giveBack();
          throw error;
        }
        if (!added) giveBack();
      }),
      addAntagonist: guard(() => mission.addAntagonist()),
      addNpcToScene: guard(() => addNpcToScene()),
      requestCheck: guard(() => requestSkillCheck()),
      directedCheck: guard(() => startDirectedCheck()),
      // The turn controls also live here, so running NPC turns does not mean flipping to the Combat tab.
      previousTurn: guard(() => combat.stepBackTurn(game.combat)),
      nextTurn: guard(() => {
        if (!game.combat?.started) return game.combat?.startCombat();
        return turn.nextTurnAllowed(game.combat) ? game.combat.nextTurn({ spycraft2Checked: true }) : null;
      }),
      consoleWindow: guard(() => openGCConsole({ window: true })),
      addComplication: guard(() => mission.addComplication()),
      editObjective: guard((event, target) => mission.editObjective(target.dataset.key)),
      editAntagonist: guard((event, target) => mission.editAntagonist(target.dataset.key)),
      editOtherComplication: guard((event, target) => mission.editOtherComplication(target.dataset.key)),
      entry: guard((event, target) =>
        mission.changeEntry(target.dataset.list, target.dataset.key, target.dataset.change, { notify: true })
      ),
      recordInfraction: guard(() => mission.recordInfraction()),
      removeInfraction: guard((event, target) => mission.removeInfraction(target.dataset.id)),
      sessionDice: guard(() => mission.applySessionDiceAdjustments()),
      missionReport: guard((event, target) => mission.missionReport({ planned: target.dataset.planned === "true" })),
      awardStanding: guard(() => mission.awardStanding()),
      seasonQualities: guard(() => mission.editSeasonQualities()),
      caliberIncrease: guard(() => spend.recordCaliberIncrease(getMission().caliber + 1)),
      sceneAdvance: guard(() => mission.correctSceneCount()),
      gcDice: guard(() => {
        const m = getMission();
        return manageGCDice({ playersPresent: teamActors(m).length, caliber: m.caliber });
      }),
      beginSession: guard(async () => {
        if (!(await mission.beginSession())) return;
        const dice = gcDiceStatus();
        ui.notifications.info(
          loc`Session begun: the GC has ${dice.value} ${countNoun(dice.value, loc`action die`, loc`action dice`)}, and every agent's action dice and session abilities are reset.`
        );
      }),
      nextScene: guard(async () => {
        if (!(await mission.nextScene())) return;
        const m = getMission();
        ui.notifications.info(
          m.active
            ? loc`Scene ${(m.scenesPlayed ?? 0) + 1} begun: scene abilities are back and standard NPCs' damage is cleared.`
            : loc`New scene begun: scene abilities are back and standard NPCs' damage is cleared.`
        );
      }),
      refitDice: guard(async () => {
        const status = gcDiceStatus(),
          m = getMission();
        if (status.lastReason !== "Session start")
          return refuse(loc`A die has moved since the session began. Use Adjust pool instead.`);
        const pool = await initializeGCDice({
          playersPresent: status.playersPresent,
          caliber: m.caliber,
          replaceExisting: true
        });
        ui.notifications.info(loc`GC action dice reset to ${pool.value} for Caliber ${m.caliber}.`);
      }),
      spendDice: guard(() => spend.spendGCDice()),
      actingSpendDice: guard((event, target) => {
        const acting = actingCombatant(target);
        if (acting === false) return null;
        return spend.spendGCDice({ preferActor: acting?.actor ?? null });
      }),
      dramaticOn: guard(async () => {
        if (await spend.startDramaticScene(game.combat))
          ui.notifications.info(loc`This scene is now dramatic. The details are in chat.`);
      }),
      dramaticOff: guard(async () => {
        if (await spend.setDramaticScene(false)) ui.notifications.info(loc`This scene is back to standard.`);
      }),
      doubleInitiative: guard(() => spend.doubleOpponentInitiative()),
      fluidEvent: guard(() => combat.fluidEventDialog()),
      jointAction: guard(() => combat.jointActionDialog()),
      groupInitiative: guard((event, target) =>
        combat.rollGroupInitiative(game.combat, { single: target.dataset.single === "true" })
      ),
      surprise: guard(() => combat.surpriseRoundDialog()),
      fightAddSelected: guard(() => combat.addSelectedToFight()),
      openControls: guard(() => {
        const Controls = foundry.applications?.sidebar?.apps?.ControlsConfig;
        return Controls
          ? new Controls().render({ force: true })
          : refuse(loc`Open Configure Controls from Game Settings.`);
      }),
      fightEnd: guard(() => combat.endFight(undefined, { waitingDamage: turn.waitingDamageInFight })),
      combatReference: guard(() => combat.combatReferenceDialog()),
      // A readied action goes off on somebody else's turn, so its button sits with the order, not the acting block.
      triggerReadied: guard(async function (event, target) {
        const readied = game.combat?.combatants?.get(target.dataset.id);
        if (!readied?.flags?.spycraft2?.readied) return null;
        const result = await withUndo([readied.actor], loc`Readied action triggered: ${combatantName(readied)}`, () =>
          combat.triggerReadied(readied)
        );
        // The readied character acts now: the map, the Console and (for the GC's own characters) the sheet turn to it.
        if (result) {
          if (this) this._focusRow = readied.id;
        }
        return result;
      }),
      openCombatant: guard((event, target) =>
        turn.openCombatant(game.combat, target.dataset.id, { sheet: target.dataset.sheet === "true" || event.shiftKey })
      ),
      // Each acting button carries the combatant it was drawn for; a turn that has moved since is not acted on.
      actingAttack: guard((event, target) => {
        const acting = actingCombatant(target);
        return acting && turn.attackWith(acting.actor, target.dataset.id, event, acting);
      }),
      // A weapon's jam or drop is cleared from the console: the recovery's action is spent from the turn first.
      actingClearError: guard(async (event, target) => {
        const acting = actingCombatant(target);
        const item = acting?.actor?.items?.get?.(target.dataset.id);
        const state = weaponErrorState(item?.system);
        if (!item || !state?.recovery) return null;
        // Checked before anything is spent, so a recovery the turn cannot pay for leaves the turn and weapon as they were.
        const out = turn.recoveryUnaffordable(
          state.cost,
          combat.triggeredReadied(acting) ? 1 : combat.halfActionsLeft(acting),
          state.recovery
        );
        if (out) return refuse(out);
        if (!state.cost) return clearWeaponError(item);
        // The action and the weapon change are one step, undone together.
        return withUndo([acting.actor, item], loc`${state.recovery}: ${item.name}`, async () => {
          // Another client may have changed the weapon while the action was spent: a different state is not cleared.
          if (weaponErrorState(item.system)?.label !== state.label)
            return refuse(loc`The weapon's state changed. Review its row and try again.`);
          if (!(await combat.spendTurnAction(acting, state.cost))) return null;
          if (weaponErrorState(item.system)?.label !== state.label)
            return refuse(loc`The weapon's state changed. Review its row and try again.`);
          await item.update({ "system.errorState": "", "system.errorStateByRoll": "" });
          return state;
        });
      }),
      actingSpend: guard(async (event, target) => {
        const acting = actingCombatant(target);
        if (!acting) return null;
        const kind = target.dataset.kind;
        const result = await withUndo([acting.actor], stepLabel(kind, combatantName(acting)), () =>
          combat.spendTurnAction(acting, kind)
        );
        if (result && target.dataset.kind === "reset")
          ui.notifications.info(loc`${combatantName(acting)} has this turn's actions back.`);
        return result;
      }),
      actingDamageSave: guard((event, target) => {
        const acting = actingCombatant(target);
        return acting && npcDamageSaveWithUndo(acting.actor);
      }),
      actingClearCondition: guard((event, target) => {
        const acting = actingCombatant(target),
          id = target.dataset.condition,
          actor = acting?.actor;
        if (!actor || !id || !actor.statuses?.has(id)) return null;
        const name = target.dataset.name || id;
        return withUndo([actor], loc`Remove ${name}: ${combatantName(acting)}`, () =>
          setConditionStatus(actor, id, false, { label: name })
        );
      }),
      actingDelay: guard((event, target) => {
        const acting = actingCombatant(target);
        return (
          acting &&
          withUndo([acting.actor], loc`Delay: ${combatantName(acting)}`, () => combat.delayCombatant(acting), {
            combatTurn: { combat: acting.parent?.id, combatant: acting.id, round: acting.parent?.round }
          })
        );
      }),
      actingReady: guard((event, target) => {
        const acting = actingCombatant(target);
        return (
          acting &&
          withUndo([acting.actor], loc`Ready an action: ${combatantName(acting)}`, () => combat.readyCombatant(acting))
        );
      }),
      actingOutcome: guard((event, target) => {
        const acting = actingCombatant(target);
        return acting && turn.actingOutcome(acting.actor, target.dataset.step);
      }),
      cardNextStep: guard((event, target) => {
        const acting = actingCombatant(target);
        if (!acting) return null;
        // The button names a damage card waiting to be applied: that card is pressed, even when a later card of the
        // same turn (a burst's next hit) is the newest.
        const waiting = turn.pendingDamageCard?.(acting)?.card;
        if (waiting) {
          const button = [...document.querySelectorAll(`[data-message-id="${CSS.escape(waiting.id)}"]`)]
            .flatMap(node => [...node.querySelectorAll("button.sc2-primary-action[data-roll-control]")])
            .find(candidate => !candidate.disabled);
          if (button) {
            button.closest("[data-message-id]")?.scrollIntoView?.({ block: "nearest" });
            button.click();
            return true;
          }
        }
        return pressActorCard(acting, "button.sc2-primary-action[data-roll-control]");
      }),
      mobAttack: guard((event, target) => turn.mobAttackDialog(game.combat, target.dataset.key)),
      // An open roll's card is brought into view in the chat log.
      showOpenRoll: guard((event, target) => showOpenRoll(target.dataset.messageId)),
      // Every roll its player has marked done, and that asks nothing more, is narrated at once.
      narrateDoneRolls: guard(() => narrateDoneRolls()),
      openGlossary: guard(() => openGlossary()),
      openSystemSettings: guard(() => game.settings.sheet?.render?.(true)),
      consoleView: guard((event, target) => rememberView(target.dataset.view, viewState())),
      startConflict: guard(() => conflicts.startConflictDialog()),
      addOrganization: guard(() => organizations.editOrganization()),
      editOrganization: guard((event, target) => organizations.editOrganization(target.dataset.id)),
      organizationCard: guard((event, target) => organizations.organizationCard(target.dataset.id)),
      removeOrganization: guard((event, target) => organizations.removeOrganization(target.dataset.id)),
      openOrganizationNpc: guard(async (event, target) => (await fromUuid(target.dataset.uuid))?.sheet?.render(true)),
      unlinkOrganizationNpc: guard((event, target) =>
        organizations.unlinkOrganizationNpc(target.dataset.id, target.dataset.uuid)
      ),
      advanceConflict: guard((event, target) => conflicts.advanceConflict(target.dataset.id)),
      manageConflict: guard((event, target) => conflicts.manageConflict(target.dataset.id)),
      clockStep: guard((event, target) => advanceClock(Number(target.dataset.seconds))),
      clockAdvance: guard(() => advanceClockDialog()),
      clockDate: guard(() => setClockDateDialog()),
      clockOpen: guard(() => openGameClock()),
      securityDevice: guard(() => tables.securityDeviceDialog()),
      hazards: guard(() => tables.hazardLookupDialog()),
      events: guard(() => tables.eventReferenceDialog()),
      possessions: guard(() => tables.randomPossessionsDialog()),
      npcKnowledge: guard(() => tables.npcKnowledgeDialog())
    }
  };

  static PARTS = {
    main: {
      template: "systems/spycraft2/templates/apps/gc-console.hbs",
      templates: [
        "systems/spycraft2/templates/apps/gc-console-combat.hbs",
        "systems/spycraft2/templates/apps/gc-console-session.hbs"
      ],
      scrollable: [""]
    }
  };

  _canRender(options) {
    if (!game.user.isGM) return false;
    return super._canRender(options);
  }

  async _prepareContext(options) {
    return { ...(await super._prepareContext(options)), ...consoleContext(), windowed: !!this.isPopout };
  }

  /** What the GC was looking at, kept across a redraw: the scroll position, the focused control and open sub-lists. */
  _preRender(context, options) {
    // The row under the pointer is about to be replaced: its token is not left lit on the map.
    this._clearHover();
    this._kept = captureConsoleState(this.element);
    // A keyboard press that opened a dialog left the focus on the page; the pressed control gets it back.
    if (this._kept && this._pressed && !this._kept.focus) this._kept.focus = this._pressed;
    this._pressed = null;
    return super._preRender?.(context, options);
  }

  _onRender(context, options) {
    super._onRender(context, options);
    applyConsoleButtonTips(this.element);
    pinConsoleTurnBar(this.element);
    explainUnavailableControls(this.element);
    // A tooltip left up from before the redraw would sit over whatever is drawn in its place.
    globalThis.game?.tooltip?.deactivate?.();
    // A tool that needs nothing but its own press can be dragged to the hotbar, where it becomes a macro.
    for (const tool of this.element.querySelectorAll("button[data-action]")) {
      if (!hotbarTool(tool) || tool.draggable) continue;
      tool.draggable = true;
      tool.addEventListener("dragstart", event => {
        event.dataTransfer?.setData(
          "text/plain",
          JSON.stringify({ type: GC_TOOL_DRAG, action: tool.dataset.action, name: tool.textContent.trim() })
        );
      });
    }
    // The main button leads its row on screen, so it leads in the markup too and the keyboard reaches it first.
    for (const primary of this.element.querySelectorAll(".controls > button.gc-primary"))
      if (primary.parentElement.firstElementChild !== primary) primary.parentElement.prepend(primary);
    for (const details of this.element.querySelectorAll("details.gc-section[data-section]")) {
      const key = details.dataset.section,
        initial = context.sections?.[key]?.open;
      // Rendering an open section fires a toggle too; only a change from what was drawn is the GC's choice.
      details.addEventListener("toggle", () => {
        if (details.dataset.toolSearchActive === "true" || details.dataset.searchOpen === String(details.open)) return;
        delete details.dataset.searchOpen;
        if (details.open === initial && !storedSections()[key]) return;
        rememberSection(key, details.dataset.state, details.open);
      });
    }
    // Combat rows follow the tracker: a double press opens the sheet, and the pointer over a row lights its token.
    for (const row of this.element.querySelectorAll('.gc-combat-rows [data-action="openCombatant"]')) {
      row.addEventListener("dblclick", () => turn.openCombatant(game.combat, row.dataset.id, { sheet: true }));
      row.addEventListener("pointerenter", () => {
        this._hovered = row.dataset.id;
        turn.hoverCombatant(game.combat, row.dataset.id, true);
      });
      row.addEventListener("pointerleave", () => this._clearHover());
    }
    const quick = this.element.querySelector("input[name='quickObjective']");
    quick?.addEventListener("keydown", event => {
      if (event.key !== "Enter" || event.isComposing) return;
      event.preventDefault();
      quick.closest(".gc-quick-add")?.querySelector("[data-action='quickObjective']")?.click();
    });
    this._wireActorDrops();
    this._announceTurn(context);
    // Each view keeps its own open and closed sections: a search ends on the view's own state, not another's.
    this._search ??= {};
    installToolSearch(
      this.element,
      "details.gc-section",
      loc`Find a GC tool`,
      (this._search[context.view ?? "all"] ??= {}),
      {
        terms: SEARCH_TERMS(),
        elsewhere: { ...SEARCH_ELSEWHERE(), ...searchOtherViews(context.view) },
        // During a fight the Combat section leads the console, so the search box stays with the sections after it.
        before: context.combat
          ? (this.element.querySelector('details.gc-section:not([data-section="combat"])') ?? undefined)
          : undefined
      }
    );
    // The guide is reading for a quiet moment: during a fight it goes to the end, out of the way of the turn.
    installResolutionGuide(this.element.querySelector(".gc-console-body"), "gc", { append: !!context.combat });
    // A fight just ended: the Console goes back to the top, where the view switch and the next step are, and a
    // keyboard user's focus goes to the view now shown rather than to a heading further down.
    const fightEnded = this._hadFight && !context.combat;
    this._hadFight = !!context.combat;
    if (fightEnded && this._kept) {
      this._kept.scrollTop = 0;
      const shown = this.element.querySelector('[data-action="consoleView"][aria-pressed="true"]');
      if (this._kept.focus && shown) this._kept.focus = controlKey(shown, this.element);
    }
    restoreConsoleState(this.element, this._kept);
    this._kept = null;
    // A readied action that went off: the Console shows that character's row, with the focus on it.
    if (this._focusRow) {
      const row = this.element.querySelector(
        `.gc-combat-rows [data-action="openCombatant"][data-id="${CSS.escape(this._focusRow)}"]`
      );
      this._focusRow = null;
      row?.focus?.({ preventScroll: true });
      row?.scrollIntoView?.({ block: "nearest" });
    }
  }

  _clearHover() {
    if (this._hovered) turn.hoverCombatant(game.combat, this._hovered, false);
    this._hovered = null;
  }

  async close(options) {
    // Escape closes what is on top (a token HUD, a dialog) and then every window: the console in its own window is
    // the GC's standing tool and stays; its X closes it.
    if (options?.closeKey && this.isPopout) return this;
    this._clearHover();
    return super.close(options);
  }

  /** The window's place is kept as it moves, so a reload or a crash does not lose it. */
  _onPosition(position) {
    super._onPosition?.(position);
    if (!this.isPopout || !game.user?.isGM) return;
    clearTimeout(this._positionTimer);
    this._positionTimer = setTimeout(() => rememberPlacement(this), 400);
  }

  /**
   * Say a new turn, or a change in who is still to roll Initiative, once, politely, from a region the redraw leaves in place: the status strip is drawn afresh each
   * time, so a screen reader would hear all of it, or nothing, on every redraw.
   */
  _announceTurn(context) {
    let live = this.element.querySelector(":scope > .gc-live");
    if (!live) {
      live = document.createElement("p");
      live.className = "gc-live sc2-visually-hidden";
      live.setAttribute("aria-live", "polite");
      this.element.append(live);
    }
    // With the console both in the sidebar and in its own window, only the window speaks.
    const speaks = this.isPopout || !this.popout?.rendered;
    const combat = speaks ? context.combat : null;
    const acting = combat?.started ? combat.acting : null;
    // Before the fight begins, the Initiative rolls are what changes: say who is still to roll, and when all have.
    const waiting = combat && !combat.started && Number.isFinite(combat.unrolled) ? combat.unrolled : null;
    const turn = acting
      ? loc`Round ${combat.round}: ${combatantName(acting)}'s turn.`
      : waiting === null
        ? ""
        : waiting
          ? loc`Still to roll Initiative: ${combat.unrolledNames}.`
          : loc`Every combatant has an Initiative Count.`;
    const requests = speaks ? (context.status?.requests ?? 0) : 0,
      asking =
        requests === 1 ? loc`1 player request waiting.` : requests ? loc`${requests} player requests waiting.` : "";
    const text = [turn, asking].filter(Boolean).join(" ");
    if (live.textContent !== text) live.textContent = text;
  }

  /**
   * An NPC dragged from the Actors directory or a compendium: dropped on Antagonists it is recorded for XP, dropped
   * anywhere else it opens Add NPC to scene with that NPC chosen. Both open their dialog, so nothing happens unasked.
   */
  _wireActorDrops() {
    const body = this.element.querySelector(".gc-console-body");
    if (!body) return;
    // While something is dragged over the console, the place it would go says what a drop there does.
    const mark = target => {
      const section = target?.closest?.("details[data-section]")?.dataset.section;
      body.dataset.dropAction =
        section === "antagonists"
          ? "record"
          : section === "organizations" && target.closest?.("[data-organization]")
            ? "link"
            : "place";
    };
    body.addEventListener("dragover", event => {
      if (![...(event.dataTransfer?.types ?? [])].includes("text/plain")) return;
      event.preventDefault();
      mark(event.target);
    });
    body.addEventListener("dragleave", event => {
      if (!body.contains(event.relatedTarget)) delete body.dataset.dropAction;
    });
    body.addEventListener("drop", async event => {
      let data;
      try {
        data = JSON.parse(event.dataTransfer?.getData("text/plain") || "null");
      } catch {
        return;
      }
      delete body.dataset.dropAction;
      if (data?.type !== "Actor" || !data.uuid) return;
      event.preventDefault();
      const actor = await fromUuid(data.uuid);
      if (actor?.type !== "npc") return refuse(loc`Only an NPC can be dropped on the GC Console.`);
      const section = event.target?.closest?.("details[data-section]")?.dataset.section,
        organization = event.target?.closest?.("[data-organization]")?.dataset.organization;
      try {
        if (section === "antagonists") await mission.addAntagonist({ uuid: actor.uuid, dropped: actor });
        else if (section === "organizations" && organization)
          await organizations.linkOrganizationNpc(organization, actor);
        else await addNpcToScene({ uuid: actor.uuid });
      } catch (error) {
        ui.notifications.warn(error.message);
      }
      this.render();
    });
  }

  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    if (!this.isPopout) game.spycraft2.gc.console = this;
  }
}

/** The first two weapons carry their keys (Alt+1, Alt+2), in the tooltip and for assistive technology. */
function withWeaponKeys(acting) {
  if (!acting?.weapons) return acting;
  acting.weapons = acting.weapons.map((weapon, index) => {
    const key = acting.npc && index < 2 ? shortcutLabel(`actingWeapon${index + 1}`) : "",
      hint = game.i18n.localize("SPYCRAFT.Console.AttackHint");
    // A jammed or dropped weapon keeps its own reason: the attack does not open until it is recovered.
    if (weapon.errorLabel) return { ...weapon, key };
    return { ...weapon, key, tip: key ? `${hint} (${key})` : hint };
  });
  return acting;
}

/** How a control is found again after a redraw: its action and the data that tells it from its neighbours. */
const SAME = ["action", "list", "key", "change", "id", "view", "kind", "seconds", "single", "planned"];
const twins = (root, wanted) =>
  [...(root?.querySelectorAll?.(`[data-action="${wanted.action}"]`) ?? [])].filter(element =>
    SAME.every(name => element.dataset[name] === wanted[name])
  );
const controlKey = (element, root = null) => {
  if (!element?.dataset) return null;
  if (element.matches?.(".sc2-tool-search input")) return { search: true };
  if (element.matches?.("input[name='quickObjective']")) return { quick: true };
  // A section heading has no action of its own: it is found again by its section.
  if (element.matches?.("summary")) {
    const section = element.closest?.("details[data-section]")?.dataset.section;
    return section ? { section } : null;
  }
  const { action, list, key, change, id, view, kind, seconds, single, planned } = element.dataset;
  if (!action) return null;
  const wanted = { action, list, key, change, id, view, kind, seconds, single, planned };
  // The same action can stand in two places (the acting block and the list): the place is kept too. When the
  // control is gone after the redraw (a removed row), the focus goes to its section's heading.
  return {
    ...wanted,
    nth: Math.max(0, twins(root, wanted).indexOf(element)),
    // Its place among the same buttons of other rows: after a Remove, the next row's button takes that place.
    row: list ? siblings(root, wanted).indexOf(element) : -1,
    section: element.closest?.("details[data-section]")?.dataset.section ?? null,
    // A first-session step: after a redraw the list's own next step takes the focus, not a same-named button.
    step: !!element.closest?.(".gc-checklist, .gc-checklist-next")
  };
};
/** The same button on every row of one mission list (Remove, Done…), whatever the row. */
const siblings = (root, wanted) =>
  [...(root?.querySelectorAll?.(`[data-action="${wanted.action}"]`) ?? [])].filter(
    element => element.dataset.list === wanted.list && element.dataset.change === wanted.change
  );

/** Read the parts of the console's state that a redraw would otherwise drop. */
export function captureConsoleState(root) {
  if (!root?.querySelector) return null;
  const scroller = root.matches?.(".gc-console-body") ? root : root.querySelector(".gc-console-body");
  const scrolled = [root, scroller, scroller?.parentElement].find(element => element?.scrollTop > 0);
  // Only focus that the keyboard put there is given back: a button clicked with the mouse lets go of it, so the
  // shortcuts keep working.
  const focused = root.contains?.(document.activeElement) ? document.activeElement : null,
    active = focused?.matches?.(":focus-visible") ? focused : null;
  return {
    scrollTop: scrolled?.scrollTop ?? 0,
    focus: controlKey(active, root),
    selection: active?.matches?.("input") ? [active.selectionStart, active.selectionEnd] : null,
    // Kept by their summary's words, so a list that is drawn or left out does not shift the others.
    more: [...root.querySelectorAll("details.gc-more")].filter(details => details.open).map(moreKey),
    // An objective half typed in the inline field survives a redraw from a fight or a setting change.
    draft: root.querySelector("input[name='quickObjective']")?.value ?? ""
  };
}

const moreKey = details =>
  `${details.closest?.("[data-section]")?.dataset?.section ?? ""}:${details.querySelector("summary")?.textContent?.trim() ?? ""}`;

/** After a row went away, the same button on the row that took its place, else on the row before it. */
function nextRow(root, focus) {
  if (!(focus.row >= 0)) return null;
  const rows = siblings(root, focus);
  return rows[focus.row] ?? rows[focus.row - 1] ?? null;
}

/**
 * An antagonist row's name: the one recorded, or, when the placed copy it was recorded from has since been renamed,
 * that new name with the recorded one after it ("Captain Orlov (Commando)"), so the GC finds the named NPC (XG6-02).
 * Only a change from the actor's name at recording counts, so a name the GC typed for the row shows as typed until
 * the NPC itself is renamed. A placed copy's name is its token's.
 */
export function antagonistLabel(entry, actor) {
  const recorded = String(entry?.name ?? "");
  const now = String(mission.placedName(actor) ?? "").trim();
  const then = String(entry?.actorName ?? "").trim();
  const renamed = !!now && !!then && now !== then && now !== recorded;
  return renamed && recorded ? `${now} (${recorded})` : recorded || now;
}

/** The actor an antagonist row was recorded from, if it is still there. */
function recordedActor(uuid) {
  if (!uuid) return null;
  try {
    return globalThis.fromUuidSync?.(uuid) ?? null;
  } catch {
    return null;
  }
}

/**
 * The pressed step's own button in the first-session list after a redraw: an enabled copy inside the list, the one
 * in the same place among the copies when there are several (B-506).
 */
export function checklistCopy(same, nth = 0) {
  const usable = same.filter(copy => !copy.disabled);
  const inList = usable.filter(copy => copy.closest?.(".gc-checklist, .gc-checklist-next"));
  if (!inList.length) return null;
  const placed = same[nth];
  return inList.includes(placed) ? placed : inList[0];
}

/** Put the kept state back onto a freshly drawn console. */
export function restoreConsoleState(root, kept) {
  if (!root?.querySelector || !kept) return;
  const draftField = kept.draft ? root.querySelector("input[name='quickObjective']") : null;
  if (draftField && !draftField.value) draftField.value = kept.draft;
  for (const details of root.querySelectorAll("details.gc-more"))
    if (kept.more?.includes(moreKey(details))) details.open = true;
  if (kept.focus) {
    const same = kept.focus.action ? twins(root, kept.focus) : [];
    const heading = kept.focus.section
      ? root.querySelector(`details[data-section="${kept.focus.section}"] > summary`)
      : null;
    const target = kept.focus.search
      ? root.querySelector(".sc2-tool-search input")
      : kept.focus.quick
        ? root.querySelector("input[name='quickObjective']")
        : kept.focus.step
          ? (checklistCopy(same, kept.focus.nth) ??
            root.querySelector(
              '.gc-checklist li[aria-current="step"] button:not([disabled]), .gc-checklist-next button:not([disabled])'
            ) ??
            same.find(copy => !copy.disabled) ??
            heading)
          : kept.focus.action
            ? (same[kept.focus.nth ?? 0] ?? same[0] ?? nextRow(root, kept.focus) ?? heading)
            : heading;
    // An open dialog owns the keyboard: the redrawn Console does not take the focus from it (a second Enter would
    // press the Console's button again instead of answering the dialog).
    const dialog = [...(root.ownerDocument?.querySelectorAll?.(".application.dialog, dialog[open]") ?? [])].at(-1);
    if (!dialog || dialog.contains(root)) target?.focus?.({ preventScroll: true });
    if (kept.selection && target?.setSelectionRange)
      try {
        target.setSelectionRange(...kept.selection);
      } catch {
        /* a field that holds no text selection */
      }
  }
  if (kept.scrollTop > 0) {
    const scroller = root.matches?.(".gc-console-body") ? root : root.querySelector(".gc-console-body");
    for (const element of [root, scroller, scroller?.parentElement])
      if (element && element.scrollHeight > element.clientHeight) element.scrollTop = kept.scrollTop;
  }
}

const VIEW_SETTING = "gcConsoleView";
/** The state the view choice belongs to: a choice made while planning does not hold once a fight is on. */
const viewState = () => {
  const m = getMission();
  return game.combat ? "combat" : m.active ? "active" : m.ended ? "ended" : "planning";
};
/** What the choice was made in: this fight, or this mission outside a fight. It does not hold in the next one. */
const viewKey = () => game.combat?.id ?? missionEpoch();
function rememberView(view, state) {
  if (!VIEWS.includes(view)) return null;
  return game.settings.set("spycraft2", VIEW_SETTING, { view, state, key: viewKey() });
}
const SECTION_SETTING = "gcConsoleSections";
function storedSections() {
  return readSetting(SECTION_SETTING, {}) ?? {};
}
function rememberSection(section, state, open) {
  const stored = { ...storedSections(), [section]: { state, open } };
  return game.settings.set("spycraft2", SECTION_SETTING, stored);
}

/** A tooltip with its shortcut, when one is bound: "Ends this turn (Alt+N)". */
const withKey = (text, id) => {
  const key = shortcutLabel(id);
  return key ? `${text} (${key})` : text;
};

/** A clock time for "Session begun 19:42", in the GC's own locale. */
const timeOfDay = stamp => {
  try {
    return new Date(stamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
};

export { consoleView, consoleSections, firstSessionChecklist, primaryAction };

/** Everything the console shows, as plain data (also used by tests). */
export function consoleContext() {
  const m = getMission(),
    team = teamActors(m),
    levels = teamLevels(m),
    live = threatLevel(m, levels);
  const tl = m.active && m.threatLevel ? m.threatLevel : live.value;
  const earned = missionXP(),
    planned = missionXP({ planned: true }),
    standing = missionStanding(m),
    dice = gcDiceStatus(),
    scene = getSceneState();
  const qualities = qualitiesInForce(),
    { effects, conflicts: effectConflicts } = currentCampaignEffects();
  const named = (list, find) =>
    (list ?? []).map(entry => ({
      ...entry,
      key: entry.key ?? entry.id,
      name: entry.name ?? find?.(entry.id) ?? entry.id
    }));
  const T = GC_DATA.tables,
    combatNow = game.combat ?? null,
    conflictList = conflicts.conflictRows();
  const state = combatNow ? "combat" : m.active ? "active" : m.ended ? "ended" : "planning",
    view = consoleView(state, readSetting(VIEW_SETTING, null), viewKey());
  const acting = withWeaponKeys(turn.actingBlock(combatNow)),
    started = !!combatNow?.started,
    // Only receipts for the agents on the team now: one who left does not stand in for one who joined.
    paid = team.filter(actor => m.standingPaid?.[actor.id]).length;
  const checklist = firstSessionChecklist({
    mission: m,
    diceCurrent: dice.current,
    // Made and placed: an NPC's token on some scene, not only an NPC in the Actors list.
    npcActors: [...(game.scenes ?? [])].some(scene =>
      [...(scene.tokens ?? [])].some(
        token => token.actor?.type === "npc" || game.actors?.get?.(token.actorId)?.type === "npc"
      )
    )
      ? 1
      : 0,
    // A fight that has begun, read from the world (another GC's counts too); a played scene alone is not a fight.
    combatSeen: readSetting("gcFirstCombatSeen", false) === true || [...(game.combats ?? [])].some(c => c.started)
  });
  // Done once is done for good: a new mission or session does not bring the list back.
  // The checklist's own Start mission button stands in for the plain one only while the checklist is shown.
  if (readSetting("gcFirstSessionDone", false)) Object.assign(checklist, { complete: true, startIsNext: false });
  else if (checklist.complete && game.user?.isGM)
    Promise.resolve(game.settings.set("spycraft2", "gcFirstSessionDone", true)).catch(() => {});
  // The session's own starting number, once begun: what it was set up with, not what the team would give now.
  const starting =
      dice.current && Number.isSafeInteger(dice.playersPresent)
        ? dice.playersPresent + 2 * (Number(dice.caliber) || m.caliber)
        : team.length + 2 * m.caliber,
    sessionAt = dice.current && dice.startedAt ? timeOfDay(dice.startedAt) : "";
  return {
    primary: primaryAction({
      view,
      checklistShown: view === "prep" && !checklist.complete,
      missionActive: !!m.active,
      missionEnded: !!m.ended,
      diceCurrent: !!dice.current,
      settled: !!m.reportPosted && team.length > 0 && paid >= team.length,
      combat: combatNow ? { started, npcUnrolled: combatNow.turns.filter(npcWithoutCount).length } : null
    }),
    session: {
      begun: !!dice.current,
      at: sessionAt
    },
    cardFeedback: lastCardFeedback?.turn === feedbackTurn(combatNow) ? lastCardFeedback.text : "",
    // Each tooltip says what the button changes, then its key, so the shortcuts are learnt where they are used.
    tips: {
      nextTurn: withKey(loc`Ends this turn and moves to the next combatant`, "nextTurn"),
      previousTurn: withKey(loc`Steps the fight back one turn`, "previousTurn"),
      spendDice: withKey(loc`Opens Spend dice with the acting NPC chosen`, "spendDice"),
      spendDiceAny: withKey(loc`Opens Spend dice: choose what the GC action dice buy and for whom`, "spendDice"),
      cardNextStep: withKey(
        loc`Their newest chat card: presses its main button (Roll damage, Apply) and says which. With none waiting, it presses your own newest card`,
        "cardPrimary"
      )
    },
    shortcuts: Object.fromEntries(
      [
        "nextTurn",
        "previousTurn",
        "cardPrimary",
        "gcConsole",
        "gcBoost",
        "activeSheet",
        "spendDice",
        "mobAttack",
        "actingWeapon1",
        "actingWeapon2"
      ].map(id => [id, shortcutLabel(id)])
    ),
    view,
    views: [
      { id: "prep", label: loc`Prep`, hint: loc`Mission record, opposition and campaign` },
      { id: "play", label: loc`Play`, hint: loc`Combat, scene and GC action dice` },
      { id: "wrap", label: loc`Wrap-up`, hint: loc`XP, standing and exposure` }
    ].map(entry => ({ ...entry, active: entry.id === view })),
    shown: Object.fromEntries(Object.keys(VIEW_SECTIONS).map(id => [id, id === view])),
    hiddenSections: Object.fromEntries(
      // A running fight keeps Combat, and with it Next turn, on screen in every view.
      [...new Set(Object.values(VIEW_SECTIONS).flat())].map(id => [
        id,
        !(VIEW_SECTIONS[view].includes(id) || (id === "combat" && !!combatNow?.started))
      ])
    ),
    checklist,
    // Skill and attack cards the GC has not narrated yet, so none is forgotten in a busy chat log.
    // The count covers every card the bulk action would narrate, not only the rows shown.
    openRolls: (rows => ({
      rows: rows.slice(0, OPEN_ROLL_ROWS),
      total: rows.length,
      ready: rows.filter(row => row.ready).length
    }))(game.user?.isGM ? openRolls(game.messages ?? [], { limit: Infinity }) : []),
    status: {
      // Player requests waiting for this GC's Allow, so none sits unseen in a busy chat log.
      requests: game.user?.isGM ? pendingRequests() : 0,
      mission: m.name || loc`No mission logged`,
      missionState: m.active ? loc`active` : m.ended ? loc`ended` : loc`not started`,
      // The scene's kind, not the campaign's era: "period" reads as the decade in a Historical campaign.
      scene: m.scenesPlayed
        ? scene.dramatic
          ? loc`Scene ${m.scenesPlayed + 1} · dramatic`
          : loc`Scene ${m.scenesPlayed + 1} · standard`
        : scene.dramatic
          ? loc`Dramatic`
          : loc`Standard`,
      // Awards can take the pool past its starting number; "left of" would then read oddly.
      dice: m.ended
        ? loc`mission ended`
        : !dice.current
          ? loc`none until Begin session`
          : dice.value > starting
            ? loc`${dice.value} (started with ${starting})`
            : loc`${dice.value} left of ${starting}`,
      session: dice.current ? (sessionAt ? loc`begun ${sessionAt}` : loc`begun`) : loc`not begun`
    },
    // One-line meanings of the terms the mission facts use, from the shared list.
    terms: {
      threatLevel: termMeans(loc`Threat Level`),
      caliber: termMeans(loc`Caliber`),
      standing: termMeans(loc`Standing`)
    },
    calcTips: gcConsoleTips({
      mission: m,
      live,
      threatLevel: tl,
      planned,
      earned,
      bonusDice: threatBonusActionDice(tl, levels),
      standing: { ...standing, netWorthLabel: Number(standing?.netWorth ?? 0).toLocaleString() },
      terms: {
        threatLevel: termMeans(loc`Threat Level`),
        standing: termMeans(loc`Standing`)
      }
    }),
    wrap: {
      // What is still open is said first, since ending the mission settles XP on what is ticked now.
      objectives: (open =>
        !m.objectives.length
          ? loc`No objectives logged`
          : !open
            ? loc`Every objective is completed`
            : open === 1
              ? loc`1 objective is not completed; tick it in Objectives if the team achieved it`
              : loc`${open} objectives are not completed; tick in Objectives those the team achieved`)(
        m.objectives.filter(objective => !objective.complete).length
      ),
      standing:
        team.length && paid >= team.length
          ? loc`Standing: everyone paid`
          : loc`Standing: ${Math.min(paid, team.length)} of ${team.length} paid`,
      infractions: (count => (!count ? loc`None yet` : count === 1 ? loc`1 infraction` : loc`${count} infractions`))(
        (m.infractions ?? []).length
      )
    },
    isGM: game.user.isGM,
    sections: consoleSections(
      {
        missionActive: !!m.active,
        combat: !!combatNow,
        conflictsRunning: conflictList.some(row => !row.winner)
      },
      storedSections()
    ),
    clock: {
      title: loc`Game clock`,
      now: clockLabel(),
      steps: clockSteps(),
      advance: loc`Move the clock…`,
      setDate: loc`Set the date…`,
      open: loc`Timers`
    },
    mission: {
      ...m,
      caliberLabel: ROMAN[m.caliber - 1] ?? m.caliber,
      threatLevel: tl,
      threatNote: m.threatOverride
        ? loc`set by hand`
        : `${live.adjust ? loc`base ${live.base} from the team, ${signed(live.adjust)} adjustment` : loc`from the team's levels`}${m.active && m.threatLevel && m.threatLevel !== live.value ? loc`; the team would now be ${live.value}` : ""}`,
      bonusDice: threatBonusActionDice(tl, levels),
      team: team.map(actor => {
        const status = standingStatus(actor.system);
        return {
          name: actor.name,
          level: actor.system.level,
          reputation: actor.system.reputation,
          netWorth: actor.system.netWorth,
          // Negative standing (p.440): shown beside the name, so the GC sees who has lost mission gear.
          standingStatus: status.liquidation ? loc`targeted for liquidation` : status.burned ? loc`burned` : ""
        };
      }),
      standing: { ...standing, netWorthLabel: Number(standing?.netWorth ?? 0).toLocaleString() },
      canRaiseCaliber: m.caliber < 5,
      nextCaliberLabel: ROMAN[m.caliber] ?? m.caliber + 1,
      objectives: m.objectives.map(objective => ({ ...objective, xp: objective.grade * 25 })),
      antagonists: m.antagonists.map(entry => ({
        ...entry,
        name: antagonistLabel(entry, recordedActor(entry.uuid)),
        perScene: !!(entry.full || entry.promoted),
        moreScenes: (Number(entry.scenes) || 1) > 1,
        reward: antagonistReward(entry)
      })),
      qualities: named(m.qualities, id => campaignQuality(id)?.name).map(entry => ({
        ...entry,
        xp: entry.scripted === false ? 0 : (campaignQuality(entry.id)?.xp ?? 0),
        added: entry.scripted === false
      })),
      security: named(m.security),
      gearRestrictions: named(m.gearRestrictions, id => T.gearRestrictions.find(row => row.id === id)?.name),
      exposure: named(m.exposure, id => T.exposure.find(row => row.id === id)?.objective),
      bundle: named(m.bundle),
      otherComplications: named(m.otherComplications),
      scriptedEvents: named(m.scriptedEvents),
      infractions: (m.infractions ?? []).map((entry, index) => ({
        ...entry,
        key: entry.id ?? `row-${index}`,
        currencyLabel: entry.currency === "netWorth" ? loc`Net Worth` : loc`Reputation`,
        actorName: game.actors.get(entry.actor)?.name ?? entry.actor
      }))
    },
    xp: {
      // Before the mission starts nothing is earned yet: the figure is what the mission plans to give.
      label: m.active || m.ended ? loc`Base XP earned so far` : loc`Planned base XP`,
      started: !!(m.active || m.ended),
      earned: earned.total,
      planned: planned.total,
      warnings: planned.warnings,
      perScene: m.scenesPlayed ? Math.round(earned.total / m.scenesPlayed) : null
    },
    dice: {
      ...dice,
      expected: starting,
      formula:
        dice.current && Number.isSafeInteger(dice.playersPresent)
          ? loc`${dice.playersPresent} player characters present + 2 × Caliber ${ROMAN[(Number(dice.caliber) || m.caliber) - 1] ?? m.caliber}`
          : loc`${team.length} agents on the team + 2 × Caliber ${ROMAN[m.caliber - 1] ?? m.caliber}`,
      // Set up for another Caliber and untouched since: one line and the button that brings it in step.
      stale:
        dice.current &&
        dice.lastReason === "Session start" &&
        Number.isSafeInteger(dice.playersPresent) &&
        Number(dice.caliber) !== m.caliber
          ? {
              line: loc`The pool was set up for Caliber ${ROMAN[Number(dice.caliber) - 1] ?? dice.caliber}; the mission is now Caliber ${ROMAN[m.caliber - 1] ?? m.caliber}.`,
              button: loc`Reset to ${dice.playersPresent + 2 * m.caliber} dice`
            }
          : null
    },
    scene,
    season: qualities
      .filter(quality => quality.source === "season")
      .map(quality => ({
        name: quality.name,
        xp: signed(quality.xp),
        summary: quality.summary,
        handling: QUALITY_HANDLING[qualityHandling(quality)]()
      })),
    ruleLines: [
      ...campaignRuleLines(effects, { money: amount => periodMoney(amount, { effects }) }),
      ...(effects.historicalMoney
        ? [
            campaignYear() === null
              ? loc`Historical: set the clock's date so money follows Table 7.4.`
              : loc`Money values and costs ×${periodMoneyModifier({ effects })} for ${campaignYear()} (Table 7.4).`
          ]
        : [])
    ],
    effectConflicts: effectConflicts.map(row => ({ ...row, key: effectLabel(row.key) })),
    combat: combatNow
      ? {
          round: combatNow.round,
          started,
          surprise: combatNow.flags?.spycraft2?.surprise ?? null,
          acting,
          combatants: turn.combatRows(combatNow),
          readied: combatNow.started ? turn.readiedRows(combatNow) : [],
          // Before the fight begins a mob cannot attack, and it attacks on a member's turn: only the acting
          // combatant's own mob gets a button.
          mobs: started
            ? turn
                .mobGroups(combatNow)
                .filter(group => group.members.some(member => member.id === combatNow.combatant?.id))
                .map(group => ({ group, count: turn.mobAttackers(combatNow, group).length }))
                // One member acting on this Count is an ordinary attack, not a mob: no mob button for it.
                .filter(({ count }) => count > 1)
                .map(({ group, count }) => {
                  // The button counts the members who attack now, and says why when it cannot run.
                  return {
                    key: group.key,
                    label: loc`Mob attack: ${group.name} ×${count}`,
                    short: loc`Mob: ${group.name} ×${count}`,
                    blocked: turn.mobAttackBlocked(combatNow, group)
                  };
                })
            : [],
          unrolled: combatNow.turns.filter(c => !Number.isFinite(c.initiative) && !c.isDefeated).length,
          // The NPC Initiative buttons are off, with the reason, when no NPC is waiting for a roll.
          // How many NPCs the Initiative buttons roll for; with none left the buttons give way to a status line.
          npcWaiting: combatNow.turns.filter(npcWithoutCount).length,
          npcRollBlocked: combatNow.turns.some(npcWithoutCount)
            ? ""
            : loc`Every NPC in this fight already has an Initiative Count.`,
          // Who the NPC Initiative buttons roll for, and who rolls on their own sheet, named before the press.
          initiativeTip: initiativeTip(combatNow),
          unrolledNames: combatNow.turns
            .filter(c => !Number.isFinite(c.initiative) && !c.isDefeated)
            .map(c => c.name)
            .join(", "),
          scene: combatNow.scene?.name ?? loc`no scene`,
          // Which fight this is, when the world holds more than one, so the header names the one Next turn moves.
          encounter: (() => {
            const all = [...(game.combats ?? [])],
              index = all.findIndex(fight => fight.id === combatNow.id);
            return all.length > 1 && index >= 0 ? loc`Fight ${index + 1} of ${all.length}` : "";
          })(),
          // A fight with no scene is shown on every scene, so it is named as such.
          unscened: !combatNow.scene,
          // The fight the console runs is named when it is not this scene's, so Next turn is not pressed on another.
          elsewhere: !!(combatNow.scene && globalThis.canvas?.scene && combatNow.scene.id !== canvas.scene.id)
        }
      : null,
    conflicts: conflictList,
    organizations: organizations.organizationRows(),
    counts: {
      objectives: `${m.objectives.filter(objective => objective.complete).length}/${m.objectives.length}`,
      antagonists: m.antagonists.length,
      conflicts: conflictList.filter(row => !row.winner).length
    }
  };
}

// The Combat section shows the acting combatant, so the console follows the fight instead of waiting for a press.
let refreshTimer = null;
// A redraw between pressing and releasing a button would swallow the click: it waits for the release.
let pointerHeld = false;
function holdWhilePressed() {
  if (holdWhilePressed.done || !globalThis.document?.addEventListener) return;
  holdWhilePressed.done = true;
  document.addEventListener("pointerdown", event => (pointerHeld = !!event.target?.closest?.(".gc-console-body")), {
    capture: true
  });
  document.addEventListener("pointerup", () => (pointerHeld = false), { capture: true });
  document.addEventListener("pointercancel", () => (pointerHeld = false), { capture: true });
}
function refreshSoon() {
  if (refreshTimer) return;
  holdWhilePressed();
  refreshTimer = setTimeout(function redraw() {
    if (pointerHeld) {
      refreshTimer = setTimeout(redraw, 120);
      return;
    }
    refreshTimer = null;
    // The sidebar console and a popped-out copy both follow the fight.
    for (const instance of new Set([game.spycraft2?.gc?.console, ui.gc, ui.gc?.popout]))
      if (instance?.rendered) instance.render();
  }, 120);
}
const inFight = actor =>
  !!actor && [...(game.combat?.combatants ?? [])].some(combatant => combatant.actor?.uuid === actor.uuid);

/** Narrate every open roll whose player has marked it done and that asks nothing more of the GC. */
export async function narrateDoneRolls(messages = game.messages ?? []) {
  // A second press while the first is still writing would narrate the same cards twice.
  if (narrating) return 0;
  narrating = true;
  let narrated = 0,
    failed = 0;
  try {
    for (const row of openRolls(messages, { limit: Infinity }).filter(entry => entry.ready)) {
      const message = messages.get?.(row.id) ?? [...messages].find(entry => entry.id === row.id);
      // An earlier narration takes a moment; a player may have taken back the mark or asked for a spend meanwhile.
      const actor = globalThis.fromUuidSync?.(message?.flags?.spycraft2?.actorUuid);
      if (!narrateReady(message?.flags?.spycraft2, actor)) continue;
      try {
        if (await actor.finishCheck(message, { narrate: true })) narrated++;
        else failed++;
      } catch (error) {
        console.error(error);
        failed++;
      }
    }
  } finally {
    narrating = false;
  }
  if (narrated) ui.notifications?.info?.(countNoun(narrated, loc`Narrated 1 roll.`, loc`Narrated ${narrated} rolls.`));
  if (failed)
    ui.notifications?.warn?.(
      countNoun(
        failed,
        loc`1 roll could not be narrated; open its card.`,
        loc`${failed} rolls could not be narrated; open their cards.`
      )
    );
  return narrated;
}
let narrating = false;
const OPEN_ROLL_ROWS = 12;

/**
 * Bring an open roll's card into view. The chat log only holds its newest cards, so an older one opens in its own
 * window instead of doing nothing.
 */
export async function showOpenRoll(messageId) {
  const message = game.messages?.get?.(messageId);
  if (!message) return false;
  const sidebar = globalThis.ui?.sidebar;
  if (sidebar?.expanded === false) sidebar.toggleExpanded?.(true);
  sidebar?.changeTab?.("chat", "primary");
  const card = globalThis.document?.querySelector?.(`#chat [data-message-id="${CSS.escape(message.id)}"]`);
  // A chat search hides the log, so a card that is there but not shown opens in its own window too.
  if (card && card.checkVisibility?.() !== false && card.offsetParent !== null) {
    card.scrollIntoView?.({ block: "nearest" });
    return true;
  }
  await new foundry.applications.sidebar.apps.ChatPopout({ message }).render({ force: true });
  return true;
}

/** Register before Foundry constructs its sidebar applications. */
export function registerGCConsoleTab() {
  for (const hook of ["createCombat", "deleteCombat"]) Hooks.on(hook, refreshSoon);
  Hooks.on("spycraft2.relayPending", refreshSoon);
  // Another scene's fight, run by another GC, does not redraw this console under the pointer.
  const viewed = fight => !game.combat || !fight || fight.id === game.combat.id;
  Hooks.on("updateCombat", fight => viewed(fight) && refreshSoon());
  // The team's first Triumph of the mission is kept on the mission record, where every client can read it.
  for (const hook of ["createChatMessage", "updateChatMessage"])
    Hooks.on(hook, message => {
      if (!isLeadGM() || !message?.flags?.spycraft2?.triumphed) return;
      const mission = getMission();
      if (!mission.active || mission.triumphMessageId || !teamTriumph(message, mission)) return;
      todayWrite("setTriumph", { messageId: message.id }).catch(() => {});
    });
  Hooks.on("updateCombat", (fight, changed) => {
    if (changed?.round >= 1 && isLeadGM() && !readSetting("gcFirstCombatSeen", false))
      Promise.resolve(game.settings.set("spycraft2", "gcFirstCombatSeen", true)).catch(() => {});
  });
  for (const hook of ["createCombatant", "deleteCombatant", "updateCombatant"])
    Hooks.on(hook, combatant => viewed(combatant?.parent) && refreshSoon());
  // A card about the acting combatant changes what its next-step button says (Apply damage to …).
  // Only the acting combatant's cards: the console names no one else's.
  const aboutFight = message => {
    const speaker = message?.speaker ?? {},
      acting = game.combat?.combatant;
    if (!acting) return false;
    return speaker.token ? acting.tokenId === speaker.token : !!speaker.actor && acting.actorId === speaker.actor;
  };
  // A roll card opened, marked done or narrated changes the Open rolls list.
  for (const hook of ["createChatMessage", "updateChatMessage", "deleteChatMessage"])
    Hooks.on(hook, message => game.user?.isGM && narratedCard(message?.flags?.spycraft2) && refreshSoon());
  for (const hook of ["createChatMessage", "updateChatMessage", "deleteChatMessage"])
    Hooks.on(hook, (message, changed) => {
      if (!game.user?.isGM || !game.combat?.started || !aboutFight(message)) return;
      if (
        hook === "updateChatMessage" &&
        [...Object.keys(changed ?? {}), ...Object.keys(changed?.flags?.spycraft2 ?? {})].some(key =>
          key.includes("damageApplied")
        )
      ) {
        const entry = appliedDamageEntries(message.flags?.spycraft2).at(-1);
        if (entry)
          lastCardFeedback = {
            turn: feedbackTurn(game.combat),
            // The card's own summary gives what got through (and the rolled figure); the bare rolled number misled.
            text: entry.summary ? `${entry.summary}.` : loc`Applied ${entry.damage} damage to ${entry.name}.`
          };
      }
      refreshSoon();
    });
  // The GC's own targets decide whom Apply damage names, so a change of target redraws during a fight.
  Hooks.on("targetToken", user => {
    if (user?.isSelf && game.user?.isGM && game.combat?.started) refreshSoon();
  });
  // Only a change the console shows: a flag-only write (a card's bookkeeping, a remembered choice) is not redrawn.
  Hooks.on("updateActor", (actor, changed) => {
    if (inFight(actor) && (changed?.system || changed?.name || changed?.img)) refreshSoon();
    // An NPC on the Antagonists list renamed outside a fight: its row follows the new name (XG6-02).
    else if (changed?.name && game.user?.isGM && mission.antagonistRecorded(actor)) refreshSoon();
  });
  // A placed NPC renamed on the map: its Antagonists row follows the new name (XG6-02).
  Hooks.on("updateToken", (_token, changed) => {
    if (game.user?.isGM && "name" in (changed ?? {})) refreshSoon();
  });
  for (const hook of ["createActiveEffect", "deleteActiveEffect"])
    Hooks.on(hook, effect => {
      if (inFight(effect?.parent)) refreshSoon();
    });
  // A weapon added, changed or removed, or an effect switched on or off, changes what the acting block offers.
  for (const hook of ["updateActiveEffect", "createItem", "updateItem", "deleteItem"])
    Hooks.on(hook, document => {
      if (document?.documentName === "Item" && document.type !== "weapon") return;
      if (inFight(document?.parent)) refreshSoon();
    });
  Hooks.on("closeGCConsole", app => {
    if (!app?.isPopout || !app.position) return;
    // The close can come before the pending save of a last move.
    clearTimeout(app._positionTimer);
    rememberPlacement(app);
  });
  // The redesigned console takes the tab and the Alt+G window only while the hidden missionsNext switch is on.
  CONFIG.ui.gc = missionsNextEnabled() ? MissionsConsole : GCConsole;
  const Sidebar = CONFIG.ui.sidebar;
  const tabs = Object.entries(Sidebar.TABS).filter(([name]) => name !== "gc");
  // Beside the tracker it works with, so Chat keeps its usual place at the front.
  const after = tabs.findIndex(([name]) => name === "combat");
  tabs.splice(after < 0 ? tabs.length : after + 1, 0, [
    "gc",
    { tooltip: loc`GC Console`, icon: "fa-solid fa-user-secret", gmOnly: true }
  ]);
  Sidebar.TABS = Object.fromEntries(tabs);
}

/** Opening the Console from another surface moves the keyboard into its tool search. */
function focusOpenedConsole(app) {
  const root = app?.element;
  if (root?.contains?.(root.ownerDocument?.activeElement)) return;
  const search = root?.querySelector?.(".sc2-tool-search input");
  search?.focus?.({ preventScroll: true });
  // On a prepared fight the search sits below the Combat section: bring it into view with the focus.
  search?.scrollIntoView?.({ block: "nearest" });
}

/**
 * Remember where the GC put the console window. Only a window moved or sized since it opened is remembered, marked as
 * placed: one left where it opened keeps following the default, which stays clear of the sidebar and the chat column.
 */
function rememberPlacement(app) {
  const opened = app?._sc2OpenedAt,
    now = app?.position;
  if (!opened || !now || !Number.isFinite(now.left) || !Number.isFinite(now.top)) return;
  // Once a place has been saved during this opening, later moves update it, a move back to the start included.
  if (!app._sc2Placed && !placementMoved(opened, now)) return;
  app._sc2Placed = true;
  const { left, top, width, height } = now;
  game.settings.set("spycraft2", "gcConsolePosition", { left, top, width, height, placed: true }).catch(() => null);
}

/**
 * Open the console. By default it opens in its own window, so the chat log, where the cards are resolved, stays in
 * the sidebar beside it; the "GC Console in its own window" setting turns that off. The sidebar tab still works.
 */
export async function openGCConsole({ window: windowed = readSetting("gcConsoleWindow", true) } = {}) {
  if (!game.user.isGM) return refuse(loc`The GC Console is for the Game Control.`);
  const instance = ui.gc;
  game.spycraft2.gc.console = instance;
  if (windowed && typeof instance.renderPopout === "function") {
    const opened = !instance.popout?.rendered;
    const popout = (await instance.renderPopout()) ?? instance.popout;
    // A fresh window goes where this GC last left it.
    // A place saved before only moved windows were remembered is not the GC's choice: the default is used.
    const saved = readSetting("gcConsolePosition", {}) ?? {};
    const kept = saved.placed === true ? saved : {};
    const view = popout?.element?.ownerDocument?.defaultView ?? globalThis.window;
    if (opened && view) {
      popout?.setPosition?.(
        consoleWindowPosition(
          { width: view.innerWidth, height: view.innerHeight },
          kept,
          // Clear of the sidebar, its tab strip and, with the sidebar folded, the column where chat cards pop up:
          // a player's request is answered there.
          ["#sidebar", "#sidebar-tabs", "#chat-notifications"]
            .map(selector => view.document.querySelector(selector)?.getBoundingClientRect?.())
            .filter(box => box && box.width > 0)
            .reduce((left, box) => Math.min(left, box.left), Infinity)
        )
      );
      const { left, top, width, height } = popout?.position ?? {};
      if (popout) {
        popout._sc2OpenedAt = { left, top, width, height };
        popout._sc2Placed = false;
      }
    }
    // A minimised window is opened out again, not just raised as its title bar.
    if (popout?.minimized) await popout.maximize?.();
    popout?.bringToFront?.();
    focusOpenedConsole(popout ?? instance);
    return popout ?? instance;
  }
  await instance.render({ force: true });
  instance.activate();
  focusOpenedConsole(instance);
  return instance;
}
