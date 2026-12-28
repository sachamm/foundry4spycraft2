import { Refusal } from "../error-notices.mjs";
import { deletionEntry } from "../rules/record-patch.mjs";
import { ASK_SECONDS_MAX, heldDeadline, heldNow, heldTimeOver } from "../rules/held-clock.mjs";
/**
 * Requests a player's client hands to the GC's.
 *
 * A player cannot change a character he does not own or a chat card he did not post. Rather than leave those steps
 * for the GC to repeat by hand, the player's client asks the active GC's client to do them (Foundry's user queries,
 * CONFIG.queries). The GC is asked to allow each request, on a card in the GC's chat, unless the world setting says
 * otherwise; marking a card as dealt with needs no question.
 *
 * A module registers what it can do for a player with `registerRelay(action, { describe, run, concerns })` and calls
 * `askGC(action, data)`. For the GC himself `askGC` runs the action directly.
 *
 * A GC who leaves: Foundry ends a query early only when its sender leaves, so a request whose GC has gone would
 * wait out its whole time. `askGC` ends it as soon as that GC is seen to leave, and says so. It is not sent on to
 * another GC by itself: the first GC may have carried out part of it, which the player checks on the card first.
 *
 * An answer that comes too late: the player's client waits a set time and then says the request failed, so nothing
 * may be done after that. The request carries when the player stops waiting, on the server's clock; the GC's answer
 * counts until ten seconds before. It is checked as the GC presses Allow, and an action with a review of its own
 * checks it once more as the GC confirms (`stillAsked`), before it changes anything. Late, it does nothing and tells
 * the GC. In time, it is carried out whole, however long that takes.
 *
 * Trust: Foundry supplies the querying User in the handler context. The payload's user id must match that sender;
 * it never establishes identity. A GC runs askGC locally, so a GC sender is refused here. `concerns` lists what does
 * not fit the card (the requester did not roll it, the amount was raised); any concern puts the request on an Allow
 * card even when the world applies requests without asking.
 */
import { readSetting } from "../settings.mjs";
import { alreadyAppliedBatch, damageBatchLines } from "./damage-batch.mjs";
import { esc } from "../html.mjs";
import { loc, locKey } from "../i18n.mjs";
import { relayAnswerContent } from "./relay-request-card.mjs";
import { validBlastExposureReview } from "../rules/blast-exposure.mjs";
import { markDamageApplicationStart } from "../documents/actor/damage-hits.mjs";
import { appliedDamageEntries, validReport, withoutLegacyDamageMark } from "../rules/damage-application.mjs";
import { rollEvidence } from "../rules/outcomes.mjs";
import { characterName } from "../rules/token-numbers.mjs";
import { FOR_USERS, serving } from "../writers.mjs";

export const RELAY_QUERY = "spycraft2.relay";
const actions = new Map();
let relayLoader = null;

/** Register a lazy loader invoked when a relay action is not yet registered at startup. */
export function setRelayLoader(loader) {
  relayLoader = typeof loader === "function" ? loader : null;
}

async function resolveRelayHandler(action) {
  let handler = actions.get(action);
  if (!handler && relayLoader) {
    await relayLoader(action);
    handler = actions.get(action);
  }
  return handler;
}

/**
 * @param {string} action
 * @param {object} handler { run: async (data, user, { stillAsked }) => result, describe?: (data, user) => string|null,
 *                         concerns?: (data, user) => string[], alwaysAsk?: boolean, acceptLabel?: string,
 *                         resultLabel?: result => string }
 *                         describe returns the question put to the GC, or null to run without asking; concerns are
 *                         reasons to ask even when requests are applied without asking. A run that asks the GC
 *                         something more calls stillAsked() with the answer in hand and nothing yet changed: it
 *                         throws when the request has run out of time. (No third argument when a GC acts directly.)
 */
export function registerRelay(action, handler) {
  actions.set(action, handler);
}

const autoApprove = () => {
  return readSetting("relayAutoApprove", false) === true;
};

/**
 * Mark what this client writes while it carries out a request as made for the player who asked. A change the GC makes
 * by hand in that same moment is marked too; one made while the request still waits for Allow is not.
 */
function markServed(options) {
  if (serving.length) options[FOR_USERS] = [...new Set(serving)];
}

/** How much longer than the GC's time to answer the player's client waits: for the work, and the way back. */
const ASKER_GRACE_MS = 10000;
/** How long a player's client waits for a request, from when it is sent. */
const askerWait = () => askTimeoutSeconds() * 1000 + ASKER_GRACE_MS;

/**
 * Until when the GC's answer to a request counts, on the server's clock (NaN while that is unknown). `expiresAt` is
 * the player's word for when they stop waiting: never taken for longer than a request that arrived just now has.
 */
function answerDeadline(expiresAt) {
  const latest = heldDeadline(askerWait());
  return (Number.isFinite(expiresAt) ? Math.min(expiresAt, latest) : latest) - ASKER_GRACE_MS;
}

/** The end of a request nobody answered in time, as the player who asked is told it. */
const expiredError = () =>
  Object.assign(new Refusal(loc`The GC did not answer in time. Ask again, or ask the GC at the table.`), {
    relayState: "expired"
  });

/** The GC answered after the time ran out: said on the request's card, and to the GC who has just pressed a button. */
const lateAnswerNote = () =>
  loc`Your answer came after this request expired. Nothing was changed; the player can ask again.`;
const tellLateAnswer = () => {
  globalThis.ui?.notifications?.warn?.(lateAnswerNote());
};

/** The GC's side: check the request, ask if needed, do it. Always answers with { value } or { error }. */
export async function handleRelay({ action, data, userId, expiresAt } = {}, { user: sender } = {}) {
  const deadline = answerDeadline(expiresAt),
    stillAsked = () => {
      if (heldTimeOver(deadline)) throw expiredError();
    };
  let card = null,
    marked = null;
  try {
    const user = sender?.id ? game.users.get(sender.id) : null;
    if (!user || user.id !== userId)
      throw new Refusal(
        loc`The request's player does not match its sender. Send the request again from your own client.`
      );
    // A GC's own client never relays, so this claim is false.
    if (user.isGM) throw new Error(loc`A relayed request cannot come from a GC.`);
    const handler = await resolveRelayHandler(action);
    if (!handler) throw new Error(loc`The GC's client does not know this request.`);
    const question = handler.describe ? await handler.describe(data ?? {}, user) : null;
    const concerns = handler.concerns ? ((await handler.concerns(data ?? {}, user)) ?? []).filter(Boolean) : [];
    // Held up on the way here (a page in the background, a computer asleep): the player has stopped waiting.
    stillAsked();
    if (question && (handler.alwaysAsk || !autoApprove() || concerns.length)) {
      // A request that shows on its source card while it waits (style guide 8.5): marked there now, so a reload of
      // the asker's client still shows it, and cleared once it is answered whichever way.
      if (handler.pending) {
        await handler.pending(data ?? {}, user);
        marked = handler;
      }
      const asked = await askInChat(
        [question, ...concerns.map(concern => `<span class="bad">${esc(concern)}</span>`)].join("<br>"),
        user,
        {
          concern: concerns.length > 0,
          subject: damageSubject(action, data),
          acceptLabel: handler.acceptLabel,
          deadline
        }
      );
      // The GC applied the same damage from the card or the Console while the request waited: nothing is left to do.
      if (asked.allowed === "done") {
        await recordAnswer(
          asked.message,
          action === "applyDamageMany"
            ? damageBatchLines(asked.result)
            : asked.applied || loc`The GC applied this damage already.`
        );
        return { value: action === "applyDamageMany" ? asked.result : true };
      }
      if (asked.timedOut) throw expiredError();
      if (!asked.allowed) throw Object.assign(new Error(loc`The GC declined the request.`), { relayState: "declined" });
      card = asked.message;
    }
    let value;
    serving.push(user.id);
    try {
      value = (await handler.run(data ?? {}, user, { stillAsked })) ?? null;
    } finally {
      serving.splice(serving.indexOf(user.id), 1);
    }
    // The card's last word is what happened, not only what the GC chose.
    if (card)
      await recordAnswer(
        card,
        handler.resultLabel
          ? handler.resultLabel(value)
          : action === "applyDamageMany"
            ? damageBatchLines(value)
            : loc`Allowed and applied.`,
        handler.alwaysAsk && !value ? "cancelled" : "done"
      );
    return { value };
  } catch (error) {
    const reason = error?.message || loc`The request failed on the GC's client.`;
    if (card && error?.relayState === "expired") {
      await recordAnswer(card, lateAnswerNote(), "expired");
      tellLateAnswer();
    } else if (card) await recordAnswer(card, loc`Allowed, but it failed: ${reason}`);
    return { error: reason, state: error.relayState ?? "failed" };
  } finally {
    if (marked?.settled)
      try {
        await marked.settled(data ?? {});
      } catch (error) {
        console.warn("Field Agent's Handbook | Could not clear a request's waiting mark", error);
      }
  }
}

/* -------------------------------------------- */
/*  Asking the GC without stopping play          */
/* -------------------------------------------- */

/**
 * Requests waiting for the GC's answer on this client: id → { resolve, deadline }. Resolved with true or false, with
 * "done" once settled another way, or with "expired".
 */
const waiting = new Map();
/** What a waiting damage request applies: id → { messageId, targets, message } (the targets' uuids). */
const subjects = new Map();

/** The damage card and targets a request would apply damage to, or null for any other request. */
function damageSubject(action, data = {}) {
  if (!["applyDamage", "applyDamageMany"].includes(action) || typeof data?.messageId !== "string") return null;
  const inputs = action === "applyDamage" ? [data.input] : Array.isArray(data.inputs) ? data.inputs : [];
  const targets = inputs.map(input => input?.targetUuid).filter(uuid => typeof uuid === "string" && uuid);
  return targets.length
    ? {
        messageId: data.messageId,
        targets,
        hiddenTargets: inputs.filter(input => input?.hideTargetName).map(input => input.targetUuid)
      }
    : null;
}

/**
 * A damage card the GC has applied (its own button or the Console's Apply) closes the player's waiting request to
 * apply the same damage, so the GC is not asked to allow what is done. The `updateChatMessage` hook, on GC clients.
 */
export function settleAppliedRequests(message) {
  if (!globalThis.game?.user?.isGM || !subjects.size) return;
  const entries = appliedDamageEntries(message?.flags?.spycraft2 ?? {}),
    applied = new Set(entries.map(entry => entry?.targetUuid));
  for (const [id, subject] of subjects) {
    // A request whose card is still being posted is settled once it is up (askInChat checks again then).
    if (!subject.message || subject.messageId !== message?.id || !subject.targets.every(uuid => applied.has(uuid)))
      continue;
    subject.applied = appliedSummary(entries, subject.targets);
    subject.result = alreadyAppliedBatch(entries, subject.targets, subject.hiddenTargets);
    settleAsk(id, "done", subject.message);
  }
}

/**
 * What the GC applied to a request's targets, as the request card's last line: the amount can differ from the one
 * the player asked for, so it is named.
 */
export function appliedSummary(entries = [], targets = []) {
  const parts = targets
    .map(uuid => entries.findLast?.(entry => entry?.targetUuid === uuid))
    .filter(entry => entry && Number.isFinite(Number(entry.damage)))
    .map(entry =>
      loc`${Number(entry.damage)} ${entry.kind ?? ""} to ${entry.name ?? loc`the target`}`.replace(/ {2,}/g, " ")
    );
  return parts.length
    ? loc`The GC applied this damage already: ${parts.join(", ")}.`
    : loc`The GC applied this damage already.`;
}
/** How long the GC has to answer, in seconds (world setting); the player's client waits a little longer. */
export const askTimeoutSeconds = () => {
  const seconds = Number(readSetting("relayTimeout", 110));
  return Number.isFinite(seconds) && seconds >= 15 ? Math.min(seconds, ASK_SECONDS_MAX) : 110;
};

/** How many requests wait for this GC's answer: shown in the console's status strip. */
export const pendingRequests = () => waiting.size;
export const firstWaitingCard = () =>
  [...(game.messages ?? [])].find(message => waiting.has(message.flags?.spycraft2?.relayAsk));
/** Requests this client has sent to the GC and is still waiting on (a player's side of the relay). */
let outgoing = 0;
export const outgoingRequests = () => outgoing;
const pendingChanged = () => {
  try {
    globalThis.Hooks?.callAll?.("spycraft2.relayPending", waiting.size);
  } catch {
    /* nothing listens */
  }
};

/**
 * Put a request to the GC as a card in the GC's own chat, with Allow and Decline, rather than a dialog that blocks
 * the screen. Requests made during a busy round line up in the chat log and are answered in any order. The card is
 * kept as a record: its flags say whether it is still waiting, and a GC reload marks the ones it loses.
 * `deadline` is until when an answer counts, on the server's clock; without it, the GC's whole time from now.
 * @returns {Promise<{allowed: boolean|"done", timedOut: boolean, message: object|null}>}
 */
export async function askInChat(
  question,
  user,
  { concern = false, subject = null, acceptLabel = "", deadline = NaN } = {}
) {
  const id = foundry.utils.randomID(12),
    left = deadline - heldNow(),
    wait = Number.isFinite(left) ? Math.max(0, left) : askTimeoutSeconds() * 1000,
    // The time of day on this GC's own clock, for the GC to read; nothing is judged by it.
    by = new Date(Date.now() + wait).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const answer = new Promise(resolve => waiting.set(id, { resolve, deadline }));
  pendingChanged();
  // Registered before the card exists, so damage the GC applies while it is being posted is not missed.
  const tracked = subject ? { ...subject, message: null } : null;
  if (tracked) subjects.set(id, tracked);
  const message = await ChatMessage.create({
    whisper: [game.user.id],
    speaker: { alias: loc`${user.name} asks` },
    content: `<div class="spycraft2 chat-note relay-ask"><p>${question}</p><p class="hint">${loc`Answer by ${by}, or this request expires.`}</p></div>`,
    flags: {
      spycraft2: {
        relayAsk: id,
        relayConcern: concern,
        relayState: "waiting",
        relayPrompt: `<p>${question}</p>`,
        ...(acceptLabel ? { relayAcceptLabel: acceptLabel } : {})
      }
    }
  });
  if (tracked && subjects.has(id)) {
    tracked.message = message;
    // The GC may have applied it in the meantime.
    const card = globalThis.game?.messages?.get?.(tracked.messageId);
    if (card) settleAppliedRequests(card);
  }
  const timer = setTimeout(() => settleAsk(id, "expired", message, loc`No answer in time. Ask again.`), wait);
  const settled = await answer,
    timedOut = settled === "expired";
  clearTimeout(timer);
  return {
    allowed: timedOut ? false : settled,
    message,
    timedOut,
    ...(tracked?.applied ? { applied: tracked.applied, result: tracked.result } : {})
  };
}

async function recordAnswer(message, note, state = "done") {
  try {
    const prompt = message.flags?.spycraft2?.relayPrompt ?? message.content;
    await message?.update({
      content: relayAnswerContent(prompt, note),
      "flags.spycraft2.relayPrompt": prompt,
      "flags.spycraft2.relayAnswered": true,
      "flags.spycraft2.relayState": state
    });
  } catch {
    /* the card is only a record */
  }
}

async function settleAsk(id, allowed, message, note) {
  const asked = waiting.get(id);
  if (!asked) return;
  waiting.delete(id);
  subjects.delete(id);
  pendingChanged();
  // The timer that ends a request can run late on a page in the background: the time itself decides.
  if (allowed === true && heldTimeOver(asked.deadline)) {
    allowed = "expired";
    note = lateAnswerNote();
    tellLateAnswer();
  }
  const going = allowed === true || allowed === "done";
  // Remove the question and controls before the requested work begins; its final result replaces this status.
  await recordAnswer(
    message,
    going ? (message.flags?.spycraft2?.relayAcceptLabel ? loc`Review in progress…` : loc`Allowed. Applying…`) : note,
    going ? "applying" : allowed === "expired" ? "expired" : "declined"
  );
  asked.resolve(allowed);
}

/** Allow and Decline on a waiting request card (the `renderChatMessageHTML` hook). */
export function renderRelayAsk(message, html) {
  const id = message.flags?.spycraft2?.relayAsk;
  if (!id || !game.user?.isGM || message.flags.spycraft2.relayAnswered) return;
  const row = document.createElement("div");
  row.className = "spycraft2 roll-controls";
  if (!waiting.has(id)) {
    const note = document.createElement("p");
    note.className = "hint";
    note.textContent = loc`This request is no longer waiting.`;
    row.append(note);
  } else {
    // A request the system flagged is not Allow-by-default: neither button leads.
    const concern = message.flags.spycraft2.relayConcern === true;
    for (const [label, allowed, className] of [
      [message.flags.spycraft2.relayAcceptLabel || loc`Allow`, true, concern ? "" : "sc2-primary-action"],
      [loc`Decline`, false, ""]
    ]) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      if (className) button.className = className;
      button.addEventListener("click", () => settleAsk(id, allowed, message, allowed ? loc`Allowed.` : loc`Declined.`));
      row.append(button);
    }
  }
  html.append(row);
}

/**
 * A GC's reload drops the requests it was holding: their cards say so, and the players ask again. Each GC marks its
 * own cards as it starts, whether or not it leads now.
 */
export async function markLostRequests(messages = globalThis.game?.messages ?? []) {
  const lost = [...messages].filter(
    message =>
      message.flags?.spycraft2?.relayAsk &&
      (!message.flags.spycraft2.relayAnswered || message.flags.spycraft2.relayState === "applying") &&
      !waiting.has(message.flags.spycraft2.relayAsk) &&
      message.isAuthor !== false
  );
  for (const message of lost) {
    const applying = message.flags.spycraft2.relayState === "applying";
    await recordAnswer(
      message,
      applying
        ? loc`Interrupted after approval. Check whether it was applied before retrying.`
        : loc`Lost when this GC's client reloaded: the player asks again.`,
      applying ? "review" : "lost"
    );
  }
  return lost.length;
}

/**
 * The concern when a requester neither posted a card nor owns the character it is about. Not a refusal: the GC is
 * asked, since a player sometimes applies a result for a friend at the table.
 */
export function requesterConcern(message, user) {
  const check = message?.flags?.spycraft2 ?? {},
    actor = check.actorUuid ? fromUuidSync(check.actorUuid) : null;
  if (message?.author?.id === user?.id || actor?.testUserPermission?.(user, "OWNER")) return null;
  return loc`${user?.name ?? "?"} did not post this card and does not own its character.`;
}

/** Whether a GC is connected to take a request. */
export const gcAvailable = () => game.user?.isGM === true || !!game.users?.activeGM;

/** What a query is ended with when its GC leaves: not a fault, so not an Error. */
const GC_LEFT = Object.freeze({ gcLeft: true });
/**
 * A query's answer, or a refusal as soon as the GC it was sent to is seen to leave (a reload counts: the request
 * that GC held is gone with the page). Without this the asker waits out the query's whole time for an answer that
 * cannot come.
 */
function untilGCLeaves(gm, query) {
  const hooks = globalThis.Hooks;
  if (!hooks?.on || !hooks?.off) return query;
  let listener = null;
  const left = new Promise((_, reject) => {
    listener = hooks.on("userConnected", (user, connected) => {
      if (user?.id === gm.id && connected === false) reject(GC_LEFT);
    });
  });
  return Promise.race([query, left]).finally(() => hooks.off("userConnected", listener));
}

/**
 * Have the GC's client do something this user may not.
 * @returns {Promise<*>} the action's result; throws with the reason when it is refused or cannot be sent
 */
export async function askGC(action, data = {}, { timeout = askerWait() } = {}) {
  const handler = await resolveRelayHandler(action);
  if (!handler) throw new Error(loc`The GC's client does not know this request.`);
  if (game.user.isGM) return handler.run(data, game.user);
  const request = {
    id: foundry.utils.randomID(),
    messageId: data.messageId ?? data.messageUuid?.split(".").at(-1) ?? null
  };
  const gm = game.users.activeGM;
  if (!gm) {
    const reason = loc`No GC is connected to do this. Ask again when the GC is here.`;
    globalThis.Hooks?.callAll?.("spycraft2.relaySent", action, request);
    globalThis.Hooks?.callAll?.("spycraft2.relayAnswered", action, false, reason, { ...request, state: "failed" });
    throw new Error(reason);
  }
  // Foundry lets a player send a request to another user only with the "Query users" permission.
  if (globalThis.CONST?.USER_PERMISSIONS?.QUERY_USER && game.user.can?.("QUERY_USER") === false)
    throw new Refusal(
      loc`Your user role cannot send requests to the GC. The GC can allow "Query users" for players in Foundry's permission settings.`
    );
  let answer;
  // A chat button's status line says the request is now with the GC (chat-action-feedback.mjs).
  globalThis.Hooks?.callAll?.("spycraft2.relaySent", action, request);
  outgoing += 1;
  const expiresAt = heldDeadline(timeout);
  try {
    answer = await untilGCLeaves(
      gm,
      gm.query(RELAY_QUERY, { action, data, userId: game.user.id, expiresAt }, { timeout })
    );
  } catch (error) {
    outgoing = Math.max(0, outgoing - 1);
    // The wait itself ended. A second's leeway: the wait is timed elsewhere than this clock is read.
    const ranOut = !error?.gcLeft && heldTimeOver(expiresAt - 1000);
    const reason = ranOut
      ? loc`The GC did not answer in time. If nothing has changed, ask again.`
      : !error?.gcLeft
        ? loc`The request did not reach the GC (${error.message}).`
        : gcAvailable()
          ? loc`The GC left before answering. If nothing has changed, ask again.`
          : loc`The GC left before answering. If nothing has changed, ask again when a GC is here.`;
    globalThis.Hooks?.callAll?.("spycraft2.relayAnswered", action, false, reason, {
      ...request,
      state: ranOut ? "expired" : "failed"
    });
    throw new Error(reason, { cause: error });
  }
  outgoing = Math.max(0, outgoing - 1);
  globalThis.Hooks?.callAll?.("spycraft2.relayAnswered", action, !answer?.error, answer?.error ?? "", {
    ...request,
    state: answer?.state ?? (answer?.error ? "failed" : "complete")
  });
  if (answer?.error) throw new Error(answer.error);
  return answer?.value ?? null;
}

/* -------------------------------------------- */
/*  Marking a chat card                          */
/* -------------------------------------------- */

/** Flags a player may set on a card that reports on his own character, with the values each may take. */
const MARKS = {
  blastExposureReview: validBlastExposureReview,
  damageApplicationStarted: value => typeof value?.targetUuid === "string",
  "pendingSave.rolled": value => value === true,
  "hazardSave.resolved": value => value === true,
  firstAid: value => typeof value?.patientUuid === "string" && typeof value?.name === "string",
  stabilized: value => typeof value?.patientUuid === "string" && typeof value?.name === "string",
  criticalShotApplied: value => typeof value?.damageMessageId === "string",
  // A contained blast's extra dice, rolled once for the card: 2d6 for each increment the space cuts off.
  containedBlast: value =>
    Number.isSafeInteger(value?.increments) &&
    value.increments >= 1 &&
    value.increments <= 20 &&
    Number.isSafeInteger(value?.bonus) &&
    value.bonus >= value.increments * 2 &&
    value.bonus <= value.increments * 12,
  incomingDefense: value =>
    typeof value?.targetUuid === "string" &&
    Number.isSafeInteger(value?.total) &&
    Number.isSafeInteger(value?.cover) &&
    value.cover >= 0 &&
    value.cover <= 4 &&
    (value.coverBonus === undefined || (Number.isSafeInteger(value.coverBonus) && value.coverBonus >= 0)),
  damageAppliedEntry: value =>
    typeof value?.targetUuid === "string" &&
    typeof value?.name === "string" &&
    Number.isFinite(value?.damage) &&
    typeof value?.kind === "string" &&
    (value.summary === undefined || (typeof value.summary === "string" && value.summary.length <= 400)) &&
    validReport(value?.report)
};

// Each damage record gets its own key, so two applies close together both survive: rewriting one array from a stale
// copy could drop the first (read them with appliedDamageEntries).
const ENTRY_ID = /^[A-Za-z0-9]{8,32}$/;
const markUpdate = (message, key, value, entryId = null) =>
  ["damageAppliedEntry", "blastExposureReview"].includes(key)
    ? {
        [`flags.spycraft2.${key === "damageAppliedEntry" ? "damageAppliedBy" : "blastExposureReviewsBy"}.${key === "damageAppliedEntry" && entryId && ENTRY_ID.test(entryId) ? entryId : foundry.utils.randomID()}`]:
          value
      }
    : { [`flags.spycraft2.${key}`]: value };

registerRelay("markCard", {
  async run({ messageId, key, value, entryId = null }, user) {
    const message = game.messages.get(messageId),
      check = message?.flags?.spycraft2,
      actor = check?.actorUuid ? await fromUuid(check.actorUuid) : null;
    if (!message || !Object.hasOwn(MARKS, key) || !MARKS[key](value))
      throw new Error(loc`That card cannot be marked this way.`);
    if (
      key === "incomingDefense" &&
      (check.resolved ||
        check.superseded ||
        check.attackResolution ||
        check.coverAwaiting ||
        (value.evidence !== undefined && value.evidence !== rollEvidence(check)))
    )
      throw new Refusal(
        loc`This attack changed or was settled while Defense was open. The late answer was not applied; review the current card.`
      );
    // The player whose own character took the damage may record that on the attacker's card: the damage itself, and
    // that the attack's critical shot is used up (the damage card must come from this attack and name that character).
    let damaged =
      ["damageAppliedEntry", "damageApplicationStarted"].includes(key) && value?.targetUuid
        ? await fromUuid(value.targetUuid)
        : null;
    // The attack's own target reports the Defense its player worked out against it.
    if (key === "incomingDefense" && value.targetUuid === check?.attackContext?.targetActorUuid)
      damaged = await fromUuid(value.targetUuid);
    if (key === "criticalShotApplied") {
      const damage = game.messages.get(value.damageMessageId)?.flags?.spycraft2;
      if (damage?.sourceAttack?.uuid === message.uuid)
        for (const entry of appliedDamageEntries(damage)) {
          const target = typeof entry.targetUuid === "string" ? await fromUuid(entry.targetUuid) : null;
          if (target?.testUserPermission?.(user, "OWNER")) {
            damaged = target;
            break;
          }
        }
    }
    if (!user.isGM && !actor?.testUserPermission(user, "OWNER") && !damaged?.testUserPermission?.(user, "OWNER"))
      throw new Refusal(loc`Only the character's own player can mark that card.`);
    if (key === "damageApplicationStarted") return markDamageApplicationStart(message, value);
    // The Defense and the end of its wait go on the card together: no reader sees one without the other.
    await message.update({
      ...markUpdate(message, key, value, entryId),
      ...(key === "incomingDefense" && check.defenseResponsePending?.targetUuid === value.targetUuid
        ? { "flags.spycraft2.defenseResponsePending.state": "complete" }
        : {})
    });
    // A player's Defense coming back is announced, not only shown on the card's button (council XG2-05).
    if (key === "incomingDefense" && !user.isGM) {
      const who = damaged ? characterName(damaged) : loc`The target`;
      globalThis.ui?.notifications?.info?.(
        actor?.type === "npc"
          ? loc`${who} checked Defense ${value.total}. Resolve the attack on its card (Alt+Enter).`
          : loc`${who} checked Defense ${value.total}. It is on the attack card for its attacker to resolve.`
      );
    }
    return true;
  }
});

// Undo of applied damage takes its own mark off the card: the player who owns the damaged character may do that
// through the GC, as they may set it.
registerRelay("unmarkDamage", {
  async run({ messageId, entryId, legacyTargetUuid = null }, user) {
    const message = game.messages.get(messageId);
    // A card from before marks were keyed: its newest record for that target comes off the old array.
    if (legacyTargetUuid) {
      const rest = withoutLegacyDamageMark(message?.flags?.spycraft2, legacyTargetUuid);
      if (!rest) throw new Refusal(loc`That card has no such damage mark.`);
      const target = await fromUuid(legacyTargetUuid);
      if (!user.isGM && !target?.testUserPermission?.(user, "OWNER"))
        throw new Refusal(loc`Only the character's own player can clear that mark.`);
      await message.update({ "flags.spycraft2.damageApplied": rest });
      return true;
    }
    const entry = message?.flags?.spycraft2?.damageAppliedBy?.[entryId];
    if (!entry || typeof entryId !== "string" || !ENTRY_ID.test(entryId))
      throw new Refusal(loc`That card has no such damage mark.`);
    const target = typeof entry.targetUuid === "string" ? await fromUuid(entry.targetUuid) : null;
    if (!user.isGM && !target?.testUserPermission?.(user, "OWNER"))
      throw new Refusal(loc`Only the character's own player can clear that mark.`);
    await message.update(Object.fromEntries([deletionEntry(`flags.spycraft2.damageAppliedBy.${entryId}`)]));
    return true;
  }
});

/**
 * Take one applied-damage mark off a card, through the GC when the card is someone else's. With no keyed mark,
 * `legacyTargetUuid` names the target whose newest record comes off an old card's array.
 */
export async function unmarkDamage(message, entryId, { legacyTargetUuid = null } = {}) {
  if (!entryId && legacyTargetUuid) {
    if (!(message.isAuthor || game.user.isGM))
      return askGC("unmarkDamage", { messageId: message.id, legacyTargetUuid });
    const rest = withoutLegacyDamageMark(message.flags?.spycraft2, legacyTargetUuid);
    return rest ? message.update({ "flags.spycraft2.damageApplied": rest }) : false;
  }
  if (message.isAuthor || game.user.isGM)
    return message.update(Object.fromEntries([deletionEntry(`flags.spycraft2.damageAppliedBy.${entryId}`)]));
  return askGC("unmarkDamage", { messageId: message.id, entryId });
}

/**
 * Record on a chat card that one of its steps is done, through the GC when the card is someone else's.
 * Returns false, with a warning unless `quiet`, when it could not be recorded.
 */
export async function markCard(message, key, value = true, { quiet = false, entryId = null } = {}) {
  try {
    if (message.isAuthor || game.user.isGM) {
      if (key === "damageApplicationStarted") return await markDamageApplicationStart(message, value);
      await message.update(markUpdate(message, key, value, entryId));
    } else await askGC("markCard", { messageId: message.id, key, value, entryId });
    return true;
  } catch (error) {
    if (quiet) return false;
    ui.notifications.warn(
      loc`This step is done, but the card could not be marked: ${esc(error.message)} Do not repeat it.`
    );
    return false;
  }
}

/** Register the query and the setting. Call during `init`. */
export function installGCRelay() {
  game.settings.register("spycraft2", "relayAutoApprove", {
    name: locKey`Apply players' requests without asking`,
    hint: locKey`When a player hits or treats a character they don't own, the GC's screen applies it. Off: each waits for Allow. On: only raised damage or others' cards wait.`,
    scope: "world",
    config: true,
    type: Boolean,
    default: false
  });
  game.settings.register("spycraft2", "showDefenseToPlayers", {
    name: locKey`Show opponents' Defense to players`,
    hint: locKey`When on, players see an NPC's Defense as they resolve an attack; when off, the card says only hit or miss.`,
    scope: "world",
    config: true,
    type: Boolean,
    default: false
  });
  game.settings.register("spycraft2", "relayTimeout", {
    name: locKey`Time to answer a player's request (seconds)`,
    hint: locKey`How long a request card waits for Allow before it expires. The player's client waits ten seconds longer.`,
    scope: "world",
    config: true,
    type: Number,
    range: { min: 15, max: 900, step: 5 },
    default: 110
  });
  CONFIG.queries[RELAY_QUERY] = handleRelay;
  // The writes an Undo note can hold (undo.mjs).
  for (const name of ["Actor", "Item", "ActiveEffect", "Combatant"])
    Hooks.on(`preUpdate${name}`, (_document, _change, options) => markServed(options));
  Hooks.on("preCreateActiveEffect", (_effect, _data, options) => markServed(options));
  Hooks.on("preDeleteActiveEffect", (_effect, options) => markServed(options));
  Hooks.on("renderChatMessageHTML", renderRelayAsk);
  Hooks.on("updateChatMessage", message => settleAppliedRequests(message));
  Hooks.once("ready", () => {
    if (game.user?.isGM) markLostRequests().catch(() => 0);
  });
}
