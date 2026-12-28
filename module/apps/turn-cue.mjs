/**
 * Tell a player when the combat reaches a character they control, so nobody has to watch the tracker.
 * A client setting turns it off.
 */
import { combatantName } from "./token-labels.mjs";
import { readSetting } from "../settings.mjs";
import { loc, locKey } from "../i18n.mjs";
import { announce } from "../announcements.mjs";
import { actionBudget } from "../rules/action-budget.mjs";
import { actorUnableToAct } from "../rules/condition-context.mjs";
import { playAudioCue, registerAudioCueSetting } from "./audio-cues.mjs";

/** Whether this user should hear that the acting combatant is theirs. */
export function isMyTurn(combat, user = game.user) {
  const combatant = combat?.combatant;
  if (!combat?.started || !combatant || user?.isGM) return false;
  const actor = combatant.actor;
  const flags = combatant.flags?.spycraft2 ?? {},
    limit = 2 + (flags.fluid?.round === combat.round && flags.fluid?.pressed ? 1 : 0);
  return (
    !!actor &&
    actor.testUserPermission?.(user, "OWNER") === true &&
    !combatant.defeated &&
    !combatant.isDefeated &&
    !actorUnableToAct(actor) &&
    actionBudget(flags.actions, { round: combat.round }).used < limit
  );
}

/** Owner notices follow durable combatant changes, including Ready set from another GC client. */
export function announceInitiativeAction(combatant, changed) {
  const actor = combatant?.actor,
    flags = changed?.flags?.spycraft2;
  if (
    !flags ||
    game.user?.isGM ||
    actor?.testUserPermission?.(game.user, "OWNER") !== true ||
    readSetting("turnNotice", true) === false
  )
    return false;
  let text;
  if (flags.readiedTriggered?.lapsed || ((flags.readied === null || "-=readied" in flags) && !flags.readiedTriggering))
    text = loc`${combatantName(combatant)}: the readied action ended.`;
  else if (flags.readied?.trigger && flags.readiedTriggering !== false)
    text = loc`${combatantName(combatant)} readied: ${flags.readied.trigger}. The GC triggers this half action when it happens.`;
  else if (
    Number.isFinite(flags.readiedTriggered?.round) &&
    !flags.readiedTriggered.used &&
    !flags.readiedTriggered.lapsed
  )
    text = loc`${combatantName(combatant)}: readied action triggered. Take one half action now, then the interrupted turn resumes.`;
  else if (
    Number.isFinite(changed.initiative) &&
    Number(flags.fluid?.delayed) > 0 &&
    !combatant.flags?.spycraft2?.readiedTriggering
  )
    text = loc`${combatantName(combatant)} delayed to Initiative Count ${changed.initiative}.`;
  if (!text) return false;
  ui.notifications.info(text);
  announce(text);
  return true;
}

export function announceTurn(combat, changed) {
  if (!("turn" in (changed ?? {})) && !("round" in (changed ?? {}))) return false;
  if (!isMyTurn(combat)) return false;
  const noticeEnabled = readSetting("turnNotice", true) !== false;
  const audioPlayed = playAudioCue("turn");
  if (!noticeEnabled) return audioPlayed;
  const text = loc`Your turn: ${combatantName(combat.combatant)}.`;
  ui.notifications.info(text);
  announce(text, { key: `turn:${combat.id}:${combat.round}:${combat.turn}:${combat.combatant.id}` });
  combat.combatant.actor?.sheet?.element?.querySelector?.(".round-tracker")?.classList.add("sc2-your-turn");
  return true;
}

export function installTurnCue() {
  game.settings.register("spycraft2", "turnNotice", {
    name: locKey`Tell me when it is my turn`,
    hint: locKey`Shows a notice when the combat reaches a character you control.`,
    scope: "client",
    config: true,
    type: Boolean,
    default: true
  });
  registerAudioCueSetting();
  // A fight that begins (the GC chose Begin anyway) or was already running when this player joined may still wait for
  // their Initiative: say where to roll it.
  const remindInitiative = combat => {
    if (!combat?.started || game.user?.isGM || readSetting("turnNotice", true) === false) return;
    for (const combatant of combat.combatants ?? [])
      if (combatant.initiative === null && combatant.actor?.testUserPermission?.(game.user, "OWNER") === true) {
        const text = loc`Roll Initiative for ${combatantName(combatant)}: the die beside the name in the Combat tab.`;
        ui.notifications.info(text);
        announce(text);
      }
  };
  Hooks.on("updateCombat", (combat, changed, ...rest) => {
    announceTurn(combat, changed, ...rest);
    if (changed?.round === 1 && !(combat.previous?.round > 1)) remindInitiative(combat);
  });
  // Joining or reloading during one's own turn gets the cue too: no combat update will bring it.
  Hooks.once("ready", () => {
    const combat = game.combat;
    if (combat?.started) announceTurn(combat, { turn: combat.turn });
    remindInitiative(combat);
  });
  Hooks.on("updateCombatant", announceInitiativeAction);
}
