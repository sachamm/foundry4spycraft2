import { loc } from "./i18n.mjs";
/**
 * Sheet buttons, dialogs and chat-card buttons run async handlers whose refusals ("roll the save first", "the
 * ledger changed") are thrown as errors. Foundry does not catch a rejected action handler, so without this the
 * message only reaches the browser console and the button seems to do nothing. Show this system's own refusals
 * on screen instead.
 */
const SYSTEM_PATH = "/systems/spycraft2/";

/**
 * Show a refusal and return false. `return ui.notifications.warn(…)` returns the notification, which is truthy, so
 * callers counting results or relaying them read a refused step as done. false is never a cancelled dialog (null).
 * @param {string} message
 * @returns {false}
 */
export function refuse(message) {
  message = plainErrorMessage(message);
  refusals++;
  lastRefusal = message;
  globalThis.ui?.notifications?.warn(message);
  tellRefusalListeners(message);
  return false;
}

/**
 * Show a refusal and return null, for a step whose result can travel back through a limited-use callback: there
 * null (like a throw) hands the use and its dice back, while false would keep them spent. Callers that need to know
 * a refusal happened compare refusalCount() before and after.
 * @param {string} message
 * @returns {null}
 */
export function refuseStep(message) {
  refuse(message);
  return null;
}

/** As refuseStep(), for "there is nothing to do here": an information notice rather than a warning. */
export function decline(message) {
  refusals++;
  lastRefusal = message;
  globalThis.ui?.notifications?.info(message);
  tellRefusalListeners(message);
  return null;
}

let refusals = 0;
let lastRefusal = "";
const refusalListeners = new Set();

/**
 * Hear about every step this client refuses from now on, including a refusal thrown and caught only as an unhandled
 * rejection. Returns the function that stops listening.
 * @param {(message: string) => void} listener
 */
export function onRefusal(listener) {
  refusalListeners.add(listener);
  return () => refusalListeners.delete(listener);
}

function tellRefusalListeners(message) {
  for (const listener of [...refusalListeners]) {
    try {
      listener(message);
    } catch (error) {
      console.warn("Field Agent's Handbook | A refusal listener failed.", error);
    }
  }
}

/**
 * How many steps this client has refused so far. A caller that cannot see a nested step's return value (a chat-card
 * button whose handler swallows it, or a busy character reported as null) compares the count before and after.
 */
export const refusalCount = () => refusals;

/** The text of the most recent refusal, for showing beside the control that was pressed. */
export const lastRefusalMessage = () => lastRefusal;

/**
 * A rule said no: "roll the save first", "the character is busy". Throw this rather than a plain Error for a
 * refusal, so that a fault in the code can be told apart from it.
 */
export class Refusal extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "Refusal";
  }
}

/**
 * A rejection's text in words a GC can act on. The server's own messages name internal document ids ("The _id
 * [sc2ResourceLock1] already exists…"), which say nothing to the person who pressed the button.
 */
export function plainErrorMessage(reason) {
  const text = String(reason?.message ?? reason ?? "");
  if (/_id \[[^\]]*\] already exists/.test(text))
    return loc`Another client was changing the same character at that moment. Try again.`;
  return text;
}

/**
 * While `work` runs, Foundry's own red toast for a server message matching `pattern` is not shown. A request that
 * expects the server may say no (two clients asking for the same lock id) catches that answer itself, but Foundry has
 * already put the raw server text on screen by then. Its matching SocketError goes to debug, since the caller
 * handles that expected rejection. Other errors and errors outside the operation retain their normal reporting.
 */
const mutedToasts = new Set();
export async function withoutExpectedServerError(pattern, work) {
  const notes = globalThis.ui?.notifications;
  if (notes?.error && !notes.error.sc2Filtered) {
    const original = notes.error;
    const filtered = function (message, ...rest) {
      const text = String(message?.message ?? message ?? "");
      if ([...mutedToasts].some(muted => muted.test(text))) return null;
      return original.call(this, message, ...rest);
    };
    filtered.sc2Filtered = true;
    notes.error = filtered;
  }
  if (!console.error.sc2ExpectedServerFiltered) {
    const original = console.error;
    const filtered = function (error, ...rest) {
      const SocketError = globalThis.foundry?.helpers?.SocketError;
      if (SocketError && error instanceof SocketError && [...mutedToasts].some(pattern => pattern.test(error.message)))
        return console.debug(error, ...rest);
      return original.call(this, error, ...rest);
    };
    filtered.sc2ExpectedServerFiltered = true;
    console.error = filtered;
  }
  mutedToasts.add(pattern);
  try {
    return await work();
  } finally {
    mutedToasts.delete(pattern);
  }
}

/** The message to show for a rejection, or null when it did not come from this system's code. */
export function systemErrorNotice(reason) {
  if (!(reason instanceof Error) || !reason.message) return null;
  if (!String(reason.stack ?? "").includes(SYSTEM_PATH)) return null;
  return plainErrorMessage(reason);
}

/**
 * Whether a rejection is a rule refusal rather than a fault. The system throws a plain Error to refuse a step ("roll
 * the save first"), and newer code throws Refusal; a TypeError, RangeError and the like mean the code itself went
 * wrong. Plain errors stay refusals until every refusing throw has moved to Refusal.
 */
export const isRefusal = reason =>
  reason instanceof Refusal || (reason instanceof Error && Object.getPrototypeOf(reason) === Error.prototype);

/**
 * For a catch block around a rule step: show a refusal on screen, but rethrow a fault (a TypeError and the like) so it
 * reaches the error notice and the console instead of being shown as if a rule had said no.
 * @returns {false}
 */
export function refuseOrThrow(error) {
  if (!isRefusal(error)) throw error;
  return refuse(error.message);
}

/** As refuseOrThrow(), returning null like refuseStep(). */
export function refuseStepOrThrow(error) {
  if (!isRefusal(error)) throw error;
  return refuseStep(error.message);
}

export function registerErrorNotices(target = globalThis.window) {
  target?.addEventListener?.("unhandledrejection", event => {
    const message = systemErrorNotice(event.reason);
    if (!message || !globalThis.ui?.notifications) return;
    event.preventDefault();
    // A step that threw, whether refused or broken, did not go ahead.
    tellRefusalListeners(message);
    // A refusal is a warning on screen, not an error with a stack trace in the console.
    if (isRefusal(event.reason)) {
      ui.notifications.warn(message);
      console.debug(event.reason);
      return;
    }
    ui.notifications.error(message);
    console.error(event.reason);
  });
}
