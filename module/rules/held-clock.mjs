/**
 * The clock that times the requests a chat card keeps for a GC (module/apps/held-requests.mjs).
 *
 * A request is timed on one computer and read on the others, so its time is the server's (`game.time.serverTime`),
 * which every client keeps in step with, and never a computer's own. The server's clock counts the milliseconds
 * since the world was launched: it starts again near zero with each launch, and a time on it means nothing beside
 * `Date.now()`. A time kept on a card outlives the launch it was made in, which is why one too far ahead has ended.
 */

/** The longest reply time a GC can be given, in seconds (the cap on the `relayTimeout` world setting). */
export const ASK_SECONDS_MAX = 900;
/** How long past its time a request is left to its own asker and GC before another client closes it. */
export const HELD_GRACE_MS = 15000;
/** The longest any request waits: the longest reply time, and the ten seconds its asker waits beyond it. */
const HELD_WAIT_MAX_MS = (ASK_SECONDS_MAX + 10) * 1000;
/**
 * The furthest ahead of now a request's time can be: the longest wait, and the grace for two clients reading the
 * server's clock a little apart. A time further ahead was kept from an earlier launch of the world, or was made
 * with a computer's own clock before requests used the server's.
 */
export const HELD_AHEAD_MAX_MS = HELD_WAIT_MAX_MS + HELD_GRACE_MS;

/** Now, on the server's clock; NaN until this client has it. Never this computer's own clock in its place. */
export function heldNow(game = globalThis.game) {
  const at = game?.time?.serverTime;
  return typeof at === "number" && Number.isFinite(at) ? at : NaN;
}

/** The time a request made now runs out, `wait` ms from now. */
export const heldDeadline = (wait, now = heldNow()) => now + Math.min(wait, HELD_WAIT_MAX_MS);

/** Whether a request's time is still to come. Not while the server's time is unknown: nothing reads as asked then. */
export const heldTimeLeft = (expiresAt, now = heldNow()) =>
  Number.isFinite(expiresAt) && Number.isFinite(now) && expiresAt > now && expiresAt - now <= HELD_AHEAD_MAX_MS;

/**
 * Whether a request's time ran out `grace` ms ago or longer, or is one no request made in this launch can have.
 * Not while the server's time is unknown: nothing is closed for its time then.
 */
export const heldTimeOver = (expiresAt, now = heldNow(), grace = 0) =>
  Number.isFinite(expiresAt) &&
  Number.isFinite(now) &&
  (expiresAt + grace <= now || expiresAt - now > HELD_AHEAD_MAX_MS);
