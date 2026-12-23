/**
 * Asking for an agent's mission XP to be settled, as a player's client does it (player-experience.md 8.2): the one
 * request behind the report card's button and the agent sheet's chip, and how those controls stand meanwhile.
 * No hooks are registered here, so the sheet can load it; report-card-hooks.mjs binds it to the chat and the relay.
 *
 *   pendingMissionReports(actor)          the agent's reports still to settle, the earliest mission first
 *   settleRequestState(actor, report)     "ready" | "sending" | "requested" | "noGC"
 *   settleStateLabel(state)               the words a control shows while it cannot be pressed
 *   requestMissionSettle(actor, report)   press: a GC opens the settle prompt, a player asks the GC's client to
 */
import { loc } from "../../../../../i18n.mjs";
import { esc } from "../../../../../html.mjs";
import { Refusal } from "../../../../../error-notices.mjs";
import { characterName } from "../../../../../rules/token-numbers.mjs";
import { askGC, gcAvailable } from "../../../../gc-relay.mjs";
import { gcSay } from "../../../ui.mjs";
import { pendingReportsOf, reportKey, requestExpiresIn, settleControlState } from "../../plans/pending-reports.mjs";

const SYSTEM = "spycraft2";

/** The GC-written map of an agent's mission reports (`plans/pending-reports.mjs`). */
export const reportMap = actor => actor?.flags?.[SYSTEM]?.pendingMissionReports ?? {};

/** An agent's mission reports still to settle, the earliest mission first: `[{ key, journalId, periodKey, … }]`. */
export const pendingMissionReports = actor => (actor?.type === "agent" ? pendingReportsOf(reportMap(actor)) : []);

/** Requests this client has sent and not heard back about, by `actorId|key`. */
const sending = new Set();
/** Settle prompts open on this (GC's) client after a player asked, by `actorId|key`. */
const openPrompts = new Set();
export const promptKey = (actorId, report) => `${actorId}|${reportKey(report?.journalId, report?.periodKey)}`;

/** Whether a player's request for that agent and map key still has its prompt open on this client. */
export const settlePromptOpen = (actorId, key) => openPrompts.has(`${actorId}|${key}`);
/** Note a prompt opened for a player's request; false when one is open already. */
export function openSettlePrompt(key) {
  if (openPrompts.has(key)) return false;
  openPrompts.add(key);
  return true;
}
export const closeSettlePrompt = key => void openPrompts.delete(key);

let settler = null;
const redraws = new Set();
/** What a GC's own press runs: the settle prompt (report-card-hooks.mjs sets it). */
export const setSettlePrompt = fn => void (settler = fn);
/** Add something to redraw when a settle control's state changes on this client (the chat's report cards). */
export const onSettleControls = fn => void redraws.add(fn);

/** One redraw per request mark for when it has had its time, by `actorId|key|requestedAt`. */
const expiries = new Map();
/**
 * A control reading "Requested" offers itself again once the mark has had its time. The mark is saved on the
 * agent, so this is set from what a control reads, and a client that reloaded meanwhile sets it again.
 */
function watchExpiry(actor, key, entry) {
  const left = requestExpiresIn(entry);
  const id = `${actor?.id}|${key}|${entry?.requestedAt}`;
  if (left === null || !actor?.id || expiries.has(id)) return;
  expiries.set(
    id,
    setTimeout(() => {
      expiries.delete(id);
      refreshSettleControls(actor);
    }, left + 1000)
  );
}

/** How the settle control for one report stands on this client. */
export function settleRequestState(actor, report) {
  const key = reportKey(report?.journalId, report?.periodKey);
  const entry = reportMap(actor)[key] ?? null;
  const state = settleControlState(entry, {
    gcConnected: gcAvailable(),
    isGM: game.user?.isGM === true,
    sending: sending.has(promptKey(actor?.id, report))
  });
  if (state === "requested") watchExpiry(actor, key, entry);
  return state;
}

/** The words a settle control shows while it cannot be pressed, or null while it can. */
export function settleStateLabel(state) {
  if (state === "requested" || state === "sending") return loc`Requested — waiting for GC…`;
  if (state === "noGC") return loc`Settling XP waits for the GC`;
  return null;
}

/** Bring this client's settle controls up to date: the report cards in the chat and the open agent sheets. */
export function refreshSettleControls(actor = null) {
  for (const redraw of redraws) redraw();
  for (const app of globalThis.foundry?.applications?.instances?.values?.() ?? []) {
    const shown = app?.actor;
    if (!app?.rendered || shown?.type !== "agent" || (actor && shown !== actor)) continue;
    if (actor || Object.keys(reportMap(shown)).length) app.render();
  }
}

/**
 * Settle an agent's XP for one mission report. A GC opens the settle prompt; a player asks the GC's client to, and
 * both controls then read "Requested" until the GC answers, the request has had its time or the GC leaves.
 * @param {object} actor
 * @param {{ journalId: string, periodKey: string }} report
 */
export async function requestMissionSettle(actor, report = {}) {
  if (!actor) return null;
  if (game.user?.isGM) {
    if (!settler) throw new Refusal(loc`Settle from Wrap-up.`);
    return settler(actor.id, report);
  }
  if (settleRequestState(actor, report) !== "ready") return null;
  const key = promptKey(actor.id, report);
  sending.add(key);
  refreshSettleControls(actor);
  try {
    const answer = await askGC("missionSettle", {
      actorId: actor.id,
      journalId: report.journalId ?? null,
      periodKey: report.periodKey ?? null
    });
    await gcSay(esc(loc`Asked the GC to settle ${characterName(actor)}'s XP.`), { whisper: true });
    return answer;
  } finally {
    sending.delete(key);
    refreshSettleControls(actor);
  }
}
