import test from "node:test";
import assert from "node:assert/strict";

import {
  OPERATION_STATES,
  OperationJournal,
  createMemoryJournalStore,
  createWorldJournalStore,
  isValidOperationTransition,
  leadGC,
  isLeadGC
} from "../module/services/operation-journal.mjs";
import { Refusal } from "../module/error-notices.mjs";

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
