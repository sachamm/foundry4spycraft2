/**
 * Another user's change that reaches this client while a step is running. Foundry applies such a change first and then
 * tells every update hook who made it; the documents in the tests have no hooks of their own.
 */

/** The hook listeners `installUndo` adds, kept away from the test's own Hooks. */
function undoListeners(installUndo) {
  const listeners = [],
    had = globalThis.Hooks;
  globalThis.Hooks = { on: (name, run) => void listeners.push([name, run]) };
  try {
    installUndo();
  } finally {
    globalThis.Hooks = had;
  }
  return (name, ...args) => listeners.forEach(([on, run]) => on === name && run(...args));
}

/**
 * The first time this client writes `path` to the actor, someone else writes `change` to it too.
 * @param {() => void} installUndo
 * @param {object} actor
 * @param {string} path     What the step writes: any key that has this in it
 * @param {object} change   The other user's update
 * @param {{first?: boolean}} [options]  `first`: theirs arrives before this client's write, not just after it
 * @returns {{arrived: boolean, stop: () => void}}  `arrived` once it was made; `stop` gives the actor its own update back
 */
export function outsideDuring(installUndo, actor, path, change, { first = false } = {}) {
  const fire = undoListeners(installUndo),
    update = actor.update,
    outside = {
      arrived: false,
      stop: () => {
        actor.update = update;
      }
    };
  const write = async (patch, userId) => {
    const result = await update.call(actor, patch);
    fire("updateActor", actor, patch, {}, userId);
    return result;
  };
  actor.update = async patch => {
    const now = !outside.arrived && Object.keys(patch).some(key => key.includes(path));
    if (now) outside.arrived = true;
    if (now && first) await write(change, "someone-else");
    const result = await write(patch, game.user.id);
    if (now && !first) await write(change, "someone-else");
    return result;
  };
  return outside;
}
