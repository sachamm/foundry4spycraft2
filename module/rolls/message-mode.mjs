/**
 * The visibility option for Roll#toMessage.
 *
 * Foundry 14 renamed the option from `rollMode` ("publicroll", "gmroll", "blindroll", "selfroll") to `messageMode`
 * ("public", "gm", "blind", "self") and warns about the old name. This returns the new option when the running
 * Foundry lists the mode, and the old one otherwise, so a roll keeps its visibility on either.
 */
const RENAMED = { publicroll: "public", gmroll: "gm", blindroll: "blind", selfroll: "self" };

export function messageModeOption(rollMode, config = globalThis.CONFIG) {
  if (!rollMode) return {};
  const mode = RENAMED[rollMode] ?? rollMode,
    modes = config?.ChatMessage?.modes;
  return modes && typeof modes === "object" && Object.hasOwn(modes, mode) ? { messageMode: mode } : { rollMode };
}

/**
 * How a roll that follows up on a chat card is posted so that it reaches the people who can see that card, as the
 * two arguments of Roll#toMessage: `{ data, options }`.
 *
 * A card with recipients, or a secret one, gives its recipients as the whisper list and names the "gm" mode, which
 * keeps a list it is given and fills an empty one with the GMs. The mode has to be named: without one Foundry
 * applies the poster's own chat mode, and "public", the default, empties the list. A card everyone sees gives
 * nothing, so its follow-up is posted under the poster's chat mode like any other roll.
 *
 * @param {object} message   the card the roll belongs to
 * @param {string[]} [also]  ids of users to tell as well, such as the card's author
 */
export function followUpAudience(message, also = [], config = globalThis.CONFIG) {
  if (!message?.blind && !message?.whisper?.length) return { data: {}, options: {} };
  return {
    data: { whisper: [...new Set([...(message.whisper ?? []), ...also].filter(Boolean))] },
    options: messageModeOption("gmroll", config)
  };
}

/**
 * The visibility of an NPC's roll: one the GC marked "GC only" keeps its attacks, damage and saves to the GC, unless the
 * roll chose its own visibility. Players' rolls and every other check are left as they are.
 */
export function npcRollMode(actor, checkKind, rollMode, user = globalThis.game?.user) {
  if (rollMode !== undefined && rollMode !== null && rollMode !== "") return rollMode;
  return actor?.type === "npc" &&
    user?.isGM &&
    actor.flags?.spycraft2?.gcOnlyRolls === true &&
    ["attack", "damage", "save"].includes(checkKind)
    ? "gmroll"
    : rollMode;
}
