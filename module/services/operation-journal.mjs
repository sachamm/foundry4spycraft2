/**
 * Authoritative Operation Journal and single lead-GC serialized executor (§1.2).
 *
 * Every consequential combat/table operation (Attack, Mob batch, Burst/Autofire, Blast, Suppressive Fire,
 * Maneuver, Movement, Settlement, Condition batch) persists:
 *   { operationId, revision, eventId, parentId, writer, state, dependencies, rollEvidence, before, after, receipts }
 *
 * Guarantees:
 * - Strict legal state transitions across `pending | claimed | applying | complete | declined | interrupted | needsReview | undoing | undone`.
 * - Single lead-GC serialized execution with expected-revision checks, fresh authoritative reads,
 *   existing `queueResources` transaction guards, and cross-client event-ID deduplication.
 * - Backing-setting coordinator sharing so independent journal/store handles over the same world setting cannot race.
 * - Completed-receipt replay protection on every operation retry regardless of eventId or failure type.
 * - Atomic reconnect reconciliation supporting both forward recovery and `UNDOING -> UNDONE` restoration.
 * - Reverse-topological commit-order Undo with live-Undo reservation, per-step after-image conflict checks,
 *   and dependency-chain-preserving trimming.
 */

import {
  confirmLockHeld,
  JOURNAL_RESOURCE_LOCK_ID,
  nativeResourceTransactionsEnabled,
  queueResources,
  queueResourceScope,
  refreshWorldSetting
} from "./transactions.mjs";
import { gcDiceController } from "./gc-dice.mjs";
import { primaryWriterFor } from "../writers.mjs";
import { Refusal } from "../error-notices.mjs";
import { loc } from "../i18n.mjs";
import { damageApplicationKey } from "../rules/attack-damage-hits.mjs";

export const OPERATION_JOURNAL_SETTING = "operationJournal";
export const OPERATION_JOURNAL_WRITE_QUERY = "spycraft2.operationJournalWrite";
const MAX_JOURNAL_ENTRIES = 300;
const LEASE_TTL_MS = 15_000;
const ACTIVE_LEASE_STATES = new Set(["claimed", "applying", "undoing"]);
const MAX_JOURNAL_LOCK_RETRIES = 4;
const JOURNAL_LOCK_RETRY = Symbol("journalLockRetry");

const SHARED_ENTRY_KEYS = new Set([
  "operationId",
  "revision",
  "eventId",
  "claimToken",
  "claimOwner",
  "leaseExpiresAt",
  "expiredForeignLease",
  "parentId",
  "kind",
  "writer",
  "state",
  "dependencies",
  "receipts",
  "undoReceipts",
  "workStarted",
  "workCompleted",
  "hasBefore",
  "hasAfter",
  "commitOrder",
  "journalOrder",
  "createdAt",
  "updatedAt",
  "undoneAt",
  "undoneBy"
]);
const BURST_APPLY_HIT_KIND = "burstAutofireApplyHit";
const NEW_RESOLVE_SUFFIX_RE = /^rev\d+:r\d+(?::cover:[^:]+)?(?::npc:[^:]+)?(?::attempt:\d+)?$/;
const NEW_DEFENSE_SUFFIX_RE = /^seq\d+(?::attempt:\d+)?$/;
const LEGACY_UUID_RE = /\b(?:Actor|Token|Scene)\./;

function sanitizeSharedReceipt(receipt) {
  if (!receipt || typeof receipt !== "object") return null;
  return {
    stepId: String(receipt.stepId ?? ""),
    status: String(receipt.status ?? "complete"),
    at: Number(receipt.at) || 0
  };
}

/**
 * Strip a journal entry down to the strict state-only allowlist safe for the replicated world setting.
 * Drops `rollEvidence`, `before`, `after`, `result`, `reason`, `actorUuids`, `messageIds`,
 * `recoveryEvidence`, receipt `summary`/`data`, and any unknown future fields.
 */
export function sanitizeSharedEntry(entry) {
  if (!entry || typeof entry !== "object") return null;
  const out = {};
  for (const key of SHARED_ENTRY_KEYS) {
    if (!Object.hasOwn(entry, key) || entry[key] === undefined) continue;
    if (key === "receipts" || key === "undoReceipts") {
      if (Array.isArray(entry[key])) {
        out[key] = entry[key].map(sanitizeSharedReceipt).filter(Boolean);
      }
      continue;
    }
    if (key === "dependencies") {
      out.dependencies = Array.isArray(entry.dependencies)
        ? [...new Set(entry.dependencies.filter(Boolean).map(String))]
        : [];
      continue;
    }
    if (key === "hasBefore" || key === "hasAfter") {
      if (entry[key] === true) out[key] = true;
      continue;
    }
    if (key === "expiredForeignLease") {
      if (entry[key] === true) out[key] = true;
      continue;
    }
    out[key] = clone(entry[key]);
  }
  if (!Array.isArray(out.dependencies)) out.dependencies = [];
  if (!Array.isArray(out.receipts)) out.receipts = [];
  if (entry.before !== null && entry.before !== undefined) out.hasBefore = true;
  if (entry.after !== null && entry.after !== undefined) out.hasAfter = true;
  if (entry.kind === BURST_APPLY_HIT_KIND) {
    const damageMessageId =
      typeof entry.damageMessageId === "string" && entry.damageMessageId.trim() ? entry.damageMessageId.trim() : null;
    if (entry.unmatchedHit === true) out.unmatchedHit = true;
    if (damageMessageId) out.damageMessageId = damageMessageId;
    const hitIndex = Number(entry.hitIndex);
    if (Number.isSafeInteger(hitIndex) && hitIndex >= 1) out.hitIndex = hitIndex;
    const applicationId =
      typeof entry.applicationId === "string" && entry.applicationId.trim() ? entry.applicationId.trim() : null;
    if (applicationId) out.applicationId = applicationId;
  }
  return out;
}

function isLegacyResolveOrDefenseId(entry) {
  if (!entry || (entry.kind !== "resolve" && entry.kind !== "defense")) return false;
  const ids = [entry.operationId, entry.eventId].filter(v => typeof v === "string" && v.length > 0);
  const marker = entry.kind === "resolve" ? ":resolve:" : ":defense:";
  const suffixRe = entry.kind === "resolve" ? NEW_RESOLVE_SUFFIX_RE : NEW_DEFENSE_SUFFIX_RE;
  for (const id of ids) {
    if (LEGACY_UUID_RE.test(id)) return true;
    const idx = id.indexOf(marker);
    if (idx !== -1) {
      const suffix = id.slice(idx + marker.length);
      if (!suffixRe.test(suffix)) return true;
    }
  }
  return false;
}

function isFinishedEntry(entry) {
  return (
    entry?.state === OPERATION_STATES.COMPLETE ||
    entry?.state === OPERATION_STATES.UNDONE ||
    (entry?.state === OPERATION_STATES.DECLINED && !hasPartialOrCompletedWork(entry))
  );
}

function resolveLegacyBurstApplicationId(entry, world) {
  if (entry?.state !== OPERATION_STATES.COMPLETE) return null;
  const damageMessageId = entry?.damageMessageId ?? entry?.rollEvidence?.damageMessageId;
  const targetUuid = entry?.rollEvidence?.targetUuid;
  if (!damageMessageId || !targetUuid) return null;
  let target;
  try {
    target = globalThis.fromUuidSync?.(targetUuid) ?? null;
  } catch {
    target = null;
  }
  if (!target && world?.actors?.get) {
    const rawId = String(targetUuid).startsWith("Actor.")
      ? String(targetUuid).slice("Actor.".length)
      : String(targetUuid);
    target = world.actors.get(rawId) ?? null;
  }
  const apps = target?.flags?.spycraft2?.damageApplications;
  if (!apps || typeof apps !== "object") return null;
  const msg = world?.messages?.get?.(String(damageMessageId)) ?? null;
  const exactKey = msg ? damageApplicationKey(msg.flags?.spycraft2, String(damageMessageId)) : null;
  const exactRow = exactKey ? apps[exactKey] : null;
  if (exactRow) return exactRow.state === "complete" && exactRow.attempt ? String(exactRow.attempt) : null;
  const matches = Object.values(apps).filter(
    row => row?.messageId === String(damageMessageId) && row?.attempt && row.state === "complete"
  );
  return matches.length === 1 ? String(matches[0].attempt) : null;
}

function isLegacyEventIdString(evId) {
  if (typeof evId !== "string" || !evId) return false;
  if (LEGACY_UUID_RE.test(evId)) return true;
  const resIdx = evId.indexOf(":resolve:");
  if (resIdx !== -1 && !NEW_RESOLVE_SUFFIX_RE.test(evId.slice(resIdx + ":resolve:".length))) return true;
  const defIdx = evId.indexOf(":defense:");
  if (defIdx !== -1 && !NEW_DEFENSE_SUFFIX_RE.test(evId.slice(defIdx + ":defense:".length))) return true;
  return false;
}

/**
 * Migrate and sanitize a shared world-setting journal payload:
 * - Finished legacy resolve/defense entries (whose IDs embed target/total/Defense) are removed with their eventIndex rows.
 * - Unfinished legacy resolve/defense entries are re-keyed to random IDs, references updated, stripped, and marked needsReview.
 * - Legacy Burst apply hits fill in `damageMessageId`, `hitIndex`, and opaque `applicationId` (from the target's receipt when resolvable) before stripping.
 * - Every remaining entry is passed through `sanitizeSharedEntry`.
 * Idempotent: running twice produces no changes on the second pass.
 */
export function migrateSharedJournalData(raw, world = null, { routine = false } = {}) {
  const source =
    raw && typeof raw === "object" ? raw : { version: 1, seq: 0, touchSeq: 0, entries: {}, eventIndex: {} };
  const rawEntries = source.entries && typeof source.entries === "object" ? source.entries : {};
  const removedIds = new Set();
  const rekeyMap = new Map();

  for (const [key, entry] of Object.entries(rawEntries)) {
    if (!entry || typeof entry !== "object") {
      removedIds.add(key);
      continue;
    }
    const opId = String(entry.operationId ?? key);
    if (routine && ACTIVE_LEASE_STATES.has(entry.state)) continue;
    if (isLegacyResolveOrDefenseId(entry)) {
      if (isFinishedEntry(entry)) {
        removedIds.add(opId);
        removedIds.add(key);
      } else {
        const newId = makeId("legacy");
        rekeyMap.set(opId, newId);
        if (key !== opId) rekeyMap.set(key, newId);
      }
    }
  }

  const nextEntries = {};
  for (const [key, rawEntry] of Object.entries(rawEntries)) {
    if (!rawEntry || typeof rawEntry !== "object") continue;
    const origId = String(rawEntry.operationId ?? key);
    if (removedIds.has(origId) || removedIds.has(key)) continue;

    const entry = { ...rawEntry, operationId: origId };
    if (rekeyMap.has(origId)) {
      const newId = rekeyMap.get(origId);
      entry.operationId = newId;
      entry.eventId = newId;
      entry.state = OPERATION_STATES.NEEDS_REVIEW;
      entry.leaseExpiresAt = 0;
    }
    if (entry.parentId) {
      const p = String(entry.parentId);
      if (rekeyMap.has(p)) entry.parentId = rekeyMap.get(p);
      else if (removedIds.has(p)) entry.parentId = null;
    }
    if (Array.isArray(entry.dependencies)) {
      entry.dependencies = entry.dependencies
        .map(d => {
          const s = String(d);
          if (removedIds.has(s)) return null;
          return rekeyMap.get(s) ?? s;
        })
        .filter(Boolean);
    }
    if (entry.kind === BURST_APPLY_HIT_KIND) {
      if (!entry.damageMessageId && typeof entry.rollEvidence?.damageMessageId === "string") {
        entry.damageMessageId = entry.rollEvidence.damageMessageId;
      }
      if (!Number.isSafeInteger(entry.hitIndex) && Number.isSafeInteger(entry.rollEvidence?.hitIndex)) {
        entry.hitIndex = entry.rollEvidence.hitIndex;
      }
      if (!entry.applicationId) {
        const resolvedAppId = resolveLegacyBurstApplicationId(entry, world);
        if (resolvedAppId) entry.applicationId = resolvedAppId;
        else if (
          entry.state === OPERATION_STATES.COMPLETE &&
          entry.damageMessageId &&
          (!routine || entry.rollEvidence?.targetUuid)
        ) {
          // Keep ambiguous old hits out of target-specific Undo until the GC checks the cards.
          entry.state = OPERATION_STATES.NEEDS_REVIEW;
          entry.unmatchedHit = true;
        }
      }
    }
    const sanitized = sanitizeSharedEntry(entry);
    if (sanitized?.operationId) nextEntries[sanitized.operationId] = sanitized;
  }

  const nextEventIndex = {};
  const rawEvents = source.eventIndex && typeof source.eventIndex === "object" ? source.eventIndex : {};
  for (const [evId, opId] of Object.entries(rawEvents)) {
    const idStr = String(opId);
    if (removedIds.has(idStr) || rekeyMap.has(idStr)) continue;
    if (isLegacyEventIdString(evId) && !(routine && ACTIVE_LEASE_STATES.has(nextEntries[idStr]?.state))) continue;
    const entry = nextEntries[idStr];
    if (entry) nextEventIndex[evId] = idStr;
  }
  for (const entry of Object.values(nextEntries)) {
    if (entry.eventId) nextEventIndex[entry.eventId] = entry.operationId;
  }

  const migrated = {
    version: 1,
    seq: Number(source.seq) || 0,
    touchSeq: Number(source.touchSeq) || 0,
    entries: nextEntries,
    eventIndex: nextEventIndex
  };
  return { data: migrated, changed: !stableEqual(source, migrated) };
}

function sanitizeRelayPayload(next, touched) {
  const source =
    next && typeof next === "object" ? next : { version: 1, seq: 0, touchSeq: 0, entries: {}, eventIndex: {} };
  if (touched && typeof touched === "object") {
    const entries = {};
    const eventIndex = {};
    for (const opId of Object.keys(touched)) {
      const rawEntry = source.entries?.[opId];
      if (!rawEntry) continue;
      const sanitized = sanitizeSharedEntry(rawEntry);
      if (sanitized) {
        entries[opId] = sanitized;
        if (sanitized.eventId) eventIndex[sanitized.eventId] = opId;
      }
    }
    return {
      version: 1,
      seq: Number(source.seq) || 0,
      touchSeq: Number(source.touchSeq) || 0,
      entries,
      eventIndex
    };
  }
  // A relay or player overlay has no authority to migrate identities.
  const entries = {};
  for (const [id, entry] of Object.entries(source.entries ?? {})) {
    const sanitized = sanitizeSharedEntry(entry);
    if (sanitized) entries[id] = sanitized;
  }
  return {
    version: 1,
    seq: Number(source.seq) || 0,
    touchSeq: Number(source.touchSeq) || 0,
    entries,
    eventIndex: clone(source.eventIndex ?? {})
  };
}

/**
 * Choose a stable opaque operation/event ID for a card-revisioned step (`resolve` or `defense`):
 * - Active entry (`claimed`/`applying`/`undoing`): reuse its ID so concurrent GCs conflict cleanly.
 * - Completed entry AND `isRecordedOnCard` is true: reuse its ID so retries deduplicate.
 * - Entry with partial/completed work in non-complete state: reuse its ID so `execute()` requires GC review.
 * - Otherwise (failed/declined/undone/interrupted/needsReview with no partial effects, or complete not on the card):
 *   advance deterministically to `:attempt:N`.
 */
export function selectCardOperationId(entries, baseId, { isRecordedOnCard = false } = {}) {
  const map = entries && typeof entries === "object" ? entries : {};
  let candidateId = baseId;
  for (let attempt = 2; ; attempt++) {
    const existing = map[candidateId];
    if (!existing) return candidateId;
    if (ACTIVE_LEASE_STATES.has(existing.state)) return candidateId;
    if (existing.state === OPERATION_STATES.COMPLETE) {
      if (isRecordedOnCard) return candidateId;
      candidateId = `${baseId}:attempt:${attempt}`;
      continue;
    }
    if (hasPartialOrCompletedWork(existing)) return candidateId;
    candidateId = `${baseId}:attempt:${attempt}`;
  }
}

class JournalConflictError extends Error {
  constructor(operationId, entry = null) {
    super(`Journal conflict for ${operationId}`);
    this.name = "JournalConflictError";
    this.operationId = operationId;
    this.entry = entry;
  }
}

export const OPERATION_STATES = Object.freeze({
  PENDING: "pending",
  CLAIMED: "claimed",
  APPLYING: "applying",
  COMPLETE: "complete",
  DECLINED: "declined",
  INTERRUPTED: "interrupted",
  NEEDS_REVIEW: "needsReview",
  UNDOING: "undoing",
  UNDONE: "undone"
});

const ALL_STATES = new Set(Object.values(OPERATION_STATES));
const TERMINAL_STATES = new Set([OPERATION_STATES.COMPLETE, OPERATION_STATES.DECLINED, OPERATION_STATES.UNDONE]);

export const ALLOWED_STATE_TRANSITIONS = Object.freeze({
  [OPERATION_STATES.PENDING]: new Set([
    OPERATION_STATES.CLAIMED,
    OPERATION_STATES.DECLINED,
    OPERATION_STATES.INTERRUPTED,
    OPERATION_STATES.NEEDS_REVIEW
  ]),
  [OPERATION_STATES.CLAIMED]: new Set([
    OPERATION_STATES.APPLYING,
    OPERATION_STATES.DECLINED,
    OPERATION_STATES.INTERRUPTED,
    OPERATION_STATES.NEEDS_REVIEW
  ]),
  [OPERATION_STATES.APPLYING]: new Set([
    OPERATION_STATES.COMPLETE,
    OPERATION_STATES.INTERRUPTED,
    OPERATION_STATES.NEEDS_REVIEW,
    OPERATION_STATES.DECLINED
  ]),
  [OPERATION_STATES.COMPLETE]: new Set([OPERATION_STATES.UNDOING, OPERATION_STATES.NEEDS_REVIEW]),
  [OPERATION_STATES.DECLINED]: new Set([OPERATION_STATES.CLAIMED, OPERATION_STATES.NEEDS_REVIEW]),
  [OPERATION_STATES.INTERRUPTED]: new Set([
    OPERATION_STATES.CLAIMED,
    OPERATION_STATES.APPLYING,
    OPERATION_STATES.COMPLETE,
    OPERATION_STATES.NEEDS_REVIEW
  ]),
  [OPERATION_STATES.NEEDS_REVIEW]: new Set([
    OPERATION_STATES.CLAIMED,
    OPERATION_STATES.COMPLETE,
    OPERATION_STATES.DECLINED,
    OPERATION_STATES.UNDOING,
    OPERATION_STATES.UNDONE
  ]),
  [OPERATION_STATES.UNDOING]: new Set([OPERATION_STATES.UNDONE, OPERATION_STATES.NEEDS_REVIEW]),
  [OPERATION_STATES.UNDONE]: new Set([])
});

/** Whether transitioning from `fromState` to `toState` is permitted by the journal state machine. */
export function isValidOperationTransition(fromState, toState) {
  if (!ALL_STATES.has(fromState) || !ALL_STATES.has(toState)) return false;
  return ALLOWED_STATE_TRANSITIONS[fromState]?.has(toState) === true;
}

/**
 * Determine the single active lead GC for serialized execution.
 * Prefers Foundry's authoritative `game.users.activeGM` when active, falling back to deterministic
 * UTF-16 code-unit ordering matching `module/writers.mjs`.
 */
export function leadGC(world = globalThis.game) {
  const activeGM = world?.users?.activeGM;
  if (activeGM?.isGM && activeGM.active !== false) return activeGM;
  const rawUsers = world?.users;
  const users = (typeof rawUsers?.[Symbol.iterator] === "function" ? [...rawUsers] : []).filter(
    u => u?.isGM && u.active !== false
  );
  if (!users.length) return world?.user?.isGM ? world.user : null;
  users.sort((a, b) => {
    const idA = String(a.id ?? "");
    const idB = String(b.id ?? "");
    return idA < idB ? -1 : idA > idB ? 1 : 0;
  });
  return users[0];
}

/** Whether the current client is the authoritative lead GC (or sole writer for an actor). */
export function isLeadGC(world = globalThis.game, actor = null) {
  const me = world?.user;
  if (!me?.isGM) return false;
  const lead = leadGC(world);
  if (lead?.id) return lead.id === me.id;
  if (actor) return primaryWriterFor(actor, world)?.id === me.id;
  return true;
}

const clone = value => (value === undefined ? undefined : structuredClone(value));

/**
 * Copy a journaled operation's return value as plain data.
 * If a caller mistakenly returns a live Foundry document or other non-cloneable object, drop it to `null`
 * with a warning so an already-succeeded operation is never marked `interrupted` by a `DataCloneError`.
 */
function safeCloneResult(value, { operationId = "", kind = "" } = {}) {
  if (value === undefined || value === null) return null;
  try {
    return clone(value);
  } catch (error) {
    console.warn(
      `OperationJournal: operation "${operationId}" (${kind}) returned a non-cloneable result; storing null instead.`,
      error
    );
    return null;
  }
}

/** Key-order-independent deep equality for after-image conflict checks. */
function stableEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (a instanceof Date || b instanceof Date) {
    return a instanceof Date && b instanceof Date && Object.is(a.getTime(), b.getTime());
  }
  if (a instanceof RegExp || b instanceof RegExp) {
    return a instanceof RegExp && b instanceof RegExp && a.source === b.source && a.flags === b.flags;
  }
  if (a instanceof Set || b instanceof Set) {
    if (!(a instanceof Set) || !(b instanceof Set) || a.size !== b.size) return false;
    const pool = [...b];
    const matched = new Set();
    for (const val of a) {
      const idx = pool.findIndex((other, i) => !matched.has(i) && stableEqual(val, other));
      if (idx === -1) return false;
      matched.add(idx);
    }
    return true;
  }
  if (a instanceof Map || b instanceof Map) {
    if (!(a instanceof Map) || !(b instanceof Map) || a.size !== b.size) return false;
    for (const [k, v] of a.entries()) {
      if (!b.has(k) || !stableEqual(v, b.get(k))) return false;
    }
    return true;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!stableEqual(a[i], b[i])) return false;
    return true;
  }
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.hasOwn(b, key) || !stableEqual(a[key], b[key])) return false;
  }
  return true;
}

/** Shared synchronization keyed by backing world-settings object (or store) so independent handles never race. */
const storeCoordinators = new WeakMap();
function coordinatorFor(store) {
  const key = store?.coordinatorKey ?? store;
  let coord = storeCoordinators.get(key);
  if (!coord) {
    coord = {
      tail: Promise.resolve(),
      inFlightOps: new Set(),
      undoingOps: new Set(),
      activeContexts: new Map(),
      knownResources: new Map(),
      localPrivateCache: new Map()
    };
    storeCoordinators.set(key, coord);
  }
  return coord;
}

/** Lazily register the world-scoped setting if Foundry settings are ready and it is not yet registered. */
function ensureSettingRegistered(world) {
  if (!world?.settings?.register) return;
  if (world.settings.settings?.has?.(`spycraft2.${OPERATION_JOURNAL_SETTING}`)) return;
  try {
    world.settings.register("spycraft2", OPERATION_JOURNAL_SETTING, {
      scope: "world",
      config: false,
      type: Object,
      default: { version: 1, seq: 0, touchSeq: 0, entries: {}, eventIndex: {} }
    });
  } catch {
    /* ignore if already registered or headless */
  }
}

function mergeAndValidateWrite(current, next, touched = null) {
  if (!touched || typeof touched !== "object") return trimJournalData(next);
  const baseEntries = clone(current?.entries ?? {});
  const baseEvents = clone(current?.eventIndex ?? {});
  for (const [opId, expectedRev] of Object.entries(touched)) {
    const actualRev = baseEntries[opId]?.revision ?? 0;
    if (actualRev !== expectedRev) {
      throw new JournalConflictError(opId, baseEntries[opId] ?? null);
    }
    const nextEntry = next?.entries?.[opId];
    if (nextEntry) {
      if (nextEntry.eventId) {
        const existingEventOpId = baseEvents[nextEntry.eventId];
        if (existingEventOpId && existingEventOpId !== opId) {
          throw new JournalConflictError(opId, baseEntries[existingEventOpId] ?? null);
        }
      }
      baseEntries[opId] = clone(nextEntry);
      if (nextEntry.eventId) baseEvents[nextEntry.eventId] = opId;
    } else {
      delete baseEntries[opId];
    }
  }
  return trimJournalData({
    version: 1,
    seq: Math.max(Number(current?.seq) || 0, Number(next?.seq) || 0),
    touchSeq: Math.max(Number(current?.touchSeq) || 0, Number(next?.touchSeq) || 0),
    entries: baseEntries,
    eventIndex: baseEvents
  });
}

/**
 * Default Foundry world-setting storage adapter (falls back to memory when headless).
 *
 * Non-GM clients cannot write world settings in Foundry, so their overlay tracks ONLY entries
 * locally modified by this client and never shadows newer GM updates from the world setting.
 */
export function createWorldJournalStore(world = () => globalThis.game, { lock = null } = {}) {
  const resolveWorld = () => (typeof world === "function" ? world() : world);
  let memory = { version: 1, seq: 0, touchSeq: 0, entries: {}, eventIndex: {} };
  const localEntries = new Map();
  const localEvents = new Map();
  let lastWorldEntries = {};

  const hasSettings = w => {
    ensureSettingRegistered(w);
    return Boolean(
      w?.settings?.get && w?.settings?.set && w?.settings?.settings?.has?.(`spycraft2.${OPERATION_JOURNAL_SETTING}`)
    );
  };

  // Fail closed when an authoritative settings read throws; never mask it with an empty memory snapshot.
  const readWorld = w => {
    const raw = w.settings.get("spycraft2", OPERATION_JOURNAL_SETTING);
    if (raw && typeof raw === "object" && raw.entries && typeof raw.entries === "object") {
      const copy = clone(raw);
      copy.eventIndex = copy.eventIndex && typeof copy.eventIndex === "object" ? copy.eventIndex : {};
      return copy;
    }
    return { version: 1, seq: 0, touchSeq: 0, entries: {}, eventIndex: {} };
  };

  const adapter = {
    isSharedStore: true,
    // Share coordination across independent adapters wrapping the same world settings backend.
    get coordinatorKey() {
      const w = resolveWorld();
      return w?.settings ?? w ?? null;
    },
    /**
     * Exclusive cross-tab / cross-client writer mutex:
     * 1. Explicit injected `lock(fn)` or `world.spycraft2.journalLock(fn)`.
     * 2. Server-enforced Foundry v14 native lock (`queueResourceScope` + `refreshWorldSetting`) across
     *    all browsers/devices logged in as the lead GC, using the shared `gcDiceController` lookup with
     *    post-acquire re-check and retry so two clients never hold locks on different documents, and
     *    failing closed if a ready GM world lacks native locks or a usable controller actor.
     * 3. Browser Web Locks API (`navigator.locks`) when running without Foundry's native lock service.
     */
    withLock(fn) {
      const w = resolveWorld();
      // Non-lead GMs relay writes to the lead GC, which acquires the authoritative journal mutex.
      if (w?.user?.isGM && !isLeadGC(w)) return fn();
      if (typeof lock === "function") return lock(fn);
      if (typeof w?.spycraft2?.journalLock === "function") return w.spycraft2.journalLock(fn);
      if (w?.user?.isGM && nativeResourceTransactionsEnabled(w)) {
        return (async () => {
          for (let attempt = 0; attempt < MAX_JOURNAL_LOCK_RETRIES; attempt++) {
            const controller = gcDiceController({ world: w, required: true });
            const outcome = await queueResourceScope(
              controller,
              JOURNAL_RESOURCE_LOCK_ID,
              async () => {
                await refreshWorldSetting("spycraft2", "gcActionDice", w);
                const current = gcDiceController({ world: w, required: true });
                if (current.id !== controller.id) return JOURNAL_LOCK_RETRY;
                await confirmLockHeld(controller, JOURNAL_RESOURCE_LOCK_ID);
                await refreshWorldSetting("spycraft2", OPERATION_JOURNAL_SETTING, w);
                return { value: await fn() };
              },
              { throwBusy: true }
            );
            if (outcome !== JOURNAL_LOCK_RETRY) return outcome?.value;
          }
          throw new Refusal(loc`GC resource bookkeeping changed while starting this operation. Try again.`);
        })();
      }
      if (w?.ready && w?.user?.isGM) {
        throw new Refusal(loc`The operation journal lock service is unavailable. Reload the world before committing.`);
      }
      if (typeof globalThis.navigator?.locks?.request === "function") {
        return globalThis.navigator.locks.request("spycraft2.operationJournal", fn);
      }
      return fn();
    },
    async read() {
      const w = resolveWorld();
      if (!hasSettings(w)) return clone(memory);
      const snapshot = readWorld(w);
      const worldData = w?.user?.isGM ? snapshot : sanitizeRelayPayload(snapshot);
      lastWorldEntries = clone(worldData.entries);
      if (w?.user?.isGM) return worldData;
      // Merge ONLY locally modified entries; prefer worldData whenever the GM has a newer revision/update.
      const mergedEntries = { ...worldData.entries };
      const mergedEvents = { ...(worldData.eventIndex ?? {}) };
      for (const [id, localEntry] of [...localEntries.entries()]) {
        const remote = worldData.entries[id];
        if (
          remote &&
          ((remote.revision ?? 0) > (localEntry.revision ?? 0) ||
            ((remote.revision ?? 0) === (localEntry.revision ?? 0) &&
              (remote.updatedAt ?? 0) >= (localEntry.updatedAt ?? 0)))
        ) {
          localEntries.delete(id);
          continue;
        }
        mergedEntries[id] = clone(localEntry);
        if (localEntry.eventId) mergedEvents[localEntry.eventId] = id;
      }
      for (const [evId, opId] of localEvents.entries()) {
        if (mergedEntries[opId]) mergedEvents[evId] = opId;
      }
      return {
        version: 1,
        seq: Math.max(Number(worldData.seq) || 0, Number(memory.seq) || 0),
        touchSeq: Math.max(Number(worldData.touchSeq) || 0, Number(memory.touchSeq) || 0),
        entries: mergedEntries,
        eventIndex: mergedEvents
      };
    },
    async write(next, { touched = null } = {}) {
      const w = resolveWorld();
      if (hasSettings(w) && w?.user?.isGM) {
        if (!isLeadGC(w)) {
          const lead = leadGC(w);
          const leadUser = lead?.id ? w.users?.get?.(lead.id) : null;
          const queryRegistered = typeof globalThis.CONFIG?.queries?.[OPERATION_JOURNAL_WRITE_QUERY] === "function";
          if (queryRegistered && typeof leadUser?.query === "function") {
            const res = await leadUser.query(OPERATION_JOURNAL_WRITE_QUERY, {
              next: sanitizeRelayPayload(next, touched),
              touched: clone(touched)
            });
            if (res?.conflict) {
              throw new JournalConflictError(res.operationId, res.entry ? sanitizeSharedEntry(res.entry) : null);
            }
            const committed = res?.data ?? res;
            if (committed?.entries) memory = clone(committed);
            return clone(committed);
          }
          throw new Refusal(loc`Only the lead GC can commit this operation.`);
        }
        const fresh = readWorld(w);
        const merged = mergeAndValidateWrite(fresh, next, touched);
        const { data: sanitized } = migrateSharedJournalData(merged, w, { routine: true });
        await w.settings.set("spycraft2", OPERATION_JOURNAL_SETTING, sanitized);
        memory = clone(sanitized);
        return clone(sanitized);
      }
      if (!hasSettings(w)) {
        const merged = mergeAndValidateWrite(memory, next, touched);
        const sanitized = sanitizeRelayPayload(merged);
        memory = clone(sanitized);
        return clone(sanitized);
      }
      // Non-GM write: record ONLY entries that differ from the last replicated world snapshot,
      // and prune evicted entries so the local overlay stays bounded.
      const trimmed = trimJournalData(sanitizeRelayPayload(next));
      memory.seq = Math.max(Number(memory.seq) || 0, Number(trimmed.seq) || 0);
      memory.touchSeq = Math.max(Number(memory.touchSeq) || 0, Number(trimmed.touchSeq) || 0);
      const keptEntries = trimmed.entries ?? {};
      for (const id of [...localEntries.keys()]) {
        if (!Object.hasOwn(keptEntries, id)) localEntries.delete(id);
      }
      for (const [evId, opId] of [...localEvents.entries()]) {
        if (!Object.hasOwn(keptEntries, opId)) localEvents.delete(evId);
      }
      for (const [id, entry] of Object.entries(keptEntries)) {
        if (!stableEqual(entry, lastWorldEntries[id])) {
          localEntries.set(id, clone(entry));
          if (entry.eventId) localEvents.set(entry.eventId, id);
        }
      }
      return clone(trimmed);
    }
  };
  return adapter;
}

/** In-memory store adapter for deterministic tests and isolated workflows. */
export function createMemoryJournalStore(initial = null) {
  let data = initial
    ? clone(initial)
    : {
        version: 1,
        seq: 0,
        touchSeq: 0,
        entries: {},
        eventIndex: {}
      };
  return {
    async read() {
      return clone(data);
    },
    async write(next, { touched = null } = {}) {
      data = clone(mergeAndValidateWrite(data, next, touched));
      return clone(data);
    },
    snapshot() {
      return clone(data);
    }
  };
}

/**
 * Trim oldest terminal entries while preserving ALL unfinished operations AND keeping every
 * dependency path intact (no intermediate dependency is ever evicted while a descendant remains).
 */
function trimJournalData(data) {
  const entries = data?.entries ?? {};
  const keys = Object.keys(entries);
  const touchSeq = Number(data?.touchSeq) || 0;
  if (keys.length <= MAX_JOURNAL_ENTRIES) {
    return {
      version: 1,
      seq: Number(data?.seq) || 0,
      touchSeq,
      entries,
      eventIndex: data?.eventIndex ?? {}
    };
  }
  // Build undirected adjacency so dependency-connected groups (ancestors AND descendants)
  // are always retained or evicted together — never leaving a retained parent missing its child.
  const neighbors = new Map();
  const link = (a, b) => {
    if (!a || !b || a === b || !entries[a] || !entries[b]) return;
    if (!neighbors.has(a)) neighbors.set(a, new Set());
    if (!neighbors.has(b)) neighbors.set(b, new Set());
    neighbors.get(a).add(b);
    neighbors.get(b).add(a);
  };
  for (const entry of Object.values(entries)) {
    const id = entry?.operationId;
    if (!id) continue;
    for (const dep of [entry.parentId, ...(entry.dependencies ?? [])]) link(id, dep);
  }

  const componentOf = startId => {
    const comp = [];
    const seen = new Set();
    const queue = [startId];
    while (queue.length) {
      const id = queue.shift();
      if (!id || seen.has(id) || !entries[id]) continue;
      seen.add(id);
      comp.push(id);
      for (const next of neighbors.get(id) ?? []) {
        if (!seen.has(next)) queue.push(next);
      }
    }
    return comp;
  };

  const kept = new Set();
  // 1. Always keep every unfinished entry (including DECLINED with partial/completed effects)
  // and its entire dependency-connected group.
  for (const entry of Object.values(entries)) {
    if (
      !TERMINAL_STATES.has(entry?.state) ||
      (entry?.state === OPERATION_STATES.DECLINED && hasPartialOrCompletedWork(entry))
    ) {
      for (const id of componentOf(entry.operationId)) kept.add(id);
    }
  }

  // 2. Keep newest terminal groups by journal-monotonic order (immune to client clock skew),
  // reserving a full MAX_JOURNAL_ENTRIES terminal budget even when unfinished entries are numerous
  // so completed operations never lose replay protection immediately upon commit.
  const unfinishedCount = kept.size;
  const terminalCap = unfinishedCount + MAX_JOURNAL_ENTRIES;
  const newestTerminal = keys
    .filter(id => !kept.has(id))
    .sort(
      (a, b) =>
        (entries[b]?.journalOrder ?? entries[b]?.commitOrder ?? 0) -
          (entries[a]?.journalOrder ?? entries[a]?.commitOrder ?? 0) ||
        (entries[b]?.updatedAt ?? 0) - (entries[a]?.updatedAt ?? 0)
    );
  for (const id of newestTerminal) {
    if (kept.has(id)) continue;
    if (kept.size >= terminalCap) break;
    const comp = componentOf(id).filter(cid => !kept.has(cid));
    if (kept.size > unfinishedCount && kept.size + comp.length > terminalCap) continue;
    for (const cid of comp) kept.add(cid);
  }

  const keptEntries = {};
  for (const id of kept) keptEntries[id] = entries[id];
  const eventIndex = {};
  for (const [evId, opId] of Object.entries(data?.eventIndex ?? {})) if (kept.has(opId)) eventIndex[evId] = opId;
  return {
    version: 1,
    seq: Number(data?.seq) || 0,
    touchSeq,
    entries: keptEntries,
    eventIndex
  };
}

function makeId(prefix = "op") {
  const rand = globalThis.foundry?.utils?.randomID?.();
  if (rand) return `${prefix}-${rand}`;
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function completedStepIds(receipts) {
  const latestByStep = new Map();
  let anonIndex = 0;
  for (const r of receipts ?? []) {
    if (!r || typeof r !== "object") continue;
    const rawStepId = String(r.stepId ?? "");
    const key = rawStepId || `__anon:${anonIndex++}`;
    latestByStep.set(key, String(r.status ?? "complete"));
  }
  const done = new Set();
  for (const [key, status] of latestByStep.entries()) {
    if (status === "complete") done.add(key);
  }
  return done;
}

const hasCompletedReceipt = entry => completedStepIds(entry?.receipts).size > 0;
const hasPartialOrCompletedWork = entry => Boolean(entry?.workCompleted) || hasCompletedReceipt(entry);
const requiresReconciliationBeforeRetry = entry =>
  entry?.state === OPERATION_STATES.NEEDS_REVIEW ||
  (entry?.state === OPERATION_STATES.INTERRUPTED &&
    (Boolean(entry?.workStarted) || hasPartialOrCompletedWork(entry))) ||
  (entry?.state === OPERATION_STATES.DECLINED && hasPartialOrCompletedWork(entry));
const nextJournalOrder = data => {
  const base = Math.max(Number(data?.touchSeq) || 0, Number(data?.seq) || 0);
  data.touchSeq = base + 1;
  return data.touchSeq;
};

/**
 * Authoritative Operation Journal with serialized lead-GC execution, event-ID deduplication,
 * reconnect reconciliation, and reverse-dependency Undo.
 */
export class OperationJournal {
  constructor({
    store = null,
    clock = () => Date.now(),
    world = () => globalThis.game,
    requireLeadGC = false,
    heartbeatIntervalMs = Math.floor(LEASE_TTL_MS / 3)
  } = {}) {
    this._world = world;
    this._store = store ?? createWorldJournalStore(this._world);
    this._clock = clock;
    this._requireLeadGC = requireLeadGC;
    this._heartbeatIntervalMs = heartbeatIntervalMs;
    this._instanceId = makeId("client");
  }

  get _coord() {
    return coordinatorFor(this._store);
  }

  _rememberLocalPrivate(opId, patch) {
    if (!this._store?.isSharedStore || !opId || !patch) return;
    const cache = this._coord.localPrivateCache;
    const prev = cache.get(opId) ?? {};
    cache.delete(opId);
    cache.set(opId, { ...prev, ...patch });
    while (cache.size > MAX_JOURNAL_ENTRIES) {
      const oldest = cache.keys().next().value;
      cache.delete(oldest);
    }
  }

  _hydrateLocalPrivate(entry) {
    if (!this._store?.isSharedStore || !entry?.operationId) return entry;
    const cached = this._coord.localPrivateCache.get(entry.operationId);
    if (!cached) return entry;
    return {
      ...entry,
      ...(entry.before === undefined && cached.before !== undefined ? { before: clone(cached.before) } : {}),
      ...(entry.after === undefined && cached.after !== undefined ? { after: clone(cached.after) } : {}),
      ...(entry.result === undefined && cached.result !== undefined ? { result: clone(cached.result) } : {})
    };
  }

  /**
   * Provably deadlock-free reentrant branch lock anchored on the tree's single root context:
   * - Because every inherited-resource acquisition in an operation tree synchronizes on the single
   *   root context's reentrant holder-stack lock, multi-resource and cross-ancestor lock cycles are
   *   mathematically impossible.
   * - Genuine descendants of the active holder reenter without waiting (supporting arbitrary nesting depth),
   *   while competing sibling branches at any depth serialize cleanly.
   */
  async _withInheritedLocks(childCtx, work) {
    const isDescendant = (candidate, ancestor) => {
      for (let cursor = candidate; cursor; cursor = cursor.parent) {
        if (cursor === ancestor) return true;
      }
      return false;
    };
    let rootCtx = childCtx;
    while (rootCtx.parent) rootCtx = rootCtx.parent;
    const lock = rootCtx.branchLock;
    const top = lock.holders[lock.holders.length - 1] ?? null;
    if (!top || isDescendant(childCtx, top)) {
      lock.holders.push(childCtx);
    } else {
      await new Promise(resolve => {
        lock.waiters.push({ ctx: childCtx, resolve });
      });
    }
    try {
      return await work();
    } finally {
      const idx = lock.holders.lastIndexOf(childCtx);
      if (idx !== -1) lock.holders.splice(idx, 1);
      const nextTop = lock.holders[lock.holders.length - 1] ?? null;
      const nextIdx = lock.waiters.findIndex(w => !nextTop || isDescendant(w.ctx, nextTop));
      if (nextIdx !== -1) {
        const [next] = lock.waiters.splice(nextIdx, 1);
        lock.holders.push(next.ctx);
        next.resolve();
      }
    }
  }

  /** Serialize critical sections across in-process handles and any store-provided cross-tab/cross-client mutex. */
  _serialize(task) {
    const guarded = () => (typeof this._store?.withLock === "function" ? this._store.withLock(task) : task());
    const run = this._coord.tail.catch(() => {}).then(guarded);
    this._coord.tail = run.catch(() => {});
    return run;
  }

  /** Start a self-rescheduling lease renewal heartbeat while an operation is actively executing. */
  _startLeaseHeartbeat(opId, claimToken, controller = null) {
    if (!Number.isFinite(this._heartbeatIntervalMs) || this._heartbeatIntervalMs <= 0) return () => {};
    let stopped = false;
    let timer = null;
    const schedule = () => {
      if (stopped) return;
      timer = setTimeout(() => {
        this._serialize(async () => {
          if (stopped) return;
          const data = await this._store.read();
          const cur = data.entries[opId];
          if (!cur || cur.claimToken !== claimToken || !ACTIVE_LEASE_STATES.has(cur.state)) {
            controller?.abort?.(new Refusal(loc`Operation ownership changed before this step could apply.`));
            stopped = true;
            return;
          }
          cur.leaseExpiresAt = this._clock() + LEASE_TTL_MS;
          data.entries[opId] = cur;
          await this._store.write(data, { touched: { [opId]: cur.revision } });
        })
          .catch(() => {})
          .finally(() => schedule());
      }, this._heartbeatIntervalMs);
      timer.unref?.();
    };
    schedule();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }

  _checkLeadGC(override) {
    const enforce = override ?? this._requireLeadGC;
    const world = this._world();
    // Enforce single lead-GC authority: both non-lead GCs and non-GM clients must route consequential commits to the lead GC.
    if (enforce && world?.user && !isLeadGC(world)) {
      return {
        status: "refused",
        reason: loc`Only the lead GC can commit this operation.`,
        entry: null
      };
    }
    return null;
  }

  async readAll() {
    return this._store.read();
  }

  async get(operationId) {
    const data = await this._store.read();
    return data.entries[String(operationId)] ?? null;
  }

  /** Record a GC-verified manual restoration without applying damage changes again. */
  async resolveUnmatchedHit(operationId, revision) {
    const authFail = this._checkLeadGC(true);
    if (authFail) return authFail;
    const entry = await this.get(operationId);
    if (
      entry?.kind !== BURST_APPLY_HIT_KIND ||
      !entry.unmatchedHit ||
      entry.applicationId ||
      entry.state !== OPERATION_STATES.NEEDS_REVIEW ||
      entry.revision !== revision
    ) {
      return { status: "stale", reason: loc`This hit changed. Check its damage card again.` };
    }
    const writer = this._world().user.id;
    return this.transition(operationId, OPERATION_STATES.UNDONE, {
      expectedRevision: revision,
      requireLeadGC: true,
      writer,
      patch: { unmatchedHit: false, undoneAt: this._clock(), undoneBy: writer }
    });
  }

  async findByEventId(eventId) {
    if (!eventId) return null;
    const data = await this._store.read();
    const opId = data.eventIndex?.[String(eventId)];
    return opId ? (data.entries[opId] ?? null) : null;
  }

  /**
   * Transition an existing operation to a new state with strict state-machine and revision checks.
   */
  async transition(
    operationId,
    nextState,
    {
      expectedRevision,
      expectedClaimToken = undefined,
      patch = {},
      writer = null,
      reason = undefined,
      recordCommitOrder = false,
      requireLeadGC = undefined
    } = {}
  ) {
    const authFail = this._checkLeadGC(requireLeadGC);
    if (authFail) return authFail;
    return this._serialize(async () => {
      const data = await this._store.read();
      const id = String(operationId);
      const current = data.entries[id];
      if (!current) {
        return { status: "missing", reason: loc`Operation not found.`, entry: null };
      }
      if (expectedRevision !== undefined && current.revision !== expectedRevision) {
        return {
          status: "stale",
          reason: loc`This operation changed before your step ran (expected revision ${expectedRevision}, found ${current.revision}).`,
          entry: current
        };
      }
      if (expectedClaimToken !== undefined && current.claimToken !== expectedClaimToken) {
        return {
          status: "conflict",
          reason: loc`Another user is already running this operation.`,
          entry: current
        };
      }
      if (!isValidOperationTransition(current.state, nextState)) {
        return {
          status: "invalid-transition",
          reason: loc`Cannot move operation from ${current.state} to ${nextState}.`,
          entry: current
        };
      }
      const now = this._clock();
      const commitOrder = recordCommitOrder ? (data.seq = (Number(data.seq) || 0) + 1) : current.commitOrder;
      const journalOrder = nextJournalOrder(data);
      const leaseExpiresAt = ACTIVE_LEASE_STATES.has(nextState) ? now + LEASE_TTL_MS : 0;
      const updated = {
        ...current,
        ...clone(patch),
        revision: current.revision + 1,
        state: nextState,
        writer: writer ?? current.writer,
        ...(reason !== undefined ? { reason } : {}),
        commitOrder,
        journalOrder,
        claimOwner: ACTIVE_LEASE_STATES.has(nextState) ? this._instanceId : (current.claimOwner ?? null),
        leaseExpiresAt,
        updatedAt: now
      };
      data.entries[id] = updated;
      if (updated.eventId) data.eventIndex[updated.eventId] = id;
      let written;
      try {
        written = await this._store.write(data, { touched: { [id]: current.revision } });
      } catch (error) {
        if (error instanceof JournalConflictError) {
          return {
            status: "conflict",
            reason: loc`Another user is already running this operation.`,
            entry: error.entry ?? current
          };
        }
        throw error;
      }
      const verifyToken = expectedClaimToken ?? patch?.claimToken;
      if (verifyToken !== undefined) {
        const verified = (await this._store.read()).entries[id] ?? written?.entries?.[id];
        if (!verified || verified.claimToken !== verifyToken || verified.revision !== updated.revision) {
          return {
            status: "conflict",
            reason: loc`Another user is already running this operation.`,
            entry: verified ?? updated
          };
        }
      }
      if (
        nextState === OPERATION_STATES.COMPLETE ||
        nextState === OPERATION_STATES.UNDONE ||
        (nextState === OPERATION_STATES.DECLINED && !hasPartialOrCompletedWork(updated))
      ) {
        this._coord.knownResources.delete(id);
      }
      return { status: "ok", entry: updated };
    });
  }

  /**
   * Execute a consequential operation through the single lead-GC serialized executor.
   */
  async execute({
    operationId = makeId("op"),
    eventId = makeId("evt"),
    expectedRevision = undefined,
    parentId = null,
    kind = "operation",
    dependencies = [],
    rollEvidence = null,
    meta = null,
    writer = null,
    actors = [],
    messages = [],
    lockContext = null,
    requireLeadGC = undefined,
    captureBefore = null,
    captureAfter = null,
    work
  } = {}) {
    if (typeof work !== "function") throw new Refusal(loc`An operation requires work to run.`);
    const authFail = this._checkLeadGC(requireLeadGC);
    if (authFail) return authFail;
    const world = this._world();
    const actingWriter = writer ?? world?.user?.id ?? "unknown";

    const opId = String(operationId);
    const evtId = String(eventId);

    // Phase 1: atomic claim & deduplication check under store serializer.
    const claim = await this._serialize(async () => {
      const data = await this._store.read();
      const existingByEvent = data.eventIndex?.[evtId] ? data.entries[data.eventIndex[evtId]] : null;
      if (existingByEvent) {
        if (existingByEvent.state === OPERATION_STATES.COMPLETE) {
          const hydrated = this._hydrateLocalPrivate(existingByEvent);
          return { status: "deduplicated", entry: existingByEvent, result: hydrated.result ?? null };
        }
        const inFlightEvent =
          this._coord.inFlightOps.has(existingByEvent.operationId) ||
          existingByEvent.state === OPERATION_STATES.CLAIMED ||
          existingByEvent.state === OPERATION_STATES.APPLYING ||
          existingByEvent.state === OPERATION_STATES.UNDOING;
        if (inFlightEvent) {
          return {
            status: "conflict",
            reason: loc`This event is already in progress or awaiting review.`,
            entry: existingByEvent
          };
        }
        if (requiresReconciliationBeforeRetry(existingByEvent)) {
          return {
            status: "needsReview",
            reason: loc`This operation already completed earlier steps or awaits review. Reconcile it before retrying.`,
            entry: existingByEvent
          };
        }
        const retryable =
          (existingByEvent.state === OPERATION_STATES.DECLINED ||
            existingByEvent.state === OPERATION_STATES.INTERRUPTED) &&
          existingByEvent.operationId === opId;
        if (!retryable) {
          return {
            status: "conflict",
            reason: loc`This event is already in progress or awaiting review.`,
            entry: existingByEvent
          };
        }
      }

      const existing = data.entries[opId];
      if (existing) {
        if (existing.state === OPERATION_STATES.COMPLETE) {
          if (expectedRevision !== undefined && existing.revision !== expectedRevision) {
            return {
              status: "stale",
              reason: loc`This operation is already complete (expected revision ${expectedRevision}, found ${existing.revision}).`,
              entry: existing
            };
          }
          const hydrated = this._hydrateLocalPrivate(existing);
          return { status: "deduplicated", entry: existing, result: hydrated.result ?? null };
        }
        if (
          this._coord.inFlightOps.has(opId) ||
          existing.state === OPERATION_STATES.CLAIMED ||
          existing.state === OPERATION_STATES.APPLYING ||
          existing.state === OPERATION_STATES.UNDOING
        ) {
          return {
            status: "conflict",
            reason: loc`Another user is already running this operation.`,
            entry: existing
          };
        }
        // Protect partially completed, started-interrupted, or review-flagged operations regardless of eventId.
        if (requiresReconciliationBeforeRetry(existing)) {
          return {
            status: "needsReview",
            reason: loc`This operation already completed earlier steps or awaits review. Reconcile it before retrying.`,
            entry: existing
          };
        }
        if (expectedRevision !== undefined && existing.revision !== expectedRevision) {
          return {
            status: "stale",
            reason: loc`This operation changed before your step ran (expected revision ${expectedRevision}, found ${existing.revision}).`,
            entry: existing
          };
        }
        if (!isValidOperationTransition(existing.state, OPERATION_STATES.CLAIMED)) {
          return {
            status: "invalid-transition",
            reason: loc`Cannot claim operation in state ${existing.state}.`,
            entry: existing
          };
        }
      } else if (expectedRevision !== undefined && expectedRevision !== 0) {
        return {
          status: "stale",
          reason: loc`Expected revision ${expectedRevision}, but the operation does not exist yet.`,
          entry: null
        };
      }

      // Reject new dependent operations while any parent or dependency is reserved for Undo, undoing, or already undone.
      const declaredDeps = [
        ...new Set(
          [parentId, ...(dependencies ?? []), existing?.parentId, ...(existing?.dependencies ?? [])]
            .filter(Boolean)
            .map(String)
        )
      ];
      for (const depId of declaredDeps) {
        const dep = data.entries[depId];
        if (
          this._coord.undoingOps.has(depId) ||
          (dep && (dep.state === OPERATION_STATES.UNDOING || dep.state === OPERATION_STATES.UNDONE))
        ) {
          return {
            status: "conflict",
            reason: loc`Cannot run a dependent operation while its prerequisite is being undone or already undone.`,
            entry: dep ?? null
          };
        }
      }

      const now = this._clock();
      const journalOrder = nextJournalOrder(data);
      const claimToken = makeId("claim");
      const mergedParentId = parentId ?? existing?.parentId ?? null;
      const mergedDependencies = [
        ...new Set([...(existing?.dependencies ?? []), ...(dependencies ?? [])].filter(Boolean).map(String))
      ];
      const expectedExistingRev = existing ? existing.revision : 0;
      const actorUuids = [
        ...new Set(
          (Array.isArray(actors) ? actors : [])
            .map(a => a?.uuid ?? a?.id)
            .filter(Boolean)
            .map(String)
        )
      ];
      const messageIds = [
        ...new Set(
          (Array.isArray(messages) ? messages : [])
            .map(m => m?.id ?? m?.uuid)
            .filter(Boolean)
            .map(String)
        )
      ];
      const initialMeta = meta && typeof meta === "object" ? clone(meta) : {};
      const claimed = existing
        ? {
            ...existing,
            ...initialMeta,
            revision: existing.revision + 1,
            eventId: evtId,
            claimToken,
            claimOwner: this._instanceId,
            leaseExpiresAt: now + LEASE_TTL_MS,
            parentId: mergedParentId,
            dependencies: mergedDependencies,
            actorUuids: actorUuids.length ? actorUuids : (existing.actorUuids ?? []),
            messageIds: messageIds.length ? messageIds : (existing.messageIds ?? []),
            writer: actingWriter,
            state: OPERATION_STATES.CLAIMED,
            workStarted: false,
            journalOrder,
            updatedAt: now
          }
        : {
            operationId: opId,
            revision: 1,
            eventId: evtId,
            claimToken,
            claimOwner: this._instanceId,
            leaseExpiresAt: now + LEASE_TTL_MS,
            parentId: mergedParentId,
            kind: String(kind),
            writer: actingWriter,
            state: OPERATION_STATES.CLAIMED,
            dependencies: mergedDependencies,
            actorUuids,
            messageIds,
            rollEvidence: clone(rollEvidence),
            ...initialMeta,
            before: null,
            after: null,
            receipts: [],
            workStarted: false,
            workCompleted: false,
            result: null,
            reason: "",
            commitOrder: null,
            journalOrder,
            createdAt: now,
            updatedAt: now
          };
      data.entries[opId] = claimed;
      data.eventIndex[evtId] = opId;
      let written;
      try {
        written = await this._store.write(data, { touched: { [opId]: expectedExistingRev } });
      } catch (error) {
        if (error instanceof JournalConflictError) {
          return {
            status: "conflict",
            reason: loc`Another user is already running this operation.`,
            entry: error.entry ?? claimed
          };
        }
        throw error;
      }
      // Verify the persisted claim token after write so concurrent clients/tabs of the same
      // lead GC sharing one world setting cannot both claim and execute the same operation.
      const verified = (await this._store.read()).entries[opId] ?? written?.entries?.[opId];
      if (!verified || verified.claimToken !== claimToken || verified.revision !== claimed.revision) {
        return {
          status: "conflict",
          reason: loc`Another user is already running this operation.`,
          entry: verified ?? claimed
        };
      }
      this._coord.inFlightOps.add(opId);
      return { status: "claimed", entry: claimed, claimToken };
    });

    if (claim.status !== "claimed") return claim;

    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const assertLease = async () => {
      const cur = (await this._store.read()).entries[opId];
      if (!cur || cur.claimToken !== claim.claimToken || !ACTIVE_LEASE_STATES.has(cur.state)) {
        const refusal = new Refusal(loc`Operation ownership changed before this step could apply.`);
        controller?.abort?.(refusal);
        throw refusal;
      }
    };
    const runStep = async stepFn => {
      await assertLease();
      return stepFn();
    };

    const receipts = [...(claim.entry.receipts ?? [])];
    const recordReceipt = async receipt => {
      const item = {
        stepId: String(receipt?.stepId ?? makeId("step")),
        status: receipt?.status ?? "complete",
        summary: String(receipt?.summary ?? ""),
        data: clone(receipt?.data ?? null),
        at: this._clock()
      };
      await this._serialize(async () => {
        const data = await this._store.read();
        const cur = data.entries[opId];
        if (!cur || cur.claimToken !== claim.claimToken || !ACTIVE_LEASE_STATES.has(cur.state)) {
          throw new Refusal(loc`Operation ownership changed before this step could apply.`);
        }
        receipts.push(item);
        cur.receipts = clone(receipts);
        cur.journalOrder = nextJournalOrder(data);
        cur.leaseExpiresAt = this._clock() + LEASE_TTL_MS;
        cur.updatedAt = this._clock();
        data.entries[opId] = cur;
        await this._store.write(data, { touched: { [opId]: cur.revision } });
      });
      return item;
    };

    // Only inherit parent resource locks when the caller supplies a genuine active lockContext token.
    const parentCtx = lockContext ? (this._coord.activeContexts.get(lockContext) ?? null) : null;
    const findOwnerCtx = (resource, kindKey) => {
      for (let cursor = parentCtx; cursor; cursor = cursor.parent) {
        if (cursor[kindKey].has(resource)) return cursor;
      }
      return null;
    };
    const actorsList = [...new Set((Array.isArray(actors) ? actors : []).filter(Boolean))];
    const messagesList = [...new Set((Array.isArray(messages) ? messages : []).filter(Boolean))];
    const actorsToLock = [];
    const messagesToLock = [];
    const inheritedEntries = [];
    for (const a of actorsList) {
      const ownerCtx = findOwnerCtx(a, "actors");
      if (ownerCtx) inheritedEntries.push({ ownerCtx, resource: a });
      else actorsToLock.push(a);
    }
    for (const m of messagesList) {
      const ownerCtx = findOwnerCtx(m, "messages");
      if (ownerCtx) inheritedEntries.push({ ownerCtx, resource: m });
      else messagesToLock.push(m);
    }
    const childContextToken = Object.freeze({ operationId: opId, claimToken: claim.claimToken });

    let enteredApplying = false;
    const entryMeta = { ...(meta && typeof meta === "object" ? clone(meta) : {}) };
    const setMeta = patch => {
      if (patch && typeof patch === "object") Object.assign(entryMeta, clone(patch));
    };
    const runBody = async () => {
      const before = typeof captureBefore === "function" ? clone(await captureBefore()) : claim.entry.before;
      const hasBefore = before !== null && before !== undefined;
      if (hasBefore) this._rememberLocalPrivate(opId, { before: clone(before) });
      const applyingRes = await this.transition(opId, OPERATION_STATES.APPLYING, {
        expectedRevision: claim.entry.revision,
        expectedClaimToken: claim.claimToken,
        patch: { before, ...(hasBefore ? { hasBefore: true } : {}), workStarted: true },
        writer: actingWriter,
        requireLeadGC: false
      });
      if (applyingRes.status !== "ok") return applyingRes;
      enteredApplying = true;

      const stopHeartbeat = this._startLeaseHeartbeat(opId, claim.claimToken, controller);
      let workCompleted = false;
      try {
        const result = await work({
          operationId: opId,
          revision: applyingRes.entry.revision,
          eventId: evtId,
          recordReceipt,
          setMeta,
          receipts,
          signal: controller?.signal ?? null,
          assertActive: assertLease,
          assertLease,
          runStep,
          lockContext: childContextToken,
          executeChild: opts =>
            this.execute({ ...opts, parentId: opts?.parentId ?? opId, lockContext: childContextToken })
        });
        workCompleted = true;
        const safeResult = safeCloneResult(result, { operationId: opId, kind });
        const after = typeof captureAfter === "function" ? clone(await captureAfter(result)) : null;
        const hasAfter = after !== null && after !== undefined;
        this._rememberLocalPrivate(opId, {
          ...(hasAfter ? { after: clone(after) } : {}),
          result: safeResult
        });
        const completed = await this.transition(opId, OPERATION_STATES.COMPLETE, {
          expectedRevision: applyingRes.entry.revision,
          expectedClaimToken: claim.claimToken,
          patch: {
            ...entryMeta,
            after,
            ...(hasAfter ? { hasAfter: true } : {}),
            receipts: clone(receipts),
            workCompleted: true,
            result: safeResult,
            reason: ""
          },
          writer: actingWriter,
          recordCommitOrder: true,
          requireLeadGC: false
        });
        if (completed.status !== "ok") return completed;
        return { status: "complete", entry: completed.entry, result: safeResult };
      } catch (error) {
        // A Refusal after work already succeeded or completed an earlier step leaves effects that require reconciliation.
        const hasCompletedEffect = workCompleted || hasCompletedReceipt({ receipts });
        const nextState =
          error instanceof Refusal && !hasCompletedEffect ? OPERATION_STATES.DECLINED : OPERATION_STATES.INTERRUPTED;
        const failed = await this.transition(opId, nextState, {
          expectedRevision: applyingRes.entry.revision,
          expectedClaimToken: claim.claimToken,
          patch: {
            ...entryMeta,
            receipts: clone(receipts),
            workCompleted,
            reason: String(error?.message ?? error)
          },
          writer: actingWriter,
          requireLeadGC: false
        });
        return {
          status: failed.status === "ok" ? nextState : failed.status,
          reason: String(error?.message ?? error),
          entry: failed.entry ?? applyingRes.entry,
          error
        };
      } finally {
        stopHeartbeat();
      }
    };

    try {
      if (actorsList.length || messagesList.length) {
        this._coord.knownResources.set(opId, { actors: actorsList, messages: messagesList });
      }
      const childCtx = {
        opId,
        parent: parentCtx,
        depth: parentCtx ? parentCtx.depth + 1 : 0,
        actors: new Set(actorsToLock),
        messages: new Set(messagesToLock),
        branchLock: { holders: [], waiters: [] }
      };
      const runWithContext = async () => {
        this._coord.activeContexts.set(childContextToken, childCtx);
        try {
          return await runBody();
        } finally {
          this._coord.activeContexts.delete(childContextToken);
        }
      };
      // Acquire the tree's rootContext reentrant lock OUTER and queueResources for new actors/messages INNER
      // for any nested executeChild touching actors/messages, preventing lock-order inversion between
      // inherited and newly acquired resources across competing branches.
      const runWithNewResources = () =>
        actorsToLock.length > 0 || messagesToLock.length > 0
          ? queueResources(actorsToLock, runWithContext, { messages: messagesToLock, throwBusy: true })
          : runWithContext();
      if (parentCtx && (inheritedEntries.length > 0 || actorsToLock.length > 0 || messagesToLock.length > 0)) {
        return await this._withInheritedLocks(childCtx, runWithNewResources);
      }
      return await runWithNewResources();
    } catch (error) {
      // Release the persisted CLAIMED entry if queueResources or captureBefore threw before entering APPLYING.
      if (!enteredApplying) {
        const nextState = error instanceof Refusal ? OPERATION_STATES.DECLINED : OPERATION_STATES.INTERRUPTED;
        const released = await this.transition(opId, nextState, {
          expectedRevision: claim.entry.revision,
          expectedClaimToken: claim.claimToken,
          reason: String(error?.message ?? error),
          writer: actingWriter,
          requireLeadGC: false
        });
        return {
          status: nextState,
          reason: String(error?.message ?? error),
          entry: released.entry ?? claim.entry,
          error
        };
      }
      throw error;
    } finally {
      this._coord.inFlightOps.delete(opId);
    }
  }

  /**
   * Reconcile interrupted/in-flight operations after a reconnect or reload.
   * Acquires resource locks for the affected actors/messages around verification and retry
   * so recovery never races concurrent live operations on the same participants.
   */
  async reconcileInterrupted({
    verify,
    retryStep = null,
    writer = null,
    actors = [],
    messages = [],
    resolveResources = null,
    operationIds = null,
    includeNeedsReview = false,
    allowVerifiedRetry = false,
    requireLeadGC = undefined
  } = {}) {
    if (typeof verify !== "function") throw new Refusal(loc`A verification callback is required for reconciliation.`);
    const authFail = this._checkLeadGC(requireLeadGC);
    if (authFail) return [authFail];
    const actingWriter = writer ?? this._world()?.user?.id ?? "unknown";
    const world = this._world();
    const filterIds =
      operationIds instanceof Set
        ? operationIds
        : Array.isArray(operationIds) && operationIds.length
          ? new Set(operationIds.map(String))
          : null;
    const resolveParticipants = entry => {
      const fromCallback = typeof resolveResources === "function" ? resolveResources(clone(entry)) : null;
      const known = this._coord.knownResources.get(entry.operationId);
      const fromWorldActors = (entry.actorUuids ?? [])
        .map(id => globalThis.fromUuidSync?.(id) ?? world?.actors?.get?.(id) ?? null)
        .filter(Boolean);
      const fromWorldMessages = (entry.messageIds ?? []).map(id => world?.messages?.get?.(id) ?? null).filter(Boolean);
      const recActors = [
        ...new Set(
          [
            ...(Array.isArray(fromCallback?.actors) ? fromCallback.actors : []),
            ...(Array.isArray(actors) ? actors : []),
            ...(known?.actors ?? []),
            ...fromWorldActors
          ].filter(Boolean)
        )
      ];
      const recMessages = [
        ...new Set(
          [
            ...(Array.isArray(fromCallback?.messages) ? fromCallback.messages : []),
            ...(Array.isArray(messages) ? messages : []),
            ...(known?.messages ?? []),
            ...fromWorldMessages
          ].filter(Boolean)
        )
      ];
      return { recActors, recMessages };
    };
    const data = await this._store.read();
    const candidateStates = [
      OPERATION_STATES.CLAIMED,
      OPERATION_STATES.APPLYING,
      OPERATION_STATES.INTERRUPTED,
      OPERATION_STATES.UNDOING,
      ...(includeNeedsReview ? [OPERATION_STATES.NEEDS_REVIEW] : [])
    ];
    const candidateIds = Object.values(data.entries)
      .filter(
        entry =>
          (!filterIds || filterIds.has(entry.operationId)) &&
          (candidateStates.includes(entry.state) ||
            (entry.state === OPERATION_STATES.DECLINED && hasPartialOrCompletedWork(entry)))
      )
      .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))
      .map(e => e.operationId);

    const outcomes = [];
    for (const opId of candidateIds) {
      const candidate = data.entries[opId];
      if (
        candidate &&
        ACTIVE_LEASE_STATES.has(candidate.state) &&
        candidate.claimOwner &&
        candidate.claimOwner !== this._instanceId &&
        (candidate.leaseExpiresAt ?? 0) > this._clock()
      ) {
        continue;
      }
      const reserved = await this._serialize(async () => {
        if (this._coord.inFlightOps.has(opId)) return null;
        const latestData = await this._store.read();
        const fresh = latestData.entries[opId];
        if (
          !fresh ||
          (!candidateStates.includes(fresh.state) &&
            !(fresh.state === OPERATION_STATES.DECLINED && hasPartialOrCompletedWork(fresh)))
        ) {
          return null;
        }
        const now = this._clock();
        const ownedByOtherClient = Boolean(fresh.claimOwner && fresh.claimOwner !== this._instanceId);
        // Never steal an active operation whose lease has not expired (even during a brief socket blip).
        if (ACTIVE_LEASE_STATES.has(fresh.state) && ownedByOtherClient && (fresh.leaseExpiresAt ?? 0) > now) {
          return null;
        }
        const writerOffline =
          Boolean(fresh.writer && actingWriter && fresh.writer !== actingWriter) &&
          world?.users?.get?.(fresh.writer)?.active === false;
        const sameWriter = Boolean(fresh.writer && actingWriter && fresh.writer === actingWriter);
        const expiredForeignActiveLease =
          Boolean(fresh.expiredForeignLease) ||
          (ACTIVE_LEASE_STATES.has(fresh.state) && ownedByOtherClient && (fresh.leaseExpiresAt ?? 0) <= now);
        const canVerifiedRetry = Boolean(
          allowVerifiedRetry &&
          ((includeNeedsReview && fresh.state === OPERATION_STATES.NEEDS_REVIEW) ||
            (!ownedByOtherClient && fresh.state === OPERATION_STATES.INTERRUPTED) ||
            (ownedByOtherClient && (fresh.leaseExpiresAt ?? 0) <= now && (writerOffline || sameWriter)))
        );
        // Acquire a persisted exclusive recovery claim via CAS before invoking verify() or retryStep().
        const recoveryToken = makeId("rec");
        const claimedForRecovery = {
          ...fresh,
          revision: fresh.revision + 1,
          claimToken: recoveryToken,
          claimOwner: this._instanceId,
          writer: actingWriter,
          expiredForeignLease: expiredForeignActiveLease,
          leaseExpiresAt: now + LEASE_TTL_MS,
          journalOrder: nextJournalOrder(latestData),
          updatedAt: now
        };
        latestData.entries[opId] = claimedForRecovery;
        try {
          await this._store.write(latestData, { touched: { [opId]: fresh.revision } });
        } catch (error) {
          if (error instanceof JournalConflictError) return null;
          throw error;
        }
        const verified = (await this._store.read()).entries[opId];
        if (!verified || verified.claimToken !== recoveryToken || verified.revision !== claimedForRecovery.revision) {
          return null;
        }
        this._coord.inFlightOps.add(opId);
        return { entry: claimedForRecovery, recoveryToken, expiredForeignActiveLease, canVerifiedRetry };
      });
      if (!reserved) continue;

      try {
        const { entry, recoveryToken, expiredForeignActiveLease, canVerifiedRetry } = reserved;
        const stepToApplying = async cur => {
          let current = cur;
          if (current.state === OPERATION_STATES.DECLINED || current.state === OPERATION_STATES.NEEDS_REVIEW) {
            const c = await this.transition(opId, OPERATION_STATES.CLAIMED, {
              expectedRevision: current.revision,
              expectedClaimToken: recoveryToken,
              writer: actingWriter,
              requireLeadGC: false
            });
            if (c.status !== "ok") return { failed: c };
            current = c.entry;
          }
          if (current.state === OPERATION_STATES.CLAIMED || current.state === OPERATION_STATES.INTERRUPTED) {
            const a = await this.transition(opId, OPERATION_STATES.APPLYING, {
              expectedRevision: current.revision,
              expectedClaimToken: recoveryToken,
              writer: actingWriter,
              requireLeadGC: false
            });
            if (a.status !== "ok") return { failed: a };
            current = a.entry;
          }
          return { current };
        };
        const finishRecovery = (cur, { isUndo, receipts = null, after = undefined, result = undefined } = {}) =>
          isUndo
            ? this.transition(opId, OPERATION_STATES.UNDONE, {
                expectedRevision: cur.revision,
                expectedClaimToken: recoveryToken,
                patch: {
                  ...(receipts ? { undoReceipts: clone(receipts) } : {}),
                  undoneAt: this._clock(),
                  undoneBy: actingWriter,
                  recoveryEvidence: {
                    before: clone(cur.before),
                    after: clone(cur.after),
                    receipts: clone(cur.receipts),
                    undoReceipts: clone(receipts ?? cur.undoReceipts ?? []),
                    rollEvidence: clone(cur.rollEvidence)
                  },
                  reason: ""
                },
                writer: actingWriter,
                requireLeadGC: false
              })
            : this.transition(opId, OPERATION_STATES.COMPLETE, {
                expectedRevision: cur.revision,
                expectedClaimToken: recoveryToken,
                patch: {
                  ...(receipts ? { receipts: clone(receipts) } : {}),
                  ...(after !== undefined ? { after: clone(after) } : {}),
                  ...(result !== undefined
                    ? { result: safeCloneResult(result, { operationId: opId, kind: cur.kind }) }
                    : {}),
                  reason: ""
                },
                writer: actingWriter,
                recordCommitOrder: cur.commitOrder == null,
                requireLeadGC: false
              });
        const runReconcileForEntry = async () => {
          const effectiveEntry = this._hydrateLocalPrivate(entry);
          if (
            this._store?.isSharedStore &&
            ((effectiveEntry.hasBefore && effectiveEntry.before === undefined) ||
              (effectiveEntry.hasAfter && effectiveEntry.after === undefined))
          ) {
            const res = await this.transition(opId, OPERATION_STATES.NEEDS_REVIEW, {
              expectedRevision: entry.revision,
              expectedClaimToken: recoveryToken,
              reason: loc`Saved state is unavailable in the shared journal; GC review is required.`,
              writer: actingWriter,
              requireLeadGC: false
            });
            outcomes.push({
              operationId: opId,
              status: res.status === "ok" ? "needsReview" : res.status,
              entry: res.entry
            });
            return;
          }
          const verdict = await verify(clone(effectiveEntry));
          if (!verdict || verdict.status === "needsReview") {
            const res = await this.transition(opId, OPERATION_STATES.NEEDS_REVIEW, {
              expectedRevision: entry.revision,
              expectedClaimToken: recoveryToken,
              reason: verdict?.reason || loc`Uncertain write after reconnect; GC review required.`,
              writer: actingWriter,
              requireLeadGC: false
            });
            outcomes.push({
              operationId: opId,
              status: res.status === "ok" ? "needsReview" : res.status,
              entry: res.entry
            });
            return;
          }
          if (verdict.status === "complete") {
            const isUndo = entry.state === OPERATION_STATES.UNDOING;
            let current = entry;
            if (!isUndo) {
              const stepped = await stepToApplying(current);
              if (stepped.failed) {
                outcomes.push({ operationId: opId, status: stepped.failed.status, entry: stepped.failed.entry });
                return;
              }
              current = stepped.current;
            }
            const done = await finishRecovery(current, { isUndo, after: verdict.after, result: verdict.result });
            outcomes.push({
              operationId: opId,
              status: done.status === "ok" ? (isUndo ? "reconciled-undone" : "reconciled-complete") : done.status,
              entry: done.entry
            });
            return;
          }
          if (verdict.status === "retry") {
            const isUndo = entry.state === OPERATION_STATES.UNDOING;
            const voided = Array.isArray(verdict.voidSteps)
              ? [...new Set(verdict.voidSteps.map(String).filter(Boolean))].map(stepId => ({
                  stepId,
                  status: "superseded",
                  summary: loc`Superseded by review`,
                  at: this._clock()
                }))
              : [];
            const priorStepReceipts = [...(isUndo ? (entry.undoReceipts ?? []) : (entry.receipts ?? [])), ...voided];
            const doneStepIds = completedStepIds(priorStepReceipts);
            const remaining = [...new Set((verdict.unfinishedSteps ?? []).map(String))].filter(
              stepId => !doneStepIds.has(stepId)
            );
            if (!remaining.length) {
              let current = entry;
              if (!isUndo) {
                const stepped = await stepToApplying(current);
                if (stepped.failed) {
                  outcomes.push({ operationId: opId, status: stepped.failed.status, entry: stepped.failed.entry });
                  return;
                }
                current = stepped.current;
              }
              const done = await finishRecovery(current, { isUndo, after: verdict.after, result: verdict.result });
              outcomes.push({
                operationId: opId,
                status: done.status === "ok" ? (isUndo ? "reconciled-undone" : "reconciled-complete") : done.status,
                entry: done.entry
              });
              return;
            }
            if (expiredForeignActiveLease && !canVerifiedRetry) {
              // Never automatically replay side effects for an active operation whose previous owner's
              // lease expired while its callback could still be suspended; require explicit GC review.
              const res = await this.transition(opId, OPERATION_STATES.NEEDS_REVIEW, {
                expectedRevision: entry.revision,
                expectedClaimToken: recoveryToken,
                reason: loc`Previous owner lease expired while this operation was active; GC review required before retrying.`,
                writer: actingWriter,
                requireLeadGC: false
              });
              outcomes.push({
                operationId: opId,
                status: res.status === "ok" ? "needsReview" : res.status,
                entry: res.entry
              });
              return;
            }
            if (typeof retryStep !== "function") {
              const res = await this.transition(opId, OPERATION_STATES.NEEDS_REVIEW, {
                expectedRevision: entry.revision,
                expectedClaimToken: recoveryToken,
                reason: loc`Unfinished steps require manual GC review.`,
                writer: actingWriter,
                requireLeadGC: false
              });
              outcomes.push({
                operationId: opId,
                status: res.status === "ok" ? "needsReview" : res.status,
                entry: res.entry
              });
              return;
            }
            let current = entry;
            if (!isUndo) {
              const stepped = await stepToApplying(current);
              if (stepped.failed) {
                outcomes.push({ operationId: opId, status: stepped.failed.status, entry: stepped.failed.entry });
                return;
              }
              current = stepped.current;
            }
            const receipts = [...priorStepReceipts];
            const recordReceipt = async receipt => {
              const item = {
                stepId: String(receipt?.stepId ?? makeId("step")),
                status: receipt?.status ?? "complete",
                summary: String(receipt?.summary ?? ""),
                data: clone(receipt?.data ?? null),
                at: this._clock()
              };
              await this._serialize(async () => {
                const latest = await this._store.read();
                const cur = latest.entries[opId];
                if (!cur || cur.claimToken !== recoveryToken) {
                  throw new Refusal(loc`Operation ownership changed before this step could apply.`);
                }
                receipts.push(item);
                if (isUndo) cur.undoReceipts = clone(receipts);
                else cur.receipts = clone(receipts);
                cur.leaseExpiresAt = this._clock() + LEASE_TTL_MS;
                cur.updatedAt = this._clock();
                latest.entries[opId] = cur;
                await this._store.write(latest, { touched: { [opId]: cur.revision } });
              });
              return item;
            };
            const retryController = typeof AbortController === "function" ? new AbortController() : null;
            const assertRetryLease = async () => {
              const cur = (await this._store.read()).entries[opId];
              if (!cur || cur.claimToken !== recoveryToken || !ACTIVE_LEASE_STATES.has(cur.state)) {
                const refusal = new Refusal(loc`Operation ownership changed before this step could apply.`);
                retryController?.abort?.(refusal);
                throw refusal;
              }
            };
            const runRetryStep = async stepFn => {
              await assertRetryLease();
              return stepFn();
            };
            const stopRetryHeartbeat = this._startLeaseHeartbeat(opId, recoveryToken, retryController);
            try {
              let lastResult = current.result;
              for (const stepId of remaining) {
                // Recheck accumulated completion receipts (latest status per step) before each retry.
                if (completedStepIds(receipts).has(stepId)) continue;
                lastResult = await retryStep(clone(current), stepId, {
                  recordReceipt,
                  assertLease: assertRetryLease,
                  runStep: runRetryStep,
                  signal: retryController?.signal ?? null
                });
                if (!completedStepIds(receipts).has(stepId)) {
                  await recordReceipt({ stepId, status: "complete", summary: loc`Retried ${stepId}` });
                }
              }
              const done = await finishRecovery(current, {
                isUndo,
                receipts,
                after: verdict.after,
                result: lastResult ?? null
              });
              outcomes.push({
                operationId: opId,
                status: done.status === "ok" ? (isUndo ? "retried-undone" : "retried-complete") : done.status,
                retriedSteps: remaining,
                entry: done.entry
              });
            } catch (error) {
              const targetState =
                !isUndo && error instanceof Refusal && error.retryable === true
                  ? OPERATION_STATES.INTERRUPTED
                  : OPERATION_STATES.NEEDS_REVIEW;
              const failed = await this.transition(opId, targetState, {
                expectedRevision: current.revision,
                expectedClaimToken: recoveryToken,
                patch: isUndo ? { undoReceipts: clone(receipts) } : { receipts: clone(receipts) },
                reason: String(error?.message ?? error),
                writer: actingWriter,
                requireLeadGC: false
              });
              outcomes.push({
                operationId: opId,
                status: failed.status === "ok" ? targetState : failed.status,
                reason: String(error?.message ?? error),
                error,
                entry: failed.entry
              });
            } finally {
              stopRetryHeartbeat();
            }
            return;
          }
          // Any unrecognized verification verdict falls back safely to NEEDS_REVIEW.
          const fallback = await this.transition(opId, OPERATION_STATES.NEEDS_REVIEW, {
            expectedRevision: entry.revision,
            expectedClaimToken: recoveryToken,
            reason: String(verdict?.reason ?? loc`Reconnect verification returned an unrecognized status.`),
            writer: actingWriter,
            requireLeadGC: false
          });
          outcomes.push({
            operationId: opId,
            status: fallback.status === "ok" ? "needsReview" : fallback.status,
            entry: fallback.entry
          });
        };
        const { recActors, recMessages } = resolveParticipants(entry);
        try {
          if (recActors.length > 0 || recMessages.length > 0) {
            await queueResources(recActors, runReconcileForEntry, { messages: recMessages, throwBusy: true });
          } else {
            await runReconcileForEntry();
          }
        } catch (error) {
          // Catch per-entry lock/verify failures so remaining candidates still reconcile and
          // release the transient recovery lease without erasing `expiredForeignLease`.
          await this._serialize(async () => {
            const latest = await this._store.read();
            const cur = latest.entries[opId];
            if (!cur || cur.claimToken !== recoveryToken) return;
            cur.leaseExpiresAt = 0;
            cur.updatedAt = this._clock();
            latest.entries[opId] = cur;
            await this._store.write(latest, { touched: { [opId]: cur.revision } }).catch(() => {});
          });
          outcomes.push({
            operationId: opId,
            status: "needsReview",
            reason: String(error?.message ?? error),
            entry
          });
        }
      } finally {
        this._coord.inFlightOps.delete(opId);
      }
    }
    return outcomes;
  }

  /**
   * Collect live dependent operations of `operationId` (transitive), ordered by reverse topological
   * traversal selecting the eligible leaf with the highest `commitOrder` at each step.
   * Preserves dependency constraints AND reverse commit order across independent branches, and
   * terminates safely even if malformed cyclic dependencies are present.
   */
  async undoOrderFor(operationId) {
    const data = await this._store.read();
    const rootId = String(operationId);
    const root = data.entries[rootId];
    if (!root) return [];
    const visited = new Set([rootId]);
    const queue = [rootId];
    while (queue.length) {
      const currentId = queue.shift();
      for (const candidate of Object.values(data.entries)) {
        if (visited.has(candidate.operationId)) continue;
        // Traverse even declined or undone intermediates so live descendants are never missed.
        const depends =
          candidate.parentId === currentId ||
          (Array.isArray(candidate.dependencies) && candidate.dependencies.includes(currentId));
        if (depends) {
          visited.add(candidate.operationId);
          queue.push(candidate.operationId);
        }
      }
    }

    const remaining = new Map([...visited].map(id => [id, data.entries[id]]).filter(([, e]) => Boolean(e)));
    const childCount = new Map([...remaining.keys()].map(id => [id, 0]));
    const parentsOf = new Map();
    for (const [id, entry] of remaining.entries()) {
      const parents = [
        ...new Set([entry.parentId, ...(entry.dependencies ?? [])].filter(p => p && p !== id && remaining.has(p)))
      ];
      parentsOf.set(id, parents);
      for (const p of parents) childCount.set(p, (childCount.get(p) ?? 0) + 1);
    }

    const compareDesc = (a, b) =>
      (b.commitOrder ?? 0) - (a.commitOrder ?? 0) ||
      (b.journalOrder ?? 0) - (a.journalOrder ?? 0) ||
      (b.updatedAt ?? 0) - (a.updatedAt ?? 0) ||
      (a.operationId < b.operationId ? -1 : a.operationId > b.operationId ? 1 : 0);

    const ordered = [];
    while (remaining.size) {
      let candidates = [...remaining.values()].filter(e => (childCount.get(e.operationId) ?? 0) === 0);
      if (!candidates.length) {
        // Malformed cyclic dependency fallback: break cycle deterministically by highest commitOrder.
        candidates = [...remaining.values()];
      }
      candidates.sort(compareDesc);
      const next = candidates[0];
      if (
        next.operationId === rootId ||
        (next.state !== OPERATION_STATES.UNDONE &&
          (next.state !== OPERATION_STATES.DECLINED || hasPartialOrCompletedWork(next)))
      ) {
        ordered.push(next);
      }
      remaining.delete(next.operationId);
      for (const p of parentsOf.get(next.operationId) ?? []) {
        childCount.set(p, Math.max(0, (childCount.get(p) ?? 0) - 1));
      }
    }
    return ordered;
  }

  /**
   * Dependency-ordered Undo with live-Undo reservation against concurrent reconciliation,
   * per-step after-image conflict checks, and optional `queueResources` actor locking.
   */
  async undo(
    operationId,
    {
      readCurrentState = null,
      applyRestore,
      cascade = false,
      writer = null,
      force = false,
      actors = [],
      messages = [],
      requireLeadGC = undefined
    } = {}
  ) {
    if (typeof applyRestore !== "function") throw new Refusal(loc`A restore handler is required for Undo.`);
    const authFail = this._checkLeadGC(requireLeadGC);
    if (authFail) return { ...authFail, undone: [] };
    const actingWriter = writer ?? this._world()?.user?.id ?? "unknown";

    const runUndo = async () => {
      // Atomically compute the undo chain and reserve every entry in it so no concurrent execute()
      // can attach a new dependent while any member of the chain is being undone.
      const setup = await this._serialize(async () => {
        const order = await this.undoOrderFor(operationId);
        if (!order.length) {
          return { status: "missing", reason: loc`Operation not found.`, undone: [] };
        }
        const targetId = String(operationId);
        const dependents = order.filter(e => e.operationId !== targetId);
        if (dependents.length && !cascade) {
          return {
            status: "blocked-dependents",
            reason: loc`Undo later dependent operations first, or undo the full chain in reverse order.`,
            dependents: dependents.map(d => d.operationId),
            order: order.map(e => e.operationId),
            undone: []
          };
        }
        const activeOrder = order.filter(e => e.state !== OPERATION_STATES.UNDONE);
        for (const entry of activeOrder) {
          if (this._coord.inFlightOps.has(entry.operationId) || this._coord.undoingOps.has(entry.operationId)) {
            return {
              status: "conflict",
              operationId: entry.operationId,
              reason: loc`Another user is already running this operation.`,
              undone: []
            };
          }
          if (!isValidOperationTransition(entry.state, OPERATION_STATES.UNDOING)) {
            return {
              status: "invalid-transition",
              operationId: entry.operationId,
              entry,
              reason: loc`Cannot undo operation in state ${entry.state}.`,
              undone: []
            };
          }
        }
        for (const entry of activeOrder) {
          this._coord.inFlightOps.add(entry.operationId);
          this._coord.undoingOps.add(entry.operationId);
        }
        return { status: "reserved", activeOrder };
      });
      if (setup.status !== "reserved") return setup;

      const { activeOrder } = setup;
      const undone = [];
      try {
        for (const rawEntry of activeOrder) {
          const entry = this._hydrateLocalPrivate(rawEntry);
          if (
            this._store?.isSharedStore &&
            ((typeof readCurrentState === "function" &&
              !force &&
              entry.hasAfter &&
              (entry.after === null || entry.after === undefined)) ||
              (entry.hasBefore && (entry.before === null || entry.before === undefined)))
          ) {
            return {
              status: "needsReview",
              operationId: entry.operationId,
              reason: loc`Saved state is unavailable in the shared journal; GC review is required before Undo.`,
              undone
            };
          }
          if (typeof readCurrentState === "function" && !force && entry.after !== null && entry.after !== undefined) {
            const current = await readCurrentState(clone(entry));
            // Account for nested child writes already restored earlier in this same cascade,
            // restricting substitutions strictly to entries that share a declared resource (or
            // when neither entry declares resource IDs).
            const sharesResource = (a, b) => {
              const aIds = [...(a.actorUuids ?? []), ...(a.messageIds ?? [])];
              const bIds = [...(b.actorUuids ?? []), ...(b.messageIds ?? [])];
              if (!aIds.length && !bIds.length) return true;
              if (!aIds.length || !bIds.length) return false;
              const bSet = new Set(bIds);
              return aIds.some(id => bSet.has(id));
            };
            let expectedAfter = entry.after;
            if (!stableEqual(current, expectedAfter) && undone.length) {
              for (const restoredRaw of undone) {
                const restored = this._hydrateLocalPrivate(restoredRaw);
                if (
                  sharesResource(entry, restored) &&
                  restored.after !== null &&
                  restored.after !== undefined &&
                  restored.before !== null &&
                  restored.before !== undefined &&
                  stableEqual(expectedAfter, restored.after)
                ) {
                  expectedAfter = restored.before;
                  if (stableEqual(current, expectedAfter)) break;
                }
              }
            }
            if (!stableEqual(current, expectedAfter)) {
              await this.transition(entry.operationId, OPERATION_STATES.NEEDS_REVIEW, {
                expectedRevision: entry.revision,
                reason: loc`State changed after this operation finished; GC review is required before Undo.`,
                writer: actingWriter,
                requireLeadGC: false
              });
              return {
                status: "conflict",
                operationId: entry.operationId,
                expectedAfter: clone(entry.after),
                actualCurrent: clone(current),
                reason: loc`State changed after this operation finished; GC review is required before Undo.`,
                undone
              };
            }
          }
          const undoToken = makeId("undo");
          const toUndoing = await this.transition(entry.operationId, OPERATION_STATES.UNDOING, {
            expectedRevision: entry.revision,
            patch: { claimToken: undoToken },
            writer: actingWriter,
            requireLeadGC: false
          });
          if (toUndoing.status !== "ok") {
            return {
              status: toUndoing.status,
              operationId: entry.operationId,
              reason: toUndoing.reason,
              undone
            };
          }
          const stopUndoHeartbeat = this._startLeaseHeartbeat(entry.operationId, undoToken);
          try {
            const hydratedUndoing = this._hydrateLocalPrivate(toUndoing.entry);
            await applyRestore(clone(hydratedUndoing), clone(hydratedUndoing.before));
            const finished = await this.transition(entry.operationId, OPERATION_STATES.UNDONE, {
              expectedRevision: toUndoing.entry.revision,
              expectedClaimToken: undoToken,
              patch: {
                undoneAt: this._clock(),
                undoneBy: actingWriter,
                recoveryEvidence: {
                  before: clone(toUndoing.entry.before),
                  after: clone(toUndoing.entry.after),
                  receipts: clone(toUndoing.entry.receipts),
                  rollEvidence: clone(toUndoing.entry.rollEvidence)
                }
              },
              writer: actingWriter,
              requireLeadGC: false
            });
            if (finished.status !== "ok") {
              return {
                status: finished.status,
                operationId: entry.operationId,
                reason: finished.reason,
                undone
              };
            }
            undone.push(finished.entry);
          } catch (error) {
            await this.transition(entry.operationId, OPERATION_STATES.NEEDS_REVIEW, {
              expectedRevision: toUndoing.entry.revision,
              expectedClaimToken: undoToken,
              reason: String(error?.message ?? error),
              writer: actingWriter,
              requireLeadGC: false
            });
            return {
              status: "needsReview",
              operationId: entry.operationId,
              reason: String(error?.message ?? error),
              undone
            };
          } finally {
            stopUndoHeartbeat();
          }
        }
        return { status: "undone", undone };
      } catch (error) {
        if (!undone.length) throw error;
        return {
          status: "needsReview",
          operationId: activeOrder[undone.length].operationId,
          reason: String(error?.message ?? error),
          undone
        };
      } finally {
        for (const entry of activeOrder) {
          this._coord.inFlightOps.delete(entry.operationId);
          this._coord.undoingOps.delete(entry.operationId);
        }
      }
    };

    const hasActors = Array.isArray(actors) && actors.length > 0;
    const hasMessages = Array.isArray(messages) && messages.length > 0;
    const outcome =
      hasActors || hasMessages
        ? await queueResources(hasActors ? actors : [], runUndo, {
            messages: hasMessages ? messages : [],
            throwBusy: true
          })
        : await runUndo();
    if (outcome.status !== "undone" && outcome.undone?.length) {
      return { ...outcome, partial: true, undoneOperationIds: outcome.undone.map(entry => entry.operationId) };
    }
    return outcome;
  }
}

let defaultJournal = null;

/** Return the shared world OperationJournal instance (enforcing lead-GC authority on GM commits). */
export function getOperationJournal() {
  if (!defaultJournal) defaultJournal = new OperationJournal({ requireLeadGC: true });
  return defaultJournal;
}

/**
 * Idempotent one-time lead-GC migration for existing worlds:
 * strips private fields from finished entries, removes finished legacy resolve/defense entries,
 * re-keys unfinished legacy resolve/defense entries to random IDs marked `needsReview`, and fills
 * opaque `applicationId` on legacy Burst apply hits when the target receipt can be resolved.
 */
export async function migrateOperationJournal(world = globalThis.game) {
  if (!world?.user?.isGM || !isLeadGC(world)) return { migrated: false };
  ensureSettingRegistered(world);
  if (!world?.settings?.get || !world?.settings?.set) return { migrated: false };
  if (!world.settings.settings?.has?.(`spycraft2.${OPERATION_JOURNAL_SETTING}`)) return { migrated: false };
  // Read-only pre-check: skip acquiring the journal lock when nothing needs cleaning (e.g. a fresh empty world).
  const initialRaw = world.settings.get("spycraft2", OPERATION_JOURNAL_SETTING);
  if (!initialRaw || typeof initialRaw !== "object" || !initialRaw.entries || typeof initialRaw.entries !== "object") {
    return { migrated: false };
  }
  if (!migrateSharedJournalData(initialRaw, world).changed) return { migrated: false };
  const store = world === globalThis.game ? getOperationJournal()._store : createWorldJournalStore(world);
  const coord = coordinatorFor(store);
  const run = async () => {
    const raw = world.settings.get("spycraft2", OPERATION_JOURNAL_SETTING);
    if (!raw || typeof raw !== "object" || !raw.entries || typeof raw.entries !== "object") {
      return { migrated: false };
    }
    const { data, changed } = migrateSharedJournalData(raw, world);
    if (!changed) return { migrated: false };
    await world.settings.set("spycraft2", OPERATION_JOURNAL_SETTING, data);
    return { migrated: true, data };
  };
  const guarded = () => (typeof store.withLock === "function" ? store.withLock(run) : run());
  const pending = coord.tail.catch(() => {}).then(guarded);
  coord.tail = pending.catch(() => {});
  return pending;
}

/** Register the world-scoped Operation Journal setting and validated lead-GC write query during `init`. */
export function registerOperationJournal(world = globalThis.game, config = globalThis.CONFIG) {
  ensureSettingRegistered(world);
  if (config?.queries) {
    config.queries[OPERATION_JOURNAL_WRITE_QUERY] = async (payload, { user } = {}) => {
      const w = world ?? globalThis.game;
      if (!user?.isGM || user.active === false) {
        throw new Refusal(loc`Only an active GC can relay journal writes.`);
      }
      if (!isLeadGC(w)) {
        throw new Refusal(loc`Only the lead GC can commit this operation.`);
      }
      const store = w === globalThis.game ? getOperationJournal()._store : createWorldJournalStore(w);
      const coord = coordinatorFor(store);
      const run = async () => {
        try {
          const written = await store.write(payload?.next, { touched: payload?.touched ?? null });
          return { ok: true, data: written };
        } catch (error) {
          if (error instanceof JournalConflictError) {
            return {
              ok: false,
              conflict: true,
              operationId: error.operationId,
              entry: error.entry ? sanitizeSharedEntry(error.entry) : null
            };
          }
          throw error;
        }
      };
      const guarded = () => (typeof store.withLock === "function" ? store.withLock(run) : run());
      const pending = coord.tail.catch(() => {}).then(guarded);
      coord.tail = pending.catch(() => {});
      return pending;
    };
  }
}
