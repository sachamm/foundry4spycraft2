import { loc } from "../i18n.mjs";

/**
 * A fight is set up on the scene this character's token stands on, and the character is not in it: the Play tab says
 * so, and how to join, rather than leaving the player to find out from the tracker.
 */
export function outsideFightLine(actor) {
  try {
    const combat = globalThis.game?.combat;
    if (!combat || !actor || globalThis.game?.user?.isGM) return "";
    // The world actor's sheet counts a combatant made from it (an unlinked token has its own actor); a token's own sheet
    // counts only its own combatant, so a sibling copy in the fight does not hide the line.
    const worldId = actor.isToken ? null : actor.id;
    if (
      [...(combat.combatants ?? [])].some(
        row => row.actor?.uuid === actor.uuid || (worldId && (row.actorId ?? row.actor?.id) === worldId)
      )
    )
      return "";
    // A fight with no scene is not "set up here".
    const sceneId = combat.scene?.id ?? combat.scene ?? null;
    if (!sceneId) return "";
    const onScene = (actor.getActiveTokens?.() ?? []).some(
      token => token.scene?.id === sceneId || token.document?.parent?.id === sceneId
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

/**
 * The weapon whose attack is the Play tab's one main button (UX1-10): the first ready weapon in the list (equipped,
 * carried, its attack neither refused nor stopped by a weapon error), unless End turn is the main step. Its id, or ""
 * when no attack leads.
 */
export function primaryAttackId(rows, { endTurnPrimary = false } = {}) {
  if (endTurnPrimary) return "";
  const row = (rows ?? []).find(
    row =>
      row.item?.system?.equipped === true &&
      row.item.system.carried !== false &&
      !row.attackUnavailable &&
      !row.errorState
  );
  return row?.item?.id ?? "";
}

/** Set the shared weapon row's button style after attack availability is known. */
export function markSecondaryAttacks(rows, options) {
  const leading = primaryAttackId(rows, options);
  for (const row of rows ?? []) row.secondaryAttack = row.item?.id !== leading;
}
