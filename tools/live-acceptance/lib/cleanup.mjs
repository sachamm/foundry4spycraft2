/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Shared once-only cleanup and signal-shutdown coordination helpers.
 * Guarantees concurrent or repeated cleanup calls await the same in-flight promise
 * and never return early before servers stop and isolated data folders are deleted.
 */

/**
 * Wrap an async cleanup function so it executes at most once and every caller
 * (including a signal handler arriving during normal shutdown) awaits the exact
 * same in-flight promise until cleanup finishes.
 */
export function createOnceCleanup(fn) {
  let promise = null;
  return () => {
    if (!promise) {
      promise = Promise.resolve().then(fn);
    }
    return promise;
  };
}

/**
 * Coordinate abort state, active phase cleanup registration, and signal-safe shutdown.
 * - A signal during startup waits for the active startup cleanup.
 * - A signal between phases sets `aborted = true` (checked via `assertNotAborted`) and
 *   runs + awaits any late `registerCleanup` callback immediately.
 * - A signal during normal shutdown awaits the already-in-flight `shutdown()` promise.
 */
export function createShutdownCoordinator({ onShutdown }) {
  let aborted = false;
  let activeCleanup = null;
  const lateCleanups = [];

  const runShutdownOnce = createOnceCleanup(async () => {
    await onShutdown(() => activeCleanup);
  });

  const registerCleanup = fn => {
    if (!fn) {
      activeCleanup = null;
      return;
    }
    if (aborted) {
      const p = Promise.resolve().then(() => fn());
      lateCleanups.push(p);
      return;
    }
    activeCleanup = fn;
  };

  const shutdown = async () => {
    let primaryErr = null;
    try {
      await runShutdownOnce();
    } catch (err) {
      primaryErr = err;
    }
    while (lateCleanups.length > 0) {
      const batch = lateCleanups.splice(0, lateCleanups.length);
      const settled = await Promise.allSettled(batch);
      for (const item of settled) {
        if (item.status === "rejected" && !primaryErr) primaryErr = item.reason;
      }
    }
    if (primaryErr) throw primaryErr;
  };

  const assertNotAborted = phase => {
    if (aborted) {
      throw new Error(`Aborted by signal before ${phase}.`);
    }
  };

  const handleSignal = async (_sig, { onAfterCleanup = null, onExit = null } = {}) => {
    aborted = true;
    try {
      await shutdown();
    } catch (err) {
      console.error(`Cleanup error during signal shutdown: ${err?.message ?? err}`);
    }
    try {
      onAfterCleanup?.();
    } catch {}
    onExit?.(130);
  };

  return {
    get aborted() {
      return aborted;
    },
    registerCleanup,
    assertNotAborted,
    shutdown,
    handleSignal
  };
}
