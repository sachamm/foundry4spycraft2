/**
 * The console tools the GC Console keeps from before the switch-over (#491): the checks, GC dice, dramatic scenes,
 * conflicts, the game clock and reference tables, the open rolls, and the running fight's turn controls and acting
 * block. Play and the fight panel register them by name (`missions/console/play/play.mjs`); a hotbar macro runs one
 * by its name (`game.spycraft2.gc.run("spendDice")`). Each handler is `(event, target, app)`: the console's
 * `runAction` runs one at a time, shows a refusal as a notice and redraws afterwards.
 */
import { requestSkillCheck } from "./request-check.mjs";
import { consoleAction } from "./missions/console/registry.mjs";
import { startDirectedCheck } from "../directed-checks.mjs";
import { refuse } from "../../error-notices.mjs";
import { manageGCDice } from "../../services/gc-dice.mjs";
import { queueCardResources } from "../../services/transactions.mjs";
import { getMission, teamActors } from "./state.mjs";
import * as spend from "./spend.mjs";
import * as combat from "./combat.mjs";
import { weaponErrorState } from "../../rules/weapon-use.mjs";
import { clearWeaponError } from "../ammunition-use.mjs";
import * as conflicts from "./conflicts.mjs";
import * as tables from "./tables.mjs";
import { addNpcToScene } from "./add-npc.mjs";
import * as turn from "./console-turn.mjs";
import { npcDamageSaveWithUndo } from "./npc-play.mjs";
import { withUndo } from "../undo.mjs";
import { openGlossary } from "../glossary.mjs";
import { pressActorCard } from "../keybindings.mjs";
import { combatantName } from "../token-labels.mjs";
import { advanceClock, advanceClockDialog, openGameClock, setClockDateDialog } from "../game-clock.mjs";
import { countNoun, loc } from "../../i18n.mjs";
import { spendOrderApplying, spendOrderOpen } from "../../rules/action-dice.mjs";
import { betterLuckSettlement } from "../../rules/better-luck.mjs";
import { bonusPoolForCheck } from "../../rules/bonus-pools.mjs";
import {
  criticalAsked,
  errorDecisionOpen,
  narrateReady,
  openRolls,
  reopenAsked,
  secretBoostRequests
} from "../../rules/narration.mjs";
import { deletionEntry } from "../../rules/record-patch.mjs";
import { setConditionStatus } from "../../rules/condition-status.mjs";
import { reconcileRoll } from "../../documents/actor/roll-spends.mjs";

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

const hasPendingRollRequest = check =>
  secretBoostRequests(check).length > 0 ||
  criticalAsked(check) ||
  spendOrderOpen(check) ||
  spendOrderApplying(check) ||
  errorDecisionOpen(check) ||
  Boolean(check?.npcDefensePending) ||
  Boolean(check?.coverAwaiting && check?.coverInterception?.state !== "complete");

/** Close (resolve and clear) one open roll, returning `"closed"`, `"pending"`, `"failed"`, or `"noop"`. */
async function closeOpenRollStatus(
  messageId,
  messages = game.messages ?? [],
  { quiet = false, dismissReopen = true } = {}
) {
  const message = messages.get?.(messageId) ?? [...messages].find(entry => entry.id === messageId);
  if (!message) return "noop";
  const check = message.flags?.spycraft2;
  if (!check || check.superseded) return "noop";
  const reopen = reopenAsked(check);
  if (reopen && !dismissReopen) return "pending";
  if (!reopen && check.resolved && check.narrated) return "noop";
  if (!reopen && hasPendingRollRequest(check)) {
    if (!quiet) refuse(loc`This roll has a pending spend or critical request; open its card to decide it first.`);
    return "pending";
  }
  const actor = globalThis.fromUuidSync?.(check.actorUuid);
  if (!reopen && actor?.finishCheck && narrateReady(check, actor)) {
    return (await actor.finishCheck(message, { narrate: true })) ? "closed" : "failed";
  }
  const runClose = async () => {
    await reconcileRoll(message);
    const fresh = message.flags?.spycraft2;
    if (!fresh || fresh.superseded) return "noop";
    if (reopenAsked(fresh)) {
      if (!dismissReopen) return "pending";
      await message.update(Object.fromEntries([deletionEntry("flags.spycraft2.reopenRequest")]));
      if (fresh.resolved && fresh.narrated) return "closed";
    }
    if (fresh.resolved && fresh.narrated) return "noop";
    if (hasPendingRollRequest(fresh)) {
      if (!quiet) refuse(loc`This roll has a pending spend or critical request; open its card to decide it first.`);
      return "pending";
    }
    if (
      fresh.requiredBonusPoolId &&
      actor &&
      bonusPoolForCheck(actor.system, fresh.requiredBonusPoolId, message, { periods: actor.usagePeriods }).available
    ) {
      if (!quiet) refuse(loc`Spend the required class bonus die before resolving this check.`);
      return "pending";
    }
    const wasResolved = Boolean(fresh.resolved);
    if (!wasResolved) {
      if (actor?.retireCheckBonusPool) await actor.retireCheckBonusPool(message);
      const luck =
        !fresh.betterLuckRefunded && actor?.settleBetterLuck
          ? betterLuckSettlement(actor.system, fresh, { periods: actor.usagePeriods })
          : null;
      if (luck) {
        await message.update({ "flags.spycraft2.betterLuckRefunded": true });
        try {
          await actor.settleBetterLuck(luck, message);
        } catch (error) {
          await message.update({ "flags.spycraft2.betterLuckRefunded": false }).catch(() => {});
          throw error;
        }
      }
    }
    await message.update({
      "flags.spycraft2.resolved": true,
      "flags.spycraft2.narrated": true,
      "flags.spycraft2.closedBy": "gc"
    });
    return "closed";
  };
  return actor ? queueCardResources([actor], runClose, { messages: [message] }) : runClose();
}

/** Close (resolve and clear) one open roll from the GC Console without silently dropping pending player requests. */
export async function closeOpenRoll(messageId, messages = game.messages ?? [], options = {}) {
  return (await closeOpenRollStatus(messageId, messages, options)) === "closed";
}

/** Close every open roll listed in the GC Console in one step, skipping any with pending player requests. */
export async function closeAllOpenRolls(messages = game.messages ?? []) {
  if (narrating) return 0;
  narrating = true;
  let closed = 0,
    pending = 0,
    failed = 0;
  try {
    for (const row of openRolls(messages, { limit: Infinity })) {
      try {
        const status = await closeOpenRollStatus(row.id, messages, { quiet: true, dismissReopen: false });
        if (status === "closed") closed++;
        else if (status === "pending") pending++;
        else if (status === "failed") failed++;
      } catch (error) {
        console.error(error);
        failed++;
      }
    }
  } finally {
    narrating = false;
  }
  if (closed) ui.notifications?.info?.(countNoun(closed, loc`Closed 1 open roll.`, loc`Closed ${closed} open rolls.`));
  if (pending)
    ui.notifications?.warn?.(
      countNoun(
        pending,
        loc`1 open roll still has a pending request; open its card to decide it.`,
        loc`${pending} open rolls still have pending requests; open their cards to decide them.`
      )
    );
  if (failed)
    ui.notifications?.warn?.(
      countNoun(failed, loc`1 open roll could not be closed.`, loc`${failed} open rolls could not be closed.`)
    );
  return closed;
}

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

/** The console's kept tools, by action name: `(event, target, app)`. */
export const CONSOLE_ACTIONS = {
  requestCheck: () => requestSkillCheck(),
  directedCheck: () => startDirectedCheck(),
  addNpcToScene: () => addNpcToScene(),
  spendDice: () => spend.spendGCDice(),
  gcDice: () => {
    const m = getMission();
    return manageGCDice({ playersPresent: teamActors(m).length, caliber: m.caliber });
  },
  dramaticOn: async () => {
    if (await spend.startDramaticScene(game.combat))
      ui.notifications.info(loc`This scene is now dramatic. The details are in chat.`);
  },
  dramaticOff: async () => {
    if (await spend.setDramaticScene(false)) ui.notifications.info(loc`This scene is back to standard.`);
  },
  doubleInitiative: () => spend.doubleOpponentInitiative(),
  startConflict: () => conflicts.startConflictDialog(),
  advanceConflict: (event, target) => conflicts.advanceConflict(target.dataset.id),
  manageConflict: (event, target) => conflicts.manageConflict(target.dataset.id),
  clockStep: (event, target) => advanceClock(Number(target.dataset.seconds)),
  clockAdvance: () => advanceClockDialog(),
  clockDate: () => setClockDateDialog(),
  clockOpen: () => openGameClock(),
  securityDevice: () => tables.securityDeviceDialog(),
  hazards: () => tables.hazardLookupDialog(),
  events: () => tables.eventReferenceDialog(),
  possessions: () => tables.randomPossessionsDialog(),
  npcKnowledge: () => tables.npcKnowledgeDialog(),
  combatReference: () => combat.combatReferenceDialog(),
  openGlossary: () => openGlossary(),
  // An open roll's card is brought into view in the chat log.
  showOpenRoll: (event, target) => showOpenRoll(target.dataset.messageId),
  // Every roll its player has marked done, and that asks nothing more, is narrated at once.
  narrateDoneRolls: () => narrateDoneRolls(),
  closeOpenRoll: (event, target) => closeOpenRoll(target.dataset.messageId),
  closeAllOpenRolls: () => closeAllOpenRolls(),
  nextTurn: () => {
    if (!game.combat?.started) return game.combat?.startCombat();
    return turn.nextTurnAllowed(game.combat) ? game.combat.nextTurn({ spycraft2Checked: true }) : null;
  },
  // The turn controls also live here, so running NPC turns does not mean flipping to the Combat tab.
  previousTurn: () => combat.stepBackTurn(game.combat),
  groupInitiative: (event, target) =>
    combat.rollGroupInitiative(game.combat, { single: target.dataset.single === "true" }),
  surprise: () => combat.surpriseRoundDialog(),
  fightAddSelected: () => combat.addSelectedToFight(),
  fightEnd: () => combat.endFight(undefined, { waitingDamage: turn.waitingDamageInFight }),
  fluidEvent: () => combat.fluidEventDialog(),
  jointAction: () => combat.jointActionDialog(),
  mobAttack: (event, target) => turn.mobAttackDialog(game.combat, target.dataset.key),
  openCombatant: (event, target) =>
    turn.openCombatant(game.combat, target.dataset.id, { sheet: target.dataset.sheet === "true" || event.shiftKey }),
  // A readied action goes off on somebody else's turn, so its button sits with the order, not the acting block.
  triggerReadied: async (event, target, app) => {
    const readied = game.combat?.combatants?.get(target.dataset.id);
    if (!readied?.flags?.spycraft2?.readied) return null;
    const result = await withUndo([readied.actor], loc`Readied action triggered: ${combatantName(readied)}`, () =>
      combat.triggerReadied(readied)
    );
    // The readied character acts now: the map, the Console and (for the GC's own characters) the sheet turn to it.
    if (result) app?.focusAfter?.(`.gc-combat-rows [data-action="openCombatant"][data-id="${CSS.escape(readied.id)}"]`);
    return result;
  },
  cardNextStep: (event, target) => {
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
  },
  // Each acting button carries the combatant it was drawn for; a turn that has moved since is not acted on.
  actingAttack: (event, target) => {
    const acting = actingCombatant(target);
    return acting && turn.attackWith(acting.actor, target.dataset.id, event, acting);
  },
  actingClearCondition: (event, target) => {
    const acting = actingCombatant(target),
      id = target.dataset.condition,
      actor = acting?.actor;
    if (!actor || !id || !actor.statuses?.has(id)) return null;
    const name = target.dataset.name || id;
    return withUndo([actor], loc`Remove ${name}: ${combatantName(acting)}`, () =>
      setConditionStatus(actor, id, false, { label: name })
    );
  },
  // A weapon's jam or drop is cleared from the console: the recovery's action is spent from the turn first.
  actingClearError: async (event, target) => {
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
  },
  actingDamageSave: (event, target) => {
    const acting = actingCombatant(target);
    return acting && npcDamageSaveWithUndo(acting.actor);
  },
  actingDelay: (event, target) => {
    const acting = actingCombatant(target);
    return (
      acting &&
      withUndo([acting.actor], loc`Delay: ${combatantName(acting)}`, () => combat.delayCombatant(acting), {
        combatTurn: { combat: acting.parent?.id, combatant: acting.id, round: acting.parent?.round }
      })
    );
  },
  actingOutcome: (event, target) => {
    const acting = actingCombatant(target);
    return acting && turn.actingOutcome(acting.actor, target.dataset.step);
  },
  actingReady: (event, target) => {
    const acting = actingCombatant(target);
    return (
      acting &&
      withUndo([acting.actor], loc`Ready an action: ${combatantName(acting)}`, () => combat.readyCombatant(acting))
    );
  },
  actingSpend: async (event, target) => {
    const acting = actingCombatant(target);
    if (!acting) return null;
    const kind = target.dataset.kind;
    const result = await withUndo([acting.actor], stepLabel(kind, combatantName(acting)), () =>
      combat.spendTurnAction(acting, kind)
    );
    if (result && target.dataset.kind === "reset")
      ui.notifications.info(loc`${combatantName(acting)} has this turn's actions back.`);
    return result;
  },
  actingSpendDice: (event, target) => {
    const acting = actingCombatant(target);
    if (acting === false) return null;
    return spend.spendGCDice({ preferActor: acting?.actor ?? null });
  }
};

export const GC_TOOL_DRAG = "spycraft2.gcTool";

/**
 * Whether a console button works from its action alone, so it can go on the hotbar: one of `CONSOLE_ACTIONS` that names
 * no combatant, row or field.
 */
export function hotbarTool(button) {
  const action = button?.dataset?.action,
    data = Object.keys(button?.dataset ?? {}).filter(key => !["action", "tooltip", "tooltipDirection"].includes(key));
  return (
    !!action &&
    Object.hasOwn(CONSOLE_ACTIONS, action) &&
    data.every(key => /^sc2|^search|^focusKey$/.test(key)) &&
    !button.disabled &&
    button.getAttribute?.("aria-disabled") !== "true"
  );
}

/** A console tool that needs nothing but its own press can be dragged to the hotbar, where it becomes a macro. */
export function wireHotbarTools(root) {
  for (const tool of root?.querySelectorAll?.("button[data-action]") ?? []) {
    if (!hotbarTool(tool) || tool.draggable) continue;
    tool.draggable = true;
    tool.addEventListener("dragstart", event => {
      event.dataTransfer?.setData(
        "text/plain",
        JSON.stringify({ type: GC_TOOL_DRAG, action: tool.dataset.action, name: tool.textContent.trim() })
      );
    });
  }
}

/**
 * Run one of the console's tools by its action name, as a hotbar macro does: `game.spycraft2.gc.run("spendDice")`.
 * Only tools that need no row or combatant can run this way. A macro made for a tool the console no longer has (the
 * old console's mission buttons) is told so.
 */
export async function runConsoleTool(action) {
  if (!game.user?.isGM) return refuse(loc`The GC Console is for the Game Control.`);
  // Only a kept tool, but as the view registered it: Play wraps some (Scripted dramatic scene marks the planned
  // dramatic story scene as run), and a macro must do what the button does.
  const handler = Object.hasOwn(CONSOLE_ACTIONS, action) ? (consoleAction(action) ?? CONSOLE_ACTIONS[action]) : null;
  if (typeof handler !== "function")
    return refuse(loc`The GC Console has no tool called ${action}; the mission tools are in the console's views now.`);
  const target = globalThis.document?.createElement?.("button") ?? {
    dataset: {},
    setAttribute() {},
    removeAttribute() {}
  };
  target.dataset.action = action;
  const app = ui.gc;
  // The tool may have no button in the view on screen (Campaign, say): it runs all the same, one action at a time.
  if (typeof app?.runAction === "function") return app.runAction(handler, { detail: 1 }, target, { detached: true });
  try {
    return await handler({ detail: 1 }, target, app);
  } catch (error) {
    return refuse(error.message);
  }
}
