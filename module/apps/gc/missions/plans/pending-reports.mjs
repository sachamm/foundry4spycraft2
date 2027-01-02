/**
 * Which mission XP reports an agent still has to settle, as a player's client can read it (player-experience.md 8.2).
 * Pure functions over plain objects.
 *
 * A mission's record is the GC's: a player's client cannot rely on reading it. The lead GC's client therefore keeps
 * a small map on each agent, `flags.spycraft2.pendingMissionReports.<key>`:
 *
 *   { journalId, periodKey, missionName, status: "pending" | "settled" | "waived", order,
 *     requestedAt?, requestedBy?, requestedOf? }
 *
 * - An entry exists for a mission that has ended (with its XP report posted) or been filed, was played under a
 *   period of its own, and has the agent on its team. A mission resumed, made Planned again or deleted has none.
 * - `pending` entries are kept for every such mission, so several missions settle one after another. A `settled` or
 *   `waived` entry is kept only for the mission the `mission` setting holds (the one whose report card is still in
 *   the chat), so the map does not grow with the campaign.
 * - `requestedAt` / `requestedBy` stand while a GC's settle prompt for that agent is open after a player asked;
 *   `requestedOf` is the GC whose console holds that prompt, so the GC who leads after that one has left can open
 *   it again instead of the request ending unanswered.
 *
 * Only a GC writes the map (`guardProtectedFlagsUpdate`, exceptions.mjs).
 */
import { missionState } from "../record.mjs";
import { settledUnder, settlementPeriod } from "./settlement-key.mjs";

/** How long a request reads as "waiting for the GC" before the control offers itself again. */
export const REQUEST_TTL_MS = 10 * 60 * 1000;

/** The map key of one mission run: opaque and safe inside a dotted update path. */
const keyPart = value =>
  encodeURIComponent(String(value ?? ""))
    .replaceAll(".", "%2E")
    .replaceAll("~", "%7E");
export const reportKey = (journalId, periodKey) => `${keyPart(journalId)}~${keyPart(periodKey)}`;

/**
 * The entries an agent's map should hold.
 * @param {{ journalId: string, name: string, record: object, held?: boolean }[]} missions  the world's missions
 * @param {{ id: string, rewards: object }} agent
 * @param {{ current?: object, running?: string, open?: (key: string, entry: object) => boolean }} [more]  the map
 * as stored (a request mark is carried over while `open(key, entry)` says its prompt is still up, or is being opened
 * again by the GC who now leads) and the period running now
 */
export function projectedReports(missions = [], agent, { current = {}, running = "initial", open = () => false } = {}) {
  const out = {};
  for (const mission of missions ?? []) {
    const { journalId, record } = mission ?? {};
    if (!journalId || !record || record.periodKey == null) continue;
    const state = missionState(record);
    if (state !== "ended" && state !== "filed") continue;
    if (state === "ended" && record.reportPosted !== true) continue;
    if (!(record.team ?? []).includes(agent?.id)) continue;
    const periodKey = settlementPeriod(record, running),
      key = reportKey(journalId, periodKey);
    const status = settledUnder(agent.rewards, periodKey)
      ? "settled"
      : record.settleWaived?.[agent.id]
        ? "waived"
        : "pending";
    if (status !== "pending" && !mission.held) continue;
    const before = current?.[key],
      asked = status === "pending" && Number.isFinite(before?.requestedAt) && open(key, before);
    out[key] = {
      journalId,
      periodKey,
      missionName: String(mission.name ?? record.name ?? ""),
      status,
      order: Number.isFinite(record.playedOrder) ? record.playedOrder : 0,
      ...(asked ? { requestedAt: before.requestedAt, requestedBy: String(before.requestedBy ?? "") } : {}),
      ...(asked && before.requestedOf ? { requestedOf: String(before.requestedOf) } : {})
    };
  }
  return out;
}

const sameEntry = (a, b) =>
  !!a &&
  !!b &&
  ["journalId", "periodKey", "missionName", "status", "order", "requestedAt", "requestedBy", "requestedOf"].every(
    field => (a[field] ?? null) === (b[field] ?? null)
  );

/** What to write so the stored map reads as `wanted`: `{ set: { [key]: entry }, remove: [key] }`, or null. */
export function reportChanges(current = {}, wanted = {}) {
  const set = {},
    remove = [];
  for (const [key, entry] of Object.entries(wanted)) if (!sameEntry(current?.[key], entry)) set[key] = entry;
  for (const key of Object.keys(current ?? {})) if (!Object.hasOwn(wanted, key)) remove.push(key);
  return Object.keys(set).length || remove.length ? { set, remove } : null;
}

/** An agent's reports still to settle, the earliest mission first. A malformed entry is never read as owed. */
export function pendingReportsOf(map) {
  return Object.entries(map ?? {})
    .filter(
      ([, entry]) =>
        entry &&
        typeof entry === "object" &&
        entry.status === "pending" &&
        typeof entry.journalId === "string" &&
        !!entry.journalId &&
        typeof entry.periodKey === "string" &&
        !!entry.periodKey
    )
    .map(([key, entry]) => ({ key, ...entry }))
    .sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/**
 * How a settle control stands for one pending entry: "sending" (this client's request is on its way), "requested"
 * (the GC's prompt is open), "noGC" (nobody to ask) or "ready".
 */
/** How far ahead of this client's clock a mark's time may read and still count as made just now. */
export const REQUEST_SKEW_MS = 2 * 60 * 1000;

/**
 * A request mark's age on this client, or null when it carries no live mark. The mark is stamped by the GC's clock
 * and read by other clients' clocks, so one that reads a little in the future is taken as made now.
 */
export function requestAge(entry, now = Date.now()) {
  const age = now - Number(entry?.requestedAt);
  if (!Number.isFinite(age) || age < -REQUEST_SKEW_MS || age >= REQUEST_TTL_MS) return null;
  return Math.max(0, age);
}

/** Milliseconds until a request mark has had its time, or null when the entry carries no live mark. */
export function requestExpiresIn(entry, now = Date.now()) {
  const age = requestAge(entry, now);
  return age === null ? null : REQUEST_TTL_MS - age;
}

/**
 * What the GC who leads does with a request mark whose prompt is not open on that GC's own console:
 * "keep" (another connected GC holds the prompt), "adopt" (its GC has left or reloaded: open the prompt here) or
 * "drop" (the mark has had its time, or this console closed that prompt itself).
 * @param {object} entry  the stored entry
 * @param {{ me?: string, activeGC?: (id: string) => boolean, closedHere?: boolean, now?: number }} facts
 */
export function requestCarry(entry, { me = "", activeGC = () => false, closedHere = false, now = Date.now() } = {}) {
  if (requestExpiresIn(entry, now) === null || closedHere) return "drop";
  const holder = String(entry?.requestedOf ?? "");
  return holder && holder !== me && activeGC(holder) ? "keep" : "adopt";
}

export function settleControlState(
  entry,
  { gcConnected = true, isGM = false, sending = false, now = Date.now() } = {}
) {
  if (sending) return "sending";
  const asked = requestAge(entry, now) !== null;
  if (isGM) return "ready";
  if (!gcConnected) return "noGC";
  return asked ? "requested" : "ready";
}
