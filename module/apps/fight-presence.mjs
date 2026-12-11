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
