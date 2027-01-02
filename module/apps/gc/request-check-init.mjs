/**
 * Lightweight check-request hooks and standing-line checks so startup and idle sheet opens do not pull
 * `request-check.mjs` (and its 43-file skill/roll resolution tree) into the eager startup bundle.
 */
import { REQUEST_WINDOW_MS, requestOf } from "./request-state.mjs";
import { loadLazyUI } from "./gm-loader.mjs";
import { announce } from "../../announcements.mjs";
import { loc } from "../../i18n.mjs";

let loadedRequestCheck = null;

/** Register the full check-request module once `lazy-ui.mjs` loads. */
export function registerRequestCheckModule(mod) {
  loadedRequestCheck = mod;
}

/**
 * Checks the GC asked this agent for and it has not rolled, newest first, for the sheet's standing line on Play.
 * Fast-paths when no matching open check-request messages exist so cold sheet opens avoid loading lazy UI.
 */
export function waitingCheckRequests(
  actor,
  { user = globalThis.game?.user, messages = globalThis.game?.messages, now = Date.now() } = {}
) {
  if (loadedRequestCheck) return loadedRequestCheck.waitingCheckRequests(actor, { user, messages, now });
  if (!actor?.uuid || actor.type !== "agent" || !actor.isOwner || user?.isGM) return [];
  const all = [...(messages ?? [])];
  const waiting = [];
  for (const message of [...all].reverse()) {
    const request = requestOf(message);
    if (!request?.id || request.gcRollsOnly || !(request.actorUuids ?? []).includes(actor.uuid)) continue;
    if ((Number(message.timestamp) || now) < now - REQUEST_WINDOW_MS) break;
    if (message.visible === false) continue;
    const alreadyRolled = all.some(
      other =>
        other?.flags?.spycraft2?.checkRequestId === request.id &&
        other.flags?.spycraft2?.actorUuid === actor.uuid &&
        !other.flags?.spycraft2?.superseded
    );
    if (alreadyRolled) continue;
    waiting.push({
      messageId: message.id,
      expiresAt: (Number(message.timestamp) || now) + REQUEST_WINDOW_MS,
      skillName: request.skillName,
      label: loc`Roll ${request.skillName}`,
      run: async event => {
        const mod = (await loadLazyUI()).requestCheck;
        return mod.answerCheckRequest(message, actor, event);
      }
    });
  }
  return waiting;
}

/** How long until the first of these standing request lines has had its hour, in milliseconds, or null. */
export function requestLineExpiry(waiting = [], now = Date.now()) {
  const ends = waiting.map(entry => Number(entry?.expiresAt)).filter(Number.isFinite);
  return ends.length ? Math.max(0, Math.min(...ends) - now) : null;
}

function redrawSheets(request) {
  for (const uuid of request?.actorUuids ?? []) {
    try {
      const sheet = globalThis.fromUuidSync?.(uuid)?.sheet;
      if (sheet?.rendered) sheet.render();
    } catch {
      // An agent that is gone has no sheet to redraw.
    }
  }
}

/** Install lightweight check-request hooks; delegates to `lazy-ui.mjs` only when a check-request card exists. */
export function installCheckRequests() {
  Hooks.on("renderChatMessageHTML", (message, html) => {
    const request = requestOf(message);
    const hasReqId = Boolean(message?.flags?.spycraft2?.checkRequestId);
    if (!request && !hasReqId) return;
    if (loadedRequestCheck) {
      if (request) loadedRequestCheck.renderCheckRequest(message, html);
      if (hasReqId) loadedRequestCheck.renderSupersededTeamRoll(message, html);
      return;
    }
    loadLazyUI()
      .then(mod => {
        if (request) mod.requestCheck.renderCheckRequest(message, html);
        if (hasReqId) mod.requestCheck.renderSupersededTeamRoll(message, html);
      })
      .catch(() => null);
  });
  Hooks.on("createChatMessage", message => {
    const request = requestOf(message);
    if (request) {
      redrawSheets(request);
      if (!globalThis.game?.user?.isGM && !request.gcRollsOnly) {
        loadLazyUI()
          .then(mod => {
            const key = mod.keybindings.shortcutLabel("cardPrimary");
            const text = mod.requestCheck.requestNotice(message, { key });
            if (text) {
              mod.keybindings.noteAnnouncedCard(message.id);
              ui.notifications.info(text);
              announce(text);
            }
          })
          .catch(() => null);
      }
      return;
    }
    const id = message?.flags?.spycraft2?.checkRequestId;
    if (!id) return;
    loadLazyUI()
      .then(mod => mod.requestCheck.followCheckRequestMessage?.(message))
      .catch(() => null);
  });
  Hooks.on("deleteChatMessage", message => {
    const request = requestOf(message);
    if (request) return redrawSheets(request);
    const id = message?.flags?.spycraft2?.checkRequestId;
    if (!id) return;
    loadLazyUI()
      .then(mod => mod.requestCheck.followCheckRequestMessage?.(message))
      .catch(() => null);
  });
}
