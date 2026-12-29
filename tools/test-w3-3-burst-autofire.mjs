/**
 * Focused W3.3 unit tests: Burst & Autofire per-hit damage batching, cover interception pre-computation,
 * Operation Journal per-hit / reverse-order batch Undo, feat exceptions, single ammo charge, and
 * expiring Autofire Mastery team benefit tracking & auto-suggestion (issue #793).
 */
import { rollCombatSnapshot } from "../module/documents/actor/rolls.mjs";
import { setDamageUndo } from "../module/documents/actor/damage-applications.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {
  burstAutofireBatchPlan,
  makeBurstAutofireBatchIds,
  perHitBatchEvaluation
} from "../module/rules/burst-autofire-batch.mjs";
import { coverInterceptionPlan, coveredAttackOutcome } from "../module/rules/cover-interception.mjs";
import {
  batchDamageHits,
  batchUndoRecords,
  applyJournaledHitBatch,
  rollDamageBatch,
  undoJournaledHitBatch
} from "../module/apps/damage-application.mjs";
import { coverInterceptionSummary } from "../module/apps/cover-interception.mjs";
import { spendWeaponShots } from "../module/apps/ammunition-use.mjs";
import {
  activeAutofireMasteryBenefits,
  autofireMasteryTiming,
  autofireMasteryActive,
  autofireMasterySuggestion
} from "../module/apps/autofire.mjs";
import { OperationJournal, createMemoryJournalStore } from "../module/services/operation-journal.mjs";
import { fakeChatMessage } from "./lib/fake-foundry.mjs";

const makeAttackCheck = ({
  total = 24,
  fireAction = { action: "autofire", volleys: 4, shots: 12, error: 2 },
  fireMode = "auto",
  attackAction = "autofire",
  defense = 14,
  hits = null,
  cover = null,
  criticalSuccess = false,
  error = 3,
  recoilPenalty = -2,
  operationId = "op-atk-1"
} = {}) => ({
  checkKind: "attack",
  actorUuid: "Actor.attacker",
  weaponUuid: "Actor.attacker.Item.rifle",
  effectiveTotal: total,
  rawTotal: total,
  naturalDie: 19,
  error,
  threat: 19,
  successConfirmed: true,
  criticalSuccess,
  attackContext: {
    operationId,
    ranged: true,
    fireAction,
    fireMode,
    attackAction,
    recoilPenalty,
    targetActorUuid: "Actor.target"
  },
  attackResolution: {
    hit: true,
    ...(hits !== null ? { hits } : {}),
    total,
    defense: defense + (cover?.bonus ?? 0),
    targetUuid: "Actor.target",
    cover
  }
});

test("W3.3: Burst vs Autofire base rules, Sneak Attack eligibility, recoil/error validation, and no Defense re-prompt", () => {
  const autoCheck = makeAttackCheck({
    total: 26,
    defense: 14,
    fireAction: { action: "autofire", volleys: 5, shots: 15, error: 2 },
    error: 3,
    recoilPenalty: -2
  });
  const autoPlan = burstAutofireBatchPlan(autoCheck, { shotsRemaining: 20 });
  assert.equal(autoPlan.isAutofire, true);
  assert.equal(autoPlan.sneakAttackEligible, false, "Autofire is never Sneak Attack eligible");
  assert.equal(autoPlan.potentialHits, 4, "1 + floor((26-14)/4) = 4 hits without re-prompting Defense");
  assert.equal(autoPlan.directHits, 4);
  assert.equal(autoPlan.interceptedHits, 0);
  assert.equal(autoPlan.shotsCharged, 15);
  assert.equal(autoPlan.recoilPenalty, -2);
  assert.equal(autoPlan.errorValid, true);
  assert.equal(autoPlan.rollLabel, "Roll damage for 4 hits");

  // Base Autofire refuses < 6 shots or > 10 volleys.
  assert.throws(
    () =>
      burstAutofireBatchPlan(makeAttackCheck({ fireAction: { action: "autofire", volleys: 1, shots: 3, error: 2 } }), {
        shotsRemaining: 5
      }),
    /6 or more shots/
  );
  assert.throws(
    () =>
      burstAutofireBatchPlan(
        makeAttackCheck({ fireAction: { action: "autofire", volleys: 11, shots: 33, error: 2 } }),
        { shotsRemaining: 40 }
      ),
    /1 to 10 volleys/
  );

  // Burst remains Sneak Attack eligible and computes 1 / 2 (+5) / 3 (+10) hits.
  const burstCheck = makeAttackCheck({
    total: 24,
    defense: 14,
    fireAction: { action: "burst", shots: 3, error: 1 },
    fireMode: "burst",
    attackAction: "standard",
    error: 2,
    criticalSuccess: true
  });
  const burstPlan = burstAutofireBatchPlan(burstCheck, { shotsRemaining: 10 });
  assert.equal(burstPlan.isBurst, true);
  assert.equal(burstPlan.sneakAttackEligible, true, "Burst remains Sneak Attack eligible");
  assert.equal(burstPlan.potentialHits, 3);
  assert.equal(burstPlan.criticalHitIndex, 1, "critical applies to first hit only (p.355)");
  assert.deepEqual(
    burstPlan.hits.map(h => h.critical),
    [true, false, false]
  );
});

test("W3.3: Preserves Rock and Roll, Autofire Supremacy, Flamethrower Basics, and Steel Rain exceptions", () => {
  // Rock and Roll: 2 shots/volley and > 10 volleys allowed.
  const rrPlan = burstAutofireBatchPlan(
    makeAttackCheck({
      total: 40,
      defense: 12,
      fireAction: { action: "autofire", volleys: 12, shots: 24, error: 2 }
    }),
    { feats: ["Rock and Roll"], shotsRemaining: 24 }
  );
  assert.equal(rrPlan.shotsCharged, 24);
  assert.equal(rrPlan.potentialHits, 8, "1 + floor(28/4) = 8");

  // Autofire Supremacy: 1 extra hit per 3 over Defense instead of 4.
  const supPlan = burstAutofireBatchPlan(
    makeAttackCheck({
      total: 27,
      defense: 15,
      fireAction: { action: "autofire", volleys: 10, shots: 30, error: 2 }
    }),
    { feats: ["Autofire Supremacy"], shotsRemaining: 30 }
  );
  assert.equal(supPlan.potentialHits, 5, "1 + floor(12/3) = 5 hits with Autofire Supremacy");

  // Flamethrower Basics: half shots rounded up, shots left count double.
  const flamePlan = burstAutofireBatchPlan(
    makeAttackCheck({
      total: 22,
      defense: 14,
      fireAction: { action: "autofire", volleys: 3, shots: 5, error: 2 }
    }),
    {
      feats: ["Flamethrower Basics"],
      weapon: { system: { weaponCategory: "flamethrower" } },
      shotsRemaining: 5
    }
  );
  assert.equal(flamePlan.shotsCharged, 5);
  assert.equal(flamePlan.potentialHits, 3);

  // Steel Rain: hurled weapon without BLS allows Burst; without Steel Rain the same hurled weapon is refused.
  const hurledCheck = makeAttackCheck({
    total: 20,
    defense: 14,
    fireAction: { action: "burst", shots: 3, error: 1 },
    fireMode: "burst",
    attackAction: "standard"
  });
  const hurledWeapon = { system: { proficiency: "hurled", qualities: "" } };
  const rainPlan = burstAutofireBatchPlan(hurledCheck, {
    feats: ["Steel Rain"],
    weapon: hurledWeapon,
    shotsRemaining: 3
  });
  assert.equal(rainPlan.potentialHits, 2);
  assert.equal(rainPlan.shotsCharged, 3);
  assert.throws(
    () => burstAutofireBatchPlan(hurledCheck, { feats: [], weapon: hurledWeapon, shotsRemaining: 3 }),
    /needs a firearm/
  );
});

test("W3.3: Pre-computes potential, direct, and intercepted hits preserving coverInterceptionBasis & coverInterceptionPlan", () => {
  const check = makeAttackCheck({
    total: 23,
    defense: 12,
    cover: { grade: 2, label: "Half", bonus: 4 },
    fireAction: { action: "burst", shots: 3, error: 1 },
    fireMode: "burst",
    attackAction: "standard",
    criticalSuccess: true
  });
  const plan = burstAutofireBatchPlan(check, {
    attackUuid: "ChatMessage.atk-cover",
    targetUuid: "Actor.target"
  });
  // Uncovered (12): margin 11 -> 3 potential hits. Covered (16): margin 7 -> 2 direct hits, 1 intercepted.
  // Verified without passing redundant coverGrade/coverBonus overrides.
  assert.equal(plan.potentialHits, 3);
  assert.equal(plan.directHits, 2);
  assert.equal(plan.interceptedHits, 1);
  assert.ok(plan.basis, "coverInterceptionBasis is preserved");
  assert.deepEqual(
    plan.hits.map(h => [h.hitIndex, h.direct, h.intercepted, h.coverMargin]),
    [
      [1, true, false, 7],
      [2, true, false, 7],
      [3, false, true, 11]
    ]
  );
  assert.match(coverInterceptionSummary(plan.basis), /3 potential \(2 direct, 1 intercepted/);

  // Frozen original damage rows validate cleanly against coverInterceptionPlan & coveredAttackOutcome.
  const record = coverInterceptionPlan(
    plan.basis,
    [
      { damageUuid: "ChatMessage.d1", originalDamage: 12, result: "direct", remainingDamage: 12, note: "" },
      { damageUuid: "ChatMessage.d2", originalDamage: 9, result: "direct", remainingDamage: 9, note: "" },
      {
        damageUuid: "ChatMessage.d3",
        originalDamage: 11,
        result: "penetrated",
        remainingDamage: 4,
        note: "Cover failed save"
      }
    ],
    { id: "cover-1", confirmed: true }
  );
  const outcome = coveredAttackOutcome(record);
  assert.equal(outcome.hits, 3);
  assert.deepEqual(
    outcome.damage.map(d => [d.amount, d.direct]),
    [
      [12, true],
      [9, true],
      [4, false]
    ]
  );
});

test("W3.3: Per-hit DR, massive damage, standard NPC Damage save DC, boost limit, and critical on hit 1 only", () => {
  // Special character: DR 4 applied independently to each hit; hit 1 critical -> wounds; hits 2-3 -> vitality.
  // Summed damage would be 30+ (massive), but each individual hit is < 25 except hit 2 (30 - 4 = 26 -> massive DC 13).
  const special = perHitBatchEvaluation(
    [
      { hitIndex: 1, damage: 10, critical: true, coverMargin: 8 },
      { hitIndex: 2, damage: 30, critical: true, coverMargin: 8 },
      { hitIndex: 3, damage: 3, critical: true, coverMargin: 8 }
    ],
    { isSpecial: true, vitality: 40, wounds: 12, woundsMax: 12, dr: 4, critical: true, criticalDice: 2 }
  );
  assert.equal(special.perHit[0].critical, true);
  assert.equal(special.perHit[0].net, 6);
  assert.equal(special.perHit[0].woundLoss, 6, "hit 1 critical goes straight to wounds");
  assert.equal(special.perHit[0].vitalityLoss, 0);
  assert.equal(special.perHit[0].massive, null);
  assert.equal(special.perHit[0].boostLimit, 1);

  assert.equal(special.perHit[1].critical, false, "hit 2 is NOT critical (p.355)");
  assert.equal(special.perHit[1].net, 26);
  assert.equal(special.perHit[1].vitalityLoss, 26);
  assert.equal(special.perHit[1].woundLoss, 0);
  assert.equal(special.perHit[1].massive?.dc, 13, "hit 2 net 26 triggers massive damage DC 13 independently");

  assert.equal(special.perHit[2].stopped, true, "hit 3 (3 vs DR 4) stopped independently");
  assert.equal(special.perHit[2].bruise, 1);

  // Standard NPC: per-hit DR and accumulating Damage save DC (10 + floor(accumulated/2)); criticalDice on hit 1 only.
  const std = perHitBatchEvaluation(
    [
      { hitIndex: 1, damage: 12, critical: true },
      { hitIndex: 2, damage: 10, critical: true }
    ],
    { isSpecial: false, accumulatedDamage: 0, dr: 2, critical: true, criticalDice: 2 }
  );
  assert.equal(std.perHit[0].net, 10);
  assert.equal(std.perHit[0].damageSaveDC, 15, "10 + floor(10/2) = 15");
  assert.equal(std.perHit[0].criticalDice, 2);
  assert.equal(std.perHit[1].net, 8);
  assert.equal(std.perHit[1].damageSaveDC, 19, "10 + floor(18/2) = 19");
  assert.equal(std.perHit[1].criticalDice, 0, "hit 2 has no extra critical failed saves");
});

test("W3.3: rollDamageBatch rolls N independent hits keyed by distinct per-hit eventIds in OperationJournal", async () => {
  const store = createMemoryJournalStore();
  const journal = new OperationJournal({ store });
  const rolledCalls = [];
  const attacker = {
    uuid: "Actor.attacker",
    system: { activeFeatNames: [] },
    flags: { spycraft2: { attackDamageHits: {} } },
    async rollDamage(weapon, opts) {
      rolledCalls.push({ weapon, opts });
      return fakeChatMessage({ id: `dmg-${rolledCalls.length}`, uuid: `ChatMessage.dmg-${rolledCalls.length}` });
    }
  };
  const weapon = { id: "rifle", uuid: "Actor.attacker.Item.rifle", system: { damage: "2d6", qualities: "" } };
  const attackMessage = {
    id: "atk-batch-1",
    uuid: "ChatMessage.atk-batch-1",
    flags: {
      spycraft2: makeAttackCheck({
        total: 24,
        defense: 14,
        fireAction: { action: "autofire", volleys: 3, shots: 9, error: 2 },
        criticalSuccess: true,
        operationId: "op-batch-test"
      })
    }
  };

  const res = await rollDamageBatch(attackMessage, attacker, weapon, { journal, quick: true });
  assert.equal(res.status, "complete");
  assert.equal(res.rolledCards.length, 3, "3 independent damage rolls created");
  assert.equal(res.perHitOperations.length, 3);
  const eventIds = new Set(res.perHitOperations.map(op => op.eventId));
  assert.equal(eventIds.size, 3, "every hit has a distinct per-hit eventId");
  assert.deepEqual(
    res.perHitOperations.map(op => op.critical),
    [true, false, false],
    "critical on hit 1 only"
  );
  assert.ok(
    rolledCalls.every(call => call.opts.includeSneakAttack === false),
    "Autofire never includes Sneak Attack"
  );
  // Every hit entry is persisted in OperationJournal and findable by its distinct eventId.
  for (const op of res.perHitOperations) {
    const found = await journal.findByEventId(op.eventId);
    assert.equal(found?.operationId, op.operationId);
    assert.equal(found?.parentId, res.batchOperationId);
    assert.equal(found?.state, "complete");
  }
});

test("W3.3: Single ammo charge per committed declaration (idempotent declarationId receipt)", async () => {
  const item = {
    type: "weapon",
    name: "Assault Rifle",
    parent: { id: "actor-1" },
    system: { ammo: "30M3", shotsLoaded: 30, shotsSpare: 60 },
    flags: { spycraft2: {} },
    async update(patch) {
      if ("system.shotsLoaded" in patch) this.system.shotsLoaded = patch["system.shotsLoaded"];
      if ("system.shotsSpare" in patch) this.system.shotsSpare = patch["system.shotsSpare"];
      for (const [k, v] of Object.entries(patch)) {
        if (k.startsWith("flags.spycraft2.mobAmmoReceipts.")) {
          this.flags.spycraft2.mobAmmoReceipts ??= {};
          this.flags.spycraft2.mobAmmoReceipts[k.slice("flags.spycraft2.mobAmmoReceipts.".length)] = v;
        }
      }
    }
  };
  const first = await spendWeaponShots(item, 9, { declarationId: "Scene.s1.ChatMessage.decl-auto-1" });
  assert.equal(first?.shotsLoaded, 21);
  assert.equal(item.system.shotsLoaded, 21);
  // Retrying the same committed UUID-shaped declaration does NOT deduct shots a second time.
  const duplicate = await spendWeaponShots(item, 9, { declarationId: "Scene.s1.ChatMessage.decl-auto-1" });
  assert.equal(duplicate, null);
  assert.equal(item.system.shotsLoaded, 21);
});

test("W3.3: Autofire Mastery expiring 1-full-round team benefit tracking and teammate auto-suggestion", () => {
  const combat = { id: "combat-1", started: true, round: 2, turn: 1 };
  const messages = [
    {
      flags: {
        spycraft2: {
          actorUuid: "Actor.shooter",
          autofireMastery: {
            sourceActorUuid: "Actor.shooter",
            sourceName: "Agent Vance",
            sourceDisposition: 1,
            targetUuid: "Actor.enemy",
            targetName: "Guard 1",
            combatId: "combat-1",
            round: 2,
            turn: 1,
            expiresRound: 3,
            expiresTurn: 1,
            bonus: 2
          }
        }
      }
    }
  ];

  // Active later in round 2 and at round 3 turn 0 (before shooter's turn 1).
  assert.equal(
    autofireMasteryActive(messages[0].flags.spycraft2.autofireMastery, { ...combat, round: 2, turn: 3 }),
    true
  );
  assert.equal(
    autofireMasteryActive(messages[0].flags.spycraft2.autofireMastery, { ...combat, round: 3, turn: 0 }),
    true
  );
  // Expires when shooter's turn arrives in round 3 (turn 1) or later rounds.
  assert.equal(
    autofireMasteryActive(messages[0].flags.spycraft2.autofireMastery, { ...combat, round: 3, turn: 1 }),
    false
  );
  assert.equal(
    autofireMasteryActive(messages[0].flags.spycraft2.autofireMastery, { ...combat, round: 4, turn: 0 }),
    false
  );

  // Teammate gets +2 suggestion on ranged attack against marked enemy; shooter itself does not; melee does not.
  const teammate = { uuid: "Actor.teammate", type: "agent" };
  const shooter = { uuid: "Actor.shooter", type: "agent" };
  const enemy = { uuid: "Actor.otherEnemy", type: "npc", token: { disposition: -1 } };

  const suggestion = autofireMasterySuggestion(messages, {
    attacker: teammate,
    targetUuid: "Actor.enemy",
    combat: { ...combat, round: 3, turn: 0 },
    ranged: true
  });
  assert.equal(suggestion?.eligible, true);
  assert.equal(suggestion?.bonus, 2);
  assert.match(suggestion?.label ?? "", /Agent Vance/);

  assert.equal(
    autofireMasterySuggestion(messages, { attacker: shooter, targetUuid: "Actor.enemy", combat, ranged: true }),
    null,
    "shooter cannot claim own teammate bonus"
  );
  assert.equal(
    autofireMasterySuggestion(messages, { attacker: teammate, targetUuid: "Actor.enemy", combat, ranged: false }),
    null,
    "melee attacks do not receive ranged Autofire Mastery bonus"
  );
  assert.equal(
    autofireMasterySuggestion(messages, { attacker: enemy, targetUuid: "Actor.enemy", combat, ranged: true }),
    null,
    "hostile faction is not a teammate"
  );
  assert.equal(
    autofireMasterySuggestion(messages, {
      attacker: teammate,
      targetUuid: "",
      combat: { ...combat, round: 3, turn: 0 },
      ranged: true,
      requireTarget: true
    }),
    null,
    "untargeted attack never receives Autofire Mastery modifier without matching target"
  );
  assert.equal(
    autofireMasterySuggestion(messages, {
      attacker: teammate,
      targetUuid: "Actor.differentEnemy",
      combat: { ...combat, round: 3, turn: 0 },
      ranged: true,
      requireTarget: true
    }),
    null,
    "changed/different target does not receive Autofire Mastery modifier"
  );
  assert.equal(
    activeAutofireMasteryBenefits(messages, {
      attackerUuid: "Actor.teammate",
      targetUuid: "Actor.enemy",
      combat: { ...combat, round: 3, turn: 1 },
      ranged: true
    }).length,
    0,
    "expired benefit is not suggested"
  );
});

test("W3.3: Cancelled damage rolls, failed child apply, and shared-journal roll-then-apply integration", async () => {
  const store = createMemoryJournalStore();
  const journal = new OperationJournal({ store });
  const weapon = { id: "rifle", uuid: "Actor.attacker.Item.rifle", system: { damage: "2d6", qualities: "" } };
  const attackMessage = {
    id: "atk-cancel-1",
    uuid: "ChatMessage.atk-cancel-1",
    flags: {
      spycraft2: makeAttackCheck({
        total: 24,
        defense: 14,
        fireAction: { action: "autofire", volleys: 3, shots: 9, error: 2 },
        criticalSuccess: true,
        operationId: "op-cancel-test"
      })
    }
  };

  // 1) Cancellation on hit 1 declines cleanly and leaves hit 1 retryable.
  let attempt = 0;
  const attacker = {
    uuid: "Actor.attacker",
    system: { activeFeatNames: [] },
    flags: { spycraft2: { attackDamageHits: {} } },
    async rollDamage() {
      attempt++;
      if (attempt === 1) return null; // cancel hit 1 on first try
      if (attempt === 3) return null; // cancel hit 2 on second try
      return { id: `dmg-${attempt}`, uuid: `ChatMessage.dmg-${attempt}` };
    }
  };
  const cancelFirst = await rollDamageBatch(attackMessage, attacker, weapon, { journal, quick: false });
  assert.equal(cancelFirst.status, "declined");
  assert.equal(cancelFirst.rolledCards.length, 0);

  // 2) Retry succeeds on hit 1, cancels on hit 2 -> interrupted, NOT complete, with only 1 card recorded.
  const cancelSecond = await rollDamageBatch(attackMessage, attacker, weapon, { journal, quick: false });
  assert.equal(cancelSecond.status, "interrupted");
  assert.equal(cancelSecond.rolledCards.length, 1);

  // 3) Full roll-then-apply through the SAME OperationJournal using rollDamageBatch().perHitOperations:
  //    apply-phase IDs never collide with roll-phase IDs, so every applyHit executes once.
  const sharedJournal = new OperationJournal({ store: createMemoryJournalStore() });
  let rollSeq = 0;
  const okAttacker = {
    uuid: "Actor.attacker",
    system: { activeFeatNames: [] },
    flags: { spycraft2: { attackDamageHits: {} } },
    async rollDamage() {
      rollSeq++;
      return { id: `shared-dmg-${rollSeq}`, uuid: `ChatMessage.shared-dmg-${rollSeq}` };
    }
  };
  const rolled = await rollDamageBatch(attackMessage, okAttacker, weapon, { journal: sharedJournal, quick: true });
  assert.equal(rolled.status, "complete");
  assert.equal(rolled.perHitOperations.length, 3);

  const appliedHits = [];
  const applied = await applyJournaledHitBatch(
    rolled.perHitOperations.map((op, idx) => ({ ...op, damage: 7 + idx })),
    {
      journal: sharedJournal,
      attackKey: "op-cancel-test",
      applyHit: async entry => {
        appliedHits.push(entry.hitIndex);
        return { applied: entry.damage };
      }
    }
  );
  assert.equal(applied.status, "complete");
  assert.deepEqual(appliedHits, [1, 2, 3], "all 3 hits applied without colliding with roll-phase eventIds");

  // 4) Failed 2nd of 3 apply operations stops and marks parent interrupted with only 1 committed result.
  const failJournal = new OperationJournal({ store: createMemoryJournalStore() });
  const partialApply = await applyJournaledHitBatch(
    [
      { hitIndex: 1, damage: 6 },
      { hitIndex: 2, damage: 8 },
      { hitIndex: 3, damage: 5 }
    ],
    {
      journal: failJournal,
      attackKey: "atk-fail-apply",
      applyHit: async entry => {
        if (entry.hitIndex === 2) throw new Error("Target locked");
        return { applied: entry.damage };
      }
    }
  );
  assert.equal(partialApply.status, "interrupted");
  assert.equal(partialApply.results.length, 1, "only the 1 committed hit is counted in results");

  // 5) Two independent attacks applied through the SAME journal without explicit attackKey get distinct child IDs.
  const multiJournal = new OperationJournal({ store: createMemoryJournalStore() });
  const calls = [];
  const firstBatch = await applyJournaledHitBatch([{ hitIndex: 1, damage: 5 }], {
    journal: multiJournal,
    batchOperationId: "batch-attack-A",
    applyHit: async e => {
      calls.push(`A:${e.hitIndex}`);
      return true;
    }
  });
  const secondBatch = await applyJournaledHitBatch([{ hitIndex: 1, damage: 7 }], {
    journal: multiJournal,
    batchOperationId: "batch-attack-B",
    applyHit: async e => {
      calls.push(`B:${e.hitIndex}`);
      return true;
    }
  });
  assert.equal(firstBatch.status, "complete");
  assert.equal(secondBatch.status, "complete");
  assert.deepEqual(calls, ["A:1", "B:1"], "independent attacks never collide on apply child IDs");

  // 6) Settled Autofire Supremacy hit count is preserved even if feat is lost before batch planning.
  const settledSupremacy = makeAttackCheck({
    total: 27,
    defense: 15,
    fireAction: { action: "autofire", volleys: 10, shots: 30, error: 2 }
  });
  settledSupremacy.attackResolution.hits = 5;
  const preserved = burstAutofireBatchPlan(settledSupremacy, { feats: [] });
  assert.equal(preserved.potentialHits, 5, "already settled hit count is preserved even after feat changes");

  // 7) Initiative reordering & unknown affiliation fail-closed for Autofire Mastery.
  const reorderedBenefit = {
    sourceActorUuid: "Actor.shooter",
    sourceCombatantId: "comb-shooter",
    sourceDisposition: 1,
    targetUuid: "Actor.enemy",
    combatId: "c-order",
    round: 2,
    turn: 2,
    expiresRound: 3,
    expiresTurn: 2
  };
  const removedEarlier = {
    id: "c-order",
    started: true,
    round: 3,
    turn: 1,
    turns: [
      { id: "comb-other", actor: { uuid: "Actor.other" }, token: { disposition: 1 } },
      { id: "comb-shooter", actor: { uuid: "Actor.shooter" }, token: { disposition: 1 } }
    ]
  };
  assert.equal(
    autofireMasteryActive(reorderedBenefit, removedEarlier),
    false,
    "expires when shooter's turn arrives at shifted index 1 after earlier combatant removal"
  );
  const unknownNpc = { uuid: "Actor.unknownNpc", type: "npc" };
  assert.equal(
    autofireMasterySuggestion(
      [{ flags: { spycraft2: { actorUuid: "Actor.shooter", autofireMastery: reorderedBenefit } } }],
      {
        attacker: unknownNpc,
        targetUuid: "Actor.enemy",
        combat: { ...removedEarlier, round: 2, turn: 2 },
        ranged: true
      }
    ),
    null,
    "unknown attacker affiliation fails closed"
  );

  // 8) Same-round initiative reordering, out-of-turn anchorCombatantId, duplicate actorUuid, and { attacker } self-exclusion.
  assert.equal(
    autofireMasteryActive(reorderedBenefit, {
      id: "c-order",
      started: true,
      round: 2,
      turn: 1,
      turns: [
        { id: "comb-other", actor: { uuid: "Actor.other" } },
        { id: "comb-shooter", actor: { uuid: "Actor.shooter" } }
      ]
    }),
    true,
    "same-round removal of earlier combatant shifting turn index down keeps active benefit intact"
  );
  assert.equal(
    autofireMasteryActive(reorderedBenefit, {
      id: "c-order",
      started: true,
      round: 2,
      turn: 2,
      turns: [
        { id: "comb-other", actor: { uuid: "Actor.other" } },
        { id: "comb-a", actor: { uuid: "Actor.a" } },
        { id: "comb-b", actor: { uuid: "Actor.b" } },
        { id: "comb-shooter", actor: { uuid: "Actor.shooter" } }
      ]
    }),
    true,
    "same-round initiative shift does not drop an active benefit mid-round"
  );
  const liveCombat = { round: 2, turn: 1, combatant: { id: "comb-turn-holder" } };
  const attackTime = rollCombatSnapshot({ ...liveCombat, combatantId: "comb-shooter" }, liveCombat, "attack");
  liveCombat.turn++;
  liveCombat.combatant = { id: "comb-shooter" };
  const outOfTurnBenefit = {
    sourceActorUuid: "Actor.shooter",
    ...autofireMasteryTiming(attackTime),
    sourceDisposition: 1,
    targetUuid: "Actor.enemy",
    combatId: "c-order"
  };
  assert.equal(
    autofireMasteryActive(outOfTurnBenefit, {
      id: "c-order",
      started: true,
      round: 3,
      turn: 1,
      turns: [{ id: "other" }, { id: "next" }, { id: "comb-shooter" }]
    }),
    false,
    "a removed anchor expires at its recorded turn, not the later shooter turn"
  );
  assert.equal(
    autofireMasteryActive(outOfTurnBenefit, {
      id: "c-order",
      started: true,
      round: 3,
      turn: 1,
      turns: [
        { id: "comb-other", actor: { uuid: "Actor.other" } },
        { id: "comb-turn-holder", actor: { uuid: "Actor.holder" } },
        { id: "comb-shooter", actor: { uuid: "Actor.shooter" } }
      ]
    }),
    false,
    "out-of-turn benefit expires when the granting anchor turn returns in round+1"
  );
  assert.equal(
    autofireMasteryActive(reorderedBenefit, {
      id: "c-order",
      started: true,
      round: 3,
      turn: 1,
      turns: [
        { id: "comb-clone", actor: { uuid: "Actor.shooter" } },
        { id: "comb-other", actor: { uuid: "Actor.other" } },
        { id: "comb-shooter", actor: { uuid: "Actor.shooter" } }
      ]
    }),
    true,
    "sourceCombatantId matches exact combatant at index 2 rather than earlier duplicate actorUuid"
  );
  assert.equal(
    activeAutofireMasteryBenefits(
      [{ flags: { spycraft2: { actorUuid: "Actor.shooter", autofireMastery: reorderedBenefit } } }],
      {
        attacker: { uuid: "Actor.shooter", type: "agent" },
        targetUuid: "Actor.enemy",
        combat: { id: "c-order", started: true, round: 2, turn: 2 },
        ranged: true
      }
    ).length,
    0,
    "activeAutofireMasteryBenefits excludes shooter even when passed { attacker } without attackerUuid"
  );

  // 9) coverAwaiting batching without attackResolution, rollDamageBatch settled-hit preservation,
  //    Burst hit-1 dialog preservation, and resuming remaining hits after partial cancellation on the SAME journal.
  const coverBasisCheck = makeAttackCheck({
    total: 23,
    defense: 12,
    cover: { grade: 2, label: "Half", bonus: 4 },
    fireAction: { action: "burst", shots: 3, error: 1 },
    fireMode: "burst",
    attackAction: "standard"
  });
  const frozenBasis = burstAutofireBatchPlan(coverBasisCheck, {
    attackUuid: "ChatMessage.cover-only",
    targetUuid: "Actor.target"
  }).basis;
  const coverOnlyMsg = {
    id: "cover-only",
    uuid: "ChatMessage.cover-only",
    flags: {
      spycraft2: {
        ...coverBasisCheck,
        attackResolution: null,
        coverAwaiting: { version: 1, id: "cov-1", basis: frozenBasis }
      }
    }
  };
  const coverOptions = [];
  const coverAttacker = {
    uuid: "Actor.attacker",
    system: { activeFeatNames: [] },
    flags: { spycraft2: { attackDamageHits: {} } },
    async rollDamage(_weapon, opts) {
      const covSeq = coverOptions.push(opts);
      return { id: `cov-dmg-${covSeq}`, uuid: `ChatMessage.cov-dmg-${covSeq}` };
    }
  };
  const previousGame = globalThis.game;
  globalThis.game = { messages: [] };
  try {
    for (const shiftKey of [false, true]) {
      coverOptions.length = 0;
      const coverBatch = await rollDamageBatch(coverOnlyMsg, coverAttacker, weapon, {
        journal: new OperationJournal({ store: createMemoryJournalStore() }),
        event: { shiftKey }
      });
      assert.deepEqual(
        coverOptions.map(o => o.quick),
        [shiftKey, shiftKey, shiftKey]
      );
      assert.equal(coverBatch.status, "complete");
      assert.equal(coverBatch.plan.potentialHits, 3);
      assert.equal(coverBatch.plan.directHits, 2);
      assert.equal(coverBatch.plan.interceptedHits, 1);
      assert.equal(coverBatch.rolledCards.length, 3);
      assert.deepEqual(
        coverOptions.map(opts => opts.disallowSneakAttack),
        [undefined, true, true]
      );
    }
  } finally {
    globalThis.game = previousGame;
  }

  // Burst normal click (!quick) preserves undefined includeSneakAttack on hit 1 so damage dialog opens,
  // while setting includeSneakAttack: false on hits 2..N.
  const burstSeenOpts = [];
  const burstAttacker = {
    uuid: "Actor.attacker",
    system: { activeFeatNames: [] },
    flags: { spycraft2: { attackDamageHits: {} } },
    async rollDamage(_w, opts) {
      burstSeenOpts.push(opts);
      return { id: `b-${burstSeenOpts.length}`, uuid: `ChatMessage.b-${burstSeenOpts.length}` };
    }
  };
  const burstMsg = {
    id: "burst-dlg",
    uuid: "ChatMessage.burst-dlg",
    flags: {
      spycraft2: makeAttackCheck({
        total: 24,
        defense: 14,
        fireAction: { action: "burst", shots: 3, error: 1 },
        fireMode: "burst",
        attackAction: "standard",
        operationId: "op-burst-dlg"
      })
    }
  };
  const burstRes = await rollDamageBatch(burstMsg, burstAttacker, weapon, {
    journal: new OperationJournal({ store: createMemoryJournalStore() }),
    quick: false
  });
  assert.equal(burstRes.status, "complete");
  assert.equal(burstSeenOpts[0].includeSneakAttack, undefined, "Burst hit 1 preserves damage dialog");
  assert.equal(burstSeenOpts[0].disallowSneakAttack, undefined, "Burst hit 1 allows Sneak Attack");
  assert.equal(burstSeenOpts[1].disallowSneakAttack, true, "Burst hit 2 disallows Sneak Attack");
  assert.equal(
    burstSeenOpts[1].includeSneakAttack,
    undefined,
    "Burst hit 2 preserves non-Sneak-Attack damage choices on normal click"
  );

  // rollDamageBatch preserves settled Autofire Supremacy hit count (5) even when live feats list is empty.
  const supMsg = {
    id: "sup-settled",
    uuid: "ChatMessage.sup-settled",
    flags: {
      spycraft2: makeAttackCheck({
        total: 27,
        defense: 15,
        hits: 5,
        fireAction: { action: "autofire", volleys: 10, shots: 30, error: 2 },
        operationId: "op-sup-settled"
      })
    }
  };
  let supSeq = 0;
  const supAttacker = {
    uuid: "Actor.attacker",
    system: { activeFeatNames: [] },
    flags: { spycraft2: { attackDamageHits: {} } },
    async rollDamage() {
      supSeq++;
      return { id: `sup-dmg-${supSeq}`, uuid: `ChatMessage.sup-dmg-${supSeq}` };
    }
  };
  const supBatch = await rollDamageBatch(supMsg, supAttacker, weapon, {
    journal: new OperationJournal({ store: createMemoryJournalStore() }),
    quick: true
  });
  assert.equal(supBatch.status, "complete");
  assert.equal(supBatch.rolledCards.length, 5, "rollDamageBatch preserves all 5 settled hits");

  // Resume rollDamageBatch on the SAME journal after hit 1 rolled and hit 2 was cancelled:
  // continuation parent completes and rolls only remaining hits 2 and 3.
  const resumeJournal = new OperationJournal({ store: createMemoryJournalStore() });
  const slots = [];
  let cancelOnce = true;
  const resumeAttacker = {
    uuid: "Actor.attacker",
    system: { activeFeatNames: [] },
    flags: { spycraft2: { attackDamageHits: { "atk-resume": { legacyUsed: 0, slots } } } },
    async rollDamage(_w, opts) {
      if (opts.sourceAttack.hitIndex === 2 && cancelOnce) {
        cancelOnce = false;
        return null;
      }
      const id = `res-${opts.sourceAttack.hitIndex}`;
      slots.push({ claimId: `c-${opts.sourceAttack.hitIndex}`, index: opts.sourceAttack.hitIndex, state: "posted" });
      return { id, uuid: `ChatMessage.${id}` };
    }
  };
  const resumeMsg = {
    id: "atk-resume",
    uuid: "ChatMessage.atk-resume",
    flags: {
      spycraft2: makeAttackCheck({
        total: 24,
        defense: 14,
        fireAction: { action: "autofire", volleys: 3, shots: 9, error: 2 },
        operationId: "op-resume"
      })
    }
  };
  const interrupted = await rollDamageBatch(resumeMsg, resumeAttacker, weapon, {
    journal: resumeJournal,
    quick: false
  });
  assert.equal(interrupted.status, "interrupted");
  assert.equal(interrupted.rolledCards.length, 1);

  const resumed = await rollDamageBatch(resumeMsg, resumeAttacker, weapon, {
    journal: resumeJournal,
    quick: false
  });
  assert.equal(resumed.status, "complete");
  assert.deepEqual(
    resumed.perHitOperations.map(op => op.hitIndex),
    [2, 3],
    "resuming on the same journal after partial cancellation rolls hits 2 and 3 cleanly"
  );

  // A cancellation at the very last hit still resumes through the original batch.
  for (const msg of [resumeMsg, coverOnlyMsg]) {
    const journal = new OperationJournal({ store: createMemoryJournalStore() });
    const posted = [];
    let cancelled = false;
    const actor = {
      ...resumeAttacker,
      flags: { spycraft2: { attackDamageHits: { [msg.id]: { legacyUsed: 0, slots: posted } } } },
      async rollDamage(_weapon, opts) {
        const index = opts.sourceAttack.hitIndex;
        if (index === 3 && !cancelled) {
          cancelled = true;
          return null;
        }
        if (index === 3) assert.equal(opts.disallowSneakAttack, true);
        posted.push({ claimId: "claim-" + index, index, state: "posted" });
        return { id: "card-" + index, uuid: "ChatMessage.card-" + index };
      }
    };
    const partial = await rollDamageBatch(msg, actor, weapon, { journal, quick: false });
    assert.equal(partial.status, "interrupted");
    const last = await rollDamageBatch(msg, actor, weapon, { journal, quick: false, count: 1 });
    assert.equal(last.status, "complete");
    assert.deepEqual(
      last.perHitOperations.map(op => op.hitIndex),
      [3]
    );
    assert.equal((await journal.get(last.perHitOperations[0].operationId)).state, "complete");
  }

  // 10) Settled attacks stay rollable when Rock and Roll is lost, and settled hit counts never inflate
  //     when Autofire Supremacy is gained after resolution.
  const settledRR = makeAttackCheck({
    total: 40,
    defense: 12,
    hits: 8,
    fireAction: { action: "autofire", volleys: 12, shots: 24, error: 2 }
  });
  const rrAfterLoss = burstAutofireBatchPlan(settledRR, { feats: [] });
  assert.equal(rrAfterLoss.potentialHits, 8, "already-settled 12-volley Rock and Roll attack remains rollable");

  const settledFour = makeAttackCheck({
    total: 27,
    defense: 15,
    hits: 4,
    fireAction: { action: "autofire", volleys: 10, shots: 30, error: 2 }
  });
  const afterGain = burstAutofireBatchPlan(settledFour, { feats: ["Autofire Supremacy"] });
  assert.equal(afterGain.potentialHits, 4, "settled hit count does not inflate after resolution");

  // 11) Neutral-to-neutral (disposition 0) combatants do NOT qualify as teammates for Autofire Mastery.
  for (const disposition of [0, -2]) {
    const neutralBenefit = {
      sourceActorUuid: "Actor.neutralA",
      sourceDisposition: disposition,
      targetUuid: "Actor.enemy",
      combatId: "c-neutral",
      round: 1,
      turn: 0,
      expiresRound: 2,
      expiresTurn: 0
    };
    assert.equal(
      activeAutofireMasteryBenefits(
        [{ flags: { spycraft2: { actorUuid: "Actor.neutralA", autofireMastery: neutralBenefit } } }],
        {
          attacker: { uuid: "Actor.neutralB", type: "npc", token: { disposition } },
          targetUuid: "Actor.enemy",
          combat: { id: "c-neutral", started: true, round: 1, turn: 1 },
          ranged: true
        }
      ).length,
      0,
      "neutral and secret tokens do not qualify as teammates"
    );
  }

  // 12) applyJournaledHitBatch enforces cancellation when applyHit returns null or false (hit 1 and hit 2).
  const cancelApplyHit1 = await applyJournaledHitBatch(
    [
      { hitIndex: 1, damage: 6 },
      { hitIndex: 2, damage: 5 }
    ],
    {
      journal: new OperationJournal({ store: createMemoryJournalStore() }),
      attackKey: "atk-cancel-apply-1",
      applyHit: async () => null
    }
  );
  assert.equal(cancelApplyHit1.status, "declined");
  assert.equal(cancelApplyHit1.results.length, 0);

  const cancelApplyHit2 = await applyJournaledHitBatch(
    [
      { hitIndex: 1, damage: 6 },
      { hitIndex: 2, damage: 5 }
    ],
    {
      journal: new OperationJournal({ store: createMemoryJournalStore() }),
      attackKey: "atk-cancel-apply-2",
      applyHit: async entry => (entry.hitIndex === 2 ? false : { ok: true })
    }
  );
  assert.equal(cancelApplyHit2.status, "interrupted");
  assert.equal(cancelApplyHit2.results.length, 1);

  // 13) Interrupted apply batch resumes cleanly on the SAME journal, and records damageMessageId in rollEvidence.
  const resumeApplyJournal = new OperationJournal({ store: createMemoryJournalStore() });
  let cancelApplyOnce = true;
  const firstApplyRun = await applyJournaledHitBatch(
    [
      { hitIndex: 1, damage: 6, damageMessageId: "dmg-1", targetUuid: "Actor.target" },
      { hitIndex: 2, damage: 7, damageMessageId: "dmg-2", targetUuid: "Actor.target" },
      { hitIndex: 3, damage: 8, damageMessageId: "dmg-3", targetUuid: "Actor.target" }
    ],
    {
      journal: resumeApplyJournal,
      attackKey: "atk-resume-apply",
      applyHit: async entry => {
        if (entry.hitIndex === 2 && cancelApplyOnce) {
          cancelApplyOnce = false;
          return null;
        }
        return { applied: entry.damage };
      }
    }
  );
  assert.equal(firstApplyRun.status, "interrupted");
  assert.equal(firstApplyRun.results.length, 1);

  const resumedApplyHits = [];
  const secondApplyRun = await applyJournaledHitBatch(
    [
      { hitIndex: 2, damage: 7, damageMessageId: "dmg-2", targetUuid: "Actor.target" },
      { hitIndex: 3, damage: 8, damageMessageId: "dmg-3", targetUuid: "Actor.target" }
    ],
    {
      journal: resumeApplyJournal,
      attackKey: "atk-resume-apply",
      applyHit: async entry => {
        resumedApplyHits.push(entry.hitIndex);
        return { applied: entry.damage };
      }
    }
  );
  assert.equal(secondApplyRun.status, "complete");
  assert.deepEqual(resumedApplyHits, [2, 3]);
  const hit2Entry = await resumeApplyJournal.get("atk-resume-apply:fireBatch:apply:hit:2");
  assert.equal(hit2Entry?.rollEvidence?.damageMessageId, "dmg-2");

  // 14) Settled covered resolution without coverAwaiting preserves settled hit count across feat changes.
  const settledCovered = makeAttackCheck({
    total: 30,
    defense: 14,
    hits: 4,
    cover: { grade: 1, label: "Quarter", bonus: 2 },
    fireAction: { action: "autofire", volleys: 10, shots: 30, error: 2 }
  });
  const coveredAfterGain = burstAutofireBatchPlan(settledCovered, { feats: ["Autofire Supremacy"] });
  assert.equal(coveredAfterGain.potentialHits, 4, "settled covered resolution preserves hits without inflating");
});

test("W3.3: reapply only restored hits and deduplicate each new attempt", async () => {
  const journal = new OperationJournal({ store: createMemoryJournalStore() });
  const calls = [];
  const hits = [1, 2].map(hitIndex => ({ hitIndex, damageMessageId: "re-" + hitIndex }));
  const apply = () =>
    applyJournaledHitBatch(hits, {
      journal,
      attackKey: "atk-reapply",
      applyHit: async entry => calls.push(entry.hitIndex)
    });
  const undo = (batch, op) =>
    undoJournaledHitBatch(batch.batchOperationId, {
      journal,
      singleHitOperationId: op.operationId,
      restoreHit: async () => {}
    });
  const first = await apply();
  const cancelled = await undoJournaledHitBatch(first.batchOperationId, {
    journal,
    restoreHit: async () => null
  });
  assert.equal(cancelled.status, "needsReview");
  assert.equal((await journal.get(first.perHitOperations[1].operationId)).state, "needsReview");
  assert.equal((await journal.get(first.perHitOperations[0].operationId)).state, "complete");
  for (const op of [...first.perHitOperations].reverse()) assert.equal((await undo(first, op)).status, "undone");
  const second = await apply();
  assert.equal(second.status, "complete");
  assert.equal((await apply()).status, "deduplicated");
  assert.deepEqual(calls, [1, 2, 1, 2]);
  assert.equal((await undo(second, second.perHitOperations[1])).status, "undone");
  assert.equal((await apply()).status, "complete");
  assert.deepEqual(calls, [1, 2, 1, 2, 2]);
});

test("W3.3: Per-hit Undo and reverse-order batch Undo via OperationJournal", async () => {
  const store = createMemoryJournalStore();
  const journal = new OperationJournal({ store });
  let targetState = { vitality: 30, wounds: 12 };

  const hits = [
    { hitIndex: 1, damage: 6, critical: true },
    { hitIndex: 2, damage: 8, critical: false },
    { hitIndex: 3, damage: 5, critical: false }
  ];
  const applied = await applyJournaledHitBatch(hits, {
    journal,
    attackKey: "atk-undo-1",
    readState: () => ({ ...targetState }),
    applyHit: async entry => {
      if (entry.critical) targetState = { ...targetState, wounds: targetState.wounds - entry.damage };
      else targetState = { ...targetState, vitality: targetState.vitality - entry.damage };
      return { ...targetState };
    }
  });
  assert.equal(applied.status, "complete");
  assert.deepEqual(targetState, { vitality: 17, wounds: 6 });

  // 1) Single-hit Undo of hit 3 restores only hit 3 cleanly.
  const hit3Id = makeBurstAutofireBatchIds("atk-undo-1", 3, { phase: "apply" }).operationId;
  const singleOrder = [];
  const singleUndo = await undoJournaledHitBatch(applied.batchOperationId, {
    journal,
    singleHitOperationId: hit3Id,
    readState: () => ({ ...targetState }),
    restoreHit: async (entry, before) => {
      singleOrder.push(entry.operationId);
      targetState = { ...before };
    }
  });
  assert.equal(singleUndo.status, "undone");
  assert.deepEqual(singleOrder, [hit3Id]);
  assert.deepEqual(targetState, { vitality: 22, wounds: 6 });

  // 2) Reverse-order batch Undo undoes remaining hits in exact reverse commit order (hit 2 -> hit 1 -> batch).
  const batchOrder = [];
  const batchUndo = await undoJournaledHitBatch(applied.batchOperationId, {
    journal,
    readState: () => ({ ...targetState }),
    restoreHit: async (entry, before) => {
      batchOrder.push(entry.operationId);
      if (before) targetState = { ...before };
    }
  });
  assert.equal(batchUndo.status, "undone");
  assert.deepEqual(batchOrder, [
    makeBurstAutofireBatchIds("atk-undo-1", 2, { phase: "apply" }).operationId,
    makeBurstAutofireBatchIds("atk-undo-1", 1, { phase: "apply" }).operationId,
    applied.batchOperationId
  ]);
  assert.deepEqual(targetState, { vitality: 30, wounds: 12 });
});

test("W3.3: reverse actual application order even when damage report timestamps tie", () => {
  const cards = [{ id: "one" }, { id: "two" }];
  const report = (messageId, timestamp, targetUuid = "target", done = false) => ({
    timestamp,
    flags: { spycraft2: { undo: { damageCard: { messageId, targetUuid }, done } } }
  });
  for (const time of [10, 11]) {
    const messages = [
      report("two", 10),
      report("one", time),
      report("two", 12, "other"),
      report("two", 13, "target", true)
    ];
    assert.deepEqual(
      batchUndoRecords(cards, "target", messages).map(r => r.undoMsg),
      [messages[1], messages[0]]
    );
  }
});

test("W3.3: individual Undo receipts reopen only restored hits without relying on damage marks", async () => {
  const journal = new OperationJournal({ store: createMemoryJournalStore() });
  const rows = {};
  const target = {
    uuid: "Actor.target",
    flags: { spycraft2: { damageApplications: rows } },
    async update(patch) {
      for (const [path, state] of Object.entries(patch)) rows[path.split(".").at(-2)].state = state;
    }
  };
  const hits = [1, 2, 3].map(hitIndex => ({
    hitIndex,
    targetUuid: target.uuid,
    damageMessageId: "msg" + hitIndex,
    card: { id: "msg" + hitIndex, flags: { spycraft2: {} } }
  }));
  const calls = [];
  const apply = entries =>
    applyJournaledHitBatch(entries, {
      journal,
      target,
      attackKey: "individual",
      applyHit: async ({ hitIndex, card }) => {
        calls.push(hitIndex);
        rows["roll-" + card.id] = { messageId: card.id, state: "complete", attempt: String(calls.length) };
        return true;
      }
    });
  await apply(hits);
  assert.equal((await apply(hits)).status, "deduplicated");
  for (const key of ["roll-msg3", "roll-msg2"]) {
    const receipt = { key, attempt: rows[key].attempt };
    await setDamageUndo(target, receipt, "undoing");
    await setDamageUndo(target, receipt, "undone");
  }
  assert.equal((await apply(hits.slice(1))).status, "complete");
  assert.equal((await apply(hits.slice(1))).status, "deduplicated");
  assert.deepEqual(calls, [1, 2, 3, 2, 3]);
});

test("W3.3: settled cover skips a held middle hit and delivers the penetrated third hit", () => {
  const message = { uuid: "ChatMessage.cover" };
  const check = makeAttackCheck({
    total: 22,
    defense: 12,
    cover: { grade: 3, bonus: 6 },
    fireAction: { action: "burst", shots: 3, error: 1 },
    fireMode: "burst",
    attackAction: "standard"
  });
  const { basis } = burstAutofireBatchPlan(check, { attackUuid: message.uuid, targetUuid: "Actor.target" });
  assert.equal(basis.directHits, 1);
  const cards = [1, 2, 3].map(hitIndex => ({
    id: "d" + hitIndex,
    uuid: "ChatMessage.d" + hitIndex,
    flags: { spycraft2: { checkKind: "damage", effectiveTotal: 12, sourceAttack: { uuid: message.uuid, hitIndex } } }
  }));
  const record = coverInterceptionPlan(
    basis,
    cards.map((card, i) => ({
      damageUuid: card.uuid,
      originalDamage: 12,
      result: ["direct", "held", "penetrated"][i],
      remainingDamage: [12, 0, 4][i],
      note: "Reviewed"
    })),
    { id: "review", confirmed: true }
  );
  check.attackResolution = { hits: 2, defense: 12 };
  check.coverInterception = { state: "complete", record };
  assert.deepEqual(
    batchDamageHits(message, check, cards).map(h => [h.damageMessageId, h.hitIndex, h.damage, h.intercepted]),
    [
      ["d1", 1, 12, false],
      ["d3", 3, 4, true]
    ]
  );
});
