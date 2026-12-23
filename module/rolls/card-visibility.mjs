/**
 * Whether a roll card's result is kept from this viewer. Foundry draws such a card privately ("?" for the total and
 * a line saying only that dice were rolled) and still runs the render hook for it, so every pass that writes a
 * result, a check name or an applied amount onto a card asks this first and leaves the private drawing alone.
 *
 * The answer is Foundry's own, `ChatMessage#isContentVisible`: false for anyone outside a whisper list (a GC
 * included) and for the player who made a blind roll. A blind roll is also kept from every other player, which the
 * getter alone does not do for a player on the roll's whisper list.
 *
 * This decides what a card shows and nothing more. The message, its rolls and its flags are on every client.
 */
export function resultHiddenFrom(message, user = globalThis.game?.user) {
  return message?.isContentVisible === false || (!!message?.blind && !user?.isGM);
}
