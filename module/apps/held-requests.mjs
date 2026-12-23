/**
 * Requests a chat card keeps while one GC answers them: a player's critical (`criticalRequest`), a cover ruling
 * (`coverRequest`) and an opponent's critical miss (`opponentCriticalAsk`).
 *
 * The card says "asked" for as long as the request stands, on every copy and after a reload. The player's own page
 * closes the request when its answer comes back or cannot (gc-relay.mjs). That leaves the requests nobody is waiting
 * on any more: the player reloaded and the GC then left or reloaded, or the request ran out of time. Each request
 * names the GC it went to (`gcId`), so any client can tell; the lead GC closes them, a GC closes what it held before
 * it reloaded, and with no GC connected the card's own player does. A closed request says why, the card offers the
 * step again (to the GC who leads now), and the player who asked is told.
 *
 * A request's time is on the server's clock, the one every client shares (module/rules/held-clock.mjs): the client
 * that times it and the clients that read it need not agree on the time of day.
 *
 * Nothing is sent on to another GC by itself: the first GC may have begun the review, which the player checks on
 * the card before asking again.
 */
import { isLeadGM } from "../writers.mjs";
import { loc } from "../i18n.mjs";
import { deletionEntry } from "../rules/record-patch.mjs";
import { HELD_AHEAD_MAX_MS, HELD_GRACE_MS, heldNow, heldTimeOver } from "../rules/held-clock.mjs";

export { HELD_GRACE_MS };
/** Requests that carry a `state`: closed by setting it. */
const STATED = ["criticalRequest", "coverRequest"];
/** A bare mark, written by the GC who was asked: closed by taking it off. */
const MARKED = "opponentCriticalAsk";

const connected = (id, game) => game?.users?.get?.(id)?.active === true;

/** Whether the GC a request went to has left. A request that names no GC is judged by its time alone. */
export const heldRequestGcGone = (request, game = globalThis.game) =>
  typeof request?.gcId === "string" && !!request.gcId && !connected(request.gcId, game);

/**
 * Why a request can no longer be answered: "gcLeft", "expired", or null while it still can be.
 * `reloaded` is true on a GC's page as it starts: whatever that GC held went with the page it left.
 * `now` is on the server's clock, as the request's time is.
 */
export function heldRequestEnded(request, { game = globalThis.game, now = heldNow(game), reloaded = false } = {}) {
  if (!request) return null;
  if (heldRequestGcGone(request, game)) return "gcLeft";
  if (reloaded && !!request.gcId && request.gcId === game?.user?.id) return "gcLeft";
  if (heldTimeOver(request.expiresAt, now, HELD_GRACE_MS)) return "expired";
  return null;
}

/** The reason kept on the card. */
const endReason = ended =>
  ended === "gcLeft"
    ? loc`The GC left before answering. If nothing has changed, ask again.`
    : loc`The GC did not answer in time. Ask again, or ask the GC at the table.`;

/** What the player who asked is told. */
function endNotice(key, ended) {
  if (key === "criticalRequest")
    return ended === "gcLeft"
      ? loc`The GC left before answering your critical request. Ask again from the roll card.`
      : loc`The GC did not answer your critical request in time. Ask again from the roll card.`;
  return ended === "gcLeft"
    ? loc`The GC left before ruling on the cover. Go back to the attack card to ask again.`
    : loc`The GC did not rule on the cover in time. Go back to the attack card to ask again.`;
}

/**
 * Close every request on the chat log that can no longer be answered and that this client is the one to close.
 * @returns {Promise<{closed: number, next: number|null}>} how many cards changed, and when the next waiting request
 *   runs out of time
 */
export async function closeHeldRequests({ game = globalThis.game, now = heldNow(game), reloaded = false } = {}) {
  const user = game?.user;
  if (!user) return { closed: 0, next: null };
  const lead = isLeadGM(game),
    anyGC = !!game.users?.activeGM;
  let closed = 0,
    next = null;
  const later = request => {
    const at = Number.isFinite(request?.expiresAt) ? request.expiresAt + HELD_GRACE_MS : null;
    if (at !== null && (next === null || at < next)) next = at;
  };
  for (const message of game.messages ?? []) {
    const check = message.flags?.spycraft2;
    if (!check) continue;
    const patch = {};
    for (const key of STATED) {
      const request = check[key];
      if (request?.state !== "waiting") continue;
      const ended = heldRequestEnded(request, { game, now, reloaded: reloaded && user.isGM === true });
      if (!ended) {
        later(request);
        continue;
      }
      // One closer for each request: the lead GC, or the GC who held it as that GC's client starts again.
      const mine = user.isGM ? lead || (reloaded && request.gcId === user.id) : !anyGC && message.isAuthor === true;
      if (!mine) continue;
      // A lowered cover the GC did not allow leaves the card ready to resolve again, as a declined one does.
      patch[`flags.spycraft2.${key}.state`] =
        key === "coverRequest" && request.kind === "lowered" ? "cancelled" : "failed";
      patch[`flags.spycraft2.${key}.reason`] = endReason(ended);
      patch[`flags.spycraft2.${key}.endedBy`] = ended;
      // New with every closing, so the change always carries it, whatever an earlier request left on the card.
      // This computer's own clock: it only marks the closing as new, and is compared with no other time.
      patch[`flags.spycraft2.${key}.endedAt`] = Date.now();
    }
    const mark = check[MARKED];
    if (mark && user.isGM) {
      const ended = heldRequestEnded(mark, { game, now, reloaded });
      if (!ended) later(mark);
      else if (lead || (reloaded && mark.gcId === user.id))
        Object.assign(patch, Object.fromEntries([deletionEntry(`flags.spycraft2.${MARKED}`)]));
    }
    if (!Object.keys(patch).length) continue;
    try {
      await message.update(patch);
      closed += 1;
    } catch (error) {
      console.warn("Field Agent's Handbook | A request that can no longer be answered was not closed.", error);
    }
  }
  return { closed, next };
}

/** Draw every copy of a card again: the chat log's and each pop-out's. */
export function redrawCardCopies(message) {
  try {
    globalThis.ui?.chat?.updateMessage?.(message);
  } catch {
    // It is drawn again with the chat.
  }
  for (const app of globalThis.foundry?.applications?.instances?.values?.() ?? [])
    if (app?.message?.id === message.id && app.rendered && app !== globalThis.ui?.chat)
      try {
        app.render();
      } catch {
        // A pop-out that cannot be drawn again is closed by the user.
      }
}

/**
 * Cards whose critical-miss mark no longer stands are drawn again, so their button comes back. Nothing else draws
 * them: the mark running out of time changes no document, and with no GC connected nobody can take it off.
 */
export function redrawEndedMarks({ game = globalThis.game, now = heldNow(game) } = {}) {
  let drawn = 0;
  for (const message of game?.messages ?? []) {
    const mark = message.flags?.spycraft2?.[MARKED];
    if (!mark || (!heldRequestGcGone(mark, game) && !heldTimeOver(mark.expiresAt, now))) continue;
    redrawCardCopies(message);
    drawn += 1;
  }
  return drawn;
}

/** Tell the player who asked that their request was closed for them (the `updateChatMessage` hook). */
export function tellHeldRequestEnded(message, changed, { game = globalThis.game } = {}) {
  let told = 0;
  for (const key of STATED) {
    const request = message.flags?.spycraft2?.[key],
      ended = request?.endedBy;
    if (!changed?.flags?.spycraft2?.[key]?.endedAt || !ended || request.userId !== game?.user?.id) continue;
    // A client still waiting on this request hears the same from its own wait ending.
    if (askingHere.has(request.id)) continue;
    globalThis.ui?.notifications?.info?.(endNotice(key, ended));
    told += 1;
  }
  return told;
}

/** The requests this client is itself still waiting on, by id. */
const askingHere = new Set();
/** Run a request's own wait, so that its ending is told once: by the wait, or by the notice when none is left. */
export async function whileAsking(id, wait) {
  askingHere.add(id);
  try {
    return await wait();
  } finally {
    askingHere.delete(id);
  }
}

/** Watch the chat log's waiting requests. Call during `init`. */
export function installHeldRequests() {
  const timers = new Set();
  const run = async (options = {}) => {
    let next = null;
    try {
      ({ next } = await closeHeldRequests(options));
    } catch (error) {
      console.warn("Field Agent's Handbook | Waiting requests could not be checked.", error);
    }
    redrawEndedMarks();
    watch(next);
  };
  // One timer for each moment a request runs out; a request closed before then makes its pass a quiet one.
  function watch(at) {
    if (!Number.isFinite(at) || timers.has(at)) return;
    // How long from now, both on the server's clock. Nothing to wait for while that clock is unknown, or for a
    // time no request made in this launch of the world can have.
    const delay = at - heldNow();
    if (!Number.isFinite(delay) || delay > HELD_AHEAD_MAX_MS + HELD_GRACE_MS) return;
    timers.add(at);
    setTimeout(
      () => {
        timers.delete(at);
        run();
      },
      Math.max(0, delay) + 50
    );
  }
  Hooks.once("ready", () => run({ reloaded: true }));
  // A GC leaving ends what that GC held; a GC joining gives the requests left with no GC connected someone to close
  // them. After the other handlers of this event, so the lead GC is already the new one.
  Hooks.on("userConnected", user => {
    if (user?.isGM) setTimeout(run, 0);
  });
  Hooks.on("updateChatMessage", (message, changed) => {
    tellHeldRequestEnded(message, changed);
    const flags = changed?.flags?.spycraft2 ?? {};
    for (const key of [...STATED, MARKED]) {
      const request = flags[key] ? message.flags?.spycraft2?.[key] : null;
      if (!request || (key !== MARKED && request.state !== "waiting")) continue;
      if (Number.isFinite(request.expiresAt)) {
        // The mark's own time, when its button comes back; then the grace, when it is closed.
        if (key === MARKED) watch(request.expiresAt);
        watch(request.expiresAt + HELD_GRACE_MS);
      }
    }
  });
}
