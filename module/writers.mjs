/**
 * Which connected client writes shared state, so only one of them does. Pure: rules modules use it too.
 */

/** True on the client of the active GC that Foundry has chosen to lead (game.users.activeGM). */
export const isLeadGM = (game = globalThis.game) =>
  game?.user?.isGM === true && game.users?.activeGM?.id === game.user.id;

/**
 * On a write a GC's client makes for a player who asked it to (gc-relay.mjs): the ids of those players. It travels
 * with the write as one of its options, so the player's own client can tell the write belongs to its step (undo.mjs).
 */
export const FOR_USERS = "spycraft2ForUsers";
/** The players whose requests this GC's client is carrying out right now, one entry for each request. */
export const serving = [];

/**
 * Orders user ids by code unit, so every client agrees whatever its language: localeCompare follows each browser's
 * collation and could put the same two ids in a different order on two players' clients.
 */
export const byUserId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * The one connected user who writes for a character: the active GC, or with no GC connected the connected owner
 * whose id sorts first (byUserId). null when nobody connected may write it.
 */
export function primaryWriterFor(actor, game = globalThis.game) {
  if (game?.users?.activeGM) return game.users.activeGM;
  const users = typeof game?.users?.[Symbol.iterator] === "function" ? [...game.users] : [];
  return users.filter(user => user.active && actor?.testUserPermission?.(user, "OWNER")).sort(byUserId)[0] ?? null;
}

/**
 * A per-character queue for reconcile hooks: `work(actor)` runs soon, once for any number of calls in a row, and
 * again if another call arrives while it runs. Callers check first that this client is the one that writes.
 */
export function writerQueue(work, onError = () => {}) {
  const pending = new WeakMap();
  return actor => {
    const queued = pending.get(actor);
    if (queued) {
      queued.again = true;
      return queued.promise;
    }
    const state = { again: true };
    pending.set(actor, state);
    state.promise = Promise.resolve()
      .then(async () => {
        do {
          state.again = false;
          await work(actor);
        } while (state.again);
      })
      .catch(onError)
      .finally(() => pending.delete(actor));
    return state.promise;
  };
}
