/**
 * GC client-local secret store for private adjudication evidence (hidden Blast occupants, private DCs, hidden flank
 * contributors, and opposing NPC bonuses).
 *
 * Foundry v14 replicates world settings, documents, flags and whispered ChatMessages to all connected clients, so
 * private adjudication payloads live exclusively in the recording GC's `scope: "client"` setting keyed by
 * `(worldId, operationId, revision)` and are shared with other GCs only via authenticated targeted `CONFIG.queries`.
 * Retention is local to the recording GC's browser profile; if the holding GC is offline, callers receive an explicit
 * `unavailable` status so adjudication suspends for GC re-entry rather than leaking or guessing.
 */

import { Refusal } from "../../error-notices.mjs";
import { loc } from "../../i18n.mjs";

export const CLIENT_SECRETS_SETTING = "gcAdjudicationSecrets";
export const CLIENT_SECRETS_QUERY = "spycraft2.gcAdjudicationSecret";
const QUERY_TIMEOUT_MS = 8000;
const MAX_LOCAL_SECRETS = 200;

function worldId() {
  return String(globalThis.game?.world?.id ?? "world");
}

function secretKey(operationId, revision = 1) {
  return `${worldId()}::${String(operationId)}::${Number(revision) || 1}`;
}

function readStore() {
  try {
    const raw = globalThis.game?.settings?.get?.("spycraft2", CLIENT_SECRETS_SETTING);
    return raw && typeof raw === "object" && !Array.isArray(raw) ? { ...raw } : {};
  } catch {
    return {};
  }
}

async function writeStore(store) {
  const entries = Object.entries(store);
  const trimmed =
    entries.length > MAX_LOCAL_SECRETS ? Object.fromEntries(entries.slice(entries.length - MAX_LOCAL_SECRETS)) : store;
  await globalThis.game?.settings?.set?.("spycraft2", CLIENT_SECRETS_SETTING, trimmed);
}

/** Register the client-scoped GC secret store and authenticated GC-to-GC query handler during `init`. */
export function registerGCClientSecrets() {
  globalThis.game?.settings?.register?.("spycraft2", CLIENT_SECRETS_SETTING, {
    scope: "client",
    config: false,
    type: Object,
    default: {}
  });
  if (globalThis.CONFIG?.queries) globalThis.CONFIG.queries[CLIENT_SECRETS_QUERY] = answerAdjudicationSecretQuery;
}

/**
 * Store a private adjudication payload exclusively in this GC's `scope: "client"` store and return opaque sealed
 * metadata safe to persist on shared documents/cards.
 */
export async function sealGCAdjudicationSecret(operationId, payload, { revision = 1 } = {}) {
  if (!globalThis.game?.user?.isGM) throw new Refusal(loc`Only a GC can store private adjudication evidence.`);
  const id = String(operationId ?? "").trim();
  if (!id) throw new Refusal(loc`An operationId is required to seal private adjudication evidence.`);
  const rev = Math.max(1, Math.trunc(Number(revision) || 1));
  const store = readStore();
  const key = secretKey(id, rev);
  delete store[key];
  store[key] = {
    operationId: id,
    revision: rev,
    worldId: worldId(),
    sealedBy: globalThis.game.user.id,
    savedAt: Date.now(),
    payload: structuredClone(payload)
  };
  await writeStore(store);
  return {
    operationId: id,
    revision: rev,
    sealedBy: globalThis.game.user.id
  };
}

/** Authenticated GC-to-GC query responder: rejects non-GC callers and stale revisions. */
export function answerAdjudicationSecretQuery({ operationId, revision = 1 } = {}, { user } = {}) {
  if (!user?.isGM || !globalThis.game?.user?.isGM) return null;
  const rev = Math.max(1, Math.trunc(Number(revision) || 1));
  const entry = readStore()[secretKey(operationId, rev)];
  if (!entry || entry.revision !== rev || entry.worldId !== worldId()) return null;
  return structuredClone(entry.payload);
}

/**
 * Retrieve private adjudication evidence for a GC, reading locally first or querying the holding GC directly.
 * Returns `{ status: "ok", payload }` or `{ status: "unavailable", holderId, reason }` when the holder is offline.
 */
export async function readGCAdjudicationSecret(sealed) {
  if (!globalThis.game?.user?.isGM || !sealed?.operationId) {
    return { status: "unavailable", holderId: sealed?.sealedBy ?? "", reason: "unauthorized" };
  }
  const rev = Math.max(1, Math.trunc(Number(sealed.revision) || 1));
  const local = readStore()[secretKey(sealed.operationId, rev)];
  if (local && local.revision === rev && local.worldId === worldId()) {
    return { status: "ok", payload: structuredClone(local.payload) };
  }
  const holder = sealed.sealedBy ? globalThis.game?.users?.get?.(sealed.sealedBy) : null;
  if (!holder?.active || !holder.isGM || holder.id === globalThis.game.user.id || typeof holder.query !== "function") {
    return { status: "unavailable", holderId: sealed.sealedBy ?? "", reason: "holder-offline" };
  }
  try {
    const payload = await holder.query(
      CLIENT_SECRETS_QUERY,
      { operationId: sealed.operationId, revision: rev },
      { timeout: QUERY_TIMEOUT_MS }
    );
    if (payload == null) return { status: "unavailable", holderId: holder.id, reason: "stale-or-missing" };
    return { status: "ok", payload };
  } catch {
    return { status: "unavailable", holderId: holder.id, reason: "query-failed" };
  }
}
