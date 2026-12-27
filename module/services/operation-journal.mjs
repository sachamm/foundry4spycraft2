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
 * - Racing second GC receives the existing committed result (if complete) or a stale-state refusal.
 * - Reconnect reconciliation inspects receipts before resuming and retries only proven unfinished work,
 *   never repeating dice, ammunition, expenditure, movement, or damage.
 * - Reverse dependency & commit-order Undo with after-image conflict checks, blocking conflicting
 *   partial Undo with review and preserving recovery evidence after Finish.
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
  const users = [...(world?.users ?? [])].filter(u => u?.isGM && u.active !== false);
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

/** Default Foundry world-setting storage adapter (falls back to memory when headless). */
export function createWorldJournalStore(world = globalThis.game) {
  let memory = { version: 1, seq: 0, entries: {}, eventIndex: {} };
  const hasSettings = () =>
    Boolean(
      world?.settings?.get &&
      world?.settings?.set &&
      world?.settings?.settings?.has?.(`spycraft2.${OPERATION_JOURNAL_SETTING}`)
    );
  return {
    async read() {
      if (!hasSettings()) return clone(memory);
      try {
        const raw = world.settings.get("spycraft2", OPERATION_JOURNAL_SETTING);
        if (raw && typeof raw === "object" && raw.entries && typeof raw.entries === "object") return clone(raw);
      } catch {
        /* fall back to memory */
      }
      return clone(memory);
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
  const ordered = keys.sort((a, b) => (entries[a]?.updatedAt ?? 0) - (entries[b]?.updatedAt ?? 0));
  const drop = new Set(ordered.slice(0, keys.length - MAX_JOURNAL_ENTRIES));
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
  constructor({ store = null, clock = () => Date.now(), world = () => globalThis.game } = {}) {
    this._store = store ?? createWorldJournalStore();
    this._clock = clock;
    this._world = world;
    this._serialTail = Promise.resolve();
    this._inFlightOps = new Set();
  }

  /** Serialize critical sections on this executor to prevent concurrent races. */
  _serialize(task) {
    const run = this._serialTail.catch(() => {}).then(task);
    this._serialTail = run.catch(() => {});
    return run;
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
    { expectedRevision, patch = {}, writer = null, reason = undefined, recordCommitOrder = false } = {}
  ) {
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
   *
   * - Deduplicates by `eventId` across clients (returning the committed result without re-running).
   * - Rejects stale `expectedRevision` or concurrent races from a second GC.
   * - Wraps actor mutations in `queueResources` when `actors` are supplied.
   * - Persists `before`, `after`, `receipts`, `rollEvidence`, and `commitOrder`.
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
    requireLeadGC = false,
    captureBefore = null,
    captureAfter = null,
    work
  } = {}) {
    if (typeof work !== "function") throw new Refusal(loc`An operation requires work to run.`);
    const world = this._world();
    const actingWriter = writer ?? world?.user?.id ?? "unknown";
    if (requireLeadGC && world?.user && !isLeadGC(world)) {
      return {
        status: "refused",
        reason: loc`Only the lead GC can commit this operation.`,
        entry: null
      };
    }

    const opId = String(operationId);
    const evtId = String(eventId);

    // Phase 1: atomic claim & deduplication check under serializer.
    const claim = await this._serialize(async () => {
      const data = await this._store.read();
      const existingByEvent = data.eventIndex?.[evtId] ? data.entries[data.eventIndex[evtId]] : null;
      if (existingByEvent) {
        if (existingByEvent.state === OPERATION_STATES.COMPLETE) {
          return { status: "deduplicated", entry: existingByEvent, result: existingByEvent.result };
        }
        return {
          status: "conflict",
          reason: loc`This event is already in progress or awaiting review.`,
          entry: existingByEvent
        };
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
          this._inFlightOps.has(opId) ||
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
      this._inFlightOps.add(opId);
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
        writer: actingWriter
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
          recordCommitOrder: true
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
          writer: actingWriter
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
      this._inFlightOps.delete(opId);
    }
  }

  /**
   * Reconcile interrupted/in-flight operations after a reconnect or reload.
   *
   * `reconcilers` may provide:
   * - `verify(entry)`: returns `{ status: "complete" | "retry" | "needsReview", unfinishedSteps?: string[], after?: any, result?: any, reason?: string }`
   * - `retryStep(entry, stepId, { recordReceipt })`: runs ONLY proven unfinished work (never repeating completed receipts)
   */
  async reconcileInterrupted({ verify, retryStep = null, writer = null } = {}) {
    if (typeof verify !== "function") throw new Refusal(loc`A verification callback is required for reconciliation.`);
    const actingWriter = writer ?? this._world()?.user?.id ?? "unknown";
    const data = await this._store.read();
    const candidates = Object.values(data.entries)
      .filter(entry =>
        [
          OPERATION_STATES.CLAIMED,
          OPERATION_STATES.APPLYING,
          OPERATION_STATES.INTERRUPTED,
          OPERATION_STATES.UNDOING
        ].includes(entry.state)
      )
      .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));

    const outcomes = [];
    for (const entry of candidates) {
      if (this._inFlightOps.has(entry.operationId)) continue;
      const verdict = await verify(clone(entry));
      if (!verdict || verdict.status === "needsReview") {
        const res = await this.transition(entry.operationId, OPERATION_STATES.NEEDS_REVIEW, {
          expectedRevision: entry.revision,
          reason: verdict?.reason || loc`Uncertain write after reconnect; GC review required.`,
          writer: actingWriter
        });
        outcomes.push({ operationId: entry.operationId, status: "needsReview", entry: res.entry });
        continue;
      }
      if (verdict.status === "complete") {
        // Ensure legal transition path: claimed -> applying -> complete if needed.
        let current = entry;
        if (current.state === OPERATION_STATES.CLAIMED) {
          const step = await this.transition(current.operationId, OPERATION_STATES.APPLYING, {
            expectedRevision: current.revision,
            writer: actingWriter
          });
          if (step.status !== "ok") {
            outcomes.push({ operationId: current.operationId, status: step.status, entry: step.entry });
            continue;
          }
          current = step.entry;
        }
        const done = await this.transition(current.operationId, OPERATION_STATES.COMPLETE, {
          expectedRevision: current.revision,
          patch: {
            ...(verdict.after !== undefined ? { after: clone(verdict.after) } : {}),
            ...(verdict.result !== undefined ? { result: clone(verdict.result) } : {}),
            reason: ""
          },
          writer: actingWriter,
          recordCommitOrder: current.commitOrder == null
        });
        outcomes.push({ operationId: current.operationId, status: "reconciled-complete", entry: done.entry });
        continue;
      }
      if (verdict.status === "retry") {
        const doneStepIds = new Set(
          (entry.receipts ?? []).filter(r => r.status === "complete").map(r => String(r.stepId))
        );
        const remaining = (verdict.unfinishedSteps ?? []).filter(stepId => !doneStepIds.has(String(stepId)));
        if (!remaining.length) {
          const done = await this.transition(entry.operationId, OPERATION_STATES.COMPLETE, {
            expectedRevision: entry.revision,
            patch: {
              ...(verdict.after !== undefined ? { after: clone(verdict.after) } : {}),
              ...(verdict.result !== undefined ? { result: clone(verdict.result) } : {}),
              reason: ""
            },
            writer: actingWriter,
            recordCommitOrder: entry.commitOrder == null
          });
          outcomes.push({ operationId: entry.operationId, status: "reconciled-complete", entry: done.entry });
          continue;
        }
        if (typeof retryStep !== "function") {
          const res = await this.transition(entry.operationId, OPERATION_STATES.NEEDS_REVIEW, {
            expectedRevision: entry.revision,
            reason: loc`Unfinished steps require manual GC review.`,
            writer: actingWriter
          });
          outcomes.push({ operationId: entry.operationId, status: "needsReview", entry: res.entry });
          continue;
        }
        let current = entry;
        if (current.state !== OPERATION_STATES.APPLYING) {
          const toApplying = await this.transition(current.operationId, OPERATION_STATES.APPLYING, {
            expectedRevision: current.revision,
            writer: actingWriter
          });
          if (toApplying.status !== "ok") {
            outcomes.push({ operationId: current.operationId, status: toApplying.status, entry: toApplying.entry });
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
          const done = await this.transition(current.operationId, OPERATION_STATES.COMPLETE, {
            expectedRevision: current.revision,
            patch: {
              receipts: clone(receipts),
              result: clone(lastResult ?? null),
              ...(verdict.after !== undefined ? { after: clone(verdict.after) } : {}),
              reason: ""
            },
            writer: actingWriter,
            recordCommitOrder: current.commitOrder == null
          });
          outcomes.push({
            operationId: current.operationId,
            status: "retried-complete",
            retriedSteps: remaining,
            entry: done.entry
          });
        } catch (error) {
          const review = await this.transition(current.operationId, OPERATION_STATES.NEEDS_REVIEW, {
            expectedRevision: current.revision,
            patch: { receipts: clone(receipts) },
            reason: String(error?.message ?? error),
            writer: actingWriter
          });
          outcomes.push({
            operationId: current.operationId,
            status: "needsReview",
            reason: String(error?.message ?? error),
            entry: review.entry
          });
        }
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
    // Topological sort: dependents before dependencies; break ties by commitOrder descending.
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
   * Dependency-ordered Undo with after-image conflict checks.
   *
   * - Blocks partial Undo when live dependents exist unless `cascade: true`.
   * - Checks `readCurrentState(entry)` against `entry.after` before restoring; on mismatch, marks `needsReview`
   *   and refuses conflicting partial Undo.
   * - Preserves `before`, `after`, `receipts`, `rollEvidence`, and `undoneAt` as recovery evidence after Finish.
   */
  async undo(
    operationId,
    { readCurrentState = null, applyRestore, cascade = false, writer = null, force = false } = {}
  ) {
    if (typeof applyRestore !== "function") throw new Refusal(loc`A restore handler is required for Undo.`);
    const actingWriter = writer ?? this._world()?.user?.id ?? "unknown";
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

    // Check every after-image before mutating anything so a conflict stops the chain cleanly.
    if (typeof readCurrentState === "function" && !force) {
      for (const entry of order) {
        if (entry.after === null || entry.after === undefined) continue;
        const current = await readCurrentState(clone(entry));
        if (!stableEqual(current, entry.after)) {
          await this.transition(entry.operationId, OPERATION_STATES.NEEDS_REVIEW, {
            expectedRevision: entry.revision,
            reason: loc`State changed after this operation finished; GC review is required before Undo.`,
            writer: actingWriter
          });
          return {
            status: "conflict",
            operationId: entry.operationId,
            expectedAfter: clone(entry.after),
            actualCurrent: clone(current),
            reason: loc`State changed after this operation finished; GC review is required before Undo.`,
            undone: []
          };
        }
      }
    }

    const undone = [];
    for (const entry of order) {
      if (entry.state === OPERATION_STATES.UNDONE) continue;
      const toUndoing = await this.transition(entry.operationId, OPERATION_STATES.UNDOING, {
        expectedRevision: entry.revision,
        writer: actingWriter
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
          writer: actingWriter
        });
        undone.push(finished.entry);
      } catch (error) {
        await this.transition(entry.operationId, OPERATION_STATES.NEEDS_REVIEW, {
          expectedRevision: toUndoing.entry.revision,
          reason: String(error?.message ?? error),
          writer: actingWriter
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
  }
}

let defaultJournal = null;

/** Return the shared world OperationJournal instance. */
export function getOperationJournal() {
  if (!defaultJournal) defaultJournal = new OperationJournal();
  return defaultJournal;
}

/** Register the world-scoped Operation Journal setting during `init`. */
export function registerOperationJournal() {
  globalThis.game?.settings?.register?.("spycraft2", OPERATION_JOURNAL_SETTING, {
    scope: "world",
    config: false,
    type: Object,
    default: { version: 1, seq: 0, entries: {}, eventIndex: {} }
  });
}
