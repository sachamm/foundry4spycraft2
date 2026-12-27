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
 * - Cross-instance store-level serialization so two journal handles over the same store cannot race.
 * - Racing second GC receives the existing committed result (if complete) or a stale-state refusal.
 * - Reconnect reconciliation acquires an atomic claim before inspecting receipts, persists every retry receipt
 *   immediately, and retries only proven unfinished work (never repeating dice, ammo, expenditure, movement, or damage).
 * - Reverse dependency & commit-order Undo checks each entry's after-image immediately before restoring it
 *   (handling successive mutations of one resource), blocks conflicting partial Undo with review, and preserves
 *   recovery evidence after Finish.
 */

import { queueResources } from "./transactions.mjs";
import { primaryWriterFor } from "../writers.mjs";
import { Refusal } from "../error-notices.mjs";
import { loc } from "../i18n.mjs";

export const OPERATION_JOURNAL_SETTING = "operationJournal";
const MAX_JOURNAL_ENTRIES = 300;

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
  [OPERATION_STATES.UNDOING]: new Set([
    OPERATION_STATES.UNDONE,
    OPERATION_STATES.NEEDS_REVIEW,
    OPERATION_STATES.INTERRUPTED
  ]),
  [OPERATION_STATES.UNDONE]: new Set([])
});

/** Whether transitioning from `fromState` to `toState` is permitted by the journal state machine. */
export function isValidOperationTransition(fromState, toState) {
  if (!ALL_STATES.has(fromState) || !ALL_STATES.has(toState)) return false;
  return ALLOWED_STATE_TRANSITIONS[fromState]?.has(toState) === true;
}

/** Determine the single active lead GC for serialized execution. */
export function leadGC(world = globalThis.game) {
  const rawUsers = world?.users;
  const users = (typeof rawUsers?.[Symbol.iterator] === "function" ? [...rawUsers] : []).filter(
    u => u?.isGM && u.active !== false
  );
  if (!users.length) return world?.users?.activeGM ?? (world?.user?.isGM ? world.user : null);
  users.sort((a, b) => String(a.id ?? "").localeCompare(String(b.id ?? "")));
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

const stableEqual = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** Shared per-store synchronization so multiple OperationJournal handles over one store never race. */
const storeCoordinators = new WeakMap();
function coordinatorFor(store) {
  let coord = storeCoordinators.get(store);
  if (!coord) {
    coord = { tail: Promise.resolve(), inFlightOps: new Set() };
    storeCoordinators.set(store, coord);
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
      default: { version: 1, seq: 0, entries: {}, eventIndex: {} }
    });
  } catch {
    /* ignore if already registered or headless */
  }
}

/** Default Foundry world-setting storage adapter (falls back to memory when headless). */
export function createWorldJournalStore(world = globalThis.game) {
  let memory = { version: 1, seq: 0, entries: {}, eventIndex: {} };
  const hasSettings = () => {
    ensureSettingRegistered(world);
    return Boolean(
      world?.settings?.get &&
      world?.settings?.set &&
      world?.settings?.settings?.has?.(`spycraft2.${OPERATION_JOURNAL_SETTING}`)
    );
  };
  return {
    async read() {
      if (!hasSettings()) return clone(memory);
      // Foundry world settings are read-only for non-GM clients: overlay local client journal entries on top of the
      // replicated world setting so player-initiated operations persist their claimed -> applying -> complete transitions.
      let worldData = null;
      try {
        const raw = world.settings.get("spycraft2", OPERATION_JOURNAL_SETTING);
        if (raw && typeof raw === "object" && raw.entries && typeof raw.entries === "object") worldData = clone(raw);
      } catch {
        /* fall back to memory */
      }
      if (!worldData) return clone(memory);
      if (world?.user?.isGM) return worldData;
      return {
        version: 1,
        seq: Math.max(Number(worldData.seq) || 0, Number(memory.seq) || 0),
        entries: { ...worldData.entries, ...clone(memory.entries) },
        eventIndex: { ...worldData.eventIndex, ...clone(memory.eventIndex) }
      };
    },
    async write(next) {
      const trimmed = trimJournalData(next);
      memory = clone(trimmed);
      if (hasSettings() && world?.user?.isGM) {
        await world.settings.set("spycraft2", OPERATION_JOURNAL_SETTING, trimmed);
      }
      return clone(trimmed);
    }
  };
}

/** In-memory store adapter for deterministic tests and isolated workflows. */
export function createMemoryJournalStore(initial = null) {
  let data = initial
    ? clone(initial)
    : {
        version: 1,
        seq: 0,
        entries: {},
        eventIndex: {}
      };
  return {
    async read() {
      return clone(data);
    },
    async write(next) {
      data = clone(trimJournalData(next));
      return clone(data);
    },
    snapshot() {
      return clone(data);
    }
  };
}

/**
 * Trim only oldest terminal entries that are not referenced by any unfinished entry or active dependency chain.
 * Unfinished entries (`pending | claimed | applying | interrupted | needsReview | undoing`) and their ancestor
 * dependencies are NEVER evicted.
 */
function trimJournalData(data) {
  const entries = data?.entries ?? {};
  const keys = Object.keys(entries);
  if (keys.length <= MAX_JOURNAL_ENTRIES) {
    return {
      version: 1,
      seq: Number(data?.seq) || 0,
      entries,
      eventIndex: data?.eventIndex ?? {}
    };
  }
  // Protect all non-terminal entries and every transitive dependency/parent they reference.
  const pinned = new Set();
  const queue = [];
  for (const entry of Object.values(entries)) {
    if (!TERMINAL_STATES.has(entry?.state)) {
      pinned.add(entry.operationId);
      queue.push(entry.operationId);
    }
  }
  while (queue.length) {
    const id = queue.shift();
    const entry = entries[id];
    if (!entry) continue;
    for (const dep of [entry.parentId, ...(entry.dependencies ?? [])]) {
      if (dep && entries[dep] && !pinned.has(dep)) {
        pinned.add(dep);
        queue.push(dep);
      }
    }
  }
  const evictable = keys
    .filter(id => !pinned.has(id))
    .sort((a, b) => (entries[a]?.updatedAt ?? 0) - (entries[b]?.updatedAt ?? 0));
  const excess = Math.max(0, keys.length - MAX_JOURNAL_ENTRIES);
  const drop = new Set(evictable.slice(0, excess));
  const kept = {};
  for (const [id, entry] of Object.entries(entries)) if (!drop.has(id)) kept[id] = entry;
  const eventIndex = {};
  for (const [evId, opId] of Object.entries(data?.eventIndex ?? {})) if (!drop.has(opId)) eventIndex[evId] = opId;
  return {
    version: 1,
    seq: Number(data?.seq) || 0,
    entries: kept,
    eventIndex
  };
}

function makeId(prefix = "op") {
  const rand = globalThis.foundry?.utils?.randomID?.();
  if (rand) return `${prefix}-${rand}`;
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Authoritative Operation Journal with serialized lead-GC execution, event-ID deduplication,
 * reconnect reconciliation, and reverse-dependency Undo.
 */
export class OperationJournal {
  constructor({ store = null, clock = () => Date.now(), world = () => globalThis.game, requireLeadGC = false } = {}) {
    this._store = store ?? createWorldJournalStore();
    this._clock = clock;
    this._world = world;
    this._requireLeadGC = requireLeadGC;
    this._coord = coordinatorFor(this._store);
  }

  /** Serialize critical sections across all handles sharing the same store. */
  _serialize(task) {
    const run = this._coord.tail.catch(() => {}).then(task);
    this._coord.tail = run.catch(() => {});
    return run;
  }

  _checkLeadGC(override) {
    const enforce = override ?? this._requireLeadGC;
    const world = this._world();
    // Enforce single lead-GC authority whenever a GM client executes a guarded operation.
    if (enforce && world?.user?.isGM && !isLeadGC(world)) {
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
      if (!isValidOperationTransition(current.state, nextState)) {
        return {
          status: "invalid-transition",
          reason: loc`Cannot move operation from ${current.state} to ${nextState}.`,
          entry: current
        };
      }
      const now = this._clock();
      const commitOrder = recordCommitOrder ? (data.seq = (Number(data.seq) || 0) + 1) : current.commitOrder;
      const updated = {
        ...current,
        ...clone(patch),
        revision: current.revision + 1,
        state: nextState,
        writer: writer ?? current.writer,
        ...(reason !== undefined ? { reason } : {}),
        commitOrder,
        updatedAt: now
      };
      data.entries[id] = updated;
      if (updated.eventId) data.eventIndex[updated.eventId] = id;
      await this._store.write(data);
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
    writer = null,
    actors = [],
    messages = [],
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
          return { status: "deduplicated", entry: existingByEvent, result: existingByEvent.result };
        }
        const hasCompletedReceipts = (existingByEvent.receipts ?? []).some(r => r?.status === "complete");
        if (existingByEvent.state === OPERATION_STATES.INTERRUPTED && hasCompletedReceipts) {
          return {
            status: "needsReview",
            reason: loc`This interrupted operation already completed earlier steps. Reconcile it before retrying.`,
            entry: existingByEvent
          };
        }
        const retryable =
          (existingByEvent.state === OPERATION_STATES.DECLINED ||
            (existingByEvent.state === OPERATION_STATES.INTERRUPTED && !hasCompletedReceipts)) &&
          !this._coord.inFlightOps.has(existingByEvent.operationId) &&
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
          return { status: "deduplicated", entry: existing, result: existing.result };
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

      const now = this._clock();
      const claimed = existing
        ? {
            ...existing,
            revision: existing.revision + 1,
            eventId: evtId,
            writer: actingWriter,
            state: OPERATION_STATES.CLAIMED,
            updatedAt: now
          }
        : {
            operationId: opId,
            revision: 1,
            eventId: evtId,
            parentId: parentId ?? null,
            kind: String(kind),
            writer: actingWriter,
            state: OPERATION_STATES.CLAIMED,
            dependencies: [...new Set((dependencies ?? []).filter(Boolean).map(String))],
            rollEvidence: clone(rollEvidence),
            before: null,
            after: null,
            receipts: [],
            result: null,
            reason: "",
            commitOrder: null,
            createdAt: now,
            updatedAt: now
          };
      data.entries[opId] = claimed;
      data.eventIndex[evtId] = opId;
      await this._store.write(data);
      this._coord.inFlightOps.add(opId);
      return { status: "claimed", entry: claimed };
    });

    if (claim.status !== "claimed") return claim;

    const receipts = [...(claim.entry.receipts ?? [])];
    const recordReceipt = async receipt => {
      const item = {
        stepId: String(receipt?.stepId ?? makeId("step")),
        status: receipt?.status ?? "complete",
        summary: String(receipt?.summary ?? ""),
        data: clone(receipt?.data ?? null),
        at: this._clock()
      };
      receipts.push(item);
      await this._serialize(async () => {
        const data = await this._store.read();
        const cur = data.entries[opId];
        if (!cur) return;
        cur.receipts = clone(receipts);
        cur.updatedAt = this._clock();
        data.entries[opId] = cur;
        await this._store.write(data);
      });
      return item;
    };

    const runBody = async () => {
      const before = typeof captureBefore === "function" ? clone(await captureBefore()) : claim.entry.before;
      const applyingRes = await this.transition(opId, OPERATION_STATES.APPLYING, {
        expectedRevision: claim.entry.revision,
        patch: { before },
        writer: actingWriter,
        requireLeadGC: false
      });
      if (applyingRes.status !== "ok") return applyingRes;

      try {
        const result = await work({
          operationId: opId,
          revision: applyingRes.entry.revision,
          eventId: evtId,
          recordReceipt,
          receipts
        });
        const after = typeof captureAfter === "function" ? clone(await captureAfter(result)) : null;
        const completed = await this.transition(opId, OPERATION_STATES.COMPLETE, {
          expectedRevision: applyingRes.entry.revision,
          patch: {
            after,
            receipts: clone(receipts),
            result: clone(result ?? null),
            reason: ""
          },
          writer: actingWriter,
          recordCommitOrder: true,
          requireLeadGC: false
        });
        if (completed.status !== "ok") return completed;
        return { status: "complete", entry: completed.entry, result: completed.entry.result };
      } catch (error) {
        const nextState = error instanceof Refusal ? OPERATION_STATES.DECLINED : OPERATION_STATES.INTERRUPTED;
        const failed = await this.transition(opId, nextState, {
          expectedRevision: applyingRes.entry.revision,
          patch: {
            receipts: clone(receipts),
            reason: String(error?.message ?? error)
          },
          writer: actingWriter,
          requireLeadGC: false
        });
        return {
          status: nextState,
          reason: String(error?.message ?? error),
          entry: failed.entry ?? applyingRes.entry,
          error
        };
      }
    };

    try {
      if (Array.isArray(actors) && actors.length > 0) {
        return await queueResources(actors, runBody, { messages, throwBusy: true });
      }
      return await runBody();
    } finally {
      this._coord.inFlightOps.delete(opId);
    }
  }

  /**
   * Reconcile interrupted/in-flight operations after a reconnect or reload.
   *
   * Acquires an atomic per-operation claim before reconciling so concurrent reconcilers never
   * repeat work, persists each retried step receipt immediately, and never reports success if the
   * final state transition fails.
   */
  async reconcileInterrupted({ verify, retryStep = null, writer = null, requireLeadGC = undefined } = {}) {
    if (typeof verify !== "function") throw new Refusal(loc`A verification callback is required for reconciliation.`);
    const authFail = this._checkLeadGC(requireLeadGC);
    if (authFail) return [authFail];
    const actingWriter = writer ?? this._world()?.user?.id ?? "unknown";
    const data = await this._store.read();
    const candidateIds = Object.values(data.entries)
      .filter(entry =>
        [
          OPERATION_STATES.CLAIMED,
          OPERATION_STATES.APPLYING,
          OPERATION_STATES.INTERRUPTED,
          OPERATION_STATES.UNDOING
        ].includes(entry.state)
      )
      .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))
      .map(e => e.operationId);

    const outcomes = [];
    for (const opId of candidateIds) {
      // Atomically reserve this operationId before reading/verifying so concurrent reconcilers cannot race.
      const reserved = await this._serialize(async () => {
        if (this._coord.inFlightOps.has(opId)) return null;
        const fresh = (await this._store.read()).entries[opId];
        if (
          !fresh ||
          ![
            OPERATION_STATES.CLAIMED,
            OPERATION_STATES.APPLYING,
            OPERATION_STATES.INTERRUPTED,
            OPERATION_STATES.UNDOING
          ].includes(fresh.state)
        ) {
          return null;
        }
        this._coord.inFlightOps.add(opId);
        return fresh;
      });
      if (!reserved) continue;

      try {
        const entry = reserved;
        const verdict = await verify(clone(entry));
        if (!verdict || verdict.status === "needsReview") {
          const res = await this.transition(opId, OPERATION_STATES.NEEDS_REVIEW, {
            expectedRevision: entry.revision,
            reason: verdict?.reason || loc`Uncertain write after reconnect; GC review required.`,
            writer: actingWriter,
            requireLeadGC: false
          });
          outcomes.push({
            operationId: opId,
            status: res.status === "ok" ? "needsReview" : res.status,
            entry: res.entry
          });
          continue;
        }
        if (verdict.status === "complete") {
          let current = entry;
          if (current.state === OPERATION_STATES.UNDOING) {
            const undone = await this.transition(opId, OPERATION_STATES.UNDONE, {
              expectedRevision: current.revision,
              patch: {
                undoneAt: this._clock(),
                undoneBy: actingWriter,
                recoveryEvidence: {
                  before: clone(current.before),
                  after: clone(current.after),
                  receipts: clone(current.receipts),
                  rollEvidence: clone(current.rollEvidence)
                },
                reason: ""
              },
              writer: actingWriter,
              requireLeadGC: false
            });
            outcomes.push({
              operationId: opId,
              status: undone.status === "ok" ? "reconciled-undone" : undone.status,
              entry: undone.entry
            });
            continue;
          }
          if (current.state === OPERATION_STATES.CLAIMED) {
            const step = await this.transition(opId, OPERATION_STATES.APPLYING, {
              expectedRevision: current.revision,
              writer: actingWriter,
              requireLeadGC: false
            });
            if (step.status !== "ok") {
              outcomes.push({ operationId: opId, status: step.status, entry: step.entry });
              continue;
            }
            current = step.entry;
          }
          const done = await this.transition(opId, OPERATION_STATES.COMPLETE, {
            expectedRevision: current.revision,
            patch: {
              ...(verdict.after !== undefined ? { after: clone(verdict.after) } : {}),
              ...(verdict.result !== undefined ? { result: clone(verdict.result) } : {}),
              reason: ""
            },
            writer: actingWriter,
            recordCommitOrder: current.commitOrder == null,
            requireLeadGC: false
          });
          outcomes.push({
            operationId: opId,
            status: done.status === "ok" ? "reconciled-complete" : done.status,
            entry: done.entry
          });
          continue;
        }
        if (verdict.status === "retry") {
          const isUndo = entry.state === OPERATION_STATES.UNDOING;
          const doneStepIds = new Set(
            (entry.receipts ?? []).filter(r => r.status === "complete").map(r => String(r.stepId))
          );
          const remaining = (verdict.unfinishedSteps ?? []).filter(stepId => !doneStepIds.has(String(stepId)));
          if (!remaining.length) {
            const done = isUndo
              ? await this.transition(opId, OPERATION_STATES.UNDONE, {
                  expectedRevision: entry.revision,
                  patch: {
                    undoneAt: this._clock(),
                    undoneBy: actingWriter,
                    recoveryEvidence: {
                      before: clone(entry.before),
                      after: clone(entry.after),
                      receipts: clone(entry.receipts),
                      rollEvidence: clone(entry.rollEvidence)
                    },
                    reason: ""
                  },
                  writer: actingWriter,
                  requireLeadGC: false
                })
              : await this.transition(opId, OPERATION_STATES.COMPLETE, {
                  expectedRevision: entry.revision,
                  patch: {
                    ...(verdict.after !== undefined ? { after: clone(verdict.after) } : {}),
                    ...(verdict.result !== undefined ? { result: clone(verdict.result) } : {}),
                    reason: ""
                  },
                  writer: actingWriter,
                  recordCommitOrder: entry.commitOrder == null,
                  requireLeadGC: false
                });
            outcomes.push({
              operationId: opId,
              status: done.status === "ok" ? (isUndo ? "reconciled-undone" : "reconciled-complete") : done.status,
              entry: done.entry
            });
            continue;
          }
          if (typeof retryStep !== "function") {
            const res = await this.transition(opId, OPERATION_STATES.NEEDS_REVIEW, {
              expectedRevision: entry.revision,
              reason: loc`Unfinished steps require manual GC review.`,
              writer: actingWriter,
              requireLeadGC: false
            });
            outcomes.push({
              operationId: opId,
              status: res.status === "ok" ? "needsReview" : res.status,
              entry: res.entry
            });
            continue;
          }
          let current = entry;
          if (!isUndo && current.state !== OPERATION_STATES.APPLYING) {
            const toApplying = await this.transition(opId, OPERATION_STATES.APPLYING, {
              expectedRevision: current.revision,
              writer: actingWriter,
              requireLeadGC: false
            });
            if (toApplying.status !== "ok") {
              outcomes.push({ operationId: opId, status: toApplying.status, entry: toApplying.entry });
              continue;
            }
            current = toApplying.entry;
          }
          const receipts = [...(current.receipts ?? [])];
          const recordReceipt = async receipt => {
            const item = {
              stepId: String(receipt?.stepId ?? makeId("step")),
              status: receipt?.status ?? "complete",
              summary: String(receipt?.summary ?? ""),
              data: clone(receipt?.data ?? null),
              at: this._clock()
            };
            receipts.push(item);
            // Persist immediately so a crash mid-reconciliation never repeats this step.
            await this._serialize(async () => {
              const latest = await this._store.read();
              const cur = latest.entries[opId];
              if (!cur) return;
              cur.receipts = clone(receipts);
              cur.updatedAt = this._clock();
              latest.entries[opId] = cur;
              await this._store.write(latest);
            });
            return item;
          };
          try {
            let lastResult = current.result;
            for (const stepId of remaining) {
              lastResult = await retryStep(clone(current), stepId, { recordReceipt });
              if (!receipts.some(r => r.stepId === String(stepId) && r.status === "complete")) {
                await recordReceipt({ stepId, status: "complete", summary: loc`Retried ${stepId}` });
              }
            }
            const done = isUndo
              ? await this.transition(opId, OPERATION_STATES.UNDONE, {
                  expectedRevision: current.revision,
                  patch: {
                    receipts: clone(receipts),
                    undoneAt: this._clock(),
                    undoneBy: actingWriter,
                    recoveryEvidence: {
                      before: clone(current.before),
                      after: clone(current.after),
                      receipts: clone(receipts),
                      rollEvidence: clone(current.rollEvidence)
                    },
                    reason: ""
                  },
                  writer: actingWriter,
                  requireLeadGC: false
                })
              : await this.transition(opId, OPERATION_STATES.COMPLETE, {
                  expectedRevision: current.revision,
                  patch: {
                    receipts: clone(receipts),
                    result: clone(lastResult ?? null),
                    ...(verdict.after !== undefined ? { after: clone(verdict.after) } : {}),
                    reason: ""
                  },
                  writer: actingWriter,
                  recordCommitOrder: current.commitOrder == null,
                  requireLeadGC: false
                });
            outcomes.push({
              operationId: opId,
              status: done.status === "ok" ? (isUndo ? "retried-undone" : "retried-complete") : done.status,
              retriedSteps: remaining,
              entry: done.entry
            });
          } catch (error) {
            const review = await this.transition(opId, OPERATION_STATES.NEEDS_REVIEW, {
              expectedRevision: current.revision,
              patch: { receipts: clone(receipts) },
              reason: String(error?.message ?? error),
              writer: actingWriter,
              requireLeadGC: false
            });
            outcomes.push({
              operationId: opId,
              status: review.status === "ok" ? "needsReview" : review.status,
              reason: String(error?.message ?? error),
              entry: review.entry
            });
          }
        }
      } finally {
        this._coord.inFlightOps.delete(opId);
      }
    }
    return outcomes;
  }

  /**
   * Collect live dependent operations of `operationId` (transitive), ordered in reverse dependency & commit order
   * (dependents before parents, higher commitOrder first).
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
        if (candidate.state === OPERATION_STATES.UNDONE || candidate.state === OPERATION_STATES.DECLINED) continue;
        const depends =
          candidate.parentId === currentId ||
          (Array.isArray(candidate.dependencies) && candidate.dependencies.includes(currentId));
        if (depends) {
          visited.add(candidate.operationId);
          queue.push(candidate.operationId);
        }
      }
    }
    const items = [...visited].map(id => data.entries[id]).filter(Boolean);
    const inSet = new Set(items.map(i => i.operationId));
    const depth = new Map();
    const computeDepth = id => {
      if (depth.has(id)) return depth.get(id);
      const item = data.entries[id];
      const parents = [item?.parentId, ...(item?.dependencies ?? [])].filter(p => p && inSet.has(p));
      const d = parents.length ? 1 + Math.max(...parents.map(computeDepth)) : 0;
      depth.set(id, d);
      return d;
    };
    for (const item of items) computeDepth(item.operationId);
    return items.sort(
      (a, b) =>
        (depth.get(b.operationId) ?? 0) - (depth.get(a.operationId) ?? 0) ||
        (b.commitOrder ?? 0) - (a.commitOrder ?? 0) ||
        (b.updatedAt ?? 0) - (a.updatedAt ?? 0)
    );
  }

  /**
   * Dependency-ordered Undo with per-step after-image conflict checks (supporting successive mutations
   * of the same resource during cascade Undo) and optional `queueResources` actor locking.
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

      const undone = [];
      for (const entry of order) {
        if (entry.state === OPERATION_STATES.UNDONE) continue;
        // Check each entry's after-image immediately before restoring it, so cascading undo of
        // successive mutations on the same resource (e.g. HP 10->8->5) sees 5->8 then 8->10.
        if (typeof readCurrentState === "function" && !force && entry.after !== null && entry.after !== undefined) {
          const current = await readCurrentState(clone(entry));
          if (!stableEqual(current, entry.after)) {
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
        const toUndoing = await this.transition(entry.operationId, OPERATION_STATES.UNDOING, {
          expectedRevision: entry.revision,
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
        try {
          await applyRestore(clone(toUndoing.entry), clone(toUndoing.entry.before));
          const finished = await this.transition(entry.operationId, OPERATION_STATES.UNDONE, {
            expectedRevision: toUndoing.entry.revision,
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
          undone.push(finished.entry);
        } catch (error) {
          await this.transition(entry.operationId, OPERATION_STATES.NEEDS_REVIEW, {
            expectedRevision: toUndoing.entry.revision,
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
        }
      }
      return { status: "undone", undone };
    };

    if (Array.isArray(actors) && actors.length > 0) {
      return queueResources(actors, runUndo, { messages, throwBusy: true });
    }
    return runUndo();
  }
}

let defaultJournal = null;

/** Return the shared world OperationJournal instance (enforcing lead-GC authority on GM commits). */
export function getOperationJournal() {
  if (!defaultJournal) defaultJournal = new OperationJournal({ requireLeadGC: true });
  return defaultJournal;
}

/** Register the world-scoped Operation Journal setting during `init`. */
export function registerOperationJournal() {
  ensureSettingRegistered(globalThis.game);
}
