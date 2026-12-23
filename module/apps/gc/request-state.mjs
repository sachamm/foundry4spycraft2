/**
 * What a check-request card says about itself, with nothing else to load: the request cards
 * (module/apps/gc/request-check.mjs) and the card shortcut (module/apps/keybindings.mjs) both read it.
 */

/** How long a request stays a standing step for the player: an hour, about one scene of play. */
export const REQUEST_WINDOW_MS = 60 * 60 * 1000;

/**
 * The request a card carries, or null. Only a GC asks for checks, and any player can post a card with the same flag,
 * so the card counts by its author: Foundry sets that on the server, and a player can neither write nor change a
 * GC's card. A card whose author is gone, or is not a GC, is an ordinary chat message to every reader.
 */
export const requestOf = message =>
  message?.author?.isGM === true ? (message.flags?.spycraft2?.checkRequest ?? null) : null;

/**
 * Whether a request is still the player's next step, for the shortcut and the card's main button: it can tell when
 * it has been rolled (it carries an id) and was asked within the last hour. An older or id-less card keeps an
 * ordinary button, so it never takes the key from the step the player is really on.
 */
export const requestTakesKey = (message, now = Date.now()) =>
  !!requestOf(message)?.id && (Number(message?.timestamp) || now) >= now - REQUEST_WINDOW_MS;
