import { loc } from "../i18n.mjs";

/**
 * A fight is set up on the scene this character's token stands on, and the character is not in it: the Play tab says
 * so, and how to join, rather than leaving the player to find out from the tracker.
 */
export function outsideFightLine(actor) {
  try {
    const combat = globalThis.game?.combat;
    if (!combat || !actor || globalThis.game?.user?.isGM) return "";
    if ([...(combat.combatants ?? [])].some(row => row.actor?.uuid === actor.uuid)) return "";
    const sceneId = combat.scene?.id ?? combat.scene ?? null,
      onScene = (actor.getActiveTokens?.() ?? []).some(
        token => !sceneId || token.scene?.id === sceneId || token.document?.parent?.id === sceneId
      );
    if (!onScene) return "";
    return loc`A fight is set up here and you are not in it: ask the GC to add you.`;
  } catch {
    return "";
  }
}

/**
 * Whether the turn still has half actions to spend (`actionsOpen`), and so whether End turn is the strip's main step.
 * It is the main step once the turn is used up, or when nothing else can be done: unable to act, or a readied action
 * to finish.
 */
export function endTurnState({ canEndTurn, ownTurn, readyNow, turnUnable, actionsLeft }) {
  const actionsOpen = Boolean(ownTurn && !readyNow && !turnUnable && actionsLeft > 0);
  return { actionsOpen, endTurnPrimary: Boolean(canEndTurn) && !actionsOpen };
}
