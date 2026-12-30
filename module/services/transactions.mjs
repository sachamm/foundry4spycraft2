import { missingRollBenefit } from "../rules/action-die-payments.mjs";
import { cardActors, cardEntries, projectedCard } from "../rules/roll-ledger.mjs";
import { characterName } from "../rules/token-numbers.mjs";
import { primaryWriterFor } from "../writers.mjs";
import { shakenRules } from "../rules/shaken.mjs";
import { GM_TOKEN_PREFIX, gmLockingActive, lockTable, requestLock } from "../rules/gm-locks.mjs";
import { countNoun, loc } from "../i18n.mjs";
import { systemDialog } from "../apps/dialog-theme.mjs";
import {
  GC_RESOURCE_LOCK_ID,
  JOURNAL_RESOURCE_LOCK_ID,
  boostCardScope,
  resourceScope,
  isResourceLock,
  RESOURCE_LOCK_ID,
  RULE_RESOURCE_LOCK_ID
} from "../rules/resource-locks.mjs";
import { Refusal, decline, refuseStep, withoutExpectedServerError } from "../error-notices.mjs";
export { GC_RESOURCE_LOCK_ID, JOURNAL_RESOURCE_LOCK_ID, isResourceLock, RESOURCE_LOCK_ID, RULE_RESOURCE_LOCK_ID };
/** v14 native embedded-document uniqueness serializes resource transactions across clients.
 * Uses the authenticated document API and existing ownership, without a privileged socket relay.
 */
const scopeQueues = new Map();
const lockKey = (actor, scope) => `${actor.uuid}:${scope}`;
const held = new Map();
export class ResourceBusyError extends Refusal {}
/** Another transaction holds this character's lock right now. It clears by itself when that one finishes. */
export class ResourceLockedError extends ResourceBusyError {}
const BACKGROUND_RETRIES = 6;
const BACKGROUND_DELAY_MS = 350;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
export function requireSettledPeriod(allow = false) {
  const stored = globalThis.game?.settings?.get?.("spycraft2", "usagePeriodReview"),
    review = stored?.needsReview ? stored : (globalThis.game?.spycraft2?.pendingUsagePeriodReview ?? stored);
  if (!allow && review?.needsReview)
    throw new ResourceBusyError(loc`The GC must review the interrupted start before further resource use.`);
}

/**
 * One local barrier for every participant, acquired together to prevent reciprocal-queue deadlocks.
 *
 * `background` is for bookkeeping nobody asked for (a hook that reconciles a derived value after a character
 * changes). When the character is locked by someone's own action, such work waits and tries again instead of
 * putting a warning on screen about a transaction the viewer did not start.
 *
 * A busy character is shown as a notice here and the result is null. `throwBusy` is for work whose caller goes on
 * to further writes when this resolves (a usage period that a mission step waits on): the busy refusal is thrown to
 * that caller instead, which reports it and stops.
 */
export function queueResources(
  actors,
  work,
  { messages = [], allowPeriodReview = false, background = false, throwBusy = false } = {}
) {
  const unique = [...new Map(actors.filter(Boolean).map(actor => [actor.uuid, actor])).values()].sort((a, b) =>
    a.uuid < b.uuid ? -1 : a.uuid > b.uuid ? 1 : 0
  );
  const previous = unique.map(actor => (actor._actionDieQueue ?? Promise.resolve()).catch(() => {}));
  const pending = Promise.all(previous)
    .then(async () => {
      const attempt = () => {
        requireSettledPeriod(allowPeriodReview);
        const backend = globalThis.game?.spycraft2?.resourceLocks;
        if (globalThis.game?.ready && !backend)
          throw new Error(loc`The resource transaction service is unavailable. Reload the world before spending.`);
        return backend ? backend.run(unique, work, { messages, allowPeriodReview, background }) : work();
      };
      if (!background) return attempt();
      // The lock is taken before any work starts, so trying again never repeats part of the work.
      for (let tries = 0; ; tries++)
        try {
          return await attempt();
        } catch (error) {
          if (!(error instanceof ResourceLockedError) || tries >= BACKGROUND_RETRIES) throw error;
          await wait(BACKGROUND_DELAY_MS * (tries + 1));
        }
    })
    .catch(error => {
      if (error instanceof ResourceBusyError && !throwBusy) {
        if (background && error instanceof ResourceLockedError)
          console.debug(
            "Field Agent's Handbook | Background bookkeeping skipped: the character stayed busy.",
            error.message
          );
        else refuseStep(error.message);
        return null;
      }
      throw error;
    });
  for (const actor of unique) actor._actionDieQueue = pending.catch(() => {});
  return pending;
}

/**
 * Before a locked step spends, check with the server that this client's lock on the character is still the stored
 * one. A client that was suspended or cut off for longer than LOCK_QUIET_MS can have had its lock given up on; this
 * stops it from spending on its return. Nothing to check when this client holds no document lock on the character
 * (no lock service, or the GC's client arbitrates).
 */
export async function confirmLockHeld(actor, scope = RESOURCE_LOCK_ID) {
  const token = held.get(lockKey(actor, scope));
  if (!token || String(token).startsWith(GM_TOKEN_PREFIX)) return;
  // A read does not restart other clients' quiet time (only a mark does), so it shows the lock is still ours now
  // but does not make it fresh: until the next mark lands, every write reads again.
  const stored = (await readActor(actor)).items.get(scope)?.flags?.spycraft2?.resourceLock?.token;
  if (stored !== token)
    throw new ResourceLockedError(
      loc`${characterName(actor)}: this step waited too long and another took its turn. Nothing was spent; check the card and try again.`
    );
}
/** Call only inside queueResources with the paying actor included in its participants. */
export async function payLockedActionDice(actor, count, perform) {
  if (!actor.isOwner) throw new Refusal(loc`You must own the paying character.`);
  await confirmLockHeld(actor);
  const shaken = shakenRules(actor.system);
  if (shaken.needsReview || shaken.spendingForbidden)
    throw new Error(
      shaken.needsReview
        ? loc`Review the paying character’s Shaken sources.`
        : loc`Shaken IV: no action dice may be spent at all (p.342).`
    );
  if (!Number.isSafeInteger(count) || count < 1 || count > (actor.system.actionDice?.value ?? 0))
    throw new Refusal(loc`Not enough action dice remain.`);
  await actor.update({ "system.actionDice.value": actor.system.actionDice.value - count });
  try {
    return await perform();
  } catch (error) {
    try {
      await actor.update({ "system.actionDice.value": actor.system.actionDice.value + count });
    } catch (refundError) {
      // Keep the original failure visible: losing it behind the refund error hides why the spend failed.
      throw new AggregateError(
        [error, refundError],
        loc`${error?.message ?? error} The ${count} ${countNoun(count, loc`action die`, loc`action dice`)} spent ${count === 1 ? loc`was` : loc`were`} not refunded; restore ${count === 1 ? loc`it` : loc`them`} by hand.`,
        { cause: refundError }
      );
    }
    throw error;
  }
}

async function readDocument(doc) {
  const result = await doc.constructor.database.get(doc.constructor, { query: { _id: doc.id } });
  if (result.length !== 1) throw new Error(loc`Cannot refresh ${doc.documentName} before its resource transaction.`);
  return result[0];
}
async function readActor(actor) {
  if (!actor.isToken) return readDocument(actor);
  // An unlinked token's resource overrides live in its Scene's ActorDelta, not its base Actor.
  const token = actor.token,
    scene = await readDocument(token.parent),
    fresh = scene.tokens.get(token.id)?.actor;
  if (!fresh) throw new Refusal(loc`The token was removed before its resource transaction.`);
  return fresh;
}
async function refreshActor(actor) {
  const fresh = await readActor(actor);
  actor.updateSource(fresh.toObject(), { recursive: false });
  if (!actor.isOwner) throw new Refusal(loc`Ownership changed while starting this resource transaction.`);
  return actor;
}
/** Lock tokens this client is creating right now: held already, though the server has not confirmed them yet. */
const creating = new Set();
const holdsHere = (actor, scope, token) =>
  !!token && (held.get(lockKey(actor, scope)) === token || creating.has(token));
/** Asks the client that took a lock whether it is still working under it. */
export const HOLDS_LOCK_QUERY = "spycraft2.holdsLock";
const HOLDER_TIMEOUT_MS = 3000;
/**
 * While a client works under a lock it marks it every LOCK_BEAT_MS (most locks are gone long before the first mark).
 * A lock left unmarked for LOCK_QUIET_MS is given up on.
 */
export const LOCK_BEAT_MS = 10000;
export const LOCK_QUIET_MS = 30000;
// A disconnected client's buffered writes still land when it comes back, so going offline earns no shorter wait.
export const LOCK_OFFLINE_QUIET_MS = LOCK_QUIET_MS;
/** Operation journal writes are short server-setting commits, so their lock clears sooner than 15s lease failover. */
export const JOURNAL_LOCK_BEAT_MS = 2_500;
export const JOURNAL_LOCK_QUIET_MS = 8_000;
export const JOURNAL_LOCK_FRESH_MS = 4_000;
const lockBeatMs = scope => (scope === JOURNAL_RESOURCE_LOCK_ID ? JOURNAL_LOCK_BEAT_MS : LOCK_BEAT_MS);
const lockQuietMs = (scope, active) =>
  scope === JOURNAL_RESOURCE_LOCK_ID ? JOURNAL_LOCK_QUIET_MS : active ? LOCK_QUIET_MS : LOCK_OFFLINE_QUIET_MS;
const lockFreshMs = scope => (scope === JOURNAL_RESOURCE_LOCK_ID ? JOURNAL_LOCK_FRESH_MS : LOCK_FRESH_MS);
/** This client's clock for lock timing; tests move it. */
export const lockClock = { now: () => Date.now() };
/**
 * When this client last saw each lock change (created or marked), by its own clock, so that a difference between two
 * machines' clocks cannot make a live lock look old.
 */
const lockSeen = new Map();
const lockMark = lock => `${lock?.token}|${lock?.beat ?? lock?.started ?? ""}`;
function quietFor(actor, scope, lock, now = lockClock.now()) {
  const key = lockKey(actor, scope),
    mark = lockMark(lock),
    seen = lockSeen.get(key);
  if (seen?.mark === mark) return now - seen.at;
  lockSeen.set(key, { mark, at: now });
  return 0;
}
/** Note a lock as it arrives on this client (create and mark hooks), so its quiet time counts from then. */
export function noteLock(item, now = lockClock.now()) {
  const lock = item?.flags?.spycraft2?.resourceLock,
    actor = item?.parent;
  if (!lock?.token || !actor?.uuid) return;
  const key = lockKey(actor, item.id),
    mark = lockMark(lock);
  if (lockSeen.get(key)?.mark !== mark) lockSeen.set(key, { mark, at: now });
}
/**
 * Writes that make, mark or remove a lock carry this option, so the write fence (see `installLockFence`) lets them
 * through.
 */
export const LOCK_WRITE = "spycraft2LockWrite";
/**
 * Each document lock this client holds, with when it was last known to be this client's own (by this client's clock,
 * taken when the confirming mark was sent). Another client gives a lock up only after LOCK_QUIET_MS without a
 * mark, counted from when it saw that mark, which cannot be before it was sent. So a lock confirmed less than
 * LOCK_FRESH_MS ago is still this client's, and only an older one has to be checked with the server.
 */
const ownLocks = new Map();
export const LOCK_FRESH_MS = LOCK_QUIET_MS / 2;
function noteOwnLock(key, token, at) {
  const entry = ownLocks.get(key);
  if (entry?.token === token) entry.at = Math.max(entry.at, at);
}
function startBeat(actor, scope, token, at) {
  const key = lockKey(actor, scope);
  const timer = setInterval(() => {
    if (held.get(key) !== token) return stopBeat(actor, scope);
    const sent = lockClock.now();
    actor
      .updateEmbeddedDocuments?.("Item", [{ _id: scope, "flags.spycraft2.resourceLock.beat": sent }], {
        render: false,
        [LOCK_WRITE]: true
      })
      ?.then?.(docs => {
        // The mark goes by id, so it lands on whatever lock is stored now. Only a mark that landed on this client's
        // own lock confirms it; one that landed on another client's lock means this one was given up on, and the
        // write fence has to read before anything else is written.
        if (docs?.[0]?.flags?.spycraft2?.resourceLock?.token === token) return noteOwnLock(key, token, sent);
        const entry = ownLocks.get(key);
        if (entry?.token !== token) return;
        clearInterval(entry.timer);
        entry.at = -Infinity;
      })
      ?.catch?.(error => console.warn("Field Agent's Handbook | Could not mark a held resource lock", error));
  }, lockBeatMs(scope));
  timer.unref?.();
  ownLocks.set(key, { actor, scope, token, at, timer });
}
function stopBeat(actor, scope) {
  const key = lockKey(actor, scope);
  clearInterval(ownLocks.get(key)?.timer);
  ownLocks.delete(key);
}
/**
 * Before this client writes anything while it holds a lock it has not confirmed for LOCK_FRESH_MS (it was suspended,
 * cut off, or its marks failed), check with the server that the lock is still its own. If another client has given it
 * up in the meantime, the write is refused, so a client coming back never spends or records anything on top of
 * whoever went next. That includes a refund in a failed step's clean-up: with the lock gone, the character may
 * already have moved on, so the card is left for the table to review rather than written over. In the usual case
 * every lock is fresh and this costs nothing.
 */
export async function fenceHeldLocks(now = lockClock.now()) {
  for (const { actor, scope, token, at } of [...ownLocks.values()])
    if (held.get(lockKey(actor, scope)) === token && now - at >= lockFreshMs(scope))
      await confirmLockHeld(actor, scope);
}
const FENCED = Symbol("spycraft2LockFence");
/**
 * Puts `fenceHeldLocks` in front of every create, update and delete this client sends, so no locked step can write
 * past a lock it has lost, whichever code path does the writing. Call during `init`.
 */
export function installLockFence(backend = globalThis.CONFIG?.DatabaseBackend) {
  if (!backend || backend[FENCED]) return;
  for (const method of ["create", "update", "delete"]) {
    const send = backend[method];
    if (typeof send !== "function") continue;
    backend[method] = async function (documentClass, operation, ...rest) {
      if (ownLocks.size && !operation?.[LOCK_WRITE]) await fenceHeldLocks();
      return send.call(this, documentClass, operation, ...rest);
    };
  }
  backend[FENCED] = true;
}
/**
 * A lock nobody is working under any more, so it can be removed without asking the GC: this client does not hold it,
 * the client that took it does not say it still does, and nobody has marked it for a while (see LOCK_BEAT_MS). A
 * client working under its lock, even with one of its dialogs open, keeps marking it, so its lock stays. A reload or a
 * closed browser mid-step stops the marks, and the lock goes after LOCK_QUIET_MS. Bookkeeping locks keep their own rule (see `abandonedBackgroundLock`).
 */
export async function abandonedLock(item, actor, scope = RESOURCE_LOCK_ID, now = lockClock.now()) {
  const lock = item?.flags?.spycraft2?.resourceLock;
  if (!lock?.token || holdsHere(actor, scope, lock.token)) return false;
  if (abandonedBackgroundLock(item, actor, scope, now)) return true;
  const user = globalThis.game?.users?.get?.(lock.userId),
    quiet = quietFor(actor, scope, lock, now);
  if (quiet < lockQuietMs(scope, user?.active)) return false;
  // Quiet for long enough. A holder that still answers "mine" keeps it all the same (a mark may have been lost).
  if (!user?.active || typeof user.query !== "function") return true;
  try {
    return (
      (await user.query(
        HOLDS_LOCK_QUERY,
        { actorUuid: actor.uuid, scope, token: lock.token },
        { timeout: HOLDER_TIMEOUT_MS }
      )) !== true
    );
  } catch {
    return true;
  }
}
/**
 * A bookkeeping lock nobody is working under any more. Bookkeeping (see `background` on queueResources) only
 * recomputes derived values and finishes in moments, so one that is still there well after it started was left by a
 * client that closed mid-step. Removing it loses nothing: the next bookkeeping pass recomputes the same values.
 * A lock taken for someone's own action is never treated this way; it stays for the GC to review.
 */
export const BACKGROUND_LOCK_STALE_MS = 30000;
export function abandonedBackgroundLock(item, actor, scope = RESOURCE_LOCK_ID, now = Date.now()) {
  const lock = item?.flags?.spycraft2?.resourceLock;
  if (!lock?.background || !Number.isFinite(lock.started)) return false;
  return held.get(lockKey(actor, scope)) !== lock.token && now - lock.started >= BACKGROUND_LOCK_STALE_MS;
}
/**
 * Removing an abandoned lock is done by one client only, so two clients that both still see the old lock cannot
 * each remove "it" and have the second removal take away the lock the first one has just created. That client is
 * the active GC, or with no GC connected the first connected owner. It re-reads the character, removes the lock
 * only if the stored one is still the abandoned one, and handles one such request at a time per character.
 */
export const CLEAR_LOCK_QUERY = "spycraft2.clearAbandonedLock";
// Long enough for the clearing client to ask the holder itself and read the character twice.
const CLEAR_TIMEOUT_MS = 10000;
const clearing = new Map();
// With nobody else connected who may write it, this client clears the lock itself.
const lockClearer = (actor, game = globalThis.game) => primaryWriterFor(actor, game) ?? game?.user ?? null;
function clearAbandonedLock(actor, scope) {
  const key = lockKey(actor, scope);
  const run = (clearing.get(key) ?? Promise.resolve())
    .catch(() => {})
    .then(async () => {
      const stored = (await readActor(actor)).items.get(scope);
      if (!isResourceLock(stored) || !(await abandonedLock(stored, actor, scope))) return false;
      // Asking the holder takes a moment, in which it can finish and take a new lock under the same id: remove only
      // the lock that was judged abandoned.
      const mark = lockMark(stored.flags.spycraft2.resourceLock),
        current = (await readActor(actor)).items.get(scope);
      if (lockMark(current?.flags?.spycraft2?.resourceLock) !== mark) return false;
      // Known limit: the delete goes by id and cannot test the token, so a lock taken in the moment between this
      // read and the delete would go too. A live holder answers before any of this, which keeps that gap rare.
      await actor.deleteEmbeddedDocuments("Item", [scope], { render: false, [LOCK_WRITE]: true });
      return true;
    });
  clearing.set(
    key,
    run.catch(() => {})
  );
  return run;
}
/**
 * At load: start each lock's quiet time now, and remove the locks this same user took in its previous session, which
 * a reload or a closed window cut off mid-transaction, on world actors and unlinked tokens' actors. Foundry admits one connection per user, so a lock under this
 * user's id that this client does not hold has no one working under it. Only the client that clears locks
 * (`lockClearer`, the active GC) removes them; a player's own are left to the usual quiet time. Resolves to the
 * number removed.
 */
export async function clearOwnLeftLocks(world = globalThis.game) {
  const me = world?.user;
  if (!me?.id) return 0;
  let removed = 0;
  // World actors and unlinked tokens' actors, as a period change locks them (periodResourceActors).
  const actors = [...(world.actors ?? [])];
  for (const scene of world.scenes ?? [])
    for (const token of scene.tokens ?? []) if (token.actor?.isToken) actors.push(token.actor);
  for (const actor of new Map(actors.map(actor => [actor.uuid, actor])).values())
    for (const scope of [RESOURCE_LOCK_ID, GC_RESOURCE_LOCK_ID, RULE_RESOURCE_LOCK_ID, JOURNAL_RESOURCE_LOCK_ID]) {
      const item = actor.items?.get?.(scope);
      if (!isResourceLock(item)) continue;
      noteLock(item);
      const lock = item.flags.spycraft2.resourceLock;
      if (lock.userId !== me.id || holdsHere(actor, scope, lock.token) || lockClearer(actor, world)?.id !== me.id)
        continue;
      try {
        const current = (await readActor(actor)).items.get(scope);
        if (lockMark(current?.flags?.spycraft2?.resourceLock) !== lockMark(lock)) continue;
        await actor.deleteEmbeddedDocuments("Item", [scope], { render: false, [LOCK_WRITE]: true });
        removed++;
      } catch (error) {
        console.warn(`Spycraft 2.0 | Could not remove a resource lock left on ${actor.name}`, error);
      }
    }
  return removed;
}
async function requestLockClear(actor, scope) {
  const clearer = lockClearer(actor);
  if (!clearer) return false;
  if (clearer.isSelf || clearer.id === globalThis.game?.user?.id) return clearAbandonedLock(actor, scope);
  try {
    return (
      (await clearer.query(CLEAR_LOCK_QUERY, { actorUuid: actor.uuid, scope }, { timeout: CLEAR_TIMEOUT_MS })) === true
    );
  } catch {
    return false;
  }
}
/**
 * The GC who arbitrates changed (the one who kept this client's locks left, or a GC who leads ahead of that one
 * joined) and starts with none of them: name the ones still held here to that GC, so a second spend on the same
 * character waits for the first as before. Asking again with the same token takes nothing twice. A lock given back
 * while this ran is given back to the new GC too.
 * @returns {Promise<{kept: number, unanswered: number}>} locks the GC now keeps, and locks it has not answered for
 */
export async function reassertGmLocks() {
  const done = { kept: 0, unanswered: 0 };
  if (!gmLockingActive()) return done;
  for (const [key, token] of [...held]) {
    if (!String(token).startsWith(GM_TOKEN_PREFIX) || held.get(key) !== token) continue;
    const answer = await requestLock("acquire", [key], token, { renaming: true });
    if (answer?.unreachable) done.unanswered += 1;
    if (!answer?.ok) continue;
    if (held.get(key) === token) done.kept += 1;
    else await requestLock("release", [key], token);
  }
  return done;
}
/** How often, and how many times, locks are named again to a GC whose page has not started answering yet. */
export const REASSERT_RETRY_MS = 2500;
export const REASSERT_TRIES = 12;
let reasserting = 0;
/** Name this client's locks to the GC who arbitrates now, again while that GC does not answer and locks are held. */
export async function handOverGmLocks({ wait = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  // A later change of GC starts over; the run before it stops at its next step.
  const run = ++reasserting;
  for (let tries = 0; tries < REASSERT_TRIES && run === reasserting; tries++) {
    if (!(await reassertGmLocks()).unanswered) return true;
    await wait(REASSERT_RETRY_MS);
  }
  return false;
}
/** Answer other clients' requests to clear an abandoned bookkeeping lock. Call during `init`. */
export function registerLockRecovery() {
  installLockFence();
  globalThis.Hooks?.on?.("userConnected", (user, connected) => {
    // Either way the GC who arbitrates may have changed: one leaving, or one who leads ahead of the others joining.
    if (user?.isGM) handOverGmLocks().catch(error => console.error(error));
  });
  CONFIG.queries[CLEAR_LOCK_QUERY] = async ({ actorUuid, scope } = {}, { user } = {}) => {
    if (!user?.id) return false;
    if (!resourceScope(scope)) return false;
    const actor = typeof actorUuid === "string" ? await fromUuid(actorUuid) : null;
    if (
      actor?.documentName !== "Actor" ||
      !actor.isOwner ||
      !actor.testUserPermission?.(user, "OWNER") ||
      lockClearer(actor)?.id !== game.user.id
    )
      return false;
    return clearAbandonedLock(actor, scope);
  };
  // Every client keeps its own record of when each lock last changed (see quietFor).
  for (const hook of ["createItem", "updateItem"])
    globalThis.Hooks?.on?.(hook, item => {
      if (isResourceLock(item)) noteLock(item);
    });
  globalThis.Hooks?.on?.("deleteItem", item => {
    if (isResourceLock(item) && item.parent?.uuid) lockSeen.delete(lockKey(item.parent, item.id));
  });
  // Another client asks whether this one still works under a lock it took.
  CONFIG.queries[HOLDS_LOCK_QUERY] = async ({ actorUuid, scope, token } = {}) => {
    if (typeof actorUuid !== "string" || typeof token !== "string") return true;
    return held.get(lockKey({ uuid: actorUuid }, scope)) === token || creating.has(token);
  };
}
/** Pauses before a held lock is reported, in milliseconds. */
const LOCK_RETRY_MS = [100, 250, 500];
/** Wait for a lock another client just took to be released; true once it has gone. */
async function lockCleared(actor, scope) {
  for (const delay of [...LOCK_RETRY_MS, 1000]) {
    await new Promise(resolve => setTimeout(resolve, delay));
    if (!actor.items.get(scope)) return true;
  }
  return false;
}
async function acquire(actor, scope = RESOURCE_LOCK_ID, { background = false } = {}) {
  if (!actor.isOwner) throw new Refusal(loc`You must own each character whose resources are being used.`);
  let existing = actor.items.get(scope);
  // Once the clearing client confirms the removal, go on to create the lock: the server still admits only one.
  if (existing && isResourceLock(existing) && (await abandonedLock(existing, actor, scope)))
    if (await requestLockClear(actor, scope)) existing = null;
  // Most transactions finish in well under a second, so wait a little before telling anyone (above all a player
  // who only opened a sheet) that one is in progress.
  for (const delay of LOCK_RETRY_MS) {
    if (!existing || !isResourceLock(existing)) break;
    await new Promise(resolve => setTimeout(resolve, delay));
    existing = actor.items.get(scope);
  }
  if (existing) {
    if (isResourceLock(existing))
      throw new ResourceLockedError(
        loc`${characterName(actor)}: a resource transaction is in progress. Try again in a moment.`
      );
    throw new Error(loc`${characterName(actor)}: the reserved resource-document ID is already used by another item.`);
  }
  // When the world asks the GC's client to arbitrate, the lock lives in that client's memory and nothing is written
  // to the character (module/rules/gm-locks.mjs). An unreachable GC falls back to the document lock below.
  if (!boostCardScope(scope) && gmLockingActive()) {
    const gmToken = GM_TOKEN_PREFIX + foundry.utils.randomID();
    const answer = await requestLock("acquire", [lockKey(actor, scope)], gmToken);
    if (answer.ok) {
      held.set(lockKey(actor, scope), gmToken);
      return gmToken;
    }
    if (!answer.unreachable)
      throw new ResourceLockedError(
        loc`${characterName(actor)}: a resource transaction is in progress. Try again in a moment.`
      );
  }
  const token = foundry.utils.randomID(),
    data = {
      _id: scope,
      name: "Spycraft resource transaction",
      type: "gear",
      system: { quantity: 0, weight: 0, carried: false },
      flags: {
        spycraft2: {
          resourceLock: {
            token,
            userId: game.user.id,
            started: Date.now(),
            ...(background ? { background: true } : {})
          }
        }
      }
    };
  let docs, sent;
  creating.add(token);
  try {
    // Two clients can both see no lock and both ask for it; the server admits one. The other waits for that
    // transaction to end and asks once more, so a GC with a second GM connected is not stopped half way.
    for (let attempt = 0; ; attempt++)
      try {
        sent = lockClock.now();
        docs = await withoutExpectedServerError(new RegExp(`_id \\[${scope}\\] already exists`), () =>
          actor.createEmbeddedDocuments("Item", [data], { keepId: true, render: false, [LOCK_WRITE]: true })
        );
        break;
      } catch (error) {
        if (!/already exists/.test(String(error?.message ?? error))) throw error;
        if (attempt >= 1 || !(await lockCleared(actor, scope)))
          throw new ResourceLockedError(
            loc`${characterName(actor)}: another client started a resource transaction. Retry after it finishes.`
          );
      }
    const lock = docs[0];
    if (docs.length !== 1 || lock.id !== scope || lock.flags.spycraft2.resourceLock.token !== token)
      throw new Error(loc`The server did not create the expected resource transaction lock.`);
    held.set(lockKey(actor, scope), token);
    startBeat(actor, scope, token, sent);
  } finally {
    creating.delete(token);
  }
  return token;
}
async function release(actor, token, scope = RESOURCE_LOCK_ID) {
  if (String(token).startsWith(GM_TOKEN_PREFIX)) {
    try {
      await requestLock("release", [lockKey(actor, scope)], token);
    } finally {
      if (held.get(lockKey(actor, scope)) === token) held.delete(lockKey(actor, scope));
    }
    return;
  }
  stopBeat(actor, scope);
  try {
    const fresh = await readActor(actor),
      lock = fresh.items.get(scope);
    if (lock?.flags?.spycraft2?.resourceLock?.token === token) {
      if (scope === RESOURCE_LOCK_ID) actor.updateSource(fresh.toObject(), { recursive: false });
      else if (!actor.items.has(scope)) actor.updateSource({ items: fresh.toObject().items }, { recursive: false });
      await actor.deleteEmbeddedDocuments("Item", [scope], { render: false, [LOCK_WRITE]: true });
    }
  } finally {
    if (held.get(lockKey(actor, scope)) === token) held.delete(lockKey(actor, scope));
  }
}
export async function runNativeResourceTransaction(
  actors,
  work,
  { messages = [], allowPeriodReview = false, background = false } = {}
) {
  const locks = [];
  let result;
  try {
    for (const actor of [...actors].sort((a, b) => (a.uuid < b.uuid ? -1 : a.uuid > b.uuid ? 1 : 0))) {
      const root = actor.isToken && locks.find(lock => !lock.actor.isToken && lock.actor.id === actor.token?.actorId);
      if (root) {
        const fresh = await readActor(actor),
          inherited = fresh.items.get(RESOURCE_LOCK_ID);
        if (inherited?.flags?.spycraft2?.resourceLock?.token === root.token) {
          held.set(lockKey(actor, RESOURCE_LOCK_ID), root.token);
          locks.push({ actor, token: root.token, covered: true });
          continue;
        }
      }
      locks.push({ actor, token: await acquire(actor, RESOURCE_LOCK_ID, { background }) });
    }
    // Everything below is read fresh from the server while the locks are held, before any work. The reads do not
    // depend on one another, so they go out together: one wait in place of one per setting, actor and message.
    const periods = Promise.all([
      refreshWorldSetting("spycraft2", "usagePeriods"),
      refreshWorldSetting("spycraft2", "usagePeriodReview")
    ]).then(() => requireSettledPeriod(allowPeriodReview));
    const refreshed = [
      periods,
      ...actors.map(actor => refreshActor(actor)),
      ...[...new Set(messages)].map(async message => {
        const originalActor = message.flags?.spycraft2?.actorUuid,
          fresh = await readDocument(message);
        if (fresh.flags?.spycraft2?.actorUuid !== originalActor)
          throw new Refusal(loc`The roll’s acting character changed before this transaction.`);
        message.updateSource(fresh.toObject(), { recursive: false });
        if (message.blind && !game.user.isGM) throw new Refusal(loc`The GC resolves secret results.`);
      })
    ];
    // Wait for every read to end before reporting a failure, so no refresh is still landing after the locks go.
    const failed = (await Promise.allSettled(refreshed)).find(outcome => outcome.status === "rejected");
    if (failed) throw failed.reason;
    result = await work();
  } finally {
    const failures = [];
    for (const lock of locks.reverse())
      try {
        if (lock.covered) held.delete(lockKey(lock.actor, RESOURCE_LOCK_ID));
        else await release(lock.actor, lock.token);
      } catch (error) {
        failures.push(error);
      }
    // Cleanup failure must not pretend a committed resource action failed and invite a duplicate retry.
    if (failures.length) {
      console.warn("Field Agent's Handbook | Resource lock cleanup failed", ...failures);
      ui.notifications.warn(
        loc`Resource transaction finished, but its lock needs GC recovery. Check the result before retrying.`
      );
    }
  }
  return result;
}
export async function recoverResourceTransaction(actor, { confirmed = false, scope = RESOURCE_LOCK_ID } = {}) {
  if (!game.user.isGM) throw new Refusal(loc`Only the GC can recover an interrupted resource transaction.`);
  if (held.has(lockKey(actor, scope)))
    throw new Refusal(loc`This client is still executing that resource transaction.`);
  // A lock arbitrated by this GC's client is simply dropped; there is no document to remove.
  const arbitrated = lockTable.holder(lockKey(actor, scope));
  if (arbitrated) {
    const holder = game.users.get(arbitrated.userId);
    const agreed =
      confirmed ||
      (await systemDialog.confirm({
        window: { title: loc`Recover interrupted resource transaction` },
        rejectClose: false,
        content: `<p>${loc`Check the result and current resources before retrying. Make sure ${foundry.utils.escapeHTML(holder?.name ?? loc`the original user`)} is no longer carrying out this action.`}</p>`
      }));
    if (!agreed) return null;
    lockTable.clear(lockKey(actor, scope));
    ui.notifications.info(loc`The interrupted resource transaction was cleared.`);
    return true;
  }
  const fresh = await readActor(actor),
    lock = fresh.items.get(scope);
  if (!isResourceLock(lock)) return decline(loc`There is no interrupted resource transaction to recover.`);
  if (!confirmed) {
    const user = game.users.get(lock.flags.spycraft2.resourceLock.userId),
      input = await systemDialog.input({
        window: { title: loc`Recover interrupted resource transaction` },
        rejectClose: false,
        content: `<p>${loc`Check the result and current resources before retrying. Coordinate with ${foundry.utils.escapeHTML(user?.name ?? loc`the original user`)} to ensure their action has stopped.`}</p><label><input type="checkbox" name="confirmed" /> ${loc`No client is still executing this resource transaction`}</label>`
      });
    if (!input?.confirmed) return null;
  }
  // Re-read after the declaration so a replacement transaction is never cleared accidentally.
  const current = await readActor(actor);
  if (current.items.get(scope)?.flags?.spycraft2?.resourceLock?.token !== lock.flags.spycraft2.resourceLock.token)
    throw new Refusal(loc`The resource transaction changed; it was not cleared.`);
  if (scope === RESOURCE_LOCK_ID) actor.updateSource(current.toObject(), { recursive: false });
  else if (!actor.items.has(scope)) actor.updateSource({ items: current.toObject().items }, { recursive: false });
  return actor.deleteEmbeddedDocuments("Item", [scope], { render: false, [LOCK_WRITE]: true });
}
export const nativeResourceLocks = {
  native: true,
  run: runNativeResourceTransaction,
  recover: recoverResourceTransaction
};

export const nativeResourceTransactionsEnabled = (world = globalThis.game) =>
  world?.spycraft2?.resourceLocks?.native === true;
/** Refresh only a known world setting through its authenticated document API. */
export async function refreshWorldSetting(namespace, key, world = globalThis.game) {
  const doc = world?.settings?.get?.(namespace, key, { document: true });
  const SettingClass =
    doc?.constructor ?? world?.settings?.storage?.get?.("world")?.documentClass ?? globalThis.Setting;
  if (!SettingClass?.database?.get) return null;
  const matches = await SettingClass.database.get(SettingClass, { query: { key: `${namespace}.${key}` } });
  if (matches.length > 1) throw new Error(loc`Ambiguous world setting ${namespace}.${key}.`);
  if (!matches.length) return null;
  const fresh = matches[0];
  if (doc && doc.id === fresh.id) doc.updateSource(fresh.toObject(), { recursive: false });
  else {
    const storage = world?.settings?.storage?.get?.("world");
    if (doc?.id) storage?.delete?.(doc.id);
    storage?.set?.(fresh.id, fresh);
  }
  return fresh.value;
}
/** Period changes wait for every tracked actor/token resource action to finish. */
export function periodResourceActors() {
  const actors = [...(globalThis.game?.actors ?? [])];
  for (const scene of globalThis.game?.scenes ?? [])
    for (const token of scene.tokens ?? []) {
      const actor = token.actor;
      if (["agent", "npc"].includes(actor?.type) && actor.isToken) actors.push(actor);
    }
  return [...new Map(actors.map(actor => [actor.uuid, actor])).values()];
}

/**
 * Every actor whose derived numbers read the usage periods: world actors and every unlinked token's actor, NPCs
 * included. A period change refreshes them all and locks every participating resource holder above.
 */
export function periodRefreshActors() {
  const actors = [...(globalThis.game?.actors ?? [])];
  for (const scene of globalThis.game?.scenes ?? [])
    for (const token of scene.tokens ?? []) if (token.actor?.isToken) actors.push(token.actor);
  return [...new Map(actors.map(actor => [actor.uuid, actor])).values()];
}

/**
 * Shared settings use a distinct native mutex on the fixed bookkeeping parent, independent of its own dice.
 * `throwBusy`: as for queueResources, a held lock is thrown to the caller instead of shown here and resolved as null.
 */
export function queueResourceScope(actor, scope, work, { throwBusy = false } = {}) {
  const key = lockKey(actor, scope),
    previous = scopeQueues.get(key) ?? Promise.resolve();
  const pending = previous
    .then(async () => {
      const token = await acquire(actor, scope);
      try {
        return await work();
      } finally {
        try {
          await release(actor, token, scope);
        } catch (error) {
          ui.notifications.warn(
            loc`GC resource transaction finished, but its lock needs recovery. Check the result before retrying.`
          );
        }
      }
    })
    .catch(error => {
      if (error instanceof ResourceBusyError && !throwBusy) {
        ui.notifications.warn(error.message);
        return null;
      }
      throw error;
    });
  scopeQueues.set(
    key,
    pending.catch(() => {})
  );
  return pending;
}

/** Refresh a rule-scope participant only while its native rule lock is held. */
export async function refreshResourceActor(actor) {
  if (!held.has(lockKey(actor, RULE_RESOURCE_LOCK_ID)))
    throw new Error(loc`Acquire the rule-state lock before refreshing this actor.`);
  return refreshActor(actor);
}

/** Read an actual source card from the server under the participant’s independent rule mutex. */
export async function refreshRuleStateMessage(actor, message) {
  if (!held.has(lockKey(actor, RULE_RESOURCE_LOCK_ID)))
    throw new Error(loc`Acquire the rule-state lock before refreshing its source message.`);
  const originalActor = message.flags?.spycraft2?.actorUuid,
    fresh = await readDocument(message);
  if (fresh.flags?.spycraft2?.actorUuid !== originalActor)
    throw new Refusal(loc`The roll’s acting character changed before this rule-state transaction.`);
  message.updateSource(fresh.toObject(), { recursive: false });
  if (message.blind && !game.user.isGM) throw new Refusal(loc`The GC resolves secret results.`);
  return message;
}

// Only the grant write shares the payment mutex with Defense, healing and other grant consumers.
// Never run a dialog or a second actor payment under it.
export function writeGrantBalance(actor, write) {
  if (nativeResourceTransactionsEnabled())
    return queueResourceScope(actor, RESOURCE_LOCK_ID, async () => {
      await refreshActor(actor);
      return write();
    });
  const pending = (actor._actionDieQueue ?? Promise.resolve()).catch(() => {}).then(write);
  actor._actionDieQueue = pending.catch(() => {});
  return pending;
}

// Damage, Generous and the Shaken surcharge have per-roll limits. A separate item id leaves other
// cards independent, including other hits by the same actor. The server admits one holder.
export function withLimitedBoost(actor, message, work, { generous = false, donor } = {}) {
  const kind = message.flags?.spycraft2?.checkKind;
  const damage = kind === "damage";

  // A disconnected roller may have saved the debit without updating the message.
  const attempt = async () => {
    if (donor && nativeResourceTransactionsEnabled()) await refreshActor(donor);
    const current = message.flags.spycraft2;
    if (
      (generous || damage) &&
      cardEntries(message).some(
        ({ entry }) => entry.awaitingCard === "generousBoost" && missingRollBenefit(entry, current)
      )
    )
      return refuseStep(loc`Review the interrupted donation before repeating it.`);
    if (
      generous &&
      (current.generousBoost ||
        cardEntries(message).some(
          ({ entry: r }) => r.purpose === "Generous" && r.state === "reviewed" && r.benefitRemains
        ))
    )
      return refuseStep(loc`This roll has already benefited from Generous, even if another Pointman offers a die.`);
    if (damage && !current.boostSpent && projectedCard(message)?.boostSpent > 0)
      return refuseStep(loc`Only one action die may be spent to boost each damage result (p.61).`);
    return work();
  };
  return withRollCard(actor, message, attempt);
}
// Card scope is always outside the optional grant and limited-use scopes. No dialog waits under it.
export function withRollCard(actor, message, work, { throwBusy = false } = {}) {
  if (!nativeResourceTransactionsEnabled()) return work();
  if (!actor) throw new Refusal(loc`Choose a logged roll made by this actor.`);
  const kind = message.flags?.spycraft2?.checkKind;
  const scope = "sc2D" + String(message.id).slice(-12);
  if (!boostCardScope(scope)) throw new Refusal(loc`Choose a logged roll made by this actor.`);
  return queueResourceScope(
    actor,
    scope,
    async () => {
      await refreshActor(actor);
      const fresh = await readDocument(message);
      if (
        fresh.flags?.spycraft2?.actorUuid !== actor.uuid ||
        fresh.flags.spycraft2.checkKind !== kind ||
        (fresh.blind && !game.user.isGM)
      )
        throw new Refusal(loc`Choose a logged roll made by this actor.`);
      message.updateSource(fresh.toObject(), { recursive: false });
      for (const id of cardActors(fresh.flags.spycraft2)) {
        if (!id || id === "GC" || id === actor.uuid) continue;
        const payer = globalThis.fromUuidSync?.(id);
        if (payer?.isOwner) await refreshActor(payer);
      }
      return work();
    },
    { throwBusy }
  );
}

/** Keep the same lock order for attack decisions and damage reservations. */
export function queueCardResources([actor], work, { messages: [message], throwBusy = false }) {
  return withRollCard(actor, message, () => queueResources([actor], work, { messages: [message], throwBusy }), {
    throwBusy
  });
}
