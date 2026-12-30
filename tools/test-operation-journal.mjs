import test from "node:test";
import assert from "node:assert/strict";

import {
  OPERATION_STATES,
  OPERATION_JOURNAL_SETTING,
  OPERATION_JOURNAL_WRITE_QUERY,
  OperationJournal,
  createMemoryJournalStore,
  createWorldJournalStore,
  isValidOperationTransition,
  leadGC,
  isLeadGC,
  registerOperationJournal
} from "../module/services/operation-journal.mjs";
import { initializeGCDice, recoverGCBookkeeping } from "../module/services/gc-dice.mjs";
import {
  JOURNAL_RESOURCE_LOCK_ID,
  JOURNAL_LOCK_QUIET_MS,
  lockClock,
  noteLock
} from "../module/services/transactions.mjs";
import { Refusal } from "../module/error-notices.mjs";

function seedStore(entriesList) {
  const entries = {};
  const eventIndex = {};
  for (const raw of entriesList) {
    const entry = {
      revision: 2,
      parentId: null,
      kind: "resolve",
      writer: "gm-1",
      dependencies: [],
      rollEvidence: null,
      before: null,
      after: null,
      receipts: [],
      result: null,
      reason: "",
      commitOrder: null,
      createdAt: 100,
      updatedAt: 100,
      ...raw
    };
    entries[entry.operationId] = entry;
    if (entry.eventId) eventIndex[entry.eventId] = entry.operationId;
  }
  return createMemoryJournalStore({
    version: 1,
    seq: entriesList.length,
    touchSeq: entriesList.length,
    entries,
    eventIndex
  });
}

function makeSharedPair({
  clock = () => 10_000,
  heartbeatA = undefined,
  heartbeatB = undefined,
  asyncSet = false
} = {}) {
  let shared = { version: 1, seq: 0, touchSeq: 0, entries: {}, eventIndex: {} };
  const make = () => ({
    user: { id: "gm-1", isGM: true, active: true },
    users: { activeGM: { id: "gm-1", isGM: true, active: true } },
    settings: {
      settings: new Map([["spycraft2.operationJournal", {}]]),
      get: () => structuredClone(shared),
      set: async (_ns, _key, value) => {
        if (asyncSet) await Promise.resolve();
        shared = structuredClone(value);
      }
    }
  });
  const wA = make();
  const wB = make();
  return {
    jA: new OperationJournal({
      store: createWorldJournalStore(wA),
      world: () => wA,
      clock,
      ...(heartbeatA !== undefined ? { heartbeatIntervalMs: heartbeatA } : {}),
      requireLeadGC: true
    }),
    jB: new OperationJournal({
      store: createWorldJournalStore(wB),
      world: () => wB,
      clock,
      ...(heartbeatB !== undefined ? { heartbeatIntervalMs: heartbeatB } : {}),
      requireLeadGC: true
    })
  };
}

test("Operation Journal enforces legal state transitions across all 9 states", () => {
  assert.equal(isValidOperationTransition(OPERATION_STATES.PENDING, OPERATION_STATES.CLAIMED), true);
  assert.equal(isValidOperationTransition(OPERATION_STATES.CLAIMED, OPERATION_STATES.APPLYING), true);
  assert.equal(isValidOperationTransition(OPERATION_STATES.APPLYING, OPERATION_STATES.COMPLETE), true);
  assert.equal(isValidOperationTransition(OPERATION_STATES.COMPLETE, OPERATION_STATES.UNDOING), true);
  assert.equal(isValidOperationTransition(OPERATION_STATES.UNDOING, OPERATION_STATES.UNDONE), true);
  assert.equal(isValidOperationTransition(OPERATION_STATES.APPLYING, OPERATION_STATES.INTERRUPTED), true);
  assert.equal(isValidOperationTransition(OPERATION_STATES.INTERRUPTED, OPERATION_STATES.NEEDS_REVIEW), true);

  // Illegal transitions are rejected.
  assert.equal(isValidOperationTransition(OPERATION_STATES.UNDONE, OPERATION_STATES.COMPLETE), false);
  assert.equal(isValidOperationTransition(OPERATION_STATES.PENDING, OPERATION_STATES.COMPLETE), false);
  assert.equal(isValidOperationTransition(OPERATION_STATES.COMPLETE, OPERATION_STATES.CLAIMED), false);
  assert.equal(isValidOperationTransition("unknown", OPERATION_STATES.CLAIMED), false);
});

test("lead-GC selection is deterministic by lowest active GM id", () => {
  const world = {
    user: { id: "gm-2", isGM: true, active: true },
    users: [
      { id: "player-1", isGM: false, active: true },
      { id: "gm-2", isGM: true, active: true },
      { id: "gm-1", isGM: true, active: true },
      { id: "gm-0", isGM: true, active: false }
    ]
  };
  assert.equal(leadGC(world)?.id, "gm-1");
  assert.equal(isLeadGC(world), false);
  world.user = { id: "gm-1", isGM: true, active: true };
  assert.equal(isLeadGC(world), true);
});

test("serialized executor deduplicates by eventId and rejects racing second GC", async () => {
  const store = createMemoryJournalStore();
  let ticks = 1000;
  const journal = new OperationJournal({ store, clock: () => ++ticks });
  let runs = 0;

  let releaseFirst;
  const firstHold = new Promise(resolve => {
    releaseFirst = resolve;
  });

  const firstPromise = journal.execute({
    operationId: "op-attack-1",
    eventId: "evt-1",
    kind: "resolve",
    writer: "gm-1",
    rollEvidence: "roll:18",
    captureBefore: () => ({ hp: 20 }),
    captureAfter: () => ({ hp: 14 }),
    work: async ({ recordReceipt }) => {
      runs += 1;
      await firstHold;
      await recordReceipt({ stepId: "apply-damage", summary: "Applied 6 damage" });
      return { hit: true, damage: 6 };
    }
  });

  // Racing second GC attempts the same operationId with a different eventId while first is in flight.
  const raceResult = await journal.execute({
    operationId: "op-attack-1",
    eventId: "evt-2",
    kind: "resolve",
    writer: "gm-2",
    work: async () => {
      runs += 1;
      return { hit: false };
    }
  });
  assert.equal(raceResult.status, "conflict");

  releaseFirst();
  const firstResult = await firstPromise;
  assert.equal(firstResult.status, "complete");
  assert.equal(runs, 1);
  assert.deepEqual(firstResult.result, { hit: true, damage: 6 });
  assert.equal(firstResult.entry.state, OPERATION_STATES.COMPLETE);
  assert.equal(firstResult.entry.receipts.length, 1);

  // Event-ID deduplication returns the committed result without re-running work.
  const dup = await journal.execute({
    operationId: "op-attack-1",
    eventId: "evt-1",
    kind: "resolve",
    writer: "gm-2",
    work: async () => {
      runs += 1;
      return { hit: false };
    }
  });
  assert.equal(dup.status, "deduplicated");
  assert.deepEqual(dup.result, { hit: true, damage: 6 });
  assert.equal(runs, 1);

  // Stale expectedRevision is refused on completed operation.
  const stale = await journal.execute({
    operationId: "op-attack-1",
    eventId: "evt-3",
    expectedRevision: 1,
    writer: "gm-2",
    work: async () => {
      runs += 1;
      return {};
    }
  });
  assert.equal(stale.status, "stale");
  assert.equal(runs, 1);
});

test("Refusal transitions operation to declined while unexpected errors mark interrupted", async () => {
  const store = createMemoryJournalStore();
  const journal = new OperationJournal({ store });

  const declined = await journal.execute({
    operationId: "op-refused",
    eventId: "evt-refused",
    work: async () => {
      throw new Refusal("Not enough action dice.");
    }
  });
  assert.equal(declined.status, OPERATION_STATES.DECLINED);
  assert.equal((await journal.get("op-refused")).state, OPERATION_STATES.DECLINED);

  const interrupted = await journal.execute({
    operationId: "op-crash",
    eventId: "evt-crash",
    work: async ({ recordReceipt }) => {
      await recordReceipt({ stepId: "roll-dice", status: "complete", summary: "Rolled 17" });
      throw new Error("Connection lost");
    }
  });
  assert.equal(interrupted.status, OPERATION_STATES.INTERRUPTED);
  const stored = await journal.get("op-crash");
  assert.equal(stored.state, OPERATION_STATES.INTERRUPTED);
  assert.equal(stored.receipts.length, 1);
  assert.equal(stored.receipts[0].stepId, "roll-dice");
});

test("reconnect reconciliation retries only proven unfinished steps and flags uncertain writes for review", async () => {
  const store = createMemoryJournalStore();
  const journal = new OperationJournal({ store });

  // Simulate an interrupted operation where dice and ammo succeeded, but damage application did not.
  await journal.execute({
    operationId: "op-partial",
    eventId: "evt-partial",
    work: async ({ recordReceipt }) => {
      await recordReceipt({ stepId: "roll", status: "complete", summary: "Rolled 19" });
      await recordReceipt({ stepId: "ammo", status: "complete", summary: "Spent 1 shot" });
      throw new Error("Socket dropped");
    }
  });

  // Simulate an interrupted operation with uncertain state.
  await journal.execute({
    operationId: "op-uncertain",
    eventId: "evt-uncertain",
    work: async () => {
      throw new Error("Unknown write state");
    }
  });

  const retried = [];
  const outcomes = await journal.reconcileInterrupted({
    verify: entry => {
      if (entry.operationId === "op-partial") {
        return {
          status: "retry",
          unfinishedSteps: ["roll", "ammo", "apply-damage"],
          after: { hp: 12 }
        };
      }
      return { status: "needsReview", reason: "Damage write uncertain after disconnect." };
    },
    retryStep: async (_entry, stepId) => {
      retried.push(stepId);
      return { applied: true };
    }
  });

  // Already-receipted steps ("roll", "ammo") MUST NOT be repeated.
  assert.deepEqual(retried, ["apply-damage"]);
  assert.equal(outcomes.find(o => o.operationId === "op-partial")?.status, "retried-complete");
  assert.equal((await journal.get("op-partial")).state, OPERATION_STATES.COMPLETE);

  assert.equal(outcomes.find(o => o.operationId === "op-uncertain")?.status, "needsReview");
  assert.equal((await journal.get("op-uncertain")).state, OPERATION_STATES.NEEDS_REVIEW);
});

test("dependency-ordered Undo blocks partial parent undo, blocks conflicting after-images, and preserves recovery evidence", async () => {
  const store = createMemoryJournalStore();
  let ticks = 100;
  const journal = new OperationJournal({ store, clock: () => ++ticks });
  const state = { attackResolved: false, hp: 20, flatFooted: true };

  // Parent op: resolve attack (clears flat-footed).
  await journal.execute({
    operationId: "op-resolve",
    eventId: "evt-resolve",
    rollEvidence: "atk:18",
    captureBefore: () => ({ attackResolved: state.attackResolved, flatFooted: state.flatFooted }),
    captureAfter: () => ({ attackResolved: state.attackResolved, flatFooted: state.flatFooted }),
    work: async ({ recordReceipt }) => {
      state.attackResolved = true;
      state.flatFooted = false;
      await recordReceipt({ stepId: "resolve", summary: "Hit target" });
      return { hit: true };
    }
  });

  // Dependent child op: apply damage.
  await journal.execute({
    operationId: "op-damage",
    eventId: "evt-damage",
    parentId: "op-resolve",
    dependencies: ["op-resolve"],
    rollEvidence: "dmg:7",
    captureBefore: () => ({ hp: state.hp }),
    captureAfter: () => ({ hp: state.hp }),
    work: async ({ recordReceipt }) => {
      state.hp -= 7;
      await recordReceipt({ stepId: "damage", summary: "Applied 7 damage" });
      return { hp: state.hp };
    }
  });

  // Partial undo of parent without cascade is blocked.
  const blocked = await journal.undo("op-resolve", {
    applyRestore: async () => {}
  });
  assert.equal(blocked.status, "blocked-dependents");
  assert.deepEqual(blocked.dependents, ["op-damage"]);

  // Conflicting later mutation on hp blocks Undo and marks needsReview.
  state.hp = 5;
  const conflict = await journal.undo("op-resolve", {
    cascade: true,
    readCurrentState: entry =>
      entry.operationId === "op-damage"
        ? { hp: state.hp }
        : { attackResolved: state.attackResolved, flatFooted: state.flatFooted },
    applyRestore: async () => {
      throw new Error("Should not restore on conflict");
    }
  });
  assert.equal(conflict.status, "conflict");
  assert.equal(conflict.operationId, "op-damage");
  assert.equal((await journal.get("op-damage")).state, OPERATION_STATES.NEEDS_REVIEW);

  // Restore hp to expected after-image, reset state to complete for clean cascade undo test.
  state.hp = 13;
  const rev = (await journal.get("op-damage")).revision;
  await journal.transition("op-damage", OPERATION_STATES.COMPLETE, { expectedRevision: rev });

  const restoreOrder = [];
  const undone = await journal.undo("op-resolve", {
    cascade: true,
    readCurrentState: entry =>
      entry.operationId === "op-damage"
        ? { hp: state.hp }
        : { attackResolved: state.attackResolved, flatFooted: state.flatFooted },
    applyRestore: async (entry, before) => {
      restoreOrder.push(entry.operationId);
      Object.assign(state, before);
    }
  });
  assert.equal(undone.status, "undone");
  // Reverse dependency & commit order: child undone BEFORE parent.
  assert.deepEqual(restoreOrder, ["op-damage", "op-resolve"]);
  assert.deepEqual(state, { attackResolved: false, hp: 20, flatFooted: true });

  // Recovery evidence is preserved after Finish/Undo.
  const undoneParent = await journal.get("op-resolve");
  assert.equal(undoneParent.state, OPERATION_STATES.UNDONE);
  assert.equal(undoneParent.recoveryEvidence.rollEvidence, "atk:18");
  assert.equal(undoneParent.recoveryEvidence.receipts.length, 1);
  assert.deepEqual(undoneParent.recoveryEvidence.before, { attackResolved: false, flatFooted: true });
});

test("concurrent reconnect reconcilers never repeat damage or expenditure across shared store handles", async () => {
  const store = createMemoryJournalStore();
  const journalA = new OperationJournal({ store });
  const journalB = new OperationJournal({ store });

  await journalA.execute({
    operationId: "op-race-reconcile",
    eventId: "evt-race-reconcile",
    work: async ({ recordReceipt }) => {
      await recordReceipt({ stepId: "roll", status: "complete", summary: "Rolled 18" });
      throw new Error("Connection dropped mid-damage");
    }
  });

  let damageCalls = 0;
  let releaseRetry;
  const hold = new Promise(resolve => {
    releaseRetry = resolve;
  });

  const pA = journalA.reconcileInterrupted({
    verify: () => ({ status: "retry", unfinishedSteps: ["roll", "apply-damage"], after: { hp: 10 } }),
    retryStep: async () => {
      damageCalls += 1;
      await hold;
      return { applied: true };
    }
  });
  const pB = journalB.reconcileInterrupted({
    verify: () => ({ status: "retry", unfinishedSteps: ["roll", "apply-damage"], after: { hp: 10 } }),
    retryStep: async () => {
      damageCalls += 1;
      return { applied: true };
    }
  });

  releaseRetry();
  const [resA, resB] = await Promise.all([pA, pB]);
  assert.equal(damageCalls, 1, "retryStep must execute exactly once across concurrent reconcilers");
  assert.equal(
    resA.filter(r => r.status === "retried-complete").length + resB.filter(r => r.status === "retried-complete").length,
    1
  );
});

test("cascade Undo restores successive mutations of the same resource in reverse order", async () => {
  const store = createMemoryJournalStore();
  let ticks = 200;
  const journal = new OperationJournal({ store, clock: () => ++ticks });
  let hp = 10;

  await journal.execute({
    operationId: "op-hit-1",
    eventId: "evt-hit-1",
    captureBefore: () => ({ hp }),
    captureAfter: () => ({ hp }),
    work: async () => {
      hp = 8;
      return { hp };
    }
  });
  await journal.execute({
    operationId: "op-hit-2",
    eventId: "evt-hit-2",
    parentId: "op-hit-1",
    dependencies: ["op-hit-1"],
    captureBefore: () => ({ hp }),
    captureAfter: () => ({ hp }),
    work: async () => {
      hp = 5;
      return { hp };
    }
  });

  const restored = await journal.undo("op-hit-1", {
    cascade: true,
    readCurrentState: () => ({ hp }),
    applyRestore: async (_entry, before) => {
      hp = before.hp;
    }
  });
  assert.equal(restored.status, "undone");
  assert.equal(hp, 10);
});

test("requireLeadGC blocks non-lead GC on execute, transition, reconcileInterrupted, and undo", async () => {
  const store = createMemoryJournalStore();
  const nonLeadWorld = () => ({
    user: { id: "gm-2", isGM: true, active: true },
    users: [
      { id: "gm-1", isGM: true, active: true },
      { id: "gm-2", isGM: true, active: true }
    ]
  });
  const journal = new OperationJournal({ store, world: nonLeadWorld, requireLeadGC: true });
  const exec = await journal.execute({ operationId: "op-1", eventId: "evt-1", work: async () => ({ ok: true }) });
  assert.equal(exec.status, "refused");
  const trans = await journal.transition("op-1", OPERATION_STATES.COMPLETE);
  assert.equal(trans.status, "refused");
  const rec = await journal.reconcileInterrupted({ verify: () => ({ status: "complete" }) });
  assert.equal(rec[0].status, "refused");
  const und = await journal.undo("op-1", { applyRestore: async () => {} });
  assert.equal(und.status, "refused");
});

test("non-GM client executes operations cleanly over read-only world setting and can retry declined eventId", async () => {
  const backing = { version: 1, seq: 0, entries: {}, eventIndex: {} };
  const playerWorld = {
    user: { id: "player-1", isGM: false, active: true },
    settings: {
      settings: new Map([["spycraft2.operationJournal", {}]]),
      get: () => structuredClone(backing),
      set: async () => {
        throw new Error("Non-GM cannot write world settings");
      }
    }
  };
  const store = createWorldJournalStore(playerWorld);
  const journal = new OperationJournal({ store, world: () => playerWorld });

  let calls = 0;
  const first = await journal.execute({
    operationId: "op-player-def",
    eventId: "evt-player-def",
    work: async () => {
      calls += 1;
      throw new Refusal("Temporary failure");
    }
  });
  assert.equal(first.status, OPERATION_STATES.DECLINED);
  assert.equal(calls, 1);

  // Retrying the same declined eventId succeeds instead of returning conflict.
  const retry = await journal.execute({
    operationId: "op-player-def",
    eventId: "evt-player-def",
    work: async () => {
      calls += 1;
      return { sent: true };
    }
  });
  assert.equal(retry.status, OPERATION_STATES.COMPLETE);
  assert.deepEqual(retry.result, { sent: true });
  assert.equal(calls, 2);
});

test("independent client stores sharing a world setting enforce lead-GC authority and cross-client deduplication", async () => {
  let sharedSetting = { version: 1, seq: 0, entries: {}, eventIndex: {} };
  const makeWorld = userId => ({
    user: { id: userId, isGM: true, active: true },
    users: [
      { id: "gm-1", isGM: true, active: true },
      { id: "gm-2", isGM: true, active: true }
    ],
    settings: {
      settings: new Map([["spycraft2.operationJournal", {}]]),
      get: () => structuredClone(sharedSetting),
      set: async (_ns, _key, value) => {
        sharedSetting = structuredClone(value);
      }
    }
  });
  const world1 = makeWorld("gm-1");
  const world2 = makeWorld("gm-2");
  const journal1 = new OperationJournal({
    store: createWorldJournalStore(world1),
    world: () => world1,
    requireLeadGC: true
  });
  const journal2 = new OperationJournal({
    store: createWorldJournalStore(world2),
    world: () => world2,
    requireLeadGC: true
  });

  // Non-lead GC (gm-2) is refused before executing work.
  let runs = 0;
  const refused = await journal2.execute({
    operationId: "op-shared",
    eventId: "evt-shared",
    work: async () => {
      runs += 1;
      return { hit: true };
    }
  });
  assert.equal(refused.status, "refused");
  assert.equal(runs, 0);

  // Lead GC (gm-1) commits to shared backing setting.
  const committed = await journal1.execute({
    operationId: "op-shared",
    eventId: "evt-shared",
    work: async () => {
      runs += 1;
      return { hit: true };
    }
  });
  assert.equal(committed.status, OPERATION_STATES.COMPLETE);
  assert.equal(runs, 1);

  // A second independent handle for gm-1 sees the completed event in the shared backing setting and deduplicates.
  const journal1Reload = new OperationJournal({
    store: createWorldJournalStore(world1),
    world: () => world1,
    requireLeadGC: true
  });
  const dedup = await journal1Reload.execute({
    operationId: "op-shared",
    eventId: "evt-shared",
    work: async () => {
      runs += 1;
      return { hit: false };
    }
  });
  assert.equal(dedup.status, "deduplicated");
  assert.deepEqual(dedup.result, { hit: true });
  assert.equal(runs, 1);
});

test("retrying an interrupted operation with completed receipts refuses direct replay and requires reconciliation", async () => {
  const store = createMemoryJournalStore();
  const journal = new OperationJournal({ store });
  let runs = 0;
  const failed = await journal.execute({
    operationId: "op-int-receipt",
    eventId: "evt-int-receipt",
    work: async ({ recordReceipt }) => {
      runs += 1;
      await recordReceipt({ stepId: "ammo", status: "complete", summary: "Spent 1 shot" });
      throw new Error("Socket dropped");
    }
  });
  assert.equal(failed.status, OPERATION_STATES.INTERRUPTED);

  // Direct replay of the same eventId must NOT re-run work!
  const replay = await journal.execute({
    operationId: "op-int-receipt",
    eventId: "evt-int-receipt",
    work: async () => {
      runs += 1;
      return { repeated: true };
    }
  });
  assert.equal(replay.status, OPERATION_STATES.NEEDS_REVIEW);
  assert.equal(runs, 1);
});

test("reconcileInterrupted finishes interrupted UNDOING operations cleanly to UNDONE with recoveryEvidence", async () => {
  const store = createMemoryJournalStore();
  const journal = new OperationJournal({ store });
  await journal.execute({
    operationId: "op-undo-int",
    eventId: "evt-undo-int",
    rollEvidence: "roll:16",
    captureBefore: () => ({ hp: 20 }),
    captureAfter: () => ({ hp: 15 }),
    work: async ({ recordReceipt }) => {
      await recordReceipt({ stepId: "dmg", status: "complete", summary: "5 dmg" });
      return { hp: 15 };
    }
  });
  const entry = await journal.get("op-undo-int");
  await journal.transition("op-undo-int", OPERATION_STATES.UNDOING, { expectedRevision: entry.revision });

  const outcomes = await journal.reconcileInterrupted({
    verify: () => ({ status: "complete" })
  });
  assert.equal(outcomes[0].status, "reconciled-undone");
  const undone = await journal.get("op-undo-int");
  assert.equal(undone.state, OPERATION_STATES.UNDONE);
  assert.equal(undone.recoveryEvidence.rollEvidence, "roll:16");
  assert.deepEqual(undone.recoveryEvidence.before, { hp: 20 });
});

test("replay with a new eventId or after Refusal with completed receipt is blocked as needsReview", async () => {
  const store = createMemoryJournalStore();
  const journal = new OperationJournal({ store });
  let runs = 0;

  await journal.execute({
    operationId: "op-new-evt",
    eventId: "evt-1",
    work: async ({ recordReceipt }) => {
      runs += 1;
      await recordReceipt({ stepId: "ammo", status: "complete", summary: "Spent 1 shot" });
      throw new Refusal("Refused after partial step");
    }
  });
  assert.equal(runs, 1);

  const replaySameEvt = await journal.execute({
    operationId: "op-new-evt",
    eventId: "evt-1",
    work: async () => {
      runs += 1;
      return {};
    }
  });
  assert.equal(replaySameEvt.status, OPERATION_STATES.NEEDS_REVIEW);

  const replayFreshEvt = await journal.execute({
    operationId: "op-new-evt",
    eventId: "evt-2",
    work: async () => {
      runs += 1;
      return {};
    }
  });
  assert.equal(replayFreshEvt.status, OPERATION_STATES.NEEDS_REVIEW);
  assert.equal(runs, 1);
});

test("live Undo reserves its operation against concurrent reconcileInterrupted", async () => {
  const store = createMemoryJournalStore();
  const journal = new OperationJournal({ store });
  await journal.execute({
    operationId: "op-live-undo",
    eventId: "evt-live-undo",
    captureBefore: () => ({ hp: 20 }),
    captureAfter: () => ({ hp: 15 }),
    work: async () => ({ hp: 15 })
  });

  let restoreCalls = 0;
  let releaseRestore;
  let markStarted;
  const restoreStarted = new Promise(resolve => {
    markStarted = resolve;
  });
  const hold = new Promise(resolve => {
    releaseRestore = resolve;
  });

  const undoPromise = journal.undo("op-live-undo", {
    applyRestore: async () => {
      restoreCalls += 1;
      markStarted();
      await hold;
    }
  });

  // Wait until applyRestore has actually been entered (state is UNDOING + reserved in inFlightOps).
  await restoreStarted;
  assert.equal((await journal.get("op-live-undo")).state, OPERATION_STATES.UNDOING);

  // Concurrent reconciler MUST skip the actively restoring operation.
  const recOutcomes = await journal.reconcileInterrupted({
    verify: () => ({ status: "retry", unfinishedSteps: ["restore"] }),
    retryStep: async () => {
      restoreCalls += 1;
    }
  });
  assert.equal(recOutcomes.length, 0);

  releaseRestore();
  const undoResult = await undoPromise;
  assert.equal(undoResult.status, "undone");
  assert.equal(restoreCalls, 1);
});

test("captureBefore failure releases the persisted CLAIMED entry so a later retry succeeds", async () => {
  const store = createMemoryJournalStore();
  const journal = new OperationJournal({ store });

  const failed = await journal.execute({
    operationId: "op-prework-fail",
    eventId: "evt-prework-fail",
    captureBefore: () => {
      throw new Refusal("Actor locked");
    },
    work: async () => ({ ok: true })
  });
  assert.equal(failed.status, OPERATION_STATES.DECLINED);
  assert.equal((await journal.get("op-prework-fail")).state, OPERATION_STATES.DECLINED);

  const retry = await journal.execute({
    operationId: "op-prework-fail",
    eventId: "evt-prework-fail",
    captureBefore: () => ({ hp: 20 }),
    work: async () => ({ ok: true })
  });
  assert.equal(retry.status, OPERATION_STATES.COMPLETE);
});

test("reverse topological Undo preserves reverse commit order across independent branches", async () => {
  const store = createMemoryJournalStore();
  let ticks = 10;
  const journal = new OperationJournal({ store, clock: () => ++ticks });
  let hp = 20;

  await journal.execute({
    operationId: "root",
    eventId: "e-root",
    captureBefore: () => ({ hp }),
    captureAfter: () => ({ hp }),
    work: async () => {
      hp = 18;
    }
  });
  await journal.execute({
    operationId: "child",
    eventId: "e-child",
    parentId: "root",
    captureBefore: () => ({ hp }),
    captureAfter: () => ({ hp }),
    work: async () => {
      hp = 15;
    }
  });
  await journal.execute({
    operationId: "grandchild",
    eventId: "e-grandchild",
    parentId: "child",
    captureBefore: () => ({ hp }),
    captureAfter: () => ({ hp }),
    work: async () => {
      hp = 12;
    }
  });
  await journal.execute({
    operationId: "sibling",
    eventId: "e-sibling",
    parentId: "root",
    captureBefore: () => ({ hp }),
    captureAfter: () => ({ hp }),
    work: async () => {
      hp = 9;
    }
  });

  const order = (await journal.undoOrderFor("root")).map(e => e.operationId);
  // sibling has higher commitOrder than grandchild and is an independent leaf -> must undo first!
  assert.deepEqual(order, ["sibling", "grandchild", "child", "root"]);

  const res = await journal.undo("root", {
    cascade: true,
    readCurrentState: () => ({ hp }),
    applyRestore: async (_entry, before) => {
      hp = before.hp;
    }
  });
  assert.equal(res.status, "undone");
  assert.equal(hp, 20);
});

test("non-GM overlay does not shadow subsequent GM updates to world entries", async () => {
  const worldState = {
    version: 1,
    seq: 1,
    entries: {
      "gm-op": {
        operationId: "gm-op",
        revision: 2,
        eventId: "e-gm",
        state: OPERATION_STATES.COMPLETE,
        updatedAt: 100
      }
    },
    eventIndex: { "e-gm": "gm-op" }
  };
  const playerWorld = {
    user: { id: "player-1", isGM: false, active: true },
    settings: {
      settings: new Map([["spycraft2.operationJournal", {}]]),
      get: () => structuredClone(worldState),
      set: async () => {}
    }
  };
  const journal = new OperationJournal({ store: createWorldJournalStore(playerWorld), world: () => playerWorld });

  // Player executes an unrelated local operation.
  await journal.execute({
    operationId: "player-op",
    eventId: "e-player",
    work: async () => ({ ok: true })
  });

  // GM later undoes gm-op in the replicated world setting.
  worldState.entries["gm-op"].revision = 3;
  worldState.entries["gm-op"].state = OPERATION_STATES.UNDONE;
  worldState.entries["gm-op"].updatedAt = 200;

  assert.equal((await journal.get("gm-op")).state, OPERATION_STATES.UNDONE);
});

test("two independent createWorldJournalStore adapters for the same world settings serialize concurrent executions", async () => {
  let shared = { version: 1, seq: 0, entries: {}, eventIndex: {} };
  const settings = {
    settings: new Map([["spycraft2.operationJournal", {}]]),
    get: () => structuredClone(shared),
    set: async (_ns, _key, value) => {
      shared = structuredClone(value);
    }
  };
  const world = {
    user: { id: "gm-1", isGM: true, active: true },
    users: { activeGM: { id: "gm-1", isGM: true, active: true } },
    settings
  };
  const j1 = new OperationJournal({ store: createWorldJournalStore(world), world: () => world, requireLeadGC: true });
  const j2 = new OperationJournal({ store: createWorldJournalStore(world), world: () => world, requireLeadGC: true });

  let runs = 0;
  let release;
  const hold = new Promise(resolve => {
    release = resolve;
  });
  const p1 = j1.execute({
    operationId: "op-same-world",
    eventId: "evt-same-world",
    work: async () => {
      runs += 1;
      await hold;
      return { ok: true };
    }
  });
  const p2 = j2.execute({
    operationId: "op-same-world",
    eventId: "evt-same-world",
    work: async () => {
      runs += 1;
      return { ok: false };
    }
  });
  release();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(runs, 1);
  assert.equal(r1.status, OPERATION_STATES.COMPLETE);
  assert.equal(r2.status, "conflict");
});

test("concurrent execute() of a dependent is rejected while its parent chain is reserved for Undo", async () => {
  const store = createMemoryJournalStore();
  const journal = new OperationJournal({ store });
  await journal.execute({ operationId: "p-root", eventId: "e-r", work: async () => ({ ok: true }) });
  await journal.execute({
    operationId: "p-child-1",
    eventId: "e-c1",
    parentId: "p-root",
    work: async () => ({ ok: true })
  });

  let markStarted;
  const started = new Promise(resolve => {
    markStarted = resolve;
  });
  let release;
  const hold = new Promise(resolve => {
    release = resolve;
  });

  const undoPromise = journal.undo("p-root", {
    cascade: true,
    applyRestore: async entry => {
      if (entry.operationId === "p-child-1") {
        markStarted();
        await hold;
      }
    }
  });

  await started;
  // p-root is still COMPLETE in storage, but reserved in undoingOps -> new child must be refused as conflict!
  const raceChild = await journal.execute({
    operationId: "p-child-2",
    eventId: "e-c2",
    parentId: "p-root",
    work: async () => ({ ok: true })
  });
  assert.equal(raceChild.status, "conflict");

  release();
  const undone = await undoPromise;
  assert.equal(undone.status, "undone");
});

test("reconcileInterrupted steps DECLINED entries with completed receipts through CLAIMED -> APPLYING -> COMPLETE", async () => {
  const store = seedStore([
    {
      operationId: "op-dec",
      eventId: "evt-dec",
      state: OPERATION_STATES.DECLINED,
      receipts: [{ stepId: "ammo", status: "complete", summary: "Spent 1 shot", at: 100 }],
      reason: "Refused mid-step"
    }
  ]);
  const journal = new OperationJournal({ store });
  const outcomes = await journal.reconcileInterrupted({
    verify: () => ({ status: "complete", result: { ok: true } })
  });
  assert.equal(outcomes[0].status, "reconciled-complete");
  assert.equal((await journal.get("op-dec")).state, OPERATION_STATES.COMPLETE);
});

test("requireLeadGC refuses direct non-GM commits so players must route through the authoritative GC", async () => {
  const store = createMemoryJournalStore();
  const playerWorld = () => ({
    user: { id: "player-1", isGM: false, active: true },
    users: [{ id: "gm-1", isGM: true, active: true }]
  });
  const journal = new OperationJournal({ store, world: playerWorld, requireLeadGC: true });
  let ran = false;
  const res = await journal.execute({
    operationId: "op-player-direct",
    eventId: "evt-player-direct",
    work: async () => {
      ran = true;
      return { ok: true };
    }
  });
  assert.equal(res.status, "refused");
  assert.equal(ran, false);
});

test("trimJournalData preserves unfinished operations and dependency ancestor chains past 300 entries", async () => {
  const entries = {};
  const eventIndex = {};
  // Old root -> middle -> recent leaf chain that must stay intact.
  entries["chain-root"] = {
    operationId: "chain-root",
    revision: 2,
    eventId: "e-root",
    parentId: null,
    dependencies: [],
    state: OPERATION_STATES.COMPLETE,
    updatedAt: 1
  };
  eventIndex["e-root"] = "chain-root";
  entries["chain-mid"] = {
    operationId: "chain-mid",
    revision: 2,
    eventId: "e-mid",
    parentId: "chain-root",
    dependencies: [],
    state: OPERATION_STATES.COMPLETE,
    updatedAt: 2
  };
  eventIndex["e-mid"] = "chain-mid";
  entries["chain-leaf"] = {
    operationId: "chain-leaf",
    revision: 2,
    eventId: "e-leaf",
    parentId: "chain-mid",
    dependencies: [],
    state: OPERATION_STATES.COMPLETE,
    updatedAt: 999999
  };
  eventIndex["e-leaf"] = "chain-leaf";
  entries["unfinished-old"] = {
    operationId: "unfinished-old",
    revision: 1,
    eventId: "e-unfin",
    parentId: null,
    dependencies: [],
    state: OPERATION_STATES.INTERRUPTED,
    updatedAt: 3
  };
  eventIndex["e-unfin"] = "unfinished-old";

  for (let i = 0; i < 310; i++) {
    const id = `old-term-${i}`;
    entries[id] = {
      operationId: id,
      revision: 2,
      eventId: `e-${id}`,
      parentId: null,
      dependencies: [],
      state: OPERATION_STATES.COMPLETE,
      updatedAt: 10 + i
    };
    eventIndex[`e-${id}`] = id;
  }

  const store = createMemoryJournalStore({ version: 1, seq: 315, entries, eventIndex });
  const journal = new OperationJournal({ store });
  await journal.execute({ operationId: "trigger-trim", eventId: "e-trim", work: async () => ({ ok: true }) });

  const after = await journal.readAll();
  assert.ok(after.entries["unfinished-old"], "unfinished entry preserved");
  assert.ok(after.entries["chain-leaf"], "recent leaf preserved");
  assert.ok(after.entries["chain-mid"], "intermediate dependency preserved");
  assert.ok(after.entries["chain-root"], "root dependency preserved");
  assert.equal(after.entries["old-term-0"], undefined, "oldest unreferenced terminal entry evicted");
  assert.equal(after.eventIndex["e-old-term-0"], undefined, "evicted eventIndex entry cleaned up");
});

test("work that succeeds before bookkeeping fails sets workCompleted and blocks replay", async () => {
  const store = createMemoryJournalStore();
  const journal = new OperationJournal({ store });
  let hp = 20;
  const first = await journal.execute({
    operationId: "op-bookkeep",
    eventId: "evt-bookkeep",
    captureAfter: () => {
      throw new Error("after-image serialization failed");
    },
    work: async () => {
      hp -= 6;
      return { dealt: 6 };
    }
  });
  assert.equal(first.status, OPERATION_STATES.INTERRUPTED);
  assert.equal(first.entry.workCompleted, true);
  assert.equal(hp, 14);

  const retry = await journal.execute({
    operationId: "op-bookkeep",
    eventId: "evt-bookkeep",
    work: async () => {
      hp -= 6;
      return { dealt: 6 };
    }
  });
  assert.equal(retry.status, "needsReview");
  assert.equal(hp, 14, "work must not replay after already succeeding");
});

test("journal trimming uses monotonic journalOrder so lead-GC clock skew never evicts new commits", async () => {
  const store = createMemoryJournalStore();
  let clockVal = 1_000_000;
  const lead1 = new OperationJournal({ store, clock: () => ++clockVal });
  for (let i = 0; i < 300; i++) {
    await lead1.execute({
      operationId: `lead1-${i}`,
      eventId: `evt-lead1-${i}`,
      work: async () => ({ ok: true })
    });
  }

  // Lead GC 2 takes over with a clock far behind Lead GC 1.
  let skewedClock = 100;
  const lead2 = new OperationJournal({ store, clock: () => ++skewedClock });
  let runs = 0;
  const first = await lead2.execute({
    operationId: "lead2-recent",
    eventId: "evt-lead2-recent",
    work: async () => {
      runs += 1;
      return { ok: true };
    }
  });
  assert.equal(first.status, OPERATION_STATES.COMPLETE);

  // Trigger another commit so trimming runs past 300 entries.
  await lead2.execute({
    operationId: "lead2-trigger",
    eventId: "evt-lead2-trigger",
    work: async () => ({ ok: true })
  });

  const retry = await lead2.execute({
    operationId: "lead2-recent",
    eventId: "evt-lead2-recent",
    work: async () => {
      runs += 1;
      return { ok: true };
    }
  });
  assert.equal(retry.status, "deduplicated");
  assert.equal(runs, 1, "recently committed operation must not be evicted by clock skew");
});

test("undoOrderFor traverses declined intermediates to discover and restore live descendants", async () => {
  const store = createMemoryJournalStore();
  const journal = new OperationJournal({ store });

  await journal.execute({ operationId: "r-root", eventId: "e-rr", work: async () => ({ ok: true }) });
  const mid = await journal.execute({
    operationId: "r-mid",
    eventId: "e-rm",
    parentId: "r-root",
    work: async () => {
      await journal.execute({
        operationId: "r-leaf",
        eventId: "e-rl",
        parentId: "r-mid",
        work: async () => ({ ok: true })
      });
      throw new Refusal("Middle operation declined after nested child committed.");
    }
  });
  assert.equal(mid.status, OPERATION_STATES.DECLINED);

  const order = await journal.undoOrderFor("r-root");
  assert.deepEqual(
    order.map(e => e.operationId),
    ["r-leaf", "r-root"]
  );

  // Non-cascade Undo of root must refuse while live leaf descendant exists.
  const blocked = await journal.undo("r-root", { cascade: false, applyRestore: async () => {} });
  assert.equal(blocked.status, "blocked-dependents");

  // Cascade Undo restores leaf then root (skipping declined middle).
  const restored = [];
  const cascaded = await journal.undo("r-root", {
    cascade: true,
    applyRestore: async entry => restored.push(entry.operationId)
  });
  assert.equal(cascaded.status, "undone");
  assert.deepEqual(restored, ["r-leaf", "r-root"]);
});

test("two separate client-local settings facades for the same lead GC do not both execute the same operation", async () => {
  const { jA, jB } = makeSharedPair({ asyncSet: true });

  let runs = 0;
  const [rA, rB] = await Promise.all([
    jA.execute({
      operationId: "op-two-tabs",
      eventId: "evt-two-tabs",
      work: async () => {
        runs += 1;
        return { from: "A" };
      }
    }),
    jB.execute({
      operationId: "op-two-tabs",
      eventId: "evt-two-tabs",
      work: async () => {
        runs += 1;
        return { from: "B" };
      }
    })
  ]);

  assert.equal(runs, 1, "only one client tab may execute the operation");
  const statuses = [rA.status, rB.status].sort();
  assert.deepEqual(statuses, [OPERATION_STATES.COMPLETE, "conflict"]);
});

test("trimJournalData keeps or evicts dependency-connected parent/child groups together", async () => {
  const store = createMemoryJournalStore();
  const journal = new OperationJournal({ store });

  // Parent runs a nested child so child completes before parent (older journalOrder).
  await journal.execute({
    operationId: "grp-parent",
    eventId: "evt-grp-parent",
    work: async () => {
      await journal.execute({
        operationId: "grp-child",
        eventId: "evt-grp-child",
        parentId: "grp-parent",
        work: async () => ({ child: true })
      });
      return { parent: true };
    }
  });

  // Run 299 unrelated operations (so total = 301 > MAX_JOURNAL_ENTRIES = 300).
  for (let i = 0; i < 299; i++) {
    await journal.execute({
      operationId: `unrel-${i}`,
      eventId: `evt-unrel-${i}`,
      work: async () => ({ ok: true })
    });
  }

  const after = await journal.readAll();
  const hasParent = Boolean(after.entries["grp-parent"]);
  const hasChild = Boolean(after.entries["grp-child"]);
  assert.equal(hasParent, hasChild, "parent and child must never be split by trimming");
  if (hasParent) {
    const order = await journal.undoOrderFor("grp-parent");
    assert.deepEqual(
      order.map(e => e.operationId),
      ["grp-child", "grp-parent"]
    );
  }
});

test("INTERRUPTED operation with workStarted=true and zero receipts blocks direct replay until reconciled", async () => {
  const store = createMemoryJournalStore();
  const journal = new OperationJournal({ store });
  let calls = 0;
  const first = await journal.execute({
    operationId: "op-uncertain-crash",
    eventId: "evt-uncertain-crash",
    work: async () => {
      calls += 1;
      throw new Error("socket dropped after side effect");
    }
  });
  assert.equal(first.status, OPERATION_STATES.INTERRUPTED);
  assert.equal(first.entry.workStarted, true);
  assert.equal(calls, 1);

  const retry = await journal.execute({
    operationId: "op-uncertain-crash",
    eventId: "evt-uncertain-crash",
    work: async () => {
      calls += 1;
      return { ok: true };
    }
  });
  assert.equal(retry.status, "needsReview");
  assert.equal(calls, 1, "started interrupted work must not blindly replay");
});

test("cascade undo pre-validates all members upfront and restores nothing if any member is non-undoable", async () => {
  const store = createMemoryJournalStore();
  const journal = new OperationJournal({ store });
  await journal.execute({ operationId: "u-root", eventId: "e-ur", work: async () => ({ ok: true }) });
  const mid = await journal.execute({
    operationId: "u-mid",
    eventId: "e-um",
    parentId: "u-root",
    work: async () => {
      await journal.execute({
        operationId: "u-leaf",
        eventId: "e-ul",
        parentId: "u-mid",
        work: async () => ({ ok: true })
      });
      throw new Error("network crash mid-operation");
    }
  });
  assert.equal(mid.status, OPERATION_STATES.INTERRUPTED);

  const restored = [];
  const res = await journal.undo("u-root", {
    cascade: true,
    applyRestore: async entry => restored.push(entry.operationId)
  });
  assert.equal(res.status, "invalid-transition");
  assert.deepEqual(res.undone, []);
  assert.deepEqual(restored, [], "no descendant may be restored when a cascade member is INTERRUPTED");
  assert.equal((await journal.get("u-leaf")).state, OPERATION_STATES.COMPLETE);
});

test("replay protection is preserved even when 300 unfinished entries are in the journal", async () => {
  const entries = {};
  const eventIndex = {};
  for (let i = 0; i < 300; i++) {
    const id = `unfin-${i}`;
    entries[id] = {
      operationId: id,
      revision: 1,
      eventId: `evt-${id}`,
      parentId: null,
      dependencies: [],
      state: OPERATION_STATES.INTERRUPTED,
      journalOrder: i + 1,
      updatedAt: 100 + i
    };
    eventIndex[`evt-${id}`] = id;
  }
  const store = createMemoryJournalStore({ version: 1, seq: 300, touchSeq: 300, entries, eventIndex });
  const journal = new OperationJournal({ store });

  let runs = 0;
  const first = await journal.execute({
    operationId: "op-after-300-unfin",
    eventId: "evt-after-300-unfin",
    work: async () => {
      runs += 1;
      return { ok: true };
    }
  });
  assert.equal(first.status, OPERATION_STATES.COMPLETE);

  const second = await journal.execute({
    operationId: "op-after-300-unfin",
    eventId: "evt-after-300-unfin",
    work: async () => {
      runs += 1;
      return { ok: true };
    }
  });
  assert.equal(second.status, "deduplicated");
  assert.equal(runs, 1, "completed operation must retain replay protection past 300 unfinished entries");
});

test("nested execute() reuses its parent's actor lock instead of deadlocking", async () => {
  const store = createMemoryJournalStore();
  const journal = new OperationJournal({ store });
  const sharedActor = { id: "actor-shared", uuid: "Actor.shared", name: "Agent" };

  let childRan = false;
  const parentRes = await journal.execute({
    operationId: "nest-parent",
    eventId: "evt-nest-parent",
    actors: [sharedActor],
    work: async ({ executeChild }) => {
      const childRes = await executeChild({
        operationId: "nest-child",
        eventId: "evt-nest-child",
        actors: [sharedActor],
        work: async () => {
          childRan = true;
          return { nested: true };
        }
      });
      assert.equal(childRes.status, OPERATION_STATES.COMPLETE);
      return { ok: true };
    }
  });

  assert.equal(parentRes.status, OPERATION_STATES.COMPLETE);
  assert.equal(childRan, true);
});

test("delayed tab B settings.set() cannot overwrite tab A under exclusive writer lock", async () => {
  let shared = { version: 1, seq: 0, touchSeq: 0, entries: {}, eventIndex: {} };
  let mutexTail = Promise.resolve();
  const journalLock = fn => {
    const run = mutexTail.catch(() => {}).then(fn);
    mutexTail = run.catch(() => {});
    return run;
  };

  let releaseDelayedSet;
  const delayedSetGate = new Promise(resolve => {
    releaseDelayedSet = resolve;
  });

  const makeFacade = ({ delayFirstSet = false } = {}) => {
    let sets = 0;
    return {
      user: { id: "gm-1", isGM: true, active: true },
      users: { activeGM: { id: "gm-1", isGM: true, active: true } },
      spycraft2: { journalLock },
      settings: {
        settings: new Map([["spycraft2.operationJournal", {}]]),
        get: () => structuredClone(shared),
        set: async (_ns, _key, value) => {
          sets += 1;
          if (delayFirstSet && sets === 1) await delayedSetGate;
          shared = structuredClone(value);
        }
      }
    };
  };

  const wA = makeFacade();
  const wB = makeFacade({ delayFirstSet: true });
  const jA = new OperationJournal({ store: createWorldJournalStore(wA), world: () => wA, requireLeadGC: true });
  const jB = new OperationJournal({ store: createWorldJournalStore(wB), world: () => wB, requireLeadGC: true });

  let runs = 0;
  const pB = jB.execute({
    operationId: "op-delayed-race",
    eventId: "evt-delayed-race",
    work: async () => {
      runs += 1;
      return { from: "B" };
    }
  });
  const pA = jA.execute({
    operationId: "op-delayed-race",
    eventId: "evt-delayed-race",
    work: async () => {
      runs += 1;
      return { from: "A" };
    }
  });

  // Release B's delayed set without any read delay; exclusive lock ensures strictly one winner.
  await Promise.resolve();
  releaseDelayedSet();
  const [resA, resB] = await Promise.all([pA, pB]);
  assert.equal(runs, 1);
  assert.deepEqual([resA.status, resB.status].sort(), [OPERATION_STATES.COMPLETE, "conflict"]);
});

test("concurrent reconcileInterrupted on another client skips active leased APPLYING operation", async () => {
  const { jA, jB } = makeSharedPair();

  let entered;
  const inWork = new Promise(resolve => {
    entered = resolve;
  });
  let release;
  const hold = new Promise(resolve => {
    release = resolve;
  });

  const pA = jA.execute({
    operationId: "op-live-lease",
    eventId: "evt-live-lease",
    work: async () => {
      entered();
      await hold;
      return { ok: true };
    }
  });
  await inWork;

  let retryCalls = 0;
  const outcomes = await jB.reconcileInterrupted({
    verify: () => ({ status: "retry", unfinishedSteps: ["damage"] }),
    retryStep: async () => {
      retryCalls += 1;
    }
  });
  assert.equal(outcomes.length, 0, "other client must not steal an actively leased operation");
  assert.equal(retryCalls, 0);

  release();
  const doneA = await pA;
  assert.equal(doneA.status, OPERATION_STATES.COMPLETE);
});

test("createWorldJournalStore fails closed when authoritative settings.get throws", async () => {
  const brokenWorld = {
    user: { id: "gm-1", isGM: true, active: true },
    users: { activeGM: { id: "gm-1", isGM: true, active: true } },
    settings: {
      settings: new Map([["spycraft2.operationJournal", {}]]),
      get: () => {
        throw new Error("settings read failure");
      },
      set: async () => {}
    }
  };
  const store = createWorldJournalStore(brokenWorld);
  await assert.rejects(() => store.read(), /settings read failure/);
});

test("concurrent sibling operations sharing an inherited actor lock serialize mutations", async () => {
  const store = createMemoryJournalStore();
  const journal = new OperationJournal({ store });
  const sharedActor = { id: "actor-sib", uuid: "Actor.sib", name: "Agent" };
  let hp = 20;

  const res = await journal.execute({
    operationId: "sib-parent",
    eventId: "evt-sib-parent",
    actors: [sharedActor],
    work: async ({ executeChild }) => {
      const [c1, c2] = await Promise.all([
        executeChild({
          operationId: "sib-1",
          eventId: "evt-sib-1",
          actors: [sharedActor],
          work: async () => {
            const before = hp;
            await Promise.resolve();
            hp = before - 6;
            return { hp };
          }
        }),
        executeChild({
          operationId: "sib-2",
          eventId: "evt-sib-2",
          actors: [sharedActor],
          work: async () => {
            const before = hp;
            await Promise.resolve();
            hp = before - 6;
            return { hp };
          }
        })
      ]);
      assert.equal(c1.status, OPERATION_STATES.COMPLETE);
      assert.equal(c2.status, OPERATION_STATES.COMPLETE);
      return { hp };
    }
  });
  assert.equal(res.status, OPERATION_STATES.COMPLETE);
  assert.equal(hp, 8, "sibling mutations must serialize rather than clobbering each other");
});

test("retrying a declined operation persists newly declared parentId for Undo discovery", async () => {
  const store = createMemoryJournalStore();
  const journal = new OperationJournal({ store });
  await journal.execute({ operationId: "dep-parent", eventId: "e-dp", work: async () => ({ ok: true }) });
  const declined = await journal.execute({
    operationId: "dep-child",
    eventId: "e-dc",
    work: async () => {
      throw new Refusal("Not ready yet.");
    }
  });
  assert.equal(declined.status, OPERATION_STATES.DECLINED);

  const retried = await journal.execute({
    operationId: "dep-child",
    eventId: "e-dc",
    parentId: "dep-parent",
    work: async () => ({ ok: true })
  });
  assert.equal(retried.status, OPERATION_STATES.COMPLETE);
  const order = await journal.undoOrderFor("dep-parent");
  assert.deepEqual(
    order.map(e => e.operationId),
    ["dep-child", "dep-parent"]
  );
});

test("reconcileInterrupted deduplicates repeated unfinishedSteps before calling retryStep", async () => {
  const store = seedStore([
    { operationId: "op-dup-steps", eventId: "evt-dup-steps", state: OPERATION_STATES.INTERRUPTED, reason: "disconnect" }
  ]);
  const journal = new OperationJournal({ store });
  const calls = [];
  const outcomes = await journal.reconcileInterrupted({
    verify: () => ({ status: "retry", unfinishedSteps: ["damage", "damage", "stress"] }),
    retryStep: async (_entry, stepId, { recordReceipt }) => {
      calls.push(stepId);
      if (stepId === "damage") {
        await recordReceipt({ stepId: "damage", status: "complete", summary: "Applied damage" });
        await recordReceipt({ stepId: "stress", status: "complete", summary: "Applied stress" });
      }
      return { ok: true };
    }
  });
  assert.equal(outcomes[0].status, "retried-complete");
  assert.deepEqual(calls, ["damage"], "duplicate and already-completed steps must not run twice");
});

test("long-running active work (>15s) renews its lease via heartbeat and is not stolen by reconcileInterrupted", async () => {
  let now = 10_000;
  const { jA, jB } = makeSharedPair({ clock: () => now, heartbeatA: 15 });

  let entered;
  const inWork = new Promise(resolve => {
    entered = resolve;
  });
  let release;
  const hold = new Promise(resolve => {
    release = resolve;
  });

  const pA = jA.execute({
    operationId: "op-heartbeat",
    eventId: "evt-heartbeat",
    work: async () => {
      entered();
      await hold;
      return { ok: true };
    }
  });
  await inWork;

  // Advance clock by 10s, let heartbeat renew lease to now+15s, then advance another 10s (20s total > 15s TTL).
  now += 10_000;
  await new Promise(resolve => setTimeout(resolve, 40));
  now += 10_000;

  let retries = 0;
  const outcomes = await jB.reconcileInterrupted({
    verify: () => ({ status: "retry", unfinishedSteps: ["damage"] }),
    retryStep: async () => {
      retries += 1;
    }
  });
  assert.equal(outcomes.length, 0, "renewed lease must prevent another client from stealing active work");
  assert.equal(retries, 0);

  release();
  const done = await pA;
  assert.equal(done.status, OPERATION_STATES.COMPLETE);
});

test("expired foreign lease blocks automatic retryStep and fences resumed stale work before applying effects", async () => {
  let now = 10_000;
  const { jA, jB } = makeSharedPair({ clock: () => now, heartbeatA: 0 });

  let hp = 20;
  let entered;
  const inWork = new Promise(resolve => {
    entered = resolve;
  });
  let release;
  const hold = new Promise(resolve => {
    release = resolve;
  });

  const pA = jA.execute({
    operationId: "op-fenced",
    eventId: "evt-fenced",
    work: async ({ runStep }) => {
      entered();
      await hold;
      await runStep(() => {
        hp -= 6;
      });
      return { hp };
    }
  });
  await inWork;

  // Advance clock past the 15s lease expiry with heartbeat disabled (simulated hung tab).
  now += 16_000;
  let retryCalls = 0;
  // First verify throws a transient error: expiredForeignLease must stay sticky so a second reconcile still refuses retryStep.
  let throwOnce = true;
  const firstRec = await jB.reconcileInterrupted({
    verify: () => {
      if (throwOnce) {
        throwOnce = false;
        throw new Error("transient verify failure");
      }
      return { status: "retry", unfinishedSteps: ["damage"] };
    },
    retryStep: async () => {
      retryCalls += 1;
      hp -= 6;
    }
  });
  assert.equal(firstRec[0].status, "needsReview");

  const outcomes = await jB.reconcileInterrupted({
    verify: () => ({ status: "retry", unfinishedSteps: ["damage"] }),
    retryStep: async () => {
      retryCalls += 1;
      hp -= 6;
    }
  });
  assert.equal(retryCalls, 0, "expired foreign active lease must not auto-replay side effects");
  assert.equal(outcomes[0].status, "needsReview");

  // When the hung tab finally resumes, runStep() fences it before applying damage.
  release();
  const resA = await pA;
  assert.equal(hp, 20, "fenced stale callback must not apply damage after ownership loss");
  assert.notEqual(resA.status, OPERATION_STATES.COMPLETE);
});

test("independent caller declaring parentId without lockContext waits for parent actor lock", async () => {
  const store = createMemoryJournalStore();
  const journal = new OperationJournal({ store });
  const sharedActor = { id: "actor-indep", uuid: "Actor.indep", name: "Agent" };
  const timeline = [];

  let entered;
  const inParent = new Promise(resolve => {
    entered = resolve;
  });
  let release;
  const hold = new Promise(resolve => {
    release = resolve;
  });

  const pParent = journal.execute({
    operationId: "indep-parent",
    eventId: "evt-indep-parent",
    actors: [sharedActor],
    work: async () => {
      timeline.push("parent-start");
      entered();
      await hold;
      timeline.push("parent-end");
      return { ok: true };
    }
  });
  await inParent;

  // Independent caller passes parentId WITHOUT lockContext -> must queue behind parent, not bypass lock.
  const pExternal = journal.execute({
    operationId: "indep-external",
    eventId: "evt-indep-external",
    parentId: "indep-parent",
    actors: [sharedActor],
    work: async () => {
      timeline.push("external-start");
      return { ok: true };
    }
  });

  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(timeline, ["parent-start"], "external caller must not enter while parent holds actor lock");

  release();
  await Promise.all([pParent, pExternal]);
  assert.deepEqual(timeline, ["parent-start", "parent-end", "external-start"]);
});

test("3-generation nested execution (root -> child -> grandchild) reenters without deadlocking and serializes grandchildren", async () => {
  const store = createMemoryJournalStore();
  const journal = new OperationJournal({ store });
  const sharedActor = { id: "actor-3gen", uuid: "Actor.3gen", name: "Agent" };
  let hp = 30;

  const rootRes = await journal.execute({
    operationId: "g-root",
    eventId: "evt-g-root",
    actors: [sharedActor],
    work: async ({ executeChild }) => {
      const childRes = await executeChild({
        operationId: "g-child",
        eventId: "evt-g-child",
        actors: [sharedActor],
        work: async ({ executeChild: executeGrandchild }) => {
          const [gc1, gc2] = await Promise.all([
            executeGrandchild({
              operationId: "g-gc-1",
              eventId: "evt-g-gc-1",
              actors: [sharedActor],
              work: async () => {
                const before = hp;
                await Promise.resolve();
                hp = before - 5;
                return { hp };
              }
            }),
            executeGrandchild({
              operationId: "g-gc-2",
              eventId: "evt-g-gc-2",
              actors: [sharedActor],
              work: async () => {
                const before = hp;
                await Promise.resolve();
                hp = before - 5;
                return { hp };
              }
            })
          ]);
          assert.equal(gc1.status, OPERATION_STATES.COMPLETE);
          assert.equal(gc2.status, OPERATION_STATES.COMPLETE);
          return { hp };
        }
      });
      assert.equal(childRes.status, OPERATION_STATES.COMPLETE);
      return { hp };
    }
  });

  assert.equal(rootRes.status, OPERATION_STATES.COMPLETE);
  assert.equal(hp, 20, "3-generation nesting must complete without deadlock and serialize sibling grandchildren");
});

test("competing sibling branches (root -> [child1 -> gc1, child2 -> gc2]) serialize ancestor-owned actor mutations", async () => {
  const store = createMemoryJournalStore();
  const journal = new OperationJournal({ store });
  const sharedActor = { id: "actor-branch", uuid: "Actor.branch", name: "Agent" };
  let hp = 30;

  const rootRes = await journal.execute({
    operationId: "br-root",
    eventId: "evt-br-root",
    actors: [sharedActor],
    work: async ({ executeChild }) => {
      const [b1, b2] = await Promise.all([
        executeChild({
          operationId: "br-child-1",
          eventId: "evt-br-child-1",
          work: async ({ executeChild: runLeaf }) =>
            runLeaf({
              operationId: "br-gc-1",
              eventId: "evt-br-gc-1",
              actors: [sharedActor],
              work: async () => {
                const before = hp;
                await Promise.resolve();
                hp = before - 5;
                return { hp };
              }
            })
        }),
        executeChild({
          operationId: "br-child-2",
          eventId: "evt-br-child-2",
          work: async ({ executeChild: runLeaf }) =>
            runLeaf({
              operationId: "br-gc-2",
              eventId: "evt-br-gc-2",
              actors: [sharedActor],
              work: async () => {
                const before = hp;
                await Promise.resolve();
                hp = before - 5;
                return { hp };
              }
            })
        })
      ]);
      assert.equal(b1.status, OPERATION_STATES.COMPLETE);
      assert.equal(b2.status, OPERATION_STATES.COMPLETE);
      return { hp };
    }
  });

  assert.equal(rootRes.status, OPERATION_STATES.COMPLETE);
  assert.equal(hp, 20, "competing sibling branches must serialize mutations on ancestor-owned actor");
});

test("ready GM world without native resourceLocks fails closed rather than writing unguarded", async () => {
  const readyWithoutLocks = {
    ready: true,
    user: { id: "gm-1", isGM: true, active: true },
    users: { activeGM: { id: "gm-1", isGM: true, active: true } },
    settings: {
      settings: new Map([["spycraft2.operationJournal", {}]]),
      get: () => ({ version: 1, seq: 0, touchSeq: 0, entries: {}, eventIndex: {} }),
      set: async () => {}
    }
  };
  const journal = new OperationJournal({
    store: createWorldJournalStore(readyWithoutLocks),
    world: () => readyWithoutLocks,
    requireLeadGC: true
  });
  await assert.rejects(
    () =>
      journal.execute({
        operationId: "op-no-lock-svc",
        eventId: "evt-no-lock-svc",
        work: async () => ({ ok: true })
      }),
    Refusal
  );

  // Ready GM world with native resourceLocks enabled but missing gcActionDice controller actor also fails closed.
  const missingController = {
    ...readyWithoutLocks,
    spycraft2: { resourceLocks: { native: true } },
    actors: new Map()
  };
  const jMissing = new OperationJournal({
    store: createWorldJournalStore(missingController),
    world: () => missingController,
    requireLeadGC: true
  });
  await assert.rejects(
    () => jMissing.execute({ operationId: "op-no-ctrl", eventId: "evt-no-ctrl", work: async () => ({ ok: true }) }),
    Refusal
  );
});

test("multi-resource [A,B] vs [B,A] and reciprocal child1(A)->gc1(B) vs child2(B)->gc2(A) never deadlock", async () => {
  const store = createMemoryJournalStore();
  const journal = new OperationJournal({ store });
  const actorA = { id: "a-1", uuid: "Actor.a1", name: "Alpha" };
  const actorB = { id: "b-1", uuid: "Actor.b1", name: "Bravo" };
  let hpA = 20;
  let hpB = 20;

  const res = await journal.execute({
    operationId: "mr-root",
    eventId: "evt-mr-root",
    actors: [actorA, actorB],
    work: async ({ executeChild }) => {
      // Test 1: [A, B] vs [B, A]
      await Promise.all([
        executeChild({
          operationId: "mr-ab",
          eventId: "evt-mr-ab",
          actors: [actorA, actorB],
          work: async () => {
            const a = hpA;
            const b = hpB;
            await Promise.resolve();
            hpA = a - 2;
            hpB = b - 2;
            return { ok: true };
          }
        }),
        executeChild({
          operationId: "mr-ba",
          eventId: "evt-mr-ba",
          actors: [actorB, actorA],
          work: async () => {
            const a = hpA;
            const b = hpB;
            await Promise.resolve();
            hpA = a - 2;
            hpB = b - 2;
            return { ok: true };
          }
        })
      ]);

      // Test 2: child1(A)->gc1(B) vs child2(B)->gc2(A)
      await Promise.all([
        executeChild({
          operationId: "rec-c1",
          eventId: "evt-rec-c1",
          actors: [actorA],
          work: async ({ executeChild: runGC }) => {
            hpA -= 3;
            await runGC({
              operationId: "rec-gc1",
              eventId: "evt-rec-gc1",
              actors: [actorB],
              work: async () => {
                hpB -= 3;
                return { ok: true };
              }
            });
            return { ok: true };
          }
        }),
        executeChild({
          operationId: "rec-c2",
          eventId: "evt-rec-c2",
          actors: [actorB],
          work: async ({ executeChild: runGC }) => {
            hpB -= 3;
            await runGC({
              operationId: "rec-gc2",
              eventId: "evt-rec-gc2",
              actors: [actorA],
              work: async () => {
                hpA -= 3;
                return { ok: true };
              }
            });
            return { ok: true };
          }
        })
      ]);
      return { hpA, hpB };
    }
  });
  assert.equal(res.status, OPERATION_STATES.COMPLETE);
  assert.equal(hpA, 10);
  assert.equal(hpB, 10);

  // Test 3: cross-ancestor ownership — root owns A, mid owns B, grandchildren cross-request B->A and A->B.
  const cross = await journal.execute({
    operationId: "xa-root",
    eventId: "evt-xa-root",
    actors: [actorA],
    work: async ({ executeChild }) =>
      executeChild({
        operationId: "xa-mid",
        eventId: "evt-xa-mid",
        actors: [actorB],
        work: async ({ executeChild: runGC }) => {
          await Promise.all([
            runGC({
              operationId: "xa-gc1",
              eventId: "evt-xa-gc1",
              actors: [actorB],
              work: async ({ executeChild: runGGC }) => {
                hpB -= 2;
                await runGGC({
                  operationId: "xa-ggc1",
                  eventId: "evt-xa-ggc1",
                  actors: [actorA],
                  work: async () => {
                    hpA -= 2;
                    return { ok: true };
                  }
                });
                return { ok: true };
              }
            }),
            runGC({
              operationId: "xa-gc2",
              eventId: "evt-xa-gc2",
              actors: [actorA],
              work: async ({ executeChild: runGGC }) => {
                hpA -= 2;
                await runGGC({
                  operationId: "xa-ggc2",
                  eventId: "evt-xa-ggc2",
                  actors: [actorB],
                  work: async () => {
                    hpB -= 2;
                    return { ok: true };
                  }
                });
                return { ok: true };
              }
            })
          ]);
          return { hpA, hpB };
        }
      })
  });
  assert.equal(cross.status, OPERATION_STATES.COMPLETE);
  assert.equal(hpA, 6);
  assert.equal(hpB, 6);

  // Test 4: root holds A; child1(A)->gc1(new B) vs child2([A, new B]) must not deadlock on B.
  const mix = await journal.execute({
    operationId: "mix-root",
    eventId: "evt-mix-root",
    actors: [actorA],
    work: async ({ executeChild }) => {
      await Promise.all([
        executeChild({
          operationId: "mix-c1",
          eventId: "evt-mix-c1",
          actors: [actorA],
          work: async ({ executeChild: runGC }) => {
            await Promise.resolve();
            await runGC({
              operationId: "mix-gc1",
              eventId: "evt-mix-gc1",
              actors: [actorB],
              work: async () => {
                hpB -= 1;
                return { ok: true };
              }
            });
            return { ok: true };
          }
        }),
        executeChild({
          operationId: "mix-c2",
          eventId: "evt-mix-c2",
          actors: [actorA, actorB],
          work: async () => {
            hpA -= 1;
            hpB -= 1;
            return { ok: true };
          }
        })
      ]);
      return { hpA, hpB };
    }
  });
  assert.equal(mix.status, OPERATION_STATES.COMPLETE);
  assert.equal(hpA, 5);
  assert.equal(hpB, 4);
});

test("cascade Undo accounts for nested child writes in ancestor after-image while catching external edits", async () => {
  const store = createMemoryJournalStore();
  const journal = new OperationJournal({ store });
  let hp = 20;

  await journal.execute({
    operationId: "nest-u-parent",
    eventId: "evt-nup",
    captureBefore: () => ({ hp }),
    captureAfter: () => ({ hp }),
    work: async ({ executeChild }) => {
      hp -= 6; // 20 -> 14
      await executeChild({
        operationId: "nest-u-child",
        eventId: "evt-nuc",
        captureBefore: () => ({ hp }),
        captureAfter: () => ({ hp }),
        work: async () => {
          hp -= 6; // 14 -> 8
          return { hp };
        }
      });
      return { hp };
    }
  });
  assert.equal(hp, 8);

  const undone = await journal.undo("nest-u-parent", {
    cascade: true,
    readCurrentState: () => ({ hp }),
    applyRestore: async (_entry, before) => {
      hp = before.hp;
    }
  });
  assert.equal(undone.status, "undone");
  assert.equal(hp, 20);

  // Distinct actors with identical after-images: external edit on actorA must NOT be masked by actorB's restore.
  const actorA = { id: "u-a", uuid: "Actor.uA", name: "A" };
  const actorB = { id: "u-b", uuid: "Actor.uB", name: "B" };
  const state = { A: 20, B: 14 };
  await journal.execute({
    operationId: "dist-parent",
    eventId: "evt-dist-p",
    actors: [actorA],
    captureBefore: () => ({ hp: state.A }),
    captureAfter: () => ({ hp: state.A }),
    work: async ({ executeChild }) => {
      state.A = 8;
      await executeChild({
        operationId: "dist-child",
        eventId: "evt-dist-c",
        actors: [actorB],
        captureBefore: () => ({ hp: state.B }),
        captureAfter: () => ({ hp: state.B }),
        work: async () => {
          state.B = 8;
          return { hp: state.B };
        }
      });
      return { hp: state.A };
    }
  });
  state.A = 14; // Unrelated external edit on actorA that happens to match actorB's before-image.
  const blocked = await journal.undo("dist-parent", {
    cascade: true,
    readCurrentState: entry => ({ hp: entry.operationId === "dist-child" ? state.B : state.A }),
    applyRestore: async (entry, before) => {
      if (entry.operationId === "dist-child") state.B = before.hp;
      else state.A = before.hp;
    }
  });
  assert.equal(blocked.status, "conflict");
  assert.equal(state.B, 14);
  assert.equal(state.A, 14, "external edit on actorA must not be overwritten");
  assert.equal((await journal.get("dist-parent")).state, OPERATION_STATES.NEEDS_REVIEW);
});

test("reconcileInterrupted acquires actor lock before retryStep so recovery serializes with live operations", async () => {
  const store = createMemoryJournalStore();
  const journal = new OperationJournal({ store });
  const actorA = { id: "actor-rec", uuid: "Actor.rec", name: "Agent" };
  let hp = 20;

  // Interrupt op1 on actorA before damage finishes.
  const first = await journal.execute({
    operationId: "rec-op1",
    eventId: "evt-rec-op1",
    actors: [actorA],
    work: async () => {
      throw new Error("disconnect before damage");
    }
  });
  assert.equal(first.status, OPERATION_STATES.INTERRUPTED);

  // Start live op2 holding actorA after reading HP 20.
  let op2Read;
  const op2Started = new Promise(resolve => {
    op2Read = resolve;
  });
  let releaseOp2;
  const op2Gate = new Promise(resolve => {
    releaseOp2 = resolve;
  });

  const pOp2 = journal.execute({
    operationId: "rec-op2",
    eventId: "evt-rec-op2",
    actors: [actorA],
    work: async () => {
      const before = hp;
      op2Read();
      await op2Gate;
      hp = before - 6;
      return { hp };
    }
  });
  await op2Started;

  // Run reconcileInterrupted concurrently: it must wait for op2's actorA lock before applying op1's -6 HP.
  const pRec = journal.reconcileInterrupted({
    verify: () => ({ status: "retry", unfinishedSteps: ["damage"] }),
    retryStep: async () => {
      const before = hp;
      await Promise.resolve();
      hp = before - 6;
      return { hp };
    }
  });

  await Promise.resolve();
  releaseOp2();
  const [resOp2, recOutcomes] = await Promise.all([pOp2, pRec]);
  assert.equal(resOp2.status, OPERATION_STATES.COMPLETE);
  assert.equal(recOutcomes[0].status, "retried-complete");
  assert.equal(hp, 8, "recovery must serialize with live actorA operation (20 -> 14 -> 8)");
});

test("non-lead GM write refuses when query is unregistered and relays cleanly when registered", async () => {
  let shared = { version: 1, seq: 0, touchSeq: 0, entries: {}, eventIndex: {} };
  let lockTail = Promise.resolve();
  const journalLock = fn => {
    const run = lockTail.catch(() => {}).then(fn);
    lockTail = run.catch(() => {});
    return run;
  };
  const leadWorld = {
    user: { id: "gm-1", isGM: true, active: true },
    users: { activeGM: { id: "gm-1", isGM: true, active: true } },
    spycraft2: { journalLock },
    settings: {
      settings: new Map([["spycraft2.operationJournal", {}]]),
      get: () => structuredClone(shared),
      set: async (_ns, _key, value) => {
        shared = structuredClone(value);
      }
    }
  };
  const cfg = { queries: {} };
  const nonLeadUser = { id: "gm-2", isGM: true, active: true };
  const leadUserProxy = {
    id: "gm-1",
    isGM: true,
    active: true,
    async query(name, payload) {
      assert.equal(this, leadUserProxy, "leadUser.query must preserve method receiver");
      return cfg.queries[name](payload, { user: nonLeadUser });
    }
  };
  const nonLeadWorld = {
    user: nonLeadUser,
    users: Object.assign([leadUserProxy, nonLeadUser], {
      activeGM: leadUserProxy,
      get: id => (id === "gm-1" ? leadUserProxy : null)
    }),
    spycraft2: { journalLock },
    settings: {
      settings: new Map([["spycraft2.operationJournal", {}]]),
      get: () => structuredClone(shared),
      set: async (_ns, _key, value) => {
        shared = structuredClone(value);
      }
    }
  };

  const prevConfig = globalThis.CONFIG;
  globalThis.CONFIG = cfg;
  try {
    const store = createWorldJournalStore(nonLeadWorld);
    // Unregistered query must refuse cleanly.
    await assert.rejects(
      () =>
        store.write(
          {
            version: 1,
            seq: 1,
            touchSeq: 1,
            entries: { "op-q": { operationId: "op-q", revision: 1 } },
            eventIndex: {}
          },
          { touched: { "op-q": 0 } }
        ),
      Refusal
    );

    // Once registered, non-lead GM relays through validated lead-GC handler without deadlocking on journalLock.
    registerOperationJournal(leadWorld, cfg);
    assert.equal(typeof cfg.queries[OPERATION_JOURNAL_WRITE_QUERY], "function");
    const nonLeadJournal = new OperationJournal({ store, world: () => nonLeadWorld, requireLeadGC: false });
    const execRes = await nonLeadJournal.execute({
      operationId: "op-q-exec",
      eventId: "evt-q-exec",
      work: async () => ({ relayed: true })
    });
    assert.equal(execRes.status, OPERATION_STATES.COMPLETE);
    assert.equal(shared.entries["op-q-exec"].state, OPERATION_STATES.COMPLETE);

    // Structured conflict over socket boundary: different opId reusing same eventId returns conflict cleanly.
    const conflictRes = await nonLeadJournal.execute({
      operationId: "op-q-conflict",
      eventId: "evt-q-exec",
      work: async () => ({ shouldNotRun: true })
    });
    assert.equal(conflictRes.status, "deduplicated");
    const rawConflict = await store
      .write(
        {
          version: 1,
          seq: 2,
          touchSeq: 2,
          entries: { "op-q-dup": { operationId: "op-q-dup", revision: 1, eventId: "evt-q-exec" } },
          eventIndex: { "evt-q-exec": "op-q-dup" }
        },
        { touched: { "op-q-dup": 0 } }
      )
      .catch(err => err);
    assert.equal(rawConflict?.name, "JournalConflictError");
  } finally {
    globalThis.CONFIG = prevConfig;
  }
});

function createNativeJournalServer({
  actors = [
    { id: "actor-a", name: "Alpha", createdTime: 1 },
    { id: "actor-b", name: "Bravo", createdTime: 2 }
  ],
  gcActionDice = {},
  usagePeriods = { session: "s1" },
  onBeforeRefreshSetting = null
} = {}) {
  const actorRecords = new Map();
  for (const spec of actors) {
    actorRecords.set(spec.id, {
      _id: spec.id,
      name: spec.name,
      isToken: !!spec.isToken,
      _stats: { createdTime: spec.createdTime },
      items: []
    });
  }
  const settingRecords = new Map([
    [
      "spycraft2.usagePeriods",
      { _id: "set-usagePeriods", key: "spycraft2.usagePeriods", value: structuredClone(usagePeriods) }
    ],
    ["spycraft2.usagePeriodReview", { _id: "set-usagePeriodReview", key: "spycraft2.usagePeriodReview", value: {} }],
    [
      "spycraft2.gcActionDice",
      { _id: "set-gcActionDice", key: "spycraft2.gcActionDice", value: structuredClone(gcActionDice) }
    ],
    [
      `spycraft2.${OPERATION_JOURNAL_SETTING}`,
      {
        _id: `set-${OPERATION_JOURNAL_SETTING}`,
        key: `spycraft2.${OPERATION_JOURNAL_SETTING}`,
        value: { version: 1, seq: 0, touchSeq: 0, entries: {}, eventIndex: {} }
      }
    ]
  ]);

  class ItemsMap extends Map {
    [Symbol.iterator]() {
      return this.values();
    }
  }
  class CollectionMap extends Map {
    [Symbol.iterator]() {
      return this.values();
    }
  }

  class ServerActor {
    constructor(record) {
      this.id = record._id;
      this.uuid = `Actor.${record._id}`;
      this.name = record.name;
      this.documentName = "Actor";
      this.isOwner = true;
      this.isToken = !!record.isToken;
      this._stats = { ...record._stats };
      this.items = new ItemsMap((record.items ?? []).map(i => [i._id, { ...structuredClone(i), id: i._id }]));
    }
    toObject() {
      return {
        _id: this.id,
        name: this.name,
        isToken: this.isToken,
        _stats: { ...this._stats },
        items: [...this.items.values()].map(i => structuredClone(i))
      };
    }
    updateSource(data) {
      if (Array.isArray(data.items)) {
        this.items = new ItemsMap(data.items.map(i => [i._id, { ...structuredClone(i), id: i._id }]));
      }
    }
    async createEmbeddedDocuments(_type, list) {
      const rec = actorRecords.get(this.id);
      if (!rec) throw new Error(`Actor ${this.id} does not exist`);
      const created = [];
      for (const raw of list) {
        if (rec.items.some(i => i._id === raw._id)) {
          throw new Error(`The _id [${raw._id}] already exists in items`);
        }
        const doc = { ...structuredClone(raw), id: raw._id };
        rec.items.push(doc);
        this.items.set(doc._id, structuredClone(doc));
        created.push(structuredClone(doc));
      }
      return created;
    }
    async deleteEmbeddedDocuments(_type, ids) {
      const rec = actorRecords.get(this.id);
      if (!rec) return [];
      rec.items = rec.items.filter(i => !ids.includes(i._id));
      for (const id of ids) this.items.delete(id);
      return ids;
    }
    static database = {
      get: async (_cls, { query }) => {
        const rec = actorRecords.get(query._id);
        return rec ? [new ServerActor(structuredClone(rec))] : [];
      }
    };
  }

  const makeClientWorld = ({ userId = "gm-1", staleGcActionDice = null } = {}) => {
    const cache = new Map();
    class ServerSetting {
      constructor(key, value = {}, id = null) {
        this.key = key;
        this.value = structuredClone(value);
        this.id = id;
      }
      toObject() {
        return { _id: this.id, key: this.key, value: structuredClone(this.value) };
      }
      updateSource(data) {
        this.id = data._id;
        this.key = data.key;
        this.value = structuredClone(data.value);
      }
      static database = {
        get: async (_cls, { query }) => {
          if (onBeforeRefreshSetting) await onBeforeRefreshSetting(query.key, world);
          const row = settingRecords.get(query.key);
          return row ? [new ServerSetting(query.key, row.value, row._id)] : [];
        }
      };
    }

    for (const [key, row] of settingRecords.entries()) {
      const val = key === "spycraft2.gcActionDice" && staleGcActionDice !== null ? staleGcActionDice : row.value;
      cache.set(key, new ServerSetting(key, val, row._id));
    }

    const actorsCol = new CollectionMap();
    for (const rec of actorRecords.values()) {
      actorsCol.set(rec._id, new ServerActor(structuredClone(rec)));
    }

    const user = { id: userId, isGM: true, active: true };
    const world = {
      ready: true,
      user,
      users: Object.assign([user], { activeGM: user, get: id => (id === userId ? user : null) }),
      actors: actorsCol,
      spycraft2: { resourceLocks: { native: true } },
      settings: {
        settings: new Map([
          ["spycraft2.usagePeriods", {}],
          ["spycraft2.usagePeriodReview", {}],
          ["spycraft2.gcActionDice", {}],
          [`spycraft2.${OPERATION_JOURNAL_SETTING}`, {}]
        ]),
        get: (ns, key, opts = {}) => {
          const full = `${ns}.${key}`;
          if (!cache.has(full)) cache.set(full, new ServerSetting(full));
          const doc = cache.get(full);
          return opts.document ? doc : doc.value;
        },
        set: async (ns, key, value) => {
          const full = `${ns}.${key}`;
          const row = { _id: `set-${key}`, key: full, value: structuredClone(value) };
          settingRecords.set(full, row);
          if (!cache.has(full)) cache.set(full, new ServerSetting(full));
          cache.get(full).updateSource(row);
          return structuredClone(value);
        },
        storage: {
          get: () => ({
            documentClass: ServerSetting,
            set: (_id, doc) => cache.set(doc.key, doc),
            delete: id => {
              for (const [k, d] of cache) if (d.id === id) cache.delete(k);
            }
          })
        }
      }
    };
    return world;
  };

  return {
    actorRecords,
    settingRecords,
    makeClientWorld,
    deleteActor(id, ...worlds) {
      actorRecords.delete(id);
      for (const w of worlds) w.actors.delete(id);
    }
  };
}

async function withFoundryGlobals(world, fn) {
  const prevGame = globalThis.game;
  const prevFoundry = globalThis.foundry;
  const prevUi = globalThis.ui;
  let seq = 0;
  globalThis.game = world;
  globalThis.foundry = {
    ...(prevFoundry ?? {}),
    utils: { ...(prevFoundry?.utils ?? {}), randomID: () => `id${++seq}${Math.random().toString(36).slice(2, 8)}` }
  };
  globalThis.ui = { notifications: { warn: () => {}, info: () => {} } };
  try {
    return await fn();
  } finally {
    globalThis.game = prevGame;
    globalThis.foundry = prevFoundry;
    globalThis.ui = prevUi;
  }
}

test("journal lock works before GC dice are set up (Resolve, damage apply, and Undo) using oldest actor fallback", async () => {
  const server = createNativeJournalServer({ gcActionDice: {} });
  const world = server.makeClientWorld();
  await withFoundryGlobals(world, async () => {
    const journal = new OperationJournal({
      store: createWorldJournalStore(world),
      world: () => world,
      requireLeadGC: true
    });
    let hp = 20;
    const resolved = await journal.execute({
      operationId: "op-resolve-nodice",
      eventId: "evt-resolve-nodice",
      captureBefore: () => ({ resolved: false }),
      captureAfter: () => ({ resolved: true }),
      work: async () => ({ hit: true })
    });
    assert.equal(resolved.status, OPERATION_STATES.COMPLETE);

    const damaged = await journal.execute({
      operationId: "op-damage-nodice",
      eventId: "evt-damage-nodice",
      parentId: "op-resolve-nodice",
      dependencies: ["op-resolve-nodice"],
      captureBefore: () => ({ hp }),
      captureAfter: () => ({ hp }),
      work: async () => {
        hp -= 7;
        return { hp };
      }
    });
    assert.equal(damaged.status, OPERATION_STATES.COMPLETE);
    assert.equal(hp, 13);

    const undone = await journal.undo("op-resolve-nodice", {
      cascade: true,
      readCurrentState: entry => (entry.operationId === "op-damage-nodice" ? { hp } : { resolved: true }),
      applyRestore: async (entry, before) => {
        if (entry.operationId === "op-damage-nodice") hp = before.hp;
      }
    });
    assert.equal(undone.status, "undone");
    assert.equal(hp, 20);
    assert.equal(server.actorRecords.get("actor-a").items.length, 0);
    assert.equal(server.actorRecords.get("actor-b").items.length, 0);
  });
});

test("journal lock stays consistent when GC dice are set up between two operations", async () => {
  const server = createNativeJournalServer({ gcActionDice: {} });
  const world = server.makeClientWorld();
  await withFoundryGlobals(world, async () => {
    const journal = new OperationJournal({
      store: createWorldJournalStore(world),
      world: () => world,
      requireLeadGC: true
    });
    const first = await journal.execute({
      operationId: "op-before-dice",
      eventId: "evt-before-dice",
      work: async () => ({ step: 1 })
    });
    assert.equal(first.status, OPERATION_STATES.COMPLETE);

    const pool = await initializeGCDice({ playersPresent: 2, caliber: 1 });
    assert.equal(pool.controllerId, "actor-a");

    const second = await journal.execute({
      operationId: "op-after-dice",
      eventId: "evt-after-dice",
      work: async () => ({ step: 2 })
    });
    assert.equal(second.status, OPERATION_STATES.COMPLETE);
    assert.equal(server.actorRecords.get("actor-a").items.length, 0);
  });
});

test("deleting bound controller fails closed with actionable error until recovery; deleting unbound oldest falls back", async () => {
  // Bound controller deleted: must refuse with actionable recovery error, never silently fall back to actor-b.
  const boundServer = createNativeJournalServer({ gcActionDice: { controllerId: "actor-a", session: "s1", value: 4 } });
  const boundWorld = boundServer.makeClientWorld();
  await withFoundryGlobals(boundWorld, async () => {
    const journal = new OperationJournal({
      store: createWorldJournalStore(boundWorld),
      world: () => boundWorld,
      requireLeadGC: true
    });
    boundServer.deleteActor("actor-a", boundWorld);
    await assert.rejects(
      () =>
        journal.execute({ operationId: "op-del-bound", eventId: "evt-del-bound", work: async () => ({ ok: true }) }),
      err =>
        err instanceof Refusal &&
        /removed/i.test(err.message) &&
        /recover/i.test(err.message) &&
        !/Reload/i.test(err.message)
    );
    await recoverGCBookkeeping({ confirmed: true });
    assert.equal(boundWorld.settings.get("spycraft2", "gcActionDice").controllerId, "actor-b");
    const recovered = await journal.execute({
      operationId: "op-after-recover",
      eventId: "evt-after-recover",
      work: async () => ({ ok: true })
    });
    assert.equal(recovered.status, OPERATION_STATES.COMPLETE);
    assert.equal(boundServer.actorRecords.get("actor-b").items.length, 0);
  });

  // Unbound oldest actor deleted: falls back to remaining oldest actor-b.
  const unboundServer = createNativeJournalServer({ gcActionDice: {} });
  const unboundWorld = unboundServer.makeClientWorld();
  await withFoundryGlobals(unboundWorld, async () => {
    const journal = new OperationJournal({
      store: createWorldJournalStore(unboundWorld),
      world: () => unboundWorld,
      requireLeadGC: true
    });
    unboundServer.deleteActor("actor-a", unboundWorld);
    const res = await journal.execute({
      operationId: "op-del-unbound",
      eventId: "evt-del-unbound",
      work: async () => ({ ok: true })
    });
    assert.equal(res.status, OPERATION_STATES.COMPLETE);
    assert.equal(unboundServer.actorRecords.get("actor-b").items.length, 0);
  });
});

test("world with no non-token actors fails closed with actionable error (not Reload)", async () => {
  const emptyServer = createNativeJournalServer({
    actors: [{ id: "tok-1", name: "Token Only", createdTime: 1, isToken: true }],
    gcActionDice: {}
  });
  const world = emptyServer.makeClientWorld();
  await withFoundryGlobals(world, async () => {
    const journal = new OperationJournal({
      store: createWorldJournalStore(world),
      world: () => world,
      requireLeadGC: true
    });
    await assert.rejects(
      () =>
        journal.execute({ operationId: "op-no-actors", eventId: "evt-no-actors", work: async () => ({ ok: true }) }),
      err => err instanceof Refusal && /Create a character/i.test(err.message) && !/Reload/i.test(err.message)
    );
  });
});

test("two GCs racing without GC dice serialize on the same oldest actor without overlapping", async () => {
  const server = createNativeJournalServer({ gcActionDice: {} });
  const worldA = server.makeClientWorld({ userId: "gm-1" });
  const worldB = server.makeClientWorld({ userId: "gm-1" });
  await withFoundryGlobals(worldA, async () => {
    const storeA = createWorldJournalStore(worldA);
    const storeB = createWorldJournalStore(worldB);
    let active = 0;
    let maxActive = 0;
    const runCritical = async label => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise(resolve => setTimeout(resolve, 25));
      active -= 1;
      return label;
    };
    const [resA, resB] = await Promise.all([
      storeA.withLock(() => runCritical("A")),
      storeB.withLock(() => runCritical("B"))
    ]);
    assert.equal(maxActive, 1, "two racing GC clients must never enter the journal critical section concurrently");
    assert.deepEqual([resA, resB], ["A", "B"]);
    assert.equal(server.actorRecords.get("actor-a").items.length, 0);
  });
});

test("re-checking controller after lock acquisition retries on new controller and keeps two GCs exclusive", async () => {
  let staleClientAcquiredA;
  const staleAtRefresh = new Promise(resolve => {
    staleClientAcquiredA = resolve;
  });
  let letStaleContinue;
  const releaseStale = new Promise(resolve => {
    letStaleContinue = resolve;
  });
  let intercepted = false;

  const server = createNativeJournalServer({
    gcActionDice: { controllerId: "actor-b", session: "s1", value: 4 },
    onBeforeRefreshSetting: async (key, world) => {
      // Pause clientA right after it acquires JOURNAL_RESOURCE_LOCK_ID on stale actor-a, before it refreshes gcActionDice.
      if (!intercepted && key === "spycraft2.gcActionDice" && world === clientA) {
        intercepted = true;
        staleClientAcquiredA();
        await releaseStale;
      }
    }
  });

  // clientA has a stale gcActionDice cache (no controllerId yet -> picks actor-a); clientB knows controllerId is actor-b.
  const clientA = server.makeClientWorld({ userId: "gm-1", staleGcActionDice: {} });
  const clientB = server.makeClientWorld({ userId: "gm-1" });

  await withFoundryGlobals(clientA, async () => {
    const storeA = createWorldJournalStore(clientA);
    const storeB = createWorldJournalStore(clientB);
    let active = 0;
    let maxActive = 0;
    const order = [];

    const pA = storeA.withLock(async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      order.push("A");
      assert.equal(
        server.actorRecords.get("actor-b").items.some(i => i._id === JOURNAL_RESOURCE_LOCK_ID),
        true
      );
      await new Promise(resolve => setTimeout(resolve, 15));
      active -= 1;
      return "done-A";
    });

    await staleAtRefresh;
    // clientA currently holds the lock on actor-a, while clientB acquires the authoritative lock on actor-b.
    const pB = storeB.withLock(async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      order.push("B-start");
      // Let clientA proceed with its refresh while clientB is inside its critical section on actor-b.
      letStaleContinue();
      await new Promise(resolve => setTimeout(resolve, 40));
      order.push("B-end");
      active -= 1;
      return "done-B";
    });

    const [resA, resB] = await Promise.all([pA, pB]);
    assert.equal(resA, "done-A");
    assert.equal(resB, "done-B");
    assert.equal(
      maxActive,
      1,
      "stale client must release old controller and serialize behind fresh client on new controller"
    );
    assert.deepEqual(order, ["B-start", "B-end", "A"]);
    assert.equal(server.actorRecords.get("actor-a").items.length, 0);
    assert.equal(server.actorRecords.get("actor-b").items.length, 0);
  });
});

test("ready GM world without native resourceLocks never falls back to browser navigator.locks", async () => {
  const prevNav = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  let browserLockCalled = false;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      locks: {
        request: async (_name, fn) => {
          browserLockCalled = true;
          return fn();
        }
      }
    }
  });
  try {
    const readyNoLocks = {
      ready: true,
      user: { id: "gm-1", isGM: true, active: true },
      users: { activeGM: { id: "gm-1", isGM: true, active: true } },
      settings: {
        settings: new Map([[`spycraft2.${OPERATION_JOURNAL_SETTING}`, {}]]),
        get: () => ({ version: 1, seq: 0, touchSeq: 0, entries: {}, eventIndex: {} }),
        set: async () => {}
      }
    };
    const store = createWorldJournalStore(readyNoLocks);
    await assert.rejects(async () => store.withLock(async () => "nope"), Refusal);
    assert.equal(browserLockCalled, false);
  } finally {
    if (prevNav) Object.defineProperty(globalThis, "navigator", prevNav);
    else delete globalThis.navigator;
  }
});

test("re-checking controller retries on new oldest actor when unbound oldest is deleted during acquire", async () => {
  let deletedDuringAcquire = false;
  const server = createNativeJournalServer({
    gcActionDice: {},
    onBeforeRefreshSetting: async (key, world) => {
      if (!deletedDuringAcquire && key === "spycraft2.gcActionDice") {
        deletedDuringAcquire = true;
        server.deleteActor("actor-a", world);
      }
    }
  });
  const world = server.makeClientWorld();
  await withFoundryGlobals(world, async () => {
    const store = createWorldJournalStore(world);
    const result = await store.withLock(async () => {
      assert.equal(
        server.actorRecords.get("actor-b").items.some(i => i._id === JOURNAL_RESOURCE_LOCK_ID),
        true
      );
      return "retried-on-b";
    });
    assert.equal(result, "retried-on-b");
    assert.equal(deletedDuringAcquire, true);
    assert.equal(server.actorRecords.get("actor-b").items.length, 0);
  });
});

test("#918: reconcileInterrupted skips active unexpired foreign leases before acquiring the journal lock", async () => {
  let now = 10_000;
  const store = seedStore([
    {
      operationId: "op-foreign-active",
      eventId: "evt-foreign-active",
      state: OPERATION_STATES.APPLYING,
      claimToken: "foreign-tok",
      claimOwner: "other-client",
      writer: "gm-1",
      leaseExpiresAt: now + 15_000
    }
  ]);
  let lockCalls = 0;
  store.withLock = async fn => {
    lockCalls += 1;
    return fn();
  };

  const journal = new OperationJournal({ store, clock: () => now });

  // Before lease expiry: must skip without ever entering _serialize / withLock.
  now += 5_000;
  const beforeExpiry = await journal.reconcileInterrupted({
    verify: () => ({ status: "needsReview", reason: "should not run" })
  });
  assert.deepEqual(beforeExpiry, []);
  assert.equal(lockCalls, 0, "must not acquire journal lock for active unexpired foreign lease");
  assert.equal((await journal.get("op-foreign-active")).state, OPERATION_STATES.APPLYING);

  // After lease expiry: must acquire the lock and reconcile normally.
  now += 11_000;
  const afterExpiry = await journal.reconcileInterrupted({
    verify: () => ({ status: "needsReview", reason: "lease expired" })
  });
  assert.equal(afterExpiry.length, 1);
  assert.equal(afterExpiry[0].status, "needsReview");
  assert.ok(lockCalls > 0, "must acquire journal lock once foreign lease expires");
  assert.equal((await journal.get("op-foreign-active")).state, OPERATION_STATES.NEEDS_REVIEW);
});

test("#918: standby GC failover succeeds right after 15s lease expiry even with stuck journal lock from disconnected lead GC", async () => {
  const clockBefore = lockClock.now;
  let now = 7_000_000;
  lockClock.now = () => now;
  try {
    const server = createNativeJournalServer({
      gcActionDice: { controllerId: "actor-a", session: "s1", value: 2 }
    });
    server.settingRecords.get(`spycraft2.${OPERATION_JOURNAL_SETTING}`).value = {
      version: 1,
      seq: 1,
      touchSeq: 1,
      entries: {
        "op-mid-write": {
          operationId: "op-mid-write",
          revision: 2,
          eventId: "op-mid-write",
          claimToken: "gm1-claim",
          claimOwner: "gm-1-client",
          leaseExpiresAt: now + 15_000,
          parentId: null,
          kind: "resolve",
          writer: "gm-1",
          state: OPERATION_STATES.APPLYING,
          dependencies: [],
          receipts: [{ stepId: "write-attack-resolution", status: "complete", at: now }],
          workStarted: true,
          workCompleted: false,
          commitOrder: null,
          journalOrder: 1,
          createdAt: now,
          updatedAt: now
        }
      },
      eventIndex: { "op-mid-write": "op-mid-write" }
    };

    // Seed stuck JOURNAL_RESOURCE_LOCK_ID left by disconnected gm-1 on controller actor-a.
    const stuckItem = {
      _id: JOURNAL_RESOURCE_LOCK_ID,
      name: "Spycraft resource transaction",
      type: "gear",
      system: { quantity: 0, weight: 0, carried: false },
      flags: { spycraft2: { resourceLock: { token: "gm1-jlock", userId: "gm-1", started: now } } }
    };
    server.actorRecords.get("actor-a").items.push(structuredClone(stuckItem));

    const standbyWorld = server.makeClientWorld({ userId: "gm-2" });
    standbyWorld.users = {
      activeGM: { id: "gm-2", isGM: true, active: true, isSelf: true },
      get: id =>
        id === "gm-1"
          ? { id: "gm-1", isGM: true, active: false }
          : { id: "gm-2", isGM: true, active: true, isSelf: true },
      [Symbol.iterator]: function* () {
        yield { id: "gm-1", isGM: true, active: false };
        yield { id: "gm-2", isGM: true, active: true, isSelf: true };
      }
    };
    const controller = standbyWorld.actors.get("actor-a");
    noteLock({ ...stuckItem, id: JOURNAL_RESOURCE_LOCK_ID, parent: controller }, now);

    await withFoundryGlobals(standbyWorld, async () => {
      const journal = new OperationJournal({
        store: createWorldJournalStore(standbyWorld),
        world: () => standbyWorld,
        clock: () => now,
        requireLeadGC: true
      });

      // Pre-lease (at +5s): reconcile skips unexpired foreign lease without tripping the stuck journal lock.
      now += 5_000;
      const preLease = await journal.reconcileInterrupted({
        verify: () => ({ status: "complete" })
      });
      assert.deepEqual(preLease, []);
      assert.equal(
        server.actorRecords.get("actor-a").items.length,
        1,
        "stuck journal lock untouched while lease is active"
      );

      // Post-lease (at +16s total, > 15s lease and > 8s JOURNAL_LOCK_QUIET_MS, well under 30s LOCK_QUIET_MS):
      // reconcile clears the abandoned journal lock and completes failover on the first try.
      now += 11_000;
      assert.ok(16_000 >= JOURNAL_LOCK_QUIET_MS);
      const postLease = await journal.reconcileInterrupted({
        verify: () => ({ status: "complete" })
      });
      assert.equal(postLease.length, 1);
      assert.equal(postLease[0].status, "reconciled-complete");
      assert.equal(server.actorRecords.get("actor-a").items.length, 0, "abandoned journal lock cleared and released");
    });
  } finally {
    lockClock.now = clockBefore;
  }
});
